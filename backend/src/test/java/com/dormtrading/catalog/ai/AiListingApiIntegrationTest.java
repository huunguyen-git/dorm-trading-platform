package com.dormtrading.catalog.ai;

import com.dormtrading.catalog.discovery.DiscoveryService;
import com.dormtrading.catalog.media.MediaStorage;
import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.iam.auth.AuthService;
import com.dormtrading.iam.auth.OtpDelivery;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.restassured.http.ContentType;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AiListingApiIntegrationTest extends BaseIntegrationTest {

    @Autowired
    private AuthService auth;

    @Autowired
    private OtpDelivery delivery;

    @Autowired
    private JdbcTemplate db;

    @Autowired
    private AiListingDraftService aiListingDraftService;

    @Autowired
    private MediaStorage mediaStorage;

    @Autowired
    private DiscoveryService discoveryService;

    @Autowired
    private ImageQualityAnalyzer qualityAnalyzer;

    @Autowired
    private BarcodeScannerService barcodeScanner;

    @Autowired
    private IsbnLookupService isbnLookupService;

    @Autowired
    private CourseCatalogMatcher courseMatcher;

    @Autowired
    private AiListingPromptBuilder promptBuilder;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private JavaMailSender mail;

    @MockitoBean
    private VisionGatewayClient visionClient;

    private final ConcurrentMap<String, String> codes = new ConcurrentHashMap<>();
    private static final String PASSWORD = "a quiet river beneath stars";

    private String sellerToken;
    private UUID sellerId;
    private String otherToken;
    private UUID otherId;
    private String pendingToken;

    @BeforeEach
    void setup() {
        doAnswer(invocation -> {
            SimpleMailMessage msg = invocation.getArgument(0);
            var matcher = Pattern.compile("[0-9]{6}").matcher(Objects.requireNonNull(msg.getText()));
            if (matcher.find()) {
                codes.put(Objects.requireNonNull(msg.getTo())[0], matcher.group());
            }
            return null;
        }).when(mail).send(any(SimpleMailMessage.class));

        String s1 = UUID.randomUUID().toString().substring(0, 10);
        String email1 = "ai_seller_" + s1 + "@student.edu.vn";
        sellerToken = registerUser(s1, email1, true);
        sellerId = db.queryForObject("SELECT user_id FROM thanh_viens WHERE email = ?", UUID.class, email1);

        String s2 = UUID.randomUUID().toString().substring(0, 10);
        String email2 = "ai_other_" + s2 + "@student.edu.vn";
        otherToken = registerUser(s2, email2, true);
        otherId = db.queryForObject("SELECT user_id FROM thanh_viens WHERE email = ?", UUID.class, email2);

        String s3 = UUID.randomUUID().toString().substring(0, 10);
        String email3 = "ai_pending_" + s3 + "@student.edu.vn";
        pendingToken = registerUser(s3, email3, false);
    }

    @AfterEach
    void cleanupUploadedMediaFiles() {
        List<String> keys = db.queryForList(
                "SELECT storage_key FROM media_files WHERE owner_id IN (?, ?)",
                String.class,
                sellerId,
                otherId
        );
        for (String key : keys) {
            mediaStorage.deleteQuietly(key);
        }
    }

    private String registerUser(String studentId, String email, boolean activate) {
        String ip = "10.3." + (Math.abs(studentId.hashCode()) % 250) + ".1";
        auth.register("Sinh Viên AI", studentId, email, PASSWORD, ip);
        if (activate) {
            delivery.deliver();
            String code = codes.get(email);
            var challenge = db.queryForMap(
                    "SELECT id FROM auth_challenge WHERE email = ? AND purpose = 'REGISTER' AND NOT used ORDER BY created_at DESC LIMIT 1",
                    email);
            auth.verify((UUID) challenge.get("id"), email, "REGISTER", code, ip);
            db.update(
                    "UPDATE thanh_viens SET profile_approved = true, trang_thai_tai_khoan = 'HOAT_DONG', diem_uy_tin = 100 WHERE email = ?",
                    email);
        }
        return auth.login(email, PASSWORD, "mobile", ip).token();
    }

    @Test
    void scansBookBarcodeEnrichesCourseCachesPerOwnerAndSupportsForceRefresh() throws Exception {
        BufferedImage bookBack = AiListingUnitTest.createSimulatedBookBackCoverWithBarcode("9780133943030", false);
        byte[] bookJpeg = AiListingUnitTest.toJpeg(bookBack);

        String mediaUrl = given()
                .auth().oauth2(sellerToken)
                .multiPart("files", "book_back.jpg", bookJpeg, "image/jpeg")
                .post("/api/v1/media/images")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("items[0].url");

        String fakeVisionJson = """
                {
                  "detectedItemSummary": "Giáo trình Software Engineering (10th Edition) có mã vạch bìa sau",
                  "overallConfidence": "HIGH",
                  "isTextbook": true,
                  "suggested": {
                    "itemName": "Giáo trình Software Engineering (10th Ed)",
                    "title": "Giáo trình Software Engineering 10th Edition - Ian Sommerville (SE100)",
                    "categoryId": "GT_CNTT",
                    "condition": "Mới khoảng 85%, gáy sách có vết sờn nhẹ ở góc dưới, bìa sạch (Ảnh #1).",
                    "description": "Giáo trình môn Phương pháp phát triển phần mềm hướng đối tượng / Công nghệ phần mềm. Chưa chụp ảnh trang mục lục và trang bên trong.",
                    "courseCode": null,
                    "courseName": null,
                    "author": null,
                    "edition": "10th Edition",
                    "isbnDetected": null,
                    "suggestedPriceVnd": 95000
                  },
                  "fieldMeta": {
                    "title": { "confidence": "HIGH", "evidencePhotos": [0], "note": "Khớp bìa sách và ISBN" },
                    "condition": { "confidence": "MEDIUM", "evidencePhotos": [0], "note": "Thấy rõ gáy bìa sau, chưa thấy trang trong" }
                  },
                  "defects": [
                    { "severity": "MINOR", "area": "Gáy sách", "description": "Gáy sách hơi sờn nhẹ ở mép dưới", "photoIndex": 0 }
                  ],
                  "missingAngles": [
                    { "code": "BOOK_TOC", "label": "Trang mục lục & trang bên trong", "reason": "Giúp người mua kiểm tra sách có ghi chú bút bi hay bị rách trang không.", "priority": "RECOMMENDED", "retakePhotoIndex": null }
                  ]
                }
                """;

        when(visionClient.analyze(any())).thenReturn(
                new VisionGatewayClient.VisionResult("oc/muse-ember-1.1-free", fakeVisionJson, 1800, 420, 3100)
        );

        // 1. First request runs full ZXing + ISBN + Vision pipeline and caches in V31 table
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(mediaUrl), "contextMode", "LISTING"))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(false))
                .body("modelUsed", equalTo("oc/muse-ember-1.1-free"))
                .body("isTextbook", equalTo(true))
                .body("suggested.categoryId", equalTo("GT_CNTT"))
                .body("suggested.courseCode", equalTo("SE100"))
                .body("suggested.author", equalTo("Ian Sommerville"))
                .body("suggested.suggestedPriceVnd", equalTo(95000))
                .body("barcodes", hasSize(1))
                .body("barcodes[0].isbn13", equalTo("9780133943030"))
                .body("barcodes[0].matchedCourseCode", equalTo("SE100"))
                .body("defects[0].area", equalTo("Gáy sách"))
                .body("missingAngles[0].code", equalTo("BOOK_TOC"))
                .body("fieldMeta.author.source", equalTo("BARCODE_ISBN"))
                .body("fieldMeta.courseCode.source", equalTo("ISBN_CATALOG"));

        Integer cacheRows = db.queryForObject(
                "SELECT COUNT(*) FROM ai_listing_draft_cache WHERE owner_id = ?",
                Integer.class,
                sellerId
        );
        assertThat(cacheRows).isEqualTo(1);

        // 2. Second request with same media hits per-owner DB cache (does NOT call visionClient again!)
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(mediaUrl), "contextMode", "LISTING"))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(true))
                .body("suggested.courseCode", equalTo("SE100"));

        verify(visionClient, times(1)).analyze(any());

        // 3. forceRefresh=true bypasses cache and calls visionClient again
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(mediaUrl), "contextMode", "LISTING", "forceRefresh", true))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(false));

        verify(visionClient, times(2)).analyze(any());
    }

    @Test
    void injectsDeterministicRetakePromptForBlurryPhotoAndStripsTextbookFieldsForAppliance() throws Exception {
        BufferedImage blurry = new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = blurry.createGraphics();
        g.setColor(new Color(140, 140, 140));
        g.fillRect(0, 0, 800, 600);
        g.dispose();

        String mediaUrl = given()
                .auth().oauth2(sellerToken)
                .multiPart("files", "blurry_fan.jpg", AiListingUnitTest.toJpeg(blurry), "image/jpeg")
                .post("/api/v1/media/images")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("items[0].url");

        // Even if model hallucinates courseCode on a fan, backend guardrail MUST strip textbook metadata!
        String fakeVisionJson = """
                {
                  "detectedItemSummary": "Quạt bàn nhỏ màu trắng",
                  "overallConfidence": "HIGH",
                  "isTextbook": false,
                  "suggested": {
                    "itemName": "Quạt bàn mini",
                    "title": "Quạt bàn mini sinh viên chạy êm",
                    "categoryId": "THIET_BI_DIEN",
                    "condition": "Mới khoảng 85%, thân quạt có vết xước nhẹ ở chân đế.",
                    "description": "Quạt bàn dùng trong phòng trọ/KTX.",
                    "courseCode": "SE100",
                    "courseName": "Hallucinated",
                    "author": "Nobody",
                    "suggestedPriceVnd": 119400
                  },
                  "defects": [
                    { "severity": "MINOR", "area": "Chân đế", "description": "Trầy nhẹ mặt đế", "photoIndex": 0 }
                  ],
                  "missingAngles": [
                    { "code": "APPLIANCE_SPEC_LABEL", "label": "Tem thông số công suất", "reason": "Xác nhận model và công suất quạt.", "priority": "RECOMMENDED", "retakePhotoIndex": null }
                  ]
                }
                """;
        when(visionClient.analyze(any())).thenReturn(
                new VisionGatewayClient.VisionResult("oc/mimo-v2.6-flash-free", fakeVisionJson, 1000, 300, 2100)
        );

        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(mediaUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("isTextbook", equalTo(false))
                .body("overallConfidence", equalTo("MEDIUM")) // downgraded from HIGH due to POOR blurry photo
                .body("suggested.categoryId", equalTo("THIET_BI_DIEN"))
                .body("suggested.courseCode", nullValue())
                .body("suggested.courseName", nullValue())
                .body("suggested.author", nullValue())
                .body("suggested.suggestedPriceVnd", equalTo(119000)) // rounded cleanly to 1,000 VND
                .body("photoQuality[0].status", equalTo("POOR"))
                .body("photoQuality[0].issues", hasItem("BLURRY"))
                .body("missingAngles.size()", greaterThanOrEqualTo(2))
                .body("missingAngles[0].code", equalTo("RETAKE_QUALITY_1"))
                .body("missingAngles[0].priority", equalTo("REQUIRED"))
                .body("missingAngles[0].retakePhotoIndex", equalTo(0))
                .body("missingAngles[1].code", equalTo("APPLIANCE_SPEC_LABEL"));
    }

    @Test
    void enforcesAuthOwnershipSsrfProtectionAndAccountLockRules() throws Exception {
        BufferedImage img = new BufferedImage(600, 600, BufferedImage.TYPE_INT_RGB);
        String sellerMediaUrl = given()
                .auth().oauth2(sellerToken)
                .multiPart("files", "private.jpg", AiListingUnitTest.toJpeg(img), "image/jpeg")
                .post("/api/v1/media/images")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("items[0].url");

        // 1. Unauthenticated -> 401
        given()
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerMediaUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(401);

        // 2. Pending unapproved account -> 403
        given()
                .auth().oauth2(pendingToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerMediaUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(403);

        // 3. Cross-user media exfiltration attempt -> 404 MEDIA_NOT_FOUND (NFR-01)
        given()
                .auth().oauth2(otherToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerMediaUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(404)
                .body("code", equalTo("MEDIA_NOT_FOUND"));

        // 4. SSRF attempt with external URL -> 400 INVALID_INPUT
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of("http://169.254.169.254/latest/meta-data/")))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(400)
                .body("code", equalTo("INVALID_INPUT"));

        // 5. Empty media list -> 400 INVALID_INPUT
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of()))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(400)
                .body("code", equalTo("INVALID_INPUT"));

        // 6. Locked seller account -> 403 ACCOUNT_RESTRICTED
        db.update(
                "UPDATE thanh_viens SET trang_thai_tai_khoan = 'BI_KHOA', loai_han_che = 'KHOA_TAM_THOI', ly_do_han_che = 'Test' WHERE user_id = ?",
                sellerId
        );
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerMediaUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(403)
                .body("code", equalTo("ACCOUNT_RESTRICTED"));
    }

    @Test
    void validatesOverFiveImagesDeduplicatesUrlsAndForwardsInventoryModeAndSellerHint() throws Exception {
        BufferedImage sharp = createSharpTestImage(800, 600);
        byte[] jpeg = AiListingUnitTest.toJpeg(sharp);
        String mediaUrl = uploadImage(sellerToken, "desk_lamp.jpg", jpeg);

        // 1. > 5 images -> 400 INVALID_INPUT
        List<String> sixUrls = List.of(mediaUrl, mediaUrl, mediaUrl, mediaUrl, mediaUrl, mediaUrl);
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", sixUrls))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(400)
                .body("code", equalTo("INVALID_INPUT"));

        // 2. Duplicate URLs deduped to 1 photo + INVENTORY contextMode + sellerHint forwarded to Vision prompt
        String lampJson = """
                {
                  "detectedItemSummary": "Đèn học LED để bàn Rạng Đông",
                  "overallConfidence": "HIGH",
                  "isTextbook": false,
                  "suggested": {
                    "itemName": "Đèn học LED Rạng Đông",
                    "title": "Đèn học LED Rạng Đông chống cận còn mới",
                    "categoryId": "THIET_BI_DIEN",
                    "condition": "Mới 95%, đầy đủ hộp, ánh sáng ổn định.",
                    "description": "Đèn học sinh viên dùng 2 tháng."
                  },
                  "defects": [],
                  "missingAngles": []
                }
                """;
        when(visionClient.analyze(any())).thenReturn(
                new VisionGatewayClient.VisionResult("oc/muse-ember-1.1-free", lampJson, 900, 210, 1400)
        );

        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of(
                        "mediaUrls", List.of(mediaUrl, mediaUrl),
                        "contextMode", "INVENTORY",
                        "sellerHint", "Mua 2 tháng, còn hộp đầy đủ"
                ))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("photoQuality", hasSize(1))
                .body("photoQuality[0].mediaUrl", equalTo(mediaUrl))
                .body("suggested.itemName", equalTo("Đèn học LED Rạng Đông"));

        ArgumentCaptor<VisionGatewayClient.VisionRequest> captor =
                ArgumentCaptor.forClass(VisionGatewayClient.VisionRequest.class);
        verify(visionClient, times(1)).analyze(captor.capture());
        assertThat(captor.getValue().images()).hasSize(1);
        assertThat(captor.getValue().userPrompt()).contains("Thêm đồ vật vào Kho cá nhân");
        assertThat(captor.getValue().userPrompt()).contains("Mua 2 tháng, còn hộp đầy đủ");
    }

    @Test
    void isolatesCacheAcrossOwnersRemapsCachedMediaUrlsAndCleansExpiredEntries() throws Exception {
        BufferedImage sharp = createSharpTestImage(800, 600);
        byte[] identicalBytes = AiListingUnitTest.toJpeg(sharp);

        String sellerUrl1 = uploadImage(sellerToken, "fan_a1.jpg", identicalBytes);
        String otherUrl1 = uploadImage(otherToken, "fan_b1.jpg", identicalBytes);
        String sellerUrl2 = uploadImage(sellerToken, "fan_a2.jpg", identicalBytes);
        assertThat(sellerUrl2).isNotEqualTo(sellerUrl1);

        String fanJson = """
                {
                  "detectedItemSummary": "Quạt bàn Senko",
                  "overallConfidence": "HIGH",
                  "isTextbook": false,
                  "suggested": {
                    "itemName": "Quạt bàn Senko",
                    "title": "Quạt bàn Senko 3 cánh còn mới",
                    "categoryId": "THIET_BI_DIEN",
                    "condition": "Mới 90%, chạy êm.",
                    "description": "Quạt bàn dùng trong KTX."
                  },
                  "defects": [],
                  "missingAngles": []
                }
                """;
        when(visionClient.analyze(any())).thenReturn(
                new VisionGatewayClient.VisionResult("oc/muse-ember-1.1-free", fanJson, 950, 220, 1200)
        );

        // 1. Seller A generates draft -> cached=false
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerUrl1)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(false))
                .body("photoQuality[0].mediaUrl", equalTo(sellerUrl1));

        // 2. Seller B with identical image bytes (same sha256) MUST NOT hit Seller A's cache
        given()
                .auth().oauth2(otherToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(otherUrl1)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(false))
                .body("photoQuality[0].mediaUrl", equalTo(otherUrl1));

        verify(visionClient, times(2)).analyze(any());

        // 3. Seller A re-uploads identical bytes with a new UUID -> cache HIT with remapped mediaUrl!
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerUrl2)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(true))
                .body("photoQuality[0].mediaUrl", equalTo(sellerUrl2));

        verify(visionClient, times(2)).analyze(any());

        // 4. Expire Seller A's cache row, keep Seller B's active -> scheduler removes ONLY expired rows
        db.update(
                "UPDATE ai_listing_draft_cache SET expires_at = NOW() - INTERVAL '1 hour' WHERE owner_id = ?",
                sellerId
        );
        AiListingDraftCacheCleanupScheduler cleanupScheduler =
                new AiListingDraftCacheCleanupScheduler(aiListingDraftService);
        cleanupScheduler.cleanupExpiredDrafts();

        Integer sellerRows = db.queryForObject(
                "SELECT COUNT(*) FROM ai_listing_draft_cache WHERE owner_id = ?",
                Integer.class,
                sellerId
        );
        Integer otherRows = db.queryForObject(
                "SELECT COUNT(*) FROM ai_listing_draft_cache WHERE owner_id = ?",
                Integer.class,
                otherId
        );
        assertThat(sellerRows).isZero();
        assertThat(otherRows).isEqualTo(1);

        // 5. After expiration & cleanup, Seller A gets fresh analysis (cached=false)
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(sellerUrl2)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("cached", equalTo(false));

        verify(visionClient, times(3)).analyze(any());
    }

    @Test
    void enforcesRateLimitWithRetryAfterAndDoesNotConsumeQuotaOn503OrDisabledService() throws Exception {
        BufferedImage sharp = createSharpTestImage(800, 600);
        String mediaUrl = uploadImage(sellerToken, "quota_test.jpg", AiListingUnitTest.toJpeg(sharp));

        // 1. Disabled feature returns 503 AI_SERVICE_DISABLED immediately
        AiListingProperties disabledProps = new AiListingProperties(
                false, "http://127.0.0.1:20128/v1", "key", "m", "", 10, 20, 2400, 1280, 60, 24, 4, 600, false, 1000
        );
        AiListingDraftService disabledService = new AiListingDraftService(
                db, mediaStorage, discoveryService, qualityAnalyzer, barcodeScanner,
                isbnLookupService, courseMatcher, promptBuilder, visionClient,
                disabledProps, objectMapper, Clock.systemUTC()
        );
        assertThatThrownBy(() -> disabledService.generateDraft(
                sellerId,
                new AiListingDtos.AiDraftRequest(List.of(mediaUrl), "LISTING", null, false)
        ))
                .isInstanceOf(AuthFailure.class)
                .satisfies(ex -> {
                    AuthFailure failure = (AuthFailure) ex;
                    assertThat(failure.status).isEqualTo(503);
                    assertThat(failure.code).isEqualTo("AI_SERVICE_DISABLED");
                });

        // 2. Repeated 503 AI_SERVICE_UNAVAILABLE from gateway MUST NOT consume seller's rate-limit quota
        doThrow(new AuthFailure(503, "AI_SERVICE_UNAVAILABLE", "Trợ lý AI đang tạm bận."))
                .when(visionClient).analyze(any());
        for (int i = 0; i < 5; i++) {
            given()
                    .auth().oauth2(sellerToken)
                    .contentType(ContentType.JSON)
                    .body(Map.of("mediaUrls", List.of(mediaUrl), "forceRefresh", true))
                    .post("/api/v1/listings/ai-draft")
                    .then()
                    .statusCode(503)
                    .body("code", equalTo("AI_SERVICE_UNAVAILABLE"));
        }

        // 3. Once gateway recovers, seller still has all 4 slots (application-test.properties: max=4),
        //    and the 5th uncached request returns 429 RATE_LIMITED with Retry-After header!
        String okJson = """
                {
                  "detectedItemSummary": "Chuột không dây Logitech",
                  "overallConfidence": "HIGH",
                  "isTextbook": false,
                  "suggested": {
                    "itemName": "Chuột không dây Logitech",
                    "title": "Chuột không dây Logitech còn mới",
                    "categoryId": "TB_DIEN_TU",
                    "condition": "Mới 95%, hoạt động tốt.",
                    "description": "Chuột văn phòng ít dùng."
                  },
                  "defects": [],
                  "missingAngles": []
                }
                """;
        doReturn(new VisionGatewayClient.VisionResult("oc/muse-ember-1.1-free", okJson, 800, 200, 900))
                .when(visionClient).analyze(any());

        for (int i = 0; i < 4; i++) {
            given()
                    .auth().oauth2(sellerToken)
                    .contentType(ContentType.JSON)
                    .body(Map.of("mediaUrls", List.of(mediaUrl), "forceRefresh", true))
                    .post("/api/v1/listings/ai-draft")
                    .then()
                    .statusCode(200)
                    .body("cached", equalTo(false));
        }

        String retryAfterHeader = given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(mediaUrl), "forceRefresh", true))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(429)
                .body("code", equalTo("RATE_LIMITED"))
                .header("Retry-After", notNullValue())
                .extract()
                .header("Retry-After");

        assertThat(Long.parseLong(retryAfterHeader)).isGreaterThanOrEqualTo(1L);
    }

    @Test
    void returns404WhenStoredFileMissingOnDiskAndSkipsCorruptUnreadablePhotosFromVision() throws Exception {
        BufferedImage sharp = createSharpTestImage(800, 600);
        String goodUrl = uploadImage(sellerToken, "good.jpg", AiListingUnitTest.toJpeg(sharp));
        String missingDiskUrl = uploadImage(sellerToken, "gone.jpg", AiListingUnitTest.toJpeg(sharp));
        String corruptUrl = uploadImage(sellerToken, "corrupt.jpg", AiListingUnitTest.toJpeg(sharp));

        // 1. Delete underlying file from disk -> 404 MEDIA_NOT_FOUND without calling Vision
        UUID missingId = UUID.fromString(missingDiskUrl.substring(missingDiskUrl.lastIndexOf('/') + 1));
        String missingKey = db.queryForObject("SELECT storage_key FROM media_files WHERE id = ?", String.class, missingId);
        mediaStorage.deleteQuietly(missingKey);

        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(missingDiskUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(404)
                .body("code", equalTo("MEDIA_NOT_FOUND"));

        verify(visionClient, never()).analyze(any());

        // 2. Replace stored bytes with corrupt non-WebP payload to test UNREADABLE handling
        UUID corruptId = UUID.fromString(corruptUrl.substring(corruptUrl.lastIndexOf('/') + 1));
        String corruptKey = db.queryForObject("SELECT storage_key FROM media_files WHERE id = ?", String.class, corruptId);
        mediaStorage.store(corruptKey, new byte[]{(byte) 0xFF, (byte) 0xD8, 0x00, 0x11, 0x22, 0x33});

        // 2a. All-unreadable request fails fast with 400 INVALID_INPUT and NEVER hits Vision API
        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(corruptUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(400)
                .body("code", equalTo("INVALID_INPUT"));

        verify(visionClient, never()).analyze(any());

        // 2b. Mixed request (1 valid + 1 corrupt): only valid photo sent to Vision, corrupt photo gets "bị lỗi" retake prompt
        String validJson = """
                {
                  "detectedItemSummary": "Bàn học gấp gọn",
                  "overallConfidence": "HIGH",
                  "isTextbook": false,
                  "suggested": {
                    "itemName": "Bàn học gấp gọn",
                    "title": "Bàn học gấp gọn sinh viên KTX",
                    "categoryId": "NOI_THAT_TRO",
                    "condition": "Mới 90%, mặt bàn sạch.",
                    "description": "Bàn học gấp gọn dễ cất."
                  },
                  "defects": [],
                  "missingAngles": []
                }
                """;
        doReturn(new VisionGatewayClient.VisionResult("oc/muse-ember-1.1-free", validJson, 700, 180, 1000))
                .when(visionClient).analyze(any());

        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of("mediaUrls", List.of(goodUrl, corruptUrl)))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("photoQuality", hasSize(2))
                .body("photoQuality[0].status", equalTo("GOOD"))
                .body("photoQuality[1].status", equalTo("POOR"))
                .body("photoQuality[1].issues", hasItem("UNREADABLE"))
                .body("missingAngles[0].code", equalTo("RETAKE_QUALITY_2"))
                .body("missingAngles[0].label", equalTo("Chụp lại Ảnh #2 bị lỗi"))
                .body("missingAngles[0].retakePhotoIndex", equalTo(1));

        ArgumentCaptor<VisionGatewayClient.VisionRequest> captor =
                ArgumentCaptor.forClass(VisionGatewayClient.VisionRequest.class);
        verify(visionClient, times(1)).analyze(captor.capture());
        assertThat(captor.getValue().images()).hasSize(1);
        assertThat(captor.getValue().images().getFirst().index()).isEqualTo(0);
    }

    @Test
    void clampsSellerHintTo200CharsEnrichesVisionOcrIsbnAndReconcilesTextbookCategory() throws Exception {
        BufferedImage sharp = createSharpTestImage(800, 600);
        String mediaUrl = uploadImage(sellerToken, "cover_no_barcode.jpg", AiListingUnitTest.toJpeg(sharp));

        // 250-char sellerHint -> must be clamped to 200 chars before entering prompt
        String keptPrefix = "Ghi chú người bán ".repeat(11); // 198 chars
        String overflowTail = "TAIL_SHOULD_BE_CLAMPED_OUT_BEYOND_200_CHARS";
        String longHint = keptPrefix + overflowTail;
        assertThat(longHint.length()).isGreaterThan(220);

        // VLM hallucinates non-textbook categoryId=THIET_BI_DIEN, while reporting valid ISBN via Vision OCR
        String ocrJson = """
                {
                  "detectedItemSummary": "Sách Software Engineering",
                  "overallConfidence": "HIGH",
                  "isTextbook": true,
                  "suggested": {
                    "itemName": "Giáo trình Software Engineering",
                    "title": "Giáo trình Software Engineering 10th Ed",
                    "categoryId": "THIET_BI_DIEN",
                    "condition": "Mới 90%, bìa còn phẳng.",
                    "description": "Sách tiếng Anh chuyên ngành CNPM.",
                    "isbnDetected": "ISBN-13: 978-0-13-394303-0",
                    "courseCode": null,
                    "courseName": null,
                    "author": null
                  },
                  "defects": [],
                  "missingAngles": []
                }
                """;
        doReturn(new VisionGatewayClient.VisionResult("oc/muse-ember-1.1-free", ocrJson, 850, 210, 1100))
                .when(visionClient).analyze(any());

        given()
                .auth().oauth2(sellerToken)
                .contentType(ContentType.JSON)
                .body(Map.of(
                        "mediaUrls", List.of(mediaUrl),
                        "sellerHint", longHint
                ))
                .post("/api/v1/listings/ai-draft")
                .then()
                .statusCode(200)
                .body("isTextbook", equalTo(true))
                .body("suggested.categoryId", equalTo("GT_CNTT")) // reconciled from non-textbook to verified textbook category
                .body("suggested.courseCode", equalTo("SE100"))
                .body("suggested.author", equalTo("Ian Sommerville"))
                .body("barcodes", hasSize(1))
                .body("barcodes[0].source", equalTo("VISION_OCR"))
                .body("barcodes[0].isbn13", equalTo("9780133943030"))
                .body("barcodes[0].matchedCourseCode", equalTo("SE100"));

        ArgumentCaptor<VisionGatewayClient.VisionRequest> captor =
                ArgumentCaptor.forClass(VisionGatewayClient.VisionRequest.class);
        verify(visionClient, times(1)).analyze(captor.capture());
        String sentPrompt = captor.getValue().userPrompt();
        assertThat(sentPrompt).contains(keptPrefix.strip());
        assertThat(sentPrompt).doesNotContain(overflowTail);
    }

    private String uploadImage(String token, String filename, byte[] bytes) {
        return given()
                .auth().oauth2(token)
                .multiPart("files", filename, bytes, "image/jpeg")
                .post("/api/v1/media/images")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("items[0].url");
    }

    private static BufferedImage createSharpTestImage(int width, int height) {
        BufferedImage img = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                boolean white = ((x / 16) + (y / 16)) % 2 == 0;
                img.setRGB(x, y, white ? 0xE8E8E8 : 0x262626);
            }
        }
        return img;
    }
}
