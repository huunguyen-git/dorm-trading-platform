package com.dormtrading.iam.profile;

import com.dormtrading.catalog.media.MediaImageSanitizer;
import com.dormtrading.catalog.media.MediaMagicBytes;
import com.dormtrading.iam.auth.AuthFailure;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Iterator;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;
import org.springframework.stereotype.Component;

/**
 * Validates avatar bytes, strips all metadata via {@link MediaImageSanitizer}, enforces minimum resolution,
 * center-crops to a square aspect ratio, and normalizes size up to 512x512.
 */
@Component
class AvatarImageProcessor {

    public static final int MAX_AVATAR_BYTES = 5 * 1024 * 1024;
    public static final int MIN_AVATAR_DIMENSION = 64;
    public static final int TARGET_MAX_DIMENSION = 512;

    record ProcessedAvatar(
            byte[] bytes,
            String contentType,
            String extension,
            BufferedImage image
    ) {
    }

    ProcessedAvatar process(byte[] rawBytes) {
        if (rawBytes == null || rawBytes.length == 0) {
            throw new AuthFailure(400, "INVALID_AVATAR", "Chọn ảnh đại diện để tải lên.");
        }
        if (rawBytes.length > MAX_AVATAR_BYTES) {
            throw new AuthFailure(413, "FILE_TOO_LARGE", "Ảnh đại diện tối đa 5MB.");
        }

        var detected = MediaMagicBytes.detect(rawBytes)
                .orElseThrow(() -> new AuthFailure(400, "INVALID_AVATAR", "Ảnh đại diện phải là JPEG, PNG hoặc WebP."));

        byte[] sanitized = MediaImageSanitizer.sanitize(rawBytes, detected, MAX_AVATAR_BYTES);
        if (detected == MediaMagicBytes.DetectedImageType.WEBP) {
            return processWebpPassThrough(sanitized);
        }

        BufferedImage decoded = decodeImage(sanitized);
        if (decoded.getWidth() < MIN_AVATAR_DIMENSION || decoded.getHeight() < MIN_AVATAR_DIMENSION) {
            throw new AuthFailure(400, "INVALID_AVATAR", "Ảnh đại diện cần kích thước tối thiểu 64×64 pixel.");
        }

        BufferedImage normalized = centerSquareAndScale(decoded, TARGET_MAX_DIMENSION,
                detected == MediaMagicBytes.DetectedImageType.PNG && decoded.getColorModel().hasAlpha());

        if (detected == MediaMagicBytes.DetectedImageType.PNG) {
            byte[] pngBytes = encodePng(normalized);
            if (pngBytes.length <= MAX_AVATAR_BYTES) {
                return new ProcessedAvatar(pngBytes, "image/png", "png", normalized);
            }
            // Fall back to JPEG if large RGBA PNG exceeds limit
            BufferedImage rgbFallback = toRgb(normalized);
            byte[] jpgBytes = encodeJpeg(rgbFallback, 0.88f);
            return new ProcessedAvatar(jpgBytes, "image/jpeg", "jpg", rgbFallback);
        }

        byte[] jpegBytes = encodeJpeg(toRgb(normalized), 0.88f);
        if (jpegBytes.length > MAX_AVATAR_BYTES) {
            jpegBytes = encodeJpeg(toRgb(normalized), 0.76f);
        }
        if (jpegBytes.length > MAX_AVATAR_BYTES) {
            throw new AuthFailure(413, "FILE_TOO_LARGE", "Ảnh đại diện tối đa 5MB.");
        }
        return new ProcessedAvatar(jpegBytes, "image/jpeg", "jpg", normalized);
    }

    private ProcessedAvatar processWebpPassThrough(byte[] sanitizedWebp) {
        int[] dims = extractWebpDimensions(sanitizedWebp);
        if (dims[0] < MIN_AVATAR_DIMENSION || dims[1] < MIN_AVATAR_DIMENSION) {
            throw new AuthFailure(400, "INVALID_AVATAR", "Ảnh đại diện cần kích thước tối thiểu 64×64 pixel.");
        }
        return new ProcessedAvatar(sanitizedWebp, "image/webp", "webp", null);
    }

    private static BufferedImage decodeImage(byte[] bytes) {
        try {
            BufferedImage img = ImageIO.read(new ByteArrayInputStream(bytes));
            if (img == null) {
                throw new AuthFailure(400, "INVALID_AVATAR", "Không đọc được dữ liệu ảnh đại diện.");
            }
            return img;
        } catch (IOException e) {
            throw new AuthFailure(400, "INVALID_AVATAR", "Không đọc được dữ liệu ảnh đại diện.");
        }
    }

    private static BufferedImage centerSquareAndScale(BufferedImage src, int maxDim, boolean preserveAlpha) {
        int w = src.getWidth();
        int h = src.getHeight();
        int side = Math.min(w, h);
        int cropX = (w - side) / 2;
        int cropY = (h - side) / 2;
        int target = Math.min(side, maxDim);

        int type = preserveAlpha ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB;
        BufferedImage dest = new BufferedImage(target, target, type);
        Graphics2D g = dest.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            if (!preserveAlpha) {
                g.setColor(Color.WHITE);
                g.fillRect(0, 0, target, target);
            }
            g.drawImage(src, 0, 0, target, target, cropX, cropY, cropX + side, cropY + side, null);
        } finally {
            g.dispose();
        }
        return dest;
    }

    private static BufferedImage toRgb(BufferedImage src) {
        if (src.getType() == BufferedImage.TYPE_INT_RGB) {
            return src;
        }
        BufferedImage rgb = new BufferedImage(src.getWidth(), src.getHeight(), BufferedImage.TYPE_INT_RGB);
        Graphics2D g = rgb.createGraphics();
        try {
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, src.getWidth(), src.getHeight());
            g.drawImage(src, 0, 0, null);
        } finally {
            g.dispose();
        }
        return rgb;
    }

    private static byte[] encodePng(BufferedImage img) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(16384);
        try {
            ImageIO.write(img, "png", baos);
            return baos.toByteArray();
        } catch (IOException e) {
            throw new AuthFailure(400, "INVALID_AVATAR", "Không thể xử lý ảnh đại diện PNG.");
        }
    }

    private static byte[] encodeJpeg(BufferedImage img, float quality) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(16384);
        Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) {
            throw new IllegalStateException("JPEG ImageWriter unavailable");
        }
        ImageWriter writer = writers.next();
        try (ImageOutputStream ios = ImageIO.createImageOutputStream(baos)) {
            writer.setOutput(ios);
            ImageWriteParam param = writer.getDefaultWriteParam();
            if (param.canWriteCompressed()) {
                param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                param.setCompressionQuality(quality);
            }
            writer.write(null, new IIOImage(img, null, null), param);
            ios.flush();
            return baos.toByteArray();
        } catch (IOException e) {
            throw new AuthFailure(400, "INVALID_AVATAR", "Không thể xử lý ảnh đại diện JPEG.");
        } finally {
            writer.dispose();
        }
    }

    private static int[] extractWebpDimensions(byte[] data) {
        int pos = 12;
        while (pos + 8 <= data.length) {
            String fourCc = new String(data, pos, 4, java.nio.charset.StandardCharsets.US_ASCII);
            long size = (data[pos + 4] & 0xFFL)
                    | ((data[pos + 5] & 0xFFL) << 8)
                    | ((data[pos + 6] & 0xFFL) << 16)
                    | ((data[pos + 7] & 0xFFL) << 24);
            int payload = pos + 8;
            if ("VP8X".equals(fourCc) && payload + 10 <= data.length) {
                int w = ((data[payload + 4] & 0xFF) | ((data[payload + 5] & 0xFF) << 8) | ((data[payload + 6] & 0xFF) << 16)) + 1;
                int h = ((data[payload + 7] & 0xFF) | ((data[payload + 8] & 0xFF) << 8) | ((data[payload + 9] & 0xFF) << 16)) + 1;
                return new int[]{w, h};
            }
            if ("VP8L".equals(fourCc) && payload + 5 <= data.length) {
                long bits = (data[payload + 1] & 0xFFL)
                        | ((data[payload + 2] & 0xFFL) << 8)
                        | ((data[payload + 3] & 0xFFL) << 16)
                        | ((data[payload + 4] & 0xFFL) << 24);
                int w = (int) (bits & 0x3FFF) + 1;
                int h = (int) ((bits >>> 14) & 0x3FFF) + 1;
                return new int[]{w, h};
            }
            if ("VP8 ".equals(fourCc) && payload + 10 <= data.length) {
                int w = ((data[payload + 6] & 0xFF) | ((data[payload + 7] & 0xFF) << 8)) & 0x3FFF;
                int h = ((data[payload + 8] & 0xFF) | ((data[payload + 9] & 0xFF) << 8)) & 0x3FFF;
                return new int[]{w, h};
            }
            pos = payload + (int) (size + (size & 1L));
        }
        return new int[]{TARGET_MAX_DIMENSION, TARGET_MAX_DIMENSION};
    }
}
