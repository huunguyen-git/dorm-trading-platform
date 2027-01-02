package com.dormtrading.catalog.ai;

import com.dormtrading.catalog.ListingDtos;
import com.dormtrading.catalog.ListingValidation;
import com.dormtrading.catalog.discovery.DiscoveryService;
import com.dormtrading.catalog.media.MediaStorage;
import com.dormtrading.iam.auth.AuthFailure;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.Resource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Orchestrates the 4-stage Photo-to-Listing AI pipeline (AI-01):
 * (1) Strict ownership & quality analysis -> (2) ZXing barcode + ISBN/course enrichment ->
 * (3) Resilient multimodal Vision AI inference -> (4) Guardrail post-processing & per-user caching.
 */
@Service
public class AiListingDraftService {

    private static final Logger log = LoggerFactory.getLogger(AiListingDraftService.class);

    private static final int MAX_SELLER_HINT_LENGTH = 200;
    private static final int MAX_AI_MISSING_ANGLES = 2;
    private static final int MAX_TOTAL_MISSING_ANGLES = 3;
    private static final int MAX_DEFECTS = 3;
    private static final int MAX_ISBN_LOOKUPS_PER_REQUEST = 2;
    private static final long MAX_ISBN_BUDGET_MS = 4_000L;
    private static final int RATE_LIMIT_SWEEP_THRESHOLD = 512;
    private static final Set<String> TEXTBOOK_CATEGORY_IDS = Set.of(
            "GIAO_TRINH", "GT_CNTT", "GT_KINH_TE", "GT_DAI_CUONG", "GT_NGOAI_NGU"
    );
    private static final Pattern MEDIA_PATH_UUID_PATTERN = Pattern.compile(
            "^/api/v1/media/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$"
    );

    private final JdbcTemplate db;
    private final MediaStorage mediaStorage;
    private final DiscoveryService discoveryService;
    private final ImageQualityAnalyzer qualityAnalyzer;
    private final BarcodeScannerService barcodeScanner;
    private final IsbnLookupService isbnLookupService;
    private final CourseCatalogMatcher courseMatcher;
    private final AiListingPromptBuilder promptBuilder;
    private final VisionGatewayClient visionClient;
    private final AiListingProperties properties;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    private final ConcurrentHashMap<UUID, Deque<Instant>> rateLimitWindows = new ConcurrentHashMap<>();

    public AiListingDraftService(
            JdbcTemplate db,
            MediaStorage mediaStorage,
            DiscoveryService discoveryService,
            ImageQualityAnalyzer qualityAnalyzer,
            BarcodeScannerService barcodeScanner,
            IsbnLookupService isbnLookupService,
            CourseCatalogMatcher courseMatcher,
            AiListingPromptBuilder promptBuilder,
            VisionGatewayClient visionClient,
            AiListingProperties properties,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.db = db;
        this.mediaStorage = mediaStorage;
        this.discoveryService = discoveryService;
        this.qualityAnalyzer = qualityAnalyzer;
        this.barcodeScanner = barcodeScanner;
        this.isbnLookupService = isbnLookupService;
        this.courseMatcher = courseMatcher;
        this.promptBuilder = promptBuilder;
        this.visionClient = visionClient;
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    private record OwnedMediaRecord(
            UUID id,
            String canonicalUrl,
            String storageKey,
            String contentType,
            String sha256
    ) {
    }

    public AiListingDtos.AiDraftResponse generateDraft(UUID sellerId, AiListingDtos.AiDraftRequest request) {
        if (sellerId == null) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Yêu cầu đăng nhập.");
        }
        verifyActiveSeller(sellerId);

        if (!properties.isEnabled()) {
            throw new AuthFailure(
                    503,
                    "AI_SERVICE_DISABLED",
                    "Tính năng gợi ý bài đăng bằng AI đang tạm tắt. Bạn vẫn có thể nhập thông tin thủ công."
            );
        }
        if (visionClient instanceof OpenAiCompatibleVisionClient && !properties.isConfigured()) {
            throw new AuthFailure(
                    503,
                    "AI_SERVICE_UNAVAILABLE",
                    "Dịch vụ AI phân tích ảnh chưa được cấu hình trên máy chủ. Bạn vẫn có thể điền bài đăng thủ công."
            );
        }

        if (request == null || request.mediaUrls() == null || request.mediaUrls().isEmpty()) {
            throw new AuthFailure(400, "INVALID_INPUT", "Vui lòng tải lên từ 1 đến 5 ảnh thực tế trước khi phân tích bằng AI.");
        }
        if (request.mediaUrls().size() > ListingValidation.MAX_IMAGES) {
            throw new AuthFailure(400, "INVALID_INPUT", "Chỉ hỗ trợ phân tích tối đa 5 ảnh cho mỗi bài đăng.");
        }

        String contextMode = normalizeContextMode(request.contextMode());
        String sellerHint = normalizeSellerHint(request.sellerHint());
        boolean forceRefresh = Boolean.TRUE.equals(request.forceRefresh());

        // Strict NFR-01 & SSRF protection: only internal /api/v1/media/{uuid} photos owned by caller
        List<UUID> requestedIds = extractAndDeduplicateMediaIds(request.mediaUrls());
        List<OwnedMediaRecord> ownedMedia = loadOwnedMediaInOrder(sellerId, requestedIds);

        String cacheKey = computeCacheKey(ownedMedia, contextMode, sellerHint);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);

        if (!forceRefresh) {
            Optional<AiListingDtos.AiDraftResponse> cached = loadCachedDraft(sellerId, cacheKey, ownedMedia, now);
            if (cached.isPresent()) {
                return cached.get();
            }
        }

        Instant rateLimitSlot = acquireRateLimitSlot(sellerId, now);

        long totalStartNanos = System.nanoTime();

        // Stage 1 & 2 (streaming per-photo to keep peak heap bounded to <= 1 subsampled image at a time):
        // Load bytes -> bounded quality analysis -> ZXing barcode scan -> downscaled JPEG vision payload -> release image.
        List<AiListingDtos.PhotoQualityDto> photoQualities = new ArrayList<>(ownedMedia.size());
        List<VisionGatewayClient.VisionImage> visionImages = new ArrayList<>(ownedMedia.size());
        List<AiListingDtos.BarcodeMatchDto> scannedBarcodes = new ArrayList<>();
        Set<String> seenBarcodes = new LinkedHashSet<>();
        int externalIsbnLookups = 0;
        long isbnDeadlineNanos = System.nanoTime() + (MAX_ISBN_BUDGET_MS * 1_000_000L);

        try {
            for (int i = 0; i < ownedMedia.size(); i++) {
                OwnedMediaRecord media = ownedMedia.get(i);
                byte[] rawBytes = readMediaBytes(media);
                ImageQualityAnalyzer.QualityResult qualityResult = qualityAnalyzer.analyze(
                        i,
                        media.canonicalUrl(),
                        rawBytes,
                        media.contentType()
                );
                photoQualities.add(qualityResult.dto());

                boolean unreadable = qualityResult.dto().issues().contains("UNREADABLE");
                BufferedImage boundedDecoded = qualityResult.decodedImage();
                if (boundedDecoded != null) {
                    List<BarcodeScannerService.ScannedBarcode> found = barcodeScanner.scan(boundedDecoded, i);
                    for (BarcodeScannerService.ScannedBarcode b : found) {
                        String dedupKey = b.format() + ":" + b.rawValue();
                        if (!seenBarcodes.add(dedupKey)) {
                            continue;
                        }
                        boolean allowExternalLookup = externalIsbnLookups < MAX_ISBN_LOOKUPS_PER_REQUEST
                                && System.nanoTime() < isbnDeadlineNanos;
                        if (b.isbn13() != null && allowExternalLookup) {
                            externalIsbnLookups++;
                        }
                        scannedBarcodes.add(enrichBarcode(b, "ZXING_BARCODE", allowExternalLookup));
                    }
                }

                // Skip corrupt/undecodable non-WebP files from Vision payload while keeping valid WebP & readable images
                if (!unreadable) {
                    ImageQualityAnalyzer.VisionImagePayload visionPayload = qualityAnalyzer.prepareForVision(
                            boundedDecoded,
                            rawBytes,
                            media.contentType(),
                            properties.getMaxImageEdge()
                    );
                    visionImages.add(new VisionGatewayClient.VisionImage(i, visionPayload.contentType(), visionPayload.bytes()));
                }
                // boundedDecoded goes out of scope immediately at end of iteration -> eligible for GC before next photo & Vision API call
            }

            if (visionImages.isEmpty()) {
                throw new AuthFailure(
                        400,
                        "INVALID_INPUT",
                        "Không thể đọc dữ liệu ảnh đã tải lên. Vui lòng chụp hoặc chọn lại ảnh JPEG, PNG hoặc WebP hợp lệ."
                );
            }
        } catch (RuntimeException ex) {
            releaseRateLimitSlot(sellerId, rateLimitSlot);
            throw ex;
        }

        // Load live UniPass categories from PostgreSQL so categoryId is always grounded
        List<ListingDtos.ListingCategoryDto> categories = discoveryService.getCategories().items();

        // Stage 3: Multimodal Vision AI inference (with resilient model failover)
        String systemPrompt = promptBuilder.buildSystemPrompt();
        String userPrompt = promptBuilder.buildUserPrompt(
                contextMode,
                sellerHint,
                categories,
                photoQualities,
                scannedBarcodes
        );
        VisionGatewayClient.VisionResult visionResult;
        try {
            visionResult = visionClient.analyze(
                    new VisionGatewayClient.VisionRequest(systemPrompt, userPrompt, visionImages)
            );
        } catch (AuthFailure failure) {
            if (failure.status == 503) {
                releaseRateLimitSlot(sellerId, rateLimitSlot);
            }
            throw failure;
        }

        long totalLatencyMs = Math.max(1L, (System.nanoTime() - totalStartNanos) / 1_000_000L);

        // Stage 4: Parse, verify guardrails, cross-check ISBN/courses, merge blur retakes, and cache
        UUID draftId = UUID.randomUUID();
        AiListingDtos.AiDraftResponse response;
        try {
            response = assembleAndValidateDraft(
                    draftId,
                    visionResult,
                    totalLatencyMs,
                    categories,
                    photoQualities,
                    scannedBarcodes,
                    externalIsbnLookups < MAX_ISBN_LOOKUPS_PER_REQUEST && System.nanoTime() < isbnDeadlineNanos
            );
        } catch (AuthFailure failure) {
            if (failure.status == 503) {
                releaseRateLimitSlot(sellerId, rateLimitSlot);
            }
            throw failure;
        }

        saveCachedDraft(
                draftId,
                sellerId,
                cacheKey,
                visionResult.modelUsed(),
                requestedIds,
                response,
                (int) Math.min(Integer.MAX_VALUE, totalLatencyMs),
                visionResult.inputTokens(),
                visionResult.outputTokens(),
                now
        );

        return response;
    }

    @Transactional
    public int cleanupExpiredCache(int batchSize) {
        int limit = Math.max(1, Math.min(batchSize, 2000));
        Instant now = clock.instant();
        return db.update(
                """
                DELETE FROM ai_listing_draft_cache
                WHERE id IN (
                    SELECT id
                    FROM ai_listing_draft_cache
                    WHERE expires_at <= ?
                    LIMIT ?
                )
                """,
                Timestamp.from(now),
                limit
        );
    }

    private AiListingDtos.AiDraftResponse assembleAndValidateDraft(
            UUID draftId,
            VisionGatewayClient.VisionResult visionResult,
            long latencyMs,
            List<ListingDtos.ListingCategoryDto> categories,
            List<AiListingDtos.PhotoQualityDto> photoQualities,
            List<AiListingDtos.BarcodeMatchDto> scannedBarcodes,
            boolean allowExternalIsbnLookup
    ) {
        JsonNode root;
        try {
            root = objectMapper.readTree(visionResult.rawJsonContent());
        } catch (Exception e) {
            throw new AuthFailure(
                    503,
                    "AI_SERVICE_UNAVAILABLE",
                    "Phản hồi từ AI không đúng định dạng. Vui lòng thử lại hoặc nhập thủ công."
            );
        }

        Map<String, ListingDtos.ListingCategoryDto> categoryById = new LinkedHashMap<>();
        for (ListingDtos.ListingCategoryDto cat : categories) {
            categoryById.put(cat.id(), cat);
        }

        JsonNode suggestedNode = root.path("suggested");
        List<AiListingDtos.BarcodeMatchDto> allBarcodes = new ArrayList<>(scannedBarcodes);

        // If Vision AI read an ISBN string printed on the cover/copyright page, verify checksum & enrich it too
        String vlmIsbnRaw = nullableTrimmed(suggestedNode.path("isbnDetected").asText(null));
        if (vlmIsbnRaw != null) {
            BarcodeScannerService.extractValidIsbn13FromText(vlmIsbnRaw).ifPresent(isbn13 -> {
                boolean alreadyHasIsbn = allBarcodes.stream().anyMatch(b -> isbn13.equals(b.isbn13()));
                if (!alreadyHasIsbn) {
                    BarcodeScannerService.ScannedBarcode ocrBarcode =
                            new BarcodeScannerService.ScannedBarcode(isbn13, "ISBN_13", isbn13, 0);
                    allBarcodes.add(enrichBarcode(ocrBarcode, "VISION_OCR", allowExternalIsbnLookup));
                }
            });
        }

        AiListingDtos.BarcodeMatchDto primaryBookBarcode = allBarcodes.stream()
                .filter(b -> b.isbn13() != null)
                .findFirst()
                .orElse(null);

        String rawCategoryId = nullableTrimmed(suggestedNode.path("categoryId").asText(null));
        ListingDtos.ListingCategoryDto resolvedCategory = resolveCategory(
                rawCategoryId,
                root.path("isTextbook").asBoolean(false),
                primaryBookBarcode,
                categoryById
        );

        // Keep isTextbook strictly consistent with resolvedCategory so non-textbook categories
        // are never paired with isTextbook=true (and verified ISBN books reconcile to a textbook category).
        boolean isTextbook = isTextbookCategory(resolvedCategory)
                || (resolvedCategory == null && primaryBookBarcode != null && primaryBookBarcode.isbn13() != null);

        String title = clamp(nullableTrimmed(suggestedNode.path("title").asText(null)), ListingValidation.MAX_TITLE_LENGTH);
        String itemName = clamp(nullableTrimmed(suggestedNode.path("itemName").asText(null)), ListingValidation.MAX_TITLE_LENGTH);
        String condition = clamp(nullableTrimmed(suggestedNode.path("condition").asText(null)), ListingValidation.MAX_CONDITION_LENGTH);
        String description = clamp(nullableTrimmed(suggestedNode.path("description").asText(null)), ListingValidation.MAX_DESCRIPTION_LENGTH);
        String courseCode = clamp(nullableTrimmed(suggestedNode.path("courseCode").asText(null)), ListingValidation.MAX_COURSE_CODE_LENGTH);
        String courseName = clamp(nullableTrimmed(suggestedNode.path("courseName").asText(null)), ListingValidation.MAX_COURSE_NAME_LENGTH);
        String author = clamp(nullableTrimmed(suggestedNode.path("author").asText(null)), ListingValidation.MAX_AUTHOR_LENGTH);
        String edition = clamp(nullableTrimmed(suggestedNode.path("edition").asText(null)), 100);

        if (title == null && primaryBookBarcode != null && primaryBookBarcode.bookTitle() != null) {
            title = clamp("Giáo trình " + primaryBookBarcode.bookTitle(), ListingValidation.MAX_TITLE_LENGTH);
        }
        if (itemName == null && title != null) {
            itemName = clamp(title, 90);
        }
        if (title == null && itemName != null) {
            title = itemName;
        }

        // Enrich textbook metadata using verified ISBN & UIT/ĐHQG-HCM course catalog
        boolean courseVerifiedByCatalog = false;
        boolean authorVerifiedByIsbn = false;
        if (isTextbook) {
            if ((author == null || author.isBlank()) && primaryBookBarcode != null
                    && primaryBookBarcode.authors() != null && !primaryBookBarcode.authors().isEmpty()) {
                author = clamp(String.join(", ", primaryBookBarcode.authors()), ListingValidation.MAX_AUTHOR_LENGTH);
                authorVerifiedByIsbn = true;
            }
            if (courseCode != null) {
                courseCode = courseCode.toUpperCase(Locale.ROOT);
                Optional<CourseCatalogMatcher.CourseMatch> byCode = courseMatcher.matchByCourseCode(courseCode);
                if (byCode.isPresent()) {
                    courseCode = byCode.get().courseCode();
                    if (courseName == null) {
                        courseName = byCode.get().courseName();
                    }
                    courseVerifiedByCatalog = true;
                }
            }
            if (courseCode == null) {
                Optional<CourseCatalogMatcher.CourseMatch> byBarcodeOrText = primaryBookBarcode != null
                        && primaryBookBarcode.matchedCourseCode() != null
                        ? Optional.of(new CourseCatalogMatcher.CourseMatch(
                                primaryBookBarcode.matchedCourseCode(),
                                primaryBookBarcode.matchedCourseName(),
                                resolvedCategory != null ? resolvedCategory.id() : "GIAO_TRINH"))
                        : courseMatcher.matchByText(title, description, author,
                                primaryBookBarcode != null ? primaryBookBarcode.bookTitle() : null);
                if (byBarcodeOrText.isPresent()) {
                    courseCode = byBarcodeOrText.get().courseCode();
                    if (courseName == null) {
                        courseName = byBarcodeOrText.get().courseName();
                    }
                    courseVerifiedByCatalog = true;
                    if (resolvedCategory == null || "GIAO_TRINH".equals(resolvedCategory.id())) {
                        ListingDtos.ListingCategoryDto refined = categoryById.get(byBarcodeOrText.get().suggestedCategoryId());
                        if (refined != null) {
                            resolvedCategory = refined;
                        }
                    }
                }
            }
        } else {
            // Mirror ListingFormContent F-28 rule: never emit textbook metadata for non-textbook categories
            courseCode = null;
            courseName = null;
            author = null;
            edition = null;
        }

        Integer suggestedPriceVnd = parseSanitizedPrice(suggestedNode.path("suggestedPriceVnd"));

        List<AiListingDtos.DetectedDefectDto> defects = parseDefects(root.path("defects"), photoQualities.size());
        if (condition == null) {
            condition = buildFallbackCondition(defects);
        }

        List<AiListingDtos.MissingAngleDto> missingAngles = mergeMissingAnglesWithQuality(
                parseMissingAngles(root.path("missingAngles"), photoQualities.size()),
                photoQualities
        );

        Map<String, AiListingDtos.FieldProvenanceDto> fieldMeta = parseFieldMeta(
                root.path("fieldMeta"),
                photoQualities.size(),
                primaryBookBarcode,
                courseVerifiedByCatalog,
                authorVerifiedByIsbn
        );

        String summary = clamp(nullableTrimmed(root.path("detectedItemSummary").asText(null)), 240);
        if (summary == null) {
            summary = title != null ? title : "Đã phân tích hình ảnh sản phẩm";
        }

        String overallConfidence = normalizeConfidence(root.path("overallConfidence").asText("MEDIUM"));
        boolean hasPoorQuality = photoQualities.stream()
                .anyMatch(q -> AiListingDtos.PhotoQualityStatus.POOR.name().equals(q.status()));
        if (hasPoorQuality && "HIGH".equals(overallConfidence)) {
            overallConfidence = "MEDIUM";
        }

        AiListingDtos.SuggestedFieldsDto suggested = new AiListingDtos.SuggestedFieldsDto(
                itemName,
                title,
                resolvedCategory != null ? resolvedCategory.id() : null,
                resolvedCategory != null ? resolvedCategory.name() : null,
                condition,
                description,
                courseCode,
                courseName,
                author,
                edition,
                suggestedPriceVnd,
                null
        );

        return new AiListingDtos.AiDraftResponse(
                draftId,
                false,
                visionResult.modelUsed(),
                latencyMs,
                summary,
                overallConfidence,
                isTextbook,
                suggested,
                fieldMeta,
                List.copyOf(allBarcodes),
                defects,
                List.copyOf(photoQualities),
                missingAngles
        );
    }

    private AiListingDtos.BarcodeMatchDto enrichBarcode(
            BarcodeScannerService.ScannedBarcode barcode,
            String source,
            boolean allowExternalLookup
    ) {
        String bookTitle = null;
        List<String> authors = List.of();
        String publisher = null;
        String publishYear = null;
        String matchedCourseCode = null;
        String matchedCourseName = null;

        if (barcode.isbn13() != null && allowExternalLookup) {
            Optional<IsbnLookupService.BookMetadata> metaOpt = isbnLookupService.lookup(barcode.isbn13());
            if (metaOpt.isPresent()) {
                IsbnLookupService.BookMetadata meta = metaOpt.get();
                bookTitle = meta.title();
                authors = meta.authors();
                publisher = meta.publisher();
                publishYear = meta.publishYear();
                Optional<CourseCatalogMatcher.CourseMatch> course = courseMatcher.matchByText(
                        meta.title(),
                        String.join(" ", meta.authors())
                );
                if (course.isPresent()) {
                    matchedCourseCode = course.get().courseCode();
                    matchedCourseName = course.get().courseName();
                }
            }
        }

        return new AiListingDtos.BarcodeMatchDto(
                barcode.rawValue(),
                barcode.format(),
                barcode.isbn13(),
                barcode.photoIndex(),
                source,
                bookTitle,
                authors,
                publisher,
                publishYear,
                matchedCourseCode,
                matchedCourseName
        );
    }

    private ListingDtos.ListingCategoryDto resolveCategory(
            String rawCategoryId,
            boolean isTextbookFlag,
            AiListingDtos.BarcodeMatchDto bookBarcode,
            Map<String, ListingDtos.ListingCategoryDto> categoryById
    ) {
        ListingDtos.ListingCategoryDto exact = rawCategoryId != null
                ? categoryById.get(rawCategoryId.toUpperCase(Locale.ROOT))
                : null;
        boolean hasVerifiedIsbn = bookBarcode != null && bookBarcode.isbn13() != null;

        if (exact != null && (!hasVerifiedIsbn || isTextbookCategory(exact))) {
            return exact;
        }
        if (bookBarcode != null && bookBarcode.matchedCourseCode() != null) {
            Optional<CourseCatalogMatcher.CourseMatch> match = courseMatcher.matchByCourseCode(bookBarcode.matchedCourseCode());
            if (match.isPresent() && categoryById.containsKey(match.get().suggestedCategoryId())) {
                return categoryById.get(match.get().suggestedCategoryId());
            }
        }
        if ((hasVerifiedIsbn || isTextbookFlag) && categoryById.containsKey("GIAO_TRINH")) {
            return categoryById.get("GIAO_TRINH");
        }
        return exact;
    }

    private static boolean isTextbookCategory(ListingDtos.ListingCategoryDto category) {
        if (category == null) {
            return false;
        }
        if (TEXTBOOK_CATEGORY_IDS.contains(category.id())
                || (category.parentId() != null && "GIAO_TRINH".equals(category.parentId()))) {
            return true;
        }
        String lower = category.name() != null ? category.name().toLowerCase(Locale.ROOT) : "";
        return lower.contains("giáo trình") || lower.contains("sách");
    }

    private List<AiListingDtos.DetectedDefectDto> parseDefects(JsonNode defectsNode, int photoCount) {
        if (defectsNode == null || !defectsNode.isArray()) {
            return List.of();
        }
        List<AiListingDtos.DetectedDefectDto> result = new ArrayList<>();
        for (JsonNode item : defectsNode) {
            if (result.size() >= MAX_DEFECTS || !item.isObject()) {
                continue;
            }
            String desc = clamp(nullableTrimmed(item.path("description").asText(null)), 240);
            if (desc == null) {
                continue;
            }
            String severity = normalizeSeverity(item.path("severity").asText("MINOR"));
            String area = clamp(nullableTrimmed(item.path("area").asText(null)), 80);
            if (area == null) {
                area = "Tổng thể";
            }
            Integer photoIndex = parseValidPhotoIndex(item.path("photoIndex"), photoCount);
            result.add(new AiListingDtos.DetectedDefectDto(severity, area, desc, photoIndex));
        }
        return List.copyOf(result);
    }

    private List<AiListingDtos.MissingAngleDto> parseMissingAngles(JsonNode anglesNode, int photoCount) {
        if (anglesNode == null || !anglesNode.isArray()) {
            return List.of();
        }
        List<AiListingDtos.MissingAngleDto> result = new ArrayList<>();
        Set<String> seenLabels = new LinkedHashSet<>();
        for (JsonNode item : anglesNode) {
            if (result.size() >= MAX_AI_MISSING_ANGLES || !item.isObject()) {
                continue;
            }
            String label = clamp(nullableTrimmed(item.path("label").asText(null)), 90);
            String reason = clamp(nullableTrimmed(item.path("reason").asText(null)), 220);
            if (label == null || reason == null) {
                continue;
            }
            String dedupKey = label.toLowerCase(Locale.ROOT);
            if (!seenLabels.add(dedupKey)) {
                continue;
            }
            String code = clamp(nullableTrimmed(item.path("code").asText(null)), 40);
            if (code == null) {
                code = "EXTRA_ANGLE_" + (result.size() + 1);
            } else {
                code = code.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9_]", "_");
            }
            String priority = "REQUIRED".equalsIgnoreCase(item.path("priority").asText(""))
                    ? AiListingDtos.MissingAnglePriority.REQUIRED.name()
                    : AiListingDtos.MissingAnglePriority.RECOMMENDED.name();
            Integer retakeIndex = parseValidPhotoIndex(item.path("retakePhotoIndex"), photoCount);
            result.add(new AiListingDtos.MissingAngleDto(code, label, reason, priority, retakeIndex));
        }
        return List.copyOf(result);
    }

    private List<AiListingDtos.MissingAngleDto> mergeMissingAnglesWithQuality(
            List<AiListingDtos.MissingAngleDto> aiAngles,
            List<AiListingDtos.PhotoQualityDto> qualities
    ) {
        List<AiListingDtos.MissingAngleDto> merged = new ArrayList<>();
        Set<Integer> coveredRetakes = new LinkedHashSet<>();

        // Always prioritize deterministic blurry/too-dark/overexposed retake prompts first
        for (AiListingDtos.PhotoQualityDto q : qualities) {
            if (AiListingDtos.PhotoQualityStatus.POOR.name().equals(q.status())) {
                coveredRetakes.add(q.photoIndex());
                String label;
                if (q.issues().contains("UNREADABLE")) {
                    label = "Chụp lại Ảnh #" + (q.photoIndex() + 1) + " bị lỗi";
                } else if (q.issues().contains("BLURRY")) {
                    label = "Chụp lại Ảnh #" + (q.photoIndex() + 1) + " rõ nét hơn";
                } else if (q.issues().contains("TOO_DARK")) {
                    label = "Chụp lại Ảnh #" + (q.photoIndex() + 1) + " đủ sáng hơn";
                } else {
                    label = "Chụp lại Ảnh #" + (q.photoIndex() + 1) + " tránh lóa sáng";
                }
                merged.add(new AiListingDtos.MissingAngleDto(
                        "RETAKE_QUALITY_" + (q.photoIndex() + 1),
                        label,
                        q.guidance() != null
                                ? q.guidance()
                                : "Ảnh hiện tại chưa đủ rõ để nhận diện chữ, tem thông số và tình trạng bề mặt.",
                        AiListingDtos.MissingAnglePriority.REQUIRED.name(),
                        q.photoIndex()
                ));
            }
        }

        for (AiListingDtos.MissingAngleDto angle : aiAngles) {
            if (merged.size() >= MAX_TOTAL_MISSING_ANGLES) {
                break;
            }
            if (angle.retakePhotoIndex() != null && coveredRetakes.contains(angle.retakePhotoIndex())) {
                continue;
            }
            merged.add(angle);
        }
        return List.copyOf(merged);
    }

    private Map<String, AiListingDtos.FieldProvenanceDto> parseFieldMeta(
            JsonNode metaNode,
            int photoCount,
            AiListingDtos.BarcodeMatchDto bookBarcode,
            boolean courseVerifiedByCatalog,
            boolean authorVerifiedByIsbn
    ) {
        Map<String, AiListingDtos.FieldProvenanceDto> result = new LinkedHashMap<>();
        if (metaNode != null && metaNode.isObject()) {
            var fields = metaNode.fields();
            while (fields.hasNext()) {
                var entry = fields.next();
                String key = entry.getKey();
                JsonNode val = entry.getValue();
                if (!val.isObject()) {
                    continue;
                }
                String conf = normalizeConfidence(val.path("confidence").asText("MEDIUM"));
                List<Integer> photos = new ArrayList<>();
                JsonNode photosNode = val.path("evidencePhotos");
                if (photosNode.isArray()) {
                    for (JsonNode p : photosNode) {
                        Integer idx = parseValidPhotoIndex(p, photoCount);
                        if (idx != null && !photos.contains(idx)) {
                            photos.add(idx);
                        }
                    }
                }
                if (photos.isEmpty() && photoCount > 0) {
                    photos.add(0);
                }
                String note = clamp(nullableTrimmed(val.path("note").asText(null)), 180);
                result.put(key, new AiListingDtos.FieldProvenanceDto(conf, List.copyOf(photos), "VISION", note));
            }
        }

        if (bookBarcode != null && bookBarcode.isbn13() != null && bookBarcode.bookTitle() != null) {
            List<Integer> idxList = List.of(Math.max(0, Math.min(bookBarcode.photoIndex(), Math.max(0, photoCount - 1))));
            if (authorVerifiedByIsbn) {
                result.put("author", new AiListingDtos.FieldProvenanceDto(
                        "HIGH", idxList, "BARCODE_ISBN", "Xác minh từ mã vạch ISBN " + bookBarcode.isbn13()
                ));
            }
            if (courseVerifiedByCatalog) {
                result.put("courseCode", new AiListingDtos.FieldProvenanceDto(
                        "HIGH", idxList, "ISBN_CATALOG", "Đối chiếu mã vạch ISBN " + bookBarcode.isbn13() + " với danh mục môn ĐHQG-HCM"
                ));
            }
        }
        return Map.copyOf(result);
    }

    private String buildFallbackCondition(List<AiListingDtos.DetectedDefectDto> defects) {
        if (defects.isEmpty()) {
            return "Ngoại hình còn tốt qua ảnh chụp, chưa thấy hư hại rõ rệt (vui lòng kiểm tra thêm thực tế khi nhận).";
        }
        String first = defects.getFirst().description();
        return clamp("Đã qua sử dụng, lưu ý: " + first, ListingValidation.MAX_CONDITION_LENGTH);
    }

    private void verifyActiveSeller(UUID sellerId) {
        List<String> statuses = db.queryForList(
                "SELECT trang_thai_tai_khoan FROM thanh_viens WHERE user_id = ?",
                String.class,
                sellerId
        );
        if (statuses.isEmpty()) {
            throw new AuthFailure(401, "UNAUTHORIZED", "Tài khoản không tồn tại.");
        }
        String status = statuses.getFirst();
        if ("BI_KHOA".equals(status) || "VO_HIEU_HOA".equals(status)) {
            throw new AuthFailure(403, "ACCOUNT_LOCKED", "Tài khoản đang bị hạn chế nên không thể sử dụng trợ lý AI đăng tin.");
        }
        if (!"HOAT_DONG".equals(status)) {
            throw new AuthFailure(403, "ACCOUNT_NOT_ACTIVE", "Tài khoản cần được xác minh và kích hoạt để sử dụng tính năng này.");
        }
    }

    private List<UUID> extractAndDeduplicateMediaIds(List<String> mediaUrls) {
        LinkedHashSet<UUID> ids = new LinkedHashSet<>();
        for (String raw : mediaUrls) {
            if (raw == null || raw.isBlank()) {
                throw new AuthFailure(400, "INVALID_INPUT", "Đường dẫn ảnh không được để trống.");
            }
            String trimmed = raw.strip();
            Matcher matcher = MEDIA_PATH_UUID_PATTERN.matcher(trimmed);
            if (!matcher.matches()) {
                throw new AuthFailure(
                        400,
                        "INVALID_INPUT",
                        "Chỉ hỗ trợ phân tích ảnh đã tải lên hệ thống (/api/v1/media/{id}). Vui lòng chụp hoặc tải ảnh lên trước."
                );
            }
            ids.add(UUID.fromString(matcher.group(1)));
        }
        if (ids.isEmpty() || ids.size() > ListingValidation.MAX_IMAGES) {
            throw new AuthFailure(400, "INVALID_INPUT", "Vui lòng chọn từ 1 đến 5 ảnh hợp lệ.");
        }
        return List.copyOf(ids);
    }

    private List<OwnedMediaRecord> loadOwnedMediaInOrder(UUID ownerId, List<UUID> mediaIds) {
        UUID[] idArray = mediaIds.toArray(new UUID[0]);
        Map<UUID, OwnedMediaRecord> found = new HashMap<>();
        db.query(
                con -> {
                    PreparedStatement ps = con.prepareStatement(
                            "SELECT id, storage_key, content_type, sha256 FROM media_files WHERE owner_id = ? AND id = ANY(?)"
                    );
                    ps.setObject(1, ownerId);
                    ps.setArray(2, con.createArrayOf("uuid", idArray));
                    return ps;
                },
                rs -> {
                    UUID id = rs.getObject("id", UUID.class);
                    found.put(id, new OwnedMediaRecord(
                            id,
                            "/api/v1/media/" + id,
                            rs.getString("storage_key"),
                            rs.getString("content_type"),
                            rs.getString("sha256").strip()
                    ));
                }
        );

        List<OwnedMediaRecord> ordered = new ArrayList<>(mediaIds.size());
        for (UUID id : mediaIds) {
            OwnedMediaRecord record = found.get(id);
            if (record == null) {
                throw new AuthFailure(
                        404,
                        "MEDIA_NOT_FOUND",
                        "Không tìm thấy hình ảnh thuộc quyền sở hữu của bạn. Vui lòng tải lại ảnh trước khi phân tích."
                );
            }
            ordered.add(record);
        }
        return List.copyOf(ordered);
    }

    private byte[] readMediaBytes(OwnedMediaRecord media) {
        try {
            Resource resource = mediaStorage.loadAsResource(media.storageKey());
            return resource.getContentAsByteArray();
        } catch (IOException | RuntimeException e) {
            log.warn("Failed to read stored media {} ({}): {}", media.id(), media.storageKey(), e.getMessage());
            throw new AuthFailure(404, "MEDIA_NOT_FOUND", "Không thể đọc tệp hình ảnh đã tải lên.");
        }
    }

    private Instant acquireRateLimitSlot(UUID sellerId, Instant now) {
        int maxRequests = properties.getRateLimitMaxRequests();
        Instant cutoff = now.minusSeconds(properties.getRateLimitWindowSeconds());
        if (rateLimitWindows.size() > RATE_LIMIT_SWEEP_THRESHOLD) {
            sweepStaleRateLimitBuckets(cutoff);
        }
        long[] retryAfterHolder = new long[1];
        rateLimitWindows.compute(sellerId, (id, existing) -> {
            Deque<Instant> bucket = existing != null ? existing : new ArrayDeque<>();
            while (!bucket.isEmpty() && !bucket.peekFirst().isAfter(cutoff)) {
                bucket.pollFirst();
            }
            if (bucket.size() >= maxRequests) {
                Instant oldest = bucket.peekFirst();
                retryAfterHolder[0] = oldest != null
                        ? Math.max(1L, oldest.plusSeconds(properties.getRateLimitWindowSeconds()).getEpochSecond() - now.getEpochSecond())
                        : properties.getRateLimitWindowSeconds();
                return bucket;
            }
            bucket.addLast(now);
            return bucket;
        });
        if (retryAfterHolder[0] > 0) {
            throw new AuthFailure(
                    429,
                    "RATE_LIMITED",
                    "Bạn đã phân tích ảnh quá nhiều lần trong thời gian ngắn. Vui lòng thử lại sau ít phút.",
                    retryAfterHolder[0]
            );
        }
        return now;
    }

    private void releaseRateLimitSlot(UUID sellerId, Instant slot) {
        if (sellerId == null || slot == null) {
            return;
        }
        rateLimitWindows.computeIfPresent(sellerId, (id, bucket) -> {
            bucket.removeLastOccurrence(slot);
            return bucket.isEmpty() ? null : bucket;
        });
    }

    private void sweepStaleRateLimitBuckets(Instant cutoff) {
        for (UUID key : rateLimitWindows.keySet()) {
            rateLimitWindows.computeIfPresent(key, (id, bucket) -> {
                while (!bucket.isEmpty() && !bucket.peekFirst().isAfter(cutoff)) {
                    bucket.pollFirst();
                }
                return bucket.isEmpty() ? null : bucket;
            });
        }
    }

    private Optional<AiListingDtos.AiDraftResponse> loadCachedDraft(
            UUID ownerId,
            String cacheKey,
            List<OwnedMediaRecord> currentMedia,
            Instant now
    ) {
        List<Map<String, Object>> rows = db.queryForList(
                """
                SELECT id, model_used, response_json
                FROM ai_listing_draft_cache
                WHERE owner_id = ? AND cache_key = ? AND expires_at > ?
                LIMIT 1
                """,
                ownerId,
                cacheKey,
                Timestamp.from(now)
        );
        if (rows.isEmpty()) {
            return Optional.empty();
        }
        try {
            Map<String, Object> row = rows.getFirst();
            String json = String.valueOf(row.get("response_json"));
            AiListingDtos.AiDraftResponse stored = objectMapper.readValue(json, AiListingDtos.AiDraftResponse.class);
            List<AiListingDtos.PhotoQualityDto> remappedQuality = remapPhotoQualityUrls(stored.photoQuality(), currentMedia);
            return Optional.of(new AiListingDtos.AiDraftResponse(
                    stored.draftId(),
                    true,
                    stored.modelUsed(),
                    0L,
                    stored.detectedItemSummary(),
                    stored.overallConfidence(),
                    stored.isTextbook(),
                    stored.suggested(),
                    stored.fieldMeta(),
                    stored.barcodes(),
                    stored.defects(),
                    remappedQuality,
                    stored.missingAngles()
            ));
        } catch (Exception e) {
            log.debug("Ignoring unreadable cached AI draft for owner {}: {}", ownerId, e.getMessage());
            return Optional.empty();
        }
    }

    private static List<AiListingDtos.PhotoQualityDto> remapPhotoQualityUrls(
            List<AiListingDtos.PhotoQualityDto> storedQuality,
            List<OwnedMediaRecord> currentMedia
    ) {
        if (storedQuality == null || storedQuality.isEmpty()) {
            return List.of();
        }
        List<AiListingDtos.PhotoQualityDto> remapped = new ArrayList<>(storedQuality.size());
        for (AiListingDtos.PhotoQualityDto q : storedQuality) {
            String currentUrl = (q.photoIndex() >= 0 && q.photoIndex() < currentMedia.size())
                    ? currentMedia.get(q.photoIndex()).canonicalUrl()
                    : q.mediaUrl();
            remapped.add(new AiListingDtos.PhotoQualityDto(
                    q.photoIndex(),
                    currentUrl,
                    q.status(),
                    q.sharpnessScore(),
                    q.brightnessScore(),
                    q.width(),
                    q.height(),
                    q.issues(),
                    q.guidance()
            ));
        }
        return List.copyOf(remapped);
    }

    private void saveCachedDraft(
            UUID draftId,
            UUID ownerId,
            String cacheKey,
            String modelUsed,
            List<UUID> mediaIds,
            AiListingDtos.AiDraftResponse response,
            int latencyMs,
            Integer inputTokens,
            Integer outputTokens,
            Instant now
    ) {
        try {
            String json = objectMapper.writeValueAsString(response);
            Instant expiresAt = now.plus(properties.getCacheTtlHours(), ChronoUnit.HOURS);
            UUID[] idArray = mediaIds.toArray(new UUID[0]);
            db.update(con -> {
                PreparedStatement ps = con.prepareStatement(
                        """
                        INSERT INTO ai_listing_draft_cache (
                            id, owner_id, cache_key, prompt_version, model_used, media_ids,
                            response_json, latency_ms, input_tokens, output_tokens, created_at, expires_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?, ?)
                        ON CONFLICT (owner_id, cache_key) DO UPDATE SET
                            id = EXCLUDED.id,
                            prompt_version = EXCLUDED.prompt_version,
                            model_used = EXCLUDED.model_used,
                            media_ids = EXCLUDED.media_ids,
                            response_json = EXCLUDED.response_json,
                            latency_ms = EXCLUDED.latency_ms,
                            input_tokens = EXCLUDED.input_tokens,
                            output_tokens = EXCLUDED.output_tokens,
                            created_at = EXCLUDED.created_at,
                            expires_at = EXCLUDED.expires_at
                        """
                );
                ps.setObject(1, draftId);
                ps.setObject(2, ownerId);
                ps.setString(3, cacheKey);
                ps.setString(4, AiListingPromptBuilder.PROMPT_VERSION);
                ps.setString(5, clamp(modelUsed, 120));
                ps.setArray(6, con.createArrayOf("uuid", idArray));
                ps.setString(7, json);
                ps.setInt(8, Math.max(0, latencyMs));
                if (inputTokens != null) {
                    ps.setInt(9, inputTokens);
                } else {
                    ps.setNull(9, java.sql.Types.INTEGER);
                }
                if (outputTokens != null) {
                    ps.setInt(10, outputTokens);
                } else {
                    ps.setNull(10, java.sql.Types.INTEGER);
                }
                ps.setTimestamp(11, Timestamp.from(now));
                ps.setTimestamp(12, Timestamp.from(expiresAt));
                return ps;
            });
        } catch (Exception e) {
            // Caching failure must never discard a successfully generated AI draft
            log.warn("Failed to cache AI listing draft {}: {}", draftId, e.getMessage());
        }
    }

    private String computeCacheKey(List<OwnedMediaRecord> media, String contextMode, String sellerHint) {
        StringBuilder sb = new StringBuilder();
        sb.append(AiListingPromptBuilder.PROMPT_VERSION).append('|')
                .append(contextMode).append('|')
                .append(sellerHint != null ? sellerHint.toLowerCase(Locale.ROOT) : "").append('|');
        for (OwnedMediaRecord m : media) {
            sb.append(m.sha256()).append(',');
        }
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(sb.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(64);
            for (byte b : digest) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String normalizeContextMode(String raw) {
        if (raw != null && "INVENTORY".equalsIgnoreCase(raw.strip())) {
            return "INVENTORY";
        }
        return "LISTING";
    }

    private static String normalizeSellerHint(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.strip().replaceAll("\\s+", " ");
        return trimmed.length() > MAX_SELLER_HINT_LENGTH
                ? trimmed.substring(0, MAX_SELLER_HINT_LENGTH)
                : trimmed;
    }

    private static Integer parseSanitizedPrice(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return null;
        }
        int value = -1;
        if (node.isNumber()) {
            value = node.asInt(-1);
        } else if (node.isTextual()) {
            String digits = node.asText("").replaceAll("[^0-9]", "");
            if (!digits.isEmpty() && digits.length() <= 9) {
                try {
                    value = Integer.parseInt(digits);
                } catch (NumberFormatException ignored) {
                    value = -1;
                }
            }
        }
        if (value <= 0 || value > 50_000_000) {
            return null;
        }
        // Round to clean 1,000 VND increments
        return Math.round(value / 1000.0f) * 1000;
    }

    private static Integer parseValidPhotoIndex(JsonNode node, int photoCount) {
        if (node == null || node.isNull() || node.isMissingNode() || !node.isNumber()) {
            return null;
        }
        int idx = node.asInt(-1);
        return (idx >= 0 && idx < photoCount) ? idx : null;
    }

    private static String normalizeConfidence(String raw) {
        if (raw == null) {
            return "MEDIUM";
        }
        String upper = raw.strip().toUpperCase(Locale.ROOT);
        if ("HIGH".equals(upper) || "MEDIUM".equals(upper) || "LOW".equals(upper)) {
            return upper;
        }
        return "MEDIUM";
    }

    private static String normalizeSeverity(String raw) {
        if (raw == null) {
            return "MINOR";
        }
        String upper = raw.strip().toUpperCase(Locale.ROOT);
        if ("MINOR".equals(upper) || "MODERATE".equals(upper) || "MAJOR".equals(upper)) {
            return upper;
        }
        return "MINOR";
    }

    private static String nullableTrimmed(String raw) {
        if (raw == null || raw.isBlank() || "null".equalsIgnoreCase(raw.strip())) {
            return null;
        }
        return raw.strip();
    }

    private static String clamp(String value, int maxLen) {
        if (value == null) {
            return null;
        }
        return value.length() <= maxLen ? value : value.substring(0, maxLen).strip();
    }
}
