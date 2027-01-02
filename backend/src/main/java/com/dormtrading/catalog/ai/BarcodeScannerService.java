package com.dormtrading.catalog.ai;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.LuminanceSource;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.NotFoundException;
import com.google.zxing.Result;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.common.GlobalHistogramBinarizer;
import com.google.zxing.common.HybridBinarizer;
import java.awt.Graphics2D;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * Multi-pass deterministic ZXing barcode & ISBN scanner designed for real-world smartphone
 * photos of textbooks and consumer products (EAN-13, EAN-8, UPC-A, CODE-128, QR).
 */
@Component
public class BarcodeScannerService {

    private static final int MAX_SCAN_EDGE = 1600;

    private static final List<BarcodeFormat> SUPPORTED_FORMATS = List.of(
            BarcodeFormat.EAN_13,
            BarcodeFormat.EAN_8,
            BarcodeFormat.UPC_A,
            BarcodeFormat.UPC_E,
            BarcodeFormat.CODE_128,
            BarcodeFormat.QR_CODE
    );

    private static final Pattern ISBN_CANDIDATE_PATTERN = Pattern.compile(
            "(?:ISBN(?:-1[03])?:?\\s*)?((?:97[89][-\\s]?)?(?:\\d[-\\s]?){9}[\\dXx])",
            Pattern.CASE_INSENSITIVE
    );

    public record ScannedBarcode(
            String rawValue,
            String format,
            String isbn13,
            int photoIndex
    ) {
    }

    public List<ScannedBarcode> scan(BufferedImage rawImage, int photoIndex) {
        if (rawImage == null || rawImage.getWidth() < 40 || rawImage.getHeight() < 40) {
            return List.of();
        }
        BufferedImage image = ensureBoundedForScan(rawImage);

        Map<String, ScannedBarcode> discovered = new LinkedHashMap<>();

        // Pass 1: Full image as-is
        tryDecodeVariants(image, photoIndex, discovered);

        // Pass 2: Rotated 90° clockwise (vertical book back-cover barcodes)
        if (discovered.isEmpty()) {
            BufferedImage rotated90 = rotate90(image);
            tryDecodeVariants(rotated90, photoIndex, discovered);
        }

        // Pass 3: Bottom half & bottom-right / bottom-left crops (standard Vietnamese & international book ISBN area)
        if (discovered.isEmpty() && image.getWidth() >= 200 && image.getHeight() >= 200) {
            int w = image.getWidth();
            int h = image.getHeight();
            BufferedImage bottomHalf = image.getSubimage(0, h / 2, w, h - (h / 2));
            tryDecodeVariants(bottomHalf, photoIndex, discovered);

            if (discovered.isEmpty()) {
                BufferedImage bottomRight = image.getSubimage(w / 3, h / 2, w - (w / 3), h - (h / 2));
                tryDecodeVariants(bottomRight, photoIndex, discovered);
            }
            if (discovered.isEmpty()) {
                BufferedImage bottomLeft = image.getSubimage(0, h / 2, (w * 2) / 3, h - (h / 2));
                tryDecodeVariants(bottomLeft, photoIndex, discovered);
            }
        }

        // Pass 4: Contrast-stretched grayscale pass for low-contrast / glare lighting
        if (discovered.isEmpty()) {
            BufferedImage highContrast = stretchContrastGrayscale(image);
            tryDecodeVariants(highContrast, photoIndex, discovered);
        }

        return List.copyOf(discovered.values());
    }

    private void tryDecodeVariants(BufferedImage img, int photoIndex, Map<String, ScannedBarcode> discovered) {
        LuminanceSource source = new BufferedImageLuminanceSource(img);
        decodeSingle(new BinaryBitmap(new HybridBinarizer(source)), photoIndex, discovered);
        if (discovered.isEmpty()) {
            decodeSingle(new BinaryBitmap(new GlobalHistogramBinarizer(source)), photoIndex, discovered);
        }
    }

    private void decodeSingle(BinaryBitmap bitmap, int photoIndex, Map<String, ScannedBarcode> discovered) {
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS);
        hints.put(DecodeHintType.ALSO_INVERTED, Boolean.TRUE);

        MultiFormatReader reader = new MultiFormatReader();
        reader.setHints(hints);
        try {
            Result result = reader.decodeWithState(bitmap);
            if (result != null && result.getText() != null && !result.getText().isBlank()) {
                String raw = result.getText().strip();
                String format = result.getBarcodeFormat().name();
                String isbn13 = normalizeToValidIsbn13(raw).orElse(null);
                discovered.putIfAbsent(format + ":" + raw, new ScannedBarcode(raw, format, isbn13, photoIndex));
            }
        } catch (NotFoundException | RuntimeException ignored) {
            // Expected when no barcode is present in this crop/pass.
        } finally {
            reader.reset();
        }
    }

    /**
     * Validates an ISBN-13 (978/979 prefix + Mod-10 check digit) or converts a valid ISBN-10 to ISBN-13.
     */
    public static Optional<String> normalizeToValidIsbn13(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String cleaned = raw.replaceAll("[^0-9Xx]", "").toUpperCase();
        if (cleaned.length() == 13 && (cleaned.startsWith("978") || cleaned.startsWith("979"))
                && isValidIsbn13(cleaned)) {
            return Optional.of(cleaned);
        }
        if (cleaned.length() == 10 && isValidIsbn10(cleaned)) {
            return Optional.of(isbn10To13(cleaned));
        }
        return Optional.empty();
    }

    /**
     * Extracts the first checksum-valid ISBN-13 (or converted ISBN-10) from free text (e.g. VLM OCR).
     */
    public static Optional<String> extractValidIsbn13FromText(String text) {
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        Matcher matcher = ISBN_CANDIDATE_PATTERN.matcher(text);
        while (matcher.find()) {
            Optional<String> candidate = normalizeToValidIsbn13(matcher.group(1));
            if (candidate.isPresent()) {
                return candidate;
            }
        }
        return Optional.empty();
    }

    public static boolean isValidIsbn13(String digits) {
        if (digits == null || digits.length() != 13) {
            return false;
        }
        int sum = 0;
        for (int i = 0; i < 13; i++) {
            char ch = digits.charAt(i);
            if (ch < '0' || ch > '9') {
                return false;
            }
            int digit = ch - '0';
            sum += (i % 2 == 0) ? digit : digit * 3;
        }
        return sum % 10 == 0;
    }

    public static boolean isValidIsbn10(String isbn10) {
        if (isbn10 == null || isbn10.length() != 10) {
            return false;
        }
        int sum = 0;
        for (int i = 0; i < 10; i++) {
            char ch = isbn10.charAt(i);
            int val;
            if (i == 9 && (ch == 'X' || ch == 'x')) {
                val = 10;
            } else if (ch >= '0' && ch <= '9') {
                val = ch - '0';
            } else {
                return false;
            }
            sum += val * (10 - i);
        }
        return sum % 11 == 0;
    }

    public static String isbn10To13(String isbn10) {
        String core = "978" + isbn10.substring(0, 9);
        int sum = 0;
        for (int i = 0; i < 12; i++) {
            int digit = core.charAt(i) - '0';
            sum += (i % 2 == 0) ? digit : digit * 3;
        }
        int check = (10 - (sum % 10)) % 10;
        return core + check;
    }

    private static BufferedImage ensureBoundedForScan(BufferedImage src) {
        int w = src.getWidth();
        int h = src.getHeight();
        int longest = Math.max(w, h);
        if (longest <= MAX_SCAN_EDGE) {
            return src;
        }
        double scale = (double) MAX_SCAN_EDGE / longest;
        int newW = Math.max(40, (int) Math.round(w * scale));
        int newH = Math.max(40, (int) Math.round(h * scale));
        return ImageQualityAnalyzer.resizeRgb(src, newW, newH);
    }

    private static BufferedImage rotate90(BufferedImage src) {
        int w = src.getWidth();
        int h = src.getHeight();
        BufferedImage dest = new BufferedImage(h, w, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = dest.createGraphics();
        try {
            AffineTransform tx = new AffineTransform();
            tx.translate(h, 0);
            tx.rotate(Math.PI / 2.0);
            g.drawImage(src, tx, null);
        } finally {
            g.dispose();
        }
        return dest;
    }

    private static BufferedImage stretchContrastGrayscale(BufferedImage src) {
        int w = src.getWidth();
        int h = src.getHeight();
        int[] luma = new int[w * h];
        int min = 255;
        int max = 0;
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int rgb = src.getRGB(x, y);
                int r = (rgb >> 16) & 0xFF;
                int g = (rgb >> 8) & 0xFF;
                int b = rgb & 0xFF;
                int v = (r * 299 + g * 587 + b * 114) / 1000;
                luma[y * w + x] = v;
                if (v < min) min = v;
                if (v > max) max = v;
            }
        }
        int range = Math.max(1, max - min);
        BufferedImage out = new BufferedImage(w, h, BufferedImage.TYPE_BYTE_GRAY);
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int stretched = Math.min(255, Math.max(0, ((luma[y * w + x] - min) * 255) / range));
                int px = (stretched << 16) | (stretched << 8) | stretched;
                out.setRGB(x, y, px);
            }
        }
        return out;
    }
}
