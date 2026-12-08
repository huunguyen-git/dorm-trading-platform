import * as SecureStore from 'expo-secure-store';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useSession, type User } from '../auth/session';
import { useChat } from './store';
import type { ConversationSummary } from './types';
import { isConversationUnread, useInboxRead, useInboxUnreadCount } from './inboxRead';

const getItemSpy = jest.spyOn(SecureStore, 'getItemAsync');
const setItemSpy = jest.spyOn(SecureStore, 'setItemAsync');

function makeUser(id: string): User {
  return {
    id,
    name: `User ${id}`,
    email: `${id}@gm.uit.edu.vn`,
    studentId: '22520001',
    role: 'member',
    roles: ['MEMBER'],
    emailVerified: true,
    profileApproved: true,
    accountStatus: 'HOAT_DONG',
    avatarUrl: null,
  };
}

function makeConversation(
  id: string,
  senderId: string,
  sequenceNumber: number,
): ConversationSummary {
  return {
    id,
    listing: null,
    listingId: 'listing-1',
    listingTitle: 'Giáo trình SE100',
    listingPrice: 120000,
    listingType: 'BAN_LE',
    listingStatus: 'CONG_KHAI',
    buyer: { id: 'buyer-1', name: 'Người mua' },
    buyerId: 'buyer-1',
    buyerName: 'Người mua',
    seller: { id: 'seller-1', name: 'Người bán' },
    sellerId: 'seller-1',
    sellerName: 'Người bán',
    counterpartyId: senderId,
    counterpartyName: 'Đối phương',
    counterpartyStatus: 'HOAT_DONG',
    agreedPrice: null,
    pendingOfferId: null,
    pendingOfferPrice: null,
    pendingOfferSenderId: null,
    lastMessage: {
      id: `msg-${sequenceNumber}`,
      conversationId: id,
      sequenceNumber,
      senderId,
      senderName: 'Đối phương',
      type: 'VAN_BAN',
      messageType: 'VAN_BAN',
      content: `Tin nhắn ${sequenceNumber}`,
      offeredPrice: null,
      offerStatus: null,
      responseAction: null,
      responseNote: null,
      respondedById: null,
      parentOfferId: null,
      clientMessageId: null,
      canRespond: false,
      createdAt: '2026-12-08T10:00:00Z',
      updatedAt: '2026-12-08T10:00:00Z',
      respondedAt: null,
    },
    canSendMessage: true,
    canMakeOffer: true,
    restrictionReason: null,
    version: 1,
    createdAt: '2026-12-08T09:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };
}

const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dorm.test/api/v1';
  jest.clearAllMocks();
  getItemSpy.mockResolvedValue(null);
  setItemSpy.mockResolvedValue(undefined);
  useInboxRead.getState().reset();
  useChat.setState({ conversations: [] });
  useSession.setState({
    token: 'token-buyer',
    user: makeUser('buyer-1'),
    loading: false,
    restriction: null,
    restrictionDismissed: false,
  });
});

afterEach(() => {
  process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
});

describe('inboxRead unread tracking', () => {
  test('does not count historical conversations as unread on fresh-device first login, then flags newly arriving messages', async () => {
    const historical = [
      makeConversation('conv-1', 'seller-1', 10),
      makeConversation('conv-2', 'seller-1', 25),
    ];
    useChat.setState({ conversations: historical });

    const { result } = renderHook(() => useInboxUnreadCount());
    expect(result.current).toBe(0);

    await act(async () => {
      await useInboxRead.getState().hydrate('buyer-1');
    });
    // Still 0 before baseline sync — never treats historical threads as unread
    expect(result.current).toBe(0);

    act(() => {
      useInboxRead.getState().syncBaseline('buyer-1', historical);
    });
    expect(result.current).toBe(0);
    expect(useInboxRead.getState().seenThrough).toBe(25);
    await waitFor(() => {
      expect(setItemSpy).toHaveBeenCalledWith(
        expect.stringContaining('buyer-1'),
        JSON.stringify({ seenThrough: 25 }),
      );
    });

    // Incoming message after baseline triggers unread badge
    act(() => {
      useChat.setState({
        conversations: [
          makeConversation('conv-1', 'seller-1', 26),
          makeConversation('conv-2', 'seller-1', 25),
        ],
      });
    });
    expect(result.current).toBe(1);
    expect(
      isConversationUnread(
        useChat.getState().conversations[0],
        'buyer-1',
        useInboxRead.getState().seenThrough,
        useInboxRead.getState().seenByConversation,
      ),
    ).toBe(true);
  });

  test('markConversationSeen clears only the viewed conversation (e.g. opened directly via ChatScreen) without clearing other unread threads', async () => {
    getItemSpy.mockResolvedValueOnce(
      JSON.stringify({ seenThrough: 20 }),
    );

    const convA = makeConversation('conv-a', 'seller-1', 21);
    const convB = makeConversation('conv-b', 'seller-1', 25);
    useChat.setState({ conversations: [convA, convB] });

    const { result } = renderHook(() => useInboxUnreadCount());

    await act(async () => {
      await useInboxRead.getState().hydrate('buyer-1');
    });
    expect(result.current).toBe(2);

    // User opens conv-b directly from ListingScreen -> ChatScreen
    act(() => {
      useInboxRead.getState().markConversationSeen('buyer-1', 'conv-b', 25);
    });
    expect(result.current).toBe(1);
    expect(
      isConversationUnread(
        convA,
        'buyer-1',
        useInboxRead.getState().seenThrough,
        useInboxRead.getState().seenByConversation,
      ),
    ).toBe(true);
    expect(
      isConversationUnread(
        convB,
        'buyer-1',
        useInboxRead.getState().seenThrough,
        useInboxRead.getState().seenByConversation,
      ),
    ).toBe(false);

    // Mark all seen clears remaining unread count
    act(() => {
      useInboxRead.getState().markSeen('buyer-1', 25);
    });
    expect(result.current).toBe(0);
  });

  test('ignores own sent messages and resets cleanly on logout', async () => {
    getItemSpy.mockResolvedValueOnce('10');

    const ownSent = makeConversation('conv-own', 'buyer-1', 15);
    const incoming = makeConversation('conv-in', 'seller-1', 16);
    useChat.setState({ conversations: [ownSent, incoming] });

    const { result } = renderHook(() => useInboxUnreadCount());
    await act(async () => {
      await useInboxRead.getState().hydrate('buyer-1');
    });
    expect(result.current).toBe(1);

    act(() => {
      useSession.setState({ token: null, user: null });
    });
    expect(result.current).toBe(0);
    expect(useInboxRead.getState().viewerId).toBeNull();
  });
});
