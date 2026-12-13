import { api } from '../api/client';
import type {
  ChatMessage,
  ChatPage,
  ConversationDetail,
  ConversationSummary,
  CreateOfferInput,
  RespondOfferInput,
  SendMessageInput,
} from './types';

export async function fetchConversations(
  signal?: AbortSignal,
  cursor = 'start',
): Promise<ConversationSummary[] | ChatPage<ConversationSummary>> {
  return api<ConversationSummary[] | ChatPage<ConversationSummary>>(
    `/conversations?cursor=${encodeURIComponent(cursor)}`, { signal },
  );
}

export async function fetchOlderMessages(conversationId: string, cursor: string): Promise<ChatPage<ChatMessage>> {
  return api<ChatPage<ChatMessage>>(
    `/conversations/${conversationId}/messages?before=${encodeURIComponent(cursor)}`,
  );
}

export async function fetchOffer(conversationId: string, offerId: string): Promise<ChatMessage> {
  return api<ChatMessage>(`/conversations/${conversationId}/offers/${offerId}`);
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
