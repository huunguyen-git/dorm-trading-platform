package com.dormtrading.catalog.ai;

import java.util.List;

/**
 * Abstraction for calling a multimodal vision-language model gateway.
 */
public interface VisionGatewayClient {

    record VisionImage(
            int index,
            String contentType,
            byte[] bytes
    ) {
    }

    record VisionRequest(
            String systemPrompt,
            String userPrompt,
            List<VisionImage> images
    ) {
    }

    record VisionResult(
            String modelUsed,
            String rawJsonContent,
            Integer inputTokens,
            Integer outputTokens,
            long latencyMs
    ) {
    }

    VisionResult analyze(VisionRequest request);
}
