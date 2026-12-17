package com.dormtrading.order;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class ExpoPushSender {
    private static final Logger log = LoggerFactory.getLogger(ExpoPushSender.class);
    private static final URI SEND = URI.create("https://exp.host/--/api/v2/push/send");
    private static final URI RECEIPTS = URI.create("https://exp.host/--/api/v2/push/getReceipts");
    private static final Duration RECEIPT_DELAY = Duration.ofMinutes(15);
    private static final int MAX_SEND_ATTEMPTS = 8;
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final Clock clock;
    private final boolean enabled;
    private final String expoAccessToken;
    private final HttpClient http;
    private final AtomicBoolean processing = new AtomicBoolean();
    private final ExecutorService worker = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "expo-push-outbox");
        thread.setDaemon(true);
        return thread;
    });

    @Autowired
    public ExpoPushSender(JdbcTemplate db, ObjectMapper json, Clock clock,
            @Value("${app.notifications.expo-push-enabled:true}") boolean enabled,
            @Value("${app.notifications.expo-access-token:}") String expoAccessToken) {
        this(db, json, clock, enabled, expoAccessToken,
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build());
    }

    ExpoPushSender(JdbcTemplate db, ObjectMapper json, Clock clock, boolean enabled, HttpClient http) {
        this(db, json, clock, enabled, "", http);
    }

    ExpoPushSender(JdbcTemplate db, ObjectMapper json, Clock clock, boolean enabled, String expoAccessToken, HttpClient http) {
        this.db = db;
        this.json = json;
        this.clock = clock;
        this.enabled = enabled;
        this.expoAccessToken = expoAccessToken != null ? expoAccessToken.strip() : "";
        this.http = http;
    }

    public static boolean isValidExpoToken(String token) {
        if (token == null) return false;
        String trimmed = token.strip();
        return trimmed.length() <= 255
                && (trimmed.startsWith("ExponentPushToken[") || trimmed.startsWith("ExpoPushToken["))
                && trimmed.endsWith("]");
    }

    /** Called in the transaction that persists the notification or chat message. */
    public void enqueue(UUID eventId, UUID recipient, String channel, Map<String, String> route) {
        if (!enabled) return;
        Timestamp now = Timestamp.from(clock.instant());
        db.update("""
                INSERT INTO push_outbox(event_id, session_id, channel, route, next_attempt_at)
                SELECT ?, d.session_id, ?, CAST(? AS jsonb), ?
                FROM thiet_bi_thong_bao d
                JOIN auth_session s ON s.id = d.session_id AND s.user_id = d.user_id
                WHERE d.user_id = ? AND s.client = 'mobile' AND NOT s.revoked AND s.expires_at > ?
                ON CONFLICT (event_id, session_id) DO NOTHING
                """, eventId, channel, json.valueToTree(route).toString(), now, recipient, now);
    }

    @Scheduled(fixedDelayString = "${app.notifications.expo-push-poll-ms:3000}")
    void scheduleWork() {
        if (!enabled || !processing.compareAndSet(false, true)) return;
        try {
            worker.execute(() -> {
                try {
                    processDue();
                } catch (RuntimeException ex) {
                    log.warn("Push outbox run failed ({})", ex.getClass().getSimpleName());
                } finally {
                    processing.set(false);
                }
            });
        } catch (RejectedExecutionException ex) {
            processing.set(false);
        }
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    public void processDue() {
        if (!enabled) return;
        Instant now = clock.instant();
        UUID lease = UUID.randomUUID();
        List<Delivery> jobs = db.query("""
                WITH ready AS (
                    SELECT event_id, session_id FROM push_outbox
                    WHERE state IN ('SEND', 'RECEIPT') AND next_attempt_at <= ?
                      AND (lease_until IS NULL OR lease_until <= ?)
                    ORDER BY next_attempt_at, event_id, session_id LIMIT 12 FOR UPDATE SKIP LOCKED
                )
                UPDATE push_outbox p SET lease_id = ?, lease_until = ?
                FROM ready WHERE ready.event_id = p.event_id AND ready.session_id = p.session_id
                RETURNING p.event_id, p.session_id, p.channel, p.route, p.send_attempts,
                          p.ticket_id, p.ticket_device_id, p.ticketed_at
                """, (rs, n) -> new Delivery(rs.getObject("event_id", UUID.class),
                    rs.getObject("session_id", UUID.class), rs.getString("channel"), rs.getString("route"),
                    rs.getInt("send_attempts"), rs.getString("ticket_id"), rs.getObject("ticket_device_id", UUID.class),
                    rs.getTimestamp("ticketed_at") == null ? null : rs.getTimestamp("ticketed_at").toInstant(), lease),
                Timestamp.from(now), Timestamp.from(now), lease, Timestamp.from(now.plusSeconds(120)));
        for (Delivery job : jobs) {
            try {
                if (job.ticketId() == null) send(job);
                else checkReceipt(job);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return;
            } catch (IOException ex) {
                retry(job, "ExpoTransport");
            } catch (RuntimeException ex) {
                // Let this lease expire if a job cannot be processed.
                log.warn("Push event {} will wait for its lease to expire ({})", job.eventId(), ex.getClass().getSimpleName());
            }
        }
        db.update("""
                DELETE FROM push_outbox WHERE (event_id, session_id) IN (
                    SELECT event_id, session_id FROM push_outbox WHERE finished_at < ?
                    ORDER BY finished_at LIMIT 100
                )
                """, Timestamp.from(now.minus(Duration.ofDays(14))));
    }

    private void send(Delivery job) throws IOException, InterruptedException {
        List<Device> devices = db.query("""
                SELECT d.id, d.expo_push_token FROM thiet_bi_thong_bao d
                JOIN auth_session s ON s.id = d.session_id AND s.user_id = d.user_id
                JOIN thanh_viens u ON u.user_id = d.user_id
                WHERE d.session_id = ? AND s.client = 'mobile' AND NOT s.revoked AND s.expires_at > ?
                  AND u.trang_thai_tai_khoan = 'HOAT_DONG' AND u.email_verified AND u.profile_approved
                """, (rs, n) -> new Device(rs.getObject(1, UUID.class), rs.getString(2)),
                job.sessionId(), Timestamp.from(clock.instant()));
        if (devices.isEmpty() || !isValidExpoToken(devices.getFirst().token())) {
            finish(job, "CANCELLED", "InactiveBinding");
            return;
        }
        Device device = devices.getFirst();
        ObjectNode route = (ObjectNode) json.readTree(job.route());
        route.put("sessionId", job.sessionId().toString());
        route.put("notificationId", job.eventId().toString());
        String body = "messages".equals(job.channel()) ? "Bạn có cập nhật trong hộp thư." : "Bạn có thông báo mới.";
        var response = post(SEND, Map.of("to", device.token(), "title", "UniPass", "body", body,
                "sound", "default", "priority", "high", "channelId", job.channel(), "data", route));
        if (!checkHttp(job, response)) return;
        JsonNode ticket = json.readTree(response.body()).path("data");
        if (ticket.isArray()) ticket = ticket.path(0);
        String ticketId = ticket.path("id").asText();
        if ("ok".equals(ticket.path("status").asText()) && !ticketId.isBlank()) {
            Instant now = clock.instant();
            db.update("""
                    UPDATE push_outbox SET state = 'RECEIPT', ticket_id = ?, ticket_device_id = ?, ticketed_at = ?,
                        send_attempts = send_attempts + 1, next_attempt_at = ?, lease_id = NULL, lease_until = NULL,
                        last_error = NULL
                    WHERE event_id = ? AND session_id = ? AND lease_id = ?
                    """, ticketId, device.id(), Timestamp.from(now), Timestamp.from(now.plus(RECEIPT_DELAY)),
                    job.eventId(), job.sessionId(), job.lease());
        } else if ("error".equals(ticket.path("status").asText())) {
            handleRejection(job, device.id(), ticket);
        } else {
            retrySend(job, "MissingTicket");
        }
    }

    private void checkReceipt(Delivery job) throws IOException, InterruptedException {
        if (job.ticketedAt().plus(Duration.ofHours(23)).isBefore(clock.instant())) {
            finish(job, "FAILED", "ReceiptExpired");
            return;
        }
        var response = post(RECEIPTS, Map.of("ids", List.of(job.ticketId())));
        if (!checkHttp(job, response)) return;
        JsonNode receipt = json.readTree(response.body()).path("data").path(job.ticketId());
        switch (receipt.path("status").asText()) {
            case "ok" -> finish(job, "DELIVERED", null);
            case "error" -> handleRejection(job, job.ticketDeviceId(), receipt);
            default -> retry(job, "ReceiptPending");
        }
    }

    private void handleRejection(Delivery job, UUID deviceId, JsonNode result) {
        String code = result.path("details").path("error").asText();
        log.warn("Expo push rejected event {} ({})", job.eventId(), code.isBlank() ? "UnknownError" : code);
        switch (code) {
            case "DeviceNotRegistered" -> {
                db.update("DELETE FROM thiet_bi_thong_bao WHERE id = ? AND session_id = ?", deviceId, job.sessionId());
                finish(job, "FAILED", code);
            }
            case "MessageRateExceeded" -> retrySend(job, code);
            default -> finish(job, "FAILED", code.isBlank() ? "ExpoRejected" : code);
        }
    }

    private boolean checkHttp(Delivery job, HttpResponse<?> response) {
        int status = response.statusCode();
        if (status >= 200 && status < 300) return true;
        log.warn("Expo push API returned HTTP {} for event {}", status, job.eventId());
        if (status == 408 || status == 429 || status >= 500) retry(job, "ExpoHttp" + status);
        else finish(job, "FAILED", "ExpoHttp" + status);
        return false;
    }

    private void retry(Delivery job, String error) {
        if (job.ticketId() == null) {
            retrySend(job, error);
            return;
        }
        db.update("""
                UPDATE push_outbox SET next_attempt_at = ?, last_error = ?, lease_id = NULL, lease_until = NULL
                WHERE event_id = ? AND session_id = ? AND lease_id = ?
                """, Timestamp.from(clock.instant().plus(RECEIPT_DELAY)), error,
                job.eventId(), job.sessionId(), job.lease());
    }

    private void retrySend(Delivery job, String error) {
        int attempts = job.attempts() + (job.ticketId() == null ? 1 : 0);
        if (attempts >= MAX_SEND_ATTEMPTS) {
            finish(job, "FAILED", error);
            return;
        }
        long delaySeconds = 30L << Math.max(0, attempts - 1);
        db.update("""
                UPDATE push_outbox SET state = 'SEND', send_attempts = ?, next_attempt_at = ?, last_error = ?,
                    ticket_id = NULL, ticketed_at = NULL, ticket_device_id = NULL, lease_id = NULL, lease_until = NULL
                WHERE event_id = ? AND session_id = ? AND lease_id = ?
                """, attempts, Timestamp.from(clock.instant().plusSeconds(delaySeconds)), error,
                job.eventId(), job.sessionId(), job.lease());
    }

    private void finish(Delivery job, String state, String error) {
        db.update("""
                UPDATE push_outbox SET state = ?, finished_at = ?, last_error = ?, lease_id = NULL, lease_until = NULL
                WHERE event_id = ? AND session_id = ? AND lease_id = ?
                """, state, Timestamp.from(clock.instant()), error, job.eventId(), job.sessionId(), job.lease());
    }

    private HttpResponse<String> post(URI url, Object payload) throws IOException, InterruptedException {
        var builder = HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(4))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json");
        if (!expoAccessToken.isEmpty()) {
            builder.header("Authorization", "Bearer " + expoAccessToken);
        }
        var request = builder.POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload))).build();
        return http.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private record Device(UUID id, String token) {}
    private record Delivery(UUID eventId, UUID sessionId, String channel, String route,
            int attempts, String ticketId, UUID ticketDeviceId, Instant ticketedAt, UUID lease) {}
}
