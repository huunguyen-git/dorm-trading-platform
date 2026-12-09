package com.dormtrading.iam.profile;

import java.awt.image.BufferedImage;

/**
 * Pluggable automated safety scanner for profile avatars.
 * Runs synchronously at upload time so safe avatars activate immediately without manual review queues.
 */
public interface AvatarSafetyScanner {

    record SafetyVerdict(
            boolean allowed,
            String code,
            String message,
            double riskScore,
            String provider
    ) {
        public static SafetyVerdict clean(String provider, double riskScore) {
            return new SafetyVerdict(true, null, null, riskScore, provider);
        }

        public static SafetyVerdict rejected(String provider, double riskScore) {
            return new SafetyVerdict(
                    false,
                    "AVATAR_REJECTED_UNSAFE",
                    "Ảnh đại diện không đạt tiêu chuẩn an toàn cộng đồng. Vui lòng chọn ảnh khác.",
                    riskScore,
                    provider
            );
        }
    }

    SafetyVerdict scan(byte[] sanitizedBytes, BufferedImage decodedImage, String sanitizedFilename);
}
