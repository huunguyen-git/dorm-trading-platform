package com.dormtrading.order.dispute;

import com.dormtrading.iam.auth.AuthFailure;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Shared key validator and content-type inference for private dispute supplementary evidence objects
 * ({@code NFR-01}, local &amp; S3 backends).
 */
public final class DisputeEvidenceKeys {

    private static final Pattern SAFE_KEY = Pattern.compile(
            "^[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)+\\.(jpg|jpeg|png|webp)$"
    );

    private DisputeEvidenceKeys() {
    }

    public static String validate(String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            throw new AuthFailure(400, "INVALID_STORAGE_KEY", "Đường dẫn lưu trữ bằng chứng không hợp lệ.");
        }
        if (storageKey.contains("\\") || storageKey.startsWith("/") || storageKey.contains("\0")
                || !SAFE_KEY.matcher(storageKey).matches()) {
            throw new AuthFailure(400, "INVALID_STORAGE_KEY", "Đường dẫn lưu trữ bằng chứng không hợp lệ.");
        }
        return storageKey;
    }

    public static String inferContentType(String storageKey) {
        String lower = storageKey == null ? "" : storageKey.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".png")) {
            return "image/png";
        }
        if (lower.endsWith(".webp")) {
            return "image/webp";
        }
        return "image/jpeg";
    }
}
