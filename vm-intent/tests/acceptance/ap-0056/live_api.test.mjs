// AP-0056 acceptance, live half (criterion 6): after moving VsphereProvider onto RoutedProvider, the staging server
// behaves as before. The load test (60 VMs, 3 failing on purpose) ends with 57 RUNNING and 3 FAILED; the API contract
// test passes every check; GET /api/v2/vms lists the built VMs (vsphere ones included) and GET /api/v2/vms/{specHash}
// returns the same record.
// Builds about 65 simulated VMs per run (the load-test VMs stay in the inventory, as they do for any load test run).
// The contract test needs Python with openapi-core and requests (set PYTHON to choose the interpreter).
//
//   node --test tests/acceptance/ap-0056/live_api.test.mjs      (VMINTENT_API defaults to http://127.0.0.1:19060)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.VMINTENT_API || 'http://127.0.0.1:19060').replace(/\/+$/, '');
const AUTH = process.env.VMINTENT_TOKEN ? { Authorization: 'Bearer ' + process.env.VMINTENT_TOKEN } : {};
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

async function call(method, path) {
  const res = await fetch(BASE + path, { method, headers: { Accept: 'application/json', ...AUTH } });
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : undefined; } catch { body = undefined; }
  return { status: res.status, text, body };
}

test('the server is up and serves its OpenAPI document', async () => {
  const r = await call('GET', '/v3/api-docs');
  assert.equal(r.status, 200, `GET /v3/api-docs: ${r.status} ${r.text.slice(0, 200)}`);
  assert.ok(r.body?.paths?.['/api/v2/vms'], 'the document has no /api/v2/vms path');
  assert.ok(r.body?.paths?.['/api/v2/vms/{specHash}'], 'the document has no /api/v2/vms/{specHash} path');
});

let startedAt;
test('criterion 6: the load test (60 VMs, 3 failing on purpose) ends with 57 RUNNING and 3 failed', { timeout: 1_500_000 }, () => {
  const out = join(mkdtempSync(join(tmpdir(), 'ap0056-')), 'report.json');
  startedAt = Date.now();
  const r = spawnSync(process.execPath, [join(ROOT, 'loadtest', 'run-loadtest.mjs'),
    '--count', '60', '--shard', '60', '--fail', '3', '--api', BASE, '--out', out], {
    cwd: ROOT, encoding: 'utf8', timeout: 1_400_000,
  });
  assert.ok(!r.error, `could not run the load test: ${r.error?.message}`);
  const log = (r.stdout || '') + (r.stderr || '');
  let report;
  try { report = JSON.parse(readFileSync(out, 'utf8')); } catch { assert.fail(`the load test wrote no report (exit ${r.status}):\n${log.slice(-1500)}`); }
  // The script's own PASS also needs 90% of the builds in flight at once, which is about timing, not behaviour; the
  // requirement is that every VM reaches RUNNING or the expected failure.
  assert.equal(report.requested, 60);
  assert.equal(report.accepted, 60, `the batch accepted ${report.accepted} of 60:\n${log.slice(-800)}`);
  assert.equal(report.running, 57, `${report.running} VMs running, expected 57:\n${log.slice(-800)}`);
  assert.equal(report.failed, 3, `${report.failed} VMs failed, expected the 3 on purpose:\n${log.slice(-800)}`);
  assert.equal(report.duplicate ?? 0, 0, 'no duplicates');
  if (Array.isArray(report.failuresSample) && report.failuresSample.length) {
    for (const f of report.failuresSample) {
      assert.match(JSON.stringify(f), /Simulated boot failure/, `a failure that isn't the simulated boot failure: ${JSON.stringify(f).slice(0, 300)}`);
    }
  }
});

test('criterion 6: the API contract test passes every check', { timeout: 1_500_000 }, () => {
  const r = spawnSync(PYTHON, [join(ROOT, 'tests', 'api_contract_test.py'), BASE], {
    cwd: ROOT, encoding: 'utf8', timeout: 1_400_000, env: { ...process.env, PYTHONUNBUFFERED: '1' },
  });
  assert.ok(!r.error, `could not run ${PYTHON}: ${r.error?.message}`);
  const out = (r.stdout || '') + (r.stderr || '');
  assert.doesNotMatch(out, /No module named/, 'openapi-core and requests must be installed: ' + out.slice(-400));
  const lines = out.split(/\r?\n/);
  assert.deepEqual(lines.filter((l) => l.startsWith('FAIL ')), [], 'no check failed:\n' + out.slice(-3000));
  const passed = lines.filter((l) => l.startsWith('PASS ')).map((l) => l.slice(5));
  assert.ok(passed.some((p) => /^getVm\b(?!:)/.test(p)), `the getVm check on a built VM ran and passed:\n${passed.join('\n')}`);
  assert.ok(passed.some((p) => /^listVms\b/.test(p)), 'the listVms check ran and passed');
  const m = /(\d+)\/(\d+) checks passed/.exec(out);
  assert.ok(m, 'the script prints its "N/M checks passed" summary: ' + out.slice(-1000));
  assert.equal(m[1], m[2], `every check passed: ${m[0]}`);
  assert.ok(Number(m[2]) > 0);
  assert.equal(r.status, 0, `the script exits 0 (exit ${r.status}): ${out.slice(-1000)}`);
});

test('criterion 6: GET /api/v2/vms lists RUNNING vsphere VMs and GET /api/v2/vms/{specHash} returns the same record', { timeout: 120_000 }, async () => {
  const list = await call('GET', '/api/v2/vms');
  assert.equal(list.status, 200, `GET /api/v2/vms: ${list.status} ${list.text.slice(0, 300)}`);
  assert.ok(Array.isArray(list.body), `not a list: ${list.text.slice(0, 300)}`);
  for (const v of list.body) {
    assert.match(v.specHash, /^[0-9a-f]{64}$/, `bad specHash in the list: ${JSON.stringify(v).slice(0, 200)}`);
    assert.ok(v.spec && typeof v.spec.name === 'string', 'a listed VM has no spec.name');
    assert.ok(['PROVISIONING', 'RUNNING', 'FAILED', 'DELETED', 'MISSING'].includes(v.state), `unknown state ${v.state}`);
  }
  // The load test's VMs ("lt-<yymmddhhmm>-nnnnn"; vsphere is every fourth) from this run are RUNNING.
  // The list is newest first, so the first load-test VM in it belongs to the latest run (the one just made).
  const lt = list.body.filter((v) => /^lt-\d{10}-\d{5}$/.test(v.spec.name));
  assert.ok(lt.length > 0, 'the list has no load-test VM (lt-<run>-nnnnn)');
  const run = lt[0].spec.name.split('-')[1];
  const mine = lt.filter((v) => v.spec.name.split('-')[1] === run);
  assert.equal(mine.length, 57, `the list has ${mine.length} VMs of load-test run ${run} (expected the 57 that should build)`);
  const vs = mine.filter((v) => v.spec.provider === 'vsphere' && v.state === 'RUNNING');
  assert.ok(vs.length >= 10, `${vs.length} RUNNING vsphere load-test VMs in the list; expected about 15`);
  assert.ok(mine.filter((v) => v.state === 'RUNNING').length >= 57, 'fewer than 57 of this run\'s VMs are RUNNING');

  const pick = vs[0];
  const one = await call('GET', `/api/v2/vms/${pick.specHash}`);
  assert.equal(one.status, 200, `GET /api/v2/vms/${pick.specHash}: ${one.status} ${one.text.slice(0, 300)}`);
  assert.equal(one.body.specHash, pick.specHash);
  assert.equal(one.body.state, 'RUNNING');
  assert.equal(one.body.spec.name, pick.spec.name);
  assert.equal(one.body.spec.provider, 'vsphere');
  assert.ok(one.body.result, 'a RUNNING VM has a result');
  assert.deepEqual(one.body.result, pick.result, 'the record from GET /vms/{specHash} differs from the list entry');

  // The same checks for a VM of each other provider.
  for (const p of ['aws', 'azure', 'gcp']) {
    const v = mine.find((x) => x.spec.provider === p && x.state === 'RUNNING');
    assert.ok(v, `no RUNNING ${p} load-test VM in the list`);
    const g = await call('GET', `/api/v2/vms/${v.specHash}`);
    assert.equal(g.status, 200, `GET /api/v2/vms/${v.specHash} (${p}): ${g.status}`);
    assert.equal(g.body.state, 'RUNNING');
  }
});

test('criterion 6: GET /api/v2/vms/{specHash} still answers 400 for a malformed hash and 404 for an unknown one', async () => {
  const bad = await call('GET', '/api/v2/vms/abc');
  assert.equal(bad.status, 400, `malformed hash: ${bad.status} ${bad.text.slice(0, 200)}`);
  const unknown = await call('GET', '/api/v2/vms/' + '0'.repeat(64));
  assert.equal(unknown.status, 404, `unknown hash: ${unknown.status} ${unknown.text.slice(0, 200)}`);
});
