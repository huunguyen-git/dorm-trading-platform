package com.dormtrading.order;

import com.dormtrading.review.reputation.ReputationLedgerService;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.jwt.Jwt;

class HandoverOtpAndPushUnitTest {

    private static final String TEST_SECRET = Base64.getEncoder()
            .encodeToString("0123456789abcdef0123456789abcdef".getBytes(StandardCharsets.UTF_8));

    @Test
    void expoPushSenderValidatesTokensAndAttachesOptionalBearerHeader() throws Exception {
        assertThat(ExpoPushSender.isValidExpoToken("ExponentPushToken[abc-123]")).isTrue();
        assertThat(ExpoPushSender.isValidExpoToken("ExpoPushToken[xyz_999]")).isTrue();
        assertThat(ExpoPushSender.isValidExpoToken("invalid-token")).isFalse();
        assertThat(ExpoPushSender.isValidExpoToken(null)).isFalse();

        JdbcTemplate db = mock(JdbcTemplate.class);
        ObjectMapper json = new ObjectMapper();
        Clock clock = Clock.fixed(Instant.parse("2026-12-17T08:00:00Z"), ZoneOffset.UTC);
        HttpClient http = mock(HttpClient.class);

        UUID eventId = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        UUID deviceId = UUID.randomUUID();
        UUID lease = UUID.randomUUID();

        when(db.query(
                argThat((String s) -> s != null && s.contains("UPDATE push_outbox")),
                any(RowMapper.class),
                any(), any(), any(), any()
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject("event_id", UUID.class)).thenReturn(eventId);
            when(rs.getObject("session_id", UUID.class)).thenReturn(sessionId);
            when(rs.getString("channel")).thenReturn("orders");
            when(rs.getString("route")).thenReturn("{\"type\":\"DELIVERY_REPORTED\"}");
            when(rs.getInt("send_attempts")).thenReturn(0);
            when(rs.getString("ticket_id")).thenReturn(null);
            when(rs.getObject("ticket_device_id", UUID.class)).thenReturn(null);
            when(rs.getTimestamp("ticketed_at")).thenReturn(null);
            return List.of(mapper.mapRow(rs, 0));
        });

        when(db.query(
                argThat((String s) -> s != null && s.contains("FROM thiet_bi_thong_bao")),
                any(RowMapper.class),
                eq(sessionId),
                any(Timestamp.class)
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject(1, UUID.class)).thenReturn(deviceId);
            when(rs.getString(2)).thenReturn("ExponentPushToken[valid-device]");
            return List.of(mapper.mapRow(rs, 0));
        });

        @SuppressWarnings("unchecked")
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"data\":{\"status\":\"ok\",\"id\":\"ticket-1\"}}");
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);

        ExpoPushSender sender = new ExpoPushSender(db, json, clock, true, "expo-secret-token", http);
        sender.processDue();

        verify(http).send(
                argThat(req -> "Bearer expo-secret-token".equals(req.headers().firstValue("Authorization").orElse(null))),
                any()
        );
    }

    @Test
    void badgeSummaryBackwardCompatAndOtpRedaction() {
        OrderDtos.BadgeSummaryDto legacyBadge = new OrderDtos.BadgeSummaryDto(3L, 2L, 1L, 1L, 0L);
        assertThat(legacyBadge.unreadNotifications()).isEqualTo(3L);
        assertThat(legacyBadge.latestNotification()).isNull();
        assertThat(legacyBadge.latestUnreadMessage()).isNull();

        TransactionDtos.HandoverOtpDto otpDto = new TransactionDtos.HandoverOtpDto(
                UUID.randomUUID(), "ACTIVE", Instant.now(), Instant.now().plusSeconds(600),
                600L, 600, 0, 0, 5, 5, "482915"
        );
        assertThat(otpDto.toString()).doesNotContain("482915").contains("[redacted]");
    }

    @Test
    void orderDetailExposesInAppOtpOnlyToSellerWhenActiveAndNeverToBuyer() throws Exception {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-17T08:00:00Z"), ZoneOffset.UTC);
        HandoverOtpCrypto crypto = new HandoverOtpCrypto(new SecureRandom(), TEST_SECRET);
        JdbcTemplate db = mock(JdbcTemplate.class);
        OrderService service = new OrderService(
                db, fixedClock, mock(ReputationLedgerService.class), mock(OrderNotificationService.class), crypto, 600
        );

        UUID sellerId = UUID.randomUUID();
        UUID buyerId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        UUID listingId = UUID.randomUUID();
        UUID otpId = UUID.randomUUID();
        String ciphertext = crypto.encryptCode(otpId, orderId, "739204");

        stubActiveMember(db, sellerId);
        stubActiveMember(db, buyerId);
        stubOrderDetailRow(db, orderId, listingId, sellerId, buyerId);
        stubOtpRow(
                db,
                orderId,
                otpId,
                ciphertext,
                Instant.parse("2026-12-17T07:55:00Z"),
                Instant.parse("2026-12-17T08:05:00Z"),
                0,
                5,
                false,
                false,
                null
        );

        OrderDtos.OrderDetailDto sellerView = service.getOrderDetail(sellerId, orderId);
        assertThat(sellerView.serverNow()).isEqualTo(Instant.parse("2026-12-17T08:00:00Z"));
        assertThat(sellerView.handoverOtp()).isNotNull();
        assertThat(sellerView.handoverOtp().status()).isEqualTo("ACTIVE");
        assertThat(sellerView.handoverOtp().remainingSeconds()).isEqualTo(300L);
        assertThat(sellerView.handoverOtp().inAppCode()).isEqualTo("739204");

        OrderDtos.OrderDetailDto buyerView = service.getOrderDetail(buyerId, orderId);
        assertThat(buyerView.serverNow()).isEqualTo(Instant.parse("2026-12-17T08:00:00Z"));
        assertThat(buyerView.handoverOtp()).isNotNull();
        assertThat(buyerView.handoverOtp().status()).isEqualTo("ACTIVE");
        assertThat(buyerView.handoverOtp().inAppCode()).isNull();

        OrderController controller = new OrderController(service);
        Jwt sellerJwt = Jwt.withTokenValue("tok")
                .header("alg", "HS256")
                .subject(sellerId.toString())
                .build();
        ResponseEntity<OrderDtos.OrderDetailDto> controllerResp = controller.getOrderDetail(sellerJwt, orderId);
        assertThat(controllerResp.getStatusCode().value()).isEqualTo(200);
        assertThat(controllerResp.getHeaders().getCacheControl()).contains("private").contains("no-store");
        assertThat(controllerResp.getHeaders().getPragma()).isEqualTo("no-cache");
        assertThat(controllerResp.getHeaders().getVary()).contains(HttpHeaders.AUTHORIZATION);
        assertThat(controllerResp.getBody()).isNotNull();
        assertThat(controllerResp.getBody().handoverOtp().inAppCode()).isEqualTo("739204");
    }

    @Test
    void orderDetailRedactsInAppOtpForLockedSellerAndExpiredOrExhaustedOtp() throws Exception {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-17T08:00:00Z"), ZoneOffset.UTC);
        HandoverOtpCrypto crypto = new HandoverOtpCrypto(new SecureRandom(), TEST_SECRET);
        JdbcTemplate db = mock(JdbcTemplate.class);
        OrderService service = new OrderService(
                db, fixedClock, mock(ReputationLedgerService.class), mock(OrderNotificationService.class), crypto, 600
        );

        UUID sellerId = UUID.randomUUID();
        UUID buyerId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        UUID listingId = UUID.randomUUID();
        UUID otpId = UUID.randomUUID();
        String ciphertext = crypto.encryptCode(otpId, orderId, "581294");

        stubOrderDetailRow(db, orderId, listingId, sellerId, buyerId);

        // 1. Locked Seller (BI_KHOA with future temp lock) + ACTIVE OTP -> still cannot view inAppCode
        Map<String, Object> lockedSellerRow = new HashMap<>();
        lockedSellerRow.put("user_id", sellerId);
        lockedSellerRow.put("diem_uy_tin", 65);
        lockedSellerRow.put("trang_thai_tai_khoan", "BI_KHOA");
        lockedSellerRow.put("email_verified", true);
        lockedSellerRow.put("profile_approved", true);
        lockedSellerRow.put("loai_han_che", "KHOA_TAM_THOI");
        lockedSellerRow.put("khoa_den_ngay", Timestamp.from(Instant.parse("2026-12-25T08:00:00Z")));
        when(db.queryForList(argThat((String s) -> s != null && s.contains("FROM thanh_viens")), eq(sellerId)))
                .thenReturn(List.of(lockedSellerRow));
        stubOtpRow(
                db,
                orderId,
                otpId,
                ciphertext,
                Instant.parse("2026-12-17T07:55:00Z"),
                Instant.parse("2026-12-17T08:05:00Z"),
                0,
                5,
                false,
                false,
                null
        );

        OrderDtos.OrderDetailDto lockedSellerView = service.getOrderDetail(sellerId, orderId);
        assertThat(lockedSellerView.handoverOtp()).isNotNull();
        assertThat(lockedSellerView.handoverOtp().status()).isEqualTo("ACTIVE");
        assertThat(lockedSellerView.handoverOtp().inAppCode()).isNull();

        // Restore active seller for remaining checks
        stubActiveMember(db, sellerId);

        // 2. Active Seller + EXPIRED OTP (expiresAt in the past relative to fixedClock)
        stubOtpRow(
                db,
                orderId,
                otpId,
                ciphertext,
                Instant.parse("2026-12-17T07:40:00Z"),
                Instant.parse("2026-12-17T07:50:00Z"),
                0,
                5,
                false,
                false,
                null
        );
        OrderDtos.OrderDetailDto expiredView = service.getOrderDetail(sellerId, orderId);
        assertThat(expiredView.handoverOtp()).isNotNull();
        assertThat(expiredView.handoverOtp().status()).isEqualTo("EXPIRED");
        assertThat(expiredView.handoverOtp().remainingSeconds()).isZero();
        assertThat(expiredView.handoverOtp().inAppCode()).isNull();

        // 3. Active Seller + EXHAUSTED OTP (5/5 failed attempts)
        stubOtpRow(
                db,
                orderId,
                otpId,
                ciphertext,
                Instant.parse("2026-12-17T07:55:00Z"),
                Instant.parse("2026-12-17T08:05:00Z"),
                5,
                5,
                false,
                true,
                "VUOT_SO_LAN_SAI"
        );
        OrderDtos.OrderDetailDto exhaustedView = service.getOrderDetail(sellerId, orderId);
        assertThat(exhaustedView.handoverOtp()).isNotNull();
        assertThat(exhaustedView.handoverOtp().status()).isEqualTo("EXHAUSTED");
        assertThat(exhaustedView.handoverOtp().remainingAttempts()).isZero();
        assertThat(exhaustedView.handoverOtp().inAppCode()).isNull();
    }

    @Test
    @SuppressWarnings("unchecked")
    void badgeSummaryReturnsZeroPiiLatestNotificationAndUnreadMessageFromDb() throws Exception {
        JdbcTemplate db = mock(JdbcTemplate.class);
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-17T08:00:00Z"), ZoneOffset.UTC);
        OrderNotificationService notificationService = new OrderNotificationService(db, fixedClock);
        UUID userId = UUID.randomUUID();
        UUID notifId = UUID.randomUUID();
        UUID listingId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        UUID msgId = UUID.randomUUID();
        UUID convId = UUID.randomUUID();
        Instant notifAt = Instant.parse("2026-12-17T07:58:00Z");
        Instant msgAt = Instant.parse("2026-12-17T07:59:00Z");

        when(db.queryForObject(
                argThat((String s) -> s != null && s.contains("FROM thong_baos")),
                eq(Long.class),
                eq(userId)
        )).thenReturn(2L);
        when(db.queryForObject(
                argThat((String s) -> s != null && s.contains("FROM tin_nhans")),
                eq(Long.class),
                eq(userId), eq(userId), eq(userId), eq(userId)
        )).thenReturn(3L);
        when(db.queryForObject(
                argThat((String s) -> s != null && s.contains("lich_hen_giao_dichs")),
                eq(Long.class),
                eq(userId), eq(userId), eq(userId), eq(userId)
        )).thenReturn(1L);
        when(db.queryForObject(
                argThat((String s) -> s != null && s.contains("yeu_cau_huy_giao_dichs")),
                eq(Long.class),
                eq(userId), eq(userId), any(Timestamp.class), eq(userId), eq(userId), eq(userId)
        )).thenReturn(2L);
        when(db.queryForObject(
                argThat((String s) -> s != null && s.contains("nguoi_ban_id = ? AND trang_thai = 'YEU_CAU'")),
                eq(Long.class),
                eq(userId)
        )).thenReturn(1L);

        when(db.query(
                argThat((String s) -> s != null && s.contains("FROM thong_baos")),
                any(RowMapper.class),
                eq(userId)
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject("id", UUID.class)).thenReturn(notifId);
            when(rs.getString("loai")).thenReturn("DELIVERY_REPORTED");
            when(rs.getString("tieu_de")).thenReturn("Người bán đã giao hàng");
            when(rs.getString("noi_dung")).thenReturn("Kiểm tra đồ trước khi xác nhận.");
            when(rs.getObject("ma_tin", UUID.class)).thenReturn(listingId);
            when(rs.getObject("ma_giao_dich", UUID.class)).thenReturn(orderId);
            when(rs.getTimestamp("created_at")).thenReturn(Timestamp.from(notifAt));
            return List.of(mapper.mapRow(rs, 0));
        });

        ArgumentCaptor<String> msgSqlCaptor = ArgumentCaptor.forClass(String.class);
        when(db.query(
                msgSqlCaptor.capture(),
                any(RowMapper.class),
                eq(userId), eq(userId), eq(userId), eq(userId)
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject("ma_tin_nhan", UUID.class)).thenReturn(msgId);
            when(rs.getObject("ma_hoi_thoai", UUID.class)).thenReturn(convId);
            when(rs.getObject("ma_tin", UUID.class)).thenReturn(listingId);
            when(rs.getTimestamp("thoi_diem_gui")).thenReturn(Timestamp.from(msgAt));
            return List.of(mapper.mapRow(rs, 0));
        });

        OrderDtos.BadgeSummaryDto summary = notificationService.getBadgeSummary(userId);
        assertThat(summary.unreadNotifications()).isEqualTo(2L);
        assertThat(summary.unreadMessages()).isEqualTo(3L);
        assertThat(summary.pendingOrdersCount()).isEqualTo(1L);
        assertThat(summary.pendingTransactionsCount()).isEqualTo(2L);
        assertThat(summary.pendingSellerRequestsCount()).isEqualTo(1L);

        assertThat(summary.latestNotification()).isNotNull();
        assertThat(summary.latestNotification().id()).isEqualTo(notifId);
        assertThat(summary.latestNotification().type()).isEqualTo("DELIVERY_REPORTED");
        assertThat(summary.latestNotification().orderId()).isEqualTo(orderId);

        assertThat(summary.latestUnreadMessage()).isNotNull();
        assertThat(summary.latestUnreadMessage().id()).isEqualTo(msgId);
        assertThat(summary.latestUnreadMessage().conversationId()).isEqualTo(convId);
        assertThat(summary.latestUnreadMessage().listingId()).isEqualTo(listingId);
        assertThat(summary.latestUnreadMessage().createdAt()).isEqualTo(msgAt);

        // Zero-PII check: latestUnreadMessage query never reads raw message body (noi_dung)
        assertThat(msgSqlCaptor.getValue()).contains("FROM tin_nhans").doesNotContain("noi_dung");

        // Zero unread counts skip detail hint queries and return null hints
        JdbcTemplate emptyDb = mock(JdbcTemplate.class);
        when(emptyDb.queryForObject(any(String.class), eq(Long.class), eq(userId))).thenReturn(0L);
        when(emptyDb.queryForObject(any(String.class), eq(Long.class), eq(userId), eq(userId), eq(userId), eq(userId)))
                .thenReturn(0L);
        when(emptyDb.queryForObject(
                any(String.class),
                eq(Long.class),
                eq(userId), eq(userId), any(Timestamp.class), eq(userId), eq(userId), eq(userId)
        )).thenReturn(0L);

        OrderDtos.BadgeSummaryDto emptySummary =
                new OrderNotificationService(emptyDb, fixedClock).getBadgeSummary(userId);
        assertThat(emptySummary.latestNotification()).isNull();
        assertThat(emptySummary.latestUnreadMessage()).isNull();
        verify(emptyDb, never()).query(any(String.class), any(RowMapper.class), any(Object[].class));
    }

    private static void stubActiveMember(JdbcTemplate db, UUID memberId) {
        Map<String, Object> activeMemberRow = Map.of(
                "user_id", memberId,
                "diem_uy_tin", 100,
                "trang_thai_tai_khoan", "HOAT_DONG",
                "email_verified", true,
                "profile_approved", true,
                "cho_phep_khieu_nai", false
        );
        when(db.queryForList(argThat((String s) -> s != null && s.contains("FROM thanh_viens")), eq(memberId)))
                .thenReturn(List.of(activeMemberRow));
    }

    @SuppressWarnings("unchecked")
    private static void stubOrderDetailRow(
            JdbcTemplate db,
            UUID orderId,
            UUID listingId,
            UUID sellerId,
            UUID buyerId
    ) throws Exception {
        when(db.query(
                argThat((String s) -> s != null && s.contains("FROM giao_dichs g")),
                any(RowMapper.class),
                eq(orderId)
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject("ma_giao_dich", UUID.class)).thenReturn(orderId);
            when(rs.getObject("ma_tin", UUID.class)).thenReturn(listingId);
            when(rs.getString("tieu_de")).thenReturn("Đèn học KTX");
            when(rs.getInt("gia_vnd")).thenReturn(80000);
            when(rs.getString("hinh_thuc")).thenReturn("BAN_LE");
            when(rs.getString("listing_status")).thenReturn("GIU_CHO");
            when(rs.getArray("hinh_anh")).thenReturn(null);
            when(rs.getString("location_name")).thenReturn("KTX Khu A");
            when(rs.getObject("nguoi_ban_id", UUID.class)).thenReturn(sellerId);
            when(rs.getString("seller_name")).thenReturn("Người bán");
            when(rs.getInt("seller_score")).thenReturn(110);
            when(rs.getTimestamp("seller_avatar_updated_at")).thenReturn(null);
            when(rs.getObject("nguoi_mua_id", UUID.class)).thenReturn(buyerId);
            when(rs.getString("buyer_name")).thenReturn("Người mua");
            when(rs.getInt("buyer_score")).thenReturn(100);
            when(rs.getTimestamp("buyer_avatar_updated_at")).thenReturn(null);
            when(rs.getInt("gia_thoa_thuan")).thenReturn(80000);
            when(rs.getString("trang_thai")).thenReturn("CHO_XAC_NHAN");
            when(rs.getString("ghi_chu")).thenReturn(null);
            when(rs.getBoolean("lich_hen_da_xac_nhan")).thenReturn(true);
            when(rs.getTimestamp("thoi_gian_hen")).thenReturn(Timestamp.from(Instant.parse("2026-12-17T10:00:00Z")));
            when(rs.getString("dia_diem_hen")).thenReturn("Sảnh A1");
            when(rs.getTimestamp("thoi_diem_tao")).thenReturn(Timestamp.from(Instant.parse("2026-12-17T07:00:00Z")));
            when(rs.getTimestamp("thoi_diem_bao_giao")).thenReturn(Timestamp.from(Instant.parse("2026-12-17T07:55:00Z")));
            when(rs.getTimestamp("updated_at")).thenReturn(Timestamp.from(Instant.parse("2026-12-17T07:55:00Z")));
            when(rs.getLong("version")).thenReturn(4L);
            return List.of(mapper.mapRow(rs, 0));
        });
    }

    @SuppressWarnings("unchecked")
    private static void stubOtpRow(
            JdbcTemplate db,
            UUID orderId,
            UUID otpId,
            String ciphertext,
            Instant issuedAt,
            Instant expiresAt,
            int attemptsUsed,
            int maxAttempts,
            boolean used,
            boolean invalidated,
            String invalidationReason
    ) throws Exception {
        when(db.query(
                argThat((String s) -> s != null && s.contains("FROM ma_xac_nhan_otp")),
                any(RowMapper.class),
                eq(orderId)
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getObject("id", UUID.class)).thenReturn(otpId);
            when(rs.getString("otp_ciphertext")).thenReturn(ciphertext);
            when(rs.getTimestamp("thoi_diem_phat")).thenReturn(Timestamp.from(issuedAt));
            when(rs.getTimestamp("thoi_diem_het_han")).thenReturn(Timestamp.from(expiresAt));
            when(rs.getInt("so_lan_thu_sai")).thenReturn(attemptsUsed);
            when(rs.getInt("so_lan_thu_toi_da")).thenReturn(maxAttempts);
            when(rs.getBoolean("da_dung")).thenReturn(used);
            when(rs.getBoolean("bi_vo_hieu")).thenReturn(invalidated);
            when(rs.getString("ly_do_vo_hieu")).thenReturn(invalidationReason);
            return List.of(mapper.mapRow(rs, 0));
        });
        when(db.queryForObject(
                argThat((String s) -> s != null && s.contains("COUNT(*) FROM ma_xac_nhan_otp")),
                eq(Integer.class),
                eq(orderId)
        )).thenReturn(1);
    }
}
