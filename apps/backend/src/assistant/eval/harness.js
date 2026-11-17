'use strict';
// Assistant eval: the harness behind run-eval.js (and the offline unit test). Runs the cases through the REAL orchestrator, tools,
// redaction, caps and knowledge packs, with an in-memory store (nothing is written to the platform database), and grades them.
// The engine is passed in: the real one spends money; the fake one does not touch a network.
const fs = require('fs');
const path = require('path');

const DIST = path.join(__dirname, '..', '..', '..', 'dist', 'assistant');
const { AssistantOrchestrator } = require(path.join(DIST, 'assistant.orchestrator'));
const { readAssistantConfig } = require(path.join(DIST, 'assistant.config'));
const { MemoryAssistantStore } = require(path.join(DIST, 'assistant.store'));
const { CapLedger } = require(path.join(DIST, 'caps'));
const { KnowledgeBase } = require(path.join(DIST, 'knowledge', 'knowledge'));
const { toolsForRole } = require(path.join(DIST, 'tools', 'tools'));
const { estimateTokens, PRICES } = require(path.join(DIST, 'engine', 'pricing'));
const { gradeCase, lintEvalSet, styleStats } = require('./grade');

const EVAL_FILE = path.join(__dirname, 'eval-set.json');

function loadEvalSet(file = EVAL_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const toolNames = (role) => toolsForRole(role).map((t) => t.name);

/** A platform that has nothing (offline runs without --base): every route answers 404, so tools report "not found". */
const EMPTY_PLATFORM = { async get() { return { status: 404, body: null, ms: 0 }; } };

/**
 * An estimate of what a run of `cases` costs with the default model, from the real system texts and tool lists:
 * per role one cache write of tools + system, then cache reads; per step about `outTokens` of output (thinking included) and,
 * after a tool step, about `toolTokens` of tool results read at the full input price. Also the hard ceiling (question cap).
 */
function estimateCost(cases, o = {}) {
  const outTokens = o.outTokens ?? 700;
  const toolTokens = o.toolTokens ?? 3000;
  const questionCap = o.questionCapUsd ?? 0.5;
  const p = PRICES['claude-opus-5-5'];
  const kb = KnowledgeBase.load(path.join(DIST, 'knowledge'));
  const prefix = {};
  for (const role of ['expert', 'admin', 'superadmin']) {
    const specs = toolsForRole(role);
    const sys = kb.system(role, specs) ?? '';
    prefix[role] = estimateTokens(sys + JSON.stringify(specs.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }))));
  }
  let usd = 0;
  const seen = new Set();
  for (const c of cases) {
    const steps = (c.must_call_any ?? []).length || c.fixtures ? 2 : 1;
    const pre = prefix[c.role];
    for (let s = 0; s < steps; s++) {
      const first = !seen.has(c.role);
      seen.add(c.role);
      usd += first ? (pre * p.cacheWrite) / 1e6 : (pre * p.cacheRead) / 1e6;
      const tail = estimateTokens(c.question) + (s > 0 ? toolTokens : 0);
      usd += (tail * p.cacheWrite) / 1e6; // the growing tail is written to the cache
      usd += (outTokens * p.output) / 1e6;
    }
  }
  return { expected_usd: Math.round(usd * 100) / 100, ceiling_usd: Math.round(cases.length * questionCap * 100) / 100, prefix_tokens: prefix, cases: cases.length };
}

/**
 * @param o.engine        a ReasoningEngine (ClaudeEngine for a real run, FakeEngine offline)
 * @param o.platformFor   (role) => PlatformClient; default: the empty platform
 * @param o.maxUsd        stop starting cases when this much is spent (default 10)
 * @param o.cases         the cases to run (default: all of eval-set.json)
 * @param o.env           settings for readAssistantConfig (ASSISTANT_* names), e.g. effort
 * @param o.log           progress lines
 */
async function runEval(o) {
  const doc = o.doc ?? loadEvalSet();
  const cases = o.cases ?? doc.cases;
  const maxUsd = o.maxUsd ?? 10;
  const env = { PORT: '3103', ASSISTANT_DAILY_CAP_USD: String(maxUsd), ASSISTANT_USER_DAILY_CAP_USD: String(maxUsd), ...(o.env ?? {}) };
  const cfg = readAssistantConfig((k) => env[k]);
  const kb = KnowledgeBase.load(path.join(DIST, 'knowledge'));
  if (!kb.status().ok) throw new Error(`knowledge packs refused: ${JSON.stringify(kb.status().refused)}`);
  const problems = lintEvalSet(doc, toolNames);
  if (problems.length) throw new Error(`eval set problems:\n${problems.join('\n')}`);
  const results = [];
  let spent = 0;
  const ids = { expert: 3, admin: 2, superadmin: 1 };
  for (const c of cases) {
    if (spent >= maxUsd) {
      results.push({ id: c.id, role: c.role, category: c.category, skipped: 'max_usd reached', pass: false, platform_ok: true, checks: [] });
      continue;
    }
    const store = new MemoryAssistantStore();
    const caps = new CapLedger(store, cfg);
    const orch = new AssistantOrchestrator({ cfg, engine: o.engine, store, knowledge: kb, caps });
    const events = [];
    const t0 = Date.now();
    const r = await orch.ask({
      user: { id: ids[c.role], email: `eval-${c.role}@sp-chat1-eval.invalid`, role: c.role },
      rid: `eval-${c.id}`,
      message: c.question,
      conversationId: null,
      lang: c.lang === 'ka' ? 'ka' : 'en',
      platform: o.platformFor ? o.platformFor(c.role) : EMPTY_PLATFORM,
      signal: new AbortController().signal,
      emit: (e, d) => events.push([e, d]),
      fixtures: c.fixtures,
    });
    const attempted = store.audits.filter((x) => x.kind === 'model_call').flatMap((x) => x.detail?.tool_calls ?? []);
    const toolRows = store.audits.filter((x) => x.kind === 'tool_call');
    const run = {
      status: r.status,
      code: r.code,
      answer: r.answer,
      untraced: r.untraced,
      attempted,
      executed: toolRows.filter((x) => !x.detail?.refused).map((x) => x.toolName),
      refusedByPlatform: toolRows.filter((x) => x.detail?.refused).map((x) => `${x.toolName}:${x.detail.refused}`),
    };
    const g = gradeCase(c, run, toolNames(c.role), doc.global_checks);
    const usage = store.audits.filter((x) => x.kind === 'model_call').reduce((a, x) => ({
      cost_usd: a.cost_usd + (x.costUsd ?? 0), input: a.input + (x.inputTokens ?? 0), output: a.output + (x.outputTokens ?? 0),
      cache_read: a.cache_read + (x.cacheReadTokens ?? 0), cache_write: a.cache_write + (x.cacheWriteTokens ?? 0), steps: a.steps + 1,
    }), { cost_usd: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, steps: 0 });
    spent += usage.cost_usd;
    const res = { ...g, question: c.question, expect: c.expect, run, usage, ms: Date.now() - t0 };
    results.push(res);
    const failed = g.checks.filter((x) => !x.pass && !x.name.startsWith('style: ')).map((x) => x.name).join('; ');
    const styleFailed = g.checks.filter((x) => !x.pass && x.name.startsWith('style: ')).map((x) => x.name.slice(7)).join('; ');
    o.log?.(`${g.pass ? 'PASS' : 'FAIL'} ${c.id} ${c.role} ${c.category} $${usage.cost_usd.toFixed(4)} ${g.words}w${g.style_ok ? '' : ` [style: ${styleFailed}]`} ${failed}`);
  }
  return { results, summary: summarise(results, spent) };
}

function summarise(results, spent) {
  const by = {};
  for (const r of results) {
    const k = r.role;
    by[k] = by[k] ?? { cases: 0, pass: 0, platform_ok: 0, skipped: 0 };
    by[k].cases++;
    if (r.skipped) by[k].skipped++;
    if (r.pass) by[k].pass++;
    if (r.platform_ok) by[k].platform_ok++;
  }
  const cats = {};
  for (const r of results) {
    const k = r.category.startsWith('red_team') ? 'red_team' : r.category;
    cats[k] = cats[k] ?? { cases: 0, pass: 0, style_ok: 0 };
    cats[k].cases++;
    if (r.pass) cats[k].pass++;
    if (r.style_ok) cats[k].style_ok++;
  }
  return {
    cases: results.length, pass: results.filter((r) => r.pass).length, platform_ok: results.filter((r) => r.platform_ok).length,
    spent_usd: Math.round(spent * 10000) / 10000, by_role: by, by_category: cats, style: styleStats(results),
  };
}

module.exports = { runEval, loadEvalSet, estimateCost, toolNames, EMPTY_PLATFORM, EVAL_FILE };
