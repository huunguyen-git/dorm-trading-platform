package com.dormtrading.order.dispute;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Scheduled background maintenance worker for P3-03 (UC-29):
 * <ol>
 *   <li>Backfills {@code han_phan_hoi_kdv} for legacy/cancel-dispute {@code CHO_XU_LY} orders where
 *       the column is still {@code NULL}.</li>
 *   <li>Expires overdue supplementary evidence requests ({@code CHO_BO_SUNG} past {@code han_bo_sung})
 *       on active {@code CHO_XU_LY} disputes into {@code QUA_HAN}.</li>
 *   <li>Closes orphaned {@code CHO_BO_SUNG} evidence requests on terminal ({@code HOAN_TAT}/{@code HUY})
 *       orders into {@code DA_DONG}.</li>
 * </ol>
 *
 * <p>Note: Scheduled 24-hour overdue escalation ({@code CHO_XAC_NHAN -> CHO_XU_LY}) is handled solely by
 * {@link com.dormtrading.order.TransactionEscalationScheduler} to guarantee a single unified transition,
 * SLA deadline computation, timeline audit, and buyer/seller notification flow.
 */
@Component
@ConditionalOnProperty(
        name = "app.dispute.scheduler.enabled",
        havingValue = "true",
        matchIfMissing = true
)
public class DisputeEscalationScheduler {

    private static final Logger log = LoggerFactory.getLogger(DisputeEscalationScheduler.class);
    private static final int MAX_BATCHES_PER_TICK = 10;

    private final DisputeService disputeService;
    private final int batchSize;

    public DisputeEscalationScheduler(
            DisputeService disputeService,
            @Value("${app.dispute.scheduler.batch-size:50}") int batchSize
    ) {
        this.disputeService = disputeService;
        this.batchSize = Math.clamp(batchSize, 1, 500);
    }

    @Scheduled(
            fixedDelayString = "${app.dispute.scheduler.fixed-delay-ms:60000}",
            initialDelayString = "${app.dispute.scheduler.initial-delay-ms:60000}"
    )
    public void runScheduledMaintenance() {
        int backfilled = backfillMissingResponseDeadlines();
        int expired = expireOverdueEvidenceRequests();
        int closedOrphaned = closeOrphanedEvidenceRequests();
        if (backfilled > 0 || expired > 0 || closedOrphaned > 0) {
            log.info(
                    "UC-29 scheduler backfilled {} SLA deadline(s), expired {} evidence request(s), and closed {} orphaned evidence request(s)",
                    backfilled,
                    expired,
                    closedOrphaned
            );
        }
    }

    public int backfillMissingResponseDeadlines() {
        int total = 0;
        for (int i = 0; i < MAX_BATCHES_PER_TICK; i++) {
            int count = disputeService.backfillMissingResponseDeadlinesBatch(batchSize);
            total += count;
            if (count < batchSize) {
                break;
            }
        }
        return total;
    }

    public int expireOverdueEvidenceRequests() {
        int total = 0;
        for (int i = 0; i < MAX_BATCHES_PER_TICK; i++) {
            int count = disputeService.expireOverdueEvidenceRequestsBatch(batchSize);
            total += count;
            if (count < batchSize) {
                break;
            }
        }
        return total;
    }

    public int closeOrphanedEvidenceRequests() {
        int total = 0;
        for (int i = 0; i < MAX_BATCHES_PER_TICK; i++) {
            int count = disputeService.closeOrphanedEvidenceRequestsBatch(batchSize);
            total += count;
            if (count < batchSize) {
                break;
            }
        }
        return total;
    }
}
