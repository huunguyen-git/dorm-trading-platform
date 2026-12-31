import { translate } from '../i18n';
import { create } from 'zustand';
import { ApiError, RestrictedAccountError } from '../api/client';
import { useSession } from '../auth/session';
import { useNotificationsHub } from '../notifications/store';
import * as chatApi from './api';
import type {
  ChatMessage,
  ConversationDetail,
  ConversationLoadOptions,
  ConversationSummary,
  CreateOfferInput,
  PendingOutgoingMessage,
  RespondOfferInput,
} from './types';

let clientMsgCounter = 0;
const draftClientIds = new Map<string, string>();
let requestSeqCounter = 0;
const lockAppliedAtSeq = new Map<string, number>();

export function generateClientMessageId(): string {
  clientMsgCounter += 1;
  return `cmsg-${Date.now()}-${clientMsgCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

function isNonRetryableBusinessError(err: unknown): boolean {
  if (typeof RestrictedAccountError === 'function' && err instanceof RestrictedAccountError) {
    return true;
  }
  const status =
    err instanceof ApiError
      ? err.status
      : typeof (err as { status?: unknown } | null)?.status === 'number'
        ? (err as { status: number }).status
        : undefined;
  return status === 400 || status === 403 || status === 404 || status === 409;
}

function isCounterpartyUnlocked(
  incoming: Pick<
    ConversationSummary,
    'restrictionReason' | 'counterpartyRestricted' | 'counterpartyStatus'
  >,
): boolean {
  return (
    incoming.restrictionReason !== 'COUNTERPARTY_RESTRICTED' &&
    !incoming.counterpartyRestricted &&
    incoming.counterpartyStatus === 'HOAT_DONG'
  );
}

function preserveCounterpartyRestrictedOnSummary(
  summary: ConversationSummary,
): ConversationSummary {
  return {
    ...summary,
    canSendMessage: false,
    canMakeOffer: false,
    restrictionReason: 'COUNTERPARTY_RESTRICTED',
    counterpartyStatus: 'HAN_CHE',
    counterpartyRestricted: true,
    lastMessage: summary.lastMessage
      ? { ...summary.lastMessage, canRespond: false }
      : summary.lastMessage,
  };
}

function detailToSummary(detail: ConversationDetail): ConversationSummary {
  const lastMessage =
    detail.messages && detail.messages.length > 0
      ? detail.messages[detail.messages.length - 1]
      : null;
  return {
    id: detail.id,
    listing: detail.listing,
    listingId: detail.listingId,
    listingTitle: detail.listingTitle,
    listingPrice: detail.listingPrice,
    listingType: detail.listingType,
    listingStatus: detail.listingStatus,
    buyer: detail.buyer,
    buyerId: detail.buyerId,
    buyerName: detail.buyerName,
    seller: detail.seller,
    sellerId: detail.sellerId,
    sellerName: detail.sellerName,
    counterpartyId: detail.counterpartyId,
    counterpartyName: detail.counterpartyName,
    counterpartyStatus: detail.counterpartyStatus,
    counterpartyRestricted: detail.counterpartyRestricted,
    agreedPrice: detail.agreedPrice,
    pendingOfferId: detail.pendingOfferId,
    pendingOfferPrice: detail.pendingOfferPrice,
    pendingOfferSenderId: detail.pendingOfferSenderId,
    lastMessage,
    canSendMessage: detail.canSendMessage,
    canMakeOffer: detail.canMakeOffer,
    restrictionReason: detail.restrictionReason,
    version: detail.version,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

function sortMessages(messages: ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) => {
    if (
      typeof a.sequenceNumber === 'number' &&
      typeof b.sequenceNumber === 'number' &&
      a.sequenceNumber !== b.sequenceNumber
    ) {
      return a.sequenceNumber - b.sequenceNumber;
    }
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
      return timeA - timeB;
    }
    return a.id.localeCompare(b.id);
  });
}

function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return [...list].sort((a, b) => {
    const timeDiff = new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    if (timeDiff !== 0 && !Number.isNaN(timeDiff)) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

function upsertSummaryWithVersionGuard(
  list: ConversationSummary[],
  incoming: ConversationSummary,
  fetchSeq: number,
): ConversationSummary[] {
  const existing = list.find((c) => c.id === incoming.id);
  if (
    existing &&
    typeof existing.version === 'number' &&
    typeof incoming.version === 'number' &&
    incoming.version < existing.version
  ) {
    return list;
  }
  const lockSeq = lockAppliedAtSeq.get(incoming.id);
  const startedBeforeLock = typeof lockSeq === 'number' && fetchSeq < lockSeq;
  const shouldPreserveLock =
    existing &&
    typeof existing.version === 'number' &&
    typeof incoming.version === 'number' &&
    incoming.version === existing.version &&
    startedBeforeLock &&
    existing.restrictionReason === 'COUNTERPARTY_RESTRICTED' &&
    incoming.restrictionReason !== 'COUNTERPARTY_RESTRICTED';
  const nextIncoming = shouldPreserveLock
    ? preserveCounterpartyRestrictedOnSummary(incoming)
    : incoming;
  const isHigherVersion =
    existing &&
    typeof existing.version === 'number' &&
    typeof incoming.version === 'number' &&
    incoming.version > existing.version;
  if ((!startedBeforeLock || isHigherVersion) && isCounterpartyUnlocked(nextIncoming)) {
    lockAppliedAtSeq.delete(incoming.id);
  }
  const filtered = list.filter((c) => c.id !== incoming.id);
  return sortConversations([nextIncoming, ...filtered]);
}

function isConflictError(err: any): boolean {
  const code = err?.code;
  return (
    err?.status === 409 ||
    code === 'OFFER_NOT_PENDING' ||
    code === 'LISTING_NOT_AVAILABLE' ||
    code === 'CLIENT_MESSAGE_ID_CONFLICT'
  );
}

export interface ChatState {
  conversations: ConversationSummary[];
  detailsById: Record<string, ConversationDetail>;
  pendingMessagesByConversation: Record<string, PendingOutgoingMessage[]>;
  loadingList: boolean;
  loadingDetail: boolean;
  loadingMoreConversations: boolean;
  nextConversationCursor: string | null;
  loadingOlderMessages: Record<string, boolean>;
  error: string | null;
  sessionGeneration: number;

  loadConversations: (options?: ConversationLoadOptions) => Promise<ConversationSummary[]>;
  loadMoreConversations: () => Promise<void>;
  loadOlderMessages: (conversationId: string) => Promise<void>;
  openOrCreateConversation: (listingId: string) => Promise<ConversationDetail>;
  loadConversationDetail: (
    conversationId: string,
    options?: ConversationLoadOptions,
  ) => Promise<ConversationDetail>;
  sendMessage: (
    conversationId: string,
    content: string,
    existingClientMessageId?: string,
  ) => Promise<ChatMessage>;
  retryMessage: (conversationId: string, clientMessageId: string) => Promise<ChatMessage>;
  dismissPendingMessage: (conversationId: string, clientMessageId: string) => void;
  createOffer: (conversationId: string, input: CreateOfferInput) => Promise<ConversationDetail>;
  respondToOffer: (
    conversationId: string,
    messageId: string,
    input: RespondOfferInput,
  ) => Promise<ConversationDetail>;
  clearError: () => void;
  reset: () => void;
}

export const useChat = create<ChatState>((set, get) => {
  const historyOpened = new Set<string>();
  let inboxPagesLoaded = false;
  let inboxHeadCursor: string | null = null;
  const captureSessionGuard = () => ({
    generation: get().sessionGeneration,
    userId: useSession.getState().user?.id ?? null,
    token: useSession.getState().token,
  });

  const isGuardActive = (guard: {
    generation: number;
    userId: string | null;
    token: string | null;
  }) => {
    const currentSession = useSession.getState();
    const currentUserId = currentSession.user?.id ?? null;
    if (!currentSession.token) return false;
    if (get().sessionGeneration !== guard.generation) return false;
    if (guard.userId !== currentUserId) return false;
    return true;
  };

  // An old pending offer is pinned outside the latest window only until it is resolved.
  // Its disappearance alone cannot distinguish rejection, acceptance and replacement.
  const reconcileOffers = async (detail: ConversationDetail): Promise<ConversationDetail> => {
    const guard = captureSessionGuard();
    const stale = detail.messages.filter((m) => m.offerStatus === 'CHO_PHAN_HOI' && m.id !== detail.pendingOfferId);
    for (const offer of stale) {
      if (!isGuardActive(guard)) break;
      try {
        const resolved = await chatApi.fetchOffer(detail.id, offer.id);
        const current = get().detailsById[detail.id];
        if (!isGuardActive(guard) || !current || current.pendingOfferId === offer.id ||
            resolved?.id !== offer.id || resolved.conversationId !== detail.id ||
            !resolved.offerStatus || resolved.offerStatus === 'CHO_PHAN_HOI') continue;
        const messages = current.messages.map((m) =>
          m.id === offer.id && m.offerStatus === 'CHO_PHAN_HOI' ? resolved : m);
        set((state) => ({ detailsById: { ...state.detailsById, [detail.id]: { ...current, messages } } }));
      } catch {
        // Leave it eligible for the next refresh, without retrying a successful mutation.
      }
    }
    return isGuardActive(guard) ? get().detailsById[detail.id] ?? detail : detail;
  };

  const applyDetailWithVersionGuard = (
    detail: ConversationDetail,
    fetchSeq: number,
  ): ConversationDetail => {
    const existing = get().detailsById[detail.id];
    if (
      existing &&
      typeof existing.version === 'number' &&
      typeof detail.version === 'number' &&
      detail.version < existing.version
    ) {
      return existing;
    }

    let effectiveDetail = detail;
    if (
      existing &&
      (historyOpened.has(detail.id) || (
        typeof existing.version === 'number' &&
        detail.version === existing.version &&
        existing.messages.length > detail.messages.length
      ))
    ) {
      const mergedById = new Map<string, ChatMessage>();
      const seenClientIds = new Set<string>();
      for (const msg of detail.messages || []) {
        mergedById.set(msg.id, msg);
        if (msg.clientMessageId) {
          seenClientIds.add(`${msg.senderId}:${msg.clientMessageId}`);
        }
      }
      for (const msg of existing.messages || []) {
        if (
          !mergedById.has(msg.id) &&
          !(msg.clientMessageId && seenClientIds.has(`${msg.senderId}:${msg.clientMessageId}`))
        ) {
          mergedById.set(msg.id, msg.canRespond && (msg.id !== detail.pendingOfferId || !detail.canMakeOffer)
            ? { ...msg, canRespond: false } : msg);
          if (msg.clientMessageId) {
            seenClientIds.add(`${msg.senderId}:${msg.clientMessageId}`);
          }
        }
      }
      const mergedMessages = sortMessages(Array.from(mergedById.values()));
      const latestMerged = mergedMessages[mergedMessages.length - 1];
      const latestTime = latestMerged ? new Date(latestMerged.createdAt).getTime() : NaN;
      const detailTime = new Date(detail.updatedAt).getTime();
      const cachedNewest = existing.messages.at(-1);
      // The server can prepend a pending offer from outside the latest window.
      // That offer alone does not prove that the two windows overlap.
      const hasGap = detail.olderCursor && detail.version > existing.version && cachedNewest &&
        !detail.messages.some((message, index) => message.id === cachedNewest.id &&
          (index !== 0 || message.id !== detail.pendingOfferId));
      effectiveDetail = {
        ...detail,
        olderCursor: historyOpened.has(detail.id) && !hasGap ? existing.olderCursor : detail.olderCursor,
        messages: mergedMessages,
        updatedAt:
          latestMerged &&
          !Number.isNaN(latestTime) &&
          (Number.isNaN(detailTime) || latestTime > detailTime)
            ? latestMerged.createdAt
            : detail.updatedAt,
      };
    }

    const existingSummary = get().conversations.find((c) => c.id === detail.id);
    const lockSeq = lockAppliedAtSeq.get(detail.id);
    const startedBeforeLock = typeof lockSeq === 'number' && fetchSeq < lockSeq;
    const shouldPreserveCounterpartyLock =
      typeof detail.version === 'number' &&
      startedBeforeLock &&
      effectiveDetail.restrictionReason !== 'COUNTERPARTY_RESTRICTED' &&
      ((existing &&
        typeof existing.version === 'number' &&
        detail.version === existing.version &&
        existing.restrictionReason === 'COUNTERPARTY_RESTRICTED') ||
        (existingSummary &&
          typeof existingSummary.version === 'number' &&
          detail.version === existingSummary.version &&
          existingSummary.restrictionReason === 'COUNTERPARTY_RESTRICTED'));

    if (shouldPreserveCounterpartyLock) {
      effectiveDetail = {
        ...effectiveDetail,
        canSendMessage: false,
        canMakeOffer: false,
        restrictionReason: 'COUNTERPARTY_RESTRICTED',
        counterpartyStatus: 'HAN_CHE',
        counterpartyRestricted: true,
        messages: (effectiveDetail.messages || []).map((m) => ({
          ...m,
          canRespond: false,
        })),
      };
    } else {
      const isHigherVersion =
        (existing &&
          typeof existing.version === 'number' &&
          typeof detail.version === 'number' &&
          detail.version > existing.version) ||
        (existingSummary &&
          typeof existingSummary.version === 'number' &&
          typeof detail.version === 'number' &&
          detail.version > existingSummary.version);
      if ((!startedBeforeLock || isHigherVersion) && isCounterpartyUnlocked(effectiveDetail)) {
        lockAppliedAtSeq.delete(detail.id);
      }
    }

    const deliveredClientIds = new Set(
      (effectiveDetail.messages || [])
        .map((m) => m.clientMessageId)
        .filter((id): id is string => Boolean(id)),
    );
    const currentPending = get().pendingMessagesByConversation[detail.id] || [];
    const remainingPending = currentPending.filter(
      (p) => !deliveredClientIds.has(p.clientMessageId),
    );

    set((state) => ({
      detailsById: {
        ...state.detailsById,
        [detail.id]: effectiveDetail,
      },
      conversations: upsertSummaryWithVersionGuard(
        state.conversations,
        detailToSummary(effectiveDetail),
        fetchSeq,
      ),
      pendingMessagesByConversation: {
        ...state.pendingMessagesByConversation,
        [detail.id]: remainingPending,
      },
    }));

    return effectiveDetail;
  };

  const applyCounterpartyRestrictedLock = (conversationId: string) => {
    const lockSeq = ++requestSeqCounter;
    lockAppliedAtSeq.set(conversationId, lockSeq);
    set((state) => {
      const existingDetail = state.detailsById[conversationId];
      const nextDetailsById = existingDetail
        ? {
            ...state.detailsById,
            [conversationId]: {
              ...existingDetail,
              counterpartyStatus: 'HAN_CHE',
              counterpartyRestricted: true,
              canSendMessage: false,
              canMakeOffer: false,
              restrictionReason: 'COUNTERPARTY_RESTRICTED' as const,
              messages: existingDetail.messages.map((m) => ({
                ...m,
                canRespond: false,
              })),
            },
          }
        : state.detailsById;
      return {
        detailsById: nextDetailsById,
        conversations: state.conversations.map((c) =>
          c.id === conversationId ? preserveCounterpartyRestrictedOnSummary(c) : c,
        ),
      };
    });
  };

  return {
    conversations: [],
    detailsById: {},
    pendingMessagesByConversation: {},
    loadingList: false,
    loadingDetail: false,
    loadingMoreConversations: false,
    nextConversationCursor: null,
    loadingOlderMessages: {},
    error: null,
    sessionGeneration: 0,

    clearError: () => set({ error: null }),

    reset: () => {
      draftClientIds.clear();
      lockAppliedAtSeq.clear();
      historyOpened.clear();
      inboxPagesLoaded = false;
      inboxHeadCursor = null;
      set((state) => ({
        conversations: [],
        detailsById: {},
        pendingMessagesByConversation: {},
        loadingList: false,
        loadingDetail: false,
        loadingMoreConversations: false,
        nextConversationCursor: null,
        loadingOlderMessages: {},
        error: null,
        sessionGeneration: state.sessionGeneration + 1,
      }));
    },

    loadConversations: async (options) => {
      const guard = captureSessionGuard();
      if (!options?.silent) {
        set({ loadingList: true, error: null });
      }
      try {
        const fetchSeq = ++requestSeqCounter;
        const page = await chatApi.fetchConversations(options?.signal);
        const fetched = Array.isArray(page) ? page : page.items;
        if (options?.signal?.aborted || !isGuardActive(guard)) {
          return get().conversations;
        }
        const currentById = new Map(get().conversations.map((c) => [c.id, c]));
        const detailsById = get().detailsById;
        const nextDetailsById: Record<string, ConversationDetail> = { ...detailsById };
        let detailsChanged = false;
        const merged = fetched.map((incoming) => {
          const prev = currentById.get(incoming.id);
          const existingDetail = detailsById[incoming.id];
          if (
            prev &&
            typeof prev.version === 'number' &&
            typeof incoming.version === 'number' &&
            incoming.version < prev.version
          ) {
            return prev;
          }
          if (
            existingDetail &&
            typeof existingDetail.version === 'number' &&
            typeof incoming.version === 'number' &&
            incoming.version < existingDetail.version
          ) {
            return prev ?? detailToSummary(existingDetail);
          }

          const lockSeq = lockAppliedAtSeq.get(incoming.id);
          const startedBeforeLock = typeof lockSeq === 'number' && fetchSeq < lockSeq;
          const lockedSameVersion =
            typeof incoming.version === 'number' &&
            startedBeforeLock &&
            incoming.restrictionReason !== 'COUNTERPARTY_RESTRICTED' &&
            ((prev &&
              typeof prev.version === 'number' &&
              incoming.version === prev.version &&
              prev.restrictionReason === 'COUNTERPARTY_RESTRICTED') ||
              (existingDetail &&
                typeof existingDetail.version === 'number' &&
                incoming.version === existingDetail.version &&
                existingDetail.restrictionReason === 'COUNTERPARTY_RESTRICTED'));
          if (lockedSameVersion) {
            return preserveCounterpartyRestrictedOnSummary(incoming);
          }

          const isHigherVersion =
            (prev &&
              typeof prev.version === 'number' &&
              typeof incoming.version === 'number' &&
              incoming.version > prev.version) ||
            (existingDetail &&
              typeof existingDetail.version === 'number' &&
              typeof incoming.version === 'number' &&
              incoming.version > existingDetail.version);

          if ((!startedBeforeLock || isHigherVersion) && isCounterpartyUnlocked(incoming)) {
            lockAppliedAtSeq.delete(incoming.id);
            if (
              existingDetail &&
              typeof existingDetail.version === 'number' &&
              typeof incoming.version === 'number' &&
              incoming.version === existingDetail.version &&
              existingDetail.restrictionReason === 'COUNTERPARTY_RESTRICTED'
            ) {
              nextDetailsById[incoming.id] = {
                ...existingDetail,
                canSendMessage: incoming.canSendMessage,
                canMakeOffer: incoming.canMakeOffer,
                restrictionReason: incoming.restrictionReason,
                counterpartyStatus: incoming.counterpartyStatus,
                counterpartyRestricted: incoming.counterpartyRestricted,
                messages: incoming.lastMessage
                  ? existingDetail.messages.map((m) =>
                      m.id === incoming.lastMessage?.id
                        ? { ...m, canRespond: incoming.lastMessage.canRespond }
                        : m,
                    )
                  : existingDetail.messages,
              };
              detailsChanged = true;
            }
          }

          return incoming;
        });
        if (inboxPagesLoaded) {
          const currentIds = new Set(merged.map((conversation) => conversation.id));
          merged.push(...get().conversations.filter((conversation) => !currentIds.has(conversation.id)));
        }
        const sorted = sortConversations(merged);
        const headCursor = Array.isArray(page) ? null : page.nextCursor;
        const nextConversationCursor = inboxPagesLoaded && headCursor === inboxHeadCursor
          ? get().nextConversationCursor : headCursor;
        inboxHeadCursor = headCursor;
        set(
          detailsChanged
            ? { conversations: sorted, nextConversationCursor, detailsById: nextDetailsById, error: null }
            : { conversations: sorted, nextConversationCursor, error: null },
        );
        return sorted;
      } catch (err: any) {
        if (!options?.signal?.aborted && isGuardActive(guard)) {
          const message = err?.message || translate('Không thể tải danh sách hộp thư.');
          set({ error: message });
        }
        throw err;
      } finally {
        if (isGuardActive(guard) && !options?.silent) {
          set({ loadingList: false });
        }
      }
    },

    loadMoreConversations: async () => {
      const cursor = get().nextConversationCursor;
      if (!cursor || get().loadingMoreConversations) return;
      const guard = captureSessionGuard();
      set({ loadingMoreConversations: true, error: null });
      try {
        const page = await chatApi.fetchConversations(undefined, cursor);
        if (!isGuardActive(guard) || get().nextConversationCursor !== cursor || Array.isArray(page)) return;
        inboxPagesLoaded = true;
        const items = new Map(get().conversations.map((item) => [item.id, item]));
        for (const item of page.items) {
          const current = items.get(item.id);
          if (!current || item.version > current.version) items.set(item.id, item);
        }
        set({ conversations: sortConversations([...items.values()]), nextConversationCursor: page.nextCursor });
      } catch (err) {
        if (isGuardActive(guard)) set({ error: err instanceof Error ? err.message : translate('Không thể tải thêm hội thoại.') });
      } finally {
        if (isGuardActive(guard)) set({ loadingMoreConversations: false });
      }
    },

    loadOlderMessages: async (conversationId) => {
      const cursor = get().detailsById[conversationId]?.olderCursor;
      if (!cursor || get().loadingOlderMessages[conversationId]) return;
      const guard = captureSessionGuard();
      // Pin the current window before a refresh can displace its oldest messages.
      historyOpened.add(conversationId);
      set((state) => ({ loadingOlderMessages: { ...state.loadingOlderMessages, [conversationId]: true }, error: null }));
      try {
        const page = await chatApi.fetchOlderMessages(conversationId, cursor);
        if (!isGuardActive(guard)) return;
        const detail = get().detailsById[conversationId];
        // A disjoint refresh needs its own cursor to fill the gap first.
        if (detail?.olderCursor !== cursor) return;
        const knownIds = new Set(detail.messages.map((message) => message.id));
        const older = page.items.filter((message) => !knownIds.has(message.id)).map((message) =>
          message.canRespond && message.id !== detail.pendingOfferId ? { ...message, canRespond: false } : message);
        set((state) => ({
          detailsById: {
            ...state.detailsById,
            [conversationId]: { ...detail, messages: sortMessages([...older, ...detail.messages]), olderCursor: page.nextCursor },
          },
        }));
        await reconcileOffers(get().detailsById[conversationId]);
      } catch (err) {
        if (isGuardActive(guard) && get().detailsById[conversationId]?.olderCursor === cursor) {
          set({ error: err instanceof Error ? err.message : translate('Không thể tải tin nhắn cũ.') });
        }
      } finally {
        if (isGuardActive(guard)) {
          set((state) => ({ loadingOlderMessages: { ...state.loadingOlderMessages, [conversationId]: false } }));
        }
      }
    },

    openOrCreateConversation: async (listingId: string) => {
      const guard = captureSessionGuard();
      set({ loadingDetail: true, error: null });
      try {
        const fetchSeq = ++requestSeqCounter;
        const detail = await chatApi.openOrCreateConversation(listingId);
        if (!isGuardActive(guard)) {
          return detail;
        }
        const prevUnread =
          get().conversations.find((c) => c.id === detail.id)?.unreadCount ?? 0;
        const applied = applyDetailWithVersionGuard(detail, fetchSeq);
        set((state) => ({
          error: null,
          conversations: state.conversations.map((c) =>
            c.id === detail.id ? { ...c, unreadCount: 0 } : c,
          ),
        }));
        if (prevUnread > 0) {
          useNotificationsHub.getState().decrementUnreadMessages(prevUnread);
        }
        return reconcileOffers(applied);
      } catch (err: any) {
        if (isGuardActive(guard)) {
          const message = err?.message || translate('Không thể mở cuộc hội thoại.');
          set({ error: message });
        }
        throw err;
      } finally {
        if (isGuardActive(guard)) {
          set({ loadingDetail: false });
        }
      }
    },

    loadConversationDetail: async (conversationId: string, options) => {
      const guard = captureSessionGuard();
      if (!options?.silent) {
        set({ loadingDetail: true, error: null });
      }
      try {
        const fetchSeq = ++requestSeqCounter;
        const detail = await chatApi.fetchConversationDetail(conversationId, options?.signal);
        if (options?.signal?.aborted || !isGuardActive(guard)) {
          return get().detailsById[conversationId] ?? detail;
        }
        const prevUnread =
          get().conversations.find((c) => c.id === conversationId)?.unreadCount ?? 0;
        const applied = applyDetailWithVersionGuard(detail, fetchSeq);
        set((state) => ({
          error: null,
          conversations: state.conversations.map((c) =>
            c.id === conversationId ? { ...c, unreadCount: 0 } : c,
          ),
        }));
        if (prevUnread > 0) {
          useNotificationsHub.getState().decrementUnreadMessages(prevUnread);
        }
        return reconcileOffers(applied);
      } catch (err: any) {
        if (!options?.signal?.aborted && isGuardActive(guard)) {
          const message = err?.message || translate('Không thể tải nội dung cuộc hội thoại.');
          set({ error: message });
        }
        throw err;
      } finally {
        if (isGuardActive(guard) && !options?.silent) {
          set({ loadingDetail: false });
        }
      }
    },

    sendMessage: async (
      conversationId: string,
      content: string,
      existingClientMessageId?: string,
    ) => {
      const trimmed = content.trim();
      if (!trimmed) {
        const message = translate('Nội dung tin nhắn không được để trống.');
        set({ error: message });
        throw new Error(message);
      }
      if (trimmed.length > 2000) {
        const message = translate('Nội dung tin nhắn không được vượt quá 2000 ký tự.');
        set({ error: message });
        throw new Error(message);
      }

      const guard = captureSessionGuard();
      const clientMessageId = existingClientMessageId || generateClientMessageId();
      const nowIso = new Date().toISOString();

      set((state) => {
        const existingList = state.pendingMessagesByConversation[conversationId] || [];
        const hasExisting = existingList.some((m) => m.clientMessageId === clientMessageId);
        const nextList: PendingOutgoingMessage[] = hasExisting
          ? existingList.map((m) =>
              m.clientMessageId === clientMessageId
                ? { ...m, content: trimmed, status: 'sending', error: undefined, retryable: undefined }
                : m,
            )
          : [
              ...existingList,
              {
                clientMessageId,
                conversationId,
                content: trimmed,
                status: 'sending',
                createdAt: nowIso,
              },
            ];
        return {
          error: null,
          pendingMessagesByConversation: {
            ...state.pendingMessagesByConversation,
            [conversationId]: nextList,
          },
        };
      });

      try {
        const fetchSeq = ++requestSeqCounter;
        const sent = await chatApi.sendChatMessage(conversationId, {
          content: trimmed,
          clientMessageId,
        });
        if (!isGuardActive(guard)) {
          return sent;
        }

        set((state) => {
          const existingPending = state.pendingMessagesByConversation[conversationId] || [];
          const nextPending = existingPending.filter(
            (p) => p.clientMessageId !== clientMessageId,
          );
          const existingDetail = state.detailsById[conversationId];
          let nextDetailsById = state.detailsById;
          let nextConversations = state.conversations;

          if (existingDetail) {
            const alreadyInMessages = existingDetail.messages.some(
              (m) =>
                m.id === sent.id ||
                (sent.clientMessageId && m.clientMessageId === sent.clientMessageId),
            );
            const nextMessages = sortMessages(
              alreadyInMessages
                ? existingDetail.messages.map((m) =>
                    m.id === sent.id ||
                    (sent.clientMessageId && m.clientMessageId === sent.clientMessageId)
                      ? sent
                      : m,
                  )
                : [...existingDetail.messages, sent],
            );

            const nextVersion =
              typeof sent.conversationVersion === 'number'
                ? Math.max(existingDetail.version, sent.conversationVersion)
                : existingDetail.version + 1;

            const updatedDetail: ConversationDetail = {
              ...existingDetail,
              messages: nextMessages,
              version: nextVersion,
              updatedAt: sent.createdAt || existingDetail.updatedAt,
            };
            nextDetailsById = {
              ...state.detailsById,
              [conversationId]: updatedDetail,
            };
            nextConversations = upsertSummaryWithVersionGuard(
              state.conversations,
              detailToSummary(updatedDetail),
              fetchSeq,
            );
          }

          return {
            error: null,
            detailsById: nextDetailsById,
            conversations: nextConversations,
            pendingMessagesByConversation: {
              ...state.pendingMessagesByConversation,
              [conversationId]: nextPending,
            },
          };
        });

        return sent;
      } catch (err: any) {
        if (isGuardActive(guard)) {
          const message = err?.message || translate('Gửi tin nhắn thất bại.');
          const isNonRetryable =
            err?.status === 403 || err?.status === 409 || err?.status === 400;
          const retryable = !isNonRetryable;
          if (err?.status === 403 && err?.code === 'COUNTERPARTY_RESTRICTED') {
            applyCounterpartyRestrictedLock(conversationId);
          }
          if (isConflictError(err)) {
            void get()
              .loadConversationDetail(conversationId, { silent: true })
              .catch(() => {});
          }
          set((state) => {
            const existingPending = state.pendingMessagesByConversation[conversationId] || [];
            return {
              error: message,
              pendingMessagesByConversation: {
                ...state.pendingMessagesByConversation,
                [conversationId]: existingPending.map((m) =>
                  m.clientMessageId === clientMessageId
                    ? { ...m, status: 'failed', error: message, retryable }
                    : m,
                ),
              },
            };
          });
        }
        throw err;
      }
    },

    retryMessage: async (conversationId: string, clientMessageId: string) => {
      const pendingList = get().pendingMessagesByConversation[conversationId] || [];
      const target = pendingList.find((m) => m.clientMessageId === clientMessageId);
      if (!target) {
        throw new Error(translate('Không tìm thấy tin nhắn cần gửi lại.'));
      }
      if (target.retryable === false) {
        throw new Error(target.error || translate('Tin nhắn này không thể thử gửi lại.'));
      }
      return get().sendMessage(conversationId, target.content, target.clientMessageId);
    },

    dismissPendingMessage: (conversationId: string, clientMessageId: string) =>
      set((state) => {
        const existingPending = state.pendingMessagesByConversation[conversationId] || [];
        return {
          pendingMessagesByConversation: {
            ...state.pendingMessagesByConversation,
            [conversationId]: existingPending.filter(
              (m) => m.clientMessageId !== clientMessageId,
            ),
          },
        };
      }),

    createOffer: async (conversationId: string, input: CreateOfferInput) => {
      const guard = captureSessionGuard();
      const draftKey = `offer:${conversationId}:${input.offeredPrice}:${(input.note ?? '').trim()}`;
      const explicitClientId = input.clientMessageId?.trim();
      let clientMessageId = explicitClientId || draftClientIds.get(draftKey);
      if (!clientMessageId) {
        clientMessageId = generateClientMessageId();
        draftClientIds.set(draftKey, clientMessageId);
      }

      set({ error: null });
      try {
        const fetchSeq = ++requestSeqCounter;
        const detail = await chatApi.createPriceOffer(conversationId, {
          ...input,
          clientMessageId,
        });
        if (!isGuardActive(guard)) {
          return get().detailsById[conversationId] ?? detail;
        }
        draftClientIds.delete(draftKey);
        const prevUnread =
          get().conversations.find((c) => c.id === conversationId)?.unreadCount ?? 0;
        const applied = applyDetailWithVersionGuard(detail, fetchSeq);
        set((state) => ({
          error: null,
          conversations: state.conversations.map((c) =>
            c.id === conversationId ? { ...c, unreadCount: 0 } : c,
          ),
        }));
        if (prevUnread > 0) {
          useNotificationsHub.getState().decrementUnreadMessages(prevUnread);
        }
        return reconcileOffers(applied);
      } catch (err: any) {
        if (isGuardActive(guard)) {
          if (isNonRetryableBusinessError(err)) {
            draftClientIds.delete(draftKey);
          }
          const message = err?.message || translate('Không thể gửi đề nghị giá.');
          if (err?.status === 403 && err?.code === 'COUNTERPARTY_RESTRICTED') {
            applyCounterpartyRestrictedLock(conversationId);
          }
          if (isConflictError(err)) {
            void get()
              .loadConversationDetail(conversationId, { silent: true })
              .catch(() => {});
          }
          set({ error: message });
        }
        throw err;
      }
    },

    respondToOffer: async (
      conversationId: string,
      messageId: string,
      input: RespondOfferInput,
    ) => {
      const guard = captureSessionGuard();
      const draftKey = `respond:${conversationId}:${messageId}:${input.action}:${input.counterPrice ?? ''}:${(input.note ?? '').trim()}`;
      const explicitClientId = input.clientMessageId?.trim();
      let clientMessageId = explicitClientId || draftClientIds.get(draftKey);
      if (!clientMessageId) {
        clientMessageId = generateClientMessageId();
        draftClientIds.set(draftKey, clientMessageId);
      }

      set({ error: null });
      try {
        const fetchSeq = ++requestSeqCounter;
        const detail = await chatApi.respondToPriceOffer(conversationId, messageId, {
          ...input,
          clientMessageId,
        });
        if (!isGuardActive(guard)) {
          return get().detailsById[conversationId] ?? detail;
        }
        draftClientIds.delete(draftKey);
        const prevUnread =
          get().conversations.find((c) => c.id === conversationId)?.unreadCount ?? 0;
        const applied = applyDetailWithVersionGuard(detail, fetchSeq);
        set((state) => ({
          error: null,
          conversations: state.conversations.map((c) =>
            c.id === conversationId ? { ...c, unreadCount: 0 } : c,
          ),
        }));
        if (prevUnread > 0) {
          useNotificationsHub.getState().decrementUnreadMessages(prevUnread);
        }
        return reconcileOffers(applied);
      } catch (err: any) {
        if (isGuardActive(guard)) {
          if (isNonRetryableBusinessError(err)) {
            draftClientIds.delete(draftKey);
          }
          const message = err?.message || translate('Không thể phản hồi đề nghị giá.');
          if (err?.status === 403 && err?.code === 'COUNTERPARTY_RESTRICTED') {
            applyCounterpartyRestrictedLock(conversationId);
          }
          if (isConflictError(err)) {
            void get()
              .loadConversationDetail(conversationId, { silent: true })
              .catch(() => {});
          }
          set({ error: message });
        }
        throw err;
      }
    },
  };
});

useSession.subscribe((state, prevState) => {
  const prevUserId = prevState.user?.id ?? null;
  const nextUserId = state.user?.id ?? null;
  if ((!state.token && prevState.token) || prevUserId !== nextUserId) {
    lockAppliedAtSeq.clear();
    useChat.getState().reset();
  }
});
