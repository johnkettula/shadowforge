package com.example.vmintent.provider;

import com.example.vmintent.provider.azure.ArmClient;
import com.example.vmintent.provider.azure.AzureArmBackend;
import com.example.vmintent.provider.azure.AzureVmProperties;
import com.example.vmintent.provider.azure.MockArm;
import com.example.vmintent.provider.vsphere.MockVcenter;
import com.example.vmintent.provider.vsphere.MockVcfa;
import com.example.vmintent.provider.vsphere.VsphereTestKit;
import com.example.vmintent.spec.VmIdentity;
import com.example.vmintent.spec.VmSpec;
import com.example.vmintent.workflow.Models.VmStatus;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.temporal.failure.ApplicationFailure;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.function.Executable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * What every CloudBackend must do, checked by behaviour only (no call lists or request bodies), against each
 * real backend on its mock. A new backend (Azure routed, Proxmox, ...) adds a Backend value and must pass it.
 * Calls that answer a retryable CloudBusy are made again, as Temporal retries an activity.
 *
 * Findings: cases a backend fails today. Each is left out of the active method and run, @Disabled with the
 * finding as its reason, in a method of its own; the backend is fixed in a later requirement.
 * 1. vCenter: describeVm of an ID it never built returns FAILED ("vCenter has no VM called ...") instead of
 *    throwing a non-retryable VmNotFound.
 * 2. VCF Automation: the same; describeVm of an unknown deployment returns FAILED instead of VmNotFound.
 * 3. VCF Automation: deleteVm removes a deployment vm-intent didn't build (no vm-intent key in its
 *    description); VCF Automation has no tag, and deleteVm doesn't check the key as createVm does.
 * 4. VCF Automation: listVmIds lists every deployment in the project, including ones vm-intent didn't build.
 */
class ProviderContractTest {

    /** The failure types a backend may throw: the ones the backend tests already check for. */
    static final Set<String> KNOWN_TYPES = Set.of("VmNotFound", "InvalidSpec", "CloudBusy", "CloudError", "CloudAuth", "NotFound",
            "NotSupported", "NotSetUp");

    enum Backend {
        VCENTER("vCenter on MockVcenter"), VCFA("VCF Automation on MockVcfa"), AZURE("Azure on MockArm");

        final String label;

        Backend(String label) {
            this.label = label;
        }

        @Override
        public String toString() {
            return label;
        }
    }

    /** One backend on its mock, with the few mock-side hooks the contract needs. */
    interface Subject extends AutoCloseable {
        CloudBackend backend();

        VmSpec spec(String name, String os, String osVersion);

        /** Moves the mock on a step of a build (a clone finishing, an IP reported); nothing where the mock moves by itself. */
        void advance(String name);

        /** VMs (or deployments) of this name in the mock. */
        long vmsNamed(String name);

        /** Adds a finished VM of this name straight to the mock without vm-intent's tag; returns the ID the backend would give it. */
        String addUntagged(String name);

        /** An ID of this backend's form that names no VM. */
        String unknownId();

        @Override
        void close();
    }

    static Subject open(Backend b) throws Exception {
        return switch (b) {
            case VCENTER -> vcenter();
            case VCFA -> vcfa();
            case AZURE -> azure();
        };
    }

    /** VcenterBackend as VsphereTestKit wires it (dc1 is routed to vCenter). */
    static Subject vcenter() throws Exception {
        VsphereTestKit kit = new VsphereTestKit();
        MockVcenter vc = kit.vcenter;
        CloudBackend backend = kit.routes().vcenter();
        return new Subject() {
            public CloudBackend backend() { return backend; }
            public VmSpec spec(String name, String os, String ver) {
                return new VmSpec(name, "vsphere", "dc1", 4, 16, os, ver, 50, "ssd", "dev", 30, false);
            }
            public void advance(String name) {
                vc.finishDeploys();
                vc.giveIp(name, "10.10.0.50");
            }
            public long vmsNamed(String name) { return vc.vms.values().stream().filter(v -> v.name.equals(name)).count(); }
            public String addUntagged(String name) {
                vc.addForeignVm(name);
                return "vcenter:dc1:" + name;
            }
            public String unknownId() { return "vcenter:dc1:never-built"; }
            public void close() { kit.close(); }
        };
    }

    /** VcfaBackend as VsphereTestKit wires it (dc2 is routed to VCF Automation). */
    static Subject vcfa() throws Exception {
        VsphereTestKit kit = new VsphereTestKit();
        MockVcfa va = kit.vcfa;
        CloudBackend backend = kit.routes().automation();
        return new Subject() {
            public CloudBackend backend() { return backend; }
            public VmSpec spec(String name, String os, String ver) {
                return new VmSpec(name, "vsphere", "dc2", 4, 16, os, ver, 50, "ssd", "test", 14, false);
            }
            public void advance(String name) {}   // a deployment finishes after MockVcfa.looksToFinish looks
            public long vmsNamed(String name) { return va.deployments.values().stream().filter(d -> d.name.equals(name)).count(); }
            public String addUntagged(String name) { return "vcfa:" + va.addDeployment(name, "Made by hand").id; }
            public String unknownId() { return "vcfa:dep-never-built"; }
            public void close() { kit.close(); }
        };
    }

    static final String SUBNET = "/subscriptions/sub-1/resourceGroups/rg-net/providers/Microsoft.Network/virtualNetworks/vnet/subnets/default";

    /** AzureArmBackend as AzureArmBackendTest builds it. */
    static Subject azure() throws Exception {
        MockArm arm = new MockArm();
        arm.pollsUntilDone = 2;
        CloudBackend backend = new AzureArmBackend(arm.properties(), new AzureVmProperties(SUBNET, null, "ssh-ed25519 AAAAtest test@example"),
                new ArmClient(arm.properties()));
        String vms = "/subscriptions/" + MockArm.SUBSCRIPTION + "/resourceGroups/" + MockArm.RESOURCE_GROUP
                + "/providers/Microsoft.Compute/virtualMachines/";
        return new Subject() {
            public CloudBackend backend() { return backend; }
            public VmSpec spec(String name, String os, String ver) {
                return new VmSpec(name, "azure", "eu-west", 2, 4, os, ver, 30, "ssd", "dev", 0, true);
            }
            public void advance(String name) {}   // an ARM operation ends after pollsUntilDone reads
            public long vmsNamed(String name) {
                return arm.resources.keySet().stream().filter(k -> k.equals((vms + name).toLowerCase())).count();
            }
            public String addUntagged(String name) {
                ObjectNode r = new ObjectMapper().createObjectNode().put("id", vms + name).put("name", name)
                        .put("type", "Microsoft.Compute/virtualMachines");
                r.putObject("properties").put("provisioningState", "Succeeded");
                arm.resources.put((vms + name).toLowerCase(), r);
                return "arm:" + MockArm.RESOURCE_GROUP + ":" + name;
            }
            public String unknownId() { return "arm:" + MockArm.RESOURCE_GROUP + ":never-built"; }
            public void close() { arm.close(); }
        };
    }

    Subject s;

    @AfterEach
    void close() {
        if (s != null) s.close();
    }

    /** Opens the backend; the line printed names it in each case's surefire output, which numbers the cases [1]..[3]. */
    CloudBackend backend(Backend b) throws Exception {
        System.out.println("ProviderContractTest: " + b);
        s = open(b);
        return s.backend();
    }

    /** Calls again after each retryable CloudBusy, as Temporal retries an activity. */
    static <T> T retried(Supplier<T> call) {
        for (int i = 0; i < 30; i++) {
            try {
                return call.get();
            } catch (ApplicationFailure e) {
                if (!"CloudBusy".equals(e.getType()) || e.isNonRetryable()) throw e;
            }
        }
        throw new AssertionError("still busy after 30 calls");
    }

    static final String KEY = VmIdentity.buildKey("9f86d081884c7d65", "run00001");

    String create(String name, String key) {
        VmSpec spec = s.spec(name, "ubuntu", "24.04");
        return retried(() -> s.backend().createVm(spec, s.backend().plan(spec), key));
    }

    /** describeVm, moving the mock on, until the VM is no longer PENDING. */
    VmStatus settled(String name, String id) {
        for (int i = 0; i < 30; i++) {
            s.advance(name);
            VmStatus st = retried(() -> s.backend().describeVm(id));
            if (!"PENDING".equals(st.state())) return st;
        }
        throw new AssertionError(name + " still PENDING after 30 looks");
    }

    void delete(String id) {
        retried(() -> {
            s.backend().deleteVm(id);
            return true;
        });
    }

    // ------------------------------------------------------------------ the contract

    @ParameterizedTest(name = "{0}")
    @EnumSource(Backend.class)
    void createVmReturnsAnIdTheBackendHandles(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        String id = create("ct-01", KEY);
        assertTrue(backend.handles(id), id);
        assertFalse(backend.handles("sim-" + id), "an ID of another backend isn't handled");
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(Backend.class)
    void createVmTwiceWithTheSameKeyReturnsTheSameIdAndBuildsOneVm(Backend b) throws Exception {
        backend(b);
        String first = create("ct-02", KEY);
        assertEquals(first, create("ct-02", KEY));
        assertEquals("RUNNING", settled("ct-02", first).state());
        assertEquals(1, s.vmsNamed("ct-02"));
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(Backend.class)
    void describeVmIsPendingWhileBuildingThenRunning(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        String id = create("ct-03", KEY);
        assertEquals("PENDING", backend.describeVm(id).state());
        assertEquals("RUNNING", settled("ct-03", id).state());
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = "AZURE")
    void describeVmOfAnUnknownIdThrowsVmNotFound(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        ApplicationFailure e = assertThrows(ApplicationFailure.class, () -> backend.describeVm(s.unknownId()));
        assertEquals("VmNotFound", e.getType());
        assertTrue(e.isNonRetryable());
    }

    @Disabled("vCenter: finding 1, describeVm of an unknown ID returns FAILED instead of throwing VmNotFound")
    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = "VCENTER")
    void describeVmOfAnUnknownIdThrowsVmNotFoundOnVcenter(Backend b) throws Exception {
        describeVmOfAnUnknownIdThrowsVmNotFound(b);
    }

    @Disabled("VCF Automation: finding 2, describeVm of an unknown deployment returns FAILED instead of throwing VmNotFound")
    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = "VCFA")
    void describeVmOfAnUnknownIdThrowsVmNotFoundOnVcfa(Backend b) throws Exception {
        describeVmOfAnUnknownIdThrowsVmNotFound(b);
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(Backend.class)
    void deleteVmTwiceDoesNotThrow(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        String id = create("ct-04", KEY);
        settled("ct-04", id);
        delete(id);
        assertDoesNotThrow(() -> backend.deleteVm(id), "a second delete");
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = {"VCENTER", "AZURE"})
    void deleteVmRefusesAVmWithoutTheVmIntentTag(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        String id = s.addUntagged("ct-05");
        ApplicationFailure e = assertThrows(ApplicationFailure.class, () -> backend.deleteVm(id));
        assertTrue(e.isNonRetryable(), e.getType());
        assertEquals(1, s.vmsNamed("ct-05"), "the VM is still there");
    }

    @Disabled("VCF Automation: finding 3, deleteVm removes a deployment vm-intent didn't build (no vm-intent key) instead of refusing it")
    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = "VCFA")
    void deleteVmRefusesAVmWithoutTheVmIntentTagOnVcfa(Backend b) throws Exception {
        deleteVmRefusesAVmWithoutTheVmIntentTag(b);
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = {"VCENTER", "AZURE"})
    void listVmIdsReturnsOnlyVmIntentTaggedVms(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        String ours = create("ct-06", KEY);
        settled("ct-06", ours);
        String foreign = s.addUntagged("ct-07");
        List<String> ids = backend.listVmIds();
        assertTrue(ids.contains(ours), ids.toString());
        assertFalse(ids.contains(foreign), "the untagged VM is not listed: " + ids);
        for (String id : ids) assertTrue(backend.handles(id), id);
    }

    @Disabled("VCF Automation: finding 4, listVmIds lists every deployment in the project, including ones vm-intent didn't build")
    @ParameterizedTest(name = "{0}")
    @EnumSource(value = Backend.class, names = "VCFA")
    void listVmIdsReturnsOnlyVmIntentTaggedVmsOnVcfa(Backend b) throws Exception {
        listVmIdsReturnsOnlyVmIntentTaggedVms(b);
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(Backend.class)
    void everyFailureHasAKnownType(Backend b) throws Exception {
        CloudBackend backend = backend(b);
        String taken = s.addUntagged("ct-08");
        VmSpec takenSpec = s.spec("ct-08", "ubuntu", "24.04");
        VmSpec noImage = s.spec("ct-09", "windows", "2022");   // no template, blueprint or image is set up for it
        String unknown = s.unknownId();
        List<Executable> calls = List.of(
                () -> backend.createVm(takenSpec, backend.plan(takenSpec), KEY),
                () -> backend.createVm(noImage, backend.plan(noImage), KEY),
                () -> backend.describeVm(unknown),
                () -> backend.deleteVm(taken),
                () -> backend.resizeVm(unknown, 8, 32),
                () -> backend.setPower(unknown, false),
                () -> backend.snapshotVm(unknown, "before-upgrade"));
        List<String> types = new ArrayList<>();
        for (Executable call : calls) {
            try {
                call.execute();
            } catch (ApplicationFailure e) {
                types.add(e.getType());
            } catch (Throwable t) {
                fail("not an ApplicationFailure: " + t, t);
            }
        }
        assertFalse(types.isEmpty(), "nothing failed");
        for (String type : types) assertTrue(KNOWN_TYPES.contains(type), type + " is not one of " + KNOWN_TYPES);
    }
}
