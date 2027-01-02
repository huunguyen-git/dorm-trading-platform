import { translate } from '../i18n';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { api } from '../api/client';
import { useSession } from '../auth/session';
import { fetchNotifications } from '../orders/api';
import { useOrders } from '../orders/store';
import type { AppNotification } from '../orders/types';
import { useTransactions } from '../transactions/store';
import {
  clearLocalPushDedup,
  clearPresentedNotifications,
  notificationSessionId,
  presentLocalMessageNotification,
  presentLocalPushNotification,
  registerDevicePushToken,
  resolveNotificationTarget,
  setActiveChatConversationForPush,
  syncAppBadgeCount,
  type LatestMessageHint,
  type NotificationRouteTarget,
  type PushRegistrationResult,
} from './pushService';

export interface BadgeSummary {
  unreadNotifications: number;
  unreadMessages: number;
  pendingOrdersCount: number;
  pendingTransactionsCount: number;
  pendingSellerRequestsCount: number;
  latestNotification?: AppNotification | null;
  latestUnreadMessage?: LatestMessageHint | null;
}

export interface InAppNotificationBanner {
  id: string;
  title: string;
  body: string;
  target: NotificationRouteTarget;
  seq: number;
}

const EMPTY_SUMMARY: BadgeSummary = {
  unreadNotifications: 0,
  unreadMessages: 0,
  pendingOrdersCount: 0,
  pendingTransactionsCount: 0,
  pendingSellerRequestsCount: 0,
  latestNotification: null,
  latestUnreadMessage: null,
};

interface NotificationsHubState {
  summary: BadgeSummary;
  loading: boolean;
  initializedForUserId: string | null;
  lastUnreadSnapshot: number | null;
  seenNotificationIds: Set<string>;
  seenMessageIds: Set<string>;
  activeChatConversationId: string | null;
  inAppBanner: InAppNotificationBanner | null;
  pushRegistration: 'idle' | 'registering' | PushRegistrationResult;
  refreshSummary: (options?: { triggerPushForNew?: boolean }) => Promise<BadgeSummary>;
  ensurePushRegistered: (recheckPermissions?: boolean) => Promise<void>;
  setActiveChatConversationId: (conversationId: string | null) => void;
  dismissInAppBanner: () => void;
  decrementUnreadNotifications: () => void;
  clearUnreadNotifications: () => void;
  decrementUnreadMessages: (amount?: number) => void;
  reset: () => void;
}

let pushRegistrationRequest: AbortController | null = null;
let pendingPermissionRecheck = false;
let sessionGeneration = 0;
let inAppBannerSeq = 0;
let inFlightSummary: {
  generation: number;
  triggerPushForNew: boolean;
  promise: Promise<BadgeSummary>;
} | null = null;

export const useNotificationsHub = create<NotificationsHubState>((set, get) => ({
  summary: { ...EMPTY_SUMMARY },
  loading: false,
  initializedForUserId: null,
  lastUnreadSnapshot: null,
  seenNotificationIds: new Set<string>(),
  seenMessageIds: new Set<string>(),
  activeChatConversationId: null,
  inAppBanner: null,
  pushRegistration: 'idle',

  setActiveChatConversationId: (conversationId) => {
    const normalized =
      typeof conversationId === 'string' && conversationId.trim().length > 0
        ? conversationId
        : null;
    setActiveChatConversationForPush(normalized);
    if (get().activeChatConversationId !== normalized) {
      set({ activeChatConversationId: normalized });
    }
  },

  dismissInAppBanner: () => set({ inAppBanner: null }),

  ensurePushRegistered: async (recheckPermissions = false) => {
    const { token, user } = useSession.getState();
    const sessionId = notificationSessionId(token);
    if (sessionId === null || !user?.roles.includes('MEMBER')) return;
    const status = get().pushRegistration;
    if (status === 'unavailable') return;
    if (status === 'registering') {
      // The app may return from settings while Expo or the server is still responding.
      if (recheckPermissions) pendingPermissionRecheck = true;
      return;
    }
    if (!recheckPermissions && (status === 'registered' || status === 'denied')) return;

    const request = new AbortController();
    pushRegistrationRequest = request;
    set({ pushRegistration: 'registering' });
    const result = await registerDevicePushToken(sessionId, request.signal, status);
    if (pushRegistrationRequest !== request) return;
    pushRegistrationRequest = null;
    const recheck = pendingPermissionRecheck;
    pendingPermissionRecheck = false;
    set({ pushRegistration: result });
    if (recheck && !request.signal.aborted && sessionId === notificationSessionId(useSession.getState().token)) {
      await get().ensurePushRegistered(true);
    }
  },

  refreshSummary: async (options) => {
    const { token, user } = useSession.getState();
    const isActiveMember =
      Boolean(token) &&
      Boolean(user?.roles.includes('MEMBER')) &&
      user?.accountStatus !== 'KHOA_VINH_VIEN';
    if (!isActiveMember || !user?.id) {
      get().reset();
      return { ...EMPTY_SUMMARY };
    }

    const triggerPushForNew = options?.triggerPushForNew ?? false;
    const generation = sessionGeneration;

    if (inFlightSummary && inFlightSummary.generation === generation) {
      if (inFlightSummary.triggerPushForNew || !triggerPushForNew) {
        return inFlightSummary.promise;
      }
      await inFlightSummary.promise;
      if (generation !== sessionGeneration) return get().summary;
      return get().refreshSummary({ triggerPushForNew: true });
    }

    const sessionId = notificationSessionId(token);
    const isCurrent = () => generation === sessionGeneration;
    const isViewingConversation = (conversationId: string | null | undefined) =>
      Boolean(
        conversationId &&
          AppState.currentState === 'active' &&
          get().activeChatConversationId === conversationId,
      );

    let flightEntry: {
      generation: number;
      triggerPushForNew: boolean;
      promise: Promise<BadgeSummary>;
    } | null = null;

    const runPromise = (async (): Promise<BadgeSummary> => {
      set({ loading: true });
      try {
        const dto = await api<BadgeSummary>('/notifications/summary');
        if (!isCurrent()) return get().summary;
        const next: BadgeSummary = {
          unreadNotifications: Math.max(0, Number(dto.unreadNotifications ?? 0)),
          unreadMessages: Math.max(0, Number(dto.unreadMessages ?? 0)),
          pendingOrdersCount: Math.max(0, Number(dto.pendingOrdersCount ?? 0)),
          pendingTransactionsCount: Math.max(0, Number(dto.pendingTransactionsCount ?? 0)),
          pendingSellerRequestsCount: Math.max(0, Number(dto.pendingSellerRequestsCount ?? 0)),
          latestNotification: dto.latestNotification ?? null,
          latestUnreadMessage: dto.latestUnreadMessage ?? null,
        };

        const prevUnread = get().lastUnreadSnapshot;
        const isSameUser = get().initializedForUserId === user.id;

        useOrders.setState({ unreadCount: next.unreadNotifications });
        useTransactions.setState({ pendingActionCount: next.pendingTransactionsCount });
        void syncAppBadgeCount(
          next.unreadNotifications + next.unreadMessages + next.pendingSellerRequestsCount,
        );

        set({
          summary: next,
          loading: false,
          initializedForUserId: user.id,
          lastUnreadSnapshot: next.unreadNotifications,
        });

        const latestNotif = next.latestNotification;
        const latestMsg = next.latestUnreadMessage;

        if (!isSameUser || prevUnread === null) {
          if (latestNotif?.id || latestMsg?.id) {
            set((state) => {
              const seenNotificationIds = new Set(state.seenNotificationIds);
              const seenMessageIds = new Set(state.seenMessageIds);
              if (latestNotif?.id) seenNotificationIds.add(latestNotif.id);
              if (latestMsg?.id) seenMessageIds.add(latestMsg.id);
              return { seenNotificationIds, seenMessageIds };
            });
          }
          try {
            const initial = await fetchNotifications({ page: 0, size: 15 });
            if (!isCurrent()) return get().summary;
            if (initial.items.length > 0) {
              set((state) => {
                const seenNotificationIds = new Set(state.seenNotificationIds);
                for (const item of initial.items) {
                  seenNotificationIds.add(item.id);
                }
                return { seenNotificationIds };
              });
            }
          } catch {
            // Ignore initial seed error.
          }
          return next;
        }

        if (triggerPushForNew) {
          const currentSeenNotifs = get().seenNotificationIds;
          const currentSeenMsgs = get().seenMessageIds;
          const hasNewNotifHint = Boolean(latestNotif?.id && !currentSeenNotifs.has(latestNotif.id));
          const hasCountIncrease = next.unreadNotifications > prevUnread;
          const hasNewMsgHint = Boolean(latestMsg?.id && !currentSeenMsgs.has(latestMsg.id));

          // Commit discovered IDs synchronously before awaiting any async push/banner work
          // so overlapping triggers never re-read stale seen sets.
          if (hasNewNotifHint || hasNewMsgHint) {
            set((state) => {
              const seenNotificationIds = new Set(state.seenNotificationIds);
              const seenMessageIds = new Set(state.seenMessageIds);
              if (hasNewNotifHint && latestNotif?.id) seenNotificationIds.add(latestNotif.id);
              if (hasNewMsgHint && latestMsg?.id) seenMessageIds.add(latestMsg.id);
              return { seenNotificationIds, seenMessageIds };
            });
          }

          let freshBannerNotif: AppNotification | null = null;

          if (hasNewNotifHint || hasCountIncrease) {
            if (hasNewNotifHint && latestNotif) {
              freshBannerNotif = latestNotif;
              if (sessionId) await presentLocalPushNotification(latestNotif, sessionId);
              if (!isCurrent()) return get().summary;
            }
            try {
              const latest = await fetchNotifications({ page: 0, size: 5 });
              if (!isCurrent()) return get().summary;
              const knownNotifs = get().seenNotificationIds;
              const freshItems = latest.items
                .filter((item) => !item.read && !knownNotifs.has(item.id))
                .slice(0, 2);
              if (freshItems.length > 0) {
                set((state) => {
                  const seenNotificationIds = new Set(state.seenNotificationIds);
                  for (const item of freshItems) {
                    seenNotificationIds.add(item.id);
                  }
                  return { seenNotificationIds };
                });
                for (const item of freshItems) {
                  if (!freshBannerNotif) freshBannerNotif = item;
                  if (sessionId) await presentLocalPushNotification(item, sessionId);
                  if (!isCurrent()) return get().summary;
                }
              }
              useOrders.setState({ notifications: latest.items, unreadCount: latest.unreadCount });
            } catch {
              // Non-blocking fallback when fetching details.
            }
          }

          if (hasNewMsgHint && latestMsg && !isViewingConversation(latestMsg.conversationId)) {
            if (sessionId) {
              await presentLocalMessageNotification(latestMsg, sessionId);
              if (!isCurrent()) return get().summary;
            }
          }

          if (freshBannerNotif) {
            inAppBannerSeq += 1;
            set({
              inAppBanner: {
                id: freshBannerNotif.id,
                title: freshBannerNotif.title || 'UniPass',
                body: freshBannerNotif.message || translate('Bạn có thông báo mới.'),
                target: resolveNotificationTarget({
                  type: freshBannerNotif.type,
                  orderId: freshBannerNotif.orderId,
                  listingId: freshBannerNotif.listingId,
                }),
                seq: inAppBannerSeq,
              },
            });
          } else if (hasNewMsgHint && latestMsg && !isViewingConversation(latestMsg.conversationId)) {
            inAppBannerSeq += 1;
            set({
              inAppBanner: {
                id: latestMsg.id,
                title: translate('Tin nhắn mới'),
                body: translate('Bạn có tin nhắn mới trong hộp thư.'),
                target: {
                  screen: 'Chat',
                  params: { conversationId: latestMsg.conversationId },
                },
                seq: inAppBannerSeq,
              },
            });
          }
        }

        return next;
      } catch {
        if (isCurrent()) set({ loading: false });
        return get().summary;
      } finally {
        if (inFlightSummary === flightEntry) {
          inFlightSummary = null;
        }
      }
    })();

    flightEntry = { generation, triggerPushForNew, promise: runPromise };
    inFlightSummary = flightEntry;
    return runPromise;
  },

  decrementUnreadNotifications: () => {
    set((state) => {
      const unreadNotifications = Math.max(0, state.summary.unreadNotifications - 1);
      const summary = { ...state.summary, unreadNotifications };
      void syncAppBadgeCount(
        summary.unreadNotifications + summary.unreadMessages + summary.pendingSellerRequestsCount,
      );
      return { summary, lastUnreadSnapshot: unreadNotifications };
    });
  },

  clearUnreadNotifications: () => {
    set((state) => {
      const summary = { ...state.summary, unreadNotifications: 0 };
      void syncAppBadgeCount(summary.unreadMessages + summary.pendingSellerRequestsCount);
      return { summary, lastUnreadSnapshot: 0 };
    });
  },

  decrementUnreadMessages: (amount = 1) => {
    set((state) => {
      const unreadMessages = Math.max(0, state.summary.unreadMessages - Math.max(0, amount));
      const summary = { ...state.summary, unreadMessages };
      void syncAppBadgeCount(
        summary.unreadNotifications + summary.unreadMessages + summary.pendingSellerRequestsCount,
      );
      return { summary };
    });
  },

  reset: () => {
    sessionGeneration += 1;
    inFlightSummary = null;
    pendingPermissionRecheck = false;
    pushRegistrationRequest?.abort();
    pushRegistrationRequest = null;
    clearLocalPushDedup();
    setActiveChatConversationForPush(null);
    void syncAppBadgeCount(0);
    set({
      summary: { ...EMPTY_SUMMARY },
      loading: false,
      initializedForUserId: null,
      lastUnreadSnapshot: null,
      seenNotificationIds: new Set<string>(),
      seenMessageIds: new Set<string>(),
      activeChatConversationId: null,
      inAppBanner: null,
      pushRegistration: 'idle',
    });
  },
}));

useSession.subscribe((state, previous) => {
  const sessionChanged = state.token !== previous.token &&
    (notificationSessionId(state.token) ?? state.token) !== (notificationSessionId(previous.token) ?? previous.token);
  const memberChanged = state.user?.roles.includes('MEMBER') !== previous.user?.roles.includes('MEMBER');
  if (sessionChanged || state.user?.id !== previous.user?.id || memberChanged) {
    useNotificationsHub.getState().reset();
    if (notificationSessionId(previous.token)) void clearPresentedNotifications();
  }
});
