'use strict';
// Audit: the rule table must equal docs/contracts/route-policy.json, in both directions. The backend image is built from
// apps/backend alone, so the table is a copy; this test is what keeps the copy honest. It needs the file: ROUTE_POLICY=<path>
// (tools/ci/P2.3.sh sets it to the release's docs/contracts/route-policy.json). Without it the test FAILS rather than skips: a
// silent skip is how a copy drifts.
//   ROUTE_POLICY=/path/route-policy.json node --test src/audit/test/policy.test.js      (needs `nest build` first)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { AUDIT_RULES } = require(path.join(__dirname, '..', '..', '..', 'dist', 'audit', 'audit-rules'));

const file = process.env.ROUTE_POLICY;

test('the audit rule table equals route-policy.json (every audited route, both directions)', () => {
  assert.ok(file && fs.existsSync(file), 'set ROUTE_POLICY to docs/contracts/route-policy.json');
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  const want = new Map();
  for (const r of [...policy.gateway, ...policy.native]) {
    if (r.audit && r.audit !== 'none') want.set(r.id, { method: r.method, path: r.path, cls: r.audit, param: r.audit_param });
  }
  const have = new Map(AUDIT_RULES.filter((r) => !r.extra).map((r) => [r.id, r]));
  const missing = [...want.keys()].filter((id) => !have.has(id));
  const unknown = [...have.keys()].filter((id) => !want.has(id));
  assert.deepEqual(missing, [], `in route-policy.json with an audit class but not in audit-rules.ts: ${missing.join(', ')}`);
  assert.deepEqual(unknown, [], `in audit-rules.ts but not audited by route-policy.json: ${unknown.join(', ')}`);
  for (const [id, w] of want) {
    const h = have.get(id);
    assert.equal(h.method, w.method, `${id} method`);
    assert.equal(h.path, w.path, `${id} path`);
    assert.equal(h.cls, w.cls, `${id} class`);
    if (w.cls === 'vin') assert.equal(h.param ?? 'vin', w.param ?? 'vin', `${id} VIN parameter`);
  }
});

test('the deliberate extra (ops.enqueue) is a route of the policy whose audit is none', () => {
  assert.ok(file && fs.existsSync(file), 'set ROUTE_POLICY');
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  const all = new Map([...policy.gateway, ...policy.native].map((r) => [r.id, r]));
  for (const r of AUDIT_RULES.filter((x) => x.extra)) {
    const p = all.get(r.id);
    assert.ok(p, `${r.id} is not in route-policy.json at all`);
    assert.equal(p.method, r.method);
    assert.equal(p.path, r.path);
    assert.equal(p.audit, 'none', `${r.id} is now audited by the policy: remove "extra" from audit-rules.ts`);
  }
});
