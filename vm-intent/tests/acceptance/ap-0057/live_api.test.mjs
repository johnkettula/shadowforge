// AP-0057 acceptance, live half (criterion 5): AzureArmBackend isn't routed to by anything yet, so the staging server
// behaves as before. The API contract test passes every check, and an Azure spec still builds on the simulator
// (an "az-vm-" ID, not an "arm:" one) and is served by GET /api/v2/vms/{specHash}.
// The contract test needs Python with openapi-core and requests (set PYTHON to choose the interpreter).
//
//   node --test tests/acceptance/ap-0057/live_api.test.mjs      (VMINTENT_API defaults to http://127.0.0.1:19070)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.VMINTENT_API || 'http://127.0.0.1:19070').replace(/\/+$/, '');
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

test('criterion 5: the API contract test passes every check', { timeout: 1_500_000 }, () => {
  const r = spawnSync(PYTHON, [join(ROOT, 'tests', 'api_contract_test.py'), BASE], {
    cwd: ROOT, encoding: 'utf8', timeout: 1_400_000, env: { ...process.env, PYTHONUNBUFFERED: '1' },
  });
  assert.ok(!r.error, `could not run ${PYTHON}: ${r.error?.message}`);
  const out = (r.stdout || '') + (r.stderr || '');
  assert.doesNotMatch(out, /No module named/, 'openapi-core and requests must be installed: ' + out.slice(-400));
  const lines = out.split(/\r?\n/);
  assert.deepEqual(lines.filter((l) => l.startsWith('FAIL ')), [], 'no check failed:\n' + out.slice(-3000));
  const m = /(\d+)\/(\d+) checks passed/.exec(out);
  assert.ok(m, 'the script prints its "N/M checks passed" summary: ' + out.slice(-1000));
  assert.equal(m[1], m[2], `every check passed: ${m[0]}`);
  assert.ok(Number(m[2]) > 0);
  assert.equal(r.status, 0, `the script exits 0 (exit ${r.status}): ${out.slice(-1000)}`);
});

test('criterion 5: GET /api/v2/vms/{specHash} still answers 400 for a malformed hash and 404 for an unknown one', async () => {
  const bad = await call('GET', '/api/v2/vms/abc');
  assert.equal(bad.status, 400, `malformed hash: ${bad.status} ${bad.text.slice(0, 200)}`);
  const unknown = await call('GET', '/api/v2/vms/' + '0'.repeat(64));
  assert.equal(unknown.status, 404, `unknown hash: ${unknown.status} ${unknown.text.slice(0, 200)}`);
});

test('criterion 5: the inventory lists only known states, and no Azure VM carries an arm: ID (nothing routes to AzureArmBackend)', async () => {
  const list = await call('GET', '/api/v2/vms');
  assert.equal(list.status, 200, `GET /api/v2/vms: ${list.status} ${list.text.slice(0, 300)}`);
  assert.ok(Array.isArray(list.body), `not a list: ${list.text.slice(0, 300)}`);
  for (const v of list.body) {
    assert.ok(['PROVISIONING', 'RUNNING', 'FAILED', 'DELETED', 'MISSING'].includes(v.state), `unknown state ${v.state}`);
    if (v.spec?.provider === 'azure' && v.state === 'RUNNING') {
      const id = JSON.stringify(v.result ?? {});
      assert.doesNotMatch(id, /"arm:/, `an azure VM was built through AzureArmBackend: ${id.slice(0, 200)}`);
    }
  }
});
