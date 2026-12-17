package com.dormtrading.order;

import com.dormtrading.catalog.ListingDtos;
import com.dormtrading.catalog.ListingLifecycleHelper;
import com.dormtrading.catalog.ListingValidation;
import com.dormtrading.iam.auth.AccountRestrictedFailure;
import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.iam.profile.AvatarUrlHelper;
import com.dormtrading.review.ReviewDtos;
import com.dormtrading.review.ReviewPolicy;
import com.dormtrading.review.reputation.ReputationLedgerService;
import java.sql.Array;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * P2-04 & P2-05 Order Reservation, Scheduling & Start-Delivery Service
 * (UC-22, UC-23, UC-24, UC-25, UC-26; FR-04, FR-07, FR-08, FR-09, FR-12, NFR-01, NFR-02, NFR-03).
 *
 * <p>Uses plain {@code @Transactional} (full rollback on {@link AuthFailure}) and enforces strict
 * global lock ordering compatible with {@code ListingService} and {@code InventoryService} using
 * PostgreSQL {@code FOR NO KEY UPDATE} / {@code FOR KEY SHARE} row locks (preventing AB-BA deadlocks
 * with FK {@code FOR KEY SHARE} locks acquired by {@code INSERT INTO giao_dichs/thong_baos}):
 * (1) {@code thanh_viens (canonical UUID ASC)} -> (2) {@code tin_dangs (listingId)}
 * -> (3) {@code giao_dichs (orderId)} -> (4) {@code do_vats (ORDER BY ma_vat ASC)}.
 */
@Service
@Transactional
public class OrderService {

    private static final int MAX_LOCATION_LENGTH = 255;
    private static final int MAX_NOTE_LENGTH = 1000;
    private static final int MAX_SCHEDULE_NOTE_LENGTH = 500;
    private static final int MAX_REASON_LENGTH = 1000;

    private static final Set<String> PRE_DELIVERY_RESERVED_STATUSES = Set.of(
            OrderDtos.OrderStatus.GIU_CHO.name(),
            OrderDtos.OrderStatus.DANG_GIAO.name()
    );

    private static final Set<String> POST_DELIVERY_PENDING_STATUSES = Set.of(
            OrderDtos.OrderStatus.CHO_XAC_NHAN.name(),
            OrderDtos.OrderStatus.CHO_XU_LY.name()
    );

    private final JdbcTemplate db;
    private final Clock clock;
    private final ReputationLedgerService reputationLedger;
    private final OrderNotificationService notificationService;
    private final HandoverOtpCrypto otpCrypto;
    private final int otpTtlSeconds;

    @Autowired
    public OrderService(
            JdbcTemplate db,
            Clock clock,
            ReputationLedgerService reputationLedger,
            OrderNotificationService notificationService,
            HandoverOtpCrypto otpCrypto,
            @Value("${app.order.otp-ttl-seconds:600}") int otpTtlSeconds
    ) {
        this.db = db;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.reputationLedger = reputationLedger;
        this.notificationService = notificationService;
        this.otpCrypto = otpCrypto;
        this.otpTtlSeconds = otpTtlSeconds > 0 ? otpTtlSeconds : TransactionHandoverService.DEFAULT_OTP_TTL_SECONDS;
    }

    public OrderService(
            JdbcTemplate db,
            Clock clock,
            ReputationLedgerService reputationLedger,
            OrderNotificationService notificationService
    ) {
        this(
                db,
                clock,
                reputationLedger,
                notificationService,
                null,
                TransactionHandoverService.DEFAULT_OTP_TTL_SECONDS
        );
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    private record LockedListing(
            UUID id,
            UUID sellerId,
            String title,
            int priceVnd,
            String listingType,
            String status,
            Instant expiresAt,
            long version
    ) {
    }

    private record LockedOrder(
            UUID id,
            UUID listingId,
            UUID sellerId,
            UUID buyerId,
            int agreedPriceVnd,
            String status,
            String note,
            boolean scheduleConfirmed,
            Instant meetingTime,
            String meetingLocation,
            Instant proposedMeetingTime,
            String proposedMeetingLocation,
            UUID cancelledById,
            String cancelReason,
            Instant createdAt,
            Instant reservedAt,
            Instant deliveryStartedAt,
            Instant reportedDeliveredAt,
            Instant completedAt,
            Instant cancelledAt,
            Instant updatedAt,
            long version
    ) {
    }

    private record LockedItem(
            UUID id,
            UUID ownerId,
            String status,
            long version
    ) {
    }

    private record OrderLookup(UUID orderId, UUID listingId, UUID sellerId, UUID buyerId) {
    }

    private record ScheduleProposalRow(
            UUID id,
            UUID orderId,
            UUID proposedById,
            String proposedByName,
            Instant proposedTime,
            String proposedLocation,
            String note,
            String status,
            UUID respondedById,
            Instant respondedAt,
            String rejectReason,
            Instant createdAt
    ) {
    }

    // =========================================================================
    // UC-22: Gửi yêu cầu giữ chỗ
    // =========================================================================

    public OrderDtos.OrderDetailDto createReservationRequest(UUID buyerId, OrderDtos.CreateOrderRequest req) {
        if (req == null || req.listingId() == null) {
            throw new AuthFailure(400, "INVALID_INPUT", "Vui lòng chọn tin đăng cần gửi yêu cầu giữ chỗ.");
        }
        Instant current = now();
        verifyActiveMemberReadOnly(buyerId);

        String proposedLocation = ListingValidation.optionalText(
                req.proposedMeetingLocation(),
                MAX_LOCATION_LENGTH,
                "Địa điểm hẹn dự kiến không được vượt quá 255 ký tự."
        );
        String note = ListingValidation.optionalText(
                req.note(),
                MAX_NOTE_LENGTH,
                "Ghi chú yêu cầu không được vượt quá 1000 ký tự."
        );
        if (req.proposedMeetingTime() != null && req.proposedMeetingTime().isBefore(current)) {
            throw new AuthFailure(400, "INVALID_MEETING_TIME", "Thời gian hẹn dự kiến không được ở quá khứ.");
        }

        // Lock order: (1) thanh_viens (canonical ASC, FOR KEY SHARE) -> (2) tin_dangs -> (3) do_vats ASC
        // Taking FOR KEY SHARE on thanh_viens before tin_dangs aligns lock order with ListingService (FOR UPDATE)
        // while staying non-blocking with OrderService FOR NO KEY UPDATE locks.
        UUID listingSellerId = lookupListingSellerIdOrThrow(req.listingId());
        if (listingSellerId.equals(buyerId)) {
            throw new AuthFailure(400, "SELF_RESERVATION_NOT_ALLOWED", "Bạn không thể tự gửi yêu cầu giữ chỗ cho tin đăng của chính mình.");
        }
        lockMembersForKeyShareSorted(buyerId, listingSellerId);

        LockedListing listing = lockListingForUpdate(req.listingId());

        if (listing.sellerId().equals(buyerId)) {
            throw new AuthFailure(400, "SELF_RESERVATION_NOT_ALLOWED", "Bạn không thể tự gửi yêu cầu giữ chỗ cho tin đăng của chính mình.");
        }

        if (ListingDtos.ListingStatus.GIU_CHO.name().equals(listing.status())) {
            throw new AuthFailure(409, "LISTING_ALREADY_RESERVED", "Tin đăng này hiện đã được giữ chỗ cho một giao dịch khác.");
        }
        if (!ListingDtos.ListingStatus.CONG_KHAI.name().equals(listing.status())
                || ListingLifecycleHelper.isExpired(listing.status(), listing.expiresAt(), current)) {
            throw new AuthFailure(409, "LISTING_NOT_AVAILABLE", "Tin đăng không còn khả dụng để gửi yêu cầu giữ chỗ.");
        }

        // Read-only counterparty check: reject if seller is locked/disabled
        if (!isAccountActivelyAvailableReadOnly(listing.sellerId(), current)) {
            throw new AuthFailure(409, "LISTING_NOT_AVAILABLE", "Người bán hiện không thể giao dịch nên tin đăng tạm thời không khả dụng.");
        }

        if (countActiveReservationsForListing(listing.id()) > 0) {
            throw new AuthFailure(409, "LISTING_ALREADY_RESERVED", "Tin đăng này hiện đang có giữ chỗ hiệu lực.");
        }

        int agreedPrice;
        if (listing.priceVnd() == 0) {
            int requestedPrice = req.agreedPriceVnd() != null ? req.agreedPriceVnd() : 0;
            if (requestedPrice < 0) {
                throw new AuthFailure(400, "INVALID_INPUT", "Giá thỏa thuận không được âm.");
            }
            if (requestedPrice != 0) {
                throw new AuthFailure(400, "INVALID_INPUT", "Tin cho tặng miễn phí chỉ áp dụng mức giá 0đ.");
            }
            agreedPrice = 0;
        } else {
            if (req.agreedPriceVnd() != null) {
                if (req.agreedPriceVnd() < 0) {
                    throw new AuthFailure(400, "INVALID_INPUT", "Giá thỏa thuận không được âm.");
                }
                if (req.agreedPriceVnd() == 0) {
                    throw new AuthFailure(400, "INVALID_INPUT", "Tin đăng có phí không thể đặt giá thỏa thuận bằng 0đ.");
                }
            }
            Integer convAgreedPrice = findEffectiveConversationAgreedPrice(
                    listing.id(), buyerId, listing.sellerId(), listing.priceVnd());
            if (convAgreedPrice != null) {
                if (req.agreedPriceVnd() == null
                        || req.agreedPriceVnd().equals(listing.priceVnd())
                        || req.agreedPriceVnd().equals(convAgreedPrice)) {
                    agreedPrice = convAgreedPrice;
                } else {
                    throw new AuthFailure(
                            409,
                            "AGREED_PRICE_MISMATCH",
                            "Mức giá gửi lên không khớp với giá đã thỏa thuận trong hội thoại ("
                                    + formatVndForMessage(convAgreedPrice)
                                    + "). Vui lòng tải lại trang và thử lại."
                    );
                }
            } else {
                agreedPrice = req.agreedPriceVnd() != null ? req.agreedPriceVnd() : listing.priceVnd();
            }
        }

        List<UUID> itemIds = findListingItemIdsSorted(listing.id());
        if (itemIds.isEmpty()) {
            throw new AuthFailure(409, "LISTING_NOT_AVAILABLE", "Tin đăng chưa có đồ vật khả dụng để giữ chỗ.");
        }

        List<LockedItem> lockedItems = lockItemsSorted(itemIds);
        if (lockedItems.size() != itemIds.size()) {
            throw new AuthFailure(409, "ITEM_NOT_AVAILABLE", "Một hoặc nhiều đồ vật trong tin không còn tồn tại.");
        }
        for (LockedItem item : lockedItems) {
            if (!"KHA_DUNG".equals(item.status()) || hasActiveItemHold(item.id())) {
                throw new AuthFailure(
                        409,
                        "ITEM_NOT_AVAILABLE",
                        "Một hoặc nhiều đồ vật thuộc tin này đã được giữ chỗ hoặc chuyển giao qua giao dịch khác."
                );
            }
        }

        UUID orderId = UUID.randomUUID();
        Timestamp tsNow = Timestamp.from(current);
        Timestamp tsProposed = req.proposedMeetingTime() != null ? Timestamp.from(req.proposedMeetingTime()) : null;

        try {
            db.update(
                    """
                    INSERT INTO giao_dichs(
                        ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan,
                        thoi_gian_hen_du_kien, dia_diem_hen_du_kien, ghi_chu,
                        lich_hen_da_xac_nhan, trang_thai, thoi_diem_tao, updated_at, version
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE, 'YEU_CAU', ?, ?, 0)
                    """,
                    orderId,
                    listing.id(),
                    listing.sellerId(),
                    buyerId,
                    agreedPrice,
                    tsProposed,
                    proposedLocation,
                    note,
                    tsNow,
                    tsNow
            );
        } catch (DataIntegrityViolationException ex) {
            throw new AuthFailure(
                    409,
                    "DUPLICATE_PENDING_REQUEST",
                    "Bạn đã có yêu cầu giữ chỗ đang chờ phản hồi cho tin đăng này."
            );
        }

        // Snapshot all items of the listing (combo included as whole set, giu_hieu_luc = FALSE until UC-23 accept)
        replaceOrderItems(orderId, itemIds, false);

        String buyerName = loadDisplayName(buyerId);
        String notificationBody = (listing.priceVnd() > 0 && agreedPrice != listing.priceVnd())
                ? buyerName + " muốn giữ chỗ \"" + listing.title() + "\" với giá " + formatVndForMessage(agreedPrice) + ". Vào xem và duyệt nhé!"
                : buyerName + " muốn giữ chỗ \"" + listing.title() + "\". Vào xem và duyệt nhé!";
        notificationService.notifyUser(
                listing.sellerId(),
                OrderDtos.NotificationType.RESERVATION_REQUESTED,
                "Bạn có yêu cầu giữ chỗ mới",
                notificationBody,
                listing.id(),
                orderId
        );

        return loadOrderDetail(buyerId, orderId);
    }

    // =========================================================================
    // UC-23: Chấp nhận & Từ chối giữ chỗ
    // =========================================================================

    public OrderDtos.OrderDetailDto acceptReservation(UUID sellerId, UUID orderId, OrderDtos.AcceptOrderRequest req) {
        Instant current = now();
        OrderLookup lookup = lookupOrderOrThrow(orderId);
        if (!lookup.sellerId().equals(sellerId)) {
            throw new AuthFailure(403, "FORBIDDEN", "Chỉ người bán của tin đăng mới có quyền chấp nhận giữ chỗ.");
        }

        // Strict global lock order: (1) thanh_viens(seller) -> (2) tin_dangs -> (3) giao_dichs -> (4) do_vats ASC
        lockAndVerifyActiveSeller(sellerId);
        LockedListing listing = lockListingForUpdate(lookup.listingId());
        LockedOrder order = lockOrderForUpdate(orderId);

        // UC-23 E4 / NFR-03: Idempotent replay if already accepted into GIU_CHO
        if (OrderDtos.OrderStatus.GIU_CHO.name().equals(order.status())) {
            return loadOrderDetail(sellerId, orderId);
        }

        if (!OrderDtos.OrderStatus.YEU_CAU.name().equals(order.status())) {
            throw new AuthFailure(
                    409,
                    "ORDER_NOT_PENDING",
                    "Yêu cầu giữ chỗ không còn ở trạng thái chờ phản hồi (hiện tại: " + order.status() + ")."
            );
        }

        if (req != null && req.expectedVersion() != null && req.expectedVersion() != order.version()) {
            throw new AuthFailure(409, "VERSION_CONFLICT", "Giao dịch vừa được cập nhật. Vui lòng tải lại trước khi thao tác.");
        }

        // Verify counterparty buyer is still active (read-only, deadlock-free; respects FR-12 expired temp lock)
        if (!isAccountActivelyAvailableReadOnly(order.buyerId(), current)) {
            throw new AuthFailure(
                    409,
                    "BUYER_ACCOUNT_UNAVAILABLE",
                    "Tài khoản người mua hiện đang bị khóa hoặc không còn hoạt động, không thể chấp nhận giữ chỗ."
            );
        }

        if (ListingDtos.ListingStatus.GIU_CHO.name().equals(listing.status())) {
            throw new AuthFailure(409, "LISTING_ALREADY_RESERVED", "Tin đăng đã được giữ chỗ cho một giao dịch khác.");
        }
        if (!ListingDtos.ListingStatus.CONG_KHAI.name().equals(listing.status())
                || ListingLifecycleHelper.isExpired(listing.status(), listing.expiresAt(), current)) {
            throw new AuthFailure(409, "LISTING_NOT_AVAILABLE", "Tin đăng không còn đủ điều kiện công khai để chấp nhận giữ chỗ.");
        }
        if (countActiveReservationsForListing(listing.id()) > 0) {
            throw new AuthFailure(409, "LISTING_ALREADY_RESERVED", "Tin đăng đang có một giữ chỗ hợp lệ khác.");
        }

        // Security & business rule: seller NEVER unilaterally overrides buyer's agreedPriceVnd on /accept
        int agreedPrice = order.agreedPriceVnd();
        if (agreedPrice < 0) {
            throw new AuthFailure(400, "INVALID_INPUT", "Giá thỏa thuận không được âm.");
        }
        if (listing.priceVnd() == 0 && agreedPrice != 0) {
            throw new AuthFailure(400, "INVALID_INPUT", "Tin cho tặng miễn phí chỉ chấp nhận mức giá thỏa thuận 0đ.");
        }
        if (listing.priceVnd() > 0 && agreedPrice == 0) {
            throw new AuthFailure(400, "INVALID_INPUT", "Tin đăng có phí không thể chấp nhận mức giá thỏa thuận 0đ.");
        }

        // Lock ALL current items of the listing atomically (combo all-or-nothing, UC-23 E2/E3)
        List<UUID> itemIds = findListingItemIdsSorted(listing.id());
        if (itemIds.isEmpty()) {
            throw new AuthFailure(409, "LISTING_NOT_AVAILABLE", "Tin đăng không còn đồ vật hợp lệ để giữ chỗ.");
        }

        List<LockedItem> lockedItems = lockItemsSorted(itemIds);
        if (lockedItems.size() != itemIds.size()) {
            throw new AuthFailure(409, "ITEM_ALREADY_RESERVED", "Một hoặc nhiều đồ vật trong tin không còn tồn tại.");
        }
        for (LockedItem item : lockedItems) {
            if (!item.ownerId().equals(sellerId)) {
                throw new AuthFailure(403, "FORBIDDEN", "Đồ vật trong tin không thuộc quyền sở hữu của người bán.");
            }
            if (!"KHA_DUNG".equals(item.status()) || hasActiveItemHold(item.id())) {
                throw new AuthFailure(
                        409,
                        "ITEM_ALREADY_RESERVED",
                        "Một hoặc nhiều đồ vật đã được giữ chỗ hoặc chuyển giao qua tin đăng khác. Không thể giữ một phần combo."
                );
            }
        }

        Timestamp tsNow = Timestamp.from(current);
        try {
            // 1. Mark all items DANG_GIU + bump version
            UUID[] itemArray = itemIds.toArray(new UUID[0]);
            db.update(con -> {
                PreparedStatement ps = con.prepareStatement(
                        "UPDATE do_vats SET trang_thai = 'DANG_GIU', version = version + 1, updated_at = ? WHERE ma_vat = ANY(?)"
                );
                ps.setTimestamp(1, tsNow);
                ps.setArray(2, con.createArrayOf("uuid", itemArray));
                return ps;
            });

            // 2. Mark listing GIU_CHO + bump version
            db.update(
                    "UPDATE tin_dangs SET trang_thai = 'GIU_CHO', version = version + 1, updated_at = ? WHERE ma_tin = ?",
                    tsNow,
                    listing.id()
            );

            // 3. Record active hold snapshot in giao_dich_do_vat (enforced by uq_giao_dich_do_vat_active_item)
            replaceOrderItems(orderId, itemIds, true);

            // 4. Transition order to GIU_CHO (enforced by uq_giao_dichs_active_listing); preserve gia_thoa_thuan
            db.update(
                    """
                    UPDATE giao_dichs
                    SET trang_thai = 'GIU_CHO',
                        thoi_diem_giu_cho = ?,
                        updated_at = ?,
                        version = version + 1
                    WHERE ma_giao_dich = ?
                    """,
                    tsNow,
                    tsNow,
                    orderId
            );
        } catch (DataIntegrityViolationException ex) {
            throw new AuthFailure(
                    409,
                    "ITEM_ALREADY_RESERVED",
                    "Tin đăng hoặc đồ vật vừa được giữ chỗ bởi giao dịch đồng thời khác."
            );
        }

        // If buyer included both a future proposed time and location in UC-22, seed an initial pending proposal
        // (still CHO_XAC_NHAN — seller must confirm explicitly in UC-25; one-sided proposal is NOT confirmed).
        if (order.proposedMeetingTime() != null
                && !order.proposedMeetingTime().isBefore(current)
                && order.proposedMeetingLocation() != null
                && !order.proposedMeetingLocation().isBlank()) {
            db.update(
                    """
                    INSERT INTO lich_hen_giao_dichs(
                        ma_giao_dich, nguoi_de_xuat_id, thoi_gian_de_xuat, dia_diem_de_xuat,
                        ghi_chu, trang_thai, created_at
                    ) VALUES (?, ?, ?, ?, ?, 'CHO_XAC_NHAN', ?)
                    """,
                    orderId,
                    order.buyerId(),
                    Timestamp.from(order.proposedMeetingTime()),
                    order.proposedMeetingLocation(),
                    order.note(),
                    tsNow
            );
        }

        notificationService.notifyUser(
                order.buyerId(),
                OrderDtos.NotificationType.RESERVATION_ACCEPTED,
                "Đã chốt giữ chỗ cho bạn!",
                "Người bán đã đồng ý giữ chỗ \"" + listing.title() + "\". Hãy hẹn thời gian và địa điểm nhận đồ nhé.",
                listing.id(),
                orderId
        );

        List<Map<String, Object>> competingBuyers = db.queryForList(
                """
                SELECT ma_giao_dich, nguoi_mua_id
                FROM giao_dichs
                WHERE ma_tin = ? AND ma_giao_dich <> ? AND trang_thai = 'YEU_CAU'
                """,
                listing.id(),
                orderId
        );
        for (Map<String, Object> competing : competingBuyers) {
            UUID competingOrderId = (UUID) competing.get("ma_giao_dich");
            UUID competingBuyerId = (UUID) competing.get("nguoi_mua_id");
            notificationService.notifyUser(
                    competingBuyerId,
                    OrderDtos.NotificationType.RESERVATION_COMPETING_TAKEN,
                    "Món đồ đã có người giữ chỗ",
                    "\"" + listing.title() + "\" vừa được người bán giữ chỗ cho người khác. Bạn có thể xem thêm các món tương tự nhé.",
                    listing.id(),
                    competingOrderId
            );
        }

        return loadOrderDetail(sellerId, orderId);
    }

    public OrderDtos.OrderDetailDto rejectReservation(UUID sellerId, UUID orderId, OrderDtos.RejectOrderRequest req) {
        Instant current = now();
        OrderLookup lookup = lookupOrderOrThrow(orderId);
        if (!lookup.sellerId().equals(sellerId)) {
            throw new AuthFailure(403, "FORBIDDEN", "Chỉ người bán của tin đăng mới có quyền từ chối yêu cầu giữ chỗ.");
        }

        String reason = req != null
                ? ListingValidation.optionalText(req.reason(), MAX_REASON_LENGTH, "Lý do từ chối không được vượt quá 1000 ký tự.")
                : null;

        lockAndVerifyActiveSeller(sellerId);
        LockedListing listing = lockListingForUpdate(lookup.listingId());
        LockedOrder order = lockOrderForUpdate(orderId);

        if (!OrderDtos.OrderStatus.YEU_CAU.name().equals(order.status())) {
            throw new AuthFailure(
                    409,
                    "ORDER_NOT_PENDING",
                    "Chỉ có thể từ chối yêu cầu đang ở trạng thái chờ phản hồi (hiện tại: " + order.status() + ")."
            );
        }
        if (req != null && req.expectedVersion() != null && req.expectedVersion() != order.version()) {
            throw new AuthFailure(409, "VERSION_CONFLICT", "Yêu cầu giữ chỗ vừa được cập nhật. Vui lòng tải lại.");
        }

        Timestamp tsNow = Timestamp.from(current);
        db.update(
                """
                UPDATE giao_dichs
                SET trang_thai = 'HUY',
                    nguoi_huy_id = ?,
                    ly_do_huy = ?,
                    thoi_diem_huy = ?,
                    updated_at = ?,
                    version = version + 1
                WHERE ma_giao_dich = ?
                """,
                sellerId,
                reason != null ? reason : "Người bán từ chối yêu cầu giữ chỗ.",
                tsNow,
                tsNow,
                orderId
        );

        notificationService.notifyUser(
                order.buyerId(),
                OrderDtos.NotificationType.RESERVATION_REJECTED,
                "Yêu cầu giữ chỗ bị từ chối",
                "Người bán chưa thể giữ chỗ \"" + listing.title() + "\" cho bạn."
                        + (reason != null ? " Lý do: " + reason : ""),
                listing.id(),
                orderId
        );

        return loadOrderDetail(sellerId, orderId);
    }

    // =========================================================================
    // UC-24: Hủy giữ chỗ (trước mốc báo đã giao tại UC-27)
    // =========================================================================

    public OrderDtos.OrderDetailDto cancelReservation(UUID userId, UUID orderId, OrderDtos.CancelOrderRequest req) {
        Instant current = now();
        OrderLookup lookup = lookupOrderOrThrow(orderId);
        boolean isSeller = lookup.sellerId().equals(userId);
        boolean isBuyer = lookup.buyerId().equals(userId);
        if (!isSeller && !isBuyer) {
            throw new AuthFailure(403, "FORBIDDEN", "Bạn không thuộc giao dịch này nên không thể hủy giữ chỗ.");
        }

        String reason = req != null
                ? ListingValidation.optionalText(req.reason(), MAX_REASON_LENGTH, "Lý do hủy không được vượt quá 1000 ký tự.")
                : null;

        // Verify caller & check seller status in canonical thanh_viens FOR NO KEY UPDATE lock order
        // (reconciling expired temporary locks per FR-12 before deciding whether listing may reopen to CONG_KHAI)
        boolean sellerActiveForReopen;
        if (isSeller) {
            lockAndVerifyActiveSeller(lookup.sellerId());
            sellerActiveForReopen = true;
        } else {
            sellerActiveForReopen = lockBuyerAndSellerCanonicalForCancel(userId, lookup.sellerId());
        }

        LockedListing listing = lockListingForUpdate(lookup.listingId());
        LockedOrder order = lockOrderForUpdate(orderId);

        // UC-24 E2: Already cancelled -> return current state without releasing items again
        if (OrderDtos.OrderStatus.HUY.name().equals(order.status())) {
            return loadOrderDetail(userId, orderId);
        }

        // UC-24 E2: Already completed
        if (OrderDtos.OrderStatus.HOAN_TAT.name().equals(order.status())) {
            throw new AuthFailure(409, "ORDER_ALREADY_COMPLETED", "Giao dịch đã hoàn tất, không thể hủy giữ chỗ.");
        }

        // Post-delivery reported -> must use post-delivery cancellation flow
        if (POST_DELIVERY_PENDING_STATUSES.contains(order.status()) || order.reportedDeliveredAt() != null) {
            throw new AuthFailure(
                    409,
                    "POST_DELIVERY_CANCELLATION_REQUIRED",
                    "Người bán đã báo đã giao hàng. Vui lòng dùng tính năng gửi yêu cầu hủy giao dịch."
            );
        }

        if (req != null && req.expectedVersion() != null && req.expectedVersion() != order.version()) {
            throw new AuthFailure(409, "VERSION_CONFLICT", "Giao dịch vừa được cập nhật. Vui lòng tải lại trước khi hủy.");
        }

        Timestamp tsNow = Timestamp.from(current);

        // Case 1: Buyer withdraws their own pending YEU_CAU (or seller cancels YEU_CAU) before acceptance
        if (OrderDtos.OrderStatus.YEU_CAU.name().equals(order.status())) {
            db.update(
                    """
                    UPDATE giao_dichs
                    SET trang_thai = 'HUY',
                        nguoi_huy_id = ?,
                        ly_do_huy = ?,
                        thoi_diem_huy = ?,
                        updated_at = ?,
                        version = version + 1
                    WHERE ma_giao_dich = ?
                    """,
                    userId,
                    reason != null ? reason : (isBuyer ? "Người mua rút yêu cầu giữ chỗ." : "Người bán hủy yêu cầu giữ chỗ."),
                    tsNow,
                    tsNow,
                    orderId
            );

            UUID recipientId = isBuyer ? order.sellerId() : order.buyerId();
            notificationService.notifyUser(
                    recipientId,
                    OrderDtos.NotificationType.RESERVATION_CANCELLED,
                    isBuyer ? "Người mua đã rút yêu cầu giữ chỗ" : "Yêu cầu giữ chỗ đã bị hủy",
                    (isBuyer ? "Người mua đã rút yêu cầu giữ chỗ " : "Người bán đã hủy yêu cầu giữ chỗ ")
                            + "\"" + listing.title() + "\".",
                    listing.id(),
                    orderId
            );

            return loadOrderDetail(userId, orderId);
        }

        // Case 2: Active pre-delivery reservation (GIU_CHO or DANG_GIAO with thoi_diem_bao_giao IS NULL — UC-24 A3)
        List<UUID> orderItemIds = findOrderItemIdsSorted(orderId, listing.id());
        List<LockedItem> lockedItems = lockItemsSorted(orderItemIds);

        // 1. Mark order HUY & deactivate its item holds
        db.update(
                """
                UPDATE giao_dichs
                SET trang_thai = 'HUY',
                    nguoi_huy_id = ?,
                    ly_do_huy = ?,
                    thoi_diem_huy = ?,
                    updated_at = ?,
                    version = version + 1
                WHERE ma_giao_dich = ?
                """,
                userId,
                reason != null ? reason : "Hủy giữ chỗ trước khi bàn giao.",
                tsNow,
                tsNow,
                orderId
        );
        db.update(
                "UPDATE giao_dich_do_vat SET giu_hieu_luc = FALSE WHERE ma_giao_dich = ?",
                orderId
        );
        db.update(
                "UPDATE lich_hen_giao_dichs SET trang_thai = 'DA_THAY_THE' WHERE ma_giao_dich = ? AND trang_thai = 'CHO_XAC_NHAN'",
                orderId
        );

        // 2. UC-24 Step 6 & E3: Release each item to KHA_DUNG ONLY if currently DANG_GIU and no other active hold exists
        List<UUID> itemsToRelease = new ArrayList<>();
        for (LockedItem item : lockedItems) {
            if ("DANG_GIU".equals(item.status()) && !hasActiveItemHold(item.id())) {
                itemsToRelease.add(item.id());
            }
        }
        if (!itemsToRelease.isEmpty()) {
            UUID[] releaseArr = itemsToRelease.toArray(new UUID[0]);
            db.update(con -> {
                PreparedStatement ps = con.prepareStatement(
                        "UPDATE do_vats SET trang_thai = 'KHA_DUNG', version = version + 1, updated_at = ? WHERE ma_vat = ANY(?) AND trang_thai = 'DANG_GIU'"
                );
                ps.setTimestamp(1, tsNow);
                ps.setArray(2, con.createArrayOf("uuid", releaseArr));
                return ps;
            });
        }

        // 3. UC-24 Step 6 & E3: Update listing status only if currently GIU_CHO (respect FR-13 expiry & do not overwrite AN/KET_THUC)
        if (ListingDtos.ListingStatus.GIU_CHO.name().equals(listing.status())
                && countActiveReservationsForListing(listing.id()) == 0) {
            boolean expired = listing.expiresAt() != null && !current.isBefore(listing.expiresAt());
            if (expired) {
                db.update(
                        "UPDATE tin_dangs SET trang_thai = 'HET_HAN', closed_at = ?, updated_at = ?, version = version + 1 WHERE ma_tin = ?",
                        tsNow,
                        tsNow,
                        listing.id()
                );
                bumpUnreleasedItemsVersion(orderItemIds, itemsToRelease, tsNow);
            } else if (sellerActiveForReopen && areAllListingItemsAvailable(listing.id())) {
                db.update(
                        "UPDATE tin_dangs SET trang_thai = 'CONG_KHAI', updated_at = ?, version = version + 1 WHERE ma_tin = ?",
                        tsNow,
                        listing.id()
                );
            } else {
                // UC-24 postcondition & E3: never leave listing zombied in GIU_CHO with 0 active orders,
                // and never reopen to CONG_KHAI when seller is BI_KHOA/VO_HIEU_HOA/inactive or an item is unavailable.
                db.update(
                        "UPDATE tin_dangs SET trang_thai = 'DA_RUT', closed_at = ?, updated_at = ?, version = version + 1 WHERE ma_tin = ?",
                        tsNow,
                        tsNow,
                        listing.id()
                );
                bumpUnreleasedItemsVersion(orderItemIds, itemsToRelease, tsNow);
            }
        }

        UUID counterpartyId = isBuyer ? order.sellerId() : order.buyerId();
        String actorLabel = isBuyer ? "Người mua" : "Người bán";
        notificationService.notifyUser(
                counterpartyId,
                OrderDtos.NotificationType.RESERVATION_CANCELLED,
                "Giữ chỗ đã bị hủy",
                actorLabel + " đã hủy giữ chỗ \"" + listing.title() + "\"."
                        + (reason != null ? " Lý do: " + reason : ""),
                listing.id(),
                orderId
        );

        return loadOrderDetail(userId, orderId);
    }

    // =========================================================================
    // UC-25: Xác nhận thời gian, địa điểm giao dịch (đề xuất / xác nhận / từ chối)
    // =========================================================================

    public OrderDtos.OrderDetailDto proposeSchedule(UUID userId, UUID orderId, OrderDtos.ProposeScheduleRequest req) {
        if (req == null || req.proposedTime() == null || req.proposedLocation() == null || req.proposedLocation().isBlank()) {
            throw new AuthFailure(400, "INVALID_INPUT", "Vui lòng nhập đầy đủ thời gian và địa điểm giao nhận.");
        }
        Instant current = now();
        if (req.proposedTime().isBefore(current)) {
            throw new AuthFailure(400, "INVALID_MEETING_TIME", "Thời gian hẹn giao nhận không được ở quá khứ.");
        }
        String location = ListingValidation.requiredText(
                req.proposedLocation(),
                MAX_LOCATION_LENGTH,
                "Địa điểm giao nhận không được để trống.",
                "Địa điểm giao nhận không được vượt quá 255 ký tự."
        );
        String note = ListingValidation.optionalText(
                req.note(),
                MAX_SCHEDULE_NOTE_LENGTH,
                "Ghi chú lịch hẹn không được vượt quá 500 ký tự."
        );

        OrderLookup lookup = lookupOrderOrThrow(orderId);
        boolean isBuyer = lookup.buyerId().equals(userId);
        boolean isSeller = lookup.sellerId().equals(userId);
        if (!isBuyer && !isSeller) {
            throw new AuthFailure(403, "FORBIDDEN", "Bạn không thuộc giao dịch này nên không thể đề xuất lịch hẹn.");
        }

        verifyActiveMemberReadOnly(userId);
        LockedOrder order = lockOrderForUpdate(orderId);

        // UC-25 E2: Must be active pre-delivery reservation (GIU_CHO or DANG_GIAO with thoi_diem_bao_giao IS NULL)
        if (!PRE_DELIVERY_RESERVED_STATUSES.contains(order.status()) || order.reportedDeliveredAt() != null) {
            throw new AuthFailure(
                    409,
                    "INVALID_ORDER_STATE",
                    "Chỉ có thể đề xuất hoặc đổi lịch hẹn khi giao dịch đang giữ chỗ và chưa báo đã giao."
            );
        }
        if (req.expectedVersion() != null && req.expectedVersion() != order.version()) {
            throw new AuthFailure(409, "VERSION_CONFLICT", "Giao dịch vừa được cập nhật. Vui lòng tải lại.");
        }

        Timestamp tsNow = Timestamp.from(current);
        // Supersede any existing pending proposal (UC-25 A1 / A3)
        db.update(
                "UPDATE lich_hen_giao_dichs SET trang_thai = 'DA_THAY_THE' WHERE ma_giao_dich = ? AND trang_thai = 'CHO_XAC_NHAN'",
                orderId
        );

        // Insert new proposal (CHO_XAC_NHAN — does NOT mark lich_hen_da_xac_nhan = TRUE until the other party confirms!)
        db.update(
                """
                INSERT INTO lich_hen_giao_dichs(
                    ma_giao_dich, nguoi_de_xuat_id, thoi_gian_de_xuat, dia_diem_de_xuat,
                    ghi_chu, trang_thai, created_at
                ) VALUES (?, ?, ?, ?, ?, 'CHO_XAC_NHAN', ?)
                """,
                orderId,
                userId,
                Timestamp.from(req.proposedTime()),
                location,
                note,
                tsNow
        );

        db.update(
                "UPDATE giao_dichs SET updated_at = ?, version = version + 1 WHERE ma_giao_dich = ?",
                tsNow,
                orderId
        );

        UUID counterpartyId = isBuyer ? order.sellerId() : order.buyerId();
        String proposerRole = isBuyer ? "Người mua" : "Người bán";
        notificationService.notifyUser(
                counterpartyId,
                OrderDtos.NotificationType.SCHEDULE_PROPOSED,
                order.scheduleConfirmed() ? "Đề xuất đổi lịch hẹn mới" : "Có lịch hẹn giao hàng mới",
                proposerRole + " hẹn gặp tại " + location + ". Mở đơn để xác nhận nhé!",
                order.listingId(),
                orderId
        );

        return loadOrderDetail(userId, orderId);
    }

    public OrderDtos.OrderDetailDto confirmSchedule(UUID userId, UUID orderId, UUID proposalId) {
        Instant current = now();
        OrderLookup lookup = lookupOrderOrThrow(orderId);
        boolean isBuyer = lookup.buyerId().equals(userId);
        boolean isSeller = lookup.sellerId().equals(userId);
        if (!isBuyer && !isSeller) {
            throw new AuthFailure(403, "FORBIDDEN", "Bạn không thuộc giao dịch này nên không thể xác nhận lịch hẹn.");
        }

        verifyActiveMemberReadOnly(userId);
        LockedOrder order = lockOrderForUpdate(orderId);

        if (!PRE_DELIVERY_RESERVED_STATUSES.contains(order.status()) || order.reportedDeliveredAt() != null) {
            throw new AuthFailure(
                    409,
                    "INVALID_ORDER_STATE",
                    "Giao dịch không còn ở trạng thái cho phép xác nhận lịch hẹn trước khi giao."
            );
        }

        ScheduleProposalRow proposal = lockProposalForUpdate(orderId, proposalId);

        // UC-25 A1: Proposer cannot confirm their own proposal!
        if (proposal.proposedById().equals(userId)) {
            throw new AuthFailure(
                    403,
                    "CANNOT_CONFIRM_OWN_PROPOSAL",
                    "Bạn không thể tự xác nhận đề xuất lịch hẹn của chính mình. Vui lòng chờ bên còn lại xác nhận."
            );
        }

        // Idempotent replay if already confirmed by the counterparty
        if (OrderDtos.ScheduleProposalStatus.DA_XAC_NHAN.name().equals(proposal.status())) {
            return loadOrderDetail(userId, orderId);
        }

        // UC-25 E3: Stale or rejected proposal cannot be confirmed
        if (!OrderDtos.ScheduleProposalStatus.CHO_XAC_NHAN.name().equals(proposal.status())) {
            throw new AuthFailure(
                    409,
                    "PROPOSAL_STALE",
                    "Đề xuất lịch hẹn này đã bị thay thế hoặc từ chối. Vui lòng tải lại để xem đề xuất mới nhất."
            );
        }

        // Reject expired CHO_XAC_NHAN proposals whose proposed time has already passed
        if (proposal.proposedTime() == null || proposal.proposedTime().isBefore(current)) {
            throw new AuthFailure(
                    409,
                    "PROPOSAL_EXPIRED",
                    "Thời gian trong đề xuất lịch hẹn đã qua. Vui lòng gửi đề xuất lịch hẹn mới."
            );
        }

        Timestamp tsNow = Timestamp.from(current);
        db.update(
                """
                UPDATE lich_hen_giao_dichs
                SET trang_thai = 'DA_XAC_NHAN',
                    nguoi_phan_hoi_id = ?,
                    thoi_diem_phan_hoi = ?
                WHERE id = ?
                """,
                userId,
                tsNow,
                proposalId
        );

        db.update(
                """
                UPDATE giao_dichs
                SET thoi_gian_hen = ?,
                    dia_diem_hen = ?,
                    lich_hen_da_xac_nhan = TRUE,
                    updated_at = ?,
                    version = version + 1
                WHERE ma_giao_dich = ?
                """,
                Timestamp.from(proposal.proposedTime()),
                proposal.proposedLocation(),
                tsNow,
                orderId
        );

        notificationService.notifyUser(
                proposal.proposedById(),
                OrderDtos.NotificationType.SCHEDULE_CONFIRMED,
                "Đã chốt lịch hẹn giao hàng",
                "Hai bên đã thống nhất gặp nhau tại " + proposal.proposedLocation() + ".",
                order.listingId(),
                orderId
        );

        return loadOrderDetail(userId, orderId);
    }

    public OrderDtos.OrderDetailDto rejectSchedule(
            UUID userId,
            UUID orderId,
            UUID proposalId,
            OrderDtos.RejectScheduleRequest req
    ) {
        Instant current = now();
        OrderLookup lookup = lookupOrderOrThrow(orderId);
        boolean isBuyer = lookup.buyerId().equals(userId);
        boolean isSeller = lookup.sellerId().equals(userId);
        if (!isBuyer && !isSeller) {
            throw new AuthFailure(403, "FORBIDDEN", "Bạn không thuộc giao dịch này.");
        }

        String reason = req != null
                ? ListingValidation.optionalText(req.reason(), MAX_SCHEDULE_NOTE_LENGTH, "Lý do không được vượt quá 500 ký tự.")
                : null;

        verifyActiveMemberReadOnly(userId);
        LockedOrder order = lockOrderForUpdate(orderId);

        if (!PRE_DELIVERY_RESERVED_STATUSES.contains(order.status()) || order.reportedDeliveredAt() != null) {
            throw new AuthFailure(409, "INVALID_ORDER_STATE", "Giao dịch không còn ở trạng thái cho phép phản hồi lịch hẹn.");
        }

        ScheduleProposalRow proposal = lockProposalForUpdate(orderId, proposalId);
        if (proposal.proposedById().equals(userId)) {
            throw new AuthFailure(403, "FORBIDDEN", "Bạn không thể tự từ chối đề xuất lịch hẹn của chính mình; hãy gửi đề xuất mới.");
        }
        if (!OrderDtos.ScheduleProposalStatus.CHO_XAC_NHAN.name().equals(proposal.status())) {
            throw new AuthFailure(409, "PROPOSAL_STALE", "Đề xuất lịch hẹn này không còn chờ phản hồi.");
        }

        Timestamp tsNow = Timestamp.from(current);
        db.update(
                """
                UPDATE lich_hen_giao_dichs
                SET trang_thai = 'TU_CHOI',
                    nguoi_phan_hoi_id = ?,
                    thoi_diem_phan_hoi = ?,
                    ly_do_tu_choi = ?
                WHERE id = ?
                """,
                userId,
                tsNow,
                reason,
                proposalId
        );
        db.update(
                "UPDATE giao_dichs SET updated_at = ?, version = version + 1 WHERE ma_giao_dich = ?",
                tsNow,
                orderId
        );

        notificationService.notifyUser(
                proposal.proposedById(),
                OrderDtos.NotificationType.SCHEDULE_REJECTED,
                "Cần chọn lại lịch hẹn",
                "Bên còn lại chưa phù hợp với lịch hẹn tại " + proposal.proposedLocation() + ". Hãy đề xuất giờ hoặc địa điểm khác nhé.",
                order.listingId(),
                orderId
        );

        return loadOrderDetail(userId, orderId);
    }

    // =========================================================================
    // UC-26: Thông báo bắt đầu giao hàng
    // =========================================================================

    public OrderDtos.OrderDetailDto startDelivery(UUID sellerId, UUID orderId, OrderDtos.StartDeliveryRequest req) {
        Instant current = now();
        OrderLookup lookup = lookupOrderOrThrow(orderId);
        if (!lookup.sellerId().equals(sellerId)) {
            throw new AuthFailure(403, "FORBIDDEN", "Chỉ người bán của giao dịch mới có quyền thông báo bắt đầu giao hàng.");
        }

        // Strict lock order: thanh_viens(seller) -> tin_dangs -> giao_dichs
        lockAndVerifyActiveSeller(sellerId);
        LockedListing listing = lockListingForUpdate(lookup.listingId());
        LockedOrder order = lockOrderForUpdate(orderId);

        // UC-26 A2 / NFR-03: Idempotent replay if already in DANG_GIAO -> preserve original timestamp, no duplicate notification
        if (OrderDtos.OrderStatus.DANG_GIAO.name().equals(order.status()) && order.deliveryStartedAt() != null) {
            return loadOrderDetail(sellerId, orderId);
        }

        // UC-26 E2 / E3: Must be GIU_CHO (not HUY, HOAN_TAT, YEU_CAU, CHO_XAC_NHAN, CHO_XU_LY)
        if (!OrderDtos.OrderStatus.GIU_CHO.name().equals(order.status())) {
            throw new AuthFailure(
                    409,
                    "INVALID_ORDER_STATE",
                    "Chỉ có thể thông báo bắt đầu giao hàng khi giao dịch đang ở trạng thái giữ chỗ (hiện tại: " + order.status() + ")."
            );
        }

        // UC-26 Precondition & E2: Mutual schedule must be confirmed first!
        if (!order.scheduleConfirmed() || order.meetingTime() == null || order.meetingLocation() == null) {
            throw new AuthFailure(
                    409,
                    "SCHEDULE_NOT_CONFIRMED",
                    "Hai bên cần thống nhất thời gian và địa điểm giao nhận trước khi thông báo bắt đầu giao hàng."
            );
        }

        if (req != null && req.expectedVersion() != null && req.expectedVersion() != order.version()) {
            throw new AuthFailure(409, "VERSION_CONFLICT", "Giao dịch vừa được cập nhật. Vui lòng tải lại.");
        }

        Timestamp tsNow = Timestamp.from(current);
        // CRITICAL (UC-26): Only record thoi_diem_bat_dau_giao & DANG_GIAO.
        // Do NOT set thoi_diem_bao_giao, do NOT require anh_ban_giao, do NOT generate OTP (UC-27).
        db.update(
                """
                UPDATE giao_dichs
                SET trang_thai = 'DANG_GIAO',
                    thoi_diem_bat_dau_giao = ?,
                    updated_at = ?,
                    version = version + 1
                WHERE ma_giao_dich = ?
                """,
                tsNow,
                tsNow,
                orderId
        );

        notificationService.notifyUser(
                order.buyerId(),
                OrderDtos.NotificationType.DELIVERY_STARTED,
                "Người bán đang giao hàng",
                "Người bán đang mang \"" + listing.title() + "\" đến điểm hẹn tại " + order.meetingLocation() + ".",
                listing.id(),
                orderId
        );

        return loadOrderDetail(sellerId, orderId);
    }

    // =========================================================================
    // Query APIs (NFR-01 strict participant access)
    // =========================================================================

    @Transactional(readOnly = true)
    public OrderDtos.OrderPageDto listOrders(
            UUID userId,
            String roleParam,
            String statusParam,
            UUID listingId,
            int page,
            int size
    ) {
        int validPage = ListingValidation.validatePage(page);
        int validSize = ListingValidation.validateSize(size);
        String role = normalizeRoleFilter(roleParam);
        String status = null;
        if (statusParam != null && !statusParam.isBlank()) {
            status = OrderDtos.OrderStatus.fromString(statusParam)
                    .map(Enum::name)
                    .orElseThrow(() -> new AuthFailure(400, "INVALID_INPUT", "Trạng thái giao dịch không hợp lệ."));
        }

        StringBuilder where = new StringBuilder(" WHERE ");
        List<Object> params = new ArrayList<>();
        switch (role) {
            case "BUYER" -> {
                where.append("g.nguoi_mua_id = ?");
                params.add(userId);
            }
            case "SELLER" -> {
                where.append("g.nguoi_ban_id = ?");
                params.add(userId);
            }
            default -> {
                where.append("(g.nguoi_mua_id = ? OR g.nguoi_ban_id = ?)");
                params.add(userId);
                params.add(userId);
            }
        }
        if (status != null) {
            where.append(" AND g.trang_thai = ?");
            params.add(status);
        }
        if (listingId != null) {
            where.append(" AND g.ma_tin = ?");
            params.add(listingId);
        }

        Long total = db.queryForObject(
                "SELECT COUNT(*) FROM giao_dichs g" + where,
                Long.class,
                params.toArray()
        );
        long totalElements = total != null ? total : 0L;

        List<Object> pageParams = new ArrayList<>(params);
        pageParams.add(validSize);
        pageParams.add((long) validPage * validSize);

        List<OrderDtos.OrderSummaryDto> items = db.query(
                """
                SELECT g.ma_giao_dich, g.ma_tin, g.nguoi_ban_id, g.nguoi_mua_id, g.gia_thoa_thuan,
                       g.trang_thai, g.lich_hen_da_xac_nhan, g.thoi_gian_hen, g.dia_diem_hen,
                       g.thoi_gian_hen_du_kien, g.dia_diem_hen_du_kien,
                       g.thoi_diem_tao, g.thoi_diem_giu_cho, g.thoi_diem_bat_dau_giao,
                       g.thoi_diem_bao_giao, g.thoi_diem_hoan_tat, g.han_danh_gia_den, g.thoi_diem_huy, g.version,
                       t.tieu_de, t.gia_vnd, t.hinh_thuc, t.trang_thai AS listing_status, t.hinh_anh,
                       COALESCE(k.ten, t.khu_vuc) AS location_name,
                       s.ho_ten AS seller_name, s.diem_uy_tin AS seller_score, s.avatar_updated_at AS seller_avatar_updated_at,
                       b.ho_ten AS buyer_name, b.diem_uy_tin AS buyer_score, b.avatar_updated_at AS buyer_avatar_updated_at,
                       CASE
                           WHEN EXISTS (SELECT 1 FROM giao_dich_do_vat gdv WHERE gdv.ma_giao_dich = g.ma_giao_dich)
                           THEN (SELECT COUNT(*)::int FROM giao_dich_do_vat gdv WHERE gdv.ma_giao_dich = g.ma_giao_dich)
                           ELSE (SELECT COUNT(*)::int FROM tin_dang_do_vat tdv WHERE tdv.ma_tin = g.ma_tin)
                       END AS item_count,
                       EXISTS (
                           SELECT 1 FROM lich_hen_giao_dichs lh
                           WHERE lh.ma_giao_dich = g.ma_giao_dich AND lh.trang_thai = 'CHO_XAC_NHAN'
                       ) AS has_pending_schedule,
                       (
                           SELECT dg.trang_thai
                           FROM danh_gias dg
                           WHERE dg.ma_giao_dich = g.ma_giao_dich
                             AND dg.trang_thai <> 'DA_XOA'
                           LIMIT 1
                       ) AS active_review_status
                FROM giao_dichs g
                JOIN tin_dangs t ON t.ma_tin = g.ma_tin
                LEFT JOIN khu_vucs k ON k.ma_khu_vuc = t.ma_khu_vuc
                JOIN thanh_viens s ON s.user_id = g.nguoi_ban_id
                JOIN thanh_viens b ON b.user_id = g.nguoi_mua_id
                """
                        + where
                        + " ORDER BY g.updated_at DESC, g.thoi_diem_tao DESC, g.ma_giao_dich DESC LIMIT ? OFFSET ?",
                (rs, rowNum) -> {
                    List<String> images = extractTextArray(rs, "hinh_anh");
                    int listedPrice = rs.getInt("gia_vnd");
                    String listingType = rs.getString("hinh_thuc");
                    int itemCount = Math.max(1, rs.getInt("item_count"));
                    boolean isCombo = ListingDtos.ListingType.BAN_COMBO.name().equals(listingType) || itemCount >= 2;
                    boolean isFree = listedPrice == 0;
                    UUID buyerIdRow = rs.getObject("nguoi_mua_id", UUID.class);
                    String orderStatusRow = rs.getString("trang_thai");
                    Instant completedAtRow = toInstant(rs.getTimestamp("thoi_diem_hoan_tat"));
                    Instant explicitDeadlineRow = toInstant(rs.getTimestamp("han_danh_gia_den"));
                    Instant reviewDeadlineAtRow = OrderDtos.OrderStatus.HOAN_TAT.name().equals(orderStatusRow)
                            ? ReviewPolicy.reviewDeadline(completedAtRow, explicitDeadlineRow)
                            : null;
                    String rawReviewStatus = rs.getString("active_review_status");
                    String visibleReviewStatus = buyerIdRow.equals(userId)
                            ? rawReviewStatus
                            : (ReviewDtos.ReviewStatus.CHAP_NHAN.name().equals(rawReviewStatus)
                                    || ReviewDtos.ReviewStatus.DA_GO.name().equals(rawReviewStatus)
                                    ? rawReviewStatus
                                    : null);

                    return new OrderDtos.OrderSummaryDto(
                            rs.getObject("ma_giao_dich", UUID.class),
                            new OrderDtos.OrderListingSummaryDto(
                                    rs.getObject("ma_tin", UUID.class),
                                    rs.getString("tieu_de"),
                                    listedPrice,
                                    listingType,
                                    isCombo,
                                    isFree,
                                    rs.getString("listing_status"),
                                    images.isEmpty() ? null : images.getFirst(),
                                    rs.getString("location_name")
                            ),
                            new OrderDtos.PartySummaryDto(
                                    rs.getObject("nguoi_ban_id", UUID.class),
                                    rs.getString("seller_name"),
                                    rs.getInt("seller_score"),
                                    AvatarUrlHelper.format(rs.getObject("nguoi_ban_id", UUID.class), rs.getTimestamp("seller_avatar_updated_at"))
                            ),
                            new OrderDtos.PartySummaryDto(
                                    buyerIdRow,
                                    rs.getString("buyer_name"),
                                    rs.getInt("buyer_score"),
                                    AvatarUrlHelper.format(buyerIdRow, rs.getTimestamp("buyer_avatar_updated_at"))
                            ),
                            rs.getInt("gia_thoa_thuan"),
                            orderStatusRow,
                            rs.getBoolean("lich_hen_da_xac_nhan"),
                            toInstant(rs.getTimestamp("thoi_gian_hen")),
                            rs.getString("dia_diem_hen"),
                            toInstant(rs.getTimestamp("thoi_gian_hen_du_kien")),
                            rs.getString("dia_diem_hen_du_kien"),
                            rs.getBoolean("has_pending_schedule"),
                            itemCount,
                            toInstant(rs.getTimestamp("thoi_diem_tao")),
                            toInstant(rs.getTimestamp("thoi_diem_giu_cho")),
                            toInstant(rs.getTimestamp("thoi_diem_bat_dau_giao")),
                            toInstant(rs.getTimestamp("thoi_diem_bao_giao")),
                            completedAtRow,
                            toInstant(rs.getTimestamp("thoi_diem_huy")),
                            visibleReviewStatus,
                            reviewDeadlineAtRow,
                            rs.getLong("version")
                    );
                },
                pageParams.toArray()
        );

        int totalPages = ListingValidation.calculateTotalPages(totalElements, validSize);
        return new OrderDtos.OrderPageDto(items, validPage, validSize, totalElements, totalPages);
    }

    @Transactional(readOnly = true)
    public OrderDtos.OrderDetailDto getOrderDetail(UUID userId, UUID orderId) {
        return loadOrderDetail(userId, orderId);
    }

    // =========================================================================
    // Internal helpers
    // =========================================================================

    private OrderDtos.OrderDetailDto loadOrderDetail(UUID viewerId, UUID orderId) {
        boolean viewerMutable = requireReadableMemberAccount(viewerId);
        List<OrderDetailRow> rows = db.query(
                """
                SELECT g.ma_giao_dich, g.ma_tin, g.nguoi_ban_id, g.nguoi_mua_id, g.gia_thoa_thuan,
                       g.trang_thai, g.ghi_chu, g.lich_hen_da_xac_nhan, g.thoi_gian_hen, g.dia_diem_hen,
                       g.thoi_gian_hen_du_kien, g.dia_diem_hen_du_kien,
                       g.nguoi_huy_id, g.ly_do_huy,
                       g.thoi_diem_tao, g.thoi_diem_giu_cho, g.thoi_diem_bat_dau_giao,
                       g.thoi_diem_bao_giao, g.thoi_diem_hoan_tat, g.han_danh_gia_den, g.da_cong_diem_khong_danh_gia,
                       g.thoi_diem_huy, g.updated_at, g.version,
                       t.tieu_de, t.gia_vnd, t.hinh_thuc, t.trang_thai AS listing_status, t.hinh_anh,
                       COALESCE(k.ten, t.khu_vuc) AS location_name,
                       s.ho_ten AS seller_name, s.diem_uy_tin AS seller_score, s.avatar_updated_at AS seller_avatar_updated_at,
                       b.ho_ten AS buyer_name, b.diem_uy_tin AS buyer_score, b.avatar_updated_at AS buyer_avatar_updated_at
                FROM giao_dichs g
                JOIN tin_dangs t ON t.ma_tin = g.ma_tin
                LEFT JOIN khu_vucs k ON k.ma_khu_vuc = t.ma_khu_vuc
                JOIN thanh_viens s ON s.user_id = g.nguoi_ban_id
                JOIN thanh_viens b ON b.user_id = g.nguoi_mua_id
                WHERE g.ma_giao_dich = ?
                """,
                (rs, rowNum) -> new OrderDetailRow(
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getObject("ma_tin", UUID.class),
                        rs.getString("tieu_de"),
                        rs.getInt("gia_vnd"),
                        rs.getString("hinh_thuc"),
                        rs.getString("listing_status"),
                        extractTextArray(rs, "hinh_anh"),
                        rs.getString("location_name"),
                        rs.getObject("nguoi_ban_id", UUID.class),
                        rs.getString("seller_name"),
                        rs.getInt("seller_score"),
                        AvatarUrlHelper.format(rs.getObject("nguoi_ban_id", UUID.class), rs.getTimestamp("seller_avatar_updated_at")),
                        rs.getObject("nguoi_mua_id", UUID.class),
                        rs.getString("buyer_name"),
                        rs.getInt("buyer_score"),
                        AvatarUrlHelper.format(rs.getObject("nguoi_mua_id", UUID.class), rs.getTimestamp("buyer_avatar_updated_at")),
                        rs.getInt("gia_thoa_thuan"),
                        rs.getString("trang_thai"),
                        rs.getString("ghi_chu"),
                        rs.getBoolean("lich_hen_da_xac_nhan"),
                        toInstant(rs.getTimestamp("thoi_gian_hen")),
                        rs.getString("dia_diem_hen"),
                        toInstant(rs.getTimestamp("thoi_gian_hen_du_kien")),
                        rs.getString("dia_diem_hen_du_kien"),
                        rs.getObject("nguoi_huy_id", UUID.class),
                        rs.getString("ly_do_huy"),
                        toInstant(rs.getTimestamp("thoi_diem_tao")),
                        toInstant(rs.getTimestamp("thoi_diem_giu_cho")),
                        toInstant(rs.getTimestamp("thoi_diem_bat_dau_giao")),
                        toInstant(rs.getTimestamp("thoi_diem_bao_giao")),
                        toInstant(rs.getTimestamp("thoi_diem_hoan_tat")),
                        toInstant(rs.getTimestamp("han_danh_gia_den")),
                        rs.getBoolean("da_cong_diem_khong_danh_gia"),
                        toInstant(rs.getTimestamp("thoi_diem_huy")),
                        toInstant(rs.getTimestamp("updated_at")),
                        rs.getLong("version")
                ),
                orderId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "ORDER_NOT_FOUND", "Không tìm thấy giao dịch.");
        }
        OrderDetailRow row = rows.getFirst();
        boolean isBuyer = row.buyerId().equals(viewerId);
        boolean isSeller = row.sellerId().equals(viewerId);
        if (!isBuyer && !isSeller) {
            throw new AuthFailure(403, "FORBIDDEN", "Bạn không có quyền xem thông tin giao dịch của người khác.");
        }

        List<OrderDtos.OrderItemDto> items = loadOrderItems(orderId, row.listingId());
        boolean isPreDeliveryActive = PRE_DELIVERY_RESERVED_STATUSES.contains(row.status()) && row.reportedDeliveredAt() == null;
        boolean isPostDeliveryPending = (POST_DELIVERY_PENDING_STATUSES.contains(row.status()) || row.reportedDeliveredAt() != null)
                && !OrderDtos.OrderStatus.HOAN_TAT.name().equals(row.status())
                && !OrderDtos.OrderStatus.HUY.name().equals(row.status());

        List<OrderDtos.ScheduleProposalDto> proposals = loadScheduleProposals(
                orderId,
                viewerId,
                viewerMutable && isPreDeliveryActive
        );
        OrderDtos.ScheduleProposalDto pendingProposal = proposals.stream()
                .filter(p -> OrderDtos.ScheduleProposalStatus.CHO_XAC_NHAN.name().equals(p.status()))
                .findFirst()
                .orElse(null);

        OrderDtos.OrderViewerFlagsDto viewer = new OrderDtos.OrderViewerFlagsDto(
                isBuyer,
                isSeller,
                viewerMutable && isSeller && OrderDtos.OrderStatus.YEU_CAU.name().equals(row.status()),
                viewerMutable && isSeller && OrderDtos.OrderStatus.YEU_CAU.name().equals(row.status()),
                viewerMutable && ((isBuyer && OrderDtos.OrderStatus.YEU_CAU.name().equals(row.status())) || isPreDeliveryActive),
                viewerMutable && isPreDeliveryActive,
                viewerMutable && isSeller && OrderDtos.OrderStatus.GIU_CHO.name().equals(row.status())
                        && row.scheduleConfirmed()
                        && row.meetingTime() != null
                        && row.meetingLocation() != null,
                isPostDeliveryPending
        );

        boolean isCombo = ListingDtos.ListingType.BAN_COMBO.name().equals(row.listingType()) || items.size() >= 2;
        boolean isFree = row.listedPriceVnd() == 0;
        Instant current = now();
        OrderDtos.OrderReviewSummaryDto reviewSummary = loadOrderReviewSummary(row, isBuyer);
        TransactionDtos.HandoverOtpDto handoverOtp = (isPostDeliveryPending && otpCrypto != null)
                ? loadOrderHandoverOtp(orderId, isSeller, viewerMutable, current)
                : null;

        return new OrderDtos.OrderDetailDto(
                row.id(),
                new OrderDtos.OrderListingSummaryDto(
                        row.listingId(),
                        row.listingTitle(),
                        row.listedPriceVnd(),
                        row.listingType(),
                        isCombo,
                        isFree,
                        row.listingStatus(),
                        row.listingImages().isEmpty() ? null : row.listingImages().getFirst(),
                        row.locationName()
                ),
                new OrderDtos.PartySummaryDto(row.sellerId(), row.sellerName(), row.sellerScore(), row.sellerAvatarUrl()),
                new OrderDtos.PartySummaryDto(row.buyerId(), row.buyerName(), row.buyerScore(), row.buyerAvatarUrl()),
                row.agreedPriceVnd(),
                row.status(),
                row.note(),
                row.scheduleConfirmed(),
                row.meetingTime(),
                row.meetingLocation(),
                row.proposedMeetingTime(),
                row.proposedMeetingLocation(),
                items,
                pendingProposal,
                proposals,
                row.cancelledById(),
                row.cancelReason(),
                row.createdAt(),
                row.reservedAt(),
                row.deliveryStartedAt(),
                row.reportedDeliveredAt(),
                row.completedAt(),
                row.cancelledAt(),
                row.updatedAt(),
                row.version(),
                viewer,
                reviewSummary,
                handoverOtp,
                current
        );
    }

    private OrderDtos.OrderReviewSummaryDto loadOrderReviewSummary(OrderDetailRow row, boolean viewerIsBuyer) {
        if (!OrderDtos.OrderStatus.HOAN_TAT.name().equals(row.status())) {
            return null;
        }
        List<Map<String, Object>> activeReviews = db.queryForList(
                """
                SELECT d.ma_danh_gia, d.so_sao, d.trang_thai, d.thoi_diem_xet, d.nguoi_xet_id, d.version,
                       (
                           SELECT CASE WHEN k.trang_thai = 'CHO_XU_LY' THEN 'CHO_XU_LY' ELSE 'DA_XU_LY' END
                           FROM khieu_nais k
                           WHERE k.ma_danh_gia = d.ma_danh_gia
                             AND (
                                 k.trang_thai IN ('CHO_XU_LY', 'DA_XU_LY')
                                 OR EXISTS (SELECT 1 FROM quyet_dinhs q WHERE q.ma_khieu_nai = k.ma_khieu_nai)
                             )
                           ORDER BY CASE WHEN k.trang_thai = 'CHO_XU_LY' THEN 0 ELSE 1 END, k.thoi_diem_tao DESC
                           LIMIT 1
                       ) AS locking_complaint_status
                FROM danh_gias d
                WHERE d.ma_giao_dich = ?
                  AND d.trang_thai <> 'DA_XOA'
                LIMIT 1
                """,
                row.id()
        );
        Map<String, Object> active = activeReviews.isEmpty() ? null : activeReviews.getFirst();
        String activeStatus = active != null ? String.valueOf(active.get("trang_thai")) : null;
        Instant moderatedAt = active != null ? toInstant((Timestamp) active.get("thoi_diem_xet")) : null;
        Object moderatorId = active != null ? active.get("nguoi_xet_id") : null;
        String complaintStatus = active != null ? (String) active.get("locking_complaint_status") : null;

        Instant current = now();
        boolean viewerAccountRestricted = false;
        boolean viewerAccountActive = true;
        if (viewerIsBuyer) {
            List<Map<String, Object>> buyerRows = db.queryForList(
                    """
                    SELECT trang_thai_tai_khoan, email_verified, profile_approved, loai_han_che, khoa_den_ngay
                    FROM thanh_viens
                    WHERE user_id = ?
                    """,
                    row.buyerId()
            );
            if (buyerRows.isEmpty()) {
                viewerAccountActive = false;
            } else {
                Map<String, Object> buyer = buyerRows.getFirst();
                String accStatus = String.valueOf(buyer.get("trang_thai_tai_khoan"));
                boolean emailVerified = Boolean.TRUE.equals(buyer.get("email_verified"));
                boolean profileApproved = Boolean.TRUE.equals(buyer.get("profile_approved"));
                Instant lockedUntil = toInstant((Timestamp) buyer.get("khoa_den_ngay"));
                boolean expiredTempLock = "BI_KHOA".equals(accStatus)
                        && "KHOA_TAM_THOI".equals(buyer.get("loai_han_che"))
                        && lockedUntil != null
                        && !lockedUntil.isAfter(current);
                viewerAccountRestricted = "BI_KHOA".equals(accStatus) && !expiredTempLock;
                viewerAccountActive = emailVerified && profileApproved
                        && ("HOAT_DONG".equals(accStatus) || expiredTempLock);
            }
        }

        ReviewPolicy.Capabilities caps = ReviewPolicy.evaluateCapabilities(
                viewerIsBuyer,
                viewerAccountRestricted,
                viewerAccountActive,
                row.status(),
                row.completedAt(),
                row.reviewDeadlineAt(),
                row.noReviewBonusApplied(),
                active != null,
                activeStatus,
                moderatedAt,
                moderatorId,
                complaintStatus,
                current
        );

        boolean hasPendingModeration = active != null
                && ReviewDtos.ReviewStatus.CHO_XET.name().equals(activeStatus);
        boolean exposeReviewFields = active != null && (viewerIsBuyer
                || ReviewDtos.ReviewStatus.CHAP_NHAN.name().equals(activeStatus)
                || ReviewDtos.ReviewStatus.DA_GO.name().equals(activeStatus));

        return new OrderDtos.OrderReviewSummaryDto(
                caps.canReview(),
                caps.canEdit(),
                caps.canDelete(),
                caps.withinReviewWindow(),
                caps.reviewDeadlineAt(),
                caps.daysRemaining(),
                row.noReviewBonusApplied(),
                caps.lockReason(),
                exposeReviewFields ? (UUID) active.get("ma_danh_gia") : null,
                exposeReviewFields ? ((Number) active.get("so_sao")).intValue() : null,
                exposeReviewFields ? activeStatus : null,
                exposeReviewFields ? ((Number) active.get("version")).longValue() : null,
                hasPendingModeration
        );
    }

    private record OrderDetailRow(
            UUID id,
            UUID listingId,
            String listingTitle,
            int listedPriceVnd,
            String listingType,
            String listingStatus,
            List<String> listingImages,
            String locationName,
            UUID sellerId,
            String sellerName,
            int sellerScore,
            String sellerAvatarUrl,
            UUID buyerId,
            String buyerName,
            int buyerScore,
            String buyerAvatarUrl,
            int agreedPriceVnd,
            String status,
            String note,
            boolean scheduleConfirmed,
            Instant meetingTime,
            String meetingLocation,
            Instant proposedMeetingTime,
            String proposedMeetingLocation,
            UUID cancelledById,
            String cancelReason,
            Instant createdAt,
            Instant reservedAt,
            Instant deliveryStartedAt,
            Instant reportedDeliveredAt,
            Instant completedAt,
            Instant reviewDeadlineAt,
            boolean noReviewBonusApplied,
            Instant cancelledAt,
            Instant updatedAt,
            long version
    ) {
    }

    private List<OrderDtos.OrderItemDto> loadOrderItems(UUID orderId, UUID listingId) {
        List<OrderDtos.OrderItemDto> snapshot = db.query(
                """
                SELECT COALESCE(d.ma_vat, gdv.id) AS item_id,
                       COALESCE(d.ten, gdv.ten_vat_snapshot) AS item_name,
                       COALESCE(d.tinh_trang, gdv.tinh_trang_snapshot) AS item_condition,
                       COALESCE(d.trang_thai, 'DA_XOA') AS item_status,
                       d.hinh_anh,
                       gdv.giu_hieu_luc
                FROM giao_dich_do_vat gdv
                LEFT JOIN do_vats d ON d.ma_vat = gdv.ma_vat
                WHERE gdv.ma_giao_dich = ?
                ORDER BY COALESCE(d.ma_vat, gdv.id) ASC
                """,
                (rs, rowNum) -> new OrderDtos.OrderItemDto(
                        rs.getObject("item_id", UUID.class),
                        rs.getString("item_name"),
                        rs.getString("item_condition"),
                        rs.getString("item_status"),
                        extractTextArray(rs, "hinh_anh"),
                        rs.getBoolean("giu_hieu_luc")
                ),
                orderId
        );
        if (!snapshot.isEmpty()) {
            return snapshot;
        }
        return db.query(
                """
                SELECT d.ma_vat, d.ten, d.tinh_trang, d.trang_thai, d.hinh_anh
                FROM tin_dang_do_vat tdv
                JOIN do_vats d ON d.ma_vat = tdv.ma_vat
                WHERE tdv.ma_tin = ?
                ORDER BY d.ma_vat ASC
                """,
                (rs, rowNum) -> new OrderDtos.OrderItemDto(
                        rs.getObject("ma_vat", UUID.class),
                        rs.getString("ten"),
                        rs.getString("tinh_trang"),
                        rs.getString("trang_thai"),
                        extractTextArray(rs, "hinh_anh"),
                        false
                ),
                listingId
        );
    }

    private List<OrderDtos.ScheduleProposalDto> loadScheduleProposals(
            UUID orderId,
            UUID viewerId,
            boolean isPreDeliveryActive
    ) {
        Instant current = now();
        return db.query(
                """
                SELECT lh.id, lh.ma_giao_dich, lh.nguoi_de_xuat_id, u.ho_ten AS proposer_name,
                       lh.thoi_gian_de_xuat, lh.dia_diem_de_xuat, lh.ghi_chu, lh.trang_thai,
                       lh.nguoi_phan_hoi_id, lh.thoi_diem_phan_hoi, lh.ly_do_tu_choi, lh.created_at
                FROM lich_hen_giao_dichs lh
                JOIN thanh_viens u ON u.user_id = lh.nguoi_de_xuat_id
                WHERE lh.ma_giao_dich = ?
                ORDER BY lh.created_at DESC, lh.id DESC
                """,
                (rs, rowNum) -> {
                    UUID proposedById = rs.getObject("nguoi_de_xuat_id", UUID.class);
                    String proposalStatus = rs.getString("trang_thai");
                    Instant proposedTime = toInstant(rs.getTimestamp("thoi_gian_de_xuat"));
                    boolean isPendingForOther = isPreDeliveryActive
                            && OrderDtos.ScheduleProposalStatus.CHO_XAC_NHAN.name().equals(proposalStatus)
                            && !proposedById.equals(viewerId);
                    boolean canConfirm = isPendingForOther
                            && proposedTime != null
                            && !proposedTime.isBefore(current);
                    return new OrderDtos.ScheduleProposalDto(
                            rs.getObject("id", UUID.class),
                            rs.getObject("ma_giao_dich", UUID.class),
                            proposedById,
                            rs.getString("proposer_name"),
                            proposedTime,
                            rs.getString("dia_diem_de_xuat"),
                            rs.getString("ghi_chu"),
                            proposalStatus,
                            rs.getObject("nguoi_phan_hoi_id", UUID.class),
                            toInstant(rs.getTimestamp("thoi_diem_phan_hoi")),
                            rs.getString("ly_do_tu_choi"),
                            toInstant(rs.getTimestamp("created_at")),
                            canConfirm,
                            isPendingForOther
                    );
                },
                orderId
        );
    }

    private OrderLookup lookupOrderOrThrow(UUID orderId) {
        List<OrderLookup> rows = db.query(
                "SELECT ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id FROM giao_dichs WHERE ma_giao_dich = ?",
                (rs, rowNum) -> new OrderLookup(
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getObject("ma_tin", UUID.class),
                        rs.getObject("nguoi_ban_id", UUID.class),
                        rs.getObject("nguoi_mua_id", UUID.class)
                ),
                orderId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "ORDER_NOT_FOUND", "Không tìm thấy giao dịch.");
        }
        return rows.getFirst();
    }

    /**
     * Mirrors {@code TransactionHandoverService.requireReadableMemberAccount}:
     * allows {@code HOAT_DONG} and {@code BI_KHOA} accounts to read their own order detail
     * while rejecting missing/{@code VO_HIEU_HOA} with 401 and {@code CHO_KICH_HOAT} with 403.
     *
     * @return {@code true} if the account may mutate orders (active or expired temp lock + verified & approved),
     *         {@code false} if read-only ({@code BI_KHOA}).
     */
    private boolean requireReadableMemberAccount(UUID userId) {
        if (userId == null) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Yêu cầu đăng nhập.");
        }
        List<Map<String, Object>> rows = db.queryForList(
                """
                SELECT trang_thai_tai_khoan, email_verified, profile_approved, loai_han_che, khoa_den_ngay
                FROM thanh_viens
                WHERE user_id = ?
                """,
                userId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Tài khoản không tồn tại.");
        }
        Map<String, Object> row = rows.getFirst();
        String status = String.valueOf(row.get("trang_thai_tai_khoan"));
        if ("VO_HIEU_HOA".equals(status)) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Tài khoản đã bị vô hiệu hóa.");
        }
        if ("CHO_KICH_HOAT".equals(status)) {
            throw new AuthFailure(403, "FORBIDDEN", "Tài khoản chưa được kích hoạt để xem giao dịch.");
        }
        boolean verified = Boolean.TRUE.equals(row.get("email_verified"))
                && Boolean.TRUE.equals(row.get("profile_approved"));
        if ("HOAT_DONG".equals(status)) {
            return verified;
        }
        if ("BI_KHOA".equals(status)) {
            Timestamp lockedUntilTs = (Timestamp) row.get("khoa_den_ngay");
            boolean expiredTempLock = "KHOA_TAM_THOI".equals(row.get("loai_han_che"))
                    && lockedUntilTs != null
                    && !lockedUntilTs.toInstant().isAfter(now());
            return expiredTempLock && verified;
        }
        return false;
    }

    private void verifyActiveMemberReadOnly(UUID userId) {
        reputationLedger.reconcileExpiredTemporaryLock(userId);
        List<Map<String, Object>> rows = db.queryForList(
                """
                SELECT user_id, diem_uy_tin, trang_thai_tai_khoan, email_verified, profile_approved,
                       khoa_den_ngay, loai_han_che, ly_do_han_che, cho_phep_khieu_nai
                FROM thanh_viens
                WHERE user_id = ?
                """,
                userId
        );
        evaluateMemberRow(rows);
    }

    private void lockAndVerifyActiveSeller(UUID sellerId) {
        List<Map<String, Object>> rows = lockMemberRowForNoKeyUpdate(sellerId);
        evaluateMemberRow(rows);
    }

    private List<Map<String, Object>> lockMemberRowForNoKeyUpdate(UUID memberId) {
        reputationLedger.reconcileExpiredTemporaryLock(memberId);
        return db.queryForList(
                """
                SELECT user_id, diem_uy_tin, trang_thai_tai_khoan, email_verified, profile_approved,
                       khoa_den_ngay, loai_han_che, ly_do_han_che, cho_phep_khieu_nai
                FROM thanh_viens
                WHERE user_id = ?
                FOR NO KEY UPDATE
                """,
                memberId
        );
    }

    private boolean lockBuyerAndSellerCanonicalForCancel(UUID buyerId, UUID sellerId) {
        if (buyerId.toString().compareTo(sellerId.toString()) < 0) {
            List<Map<String, Object>> buyerRows = lockMemberRowForNoKeyUpdate(buyerId);
            evaluateMemberRow(buyerRows);
            List<Map<String, Object>> sellerRows = lockMemberRowForNoKeyUpdate(sellerId);
            return isMemberRowActive(sellerRows);
        }
        List<Map<String, Object>> sellerRows = lockMemberRowForNoKeyUpdate(sellerId);
        boolean sellerActive = isMemberRowActive(sellerRows);
        List<Map<String, Object>> buyerRows = lockMemberRowForNoKeyUpdate(buyerId);
        evaluateMemberRow(buyerRows);
        return sellerActive;
    }

    private boolean isMemberRowActive(List<Map<String, Object>> rows) {
        if (rows.isEmpty()) {
            return false;
        }
        Map<String, Object> row = rows.getFirst();
        return "HOAT_DONG".equals(String.valueOf(row.get("trang_thai_tai_khoan")))
                && Boolean.TRUE.equals(row.get("email_verified"))
                && Boolean.TRUE.equals(row.get("profile_approved"));
    }

    private UUID lookupListingSellerIdOrThrow(UUID listingId) {
        List<UUID> rows = db.queryForList(
                "SELECT nguoi_dang_id FROM tin_dangs WHERE ma_tin = ?",
                UUID.class,
                listingId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "LISTING_NOT_FOUND", "Không tìm thấy tin đăng.");
        }
        return rows.getFirst();
    }

    private void lockMembersForKeyShareSorted(UUID first, UUID second) {
        UUID[] sorted = first.toString().compareTo(second.toString()) <= 0
                ? new UUID[]{first, second}
                : new UUID[]{second, first};
        db.query(
                con -> {
                    PreparedStatement ps = con.prepareStatement(
                            "SELECT user_id FROM thanh_viens WHERE user_id = ANY(?) ORDER BY user_id ASC FOR KEY SHARE"
                    );
                    ps.setArray(1, con.createArrayOf("uuid", sorted));
                    return ps;
                },
                rs -> {
                }
        );
    }

    private boolean isAccountActivelyAvailableReadOnly(UUID userId, Instant current) {
        List<Map<String, Object>> rows = db.queryForList(
                """
                SELECT trang_thai_tai_khoan, email_verified, profile_approved, loai_han_che, khoa_den_ngay
                FROM thanh_viens
                WHERE user_id = ?
                """,
                userId
        );
        if (rows.isEmpty()) {
            return false;
        }
        Map<String, Object> row = rows.getFirst();
        String status = String.valueOf(row.get("trang_thai_tai_khoan"));
        boolean emailVerified = Boolean.TRUE.equals(row.get("email_verified"));
        boolean profileApproved = Boolean.TRUE.equals(row.get("profile_approved"));
        if (!emailVerified || !profileApproved) {
            return false;
        }
        if ("HOAT_DONG".equals(status)) {
            return true;
        }
        if ("BI_KHOA".equals(status)) {
            String lockType = (String) row.get("loai_han_che");
            Timestamp lockedUntilTs = (Timestamp) row.get("khoa_den_ngay");
            // Respect FR-12: an expired 14-day temporary lock is effectively unlocked
            return "KHOA_TAM_THOI".equals(lockType)
                    && lockedUntilTs != null
                    && !lockedUntilTs.toInstant().isAfter(current);
        }
        return false;
    }

    private void evaluateMemberRow(List<Map<String, Object>> rows) {
        if (rows.isEmpty()) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Tài khoản không tồn tại.");
        }
        Map<String, Object> row = rows.getFirst();
        String status = String.valueOf(row.get("trang_thai_tai_khoan"));
        int score = ((Number) row.get("diem_uy_tin")).intValue();
        boolean emailVerified = Boolean.TRUE.equals(row.get("email_verified"));
        boolean profileApproved = Boolean.TRUE.equals(row.get("profile_approved"));

        if ("BI_KHOA".equals(status)) {
            Timestamp lockedUntilTs = (Timestamp) row.get("khoa_den_ngay");
            throw new AccountRestrictedFailure(new AccountRestrictedFailure.RestrictionPayload(
                    status,
                    (String) row.get("loai_han_che"),
                    (String) row.get("ly_do_han_che"),
                    lockedUntilTs != null ? lockedUntilTs.toInstant() : null,
                    Boolean.TRUE.equals(row.get("cho_phep_khieu_nai")),
                    score
            ));
        }
        if (!"HOAT_DONG".equals(status) || !emailVerified || !profileApproved) {
            throw new AuthFailure(
                    403,
                    "FORBIDDEN",
                    "Tài khoản cần được xác minh email và phê duyệt hồ sơ trước khi thực hiện giao dịch."
            );
        }
    }

    private LockedListing lockListingForUpdate(UUID listingId) {
        List<LockedListing> rows = db.query(
                """
                SELECT ma_tin, nguoi_dang_id, tieu_de, gia_vnd, hinh_thuc, trang_thai, expires_at, version
                FROM tin_dangs
                WHERE ma_tin = ?
                FOR NO KEY UPDATE
                """,
                (rs, rowNum) -> new LockedListing(
                        rs.getObject("ma_tin", UUID.class),
                        rs.getObject("nguoi_dang_id", UUID.class),
                        rs.getString("tieu_de"),
                        rs.getInt("gia_vnd"),
                        rs.getString("hinh_thuc"),
                        rs.getString("trang_thai"),
                        toInstant(rs.getTimestamp("expires_at")),
                        rs.getLong("version")
                ),
                listingId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "LISTING_NOT_FOUND", "Không tìm thấy tin đăng.");
        }
        return rows.getFirst();
    }

    private LockedOrder lockOrderForUpdate(UUID orderId) {
        List<LockedOrder> rows = db.query(
                """
                SELECT ma_giao_dich, ma_tin, nguoi_ban_id, nguoi_mua_id, gia_thoa_thuan, trang_thai,
                       ghi_chu, lich_hen_da_xac_nhan, thoi_gian_hen, dia_diem_hen,
                       thoi_gian_hen_du_kien, dia_diem_hen_du_kien,
                       nguoi_huy_id, ly_do_huy,
                       thoi_diem_tao, thoi_diem_giu_cho, thoi_diem_bat_dau_giao,
                       thoi_diem_bao_giao, thoi_diem_hoan_tat, thoi_diem_huy, updated_at, version
                FROM giao_dichs
                WHERE ma_giao_dich = ?
                FOR NO KEY UPDATE
                """,
                (rs, rowNum) -> new LockedOrder(
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getObject("ma_tin", UUID.class),
                        rs.getObject("nguoi_ban_id", UUID.class),
                        rs.getObject("nguoi_mua_id", UUID.class),
                        rs.getInt("gia_thoa_thuan"),
                        rs.getString("trang_thai"),
                        rs.getString("ghi_chu"),
                        rs.getBoolean("lich_hen_da_xac_nhan"),
                        toInstant(rs.getTimestamp("thoi_gian_hen")),
                        rs.getString("dia_diem_hen"),
                        toInstant(rs.getTimestamp("thoi_gian_hen_du_kien")),
                        rs.getString("dia_diem_hen_du_kien"),
                        rs.getObject("nguoi_huy_id", UUID.class),
                        rs.getString("ly_do_huy"),
                        toInstant(rs.getTimestamp("thoi_diem_tao")),
                        toInstant(rs.getTimestamp("thoi_diem_giu_cho")),
                        toInstant(rs.getTimestamp("thoi_diem_bat_dau_giao")),
                        toInstant(rs.getTimestamp("thoi_diem_bao_giao")),
                        toInstant(rs.getTimestamp("thoi_diem_hoan_tat")),
                        toInstant(rs.getTimestamp("thoi_diem_huy")),
                        toInstant(rs.getTimestamp("updated_at")),
                        rs.getLong("version")
                ),
                orderId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "ORDER_NOT_FOUND", "Không tìm thấy giao dịch.");
        }
        return rows.getFirst();
    }

    private ScheduleProposalRow lockProposalForUpdate(UUID orderId, UUID proposalId) {
        List<ScheduleProposalRow> rows = db.query(
                """
                SELECT lh.id, lh.ma_giao_dich, lh.nguoi_de_xuat_id, u.ho_ten AS proposer_name,
                       lh.thoi_gian_de_xuat, lh.dia_diem_de_xuat, lh.ghi_chu, lh.trang_thai,
                       lh.nguoi_phan_hoi_id, lh.thoi_diem_phan_hoi, lh.ly_do_tu_choi, lh.created_at
                FROM lich_hen_giao_dichs lh
                JOIN thanh_viens u ON u.user_id = lh.nguoi_de_xuat_id
                WHERE lh.id = ? AND lh.ma_giao_dich = ?
                FOR NO KEY UPDATE OF lh
                """,
                (rs, rowNum) -> new ScheduleProposalRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getObject("nguoi_de_xuat_id", UUID.class),
                        rs.getString("proposer_name"),
                        toInstant(rs.getTimestamp("thoi_gian_de_xuat")),
                        rs.getString("dia_diem_de_xuat"),
                        rs.getString("ghi_chu"),
                        rs.getString("trang_thai"),
                        rs.getObject("nguoi_phan_hoi_id", UUID.class),
                        toInstant(rs.getTimestamp("thoi_diem_phan_hoi")),
                        rs.getString("ly_do_tu_choi"),
                        toInstant(rs.getTimestamp("created_at"))
                ),
                proposalId,
                orderId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "SCHEDULE_PROPOSAL_NOT_FOUND", "Không tìm thấy đề xuất lịch hẹn.");
        }
        return rows.getFirst();
    }

    private List<UUID> findListingItemIdsSorted(UUID listingId) {
        return db.queryForList(
                "SELECT ma_vat FROM tin_dang_do_vat WHERE ma_tin = ? ORDER BY ma_vat ASC",
                UUID.class,
                listingId
        );
    }

    private List<UUID> findOrderItemIdsSorted(UUID orderId, UUID listingId) {
        LinkedHashSet<UUID> union = new LinkedHashSet<>();
        union.addAll(db.queryForList(
                "SELECT ma_vat FROM giao_dich_do_vat WHERE ma_giao_dich = ? AND ma_vat IS NOT NULL ORDER BY ma_vat ASC",
                UUID.class,
                orderId
        ));
        if (union.isEmpty()) {
            union.addAll(findListingItemIdsSorted(listingId));
        }
        return union.stream().sorted(Comparator.comparing(UUID::toString)).toList();
    }

    private List<LockedItem> lockItemsSorted(Collection<UUID> itemIds) {
        if (itemIds == null || itemIds.isEmpty()) {
            return List.of();
        }
        UUID[] sorted = itemIds.stream()
                .distinct()
                .sorted(Comparator.comparing(UUID::toString))
                .toArray(UUID[]::new);
        List<LockedItem> result = new ArrayList<>();
        db.query(
                con -> {
                    PreparedStatement ps = con.prepareStatement(
                            """
                            SELECT ma_vat, user_id, trang_thai, version
                            FROM do_vats
                            WHERE ma_vat = ANY(?)
                            ORDER BY ma_vat ASC
                            FOR NO KEY UPDATE
                            """
                    );
                    ps.setArray(1, con.createArrayOf("uuid", sorted));
                    return ps;
                },
                rs -> {
                    result.add(new LockedItem(
                            rs.getObject("ma_vat", UUID.class),
                            rs.getObject("user_id", UUID.class),
                            rs.getString("trang_thai"),
                            rs.getLong("version")
                    ));
                }
        );
        return result;
    }

    private void replaceOrderItems(UUID orderId, List<UUID> itemIds, boolean activeHold) {
        db.update("DELETE FROM giao_dich_do_vat WHERE ma_giao_dich = ?", orderId);
        for (UUID itemId : itemIds) {
            db.update(
                    """
                    INSERT INTO giao_dich_do_vat(ma_giao_dich, ma_vat, ten_vat_snapshot, tinh_trang_snapshot, giu_hieu_luc)
                    SELECT ?, d.ma_vat, d.ten, d.tinh_trang, ?
                    FROM do_vats d
                    WHERE d.ma_vat = ?
                    """,
                    orderId,
                    activeHold,
                    itemId
            );
        }
    }

    private int countActiveReservationsForListing(UUID listingId) {
        Integer count = db.queryForObject(
                """
                SELECT COUNT(*)
                FROM giao_dichs
                WHERE ma_tin = ?
                  AND trang_thai IN ('GIU_CHO', 'DANG_GIAO', 'CHO_XAC_NHAN', 'CHO_XU_LY')
                """,
                Integer.class,
                listingId
        );
        return count != null ? count : 0;
    }

    private boolean hasActiveItemHold(UUID itemId) {
        Integer count = db.queryForObject(
                "SELECT COUNT(*) FROM giao_dich_do_vat WHERE ma_vat = ? AND giu_hieu_luc = TRUE",
                Integer.class,
                itemId
        );
        return count != null && count > 0;
    }

    private void bumpUnreleasedItemsVersion(List<UUID> orderItemIds, List<UUID> releasedItems, Timestamp tsNow) {
        List<UUID> unbumpedItems = orderItemIds.stream()
                .filter(id -> !releasedItems.contains(id))
                .toList();
        if (unbumpedItems.isEmpty()) {
            return;
        }
        UUID[] unbumpedArr = unbumpedItems.toArray(new UUID[0]);
        db.update(con -> {
            PreparedStatement ps = con.prepareStatement(
                    "UPDATE do_vats SET version = version + 1, updated_at = ? WHERE ma_vat = ANY(?)"
            );
            ps.setTimestamp(1, tsNow);
            ps.setArray(2, con.createArrayOf("uuid", unbumpedArr));
            return ps;
        });
    }

    private boolean areAllListingItemsAvailable(UUID listingId) {
        Integer totalItems = db.queryForObject(
                "SELECT COUNT(*) FROM tin_dang_do_vat WHERE ma_tin = ?",
                Integer.class,
                listingId
        );
        if (totalItems == null || totalItems == 0) {
            return false;
        }
        Integer unavailable = db.queryForObject(
                """
                SELECT COUNT(*)
                FROM tin_dang_do_vat tdv
                JOIN do_vats d ON d.ma_vat = tdv.ma_vat
                WHERE tdv.ma_tin = ?
                  AND d.trang_thai <> 'KHA_DUNG'
                """,
                Integer.class,
                listingId
        );
        return unavailable == null || unavailable == 0;
    }

    private Integer findEffectiveConversationAgreedPrice(UUID listingId, UUID buyerId, UUID sellerId, int listingPriceVnd) {
        if (listingPriceVnd <= 0) {
            return null;
        }
        List<Integer> prices = db.query(
                """
                SELECT gia_thoa_thuan
                FROM hoi_thoais
                WHERE ma_tin = ? AND nguoi_mua_id = ? AND nguoi_ban_id = ?
                LIMIT 1
                """,
                (rs, rowNum) -> (Integer) rs.getObject("gia_thoa_thuan"),
                listingId,
                buyerId,
                sellerId
        );
        if (prices.isEmpty()) {
            return null;
        }
        Integer raw = prices.getFirst();
        if (raw == null || raw <= 0 || raw > listingPriceVnd) {
            return null;
        }
        return raw;
    }

    private static String formatVndForMessage(int amount) {
        return String.format(Locale.ROOT, "%,d", amount).replace(',', '.') + "đ";
    }

    private String loadDisplayName(UUID userId) {
        List<String> names = db.queryForList(
                "SELECT ho_ten FROM thanh_viens WHERE user_id = ?",
                String.class,
                userId
        );
        return names.isEmpty() ? "Thành viên" : names.getFirst();
    }

    private static String normalizeRoleFilter(String rawRole) {
        if (rawRole == null || rawRole.isBlank()) {
            return "ALL";
        }
        String normalized = rawRole.strip().toUpperCase(Locale.ROOT);
        if (!"ALL".equals(normalized) && !"BUYER".equals(normalized) && !"SELLER".equals(normalized)) {
            throw new AuthFailure(400, "INVALID_INPUT", "Bộ lọc vai trò không hợp lệ (chỉ chấp nhận ALL, BUYER, SELLER).");
        }
        return normalized;
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }

    private static List<String> extractTextArray(ResultSet rs, String column) throws SQLException {
        Array arr = rs.getArray(column);
        if (arr == null) {
            return List.of();
        }
        Object raw = arr.getArray();
        if (raw instanceof String[] strings) {
            List<String> result = new ArrayList<>(strings.length);
            for (String s : strings) {
                if (s != null) {
                    result.add(s);
                }
            }
            return List.copyOf(result);
        }
        return List.of();
    }

    private TransactionDtos.HandoverOtpDto loadOrderHandoverOtp(
            UUID orderId,
            boolean isSeller,
            boolean viewerMutable,
            Instant current
    ) {
        List<OrderOtpRow> rows = db.query(
                """
                SELECT id, otp_ciphertext, thoi_diem_phat, thoi_diem_het_han,
                       so_lan_thu_sai, so_lan_thu_toi_da, da_dung, bi_vo_hieu, ly_do_vo_hieu
                FROM ma_xac_nhan_otp
                WHERE ma_giao_dich = ?
                ORDER BY (NOT da_dung AND NOT bi_vo_hieu) DESC, thoi_diem_phat DESC, id DESC
                LIMIT 1
                """,
                (rs, rowNum) -> new OrderOtpRow(
                        rs.getObject("id", UUID.class),
                        rs.getString("otp_ciphertext"),
                        rs.getTimestamp("thoi_diem_phat").toInstant(),
                        rs.getTimestamp("thoi_diem_het_han").toInstant(),
                        rs.getInt("so_lan_thu_sai"),
                        rs.getInt("so_lan_thu_toi_da"),
                        rs.getBoolean("da_dung"),
                        rs.getBoolean("bi_vo_hieu"),
                        rs.getString("ly_do_vo_hieu")
                ),
                orderId
        );
        if (rows.isEmpty()) {
            return null;
        }
        OrderOtpRow latest = rows.getFirst();
        Integer totalOtpObj = db.queryForObject(
                "SELECT COUNT(*) FROM ma_xac_nhan_otp WHERE ma_giao_dich = ?",
                Integer.class,
                orderId
        );
        int reissueCount = Math.max(0, (totalOtpObj != null ? totalOtpObj : 0) - 1);
        String otpStatus;
        if (latest.used()) {
            otpStatus = "USED";
        } else if (latest.attemptsUsed() >= latest.maxAttempts()
                || "VUOT_SO_LAN_SAI".equals(latest.invalidationReason())) {
            otpStatus = "EXHAUSTED";
        } else if ("HET_HAN".equals(latest.invalidationReason())) {
            otpStatus = "EXPIRED";
        } else if (latest.invalidated()) {
            otpStatus = "INVALIDATED";
        } else if (!latest.expiresAt().isAfter(current)) {
            otpStatus = "EXPIRED";
        } else {
            otpStatus = "ACTIVE";
        }
        boolean otpIsActive = "ACTIVE".equals(otpStatus);
        long remainingSeconds = otpIsActive && latest.expiresAt().isAfter(current)
                ? (long) Math.ceil(java.time.Duration.between(current, latest.expiresAt()).toMillis() / 1000.0)
                : 0L;
        int remainingAttempts = Math.max(0, latest.maxAttempts() - latest.attemptsUsed());
        // STRICTLY Seller + active mutable account + ACTIVE OTP only; Buyer NEVER sees inAppCode.
        String inAppCode = (isSeller && viewerMutable && otpIsActive)
                ? otpCrypto.decryptCode(latest.id(), orderId, latest.otpCiphertext())
                : null;

        return new TransactionDtos.HandoverOtpDto(
                latest.id(),
                otpStatus,
                latest.issuedAt(),
                latest.expiresAt(),
                remainingSeconds,
                otpTtlSeconds,
                reissueCount,
                latest.attemptsUsed(),
                latest.maxAttempts(),
                remainingAttempts,
                inAppCode
        );
    }

    private record OrderOtpRow(
            UUID id,
            String otpCiphertext,
            Instant issuedAt,
            Instant expiresAt,
            int attemptsUsed,
            int maxAttempts,
            boolean used,
            boolean invalidated,
            String invalidationReason
    ) {
    }
}
