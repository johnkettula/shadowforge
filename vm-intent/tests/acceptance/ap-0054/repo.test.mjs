// AP-0054 acceptance, repository half (criteria 1-7): the daily docs pass of 2026-11-29. docs/API.md's batch section
// documents the optional shardSize and maxInFlightPerShard request fields and the 202 response's accepted,
// sameInBatch, rejected and shards fields; docs/SCALING.md's load-test section points at them; README.md's
// "How the code is organised" block lists every file under docs/ it should; three dates move to 2026-11-29; no other
// date, and no code, changes.
//
// "This requirement's kept commits" are the non-merge commits whose subject starts with "AP-0054: Daily docs
// 2026-11-29" (the pipeline's own "acceptance tests" and "record the requirement" commits never do). Files are read
// with git show at the newest kept commit, and "before" means the parent of the oldest kept commit, so later
// requirements can change these files freely. Only sources are read, never build outputs.
//
//   node --test tests/acceptance/ap-0054/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0054';
const PREFIX = ID + ': Daily docs 2026-11-29';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const API = 'docs/API.md';
const SCALING = 'docs/SCALING.md';
const README = 'README.md';
const TICK = String.fromCharCode(96);

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const isPipeline = (s) => /^AP-\d+: (acceptance tests|record the requirement)\b/.test(s);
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
function before(rel) {
  assert.ok(BEFORE, 'no commit subject starts with "' + PREFIX + '"');
  const t = at(BEFORE, rel);
  assert.ok(t !== null, rel + " doesn't exist before " + ID);
  return t;
}
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const mdPlain = (s) => squash(s.split(TICK).join('').replace(/\*\*/g, '').replace(/\*/g, ''));
const hasRe = (text, re, what) => assert.match(text, re, what + " doesn't match " + re + '\n--- it says:\n' + text);

/** The lines of a Markdown section, from its "## " heading to the next "## " heading. */
function section(text, heading) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim() === heading);
  assert.ok(i >= 0, 'no heading "' + heading + '"');
  let j = i + 1;
  while (j < lines.length && !/^## /.test(lines[j])) j++;
  return lines.slice(i, j);
}
const BATCH = '## A service building VMs (batch)';
/** The batch section's prose with the fenced code blocks taken out. */
function batchProse(md) {
  const out = [];
  let fenced = false;
  for (const l of section(md, BATCH)) {
    if (l.trim().startsWith(TICK.repeat(3))) { fenced = !fenced; continue; }
    if (!fenced) out.push(l);
  }
  return out.join('\n');
}
/** The plain text of the list item (bullet plus continuation lines) that starts with "- `name`". */
function bullet(prose, name) {
  const lines = prose.split('\n');
  const start = '- ' + TICK + name + TICK;
  const i = lines.findIndex((l) => l.startsWith(start));
  assert.ok(i >= 0, 'the batch section has no bullet starting with ' + start);
  let j = i + 1;
  while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
  return mdPlain(lines.slice(i, j).join(' '));
}

test('the pipeline kept at least one commit for this requirement', () => {
  assert.ok(COMMITS.length >= 1, 'no non-merge commit subject starts with "' + PREFIX + '"');
});

test('1. API.md names shardSize and maxInFlightPerShard with ranges, defaults and clamping; the example stays', () => {
  const md = now(API);
  const prose = batchProse(md);
  const shard = bullet(prose, 'shardSize');
  hasRe(shard, /1 to 1,?000\b/, 'the shardSize bullet');
  hasRe(shard, /default 500\b/, 'the shardSize bullet');
  hasRe(shard, /each shard workflow/, 'the shardSize bullet');
  const inflight = bullet(prose, 'maxInFlightPerShard');
  hasRe(inflight, /1 to shardSize\b/, 'the maxInFlightPerShard bullet');
  hasRe(inflight, /default shardSize\b/, 'the maxInFlightPerShard bullet');
  hasRe(inflight, /one shard builds at once/, 'the maxInFlightPerShard bullet');
  hasRe(mdPlain(prose), /optional/i, 'the batch section');
  hasRe(mdPlain(prose), /outside (its|the) range[^.]*nearest end|nearest end[^.]*range/i, 'the batch section');
  hasRe(mdPlain(prose), /clamp/i, 'the batch section');

  // The curl example and its two "# ->" lines are still there, unchanged.
  const oldSection = section(before(API), BATCH).join('\n');
  const newSection = section(md, BATCH).join('\n');
  const arrows = (s) => s.split('\n').filter((l) => l.startsWith('# ->'));
  assert.equal(arrows(newSection).length, 2, 'the batch section should still have two "# ->" lines');
  assert.deepEqual(arrows(newSection), arrows(oldSection), 'the "# ->" lines changed');
  const fence = TICK.repeat(3) + 'bash';
  const curl = (s) => s.slice(s.indexOf(fence), s.indexOf(TICK.repeat(3), s.indexOf(fence) + fence.length));
  assert.ok(newSection.includes(fence), 'the curl example is gone');
  assert.equal(curl(newSection), curl(oldSection), 'the curl example changed');
});

test('2. API.md explains accepted, sameInBatch, rejected and shards, and the 400 for an empty batch', () => {
  const prose = batchProse(now(API));
  hasRe(bullet(prose, 'accepted'), /built/, 'the accepted bullet');
  const same = bullet(prose, 'sameInBatch');
  hasRe(same, /identical to an earlier item in the same batch/, 'the sameInBatch bullet');
  hasRe(same, /built once/, 'the sameInBatch bullet');
  const rej = bullet(prose, 'rejected');
  hasRe(rej, /list of/, 'the rejected bullet');
  hasRe(rej, /\bindex\b/, 'the rejected bullet');
  hasRe(rej, /0-based position in items/, 'the rejected bullet');
  hasRe(rej, /\breason\b/, 'the rejected bullet');
  const shards = bullet(prose, 'shards');
  hasRe(shards, /shard workflows/, 'the shards bullet');
  hasRe(mdPlain(prose), /no item left to build returns 400/, 'the batch section');
});

test('3. SCALING.md keeps the load-test command and points --shard and --inflight at the request fields', () => {
  const md = now(SCALING);
  const text = squash(section(md, '## Load-test results').join('\n'));
  const cmd = 'Command: ' + TICK + 'node loadtest/run-loadtest.mjs --count 2000 --shard 500 --fail 20' + TICK;
  assert.ok(text.includes(cmd),
    'the load-test command line is not exactly: node loadtest/run-loadtest.mjs --count 2000 --shard 500 --fail 20');
  const after = mdPlain(text.slice(text.indexOf(cmd) + cmd.length).replace(/\]\([^)]*\)/g, ']'));
  const sentence = after.split(/(?<=\.)\s/).find((s) => s.includes('--inflight'));
  assert.ok(sentence, 'no sentence after the command mentions --inflight');
  hasRe(sentence, /--shard/, 'the sentence');
  hasRe(sentence, /--inflight \(default: the shard size\)/, 'the sentence');
  hasRe(sentence, /shardSize/, 'the sentence');
  hasRe(sentence, /maxInFlightPerShard/, 'the sentence');
  hasRe(sentence, /described in \[?docs\/API\.md/, 'the sentence');
  const link = text.match(/\]\(API\.md(#[a-z0-9-]+)?\)/);
  assert.ok(link, 'docs/API.md is not a link');
  if (link[1]) assert.equal(link[1], '#a-service-building-vms-batch', 'the link points at the wrong heading');
});

/** The lines of README's "How the code is organised" code block that belong to the docs/ entry. */
function readmeDocsEntry(md) {
  const lines = md.split('\n');
  const fence = TICK.repeat(3);
  const h = lines.findIndex((l) => /^#+ .*How the code is organised/i.test(l));
  assert.ok(h >= 0, 'README has no "How the code is organised" heading');
  const open = lines.findIndex((l, i) => i > h && l.startsWith(fence));
  const close = lines.findIndex((l, i) => i > open && l.startsWith(fence));
  assert.ok(open > h && close > open, 'no code block after the heading');
  const block = lines.slice(open + 1, close);
  const d = block.findIndex((l) => /^docs\/\s/.test(l));
  assert.ok(d >= 0, 'the block has no docs/ entry');
  let e = d + 1;
  while (e < block.length && /^\s+\S/.test(block[e])) e++;
  return block.slice(d, e);
}

test('4. README lists every docs file with a few words, and each listed file exists', () => {
  const entry = readmeDocsEntry(now(README));
  const text = entry.join('\n');
  const names = ['USER-GUIDE.md', 'SCALING.md', 'API.md', 'TEMPORAL-FEATURES.md', 'DEFINITIONS.md', 'VSPHERE.md',
    'AZURE.md', 'AUDIT.md', 'ONE-WAY-LINK.md', 'KUBERNETES.md', 'SECURITY.md'];
  for (const n of names) {
    const line = entry.find((l) => new RegExp('(^|\\s)' + n.replace('.', '\\.') + '\\b').test(l));
    assert.ok(line, "the docs/ entry doesn't list " + n);
    const desc = line.slice(line.indexOf(n) + n.length).replace(/^[\s:]+/, '');
    assert.ok(desc.split(/\s+/).filter(Boolean).length >= 3, n + ' has no description: "' + line.trim() + '"');
  }
  // As before: USER-GUIDE.md and SCALING.md keep their descriptions.
  const old = readmeDocsEntry(before(README)).map((l) => squash(l));
  for (const l of old) assert.ok(squash(text).includes(l), 'the docs/ entry lost its old line: ' + l);
  // Every file name it lists exists under docs/ (at the newest kept commit).
  const listed = [...text.matchAll(/\b([A-Z][A-Z0-9-]*\.md)\b/g)].map((m) => m[1]);
  assert.ok(listed.length >= names.length, 'too few file names listed');
  for (const f of new Set(listed)) {
    assert.ok(at(NEWEST, 'docs/' + f) !== null, 'README lists ' + f + ", which isn't under docs/");
  }
});

test('5. README, API.md and SCALING.md: title, blank line, "Last updated 2026-11-29."', () => {
  const old = { [README]: '2026-11-20', [API]: '2026-11-19', [SCALING]: '2026-11-17' };
  for (const f of [README, API, SCALING]) {
    const lines = now(f).split('\n');
    assert.match(lines[0], /^# \S/, f + ' line 1 is not a "# " title');
    assert.equal(lines[1], '', f + ' line 2 is not blank');
    assert.equal(lines[2], 'Last updated 2026-11-29.', f + ' line 3');
    assert.equal(before(f).split('\n')[2], 'Last updated ' + old[f] + '.', f + ' line 3 before was not as the requirement says');
  }
});

test("6. the other files' \"Last updated\" lines are unchanged", () => {
  const files = ['docs/TEMPORAL-FEATURES.md', 'docs/DEFINITIONS.md', 'docs/USER-GUIDE.md', 'docs/VSPHERE.md',
    'docs/AUDIT.md', 'docs/ONE-WAY-LINK.md', 'docs/KUBERNETES.md', 'docs/AZURE.md', 'docs/SECURITY.md',
    'mcp-server/README.md'];
  assert.ok(BEFORE && NEWEST, 'no commit subject starts with "' + PREFIX + '"');
  const stamp = (t) => t.split('\n').filter((l) => /Last updated/.test(l));
  for (const f of files) {
    const a = at(BEFORE, f);
    const b = at(NEWEST, f);
    assert.ok(a !== null && b !== null, f + ' is missing before or after');
    assert.deepEqual(stamp(b), stamp(a), f + ': the Last updated line changed');
  }
});

test('7. no kept commit touches the backend, frontend, OpenAPI files, AZURE/SECURITY/USER-GUIDE or other tests', () => {
  assert.ok(COMMITS.length >= 1, 'no commit subject starts with "' + PREFIX + '"');
  const forbidden = [/^vm-intent\/backend\//, /^vm-intent\/frontend\//, /^vm-intent\/docs\/openapi\.json$/,
    /^vm-intent\/docs\/openapi\.yaml$/, /^vm-intent\/docs\/AZURE\.md$/, /^vm-intent\/docs\/SECURITY\.md$/,
    /^vm-intent\/docs\/USER-GUIDE\.md$/, /^vm-intent\/tests\//];
  const bad = [];
  for (const sha of COMMITS) {
    for (const f of git(['show', '--no-renames', '--name-only', '--format=', sha]).split('\n').filter(Boolean)) {
      if (forbidden.some((re) => re.test(f))) bad.push(sha.slice(0, 8) + ' ' + f);
    }
  }
  assert.deepEqual(bad, [], 'forbidden files touched: ' + bad.join(', '));
});
