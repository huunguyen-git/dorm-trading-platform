import { translate } from '../i18n';
import { toByteArray } from 'base64-js';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';
import { api } from '../api/client';
import { useSessionStore } from '../auth/sessionStore';
import type { AppNotification } from '../orders/types';

export interface LatestMessageHint {
  id: string;
  conversationId: string;
  listingId?: string | null;
  createdAt: string;
}

export interface NotificationRouteTarget {
  screen: 'TransactionDetail' | 'OrderDetail' | 'Listing' | 'Chat' | 'Notifications';
  params?: Record<string, unknown>;
}

let handlerConfigured = false;
let permissionPrompt: Promise<Notifications.NotificationPermissionsStatus | null> | null = null;
let activeChatConversationId: string | null = null;
const PUSH_PERMISSION_PROMPTED = 'push_permission_prompted';
const pushedLocalIds = new Set<string>();

export function setActiveChatConversationForPush(conversationId: string | null): void {
  activeChatConversationId =
    typeof conversationId === 'string' && conversationId.trim().length > 0
      ? conversationId
      : null;
}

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

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function notificationSessionId(token: string | null): string | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    // JWT payloads use unpadded base64url and may contain UTF-8 Vietnamese claims.
    const bytes = toByteArray(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const decoded = decodeUtf8Bytes(bytes);
    const parsed = JSON.parse(decoded) as { sid?: unknown };
    return typeof parsed.sid === 'string' && parsed.sid.length > 0 ? parsed.sid : null;
  } catch {
    try {
      const bytes = toByteArray(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='));
      let ascii = '';
      for (let i = 0; i < bytes.length; i += 1) {
        ascii += bytes[i] < 128 ? String.fromCharCode(bytes[i]) : ' ';
      }
      const match = /"sid"\s*:\s*"([^"]+)"/.exec(ascii);
      return match?.[1] ? match[1] : null;
    } catch {
      return null;
    }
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
      const data = content.data as Record<string, unknown> | undefined;
      const isViewingActiveChat = Boolean(
        remote &&
          data?.type === 'CHAT_MESSAGE' &&
          typeof data?.conversationId === 'string' &&
          activeChatConversationId &&
          data.conversationId === activeChatConversationId &&
          AppState.currentState === 'active',
      );
      const show =
        !isViewingActiveChat &&
        notificationMatchesSession(data) &&
        (!remote || claimBanner(data?.notificationId));
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: show,
        shouldSetBadge: show,
      };
    },
  });
}

export async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const publicVisibility = Notifications.AndroidNotificationVisibility?.PUBLIC;
    await Promise.all([
      Notifications.setNotificationChannelAsync('orders', {
        name: translate('Giữ chỗ & Giao dịch'),
        description: translate('Cập nhật yêu cầu giữ chỗ, lịch hẹn, mã xác nhận giao hàng và trạng thái đơn.'),
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 220, 120, 220],
        enableVibrate: true,
        showBadge: true,
        lightColor: '#B54128',
        sound: 'default',
        ...(publicVisibility !== undefined ? { lockscreenVisibility: publicVisibility } : {}),
      }),
      Notifications.setNotificationChannelAsync('messages', {
        name: translate('Tin nhắn mới'),
        description: translate('Thông báo khi người mua hoặc người bán nhắn tin, trả giá cho bạn.'),
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 180],
        enableVibrate: true,
        showBadge: true,
        lightColor: '#B54128',
        sound: 'default',
        ...(publicVisibility !== undefined ? { lockscreenVisibility: publicVisibility } : {}),
      }),
      Notifications.setNotificationChannelAsync('general', {
        name: translate('Thông báo chung'),
        description: translate('Cập nhật tin đăng, đánh giá và thông tin tài khoản UniPass.'),
        importance: Notifications.AndroidImportance.DEFAULT,
        enableVibrate: true,
        showBadge: true,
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
      const result = await Notifications.requestPermissionsAsync();
      await SecureStore.setItemAsync(PUSH_PERMISSION_PROMPTED, 'true');
      return result;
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

    const envProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId ??
      (envProjectId ? envProjectId : undefined);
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
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status !== 'granted') return;
  } catch {
    return;
  }
  if (!notificationMatchesSession({ sessionId }) || !claimBanner(notification.id)) return;

  const isOrderChannel =
    notification.type.startsWith('RESERVATION_') ||
    notification.type.startsWith('SCHEDULE_') ||
    notification.type.startsWith('ORDER_') ||
    notification.type.startsWith('DELIVERY_') ||
    notification.type.startsWith('OTP_') ||
    notification.type.startsWith('CANCEL_') ||
    notification.type.startsWith('DISPUTE_');
  const channelId = isOrderChannel ? 'orders' : 'general';
  const priority = isOrderChannel
    ? Notifications.AndroidNotificationPriority?.MAX
    : Notifications.AndroidNotificationPriority?.HIGH;

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'UniPass',
        // Keep OS tray text Zero-PII/generic; detailed text stays inside authenticated app UI.
        body: isOrderChannel ? translate('Bạn có cập nhật đơn hàng mới.') : translate('Bạn có thông báo mới.'),
        sound: true,
        ...(priority ? { priority } : {}),
        data: {
          notificationId: notification.id,
          sessionId,
          type: notification.type,
          listingId: notification.listingId ?? undefined,
          orderId: notification.orderId ?? undefined,
        },
      },
      trigger: Platform.OS === 'android' ? { channelId } : null,
    });
  } catch {
    // Ignore scheduling errors in unsupported test/web environments.
  }
}

export async function presentLocalMessageNotification(
  message: LatestMessageHint,
  sessionId: string,
): Promise<void> {
  if (!message.id || !message.conversationId) return;
  configureForegroundPushHandler();
  await ensureAndroidChannels();
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status !== 'granted') return;
  } catch {
    return;
  }
  if (!notificationMatchesSession({ sessionId }) || !claimBanner(`msg:${message.id}`)) return;

  const priority = Notifications.AndroidNotificationPriority?.HIGH;
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'UniPass',
        body: translate('Bạn có tin nhắn mới trong hộp thư.'),
        sound: true,
        ...(priority ? { priority } : {}),
        data: {
          notificationId: message.id,
          sessionId,
          type: 'CHAT_MESSAGE',
          conversationId: message.conversationId,
          listingId: message.listingId ?? undefined,
        },
      },
      trigger: Platform.OS === 'android' ? { channelId: 'messages' } : null,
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
