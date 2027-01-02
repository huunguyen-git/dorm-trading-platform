package com.dormtrading.catalog.ai;

import com.dormtrading.catalog.media.MediaImageSanitizer;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.ImageOutputStream;
import org.springframework.stereotype.Component;

/**
 * Deterministic image quality inspector (sharpness, brightness, resolution) and
 * vision-payload optimizer with subsampled bounded decoding to prevent heap OOM on high-MP uploads.
 */
@Component
public class ImageQualityAnalyzer {

    static final double BLURRY_LAPLACIAN_THRESHOLD = 45.0;
    static final double SLIGHTLY_BLURRY_LAPLACIAN_THRESHOLD = 105.0;
    static final double TOO_DARK_LUMA_THRESHOLD = 48.0;
    static final double OVEREXPOSED_LUMA_THRESHOLD = 228.0;
    static final int MIN_RECOMMENDED_EDGE = 420;
    static final int DECODE_MAX_EDGE = 1600;
    private static final int ANALYSIS_MAX_EDGE = 512;

    public record VisionImagePayload(
            byte[] bytes,
            String contentType
    ) {
    }

    public record DecodedImage(
            BufferedImage image,
            int originalWidth,
            int originalHeight
    ) {
    }

    public record QualityResult(
            AiListingDtos.PhotoQualityDto dto,
            BufferedImage decodedImage
    ) {
    }

    public QualityResult analyze(int photoIndex, String mediaUrl, byte[] rawBytes, String contentType) {
        if (rawBytes == null || rawBytes.length == 0) {
            return unreadableResult(photoIndex, mediaUrl, "Không thể đọc dữ liệu ảnh. Vui lòng chụp hoặc chọn lại ảnh khác.");
        }

        DecodedImage decodedInfo = decodeBoundedSubsampled(rawBytes, DECODE_MAX_EDGE);
        if (decodedInfo == null) {
            // Standard JDK ImageIO may not ship a WebP decoder: distinguish valid WebP from corrupt files!
            if (isWebpContainer(rawBytes)) {
                int[] webpDims = tryReadWebpDimensions(rawBytes);
                if (webpDims != null
                        && webpDims[0] > 0 && webpDims[1] > 0
                        && webpDims[0] <= MediaImageSanitizer.MAX_IMAGE_DIMENSION
                        && webpDims[1] <= MediaImageSanitizer.MAX_IMAGE_DIMENSION
                        && (long) webpDims[0] * webpDims[1] <= MediaImageSanitizer.MAX_IMAGE_PIXELS) {
                    int width = webpDims[0];
                    int height = webpDims[1];
                    List<String> issues = new ArrayList<>();
                    if (Math.min(width, height) < MIN_RECOMMENDED_EDGE) {
                        issues.add("LOW_RESOLUTION");
                    }
                    AiListingDtos.PhotoQualityDto dto = new AiListingDtos.PhotoQualityDto(
                            photoIndex,
                            mediaUrl,
                            issues.isEmpty()
                                    ? AiListingDtos.PhotoQualityStatus.GOOD.name()
                                    : AiListingDtos.PhotoQualityStatus.WARNING.name(),
                            issues.isEmpty() ? 150.0 : 80.0,
                            128.0,
                            width,
                            height,
                            List.copyOf(issues),
                            issues.isEmpty()
                                    ? null
                                    : "Ảnh có độ phân giải thấp, nên chụp ảnh sắc nét hơn để hiển thị rõ chi tiết."
                    );
                    return new QualityResult(dto, null);
                }
            }
            return unreadableResult(
                    photoIndex,
                    mediaUrl,
                    "Ảnh #" + (photoIndex + 1) + " bị lỗi hoặc không đọc được. Vui lòng chụp hoặc chọn lại ảnh khác."
            );
        }

        BufferedImage decoded = decodedInfo.image();
        int width = decodedInfo.originalWidth();
        int height = decodedInfo.originalHeight();
        BufferedImage sample = downscaleForAnalysis(decoded, ANALYSIS_MAX_EDGE);
        double sharpness = computeLaplacianVariance(sample);
        double brightness = computeMeanLuminance(sample);

        List<String> issues = new ArrayList<>();
        List<String> guidanceParts = new ArrayList<>();

        if (Math.min(width, height) < MIN_RECOMMENDED_EDGE) {
            issues.add("LOW_RESOLUTION");
            guidanceParts.add("độ phân giải thấp");
        }
        if (sharpness < BLURRY_LAPLACIAN_THRESHOLD) {
            issues.add("BLURRY");
            guidanceParts.add("ảnh bị mờ hoặc rung tay");
        } else if (sharpness < SLIGHTLY_BLURRY_LAPLACIAN_THRESHOLD) {
            issues.add("SLIGHTLY_BLURRY");
            guidanceParts.add("ảnh hơi thiếu nét");
        }
        if (brightness < TOO_DARK_LUMA_THRESHOLD) {
            issues.add("TOO_DARK");
            guidanceParts.add("ánh sáng quá tối");
        } else if (brightness > OVEREXPOSED_LUMA_THRESHOLD) {
            issues.add("OVEREXPOSED");
            guidanceParts.add("ảnh bị chói hoặc lóa sáng");
        }

        AiListingDtos.PhotoQualityStatus status;
        if (issues.contains("BLURRY") || issues.contains("TOO_DARK") || issues.contains("OVEREXPOSED")) {
            status = AiListingDtos.PhotoQualityStatus.POOR;
        } else if (!issues.isEmpty()) {
            status = AiListingDtos.PhotoQualityStatus.WARNING;
        } else {
            status = AiListingDtos.PhotoQualityStatus.GOOD;
        }

        String guidance = null;
        if (!guidanceParts.isEmpty()) {
            guidance = "Ảnh #" + (photoIndex + 1) + " có dấu hiệu "
                    + String.join(", ", guidanceParts)
                    + ". Nên chụp lại nơi đủ sáng và giữ chắc tay để nhận diện chính xác hơn.";
        }

        AiListingDtos.PhotoQualityDto dto = new AiListingDtos.PhotoQualityDto(
                photoIndex,
                mediaUrl,
                status.name(),
                round1(sharpness),
                round1(brightness),
                width,
                height,
                List.copyOf(issues),
                guidance
        );
        return new QualityResult(dto, decoded);
    }

    private static QualityResult unreadableResult(int photoIndex, String mediaUrl, String guidance) {
        AiListingDtos.PhotoQualityDto dto = new AiListingDtos.PhotoQualityDto(
                photoIndex,
                mediaUrl,
                AiListingDtos.PhotoQualityStatus.POOR.name(),
                0.0,
                0.0,
                0,
                0,
                List.of("UNREADABLE"),
                guidance
        );
        return new QualityResult(dto, null);
    }

    /**
     * Downscales decoded images to {@code maxEdge} JPEG for fast, low-cost Vision API transport
     * while preserving text/defect readability. Falls back cleanly to original bytes when undecodable (e.g. WebP).
     */
    public VisionImagePayload prepareForVision(
            BufferedImage decoded,
            byte[] originalBytes,
            String originalContentType,
            int maxEdge
    ) {
        if (decoded == null) {
            String safeType = (originalContentType != null && !originalContentType.isBlank())
                    ? originalContentType
                    : "image/jpeg";
            return new VisionImagePayload(originalBytes, safeType);
        }

        int w = decoded.getWidth();
        int h = decoded.getHeight();
        int longest = Math.max(w, h);
        BufferedImage target = decoded;
        if (longest > maxEdge) {
            double scale = (double) maxEdge / longest;
            int newW = Math.max(1, (int) Math.round(w * scale));
            int newH = Math.max(1, (int) Math.round(h * scale));
            target = resizeRgb(decoded, newW, newH);
        } else if (decoded.getType() != BufferedImage.TYPE_INT_RGB) {
            target = resizeRgb(decoded, w, h);
        }

        byte[] encoded = encodeJpeg(target, 0.85f);
        if (encoded == null || encoded.length == 0) {
            String safeType = (originalContentType != null && !originalContentType.isBlank())
                    ? originalContentType
                    : "image/jpeg";
            return new VisionImagePayload(originalBytes, safeType);
        }
        return new VisionImagePayload(encoded, "image/jpeg");
    }

    /**
     * Inspects image header geometry BEFORE allocating pixel buffers and uses ImageReader subsampling
     * so high-resolution uploads (up to 40MP / 8192x8192) never allocate full-resolution heap buffers.
     */
    static DecodedImage decodeBoundedSubsampled(byte[] rawBytes, int targetMaxEdge) {
        try (ImageInputStream iis = ImageIO.createImageInputStream(new ByteArrayInputStream(rawBytes))) {
            if (iis == null) {
                return null;
            }
            Iterator<ImageReader> readers = ImageIO.getImageReaders(iis);
            if (!readers.hasNext()) {
                return null;
            }
            ImageReader reader = readers.next();
            try {
                reader.setInput(iis, true, true);
                int origW = reader.getWidth(0);
                int origH = reader.getHeight(0);
                if (origW <= 0 || origH <= 0
                        || origW > MediaImageSanitizer.MAX_IMAGE_DIMENSION
                        || origH > MediaImageSanitizer.MAX_IMAGE_DIMENSION
                        || (long) origW * origH > MediaImageSanitizer.MAX_IMAGE_PIXELS) {
                    return null;
                }

                int longest = Math.max(origW, origH);
                int subsample = 1;
                if (targetMaxEdge > 0 && longest > targetMaxEdge) {
                    subsample = Math.max(1, (int) Math.ceil((double) longest / targetMaxEdge));
                }

                ImageReadParam param = reader.getDefaultReadParam();
                if (subsample > 1) {
                    param.setSourceSubsampling(subsample, subsample, 0, 0);
                }

                BufferedImage decoded = reader.read(0, param);
                if (decoded == null) {
                    return null;
                }
                if (targetMaxEdge > 0 && Math.max(decoded.getWidth(), decoded.getHeight()) > targetMaxEdge) {
                    double scale = (double) targetMaxEdge / Math.max(decoded.getWidth(), decoded.getHeight());
                    int newW = Math.max(1, (int) Math.round(decoded.getWidth() * scale));
                    int newH = Math.max(1, (int) Math.round(decoded.getHeight() * scale));
                    decoded = resizeRgb(decoded, newW, newH);
                }
                return new DecodedImage(decoded, origW, origH);
            } finally {
                reader.dispose();
            }
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    static BufferedImage resizeRgb(BufferedImage src, int targetW, int targetH) {
        BufferedImage out = new BufferedImage(targetW, targetH, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        try {
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, targetW, targetH);
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(src, 0, 0, targetW, targetH, null);
        } finally {
            g.dispose();
        }
        return out;
    }

    private static BufferedImage downscaleForAnalysis(BufferedImage src, int maxEdge) {
        int w = src.getWidth();
        int h = src.getHeight();
        int longest = Math.max(w, h);
        if (longest <= maxEdge && src.getType() == BufferedImage.TYPE_INT_RGB) {
            return src;
        }
        double scale = longest > maxEdge ? (double) maxEdge / longest : 1.0;
        int targetW = Math.max(3, (int) Math.round(w * scale));
        int targetH = Math.max(3, (int) Math.round(h * scale));
        return resizeRgb(src, targetW, targetH);
    }

    /**
     * 4-neighbor discrete Laplacian variance on grayscale luminance — standard fast focus metric.
     */
    static double computeLaplacianVariance(BufferedImage img) {
        int w = img.getWidth();
        int h = img.getHeight();
        if (w < 3 || h < 3) {
            return 0.0;
        }

        double[][] gray = new double[h][w];
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int rgb = img.getRGB(x, y);
                int r = (rgb >> 16) & 0xFF;
                int g = (rgb >> 8) & 0xFF;
                int b = rgb & 0xFF;
                gray[y][x] = 0.299 * r + 0.587 * g + 0.114 * b;
            }
        }

        long count = 0;
        double mean = 0.0;
        double m2 = 0.0;
        for (int y = 1; y < h - 1; y++) {
            for (int x = 1; x < w - 1; x++) {
                double lap = gray[y - 1][x] + gray[y + 1][x] + gray[y][x - 1] + gray[y][x + 1] - 4.0 * gray[y][x];
                count++;
                double delta = lap - mean;
                mean += delta / count;
                double delta2 = lap - mean;
                m2 += delta * delta2;
            }
        }
        return count > 1 ? m2 / count : 0.0;
    }

    static double computeMeanLuminance(BufferedImage img) {
        int w = img.getWidth();
        int h = img.getHeight();
        if (w <= 0 || h <= 0) {
            return 0.0;
        }
        double sum = 0.0;
        long total = (long) w * h;
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int rgb = img.getRGB(x, y);
                int r = (rgb >> 16) & 0xFF;
                int g = (rgb >> 8) & 0xFF;
                int b = rgb & 0xFF;
                sum += 0.299 * r + 0.587 * g + 0.114 * b;
            }
        }
        return sum / total;
    }

    private static byte[] encodeJpeg(BufferedImage image, float quality) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(32768);
        Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) {
            return null;
        }
        ImageWriter writer = writers.next();
        try (ImageOutputStream ios = ImageIO.createImageOutputStream(baos)) {
            writer.setOutput(ios);
            ImageWriteParam param = writer.getDefaultWriteParam();
            if (param.canWriteCompressed()) {
                param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                param.setCompressionQuality(quality);
            }
            writer.write(null, new IIOImage(image, null, null), param);
            ios.flush();
            return baos.toByteArray();
        } catch (IOException e) {
            return null;
        } finally {
            writer.dispose();
        }
    }

    private static boolean isWebpContainer(byte[] raw) {
        return raw != null && raw.length >= 16
                && raw[0] == 'R' && raw[1] == 'I' && raw[2] == 'F' && raw[3] == 'F'
                && raw[8] == 'W' && raw[9] == 'E' && raw[10] == 'B' && raw[11] == 'P';
    }

    static int[] tryReadWebpDimensions(byte[] raw) {
        if (!isWebpContainer(raw) || raw.length < 30) {
            return null;
        }
        String chunk = new String(raw, 12, 4);
        if ("VP8X".equals(chunk) && raw.length >= 30) {
            int w = ((raw[24] & 0xFF) | ((raw[25] & 0xFF) << 8) | ((raw[26] & 0xFF) << 16)) + 1;
            int h = ((raw[27] & 0xFF) | ((raw[28] & 0xFF) << 8) | ((raw[29] & 0xFF) << 16)) + 1;
            return new int[]{w, h};
        }
        if ("VP8L".equals(chunk) && raw.length >= 25 && (raw[20] & 0xFF) == 0x2F) {
            long bits = (raw[21] & 0xFFL)
                    | ((raw[22] & 0xFFL) << 8)
                    | ((raw[23] & 0xFFL) << 16)
                    | ((raw[24] & 0xFFL) << 24);
            int w = (int) (bits & 0x3FFF) + 1;
            int h = (int) ((bits >>> 14) & 0x3FFF) + 1;
            return new int[]{w, h};
        }
        if ("VP8 ".equals(chunk) && raw.length >= 30) {
            int w = ((raw[26] & 0xFF) | ((raw[27] & 0xFF) << 8)) & 0x3FFF;
            int h = ((raw[28] & 0xFF) | ((raw[29] & 0xFF) << 8)) & 0x3FFF;
            return new int[]{w, h};
        }
        return null;
    }

    private static double round1(double value) {
        return Math.round(value * 10.0) / 10.0;
    }
}
