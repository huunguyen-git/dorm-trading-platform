package com.dormtrading.order;

import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.review.reputation.ReputationLedgerService;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.core.RowMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class OrderNegotiationUnitTest {

    private JdbcTemplate db;
    private OrderService orderService;
    private UUID buyerId;
    private UUID sellerId;
    private UUID listingId;

    @BeforeEach
    void setUp() {
        db = mock(JdbcTemplate.class);
        ReputationLedgerService ledger = mock(ReputationLedgerService.class);
        OrderNotificationService notif = mock(OrderNotificationService.class);
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-09T08:00:00Z"), ZoneOffset.UTC);
        orderService = new OrderService(db, fixedClock, ledger, notif);

        buyerId = UUID.randomUUID();
        sellerId = UUID.randomUUID();
        listingId = UUID.randomUUID();

        Map<String, Object> activeMemberRow = Map.of(
                "user_id", buyerId,
                "diem_uy_tin", 100,
                "trang_thai_tai_khoan", "HOAT_DONG",
                "email_verified", true,
                "profile_approved", true,
                "cho_phep_khieu_nai", false
        );
        when(db.queryForList(argThat((String s) -> s != null && s.contains("FROM thanh_viens")), eq(buyerId)))
                .thenReturn(List.of(activeMemberRow));
        when(db.queryForList(argThat((String s) -> s != null && s.contains("FROM thanh_viens")), eq(sellerId)))
                .thenReturn(List.of(Map.of(
                        "trang_thai_tai_khoan", "HOAT_DONG",
                        "email_verified", true,
                        "profile_approved", true
                )));
        when(db.queryForList(argThat((String s) -> s != null && s.contains("SELECT nguoi_dang_id FROM tin_dangs")), eq(UUID.class), eq(listingId)))
                .thenReturn(List.of(sellerId));
        when(db.queryForObject(argThat((String s) -> s != null && s.contains("FROM giao_dichs")), eq(Integer.class), eq(listingId)))
                .thenReturn(0);

        when(db.query(
                argThat((String s) -> s != null && s.contains("FROM tin_dangs") && s.contains("FOR NO KEY UPDATE")),
                any(RowMapper.class),
                eq(listingId)
        )).thenAnswer(inv -> {
            RowMapper<?> mapper = inv.getArgument(1);
            var rs = mock(java.sql.ResultSet.class);
            when(rs.getObject("ma_tin", UUID.class)).thenReturn(listingId);
            when(rs.getObject("nguoi_dang_id", UUID.class)).thenReturn(sellerId);
            when(rs.getString("tieu_de")).thenReturn("Bàn học KTX");
            when(rs.getInt("gia_vnd")).thenReturn(150000);
            when(rs.getString("hinh_thuc")).thenReturn("BAN_LE");
            when(rs.getString("trang_thai")).thenReturn("CONG_KHAI");
            when(rs.getTimestamp("expires_at")).thenReturn(Timestamp.from(Instant.parse("2026-12-29T08:00:00Z")));
            when(rs.getLong("version")).thenReturn(1L);
            return List.of(mapper.mapRow(rs, 0));
        });
    }

    private void mockConversationAgreedPrice(Integer agreedPrice) {
        when(db.query(
                argThat((String s) -> s != null && s.contains("SELECT gia_thoa_thuan") && s.contains("FROM hoi_thoais")),
                any(RowMapper.class),
                eq(listingId),
                eq(buyerId),
                eq(sellerId)
        )).thenReturn(agreedPrice == null ? List.of() : List.of(agreedPrice));
    }

    private void stubAvailableItemAndInsert() throws Exception {
        UUID itemId = UUID.randomUUID();
        when(db.queryForList(argThat((String s) -> s != null && s.contains("SELECT ma_vat FROM tin_dang_do_vat")), eq(UUID.class), eq(listingId)))
                .thenReturn(List.of(itemId));

        doAnswer(inv -> {
            RowCallbackHandler rch = inv.getArgument(1);
            var rs = mock(java.sql.ResultSet.class);
            when(rs.getObject("ma_vat", UUID.class)).thenReturn(itemId);
            when(rs.getObject("user_id", UUID.class)).thenReturn(sellerId);
            when(rs.getString("trang_thai")).thenReturn("KHA_DUNG");
            when(rs.getLong("version")).thenReturn(0L);
            rch.processRow(rs);
            return null;
        }).when(db).query(any(PreparedStatementCreator.class), any(RowCallbackHandler.class));

        when(db.queryForObject(argThat((String s) -> s != null && s.contains("FROM giao_dich_do_vat")), eq(Integer.class), eq(itemId)))
                .thenReturn(0);

        when(db.update(
                argThat((String s) -> s != null && s.contains("INSERT INTO giao_dichs")),
                any(), any(), any(), any(), anyInt(), any(), any(), any(), any(), any()
        )).thenReturn(1);
    }

    @Test
    void rejectsArbitraryPriceWithAgreedPriceMismatchWhenNegotiatedPriceExists() {
        mockConversationAgreedPrice(120000);

        OrderDtos.CreateOrderRequest req = new OrderDtos.CreateOrderRequest(
                listingId, 50000, null, null, null);

        assertThatThrownBy(() -> orderService.createReservationRequest(buyerId, req))
                .isInstanceOf(AuthFailure.class)
                .satisfies(ex -> {
                    AuthFailure af = (AuthFailure) ex;
                    assertThat(af.status).isEqualTo(409);
                    assertThat(af.code).isEqualTo("AGREED_PRICE_MISMATCH");
                    assertThat(af.getMessage()).contains("120.000đ");
                });
    }

    @Test
    void overridesStaleListedPriceWithConversationAgreedPriceAndInsertsNegotiatedPrice() throws Exception {
        mockConversationAgreedPrice(120000);
        stubAvailableItemAndInsert();

        OrderDtos.CreateOrderRequest staleListedPriceReq = new OrderDtos.CreateOrderRequest(
                listingId, 150000, null, "Sảnh A1", "Lấy tối nay");

        assertThatThrownBy(() -> orderService.createReservationRequest(buyerId, staleListedPriceReq))
                .isInstanceOf(AuthFailure.class);

        verify(db).update(
                argThat((String s) -> s != null && s.contains("INSERT INTO giao_dichs")),
                any(UUID.class),
                eq(listingId),
                eq(sellerId),
                eq(buyerId),
                eq(120000),
                any(),
                eq("Sảnh A1"),
                eq("Lấy tối nay"),
                any(Timestamp.class),
                any(Timestamp.class)
        );
    }

    @Test
    void defaultsToConversationAgreedPriceWhenRequestPriceIsOmitted() throws Exception {
        mockConversationAgreedPrice(120000);
        stubAvailableItemAndInsert();

        OrderDtos.CreateOrderRequest omittedPriceReq = new OrderDtos.CreateOrderRequest(
                listingId, null, null, "Cổng KTX", null);

        assertThatThrownBy(() -> orderService.createReservationRequest(buyerId, omittedPriceReq))
                .isInstanceOf(AuthFailure.class);

        verify(db).update(
                argThat((String s) -> s != null && s.contains("INSERT INTO giao_dichs")),
                any(UUID.class),
                eq(listingId),
                eq(sellerId),
                eq(buyerId),
                eq(120000),
                any(),
                eq("Cổng KTX"),
                any(),
                any(Timestamp.class),
                any(Timestamp.class)
        );
    }
}
