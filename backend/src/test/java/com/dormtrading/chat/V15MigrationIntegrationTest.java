package com.dormtrading.chat;

import com.dormtrading.config.PostgresTestContainer;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("Kiểm thử Migration V15: Nhắn tin trực tiếp & Thương lượng giá (P2-03)")
class V15MigrationIntegrationTest {

    @Test
    @DisplayName("Chạy sạch V1..V15 tạo đủ cột mới, ràng buộc CHECK và chỉ mục duy nhất một phần")
    void cleanMigrateV1ThroughV15CreatesColumnsConstraintsAndIndexes() throws Exception {
        var pg = PostgresTestContainer.getInstance();
        String schema = "v15_clean_" + UUID.randomUUID().toString().replace("-", "");
        var flyway = Flyway.configure()
                .dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                .schemas(schema)
                .defaultSchema(schema)
                .target("15")
                .load();
        var result = flyway.migrate();
        assertThat(result.migrationsExecuted).isEqualTo(15);

        try (Connection conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
             Statement stmt = conn.createStatement()) {
            stmt.execute("SET search_path TO " + schema);

            Set<String> convCols = new HashSet<>();
            try (var rs = stmt.executeQuery(
                    "SELECT column_name FROM information_schema.columns WHERE table_schema = '"
                            + schema + "' AND table_name = 'hoi_thoais'")) {
                while (rs.next()) {
                    convCols.add(rs.getString(1));
                }
            }
            assertThat(convCols).contains(
                    "gia_thoa_thuan",
                    "de_nghi_da_dong_y_id",
                    "updated_at",
                    "version"
            );

            Set<String> msgCols = new HashSet<>();
            try (var rs = stmt.executeQuery(
                    "SELECT column_name FROM information_schema.columns WHERE table_schema = '"
                            + schema + "' AND table_name = 'tin_nhans'")) {
                while (rs.next()) {
                    msgCols.add(rs.getString(1));
                }
            }
            assertThat(msgCols).contains(
                    "sequence_no",
                    "loai_tin_nhan",
                    "trang_thai_de_nghi",
                    "hanh_dong_phan_hoi",
                    "ghi_chu_phan_hoi",
                    "de_nghi_goc_id",
                    "client_message_id",
                    "phan_hoi_boi_id",
                    "thoi_diem_phan_hoi",
                    "updated_at"
            );

            Set<String> constraints = new HashSet<>();
            try (var rs = stmt.executeQuery(
                    "SELECT conname FROM pg_constraint c "
                            + "JOIN pg_namespace n ON n.oid = c.connamespace "
                            + "WHERE n.nspname = '" + schema + "'")) {
                while (rs.next()) {
                    constraints.add(rs.getString(1));
                }
            }
            assertThat(constraints).contains(
                    "chk_hoi_thoais_participants_distinct",
                    "chk_hoi_thoais_gia_thoa_thuan",
                    "fk_hoi_thoais_de_nghi_da_dong_y",
                    "chk_tin_nhans_loai",
                    "chk_tin_nhans_trang_thai_de_nghi",
                    "chk_tin_nhans_hanh_dong_phan_hoi",
                    "chk_tin_nhans_de_nghi_integrity"
            );

            Set<String> indexes = new HashSet<>();
            try (var rs = stmt.executeQuery(
                    "SELECT indexname FROM pg_indexes WHERE schemaname = '" + schema + "'")) {
                while (rs.next()) {
                    indexes.add(rs.getString(1));
                }
            }
            assertThat(indexes).contains(
                    "idx_hoi_thoais_nguoi_mua_updated",
                    "idx_hoi_thoais_nguoi_ban_updated",
                    "idx_hoi_thoais_ma_tin",
                    "uq_tin_nhans_pending_offer",
                    "uq_tin_nhans_client_msg",
                    "idx_tin_nhans_hoi_thoai_order"
            );
        }
    }

    @Test
    @DisplayName("Nâng cấp V14 -> V15 chuẩn hóa dữ liệu cũ (tự chat, giá <= 0, nhiều đề nghị) và thực thi ràng buộc")
    void upgradesPopulatedV14ToV15NormalizingLegacyChatDataAndEnforcingConstraints() throws Exception {
        var pg = PostgresTestContainer.getInstance();
        String schema = "v15_upgrade_" + UUID.randomUUID().toString().replace("-", "");
        var config = Flyway.configure()
                .dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                .schemas(schema)
                .defaultSchema(schema);

        config.target("14").load().migrate();

        UUID sellerId = UUID.randomUUID();
        UUID buyerId = UUID.randomUUID();
        UUID listingId = UUID.randomUUID();
        UUID selfConvId = UUID.randomUUID();
        UUID validConvId = UUID.randomUUID();
        UUID textMsgId = UUID.randomUUID();
        UUID zeroOfferMsgId = UUID.randomUUID();
        UUID negativeOfferMsgId = UUID.randomUUID();
        UUID olderOfferMsgId = UUID.randomUUID();
        UUID newerOfferMsgId = UUID.randomUUID();

        try (Connection conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
             Statement stmt = conn.createStatement()) {
            stmt.execute("SET search_path TO " + schema);
            stmt.execute("INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv, trang_thai_tai_khoan) "
                    + "VALUES ('" + sellerId + "', 'v15seller@student.edu.vn', 'h', 'Người Bán', '23522001', 'HOAT_DONG')");
            stmt.execute("INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv, trang_thai_tai_khoan) "
                    + "VALUES ('" + buyerId + "', 'v15buyer@student.edu.vn', 'h', 'Người Mua', '23522002', 'HOAT_DONG')");
            stmt.execute("INSERT INTO tin_dangs(ma_tin, nguoi_dang_id, tieu_de, gia_vnd, trang_thai) "
                    + "VALUES ('" + listingId + "', '" + sellerId + "', 'Đèn bàn học', 150000, 'CONG_KHAI')");

            // Seed legacy self-conversation (allowed under V1) + its message to verify V15 cleanup before CHECK
            stmt.execute("INSERT INTO hoi_thoais(ma_hoi_thoai, ma_tin, nguoi_mua_id, nguoi_ban_id, thoi_diem_tao) "
                    + "VALUES ('" + selfConvId + "', '" + listingId + "', '" + sellerId + "', '" + sellerId + "', '2026-10-01T08:00:00Z')");
            stmt.execute("INSERT INTO tin_nhans(ma_tin_nhan, ma_hoi_thoai, nguoi_gui_id, noi_dung, gia_de_nghi, thoi_diem_gui) "
                    + "VALUES ('" + UUID.randomUUID() + "', '" + selfConvId + "', '" + sellerId + "', 'Self note', NULL, '2026-10-01T08:05:00Z')");

            // Seed valid conversation with text, invalid gia_de_nghi <= 0, and two legacy positive offers
            stmt.execute("INSERT INTO hoi_thoais(ma_hoi_thoai, ma_tin, nguoi_mua_id, nguoi_ban_id, thoi_diem_tao) "
                    + "VALUES ('" + validConvId + "', '" + listingId + "', '" + buyerId + "', '" + sellerId + "', '2026-10-01T09:00:00Z')");
            stmt.execute("INSERT INTO tin_nhans(ma_tin_nhan, ma_hoi_thoai, nguoi_gui_id, noi_dung, gia_de_nghi, thoi_diem_gui) "
                    + "VALUES ('" + textMsgId + "', '" + validConvId + "', '" + buyerId + "', 'Chào bạn', NULL, '2026-10-01T09:01:00Z')");
            stmt.execute("INSERT INTO tin_nhans(ma_tin_nhan, ma_hoi_thoai, nguoi_gui_id, noi_dung, gia_de_nghi, thoi_diem_gui) "
                    + "VALUES ('" + zeroOfferMsgId + "', '" + validConvId + "', '" + buyerId + "', 'Giá 0', 0, '2026-10-01T09:02:00Z')");
            stmt.execute("INSERT INTO tin_nhans(ma_tin_nhan, ma_hoi_thoai, nguoi_gui_id, noi_dung, gia_de_nghi, thoi_diem_gui) "
                    + "VALUES ('" + negativeOfferMsgId + "', '" + validConvId + "', '" + buyerId + "', 'Giá âm', -5000, '2026-10-01T09:03:00Z')");
            stmt.execute("INSERT INTO tin_nhans(ma_tin_nhan, ma_hoi_thoai, nguoi_gui_id, noi_dung, gia_de_nghi, thoi_diem_gui) "
                    + "VALUES ('" + olderOfferMsgId + "', '" + validConvId + "', '" + buyerId + "', 'Đề nghị cũ', 100000, '2026-10-01T09:04:00Z')");
            stmt.execute("INSERT INTO tin_nhans(ma_tin_nhan, ma_hoi_thoai, nguoi_gui_id, noi_dung, gia_de_nghi, thoi_diem_gui) "
                    + "VALUES ('" + newerOfferMsgId + "', '" + validConvId + "', '" + buyerId + "', 'Đề nghị mới', 120000, '2026-10-01T09:05:00Z')");

            var v15Result = config.target("15").load().migrate();
            assertThat(v15Result.migrationsExecuted).isEqualTo(1);

            // Legacy self-conversation cleaned up cleanly (cascading its messages)
            try (var rs = stmt.executeQuery("SELECT count(*) FROM hoi_thoais WHERE ma_hoi_thoai = '" + selfConvId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt(1)).isZero();
            }

            // Valid conversation updated_at backfilled to newest message timestamp
            try (var rs = stmt.executeQuery("SELECT updated_at, version FROM hoi_thoais WHERE ma_hoi_thoai = '" + validConvId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getTimestamp("updated_at")).isEqualTo(Timestamp.from(java.time.Instant.parse("2026-10-01T09:05:00Z")));
                assertThat(rs.getLong("version")).isZero();
            }

            // Invalid gia_de_nghi <= 0 normalized to NULL VAN_BAN
            for (UUID id : new UUID[] { textMsgId, zeroOfferMsgId, negativeOfferMsgId }) {
                try (var rs = stmt.executeQuery(
                        "SELECT loai_tin_nhan, gia_de_nghi, trang_thai_de_nghi FROM tin_nhans WHERE ma_tin_nhan = '" + id + "'")) {
                    assertThat(rs.next()).isTrue();
                    assertThat(rs.getString("loai_tin_nhan")).isEqualTo("VAN_BAN");
                    assertThat(rs.getObject("gia_de_nghi")).isNull();
                    assertThat(rs.getObject("trang_thai_de_nghi")).isNull();
                }
            }

            // Older legacy offer -> DA_THAY_THE, newest legacy offer -> CHO_PHAN_HOI
            try (var rs = stmt.executeQuery(
                    "SELECT loai_tin_nhan, gia_de_nghi, trang_thai_de_nghi FROM tin_nhans WHERE ma_tin_nhan = '" + olderOfferMsgId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getString("loai_tin_nhan")).isEqualTo("DE_NGHI_GIA");
                assertThat(rs.getInt("gia_de_nghi")).isEqualTo(100000);
                assertThat(rs.getString("trang_thai_de_nghi")).isEqualTo("DA_THAY_THE");
            }
            try (var rs = stmt.executeQuery(
                    "SELECT loai_tin_nhan, gia_de_nghi, trang_thai_de_nghi FROM tin_nhans WHERE ma_tin_nhan = '" + newerOfferMsgId + "'")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getString("loai_tin_nhan")).isEqualTo("DE_NGHI_GIA");
                assertThat(rs.getInt("gia_de_nghi")).isEqualTo(120000);
                assertThat(rs.getString("trang_thai_de_nghi")).isEqualTo("CHO_PHAN_HOI");
            }

            // New self-conversation rejected by chk_hoi_thoais_participants_distinct
            assertThatThrownBy(() -> stmt.execute(
                    "INSERT INTO hoi_thoais(ma_tin, nguoi_mua_id, nguoi_ban_id) "
                            + "VALUES ('" + listingId + "', '" + sellerId + "', '" + sellerId + "')"))
                    .isInstanceOf(SQLException.class);

            // Second pending offer in same conversation rejected by uq_tin_nhans_pending_offer
            assertThatThrownBy(() -> stmt.execute(
                    "INSERT INTO tin_nhans(ma_hoi_thoai, nguoi_gui_id, loai_tin_nhan, noi_dung, gia_de_nghi, trang_thai_de_nghi) "
                            + "VALUES ('" + validConvId + "', '" + buyerId + "', 'DE_NGHI_GIA', '', 130000, 'CHO_PHAN_HOI')"))
                    .isInstanceOf(SQLException.class);

            // Duplicate non-null client_message_id per (conversation, sender) rejected by uq_tin_nhans_client_msg
            stmt.execute("INSERT INTO tin_nhans(ma_hoi_thoai, nguoi_gui_id, loai_tin_nhan, noi_dung, client_message_id) "
                    + "VALUES ('" + validConvId + "', '" + buyerId + "', 'VAN_BAN', 'First', 'dup-client-key')");
            assertThatThrownBy(() -> stmt.execute(
                    "INSERT INTO tin_nhans(ma_hoi_thoai, nguoi_gui_id, loai_tin_nhan, noi_dung, client_message_id) "
                            + "VALUES ('" + validConvId + "', '" + buyerId + "', 'VAN_BAN', 'Second', 'dup-client-key')"))
                    .isInstanceOf(SQLException.class);
        }
    }
}
