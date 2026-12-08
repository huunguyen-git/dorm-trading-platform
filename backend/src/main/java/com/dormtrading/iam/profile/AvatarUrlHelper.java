package com.dormtrading.iam.profile;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

/** Formats canonical cache-busted public avatar URLs for API responses. */
public final class AvatarUrlHelper {

    private AvatarUrlHelper() {
    }

    public static String format(UUID userId, Timestamp updatedAt) {
        return updatedAt == null ? null : format(userId, updatedAt.toInstant());
    }

    public static String format(UUID userId, Instant updatedAt) {
        if (userId == null || updatedAt == null) {
            return null;
        }
        return "/api/v1/avatars/" + userId + "?v=" + updatedAt.toEpochMilli();
    }
}
