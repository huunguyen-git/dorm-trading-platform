package com.dormtrading.order;

import com.dormtrading.catalog.ListingValidation;
import com.dormtrading.catalog.listing.ListingUpdatedWithPendingRequestsEvent;
import com.dormtrading.iam.auth.AuthFailure;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * In-app notification persistence, mobile push fan-out, and unread badge summary.
 */
@Service
@Transactional
public class OrderNotificationService {

    private final JdbcTemplate db;
    private final Clock clock;
    private final ExpoPushSender expoPushSender;

    @Autowired
    public OrderNotificationService(JdbcTemplate db, Clock clock, ExpoPushSender expoPushSender) {
        this.db = db;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.expoPushSender = expoPushSender;
    }

    public OrderNotificationService(JdbcTemplate db, Clock clock) {
        this(db, clock, null);
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    public void notifyUser(
            UUID recipientId,
            OrderDtos.NotificationType type,
            String title,
            String message,
            UUID listingId,
            UUID orderId
    ) {
        if (recipientId == null || type == null) {
            return;
        }
        UUID eventId = db.queryForObject(
                """
                INSERT INTO thong_baos(nguoi_nhan_id, loai, tieu_de, noi_dung, ma_tin, ma_giao_dich, da_doc, created_at)
                VALUES (?, ?, ?, ?, ?, ?, FALSE, ?)
                RETURNING id
                """,
                UUID.class,
                recipientId,
                type.name(),
                title,
                message,
                listingId,
                orderId,
                Timestamp.from(now())
        );

        if (expoPushSender != null) {
            Map<String, String> pushData = new LinkedHashMap<>();
            pushData.put("type", type.name());
            if (listingId != null) {
                pushData.put("listingId", listingId.toString());
            }
            if (orderId != null) {
                pushData.put("orderId", orderId.toString());
            }
            String channel = type.name().startsWith("REVIEW_") ? "general" : "orders";
            expoPushSender.enqueue(eventId, recipientId, channel, pushData);
        }
    }

    /**
     * Consumer for P2-01 {@link ListingUpdatedWithPendingRequestsEvent}: notifies every buyer
     * currently waiting on a pending YEU_CAU order for that listing so they can review updated terms.
     */
    @EventListener
    public void onListingUpdatedWithPendingRequests(ListingUpdatedWithPendingRequestsEvent event) {
        if (event == null || event.listingId() == null) {
            return;
        }
        List<String> titles = db.queryForList(
                "SELECT tieu_de FROM tin_dangs WHERE ma_tin = ?",
                String.class,
                event.listingId()
        );
        String listingTitle = titles.isEmpty() ? "Tin đăng" : titles.getFirst();

        List<PendingBuyerOrder> pendingOrders = db.query(
                """
                SELECT ma_giao_dich, nguoi_mua_id
                FROM giao_dichs
                WHERE ma_tin = ?
                  AND trang_thai = 'YEU_CAU'
                ORDER BY thoi_diem_tao ASC
                """,
                (rs, rowNum) -> new PendingBuyerOrder(
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getObject("nguoi_mua_id", UUID.class)
                ),
                event.listingId()
        );

        List<UUID> currentListingItems = db.queryForList(
                "SELECT ma_vat FROM tin_dang_do_vat WHERE ma_tin = ? ORDER BY ma_vat ASC",
                UUID.class,
                event.listingId()
        );

        Timestamp createdAt = Timestamp.from(event.occurredAt() != null ? event.occurredAt() : now());
        for (PendingBuyerOrder pending : pendingOrders) {
            // Keep pending YEU_CAU item snapshot synchronized with updated listing items (giu_hieu_luc remains FALSE)
            db.update(
                    "DELETE FROM giao_dich_do_vat WHERE ma_giao_dich = ? AND giu_hieu_luc = FALSE",
                    pending.orderId()
            );
            for (UUID itemId : currentListingItems) {
                db.update(
                        """
                        INSERT INTO giao_dich_do_vat(ma_giao_dich, ma_vat, ten_vat_snapshot, tinh_trang_snapshot, giu_hieu_luc)
                        SELECT ?, d.ma_vat, d.ten, d.tinh_trang, FALSE
                        FROM do_vats d
                        WHERE d.ma_vat = ?
                        ON CONFLICT DO NOTHING
                        """,
                        pending.orderId(),
                        itemId
                );
            }

            // Bump pending order version so stale /accept requests with old expectedVersion receive 409 VERSION_CONFLICT
            db.update(
                    """
                    UPDATE giao_dichs
                    SET version = version + 1,
                        updated_at = ?
                    WHERE ma_giao_dich = ?
                      AND trang_thai = 'YEU_CAU'
                    """,
                    createdAt,
                    pending.orderId()
            );

            UUID eventId = db.queryForObject(
                    """
                    INSERT INTO thong_baos(nguoi_nhan_id, loai, tieu_de, noi_dung, ma_tin, ma_giao_dich, da_doc, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, FALSE, ?)
                    RETURNING id
                    """,
                    UUID.class,
                    pending.buyerId(),
                    OrderDtos.NotificationType.LISTING_UPDATED_WITH_PENDING_REQUEST.name(),
                    "Tin bạn đang giữ chỗ vừa cập nhật",
                    "Người bán vừa sửa thông tin \"" + listingTitle + "\". Xem lại trước khi chốt giữ chỗ nhé.",
                    event.listingId(),
                    pending.orderId(),
                    createdAt
            );

            if (expoPushSender != null) {
                expoPushSender.enqueue(
                        eventId,
                        pending.buyerId(),
                        "orders",
                        Map.of(
                                "type", OrderDtos.NotificationType.LISTING_UPDATED_WITH_PENDING_REQUEST.name(),
                                "listingId", event.listingId().toString(),
                                "orderId", pending.orderId().toString()
                        )
                );
            }
        }
    }

    @Transactional(readOnly = true)
    public OrderDtos.NotificationsPageDto listNotifications(UUID userId, boolean unreadOnly, int page, int size) {
        int validPage = ListingValidation.validatePage(page);
        int validSize = ListingValidation.validateSize(size);

        String whereClause = unreadOnly ? "WHERE nguoi_nhan_id = ? AND da_doc = FALSE" : "WHERE nguoi_nhan_id = ?";
        Long total = db.queryForObject(
                "SELECT COUNT(*) FROM thong_baos " + whereClause,
                Long.class,
                userId
        );
        long totalElements = total != null ? total : 0L;

        Long unread = db.queryForObject(
                "SELECT COUNT(*) FROM thong_baos WHERE nguoi_nhan_id = ? AND da_doc = FALSE",
                Long.class,
                userId
        );
        long unreadCount = unread != null ? unread : 0L;

        List<OrderDtos.NotificationDto> items = db.query(
                "SELECT id, loai, tieu_de, noi_dung, ma_tin, ma_giao_dich, da_doc, created_at "
                        + "FROM thong_baos "
                        + whereClause
                        + " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
                (rs, rowNum) -> new OrderDtos.NotificationDto(
                        rs.getObject("id", UUID.class),
                        rs.getString("loai"),
                        rs.getString("tieu_de"),
                        rs.getString("noi_dung"),
                        rs.getObject("ma_tin", UUID.class),
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getBoolean("da_doc"),
                        rs.getTimestamp("created_at").toInstant()
                ),
                userId,
                validSize,
                (long) validPage * validSize
        );

        int totalPages = ListingValidation.calculateTotalPages(totalElements, validSize);
        return new OrderDtos.NotificationsPageDto(items, unreadCount, validPage, validSize, totalElements, totalPages);
    }

    public OrderDtos.NotificationDto markAsRead(UUID userId, UUID notificationId) {
        List<OrderDtos.NotificationDto> rows = db.query(
                """
                UPDATE thong_baos
                SET da_doc = TRUE
                WHERE id = ? AND nguoi_nhan_id = ?
                RETURNING id, loai, tieu_de, noi_dung, ma_tin, ma_giao_dich, da_doc, created_at
                """,
                (rs, rowNum) -> new OrderDtos.NotificationDto(
                        rs.getObject("id", UUID.class),
                        rs.getString("loai"),
                        rs.getString("tieu_de"),
                        rs.getString("noi_dung"),
                        rs.getObject("ma_tin", UUID.class),
                        rs.getObject("ma_giao_dich", UUID.class),
                        rs.getBoolean("da_doc"),
                        rs.getTimestamp("created_at").toInstant()
                ),
                notificationId,
                userId
        );
        if (rows.isEmpty()) {
            throw new AuthFailure(404, "NOTIFICATION_NOT_FOUND", "Không tìm thấy thông báo.");
        }
        return rows.getFirst();
    }

    public int markAllAsRead(UUID userId) {
        return db.update(
                "UPDATE thong_baos SET da_doc = TRUE WHERE nguoi_nhan_id = ? AND da_doc = FALSE",
                userId
        );
    }

    public void registerPushToken(UUID userId, UUID sessionId, String rawToken, String rawPlatform) {
        String token = rawToken != null ? rawToken.strip() : "";
        if (!ExpoPushSender.isValidExpoToken(token)) {
            throw new AuthFailure(400, "INVALID_PUSH_TOKEN", "Mã thiết bị nhận thông báo không hợp lệ.");
        }
        String platform = (rawPlatform != null && !rawPlatform.isBlank())
                ? rawPlatform.strip().toLowerCase(Locale.ROOT)
                : "android";
        if (platform.length() > 20) {
            platform = platform.substring(0, 20);
        }
        Timestamp tsNow = Timestamp.from(now());
        // Serialize registration with logout and simultaneous token rotation on this session.
        List<UUID> activeSessions = db.queryForList("""
                SELECT id FROM auth_session
                WHERE id = ? AND user_id = ? AND client = 'mobile' AND NOT revoked AND expires_at > ?
                FOR NO KEY UPDATE
                """, UUID.class, sessionId, userId, tsNow);
        if (activeSessions.isEmpty()) {
            throw new AuthFailure(403, "INVALID_PUSH_SESSION", "Cần phiên đăng nhập trên điện thoại để nhận thông báo.");
        }
        db.update("DELETE FROM thiet_bi_thong_bao WHERE session_id = ? AND expo_push_token <> ?", sessionId, token);
        db.update(
                """
                INSERT INTO thiet_bi_thong_bao(user_id, session_id, expo_push_token, platform, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (expo_push_token)
                DO UPDATE SET id = EXCLUDED.id,
                              user_id = EXCLUDED.user_id,
                              session_id = EXCLUDED.session_id,
                              platform = EXCLUDED.platform,
                              updated_at = EXCLUDED.updated_at
                """,
                userId,
                sessionId,
                token,
                platform,
                tsNow,
                tsNow
        );
    }

    public void unregisterPushToken(UUID userId, UUID sessionId, String rawToken) {
        if (userId == null || rawToken == null || rawToken.isBlank()) {
            return;
        }
        db.update(
                "DELETE FROM thiet_bi_thong_bao WHERE user_id = ? AND session_id = ? AND expo_push_token = ?",
                userId,
                sessionId,
                rawToken.strip()
        );
    }

    @Transactional(readOnly = true)
    public OrderDtos.BadgeSummaryDto getBadgeSummary(UUID userId) {
        if (userId == null) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Yêu cầu đăng nhập.");
        }
        Long unreadNotificationsObj = db.queryForObject(
                "SELECT COUNT(*) FROM thong_baos WHERE nguoi_nhan_id = ? AND da_doc = FALSE",
                Long.class,
                userId
        );
        Long unreadMessagesObj = db.queryForObject(
                """
                SELECT COUNT(*)
                FROM tin_nhans m
                JOIN hoi_thoais h ON h.ma_hoi_thoai = m.ma_hoi_thoai
                WHERE (h.nguoi_mua_id = ? OR h.nguoi_ban_id = ?)
                  AND m.nguoi_gui_id <> ?
                  AND m.thoi_diem_gui > CASE
                      WHEN h.nguoi_mua_id = ? THEN h.buyer_last_read_at
                      ELSE h.seller_last_read_at
                  END
                """,
                Long.class,
                userId,
                userId,
                userId,
                userId
        );
        Long pendingOrdersObj = db.queryForObject(
                """
                SELECT COUNT(*)
                FROM giao_dichs g
                WHERE (g.nguoi_ban_id = ? AND g.trang_thai = 'YEU_CAU')
                   OR (
                       (g.nguoi_ban_id = ? OR g.nguoi_mua_id = ?)
                       AND g.trang_thai IN ('GIU_CHO', 'DANG_GIAO')
                       AND g.thoi_diem_bao_giao IS NULL
                       AND EXISTS (
                           SELECT 1 FROM lich_hen_giao_dichs lh
                           WHERE lh.ma_giao_dich = g.ma_giao_dich
                             AND lh.trang_thai = 'CHO_XAC_NHAN'
                             AND lh.nguoi_de_xuat_id <> ?
                       )
                   )
                """,
                Long.class,
                userId,
                userId,
                userId,
                userId
        );
        Timestamp overdueCutoff = Timestamp.from(now().minus(24, ChronoUnit.HOURS));
        Long pendingTransactionsObj = db.queryForObject(
                """
                SELECT COUNT(*)
                FROM giao_dichs g
                WHERE (g.nguoi_ban_id = ? AND g.trang_thai = 'DANG_GIAO')
                   OR (g.nguoi_mua_id = ? AND g.trang_thai = 'CHO_XAC_NHAN'
                       AND (g.thoi_diem_bao_giao IS NULL OR g.thoi_diem_bao_giao > ?))
                   OR (
                       (g.nguoi_ban_id = ? OR g.nguoi_mua_id = ?)
                       AND g.trang_thai IN ('CHO_XAC_NHAN', 'CHO_XU_LY')
                       AND EXISTS (
                           SELECT 1 FROM yeu_cau_huy_giao_dichs yc
                           WHERE yc.ma_giao_dich = g.ma_giao_dich
                             AND yc.trang_thai = 'CHO_XAC_NHAN'
                             AND yc.nguoi_yeu_cau_id <> ?
                       )
                   )
                """,
                Long.class,
                userId,
                userId,
                overdueCutoff,
                userId,
                userId,
                userId
        );
        Long pendingSellerRequestsObj = db.queryForObject(
                "SELECT COUNT(*) FROM giao_dichs WHERE nguoi_ban_id = ? AND trang_thai = 'YEU_CAU'",
                Long.class,
                userId
        );

        long unreadNotifications = unreadNotificationsObj != null ? unreadNotificationsObj : 0L;
        long unreadMessages = unreadMessagesObj != null ? unreadMessagesObj : 0L;

        OrderDtos.LatestNotificationHint latestNotification = null;
        if (unreadNotifications > 0) {
            List<OrderDtos.LatestNotificationHint> latestRows = db.query(
                    """
                    SELECT id, loai, tieu_de, noi_dung, ma_tin, ma_giao_dich, created_at
                    FROM thong_baos
                    WHERE nguoi_nhan_id = ? AND da_doc = FALSE
                    ORDER BY created_at DESC, id DESC
                    LIMIT 1
                    """,
                    (rs, rowNum) -> new OrderDtos.LatestNotificationHint(
                            rs.getObject("id", UUID.class),
                            rs.getString("loai"),
                            rs.getString("tieu_de"),
                            rs.getString("noi_dung"),
                            rs.getObject("ma_tin", UUID.class),
                            rs.getObject("ma_giao_dich", UUID.class),
                            rs.getTimestamp("created_at").toInstant()
                    ),
                    userId
            );
            if (!latestRows.isEmpty()) {
                latestNotification = latestRows.getFirst();
            }
        }

        OrderDtos.LatestMessageHint latestUnreadMessage = null;
        if (unreadMessages > 0) {
            List<OrderDtos.LatestMessageHint> msgRows = db.query(
                    """
                    SELECT m.ma_tin_nhan, m.ma_hoi_thoai, h.ma_tin, m.thoi_diem_gui
                    FROM tin_nhans m
                    JOIN hoi_thoais h ON h.ma_hoi_thoai = m.ma_hoi_thoai
                    WHERE (h.nguoi_mua_id = ? OR h.nguoi_ban_id = ?)
                      AND m.nguoi_gui_id <> ?
                      AND m.thoi_diem_gui > CASE
                          WHEN h.nguoi_mua_id = ? THEN h.buyer_last_read_at
                          ELSE h.seller_last_read_at
                      END
                    ORDER BY m.thoi_diem_gui DESC, m.sequence_no DESC, m.ma_tin_nhan DESC
                    LIMIT 1
                    """,
                    (rs, rowNum) -> new OrderDtos.LatestMessageHint(
                            rs.getObject("ma_tin_nhan", UUID.class),
                            rs.getObject("ma_hoi_thoai", UUID.class),
                            rs.getObject("ma_tin", UUID.class),
                            rs.getTimestamp("thoi_diem_gui").toInstant()
                    ),
                    userId,
                    userId,
                    userId,
                    userId
            );
            if (!msgRows.isEmpty()) {
                latestUnreadMessage = msgRows.getFirst();
            }
        }

        return new OrderDtos.BadgeSummaryDto(
                unreadNotifications,
                unreadMessages,
                pendingOrdersObj != null ? pendingOrdersObj : 0L,
                pendingTransactionsObj != null ? pendingTransactionsObj : 0L,
                pendingSellerRequestsObj != null ? pendingSellerRequestsObj : 0L,
                latestNotification,
                latestUnreadMessage
        );
    }

    private record PendingBuyerOrder(UUID orderId, UUID buyerId) {
    }
}
