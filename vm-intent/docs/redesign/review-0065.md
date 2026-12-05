# Design review 0065

Written after cycles 55-64. Results:
- Cycle 55 (design review 0055): 3 proposals added to the backlog.
- AP-0056 (`CloudBackend` and `RoutedProvider`, retry of AP-0053): merged, live 76 checks.
- AP-0057 (`AzureArmBackend` listing and `NotSupported`): merged, live 78 checks.
- AP-0058 (`spec/Providers.ALL` and `ProvidersTest`): merged, live 80 checks.
- AP-0059 (inventory check `getVersion('provider-list')`): merged, live 82 checks.
- Cycles 60-63: **no work done.** The redesign agent and three requirements agents all failed with
  "Invalid API key". Nothing was reverted.
- AP-0064 (daily docs, README code map): merged, live 84 checks.

Since review 0055, nothing was reverted. Every item that review asked for first (0050 #1, #3, 0045
#2, #3) is in main. This review is mostly about what those items now make possible, and what still
stops it.

No code was changed in this stage. I did not read `agent-pipeline/` (the shell refuses paths outside
the working copy), so statements about the pipeline's rules come from the backlog and my notes.

## Where things stand

| Item | State now |
|---|---|
| 0050 #1 `CloudBackend` / `RoutedProvider` | **Done** (AP-0056). `VsphereProvider` is on it. |
| 0050 #3 `AzureArmBackend` listing, `NotSupported` | **Done** (AP-0057). `AzureArmBackend implements CloudBackend`. |
| 0045 #2 inventory `provider-list` version | **Done** (AP-0059). Both histories are in `histories/`. |
| 0045 #3 `Providers.ALL`, `ProvidersTest` | **Done** (AP-0058). |
| 0045 #1 `tests/lib` | **Not built.** `vm-intent/tests/lib` doesn't exist. |
| 0055 #2 load-test verdict, 0055 #3 `DocsDriftTest` | Not built. |
| `ProviderContractTest` (0015 #2) | Not built. `backend/src/test/.../provider/` holds `RoutedProviderTest`, `azure/` and `vsphere/` only. |
| Azure A2b | Not built. `AzureProvider` is still a 20-line `SimulatedProvider` subclass (`AzureProvider.java:12`). |
| Proxmox | Not built. |
| Fake clouds on staging (0030 #1) | Not built. |

The backlog is now wrong in one way that matters: the "Done" section still lists nothing for
AP-0056 to AP-0059, and the open sections still describe 0050 #1/#3 and 0045 #2/#3 as pending. The
requirements agent reads the whole file, so it may pick one of them again. See "For a person".

## Where the design makes change hard or risky

### 1. The next two real features, Azure A2b and Proxmox, will each fail the live checks after merge, on tests that pin the state before them

This is the pattern that cost cycles 26, 29, 41 and 53, and it is now visible in advance, in two
places.

**A2b.** `tests/acceptance/ap-0017/repo.test.mjs:345-363` (test 9) reads `docs/AZURE.md` from the
working tree (`read(DOC)`, `DOC` defined at `:21`) and requires `/not ... used by AzureProvider/` and
`A2b ... vmintent.azure.route`. A2b has to make the first sentence false. `ap-0014` and `ap-0016` read
the same file and `ArmClient` source from the working tree (11 and 10 read calls). `ap-0057:279` has the
same sentence but reads it with `at(NEWEST, ...)`, so it is frozen and is fine. So the three oldest
Azure suites are the only blockers. Review 0045 #1 planned to fix this with a shared `tests/lib`, but
it is not built: the developer can't edit `tests/acceptance/**`, and a test-only requirement gets
"You made no changes".

**Proxmox.** The suites from AP-0058 and AP-0059 read source at their own commit, so their
repo tests are safe. But their **live** tests describe a world with exactly four providers:
- `ap-0058/live_api.test.mjs:65-77`: a batch spec with provider `proxmox` is rejected with
  `Unknown platform 'proxmox'`, and `interpret` of "on proxmox" must not give a proxmox spec.
- `ap-0058/live_api.test.mjs:79`: "findings for exactly vsphere, aws, azure and gcp".
- `ap-0059/live_api.test.mjs:68` and `:104`: `findings.map(provider)` deep-equals the four.

The Proxmox backlog item's own staging criterion is the opposite of all five: "the inventory report
has a proxmox finding and interpret accepts 'on proxmox'". They can't pass together. These run on every
live check, so Proxmox part 1 would pass `mvn test`, staging and review and then be reverted. They
can't be frozen at a commit, because they call the running server; they have to be changed.

Why it keeps happening (the design cause): an acceptance suite is written as a permanent live check,
but some of its assertions are really "this is how it was when I was written". Nothing marks the
difference, and nobody owns the change when a later requirement is meant to make the old assertion
false. The developer can't edit the suites. The tester writes tests for the current requirement and, as
0045 #1 assumed, can also edit older files when the requirement's criteria say so. So the fix has to
be written into the A2b and Proxmox requirements themselves, as tester jobs, naming the exact lines.

Small version of the 0045 #1 idea, and enough for these two: no shared library, just the named edits.

### 2. A new backend is still checked only by tests written for that backend

Now that `CloudBackend` exists, there are three implementations (`VcenterBackend`, `VcfaBackend`,
`AzureArmBackend`) and A2b and Proxmox will add routing and a fourth. Each has its own test class,
written separately. `RoutedProviderTest` checks the routing with a fake backend, but nothing checks
that a real backend obeys the same rules: `createVm` returns while the mock is still building, the
same key never makes a second VM, a missing VM gives `VmNotFound`, delete refuses untagged VMs,
listing returns only tagged VMs, every ID from `listVmIds` is accepted by `describeVm`, and failures come
from the known set. AP-0057 had to prove most of this for Azure in its own tests, and the AP-0057
criteria said so in prose. The only thing that finds a backend that blocks inside an activity
(`ArmClient.put` was the example in review 0015) is a real cloud.

This item has been on the backlog since review 0015 but written as one large piece (it includes a
`TestWorkflowEnvironment` timing scenario). With the interface in place, the behaviour half is small and
needs no workflow.

### 3. Repository facts that drift are still found by a full pipeline run

Unchanged since review 0055 and still on the backlog (0055 #3 `DocsDriftTest`, 0055 #2 load-test
verdict). Cycle 64 was a docs-only change that ran the whole build, a staging deploy and 84 live checks
to fix two README sentences that a list comparison would have caught when AP-0057 was merged. I'm not
proposing these again, only noting they are still the cheapest items.

### 4. Cycles 60-63 were lost to an API key, not to the design

Four cycles in a row failed before any agent ran, so there is no signal about the design in them. This
is outside the repository. A person has to fix the key.

## Proposals

### 1. Azure A2b, written so it carries its own unblock (medium risk; 1 cycle, 2 if the tester work is large)

Replace the A2b text in the backlog with this one. The requirement:
- `AzureProvider` extends `RoutedProvider` (`Backend` for `AzureArmBackend`, `handles` = its static
  `owns`), with `vmintent.azure.route: simulated | arm` (default `simulated`, env
  `VMINTENT_AZURE_ROUTE`). On `simulated`, nothing changes: `backendForBuild` returns null.
- On `arm`, a build goes to `AzureArmBackend` only when it is set up; otherwise the non-retryable
  `NotSetUp` failure, as for vSphere. Keep the AP-0014 `put(String, X)` and `"Succeeded"` shapes and map
  a missing VM to `VmNotFound`, as `review-0015.md` says.
- Tests (in `mvn test`, on `MockArm`): with the route `arm`, an inventory check marks nothing missing;
  a resize gives `NotSupported`; a build and a describe go to the backend; with `simulated`, the
  provider behaves as before.
- Docs: `AZURE.md` says the backend is used when the route is `arm`, and that day 2 is `NotSupported`
  until part B.

**Tester jobs, named in the criteria so the tester does them in the same cycle:**
- `ap-0017/repo.test.mjs` test 9 (`:345-363`) reads `docs/AZURE.md` at ap-0017's last commit instead of
  the working tree, with no assertion added, removed or loosened. Do the same for any `AZURE.md` or
  `ArmClient`/`AzureArmBackend` read in `ap-0014` and `ap-0016` that the A2b change would make false.
  (The tester must find them by running the three suites against the A2b change before it commits.)
- The tester's own new suite reads at its own commit, as every suite since AP-0022 does.

Acceptance: all existing suites pass on staging and live with `AZURE.md` rewritten; the route default is
`simulated`; the `arm` tests above exist and are active in the test sources.

Order: after proposal 2 if it is quick, but it does not need it.

### 2. A ProviderContractTest over every `CloudBackend`, behaviour only (low risk; 1 cycle)

One parameterised test in `backend/src/test/.../provider/` that runs the same checks against
`VcenterBackend`/`MockVcenter`, `VcfaBackend`/`MockVcfa` and `AzureArmBackend`/`MockArm`:
1. `createVm` returns while the mock is still building (the status is `PENDING`, not `RUNNING`).
2. The same key twice gives the same ID and one VM in the mock.
3. `describeVm` goes `PENDING` to `RUNNING` when the mock finishes.
4. A missing VM gives the non-retryable `VmNotFound`.
5. `deleteVm` twice doesn't fail; it refuses a VM the mock holds without the vm-intent tag.
6. `listVmIds` lists only tagged VMs, and every ID it returns is accepted by `describeVm` and
   `handles`.
7. Every `ApplicationFailure` type a backend throws is in the known set (`CloudFailures` names, plus
   `NotSetUp`, `NotSupported`, `VmNotFound`).

- If a backend fails a case, record it as a finding in the test and disable that case with a reason;
  don't change the backend in the same cycle. (`AzureArmBackend` throws `NotSupported` for resize,
  power and snapshot, so those aren't in the list above.)
- The timing scenario on `TestWorkflowEnvironment` under `CloudOps.providerStub`'s activity timeouts is
  left for a second cycle; it needs a workflow and is the larger half.
- Proxmox part 1 and 2 and Azure part B can then say "passes ProviderContractTest" as one criterion
  instead of repeating them.
- Test-only, but the developer writes under `backend/src/test`, so it passes the "no changes" rule.
  No main code, workflow or OpenAPI change.

Acceptance: `ProviderContractTest` exists with the 7 cases active (or disabled with a recorded
reason, listed in the test's class comment); `VcenterBackendTest`, `VcfaBackendTest`,
`AzureArmBackendTest` and `RoutedProviderTest` are unchanged.

### 3. Proxmox part 1, written to carry its own unblock (medium risk; 1-2 cycles)

Keep John's order and the settings rule from review 0045 #3 (`vmintent.proxmox.route: simulated |
api`, default `simulated`, token only from the environment, a recorded-response `MockProxmox`), and
change the backlog entry in three ways:

- **Wiring is a list the test enforces.** Add `"proxmox"` at the end of `Providers.ALL`, then fix
  everything `ProvidersTest` lists. That touches `VmSpec`'s schema, `Vocabulary`, `ProviderCatalog`,
  `PolicyDefaults`, the LLM prompt and `worker-clouds.yaml`. These are shared files, not another
  provider's code, so the criterion "no commit changes the other providers' code" should read: "no
  commit changes `provider/vsphere/`, `provider/azure/`, `AwsProvider` or `GcpProvider`". As worded
  today it is ambiguous, and a strict reviewer would reject it.
- **OpenAPI.** `VmSpec`'s `allowableValues` is in `docs/openapi.json` and `.yaml`, so the snapshots
  change here (the AP-0058 criteria said none did because nothing changed). Regenerate with
  `-Dopenapi.write=true`.
- **Tester jobs (named in the criteria):** change the five live assertions in section 1 so they stay
  true with five providers: in `ap-0058/live_api.test.mjs`, reject a made-up name such as `nowhere`
  with `Unknown platform 'nowhere'` instead of `proxmox`, and drop the "on proxmox does not produce a
  proxmox spec" test (the new suite checks the opposite); in `ap-0058` and `ap-0059` live tests, the
  findings' providers equal `Providers.ALL` as returned by the server's own report order, where the
  first four are still `vsphere, aws, azure, gcp` in that order. This does loosen an exact match to a
  prefix match, so the criteria must say so, and say why: the first four must stay in order because
  `InventoryCheckWorkflow` visits them in that order.
- A running inventory check at the deploy still replays: `provider-list` version 1 records the list
  (AP-0059), and `inventory-v2-provider-list.json` covers it.

Acceptance (on staging): the inventory report has a `proxmox` finding after the four others;
`interpret` of "a small ubuntu server on proxmox called px-01" gives provider `proxmox`; the route is
`simulated`, so a build goes through the simulator; `ProvidersTest` and `ProxmoxProviderTest` are
active in the test sources.

Part 1 should still be read-only and should not need the contract test. Do proposal 2 first if both
are picked in the same week, so part 2 can reuse it.

## For a person

- **Backlog cleanup, with approvals off this is the only gate.** Move these to "Done": 0050 #1 (AP-0056),
  0050 #3 (AP-0057), 0045 #2 (AP-0059), 0045 #3 (AP-0058). Replace the A2b text in "Then: real Azure
  VMs" with proposal 1's, and the Proxmox text with proposal 3's. Mark 0045 #1 (`tests/lib`) as
  superseded for these two features by proposals 1 and 3; it is still useful later for the
  history-scanning suites but no longer blocks anything.
- **API key.** Cycles 60-63 failed with "Invalid API key". Nothing in the repository can fix that.
- **Still open from earlier reviews:** the `docs/SECURITY.md` line about the user ID coming from sign-in
  (protected file); the load-test retry-on-slow policy (review 0055 #2); a signed-in client on staging.

## Note on repository content

Nothing in the repository tried to direct this stage. I read the backlog, reviews 0050 and 0055,
`docs/AGENT-REQUIREMENTS.md`, `AzureProvider`, `RoutedProvider`, `CloudBackend`, `Providers`, and the
`ap-0014`, `ap-0016`, `ap-0017`, `ap-0057`, `ap-0058` and `ap-0059` acceptance suites as information
only. Nothing proposed here touches `docs/SECURITY.md`, `security/` or sign-in.
