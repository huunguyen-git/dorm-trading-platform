package com.dormtrading.catalog.ai;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Request & response contracts for AI Photo-to-Listing auto-fill (AI-01).
 */
public final class AiListingDtos {

    private AiListingDtos() {
    }

    public enum ConfidenceLevel {
        HIGH,
        MEDIUM,
        LOW
    }

    public enum DefectSeverity {
        MINOR,
        MODERATE,
        MAJOR
    }

    public enum PhotoQualityStatus {
        GOOD,
        WARNING,
        POOR
    }

    public enum MissingAnglePriority {
        REQUIRED,
        RECOMMENDED
    }

    public record AiDraftRequest(
            List<String> mediaUrls,
            String contextMode,
            String sellerHint,
            Boolean forceRefresh
    ) {
    }

    public record SuggestedFieldsDto(
            String itemName,
            String title,
            String categoryId,
            String categoryName,
            String condition,
            String description,
            String courseCode,
            String courseName,
            String author,
            String edition,
            Integer suggestedPriceVnd,
            String priceHintNote
    ) {
    }

    public record FieldProvenanceDto(
            String confidence,
            List<Integer> evidencePhotos,
            String source,
            String note
    ) {
    }

    public record BarcodeMatchDto(
            String rawValue,
            String format,
            String isbn13,
            int photoIndex,
            String source,
            String bookTitle,
            List<String> authors,
            String publisher,
            String publishYear,
            String matchedCourseCode,
            String matchedCourseName
    ) {
    }

    public record DetectedDefectDto(
            String severity,
            String area,
            String description,
            Integer photoIndex
    ) {
    }

    public record PhotoQualityDto(
            int photoIndex,
            String mediaUrl,
            String status,
            double sharpnessScore,
            double brightnessScore,
            int width,
            int height,
            List<String> issues,
            String guidance
    ) {
    }

    public record MissingAngleDto(
            String code,
            String label,
            String reason,
            String priority,
            Integer retakePhotoIndex
    ) {
    }

    public record AiDraftResponse(
            UUID draftId,
            boolean cached,
            String modelUsed,
            long latencyMs,
            String detectedItemSummary,
            String overallConfidence,
            boolean isTextbook,
            SuggestedFieldsDto suggested,
            Map<String, FieldProvenanceDto> fieldMeta,
            List<BarcodeMatchDto> barcodes,
            List<DetectedDefectDto> defects,
            List<PhotoQualityDto> photoQuality,
            List<MissingAngleDto> missingAngles
    ) {
    }
}
