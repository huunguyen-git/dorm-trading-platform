package com.dormtrading.catalog.ai;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Periodically removes expired rows from {@code ai_listing_draft_cache} using {@code idx_ai_listing_draft_expires}.
 * Inactive under {@code @Profile("test")} via {@link com.dormtrading.SchedulingConfiguration}.
 */
@Component
@ConditionalOnProperty(
        name = "app.ai.listing.cache-cleanup-enabled",
        havingValue = "true",
        matchIfMissing = true
)
public class AiListingDraftCacheCleanupScheduler {

    private static final Logger log = LoggerFactory.getLogger(AiListingDraftCacheCleanupScheduler.class);
    private static final int DEFAULT_BATCH_SIZE = 500;

    private final AiListingDraftService draftService;

    public AiListingDraftCacheCleanupScheduler(AiListingDraftService draftService) {
        this.draftService = draftService;
    }

    @Scheduled(fixedDelayString = "${app.ai.listing.cache-cleanup-delay-ms:3600000}")
    public void cleanupExpiredDrafts() {
        int removed = draftService.cleanupExpiredCache(DEFAULT_BATCH_SIZE);
        if (removed > 0) {
            log.info("Removed {} expired AI listing draft cache row(s)", removed);
        }
    }
}
