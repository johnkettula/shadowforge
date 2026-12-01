// AP-0059 acceptance, repository half (criteria 1, 2, 3, 4, 5-source and 6): the inventory check records which providers it
// checks (getVersion 'provider-list'), so adding a provider can't break a running check on replay. No behaviour change.
//   1. ReplayTest.WORKFLOWS maps 'inventory-' to InventoryCheckWorkflowImpl; histories/ has inventory-v1-checked.json and
//      inventory-v2-provider-list.json and ReplayTest checks both are there (the replay of every file in the folder is
//      the build gate's job; "mvn test" is not run here and no build output is read).
//   2. inventory-v1-checked.json (decoded): 4 ListVmIds activity schedulings on the vsphere, aws, azure, gcp read queues
//      and no marker at all; inventory-v2-provider-list.json: a 'provider-list' Version marker and a SideEffect marker
//      (whose list matches the read queues it then used). No commit for this requirement modifies, deletes or renames an
//      existing file under histories/; the only histories it adds are those two.
//   3. InventoryCheckWorkflowImpl: Workflow.getVersion("provider-list", ...); default version loops over a frozen
//      4-entry LEGACY_PROVIDERS (vsphere, aws, azure, gcp); version 1 loops over a Workflow.sideEffect copy of
//      TaskQueues.PROVIDERS; the for loop no longer references TaskQueues.PROVIDERS directly.
//   4. An active @Test (not @Disabled) in backend/src/test shows a legacy run checks exactly the 4 legacy providers even
//      when TaskQueues.PROVIDERS is longer or shorter; InventoryCheckTest is not changed by any commit.
//   5. (source half) docs/openapi.json is not touched by the requirement's commits.
//   6. No commit touches InventoryActivities, InventoryActivitiesImpl, Models.InventoryFinding (Models.java may change
//      only outside the InventoryFinding record), or anything under security/, deploy/azure/ or docs/SECURITY.md.
//
// "This requirement's commits" are the non-merge commits whose subject starts with "AP-0059: The inventory check records"
// (the ID alone has been reused before), leaving out the pipeline's own "acceptance tests" / "record the requirement"
// commits. Files are read with git show as they were at the newest such commit, so later requirements can change them.
//
//   node --test tests/acceptance/ap-0059/repo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'AP-0059';
const PREFIX = `${ID}: The inventory check records`;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // vm-intent/
const MAINJ = 'backend/src/main/java/com/example/vmintent';
const TESTJ = 'backend/src/test/java/com/example/vmintent';
const HIST = 'backend/src/test/resources/histories';
const IMPL = `${MAINJ}/workflow/InventoryCheckWorkflowImpl.java`;
const FOUR = ['vsphere', 'aws', 'azure', 'gcp'];

const git = (args) => execFileSync('git', args,
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const ALL = git(['log', '--no-merges', '--reverse', '--format=%H %s', '--grep', `^${ID}:`]).split('\n').filter(Boolean)
  .map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) })).filter((c) => c.subject.startsWith(PREFIX));
const isPipeline = (c) => /^AP-\d+: (acceptance tests|record the requirement)\b/.test(c.subject);
const COMMITS = ALL.filter((c) => !isPipeline(c)).map((c) => c.sha);
const NEWEST = COMMITS[COMMITS.length - 1];
/** [status, path] pairs for one commit (git's own prefix is stripped to vm-intent/ relative paths when inside it). */
const changes = (sha) => git(['diff', '--name-status', '--no-renames', `${sha}^`, sha]).split('\n').filter(Boolean)
  .map((l) => { const [s, ...p] = l.split('\t'); return [s, p.join('\t')]; });
const CHANGES = COMMITS.map((sha) => ({ sha, files: changes(sha) }));
const touched = (re) => CHANGES.flatMap((c) => c.files.filter(([, p]) => re.test(p)).map(([s, p]) => `${s} ${p} (${c.sha.slice(0, 8)})`));

function at(rel) {
  try { return git(['show', `${NEWEST}:vm-intent/${rel}`]).replace(/\r\n/g, '\n'); } catch { return null; }
}
function need(rel) {
  const s = at(rel);
  assert.notEqual(s, null, `${rel} does not exist at ${NEWEST?.slice(0, 8)}`);
  return s;
}
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
/** Text from the first match of `re` to its matching close brace (the match must end at an open brace). */
function block(src, re) {
  const m = re.exec(src);
  assert.ok(m, `${re} not found`);
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(m.index, i + 1);
  }
  assert.fail(`unbalanced braces after ${re}`);
}
const b64 = (s) => Buffer.from(s, 'base64').toString('utf8');
function history(name) {
  const h = JSON.parse(need(`${HIST}/${name}.json`));
  assert.ok(Array.isArray(h.events) && h.events.length > 1, `${name}: no events`);
  return h.events;
}
const markers = (events) => events.filter((e) => e.eventType === 'EVENT_TYPE_MARKER_RECORDED').map((e) => e.markerRecordedEventAttributes);
const listVmIdsQueues = (events) => events.filter((e) => e.eventType === 'EVENT_TYPE_ACTIVITY_TASK_SCHEDULED')
  .map((e) => e.activityTaskScheduledEventAttributes).filter((a) => a.activityType.name === 'ListVmIds').map((a) => a.taskQueue.name);
const detail = (marker, key) => b64(marker.details[key].payloads[0].data);

test('the requirement has a commit of its own to look at', () => {
  assert.ok(COMMITS.length >= 1, `no commit with a subject starting "${PREFIX}"`);
});

test('criterion 1: ReplayTest.WORKFLOWS maps the inventory- prefix to InventoryCheckWorkflowImpl', () => {
  const src = stripComments(need(`${TESTJ}/workflow/ReplayTest.java`));
  assert.match(src, /WORKFLOWS\s*=\s*Map\s*\.\s*of/);
  const m = /"inventory-"\s*,\s*(\w+)(?:\.class)?\s*[,)]/.exec(src);
  assert.ok(m, 'no "inventory-" entry in ReplayTest.WORKFLOWS');
  assert.match(m[1], /^InventoryCheckWorkflow(Impl)?$/, `"inventory-" maps to ${m[1]}`);
  // The other entries map to their workflow classes still.
  for (const p of ['intent-', 'reconcile-', 'catalog-', 'lifecycle-', 'batchshard-']) {
    assert.ok(src.includes(`"${p}"`), `the ${p} entry is gone from WORKFLOWS`);
  }
});

test('criterion 1: both inventory histories exist and ReplayTest insists they stay', () => {
  for (const n of ['inventory-v1-checked', 'inventory-v2-provider-list']) {
    assert.ok(at(`${HIST}/${n}.json`), `${HIST}/${n}.json is missing`);
    assert.equal(history(n)[0].eventType, 'EVENT_TYPE_WORKFLOW_EXECUTION_STARTED');
    assert.equal(history(n)[0].workflowExecutionStartedEventAttributes.workflowType.name, 'InventoryCheckWorkflow');
  }
  const src = stripComments(need(`${TESTJ}/workflow/ReplayTest.java`));
  assert.match(src, /"inventory-v1-checked"/);
  assert.match(src, /"inventory-v2-provider-list"/);
  assert.match(src, /@TestFactory[\s\S]*?everySavedHistoryReplays/, 'the replay of every file in the folder is gone');
  assert.match(src, /\.list\(HistoryRecorder\.DIR\)/, 'ReplayTest no longer replays every file in the folder');
});

test('criterion 2: inventory-v1-checked has 4 ListVmIds schedulings (vsphere, aws, azure, gcp read queues) and no marker', () => {
  const ev = history('inventory-v1-checked');
  assert.deepEqual(listVmIdsQueues(ev), FOUR.map((p) => `${p}-read-q`));
  assert.deepEqual(markers(ev).map((m) => m.markerName), [], "no 'provider-list' (or any) marker in a check from before the version");
  assert.ok(!JSON.stringify(ev).includes('cHJvdmlkZXItbGlzdA'), "'provider-list' appears in the v1 history");
});

test("criterion 2: inventory-v2-provider-list carries the 'provider-list' version marker and a side-effect marker", () => {
  const ev = history('inventory-v2-provider-list');
  const ms = markers(ev);
  const version = ms.find((m) => m.markerName === 'Version');
  assert.ok(version, 'no Version marker');
  assert.equal(JSON.parse(detail(version, 'changeId')), 'provider-list');
  assert.ok(Number(JSON.parse(detail(version, 'version'))) >= 1, 'the recorded version is 1 or later');
  const side = ms.find((m) => m.markerName === 'SideEffect');
  assert.ok(side, 'no SideEffect marker');
  const recorded = JSON.parse(detail(side, 'data'));
  assert.ok(Array.isArray(recorded) && recorded.length >= 1, 'the side effect holds the provider list');
  assert.deepEqual(listVmIdsQueues(ev), recorded.map((p) => `${p}-read-q`), 'the check visited exactly the recorded list, in order');
});

test('criterion 2: no commit for this requirement changes an existing history; the only ones added are the two new files', () => {
  const hist = touched(new RegExp(`(^|/)${HIST.replace(/\//g, '\\/')}/`));
  const bad = hist.filter((l) => !/^A /.test(l));
  assert.deepEqual(bad, [], `existing histories modified/removed: ${bad.join(', ')}`);
  const added = hist.map((l) => /^A .*\/(\S+\.json)/.exec(l)?.[1]).filter(Boolean).sort();
  assert.deepEqual(added, ['inventory-v1-checked.json', 'inventory-v2-provider-list.json']);
});

test('criterion 3: InventoryCheckWorkflowImpl takes the provider list from getVersion, legacy 4 or a sideEffect copy', () => {
  const src = stripComments(need(IMPL));
  assert.match(src, /Workflow\s*\.\s*getVersion\(\s*"provider-list"\s*,\s*Workflow\s*\.\s*DEFAULT_VERSION\s*,\s*1\s*\)/);
  const legacy = /LEGACY_PROVIDERS\s*=\s*List\s*\.\s*of\(([^)]*)\)/.exec(src);
  assert.ok(legacy, 'no frozen LEGACY_PROVIDERS = List.of(...)');
  assert.deepEqual([...legacy[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]), FOUR);
  assert.match(src, /Workflow\s*\.\s*sideEffect\(\s*String\[\]\s*\.class\s*,\s*\(\)\s*->\s*TaskQueues\s*\.\s*PROVIDERS\s*\.clone\(\)\s*\)/,
    'version 1 should take a Workflow.sideEffect copy of TaskQueues.PROVIDERS');
  // The default version gives the legacy list; anything newer gives the side-effect copy.
  const sel = block(src, /static\s+List<String>\s+providers\([^)]*\)\s*\{/);
  assert.match(sel, /DEFAULT_VERSION[\s\S]*LEGACY_PROVIDERS/);
});

test('criterion 3: the for loop no longer references TaskQueues.PROVIDERS directly', () => {
  const src = stripComments(need(IMPL));
  const loop = /for\s*\(\s*(?:final\s+)?[\w<>\[\]]+\s+provider\s*:\s*([^)]*)\)/.exec(src);
  assert.ok(loop, 'no for-each loop over providers');
  assert.doesNotMatch(loop[1], /TaskQueues|PROVIDERS\b(?<!LEGACY_PROVIDERS)/, `the loop iterates over ${loop[1]}`);
  // The only mentions of TaskQueues.PROVIDERS are inside the sideEffect supplier.
  const uses = src.split('\n').filter((l) => /TaskQueues\s*\.\s*PROVIDERS/.test(l));
  assert.equal(uses.length, 1, `TaskQueues.PROVIDERS appears on ${uses.length} lines: ${uses.join(' | ')}`);
  assert.match(uses[0], /sideEffect/);
  assert.ok(!/for\s*\([^)]*TaskQueues\.PROVIDERS/.test(src));
});

test('criterion 4: an active test shows a legacy run checks exactly the 4 legacy providers, longer or shorter current list', () => {
  const files = git(['ls-tree', '-r', '--full-tree', '--name-only', NEWEST, `vm-intent/backend/src/test/`]).split('\n').filter((f) => f.endsWith('.java'));
  const found = [];
  for (const f of files) {
    const src = git(['show', `${NEWEST}:${f}`]).replace(/\r\n/g, '\n');
    if (!/LEGACY_PROVIDERS|DEFAULT_VERSION/.test(src) || !/InventoryCheckWorkflowImpl/.test(src)) continue;
    if (/@Disabled\b[^\n]*\n\s*(?:public\s+)?class\b/.test(src)) continue;
    const re = /((?:\s*@\w+(?:\([^)]*\))?\s*)+)void\s+(\w+)\s*\([^)]*\)[^{]*\{/g;
    let m;
    while ((m = re.exec(src))) {
      if (!/@Test\b/.test(m[1]) || /@Disabled\b/.test(m[1])) continue;
      const body = block(src.slice(m.index), /void\s+\w+\s*\([^)]*\)[^{]*\{/);
      const b = stripComments(body);
      if (/LEGACY_PROVIDERS/.test(b) && /DEFAULT_VERSION/.test(b) && /assertEquals/.test(b)
        && /"proxmox"|longer|shorter|\{\s*\}|"aws"\s*,\s*"gcp"/.test(body + b)) found.push(`${f}#${m[2]}`);
    }
  }
  assert.ok(found.length >= 1, 'no active @Test that runs the default version and asserts LEGACY_PROVIDERS against a longer/shorter list');
});

test('criterion 4: the legacy test really exercises a longer and a shorter TaskQueues.PROVIDERS and the v1 replay', () => {
  const f = `${TESTJ}/workflow/InventoryProviderListTest.java`;
  const src = at(f);
  if (src === null) return; // the developer may have named the file differently; the previous test covers any name
  const b = stripComments(src);
  assert.match(b, /Workflow\s*\.\s*DEFAULT_VERSION/);
  assert.match(b, /replayWorkflowExecution\(\s*\w+\s*,\s*InventoryCheckWorkflowImpl\.class/);
  assert.doesNotMatch(b, /@Disabled/);
});

test('criterion 4: the existing InventoryCheckTest methods are unchanged', () => {
  assert.deepEqual(touched(/(^|\/)InventoryCheckTest\.java$/), []);
  const src = need(`${TESTJ}/workflow/InventoryCheckTest.java`);
  assert.match(src, /void findsMissingVmsAndOrphans\(/);
  assert.match(src, /void doesNotMarkMostOfAProvidersVmsMissing\(/);
  assert.doesNotMatch(src, /@Disabled/);
});

test('criterion 5 (source): no commit for this requirement touches the OpenAPI snapshot', () => {
  assert.deepEqual(touched(/(^|\/)docs\/openapi\.json$/), []);
  assert.deepEqual(touched(/openapi[^/]*\.(json|ya?ml)$/i), []);
});

test('criterion 6: no commit touches InventoryActivities, InventoryActivitiesImpl, security/, deploy/azure/ or docs/SECURITY.md', () => {
  assert.deepEqual(touched(/(^|\/)InventoryActivities(Impl)?\.java$/), []);
  assert.deepEqual(touched(/(^|\/)security\//), []);
  assert.deepEqual(touched(/(^|\/)deploy\/azure\//), []);
  assert.deepEqual(touched(/(^|\/)docs\/SECURITY\.md$/), []);
});

test('criterion 6: Models.InventoryFinding is unchanged', () => {
  for (const c of CHANGES) {
    const f = c.files.find(([, p]) => /(^|\/)workflow\/Models\.java$/.test(p));
    if (!f) continue;
    const rec = (sha) => /record\s+InventoryFinding\s*\([^)]*\)/.exec(git(['show', `${sha}:vm-intent/${MAINJ}/workflow/Models.java`]))?.[0];
    assert.equal(rec(c.sha), rec(`${c.sha}^`), `Models.InventoryFinding changed in ${c.sha.slice(0, 8)}`);
  }
});
