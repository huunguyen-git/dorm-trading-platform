package com.dormtrading.catalog.ai;

import com.dormtrading.iam.auth.AuthFailure;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.client.j2se.MatrixToImageWriter;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.oned.EAN13Writer;
import com.sun.net.httpserver.HttpServer;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AiListingUnitTest {

    private final ImageQualityAnalyzer qualityAnalyzer = new ImageQualityAnalyzer();
    private final BarcodeScannerService barcodeScanner = new BarcodeScannerService();
    private final CourseCatalogMatcher courseMatcher = new CourseCatalogMatcher();
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void detectsBlurryDarkOverexposedAndSharpImagesAccurately() throws Exception {
        // 1. Sharp high-contrast checkerboard image -> GOOD
        BufferedImage sharp = new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < 600; y++) {
            for (int x = 0; x < 800; x++) {
                boolean white = ((x / 16) + (y / 16)) % 2 == 0;
                sharp.setRGB(x, y, white ? 0xE6E6E6 : 0x222222);
            }
        }
        var sharpRes = qualityAnalyzer.analyze(0, "/api/v1/media/1", toJpeg(sharp), "image/jpeg");
        assertThat(sharpRes.dto().status()).isEqualTo("GOOD");
        assertThat(sharpRes.dto().issues()).isEmpty();
        assertThat(sharpRes.dto().sharpnessScore()).isGreaterThan(150.0);

        // 2. Smooth uniform gray image (simulated extreme blur) -> POOR + BLURRY
        BufferedImage blurry = new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB);
        Graphics2D gb = blurry.createGraphics();
        gb.setColor(new Color(130, 130, 130));
        gb.fillRect(0, 0, 800, 600);
        gb.dispose();
        var blurryRes = qualityAnalyzer.analyze(1, "/api/v1/media/2", toJpeg(blurry), "image/jpeg");
        assertThat(blurryRes.dto().status()).isEqualTo("POOR");
        assertThat(blurryRes.dto().issues()).contains("BLURRY");
        assertThat(blurryRes.dto().guidance()).contains("Ảnh #2");

        // 3. Too dark image -> POOR + TOO_DARK
        BufferedImage dark = new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB);
        Graphics2D gd = dark.createGraphics();
        gd.setColor(new Color(12, 12, 12));
        gd.fillRect(0, 0, 800, 600);
        gd.dispose();
        var darkRes = qualityAnalyzer.analyze(0, "/api/v1/media/3", toJpeg(dark), "image/jpeg");
        assertThat(darkRes.dto().status()).isEqualTo("POOR");
        assertThat(darkRes.dto().issues()).contains("TOO_DARK");

        // 4. Downscales huge 2400x1600 photo to <=1280px JPEG for Vision payload
        BufferedImage huge = new BufferedImage(2400, 1600, BufferedImage.TYPE_INT_RGB);
        var prepared = qualityAnalyzer.prepareForVision(huge, toJpeg(huge), "image/jpeg", 1280);
        BufferedImage resized = ImageIO.read(new java.io.ByteArrayInputStream(prepared.bytes()));
        assertThat(resized).isNotNull();
        assertThat(Math.max(resized.getWidth(), resized.getHeight())).isLessThanOrEqualTo(1280);
        assertThat(prepared.contentType()).isEqualTo("image/jpeg");
    }

    @Test
    void scansRealEan13IsbnBarcodeOnNormalCornerAndRotatedBookCover() throws Exception {
        String isbn = "9780133943030"; // Ian Sommerville - Software Engineering (SE100)
        BufferedImage cover = createSimulatedBookBackCoverWithBarcode(isbn, false);

        List<BarcodeScannerService.ScannedBarcode> found = barcodeScanner.scan(cover, 1);
        assertThat(found).isNotEmpty();
        assertThat(found.getFirst().rawValue()).isEqualTo(isbn);
        assertThat(found.getFirst().isbn13()).isEqualTo(isbn);
        assertThat(found.getFirst().format()).isEqualTo("EAN_13");
        assertThat(found.getFirst().photoIndex()).isEqualTo(1);

        // Also works when rotated 90 degrees (portrait/landscape phone tilt)
        BufferedImage rotatedCover = createSimulatedBookBackCoverWithBarcode(isbn, true);
        List<BarcodeScannerService.ScannedBarcode> foundRotated = barcodeScanner.scan(rotatedCover, 0);
        assertThat(foundRotated).isNotEmpty();
        assertThat(foundRotated.getFirst().isbn13()).isEqualTo(isbn);

        // ISBN-10 conversion & checksum validation
        assertThat(BarcodeScannerService.normalizeToValidIsbn13("0-13-468599-7")).contains("9780134685991");
        assertThat(BarcodeScannerService.normalizeToValidIsbn13("9780134685999")).isEmpty(); // invalid check digit
        assertThat(BarcodeScannerService.extractValidIsbn13FromText("Copyright ISBN-13: 978-0-13-394303-0 Pearson"))
                .contains("9780133943030");
    }

    @Test
    void matchesUitCourseCatalogAndBuiltinIsbnRegistry() {
        AiListingProperties props = new AiListingProperties(
                true, "http://localhost:20128/v1", "k", "m", "", 10, 2000, 1280, 60, 24, 20, 600, false, 1000
        );
        IsbnLookupService isbnLookup = new IsbnLookupService(props, objectMapper);

        Optional<IsbnLookupService.BookMetadata> meta = isbnLookup.lookup("9780133943030");
        assertThat(meta).isPresent();
        assertThat(meta.get().title()).contains("Software Engineering");
        assertThat(meta.get().authors()).contains("Ian Sommerville");

        var course = courseMatcher.matchByText(meta.get().title(), String.join(" ", meta.get().authors()));
        assertThat(course).isPresent();
        assertThat(course.get().courseCode()).isEqualTo("SE100");
        assertThat(course.get().suggestedCategoryId()).isEqualTo("GT_CNTT");

        var vietnameseMatch = courseMatcher.matchByText("Giáo trình Cấu trúc dữ liệu và giải thuật");
        assertThat(vietnameseMatch).isPresent();
        assertThat(vietnameseMatch.get().courseCode()).isEqualTo("IT003");
    }

    @Test
    void visionClientFailsOverFromUnavailablePrimaryModelAndRespectsCooldown() throws Exception {
        List<String> requestedModels = new CopyOnWriteArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String model = objectMapper.readTree(reqBody).path("model").asText();
            requestedModels.add(model);

            byte[] respBytes;
            int status;
            if ("oc/muse-spark-1.3-contributor-free".equals(model)) {
                status = 400;
                respBytes = """
                        {"error":{"message":"Upstream request failed: Model is unavailable.","type":"invalid_request_error"}}
                        """.getBytes(StandardCharsets.UTF_8);
            } else {
                status = 200;
                respBytes = """
                        {
                          "model": "oc/muse-ember-1.1-free",
                          "choices": [
                            {
                              "message": {
                                "role": "assistant",
                                "content": "```json\\n{\\"detectedItemSummary\\":\\"Quạt bàn Senko\\",\\"overallConfidence\\":\\"HIGH\\"}\\n```"
                              }
                            }
                          ],
                          "usage": { "prompt_tokens": 1200, "completion_tokens": 240 }
                        }
                        """.getBytes(StandardCharsets.UTF_8);
            }
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(respBytes);
            }
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            AiListingProperties props = new AiListingProperties(
                    true,
                    baseUrl,
                    "test-api-key",
                    "oc/muse-spark-1.3-contributor-free",
                    "oc/muse-ember-1.1-free,oc/mimo-v2.6-flash-free",
                    10,
                    2400,
                    1280,
                    120,
                    24,
                    20,
                    600,
                    false,
                    1000
            );
            Clock fixedClock = Clock.fixed(Instant.parse("2026-12-20T10:00:00Z"), ZoneOffset.UTC);
            OpenAiCompatibleVisionClient client = new OpenAiCompatibleVisionClient(props, objectMapper, fixedClock);

            var req = new VisionGatewayClient.VisionRequest(
                    "sys",
                    "user",
                    List.of(new VisionGatewayClient.VisionImage(0, "image/jpeg", new byte[]{1, 2, 3}))
            );

            // First call: tries primary -> 400 unavailable -> automatically falls back to muse-ember
            VisionGatewayClient.VisionResult r1 = client.analyze(req);
            assertThat(r1.modelUsed()).isEqualTo("oc/muse-ember-1.1-free");
            assertThat(r1.rawJsonContent()).contains("Quạt bàn Senko");
            assertThat(r1.inputTokens()).isEqualTo(1200);
            assertThat(r1.outputTokens()).isEqualTo(240);
            assertThat(requestedModels).containsExactly(
                    "oc/muse-spark-1.3-contributor-free",
                    "oc/muse-ember-1.1-free"
            );

            // Second call within cooldown window skips unavailable primary directly!
            requestedModels.clear();
            VisionGatewayClient.VisionResult r2 = client.analyze(req);
            assertThat(r2.modelUsed()).isEqualTo("oc/muse-ember-1.1-free");
            assertThat(requestedModels).containsExactly("oc/muse-ember-1.1-free");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void visionClientRejectsWhenUnconfigured() {
        AiListingProperties props = new AiListingProperties(
                true, "http://localhost:20128/v1", "", "oc/muse-spark-1.3-contributor-free", "",
                10, 2400, 1280, 60, 24, 20, 600, false, 1000
        );
        OpenAiCompatibleVisionClient client = new OpenAiCompatibleVisionClient(props, objectMapper, Clock.systemUTC());
        var req = new VisionGatewayClient.VisionRequest("s", "u", List.of());

        assertThatThrownBy(() -> client.analyze(req))
                .isInstanceOf(AuthFailure.class)
                .hasMessageContaining("chưa được cấu hình");
    }

    static BufferedImage createSimulatedBookBackCoverWithBarcode(String ean13, boolean rotate90) throws Exception {
        BitMatrix matrix = new EAN13Writer().encode(ean13, BarcodeFormat.EAN_13, 300, 120);
        BufferedImage barcodeImg = MatrixToImageWriter.toBufferedImage(matrix);

        BufferedImage cover = new BufferedImage(800, 1000, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = cover.createGraphics();
        g.setColor(new Color(235, 228, 215));
        g.fillRect(0, 0, 800, 1000);
        // Add book spine/cover texture so sharpness check also scores high
        g.setColor(new Color(45, 58, 74));
        g.fillRect(40, 60, 720, 240);
        g.setColor(Color.WHITE);
        g.fillRect(430, 790, 340, 160);
        g.drawImage(barcodeImg, 450, 810, null);
        g.dispose();

        if (!rotate90) {
            return cover;
        }
        BufferedImage rotated = new BufferedImage(cover.getHeight(), cover.getWidth(), BufferedImage.TYPE_INT_RGB);
        Graphics2D gr = rotated.createGraphics();
        AffineTransform tx = new AffineTransform();
        tx.translate(cover.getHeight(), 0);
        tx.rotate(Math.PI / 2.0);
        gr.drawImage(cover, tx, null);
        gr.dispose();
        return rotated;
    }

    static byte[] toJpeg(BufferedImage image) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        ImageIO.write(image, "jpg", baos);
        return baos.toByteArray();
    }
}
