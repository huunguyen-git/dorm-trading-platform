package com.dormtrading.order;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

public final class OrderDtos {

    private OrderDtos() {
    }

    public enum OrderStatus {
        YEU_CAU,
        GIU_CHO,
        DANG_GIAO,
        CHO_XAC_NHAN,
        CHO_XU_LY,
        HOAN_TAT,
        HUY;

        public static Optional<OrderStatus> fromString(String raw) {
            if (raw == null || raw.isBlank()) {
                return Optional.empty();
            }
            String normalized = raw.strip().toUpperCase(Locale.ROOT);
            for (OrderStatus status : values()) {
                if (status.name().equals(normalized)) {
                    return Optional.of(status);
                }
            }
            return Optional.empty();
        }
    }

    public enum ScheduleProposalStatus {
        CHO_XAC_NHAN,
        DA_XAC_NHAN,
        TU_CHOI,
        DA_THAY_THE
    }

    public enum NotificationType {
        RESERVATION_REQUESTED,
        RESERVATION_ACCEPTED,
        RESERVATION_REJECTED,
        RESERVATION_CANCELLED,
        RESERVATION_COMPETING_TAKEN,
        LISTING_UPDATED_WITH_PENDING_REQUEST,
        SCHEDULE_PROPOSED,
        SCHEDULE_CONFIRMED,
        SCHEDULE_REJECTED,
        DELIVERY_STARTED,
        DELIVERY_REPORTED,
        ORDER_COMPLETED,
        OTP_REISSUED,
        CANCEL_REQUESTED,
        CANCEL_AGREED,
        CANCEL_REJECTED,
        ORDER_ESCALATED_OVERDUE_24H,
        DISPUTE_EVIDENCE_REQUESTED,
        DISPUTE_EVIDENCE_SUBMITTED,
        DISPUTE_RESOLVED_COMPLETED,
        DISPUTE_RESOLVED_CANCELLED,
        REVIEW_RECEIVED,
        REVIEW_PENDING_MODERATION,
        REVIEW_UPDATED,
        REVIEW_DELETED,
        ORDER_NO_REVIEW_BONUS
    }

    public record CreateOrderRequest(
            UUID listingId,
            Integer agreedPriceVnd,
            Instant proposedMeetingTime,
            String proposedMeetingLocation,
            String note
    ) {
    }

    public record AcceptOrderRequest(
            Long expectedVersion
    ) {
    }

    public record RejectOrderRequest(
            String reason,
            Long expectedVersion
    ) {
    }

    public record CancelOrderRequest(
            String reason,
            Long expectedVersion
    ) {
    }

    public record ProposeScheduleRequest(
            Instant proposedTime,
            String proposedLocation,
            String note,
            Long expectedVersion
    ) {
    }

    public record RejectScheduleRequest(
            String reason
    ) {
    }

    public record StartDeliveryRequest(
            Long expectedVersion
    ) {
    }

    /** Public counterparty info only (NFR-01 Zero-PII: no email, studentId, phone, or card images). */
    public record PartySummaryDto(
            UUID id,
            String displayName,
            int reputationScore,
            String avatarUrl
    ) {
        public PartySummaryDto(UUID id, String displayName, int reputationScore) {
            this(id, displayName, reputationScore, null);
        }
    }

    public record OrderListingSummaryDto(
            UUID id,
            String title,
            int listedPriceVnd,
            String listingType,
            boolean isCombo,
            boolean isFree,
            String status,
            String thumbnailUrl,
            String locationName
    ) {
    }

    public record OrderItemDto(
            UUID id,
            String name,
            String condition,
            String status,
            List<String> images,
            boolean heldByThisOrder
    ) {
    }

    public record ScheduleProposalDto(
            UUID id,
            UUID orderId,
            UUID proposedById,
            String proposedByName,
            Instant proposedTime,
            String proposedLocation,
            String note,
            String status,
            UUID respondedById,
            Instant respondedAt,
            String rejectReason,
            Instant createdAt,
            boolean canConfirm,
            boolean canReject
    ) {
    }

    public record OrderViewerFlagsDto(
            boolean isBuyer,
            boolean isSeller,
            boolean canAccept,
            boolean canReject,
            boolean canCancel,
            boolean canProposeSchedule,
            boolean canStartDelivery,
            boolean requiresPostDeliveryCancel
    ) {
    }

    public record OrderReviewSummaryDto(
            boolean canReview,
            boolean canEdit,
            boolean canDelete,
            boolean withinReviewWindow,
            Instant reviewDeadlineAt,
            int daysRemaining,
            boolean noReviewBonusApplied,
            String lockReason,
            UUID reviewId,
            Integer rating,
            String reviewStatus,
            Long reviewVersion,
            boolean hasPendingModerationReview
    ) {
    }

    public record OrderSummaryDto(
            UUID id,
            OrderListingSummaryDto listing,
            PartySummaryDto seller,
            PartySummaryDto buyer,
            int agreedPriceVnd,
            String status,
            boolean scheduleConfirmed,
            Instant meetingTime,
            String meetingLocation,
            Instant proposedMeetingTime,
            String proposedMeetingLocation,
            boolean hasPendingScheduleProposal,
            int itemCount,
            Instant createdAt,
            Instant reservedAt,
            Instant deliveryStartedAt,
            Instant reportedDeliveredAt,
            Instant completedAt,
            Instant cancelledAt,
            String reviewStatus,
            Instant reviewDeadlineAt,
            long version
    ) {
    }

    public record OrderDetailDto(
            UUID id,
            OrderListingSummaryDto listing,
            PartySummaryDto seller,
            PartySummaryDto buyer,
            int agreedPriceVnd,
            String status,
            String note,
            boolean scheduleConfirmed,
            Instant meetingTime,
            String meetingLocation,
            Instant proposedMeetingTime,
            String proposedMeetingLocation,
            List<OrderItemDto> items,
            ScheduleProposalDto pendingScheduleProposal,
            List<ScheduleProposalDto> scheduleProposals,
            UUID cancelledById,
            String cancelReason,
            Instant createdAt,
            Instant reservedAt,
            Instant deliveryStartedAt,
            Instant reportedDeliveredAt,
            Instant completedAt,
            Instant cancelledAt,
            Instant updatedAt,
            long version,
            OrderViewerFlagsDto viewer,
            OrderReviewSummaryDto reviewSummary,
            TransactionDtos.HandoverOtpDto handoverOtp,
            Instant serverNow
    ) {
        public OrderDetailDto(
                UUID id,
                OrderListingSummaryDto listing,
                PartySummaryDto seller,
                PartySummaryDto buyer,
                int agreedPriceVnd,
                String status,
                String note,
                boolean scheduleConfirmed,
                Instant meetingTime,
                String meetingLocation,
                Instant proposedMeetingTime,
                String proposedMeetingLocation,
                List<OrderItemDto> items,
                ScheduleProposalDto pendingScheduleProposal,
                List<ScheduleProposalDto> scheduleProposals,
                UUID cancelledById,
                String cancelReason,
                Instant createdAt,
                Instant reservedAt,
                Instant deliveryStartedAt,
                Instant reportedDeliveredAt,
                Instant completedAt,
                Instant cancelledAt,
                Instant updatedAt,
                long version,
                OrderViewerFlagsDto viewer,
                OrderReviewSummaryDto reviewSummary,
                TransactionDtos.HandoverOtpDto handoverOtp
        ) {
            this(
                    id,
                    listing,
                    seller,
                    buyer,
                    agreedPriceVnd,
                    status,
                    note,
                    scheduleConfirmed,
                    meetingTime,
                    meetingLocation,
                    proposedMeetingTime,
                    proposedMeetingLocation,
                    items,
                    pendingScheduleProposal,
                    scheduleProposals,
                    cancelledById,
                    cancelReason,
                    createdAt,
                    reservedAt,
                    deliveryStartedAt,
                    reportedDeliveredAt,
                    completedAt,
                    cancelledAt,
                    updatedAt,
                    version,
                    viewer,
                    reviewSummary,
                    handoverOtp,
                    null
            );
        }

        public OrderDetailDto(
                UUID id,
                OrderListingSummaryDto listing,
                PartySummaryDto seller,
                PartySummaryDto buyer,
                int agreedPriceVnd,
                String status,
                String note,
                boolean scheduleConfirmed,
                Instant meetingTime,
                String meetingLocation,
                Instant proposedMeetingTime,
                String proposedMeetingLocation,
                List<OrderItemDto> items,
                ScheduleProposalDto pendingScheduleProposal,
                List<ScheduleProposalDto> scheduleProposals,
                UUID cancelledById,
                String cancelReason,
                Instant createdAt,
                Instant reservedAt,
                Instant deliveryStartedAt,
                Instant reportedDeliveredAt,
                Instant completedAt,
                Instant cancelledAt,
                Instant updatedAt,
                long version,
                OrderViewerFlagsDto viewer,
                OrderReviewSummaryDto reviewSummary
        ) {
            this(
                    id,
                    listing,
                    seller,
                    buyer,
                    agreedPriceVnd,
                    status,
                    note,
                    scheduleConfirmed,
                    meetingTime,
                    meetingLocation,
                    proposedMeetingTime,
                    proposedMeetingLocation,
                    items,
                    pendingScheduleProposal,
                    scheduleProposals,
                    cancelledById,
                    cancelReason,
                    createdAt,
                    reservedAt,
                    deliveryStartedAt,
                    reportedDeliveredAt,
                    completedAt,
                    cancelledAt,
                    updatedAt,
                    version,
                    viewer,
                    reviewSummary,
                    null,
                    null
            );
        }
    }

    public record OrderPageDto(
            List<OrderSummaryDto> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {
    }

    public record NotificationDto(
            UUID id,
            String type,
            String title,
            String message,
            UUID listingId,
            UUID orderId,
            boolean read,
            Instant createdAt
    ) {
    }

    public record NotificationsPageDto(
            List<NotificationDto> items,
            long unreadCount,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {
    }

    public record RegisterPushTokenRequest(
            String token,
            String platform
    ) {
    }

    public record LatestNotificationHint(
            UUID id,
            String type,
            String title,
            String message,
            UUID listingId,
            UUID orderId,
            Instant createdAt
    ) {
    }

    /** Zero-PII unread message hint (never includes message content or sender PII). */
    public record LatestMessageHint(
            UUID id,
            UUID conversationId,
            UUID listingId,
            Instant createdAt
    ) {
    }

    public record BadgeSummaryDto(
            long unreadNotifications,
            long unreadMessages,
            long pendingOrdersCount,
            long pendingTransactionsCount,
            long pendingSellerRequestsCount,
            LatestNotificationHint latestNotification,
            LatestMessageHint latestUnreadMessage
    ) {
        public BadgeSummaryDto(
                long unreadNotifications,
                long unreadMessages,
                long pendingOrdersCount,
                long pendingTransactionsCount,
                long pendingSellerRequestsCount
        ) {
            this(
                    unreadNotifications,
                    unreadMessages,
                    pendingOrdersCount,
                    pendingTransactionsCount,
                    pendingSellerRequestsCount,
                    null,
                    null
            );
        }
    }
}
