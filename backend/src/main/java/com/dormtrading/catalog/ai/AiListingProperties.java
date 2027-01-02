package com.dormtrading.catalog.ai;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Runtime configuration for the AI Photo-to-Listing pipeline (AI-01).
 */
@Component
public class AiListingProperties {

    private final boolean enabled;
    private final String baseUrl;
    private final String apiKey;
    private final String primaryModel;
    private final List<String> fallbackModels;
    private final int timeoutSeconds;
    private final int totalBudgetSeconds;
    private final int maxTokens;
    private final int maxImageEdge;
    private final int modelCooldownSeconds;
    private final int cacheTtlHours;
    private final int rateLimitMaxRequests;
    private final int rateLimitWindowSeconds;
    private final boolean isbnLookupEnabled;
    private final int isbnTimeoutMs;

    @Autowired
    public AiListingProperties(
            @Value("${app.ai.listing.enabled:true}") boolean enabled,
            @Value("${app.ai.vision.base-url:http://127.0.0.1:20128/v1}") String baseUrl,
            @Value("${app.ai.vision.api-key:}") String apiKey,
            @Value("${app.ai.vision.model:oc/muse-spark-1.3-contributor-free}") String primaryModel,
            @Value("${app.ai.vision.fallback-models:oc/muse-ember-1.1-free,oc/mimo-v2.6-flash-free,oc/crux-alpha-free}") String fallbackModelsCsv,
            @Value("${app.ai.vision.timeout-seconds:45}") int timeoutSeconds,
            @Value("${app.ai.vision.total-budget-seconds:55}") int totalBudgetSeconds,
            @Value("${app.ai.vision.max-tokens:8192}") int maxTokens,
            @Value("${app.ai.vision.max-image-edge:1024}") int maxImageEdge,
            @Value("${app.ai.vision.model-cooldown-seconds:120}") int modelCooldownSeconds,
            @Value("${app.ai.listing.cache-ttl-hours:168}") int cacheTtlHours,
            @Value("${app.ai.listing.rate-limit-max-requests:25}") int rateLimitMaxRequests,
            @Value("${app.ai.listing.rate-limit-window-seconds:600}") int rateLimitWindowSeconds,
            @Value("${app.ai.isbn.lookup-enabled:true}") boolean isbnLookupEnabled,
            @Value("${app.ai.isbn.timeout-ms:2500}") int isbnTimeoutMs
    ) {
        this.enabled = enabled;
        this.baseUrl = normalizeBaseUrl(baseUrl);
        this.apiKey = apiKey != null ? apiKey.strip() : "";
        this.primaryModel = primaryModel != null ? primaryModel.strip() : "";
        this.fallbackModels = parseModelList(fallbackModelsCsv);
        this.timeoutSeconds = Math.max(1, timeoutSeconds);
        this.totalBudgetSeconds = Math.max(this.timeoutSeconds, totalBudgetSeconds);
        this.maxTokens = Math.max(800, maxTokens);
        this.maxImageEdge = Math.max(512, Math.min(2048, maxImageEdge));
        this.modelCooldownSeconds = Math.max(10, modelCooldownSeconds);
        this.cacheTtlHours = Math.max(1, cacheTtlHours);
        this.rateLimitMaxRequests = Math.max(1, rateLimitMaxRequests);
        this.rateLimitWindowSeconds = Math.max(10, rateLimitWindowSeconds);
        this.isbnLookupEnabled = isbnLookupEnabled;
        this.isbnTimeoutMs = Math.max(200, Math.min(8000, isbnTimeoutMs));
    }

    public AiListingProperties(
            boolean enabled,
            String baseUrl,
            String apiKey,
            String primaryModel,
            String fallbackModelsCsv,
            int timeoutSeconds,
            int maxTokens,
            int maxImageEdge,
            int modelCooldownSeconds,
            int cacheTtlHours,
            int rateLimitMaxRequests,
            int rateLimitWindowSeconds,
            boolean isbnLookupEnabled,
            int isbnTimeoutMs
    ) {
        this(
                enabled,
                baseUrl,
                apiKey,
                primaryModel,
                fallbackModelsCsv,
                timeoutSeconds,
                Math.max(timeoutSeconds, timeoutSeconds + 10),
                maxTokens,
                maxImageEdge,
                modelCooldownSeconds,
                cacheTtlHours,
                rateLimitMaxRequests,
                rateLimitWindowSeconds,
                isbnLookupEnabled,
                isbnTimeoutMs
        );
    }

    public boolean isEnabled() {
        return enabled;
    }

    public String getBaseUrl() {
        return baseUrl;
    }

    public String getApiKey() {
        return apiKey;
    }

    public String getPrimaryModel() {
        return primaryModel;
    }

    public List<String> getFallbackModels() {
        return fallbackModels;
    }

    public List<String> getOrderedModelChain() {
        LinkedHashSet<String> chain = new LinkedHashSet<>();
        if (!primaryModel.isEmpty()) {
            chain.add(primaryModel);
        }
        chain.addAll(fallbackModels);
        return List.copyOf(chain);
    }

    public int getTimeoutSeconds() {
        return timeoutSeconds;
    }

    public int getTotalBudgetSeconds() {
        return totalBudgetSeconds;
    }

    public int getMaxTokens() {
        return maxTokens;
    }

    public int getMaxImageEdge() {
        return maxImageEdge;
    }

    public int getModelCooldownSeconds() {
        return modelCooldownSeconds;
    }

    public int getCacheTtlHours() {
        return cacheTtlHours;
    }

    public int getRateLimitMaxRequests() {
        return rateLimitMaxRequests;
    }

    public int getRateLimitWindowSeconds() {
        return rateLimitWindowSeconds;
    }

    public boolean isIsbnLookupEnabled() {
        return isbnLookupEnabled;
    }

    public int getIsbnTimeoutMs() {
        return isbnTimeoutMs;
    }

    public boolean isConfigured() {
        return enabled && !baseUrl.isEmpty() && !apiKey.isEmpty() && !getOrderedModelChain().isEmpty();
    }

    private static String normalizeBaseUrl(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String cleaned = raw.strip();
        while (cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        return cleaned;
    }

    private static List<String> parseModelList(String csv) {
        if (csv == null || csv.isBlank()) {
            return List.of();
        }
        List<String> models = new ArrayList<>();
        for (String part : csv.split(",")) {
            String trimmed = part.strip();
            if (!trimmed.isEmpty() && !models.contains(trimmed)) {
                models.add(trimmed);
            }
        }
        return List.copyOf(models);
    }
}
