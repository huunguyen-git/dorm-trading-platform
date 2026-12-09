package com.dormtrading.review.moderation;

import java.sql.Timestamp;
import java.time.Clock;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Resolves the single review a restricted seller may access to contest their current lock. */
@Component
public class ReviewAppealAccess {

    private final JdbcTemplate db;
    private final Clock clock;

    public ReviewAppealAccess(JdbcTemplate db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    public UUID findSourceReview(UUID userId) {
        var reviews = db.queryForList(
                """
                SELECT d.ma_danh_gia
                FROM thanh_viens u
                CROSS JOIN LATERAL (
                    SELECT action_type, new_status, lock_type, locked_until, reason, details
                    FROM nhat_ky_kiem_duyet
                    WHERE target_user_id = u.user_id
                      AND action_type IN ('LOCK_TEMPORARY', 'LOCK_PERMANENT', 'THRESHOLD_LOCK_TEMPORARY',
                          'THRESHOLD_LOCK_PERMANENT', 'UNLOCK_MANUAL', 'UNLOCK_EXPIRED_TEMP',
                          'DELETE_ACCOUNT_SELF', 'DELETE_ACCOUNT_MODERATOR')
                    ORDER BY created_at DESC, id DESC
                    LIMIT 1
                ) latest
                JOIN danh_gias d ON d.ma_danh_gia = CASE
                    WHEN latest.details->>'referenceSource' = 'REVIEW_MODERATION'
                    THEN CAST(latest.details->>'referenceId' AS uuid)
                END AND d.nguoi_bi_danh_gia_id = u.user_id
                WHERE u.user_id = ? AND u.trang_thai_tai_khoan = 'BI_KHOA'
                  AND u.email_verified AND u.profile_approved
                  AND latest.new_status = 'BI_KHOA' AND latest.lock_type = u.loai_han_che
                  AND latest.locked_until IS NOT DISTINCT FROM u.khoa_den_ngay
                  AND latest.reason = u.ly_do_han_che
                  AND latest.details->>'preservedExistingLockedUntil' IS NULL
                  AND ((latest.action_type = 'THRESHOLD_LOCK_TEMPORARY' AND u.loai_han_che = 'KHOA_TAM_THOI'
                        AND u.khoa_den_ngay > ?)
                      OR (latest.action_type = 'THRESHOLD_LOCK_PERMANENT' AND u.loai_han_che = 'KHOA_VINH_VIEN'))
                  AND d.so_sao BETWEEN 1 AND 3 AND d.trang_thai = 'CHAP_NHAN'
                """,
                UUID.class, userId, Timestamp.from(clock.instant())
        );
        return reviews.isEmpty() ? null : reviews.getFirst();
    }
}
