package com.dormtrading.iam.deletion;

import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/** UC-15: người dùng tự xóa tài khoản cá nhân (authenticated, chưa cần ROLE_MEMBER). */
@RestController
@RequestMapping("/api/v1/profile/account")
public class ProfileAccountDeletionController {

    private final AccountDeletionService deletionService;

    public ProfileAccountDeletionController(AccountDeletionService deletionService) {
        this.deletionService = deletionService;
    }

    @DeleteMapping
    public ResponseEntity<Void> deleteAccount(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) Long expectedVersion
    ) {
        deletionService.selfDelete(UUID.fromString(jwt.getSubject()), expectedVersion);
        // UC-15 bước 6: mọi phiên (kể cả phiên hiện tại) đã revoke → client clear store, về màn hình chưa đăng nhập.
        return ResponseEntity.noContent().build();
    }
}
