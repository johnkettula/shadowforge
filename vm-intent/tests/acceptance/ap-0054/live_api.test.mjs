// AP-0054 acceptance, live half: the batch API the new docs describe is what the running server does. The OpenAPI
// document has the optional shardSize and maxInFlightPerShard request fields and the accepted, sameInBatch, rejected
// and shards response fields, and a batch with no item left to build returns 400 (with the rejected list when items
// were rejected). Only requests that build nothing are sent.
//
//   node --test tests/acceptance/ap-0054/live_api.test.mjs      (VMINTENT_API defaults to http://127.0.0.1:19040)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.VMINTENT_API || 'http://127.0.0.1:19040').replace(/\/+$/, '');
const AUTH = process.env.VMINTENT_TOKEN ? { Authorization: 'Bearer ' + process.env.VMINTENT_TOKEN } : {};

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...AUTH },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, text, body: json };
}

/** Resolve a $ref like #/components/schemas/X in the document. */
const deref = (doc, s) => (s?.$ref ? doc.components.schemas[s.$ref.split('/').pop()] : s);

test('the OpenAPI document describes the batch request and response fields the docs name', async () => {
  const r = await call('GET', '/v3/api-docs');
  assert.equal(r.status, 200, 'GET /v3/api-docs: ' + r.status);
  const op = r.body?.paths?.['/api/v2/batches']?.post;
  assert.ok(op, 'no POST /api/v2/batches');
  const req = deref(r.body, op.requestBody?.content?.['application/json']?.schema);
  assert.ok(req?.properties, 'the request body has no schema');
  for (const f of ['shardSize', 'maxInFlightPerShard', 'items']) assert.ok(req.properties[f], 'request has no ' + f);
  assert.ok(!(req.required ?? []).includes('shardSize'), 'shardSize should be optional');
  assert.ok(!(req.required ?? []).includes('maxInFlightPerShard'), 'maxInFlightPerShard should be optional');
  const ok = deref(r.body, op.responses?.['202']?.content?.['application/json']?.schema);
  assert.ok(ok?.properties, 'the 202 response has no schema');
  for (const f of ['batchId', 'accepted', 'sameInBatch', 'rejected', 'shards']) {
    assert.ok(ok.properties[f], 'the 202 response has no ' + f);
  }
  assert.ok(op.responses?.['400'], 'POST /api/v2/batches has no documented 400');
});

test('a batch with no items returns 400', async () => {
  const r = await call('POST', '/api/v2/batches', { requestedBy: 'ap-0054-test', items: [] });
  assert.equal(r.status, 400, 'empty items: ' + r.status + ' ' + r.text.slice(0, 300));
});

test('a batch whose only item is rejected returns 400 with a rejected list of {index, reason}', async () => {
  const r = await call('POST', '/api/v2/batches', {
    requestedBy: 'ap-0054-test',
    shardSize: 5000,            // out of range: clamped, never an error by itself
    maxInFlightPerShard: 0,
    items: [{ spec: { name: 'Bad_Name!', provider: 'aws', region: 'us-east', vcpu: 2, memoryGiB: 4,
      os: 'ubuntu', osVersion: '24.04', diskGiB: 20, diskTier: 'ssd', env: 'dev', ttlDays: 1, publicIp: false } }],
  });
  assert.equal(r.status, 400, 'all items rejected: ' + r.status + ' ' + r.text.slice(0, 300));
  const list = r.body?.rejected;
  assert.ok(Array.isArray(list) && list.length === 1, 'no rejected list in the error body: ' + r.text.slice(0, 300));
  assert.equal(list[0].index, 0, 'rejected[0].index is the 0-based position in items');
  assert.equal(typeof list[0].reason, 'string');
  assert.ok(list[0].reason.length > 0, 'rejected[0].reason is empty');
});
