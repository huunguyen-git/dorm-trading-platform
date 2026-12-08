package com.dormtrading.gov;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class ReportEvidenceCleanup {
    private static final Logger log = LoggerFactory.getLogger(ReportEvidenceCleanup.class);

    private final JdbcTemplate db;
    private final ReportEvidenceStorage storage;
    private final Clock clock;
    private final Duration draftTtl;

    public ReportEvidenceCleanup(JdbcTemplate db, ReportEvidenceStorage storage, Clock clock,
                                 @Value("${app.reports.evidence-draft-ttl-hours:24}") long ttlHours) {
        this.db = db;
        this.storage = storage;
        this.clock = clock;
        this.draftTtl = Duration.ofHours(Math.max(1, ttlHours));
    }

    @Scheduled(fixedDelayString = "${app.reports.evidence-cleanup-delay-ms:300000}")
    public void cleanup() {
        db.update("""
                WITH expired AS (
                    SELECT id FROM bao_cao_bang_chungs
                    WHERE ma_bao_cao IS NULL AND loai_bang_chung = 'HINH_ANH' AND created_at < ?
                    ORDER BY created_at, id LIMIT 200 FOR UPDATE SKIP LOCKED
                ) DELETE FROM bao_cao_bang_chungs WHERE id IN (SELECT id FROM expired)
                """, Timestamp.from(clock.instant().minus(draftTtl)));

        // Lease a bounded batch, then release all DB locks before deleting from disk or S3.
        var keys = db.queryForList("""
                WITH due AS (
                    SELECT storage_key FROM report_evidence_deletions WHERE retry_at <= CURRENT_TIMESTAMP
                    ORDER BY retry_at, storage_key LIMIT 200 FOR UPDATE SKIP LOCKED
                ) UPDATE report_evidence_deletions d SET retry_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
                FROM due WHERE d.storage_key = due.storage_key RETURNING d.storage_key
                """, String.class);
        for (String key : keys) {
            try {
                storage.delete(key);
                db.update("DELETE FROM report_evidence_deletions WHERE storage_key = ?", key);
            } catch (RuntimeException e) {
                log.warn("Report evidence deletion failed and will be retried: {}", key, e);
            }
        }
    }
}
