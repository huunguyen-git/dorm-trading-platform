package com.dormtrading;

import com.dormtrading.common.ActivePenaltyFixtures;
import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import com.dormtrading.iam.auth.OtpDelivery;
import com.dormtrading.review.reputation.ReputationLedgerService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.equalTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.when;

@DisplayName("Kiểm thử Tích hợp Xóa Tài khoản Cá nhân & Người dùng (P3-01 / UC-15, UC-16, FR-01, FR-03, FR-12)")
class AccountDeletionApiTest extends BaseIntegrationTest {

    private static final String PASSWORD = "a quiet river beneath stars";
    private static final String ALLOWED_ORIGIN = "http://localhost:5173";

    @Autowired
    private AuthService auth;

    @Autowired
    private OtpDelivery delivery;

    @Autowired
    private ReputationLedgerService reputationLedger;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate db;

    @MockitoBean
    private JavaMailSender mail;

    @MockitoBean
    private Clock clock;

    private final AtomicReference<Instant> currentTime = new AtomicReference<>();
    private final ConcurrentMap<String, String> otpCodes = new ConcurrentHashMap<>();

    @BeforeEach
    void setUp() {
        currentTime.set(Instant.now());
        when(clock.instant()).thenAnswer(inv -> currentTime.get());
        doAnswer(inv -> {
            var msg = (SimpleMailMessage) inv.getArgument(0);
            var matcher = Pattern.compile("[0-9]{6}").matcher(msg.getText());
            if (matcher.find()) {
                otpCodes.put(msg.getTo()[0], matcher.group());
            }
            return null;
        }).when(mail).send(any(SimpleMailMessage.class));
        ActivePenaltyFixtures.seed(db);
    }

    @AfterEach
    void clearPenaltyFixtures() {
        ActivePenaltyFixtures.clear(db);
    }

    private record TestAccount(UUID id, String email, String studentId) {
    }

    private TestAccount createAccount(boolean activate, String adminRole) {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String studentId = "DL" + suffix;
        String email = "d" + suffix + "@student.edu.vn";

        var challenge = auth.register("Thành Viên " + suffix, studentId, email, PASSWORD, suffix);
        delivery.deliver();
        auth.verify(challenge.challengeId(), email, "REGISTER", otpCodes.get(email), suffix);
        UUID userId = db.queryForObject("SELECT user_id FROM thanh_viens WHERE email = ?", UUID.class, email);
        if (activate) {
            db.update(
                    "UPDATE thanh_viens SET profile_approved = TRUE, trang_thai_tai_khoan = 'HOAT_DONG' WHERE user_id = ?",
                    userId
            );
            reputationLedger.initializeActivationScore(userId, null);
        }
        if (adminRole != null) {
            db.update(
                    "INSERT INTO vai_tro_quan_tri(user_id, loai_vai_tro, bat_dau, trang_thai_hieu_luc) VALUES (?, ?, ?, TRUE)",
                    userId,
                    adminRole,
                    Timestamp.from(currentTime.get().minusSeconds(60))
            );
        }
        return new TestAccount(userId, email, studentId);
    }

    private String loginMobile(TestAccount account) {
        return auth.login(account.email(), PASSWORD, "mobile", account.studentId()).token();
    }

    private String loginAdminWeb(TestAccount account) {
        return auth.login(account.email(), PASSWORD, "admin-web", account.studentId()).token();
    }

    private UUID insertListing(UUID sellerId, String status) {
        UUID listingId = UUID.randomUUID();
        db.update(
                "INSERT INTO tin_dangs(ma_tin, nguoi_dang_id, tieu_de, gia_vnd, trang_thai) VALUES (?, ?, ?, 50000, ?)",
                listingId, sellerId, "Tin đăng P3-01 " + listingId, status
        );
        return listingId;
    }

    private void insertTransaction(UUID listingId, UUID sellerId, UUID buyerId, String status) {
        db.update(
                "INSERT INTO giao_dichs(ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan, trang_thai, thoi_diem_tao) " +
                "VALUES (?, ?, ?, ?, 50000, ?, ?)",
                UUID.randomUUID(), listingId, sellerId, buyerId, status, Timestamp.from(currentTime.get())
        );
    }

    private Map<String, Object> auditRow(UUID targetId, String actionType) {
        var rows = db.queryForList(
                "SELECT * FROM nhat_ky_kiem_duyet WHERE target_user_id = ? AND action_type = ?",
                targetId, actionType
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    @Test
    @DisplayName("UC-15 & FR-01/FR-03: Tự xóa thành công — VO_HIEU_HOA, ẩn tin, revoke mọi phiên, giữ email + lịch sử, lưu vết SELF")
    void selfDeleteDisablesAccountHidesListingsRevokesSessionsAndKeepsHistory() {
        var member = createAccount(true, null);
        String token = loginMobile(member);
        UUID publicListing = insertListing(member.id(), "CONG_KHAI");
        UUID draftListing = insertListing(member.id(), "NHAP");
        UUID withdrawnListing = insertListing(member.id(), "DA_RUT");

        var otherUser = createAccount(true, null);
        UUID doneListing = insertListing(otherUser.id(), "KET_THUC");
        insertTransaction(doneListing, otherUser.id(), member.id(), "HOAN_TAT");

        long versionBefore = db.queryForObject(
                "SELECT version FROM thanh_viens WHERE user_id = ?", Long.class, member.id());

        given().auth().oauth2(token)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(204);

        var row = db.queryForMap("SELECT * FROM thanh_viens WHERE user_id = ?", member.id());
        assertThat(row.get("trang_thai_tai_khoan")).isEqualTo("VO_HIEU_HOA");
        assertThat(((Number) row.get("version")).longValue()).isEqualTo(versionBefore + 1);
        // Email định danh vẫn lưu giữ (UC-15 hậu điều kiện).
        assertThat(row.get("email")).isEqualTo(member.email());

        assertThat(db.queryForObject(
                "SELECT trang_thai FROM tin_dangs WHERE ma_tin = ?", String.class, publicListing))
                .isEqualTo("AN");
        assertThat(db.queryForObject(
                "SELECT ly_do_an FROM tin_dangs WHERE ma_tin = ?", String.class, publicListing))
                .isEqualTo("Tài khoản đã bị xóa");
        assertThat(db.queryForObject(
                "SELECT trang_thai FROM tin_dangs WHERE ma_tin = ?", String.class, draftListing))
                .isEqualTo("AN");
        // DA_RUT không hiển thị công khai → giữ nguyên trạng thái.
        assertThat(db.queryForObject(
                "SELECT trang_thai FROM tin_dangs WHERE ma_tin = ?", String.class, withdrawnListing))
                .isEqualTo("DA_RUT");

        // Lịch sử giao dịch được giữ (giao dịch HOAN_TAT với tư cách người mua).
        assertThat(db.queryForObject(
                "SELECT COUNT(*) FROM giao_dichs WHERE nguoi_mua_id = ? AND trang_thai = 'HOAN_TAT'",
                Integer.class, member.id())).isEqualTo(1);

        // Toàn bộ phiên revoke → token cũ chết ngay (401).
        assertThat(db.queryForObject(
                "SELECT COUNT(*) FROM auth_session WHERE user_id = ? AND revoked = FALSE",
                Integer.class, member.id())).isZero();
        given().auth().oauth2(token)
                .get("/api/v1/profile/me")
                .then()
                .statusCode(401);

        var audit = auditRow(member.id(), "DELETE_ACCOUNT_SELF");
        assertThat(audit).isNotNull();
        assertThat(audit.get("actor_user_id")).isEqualTo(member.id());
        assertThat(audit.get("reason")).isEqualTo("Người dùng tự xóa tài khoản");
        assertThat(audit.get("previous_status")).isEqualTo("HOAT_DONG");
        assertThat(audit.get("new_status")).isEqualTo("VO_HIEU_HOA");
        assertThat(String.valueOf(audit.get("details"))).containsPattern("\"hiddenListings\":\\s*2");
    }

    @Test
    @DisplayName("UC-15 §3.3: Từ chối tự xóa khi còn giao dịch đang xử lý — giữ nguyên tài khoản, tin, phiên")
    void selfDeleteRejectedWhileTransactionsInProgress() {
        var member = createAccount(true, null);
        String token = loginMobile(member);
        UUID listing = insertListing(member.id(), "CONG_KHAI");
        insertTransaction(listing, member.id(), createAccount(true, null).id(), "GIU_CHO");

        given().auth().oauth2(token)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(409)
                .body("code", equalTo("ACTIVE_TRANSACTIONS"));

        assertThat(db.queryForObject(
                "SELECT trang_thai_tai_khoan FROM thanh_viens WHERE user_id = ?", String.class, member.id()))
                .isEqualTo("HOAT_DONG");
        assertThat(db.queryForObject(
                "SELECT trang_thai FROM tin_dangs WHERE ma_tin = ?", String.class, listing))
                .isEqualTo("CONG_KHAI");
        assertThat(db.queryForObject(
                "SELECT COUNT(*) FROM auth_session WHERE user_id = ? AND revoked = FALSE",
                Integer.class, member.id())).isPositive();
        assertThat(auditRow(member.id(), "DELETE_ACCOUNT_SELF")).isNull();

        // Sau khi giao dịch kết thúc thì xóa được.
        db.update("UPDATE giao_dichs SET trang_thai = 'HOAN_TAT' WHERE nguoi_ban_id = ?", member.id());
        given().auth().oauth2(token)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(204);
    }

    @Test
    @DisplayName("UC-15 §3.3 & FR-03: Xóa lặp lại → 409 ACCOUNT_DELETED; expectedVersion lệch → 409 STATE_CONFLICT; tài khoản chờ kích hoạt vẫn tự xóa được")
    void selfDeleteGuardsRepeatConflictsAndPendingAccounts() {
        var member = createAccount(true, null);
        String token = loginMobile(member);
        given().auth().oauth2(token)
                .delete("/api/v1/profile/account?expectedVersion=999999")
                .then()
                .statusCode(409)
                .body("code", equalTo("STATE_CONFLICT"));
        given().auth().oauth2(token)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(204);
        // Phiên đã revoke → token cũ 401, không còn đường tự xóa lần hai (409 ACCOUNT_DELETED
        // chỉ đạt được qua luồng kiểm duyệt, kiểm chứng ở test UC-16).
        given().auth().oauth2(token)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(401);

        var pending = createAccount(false, null);
        String pendingToken = loginMobile(pending);
        given().auth().oauth2(pendingToken)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(204);
        assertThat(db.queryForObject(
                "SELECT trang_thai_tai_khoan FROM thanh_viens WHERE user_id = ?", String.class, pending.id()))
                .isEqualTo("VO_HIEU_HOA");
    }

    @Test
    @DisplayName("UC-16 & FR-01/NFR-01: Kiểm duyệt viên xóa người dùng — UserDetail sau xóa, ẩn tin, revoke phiên target, giữ phiên kiểm duyệt viên, lưu vết actor+reason")
    void moderatorDeleteHidesListingsEndsTargetSessionsAndKeepsModeratorSession() {
        var moderator = createAccount(true, "KIEM_DUYET_VIEN");
        var member = createAccount(true, null);
        String modToken = loginAdminWeb(moderator);
        String memberMobile = loginMobile(member);
        UUID listing = insertListing(member.id(), "GIU_CHO");

        long versionBefore = db.queryForObject(
                "SELECT version FROM thanh_viens WHERE user_id = ?", Long.class, member.id());

        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Người dùng vi phạm nhiều lần, gian lận giao dịch", "expectedVersion", versionBefore))
                .delete("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(200)
                .body("accountStatus", equalTo("VO_HIEU_HOA"))
                .body("email", equalTo(member.email()))
                .body("version", equalTo((int) (versionBefore + 1)));

        assertThat(db.queryForObject(
                "SELECT trang_thai FROM tin_dangs WHERE ma_tin = ?", String.class, listing))
                .isEqualTo("AN");
        assertThat(db.queryForObject(
                "SELECT COUNT(*) FROM auth_session WHERE user_id = ? AND revoked = FALSE",
                Integer.class, member.id())).isZero();
        given().auth().oauth2(memberMobile)
                .get("/api/v1/profile/me")
                .then()
                .statusCode(401);

        // UC-16 bước 6: phiên Kiểm duyệt viên giữ nguyên.
        given().auth().oauth2(modToken)
                .get("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(200)
                .body("accountStatus", equalTo("VO_HIEU_HOA"));

        var audit = auditRow(member.id(), "DELETE_ACCOUNT_MODERATOR");
        assertThat(audit).isNotNull();
        assertThat(audit.get("actor_user_id")).isEqualTo(moderator.id());
        assertThat(audit.get("reason")).isEqualTo("Người dùng vi phạm nhiều lần, gian lận giao dịch");
        assertThat(audit.get("previous_status")).isEqualTo("HOAT_DONG");
        assertThat(audit.get("new_status")).isEqualTo("VO_HIEU_HOA");
        assertThat(audit.get("created_at")).isNotNull();
        assertThat(String.valueOf(audit.get("details"))).containsPattern("\"hiddenListings\":\\s*1");
    }

    @Test
    @DisplayName("UC-15 §3.3 & FR-12: Tài khoản BI_KHOA không tự xóa được (403 ACCOUNT_RESTRICTED) — khóa tạm hết hạn thì mở khóa rồi xóa được")
    void selfDeleteRejectedForRestrictedAccountAndAllowedAfterTemporaryLockExpiry() {
        var permanent = createAccount(true, null);
        String permanentToken = loginMobile(permanent);
        db.update(
                "UPDATE thanh_viens SET trang_thai_tai_khoan = 'BI_KHOA', loai_han_che = 'KHOA_VINH_VIEN', " +
                "ly_do_han_che = 'Vi phạm nghiêm trọng', cho_phep_khieu_nai = TRUE WHERE user_id = ?",
                permanent.id()
        );

        given().auth().oauth2(permanentToken)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(403)
                .body("code", equalTo("ACCOUNT_RESTRICTED"))
                .body("restriction.lockType", equalTo("KHOA_VINH_VIEN"));

        // Trạng thái hạn chế được giữ nguyên, không bị ghi đè thành VO_HIEU_HOA.
        var row = db.queryForMap("SELECT * FROM thanh_viens WHERE user_id = ?", permanent.id());
        assertThat(row.get("trang_thai_tai_khoan")).isEqualTo("BI_KHOA");
        assertThat(row.get("loai_han_che")).isEqualTo("KHOA_VINH_VIEN");
        assertThat(row.get("ly_do_han_che")).isEqualTo("Vi phạm nghiêm trọng");
        assertThat(row.get("cho_phep_khieu_nai")).isEqualTo(true);
        assertThat(db.queryForObject(
                "SELECT COUNT(*) FROM auth_session WHERE user_id = ? AND revoked = FALSE",
                Integer.class, permanent.id())).isPositive();
        assertThat(auditRow(permanent.id(), "DELETE_ACCOUNT_SELF")).isNull();

        // Khóa tạm đã hết hạn: FR-12 đối soát mở khóa trước, nên tài khoản không bị chặn oan.
        var temporary = createAccount(true, null);
        String temporaryToken = loginMobile(temporary);
        db.update(
                "UPDATE thanh_viens SET trang_thai_tai_khoan = 'BI_KHOA', loai_han_che = 'KHOA_TAM_THOI', " +
                "khoa_den_ngay = ?, ly_do_han_che = 'Vi phạm lần đầu' WHERE user_id = ?",
                Timestamp.from(currentTime.get().minusSeconds(60)),
                temporary.id()
        );

        given().auth().oauth2(temporaryToken)
                .delete("/api/v1/profile/account")
                .then()
                .statusCode(204);

        assertThat(db.queryForObject(
                "SELECT trang_thai_tai_khoan FROM thanh_viens WHERE user_id = ?", String.class, temporary.id()))
                .isEqualTo("VO_HIEU_HOA");
        // Đối soát thật sự đã chạy (ghi nhật ký mở khóa) trước khi xóa.
        assertThat(auditRow(temporary.id(), "UNLOCK_EXPIRED_TEMP")).isNotNull();
    }

    @Test
    @DisplayName("UC-16 §2: Xóa tài khoản nhân sự kết thúc vai_tro_quan_tri trong cùng giao dịch")
    void moderatorDeleteEndsAdminRoleAssignments() {
        var senior = createAccount(true, "QUAN_TRI_VIEN_CAP_CAO");
        var targetModerator = createAccount(true, "KIEM_DUYET_VIEN");
        String seniorToken = loginAdminWeb(senior);

        given().auth().oauth2(seniorToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Vi phạm nghiêm trọng"))
                .delete("/api/v1/admin/users/" + targetModerator.id())
                .then()
                .statusCode(200)
                .body("accountStatus", equalTo("VO_HIEU_HOA"))
                .body("systemRoles", empty());

        var roleRow = db.queryForMap(
                "SELECT trang_thai_hieu_luc, ket_thuc FROM vai_tro_quan_tri WHERE user_id = ?",
                targetModerator.id()
        );
        assertThat(roleRow.get("trang_thai_hieu_luc")).isEqualTo(false);
        assertThat(roleRow.get("ket_thuc")).isNotNull();

        // Lọc theo vai trò không còn trả về tài khoản đã xóa.
        String listBody = given().auth().oauth2(seniorToken)
                .get("/api/v1/admin/users?role=MODERATOR&page=0&size=50")
                .then()
                .statusCode(200)
                .extract()
                .asString();
        assertThat(listBody).doesNotContain(targetModerator.email());
    }

    @Test
    @DisplayName("UC-16 §3.3 & NFR-01: Chặn Origin sai, lý do trống, xóa chính mình, xóa target đã xóa, version lệch, giao dịch đang xử lý, quyền không đủ")
    void moderatorDeleteRejectsInvalidOriginEmptyReasonPrivilegeAndConflicts() {
        var moderator = createAccount(true, "KIEM_DUYET_VIEN");
        var senior = createAccount(true, "QUAN_TRI_VIEN_CAP_CAO");
        var member = createAccount(true, null);
        var busyMember = createAccount(true, null);
        var busyCounterparty = createAccount(true, null);
        UUID busyListing = insertListing(busyMember.id(), "CONG_KHAI");
        insertTransaction(busyListing, busyMember.id(), busyCounterparty.id(), "DANG_GIAO");

        String modToken = loginAdminWeb(moderator);
        String seniorToken = loginAdminWeb(senior);

        given().auth().oauth2(modToken)
                .contentType("application/json")
                .body(Map.of("reason", "Vi phạm"))
                .delete("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(403)
                .body("code", equalTo("INVALID_ORIGIN"));

        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "   "))
                .delete("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(400)
                .body("code", equalTo("INVALID_INPUT"));

        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Tự xóa qua luồng kiểm duyệt"))
                .delete("/api/v1/admin/users/" + moderator.id())
                .then()
                .statusCode(400)
                .body("code", equalTo("CANNOT_DELETE_SELF"));

        // Kiểm duyệt viên không được xóa Kiểm duyệt viên khác hoặc Quản trị viên cấp cao.
        var peerModerator = createAccount(true, "KIEM_DUYET_VIEN");
        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Xóa đồng nghiệp"))
                .delete("/api/v1/admin/users/" + peerModerator.id())
                .then()
                .statusCode(403)
                .body("code", equalTo("INSUFFICIENT_PRIVILEGE"));
        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Xóa quản trị viên cấp cao"))
                .delete("/api/v1/admin/users/" + senior.id())
                .then()
                .statusCode(403)
                .body("code", equalTo("INSUFFICIENT_PRIVILEGE"));

        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Giao dịch đang chạy"))
                .delete("/api/v1/admin/users/" + busyMember.id())
                .then()
                .statusCode(409)
                .body("code", equalTo("ACTIVE_TRANSACTIONS"));
        assertThat(db.queryForObject(
                "SELECT trang_thai FROM tin_dangs WHERE ma_tin = ?", String.class, busyListing))
                .isEqualTo("CONG_KHAI");

        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Version cũ", "expectedVersion", 999999))
                .delete("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(409)
                .body("code", equalTo("STATE_CONFLICT"));

        // Target đã xóa trước đó → 409 ACCOUNT_DELETED.
        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Xóa lần đầu"))
                .delete("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(200);
        given().auth().oauth2(modToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Xóa lần hai"))
                .delete("/api/v1/admin/users/" + member.id())
                .then()
                .statusCode(409)
                .body("code", equalTo("ACCOUNT_DELETED"));

        // Senior xóa Kiểm duyệt viên → hợp lệ (quyền cấp cao hơn).
        given().auth().oauth2(seniorToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Vi phạm nghiêm trọng"))
                .delete("/api/v1/admin/users/" + peerModerator.id())
                .then()
                .statusCode(200)
                .body("accountStatus", equalTo("VO_HIEU_HOA"));

        // Không có MODERATOR role → 403 từ SecurityConfig (token mobile ROLE_MEMBER).
        String memberToken = loginMobile(busyMember);
        given().auth().oauth2(memberToken)
                .header("Origin", ALLOWED_ORIGIN)
                .contentType("application/json")
                .body(Map.of("reason", "Không có quyền"))
                .delete("/api/v1/admin/users/" + senior.id())
                .then()
                .statusCode(403);
    }
}
