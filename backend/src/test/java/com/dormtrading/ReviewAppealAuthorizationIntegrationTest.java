package com.dormtrading;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.equalTo;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

class ReviewAppealAuthorizationIntegrationTest extends BaseIntegrationTest {

    private static final String PASSWORD = "turn pages by a warm lantern";
    private static final String ORIGIN = "http://localhost:5173";
    private static final String RECEIVED = "/api/v1/review-complaints/received";

    @Autowired JdbcTemplate db;
    @Autowired AuthService auth;
    @Autowired PasswordEncoder encoder;

    private final List<Account> accounts = new ArrayList<>();
    private UUID listingId;
    private UUID transactionId;
    private UUID reviewId;
    private String passwordHash;

    @Test
    void manualLockReplacesReviewAppealEligibilityEvenForAnExistingMobileSession() {
        var seller = createAccount(53, true, true);
        var buyer = createAccount(100, true, true);
        String moderator = moderatorToken();
        String sellerToken = login(seller, "mobile");
        seedPendingReview(seller.id(), buyer.id());

        given().auth().oauth2(moderator).contentType("application/json")
                .body(Map.of("action", "APPROVE", "rationale", "Đủ căn cứ để chấp nhận đánh giá."))
                .post("/api/v1/admin/review-moderation/reviews/" + reviewId + "/decide")
                .then().statusCode(200).body("restrictionChange", equalTo("KHOA_TAM_THOI"));
        given().auth().oauth2(sellerToken).get(RECEIVED)
                .then().statusCode(200).body("items[0].reviewId", equalTo(reviewId.toString()));

        given().auth().oauth2(moderator).header("Origin", ORIGIN).contentType("application/json")
                .body(Map.of("lockType", "TEMPORARY", "durationDays", 30, "appealable", true,
                        "reason", "Hạn chế độc lập do vi phạm nội quy giao dịch."))
                .post("/api/v1/admin/users/" + seller.id() + "/lock")
                .then().statusCode(200);
        given().auth().oauth2(sellerToken).get(RECEIVED)
                .then().statusCode(403).body("code", equalTo("ACCOUNT_RESTRICTED"));
    }

    @Test
    void pendingVerificationAndDisabledAccountsCannotUseReviewComplaintRoutes() {
        var emailPending = createAccount(100, false, false);
        var cardPending = createAccount(100, true, false);
        var active = createAccount(100, true, true);
        String moderatorToken = moderatorToken();
        String sessionBeforeDeletion = login(active, "mobile");

        for (var pending : List.of(emailPending, cardPending)) {
            given().auth().oauth2(login(pending, "mobile"))
                    .get(RECEIVED).then().statusCode(403);
        }
        given().auth().oauth2(moderatorToken).header("Origin", ORIGIN).contentType("application/json")
                .body(Map.of("reason", "Vô hiệu hóa tài khoản đã xác nhận vi phạm."))
                .delete("/api/v1/admin/users/" + active.id())
                .then().statusCode(200).body("accountStatus", equalTo("VO_HIEU_HOA"));
        given().auth().oauth2(sessionBeforeDeletion).get(RECEIVED).then().statusCode(401);
    }

    @AfterEach
    void cleanup() {
        if (reviewId != null) {
            db.update("DELETE FROM thong_bao_danh_gias WHERE ma_danh_gia = ?", reviewId);
            db.update("DELETE FROM quyet_dinhs WHERE ma_danh_gia = ?", reviewId);
            db.update("DELETE FROM danh_gias WHERE ma_danh_gia = ?", reviewId);
            db.update("DELETE FROM giao_dichs WHERE ma_giao_dich = ?", transactionId);
            db.update("DELETE FROM tin_dangs WHERE ma_tin = ?", listingId);
        }
        for (var account : accounts) {
            db.update("DELETE FROM nhat_ky_kiem_duyet WHERE target_user_id = ? OR actor_user_id = ?", account.id(), account.id());
            db.update("DELETE FROM lich_su_diem_uy_tin WHERE user_id = ?", account.id());
            db.update("DELETE FROM auth_refresh WHERE session_id IN (SELECT id FROM auth_session WHERE user_id = ?)", account.id());
            db.update("DELETE FROM auth_session WHERE user_id = ?", account.id());
            db.update("DELETE FROM auth_event WHERE subject IN (?, ?)", account.email(), "ip:" + account.loginIp());
            db.update("DELETE FROM auth_login_guard WHERE email = ?", account.email());
            db.update("DELETE FROM vai_tro_quan_tri WHERE user_id = ?", account.id());
            db.update("DELETE FROM thanh_viens WHERE user_id = ?", account.id());
        }
    }

    private Account createAccount(int score, boolean verified, boolean approved) {
        if (passwordHash == null) passwordHash = encoder.encode(PASSWORD);
        UUID id = UUID.randomUUID();
        String suffix = id.toString().substring(0, 12);
        var account = new Account(id, "appeal-" + suffix + "@uit.edu.vn", "test-" + id);
        db.update("""
                INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv, diem_uy_tin,
                    trang_thai_tai_khoan, email_verified, profile_approved)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, id, account.email(), passwordHash, "SV " + suffix, "23" + suffix,
                score, approved ? "HOAT_DONG" : "CHO_KICH_HOAT", verified, approved);
        accounts.add(account);
        return account;
    }

    private String moderatorToken() {
        var moderator = createAccount(100, true, true);
        db.update("""
                INSERT INTO vai_tro_quan_tri(user_id, loai_vai_tro, bat_dau, trang_thai_hieu_luc)
                VALUES (?, 'KIEM_DUYET_VIEN', CURRENT_TIMESTAMP - INTERVAL '1 minute', TRUE)
                """, moderator.id());
        return login(moderator, "admin-web");
    }

    private String login(Account account, String client) {
        return auth.login(account.email(), PASSWORD, client, account.loginIp()).token();
    }

    private void seedPendingReview(UUID seller, UUID buyer) {
        listingId = UUID.randomUUID();
        transactionId = UUID.randomUUID();
        reviewId = UUID.randomUUID();
        db.update("""
                INSERT INTO tin_dangs(ma_tin, nguoi_dang_id, tieu_de, gia_vnd, hinh_thuc, trang_thai)
                VALUES (?, ?, 'Đèn bàn ký túc xá', 100000, 'BAN_LE', 'KET_THUC')
                """, listingId, seller);
        db.update("""
                INSERT INTO giao_dichs(ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan, trang_thai, thoi_diem_hoan_tat)
                VALUES (?, ?, ?, ?, 100000, 'HOAN_TAT', CURRENT_TIMESTAMP - INTERVAL '1 day')
                """, transactionId, listingId, seller, buyer);
        db.update("""
                INSERT INTO danh_gias(ma_danh_gia, ma_giao_dich, nguoi_danh_gia_id, nguoi_bi_danh_gia_id, so_sao, nhan_xet, trang_thai)
                VALUES (?, ?, ?, ?, 1, 'Đèn không sáng khi cắm điện.', 'CHO_XET')
                """, reviewId, transactionId, buyer, seller);
    }

    private record Account(UUID id, String email, String loginIp) {}
}
