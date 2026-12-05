// AP-0066 acceptance, live half: this requirement adds a backend test class and docs only, so the running server must
// still be up and serve its OpenAPI document. Nothing is built.
//
//   node --test tests/acceptance/ap-0066/live_api.test.mjs      (VMINTENT_API defaults to http://127.0.0.1:19060)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.VMINTENT_API || 'http://127.0.0.1:19060').replace(/\/+$/, '');
const AUTH = process.env.VMINTENT_TOKEN ? { Authorization: 'Bearer ' + process.env.VMINTENT_TOKEN } : {};

test('the server is up and serves its OpenAPI document', async () => {
  const res = await fetch(BASE + '/v3/api-docs', { headers: { Accept: 'application/json', ...AUTH } });
  assert.equal(res.status, 200, 'GET /v3/api-docs: ' + res.status);
  const doc = await res.json();
  assert.ok(doc.openapi, 'no "openapi" version in the document');
  assert.ok(Object.keys(doc.paths ?? {}).length > 0, 'the document has no paths');
});
