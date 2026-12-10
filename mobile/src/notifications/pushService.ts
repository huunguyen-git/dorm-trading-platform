import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from '../api/client';
import type { AppNotification } from '../orders/types';

export interface NotificationRouteTarget {
  screen: 'TransactionDetail' | 'OrderDetail' | 'Listing' | 'Chat' | 'Notifications';
  params?: Record<string, unknown>;
}

let handlerConfigured = false;
let activeExpoPushToken: string | null = null;
const pushedLocalIds = new Set<string>();

export function configureForegroundPushHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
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

export async function registerDevicePushToken(): Promise<string | null> {
  configureForegroundPushHandler();
  await ensureAndroidChannels();

  if (!Device.isDevice && Platform.OS !== 'android') {
    return null;
  }

  try {
    const current = await Notifications.getPermissionsAsync();
    let finalStatus = current.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenResult = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();
    const token = tokenResult?.data?.trim();
    if (!token) return null;

    activeExpoPushToken = token;
    await api<void>('/notifications/push-token', {
      method: 'POST',
      body: JSON.stringify({
        token,
        platform: Platform.OS.toUpperCase(),
      }),
    });
    return token;
  } catch {
    return null;
  }
}

export async function unregisterDevicePushToken(): Promise<void> {
  const token = activeExpoPushToken;
  activeExpoPushToken = null;
  pushedLocalIds.clear();
  if (!token) return;
  try {
    await api<void>(`/notifications/push-token?token=${encodeURIComponent(token)}`, {
      method: 'DELETE',
    });
  } catch {
    // Best-effort cleanup on logout.
  }
}

export function clearLocalPushDedup(): void {
  pushedLocalIds.clear();
}

export async function presentLocalPushNotification(
  notification: Pick<AppNotification, 'id' | 'type' | 'title' | 'message' | 'listingId' | 'orderId'>,
): Promise<void> {
  if (!notification.id || pushedLocalIds.has(notification.id)) {
    return;
  }
  pushedLocalIds.add(notification.id);
  configureForegroundPushHandler();
  await ensureAndroidChannels();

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
        title: notification.title,
        body: notification.message,
        sound: true,
        ...(Platform.OS === 'android' ? { channelId } : {}),
        data: {
          notificationId: notification.id,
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
