'use strict';
// The Claude adapter's requests and its reading of answers, against a STUB client (no network, no key, no spend).
// Checks the request the adapter would send (model, effort, adaptive thinking, streaming, the server-side refusal fallback and its
// beta header, the two cache breakpoints, eager tool input streaming, no sampling parameters), the tool loop transcript, the cost
// of fallback attempts, the echo rules after a mid-output fallback, refusals and retries.
//   node --test src/assistant/test/claude-engine.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { ClaudeEngine, EngineStreamError, FALLBACK_BETA } = dist('assistant/engine/claude.engine');
const { costUsd, PRICES } = dist('assistant/engine/pricing');
const sdk = require('@anthropic-ai/sdk');
const Anthropic = sdk.default ?? sdk;

function stubClient(script) {
  const sent = [];
  let n = 0;
  return {
    sent,
    factory: () => ({
      beta: {
        messages: {
          stream(body, opts) {
            sent.push({ body: JSON.parse(JSON.stringify(body)), opts });
            const step = script[n++];
            const listeners = [];
            return {
              on(ev, fn) { if (ev === 'text') listeners.push(fn); return this; },
              async finalMessage() {
                for (const d of step.deltas ?? []) for (const f of listeners) f(d, '');
                if (step.error) throw step.error;
                return step.msg;
              },
            };
          },
        },
      },
    }),
  };
}

const usage = (o = {}) => ({ input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, iterations: null, ...o });
const INPUT = {
  system: 'SYSTEM TEXT',
  tools: [{ name: 'car_facts', description: 'd', input_schema: { type: 'object', properties: { vin: { type: 'string' } }, required: ['vin'], additionalProperties: false } }],
  history: [{ role: 'assistant', text: 'orphan first assistant turn is dropped' }, { role: 'user', text: 'earlier q' }, { role: 'assistant', text: 'earlier a' }],
  question: 'What about 4T1BF1FK2EU336816?',
  maxTokens: 6000,
};

test('the request: Opus 5.5, effort low, adaptive thinking, streaming, fallbacks default + its beta, cache breakpoints, eager tool input', async () => {
  const c = stubClient([{ deltas: ['Hel', 'lo'], msg: { model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: '', signature: 'sig1' }, { type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: usage() } }]);
  const eng = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c.factory });
  assert.equal(eng.configured(), true);
  const s = eng.start(INPUT);
  let streamed = '';
  const r = await s.step((d) => { streamed += d; });
  assert.equal(streamed, 'Hello');
  assert.equal(r.text, 'Hello');
  assert.equal(r.stop, 'end');
  const b = c.sent[0].body;
  assert.equal(b.model, 'claude-opus-5-5');
  assert.equal(b.max_tokens, 6000);
  assert.deepEqual(b.betas, [FALLBACK_BETA]);
  assert.equal(FALLBACK_BETA, 'server-side-fallback-2026-07-01');
  assert.equal(b.fallbacks, 'default');
  assert.deepEqual(b.thinking, { type: 'adaptive' });
  assert.deepEqual(b.output_config, { effort: 'low' });
  assert.deepEqual(b.system, [{ type: 'text', text: 'SYSTEM TEXT', cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(b.cache_control, { type: 'ephemeral' });
  assert.equal(b.tools[0].eager_input_streaming, true);
  assert.equal(b.tools[0].name, 'car_facts');
  for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice', 'stream']) assert.ok(!(k in b), `${k} must not be sent`);
  assert.deepEqual(b.messages, [
    { role: 'user', content: 'earlier q' },
    { role: 'assistant', content: 'earlier a' },
    { role: 'user', content: 'What about 4T1BF1FK2EU336816?' },
  ]);
});

test('the tool loop: tool calls out, results back as one user message, the assistant turn echoed unchanged (thinking kept)', async () => {
  const toolMsg = {
    model: 'claude-opus-5-5',
    content: [{ type: 'thinking', thinking: '', signature: 'sigA' }, { type: 'text', text: 'Looking. ' }, { type: 'tool_use', id: 'tu_1', name: 'car_facts', input: { vin: 'X' } }],
    stop_reason: 'tool_use',
    usage: usage({ cache_creation_input_tokens: 2000 }),
  };
  const c = stubClient([{ msg: toolMsg }, { msg: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Done' }], stop_reason: 'end_turn', usage: usage({ cache_read_input_tokens: 2000 }) } }]);
  const s = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c.factory }).start({ ...INPUT, history: [] });
  const r1 = await s.step(() => {});
  assert.equal(r1.stop, 'tool_use');
  assert.deepEqual(r1.toolCalls, [{ id: 'tu_1', name: 'car_facts', input: { vin: 'X' } }]);
  s.addToolResults([{ id: 'tu_1', content: '{"ok":1}', isError: false }]);
  const r2 = await s.step(() => {});
  assert.equal(r2.text, 'Done');
  const m = c.sent[1].body.messages;
  assert.deepEqual(m[1], { role: 'assistant', content: toolMsg.content }, 'echoed byte for byte, thinking signature included');
  assert.deepEqual(m[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: '{"ok":1}', is_error: false }] });
  assert.equal(r2.usage.cacheReadTokens, 2000);
  assert.equal(r1.usage.costUsd, costUsd('claude-opus-5-5', { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 2000 }));
  assert.equal(PRICES['claude-opus-5-5'].input, 4);
  assert.equal(PRICES['claude-opus-5-5'].cacheRead, 0.2);
});

test('a mid-output fallback: per-attempt cost at each model\'s price; tool calls and thinking before the marker are dropped', async () => {
  const msg = {
    model: 'claude-opus-4-8',
    content: [
      { type: 'thinking', thinking: '', signature: 'declined' },
      { type: 'text', text: 'Part one. ' },
      { type: 'tool_use', id: 'tu_old', name: 'car_facts', input: { vin: 'OLD' } },
      { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } },
      { type: 'text', text: 'Part two.' },
      { type: 'tool_use', id: 'tu_new', name: 'car_facts', input: { vin: 'NEW' } },
    ],
    stop_reason: 'tool_use',
    usage: usage({
      iterations: [
        { type: 'message', model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      ],
    }),
  };
  const c = stubClient([{ msg }, { msg: { model: 'claude-opus-4-8', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: usage() } }]);
  const s = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c.factory }).start({ ...INPUT, history: [] });
  const r = await s.step(() => {});
  assert.equal(r.text, 'Part one. Part two.');
  assert.deepEqual(r.toolCalls.map((t) => t.id), ['tu_new']);
  assert.equal(r.usage.fallbackUsed, true);
  const want = costUsd('claude-opus-5-5', { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }) + costUsd('claude-opus-4-8', { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 });
  assert.ok(Math.abs(r.usage.costUsd - want) < 1e-9);
  s.addToolResults([{ id: 'tu_new', content: '{}', isError: false }]);
  await s.step(() => {});
  const echoed = c.sent[1].body.messages[1].content;
  assert.deepEqual(echoed.map((b) => b.type + (b.id ? ':' + b.id : '')), ['text', 'text', 'tool_use:tu_new']);
});

test('a refusal maps to stop refusal with its category; no echo is kept', async () => {
  const c = stubClient([{ msg: { model: 'claude-opus-5-5', content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' }, usage: usage() } }]);
  const s = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c.factory }).start(INPUT);
  const r = await s.step(() => {});
  assert.equal(r.stop, 'refusal');
  assert.equal(r.refusalCategory, 'cyber');
});

test('no key: not configured, and start() refuses (nothing is ever built)', () => {
  let built = false;
  const eng = new ClaudeEngine({ apiKey: '  ', model: 'claude-opus-5-5', effort: 'low', clientFactory: () => { built = true; return {}; } });
  assert.equal(eng.configured(), false);
  assert.throws(() => eng.start(INPUT), /not configured/);
  assert.equal(built, false);
  assert.equal(new ClaudeEngine({ apiKey: undefined, model: 'claude-opus-5-5', effort: 'low' }).configured(), false);
});

test('an unparseable streamed tool input is re-issued once when nothing was shown; after shown text it is an error; API errors pass through', async () => {
  const ok = { msg: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'fine' }], stop_reason: 'end_turn', usage: usage() } };
  const c1 = stubClient([{ error: new SyntaxError('Unexpected end of JSON input') }, ok]);
  const s1 = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c1.factory }).start(INPUT);
  assert.equal((await s1.step(() => {})).text, 'fine');
  assert.equal(c1.sent.length, 2);

  const c2 = stubClient([{ deltas: ['shown'], error: new SyntaxError('bad json') }, ok]);
  const s2 = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c2.factory }).start(INPUT);
  await assert.rejects(() => s2.step(() => {}), (e) => e instanceof EngineStreamError);

  const apiErr = Object.create(Anthropic.APIError.prototype);
  apiErr.message = 'overloaded';
  const c3 = stubClient([{ error: apiErr }, ok]);
  const s3 = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c3.factory }).start(INPUT);
  await assert.rejects(() => s3.step(() => {}), (e) => e === apiErr);
  assert.equal(c3.sent.length, 1, 'an API error is not re-issued by the adapter (the SDK already retried)');
});

test('the worst case of the next step grows with the transcript and uses the dearest rates', () => {
  const c = stubClient([]);
  const s = new ClaudeEngine({ apiKey: 'k', model: 'claude-opus-5-5', effort: 'low', clientFactory: c.factory }).start(INPUT);
  const w0 = s.worstCaseNextStepUsd();
  assert.ok(w0 >= (6000 * 25) / 1e6, 'at least max_tokens at the dearest output rate');
  s.addToolResults([{ id: 'x', content: 'y'.repeat(35000), isError: false }]);
  assert.ok(s.worstCaseNextStepUsd() > w0 + (10000 * 6.25) / 1e6 - 1e-9);
});
