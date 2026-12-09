package com.dormtrading.order;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import com.dormtrading.iam.auth.OtpDelivery;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import java.util.LinkedHashMap;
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
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;

class NegotiationToReservationIntegrationTest extends BaseIntegrationTest {

    private static final String PASSWORD = "a quiet river beneath stars";

    @Autowired
    private AuthService auth;

    @Autowired
    private OtpDelivery delivery;

    @Autowired
    private JdbcTemplate db;

    @MockitoBean
    private JavaMailSender mail;

    private final ConcurrentMap<String, String> otpCodes = new ConcurrentHashMap<>();

    private record MemberAccount(UUID id, String email, String studentId, String token) {
    }

    @BeforeEach
    void setup() {
        doAnswer(invocation -> {
            SimpleMailMessage msg = invocation.getArgument(0);
            var matcher = Pattern.compile("[0-9]{6}").matcher(Objects.requireNonNull(msg.getText()));
            if (matcher.find()) {
                otpCodes.put(Objects.requireNonNull(msg.getTo())[0], matcher.group());
            }
            return null;
        }).when(mail).send(any(SimpleMailMessage.class));
    }

    private MemberAccount createActiveMember(String label) {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String studentId = "NR" + suffix;
        String email = "neg_" + suffix + "@student.edu.vn";
        String ip = "10.9." + (Math.abs(suffix.hashCode()) % 250) + ".1";

        auth.register(label + " " + suffix, studentId, email, PASSWORD, ip);
        delivery.deliver();
        String code = otpCodes.get(email);
        var challenge = db.queryForMap(
                "SELECT id FROM auth_challenge WHERE email = ? AND purpose = 'REGISTER' AND NOT used ORDER BY created_at DESC LIMIT 1",
                email
        );
        auth.verify((UUID) challenge.get("id"), email, "REGISTER", code, ip);
        db.update(
                "UPDATE thanh_viens SET profile_approved = TRUE, trang_thai_tai_khoan = 'HOAT_DONG', diem_uy_tin = 100 WHERE email = ?",
                email
        );
        UUID userId = db.queryForObject("SELECT user_id FROM thanh_viens WHERE email = ?", UUID.class, email);
        String token = auth.login(email, PASSWORD, "mobile", ip).token();
        return new MemberAccount(userId, email, studentId, token);
    }

    private UUID createItem(String token, String name) {
        String id = given()
                .auth().oauth2(token)
                .contentType(ContentType.JSON)
                .body(Map.of(
                        "ten", name,
                        "tinhTrang", "Mới 95%",
                        "hinhAnh", List.of("https://cdn.example.edu.vn/neg/" + UUID.randomUUID() + ".jpg")
                ))
                .post("/api/v1/inventory")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("id");
        return UUID.fromString(id);
    }

    private UUID publishListing(String token, String title, int priceVnd, List<UUID> itemIds) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("action", "PUBLISH");
        body.put("title", title);
        body.put("description", "Mô tả đầy đủ cho luồng thương lượng sang giữ chỗ");
        body.put("condition", "Tốt 95%");
        body.put("priceVnd", priceVnd);
        body.put("categoryId", "DO_GIA_DUNG");
        body.put("locationCode", "KTX_KHU_A");
        body.put("locationText", "Sảnh tòa A1");
        body.put("images", List.of("https://cdn.example.edu.vn/neg/listing-" + UUID.randomUUID() + ".jpg"));
        body.put("itemIds", itemIds.stream().map(UUID::toString).toList());

        String id = given()
                .auth().oauth2(token)
                .contentType(ContentType.JSON)
                .body(body)
                .post("/api/v1/listings")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("listing.id");
        return UUID.fromString(id);
    }

    private String agreePriceInChat(MemberAccount buyer, MemberAccount seller, UUID listingId, int offerPriceVnd) {
        String convId = given()
                .auth().oauth2(buyer.token())
                .contentType(ContentType.JSON)
                .body(Map.of("listingId", listingId.toString()))
                .post("/api/v1/conversations")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("id");

        String offerId = given()
                .auth().oauth2(buyer.token())
                .contentType(ContentType.JSON)
                .body(Map.of("offeredPrice", offerPriceVnd, "note", "Chốt giá nhé", "clientMessageId", "offer-" + UUID.randomUUID()))
                .post("/api/v1/conversations/" + convId + "/offers")
                .then()
                .statusCode(201)
                .extract().jsonPath().getString("pendingOfferId");

        given()
                .auth().oauth2(seller.token())
                .contentType(ContentType.JSON)
                .body(Map.of("action", "ACCEPT", "note", "OK chốt"))
                .post("/api/v1/conversations/" + convId + "/offers/" + offerId + "/respond")
                .then()
                .statusCode(200)
                .body("agreedPrice", equalTo(offerPriceVnd));

        return convId;
    }

    @Test
    void fullNegotiationToListingToReservationAndAcceptLifecycle() {
        MemberAccount seller = createActiveMember("Seller");
        MemberAccount buyer = createActiveMember("Buyer");
        MemberAccount otherBuyer = createActiveMember("OtherBuyer");

        UUID item = createItem(seller.token(), "Bàn học gấp gọn");
        UUID listingId = publishListing(seller.token(), "Bàn học gấp KTX", 150000, List.of(item));

        String convId = agreePriceInChat(buyer, seller, listingId, 120000);

        // 1. Conversation detail exposes canReserve=true, activeOrderId=null, thumbnail for buyer; canReserve=false for seller
        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/conversations/" + convId)
                .then()
                .statusCode(200)
                .body("agreedPrice", equalTo(120000))
                .body("canReserve", equalTo(true))
                .body("activeOrderId", nullValue())
                .body("listingThumbnailUrl", notNullValue());

        given()
                .auth().oauth2(seller.token())
                .get("/api/v1/conversations/" + convId)
                .then()
                .statusCode(200)
                .body("agreedPrice", equalTo(120000))
                .body("canReserve", equalTo(false));

        // 2. Listing detail exposes viewer-scoped agreedPriceVnd only to the negotiating buyer (NFR-01)
        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.agreedPriceVnd", equalTo(120000))
                .body("viewer.conversationId", equalTo(convId))
                .body("viewer.pendingOrderId", nullValue())
                .body("viewer.activeOrderId", nullValue());

        given()
                .auth().oauth2(otherBuyer.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.agreedPriceVnd", nullValue())
                .body("viewer.conversationId", nullValue());

        given()
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.agreedPriceVnd", nullValue())
                .body("viewer.conversationId", nullValue());

        given()
                .auth().oauth2(seller.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.agreedPriceVnd", nullValue())
                .body("viewer.conversationId", nullValue());

        // 3. Buyer reserves from listing without specifying agreedPriceVnd -> auto-applies 120000
        String orderId = given()
                .auth().oauth2(buyer.token())
                .contentType(ContentType.JSON)
                .body(Map.of("listingId", listingId.toString()))
                .post("/api/v1/orders")
                .then()
                .statusCode(201)
                .body("status", equalTo("YEU_CAU"))
                .body("agreedPriceVnd", equalTo(120000))
                .extract().jsonPath().getString("id");

        // 4. Both conversation and listing now reflect pending order
        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/conversations/" + convId)
                .then()
                .statusCode(200)
                .body("canReserve", equalTo(false))
                .body("activeOrderId", equalTo(orderId))
                .body("activeOrderStatus", equalTo("YEU_CAU"))
                .body("activeOrderAgreedPrice", equalTo(120000));

        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.pendingOrderId", equalTo(orderId));

        given()
                .auth().oauth2(otherBuyer.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.pendingOrderId", nullValue());

        // 5. Seller accepts order -> GIU_CHO preserves 120000 and updates conversation status
        given()
                .auth().oauth2(seller.token())
                .contentType(ContentType.JSON)
                .body(Map.of("expectedVersion", 0))
                .post("/api/v1/orders/" + orderId + "/accept")
                .then()
                .statusCode(200)
                .body("status", equalTo("GIU_CHO"))
                .body("agreedPriceVnd", equalTo(120000));

        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/conversations/" + convId)
                .then()
                .statusCode(200)
                .body("activeOrderStatus", equalTo("GIU_CHO"))
                .body("canReserve", equalTo(false));
    }

    @Test
    void rejectsTamperedPriceAndAutoFixesStaleListedPriceWhenAgreedPriceExists() {
        MemberAccount seller = createActiveMember("Seller");
        MemberAccount buyer = createActiveMember("Buyer");

        UUID item = createItem(seller.token(), "Đèn bàn học");
        UUID listingId = publishListing(seller.token(), "Đèn LED chống cận", 150000, List.of(item));
        agreePriceInChat(buyer, seller, listingId, 120000);

        // Tampered arbitrary price -> 409 AGREED_PRICE_MISMATCH
        given()
                .auth().oauth2(buyer.token())
                .contentType(ContentType.JSON)
                .body(Map.of("listingId", listingId.toString(), "agreedPriceVnd", 50000))
                .post("/api/v1/orders")
                .then()
                .statusCode(409)
                .body("code", equalTo("AGREED_PRICE_MISMATCH"));

        // Stale client sending original listed price 150000 -> server transparently applies 120000
        Response resp = given()
                .auth().oauth2(buyer.token())
                .contentType(ContentType.JSON)
                .body(Map.of("listingId", listingId.toString(), "agreedPriceVnd", 150000))
                .post("/api/v1/orders")
                .then()
                .statusCode(201)
                .body("agreedPriceVnd", equalTo(120000))
                .extract().response();

        assertThat(resp.jsonPath().getInt("agreedPriceVnd")).isEqualTo(120000);
    }

    @Test
    void invalidatesStaleAgreedPriceWhenSellerLowersListingPriceBelowAgreedPrice() {
        MemberAccount seller = createActiveMember("Seller");
        MemberAccount buyer = createActiveMember("Buyer");

        UUID item = createItem(seller.token(), "Ghế xoay sinh viên");
        UUID listingId = publishListing(seller.token(), "Ghế xoay KTX", 150000, List.of(item));
        String convId = agreePriceInChat(buyer, seller, listingId, 120000);

        // Seller lowers listing price to 100000 via UC-17
        Map<String, Object> detail = given()
                .auth().oauth2(seller.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .extract().as(Map.class);

        Map<String, Object> updateBody = new LinkedHashMap<>();
        updateBody.put("action", "KEEP");
        updateBody.put("title", "Ghế xoay KTX");
        updateBody.put("description", "Mô tả đầy đủ cho luồng thương lượng sang giữ chỗ");
        updateBody.put("condition", "Tốt 95%");
        updateBody.put("priceVnd", 100000);
        updateBody.put("categoryId", "DO_GIA_DUNG");
        updateBody.put("locationCode", "KTX_KHU_A");
        updateBody.put("locationText", "Sảnh tòa A1");
        updateBody.put("images", detail.get("images"));
        updateBody.put("itemIds", List.of(item.toString()));
        updateBody.put("version", ((Number) detail.get("version")).longValue());

        given()
                .auth().oauth2(seller.token())
                .contentType(ContentType.JSON)
                .body(updateBody)
                .put("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200);

        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/listings/" + listingId)
                .then()
                .statusCode(200)
                .body("viewer.agreedPriceVnd", nullValue());

        given()
                .auth().oauth2(buyer.token())
                .get("/api/v1/conversations/" + convId)
                .then()
                .statusCode(200)
                .body("agreedPrice", nullValue());

        given()
                .auth().oauth2(buyer.token())
                .contentType(ContentType.JSON)
                .body(Map.of("listingId", listingId.toString()))
                .post("/api/v1/orders")
                .then()
                .statusCode(201)
                .body("agreedPriceVnd", equalTo(100000));
    }
}
