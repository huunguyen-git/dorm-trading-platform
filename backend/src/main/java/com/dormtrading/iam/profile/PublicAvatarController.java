package com.dormtrading.iam.profile;

import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/avatars")
public class PublicAvatarController {

    private final ProfileService profiles;

    public PublicAvatarController(ProfileService profiles) {
        this.profiles = profiles;
    }

    @GetMapping("/{userId:[0-9a-fA-F-]{36}}")
    public ResponseEntity<byte[]> getAvatar(
            @PathVariable UUID userId,
            @RequestParam(value = "v", required = false) Long version) {
        var avatar = profiles.getPublicAvatar(userId);
        CacheControl cacheControl = version != null
                ? CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable()
                : CacheControl.maxAge(60, TimeUnit.SECONDS).cachePublic();
        String eTag = avatar.updatedAt() != null ? "\"av-" + avatar.updatedAt().toEpochMilli() + "\"" : null;
        var builder = ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(avatar.contentType()))
                .cacheControl(cacheControl);
        if (eTag != null) {
            builder.header(HttpHeaders.ETAG, eTag);
        }
        return builder.body(avatar.bytes());
    }
}
