package com.dormtrading;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.nullValue;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.config.PostgresTestContainer;
import com.dormtrading.iam.auth.AuthService;
import com.dormtrading.review.reputation.ReputationLedgerService;
import io.restassured.response.Response;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.sql.DriverManager;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@DisplayName("Kiểm thử Tích hợp P3-05: Khiếu nại Đánh giá (UC-33) & Kiểm duyệt Đánh giá (UC-34)")
class ReviewModerationIntegrationTest extends BaseIntegrationTest {

    private static final String PASSWORD = "warm lantern over dorm courtyard";

    @Autowired
    JdbcTemplate db;
    @Autowired
    AuthService auth;
    @Autowired
    PasswordEncoder encoder;
    @Autowired
    ReputationLedgerService reputationLedger;

    private final List<UUID> users = new ArrayList<>();
    private final List<UUID> listings = new ArrayList<>();
    private final List<UUID> transactions = new ArrayList<>();
    private final List<UUID> conversations = new ArrayList<>();
    private String passwordHash;

    @BeforeEach
    void init() {
        passwordHash = encoder.encode(PASSWORD);
    }

    @AfterEach
    void cleanup() {
        for (UUID convId : conversations) {
            db.update("DELETE FROM hoi_thoais WHERE ma_hoi_thoai = ?", convId);
        }
        for (UUID txId : transactions) {
            db.update("DELETE FROM thong_bao_danh_gias WHERE ma_danh_gia IN (SELECT ma_danh_gia FROM danh_gias WHERE ma_giao_dich = ?)", txId);
            db.update("DELETE FROM quyet_dinhs WHERE ma_danh_gia IN (SELECT ma_danh_gia FROM danh_gias WHERE ma_giao_dich = ?)", txId);
            db.update("DELETE FROM yeu_cau_bo_sung_danh_gia WHERE ho_so_id IN (SELECT ma_danh_gia FROM danh_gias WHERE ma_giao_dich = ?) "
                    + "OR ho_so_id IN (SELECT ma_khieu_nai FROM khieu_nais WHERE ma_danh_gia IN (SELECT ma_danh_gia FROM danh_gias WHERE ma_giao_dich = ?))", txId, txId);
            db.update("DELETE FROM khieu_nai_bang_chungs WHERE ma_danh_gia IN (SELECT ma_danh_gia FROM danh_gias WHERE ma_giao_dich = ?)", txId);
            db.update("DELETE FROM khieu_nais WHERE ma_danh_gia IN (SELECT ma_danh_gia FROM danh_gias WHERE ma_giao_dich = ?)", txId);
            db.update("DELETE FROM danh_gias WHERE ma_giao_dich = ?", txId);
            db.update("DELETE FROM giao_dichs WHERE ma_giao_dich = ?", txId);
        }
        for (UUID listingId : listings) {
            db.update("DELETE FROM tin_dangs WHERE ma_tin = ?", listingId);
        }
        for (UUID userId : users) {
            db.update("DELETE FROM khieu_nai_bang_chungs WHERE uploader_id = ?", userId);
            db.update("DELETE FROM nhat_ky_kiem_duyet WHERE target_user_id = ? OR actor_user_id = ?", userId, userId);
            db.update("DELETE FROM lich_su_diem_uy_tin WHERE user_id = ?", userId);
            db.update("DELETE FROM auth_refresh WHERE session_id IN (SELECT id FROM auth_session WHERE user_id = ?)", userId);
            db.update("DELETE FROM auth_session WHERE user_id = ?", userId);
            db.update("DELETE FROM auth_login_guard WHERE email = (SELECT email FROM thanh_viens WHERE user_id = ?)", userId);
            db.update("DELETE FROM auth_event WHERE subject = ? OR subject = (SELECT email FROM thanh_viens WHERE user_id = ?)",
                    "ip:" + loginIp(userId), userId);
            db.update("DELETE FROM vai_tro_quan_tri WHERE user_id = ?", userId);
            db.update("DELETE FROM thanh_viens WHERE user_id = ?", userId);
        }
    }

    @ParameterizedTest
    @CsvSource({"53,false", "49,false", "33,false", "33,true"})
    @DisplayName("UC-34 + UC-33: Người bán bị khóa bởi đánh giá khiếu nại và được khôi phục trạng thái trước đó")
    void fullLowStarApprovalComplaintUpholdRestoresPreviousRestriction(int originalScore, boolean priorTemporary) throws Exception {
        UUID buyer = createMember(100);
        UUID seller = createMember(originalScore + (priorTemporary ? 2 : 0));
        int lockedScore = originalScore - 5;
        UUID modA = createMember(100);
        UUID modB = createMember(100);
        grantRole(modA, "KIEM_DUYET_VIEN");
        grantRole(modB, "KIEM_DUYET_VIEN");

        UUID listingId = createListing(seller, "Bàn học gấp gọn KTX");
        UUID txId = createCompletedTransaction(listingId, seller, buyer);

        String modAToken = login(modA, "admin-web");
        String modBToken = login(modB, "admin-web");
        String buyerToken = login(buyer, "mobile");

        String reviewPath = "/api/v1/orders/" + txId + "/review";
        String buyerEvidence = given().auth().oauth2(buyerToken)
                .multiPart("files", "review.png", createSamplePng(), "image/png")
                .post(reviewPath + "/evidence").then().statusCode(201).extract().jsonPath().getString("items[0].id");
        UUID reviewId = UUID.fromString(given().auth().oauth2(buyerToken).contentType("application/json")
                .body(Map.of("rating", 1, "comment", "Bàn bị lung lay không đúng mô tả", "evidenceIds", List.of(buyerEvidence)))
                .post(reviewPath).then().statusCode(201).body("review.status", equalTo("CHO_XET"))
                .extract().jsonPath().getString("review.id"));
        given().auth().oauth2(modAToken).get("/api/v1/admin/review-moderation/cases/LOW_STAR_REVIEW/" + reviewId)
                .then().statusCode(200).body("evidences[0].id", equalTo(buyerEvidence));
        given().auth().oauth2(modAToken).get("/api/v1/admin/review-moderation/evidence/" + buyerEvidence)
                .then().statusCode(200).header("Cache-Control", containsString("no-store"));

        String restrictionSql = """
                SELECT trang_thai_tai_khoan, loai_han_che, khoa_den_ngay, ly_do_han_che, cho_phep_khieu_nai
                FROM thanh_viens WHERE user_id = ?
                """;
        if (priorTemporary) {
            reputationLedger.recordScoreChange(seller, ReputationLedgerService.CHANGE_PENALTY_SCALE, -2,
                    "Hạn chế có trước từ vi phạm khác", "REPORT_MODERATION", UUID.randomUUID().toString(),
                    "TEST_PRIOR_RESTRICTION:" + seller, modA);
        }
        var restrictionBeforeReview = db.queryForMap(restrictionSql, seller);

        // Approving the one-star review applies a temporary or permanent threshold lock.
        given().auth().oauth2(modAToken).contentType("application/json")
                .body(Map.of("action", "APPROVE", "rationale", "Có ảnh xác thực lỗi bàn."))
                .post("/api/v1/admin/review-moderation/reviews/" + reviewId + "/decide")
                .then().statusCode(200)
                .body("newReviewStatus", equalTo("CHAP_NHAN"))
                .body("scoreDelta", equalTo(-5))
                .body("sellerScoreAfter", equalTo(lockedScore))
                .body("restrictionChange", equalTo(lockedScore <= 30 ? "KHOA_VINH_VIEN" : "KHOA_TAM_THOI"));

        assertThat(db.queryForObject("SELECT trang_thai_tai_khoan FROM thanh_viens WHERE user_id = ?", String.class, seller))
                .isEqualTo("BI_KHOA");

        var lockedSession = loginSession(seller, "mobile");
        String sellerToken = given().contentType("application/json")
                .body(Map.of("client", "mobile", "refreshToken", lockedSession.refreshToken()))
                .post("/api/v1/auth/refresh").then().statusCode(200)
                .body("user.accountStatus", equalTo("BI_KHOA")).extract().jsonPath().getString("token");
        given().auth().oauth2(sellerToken).get("/api/v1/review-complaints/received")
                .then().statusCode(200)
                .body("items.find { it.reviewId == '" + reviewId + "' }.canComplain", equalTo(true));
        // The restricted session still has no permission to write to P3-04.
        given().auth().oauth2(sellerToken).contentType("application/json").body(Map.of("rating", 4))
                .post(reviewPath).then().statusCode(403);

        // Buyer cannot file complaint (only seller can)
        given().auth().oauth2(buyerToken).contentType("application/json")
                .body(Map.of("reviewId", reviewId.toString(), "reasonCode", "SAI_SU_THAT", "description", "Không hợp lệ"))
                .post("/api/v1/review-complaints")
                .then().statusCode(403);

        UUID unrelated = createReview(createCompletedTransaction(listingId, seller, buyer), buyer, seller,
                4, "Đánh giá của giao dịch khác", "CHAP_NHAN", Instant.now(), Instant.now());
        given().auth().oauth2(sellerToken).multiPart("reviewId", unrelated.toString())
                .multiPart("files", "unrelated.png", createSamplePng(), "image/png")
                .post("/api/v1/review-complaints/evidence").then().statusCode(403);

        // Seller uploads PNG evidence against the review that actually triggered the lock.
        UUID evidenceId = UUID.fromString(
                given().auth().oauth2(sellerToken)
                        .multiPart("reviewId", reviewId.toString())
                        .multiPart("files", "handover-proof.png", createSamplePng(), "image/png")
                        .post("/api/v1/review-complaints/evidence")
                        .then().statusCode(201).extract().jsonPath().getString("items[0].id")
        );

        Response complaintRes = given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of(
                        "reviewId", reviewId.toString(),
                        "expectedReviewVersion", 1,
                        "reasonCode", "SAI_SU_THAT",
                        "description", "Người mua đã kiểm tra kỹ khi bàn giao có ảnh xác nhận.",
                        "evidenceIds", List.of(evidenceId.toString()),
                        "clientRequestId", "cmp-req-1"
                ))
                .post("/api/v1/review-complaints")
                .then().statusCode(201)
                .body("status", equalTo("CHO_XU_LY"))
                .body("imageEvidenceCount", equalTo(1))
                .extract().response();
        UUID complaintId = UUID.fromString(complaintRes.jsonPath().getString("id"));

        // Post-conditions UC-33: review stays CHAP_NHAN, editLocked = true, score still 48
        assertThat(db.queryForObject("SELECT khoa_chinh_sua FROM danh_gias WHERE ma_danh_gia = ?", Boolean.class, reviewId))
                .isTrue();
        assertThat(db.queryForObject("SELECT diem_uy_tin FROM thanh_viens WHERE user_id = ?", Integer.class, seller))
                .isEqualTo(lockedScore);

        // Idempotent retry returns 200 OK with same complaint id
        given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of(
                        "reviewId", reviewId.toString(),
                        "reasonCode", "SAI_SU_THAT",
                        "description", "Người mua đã kiểm tra kỹ khi bàn giao có ảnh xác nhận.",
                        "clientRequestId", "cmp-req-1"
                ))
                .post("/api/v1/review-complaints")
                .then().statusCode(200)
                .body("id", equalTo(complaintId.toString()))
                .body("idempotentReplay", equalTo(true));

        assertThat(db.queryForObject("SELECT trang_thai_tai_khoan FROM thanh_viens WHERE user_id = ?", String.class, seller))
                .isEqualTo("BI_KHOA");

        // 2. UC-34 §4: Mod A (who reviewed the 1-star review) is blocked from deciding the complaint when Mod B exists
        given().auth().oauth2(modAToken).contentType("application/json")
                .body(Map.of("action", "UPHOLD", "rationale", "Thử tự xử lý"))
                .post("/api/v1/admin/review-moderation/complaints/" + complaintId + "/decide")
                .then().statusCode(403)
                .body("code", equalTo("PRIOR_REVIEWER_CONFLICT"));

        // 3. NFR-01: Seller & buyer cannot access private evidence; Mod B can
        given().auth().oauth2(sellerToken).get("/api/v1/admin/review-moderation/evidence/" + evidenceId).then().statusCode(403);
        given().auth().oauth2(buyerToken).get("/api/v1/admin/review-moderation/evidence/" + evidenceId).then().statusCode(403);
        given().auth().oauth2(modBToken).get("/api/v1/admin/review-moderation/evidence/" + evidenceId)
                .then().statusCode(200)
                .header("Cache-Control", containsString("no-store"));

        // Approval removes the review, reverses the deduction and restores the formerly active account.
        given().auth().oauth2(modBToken).contentType("application/json")
                .body(Map.of("action", "UPHOLD", "rationale", "Ảnh bàn giao xác nhận bàn nguyên vẹn."))
                .post("/api/v1/admin/review-moderation/complaints/" + complaintId + "/decide")
                .then().statusCode(200)
                .body("newReviewStatus", equalTo("DA_GO"))
                .body("newComplaintStatus", equalTo("DA_XU_LY"))
                .body("scoreDelta", equalTo(5))
                .body("sellerScoreAfter", equalTo(originalScore))
                .body("restrictionChange", equalTo(priorTemporary ? "DOWNGRADED_TO_TEMPORARY_LOCK" : "UNLOCKED"));

        assertThat(db.queryForMap(restrictionSql, seller)).isEqualTo(restrictionBeforeReview);
        assertThat(db.queryForObject("SELECT diem_uy_tin FROM thanh_viens WHERE user_id = ?", Integer.class, seller))
                .isEqualTo(originalScore);

        given().auth().oauth2(buyerToken).get(reviewPath).then().statusCode(200)
                .body("review.status", equalTo("DA_GO"));
        assertThat(db.queryForObject("SELECT diem_da_ap_dung FROM danh_gias WHERE ma_danh_gia=?", Integer.class, reviewId)).isZero();

        // Both seller and buyer receive notifications
        assertThat(db.queryForObject("SELECT COUNT(*) FROM thong_bao_danh_gias WHERE ma_khieu_nai = ?", Integer.class, complaintId))
                .isEqualTo(2);
    }

    @Test
    @DisplayName("UC-33 Ngoại lệ: quá hạn 7 ngày, đổi phiên bản đánh giá, rút khiếu nại và chặn gửi lại")
    void enforcesSevenDayWindowVersionConflictAndWithdrawRules() {
        UUID buyer = createMember(100);
        UUID seller = createMember(100);
        UUID listingId = createListing(seller, "Giáo trình OOP");
        UUID txExpired = createCompletedTransaction(listingId, seller, buyer);
        UUID txActive = createCompletedTransaction(listingId, seller, buyer);

        Instant eightDaysAgo = Instant.now().minus(8, ChronoUnit.DAYS);
        UUID expiredReview = createReview(txExpired, buyer, seller, 3, "Hơi cũ", "CHAP_NHAN", eightDaysAgo, eightDaysAgo);
        UUID activeReview = createReview(txActive, buyer, seller, 2, "Thiếu trang", "CHAP_NHAN", Instant.now(), Instant.now());

        String sellerToken = login(seller, "mobile");

        // Expired > 7 days -> 409 COMPLAINT_WINDOW_EXPIRED
        given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of("reviewId", expiredReview.toString(), "reasonCode", "SAI_SU_THAT", "description", "Quá hạn"))
                .post("/api/v1/review-complaints")
                .then().statusCode(409)
                .body("code", equalTo("COMPLAINT_WINDOW_EXPIRED"));

        // Version mismatch -> 409 REVIEW_CHANGED
        given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of("reviewId", activeReview.toString(), "expectedReviewVersion", 99,
                        "reasonCode", "SAI_SU_THAT", "description", "Phiên bản cũ"))
                .post("/api/v1/review-complaints")
                .then().statusCode(409)
                .body("code", equalTo("REVIEW_CHANGED"));

        // Submit complaint successfully -> then withdraw -> unlocks edit & blocks re-filing
        UUID complaintId = UUID.fromString(
                given().auth().oauth2(sellerToken).contentType("application/json")
                        .body(Map.of("reviewId", activeReview.toString(), "expectedReviewVersion", 0,
                                "reasonCode", "SAI_SU_THAT", "description", "Sách đủ trang."))
                        .post("/api/v1/review-complaints")
                        .then().statusCode(201).extract().jsonPath().getString("id")
        );

        given().auth().oauth2(sellerToken)
                .post("/api/v1/review-complaints/" + complaintId + "/withdraw")
                .then().statusCode(200)
                .body("status", equalTo("DA_RUT"));

        assertThat(db.queryForObject("SELECT khoa_chinh_sua FROM danh_gias WHERE ma_danh_gia = ?", Boolean.class, activeReview))
                .isFalse();

        // Cannot re-file after withdrawal (UC-33 §3.2)
        given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of("reviewId", activeReview.toString(), "reasonCode", "SAI_SU_THAT", "description", "Gửi lại"))
                .post("/api/v1/review-complaints")
                .then().statusCode(409)
                .body("code", equalTo("COMPLAINT_ALREADY_EXISTS"));
    }

    @Test
    @DisplayName("UC-34 Đồng thời & Bổ sung: hai KDV xét cùng đánh giá chỉ trừ điểm đúng 1 lần; yêu cầu bổ sung hoạt động 2 chiều")
    void preventsDoubleDeductionConcurrentlyAndSupportsSupplementalFlow() throws Exception {
        UUID buyer = createMember(100);
        UUID seller = createMember(100);
        UUID modA = createMember(100);
        UUID modB = createMember(100);
        grantRole(modA, "KIEM_DUYET_VIEN");
        grantRole(modB, "KIEM_DUYET_VIEN");

        UUID listingId = createListing(seller, "Tai nghe học online");
        UUID txId = createCompletedTransaction(listingId, seller, buyer);
        UUID reviewId = createReview(txId, buyer, seller, 2, "Một bên tai nhỏ tiếng", "CHO_XET", Instant.now(), null);

        String modAToken = login(modA, "admin-web");
        String modBToken = login(modB, "admin-web");
        String buyerToken = login(buyer, "mobile");

        // Mod A requests supplemental info from buyer
        given().auth().oauth2(modAToken).contentType("application/json")
                .body(Map.of("action", "REQUEST_MORE_INFO", "rationale", "Vui lòng gửi thêm mô tả lỗi chi tiết.", "targetParty", "BUYER"))
                .post("/api/v1/admin/review-moderation/reviews/" + reviewId + "/decide")
                .then().statusCode(200)
                .body("newReviewStatus", equalTo("CHO_XET"));

        String sellerToken = login(seller, "mobile");
        var buyerInbox = given().auth().oauth2(buyerToken).get("/api/v1/review-complaints/received")
                .then().statusCode(200)
                .body("items.find { it.reviewId == '" + reviewId + "' }.viewerRole", equalTo("BUYER"))
                .extract().jsonPath();
        String reqId = buyerInbox.getString("items.find { it.reviewId == '" + reviewId + "' }.pendingSupplementalRequests[0].id");
        assertThat(reqId).isNotBlank();
        given().auth().oauth2(sellerToken).get("/api/v1/review-complaints/received")
                .then().statusCode(200).body("items.reviewId", not(hasItem(reviewId.toString())));
        String img = given().auth().oauth2(buyerToken)
                .multiPart("files", "supplement.png", createSamplePng(), "image/png")
                .post("/api/v1/review-complaints/evidence").then().statusCode(201)
                .extract().jsonPath().getString("items[0].id");
        given().auth().oauth2(buyerToken).contentType("application/json")
                .body(Map.of("responseNote", "Tai trái gần như không nghe thấy khi cắm laptop.", "evidenceIds", List.of(img)))
                .post("/api/v1/review-complaints/supplemental/" + reqId + "/respond")
                .then().statusCode(200)
                .body("status", equalTo("DA_PHAN_HOI"));
        given().auth().oauth2(modAToken).get("/api/v1/admin/review-moderation/evidence/" + img)
                .then().statusCode(200);

        given().auth().oauth2(modAToken).contentType("application/json")
                .body(Map.of("action", "REQUEST_MORE_INFO", "rationale", "Vui lòng bổ sung ảnh giao hàng.", "targetParty", "SELLER"))
                .post("/api/v1/admin/review-moderation/reviews/" + reviewId + "/decide").then().statusCode(200);
        String sellerCase = "items.find { it.reviewId == '" + reviewId + "' }";
        var sellerInbox = given().auth().oauth2(sellerToken).get("/api/v1/review-complaints/received")
                .then().statusCode(200).body(sellerCase + ".viewerRole", equalTo("SELLER"))
                .body(sellerCase + ".status", equalTo("CHO_XET"))
                .body(sellerCase + ".comment", nullValue()).extract().jsonPath();
        String sellerRequest = sellerInbox.getString(sellerCase + ".pendingSupplementalRequests[0].id");
        assertThat(sellerRequest).isNotBlank();
        given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of("responseNote", "Đã bàn giao tai nghe và thử cả hai bên."))
                .post("/api/v1/review-complaints/supplemental/" + sellerRequest + "/respond")
                .then().statusCode(200).body("status", equalTo("DA_PHAN_HOI"));

        // Concurrent approval by Mod A & Mod B -> exactly 1 succeeds (200), 1 gets 409 ALREADY_DECIDED, score deducted once (100 -> 97)
        try (var pool = Executors.newFixedThreadPool(2)) {
            Callable<Integer> c1 = () -> given().auth().oauth2(modAToken).contentType("application/json")
                    .body(Map.of("action", "APPROVE", "rationale", "Đủ căn cứ từ mô tả bổ sung."))
                    .post("/api/v1/admin/review-moderation/reviews/" + reviewId + "/decide").statusCode();
            Callable<Integer> c2 = () -> given().auth().oauth2(modBToken).contentType("application/json")
                    .body(Map.of("action", "APPROVE", "rationale", "Đủ căn cứ xác thực."))
                    .post("/api/v1/admin/review-moderation/reviews/" + reviewId + "/decide").statusCode();
            var results = pool.invokeAll(List.of(c1, c2));
            List<Integer> codes = List.of(results.get(0).get(), results.get(1).get());
            assertThat(codes).containsExactlyInAnyOrder(200, 409);
        }

        assertThat(db.queryForObject("SELECT diem_uy_tin FROM thanh_viens WHERE user_id = ?", Integer.class, seller))
                .isEqualTo(97);
    }

    @Test
    void sharedReviewLocksSerializeBuyerEditOrDeleteWithModeratorApproval() throws Exception {
        UUID buyer = createMember(100);
        UUID seller = createMember(100);
        UUID moderator = createMember(100);
        grantRole(moderator, "KIEM_DUYET_VIEN");
        String modToken = login(moderator, "admin-web");
        String buyerToken = login(buyer, "mobile");
        UUID listing = createListing(seller, "Sách môn lập trình");

        // Edit to 4 stars publishes immediately; delete archives it. Both invalidate a queued approval.
        for (boolean edit : List.of(true, false)) {
            UUID tx = createCompletedTransaction(listing, seller, buyer);
            UUID review = createReview(tx, buyer, seller, 2, "Sách bị thiếu trang", "CHO_XET", Instant.now(), null);
            int before = db.queryForObject("SELECT diem_uy_tin FROM thanh_viens WHERE user_id = ?", Integer.class, seller);
            Callable<Integer> moderate = () -> given().auth().oauth2(modToken).contentType("application/json")
                    .body(Map.of("action", "APPROVE", "expectedVersion", 0, "rationale", "Đã đối chiếu bằng chứng."))
                    .post("/api/v1/admin/review-moderation/reviews/" + review + "/decide").statusCode();
            Callable<Integer> mutate = () -> {
                var request = given().auth().oauth2(buyerToken);
                String path = "/api/v1/reviews/" + review;
                return edit ? request.contentType("application/json")
                        .body(Map.of("rating", 4, "comment", "Đã kiểm tra đủ trang", "expectedVersion", 0)).put(path).statusCode()
                        : request.queryParam("expectedVersion", 0).delete(path).statusCode();
            };
            try (var workers = Executors.newFixedThreadPool(2)) {
                Future<Integer> buyerResult;
                Future<Integer> moderatorResult;
                var pg = PostgresTestContainer.getInstance();
                try (var guard = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())) {
                    guard.setAutoCommit(false);
                    try (var lock = guard.prepareStatement("SELECT user_id, pg_backend_pid() FROM thanh_viens WHERE user_id = ? FOR UPDATE")) {
                        lock.setObject(1, seller);
                        int guardPid;
                        try (var row = lock.executeQuery()) {
                            assertThat(row.next()).isTrue();
                            guardPid = row.getInt(2);
                        }
                        // The buyer queues first on the seller. The moderator must wait before locking the review.
                        buyerResult = workers.submit(mutate);
                        awaitBlockedBy(guardPid, 1);
                        moderatorResult = workers.submit(moderate);
                        awaitBlockedBy(guardPid, 2);
                    }
                    guard.commit();
                }
                int modCode = moderatorResult.get(8, TimeUnit.SECONDS);
                assertThat(List.of(modCode, buyerResult.get(8, TimeUnit.SECONDS))).containsExactlyInAnyOrder(200, 409);
                var row = db.queryForMap("SELECT trang_thai, so_sao, diem_da_ap_dung FROM danh_gias WHERE ma_danh_gia = ?", review);
                if (modCode == 200) {
                    assertThat(row).containsEntry("trang_thai", "CHAP_NHAN").containsEntry("so_sao", 2)
                            .containsEntry("diem_da_ap_dung", -3);
                } else if (edit) {
                    assertThat(row).containsEntry("trang_thai", "CHAP_NHAN").containsEntry("so_sao", 4);
                } else {
                    assertThat(row).containsEntry("trang_thai", "DA_XOA").containsEntry("diem_da_ap_dung", 0);
                }
                assertThat(db.queryForObject("SELECT diem_uy_tin FROM thanh_viens WHERE user_id = ?", Integer.class, seller))
                        .isEqualTo(before + ((Number) row.get("diem_da_ap_dung")).intValue());
            }
        }
    }

    private void awaitBlockedBy(int backendPid, int expectedWaiters) throws InterruptedException {
        long limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        do {
            Integer count = db.queryForObject("""
                    WITH RECURSIVE blocked(pid) AS (
                        SELECT CAST(? AS INTEGER)
                        UNION
                        SELECT a.pid FROM pg_stat_activity a
                        JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
                        WHERE a.datname = current_database()
                    ) SELECT COUNT(*)::INT FROM blocked WHERE pid <> ?
                    """, Integer.class, backendPid, backendPid);
            if (count != null && count >= expectedWaiters) return;
            Thread.sleep(20);
        } while (System.nanoTime() < limit);
        throw new AssertionError("Expected " + expectedWaiters + " transactions queued on the seller lock");
    }

    @Test
    void upholdingFiveStarComplaintRemovesBonusWithoutLockingActiveSeller() {
        UUID seller = createMember(49);
        UUID buyer = createMember(100);
        UUID moderator = createMember(100);
        grantRole(moderator, "KIEM_DUYET_VIEN");
        UUID tx = createCompletedTransaction(createListing(seller, "Ghế đọc sách"), seller, buyer);
        String review = given().auth().oauth2(login(buyer, "mobile")).contentType("application/json")
                .body(Map.of("rating", 5, "comment", "Hài lòng"))
                .post("/api/v1/orders/" + tx + "/review").then().statusCode(201)
                .extract().jsonPath().getString("review.id");
        String appeal = given().auth().oauth2(login(seller, "mobile")).contentType("application/json")
                .body(Map.of("reviewId", review, "reasonCode", "SAI_SU_THAT", "description", "Nhận xét không đúng giao dịch."))
                .post("/api/v1/review-complaints").then().statusCode(201).extract().jsonPath().getString("id");
        assertThat(db.queryForObject("SELECT diem_uy_tin FROM thanh_viens WHERE user_id = ?", Integer.class, seller)).isEqualTo(51);
        String moderatorToken = login(moderator, "admin-web");
        String decide = "/api/v1/admin/review-moderation/complaints/" + appeal + "/decide";
        given().auth().oauth2(moderatorToken).contentType("application/json")
                .body(Map.of("action", "UPHOLD", "rationale", "a".repeat(1001)))
                .post(decide).then().statusCode(400);
        given().auth().oauth2(moderatorToken).contentType("application/json")
                .body(Map.of("action", "UPHOLD", "rationale", "a".repeat(1000)))
                .post(decide).then().statusCode(200).body("scoreDelta", equalTo(-2)).body("sellerScoreAfter", equalTo(49));
        assertThat(db.queryForMap("SELECT trang_thai_tai_khoan, loai_han_che FROM thanh_viens WHERE user_id = ?", seller))
                .containsEntry("trang_thai_tai_khoan", "HOAT_DONG").containsEntry("loai_han_che", null);
    }

    @Test
    void seniorAdministratorCannotModerateOrReadPrivateEvidenceOnOwnReview() throws Exception {
        UUID seller = createMember(100);
        UUID buyer = createMember(100);
        UUID moderator = createMember(100);
        grantRole(seller, "QUAN_TRI_VIEN_CAP_CAO");
        grantRole(moderator, "KIEM_DUYET_VIEN");
        UUID tx = createCompletedTransaction(createListing(seller, "Bàn phím có dây"), seller, buyer);
        String buyerToken = login(buyer, "mobile");
        String order = "/api/v1/orders/" + tx + "/review";
        String evidence = given().auth().oauth2(buyerToken).multiPart("files", "proof.png", createSamplePng(), "image/png")
                .post(order + "/evidence").then().statusCode(201).extract().jsonPath().getString("items[0].id");
        String review = given().auth().oauth2(buyerToken).contentType("application/json")
                .body(Map.of("rating", 1, "comment", "Một số phím không nhận", "evidenceIds", List.of(evidence)))
                .post(order).then().statusCode(201).extract().jsonPath().getString("review.id");
        String seniorToken = login(seller, "admin-web");
        String root = "/api/v1/admin/review-moderation";
        given().auth().oauth2(seniorToken).get(root + "/queue").then().statusCode(200)
                .body("items.reviewId", not(hasItem(review)));
        for (String path : List.of("/cases/LOW_STAR_REVIEW/" + review, "/evidence/" + evidence)) {
            given().auth().oauth2(seniorToken).get(root + path).then().statusCode(403).body("code", equalTo("CONFLICT_OF_INTEREST"));
        }
        given().auth().oauth2(seniorToken).contentType("application/json")
                .body(Map.of("action", "REQUEST_MORE_INFO", "rationale", "Không được tự yêu cầu bổ sung.", "targetParty", "BUYER"))
                .post(root + "/reviews/" + review + "/decide").then().statusCode(403).body("code", equalTo("CONFLICT_OF_INTEREST"));
        String modToken = login(moderator, "admin-web");
        given().auth().oauth2(modToken).get(root + "/evidence/" + evidence).then().statusCode(200);
        given().auth().oauth2(modToken).contentType("application/json")
                .body(Map.of("action", "APPROVE", "rationale", "Ảnh xác nhận phím không nhận."))
                .post(root + "/reviews/" + review + "/decide").then().statusCode(200);
        String sellerToken = login(seller, "mobile");
        String complaint = given().auth().oauth2(sellerToken).contentType("application/json")
                .body(Map.of("reviewId", review, "reasonCode", "SAI_SU_THAT", "description", "Các phím vẫn nhận."))
                .post("/api/v1/review-complaints").then().statusCode(201).extract().jsonPath().getString("id");
        given().auth().oauth2(seniorToken).contentType("application/json")
                .body(Map.of("action", "UPHOLD", "rationale", "Không được tự xử lý khiếu nại."))
                .post(root + "/complaints/" + complaint + "/decide")
                .then().statusCode(403).body("code", equalTo("CONFLICT_OF_INTEREST"));

        UUID other = createMember(100);
        grantRole(other, "KIEM_DUYET_VIEN");
        given().auth().oauth2(login(other, "admin-web")).contentType("application/json")
                .body(Map.of("action", "DISMISS", "rationale", "Đánh giá vẫn đúng sau khi đối chiếu."))
                .post(root + "/complaints/" + complaint + "/decide").then().statusCode(200);
        given().auth().oauth2(sellerToken).get("/api/v1/review-complaints/received").then().statusCode(200)
                .body("items.find { it.reviewId == '" + review + "' }.editLocked", equalTo(true));
    }

    @Test
    @DisplayName("Nâng cấp Flyway V21 -> V23 bảo toàn dữ liệu đánh giá và khiếu nại sẵn có")
    void upgradesV21ToV23Cleanly() throws Exception {
        var pg = PostgresTestContainer.getInstance();
        String schema = "p3_05_v23_" + UUID.randomUUID().toString().substring(0, 8);
        try (var conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
             var stmt = conn.createStatement()) {
            stmt.execute("CREATE SCHEMA " + schema);
        }
        try {
            var config = Flyway.configure()
                    .dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                    .schemas(schema)
                    .defaultSchema(schema);
            config.target("21").load().migrate();
            UUID reviewer = UUID.randomUUID();
            UUID seller = UUID.randomUUID();
            UUID listing = UUID.randomUUID();
            UUID transaction = UUID.randomUUID();
            UUID review = UUID.randomUUID();
            UUID complaint = UUID.randomUUID();
            try (var conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                 var stmt = conn.createStatement()) {
                stmt.execute("SET search_path TO " + schema);
                stmt.executeUpdate("""
                        INSERT INTO thanh_viens(user_id,email,mat_khau_hash,ho_ten,mssv,trang_thai_tai_khoan,email_verified,profile_approved)
                        VALUES ('%s','buyer@uit.edu.vn','legacy-hash','Người mua','22900001','HOAT_DONG',TRUE,TRUE),
                               ('%s','seller@uit.edu.vn','legacy-hash','Người bán','22900002','HOAT_DONG',TRUE,TRUE)
                        """.formatted(reviewer, seller));
                stmt.executeUpdate("""
                        INSERT INTO tin_dangs(ma_tin,nguoi_dang_id,tieu_de,gia_vnd,hinh_thuc,trang_thai)
                        VALUES ('%s','%s','Sách cũ',100000,'BAN_LE','KET_THUC')
                        """.formatted(listing, seller));
                stmt.executeUpdate("""
                        INSERT INTO giao_dichs(ma_giao_dich,ma_tin,nguoi_ban_id,nguoi_mua_id,gia_thoa_thuan,trang_thai,thoi_diem_hoan_tat)
                        VALUES ('%s','%s','%s','%s',100000,'HOAN_TAT',CURRENT_TIMESTAMP)
                        """.formatted(transaction, listing, seller, reviewer));
                stmt.executeUpdate("""
                        INSERT INTO danh_gias(ma_danh_gia,ma_giao_dich,nguoi_danh_gia_id,nguoi_bi_danh_gia_id,
                                              so_sao,nhan_xet,trang_thai,diem_da_ap_dung)
                        VALUES ('%s','%s','%s','%s',2,'Nhận xét trước khi nâng cấp','CHAP_NHAN',-3)
                        """.formatted(review, transaction, reviewer, seller));
                stmt.executeUpdate("""
                        INSERT INTO khieu_nais(ma_khieu_nai,ma_danh_gia,nguoi_khieu_nai_id,ly_do,trang_thai)
                        VALUES ('%s','%s','%s','Lý do khiếu nại cũ','CHO_XU_LY')
                        """.formatted(complaint, review, seller));
            }

            config.target("23").load().migrate();

            try (var conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                 var stmt = conn.createStatement()) {
                stmt.execute("SET search_path TO " + schema);
                try (var rs = stmt.executeQuery(
                        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '" + schema
                                + "' AND table_name IN ('khieu_nai_bang_chungs', 'yeu_cau_bo_sung_danh_gia', 'thong_bao_danh_gias')")) {
                    rs.next();
                    assertThat(rs.getInt(1)).isEqualTo(3);
                }
                try (var rs = stmt.executeQuery("""
                        SELECT d.nhan_xet,d.so_sao,d.diem_da_ap_dung,k.ly_do,k.trang_thai
                        FROM danh_gias d JOIN khieu_nais k ON k.ma_danh_gia = d.ma_danh_gia
                        WHERE d.ma_danh_gia = '%s' AND k.ma_khieu_nai = '%s'
                        """.formatted(review, complaint))) {
                    assertThat(rs.next()).isTrue();
                    assertThat(rs.getString("nhan_xet")).isEqualTo("Nhận xét trước khi nâng cấp");
                    assertThat(rs.getInt("so_sao")).isEqualTo(2);
                    assertThat(rs.getInt("diem_da_ap_dung")).isEqualTo(-3);
                    assertThat(rs.getString("ly_do")).isEqualTo("Lý do khiếu nại cũ");
                    assertThat(rs.getString("trang_thai")).isEqualTo("CHO_XU_LY");
                }
                try (var rs = stmt.executeQuery("""
                        SELECT indexdef FROM pg_indexes WHERE schemaname = '%s'
                            AND indexname = 'idx_quyet_dinhs_khieu_nai_thoi_diem'
                        """.formatted(schema))) {
                    assertThat(rs.next()).isTrue();
                    assertThat(rs.getString("indexdef")).contains("ma_khieu_nai, thoi_diem DESC");
                }
            }
        } finally {
            try (var conn = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                 var stmt = conn.createStatement()) {
                stmt.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
            }
        }
    }

    private UUID createMember(int reputation) {
        UUID id = UUID.randomUUID();
        String suffix = id.toString().substring(0, 8);
        db.update(
                """
                INSERT INTO thanh_viens(
                    user_id, email, mat_khau_hash, ho_ten, mssv,
                    diem_uy_tin, trang_thai_tai_khoan, email_verified, profile_approved
                ) VALUES (?, ?, ?, ?, ?, ?, 'HOAT_DONG', TRUE, TRUE)
                """,
                id, "rv" + suffix + "@uit.edu.vn", passwordHash, "SV " + suffix, "23" + suffix, reputation
        );
        users.add(id);
        return id;
    }

    private void grantRole(UUID userId, String role) {
        db.update(
                "INSERT INTO vai_tro_quan_tri(id, user_id, loai_vai_tro, bat_dau, trang_thai_hieu_luc) VALUES (?, ?, ?, ?, TRUE)",
                UUID.randomUUID(), userId, role, Timestamp.from(Instant.now().minusSeconds(5))
        );
    }

    private UUID createListing(UUID sellerId, String title) {
        UUID id = UUID.randomUUID();
        db.update(
                "INSERT INTO tin_dangs(ma_tin, nguoi_dang_id, tieu_de, gia_vnd, hinh_thuc, trang_thai) VALUES (?, ?, ?, 100000, 'BAN_LE', 'KET_THUC')",
                id, sellerId, title
        );
        listings.add(id);
        return id;
    }

    private UUID createCompletedTransaction(UUID listingId, UUID sellerId, UUID buyerId) {
        UUID txId = UUID.randomUUID();
        db.update(
                """
                INSERT INTO giao_dichs(ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan, trang_thai, thoi_diem_hoan_tat)
                VALUES (?, ?, ?, ?, 100000, 'HOAN_TAT', ?)
                """,
                txId, listingId, sellerId, buyerId, Timestamp.from(Instant.now().minus(1, ChronoUnit.DAYS))
        );
        transactions.add(txId);
        return txId;
    }

    private UUID createReview(
            UUID txId, UUID buyerId, UUID sellerId, int stars, String comment,
            String status, Instant createdAt, Instant publishedAt
    ) {
        UUID reviewId = UUID.randomUUID();
        db.update(
                """
                INSERT INTO danh_gias(
                    ma_danh_gia, ma_giao_dich, nguoi_danh_gia_id, nguoi_bi_danh_gia_id,
                    so_sao, nhan_xet, trang_thai, thoi_diem_tao, thoi_diem_cong_khai, version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                """,
                reviewId, txId, buyerId, sellerId, stars, comment, status,
                Timestamp.from(createdAt), publishedAt != null ? Timestamp.from(publishedAt) : null
        );
        return reviewId;
    }

    private String login(UUID userId, String client) {
        return loginSession(userId, client).token();
    }

    private AuthService.Session loginSession(UUID userId, String client) {
        String email = db.queryForObject("SELECT email FROM thanh_viens WHERE user_id = ?", String.class, userId);
        return auth.login(email, PASSWORD, client, loginIp(userId));
    }

    private static String loginIp(UUID userId) {
        // Direct fixture logins must not spend the loopback quota of HTTP auth tests.
        return "review-test-" + userId;
    }

    private static byte[] createSamplePng() throws Exception {
        BufferedImage img = new BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB);
        for (int x = 0; x < 8; x++) {
            for (int y = 0; y < 8; y++) {
                img.setRGB(x, y, Color.CYAN.getRGB());
            }
        }
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        ImageIO.write(img, "png", baos);
        return baos.toByteArray();
    }
}
