// AP-0056 acceptance, repository half (criteria 1-5): a CloudBackend interface and a RoutedProvider base class, with
// VsphereProvider moved onto them and no behaviour change.
//   1. RoutedProviderTest has active tests: a build follows the route (fake backend gets createVm; a spec with no backend
//      goes to the simulator); a resize of a handled ID reaches the backend and not SimCloud; listVmIds merges both.
//   2. A handled ID whose backend isn't set up still fails NotSetUp (a test covers it).
//   3. CloudBackend declares the nine methods and has no default methods; VcenterBackend and VcfaBackend implement it;
//      VsphereProvider extends RoutedProvider.
//   4. No commit of this requirement touches VsphereRoutesWorkflowTest, VcenterBackendTest, VcfaBackendTest, ReplayTest
//      or the recorded histories.
//   5. No commit of this requirement touches docs/openapi.json, the OpenAPI snapshots, provider/azure/, or any workflow
//      or activity interface.
// ("mvn test passes" is the build gate's job; it isn't run here.)
//
// "This requirement's commits" are the non-merge commits whose subject starts with "AP-0056: Retry of AP-0053" (the ID
// alone has been reused before), leaving out the pipeline's own "acceptance tests" / "record the requirement" commits
// for the source reads. Files are read with git show as they were at the newest such commit that changed them, so later
// requirements can change them freely. Only sources are read, never build outputs.
//
//   node --test tests/acceptance/ap-0056/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0056';
const PREFIX = `${ID}: Retry of AP-0053`;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const PROV = 'backend/src/main/java/com/example/vmintent/provider';
const TESTS = 'backend/src/test/java/com/example/vmintent';

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

// Oldest first; subjects are checked here, because --grep also matches body lines.
const ALL = git(['log', '--no-merges', '--reverse', '--format=%H %s', '--grep', `^${ID}:`]).split('\n').filter(Boolean)
  .map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) })).filter((c) => c.subject.startsWith(PREFIX));
const isPipeline = (c) => /^AP-\d+: (acceptance tests|record the requirement)\b/.test(c.subject);
const COMMITS = ALL.filter((c) => !isPipeline(c)).map((c) => c.sha);
const NEWEST = COMMITS[COMMITS.length - 1];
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
  const re = /@Test\b([\s\S]*?)\bvoid\s+(\w+)\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    out.push({ name: m[2], disabled: /@Disabled\b/.test(m[1]), body: block(code, m.index + m[0].length) });
  }
  return out;
}

test('there is a commit for this requirement', () => {
  assert.ok(COMMITS.length >= 1, `git log shows no commit whose subject starts "${PREFIX}"`);
});

// ---- criteria 1 and 2: RoutedProviderTest
const RPT = `${TESTS}/provider/RoutedProviderTest.java`;

test('criterion 1: RoutedProviderTest exists and is not disabled as a class', () => {
  const src = now(RPT);
  const code = noComments(src);
  const header = code.slice(0, code.search(/\bclass\s+RoutedProviderTest\b/));
  assert.ok(/\bclass\s+RoutedProviderTest\b/.test(code), 'class RoutedProviderTest not found');
  assert.ok(!/@Disabled\b/.test(header), 'RoutedProviderTest is @Disabled');
  assert.ok(testMethods(src).filter((t) => !t.disabled).length >= 3, 'fewer than 3 active @Test methods');
});

test('criterion 1: an active test shows a build going to the backend (createVm) and a no-backend spec going to the simulator', () => {
  const active = testMethods(now(RPT)).filter((t) => !t.disabled);
  const toBackend = active.filter((t) => /\.createVm\s*\(/.test(t.body) && /assertEquals\s*\(/.test(t.body)
    && /\bcalls\b/.test(t.body) && /\bcreate\b/.test(t.body));
  assert.ok(toBackend.length >= 1, 'no active test creates a VM on a routed spec and asserts the recording backend got the create');
  const toSim = active.filter((t) => /\.createVm\s*\(/.test(t.body) && /\bcloud\b/.test(t.body)
    && /verify\s*\(\s*cloud\s*\)\s*\.\s*create\s*\(/.test(t.body));
  assert.ok(toSim.length >= 1, 'no active test creates a VM on a spec with no backend and verifies SimCloud.create was called');
  assert.ok(toSim.some((t) => /\.isEmpty\s*\(\)/.test(t.body) || /never\s*\(/.test(t.body)),
    'the simulator test does not check that the backend was left alone');
});

test('criterion 1: an active test shows a resize of a handled ID reaching the backend and not SimCloud', () => {
  const t = testMethods(now(RPT)).filter((x) => !x.disabled && /\.resizeVm\s*\(/.test(x.body));
  const good = t.filter((x) => /"resize\s/.test(x.body) && /verifyNoInteractions\s*\(\s*cloud\s*\)|verify\s*\(\s*cloud\s*,\s*never\(\)\s*\)/.test(x.body));
  assert.ok(good.length >= 1, 'no active test resizes a handled ID, asserts the backend recorded the resize and asserts SimCloud was untouched');
});

test('criterion 1: an active test shows listVmIds merging the simulator\'s VMs with the backend\'s', () => {
  const t = testMethods(now(RPT)).filter((x) => !x.disabled && /\.listVmIds\s*\(/.test(x.body));
  const merged = t.filter((x) => /cloud\s*\.\s*list\s*\(/.test(x.body) && /assertEquals\s*\(/.test(x.body)
    && /vm-\d/.test(x.body) && /fake:\w/.test(x.body));
  assert.ok(merged.length >= 1, 'no active test lists VMs with both simulator IDs and backend IDs and asserts the merged list');
});

test('criterion 2: an active test shows a handled ID with a backend that is not set up failing NotSetUp', () => {
  const t = testMethods(now(RPT)).filter((x) => !x.disabled && /NOT_SET_UP/.test(x.body) && /assertThrows\s*\(/.test(x.body));
  assert.ok(t.length >= 1, 'no active test asserts a NOT_SET_UP failure');
  const real = t.filter((x) => /new\s+VsphereProvider\s*\(/.test(x.body) || /notSetUp|false\)/.test(x.body));
  assert.ok(real.length >= 1, 'the NOT_SET_UP tests do not build a provider whose backend is not set up');
  assert.ok(t.some((x) => /verifyNoInteractions\s*\(\s*cloud\s*\)/.test(x.body)), 'no NOT_SET_UP test checks SimCloud was left alone');
  assert.ok(t.some((x) => /vcenter:/.test(x.body) && /vcfa:/.test(x.body)),
    'no NOT_SET_UP test covers VsphereProvider with both a vcenter: and a vcfa: ID');
});

test('criterion 2: RoutedProvider fails a handled ID NotSetUp (non-retryable) instead of falling back to SimCloud', () => {
  const src = noComments(now(`${PROV}/RoutedProvider.java`));
  assert.match(src, /abstract\s+class\s+RoutedProvider\s+extends\s+SimulatedProvider\b/);
  const req = /require\s*\(\s*\)\s*\{/.exec(src);
  assert.ok(req, 'no require() on Backend');
  const body = block(src, req.index);
  assert.match(body, /newNonRetryableFailure\s*\(/);
  assert.match(body, /VsphereRoutes\.NOT_SET_UP/);
  // backendFor must call require() as soon as a backend handles the ID.
  const bf = /CloudBackend\s+backendFor\s*\(\s*String\s+\w+\s*\)\s*\{/.exec(src);
  assert.ok(bf, 'no backendFor(String)');
  assert.match(block(src, bf.index), /handles\(\)\.test\([^)]*\)\s*\)\s*return\s+\w+\.require\s*\(\s*\)/);
});

// ---- criterion 3
test('criterion 3: CloudBackend declares exactly the nine methods and has no default (or static) methods', () => {
  const src = noComments(now(`${PROV}/CloudBackend.java`));
  assert.match(src, /public\s+interface\s+CloudBackend\s*\{/);
  const body = block(src, src.indexOf('interface CloudBackend'));
  assert.doesNotMatch(body, /\bdefault\b/, 'CloudBackend has a default method');
  assert.doesNotMatch(body, /\bstatic\b/, 'CloudBackend has a static method');
  assert.doesNotMatch(body, /\{/, 'CloudBackend has a method with a body');
  const names = [...body.matchAll(/(\w+)\s*\([^)]*\)\s*;/g)].map((m) => m[1]).sort();
  assert.deepEqual(names, ['createVm', 'deleteVm', 'describeVm', 'handles', 'listVmIds', 'plan', 'resizeVm', 'setPower', 'snapshotVm']);
  assert.match(body, /boolean\s+handles\s*\(\s*String\s+\w+\s*\)/);
  assert.match(body, /ProviderPlan\s+plan\s*\(\s*VmSpec\s+\w+\s*\)/);
  assert.match(body, /String\s+createVm\s*\(\s*VmSpec\s+\w+\s*,\s*ProviderPlan\s+\w+\s*,\s*String\s+\w+\s*\)/);
  assert.match(body, /VmStatus\s+describeVm\s*\(\s*String\s+\w+\s*\)/);
  assert.match(body, /void\s+deleteVm\s*\(\s*String\s+\w+\s*\)/);
  assert.match(body, /void\s+resizeVm\s*\(\s*String\s+\w+\s*,\s*int\s+\w+\s*,\s*int\s+\w+\s*\)/);
  assert.match(body, /void\s+setPower\s*\(\s*String\s+\w+\s*,\s*boolean\s+\w+\s*\)/);
  assert.match(body, /String\s+snapshotVm\s*\(\s*String\s+\w+\s*,\s*String\s+\w+\s*\)/);
  assert.match(body, /List<String>\s+listVmIds\s*\(\s*\)/);
});

test('criterion 3: VcenterBackend and VcfaBackend implement CloudBackend (all nine methods public)', () => {
  for (const cls of ['VcenterBackend', 'VcfaBackend']) {
    const src = noComments(now(`${PROV}/vsphere/${cls}.java`));
    assert.match(src, new RegExp(`class\\s+${cls}\\s+implements\\s+[\\w\\s,]*\\bCloudBackend\\b`), `${cls} doesn't implement CloudBackend`);
    for (const m of ['handles', 'plan', 'createVm', 'describeVm', 'deleteVm', 'resizeVm', 'setPower', 'snapshotVm', 'listVmIds']) {
      assert.match(src, new RegExp(`\\bpublic\\s+(?:static\\s+)?[\\w<>]+\\s+${m}\\s*\\(`), `${cls}.${m} isn't a public method`);
    }
  }
});

test('criterion 3: VsphereProvider extends RoutedProvider', () => {
  const src = noComments(now(`${PROV}/VsphereProvider.java`));
  assert.match(src, /class\s+VsphereProvider\s+extends\s+RoutedProvider\b/);
  assert.doesNotMatch(src, /extends\s+SimulatedProvider/);
});

// ---- criteria 4 and 5: files this requirement's commits must not touch
const never = (label, pred) => {
  const hits = [];
  for (const c of ALL) {
    const bad = CHANGES.get(c.sha).filter(pred);
    if (bad.length) hits.push(`${c.sha.slice(0, 8)} ${c.subject.slice(0, 60)}: ${bad.join(', ')}`);
  }
  assert.deepEqual(hits, [], `${label} touched by this requirement's commits`);
};

test('criterion 4: no commit touches VsphereRoutesWorkflowTest, VcenterBackendTest or VcfaBackendTest', () => {
  assert.ok(ALL.length >= 1);
  never('a protected test file', (p) => /\/(VsphereRoutesWorkflowTest|VcenterBackendTest|VcfaBackendTest)\.java$/.test(p));
});

test('criterion 4: the three protected test files exist at the newest commit', () => {
  for (const f of [`${TESTS}/workflow/VsphereRoutesWorkflowTest.java`, `${TESTS}/provider/vsphere/VcenterBackendTest.java`,
    `${TESTS}/provider/vsphere/VcfaBackendTest.java`]) {
    const src = now(f);
    assert.ok(testMethods(src).filter((t) => !t.disabled).length >= 1, `${f} has no active test`);
  }
});

test('criterion 4: ReplayTest and the recorded histories are unchanged', () => {
  never('ReplayTest or a recorded history', (p) => /\/ReplayTest\.java$/.test(p) || p.startsWith('vm-intent/backend/src/test/resources/histories/'));
});

test('criterion 5: no commit touches docs/openapi.json, the OpenAPI snapshots, provider/azure/ or the OpenAPI source files', () => {
  never('an API-contract or Azure file', (p) => p === 'vm-intent/docs/openapi.json' || p === 'vm-intent/docs/openapi.yaml'
    || /\/src\/test\/resources\/.*openapi/i.test(p) || /\/OpenApi(Document|Snapshot)Test\.java$/.test(p)
    || p.startsWith(`vm-intent/${PROV}/azure/`));
});

test('criterion 5: no commit touches a workflow or activity interface', () => {
  const MAIN = 'vm-intent/backend/src/main/java/com/example/vmintent/';
  never('a workflow or activity interface', (p) => p.startsWith(MAIN)
    && (/(Workflow|Activities)\.java$/.test(p) || p === `${MAIN}provider/ProviderActivities.java`));
});
