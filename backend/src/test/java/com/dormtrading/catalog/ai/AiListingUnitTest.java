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
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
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

        // 4. Overexposed blown-out bright image -> OVEREXPOSED
        BufferedImage bright = new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < 600; y++) {
            for (int x = 0; x < 800; x++) {
                boolean nearWhite = ((x / 16) + (y / 16)) % 2 == 0;
                bright.setRGB(x, y, nearWhite ? 0xFFFFFF : 0xF0F0F0);
            }
        }
        var brightRes = qualityAnalyzer.analyze(0, "/api/v1/media/4", toJpeg(bright), "image/jpeg");
        assertThat(brightRes.dto().issues()).contains("OVEREXPOSED");

        // 5. Low resolution (<420px) sharp image -> LOW_RESOLUTION
        BufferedImage lowRes = new BufferedImage(300, 240, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < 240; y++) {
            for (int x = 0; x < 300; x++) {
                boolean white = ((x / 12) + (y / 12)) % 2 == 0;
                lowRes.setRGB(x, y, white ? 0xE6E6E6 : 0x222222);
            }
        }
        var lowResResult = qualityAnalyzer.analyze(0, "/api/v1/media/5", toJpeg(lowRes), "image/jpeg");
        assertThat(lowResResult.dto().status()).isIn("WARNING", "POOR");
        assertThat(lowResResult.dto().issues()).contains("LOW_RESOLUTION");

        // 6. Downscales huge 2400x1600 photo to <=1280px JPEG for Vision payload
        BufferedImage huge = new BufferedImage(2400, 1600, BufferedImage.TYPE_INT_RGB);
        var prepared = qualityAnalyzer.prepareForVision(huge, toJpeg(huge), "image/jpeg", 1280);
        BufferedImage resized = ImageIO.read(new java.io.ByteArrayInputStream(prepared.bytes()));
        assertThat(resized).isNotNull();
        assertThat(Math.max(resized.getWidth(), resized.getHeight())).isLessThanOrEqualTo(1280);
        assertThat(prepared.contentType()).isEqualTo("image/jpeg");
    }

    @Test
    void handlesValidWebpCorruptNonWebpAndBoundedSubsampledHighResDecode() throws Exception {
        // 1. Valid WebP VP8X container (1200x900) -> GOOD with accurate parsed dimensions
        byte[] validWebp = createMinimalVp8xWebp(1200, 900);
        var webpRes = qualityAnalyzer.analyze(0, "/api/v1/media/webp-1", validWebp, "image/webp");
        assertThat(webpRes.dto().status()).isEqualTo("GOOD");
        assertThat(webpRes.dto().width()).isEqualTo(1200);
        assertThat(webpRes.dto().height()).isEqualTo(900);
        assertThat(webpRes.dto().issues()).isEmpty();
        assertThat(webpRes.decodedImage()).isNull();
        var webpVision = qualityAnalyzer.prepareForVision(null, validWebp, "image/webp", 1024);
        assertThat(webpVision.contentType()).isEqualTo("image/webp");
        assertThat(webpVision.bytes()).isEqualTo(validWebp);

        // 2. Corrupt undecodable non-WebP bytes -> POOR + UNREADABLE (never falsely GOOD)
        byte[] corruptJpeg = new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0x00, 0x12, 0x34, 0x56};
        var corruptRes = qualityAnalyzer.analyze(1, "/api/v1/media/bad-1", corruptJpeg, "image/jpeg");
        assertThat(corruptRes.dto().status()).isEqualTo("POOR");
        assertThat(corruptRes.dto().issues()).contains("UNREADABLE");
        assertThat(corruptRes.dto().guidance()).contains("Ảnh #2");
        assertThat(corruptRes.decodedImage()).isNull();

        // 3. High-resolution 4000x3000 JPEG is decoded with ImageReadParam subsampling <= 1600px
        //    while still reporting the true original 4000x3000 dimensions (prevents 40MP heap OOM)
        BufferedImage highRes = new BufferedImage(4000, 3000, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = highRes.createGraphics();
        g.setColor(new Color(220, 220, 220));
        g.fillRect(0, 0, 4000, 3000);
        g.setColor(new Color(35, 35, 35));
        for (int i = 0; i < 4000; i += 200) {
            g.fillRect(i, 0, 80, 3000);
        }
        g.dispose();
        byte[] highResBytes = toJpeg(highRes);
        highRes = null;

        var highResResult = qualityAnalyzer.analyze(0, "/api/v1/media/highres", highResBytes, "image/jpeg");
        assertThat(highResResult.dto().width()).isEqualTo(4000);
        assertThat(highResResult.dto().height()).isEqualTo(3000);
        assertThat(highResResult.decodedImage()).isNotNull();
        assertThat(Math.max(
                highResResult.decodedImage().getWidth(),
                highResResult.decodedImage().getHeight()
        )).isLessThanOrEqualTo(1600);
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
        IsbnLookupService isbnLookup = new IsbnLookupService(props, objectMapper, Clock.systemUTC());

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
    void isbnLookupCachesHitsAndConfirmedMissesWithTtlAndNeverCachesTransientErrors() throws Exception {
        AtomicInteger openLibHits = new AtomicInteger(0);
        AtomicInteger googleHits = new AtomicInteger(0);
        AtomicBoolean failTransientIsbn = new AtomicBoolean(true);

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/books", exchange -> {
            openLibHits.incrementAndGet();
            String query = exchange.getRequestURI().getQuery();
            int status = 200;
            String body = "{}";
            if (query != null && query.contains("9780596517748")) {
                body = """
                        {
                          "ISBN:9780596517748": {
                            "title": "JavaScript: The Good Parts",
                            "authors": [{"name": "Douglas Crockford"}],
                            "publishers": [{"name": "O'Reilly Media"}],
                            "publish_date": "2008"
                          }
                        }
                        """;
            } else if (query != null && query.contains("9781449373320")) {
                if (failTransientIsbn.get()) {
                    status = 500;
                    body = "upstream error";
                } else {
                    body = """
                            {
                              "ISBN:9781449373320": {
                                "title": "Designing Data-Intensive Applications",
                                "authors": [{"name": "Martin Kleppmann"}],
                                "publishers": [{"name": "O'Reilly Media"}],
                                "publish_date": "2017"
                              }
                            }
                            """;
                }
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.createContext("/books/v1/volumes", exchange -> {
            googleHits.incrementAndGet();
            String query = exchange.getRequestURI().getQuery();
            int status = 200;
            String body = "{\"totalItems\":0}";
            if (query != null && query.contains("9781449373320") && failTransientIsbn.get()) {
                status = 503;
                body = "service unavailable";
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();

        try {
            MutableClock clock = new MutableClock(Instant.parse("2026-12-20T10:00:00Z"));
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            AiListingProperties props = new AiListingProperties(
                    true, "http://localhost:20128/v1", "k", "m", "", 10, 2000, 1280, 60, 24, 20, 600, true, 1500
            );
            IsbnLookupService service = new IsbnLookupService(props, objectMapper, clock, baseUrl, baseUrl);

            // 1. Positive hit is cached within TTL
            Optional<IsbnLookupService.BookMetadata> found1 = service.lookup("9780596517748");
            assertThat(found1).isPresent();
            assertThat(found1.get().title()).isEqualTo("JavaScript: The Good Parts");
            assertThat(found1.get().authors()).containsExactly("Douglas Crockford");
            int hitsAfterFirst = openLibHits.get();

            Optional<IsbnLookupService.BookMetadata> found2 = service.lookup("9780596517748");
            assertThat(found2).isPresent();
            assertThat(openLibHits.get()).isEqualTo(hitsAfterFirst);

            // 2. Confirmed miss (both 200 empty) is cached for NEGATIVE_TTL, then retried after TTL expires
            int hitsBeforeMiss = openLibHits.get();
            assertThat(service.lookup("9781491950357")).isEmpty();
            int hitsAfterFirstMiss = openLibHits.get();
            assertThat(hitsAfterFirstMiss).isGreaterThan(hitsBeforeMiss);
            assertThat(googleHits.get()).isGreaterThan(0);

            assertThat(service.lookup("9781491950357")).isEmpty();
            assertThat(openLibHits.get()).isEqualTo(hitsAfterFirstMiss); // served from negative cache

            clock.advance(Duration.ofMinutes(11));
            assertThat(service.lookup("9781491950357")).isEmpty();
            assertThat(openLibHits.get()).isGreaterThan(hitsAfterFirstMiss); // re-queried after expiry

            // 3. Transient 500/503 failure is NEVER cached -> immediate retry succeeds once upstream recovers
            assertThat(service.lookup("9781449373320")).isEmpty();
            failTransientIsbn.set(false);
            Optional<IsbnLookupService.BookMetadata> recovered = service.lookup("9781449373320");
            assertThat(recovered).isPresent();
            assertThat(recovered.get().title()).isEqualTo("Designing Data-Intensive Applications");
        } finally {
            server.stop(0);
        }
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

    @Test
    void visionClientStopsImmediatelyOnAuthErrorWithoutTryingFallback() throws Exception {
        List<String> requestedModels = new CopyOnWriteArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            requestedModels.add(objectMapper.readTree(reqBody).path("model").asText());
            byte[] respBytes = "{\"error\":{\"message\":\"Invalid API key\"}}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(401, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(respBytes);
            }
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            AiListingProperties props = new AiListingProperties(
                    true, baseUrl, "bad-key", "model-primary", "model-fallback",
                    10, 20, 2400, 1280, 120, 24, 20, 600, false, 1000
            );
            OpenAiCompatibleVisionClient client = new OpenAiCompatibleVisionClient(props, objectMapper, Clock.systemUTC());
            var req = new VisionGatewayClient.VisionRequest(
                    "sys", "user", List.of(new VisionGatewayClient.VisionImage(0, "image/jpeg", new byte[]{1, 2, 3}))
            );

            assertThatThrownBy(() -> client.analyze(req))
                    .isInstanceOf(AuthFailure.class)
                    .satisfies(ex -> {
                        AuthFailure failure = (AuthFailure) ex;
                        assertThat(failure.status).isEqualTo(503);
                        assertThat(failure.code).isEqualTo("AI_SERVICE_UNAVAILABLE");
                    });
            assertThat(requestedModels).containsExactly("model-primary");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void visionClientFailsOverOn429And5xxAndDoesNotCooldownOnLocalPayload400() throws Exception {
        List<String> requestedModels = new CopyOnWriteArrayList<>();
        AtomicInteger callStage = new AtomicInteger(0);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String model = objectMapper.readTree(reqBody).path("model").asText();
            requestedModels.add(model);

            int status;
            String body;
            int stage = callStage.get();
            if (stage == 0) {
                if ("model-rate-limited".equals(model)) {
                    status = 429;
                    body = "{\"error\":{\"message\":\"Rate limit exceeded\"}}";
                } else if ("model-503".equals(model)) {
                    status = 503;
                    body = "{\"error\":{\"message\":\"Upstream overloaded\"}}";
                } else {
                    status = 200;
                    body = "{\"model\":\"model-ok\",\"choices\":[{\"message\":{\"content\":\"{\\\"detectedItemSummary\\\":\\\"Đèn học\\\",\\\"overallConfidence\\\":\\\"HIGH\\\"}\"}}]}";
                }
            } else if (stage == 1 && "model-primary".equals(model)) {
                status = 400;
                body = "{\"error\":{\"message\":\"Invalid image payload encoding\"}}";
            } else {
                status = 200;
                body = "{\"model\":\"" + model + "\",\"choices\":[{\"message\":{\"content\":\"{\\\"detectedItemSummary\\\":\\\"Bàn học\\\",\\\"overallConfidence\\\":\\\"HIGH\\\"}\"}}]}";
            }
            byte[] respBytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(respBytes);
            }
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            Clock fixedClock = Clock.fixed(Instant.parse("2026-12-20T10:00:00Z"), ZoneOffset.UTC);
            var req = new VisionGatewayClient.VisionRequest(
                    "sys", "user", List.of(new VisionGatewayClient.VisionImage(0, "image/jpeg", new byte[]{1, 2, 3}))
            );

            // Part A: 429 and 503 cool down both failing models -> 2nd call skips straight to healthy model-ok
            AiListingProperties propsA = new AiListingProperties(
                    true, baseUrl, "key", "model-rate-limited", "model-503,model-ok",
                    10, 30, 2400, 1280, 120, 24, 20, 600, false, 1000
            );
            OpenAiCompatibleVisionClient clientA = new OpenAiCompatibleVisionClient(propsA, objectMapper, fixedClock);
            VisionGatewayClient.VisionResult first = clientA.analyze(req);
            assertThat(first.modelUsed()).isEqualTo("model-ok");
            assertThat(requestedModels).containsExactly("model-rate-limited", "model-503", "model-ok");

            requestedModels.clear();
            VisionGatewayClient.VisionResult second = clientA.analyze(req);
            assertThat(second.modelUsed()).isEqualTo("model-ok");
            assertThat(requestedModels).containsExactly("model-ok");

            // Part B: local payload HTTP 400 falls back for current request but MUST NOT globally cool down model-primary
            callStage.set(1);
            requestedModels.clear();
            AiListingProperties propsB = new AiListingProperties(
                    true, baseUrl, "key", "model-primary", "model-backup",
                    10, 30, 2400, 1280, 120, 24, 20, 600, false, 1000
            );
            OpenAiCompatibleVisionClient clientB = new OpenAiCompatibleVisionClient(propsB, objectMapper, fixedClock);
            VisionGatewayClient.VisionResult fallbackRes = clientB.analyze(req);
            assertThat(fallbackRes.modelUsed()).isEqualTo("model-backup");
            assertThat(requestedModels).containsExactly("model-primary", "model-backup");

            callStage.set(2);
            requestedModels.clear();
            VisionGatewayClient.VisionResult nextCall = clientB.analyze(req);
            assertThat(nextCall.modelUsed()).isEqualTo("model-primary");
            assertThat(requestedModels).containsExactly("model-primary");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void visionClientEnforcesTotalBudgetCapAndExtractsJsonWithLeadingBraces() throws Exception {
        // 1. JSON extraction ignores stray braces in leading prose
        String messy = "Chú thích {tạm} cho người bán:\n{\"detectedItemSummary\":\"Quạt mini\",\"overallConfidence\":\"HIGH\"}\nCảm ơn.";
        String extracted = OpenAiCompatibleVisionClient.extractJsonObject(messy, objectMapper);
        assertThat(objectMapper.readTree(extracted).path("detectedItemSummary").asText()).isEqualTo("Quạt mini");

        // 2. Total wall-clock budget cap stops failover chain instead of hanging across all models
        List<String> requestedModels = new CopyOnWriteArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            requestedModels.add(objectMapper.readTree(reqBody).path("model").asText());
            try {
                Thread.sleep(2300);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            byte[] respBytes = "{}".getBytes(StandardCharsets.UTF_8);
            try {
                exchange.sendResponseHeaders(200, respBytes.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(respBytes);
                }
            } catch (Exception ignored) {
                // Client already timed out cleanly
            }
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            AiListingProperties props = new AiListingProperties(
                    true, baseUrl, "key", "slow-1", "slow-2,slow-3",
                    2, 3, 2400, 1280, 120, 24, 20, 600, false, 1000
            );
            OpenAiCompatibleVisionClient client = new OpenAiCompatibleVisionClient(props, objectMapper, Clock.systemUTC());
            var req = new VisionGatewayClient.VisionRequest(
                    "sys", "user", List.of(new VisionGatewayClient.VisionImage(0, "image/jpeg", new byte[]{1, 2, 3}))
            );

            long startNanos = System.nanoTime();
            assertThatThrownBy(() -> client.analyze(req))
                    .isInstanceOf(AuthFailure.class)
                    .satisfies(ex -> assertThat(((AuthFailure) ex).status).isEqualTo(503));
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            assertThat(requestedModels).containsExactly("slow-1");
            assertThat(elapsedMs).isLessThan(3500L);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void visionClientParsesContentArrayHandlesTruncatedLengthFailoverAndNarrows400Cooldown() throws Exception {
        // 1. Narrowed HTTP 400 check: image format error must NOT globally cooldown model,
        //    while explicit "model is not supported" DOES cooldown.
        assertThat(OpenAiCompatibleVisionClient.shouldCooldownModel(
                400, "Image format image/webp is not supported by this endpoint"
        )).isFalse();
        assertThat(OpenAiCompatibleVisionClient.shouldCooldownModel(
                400, "Requested model is not supported in this region"
        )).isTrue();
        assertThat(OpenAiCompatibleVisionClient.shouldCooldownModel(
                400, "Unsupported model: oc/legacy"
        )).isTrue();

        // 2. Truncated finish_reason=length on model-1 fails over cleanly to model-2 returning content[] parts
        List<String> requestedModels = new CopyOnWriteArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            String reqBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String model = objectMapper.readTree(reqBody).path("model").asText();
            requestedModels.add(model);

            String body;
            if ("model-truncated".equals(model)) {
                body = """
                        {
                          "model": "model-truncated",
                          "choices": [
                            {
                              "finish_reason": "length",
                              "message": {
                                "role": "assistant",
                                "content": "{\\"detectedItemSummary\\":\\"Bị cắt giữa chừng"
                              }
                            }
                          ],
                          "usage": { "completion_tokens_details": { "reasoning_tokens": 3000 } }
                        }
                        """;
            } else {
                body = """
                        {
                          "model": "model-parts",
                          "choices": [
                            {
                              "finish_reason": "stop",
                              "message": {
                                "role": "assistant",
                                "content": [
                                  { "type": "text", "text": "Kết quả phân tích: " },
                                  { "type": "text", "text": "{\\"detectedItemSummary\\":\\"Bàn học gấp\\",\\"overallConfidence\\":\\"HIGH\\"}" }
                                ]
                              }
                            }
                          ],
                          "usage": { "prompt_tokens": 600, "completion_tokens": 110 }
                        }
                        """;
            }
            byte[] respBytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(respBytes);
            }
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            AiListingProperties props = new AiListingProperties(
                    true, baseUrl, "key", "model-truncated", "model-parts",
                    10, 20, 2400, 1280, 120, 24, 20, 600, false, 1000
            );
            OpenAiCompatibleVisionClient client = new OpenAiCompatibleVisionClient(props, objectMapper, Clock.systemUTC());
            var req = new VisionGatewayClient.VisionRequest(
                    "sys", "user", List.of(new VisionGatewayClient.VisionImage(0, "image/jpeg", new byte[]{1, 2, 3}))
            );

            VisionGatewayClient.VisionResult result = client.analyze(req);
            assertThat(result.modelUsed()).isEqualTo("model-parts");
            assertThat(objectMapper.readTree(result.rawJsonContent()).path("detectedItemSummary").asText())
                    .isEqualTo("Bàn học gấp");
            assertThat(requestedModels).containsExactly("model-truncated", "model-parts");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void isbnLookupFallsBackToGoogleBooksWhenOpenLibraryReturnsEmpty() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/books", exchange -> {
            byte[] bytes = "{}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.createContext("/books/v1/volumes", exchange -> {
            String body = """
                    {
                      "totalItems": 1,
                      "items": [
                        {
                          "volumeInfo": {
                            "title": "Clean Code",
                            "authors": ["Robert C. Martin"],
                            "publisher": "Prentice Hall",
                            "publishedDate": "2008-08-01"
                          }
                        }
                      ]
                    }
                    """;
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            AiListingProperties props = new AiListingProperties(
                    true, "http://localhost:20128/v1", "k", "m", "", 10, 2000, 1280, 60, 24, 20, 600, true, 1500
            );
            IsbnLookupService service = new IsbnLookupService(props, objectMapper, Clock.systemUTC(), baseUrl, baseUrl);

            Optional<IsbnLookupService.BookMetadata> found = service.lookup("9780132350884");
            assertThat(found).isPresent();
            assertThat(found.get().title()).isEqualTo("Clean Code");
            assertThat(found.get().authors()).containsExactly("Robert C. Martin");
            assertThat(found.get().publisher()).isEqualTo("Prentice Hall");
            assertThat(found.get().publishYear()).isEqualTo("2008");
        } finally {
            server.stop(0);
        }
    }

    private static byte[] createMinimalVp8xWebp(int width, int height) {
        ByteBuffer buf = ByteBuffer.allocate(30).order(ByteOrder.LITTLE_ENDIAN);
        buf.put("RIFF".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(22);
        buf.put("WEBP".getBytes(StandardCharsets.US_ASCII));
        buf.put("VP8X".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(10);
        buf.putInt(0); // flags
        int wMinus1 = width - 1;
        int hMinus1 = height - 1;
        buf.put((byte) (wMinus1 & 0xFF));
        buf.put((byte) ((wMinus1 >> 8) & 0xFF));
        buf.put((byte) ((wMinus1 >> 16) & 0xFF));
        buf.put((byte) (hMinus1 & 0xFF));
        buf.put((byte) ((hMinus1 >> 8) & 0xFF));
        buf.put((byte) ((hMinus1 >> 16) & 0xFF));
        return buf.array();
    }

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        private MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        void advance(Duration duration) {
            current.updateAndGet(now -> now.plus(duration));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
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
