package com.dormtrading.catalog.ai;

import com.dormtrading.catalog.ListingValidation;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * AI Photo-to-Listing Auto-Fill endpoint (AI-01).
 * Protected by {@code POST /api/v1/listings/** -> hasRole("MEMBER")} in SecurityConfig.
 */
@RestController
@RequestMapping("/api/v1/listings")
public class AiListingController {

    private final AiListingDraftService aiListingDraftService;

    public AiListingController(AiListingDraftService aiListingDraftService) {
        this.aiListingDraftService = aiListingDraftService;
    }

    @PostMapping("/ai-draft")
    public AiListingDtos.AiDraftResponse generateDraft(
            @AuthenticationPrincipal Jwt jwt,
            @RequestBody(required = false) AiListingDtos.AiDraftRequest request
    ) {
        UUID sellerId = ListingValidation.requireUserId(jwt);
        return aiListingDraftService.generateDraft(sellerId, request);
    }
}
