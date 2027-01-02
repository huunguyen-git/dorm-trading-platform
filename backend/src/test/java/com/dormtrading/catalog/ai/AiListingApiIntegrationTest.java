package com.dormtrading.catalog.ai;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import com.dormtrading.iam.auth.OtpDelivery;
import io.restassured.http.ContentType;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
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

    @MockitoBean
    private JavaMailSender mail;

    @MockitoBean
    private VisionGatewayClient visionClient;

    private final ConcurrentMap<String, String> codes = new ConcurrentHashMap<>();
    private static final String PASSWORD = "a quiet river beneath stars";

    private String sellerToken;
    private UUID sellerId;
    private String otherToken;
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

        String s3 = UUID.randomUUID().toString().substring(0, 10);
        String email3 = "ai_pending_" + s3 + "@student.edu.vn";
        pendingToken = registerUser(s3, email3, false);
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
}
