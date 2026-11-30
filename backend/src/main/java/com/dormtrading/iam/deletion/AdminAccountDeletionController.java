package com.dormtrading.iam.deletion;

import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.iam.deletion.AccountDeletionService.DeleteRequest;
import com.dormtrading.iam.management.UserManagementDtos.UserDetail;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** UC-16: Kiểm duyệt viên xóa tài khoản người dùng từ trang chi tiết (admin-web). */
@RestController
@RequestMapping("/api/v1/admin/users/{userId}")
public class AdminAccountDeletionController {

    private final AccountDeletionService deletionService;
    private final Set<String> allowedOrigins;

    public AdminAccountDeletionController(
            AccountDeletionService deletionService,
            @Value("${app.cors.origins}") List<String> origins
    ) {
        this.deletionService = deletionService;
        this.allowedOrigins = Set.copyOf(origins);
    }

    @DeleteMapping
    public UserDetail deleteAccount(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID userId,
            @RequestBody DeleteRequest request,
            HttpServletRequest httpRequest
    ) {
        requireValidOrigin(httpRequest);
        UUID actorId = UUID.fromString(jwt.getSubject());
        return deletionService.moderatorDelete(actorId, userId, request);
    }

    private void requireValidOrigin(HttpServletRequest request) {
        if (!allowedOrigins.contains(Objects.toString(request.getHeader("Origin"), ""))) {
            throw new AuthFailure(403, "INVALID_ORIGIN", "Origin không được phép.");
        }
    }
}
