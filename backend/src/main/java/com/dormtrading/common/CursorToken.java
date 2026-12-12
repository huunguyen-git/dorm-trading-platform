package com.dormtrading.common;

import com.dormtrading.iam.auth.AuthFailure;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;

public final class CursorToken {
    private CursorToken() {}

    public static String encode(String... fields) {
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(String.join("|", fields).getBytes(StandardCharsets.UTF_8));
    }

    public static String[] decode(String cursor, int fieldCount) {
        try {
            if (cursor.length() > 512) throw invalid();
            String[] fields = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8).split("\\|", -1);
            if (fields.length != fieldCount) throw invalid();
            return fields;
        } catch (IllegalArgumentException ex) {
            throw invalid();
        }
    }

    public static String scope(Object... criteria) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (Object value : criteria) {
                if (value == null) {
                    digest.update((byte) '-');
                } else {
                    byte[] encoded = value.toString().getBytes(StandardCharsets.UTF_8);
                    digest.update(Integer.toString(encoded.length).getBytes(StandardCharsets.US_ASCII));
                    digest.update((byte) ':');
                    digest.update(encoded);
                }
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    public static AuthFailure invalid() {
        return new AuthFailure(400, "INVALID_CURSOR", "Mốc phân trang không hợp lệ. Vui lòng tải lại danh sách.");
    }
}
