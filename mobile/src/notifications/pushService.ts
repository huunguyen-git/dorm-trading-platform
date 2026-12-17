import { toByteArray } from 'base64-js';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { api } from '../api/client';
import { useSessionStore } from '../auth/sessionStore';
import type { AppNotification } from '../orders/types';

export interface NotificationRouteTarget {
  screen: 'TransactionDetail' | 'OrderDetail' | 'Listing' | 'Chat' | 'Notifications';
  params?: Record<string, unknown>;
}

let handlerConfigured = false;
let permissionPrompt: Promise<Notifications.NotificationPermissionsStatus | null> | null = null;
const PUSH_PERMISSION_PROMPTED = 'push_permission_prompted';
const pushedLocalIds = new Set<string>();

function claimBanner(id: unknown): boolean {
  if (typeof id !== 'string' || id.length === 0) return true;
  if (pushedLocalIds.has(id)) return false;
  pushedLocalIds.add(id);
  if (pushedLocalIds.size > 500) {
    const oldest = pushedLocalIds.values().next().value;
    if (oldest) pushedLocalIds.delete(oldest);
  }
  return true;
}

export function notificationSessionId(token: string | null): string | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    // JWT payloads use unpadded base64url. Only the ASCII session ID is read here.
    const bytes = toByteArray(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const { sid } = JSON.parse(String.fromCharCode(...bytes)) as { sid?: unknown };
    return typeof sid === 'string' && sid.length > 0 ? sid : null;
  } catch {
    return null;
  }
}

export function notificationMatchesSession(data: Record<string, unknown> | undefined): boolean {
  const sessionId = notificationSessionId(useSessionStore.getState().token);
  return sessionId !== null && data?.sessionId === sessionId;
}

export function configureForegroundPushHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const { content, trigger } = notification.request;
      const remote = trigger && 'type' in trigger && trigger.type === 'push';
      const show = notificationMatchesSession(content.data) &&
        (!remote || claimBanner(content.data?.notificationId));
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: show,
        shouldSetBadge: show,
      };
    },
  });
}

async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Promise.all([
      Notifications.setNotificationChannelAsync('orders', {
        name: 'Giữ chỗ & Giao dịch',
        description: 'Cập nhật yêu cầu giữ chỗ, lịch hẹn, mã xác nhận giao hàng và trạng thái đơn.',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 220, 120, 220],
        lightColor: '#B54128',
        sound: 'default',
      }),
      Notifications.setNotificationChannelAsync('messages', {
        name: 'Tin nhắn mới',
        description: 'Thông báo khi người mua hoặc người bán nhắn tin, trả giá cho bạn.',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 180],
        lightColor: '#B54128',
        sound: 'default',
      }),
      Notifications.setNotificationChannelAsync('general', {
        name: 'Thông báo chung',
        description: 'Cập nhật tin đăng, đánh giá và thông tin tài khoản UniPass.',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'default',
      }),
    ]);
  } catch {
    // Ignore on platforms/simulators without native notification channels.
  }
}

export type PushRegistrationResult = 'registered' | 'denied' | 'unavailable' | 'retry';

function requestPushPermissionOnce() {
  if (!permissionPrompt) {
    permissionPrompt = (async () => {
      if (await SecureStore.getItemAsync(PUSH_PERMISSION_PROMPTED)) return null;
      await SecureStore.setItemAsync(PUSH_PERMISSION_PROMPTED, 'true');
      return Notifications.requestPermissionsAsync();
    })().finally(() => { permissionPrompt = null; });
  }
  return permissionPrompt;
}

export async function registerDevicePushToken(
  sessionId: string,
  signal: AbortSignal,
  previous: 'idle' | PushRegistrationResult = 'idle',
): Promise<PushRegistrationResult> {
  if (Platform.OS !== 'android' && (Platform.OS !== 'ios' || !Device.isDevice)) {
    return 'unavailable';
  }
  try {
    if (previous !== 'registered') {
      configureForegroundPushHandler();
      await ensureAndroidChannels();
    }
    let permission = await Notifications.getPermissionsAsync();
    if (signal.aborted) return 'retry';
    // Expo can report "denied" before the first prompt on Android 13+.
    // Checking a change in system settings must never reopen the permission dialog.
    if (previous === 'registered') return permission.status === 'granted' ? 'registered' : 'denied';
    if (previous !== 'denied' && permission.status !== 'granted' && permission.canAskAgain &&
        (permission.status === 'undetermined' || Platform.OS === 'android')) {
      permission = await requestPushPermissionOnce() ?? permission;
    }
    if (permission.status !== 'granted') {
      return 'denied';
    }
    if (signal.aborted) return 'retry';

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenResult = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();
    const token = tokenResult?.data?.trim();
    const accessToken = useSessionStore.getState().token;
    if (!token || !accessToken || signal.aborted || notificationSessionId(accessToken) !== sessionId) {
      return 'retry';
    }

    const ack = await api<{ registered: boolean }>('/notifications/push-token', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
      body: JSON.stringify({
        token,
        platform: Platform.OS.toUpperCase(),
      }),
    }, { refreshSession: false });
    return ack?.registered === true ? 'registered' : 'retry';
  } catch {
    return 'retry';
  }
}

export async function clearPresentedNotifications(): Promise<void> {
  await Promise.allSettled([
    Notifications.dismissAllNotificationsAsync(),
    Notifications.clearLastNotificationResponseAsync(),
  ]);
}

export function clearLocalPushDedup(): void {
  pushedLocalIds.clear();
}

export async function presentLocalPushNotification(
  notification: Pick<AppNotification, 'id' | 'type' | 'listingId' | 'orderId'>,
  sessionId: string,
): Promise<void> {
  if (!notification.id) return;
  configureForegroundPushHandler();
  await ensureAndroidChannels();
  if (!notificationMatchesSession({ sessionId }) || !claimBanner(notification.id)) return;

  const channelId =
    notification.type.startsWith('RESERVATION_') ||
    notification.type.startsWith('SCHEDULE_') ||
    notification.type.startsWith('ORDER_') ||
    notification.type.startsWith('DELIVERY_') ||
    notification.type.startsWith('OTP_') ||
    notification.type.startsWith('CANCEL_')
      ? 'orders'
      : 'general';

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'UniPass',
        body: 'Bạn có thông báo mới.',
        sound: true,
        ...(Platform.OS === 'android' ? { channelId } : {}),
        data: {
          notificationId: notification.id,
          sessionId,
          type: notification.type,
          listingId: notification.listingId ?? undefined,
          orderId: notification.orderId ?? undefined,
        },
      },
      trigger: null,
    });
  } catch {
    // Ignore scheduling errors in unsupported test/web environments.
  }
}

export async function syncAppBadgeCount(count: number): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.round(count)));
  } catch {
    // Ignore on unsupported devices.
  }
}

export function resolveNotificationTarget(data: Record<string, unknown> | undefined | null): NotificationRouteTarget {
  if (!data) {
    return { screen: 'Notifications' };
  }
  const type = typeof data.type === 'string' ? data.type.toUpperCase() : '';
  const conversationId =
    typeof data.conversationId === 'string' && data.conversationId.trim().length > 0
      ? data.conversationId
      : null;
  const orderId =
    typeof data.orderId === 'string' && data.orderId.trim().length > 0
      ? data.orderId
      : typeof data.referenceId === 'string' && data.referenceId.trim().length > 0
        ? data.referenceId
        : null;
  const listingId =
    typeof data.listingId === 'string' && data.listingId.trim().length > 0 ? data.listingId : null;

  if (type === 'CHAT_MESSAGE' && conversationId) {
    return { screen: 'Chat', params: { conversationId } };
  }
  if (orderId) {
    if (
      type === 'DELIVERY_REPORTED' ||
      type === 'OTP_REISSUED' ||
      type === 'ORDER_COMPLETED' ||
      type === 'CANCEL_REQUESTED' ||
      type === 'CANCEL_AGREED' ||
      type === 'CANCEL_REJECTED' ||
      type === 'ORDER_ESCALATED_OVERDUE_24H' ||
      type.startsWith('DISPUTE_')
    ) {
      return { screen: 'TransactionDetail', params: { orderId } };
    }
    return { screen: 'OrderDetail', params: { orderId } };
  }
  if (listingId) {
    return { screen: 'Listing', params: { listingId } };
  }
  return { screen: 'Notifications' };
}
