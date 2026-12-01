// AP-0059 acceptance, live half (criterion 5): nothing changes on a running server.
//   - POST /api/v2/inventory-checks (ADMIN; a token is sent if VMINTENT_TOKEN is set) answers 202 with a checkId, and
//     GET /api/v2/inventory-checks then returns that report with one finding per provider in Providers.ALL (vsphere, aws,
//     azure, gcp today), in that order, each with the same fields as before.
//   - GET /v3/api-docs is unchanged: it equals the committed docs/openapi.json (the snapshot the build already guards)
//     and still describes the inventory endpoints and the InventoryFinding / InventoryReport schemas as before.
//
//   node --test tests/acceptance/ap-0059/live_api.test.mjs      (VMINTENT_API defaults to http://127.0.0.1:19090)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.VMINTENT_API || 'http://127.0.0.1:19090').replace(/\/+$/, '');
const AUTH = process.env.VMINTENT_TOKEN ? { Authorization: 'Bearer ' + process.env.VMINTENT_TOKEN } : {};
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const FOUR = ['vsphere', 'aws', 'azure', 'gcp'];
const FINDING_FIELDS = ['provider', 'note', 'recordedRunning', 'inCloud', 'missing', 'orphans'];
const REPORT_FIELDS = ['checkId', 'startedAt', 'finishedAt', 'missingCount', 'orphanCount', 'findings'];

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...AUTH },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, text, body: json };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One check is started and shared by the tests below.
let started;
async function theCheck() {
  started ??= (async () => {
    const start = await call('POST', '/api/v2/inventory-checks');
    assert.equal(start.status, 202, `POST /api/v2/inventory-checks: ${start.status} ${start.text.slice(0, 200)}`);
    const id = start.body?.checkId;
    assert.match(id ?? '', /^inventory-check-manual-\d+$/, `no checkId in ${start.text.slice(0, 200)}`);
    const deadline = Date.now() + 300_000;
    let last = '';
    while (Date.now() < deadline) {
      await sleep(2000);
      const list = await call('GET', '/api/v2/inventory-checks?limit=50');
      assert.equal(list.status, 200, `GET /api/v2/inventory-checks: ${list.status} ${list.text.slice(0, 200)}`);
      assert.ok(Array.isArray(list.body), `not a list: ${list.text.slice(0, 200)}`);
      last = list.text.slice(0, 300);
      const mine = list.body.find((r) => r.checkId === id);
      if (mine) return { id, report: mine, all: list.body };
    }
    assert.fail(`the check ${id} produced no report within 5 minutes (latest: ${last})`);
  })();
  return started;
}

test('the server is up and serves its OpenAPI document', async () => {
  const r = await call('GET', '/v3/api-docs');
  assert.equal(r.status, 200, `GET /v3/api-docs: ${r.status} ${r.text.slice(0, 200)}`);
  assert.ok(r.body?.paths?.['/api/v2/inventory-checks'], 'no /api/v2/inventory-checks path');
});

test('criterion 5: a new inventory check reports one finding per provider, vsphere, aws, azure, gcp, in order', { timeout: 330_000 }, async () => {
  const { report } = await theCheck();
  assert.ok(Array.isArray(report.findings), `no findings: ${JSON.stringify(report).slice(0, 300)}`);
  assert.deepEqual(report.findings.map((f) => f.provider), FOUR);
});

test('criterion 5: the report and its findings have the same fields as before', { timeout: 330_000 }, async () => {
  const { report } = await theCheck();
  for (const k of REPORT_FIELDS) assert.ok(k in report, `report has no ${k}: ${Object.keys(report)}`);
  assert.deepEqual(Object.keys(report).sort(), [...REPORT_FIELDS].sort());
  assert.ok(!Number.isNaN(Date.parse(report.startedAt)) && !Number.isNaN(Date.parse(report.finishedAt)));
  assert.ok(Date.parse(report.finishedAt) >= Date.parse(report.startedAt));
  for (const f of report.findings) {
    assert.deepEqual(Object.keys(f).sort(), [...FINDING_FIELDS].sort(), `finding for ${f.provider}`);
    assert.equal(typeof f.provider, 'string');
    assert.equal(typeof f.note, 'string');
    assert.ok(Number.isInteger(f.recordedRunning) && Number.isInteger(f.inCloud));
    assert.ok(Array.isArray(f.missing) && Array.isArray(f.orphans));
  }
  const missing = report.findings.reduce((n, f) => n + f.missing.length, 0);
  const orphans = report.findings.reduce((n, f) => n + f.orphans.length, 0);
  assert.equal(report.missingCount, missing, 'missingCount is the sum over the findings');
  assert.equal(report.orphanCount, orphans, 'orphanCount is the sum over the findings');
});

test('criterion 5: a second check gives the same providers in the same order', { timeout: 700_000 }, async () => {
  const first = await theCheck();
  const start = await call('POST', '/api/v2/inventory-checks');
  assert.equal(start.status, 202, `${start.status} ${start.text.slice(0, 200)}`);
  const id = start.body?.checkId;
  assert.notEqual(id, first.id);
  const deadline = Date.now() + 300_000;
  let mine;
  while (Date.now() < deadline && !mine) {
    await sleep(2000);
    const list = await call('GET', '/api/v2/inventory-checks?limit=50');
    mine = Array.isArray(list.body) ? list.body.find((r) => r.checkId === id) : undefined;
  }
  assert.ok(mine, `the second check ${id} produced no report within 5 minutes`);
  assert.deepEqual(mine.findings.map((f) => f.provider), FOUR);
});

test('criterion 5: GET /v3/api-docs equals the committed docs/openapi.json', async () => {
  const live = await call('GET', '/v3/api-docs');
  assert.equal(live.status, 200);
  const snapshot = JSON.parse(readFileSync(resolve(ROOT, 'docs', 'openapi.json'), 'utf8'));
  // The server's address in "servers" depends on where it runs; everything else must be identical.
  const strip = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.servers; return c; };
  assert.deepEqual(strip(live.body), strip(snapshot));
});

test('criterion 5: the OpenAPI document still describes the inventory endpoints and schemas', async () => {
  const r = await call('GET', '/v3/api-docs');
  const get = r.body.paths['/api/v2/inventory-checks']?.get;
  const post = r.body.paths['/api/v2/inventory-checks']?.post;
  assert.equal(get?.operationId, 'listInventoryChecks');
  assert.equal(post?.operationId, 'runInventoryCheck');
  assert.ok(post.responses?.['202'], 'POST has no 202 response');
  const finding = r.body.components?.schemas?.InventoryFinding;
  assert.deepEqual(Object.keys(finding?.properties ?? {}).sort(), [...FINDING_FIELDS].sort());
  assert.deepEqual(Object.keys(r.body.components?.schemas?.InventoryReport?.properties ?? {}).sort(), [...REPORT_FIELDS].sort());
});
