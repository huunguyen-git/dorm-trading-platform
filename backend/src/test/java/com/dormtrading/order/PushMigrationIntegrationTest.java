package com.dormtrading.order;

import static org.assertj.core.api.Assertions.assertThat;

import com.dormtrading.config.PostgresTestContainer;
import java.time.Clock;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

class PushMigrationIntegrationTest {
    @Test
    void upgradesPopulatedV24AndSupportsLegacyRegistrationAfterImageRollback() throws Exception {
        var pg = PostgresTestContainer.getInstance();
        String schema = "push_" + UUID.randomUUID().toString().replace("-", "");
        var config = Flyway.configure().dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                .schemas(schema).defaultSchema(schema);
        config.target("24").load().migrate();
        try (var source = new SingleConnectionDataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword(), true)) {
            JdbcTemplate db = new JdbcTemplate(source);
            db.execute("SET search_path TO " + schema);
            UUID user = UUID.randomUUID();
            UUID session = UUID.randomUUID();
            db.update("""
                    INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv,
                        email_verified, profile_approved, trang_thai_tai_khoan)
                    VALUES (?, 'upgrade@example.org', 'fixture', 'Upgrade', 'UPG24', true, true, 'HOAT_DONG')
                    """, user);
            db.update("INSERT INTO auth_session(id,user_id,client,expires_at) VALUES (?,?,'mobile',NOW()+INTERVAL '1 day')",
                    session, user);
            String token = "ExpoPushToken[" + UUID.randomUUID() + "]";
            String legacy = """
                    INSERT INTO thiet_bi_thong_bao(user_id, expo_push_token, platform, created_at, updated_at)
                    VALUES (?, ?, 'android', NOW(), NOW())
                    ON CONFLICT (expo_push_token) DO UPDATE SET user_id = EXCLUDED.user_id,
                        platform = EXCLUDED.platform, updated_at = EXCLUDED.updated_at
                    """;
            db.update(legacy, user, token);
            config.target("30").load().migrate();
            assertThat(db.queryForObject("SELECT count(*) FROM thiet_bi_thong_bao", Integer.class)).isZero();
            var service = new OrderNotificationService(db, Clock.systemUTC());
            service.registerPushToken(user, session, token, "android");
            assertThat(db.queryForObject("SELECT session_id FROM thiet_bi_thong_bao", UUID.class)).isEqualTo(session);

            db.update(legacy, user, token);
            db.update(legacy, user, "ExpoPushToken[" + UUID.randomUUID() + "]");
            assertThat(db.queryForObject("SELECT count(*) FROM thiet_bi_thong_bao WHERE session_id IS NULL",
                    Integer.class)).isEqualTo(2);
            service.registerPushToken(user, session, token, "android");
            assertThat(db.queryForObject("SELECT session_id FROM thiet_bi_thong_bao WHERE expo_push_token = ?",
                    UUID.class, token)).isEqualTo(session);
        }
    }
}
