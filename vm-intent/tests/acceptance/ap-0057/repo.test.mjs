// AP-0057 acceptance, repository half (criteria 1-4 and 6): AzureArmBackend becomes a complete CloudBackend before
// anything routes to it: a tagged-only, paged listVmIds, and non-retryable NotSupported for resize, power and snapshot.
//   1. AzureArmBackendTest has active tests for: listing returns only vm-intent=managed VMs as arm:<rg>:<name> with an
//      untagged VM in the mock; listing follows nextLink across 2+ pages; resizeVm, setPower, snapshotVm each fail with
//      a non-retryable ApplicationFailure of type NotSupported.
//   2. Every listed ID is accepted by describeVm on the same mock; the static AzureArmBackend.owns(String) still exists.
//   3. AzureArmBackend implements CloudBackend; ArmClientTest is unchanged; the old AzureArmBackendTest methods are
//      still there and active; RoutedProviderTest, VcenterBackendTest and VcfaBackendTest exist with active tests.
//   4. No main-source file outside provider/azure/ is changed, nothing under security/, the OpenAPI snapshots or histories/.
//   6. docs/AZURE.md or the README says AzureArmBackend lists only vm-intent=managed VMs and that resize, power and
//      snapshot are NotSupported until Azure part B, while still saying it is not yet used by AzureProvider.
// ("mvn test passes" and the replay of the histories are the build gate's job; they aren't run here.)
//
// "This requirement's commits" are the non-merge commits whose subject starts with "AP-0057: AzureArmBackend becomes"
// (the ID alone has been reused before), leaving out the pipeline's own "acceptance tests" / "record the requirement"
// commits for the source reads. Files are read with git show as they were at the newest such commit that changed them,
// so later requirements can change them freely. Only sources are read, never build outputs.
//
//   node --test tests/acceptance/ap-0057/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0057';
const PREFIX = `${ID}: AzureArmBackend becomes`;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const MAINJ = 'backend/src/main/java/com/example/vmintent';
const AZ = `${MAINJ}/provider/azure`;
const TESTS = 'backend/src/test/java/com/example/vmintent';

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

// Oldest first; subjects are checked here, because --grep also matches body lines.
const ALL = git(['log', '--no-merges', '--reverse', '--format=%H %s', '--grep', `^${ID}:`]).split('\n').filter(Boolean)
  .map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) })).filter((c) => c.subject.startsWith(PREFIX));
const isPipeline = (c) => /^AP-\d+: (acceptance tests|record the requirement)\b/.test(c.subject);
const COMMITS = ALL.filter((c) => !isPipeline(c)).map((c) => c.sha);
const NEWEST = COMMITS[COMMITS.length - 1];
const FIRST = COMMITS[0];
/** Repo-root paths changed by one commit. */
const changed = (sha) => git(['diff', '--name-only', '--no-renames', `${sha}^`, sha]).split('\n').filter(Boolean);
const CHANGES = new Map(ALL.map((c) => [c.sha, changed(c.sha)]));
const touching = (rel) => COMMITS.filter((sha) => CHANGES.get(sha).includes(`vm-intent/${rel}`));

function at(sha, rel) {
  try { return git(['show', `${sha}:vm-intent/${rel}`]).replace(/\r\n/g, '\n'); } catch { return null; }
}
/** A file as it was at the newest kept commit that changed it (or the newest kept commit). */
function now(rel) {
  assert.ok(NEWEST, `no commit starting "${PREFIX}"`);
  const own = touching(rel);
  const sha = own.length ? own[own.length - 1] : NEWEST;
  const t = at(sha, rel);
  assert.ok(t !== null, `${rel} doesn't exist at ${sha.slice(0, 8)}`);
  return t;
}

/** Java source with comments removed (string contents kept). */
function noComments(src) {
  let out = '';
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '"' || c === '\'') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1); i = j + 1;
    } else if (src.startsWith('//', i)) { const j = src.indexOf('\n', i); i = j < 0 ? src.length : j; }
    else if (src.startsWith('/*', i)) { const j = src.indexOf('*/', i + 2); i = j < 0 ? src.length : j + 2; out += ' '; }
    else { out += c; i++; }
  }
  return out;
}

/** The text between the first '{' at or after `from` and its matching '}' (braces inside strings are ignored). */
function block(src, from) {
  const open = src.indexOf('{', from);
  assert.ok(open >= 0, 'no { found');
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    const c = src[j];
    if (c === '"' || c === '\'') { j++; while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(open + 1, j);
  }
  assert.fail('unbalanced braces');
}

/** { name, body, disabled } for each @Test method (a @Disabled on the method counts against it). */
function testMethods(src) {
  const code = noComments(src);
  const out = [];
  const re = /@(?:Test|ParameterizedTest)\b([\s\S]*?)\bvoid\s+(\w+)\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    out.push({ name: m[2], disabled: /@Disabled\b/.test(m[1]), body: block(code, m.index + m[0].length) });
  }
  return out;
}

const ABT = `${TESTS}/provider/azure/AzureArmBackendTest.java`;
const active = () => testMethods(now(ABT)).filter((t) => !t.disabled);

test('there is a commit for this requirement', () => {
  assert.ok(COMMITS.length >= 1, `git log shows no commit whose subject starts "${PREFIX}"`);
});

// ---- criterion 1: AzureArmBackendTest
test('criterion 1: AzureArmBackendTest is not disabled as a class', () => {
  const code = noComments(now(ABT));
  const at_ = code.search(/\bclass\s+AzureArmBackendTest\b/);
  assert.ok(at_ >= 0, 'class AzureArmBackendTest not found');
  assert.ok(!/@Disabled\b/.test(code.slice(0, at_)), 'AzureArmBackendTest is @Disabled');
});

test('criterion 1: an active test lists only vm-intent=managed VMs as arm:<rg>:<name>, with an untagged VM in the mock', () => {
  const t = active().filter((x) => /\.listVmIds\s*\(/.test(x.body));
  assert.ok(t.length >= 1, 'no active test calls listVmIds');
  const good = t.filter((x) => /untagged\s*\(/.test(x.body) && /assertEquals\s*\(/.test(x.body) && /"arm:"/.test(x.body)
    && /assertFalse\s*\([^;]*contains\s*\(|assertNotEquals|assertEquals\s*\(\s*\d+\s*,\s*ids\.size/.test(x.body));
  assert.ok(good.length >= 1, 'no active test puts an untagged VM in the mock, lists, and asserts the exact tagged "arm:<rg>:<name>" IDs without it');
  assert.ok(good.some((x) => /tagged\s*\(/.test(x.body.replace(/untagged\s*\(/g, ''))),
    'the listing test has no VM tagged vm-intent=managed to expect');
});

test('criterion 1: an active test follows nextLink across at least 2 pages and returns every tagged VM', () => {
  const t = active().filter((x) => /\.listVmIds\s*\(/.test(x.body) && /pageSize\s*=\s*\d+/.test(x.body));
  assert.ok(t.length >= 1, 'no active test sets the mock\'s page size and lists');
  const good = t.filter((x) => {
    const size = Number(/pageSize\s*=\s*(\d+)/.exec(x.body)[1]);
    const loop = /for\s*\([^;]*;\s*\w+\s*<=?\s*(\d+)\s*;/.exec(x.body);
    const many = loop ? Number(loop[1]) : 0;
    return size >= 1 && (many > size || /listGets\s*\(\)/.test(x.body)) && /assertEquals\s*\(\s*expected\s*,|assertEquals\s*\(\s*Set/.test(x.body);
  });
  assert.ok(good.length >= 1, 'no active test makes more tagged VMs than one page holds and asserts all of them are listed');
  assert.ok(good.some((x) => /assertEquals\s*\(\s*[2-9]\s*,\s*listGets|assertEquals\s*\(\s*[2-9]\s*,\s*arm\.calls[\s\S]{0,80}skiptoken|skiptoken=/.test(x.body)),
    'no paging test checks that more than one list request was made');
});

test('criterion 1: MockArm answers a list a page at a time with a nextLink', () => {
  const src = noComments(now(`${TESTS}/provider/azure/MockArm.java`));
  assert.match(src, /pageSize/);
  assert.match(src, /nextLink/);
});

test('criterion 1: resizeVm, setPower and snapshotVm each fail with a non-retryable NotSupported', () => {
  const t = active().filter((x) => /\.resizeVm\s*\(/.test(x.body) && /\.setPower\s*\(/.test(x.body) && /\.snapshotVm\s*\(/.test(x.body));
  assert.ok(t.length >= 1, 'no active test calls resizeVm, setPower and snapshotVm');
  assert.ok(t.some((x) => /assertThrows\s*\(\s*ApplicationFailure\.class/.test(x.body) && /"NotSupported"/.test(x.body)
    && /isNonRetryable\s*\(\)/.test(x.body)), 'no such test asserts an ApplicationFailure of type NotSupported that is non-retryable');
  // The assertion must be applied to each of the three calls (a loop over them, or one assertThrows each).
  const x = t.find((y) => /"NotSupported"/.test(y.body));
  const direct = ['resizeVm', 'setPower', 'snapshotVm'].every((m) => new RegExp(`assertThrows\\s*\\([^;]*${m}`).test(x.body));
  const loop = /for\s*\([^)]*:\s*calls\s*\)/.test(x.body) && /List\.of\s*\(/.test(x.body);
  assert.ok(direct || loop, 'the NotSupported assertion is not applied to all three calls');
});

// ---- criterion 2: describeVm accepts every listed ID; owns still exists
test('criterion 2: an active test passes every listed ID to describeVm on the same mock', () => {
  const t = active().filter((x) => /\.listVmIds\s*\(/.test(x.body) && /\.describeVm\s*\(\s*\w+\s*\)/.test(x.body)
    && /for\s*\([^)]*:\s*ids\s*\)/.test(x.body));
  assert.ok(t.length >= 2, `${t.length} active tests describe the listed IDs; expected the tagged-only test and the paging test`);
});

test('criterion 2: the static AzureArmBackend.owns(String) still exists', () => {
  const src = noComments(now(`${AZ}/AzureArmBackend.java`));
  assert.match(src, /public\s+static\s+boolean\s+owns\s*\(\s*String\s+\w+\s*\)/);
});

test('criterion 2: listVmIds builds the same ID form describeVm takes (arm:<rg>:<name>), tagged VMs only', () => {
  const src = noComments(now(`${AZ}/AzureArmBackend.java`));
  const lv = /public\s+List<String>\s+listVmIds\s*\(\s*\)\s*\{/.exec(src);
  assert.ok(lv, 'no public List<String> listVmIds()');
  const body = block(src, lv.index);
  assert.match(body, /nextLink/, 'listVmIds does not follow nextLink');
  assert.match(body, /managed\s*\(/, 'listVmIds does not filter on the vm-intent=managed tag');
  assert.match(body, /vmId\s*\(/, 'listVmIds does not build IDs with vmId(...)');
  assert.match(src, /String\s+vmId\s*\(\s*String\s+\w+\s*\)\s*\{[^}]*PREFIX/);
});

// ---- criterion 3
test('criterion 3: AzureArmBackend implements com.example.vmintent.provider.CloudBackend', () => {
  const src = noComments(now(`${AZ}/AzureArmBackend.java`));
  assert.match(src, /class\s+AzureArmBackend\s+implements\s+[\w\s,.]*\bCloudBackend\b/);
  assert.match(src, /import\s+com\.example\.vmintent\.provider\.CloudBackend\s*;/);
  for (const m of ['handles', 'plan', 'createVm', 'describeVm', 'deleteVm', 'resizeVm', 'setPower', 'snapshotVm', 'listVmIds']) {
    assert.match(src, new RegExp(`\\bpublic\\s+[\\w<>]+\\s+${m}\\s*\\(`), `AzureArmBackend.${m} isn't a public method`);
  }
});

test('criterion 3: resize, power and snapshot throw a non-retryable NotSupported and send nothing', () => {
  const src = noComments(now(`${AZ}/AzureArmBackend.java`));
  for (const m of ['resizeVm', 'setPower', 'snapshotVm']) {
    const re = new RegExp(`public\\s+\\w+\\s+${m}\\s*\\([^)]*\\)\\s*\\{`);
    const x = re.exec(src);
    assert.ok(x, `no ${m}`);
    const body = block(src, x.index);
    assert.match(body, /throw\s+notSupported\s*\(\)/, `${m} doesn't throw NotSupported`);
    assert.doesNotMatch(body, /client\./, `${m} calls ARM`);
  }
  const ns = /ApplicationFailure\s+notSupported\s*\(\s*\)\s*\{/.exec(src);
  assert.ok(ns, 'no notSupported()');
  const body = block(src, ns.index);
  assert.match(body, /newNonRetryableFailure\s*\(/);
  assert.match(body, /"NotSupported"/);
});

test('criterion 3: ArmClientTest is unchanged by this requirement\'s commits', () => {
  assert.ok(ALL.length >= 1);
  const hits = ALL.filter((c) => CHANGES.get(c.sha).some((p) => /\/ArmClientTest\.java$/.test(p)));
  assert.deepEqual(hits.map((c) => c.sha.slice(0, 8)), [], 'ArmClientTest.java was changed');
  assert.ok(testMethods(now(`${TESTS}/provider/azure/ArmClientTest.java`)).filter((t) => !t.disabled).length >= 1);
});

test('criterion 3: every AzureArmBackendTest method from before this requirement is still there and active', () => {
  assert.ok(FIRST, 'no commit');
  const before = at(`${FIRST}^`, ABT);
  assert.ok(before, 'AzureArmBackendTest did not exist before this requirement');
  const old = testMethods(before).filter((t) => !t.disabled);
  assert.ok(old.length >= 10, `only ${old.length} earlier test methods found`);
  const nowNames = new Map(active().map((t) => [t.name, t.body]));
  const missing = old.filter((t) => !nowNames.has(t.name)).map((t) => t.name);
  assert.deepEqual(missing, [], 'earlier AzureArmBackendTest methods were removed or disabled');
  const weakened = old.filter((t) => nowNames.has(t.name)
    && (t.body.match(/\bassert\w*\s*\(/g) || []).length > (nowNames.get(t.name).match(/\bassert\w*\s*\(/g) || []).length)
    .map((t) => t.name);
  assert.deepEqual(weakened, [], 'earlier AzureArmBackendTest methods have fewer assertions than before');
});

test('criterion 3: RoutedProviderTest, VcenterBackendTest and VcfaBackendTest exist with active tests, and the last two are untouched', () => {
  for (const f of [`${TESTS}/provider/RoutedProviderTest.java`, `${TESTS}/provider/vsphere/VcenterBackendTest.java`,
    `${TESTS}/provider/vsphere/VcfaBackendTest.java`]) {
    assert.ok(testMethods(now(f)).filter((t) => !t.disabled).length >= 1, `${f} has no active test`);
  }
  const hits = ALL.filter((c) => CHANGES.get(c.sha).some((p) => /\/(VcenterBackendTest|VcfaBackendTest|RoutedProviderTest)\.java$/.test(p)));
  assert.deepEqual(hits.map((c) => c.sha.slice(0, 8)), [], 'a protected test file was changed');
});

// ---- criterion 4: files this requirement's commits must not touch
const never = (label, pred) => {
  const hits = [];
  for (const c of ALL) {
    const bad = CHANGES.get(c.sha).filter(pred);
    if (bad.length) hits.push(`${c.sha.slice(0, 8)} ${c.subject.slice(0, 60)}: ${bad.join(', ')}`);
  }
  assert.deepEqual(hits, [], `${label} touched by this requirement's commits`);
};

test('criterion 4: no main-source file outside provider/azure/ is changed', () => {
  assert.ok(COMMITS.length >= 1);
  never('a main-source file outside provider/azure/', (p) => p.startsWith('vm-intent/backend/src/main/')
    && !p.startsWith(`vm-intent/${AZ}/`));
});

test('criterion 4: nothing under security/, the OpenAPI snapshots or histories/ is touched', () => {
  never('a protected path', (p) => /(^|\/)security\//.test(p) || p === 'vm-intent/docs/openapi.json' || p === 'vm-intent/docs/openapi.yaml'
    || /\/src\/test\/resources\/.*openapi/i.test(p) || /\/OpenApi(Document|Snapshot)Test\.java$/.test(p)
    || /(^|\/)histories\//.test(p));
});

test('criterion 5 (source half): ReplayTest and the recorded histories are unchanged', () => {
  never('ReplayTest or a recorded history', (p) => /\/ReplayTest\.java$/.test(p) || /(^|\/)histories\//.test(p));
  assert.ok(at(NEWEST, `${TESTS}/workflow/ReplayTest.java`) !== null || at(NEWEST, `${TESTS}/ReplayTest.java`) !== null
    || git(['ls-tree', '-r', '--name-only', NEWEST]).split('\n').some((p) => /\/ReplayTest\.java$/.test(p)), 'ReplayTest.java is gone');
});

// ---- criterion 6: docs
test('criterion 6: docs/AZURE.md or the README says what is listed, what is NotSupported until Azure part B, and that it is unused', () => {
  const az = at(NEWEST, 'docs/AZURE.md') || '';
  const readme = at(NEWEST, 'README.md') || '';
  const docs = [['docs/AZURE.md', az], ['README.md', readme]];
  const listing = docs.find(([, t]) => /listVmIds[\s\S]{0,300}vm-intent=managed|vm-intent=managed[\s\S]{0,300}listVmIds|only[^.\n]{0,60}vm-intent=managed|tagged\s+`?vm-intent=managed`?/i.test(t));
  assert.ok(listing, 'neither doc says AzureArmBackend lists only vm-intent=managed VMs');
  const flat = (t) => t.replace(/\s+/g, ' ');
  assert.ok(docs.some(([, t]) => /resizeVm[^|\n]*setPower[^|\n]*snapshotVm|resize,\s*power(,)?\s+(and|or)\s+snapshot/i.test(flat(t))
    && /NotSupported/.test(t) && /Azure part B/i.test(t)), 'no doc says resize, power and snapshot are NotSupported until Azure part B');
  assert.match(flat(az), /not[\s\S]{0,40}used by `?AzureProvider`?/i, 'docs/AZURE.md no longer says the backend is not yet used by AzureProvider');
  assert.match(flat(az), /AzureArmBackend[^.]{0,200}(is|are)\s+(still\s+)?not\s+(yet\s+)?used|still not used by `?AzureProvider`?|not\s+(yet\s+)?used by `?AzureProvider`?/i);
});

test('criterion 6: the docs name only types and methods that exist (NotSupported, collectionPath, getUrl, listVmIds)', () => {
  const doc = at(NEWEST, 'docs/AZURE.md') || '';
  const client = noComments(now(`${AZ}/ArmClient.java`));
  const backend = noComments(now(`${AZ}/AzureArmBackend.java`));
  if (/getUrl\s*\(/.test(doc)) assert.match(client, /public\s+JsonNode\s+getUrl\s*\(\s*String\s+\w+\s*\)/);
  if (/collectionPath\s*\(/.test(doc)) assert.match(client, /public\s+String\s+collectionPath\s*\(/);
  if (/NotSupported/.test(doc)) assert.match(backend, /"NotSupported"/);
  if (/listVmIds/.test(doc)) assert.match(backend, /List<String>\s+listVmIds\s*\(/);
});
