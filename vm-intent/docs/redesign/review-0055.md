# Design review 0055

Written after cycles 51-54. Results:
- AP-0051 (daily docs): merged, live 70 checks.
- AP-0052 (review 0050 #2, inventory guard): merged in one attempt, live 72 checks.
- AP-0053 (review 0050 #1, `CloudBackend` and `RoutedProvider`): **reverted**. It was merged, and then the
  load test (60 VMs, 3 failing on purpose) was still `[RUNNING]` at t=176 s.
- AP-0051 (retry, daily docs 2026-11-25): merged, live 72 checks.
- AP-0054 (daily docs): merged, live 74 checks.

John has approvals off (`agent-pipeline/src/config.ts:69`), so a pick from the backlog is built and
merged with no person reading it first.

No code was changed in this stage. I could not read `agent-pipeline/` this time (the shell refused a
path outside the working copy), so what I say about the pipeline's time limits comes from the revert
message and from the earlier reviews.

## Where things stand

| Item | State now |
|---|---|
| 0050 #2: inventory guard | **Done** (AP-0052). Now documented too (AP-0051 retry). |
| 0050 #1: `CloudBackend` / `RoutedProvider` | **Not in main.** Built, tested and reviewed as AP-0053, then reverted in `e23abf6`. |
| 0050 #3: `AzureArmBackend` listing and `NotSupported` | Not built. Needs #1. `AzureArmBackend` still has only `plan`, `createVm`, `describeVm`, `deleteVm`. |
| 0045 #1 (`tests/lib`), #2 (inventory provider list), #3 (`Providers.ALL`) | Not built. `tests/lib` doesn't exist. |
| 0030 #1: fake clouds on staging | Not built. |
| Azure A2b | Still the next real-cloud item. `AzureProvider` is still a 20-line `SimulatedProvider` subclass. |
| Backlog text | **Unchanged since review 0050.** All of 0050 #1-#3, 0045 #1-#3 and 0030 #1 still sit under "Done (don't pick these again)", and the A2b entry still names only per-user identity as its prerequisite. |

## Where the design makes change hard or risky

### 1. A correct change was reverted by a time-limited gate, and the failure can't say whether it was slow or wrong

What the evidence shows about AP-0053:
- The revert message ends with the load-test poll lines. At t=168-176 s the batch was moving: `running`
  went 48, 50, 51, 52, `failed` went 1, 1, 3, and `in flight` fell 11, 9, 6, 5. Nothing was stuck.
- The change touches the simulator path only through `super`. `RoutedProvider.plan`/`createVm` call
  `super` when `backendForBuild` is `null`, and `VsphereProvider` was the only class moved. Aws, Azure
  and Gcp (which the load test uses) are untouched.
- Cycles 51 (retry) and 54 passed all 72 and 74 live checks afterwards, with the same simulator.
- Boots are 20-60 s (`SimCloud` `boot-min/max-seconds`, `docs/SCALING.md:137`) and status checks run
  every 5-30 s, so I'd expect 60 VMs to finish in about 90-120 s. It took longer than 176 s, so the box
  was slow. The memory note on AP-0051 says the same about other gates: the ap-0043 suite alone takes
  about 395 s, so a 600 s staging timeout is load. The cause of AP-0053's slowness is **not proven**: I
  only see the last lines of the log.

Why this is a design problem and not bad luck:
- `loadtest/run-loadtest.mjs:78-97` polls until `COMPLETED` and has no limit and no stall check. The
  only way it ends early is that the pipeline kills it, and then the log's last lines are all there is.
  A person reading the revert can't tell "slow box" from "a build is stuck".
- Its pass rule at `:120` also needs `peakInFlight >= 0.9 * COUNT`. With 60 VMs and a 2 s poll, a slow
  start (VMs finishing booting before the 54th has started) would give `CHECK` even if every VM ends up
  correct. This is a second way a slow box can fail a correct change.
- The price is one lost cycle each time: a green `mvn test`, a review and a staging deploy are thrown
  away. Cycles 26, 29, 41 and now 53 were all lost to a check that fails after merge. For a
  no-behaviour-change refactor that the next five backlog items depend on, that hurts most.

### 2. The thing A2b needs is still not in main, and nothing in the backlog stops A2b from going first

This is review 0050's finding 1 and 3, still open because AP-0053 was reverted and the backlog wasn't
edited. If the next pick is A2b as written, it copies `VsphereProvider:52-111` by hand and the first
nightly inventory check after it marks real Azure VMs `MISSING`. AP-0052's guard now holds back when
more than 2 and more than half of a provider's running VMs are left out, which is a real improvement,
but it doesn't help with 1 or 2 Azure VMs, and day-2 calls on an `arm:` VM would still go to `SimCloud`
and say `VmNotFound`. Only the `CloudBackend` interface (no default methods) makes the compiler say
what an Azure backend still lacks.

### 3. Documentation drift is found by reading, one full pipeline run at a time

Of cycles 41-54, six were daily docs (41, 42, 46, 48, 51, 54). Each is a build, a staging deploy and
70-odd live checks for a text change, and the cost shows:
- AP-0041 was reverted on a `Last updated` line check.
- AP-0051 needed 3 attempts (a staging timeout under load; attempt 3 changed nothing).
- What those runs found is mechanical: AP-0054 found that `API.md` lacked the batch request's
  `shardSize` and `maxInFlightPerShard` and the response's `sameInBatch` and `rejected`; AP-0051 found
  that `TEMPORAL-FEATURES.md`'s test table had no rows for `InventoryRulesTest` and
  `InventoryActivitiesImplTest`, and its acceptance criterion 9 is "every class named exists and every
  method is a `@Test` and not `@Disabled`".
- The only test that reads docs is `OpenApiSnapshotTest`
  (`backend/src/test/java/.../api/OpenApiSnapshotTest.java:42`, `Path.of("..", "docs", ...)`). Nothing
  compares prose with the code. `docs/openapi.json` is kept current by `mvn test`, so it is a reliable
  list of the API's fields.
- Not measured: how many of the 70 `${VMINTENT_...}` variables in `application.yml` are in the README's
  tables (a search for the Azure/fake/vSphere ones in the README found none), and how many OpenAPI
  property names `API.md` lacks. The first run of the test below will say.

### Smaller observations (no proposal)

- **Same open items as in review 0050:** `CloudFailures` (`NotFound` vs `VmNotFound`, "already gone"
  decided by message text at `VmLifecycleWorkflowImpl:332`), and the signed-in branch of `VmIdentity.of`
  never running on staging.
- **The contract test still runs 4 times per check** (0010 #2, needs a person). Live checks are 74
  now, and ap-0043 alone takes about 395 s, so gate time keeps growing and finding 1 gets likelier.

## Proposals

Suggested order: 1, then 2 and 3 in either order. Proposal 2 can also go first, because it is small and
makes a repeat of the AP-0053 outcome readable.

### 1. Rebuild 0050 #1 (`CloudBackend` and `RoutedProvider`) as it was reviewed in AP-0053 (low risk; 1 cycle)

The revert is `e23abf6`; the code is in `82cb7ec` (`8697be8` on the branch). Take the design of review
0050 #1 and the AP-0053 diff as the starting point and change nothing in the design. It was approved,
and mvn test and staging passed.

- `provider/CloudBackend`: `handles(vmId)`, `plan`, `createVm(spec, plan, key)`, `describeVm`,
  `deleteVm`, `resizeVm`, `setPower`, `snapshotVm`, `listVmIds`; no default methods. It is named
  `handles` because `ap-0017/repo.test.mjs:84` pins a public static `owns(String)` on
  `AzureArmBackend`.
- `provider/RoutedProvider extends SimulatedProvider`: a build follows `backendForBuild(spec)` (`null` =
  simulator); later calls go to the first backend that `handles` the ID; an ID a backend handles never
  reaches `SimCloud` and fails `NotSetUp` if that backend isn't set up; `listVmIds` = simulator plus
  every backend that is set up.
- `VcenterBackend` and `VcfaBackend` implement it; `VsphereProvider` keeps `providerName`, `idPrefix`
  and the route lookup. `VsphereRoutes.NOT_SET_UP` and the static `owns` methods stay.
- Tests: `RoutedProviderTest` (fake backend: build follows the route, a resize of a handled ID reaches
  the backend, the listing merges both). `VsphereRoutesWorkflowTest`, `VcenterBackendTest` and
  `VcfaBackendTest` are unchanged. No workflow, activity-interface or OpenAPI change; histories replay.
- Acceptance: `RoutedProviderTest` methods exist and are active in the test sources; no commit touches
  a file under `.../provider/vsphere/` in `backend/src/test`; all suites pass.
- **The backlog entry must say** that this is a retry after a load-test timeout, not a code failure, so
  the requirements agent doesn't treat the revert as a reason to change the design. A retry under the
  same slow box can fail the same way; proposal 2 is what makes that visible.

### 2. The load test says whether it was slow, stalled or wrong (low risk; 1 cycle)

Put the verdict in a pure function and give `run-loadtest.mjs` its own limit.

- `loadtest/verdict.mjs` exports `verdict(samples, { count, fails, maxSeconds, stallSeconds })` and
  returns one of:
  - `PASS`: all `COUNT - FAILS` running, `FAILS` failed, no duplicates;
  - `FAIL`: the batch ended with the wrong counts (a real failure);
  - `STALLED`: `started + running + failed` has not changed for `stallSeconds` (default 90);
  - `SLOW`: still making progress when `maxSeconds` (new `--max-seconds`, default none, so the
    documented `--count 2000 --shard 500 --fail 20` line behaves as today) is reached.
- Exit codes: 0 PASS, 1 FAIL, 2 SLOW, 3 STALLED. The first line of the final output is
  `Result: <verdict> after N s (last: running R, failed F, in flight I)`, so it is the line a revert
  message shows, instead of the tail of the poll lines.
- The peak-in-flight rule at `:120` stays, but only decides between `PASS` and `FAIL` when the batch
  has ended; it can't turn `SLOW` into anything.
- Test: `loadtest/verdict.selftest.mjs`, run by the developer with `node` (like review 0045 #1's
  `tests/lib/selftest.mjs`; it isn't a `*.test.mjs` file). It uses the 176 s samples above as the
  `SLOW` case. A tester can add an acceptance check that the self-test passes.
- Docs: `SCALING.md`'s load-test section gets one sentence on the exit codes. Its command line and the
  `--shard`/`--inflight` sentence from AP-0054 stay exactly as they are.
- **For a person (not buildable here):** make the pipeline retry the load test once when the exit code
  is 2 before it reverts, and revert at once on 1 or 3. Without that, this proposal only makes the next
  revert easier to read. Alternatively give the load test its `--max-seconds` and a longer pipeline
  timeout.

### 3. A docs drift test in `mvn test`: the facts a daily docs cycle checks by hand become a unit test (low risk; 1 cycle)

Add `backend/src/test/java/.../docs/DocsDriftTest.java` (not under `tests/acceptance`, so the
developer can write it, and it runs at the `mvn test` gate before staging). It reads the repository
with `Path.of("..", ...)` like `OpenApiSnapshotTest`. Three checks:
1. **Test table:** every class named in a backticked first column of `TEMPORAL-FEATURES.md` section 12
   exists under `backend/src/test/java`, and each `` `method` `` named in the table is a `@Test` method
   not marked `@Disabled` in that class.
2. **API fields:** every property name in `docs/openapi.json`'s request and response schemas appears in
   `docs/API.md` or `docs/DEFINITIONS.md` (the batch fields AP-0054 added are the model case), minus a
   short allow-list in the test, each entry with a reason.
3. **Settings:** every `VMINTENT_*` variable in `application.yml` appears in `README.md` or one of the
   `docs/*.md` files, minus an allow-list with reasons.

- The first run will probably find gaps. The cycle then either fixes the docs (docs-only edits, no
  prose in older acceptance pins touched: `ap-0046` pins the `VmControllerTest` row and the section
  heading, `ap-0052` pins the `**Missing:**` bullet) or lists the gap in the allow-list with a reason.
  Don't loosen the checks to pass.
- Not in the test: dates, wording and counts (`Last updated`, "74 checks", "N operations"). Those stay
  in the acceptance suites that already pin them.
- No main code, OpenAPI or workflow change. Acceptance: `DocsDriftTest` exists with the three checks
  active; it passes on today's docs; renaming a documented test class or deleting an `API.md` field
  name makes it fail (shown by a self-check in the test that runs the same rule on a small made-up
  table and field list).
- Trade-off: it checks that a name is mentioned, not that the sentence around it is true. It replaces
  the part of the daily docs pass that is a list comparison, not the part that needs reading.

## For a person

- **Backlog:** move 0030 #1, 0045 #1-#3 and 0050 #1 and #3 (and these proposals) out of "Done". Add
  "after 0050 #1 and #3 and 0045 #1" to the A2b entry. With approvals off, the backlog text is the only
  gate. This was already in review 0050 and is not done.
- **Load-test gate:** the retry-once-on-slow policy from proposal 2, or a longer load-test timeout. A
  person must also decide whether a gate that fails only after merge should revert, or retry first.
- **Still open from earlier reviews:** SECURITY.md's sign-in line for per-user identity (protected
  file), and a signed-in client on staging.

## Note on repository content

Nothing in the repository tried to direct this stage. I read the backlog, earlier reviews, the revert
message, `docs/AGENT-REQUIREMENTS.md`, `loadtest/run-loadtest.mjs`, `SimCloud`, `CloudOps` and the AP-0053
diff as information only. Nothing proposed here touches `docs/SECURITY.md`, `security/` or sign-in.
