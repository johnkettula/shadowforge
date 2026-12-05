// AP-0066 acceptance, repository half (criteria 1-3, 5, 6, and the source side of 4): ProviderContractTest is one
// parameterised, behaviour-only contract run against VcenterBackend on MockVcenter, VcfaBackend on MockVcfa and
// AzureArmBackend on MockArm.
//
// Criterion 4's "mvn test passes and surefire shows the three backends" is the pipeline's build gate; this file does
// not run the build or read build outputs. It checks the source instead: every behaviour method is a
// @ParameterizedTest over the Backend enum, whose display names name the backends, and the six existing test classes
// exist and are untouched by this requirement's commits.
//
// "This requirement's kept commits" are the non-merge commits whose subject starts with "AP-0066: ProviderContractTest"
// (the pipeline's own "acceptance tests" and "record the requirement" commits never do). Files are read with git show
// at the newest kept commit, so later requirements can change them freely.
//
//   node --test tests/acceptance/ap-0066/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0066';
const PREFIX = ID + ': ProviderContractTest';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const TEST_FILE = 'backend/src/test/java/com/example/vmintent/provider/ProviderContractTest.java';
const BACKENDS = { VCENTER: 'vCenter', VCFA: 'VCF Automation', AZURE: 'Azure' };

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const isPipeline = (s) => /^AP-\d+: (acceptance tests|record the requirement)/.test(s);
const COMMITS = git(['log', '--no-merges', '--reverse', '--format=%H %s', '--grep', '^' + ID + ':']).split('\n')
  .filter(Boolean).map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }))
  .filter((c) => c.subject.startsWith(PREFIX) && !isPipeline(c.subject)).map((c) => c.sha);
const NEWEST = COMMITS[COMMITS.length - 1];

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

/** The test methods: { name, annotations, body }, an annotation list being the text before the method's `void`. */
function methods(src) {
  const out = [];
  const re = /((?:[ \t]*@[A-Za-z]+(?:\((?:[^()"]|"(?:[^"\\]|\\.)*"|\([^()]*\))*\))?\s*)+)void\s+(\w+)\s*\([^)]*\)[^{]*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 1, i = re.lastIndex;
    while (depth > 0 && i < src.length) {
      const c = src[i++];
      if (c === '"') { while (i < src.length && src[i] !== '"') { if (src[i] === '\\') i++; i++; } i++; }
      else if (c === '{') depth++;
      else if (c === '}') depth--;
    }
    out.push({ name: m[2], annotations: m[1], body: src.slice(re.lastIndex, i - 1) });
  }
  return out;
}
const disabled = (m) => /@Disabled\b/.test(m.annotations);
const parameterised = (m) => /@ParameterizedTest\b/.test(m.annotations);
/** The backends a method runs for: its @EnumSource's names, or all of them. */
function backendsOf(m) {
  const e = /@EnumSource\(([^)]*)\)/.exec(m.annotations);
  if (!e) return [];
  assert.match(e[1], /Backend\.class/, m.name + ': @EnumSource is not over Backend');
  const names = /names\s*=\s*(\{[^}]*\}|"[A-Z]+")/.exec(e[1]);
  if (!names) return Object.keys(BACKENDS);
  return [...names[1].matchAll(/"([A-Z]+)"/g)].map((x) => x[1]);
}

/** The eight behaviours: a test of each must be active. `match` picks the method, `need` is what its body must do. */
const BEHAVIOURS = [
  { key: 'create returns an ID handles() accepts', match: /^createVmReturnsAnId/, need: [/\bcreate\(/, /\.handles\(/] },
  { key: 'same key twice: same ID, one VM', match: /SameKey/i, need: [/\bcreate\([^;]*\)[\s\S]*\bcreate\(/, /vmsNamed/, /assertEquals\(1,/] },
  { key: 'describe PENDING then RUNNING', match: /Pending.*Running/i, need: [/"PENDING"/, /"RUNNING"/, /describeVm/] },
  { key: 'describe unknown ID: non-retryable VmNotFound', match: /Unknown.*VmNotFound/i, need: [/describeVm/, /"VmNotFound"/, /isNonRetryable\(\)/, /assertThrows/] },
  { key: 'deleteVm twice does not throw', match: /^deleteVmTwice/, need: [/deleteVm/, /assertDoesNotThrow/] },
  { key: 'deleteVm refuses an untagged VM', match: /^deleteVmRefuses(?!.*On(Vcenter|Vcfa|Azure)$)/, need: [/addUntagged/, /assertThrows/, /deleteVm/, /vmsNamed/] },
  { key: 'listVmIds only vm-intent-tagged', match: /^listVmIds(?!.*On(Vcenter|Vcfa|Azure)$)/, need: [/addUntagged/, /listVmIds\(\)/, /assertFalse\([^;]*contains/] },
  { key: 'every failure has a known type', match: /KnownType/i, need: [/ApplicationFailure/, /KNOWN_TYPES\.contains/, /createVm/, /describeVm/, /deleteVm/] },
];

// ------------------------------------------------------------------------------------------- criterion 1
test('1: ProviderContractTest exists and is parameterised over the three backends, each named in its display names', () => {
  const src = now(TEST_FILE);
  const enumBody = /enum\s+Backend\s*\{([\s\S]*?)\n    \}/.exec(src);
  assert.ok(enumBody, 'no enum Backend');
  const consts = [...enumBody[1].matchAll(/\b([A-Z]+)\("([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(consts.map((c) => c[0]), Object.keys(BACKENDS), 'the Backend values');
  for (const [k, label] of consts) assert.ok(label.includes(BACKENDS[k]), k + ' label "' + label + '" should name ' + BACKENDS[k]);
  assert.match(enumBody[1], /toString\(\)\s*\{\s*return label;/, 'toString() must return the label, so display names carry it');

  // the mocks and backends under test
  for (const [what, re] of [['MockVcenter', /MockVcenter/], ['MockVcfa', /MockVcfa/], ['MockArm', /MockArm/],
    ['AzureArmBackend', /new AzureArmBackend\(/], ['vCenter backend', /routes\(\)\.vcenter\(\)/], ['VCF Automation backend', /routes\(\)\.automation\(\)/]]) {
    assert.match(src, re, what + ' is not used');
  }
  // the VsphereTestKit those two come from builds VcenterBackend and VcfaBackend
  const kit = now('backend/src/test/java/com/example/vmintent/provider/vsphere/VsphereTestKit.java');
  assert.match(kit, /new VcenterBackend\(/);
  assert.match(kit, /new VcfaBackend\(/);

  const behaviourMethods = methods(src).filter(parameterised);
  assert.ok(behaviourMethods.length >= 8, 'only ' + behaviourMethods.length + ' parameterised methods');
  for (const m of behaviourMethods) {
    assert.match(m.annotations, /@ParameterizedTest\(\s*name\s*=\s*"\{0\}"\s*\)/, m.name + ': display name must be {0}, the backend');
    assert.ok(backendsOf(m).length > 0, m.name + ': no @EnumSource over Backend');
  }
});

// ------------------------------------------------------------------------------------------- criterion 2 and 3
test('2: each of the eight behaviours has an active test method that checks it', () => {
  const ms = methods(now(TEST_FILE));
  for (const b of BEHAVIOURS) {
    const found = ms.filter((m) => b.match.test(m.name) && parameterised(m) && !disabled(m));
    assert.ok(found.length > 0, 'no active parameterised method for: ' + b.key);
    for (const re of b.need) {
      assert.ok(found.some((m) => re.test(m.body)), b.key + ': (' + found.map((m) => m.name).join(', ') + ') never does ' + re);
    }
  }
});

test('2/3: at least 18 of the 24 backend-by-behaviour combinations actually run; each disabled one says why', () => {
  const src = now(TEST_FILE);
  const ms = methods(src);
  assert.doesNotMatch(src, /@Disabled(\([^)]*\))?\s*(public\s+)?class\s+ProviderContractTest\b/, 'the whole class is @Disabled');

  let active = 0;
  const lost = [];
  for (const b of BEHAVIOURS) {
    const covered = new Set();
    for (const m of ms) {
      if (!b.match.test(m.name.replace(/On(Vcenter|Vcfa|Azure)$/, '')) || !parameterised(m) || disabled(m)) continue;
      for (const k of backendsOf(m)) covered.add(k);
    }
    // a behaviour's disabled variants, run for one backend each, with a reason
    const stubs = ms.filter((m) => disabled(m) && b.match.test(m.name.replace(/On(Vcenter|Vcfa|Azure)$/, '')));
    for (const m of stubs) {
      const reason = /@Disabled\(\s*"((?:[^"\\]|\\.)*)"\s*\)/.exec(m.annotations);
      assert.ok(reason, m.name + ': @Disabled has no reason string');
      for (const k of backendsOf(m)) {
        assert.ok(reason[1].includes(BACKENDS[k]), m.name + ': reason "' + reason[1] + '" does not name ' + BACKENDS[k]);
        assert.match(reason[1], /finding/i, m.name + ': reason does not give the finding');
        assert.ok(!covered.has(k), m.name + ': ' + k + ' is both disabled and active');
      }
    }
    active += covered.size;
    for (const k of Object.keys(BACKENDS)) if (!covered.has(k)) lost.push(b.key + ' / ' + k);
  }
  // every @Disabled in the file belongs to a method that has a reason
  for (const m of ms.filter(disabled)) assert.match(m.annotations, /@Disabled\(\s*"[^"]*\b(vCenter|VCF Automation|Azure)\b[^"]*"\s*\)/, m.name + ': @Disabled needs a reason naming the backend');
  assert.ok(active >= 18, 'only ' + active + ' of 24 combinations run; not run: ' + lost.join('; '));
  assert.equal(24 - active, lost.length);
});

test('2: the known failure types are the ones the backends throw', () => {
  const src = now(TEST_FILE);
  const set = /KNOWN_TYPES\s*=\s*Set\.of\(([^)]*)\)/.exec(src);
  assert.ok(set, 'no KNOWN_TYPES set');
  const types = [...set[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  const known = ['VmNotFound', 'InvalidSpec', 'CloudBusy', 'CloudError', 'CloudAuth', 'NotFound', 'NotSupported', 'NotSetUp'];
  for (const t of known.slice(0, 5)) assert.ok(types.includes(t), t + ' missing from KNOWN_TYPES');
  for (const t of types) assert.ok(known.includes(t), t + " isn't a failure type the backends use");
  assert.ok(!types.some((t) => /^(Exception|Throwable|Error|RuntimeException)$/.test(t)), 'KNOWN_TYPES is a catch-all');
  // each type is thrown somewhere in the backend sources
  const mainText = git(['grep', '-h', '-E', '"(' + types.join('|') + ')"', NEWEST, '--', 'backend/src/main']);
  for (const t of types) assert.ok(mainText.includes('"' + t + '"'), t + ' is never thrown by backend/src/main');
});

test('2: behaviour only: the contract does not verify call lists or request bodies', () => {
  const src = now(TEST_FILE);
  assert.doesNotMatch(src, /org\.mockito/, 'uses Mockito');
  assert.doesNotMatch(src, /\bverify\(|\.requests\b|\.calls\b|\.requestLog\b|getRequests\(/, 'inspects calls made to the mock');
});

// ------------------------------------------------------------------------------------------- criterion 4 (source side) and 5
const SIX = ['ArmClientTest', 'AzureArmBackendTest', 'VcenterBackendTest', 'VcfaBackendTest', 'RoutedProviderTest', 'ReplayTest'];

test('4: the six existing test classes are still there', () => {
  const files = git(['ls-tree', '-r', '--name-only', NEWEST, '--', 'backend/src/test']).split('\n');
  for (const c of SIX) assert.ok(files.some((f) => f.endsWith('/' + c + '.java')), c + '.java is missing');
});

test('4/5: no commit for this requirement touches the six existing tests, backend main, histories, openapi or others\' acceptance tests', () => {
  assert.ok(COMMITS.length > 0, 'no commit subject starts with "' + PREFIX + '"');
  const prefixes = ['backend/src/main/', 'backend/src/test/resources/histories/'];
  for (const sha of COMMITS) {
    const rows = git(['show', '--no-renames', '--numstat', '--format=', sha]).split('\n').filter(Boolean)
      .map((l) => l.split('\t')).map(([add, del, path]) => ({ add, del, path: path.replace(/^vm-intent\//, '') }));
    assert.ok(rows.length > 0, sha.slice(0, 8) + ' changes nothing');
    for (const { del, path } of rows) {
      const where = path + ' (' + sha.slice(0, 8) + ')';
      for (const p of prefixes) assert.ok(!path.startsWith(p), 'touches ' + where);
      assert.notEqual(path, 'docs/openapi.json', 'touches ' + where);
      if (path.startsWith('tests/acceptance/')) assert.ok(path.startsWith('tests/acceptance/ap-0066/'), 'touches ' + where);
      for (const c of [...SIX, 'ArmClientTest']) assert.ok(!path.endsWith('/' + c + '.java'), 'touches ' + where);
      // any other file under backend/src/test: new, or only lines added (shared helpers)
      if (path.startsWith('backend/src/test/') && path !== TEST_FILE) {
        assert.ok(del === '0', 'deletes or rewrites lines in ' + where);
      }
    }
  }
});

// ------------------------------------------------------------------------------------------- criterion 6
test('6: a docs file names ProviderContractTest and says new backends must pass it', () => {
  const hits = [];
  for (const f of ['docs/AGENT-REQUIREMENTS.md', 'docs/TESTING.md']) {
    const t = at(NEWEST, f);
    if (t === null) continue;
    const text = squash(t);
    if (!/ProviderContractTest/.test(text)) continue;
    const sentences = text.split(/(?<=[.;:])\s+/).filter((s) => /ProviderContractTest/.test(s) || /must pass/i.test(s));
    if (sentences.some((s) => /(new|any new|every).{0,120}backend/i.test(s) && /must pass/i.test(s))
      || /new backend[^.]*must pass[^.]*ProviderContractTest|must pass ProviderContractTest/i.test(text)) hits.push(f);
  }
  assert.ok(hits.length > 0, 'neither docs/AGENT-REQUIREMENTS.md nor docs/TESTING.md names ProviderContractTest and says new backends must pass it');
});
