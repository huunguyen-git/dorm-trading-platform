package com.dormtrading.order;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.iam.auth.AuthService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jwt.SignedJWT;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.when;

class PushSessionIntegrationTest extends BaseIntegrationTest {
    private static final String PASSWORD = "a quiet river beneath stars";
    private static final String PUSH_TOKEN_PATH = "/api/v1/notifications/push-token";
    @Autowired AuthService auth;
    @Autowired com.dormtrading.iam.auth.AuthNotices notices;
    @Autowired JdbcTemplate db;
    @Autowired Clock clock;
    @Autowired PlatformTransactionManager transactions;
    private final List<JsonNode> sentPayloads = new ArrayList<>();
    private ExpoPushSender sender;
    private HttpClient http;
    private HttpResponse<String> response;
    private ObjectMapper json;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void useLocalExpoStub() throws Exception {
        http = mock(HttpClient.class);
        response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"data\":{\"status\":\"ok\",\"id\":\"test-ticket\"}}");
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        json = spy(new ObjectMapper());
        doAnswer(call -> {
            sentPayloads.add(json.valueToTree(call.getArgument(0)));
            return call.callRealMethod();
        }).when(json).writeValueAsString(any());
        sender = new ExpoPushSender(db, json, clock, true, http);
    }

    @Test
    void logoutStopsOneDeviceWhileRefreshAndRepeatedRegistrationKeepTheOther() throws Exception {
        var first = member();
        var second = auth.login(first.user().email(), PASSWORD, "mobile", "device-b");
        String firstDevice = deviceToken();
        String secondDevice = deviceToken();
        register(first, firstDevice);
        register(second, secondDevice);
        var refreshed = auth.refresh(second.refreshToken(), "mobile");
        register(refreshed, secondDevice);
        sendTo(first);
        assertThat(sentPayloads).extracting(p -> p.path("to").asText())
                .containsExactlyInAnyOrder(firstDevice, secondDevice);
        sentPayloads.clear();

        given().auth().oauth2(first.token()).post("/api/v1/auth/logout").then().statusCode(204);
        given().auth().oauth2(first.token()).contentType("application/json")
                .body(Map.of("token", firstDevice)).post(PUSH_TOKEN_PATH).then().statusCode(401);
        assertThat(boundSession(firstDevice)).isEmpty();
        assertThat(boundSession(secondDevice)).containsExactly(sessionId(refreshed));

        sendTo(first);
        assertThat(sentPayloads).hasSize(1);
        assertThat(sentPayloads.getFirst().path("to").asText()).isEqualTo(secondDevice);
        assertThat(sentPayloads.getFirst().at("/data/sessionId").asText()).isEqualTo(sessionId(second).toString());
        assertThat(sentPayloads.getFirst().path("body").asText()).isEqualTo("Bạn có cập nhật trong hộp thư.");
    }

    @Test
    @SuppressWarnings("unchecked")
    void accountSwitchSurvivesAnOldProviderResponseAndAnOldLogout() throws Exception {
        var first = member();
        var replacement = member();
        String sharedDevice = deviceToken();
        register(first, sharedDevice);
        when(response.body()).thenReturn("""
                {"data":{"status":"error","details":{"error":"DeviceNotRegistered"}}}
                """).thenReturn("{\"data\":{\"status\":\"ok\",\"id\":\"test-ticket\"}}");
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenAnswer(call -> {
            register(replacement, sharedDevice);
            return response;
        }).thenReturn(response);

        sendTo(first);
        given().auth().oauth2(first.token()).post("/api/v1/auth/logout").then().statusCode(204);
        assertThat(boundSession(sharedDevice)).containsExactly(sessionId(replacement));
        sentPayloads.clear();
        sendTo(first);
        assertThat(sentPayloads).isEmpty();
        sendTo(replacement);
        assertThat(sentPayloads).hasSize(1);
        assertThat(sentPayloads.getFirst().at("/data/sessionId").asText()).isEqualTo(sessionId(replacement).toString());
    }

    @Test
    void deliveryChecksForExpiryAndRevocationEvenWhenTheBindingsRemain() throws Exception {
        var expired = member();
        var revoked = auth.login(expired.user().email(), PASSWORD, "mobile", "device-b");
        String expiredDevice = deviceToken();
        String revokedDevice = deviceToken();
        register(expired, expiredDevice);
        register(revoked, revokedDevice);
        enqueue(expired, UUID.randomUUID());
        db.update("UPDATE auth_session SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 day' WHERE id = ?", sessionId(expired));
        db.update("UPDATE auth_session SET revoked = TRUE WHERE id = ?", sessionId(revoked));

        sender.processDue();
        assertThat(sentPayloads).isEmpty();
        assertThat(boundSession(expiredDevice)).containsExactly(sessionId(expired));
        assertThat(boundSession(revokedDevice)).containsExactly(sessionId(revoked));
    }

    @Test
    void workerRestartRetriesAndRecordsReceiptWithoutEnqueuingADuplicate() throws Exception {
        var session = member();
        register(session, deviceToken());
        UUID event = UUID.randomUUID();
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            enqueue(session, event);
            status.setRollbackOnly();
        });
        assertThat(outboxState(event)).isEmpty();
        enqueue(session, event);
        enqueue(session, event);
        assertThat(outboxState(event)).containsExactly("SEND");
        when(response.statusCode()).thenReturn(503, 200);
        sender.processDue();
        assertThat(outboxState(event)).containsExactly("SEND");
        sender.processDue();
        assertThat(sentPayloads).hasSize(1);

        // A crashed worker's lease must expire before another instance can resume this row.
        db.update("""
                UPDATE push_outbox SET next_attempt_at = CURRENT_TIMESTAMP - INTERVAL '1 second',
                    lease_id = gen_random_uuid(), lease_until = CURRENT_TIMESTAMP + INTERVAL '1 minute'
                WHERE event_id = ?
                """, event);
        var restarted = new ExpoPushSender(db, json, clock, true, http);
        restarted.processDue();
        assertThat(sentPayloads).hasSize(1);
        db.update("UPDATE push_outbox SET lease_until = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE event_id = ?", event);
        restarted.processDue();
        assertThat(outboxState(event)).containsExactly("RECEIPT");
        assertThat(sentPayloads).extracting(p -> p.at("/data/notificationId").asText())
                .containsExactly(event.toString(), event.toString());
        db.update("UPDATE push_outbox SET next_attempt_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE event_id = ?", event);
        when(response.body()).thenReturn("{\"data\":{\"test-ticket\":{\"status\":\"ok\"}}}");
        restarted.processDue();
        assertThat(outboxState(event)).containsExactly("DELIVERED");
    }

    @Test
    void sessionCleanupPreservesTicketsButCancelsUnsentJobs() throws Exception {
        var session = member();
        String token = deviceToken();
        register(session, token);
        UUID ticket = UUID.randomUUID();
        UUID pending = UUID.randomUUID();
        enqueue(session, ticket);
        sender.processDue();
        assertThat(outboxState(ticket)).containsExactly("RECEIPT");
        enqueue(session, pending);
        db.update("UPDATE auth_session SET expires_at = NOW() - INTERVAL '1 day' WHERE id = ?", sessionId(session));
        notices.cleanup();
        assertThat(boundSession(token)).isEmpty();
        assertThat(db.queryForObject("SELECT ticket_id FROM push_outbox WHERE event_id = ?", String.class, ticket))
                .isEqualTo("test-ticket");
        db.update("UPDATE push_outbox SET next_attempt_at = NOW() WHERE event_id = ?", ticket);
        when(response.body()).thenReturn("""
                {"data":{"test-ticket":{"status":"ok"}}}
                """);
        sender.processDue();
        assertThat(outboxState(ticket)).containsExactly("DELIVERED");
        assertThat(outboxState(pending)).containsExactly("CANCELLED");
        assertThat(sentPayloads).filteredOn(payload -> payload.has("to")).hasSize(1);
        db.update("UPDATE push_outbox SET finished_at = NOW() - INTERVAL '15 days' WHERE event_id = ?", ticket);
        sender.processDue();
        assertThat(outboxState(ticket)).isEmpty();
    }

    private List<String> outboxState(UUID event) {
        return db.queryForList("SELECT state FROM push_outbox WHERE event_id = ?", String.class, event);
    }

    private AuthService.Session member() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String email = "push_" + suffix + "@student.edu.vn";
        auth.register("Sinh viên thử push", suffix, email, PASSWORD, suffix);
        db.update("""
                UPDATE thanh_viens SET email_verified = TRUE, profile_approved = TRUE,
                    trang_thai_tai_khoan = 'HOAT_DONG', diem_uy_tin = 100 WHERE email = ?
                """, email);
        return auth.login(email, PASSWORD, "mobile", suffix);
    }

    private void register(AuthService.Session session, String token) {
        given().auth().oauth2(session.token()).contentType("application/json")
                .body(Map.of("token", token, "platform", "android"))
                .post(PUSH_TOKEN_PATH).then().statusCode(200).body("registered", equalTo(true));
    }

    private List<UUID> boundSession(String token) {
        return db.queryForList("SELECT session_id FROM thiet_bi_thong_bao WHERE expo_push_token = ?", UUID.class, token);
    }

    private UUID sessionId(AuthService.Session session) throws Exception {
        return UUID.fromString(SignedJWT.parse(session.token()).getJWTClaimsSet().getStringClaim("sid"));
    }

    private String deviceToken() {
        return "ExpoPushToken[" + UUID.randomUUID() + "]";
    }

    private void sendTo(AuthService.Session session) {
        enqueue(session, UUID.randomUUID());
        sender.processDue();
    }

    private void enqueue(AuthService.Session session, UUID event) {
        sender.enqueue(event, session.user().id(), "messages", Map.of("type", "CHAT_MESSAGE"));
    }
}
