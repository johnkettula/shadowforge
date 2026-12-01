package com.example.vmintent.workflow;

import com.example.vmintent.spec.SpecCanonicalizer;
import com.example.vmintent.spec.VmSpec;
import com.example.vmintent.workflow.Models.BatchItem;
import com.example.vmintent.workflow.Models.IntentRequest;
import com.example.vmintent.workflow.Models.InventoryFinding;
import com.example.vmintent.workflow.Models.InventoryReport;
import com.example.vmintent.workflow.Models.ReconcileRequest;
import com.example.vmintent.workflow.Models.RequestStatus;
import com.example.vmintent.workflow.Models.ShardProgress;
import com.example.vmintent.workflow.Models.ShardRequest;
import com.example.vmintent.workflow.Models.VmLifecycle;
import io.temporal.client.WorkflowClient;
import io.temporal.client.WorkflowOptions;
import io.temporal.client.WorkflowStub;
import io.temporal.testing.TestWorkflowEnvironment;
import io.temporal.testing.WorkflowReplayer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The scenarios behind the histories recorded in the repository. They run in every build as
 * ordinary tests; with -Dhistories.record=true they also save the history, if it isn't saved yet,
 * for ReplayTest to replay against later versions of the code.
 */
class RecordedHistoriesTest {

    private TestWorkflowEnvironment env;
    private TestFakes.FakeCloud cloud;
    private TestFakes.FakeRecords records;

    @BeforeEach
    void setUp() {
        env = TestWorkflowEnvironment.newInstance();
        cloud = new TestFakes.FakeCloud();
        records = new TestFakes.FakeRecords();
        TestFakes.startWorkers(env, cloud, records, new TestFakes.FakeLink());
    }

    @AfterEach
    void tearDown() {
        env.close();
    }

    /** intent-v2-multi-existing: two VMs, one already there, the other built by a vm- child workflow. */
    @Test
    void multiVmRequestWithOneVmThatAlreadyExisted() throws Exception {
        // First app-01 is built and app-02 fails and is rolled back, so only app-01 exists.
        cloud.failNames.add("app-02");
        IntentWorkflow first = start("req-multi-first", "2 small ubuntu servers on aws called app");
        assertEquals("PARTIAL", WorkflowStub.fromTyped(first).getResult(RequestStatus.class).state());
        cloud.failNames.clear();

        IntentWorkflow wf = start("req-multi-existing", "2 small ubuntu servers on aws called app");
        RequestStatus done = WorkflowStub.fromTyped(wf).getResult(RequestStatus.class);
        assertEquals("COMPLETED", done.state(), done.message());
        assertEquals("All 2 VMs are running (1 already existed: app-01).", done.message());
        assertEquals(1, done.vms().size());
        assertEquals("app-02", cloud.nameById.get(done.vms().get(0).vmId()));

        WorkflowReplayer.replayWorkflowExecution(
                env.getWorkflowClient().fetchHistory("req-multi-existing"), IntentWorkflowImpl.class);
        HistoryRecorder.record(env.getWorkflowClient(), "req-multi-existing", "intent-v2-multi-existing");
    }

    /**
     * intent-v2-signed-in: a signed-in request (IntentRequest.owner set) whose VM is built by a vm-
     * child workflow. The other histories have no owner; this one pins the owner-dependent path. The
     * saved file was recorded while VmIdentity.hash still ignored the owner, before per-user identity.
     */
    @Test
    void signedInRequestBuildsItsVm() throws Exception {
        IntentWorkflow wf = start("req-signed-in", "small debian vm on azure", "alice-signed-in");
        RequestStatus done = WorkflowStub.fromTyped(wf).getResult(RequestStatus.class);
        assertEquals("COMPLETED", done.state(), done.message());
        assertEquals(done.interpretation().spec().name(), cloud.nameById.get(done.vm().vmId()));
        assertEquals(1, cloud.created.get());

        WorkflowReplayer.replayWorkflowExecution(
                env.getWorkflowClient().fetchHistory("req-signed-in"), IntentWorkflowImpl.class);
        HistoryRecorder.record(env.getWorkflowClient(), "req-signed-in", "intent-v2-signed-in");
    }

    /** lifecycle-v1-renewed:a VM's lifecycle that took a renew update, captured while still running. */
    @Test
    void lifecycleRenewed() throws Exception {
        VmSpec spec = TestFakes.spec("renewed", "aws", 10);
        String hash = SpecCanonicalizer.hash(spec);
        VmReconcileWorkflow build = env.getWorkflowClient().newWorkflowStub(VmReconcileWorkflow.class,
                WorkflowOptions.newBuilder().setTaskQueue(TaskQueues.INTENT).setWorkflowId("vm-" + hash).build());
        build.reconcile(new ReconcileRequest(spec, hash, "jdoe", "req-renewed", null));
        records.state.put(hash, "RUNNING");
        LifecycleWorkflowTest.eventually(() -> records.lifecycles.containsKey(hash), "the lifecycle workflow started");

        String id = VmLifecycleWorkflowImpl.workflowId(hash);
        assertTrue(id.startsWith("life-"), id);
        VmLifecycleWorkflow life = env.getWorkflowClient().newWorkflowStub(VmLifecycleWorkflow.class, id);
        long firstExpiry = life.status().expiresAtMs();
        env.sleep(Duration.ofDays(8));
        assertTrue(life.status().warned());
        VmLifecycle after = life.renew("jdoe", 7);
        assertEquals(firstExpiry + Duration.ofDays(7).toMillis(), after.expiresAtMs());
        assertEquals("ACTIVE", after.state());

        WorkflowReplayer.replayWorkflowExecution(env.getWorkflowClient().fetchHistory(id), VmLifecycleWorkflowImpl.class);
        HistoryRecorder.record(env.getWorkflowClient(), id, "lifecycle-v1-renewed");
    }

    /** batchshard-v1-duplicate: a shard given the same spec twice; one vm- child builds it, the other is a duplicate. */
    @Test
    void batchShardWithADuplicateItem() throws Exception {
        BatchItem same = TestFakes.item("twin", 0);
        String id = BatchProvisionWorkflowImpl.shardId("batch-recorded", 0);
        BatchShardWorkflow shard = env.getWorkflowClient().newWorkflowStub(BatchShardWorkflow.class,
                WorkflowOptions.newBuilder().setTaskQueue(TaskQueues.INTENT).setWorkflowId(id).build());
        ShardProgress p = shard.run(new ShardRequest("batch-recorded", 0, List.of(same, same), 2, "jdoe"));

        assertEquals(1, p.running());
        assertEquals(1, p.duplicate());
        assertEquals(0, p.failed());
        assertEquals(1, cloud.created.get(), "one VM for the two identical items");
        assertEquals(1, records.count("DUPLICATE"));

        WorkflowReplayer.replayWorkflowExecution(env.getWorkflowClient().fetchHistory(id), BatchShardWorkflowImpl.class);
        HistoryRecorder.record(env.getWorkflowClient(), id, "batchshard-v1-duplicate");
    }

    /**
     * inventory-v2-provider-list: an inventory check over all four clouds, with one AWS VM gone (its
     * lifecycle is told) and one made by hand. It records the 'provider-list' version and the side
     * effect that holds the list. inventory-v1-checked is the same scenario, saved while the check
     * still looped over TaskQueues.PROVIDERS directly, before that version.
     */
    @Test
    void inventoryCheckWithAMissingVmAndAnOrphan() throws Exception {
        String kept = build("kept");
        String gone = build("gone");
        cloud.vanished.add(records.results.get(gone).vmId());
        cloud.extra.add("i-handmade");

        String id = "inventory-check-recorded";
        InventoryCheckWorkflow check = env.getWorkflowClient().newWorkflowStub(InventoryCheckWorkflow.class,
                WorkflowOptions.newBuilder().setTaskQueue(TaskQueues.INTENT).setWorkflowId(id).build());
        InventoryReport report = check.run();

        assertEquals(List.of("vsphere", "aws", "azure", "gcp"),
                report.findings().stream().map(InventoryFinding::provider).toList());
        assertEquals(1, report.missingCount());
        assertEquals(1, report.orphanCount());
        assertEquals("MISSING", records.state.get(gone));
        assertEquals("RUNNING", records.state.get(kept));

        WorkflowReplayer.replayWorkflowExecution(env.getWorkflowClient().fetchHistory(id), InventoryCheckWorkflowImpl.class);
        HistoryRecorder.record(env.getWorkflowClient(), id, "inventory-v2-provider-list");
    }

    /** Builds a running AWS VM with its lifecycle, as InventoryCheckTest does. */
    private String build(String name) {
        VmSpec spec = TestFakes.spec(name, "aws", 30);
        String hash = SpecCanonicalizer.hash(spec);
        VmReconcileWorkflow wf = env.getWorkflowClient().newWorkflowStub(VmReconcileWorkflow.class,
                WorkflowOptions.newBuilder().setTaskQueue(TaskQueues.INTENT).setWorkflowId("vm-" + hash).build());
        wf.reconcile(new ReconcileRequest(spec, hash, "jdoe", "req-" + name, null));
        LifecycleWorkflowTest.eventually(() -> records.lifecycles.containsKey(hash), "lifecycle started");
        return hash;
    }

    /** Starts a request and confirms the spec it shows. */
    private IntentWorkflow start(String id, String text) {
        return start(id, text, null);
    }

    /** owner null = a request with no owner, as before sign-in existed. */
    private IntentWorkflow start(String id, String text, String owner) {
        IntentWorkflow wf = env.getWorkflowClient().newWorkflowStub(IntentWorkflow.class,
                WorkflowOptions.newBuilder().setTaskQueue(TaskQueues.INTENT).setWorkflowId(id).build());
        WorkflowClient.start(wf::run, owner == null
                ? new IntentRequest(text, "jdoe", "test", false)
                : new IntentRequest(text, "jdoe", "test", false, owner));
        LifecycleWorkflowTest.eventually(() -> {
            try {
                return "AWAITING_CONFIRMATION".equals(wf.status().state());
            } catch (Exception e) {
                return false;
            }
        }, "state AWAITING_CONFIRMATION");
        wf.confirm();
        return wf;
    }
}
