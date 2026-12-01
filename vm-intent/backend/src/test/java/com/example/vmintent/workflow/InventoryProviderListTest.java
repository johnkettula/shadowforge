package com.example.vmintent.workflow;

import com.example.vmintent.workflow.Models.InventoryFinding;
import com.example.vmintent.workflow.Models.InventoryReport;
import io.temporal.api.common.v1.Payloads;
import io.temporal.api.enums.v1.EventType;
import io.temporal.api.history.v1.HistoryEvent;
import io.temporal.client.WorkflowOptions;
import io.temporal.common.WorkflowExecutionHistory;
import io.temporal.common.converter.DefaultDataConverter;
import io.temporal.testing.TestWorkflowEnvironment;
import io.temporal.testing.WorkflowReplayer;
import io.temporal.workflow.Workflow;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Which clouds an inventory check visits. Checks started before the 'provider-list' version keep
 * the four they started with, so adding a provider can't change the steps of a running check.
 */
class InventoryProviderListTest {

    private static final List<String> LEGACY_READ_QUEUES =
            List.of("vsphere-read-q", "aws-read-q", "azure-read-q", "gcp-read-q");

    @Test
    void aLegacyRunChecksExactlyTheFourLegacyProviders() throws Exception {
        assertEquals(List.of("vsphere", "aws", "azure", "gcp"), InventoryCheckWorkflowImpl.LEGACY_PROVIDERS);
        // Whatever TaskQueues.PROVIDERS holds by then, longer or shorter, a legacy run doesn't read it.
        String[][] lists = {
                {"vsphere", "aws", "azure", "gcp", "proxmox"}, {"aws", "gcp"}, {}, TaskQueues.PROVIDERS};
        for (String[] current : lists) {
            assertEquals(InventoryCheckWorkflowImpl.LEGACY_PROVIDERS,
                    InventoryCheckWorkflowImpl.providers(Workflow.DEFAULT_VERSION, () -> {
                        throw new AssertionError("a legacy run read the current list " + Arrays.toString(current));
                    }));
        }

        // A check recorded before the version: one listVmIds per legacy provider, no 'provider-list'
        // marker, and today's code replays it step for step.
        WorkflowExecutionHistory v1 = ReplayTest.history("inventory-v1-checked");
        assertEquals(LEGACY_READ_QUEUES, listVmIdsQueues(v1));
        assertTrue(markers(v1).isEmpty(), "no markers in a check from before the version");
        WorkflowReplayer.replayWorkflowExecution(v1, InventoryCheckWorkflowImpl.class);
    }

    @Test
    void version1ChecksTheCurrentList() {
        List<String> longer = List.of("vsphere", "aws", "azure", "gcp", "proxmox");
        assertEquals(longer, InventoryCheckWorkflowImpl.providers(1, () -> longer.toArray(new String[0])));
        assertEquals(List.of("aws"), InventoryCheckWorkflowImpl.providers(1, () -> new String[] {"aws"}));
    }

    @Test
    void aNewRunRecordsTheProviderList() throws Exception {
        try (TestWorkflowEnvironment env = TestWorkflowEnvironment.newInstance()) {
            TestFakes.startWorkers(env, new TestFakes.FakeCloud(), new TestFakes.FakeRecords(), new TestFakes.FakeLink());
            String id = "inventory-check-provider-list";
            InventoryReport report = env.getWorkflowClient().newWorkflowStub(InventoryCheckWorkflow.class,
                    WorkflowOptions.newBuilder().setTaskQueue(TaskQueues.INTENT).setWorkflowId(id).build()).run();

            assertEquals(List.of(TaskQueues.PROVIDERS), report.findings().stream().map(InventoryFinding::provider).toList());
            WorkflowExecutionHistory history = env.getWorkflowClient().fetchHistory(id);
            List<HistoryEvent> markers = markers(history);
            assertEquals(List.of("Version", "SideEffect"),
                    markers.stream().map(e -> e.getMarkerRecordedEventAttributes().getMarkerName()).toList());
            assertEquals("provider-list", detail(markers.get(0), "changeId", String.class));
            assertEquals(List.of(TaskQueues.PROVIDERS), List.of(detail(markers.get(1), "data", String[].class)));
            assertEquals(Arrays.stream(TaskQueues.PROVIDERS).map(TaskQueues::readQueue).toList(), listVmIdsQueues(history));
        }
    }

    @Test
    void theVersion2HistoryRecordsTheProviderList() throws Exception {
        WorkflowExecutionHistory v2 = ReplayTest.history("inventory-v2-provider-list");
        List<HistoryEvent> markers = markers(v2);
        assertEquals(List.of("Version", "SideEffect"),
                markers.stream().map(e -> e.getMarkerRecordedEventAttributes().getMarkerName()).toList());
        assertEquals("provider-list", detail(markers.get(0), "changeId", String.class));
        List<String> recorded = List.of(detail(markers.get(1), "data", String[].class));
        assertEquals(recorded.stream().map(TaskQueues::readQueue).toList(), listVmIdsQueues(v2));
    }

    /** A marker's detail, decoded the way the SDK wrote it. */
    private static <T> T detail(HistoryEvent marker, String key, Class<T> type) {
        Payloads p = marker.getMarkerRecordedEventAttributes().getDetailsOrThrow(key);
        return DefaultDataConverter.newDefaultInstance().fromPayloads(0, Optional.of(p), type, type);
    }

    private static List<String> listVmIdsQueues(WorkflowExecutionHistory history) {
        return history.getEvents().stream()
                .filter(e -> e.getEventType() == EventType.EVENT_TYPE_ACTIVITY_TASK_SCHEDULED)
                .map(HistoryEvent::getActivityTaskScheduledEventAttributes)
                .filter(a -> a.getActivityType().getName().equals("ListVmIds"))
                .map(a -> a.getTaskQueue().getName())
                .toList();
    }

    private static List<HistoryEvent> markers(WorkflowExecutionHistory history) {
        return history.getEvents().stream().filter(e -> e.getEventType() == EventType.EVENT_TYPE_MARKER_RECORDED).toList();
    }
}
