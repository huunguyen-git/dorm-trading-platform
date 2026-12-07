package com.dormtrading.iam.profile;

import java.util.Optional;

/**
 * Storage abstraction for user profile avatars.
 * Uses {@code storage.backend}: {@code local} (default) or {@code s3} (MinIO/S3).
 */
interface AvatarStorage {
    void put(String key, byte[] bytes, String mime);

    Optional<byte[]> get(String key);

    void delete(String key);
}
