'use strict';
// The assistant's tables (ops/0300_assistant.sql) and AssistantStore against a REAL database: a SCRATCH copy of the stage
// database with the migrations applied (never the stage, demo or live database itself). HOST ONLY.
//   ASSISTANT_DB=<scratch db> PGHOST=... PGPORT=5434 PGUSER=vin_core PGPASSWORD=... node --test src/assistant/test/assistant.db.test.js
// Without ASSISTANT_DB the test is skipped (it needs a database).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DB = process.env.ASSISTANT_DB;
const skip = !DB ? 'set ASSISTANT_DB to a scratch database' : false;
const { Client } = require('pg');
const { AssistantStore } = require(path.join(__dirname, '..', '..', '..', 'dist', 'assistant', 'assistant.store'));

let client;
let store;
const U = 990001; // ids far from real users; removed at the end through ops.assistant_forget_user

test.before(async () => {
  if (skip) return;
  client = new Client({ database: DB, application_name: 'sp-chat1-db-test' });
  await client.connect();
  const who = await client.query('select current_database() as d');
  assert.notEqual(who.rows[0].d, 'vin_central_stage', 'never the stage database itself');
  assert.ok(!/^vin_central(_demo)?$/.test(who.rows[0].d), 'never the live or demo database');
  // AssistantStore takes a TypeORM DataSource; it only uses query(sql, params) -> rows.
  store = new AssistantStore({ query: (sql, params) => client.query(sql, params).then((r) => r.rows) });
  await client.query('select ops.assistant_forget_user($1)', [U]);
  await client.query('select ops.assistant_forget_user($1)', [U + 1]);
});
test.after(async () => {
  if (skip) return;
  await client.query('select ops.assistant_forget_user($1)', [U]);
  await client.query('select ops.assistant_forget_user($1)', [U + 1]);
  await client.end();
});

test('the contract row is there and the store says ready', { skip }, async () => {
  const r = await client.query(`select version from ops.contract where name = 'assistant'`);
  assert.equal(r.rows[0].version, 1);
  assert.equal(await store.ready(), true);
});

test('conversations and messages: owner only, newest first, messages in order', { skip }, async () => {
  const c = await store.createConversation({ userId: U, userRole: 'expert', title: 'Price of a Camry', lang: 'en' });
  assert.match(c.id, /^[0-9a-f-]{36}$/);
  assert.equal((await store.getConversation(c.id, U)).title, 'Price of a Camry');
  assert.equal(await store.getConversation(c.id, U + 1), null, 'another user cannot read it');
  assert.equal(await store.getConversation('not-a-uuid', U), null);
  const m1 = await store.addMessage({ conversationId: c.id, userId: U, role: 'user', content: 'q' });
  const m2 = await store.addMessage({ conversationId: c.id, userId: U, role: 'assistant', content: 'a', tools: [{ name: 'resale_price' }], costUsd: 0.0123, meta: { untraced: [] } });
  assert.ok(Number(m2) > Number(m1));
  const msgs = await store.listMessages(c.id, 10);
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant']);
  assert.equal(msgs[1].cost_usd, 0.0123);
  assert.deepEqual(msgs[1].tools, [{ name: 'resale_price' }]);
  await store.touchConversation(c.id);
  assert.equal((await store.listConversations(U, 10))[0].id, c.id);
  assert.deepEqual(await store.listConversations(U + 1, 10), []);
});

test('the audit is append-only; spend sums per user and in total; the usage view', { skip }, async () => {
  const before = await store.spentToday(null, 'Asia/Tbilisi');
  const base = { rid: 't', userEmail: 'db-test@sp-chat1-e2e.invalid', conversationId: null, messageId: null };
  await store.audit({ ...base, userId: U, userRole: 'expert', kind: 'question', text: 'q' });
  await store.audit({ ...base, userId: U, userRole: 'expert', kind: 'model_call', engine: 'fake', model: 'fake-engine', inputTokens: 100, outputTokens: 10, costUsd: 0.25 });
  await store.audit({ ...base, userId: U + 1, userRole: 'admin', kind: 'tool_call', toolName: 'users_overview', toolArgs: {}, toolStatus: 200, toolMs: 5, costUsd: 0 });
  await store.audit({ ...base, userId: U + 1, userRole: 'admin', kind: 'model_call', costUsd: 0.5 });
  assert.equal(await store.spentToday(U, 'Asia/Tbilisi'), 0.25);
  assert.equal(await store.spentToday(U + 1, 'UTC'), 0.5);
  assert.ok(Math.abs((await store.spentToday(null, 'Asia/Tbilisi')) - before - 0.75) < 1e-9);
  const usage = await store.usageToday('Asia/Tbilisi');
  const mine = usage.find((u) => Number(u.user_id) === U);
  assert.equal(mine.questions, 1);
  assert.equal(Number(mine.cost_usd), 0.25);
  for (const sql of [`update ops.assistant_audit set cost_usd = 0 where user_id = ${U}`, `delete from ops.assistant_audit where user_id = ${U}`, 'truncate ops.assistant_audit']) {
    await assert.rejects(() => client.query(sql), (e) => e.code === '42501', sql);
  }
  await assert.rejects(() => client.query(`insert into ops.assistant_audit (user_id, user_email, user_role, kind) values (${U}, 'x', 'guest', 'question')`), (e) => e.code === '23514', 'role check');
  await assert.rejects(() => client.query(`insert into ops.assistant_audit (user_id, user_email, user_role, kind) values (${U}, 'x', 'expert', 'anything')`), (e) => e.code === '23514', 'kind check');
});

test('ops.assistant_forget_user removes one user\'s conversations, messages and audit rows, and nobody else\'s', { skip }, async () => {
  const c = await store.createConversation({ userId: U + 1, userRole: 'admin', title: 'x', lang: 'ka' });
  await store.addMessage({ conversationId: c.id, userId: U + 1, role: 'user', content: 'x' });
  const n = Number((await client.query('select ops.assistant_forget_user($1) as n', [U + 1])).rows[0].n);
  assert.ok(n >= 2);
  assert.equal(Number((await client.query('select count(*) from ops.assistant_conversation where user_id = $1', [U + 1])).rows[0].count), 0);
  assert.equal(Number((await client.query('select count(*) from ops.assistant_message where user_id = $1', [U + 1])).rows[0].count), 0);
  assert.ok(Number((await client.query('select count(*) from ops.assistant_audit where user_id = $1', [U])).rows[0].count) > 0, 'the other user is untouched');
  // the flag is transaction-local: right after, a plain delete is refused again
  await assert.rejects(() => client.query(`delete from ops.assistant_audit where user_id = ${U}`), (e) => e.code === '42501');
});
