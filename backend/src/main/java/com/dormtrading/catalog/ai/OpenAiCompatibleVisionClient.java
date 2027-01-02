package com.dormtrading.catalog.ai;

import com.dormtrading.iam.auth.AuthFailure;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Production OpenAI-compatible Vision HTTP client (works with 9Router, OpenCode, OpenRouter, OpenAI)
 * featuring bounded wall-clock budget, ordered primary/fallback failover, and targeted per-model cooldown.
 */
@Component
public class OpenAiCompatibleVisionClient implements VisionGatewayClient {

    private static final Logger log = LoggerFactory.getLogger(OpenAiCompatibleVisionClient.class);
    private static final long MIN_REMAINING_BUDGET_MS = 1_500L;

    private final AiListingProperties properties;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final HttpClient httpClient;
    private final Map<String, Instant> modelCooldownUntil = new ConcurrentHashMap<>();

    public OpenAiCompatibleVisionClient(
            AiListingProperties properties,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.httpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(Math.min(10, properties.getTimeoutSeconds())))
                .build();
    }

    @Override
    public VisionResult analyze(VisionRequest request) {
        if (!properties.isEnabled()) {
            throw new AuthFailure(
                    503,
                    "AI_SERVICE_DISABLED",
                    "Tính năng gợi ý bài đăng bằng AI đang tạm tắt. Bạn vẫn có thể nhập thông tin thủ công."
            );
        }
        if (!properties.isConfigured()) {
            throw new AuthFailure(
                    503,
                    "AI_SERVICE_UNAVAILABLE",
                    "Dịch vụ AI phân tích ảnh chưa được cấu hình trên máy chủ. Bạn vẫn có thể điền bài đăng thủ công."
            );
        }

        List<String> chain = properties.getOrderedModelChain();
        Instant now = clock.instant();
        List<String> candidates = selectCandidateModels(chain, now);

        String endpoint = properties.getBaseUrl() + "/chat/completions";
        List<String> failureReasons = new ArrayList<>();
        long deadlineNanos = System.nanoTime() + Duration.ofSeconds(properties.getTotalBudgetSeconds()).toNanos();

        for (String model : candidates) {
            long remainingMs = (deadlineNanos - System.nanoTime()) / 1_000_000L;
            if (remainingMs < MIN_REMAINING_BUDGET_MS) {
                failureReasons.add("budget_exhausted");
                log.warn("Vision total budget ({}s) exhausted before attempting model {}", properties.getTotalBudgetSeconds(), model);
                break;
            }

            long attemptTimeoutMs = Math.min(Duration.ofSeconds(properties.getTimeoutSeconds()).toMillis(), remainingMs);
            long startNanos = System.nanoTime();
            try {
                String payload = buildChatCompletionPayload(model, request);
                HttpRequest httpRequest = HttpRequest.newBuilder(URI.create(endpoint))
                        .timeout(Duration.ofMillis(Math.max(1000L, attemptTimeoutMs)))
                        .header("Authorization", "Bearer " + properties.getApiKey())
                        .header("Content-Type", "application/json")
                        .header("Accept", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(payload))
                        .build();

                HttpResponse<String> response = httpClient.send(httpRequest, HttpResponse.BodyHandlers.ofString());
                long latencyMs = Math.max(1L, (System.nanoTime() - startNanos) / 1_000_000L);
                int status = response.statusCode();

                if (status >= 200 && status < 300) {
                    VisionResult parsed = parseSuccessResponse(model, response.body(), latencyMs);
                    if (parsed != null) {
                        modelCooldownUntil.remove(model);
                        return parsed;
                    }
                    failureReasons.add(model + ": empty or non-JSON content");
                    log.warn("Vision model {} returned empty/non-JSON content ({}ms), trying next fallback", model, latencyMs);
                    continue;
                }

                String errorSnippet = extractSafeErrorMessage(response.body());
                failureReasons.add(model + ": HTTP " + status + " (" + errorSnippet + ")");
                log.warn("Vision model {} failed with HTTP {} ({}ms): {}", model, status, latencyMs, errorSnippet);

                if (shouldCooldownModel(status, errorSnippet)) {
                    modelCooldownUntil.put(model, clock.instant().plusSeconds(properties.getModelCooldownSeconds()));
                }
                if (status == 401 || status == 403) {
                    // Authentication failure applies to the gateway key itself; no need to hammer remaining models.
                    break;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AuthFailure(
                        503,
                        "AI_SERVICE_UNAVAILABLE",
                        "Quá trình phân tích ảnh bằng AI bị gián đoạn. Vui lòng thử lại hoặc nhập thủ công."
                );
            } catch (IOException | RuntimeException e) {
                long latencyMs = Math.max(1L, (System.nanoTime() - startNanos) / 1_000_000L);
                failureReasons.add(model + ": " + e.getClass().getSimpleName());
                log.warn("Vision model {} transport error after {}ms: {}", model, latencyMs, e.getMessage());
                modelCooldownUntil.put(model, clock.instant().plusSeconds(properties.getModelCooldownSeconds()));
            }
        }

        log.error("All configured AI vision models failed: {}", String.join(" | ", failureReasons));
        throw new AuthFailure(
                503,
                "AI_SERVICE_UNAVAILABLE",
                "Dịch vụ AI phân tích ảnh hiện đang bận hoặc không phản hồi. Bạn vẫn có thể điền bài đăng thủ công hoặc thử lại sau ít phút."
        );
    }

    /**
     * When at least one model is healthy, skip models currently in cooldown so Tomcat threads
     * are never wasted re-probing known-broken upstream models. Only probe cooling models
     * when every model in the chain is currently cooling.
     */
    private List<String> selectCandidateModels(List<String> chain, Instant now) {
        List<String> healthy = new ArrayList<>();
        List<String> cooling = new ArrayList<>();
        for (String model : chain) {
            Instant until = modelCooldownUntil.get(model);
            if (until != null && until.isAfter(now)) {
                cooling.add(model);
            } else {
                if (until != null) {
                    modelCooldownUntil.remove(model, until);
                }
                healthy.add(model);
            }
        }
        return healthy.isEmpty() ? cooling : healthy;
    }

    /**
     * Only globally cools down a model on upstream unavailability, rate limit, or server errors.
     * Generic HTTP 400 payload/image errors from a single user request must NOT poison the model globally.
     */
    static boolean shouldCooldownModel(int status, String errorSnippet) {
        if (status == 404 || status == 429 || status >= 500) {
            return true;
        }
        if (status == 400 && errorSnippet != null) {
            String lower = errorSnippet.toLowerCase(Locale.ROOT);
            return lower.contains("model is unavailable")
                    || lower.contains("model not found")
                    || lower.contains("does not exist")
                    || lower.contains("unknown model")
                    || lower.contains("invalid model")
                    || lower.contains("model is not supported")
                    || lower.contains("model not supported")
                    || lower.contains("unsupported model");
        }
        return false;
    }

    private String buildChatCompletionPayload(String model, VisionRequest request) throws IOException {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("model", model);
        root.put("temperature", 0.2);
        root.put("max_tokens", properties.getMaxTokens());

        ArrayNode messages = root.putArray("messages");
        ObjectNode sysMsg = messages.addObject();
        sysMsg.put("role", "system");
        sysMsg.put("content", request.systemPrompt());

        ObjectNode userMsg = messages.addObject();
        userMsg.put("role", "user");
        ArrayNode contentArr = userMsg.putArray("content");

        ObjectNode textPart = contentArr.addObject();
        textPart.put("type", "text");
        textPart.put("text", request.userPrompt());

        for (VisionImage img : request.images()) {
            String mime = (img.contentType() != null && !img.contentType().isBlank())
                    ? img.contentType()
                    : "image/jpeg";
            String dataUri = "data:" + mime + ";base64," + Base64.getEncoder().encodeToString(img.bytes());
            ObjectNode imgPart = contentArr.addObject();
            imgPart.put("type", "image_url");
            ObjectNode urlObj = imgPart.putObject("image_url");
            urlObj.put("url", dataUri);
        }

        return objectMapper.writeValueAsString(root);
    }

    private VisionResult parseSuccessResponse(String requestedModel, String body, long latencyMs) {
        if (body == null || body.isBlank()) {
            return null;
        }
        try {
            JsonNode root = objectMapper.readTree(body);
            JsonNode choices = root.path("choices");
            if (!choices.isArray() || choices.isEmpty()) {
                return null;
            }
            JsonNode choice0 = choices.get(0);
            JsonNode message = choice0.path("message");
            String finishReason = choice0.path("finish_reason").asText("");
            String content = extractMessageText(message.path("content"));
            String extractedJson = extractJsonObject(content, objectMapper);
            if (extractedJson == null) {
                int reasoningTokens = root.path("usage").path("completion_tokens_details").path("reasoning_tokens").asInt(0);
                log.warn(
                        "Vision model {} unparseable payload (finish_reason={}, contentLen={}, reasoningTokens={})",
                        requestedModel,
                        finishReason,
                        content.length(),
                        reasoningTokens
                );
                return null;
            }
            String actualModel = root.path("model").asText("").strip();
            String resolvedModel = !actualModel.isEmpty() ? actualModel : requestedModel;

            JsonNode usage = root.path("usage");
            Integer inputTokens = usage.hasNonNull("prompt_tokens") ? usage.get("prompt_tokens").asInt() : null;
            Integer outputTokens = usage.hasNonNull("completion_tokens") ? usage.get("completion_tokens").asInt() : null;

            return new VisionResult(resolvedModel, extractedJson, inputTokens, outputTokens, latencyMs);
        } catch (Exception e) {
            log.debug("Failed to parse Vision API JSON response from {}: {}", requestedModel, e.getMessage());
            return null;
        }
    }

    static String extractMessageText(JsonNode contentNode) {
        if (contentNode == null || contentNode.isMissingNode() || contentNode.isNull()) {
            return "";
        }
        if (contentNode.isTextual()) {
            return contentNode.asText("");
        }
        if (contentNode.isArray()) {
            StringBuilder sb = new StringBuilder();
            for (JsonNode part : contentNode) {
                if (part.isTextual()) {
                    sb.append(part.asText(""));
                } else if (part.has("text")) {
                    sb.append(part.path("text").asText(""));
                }
            }
            return sb.toString();
        }
        return "";
    }

    /**
     * Strips markdown fences and scans candidate balanced {@code {...}} segments so leading prose
     * containing stray braces (e.g. "Note {draft}: {...}") does not break JSON extraction.
     */
    static String extractJsonObject(String raw, ObjectMapper mapper) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.strip();
        if (trimmed.startsWith("```")) {
            int firstNewline = trimmed.indexOf('\n');
            if (firstNewline > 0) {
                trimmed = trimmed.substring(firstNewline + 1);
            }
            if (trimmed.endsWith("```")) {
                trimmed = trimmed.substring(0, trimmed.length() - 3);
            }
            trimmed = trimmed.strip();
        }

        int searchFrom = 0;
        while (searchFrom < trimmed.length()) {
            int start = trimmed.indexOf('{', searchFrom);
            if (start < 0) {
                return null;
            }
            int end = findBalancedObjectEnd(trimmed, start);
            if (end > start) {
                String candidate = trimmed.substring(start, end + 1);
                if (isValidJsonObject(candidate, mapper)) {
                    return candidate;
                }
            }
            searchFrom = start + 1;
        }
        return null;
    }

    private static int findBalancedObjectEnd(String text, int start) {
        boolean inString = false;
        boolean escaped = false;
        int depth = 0;
        for (int i = start; i < text.length(); i++) {
            char c = text.charAt(i);
            if (inString) {
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == '"') {
                    inString = false;
                }
                continue;
            }
            if (c == '"') {
                inString = true;
            } else if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static boolean isValidJsonObject(String candidate, ObjectMapper mapper) {
        try {
            JsonNode node = mapper.readTree(candidate);
            return node != null && node.isObject();
        } catch (Exception ignored) {
            return false;
        }
    }

    private String extractSafeErrorMessage(String body) {
        if (body == null || body.isBlank()) {
            return "empty error body";
        }
        try {
            JsonNode node = objectMapper.readTree(body);
            String msg = node.path("error").path("message").asText("").strip();
            if (!msg.isEmpty()) {
                return msg.length() > 160 ? msg.substring(0, 160) : msg;
            }
        } catch (Exception ignored) {
            // fallback to plain snippet
        }
        String clean = body.replaceAll("\\s+", " ").strip();
        return clean.length() > 140 ? clean.substring(0, 140) : clean;
    }
}
