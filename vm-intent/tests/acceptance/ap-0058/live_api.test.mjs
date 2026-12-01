// AP-0058 acceptance, live half (criterion 7): nothing changes on a running server.
//   - POST /api/v2/interpret with 'a small ubuntu server on aws called web-01' still interprets to provider aws.
//   - A spec with provider 'proxmox' is still rejected with an "Unknown platform" problem (sent as the only item of
//     POST /api/v2/batches, which validates before anything starts, so nothing is built).
//   - The inventory report (GET /api/v2/inventory if the server has it, otherwise GET /api/v2/inventory-checks; a check
//     is started if there is none yet) has findings for exactly vsphere, aws, azure and gcp.
//   - The OpenAPI document still lists the same four providers for VmSpec.provider.
//
//   node --test tests/acceptance/ap-0058/live_api.test.mjs      (VMINTENT_API defaults to http://127.0.0.1:19080)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.VMINTENT_API || 'http://127.0.0.1:19080').replace(/\/+$/, '');
const AUTH = process.env.VMINTENT_TOKEN ? { Authorization: 'Bearer ' + process.env.VMINTENT_TOKEN } : {};
const FOUR = ['vsphere', 'aws', 'azure', 'gcp'];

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

test('the server is up and serves its OpenAPI document', async () => {
  const r = await call('GET', '/v3/api-docs');
  assert.equal(r.status, 200, `GET /v3/api-docs: ${r.status} ${r.text.slice(0, 200)}`);
  assert.ok(r.body?.paths?.['/api/v2/interpret'], 'no /api/v2/interpret path');
});

test('criterion 7: the OpenAPI document still lists exactly vsphere, aws, azure, gcp as VmSpec providers', async () => {
  const r = await call('GET', '/v3/api-docs');
  const provider = r.body?.components?.schemas?.VmSpec?.properties?.provider;
  assert.ok(provider, 'VmSpec has no provider property in the document');
  assert.deepEqual(provider.enum, FOUR);
});

test("criterion 7: 'a small ubuntu server on aws called web-01' still interprets to provider aws", async () => {
  const r = await call('POST', '/api/v2/interpret', { text: 'a small ubuntu server on aws called web-01' });
  assert.equal(r.status, 200, `interpret: ${r.status} ${r.text.slice(0, 300)}`);
  assert.ok(r.body?.spec, `no spec in the answer (question: ${r.body?.question}): ${r.text.slice(0, 300)}`);
  assert.equal(r.body.spec.provider, 'aws');
  assert.equal(r.body.spec.name, 'web-01');
  assert.equal(r.body.spec.os, 'ubuntu');
  assert.ok(!r.body.question, `unexpected question: ${JSON.stringify(r.body.question)}`);
  assert.match(r.body.specHash ?? '', /^[0-9a-f]{64}$/);
  assert.match(r.body.summary ?? '', /\bAWS\b/, `summary: ${r.body.summary}`);
});

test('criterion 7: the other three providers are still understood by their words', async () => {
  const cases = [['vsphere', 'a small ubuntu server on vmware called db-01'], ['azure', 'a small ubuntu server on azure called db-02'],
    ['gcp', 'a small ubuntu server on gcp called db-03']];
  for (const [provider, text] of cases) {
    const r = await call('POST', '/api/v2/interpret', { text });
    assert.equal(r.status, 200, `${text}: ${r.status} ${r.text.slice(0, 200)}`);
    assert.equal(r.body?.spec?.provider, provider, `${text} -> ${JSON.stringify(r.body?.spec?.provider)} (question: ${r.body?.question})`);
  }
});

test("criterion 7: a spec with provider 'proxmox' is still rejected with an Unknown platform problem", async () => {
  const spec = { name: 'px-01', provider: 'proxmox', region: 'us-east', vcpu: 2, memoryGiB: 4, os: 'ubuntu', osVersion: '24.04',
    diskGiB: 50, diskTier: 'ssd', env: 'dev', ttlDays: 7, publicIp: false };
  const r = await call('POST', '/api/v2/batches', { items: [{ spec }], requestedBy: 'ap-0058-acceptance' });
  assert.equal(r.status, 400, `batch with a proxmox spec: ${r.status} ${r.text.slice(0, 300)}`);
  const reasons = (r.body?.rejected ?? []).map((x) => x.reason).join(' | ');
  assert.match(reasons, /Unknown platform 'proxmox'/, `rejected: ${r.text.slice(0, 400)}`);
});

test("criterion 7: plain English naming proxmox does not produce a proxmox spec", async () => {
  const r = await call('POST', '/api/v2/interpret', { text: 'a small ubuntu server on proxmox called px-02' });
  assert.equal(r.status, 200, `${r.status} ${r.text.slice(0, 200)}`);
  assert.notEqual(r.body?.spec?.provider, 'proxmox');
});

test('criterion 7: the inventory report has findings for exactly vsphere, aws, azure and gcp', { timeout: 400_000 }, async () => {
  let report;
  const legacy = await call('GET', '/api/v2/inventory');
  if (legacy.status === 200 && legacy.body) {
    report = Array.isArray(legacy.body) ? legacy.body[0] : legacy.body;
  } else {
    let list = await call('GET', '/api/v2/inventory-checks?limit=1');
    assert.equal(list.status, 200, `GET /api/v2/inventory-checks: ${list.status} ${list.text.slice(0, 200)}`);
    if (!Array.isArray(list.body) || list.body.length === 0) {
      const start = await call('POST', '/api/v2/inventory-checks');
      assert.equal(start.status, 202, `POST /api/v2/inventory-checks: ${start.status} ${start.text.slice(0, 200)}`);
      const deadline = Date.now() + 300_000;
      while (Date.now() < deadline) {
        await sleep(3000);
        list = await call('GET', '/api/v2/inventory-checks?limit=1');
        if (Array.isArray(list.body) && list.body.length > 0) break;
      }
    }
    assert.ok(Array.isArray(list.body) && list.body.length > 0, 'no inventory report appeared within 5 minutes');
    report = list.body[0];
  }
  const findings = report?.findings;
  assert.ok(Array.isArray(findings), `no findings in the report: ${JSON.stringify(report).slice(0, 300)}`);
  assert.deepEqual(findings.map((f) => f.provider), FOUR, 'findings are for the four providers, in order');
});
