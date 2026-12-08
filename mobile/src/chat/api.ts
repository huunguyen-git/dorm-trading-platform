import { api } from '../api/client';
import type {
  ChatMessage,
  ConversationDetail,
  ConversationSummary,
  CreateOfferInput,
  RespondOfferInput,
  SendMessageInput,
} from './types';

export async function fetchConversations(signal?: AbortSignal): Promise<ConversationSummary[]> {
  return api<ConversationSummary[]>('/conversations', { signal });
}

export async function fetchNegotiatedPrice(
  listingId: string,
  buyerId: string,
  conversationId?: string,
  signal?: AbortSignal,
): Promise<number | null> {
  if (conversationId) {
    const conversation = await fetchConversationDetail(conversationId, signal);
    if (conversation.listingId === listingId && conversation.buyerId === buyerId) {
      return conversation.agreedPrice;
    }
  }

  const limit = 50;
  for (let offset = 0; ; offset += limit) {
    const page = await api<ConversationSummary[]>(
      `/conversations?offset=${offset}&limit=${limit}`,
      { signal },
    );
    const match = page.find(
      (conversation) => conversation.listingId === listingId && conversation.buyerId === buyerId,
    );
    if (match) return match.agreedPrice;
    if (page.length < limit) return null;
  }
}

export async function openOrCreateConversation(listingId: string): Promise<ConversationDetail> {
  return api<ConversationDetail>('/conversations', {
    method: 'POST',
    body: JSON.stringify({ listingId }),
  });
}

export async function fetchConversationDetail(
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationDetail> {
  return api<ConversationDetail>(`/conversations/${conversationId}`, { signal });
}

export async function sendChatMessage(
  conversationId: string,
  input: SendMessageInput,
): Promise<ChatMessage> {
  return api<ChatMessage>(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createPriceOffer(
  conversationId: string,
  input: CreateOfferInput,
): Promise<ConversationDetail> {
  return api<ConversationDetail>(`/conversations/${conversationId}/offers`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function respondToPriceOffer(
  conversationId: string,
  messageId: string,
  input: RespondOfferInput,
): Promise<ConversationDetail> {
  return api<ConversationDetail>(`/conversations/${conversationId}/offers/${messageId}/respond`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
