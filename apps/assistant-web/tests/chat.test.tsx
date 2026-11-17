import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRef } from 'react';
import { api, ApiError, setFetch, setSessionLost, streamChat } from '../src/api';
import type { ActionView, AssistantStatus } from '../src/api';
import { applyEvent, fromStored } from '../src/App';
import { ActionCard, Markdown, Message, Steps } from '../src/components';
import type { UiMessage } from '../src/components';
import { lastVin, parseBlocks, vinState } from '../src/format';
import { DICT, keyOf, t } from '../src/i18n';
import { canDelete, canRetry, confirmationLine, linkHref, lowBudget, parseLink, payLines, splitNote, suggestions } from '../src/logic';
import { Sidebar } from '../src/Sidebar';
import { SignInPage } from '../src/SignIn';
import { Start } from '../src/Start';

/** The chat app. No DOM: logic in node, components rendered to text, the network replaced. */

const VIN = '4T1BF1FK2EU336816';
const NOW = Date.parse('2026-11-05T12:00:00Z');
const ACTION: ActionView = {
  id: 'a'.repeat(43), kind: 'report', vin: VIN, paid: ['carfax', 'apiauctions', 'ai_guarantee'],
  modules: ['facts.vehicle', 'collect.carfax', 'collect.apiauctions', 'ai.guarantee'],
  estimate_usd: 1.01, prices_usd: { carfax: 1, apiauctions: 0.01, ai_guarantee: 0 },
  will: { carfax: 'paid_call', apiauctions: 'paid_call', ai_guarantee: 'not_configured' },
  expires_at: new Date(NOW + 14 * 60_000 + 32_000).toISOString(), state: 'pending',
};
const blank = (): UiMessage => ({ id: 'local-1', role: 'assistant', content: '', steps: [], actions: [], status: 'streaming' });
const noop = async () => { throw new Error('not called'); };
const card = (a: ActionView, lang: 'en' | 'ka' = 'en') =>
  renderToStaticMarkup(<ActionCard action={a} lang={lang} now={NOW} onConfirm={noop} onCancel={async () => undefined} onOpen={() => undefined} onSummarize={() => undefined} />);
const msg = (m: UiMessage, o: { lang?: 'en' | 'ka'; showCost?: boolean; last?: boolean } = {}) =>
  renderToStaticMarkup(
    <Message m={m} lang={o.lang ?? 'en'} showCost={o.showCost ?? false} last={o.last ?? true} busy={false} onLink={() => undefined} onConfirm={noop}
      onCancel={async () => undefined} onSummarize={() => undefined} onRetry={() => undefined} onEdit={() => undefined} />,
  );
const GEORGIAN = /[ა-ჿ]/;
const status = (tools: string[]): AssistantStatus => ({
  configured: true, reason: null, role: 'expert', tools: tools.map((name) => ({ name, label: name })),
  limits: { user_daily_usd: 5, user_spent_today_usd: 0, user_left_today_usd: 5, day_time_zone: 'Asia/Tbilisi' },
});
const ALL = ['car_facts', 'resale_price', 'price_by_description', 'market_signals', 'market_outlook', 'dealer_matches', 'calculations_guide'];

afterEach(() => setSessionLost(null));

describe('words', () => {
  it('every English key has Georgian, the Georgian is Georgian, and no word names the engine vendor', () => {
    for (const k of Object.keys(DICT.en) as (keyof typeof DICT.en)[]) {
      expect(DICT.ka[k], k).toBeTruthy();
    }
    for (const k of Object.keys(DICT.ka).filter((k) => k.startsWith('note.') || k.startsWith('pay') || k.startsWith('q.'))) {
      expect(DICT.ka[k as keyof typeof DICT.ka], k).toMatch(GEORGIAN);
    }
    expect(JSON.stringify(DICT)).not.toMatch(/claude|anthropic/i);
    expect(t('en', 'summarizeMsg', { vin: 'X1' })).toBe('Summarize the new report for X1.');
    expect(keyOf('note.daily_cap_user')).toBe('note.daily_cap_user');
    expect(keyOf('note.nope')).toBeNull();
  });
});

describe('the answer stream', () => {
  it('writes text, tracks each lookup once, adds a paid card once, and finishes', () => {
    let m = blank();
    m = applyEvent(m, { event: 'tool', data: { id: 't1', name: 'resale_price', label: 'Resale price', state: 'running' } });
    m = applyEvent(m, { event: 'tool', data: { id: 't1', name: 'resale_price', label: 'Resale price', state: 'done', ms: 900 } });
    m = applyEvent(m, { event: 'text', data: { d: 'About ' } });
    m = applyEvent(m, { event: 'text', data: { d: '$5,885.' } });
    m = applyEvent(m, { event: 'action', data: ACTION });
    m = applyEvent(m, { event: 'action', data: ACTION });
    m = applyEvent(m, { event: 'done', data: { message_id: '42', status: 'ok', cost_usd: 0.0839 } });
    expect(m.steps).toHaveLength(1);
    expect(m.steps[0]).toMatchObject({ state: 'done', ms: 900 });
    expect(m.content).toBe('About $5,885.');
    expect(m.actions).toHaveLength(1);
    expect(m).toMatchObject({ id: '42', status: 'ok', costUsd: 0.0839 });
  });

  it('a refusal keeps its code and none of the server\'s English; an error keeps what was written', () => {
    let m = applyEvent(blank(), { event: 'text', data: { d: 'draft' } });
    m = applyEvent(m, { event: 'reset', data: {} });
    expect(m.content).toBe('');
    m = applyEvent(m, { event: 'refused', data: { code: 'daily_cap_user', message: 'You have reached today\'s limit.' } });
    expect(m).toMatchObject({ status: 'refused', content: '', code: 'daily_cap_user' });
    let e = applyEvent(blank(), { event: 'text', data: { d: 'The resale price is' } });
    e = applyEvent(e, { event: 'error', data: { code: 'engine_failed', message: 'The answer was interrupted. Ask again.' } });
    expect(e).toMatchObject({ status: 'error', code: 'engine_failed', content: 'The resale price is' });
  });

  it('a stored answer brings back its lookups, its paid card and its code', () => {
    const ui = fromStored({
      id: '7', role: 'assistant', content: 'Confirm below.', status: 'ok', code: null, untraced: [], created_at: '',
      tools: [{ id: 't', name: 'start_report', label: 'Start a VIN report', ok: true, status: 200, ms: 120, action: ACTION }],
    });
    expect(ui.steps[0].state).toBe('done');
    expect(ui.actions[0].id).toBe(ACTION.id);
    expect(fromStored({ id: '8', role: 'assistant', content: 'x', status: 'stopped', code: 'max_steps', untraced: [], created_at: '', tools: [] })).toMatchObject({ status: 'stopped', code: 'max_steps' });
  });
});

describe('the platform\'s notes, in the reader\'s language', () => {
  it('cuts the English sentence the server wrote into an answer and names it by code', () => {
    const capped = splitNote({ status: 'stopped', code: 'daily_cap_user', content: 'Resale is $9,850.\n\nYou have reached today\'s limit for the assistant. It starts again at midnight, Georgian time. Everything else in the app works as usual.' });
    expect(capped).toEqual({ body: 'Resale is $9,850.', note: 'note.daily_cap_user' });
    expect(t('ka', capped.note!)).toMatch(GEORGIAN);
    expect(t('ka', capped.note!)).not.toMatch(/limit|midnight/i);
    expect(splitNote({ status: 'stopped', code: 'max_tokens', content: 'Long text\n\n(The answer reached its length limit and was cut here.)' })).toEqual({ body: 'Long text', note: 'note.max_tokens' });
    expect(splitNote({ status: 'ok', code: 'empty_end', content: 'The assistant could not put an answer together. Try asking again in other words.' })).toEqual({ body: '', note: 'note.empty' });
    expect(splitNote({ status: 'refused', code: 'model_refusal', content: 'I cannot help with that request.' })).toEqual({ body: '', note: 'note.model_refusal' });
    expect(splitNote({ status: 'ok', code: null, content: 'Plain answer.' })).toEqual({ body: 'Plain answer.', note: null });
  });

  it('offers Try again only where asking again can help', () => {
    expect(canRetry(splitNote({ status: 'stopped', code: 'aborted', content: 'partial' }).note)).toBe(true);
    expect(canRetry(splitNote({ status: 'error', code: 'engine_failed', content: '' }).note)).toBe(true);
    expect(canRetry(splitNote({ status: 'error', code: 'network', content: '' }).note)).toBe(true);
    expect(canRetry(splitNote({ status: 'error', code: 'concurrency_limited', content: '' }).note)).toBe(true);
    expect(canRetry(splitNote({ status: 'refused', code: 'daily_cap_user', content: '' }).note)).toBe(false);
    expect(canRetry(splitNote({ status: 'refused', code: 'model_refusal', content: '' }).note)).toBe(false);
    expect(canRetry(null)).toBe(false);
  });

  it('the confirmation the server writes for the engine is read back as a plain line', () => {
    expect(confirmationLine(`Confirmed by the person: a VIN report for ${VIN} with fresh carfax was started (report_id r-42). report_result reads it.`)).toEqual({ ok: true, vin: VIN, reportId: 'r-42' });
    expect(confirmationLine('The person confirmed, but the platform did not start the report (status 502).')).toEqual({ ok: false });
    expect(confirmationLine('A normal answer.')).toBeNull();
  });
});

describe('addresses, VINs and suggestions', () => {
  it('deep links: ?c= opens a conversation, ?vin= starts a chat about a car, nothing else is trusted', () => {
    expect(parseLink('?c=C0FFEE00-0000-4000-8000-000000000000')).toEqual({ c: 'c0ffee00-0000-4000-8000-000000000000', vin: null });
    expect(parseLink('?vin=4t1b f1fk2eu336816')).toEqual({ c: null, vin: VIN });
    expect(parseLink('?c=<script>&vin=')).toEqual({ c: null, vin: null });
    expect(parseLink('')).toEqual({ c: null, vin: null });
    expect(linkHref('/chat/', { c: 'abc' })).toBe('/chat/?c=abc');
    expect(linkHref('/chat/', { vin: VIN })).toBe(`/chat/?vin=${VIN}`);
    expect(linkHref('/chat/', {})).toBe('/chat/');
  });

  it('the VIN box: seventeen characters, never I, O or Q', () => {
    expect(vinState(VIN.toLowerCase())).toMatchObject({ value: VIN, valid: true, bad: [] });
    expect(vinState('4T1BF1FK2EU33681O')).toMatchObject({ valid: false, bad: [16] });
    expect(vinState('4T1BF1FK2EU3368')).toMatchObject({ valid: false, length: 15 });
    expect(vinState(VIN + 'XY').tooLong).toBe(true);
    expect(lastVin(['first 1HGCM82633A004352', `then ${VIN.toLowerCase()}`])).toBe(VIN);
    expect(lastVin(['abcdefghjklmnprst is a long word'])).toBeNull();
  });

  it('suggestions fit what the person\'s assistant can read', () => {
    const expert = suggestions(status(ALL), 'expert');
    expect(expert.admin).toEqual([]);
    expect(expert.market).toContain('q.rising');
    const admin = suggestions(status([...ALL, 'users_overview', 'jobs_overview', 'spend_overview']), 'admin');
    expect(admin.admin).toEqual(['q.users', 'q.jobs', 'q.spend']);
    expect(suggestions(status([...ALL, 'users_overview', 'jobs_overview', 'spend_overview', 'service_health']), 'superadmin').admin).toContain('q.health');
    expect(suggestions(null, 'superadmin').admin).toEqual(['q.users', 'q.jobs', 'q.spend', 'q.health']);
    expect(suggestions(null, 'expert').admin).toEqual([]);
  });

  it('only a superadmin is offered Delete; a fifth of the allowance left is "low"', () => {
    expect(canDelete('superadmin')).toBe(true);
    expect(canDelete('admin')).toBe(false);
    expect(canDelete('expert')).toBe(false);
    expect(lowBudget({ ...status([]), limits: { ...status([]).limits, user_left_today_usd: 0.9 } })).toBe(true);
    expect(lowBudget(status([]))).toBe(false);
  });
});

describe('the paid card', () => {
  it('one line per item with its price, the free ones say why, a total, and the clock', () => {
    const { lines, total, chargeable } = payLines(ACTION);
    expect(lines.map((l) => [l.source, l.usd])).toEqual([['carfax', 1], ['apiauctions', 0.01], ['ai_guarantee', 0]]);
    expect(total).toBe(1.01);
    expect(chargeable).toBe(true);
    const html = card(ACTION);
    expect(html).toContain(VIN);
    expect(html).toContain('CarFax vehicle history');
    expect(html).toContain('$1.00');
    expect(html).toContain('$0.01');
    expect(html).toContain('not available here · not charged');
    expect(html).toContain('Confirm and pay $1.01');
    expect(html).toContain('14 min 32 s');
    expect(html).toContain('Nothing is charged until you press Confirm');
    expect(html).not.toContain('not known');
    const ka = card(ACTION, 'ka');
    expect(ka).toContain('დადასტურება და გადახდა: $1.01');
    expect(ka).toContain('14 წთ 32 წმ');
  });

  it('a card stored before prices: one paid item takes the total; several say "included"', () => {
    const one = { ...ACTION, paid: ['carfax'], prices_usd: undefined, will: { carfax: 'paid_call' }, estimate_usd: 1 };
    expect(payLines(one).lines[0].usd).toBe(1);
    const two = { ...ACTION, prices_usd: undefined };
    expect(payLines(two).lines.map((l) => l.usd)).toEqual([null, null, 0]);
    expect(card(two)).toContain('included in the total');
    expect(card(two)).toContain('Confirm and pay $1.01');
  });

  it('an expired card, a card with nothing to pay and a card without a price offer no Confirm', () => {
    const old = card({ ...ACTION, expires_at: new Date(NOW - 1000).toISOString() });
    expect(old).not.toContain('Confirm and pay');
    expect(old).toContain('This offer has ended');
    const none = card({ ...ACTION, will: { carfax: 'not_configured', apiauctions: 'needs_role', ai_guarantee: 'not_configured' } });
    expect(none).not.toContain('Confirm and pay');
    expect(none).toContain('nothing to confirm');
    const unpriced = card({ ...ACTION, prices_usd: undefined, estimate_usd: null });
    expect(unpriced).not.toContain('Confirm and pay');
    expect(unpriced).toContain('could not be worked out');
  });
});

describe('messages', () => {
  it('the bubble carries no cost and no technical note; they sit behind the folded lookups', () => {
    const m: UiMessage = {
      id: '9', role: 'assistant', content: 'Resale is about **$9,850**.', status: 'ok', untraced: ['9,850'], costUsd: 0.0731,
      steps: [{ id: '1', name: 'car_facts', label: 'Car facts', state: 'done' }, { id: '2', name: 'resale_price', label: 'Resale price', state: 'done' }],
      actions: [],
    };
    for (const showCost of [false, true]) {
      const html = msg(m, { showCost });
      expect(html).not.toContain('0.0731');
      expect(html).not.toMatch(/could not be traced|double-check/i);
      expect(html).toContain('Checked 2 sources');
      expect(html).toContain('aria-expanded="false"');
    }
  });

  it('a failed answer says what happened in the reader\'s language and offers Try again on the newest one only', () => {
    const failed: UiMessage = { id: 'f', role: 'assistant', content: 'The resale price is', status: 'error', code: 'engine_failed', steps: [], actions: [] };
    expect(msg(failed)).toContain('The answer was interrupted.');
    expect(msg(failed)).toContain('Try again');
    expect(msg(failed, { last: false })).not.toContain('Try again');
    const capped: UiMessage = { id: 'c', role: 'assistant', content: '', status: 'refused', code: 'daily_cap_user', steps: [], actions: [] };
    const ka = msg(capped, { lang: 'ka' });
    expect(ka).toMatch(GEORGIAN);
    expect(ka).not.toMatch(/today|limit/i);
    expect(ka).not.toContain(DICT.ka.retry);
  });

  it('the confirmation line shows no report id', () => {
    const html = msg({ id: 's', role: 'assistant', content: `Confirmed by the person: a VIN report for ${VIN} with fresh carfax was started (report_id 5f2c9e1a-77). report_result reads it.`, status: 'ok', steps: [], actions: [] });
    expect(html).toContain('The report has started');
    expect(html).not.toContain('5f2c9e1a');
    expect(html).not.toContain('report_result');
  });

  it('the last question can be edited', () => {
    const q: UiMessage = { id: 'u', role: 'user', content: 'price?', status: 'ok', steps: [], actions: [] };
    expect(msg(q)).toContain('>Edit<');
    expect(msg(q, { last: false })).not.toContain('>Edit<');
  });

  it('lookups list their names and states', () => {
    const html = renderToStaticMarkup(<Steps lang="en" steps={[{ id: '1', name: 'car_facts', label: 'Car facts', state: 'done', ms: 300 }, { id: '2', name: 'users_overview', label: 'Users', state: 'refused' }]} />);
    expect(html).toContain('Car facts');
    expect(html).toContain('not available for your role');
  });
});

describe('answers render safely and readably', () => {
  it('only the app\'s own links are links, and they open inside the app', () => {
    const html = renderToStaticMarkup(<Markdown text={'See [the report](#/car/report/abc) or [this](https://evil.example).'} onLink={() => undefined} />);
    expect(html).toContain('href="/#/car/report/abc"');
    expect(html).not.toContain('evil.example"');
  });

  it('single line breaks, pipe tables and fenced code survive', () => {
    const text = 'Line one\nLine two\n\n| Part | Value |\n|---|---:|\n| Resale | $9,850 |\n| Bid limit | $4,200 |\n\n```\na  b\n```';
    const blocks = parseBlocks(text);
    expect(blocks.map((b) => b.t)).toEqual(['p', 'table', 'pre']);
    const html = renderToStaticMarkup(<Markdown text={text} onLink={() => undefined} />);
    expect(html).toContain('Line one<br/>Line two');
    expect(html).toContain('<table>');
    expect(html).toContain('<td class="num">$9,850</td>');
    expect(html).toContain('<pre class="md-pre"><code>a  b</code></pre>');
    expect(renderToStaticMarkup(<Markdown text={'<img src=x onerror=alert(1)>'} onLink={() => undefined} />)).not.toContain('<img');
  });
});

describe('screens', () => {
  const sidebar = (role: 'expert' | 'superadmin') =>
    renderToStaticMarkup(
      <Sidebar lang="en" items={[{ id: 'c1', title: 'Camry 2014', lang: 'en', created_at: '', updated_at: new Date().toISOString() }]} currentId="c1"
        me={{ id: 1, email: 'x@y.z', role }} leftUsd={null} theme="auto" listFailed={false} firstRef={createRef()} onNew={() => undefined}
        onPick={() => undefined} onRename={async () => true} onDelete={async () => true} onReload={() => undefined} onTheme={() => undefined} onClose={() => undefined} />,
    );
  it('every chat row has a visible ⋯ button (no hover needed); the role is in words', () => {
    for (const role of ['expert', 'superadmin'] as const) {
      const html = sidebar(role);
      expect(html).toContain('aria-label="More for “Camry 2014”"');
      expect(html).toContain('aria-current="page"');
    }
    expect(sidebar('superadmin')).toContain('Superadmin');
    expect(sidebar('expert')).not.toContain('>Delete<');
  });

  it('a new chat: the VIN box first, car questions once it is whole, admin questions only for admins', () => {
    const start = (role: 'expert' | 'superadmin', vin: string, tools: string[]) =>
      renderToStaticMarkup(<Start lang="en" vin={vin} onVin={() => undefined} status={status(tools)} role={role} disabled={false} onAsk={() => undefined} onOpenCar={() => undefined} vinRef={createRef()} />);
    const empty = start('expert', '', ALL);
    expect(empty).toContain('id="vin-input"');
    expect(empty).not.toContain('Price in Georgia');
    expect(empty).not.toContain('For administrators');
    expect(empty).toContain('it always asks before anything that costs money');
    const whole = start('expert', VIN, ALL);
    expect(whole).toContain('Price in Georgia');
    expect(whole).toContain('Looks like a VIN');
    expect(start('expert', '4T1BF1FK2EU33681O', ALL)).toContain('never has the letters I, O or Q');
    expect(start('superadmin', '', [...ALL, 'users_overview', 'service_health'])).toContain('Is everything in VIN Central running?');
    expect(empty).not.toMatch(/CarFax/);
  });

  it('signing in happens here, in both languages', () => {
    const en = renderToStaticMarkup(<SignInPage lang="en" mode="out" onLang={() => undefined} onDone={() => undefined} onRetry={() => undefined} />);
    expect(en).toContain('type="email"');
    expect(en).toContain('type="password"');
    const ka = renderToStaticMarkup(<SignInPage lang="ka" mode="out" onLang={() => undefined} onDone={() => undefined} onRetry={() => undefined} />);
    expect(ka).toContain(DICT.ka.signInTitle);
  });
});

describe('network', () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('confirm is a POST with the CSRF header and the conversation, to the action route', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    setFetch((async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return json(200, { report_id: 'r1', status: 'queued', link: '#/car/report/r1', action: ACTION });
    }) as unknown as typeof fetch);
    const r = await api.confirm(ACTION.id, 'c0ffee00-0000-4000-8000-000000000000');
    expect(r.report_id).toBe('r1');
    expect(seen[0].url).toBe(`/api/assistant/actions/${ACTION.id}/confirm`);
    expect(seen[0].init.method).toBe('POST');
    expect((seen[0].init.headers as Record<string, string>)['X-VC-Csrf']).toBe('1');
    expect(seen[0].init.credentials).toBe('include');
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ conversation_id: 'c0ffee00-0000-4000-8000-000000000000' });
  });

  it('rename is a PATCH of the title with the CSRF header', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    setFetch((async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return json(200, { id: 'c1', title: 'Camry', lang: 'en', created_at: '', updated_at: '' });
    }) as unknown as typeof fetch);
    expect((await api.rename('c1', 'Camry')).title).toBe('Camry');
    expect(seen[0].url).toBe('/api/assistant/conversations/c1');
    expect(seen[0].init.method).toBe('PATCH');
    expect((seen[0].init.headers as Record<string, string>)['X-VC-Csrf']).toBe('1');
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ title: 'Camry' });
  });

  it('an expired confirmation surfaces its reason', async () => {
    setFetch((async () => json(409, { code: 'already_finished', message: 'This confirmation has expired.', params: { reason: 'action_expired' } })) as unknown as typeof fetch);
    await expect(api.confirm(ACTION.id, null)).rejects.toMatchObject({ status: 409, reason: 'action_expired' });
  });

  it('a session that ends raises the sign-in dialog (not at boot); a dropped network is code "network"', async () => {
    const lost: string[] = [];
    setSessionLost((c) => lost.push(c));
    setFetch((async () => json(401, { code: 'session_expired', message: 'Session expired.' })) as unknown as typeof fetch);
    await expect(api.conversations()).rejects.toMatchObject({ status: 401, code: 'session_expired' });
    await expect(api.me()).rejects.toMatchObject({ status: 401 });
    await expect(streamChat({ message: 'x', lang: 'en' }, () => undefined, new AbortController().signal)).rejects.toBeInstanceOf(ApiError);
    expect(lost).toEqual(['session_expired', 'session_expired']);
    setFetch((async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch);
    await expect(api.status()).rejects.toMatchObject({ status: 0, code: 'network' });
  });
});
