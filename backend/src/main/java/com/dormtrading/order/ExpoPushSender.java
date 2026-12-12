package com.dormtrading.order;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Gửi thông báo đẩy qua Expo Push API (FCM/APNs) sau khi giao dịch CSDL commit thành công.
 * Không bao giờ làm chậm hoặc lỗi request nghiệp vụ chính.
 */
@Service
public class ExpoPushSender {

    private static final Logger log = LoggerFactory.getLogger(ExpoPushSender.class);
    private static final URI EXPO_PUSH_URI = URI.create("https://exp.host/--/api/v2/push/send");

    private final JdbcTemplate db;
    private final Clock clock;
    private final ObjectMapper objectMapper;
    private final boolean enabled;
    private final HttpClient httpClient;
    private final Executor executor;

    @Autowired
    public ExpoPushSender(
            JdbcTemplate db,
            ObjectMapper objectMapper,
            Clock clock,
            @Value("${app.notifications.expo-push-enabled:true}") boolean enabled
    ) {
        this(db, objectMapper, clock, enabled, HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3)).build(), Executors.newSingleThreadExecutor(r -> {
                    Thread t = new Thread(r, "unipass-push-sender");
                    t.setDaemon(true);
                    return t;
                }));
    }

    ExpoPushSender(JdbcTemplate db, ObjectMapper objectMapper, Clock clock, boolean enabled,
            HttpClient httpClient, Executor executor) {
        this.db = db;
        this.objectMapper = objectMapper;
        this.clock = clock;
        this.enabled = enabled;
        this.httpClient = httpClient;
        this.executor = executor;
    }

    public static boolean isValidExpoToken(String token) {
        if (token == null) {
            return false;
        }
        String trimmed = token.strip();
        return trimmed.length() <= 255
                && (trimmed.startsWith("ExponentPushToken[") || trimmed.startsWith("ExpoPushToken["))
                && trimmed.endsWith("]");
    }

    public void sendAfterCommit(
            UUID recipientId,
            String channelId,
            Map<String, String> data
    ) {
        if (!enabled || recipientId == null) {
            return;
        }
        Runnable task = () -> executor.execute(() -> dispatchToUser(recipientId, channelId, data));
        if (TransactionSynchronizationManager.isActualTransactionActive()
                && TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    task.run();
                }
            });
        } else {
            task.run();
        }
    }

    private void dispatchToUser(
            UUID recipientId,
            String channelId,
            Map<String, String> data
    ) {
        try {
            List<UUID> deviceIds = db.queryForList(
                    "SELECT id FROM thiet_bi_thong_bao WHERE user_id = ?", UUID.class, recipientId);
            for (UUID deviceId : deviceIds) {
                var devices = db.query("""
                        SELECT d.expo_push_token, d.session_id
                        FROM thiet_bi_thong_bao d
                        JOIN auth_session s ON s.id = d.session_id AND s.user_id = d.user_id
                        JOIN thanh_viens u ON u.user_id = d.user_id
                        WHERE d.id = ? AND d.user_id = ? AND s.client = 'mobile'
                          AND NOT s.revoked AND s.expires_at > ?
                          AND u.trang_thai_tai_khoan = 'HOAT_DONG' AND u.email_verified AND u.profile_approved
                        """, (rs, n) -> new Device(rs.getString(1), rs.getObject(2, UUID.class)),
                        deviceId, recipientId, Timestamp.from(clock.instant()));
                if (!devices.isEmpty() && isValidExpoToken(devices.getFirst().token())) {
                    sendSingle(deviceId, devices.getFirst(), channelId, data);
                }
            }
        } catch (Exception ex) {
            log.debug("Skipping push delivery for recipient {}: {}", recipientId, ex.getMessage());
        }
    }

    private void sendSingle(
            UUID deviceId,
            Device device,
            String channelId,
            Map<String, String> data
    ) {
        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("to", device.token());
            payload.put("title", "UniPass");
            payload.put("body", "messages".equals(channelId) ? "Bạn có cập nhật trong hộp thư." : "Bạn có thông báo mới.");
            payload.put("sound", "default");
            payload.put("priority", "high");
            payload.put("channelId", channelId != null && !channelId.isBlank() ? channelId : "orders");
            Map<String, String> route = data == null ? new LinkedHashMap<>() : new LinkedHashMap<>(data);
            route.put("sessionId", device.sessionId().toString());
            payload.put("data", route);
            String json = objectMapper.writeValueAsString(payload);
            HttpRequest request = HttpRequest.newBuilder(EXPO_PUSH_URI)
                    .timeout(Duration.ofSeconds(4))
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 200 && response.statusCode() < 300 && response.body() != null) {
                JsonNode root = objectMapper.readTree(response.body());
                JsonNode dataNode = root.path("data");
                if ("error".equals(dataNode.path("status").asText())
                        && "DeviceNotRegistered".equals(dataNode.path("details").path("error").asText())) {
                    db.update("DELETE FROM thiet_bi_thong_bao WHERE id = ?", deviceId);
                }
            }
        } catch (Exception ex) {
            log.debug("Expo push request failed: {}", ex.getMessage());
        }
    }

    private record Device(String token, UUID sessionId) {}
}
