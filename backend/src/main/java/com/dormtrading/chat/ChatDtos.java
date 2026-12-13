package com.dormtrading.chat;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class ChatDtos {

    private ChatDtos() {}

    public static final String RESERVATION_NOTICE =
            "Đã ghi nhận mức giá thỏa thuận. Lưu ý: Đồng ý giá chưa phải là giữ chỗ hàng, bạn cần gửi yêu cầu giữ chỗ để chính thức giữ đồ.";

    public record OpenConversationRequest(UUID listingId) {}

    public record SendMessageRequest(String content, String clientMessageId) {}

    public record CreateOfferRequest(Object offeredPrice, String note, String clientMessageId) {}

    public record RespondOfferRequest(String action, Object counterPrice, String note, String clientMessageId) {}

    public record ParticipantDto(UUID id, String name, String avatarUrl) {
        public ParticipantDto(UUID id, String name) {
            this(id, name, null);
        }
    }

    public record ListingSummaryDto(
            UUID id,
            String title,
            String description,
            int price,
            String seller,
            UUID sellerId,
            String listingType,
            String status) {}

    public record ChatMessageDto(
            UUID id,
            UUID conversationId,
            long sequenceNumber,
            Long conversationVersion,
            UUID senderId,
            String senderName,
            String type,
            String messageType,
            String content,
            Integer offeredPrice,
            String offerStatus,
            String responseAction,
            String responseNote,
            UUID respondedById,
            UUID parentOfferId,
            String clientMessageId,
            boolean canRespond,
            Instant createdAt,
            Instant updatedAt,
            Instant respondedAt) {}

    public record CursorPage<T>(List<T> items, boolean hasNext, String nextCursor) {}

    public record ConversationSummaryDto(
            UUID id,
            ListingSummaryDto listing,
            UUID listingId,
            String listingTitle,
            Integer listingPrice,
            String listingType,
            String listingStatus,
            String listingThumbnailUrl,
            ParticipantDto buyer,
            UUID buyerId,
            String buyerName,
            ParticipantDto seller,
            UUID sellerId,
            String sellerName,
            UUID counterpartyId,
            String counterpartyName,
            String counterpartyStatus,
            boolean counterpartyRestricted,
            Integer agreedPrice,
            UUID pendingOfferId,
            Integer pendingOfferPrice,
            UUID pendingOfferSenderId,
            ChatMessageDto lastMessage,
            int unreadCount,
            boolean canSendMessage,
            boolean canMakeOffer,
            String restrictionReason,
            UUID activeOrderId,
            String activeOrderStatus,
            long version,
            Instant createdAt,
            Instant updatedAt) {
        public ConversationSummaryDto(
                UUID id,
                ListingSummaryDto listing,
                UUID listingId,
                String listingTitle,
                Integer listingPrice,
                String listingType,
                String listingStatus,
                String listingThumbnailUrl,
                ParticipantDto buyer,
                UUID buyerId,
                String buyerName,
                ParticipantDto seller,
                UUID sellerId,
                String sellerName,
                UUID counterpartyId,
                String counterpartyName,
                String counterpartyStatus,
                boolean counterpartyRestricted,
                Integer agreedPrice,
                UUID pendingOfferId,
                Integer pendingOfferPrice,
                UUID pendingOfferSenderId,
                ChatMessageDto lastMessage,
                boolean canSendMessage,
                boolean canMakeOffer,
                String restrictionReason,
                UUID activeOrderId,
                String activeOrderStatus,
                long version,
                Instant createdAt,
                Instant updatedAt) {
            this(
                    id, listing, listingId, listingTitle, listingPrice, listingType, listingStatus, listingThumbnailUrl,
                    buyer, buyerId, buyerName, seller, sellerId, sellerName,
                    counterpartyId, counterpartyName, counterpartyStatus, counterpartyRestricted,
                    agreedPrice, pendingOfferId, pendingOfferPrice, pendingOfferSenderId,
                    lastMessage, 0, canSendMessage, canMakeOffer, restrictionReason,
                    activeOrderId, activeOrderStatus, version, createdAt, updatedAt);
        }

        public ConversationSummaryDto(
                UUID id,
                ListingSummaryDto listing,
                UUID listingId,
                String listingTitle,
                Integer listingPrice,
                String listingType,
                String listingStatus,
                ParticipantDto buyer,
                UUID buyerId,
                String buyerName,
                ParticipantDto seller,
                UUID sellerId,
                String sellerName,
                UUID counterpartyId,
                String counterpartyName,
                String counterpartyStatus,
                boolean counterpartyRestricted,
                Integer agreedPrice,
                UUID pendingOfferId,
                Integer pendingOfferPrice,
                UUID pendingOfferSenderId,
                ChatMessageDto lastMessage,
                boolean canSendMessage,
                boolean canMakeOffer,
                String restrictionReason,
                long version,
                Instant createdAt,
                Instant updatedAt) {
            this(
                    id, listing, listingId, listingTitle, listingPrice, listingType, listingStatus, null,
                    buyer, buyerId, buyerName, seller, sellerId, sellerName,
                    counterpartyId, counterpartyName, counterpartyStatus, counterpartyRestricted,
                    agreedPrice, pendingOfferId, pendingOfferPrice, pendingOfferSenderId,
                    lastMessage, 0, canSendMessage, canMakeOffer, restrictionReason,
                    null, null, version, createdAt, updatedAt);
        }
    }

    public record ConversationDetailDto(
            UUID id,
            UUID currentUserId,
            ListingSummaryDto listing,
            UUID listingId,
            String listingTitle,
            Integer listingPrice,
            String listingType,
            String listingStatus,
            String listingThumbnailUrl,
            ParticipantDto buyer,
            UUID buyerId,
            String buyerName,
            ParticipantDto seller,
            UUID sellerId,
            String sellerName,
            UUID counterpartyId,
            String counterpartyName,
            String counterpartyStatus,
            boolean counterpartyRestricted,
            Integer agreedPrice,
            UUID agreedOfferId,
            UUID pendingOfferId,
            Integer pendingOfferPrice,
            UUID pendingOfferSenderId,
            String reservationNotice,
            boolean canSendMessage,
            boolean canMakeOffer,
            boolean canReserve,
            String restrictionReason,
            UUID activeOrderId,
            String activeOrderStatus,
            Integer activeOrderAgreedPrice,
            List<ChatMessageDto> messages,
            String olderCursor,
            long version,
            Instant createdAt,
            Instant updatedAt) {
        public ConversationDetailDto(
                UUID id,
                UUID currentUserId,
                ListingSummaryDto listing,
                UUID listingId,
                String listingTitle,
                Integer listingPrice,
                String listingType,
                String listingStatus,
                ParticipantDto buyer,
                UUID buyerId,
                String buyerName,
                ParticipantDto seller,
                UUID sellerId,
                String sellerName,
                UUID counterpartyId,
                String counterpartyName,
                String counterpartyStatus,
                boolean counterpartyRestricted,
                Integer agreedPrice,
                UUID agreedOfferId,
                UUID pendingOfferId,
                Integer pendingOfferPrice,
                UUID pendingOfferSenderId,
                String reservationNotice,
                boolean canSendMessage,
                boolean canMakeOffer,
                String restrictionReason,
                List<ChatMessageDto> messages,
                long version,
                Instant createdAt,
                Instant updatedAt) {
            this(
                    id, currentUserId, listing, listingId, listingTitle, listingPrice, listingType, listingStatus, null,
                    buyer, buyerId, buyerName, seller, sellerId, sellerName,
                    counterpartyId, counterpartyName, counterpartyStatus, counterpartyRestricted,
                    agreedPrice, agreedOfferId, pendingOfferId, pendingOfferPrice, pendingOfferSenderId,
                    reservationNotice, canSendMessage, canMakeOffer, false, restrictionReason,
                    null, null, null, messages, null, version, createdAt, updatedAt);
        }
    }
}
