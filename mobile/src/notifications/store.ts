import { create } from 'zustand';
import { api } from '../api/client';
import { useSession } from '../auth/session';
import { fetchNotifications } from '../orders/api';
import { useOrders } from '../orders/store';
import { useTransactions } from '../transactions/store';
import {
  clearLocalPushDedup,
  clearPresentedNotifications,
  notificationSessionId,
  presentLocalPushNotification,
  registerDevicePushToken,
  syncAppBadgeCount,
  type PushRegistrationResult,
} from './pushService';

export interface BadgeSummary {
  unreadNotifications: number;
  unreadMessages: number;
  pendingOrdersCount: number;
  pendingTransactionsCount: number;
  pendingSellerRequestsCount: number;
}

const EMPTY_SUMMARY: BadgeSummary = {
  unreadNotifications: 0,
  unreadMessages: 0,
  pendingOrdersCount: 0,
  pendingTransactionsCount: 0,
  pendingSellerRequestsCount: 0,
};

interface NotificationsHubState {
  summary: BadgeSummary;
  loading: boolean;
  initializedForUserId: string | null;
  lastUnreadSnapshot: number | null;
  seenNotificationIds: Set<string>;
  pushRegistration: 'idle' | 'registering' | PushRegistrationResult;
  refreshSummary: (options?: { triggerPushForNew?: boolean }) => Promise<BadgeSummary>;
  ensurePushRegistered: (recheckPermissions?: boolean) => Promise<void>;
  decrementUnreadNotifications: () => void;
  clearUnreadNotifications: () => void;
  decrementUnreadMessages: (amount?: number) => void;
  reset: () => void;
}

let pushRegistrationRequest: AbortController | null = null;
let pendingPermissionRecheck = false;
let sessionGeneration = 0;

export const useNotificationsHub = create<NotificationsHubState>((set, get) => ({
  summary: { ...EMPTY_SUMMARY },
  loading: false,
  initializedForUserId: null,
  lastUnreadSnapshot: null,
  seenNotificationIds: new Set<string>(),
  pushRegistration: 'idle',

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
    const sessionId = notificationSessionId(token);
    const isCurrent = () => generation === sessionGeneration;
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

      // When polling detects brand-new unread notifications during an active session,
      // deliver an OS banner alert so the user sees it immediately even without remote FCM setup.
      if (
        triggerPushForNew &&
        isSameUser &&
        prevUnread !== null &&
        next.unreadNotifications > prevUnread
      ) {
        try {
          const latest = await fetchNotifications({ page: 0, size: 5 });
          if (!isCurrent()) return get().summary;
          const seen = new Set(get().seenNotificationIds);
          const freshItems = latest.items.filter((item) => !item.read && !seen.has(item.id));
          for (const item of freshItems.slice(0, 2)) {
            seen.add(item.id);
            if (sessionId) await presentLocalPushNotification(item, sessionId);
            if (!isCurrent()) return get().summary;
          }
          useOrders.setState({ notifications: latest.items, unreadCount: latest.unreadCount });
          set({ seenNotificationIds: seen });
        } catch {
          // Non-blocking fallback when fetching details.
        }
      } else if (!isSameUser || prevUnread === null) {
        try {
          const initial = await fetchNotifications({ page: 0, size: 15 });
          if (!isCurrent()) return get().summary;
          const seen = new Set(get().seenNotificationIds);
          for (const item of initial.items) {
            seen.add(item.id);
          }
          set({ seenNotificationIds: seen });
        } catch {
          // Ignore initial seed error.
        }
      }

      return next;
    } catch {
      if (isCurrent()) set({ loading: false });
      return get().summary;
    }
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
    pendingPermissionRecheck = false;
    pushRegistrationRequest?.abort();
    pushRegistrationRequest = null;
    clearLocalPushDedup();
    void syncAppBadgeCount(0);
    set({
      summary: { ...EMPTY_SUMMARY },
      loading: false,
      initializedForUserId: null,
      lastUnreadSnapshot: null,
      seenNotificationIds: new Set<string>(),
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
