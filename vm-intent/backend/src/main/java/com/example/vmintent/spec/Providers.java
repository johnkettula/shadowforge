package com.example.vmintent.spec;

import java.util.List;

/**
 * The one list of providers. SpecValidator.PROVIDERS and TaskQueues.PROVIDERS are built from it.
 *
 * To add a provider, add it here first, then run ProvidersTest: it lists every place still missing it
 * (VmSpec's @Schema, Vocabulary, ProviderCatalog, PolicyDefaults, the LLM prompt, worker-clouds.yaml,
 * and a provider implementation on its queues). The order matters: InventoryCheckWorkflow visits the
 * providers in this order, so keep existing entries where they are and add new ones at the end.
 */
public final class Providers {

    public static final List<String> ALL = List.of("vsphere", "aws", "azure", "gcp");

    private Providers() {}
}
