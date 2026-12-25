package com.dormtrading.order;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@DisplayName("Tích hợp API P3-03: GET /api/v1/admin/transactions (phân trang, lọc, tìm kiếm, phân quyền)")
class AdminTransactionApiTest extends BaseIntegrationTest {

    private static final String PASSWORD = "a quiet river beneath stars";

    @Autowired
    private JdbcTemplate db;

    @Autowired
    private AuthService auth;

    @Autowired
    private PasswordEncoder encoder;

    private final List<UUID> transactions = new ArrayList<>();
    private final List<UUID> listings = new ArrayList<>();
    private final List<UUID> users = new ArrayList<>();

    private String modToken;
    private String seniorToken;
    private String memberToken;
    private String searchKey;
    private UUID buyerId;
    private UUID sellerId;

    @BeforeEach
    void setUp() {
        String hash = encoder.encode(PASSWORD);
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        searchKey = "ADMINTX" + suffix;

        UUID modId = createUser("mod.p303." + suffix + "@gm.uit.edu.vn", "2362" + suffix.substring(0, 4), "Kiểm duyệt viên P303", hash);
        UUID seniorId = createUser("senior.p303." + suffix + "@gm.uit.edu.vn", "2363" + suffix.substring(0, 4), "Quản trị cấp cao P303", hash);
        UUID memberId = createUser("member.p303." + suffix + "@gm.uit.edu.vn", "2364" + suffix.substring(0, 4), "Thành viên P303", hash);
        sellerId = createUser("seller.p303." + suffix + "@gm.uit.edu.vn", "2365" + suffix.substring(0, 4), "Người bán " + searchKey, hash);
        buyerId = createUser("buyer.p303." + suffix + "@gm.uit.edu.vn", "2366" + suffix.substring(0, 4), "Người mua " + searchKey, hash);

        grantRole(modId, "KIEM_DUYET_VIEN");
        grantRole(seniorId, "QUAN_TRI_VIEN_CAP_CAO");

        modToken = login("mod.p303." + suffix + "@gm.uit.edu.vn", modId, "admin-web");
        seniorToken = login("senior.p303." + suffix + "@gm.uit.edu.vn", seniorId, "admin-web");
        // Thành viên thường phải login client mobile vì admin-web chặn ADMIN_REQUIRED
        memberToken = login("member.p303." + suffix + "@gm.uit.edu.vn", memberId, "mobile");

        // 3 giao dịch cùng từ khóa tìm kiếm, trạng thái khác nhau
        seedDeal(searchKey + " Giáo trình giải tích", 50000, "DANG_GIAO");
        seedDeal(searchKey + " Giáo trình OOP", 80000, "HOAN_TAT");
        seedDeal(searchKey + " Tặng đề cương", 0, "HUY");
    }

    @AfterEach
    void tearDown() {
        for (UUID tx : transactions) db.update("DELETE FROM giao_dichs WHERE ma_giao_dich = ?", tx);
        for (UUID lst : listings) db.update("DELETE FROM tin_dangs WHERE ma_tin = ?", lst);
        for (UUID u : users) {
            db.update("DELETE FROM lich_su_diem_uy_tin WHERE user_id = ?", u);
            db.update("DELETE FROM auth_refresh WHERE session_id IN (SELECT id FROM auth_session WHERE user_id = ?)", u);
            db.update("DELETE FROM auth_session WHERE user_id = ?", u);
            db.update("DELETE FROM auth_login_guard WHERE email = (SELECT email FROM thanh_viens WHERE user_id = ?)", u);
            db.update("DELETE FROM vai_tro_quan_tri WHERE user_id = ?", u);
            db.update("DELETE FROM thanh_viens WHERE user_id = ?", u);
        }
    }

    @Test
    @DisplayName("Phân quyền: khách 401, thành viên 403, kiểm duyệt viên & quản trị cấp cao 200; header no-store")
    void enforcesAdminRoleAndNoStoreHeader() {
        given().when().get("/api/v1/admin/transactions").then().statusCode(401);

        given().auth().oauth2(memberToken)
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(403);

        given().auth().oauth2(modToken)
                .queryParam("q", searchKey)
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .header("Cache-Control", containsString("no-store"))
                .body("items", hasSize(3))
                .body("items.listingTitle", everyItem(containsString(searchKey)))
                .body("counts.all", equalTo(3))
                .body("counts.dangGiao", equalTo(1))
                .body("counts.hoanTat", equalTo(1))
                .body("counts.huy", equalTo(1));

        given().auth().oauth2(seniorToken)
                .queryParam("q", searchKey)
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .body("totalElements", equalTo(3));
    }

    @Test
    @DisplayName("Lọc trạng thái, tìm kiếm, phân trang và trạng thái không hợp lệ")
    void filtersSearchesAndPaginates() {
        given().auth().oauth2(modToken)
                .queryParam("q", searchKey)
                .queryParam("status", "HOAN_TAT")
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .body("items", hasSize(1))
                .body("items[0].listingTitle", containsString("OOP"))
                .body("items[0].status", equalTo("HOAN_TAT"))
                .body("items[0].agreedPriceVnd", equalTo(80000))
                .body("items[0].buyerName", containsString(searchKey))
                .body("items[0].sellerName", containsString(searchKey))
                .body("counts.all", equalTo(1));

        given().auth().oauth2(modToken)
                .queryParam("q", searchKey + " Giáo trình OOP")
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .body("items", hasSize(1))
                .body("items[0].listingTitle", containsString("OOP"));

        // Phân trang: size=2 -> trang 0 có 2, trang 1 có 1, totalPages=2
        given().auth().oauth2(modToken)
                .queryParam("q", searchKey)
                .queryParam("page", 0)
                .queryParam("size", 2)
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .body("items", hasSize(2))
                .body("totalElements", equalTo(3))
                .body("totalPages", equalTo(2))
                .body("page", equalTo(0))
                .body("size", equalTo(2));

        given().auth().oauth2(modToken)
                .queryParam("q", searchKey)
                .queryParam("page", 1)
                .queryParam("size", 2)
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .body("items", hasSize(1))
                .body("page", equalTo(1));

        given().auth().oauth2(modToken)
                .queryParam("status", "KHONG_HOP_LE")
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(400)
                .body("code", equalTo("INVALID_INPUT"));

        // Bộ lọc toàn cục (không q) chứa các giao dịch vừa seed
        given().auth().oauth2(modToken)
                .queryParam("size", 100)
                .when().get("/api/v1/admin/transactions")
                .then().statusCode(200)
                .body("items.id", hasItem(transactions.getFirst().toString()))
                .body("items.id", not(hasSize(0)))
                .body("counts.all", greaterThanOrEqualTo(3));
    }

    private UUID createUser(String email, String mssv, String name, String hash) {
        UUID id = UUID.randomUUID();
        users.add(id);
        db.update("INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv, diem_uy_tin, " +
                        "trang_thai_tai_khoan, email_verified, profile_approved) " +
                        "VALUES (?, ?, ?, ?, ?, 100, 'HOAT_DONG', TRUE, TRUE)",
                id, email, hash, name, mssv);
        return id;
    }

    private void grantRole(UUID userId, String role) {
        db.update("INSERT INTO vai_tro_quan_tri(user_id, loai_vai_tro, bat_dau) VALUES (?, ?, ?)",
                userId, role, Timestamp.from(Instant.now().minusSeconds(60)));
    }

    private String login(String email, UUID id, String client) {
        return auth.login(email, PASSWORD, client, id.toString()).token();
    }

    private UUID seedDeal(String listingTitle, int priceVnd, String status) {
        UUID listingId = UUID.randomUUID();
        listings.add(listingId);
        db.update("INSERT INTO tin_dangs(ma_tin, nguoi_dang_id, ma_danh_muc, ma_khu_vuc, tieu_de, mo_ta, " +
                        "gia_vnd, hinh_thuc, tinh_trang, trang_thai, published_at, expires_at) " +
                        "VALUES (?, ?, 'GIAO_TRINH', 'KTX_KHU_A', ?, 'Mô tả test', ?, ?, 'CON_MOI', 'GIU_CHO', ?, ?)",
                listingId, sellerId, listingTitle, priceVnd,
                priceVnd == 0 ? "CHO_TANG" : "BAN_LE",
                Timestamp.from(Instant.now()),
                Timestamp.from(Instant.now().plusSeconds(86400)));

        UUID txId = UUID.randomUUID();
        transactions.add(txId);
        db.update("INSERT INTO giao_dichs(ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan, " +
                        "trang_thai, thoi_diem_tao, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)",
                txId, listingId, sellerId, buyerId, priceVnd, status,
                Timestamp.from(Instant.now()), Timestamp.from(Instant.now()));
        return txId;
    }
}
