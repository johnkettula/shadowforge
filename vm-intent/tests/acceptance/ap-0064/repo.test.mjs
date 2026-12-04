// AP-0064 acceptance, repository half (criteria 1-5): the daily docs pass of 2026-12-04. README.md's code map names
// Catalog.tsx next to App.tsx and api.ts for frontend/src/, and says what AzureArmBackend does now (creates, describes
// and deletes one VM, lists the VMs tagged vm-intent=managed, resize/power/snapshot fail with NotSupported until Azure
// part B, not connected to builds yet, docs/AZURE.md); README's date moves to 2026-12-04; no other date, and no code,
// changes.
//
// "This requirement's kept commits" are the non-merge commits whose subject starts with "AP-0064: Daily docs
// 2026-12-04" (the pipeline's own "acceptance tests" and "record the requirement" commits never do). Files are read
// with git show at the newest kept commit, and "before" means the parent of the oldest kept commit, so later
// requirements can change these files freely. Only sources are read, never build outputs.
//
//   node --test tests/acceptance/ap-0064/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0064';
const PREFIX = ID + ': Daily docs 2026-12-04';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const README = 'README.md';
const TICK = String.fromCharCode(96);

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const isPipeline = (s) => /^AP-\d+: (acceptance tests|record the requirement)/.test(s);
const COMMITS = git(['log', '--no-merges', '--reverse', '--format=%H %s', '--grep', '^' + ID + ':']).split('\n')
  .filter(Boolean).map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }))
  .filter((c) => c.subject.startsWith(PREFIX) && !isPipeline(c.subject)).map((c) => c.sha);
const NEWEST = COMMITS[COMMITS.length - 1];
const BEFORE = COMMITS.length ? git(['rev-parse', COMMITS[0] + '^']).trim() : null;

function at(sha, rel) {
  try { return git(['show', sha + ':vm-intent/' + rel]).replace(/\r\n/g, '\n'); } catch { return null; }
}
function now(rel) {
  assert.ok(NEWEST, 'no commit subject starts with "' + PREFIX + '"');
  const t = at(NEWEST, rel);
  assert.ok(t !== null, rel + " doesn't exist at " + NEWEST.slice(0, 8));
  return t;
}
const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** The lines of README's "How the code is organised" code block. */
function codeMap(md) {
  const lines = md.split('\n');
  const fence = TICK.repeat(3);
  const h = lines.findIndex((l) => /^#+ .*How the code is organised/i.test(l));
  assert.ok(h >= 0, 'README has no "How the code is organised" heading');
  const open = lines.findIndex((l, i) => i > h && l.startsWith(fence));
  const close = lines.findIndex((l, i) => i > open && l.startsWith(fence));
  assert.ok(open > h && close > open, 'no code block after the heading');
  return lines.slice(open + 1, close);
}
/** An entry: the line starting with `start` plus its indented continuation lines, joined and squashed. */
function entry(block, start) {
  const i = block.findIndex((l) => l.startsWith(start));
  assert.ok(i >= 0, 'the code map has no entry starting with "' + start + '"');
  let j = i + 1;
  while (j < block.length && /^\s+\S/.test(block[j])) j++;
  return squash(block.slice(i, j).join(' '));
}

test('the pipeline kept at least one commit for this requirement', () => {
  assert.ok(COMMITS.length >= 1, 'no non-merge commit subject starts with "' + PREFIX + '"');
});

test('1. the frontend/src/ entry names App.tsx, Catalog.tsx (Catalog and Compliance cards) and api.ts (typed REST calls)', () => {
  const text = entry(codeMap(now(README)), 'frontend/src/');
  assert.ok(!/the whole UI/i.test(text), 'the frontend/src/ entry still says "the whole UI": ' + text);
  assert.match(text, /App\.tsx/, 'App.tsx not named: ' + text);
  assert.match(text, /Catalog\.tsx \(the Catalog and Compliance cards\)/, 'Catalog.tsx not described: ' + text);
  assert.match(text, /api\.ts \(typed REST calls\)/, 'api.ts not described: ' + text);
});

test('2. the provider/azure entry says what AzureArmBackend does, what is NotSupported, and that it is not connected', () => {
  const block = codeMap(now(README));
  const i = block.findIndex((l) => /^\s+provider\/azure:/.test(l));
  assert.ok(i >= 0, 'the code map has no provider/azure entry');
  // The entry ends with the line that mentions docs/AZURE.md.
  let j = i;
  while (j < block.length && !/docs\/AZURE\.md/.test(block[j])) j++;
  assert.ok(j < block.length, 'the provider/azure entry no longer mentions docs/AZURE.md');
  const text = squash(block.slice(i, j + 1).join(' '));
  assert.match(text, /AzureArmBackend/, text);
  assert.match(text, /creates, describes and deletes one VM/, 'creates/describes/deletes missing: ' + text);
  assert.match(text, /lists the VMs tagged vm-intent=managed/, 'listing missing: ' + text);
  assert.match(text, /resize, power and snapshot fail with NotSupported until Azure part B/,
    'resize, power and snapshot / NotSupported / Azure part B missing: ' + text);
  assert.match(text, /not connected to builds yet/, 'the "not connected to builds yet" statement is gone: ' + text);
  assert.ok(!/\(create, describe, delete one VM\)/.test(text), 'the old wording is still there: ' + text);
});

test('3. README: title on line 1, blank line 2, line 3 exactly "Last updated 2026-12-04."', () => {
  const lines = now(README).split('\n');
  assert.match(lines[0], /^# \S/, 'line 1 is not a "# " title');
  assert.equal(lines[1], '', 'line 2 is not blank');
  assert.equal(lines[2], 'Last updated 2026-12-04.', 'line 3');
  assert.ok(BEFORE, 'no commit subject starts with "' + PREFIX + '"');
  const was = at(BEFORE, README);
  assert.ok(was !== null, 'README did not exist before ' + ID);
  assert.equal(was.split('\n')[2], 'Last updated 2026-11-29.', 'line 3 before was not as the requirement says');
});

test("4. the other files' \"Last updated\" lines are unchanged, and docs/AZURE.md has none", () => {
  const files = ['docs/API.md', 'docs/DEFINITIONS.md', 'docs/USER-GUIDE.md', 'docs/TEMPORAL-FEATURES.md',
    'docs/SCALING.md', 'docs/VSPHERE.md', 'docs/AUDIT.md', 'docs/ONE-WAY-LINK.md', 'docs/KUBERNETES.md',
    'docs/SECURITY.md', 'mcp-server/README.md'];
  assert.ok(BEFORE && NEWEST, 'no commit subject starts with "' + PREFIX + '"');
  const stamp = (t) => t.split('\n').filter((l) => /Last updated/.test(l));
  for (const f of files) {
    const a = at(BEFORE, f);
    const b = at(NEWEST, f);
    assert.ok(a !== null && b !== null, f + ' is missing before or after');
    assert.ok(stamp(a).length >= 1, f + ' had no "Last updated" line before');
    assert.deepEqual(stamp(b), stamp(a), f + ': the Last updated line changed');
  }
  const azure = at(NEWEST, 'docs/AZURE.md');
  assert.ok(azure !== null, 'docs/AZURE.md is missing');
  assert.deepEqual(stamp(azure), [], 'docs/AZURE.md has a Last updated line: ' + stamp(azure).join(' | '));
});

test('5. no kept commit touches the backend, frontend, other tests, OpenAPI files, AZURE.md or SECURITY.md', () => {
  assert.ok(COMMITS.length >= 1, 'no commit subject starts with "' + PREFIX + '"');
  const forbidden = [/^vm-intent\/backend\//, /^vm-intent\/frontend\//, /^vm-intent\/docs\/openapi\.json$/,
    /^vm-intent\/docs\/openapi\.yaml$/, /^vm-intent\/docs\/AZURE\.md$/, /^vm-intent\/docs\/SECURITY\.md$/,
    /^vm-intent\/tests\/(?!acceptance\/)/];
  const bad = [];
  for (const sha of COMMITS) {
    for (const f of git(['show', '--no-renames', '--name-only', '--format=', sha]).split('\n').filter(Boolean)) {
      if (forbidden.some((re) => re.test(f))) bad.push(sha.slice(0, 8) + ' ' + f);
    }
  }
  assert.deepEqual(bad, [], 'forbidden files touched: ' + bad.join(', '));
});
