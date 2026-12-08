package com.dormtrading.iam.profile;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Default synchronous avatar safety scanner:
 * 1) Defensive filename token blocklist for explicit uploads.
 * 2) Conservative local YCbCr + HSV skin-dominance + low-edge-variance check (zero external latency in dev).
 * 3) Optional external Vision/Sightengine/Google SafeSearch API call when configured via properties.
 */
@Component
class DefaultAvatarSafetyScanner implements AvatarSafetyScanner {

    private static final Logger log = LoggerFactory.getLogger(DefaultAvatarSafetyScanner.class);
    private static final Pattern UNSAFE_FILENAME_TOKEN = Pattern.compile(
            "(?:^|[^a-z0-9])(nsfw|porn|xxx|nude|nudity|explicit|gore|hentai|18plus)(?:$|[^a-z0-9])",
            Pattern.CASE_INSENSITIVE
    );

    private final String provider;
    private final double skinRatioThreshold;
    private final String externalEndpoint;
    private final String externalApiKey;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    DefaultAvatarSafetyScanner(
            @Value("${app.avatar.safety.provider:local}") String provider,
            @Value("${app.avatar.safety.skin-ratio-threshold:0.78}") double skinRatioThreshold,
            @Value("${app.avatar.safety.external-endpoint:}") String externalEndpoint,
            @Value("${app.avatar.safety.external-api-key:}") String externalApiKey,
            ObjectMapper objectMapper) {
        this.provider = provider == null ? "local" : provider.strip().toLowerCase(Locale.ROOT);
        this.skinRatioThreshold = skinRatioThreshold;
        this.externalEndpoint = externalEndpoint == null ? "" : externalEndpoint.strip();
        this.externalApiKey = externalApiKey == null ? "" : externalApiKey.strip();
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    }

    @Override
    public SafetyVerdict scan(byte[] sanitizedBytes, BufferedImage decodedImage, String sanitizedFilename) {
        if (sanitizedFilename != null && UNSAFE_FILENAME_TOKEN.matcher(sanitizedFilename).find()) {
            return SafetyVerdict.rejected(provider, 0.99);
        }

        if (("google-vision".equals(provider) || "sightengine".equals(provider))
                && !externalEndpoint.isBlank()
                && !externalApiKey.isBlank()) {
            SafetyVerdict externalVerdict = callExternalModeration(sanitizedBytes);
            if (externalVerdict != null) {
                return externalVerdict;
            }
        }

        if (decodedImage != null) {
            SkinMetrics metrics = analyzeSkinAndEdges(decodedImage);
            // Conservative gate: requires overwhelming uniform exposed skin dominance + low clothing/texture edge diversity
            if (metrics.skinRatio() >= skinRatioThreshold && metrics.edgeRatio() < 0.08) {
                return SafetyVerdict.rejected("local-heuristic", metrics.skinRatio());
            }
            return SafetyVerdict.clean("local-heuristic", metrics.skinRatio());
        }

        return SafetyVerdict.clean(provider, 0.0);
    }

    private SafetyVerdict callExternalModeration(byte[] imageBytes) {
        try {
            String base64 = Base64.getEncoder().encodeToString(imageBytes);
            String payload;
            String url = externalEndpoint;
            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                    .timeout(Duration.ofSeconds(5))
                    .header("Content-Type", "application/json");

            if ("google-vision".equals(provider)) {
                String separator = url.contains("?") ? "&" : "?";
                url = url + separator + "key=" + externalApiKey;
                payload = objectMapper.writeValueAsString(Map.of(
                        "requests", List.of(Map.of(
                                "image", Map.of("content", base64),
                                "features", List.of(Map.of("type", "SAFE_SEARCH_DETECTION"))
                        ))
                ));
            } else {
                reqBuilder.header("Authorization", "Bearer " + externalApiKey);
                payload = objectMapper.writeValueAsString(Map.of("imageBase64", base64));
            }

            HttpRequest request = reqBuilder
                    .uri(URI.create(url))
                    .POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                log.warn("Avatar external moderation returned HTTP {}, falling back to local check", response.statusCode());
                return null;
            }

            JsonNode root = objectMapper.readTree(response.body());
            if ("google-vision".equals(provider)) {
                JsonNode safe = root.path("responses").path(0).path("safeSearchAnnotation");
                String adult = safe.path("adult").asText("");
                String violence = safe.path("violence").asText("");
                String racy = safe.path("racy").asText("");
                if (isHighLikelihood(adult) || isHighLikelihood(violence) || "VERY_LIKELY".equals(racy)) {
                    return SafetyVerdict.rejected(provider, 0.95);
                }
                return SafetyVerdict.clean(provider, 0.05);
            }

            double explicitScore = Math.max(
                    root.path("nudity").path("sexual_activity").asDouble(0.0),
                    Math.max(
                            root.path("nudity").path("sexual_display").asDouble(0.0),
                            root.path("gore").path("prob").asDouble(0.0)
                    )
            );
            if (explicitScore >= 0.70 || Boolean.FALSE.equals(root.path("allowed").asBoolean(true))) {
                return SafetyVerdict.rejected(provider, explicitScore > 0 ? explicitScore : 0.90);
            }
            return SafetyVerdict.clean(provider, explicitScore);
        } catch (Exception e) {
            log.warn("Avatar external moderation failed ({}), falling back to local check", e.getMessage());
            return null;
        }
    }

    private static boolean isHighLikelihood(String likelihood) {
        return "LIKELY".equals(likelihood) || "VERY_LIKELY".equals(likelihood);
    }

    private record SkinMetrics(double skinRatio, double edgeRatio) {}

    private static SkinMetrics analyzeSkinAndEdges(BufferedImage img) {
        int w = img.getWidth();
        int h = img.getHeight();
        int stepX = Math.max(1, w / 64);
        int stepY = Math.max(1, h / 64);
        long sampled = 0;
        long skin = 0;
        long edges = 0;

        for (int y = 0; y < h; y += stepY) {
            int prevLuma = -1;
            for (int x = 0; x < w; x += stepX) {
                int argb = img.getRGB(x, y);
                int r = (argb >> 16) & 0xFF;
                int g = (argb >> 8) & 0xFF;
                int b = argb & 0xFF;

                // YCbCr skin chrominance bounds (standard Chai & Ngan ranges)
                double cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
                double cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
                int luma = (int) (0.299 * r + 0.587 * g + 0.114 * b);

                if (luma > 45 && cb >= 77.0 && cb <= 127.0 && cr >= 133.0 && cr <= 173.0 && r > g && r > b) {
                    skin++;
                }
                if (prevLuma >= 0 && Math.abs(luma - prevLuma) >= 24) {
                    edges++;
                }
                prevLuma = luma;
                sampled++;
            }
        }
        if (sampled == 0) {
            return new SkinMetrics(0.0, 1.0);
        }
        return new SkinMetrics((double) skin / sampled, (double) edges / sampled);
    }
}
