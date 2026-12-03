package com.dormtrading.review;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.config.PostgresTestContainer;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class V19MigrationIntegrationTest extends BaseIntegrationTest {

    @Autowired
    private JdbcTemplate db;

    @Test
    void migrationV19CreatesReviewTablesColumnsConstraintsAndPartialUniqueIndexes() {
        Boolean v19Applied = db.queryForObject(
                "SELECT success FROM flyway_schema_history WHERE version = '19'",
                Boolean.class
        );
        assertThat(v19Applied).isTrue();

        List<String> tables = db.queryForList(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_name IN ('danh_gia_phien_bans', 'danh_gia_bang_chungs')
                """,
                String.class
        );
        assertThat(tables).containsExactlyInAnyOrder("danh_gia_phien_bans", "danh_gia_bang_chungs");

        List<String> orderColumns = db.queryForList(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'giao_dichs'
                  AND column_name IN ('da_cong_diem_khong_danh_gia', 'thoi_diem_cong_diem_khong_danh_gia')
                """,
                String.class
        );
        assertThat(orderColumns).containsExactlyInAnyOrder(
                "da_cong_diem_khong_danh_gia",
                "thoi_diem_cong_diem_khong_danh_gia"
        );

        List<String> reviewColumns = db.queryForList(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'danh_gias'
                  AND column_name IN (
                      'phien_ban_hien_tai', 'diem_da_ap_dung', 'queue_entered_at',
                      'thoi_diem_cong_khai', 'nguoi_xet_id', 'create_idempotency_key',
                      'deleted_at', 'updated_at'
                  )
                """,
                String.class
        );
        assertThat(reviewColumns).containsExactlyInAnyOrder(
                "phien_ban_hien_tai",
                "diem_da_ap_dung",
                "queue_entered_at",
                "thoi_diem_cong_khai",
                "nguoi_xet_id",
                "create_idempotency_key",
                "deleted_at",
                "updated_at"
        );

        // V1 unconditional UNIQUE(ma_giao_dich) constraint MUST have been dropped!
        Integer unconditionalOrderUnique = db.queryForObject(
                """
                SELECT COUNT(*)
                FROM pg_constraint c
                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
                WHERE c.conrelid = 'public.danh_gias'::regclass
                  AND c.contype = 'u'
                  AND array_length(c.conkey, 1) = 1
                  AND a.attname = 'ma_giao_dich'
                """,
                Integer.class
        );
        assertThat(unconditionalOrderUnique).isZero();

        List<String> indexes = db.queryForList(
                """
                SELECT indexname
                FROM pg_indexes
                WHERE schemaname = 'public'
                  AND indexname IN (
                      'idx_giao_dichs_no_review_bonus_due',
                      'idx_giao_dichs_no_review_bonus_deadline',
                      'uq_danh_gias_active_order',
                      'idx_danh_gias_moderation_queue',
                      'idx_danh_gias_seller_public_created',
                      'uq_danh_gias_order_idemp',
                      'idx_danh_gia_phien_bans_review',
                      'idx_danh_gia_bang_chungs_review',
                      'idx_danh_gia_bang_chungs_order_uploader',
                      'idx_danh_gia_bang_chungs_uploader',
                      'idx_danh_gia_bang_chungs_draft_created',
                      'idx_khieu_nais_danh_gia_trang_thai',
                      'idx_quyet_dinhs_khieu_nai'
                  )
                """,
                String.class
        );
        assertThat(indexes).containsExactlyInAnyOrder(
                "idx_giao_dichs_no_review_bonus_due",
                "idx_giao_dichs_no_review_bonus_deadline",
                "uq_danh_gias_active_order",
                "idx_danh_gias_moderation_queue",
                "idx_danh_gias_seller_public_created",
                "uq_danh_gias_order_idemp",
                "idx_danh_gia_phien_bans_review",
                "idx_danh_gia_bang_chungs_review",
                "idx_danh_gia_bang_chungs_order_uploader",
                "idx_danh_gia_bang_chungs_uploader",
                "idx_danh_gia_bang_chungs_draft_created",
                "idx_khieu_nais_danh_gia_trang_thai",
                "idx_quyet_dinhs_khieu_nai"
        );

        List<String> constraints = db.queryForList(
                """
                SELECT conname
                FROM pg_constraint
                WHERE connamespace = 'public'::regnamespace
                  AND conname IN (
                      'chk_danh_gias_trang_thai',
                      'chk_danh_gias_distinct_parties',
                      'chk_danh_gias_phien_ban_hien_tai',
                      'uq_danh_gia_phien_ban'
                  )
                """,
                String.class
        );
        assertThat(constraints).containsExactlyInAnyOrder(
                "chk_danh_gias_trang_thai",
                "chk_danh_gias_distinct_parties",
                "chk_danh_gias_phien_ban_hien_tai",
                "uq_danh_gia_phien_ban"
        );
    }

    @Test
    void cleanMigrateV1ThroughV19AndUpgradeV18ToV19BackfillScoreDeltasAndEnforceUniqueIndexes() throws Exception {
        var pg = PostgresTestContainer.getInstance();

        String cleanSchema = "v19_clean_" + UUID.randomUUID().toString().replace("-", "");
        var cleanResult = Flyway.configure()
                .dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                .schemas(cleanSchema)
                .defaultSchema(cleanSchema)
                .target("19")
                .load()
                .migrate();
        // V1..V19 = 19 migrations (includes PR #41 P3-03 V18)
        assertThat(cleanResult.migrationsExecuted).isEqualTo(19);

        String upgradeSchema = "v19_upgrade_" + UUID.randomUUID().toString().replace("-", "");
        var upgradeConfig = Flyway.configure()
                .dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                .schemas(upgradeSchema)
                .defaultSchema(upgradeSchema);
        var v18Result = upgradeConfig.target("18").load().migrate();
        assertThat(v18Result.migrationsExecuted).isEqualTo(18);

        UUID sellerId = UUID.randomUUID();
        UUID buyerId = UUID.randomUUID();
        UUID listingId = UUID.randomUUID();
        UUID order5StarFallbackId = UUID.randomUUID();
        UUID orderPending2StarId = UUID.randomUUID();
        UUID order1StarLedgerClampedId = UUID.randomUUID();
        UUID order3StarFallbackId = UUID.randomUUID();
        UUID review5StarFallbackId = UUID.randomUUID();
        UUID reviewPending2StarId = UUID.randomUUID();
        UUID review1StarClampedId = UUID.randomUUID();
        UUID review3StarFallbackId = UUID.randomUUID();
        UUID clampedLedgerEntryId = UUID.randomUUID();

        try (Connection conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                Statement stmt = conn.createStatement()) {
            stmt.execute("SET search_path TO " + upgradeSchema);
            stmt.execute(
                    "INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv, trang_thai_tai_khoan) "
                            + "VALUES ('" + sellerId + "', 'v19seller@student.edu.vn', 'hash', 'Seller V19', '24521001', 'HOAT_DONG'), "
                            + "('" + buyerId + "', 'v19buyer@student.edu.vn', 'hash', 'Buyer V19', '24521002', 'HOAT_DONG')"
            );
            stmt.execute(
                    "INSERT INTO tin_dangs(ma_tin, nguoi_dang_id, tieu_de, gia_vnd, trang_thai) "
                            + "VALUES ('" + listingId + "', '" + sellerId + "', 'Tin V14', 50000, 'KET_THUC')"
            );
            stmt.execute(
                    "INSERT INTO giao_dichs(ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan, trang_thai, thoi_diem_hoan_tat) "
                            + "VALUES ('" + order5StarFallbackId + "', '" + listingId + "', '" + sellerId + "', '" + buyerId + "', 50000, 'HOAN_TAT', NOW()), "
                            + "('" + orderPending2StarId + "', '" + listingId + "', '" + sellerId + "', '" + buyerId + "', 50000, 'HOAN_TAT', NOW()), "
                            + "('" + order1StarLedgerClampedId + "', '" + listingId + "', '" + sellerId + "', '" + buyerId + "', 50000, 'HOAN_TAT', NOW()), "
                            + "('" + order3StarFallbackId + "', '" + listingId + "', '" + sellerId + "', '" + buyerId + "', 50000, 'HOAN_TAT', NOW())"
            );
            // Pre-existing ledger row for review1StarClampedId where 1* (-5) was clamped at 0 (-2 actual delta)
            stmt.execute(
                    "INSERT INTO lich_su_diem_uy_tin("
                            + "id, user_id, loai_bien_dong, diem_thay_doi, diem_truoc, diem_sau, ly_do, nguon_tham_chieu, ma_tham_chieu, idempotency_key) "
                            + "VALUES ('" + clampedLedgerEntryId + "', '" + sellerId + "', 'DANH_GIA_GIAO_DICH', -2, 2, 0, 'Clamped legacy 1*', 'REVIEW', '"
                            + review1StarClampedId + "', 'LEGACY_REVIEW:" + review1StarClampedId + "')"
            );
            stmt.execute(
                    "INSERT INTO danh_gias(ma_danh_gia, ma_giao_dich, nguoi_danh_gia_id, nguoi_bi_danh_gia_id, so_sao, nhan_xet, trang_thai) "
                            + "VALUES ('" + review5StarFallbackId + "', '" + order5StarFallbackId + "', '" + buyerId + "', '" + sellerId + "', 5, 'Rất tốt', 'CHAP_NHAN'), "
                            + "('" + reviewPending2StarId + "', '" + orderPending2StarId + "', '" + buyerId + "', '" + sellerId + "', 2, 'Giao thiếu phụ kiện', 'CHO_XET'), "
                            + "('" + review1StarClampedId + "', '" + order1StarLedgerClampedId + "', '" + buyerId + "', '" + sellerId + "', 1, 'Rất tệ', 'CHAP_NHAN'), "
                            + "('" + review3StarFallbackId + "', '" + order3StarFallbackId + "', '" + buyerId + "', '" + sellerId + "', 3, 'Hơi cũ', 'CHAP_NHAN')"
            );

            var v19Upgrade = upgradeConfig.target("19").load().migrate();
            assertThat(v19Upgrade.migrationsExecuted).isEqualTo(1);

            // 1) Legacy 5* CHAP_NHAN without ledger row -> backfilled diem_da_ap_dung = +2 & v1 score_delta_applied = +2
            try (var rs = stmt.executeQuery(
                    "SELECT trang_thai, phien_ban_hien_tai, diem_da_ap_dung, thoi_diem_cong_khai, queue_entered_at "
                            + "FROM danh_gias WHERE ma_danh_gia = '" + review5StarFallbackId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("phien_ban_hien_tai")).isEqualTo(1);
                assertThat(rs.getInt("diem_da_ap_dung")).isEqualTo(2);
                assertThat(rs.getTimestamp("thoi_diem_cong_khai")).isNotNull();
                assertThat(rs.getTimestamp("queue_entered_at")).isNull();
            }
            try (var rs = stmt.executeQuery(
                    "SELECT score_delta_applied, apply_ledger_entry_id FROM danh_gia_phien_bans "
                            + "WHERE ma_danh_gia = '" + review5StarFallbackId + "' AND version_no = 1")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("score_delta_applied")).isEqualTo(2);
                assertThat(rs.getObject("apply_ledger_entry_id")).isNull();
            }

            // 2) Legacy 1* CHAP_NHAN with matching clamped ledger row -> backfilled diem_da_ap_dung = -2 (not -5!) & apply_ledger_entry_id linked
            try (var rs = stmt.executeQuery(
                    "SELECT diem_da_ap_dung FROM danh_gias WHERE ma_danh_gia = '" + review1StarClampedId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("diem_da_ap_dung")).isEqualTo(-2);
            }
            try (var rs = stmt.executeQuery(
                    "SELECT score_delta_applied, apply_ledger_entry_id FROM danh_gia_phien_bans "
                            + "WHERE ma_danh_gia = '" + review1StarClampedId + "' AND version_no = 1")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("score_delta_applied")).isEqualTo(-2);
                assertThat(rs.getObject("apply_ledger_entry_id", UUID.class)).isEqualTo(clampedLedgerEntryId);
            }

            // 3) Legacy 3* CHAP_NHAN fallback -> -1
            try (var rs = stmt.executeQuery(
                    "SELECT diem_da_ap_dung FROM danh_gias WHERE ma_danh_gia = '" + review3StarFallbackId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("diem_da_ap_dung")).isEqualTo(-1);
            }

            // 4) Legacy 2* CHO_XET -> remains 0 with queue_entered_at populated
            try (var rs = stmt.executeQuery(
                    "SELECT diem_da_ap_dung, queue_entered_at FROM danh_gias WHERE ma_danh_gia = '" + reviewPending2StarId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("diem_da_ap_dung")).isZero();
                assertThat(rs.getTimestamp("queue_entered_at")).isNotNull();
            }
            try (var rs = stmt.executeQuery("SELECT COUNT(*) FROM danh_gia_phien_bans")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt(1)).isEqualTo(4);
            }

            // 5) Prove partial unique index behavior (UC-32) + unique idempotency index across DA_XOA:
            stmt.execute(
                    "UPDATE danh_gias SET create_idempotency_key = 'idemp-old', trang_thai = 'DA_XOA', deleted_at = NOW() "
                            + "WHERE ma_danh_gia = '" + review5StarFallbackId + "'"
            );
            // Re-inserting with SAME create_idempotency_key on same order MUST fail even though prior row is DA_XOA!
            UUID duplicateKeyId = UUID.randomUUID();
            assertThatThrownBy(() -> stmt.execute(
                    "INSERT INTO danh_gias(ma_danh_gia, ma_giao_dich, nguoi_danh_gia_id, nguoi_bi_danh_gia_id, so_sao, nhan_xet, trang_thai, create_idempotency_key) "
                            + "VALUES ('" + duplicateKeyId + "', '" + order5StarFallbackId + "', '" + buyerId + "', '" + sellerId + "', 5, 'Retry trễ', 'CHAP_NHAN', 'idemp-old')"
            )).isInstanceOf(SQLException.class);

            // Re-inserting with a NEW create_idempotency_key succeeds!
            UUID reReviewId = UUID.randomUUID();
            stmt.execute(
                    "INSERT INTO danh_gias(ma_danh_gia, ma_giao_dich, nguoi_danh_gia_id, nguoi_bi_danh_gia_id, so_sao, nhan_xet, trang_thai, create_idempotency_key) "
                            + "VALUES ('" + reReviewId + "', '" + order5StarFallbackId + "', '" + buyerId + "', '" + sellerId + "', 4, 'Đánh giá lại', 'CHAP_NHAN', 'idemp-new')"
            );

            // Second active review for SAME order fails via uq_danh_gias_active_order
            UUID duplicateActiveId = UUID.randomUUID();
            assertThatThrownBy(() -> stmt.execute(
                    "INSERT INTO danh_gias(ma_danh_gia, ma_giao_dich, nguoi_danh_gia_id, nguoi_bi_danh_gia_id, so_sao, nhan_xet, trang_thai) "
                            + "VALUES ('" + duplicateActiveId + "', '" + order5StarFallbackId + "', '" + buyerId + "', '" + sellerId + "', 5, 'Trùng lặp', 'CHAP_NHAN')"
            )).isInstanceOf(SQLException.class);
        }
    }
}
