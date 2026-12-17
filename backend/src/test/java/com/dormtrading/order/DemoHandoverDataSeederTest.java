package com.dormtrading.order;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import io.restassured.http.ContentType;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;

@DisplayName("Kiểm thử DemoHandoverDataSeeder: Không nạp trong profile mặc định/test & lũy đẳng hoàn toàn khi bật")
class DemoHandoverDataSeederTest extends BaseIntegrationTest {

    @Autowired
    private ApplicationContext applicationContext;

    @Autowired
    private JdbcTemplate db;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private HandoverProofStorage proofStorage;

    @Autowired
    private HandoverOtpCrypto otpCrypto;

    @Autowired
    private Clock clock;

    @Autowired
    private AuthService authService;

    private static final List<UUID> DEMO_TX_IDS = List.of(
            DemoHandoverDataSeeder.TX_PAID_DANG_GIAO_ID,
            DemoHandoverDataSeeder.TX_FREE_COMBO_DANG_GIAO_ID,
            DemoHandoverDataSeeder.TX_OTP_CHO_XAC_NHAN_ID,
            DemoHandoverDataSeeder.TX_PENDING_CANCEL_ID,
            DemoHandoverDataSeeder.TX_CANCEL_DISPUTE_ID,
            DemoHandoverDataSeeder.TX_COMPLETED_RECEIPT_ID
    );

    private static final UUID COLLIDING_MSSV_VICTIM_ID = UUID.fromString("11111111-2222-4333-8444-555555550099");

    private static final List<UUID> DEMO_USER_IDS = List.of(
            DemoHandoverDataSeeder.SELLER_ID,
            DemoHandoverDataSeeder.BUYER_ID,
            DemoHandoverDataSeeder.MODERATOR_ID,
            COLLIDING_MSSV_VICTIM_ID
    );

    @AfterEach
    void cleanupDemoRows() {
        for (UUID txId : DEMO_TX_IDS) {
            List<String> keys = db.queryForList(
                    "SELECT storage_key FROM anh_ban_giao_giao_dichs WHERE ma_giao_dich = ?",
                    String.class,
                    txId
            );
            for (String key : keys) {
                proofStorage.deleteQuietly(key);
            }
            db.update("DELETE FROM giao_dichs WHERE ma_giao_dich = ?", txId);
        }
        for (UUID userId : DEMO_USER_IDS) {
            db.update("DELETE FROM auth_refresh WHERE session_id IN (SELECT id FROM auth_session WHERE user_id = ?)", userId);
            db.update("DELETE FROM auth_session WHERE user_id = ?", userId);
            db.update("DELETE FROM tin_dangs WHERE nguoi_dang_id = ?", userId);
            db.update("DELETE FROM do_vats WHERE user_id = ?", userId);
            db.update("DELETE FROM thanh_viens WHERE user_id = ?", userId);
        }
        for (String email : List.of(
                DemoHandoverDataSeeder.SELLER_EMAIL,
                DemoHandoverDataSeeder.BUYER_EMAIL,
                DemoHandoverDataSeeder.MODERATOR_EMAIL
        )) {
            db.update("DELETE FROM auth_login_guard WHERE email = ?", email);
            db.update("DELETE FROM auth_event WHERE subject = ?", email);
        }
    }

    @Test
    @DisplayName("Bean seeder bị chặn ở profile test/prod, không nâng quyền nhầm qua MSSV, bảo mật ma_otp=NULL/ảnh sạch, và lũy đẳng")
    void seederIsDisabledInTestProfileAndIdempotentWhenExecuted() {
        assertThat(applicationContext.getBeansOfType(DemoHandoverDataSeeder.class)).isEmpty();
        Profile profileAnn = DemoHandoverDataSeeder.class.getAnnotation(Profile.class);
        assertThat(profileAnn).isNotNull();
        assertThat(profileAnn.value()).containsExactly("(dev | demo) & !prod");

        // Pre-existing regular member sharing MODERATOR's MSSV ("21520003") MUST NOT be hijacked or granted KIEM_DUYET_VIEN!
        db.update(
                """
                INSERT INTO thanh_viens(
                    user_id, email, mat_khau_hash, ho_ten, mssv, truong, trang_thai_tai_khoan,
                    email_verified, profile_approved
                ) VALUES (?, 'victim.student@gm.uit.edu.vn', 'hash', 'Sinh viên trùng MSSV', '21520003', 'UIT', 'HOAT_DONG', TRUE, TRUE)
                """,
                COLLIDING_MSSV_VICTIM_ID
        );

        DemoHandoverDataSeeder seeder = new DemoHandoverDataSeeder(
                db, passwordEncoder, proofStorage, otpCrypto, clock
        );

        // First run + second run (idempotent)
        seeder.seedIfAbsent();
        seeder.seedIfAbsent();

        Integer victimAdminRoles = db.queryForObject(
                "SELECT COUNT(*) FROM vai_tro_quan_tri WHERE user_id = ?",
                Integer.class,
                COLLIDING_MSSV_VICTIM_ID
        );
        assertThat(victimAdminRoles).isZero();
        Integer victimDeals = db.queryForObject(
                "SELECT COUNT(*) FROM giao_dichs WHERE nguoi_ban_id = ? OR nguoi_mua_id = ?",
                Integer.class,
                COLLIDING_MSSV_VICTIM_ID,
                COLLIDING_MSSV_VICTIM_ID
        );
        assertThat(victimDeals).isZero();

        Integer seededTxCount = db.queryForObject(
                "SELECT COUNT(*) FROM giao_dichs WHERE nguoi_ban_id = ?",
                Integer.class,
                DemoHandoverDataSeeder.SELLER_ID
        );
        assertThat(seededTxCount).isEqualTo(6);

        // Verify ALL seeded OTP rows keep plaintext ma_otp = NULL and store 64-char HMAC hash
        List<Map<String, Object>> seededOtpRows = db.queryForList(
                """
                SELECT o.ma_otp, o.otp_hash
                FROM ma_xac_nhan_otp o
                JOIN giao_dichs g ON g.ma_giao_dich = o.ma_giao_dich
                WHERE g.nguoi_ban_id = ?
                """,
                DemoHandoverDataSeeder.SELLER_ID
        );
        assertThat(seededOtpRows).isNotEmpty();
        for (Map<String, Object> otpRow : seededOtpRows) {
            assertThat(otpRow.get("ma_otp")).isNull();
            assertThat(String.valueOf(otpRow.get("otp_hash")).strip()).hasSize(64);
        }

        // Verify all 3 demo accounts can authenticate cleanly
        String sellerToken = authService.login(DemoHandoverDataSeeder.SELLER_EMAIL, DemoHandoverDataSeeder.DEMO_PASSWORD, "mobile", "10.20.0.1").token();
        String buyerToken = authService.login(DemoHandoverDataSeeder.BUYER_EMAIL, DemoHandoverDataSeeder.DEMO_PASSWORD, "mobile", "10.20.0.2").token();
        String modToken = given()
                .header("Origin", "http://localhost:5173")
                .contentType(ContentType.JSON)
                .body(Map.of(
                        "email", DemoHandoverDataSeeder.MODERATOR_EMAIL,
                        "password", DemoHandoverDataSeeder.DEMO_PASSWORD,
                        "client", "admin-web"
                ))
                .post("/api/v1/auth/login")
                .then().statusCode(200)
                .extract().jsonPath().getString("token");

        // Buyer sees all 6 seeded deals with accurate live counts
        given().auth().oauth2(buyerToken)
                .get("/api/v1/transactions")
                .then().statusCode(200)
                .body("counts.all", equalTo(6))
                .body("counts.dangGiao", equalTo(2))
                .body("counts.choXacNhan", equalTo(2))
                .body("counts.choXuLy", equalTo(1))
                .body("counts.hoanTat", equalTo(1));

        // Buyer inspects live CHO_XAC_NHAN deal #3: sees real JPEG photo & active OTP, NEVER sees seller's inAppCode
        given().auth().oauth2(buyerToken)
                .get("/api/v1/transactions/{id}", DemoHandoverDataSeeder.TX_OTP_CHO_XAC_NHAN_ID)
                .then().statusCode(200)
                .body("status", equalTo("CHO_XAC_NHAN"))
                .body("otp.status", equalTo("ACTIVE"))
                .body("otp.inAppCode", nullValue());

        // Seller sees the active 6-digit OTP inAppCode to share with buyer at handover
        String otpCode = given().auth().oauth2(sellerToken)
                .get("/api/v1/transactions/{id}", DemoHandoverDataSeeder.TX_OTP_CHO_XAC_NHAN_ID)
                .then().statusCode(200)
                .body("status", equalTo("CHO_XAC_NHAN"))
                .body("otp.status", equalTo("ACTIVE"))
                .body("otp.inAppCode", notNullValue())
                .extract().jsonPath().getString("otp.inAppCode");
        assertThat(otpCode).matches("[0-9]{6}");

        byte[] proofBytes = given().auth().oauth2(buyerToken)
                .get("/api/v1/transactions/{id}/handover-photo", DemoHandoverDataSeeder.TX_OTP_CHO_XAC_NHAN_ID)
                .then().statusCode(200)
                .contentType("image/jpeg")
                .extract().asByteArray();
        assertThat(proofBytes.length).isGreaterThan(3);
        assertThat(proofBytes[0]).isEqualTo((byte) 0xFF);
        assertThat(proofBytes[1]).isEqualTo((byte) 0xD8);
        assertThat(proofBytes[2]).isEqualTo((byte) 0xFF);
        assertThat(new String(proofBytes, StandardCharsets.ISO_8859_1)).doesNotContain("Exif");
        Integer mediaRows = db.queryForObject(
                "SELECT COUNT(*) FROM media_files WHERE owner_id IN (?, ?, ?)",
                Integer.class,
                DemoHandoverDataSeeder.SELLER_ID,
                DemoHandoverDataSeeder.BUYER_ID,
                DemoHandoverDataSeeder.MODERATOR_ID
        );
        assertThat(mediaRows).isZero();

        // Moderator can inspect dispute deal #5 cleanly with both seller and buyer summaries
        given().auth().oauth2(modToken)
                .get("/api/v1/transactions/{id}", DemoHandoverDataSeeder.TX_CANCEL_DISPUTE_ID)
                .then().statusCode(200)
                .body("viewerRole", equalTo("MODERATOR"))
                .body("seller.displayName", equalTo("Nguyễn Minh An"))
                .body("buyer.displayName", equalTo("Trần Quốc Bình"))
                .body("otp.inAppCode", nullValue());

        // Complete deal #3 and re-run seeder -> must NOT overwrite completed state!
        given().auth().oauth2(buyerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("otp", otpCode))
                .post("/api/v1/transactions/{id}/complete", DemoHandoverDataSeeder.TX_OTP_CHO_XAC_NHAN_ID)
                .then().statusCode(200)
                .body("status", equalTo("HOAN_TAT"));

        seeder.seedIfAbsent();

        given().auth().oauth2(sellerToken)
                .get("/api/v1/transactions/{id}", DemoHandoverDataSeeder.TX_OTP_CHO_XAC_NHAN_ID)
                .then().statusCode(200)
                .body("status", equalTo("HOAN_TAT"));

        // Wave-4: Ensure zero internal jargon leaks in any seeded deal detail or timeline note
        java.util.regex.Pattern forbiddenJargon = java.util.regex.Pattern.compile(
                "(?i)(UC-\\d+|FR-\\d+|NFR-\\d+|P3-02|\\bKDV\\b|\\bOTP\\b|\\bactor\\b|\\buser\\b|vô hiệu hóa mã cũ|giữ chỗ vẫn được bảo toàn)"
        );
        for (UUID txId : DEMO_TX_IDS) {
            var json = given().auth().oauth2(buyerToken)
                    .get("/api/v1/transactions/{id}", txId)
                    .then().statusCode(200)
                    .extract().jsonPath();
            String title = json.getString("listing.title");
            assertThat(forbiddenJargon.matcher(title).find()).as("listing.title for %s: %s", txId, title).isFalse();
            String proofNote = json.getString("handoverProof.note");
            if (proofNote != null) {
                assertThat(forbiddenJargon.matcher(proofNote).find()).as("handoverProof.note for %s: %s", txId, proofNote).isFalse();
            }
            String cancelLabel = json.getString("cancellationRequest.reasonLabel");
            if (cancelLabel != null) {
                assertThat(forbiddenJargon.matcher(cancelLabel).find()).as("reasonLabel for %s: %s", txId, cancelLabel).isFalse();
            }
            List<String> timelineNotes = json.getList("timeline.note", String.class);
            if (timelineNotes != null) {
                for (String note : timelineNotes) {
                    if (note != null) {
                        assertThat(forbiddenJargon.matcher(note).find()).as("timeline.note for %s: %s", txId, note).isFalse();
                    }
                }
            }
        }
    }
}
