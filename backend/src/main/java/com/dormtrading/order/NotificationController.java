package com.dormtrading.order;

import com.dormtrading.catalog.ListingValidation;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * In-app Notifications API, mobile push device registration & unread badge summary.
 */
@RestController
@RequestMapping("/api/v1/notifications")
public class NotificationController {

    private final OrderNotificationService notificationService;

    public NotificationController(OrderNotificationService notificationService) {
        this.notificationService = notificationService;
    }

    @GetMapping
    public OrderDtos.NotificationsPageDto listNotifications(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "false") boolean unreadOnly,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        UUID userId = ListingValidation.requireUserId(jwt);
        return notificationService.listNotifications(userId, unreadOnly, page, size);
    }

    @GetMapping("/summary")
    public OrderDtos.BadgeSummaryDto getBadgeSummary(@AuthenticationPrincipal Jwt jwt) {
        UUID userId = ListingValidation.requireUserId(jwt);
        return notificationService.getBadgeSummary(userId);
    }

    @PostMapping("/push-token")
    public Map<String, Boolean> registerPushToken(
            @AuthenticationPrincipal Jwt jwt,
            @RequestBody(required = false) OrderDtos.RegisterPushTokenRequest req
    ) {
        UUID userId = ListingValidation.requireUserId(jwt);
        notificationService.registerPushToken(
                userId,
                UUID.fromString(jwt.getClaimAsString("sid")),
                req != null ? req.token() : null,
                req != null ? req.platform() : null
        );
        return Map.of("registered", true);
    }

    @DeleteMapping("/push-token")
    public ResponseEntity<Void> unregisterPushToken(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam String token
    ) {
        UUID userId = ListingValidation.requireUserId(jwt);
        notificationService.unregisterPushToken(userId, UUID.fromString(jwt.getClaimAsString("sid")), token);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/read")
    public OrderDtos.NotificationDto markAsRead(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID id
    ) {
        UUID userId = ListingValidation.requireUserId(jwt);
        return notificationService.markAsRead(userId, id);
    }

    @PostMapping("/read-all")
    public Map<String, Integer> markAllAsRead(@AuthenticationPrincipal Jwt jwt) {
        UUID userId = ListingValidation.requireUserId(jwt);
        int updated = notificationService.markAllAsRead(userId);
        return Map.of("updatedCount", updated);
    }
}
