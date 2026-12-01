package com.example.vmintent.spec;

import com.example.vmintent.intent.LlmIntentExtractor;
import com.example.vmintent.intent.PolicyDefaults;
import com.example.vmintent.intent.Vocabulary;
import com.example.vmintent.provider.ProviderActivities;
import com.example.vmintent.provider.ProviderCatalog;
import com.example.vmintent.workflow.Models.ProviderPlan;
import com.example.vmintent.workflow.TaskQueues;
import io.swagger.v3.oas.annotations.media.Schema;
import io.temporal.spring.boot.ActivityImpl;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.type.filter.AnnotationTypeFilter;

import java.io.IOException;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

/**
 * Every provider in Providers.ALL must be wired everywhere a provider is named. To add one, put it in
 * Providers.ALL first: the failure message then lists each place still missing it.
 */
class ProvidersTest {

    private static final Path WORKER_CLOUDS = Path.of("..", "deploy", "kubernetes", "base", "worker-clouds.yaml");
    private static final Path MAIN_SOURCES = Path.of("src", "main", "java");

    @Test
    void theListIsTheFourExistingProvidersInOrder() {
        assertEquals(List.of("vsphere", "aws", "azure", "gcp"), Providers.ALL);
        assertEquals(Providers.ALL, List.of(TaskQueues.PROVIDERS));
        assertEquals(Set.copyOf(Providers.ALL), SpecValidator.PROVIDERS);
    }

    @Test
    void everyProviderIsWiredEverywhere() throws Exception {
        Map<String, List<String>> missing = new LinkedHashMap<>();
        for (String p : Providers.ALL) {
            List<String> m = missingFor(p);
            if (!m.isEmpty()) missing.put(p, m);
        }
        assertTrue(missing.isEmpty(), () -> missing.entrySet().stream()
                .map(e -> "Provider '" + e.getKey() + "' is missing from: " + String.join("; ", e.getValue()))
                .collect(Collectors.joining("\n")));
    }

    @Test
    void aProviderThatIsNotWiredIsReportedMissingEverywhere() throws Exception {
        List<String> missing = missingFor("nowhere");
        assertThat(missing).hasSize(9); // worker-clouds.yaml counts twice: nowhere-q and nowhere-read-q

        assertThat(String.join("\n", missing)).contains("VmSpec", "Vocabulary", "ProviderCatalog regions",
                "ProviderCatalog sizes", "PolicyDefaults", "LlmIntentExtractor", "worker-clouds.yaml",
                "provider implementation");
    }

    @Test
    void nothingOutsideTheListNamesAProvider() throws Exception {
        List<String> schema = schemaProviders();
        assertThat(Providers.ALL).as("VmSpec provider allowableValues").containsAll(schema);
        assertThat(Providers.ALL).as("provider implementations").containsAll(registeredProviders().keySet());
    }

    @Test
    void noMainSourceWritesTheListOutAgain() throws IOException {
        Pattern list = Pattern.compile("\"vsphere\"\\s*,\\s*\"aws\"\\s*,\\s*\"azure\"\\s*,\\s*\"gcp\"");
        // InventoryCheckWorkflowImpl.LEGACY_PROVIDERS is frozen on purpose: checks started before its
        // 'provider-list' version must replay over these four even after Providers.ALL grows.
        Set<String> allowed = Set.of("Providers.java", "VmSpec.java", "InventoryCheckWorkflowImpl.java");
        List<String> offenders;
        try (Stream<Path> files = Files.walk(MAIN_SOURCES)) {
            offenders = files.filter(f -> f.toString().endsWith(".java"))
                    .filter(f -> !allowed.contains(f.getFileName().toString()))
                    .filter(f -> list.matcher(read(f)).find())
                    .map(Path::toString).toList();
        }
        assertThat(offenders).as("files that should read Providers.ALL instead").isEmpty();
    }

    /** Every place that names providers, checked for one provider; empty means it's fully wired. */
    static List<String> missingFor(String p) throws Exception {
        List<String> missing = new ArrayList<>();
        if (!schemaProviders().contains(p))
            missing.add("VmSpec @Schema(allowableValues) on provider");
        if (!Vocabulary.PROVIDER_WORDS.containsValue(p))
            missing.add("Vocabulary.PROVIDER_WORDS (no word maps to it)");
        Map<String, String> regions = ProviderCatalog.regions(p);
        if (regions.isEmpty())
            missing.add("ProviderCatalog regions");
        if (!catalogHasSizes(p, regions))
            missing.add("ProviderCatalog sizes (no size for 2 vCPU / 4 GiB)");
        if (PolicyDefaults.platformName(p) == null)
            missing.add("PolicyDefaults.platformName (no description for summaries)");
        if (!llmPrompt().contains("\"" + p + "\""))
            missing.add("LlmIntentExtractor.SYSTEM_PROMPT provider values");
        List<String> queues = workerCloudQueues();
        for (String q : List.of(TaskQueues.forProvider(p), TaskQueues.readQueue(p))) {
            if (!queues.contains(q)) missing.add("deploy/kubernetes/base/worker-clouds.yaml VMINTENT_WORKER_QUEUES (" + q + ")");
        }
        List<String> polled = registeredProviders().get(p);
        if (polled == null)
            missing.add("a provider implementation (@ActivityImpl ProviderActivities) whose providerName() is '" + p + "'");
        else if (!polled.containsAll(List.of(TaskQueues.forProvider(p), TaskQueues.readQueue(p))))
            missing.add("the provider implementation's @ActivityImpl taskQueues (polls " + polled + ")");
        return missing;
    }

    private static List<String> schemaProviders() throws NoSuchFieldException {
        Field f = VmSpec.class.getDeclaredField("provider");
        Schema schema = f.getAnnotation(Schema.class);
        return schema == null ? List.of() : Arrays.asList(schema.allowableValues());
    }

    private static boolean catalogHasSizes(String p, Map<String, String> regions) {
        String region = regions.isEmpty() ? "us-east" : regions.keySet().iterator().next();
        VmSpec spec = new VmSpec("probe-01", p, region, 2, 4, "ubuntu", "24.04", 50, "ssd", "dev", 30, false);
        try {
            ProviderPlan plan = ProviderCatalog.plan(spec);
            String size = plan.nativeSize();
            return size != null && !size.isBlank() && !size.contains("catalog gap");
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static String llmPrompt() throws ReflectiveOperationException {
        Field f = LlmIntentExtractor.class.getDeclaredField("SYSTEM_PROMPT");
        f.setAccessible(true);
        return (String) f.get(null);
    }

    private static List<String> workerCloudQueues() {
        Matcher m = Pattern.compile("name:\\s*VMINTENT_WORKER_QUEUES\\s*\\R\\s*value:\\s*\"([^\"]*)\"")
                .matcher(read(WORKER_CLOUDS));
        if (!m.find()) return List.of();
        return Arrays.stream(m.group(1).split(",")).map(String::trim).toList();
    }

    private static Map<String, List<String>> registered;

    /** providerName() -> @ActivityImpl task queues, for every provider implementation Spring would register. */
    private static synchronized Map<String, List<String>> registeredProviders() throws Exception {
        if (registered != null) return registered;
        ClassPathScanningCandidateComponentProvider scan = new ClassPathScanningCandidateComponentProvider(false);
        scan.addIncludeFilter(new AnnotationTypeFilter(ActivityImpl.class));
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (BeanDefinition bd : scan.findCandidateComponents("com.example.vmintent")) {
            Class<?> type = Class.forName(bd.getBeanClassName());
            if (!ProviderActivities.class.isAssignableFrom(type) || Modifier.isAbstract(type.getModifiers())) continue;
            Constructor<?> c = type.getDeclaredConstructors()[0];
            Object[] args = Arrays.stream(c.getParameterTypes()).map(t -> (Object) mock(t)).toArray();
            c.setAccessible(true);
            Object provider = c.newInstance(args);
            out.put(providerName(provider), List.of(type.getAnnotation(ActivityImpl.class).taskQueues()));
        }
        registered = out;
        return out;
    }

    private static String providerName(Object provider) throws ReflectiveOperationException {
        for (Class<?> c = provider.getClass(); c != null; c = c.getSuperclass()) {
            try {
                Method m = c.getDeclaredMethod("providerName");
                m.setAccessible(true);
                return (String) m.invoke(provider);
            } catch (NoSuchMethodException ignored) {
                // keep looking in the superclass
            }
        }
        throw new NoSuchMethodException(provider.getClass() + " has no providerName()");
    }

    private static String read(Path f) {
        try {
            return Files.readString(f);
        } catch (IOException e) {
            throw new IllegalStateException("can't read " + f.toAbsolutePath(), e);
        }
    }
}
