// AP-0058 acceptance, repository half (criteria 1-6 and 8): one provider list, spec/Providers.ALL, and a ProvidersTest
// that checks every provider is wired everywhere (no behaviour change).
//   1. Providers.ALL is exactly vsphere, aws, azure, gcp; SpecValidator.PROVIDERS and TaskQueues.PROVIDERS are built
//      from it; no other main-source file writes the four names as a collection/array literal (except VmSpec's @Schema).
//   2. TaskQueues.PROVIDERS is still a String[] and SpecValidator.PROVIDERS still a public Set.
//   3. ProvidersTest has active tests that check, for every provider: VmSpec allowableValues, Vocabulary, ProviderCatalog
//      regions and sizes, PolicyDefaults, the LLM prompt, worker-clouds.yaml (<name>-q and <name>-read-q) and a provider
//      implementation; the failure message lists what is missing.
//   4. ProvidersTest has a test where a made-up provider name is reported as missing instead of passing.
//   5. (source half) no history file is added or changed by a commit for this requirement.
//   6. No commit for this requirement touches security/, the OpenAPI snapshots, docs/SECURITY.md or the Azure and
//      Terraform files.
//   8. The README code map or docs/AGENT-REQUIREMENTS.md mentions spec/Providers and ProvidersTest and says a new provider
//      is added to Providers.ALL first.
// Also checked against the sources: every provider in Providers.ALL really is wired in each place (so the test the
// developer wrote has something true to assert). ("mvn test passes" and the replay of the histories are the build
// gate's job; they aren't run here, and no build output is read.)
//
// "This requirement's commits" are the non-merge commits whose subject starts with "AP-0058: One provider list" (the ID
// alone has been reused before), leaving out the pipeline's own "acceptance tests" / "record the requirement" commits
// for the source reads. Files are read with git show as they were at the newest such commit, so later requirements can
// change them freely (a Proxmox provider, say).
//
//   node --test tests/acceptance/ap-0058/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0058';
const PREFIX = `${ID}: One provider list`;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const MAINJ = 'backend/src/main/java/com/example/vmintent';
const TESTJ = 'backend/src/test/java/com/example/vmintent';
const FOUR = ['vsphere', 'aws', 'azure', 'gcp'];

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const ALL = git(['log', '--no-merges', '--reverse', '--format=%H %s', '--grep', `^${ID}:`]).split('\n').filter(Boolean)
  .map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) })).filter((c) => c.subject.startsWith(PREFIX));
const isPipeline = (c) => /^AP-\d+: (acceptance tests|record the requirement)\b/.test(c.subject);
const COMMITS = ALL.filter((c) => !isPipeline(c)).map((c) => c.sha);
const NEWEST = COMMITS[COMMITS.length - 1];
const changed = (sha) => git(['diff', '--name-only', '--no-renames', `${sha}^`, sha]).split('\n').filter(Boolean);
const CHANGES = new Map(ALL.map((c) => [c.sha, changed(c.sha)]));

function at(rel) {
  try { return git(['show', `${NEWEST}:vm-intent/${rel}`]).replace(/\r\n/g, '\n'); } catch { return null; }
}
function need(rel) {
  const s = at(rel);
  assert.notEqual(s, null, `${rel} does not exist at ${NEWEST?.slice(0, 8)}`);
  return s;
}
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
/** Body of the Java method/field region starting at the first match of `re`, up to its matching close brace. */
function methodBody(src, re) {
  const m = re.exec(src);
  if (!m) return null;
  let i = src.indexOf('{', m.index + m[0].length - 1);
  if (i < 0) return null;
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  return null;
}
/** All @Test methods of a Java test class: [{ name, disabled, body }]. */
function testMethods(src) {
  const out = [];
  const re = /((?:\s*@\w+(?:\([^)]*\))?\s*)+)(?:public\s+|private\s+|protected\s+)?(?:static\s+)?void\s+(\w+)\s*\([^)]*\)[^{;]*\{/g;
  let m;
  while ((m = re.exec(src))) {
    if (!/@Test\b/.test(m[1])) continue;
    const body = methodBody(src, new RegExp(`void\\s+${m[2]}\\s*\\([^)]*\\)[^{;]*\\{`));
    out.push({ name: m[2], disabled: /@Disabled\b/.test(m[1]), body: body ?? '' });
  }
  return out;
}

test('the requirement has commits to check', () => {
  assert.ok(COMMITS.length > 0, `no commit whose subject starts with "${PREFIX}"`);
});

// ------------------------------------------------------------------ criterion 1 and 2
const providersSrc = () => stripComments(need(`${MAINJ}/spec/Providers.java`));

test('criterion 1: Providers.ALL is exactly vsphere, aws, azure, gcp, in that order', () => {
  const src = providersSrc();
  assert.match(src, /package\s+com\.example\.vmintent\.spec\s*;/);
  assert.match(src, /public\s+(final\s+)?class\s+Providers\b/);
  const m = /public\s+static\s+final\s+[\w<>\[\], ?]+\s+ALL\s*=\s*([\s\S]*?);/.exec(src);
  assert.ok(m, 'Providers has no "public static final ... ALL = ...;" constant');
  const names = [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
  assert.deepEqual(names, FOUR, `ALL is built from ${JSON.stringify(names)}: ${m[1].trim()}`);
});

test('criterion 1: SpecValidator.PROVIDERS and TaskQueues.PROVIDERS are built from Providers.ALL', () => {
  const sv = stripComments(need(`${MAINJ}/spec/SpecValidator.java`));
  const decl = /public\s+static\s+final\s+[^=;]*\bPROVIDERS\s*=\s*([^;]*);/.exec(sv);
  assert.ok(decl, 'SpecValidator has no PROVIDERS constant');
  assert.match(decl[1], /\bProviders\.ALL\b/, `SpecValidator.PROVIDERS = ${decl[1].trim()}`);
  assert.doesNotMatch(decl[1], /"(vsphere|aws|azure|gcp)"/, 'SpecValidator.PROVIDERS still spells out names');
  const tq = stripComments(need(`${MAINJ}/workflow/TaskQueues.java`));
  const decl2 = /public\s+static\s+final\s+[^=;]*\bPROVIDERS\s*=\s*([^;]*);/.exec(tq);
  assert.ok(decl2, 'TaskQueues has no PROVIDERS constant');
  assert.match(decl2[1], /\bProviders\.ALL\b/, `TaskQueues.PROVIDERS = ${decl2[1].trim()}`);
  assert.doesNotMatch(decl2[1], /"(vsphere|aws|azure|gcp)"/, 'TaskQueues.PROVIDERS still spells out names');
});

test('criterion 1: no other main-source file writes the four-name list as a collection or array literal', () => {
  const files = git(['ls-tree', '--full-tree', '-r', '--name-only', NEWEST, '--', 'vm-intent/backend/src/main/java']).split('\n')
    .filter((f) => f.endsWith('.java'));
  assert.ok(files.length > 50, `only ${files.length} main sources found`);
  const names = FOUR.map((n) => `"${n}"`).join('|');
  // Any literal group holding all four names, in any order: List.of/Set.of/Arrays.asList(...) or {...}.
  const group = new RegExp(`(?:List\\.of|Set\\.of|Arrays\\.asList|Stream\\.of|new\\s+String\\s*\\[\\s*\\]\\s*|\\{)\\s*\\(?\\s*(?:${names})(?:\\s*,\\s*(?:${names}))+\\s*\\)?`, 'g');
  const offenders = [];
  for (const f of files) {
    if (f.endsWith('/spec/Providers.java')) continue;
    const src = stripComments(git(['show', `${NEWEST}:${f}`]));
    for (const m of src.matchAll(group)) {
      const found = new Set([...m[0].matchAll(/"([^"]*)"/g)].map((x) => x[1]));
      if (FOUR.every((n) => found.has(n))) {
        // The one allowed place is the @Schema(allowableValues) on VmSpec's provider.
        const before = src.slice(Math.max(0, m.index - 80), m.index);
        if (f.endsWith('/spec/VmSpec.java') && /@Schema\s*\(\s*(?:[^)]*,\s*)?allowableValues\s*=\s*$/.test(before)) continue;
        offenders.push(`${f.replace(/^vm-intent\//, '')}: ${m[0].replace(/\s+/g, ' ')}`);
      }
    }
  }
  assert.deepEqual(offenders, [], 'these files should read Providers.ALL instead');
});

test('criterion 2: TaskQueues.PROVIDERS is a String[] and SpecValidator.PROVIDERS a public Set, still holding the same four values', () => {
  const tq = stripComments(need(`${MAINJ}/workflow/TaskQueues.java`));
  assert.match(tq, /public\s+static\s+final\s+String\s*\[\s*\]\s+PROVIDERS\b/, 'TaskQueues.PROVIDERS is not a public static final String[]');
  const sv = stripComments(need(`${MAINJ}/spec/SpecValidator.java`));
  assert.match(sv, /public\s+static\s+final\s+Set<String>\s+PROVIDERS\b/, 'SpecValidator.PROVIDERS is not a public static final Set<String>');
  // "the same values in the same order" for the array comes from ALL, which test 1 pins; the conversion must keep the order.
  const decl = /PROVIDERS\s*=\s*([^;]*);/.exec(tq)[1];
  assert.doesNotMatch(decl, /Set\.|HashSet|sorted|TreeSet/, `the array is built in an order-losing way: ${decl.trim()}`);
  assert.match(decl, /toArray|List\.of\(|Arrays\./, `unexpected array construction: ${decl.trim()}`);
});

// ------------------------------------------------------------------ criteria 3 and 4
const PT = `${TESTJ}/spec/ProvidersTest.java`;

test('criterion 3: ProvidersTest exists with active @Test methods and nothing disabled', () => {
  const src = need(PT);
  assert.doesNotMatch(src, /@Disabled\b/, 'ProvidersTest has a @Disabled');
  assert.doesNotMatch(src, /@EnabledIf|@DisabledIf|Assumptions\.assume/, 'ProvidersTest skips conditionally');
  const ms = testMethods(src);
  assert.ok(ms.length >= 2, `only ${ms.length} @Test methods: ${ms.map((m) => m.name)}`);
  for (const m of ms) assert.ok(m.body.length > 20, `test ${m.name} has no body`);
});

test('criterion 3: for every entry in Providers.ALL the test checks each place a provider is named', () => {
  const src = stripComments(need(PT));
  assert.match(src, /\bProviders\.ALL\b/, 'ProvidersTest never reads Providers.ALL');
  assert.match(src, /for\s*\(\s*String\s+\w+\s*:\s*Providers\.ALL\s*\)|Providers\.ALL\s*\.\s*(stream|forEach)/, 'ProvidersTest never loops over Providers.ALL');
  const checks = [
    ['VmSpec allowableValues read by reflection', /VmSpec\.class[\s\S]*?(getDeclaredField|getRecordComponents|getDeclaredMethod)[\s\S]*?allowableValues|allowableValues\s*\(/],
    ['Vocabulary provider words', /Vocabulary\./],
    ['ProviderCatalog regions', /ProviderCatalog\.regions|ProviderCatalog\.[A-Z_]*REGIONS|REGIONS/],
    ['ProviderCatalog sizes', /ProviderCatalog\.(plan|sizes|SIZES|nativeSize)|nativeSize|SIZES/],
    ['PolicyDefaults description', /PolicyDefaults\./],
    ['LlmIntentExtractor prompt', /LlmIntentExtractor/],
    ['worker-clouds.yaml', /worker-clouds\.yaml/],
    ['<name>-q queue', /forProvider\(|-q\b/],
    ['<name>-read-q queue', /readQueue\(|-read-q/],
    ['a registered provider implementation', /ProviderActivities|@ActivityImpl|ActivityImpl\.class|providerName/],
  ];
  const missing = checks.filter(([, re]) => !re.test(src)).map(([what]) => what);
  assert.deepEqual(missing, [], 'ProvidersTest does not check: ' + missing.join('; '));
});

test('criterion 3: a failure message lists everything missing for the provider', () => {
  const src = stripComments(need(PT));
  // An assertion over the collected problems with a message built from them (not a bare assertTrue(false)).
  assert.match(src, /(assertTrue|assertThat|assertEquals|fail)\s*\([\s\S]{0,400}(String\.join|joining|toString\(\)|missing)/,
    'no assertion with a message built from the missing places');
  assert.match(src, /String\.join\(|Collectors\.joining\(|\.collect\(\s*Collectors\.joining/, 'the failure message does not join the missing places');
  assert.match(src, /is missing from|missing/i, 'the failure message does not say what is missing');
});

test('criterion 4: a test feeds a made-up provider name through the same check and expects the missing places to be reported', () => {
  const ms = testMethods(need(PT)).filter((m) => !m.disabled);
  const known = new Set(FOUR);
  const hits = ms.filter((m) => {
    const lits = [...stripComments(m.body).matchAll(/\(\s*"([a-z][a-z0-9-]{2,})"\s*\)/g)].map((x) => x[1]);
    return lits.some((l) => !known.has(l)) && /assert|fail\(/.test(m.body) && /isEmpty\(\)|hasSize|isNotEmpty|contains|size\(\)|assertFalse|!\s*\w+\.isEmpty|assertNotEquals|assertThrows/.test(m.body);
  });
  assert.ok(hits.length > 0, 'no @Test calls the check with a name that is not in Providers.ALL and asserts that something is missing: ' + ms.map((m) => m.name));
  // It must not just assert the made-up name passes.
  for (const m of hits) assert.doesNotMatch(m.body, /assertTrue\(\s*\w*[mM]issing\w*\.isEmpty\(\)\s*[,)]/, `${m.name} asserts nothing is missing for a made-up name`);
});

test('criterion 3 (support): every provider in Providers.ALL is really wired in each place the test checks', () => {
  const providers = FOUR; // pinned by the Providers.ALL test above
  const spec = need(`${MAINJ}/spec/VmSpec.java`);
  const schema = /@Schema\s*\(\s*allowableValues\s*=\s*\{([^}]*)\}[^)]*\)\s*String\s+provider\b/.exec(spec);
  assert.ok(schema, 'VmSpec.provider has no @Schema(allowableValues = {...})');
  const allowed = [...schema[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
  const vocab = need(`${MAINJ}/intent/Vocabulary.java`);
  const catalog = need(`${MAINJ}/provider/ProviderCatalog.java`);
  const defaults = need(`${MAINJ}/intent/PolicyDefaults.java`);
  const llm = need(`${MAINJ}/intent/LlmIntentExtractor.java`);
  const yaml = need('deploy/kubernetes/base/worker-clouds.yaml');
  const q = /name:\s*VMINTENT_WORKER_QUEUES\s*\n\s*value:\s*"([^"]*)"/.exec(yaml);
  assert.ok(q, 'worker-clouds.yaml has no VMINTENT_WORKER_QUEUES value');
  const queues = q[1].split(',').map((s) => s.trim());
  const impls = git(['ls-tree', '--full-tree', '--name-only', NEWEST, `vm-intent/${MAINJ}/provider/`]).split('\n')
    .filter((f) => f.endsWith('.java')).map((f) => git(['show', `${NEWEST}:${f}`]));
  const problems = [];
  for (const p of providers) {
    if (!allowed.includes(p)) problems.push(`${p}: not in VmSpec allowableValues`);
    if (!new RegExp(`Map\\.entry\\(\\s*"[^"]+"\\s*,\\s*"${p}"\\s*\\)`).test(vocab)) problems.push(`${p}: no Vocabulary word maps to it`);
    if (!new RegExp(`"${p}"\\s*,\\s*Map\\.of\\(`).test(catalog)) problems.push(`${p}: ProviderCatalog has no region/size map for it`);
    if (!new RegExp(`case\\s+"${p}"\\s*->\\s*"[^"]+"`).test(defaults)) problems.push(`${p}: PolicyDefaults has no description for it`);
    if (!llm.includes(`"${p}"`)) problems.push(`${p}: the LLM prompt does not name it`);
    for (const qn of [`${p}-q`, `${p}-read-q`]) if (!queues.includes(qn)) problems.push(`${p}: worker-clouds.yaml lacks ${qn}`);
    const impl = impls.find((s) => new RegExp(`providerName\\s*\\(\\s*\\)\\s*\\{\\s*return\\s*"${p}"\\s*;`).test(s));
    if (!impl) problems.push(`${p}: no provider implementation reports that name`);
    else if (!/@ActivityImpl\s*\(\s*taskQueues/.test(impl)) problems.push(`${p}: its implementation is not an @ActivityImpl`);
  }
  assert.deepEqual(problems, []);
});

// ------------------------------------------------------------------ criteria 5 and 6
function never(what, isBad) {
  const bad = [];
  for (const c of ALL) for (const p of CHANGES.get(c.sha)) if (isBad(p)) bad.push(`${c.sha.slice(0, 8)} ${c.subject.slice(0, 60)}: ${p}`);
  assert.deepEqual(bad, [], `${what} changed by a commit for ${ID}`);
}

test('criterion 5 (source half): no file under histories/ is added or changed, and ReplayTest is untouched', () => {
  never('a recorded history or ReplayTest', (p) => /(^|\/)histories\//.test(p) || /\/ReplayTest\.java$/.test(p));
});

test('criterion 6: nothing under security/, the OpenAPI snapshots, docs/SECURITY.md or the Azure and Terraform files is touched', () => {
  never('a protected path', (p) => /(^|\/)security\//.test(p)
    || p === 'vm-intent/docs/openapi.json' || p === 'vm-intent/docs/openapi.yaml'
    || /OpenApi(Document|Snapshot)Test\.java$/.test(p) || /\/src\/test\/resources\/.*openapi/i.test(p)
    || p === 'vm-intent/docs/SECURITY.md'
    || /(^|\/)provider\/azure\//.test(p) || /\/AzureProvider\.java$/.test(p) || /(^|\/)AZURE\.md$/.test(p)
    || /(^|\/)deploy\/azure\//.test(p) || /\.(tf|tfvars|tftpl)$/.test(p) || /\.tfvars\.example$/.test(p) || /(^|\/)terraform\//i.test(p));
});

test('the requirement changes some code (the pinned commits are not empty)', () => {
  const files = COMMITS.flatMap((s) => CHANGES.get(s));
  assert.ok(files.some((f) => f.endsWith('/spec/Providers.java')), 'no commit adds spec/Providers.java');
  assert.ok(files.some((f) => f.endsWith('/spec/ProvidersTest.java')), 'no commit adds ProvidersTest.java');
});

// ------------------------------------------------------------------ criterion 8
test('criterion 8: the README code map or docs/AGENT-REQUIREMENTS.md mentions spec/Providers and ProvidersTest, and that a new provider goes into Providers.ALL first', () => {
  const docs = ['README.md', 'docs/AGENT-REQUIREMENTS.md'].map((rel) => ({ rel, text: at(rel) })).filter((d) => d.text);
  assert.ok(docs.length > 0, 'neither README.md nor docs/AGENT-REQUIREMENTS.md exists');
  const ok = docs.filter((d) => /Providers\.ALL|spec\/Providers|\bProviders\b/.test(d.text) && /ProvidersTest/.test(d.text)
    && /(new|another|added)[^.]{0,80}provider[^.]{0,120}Providers\.ALL[^.]{0,80}first|Providers\.ALL[^.]{0,120}first|first[^.]{0,80}Providers\.ALL/i
      .test(d.text.replace(/\s+/g, ' ')));
  assert.ok(ok.length > 0, 'no doc mentions Providers/ProvidersTest together with "a new provider is added to Providers.ALL first"');
  // And the README says it where the code map describes the spec/ folder.
  const readme = at('README.md') ?? '';
  const flat = readme.replace(/\s+/g, ' ');
  assert.match(flat, /Providers\.ALL/, 'README does not name Providers.ALL');
});
