import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { api } from '../api/client';
import { useSession, type User } from '../auth/session';
import { notificationMatchesSession, notificationSessionId, presentLocalPushNotification } from './pushService';
import { useNotificationsHub } from './store';

jest.mock('../api/client', () => ({ api: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));

const member: User = {
  id: 'member', name: 'Thành viên', email: 'member@uit.edu.vn', studentId: '22520001',
  role: 'member', roles: ['MEMBER'], emailVerified: true, profileApproved: true, accountStatus: 'HOAT_DONG',
};
const useToken = (sid: string, version = 0, user = member) => useSession.setState({
  token: `header.${Buffer.from(JSON.stringify({ sid, version })).toString('base64url')}.signature`,
  user,
});
const hub = useNotificationsHub.getState;
const pushApi = jest.mocked(api<unknown>);

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.clearAllMocks();
  pushApi.mockReset();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
  useToken('first-session');
  hub().reset();
});

afterEach(() => {
  useSession.setState({ token: null, user: null });
  jest.restoreAllMocks();
});

test('retries a failed request and records success only after the server acknowledges', async () => {
  pushApi.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ registered: false }).mockResolvedValueOnce({ registered: true });
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('retry');
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('retry');
  await Promise.all([hub().ensurePushRegistered(), hub().ensurePushRegistered()]);
  expect(hub().pushRegistration).toBe('registered');
  useToken('first-session', 1);
  await hub().ensurePushRegistered();
  expect(pushApi).toHaveBeenCalledTimes(3);
});

test('a denied permission does not trigger prompts or requests and can be rechecked after settings changes', async () => {
  const permission = jest.mocked(Notifications.getPermissionsAsync);
  permission.mockResolvedValueOnce({ status: 'denied', canAskAgain: true } as Awaited<ReturnType<typeof permission>>);
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue('true');
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('denied');
  await hub().ensurePushRegistered();
  expect(permission).toHaveBeenCalledTimes(1);
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(pushApi).not.toHaveBeenCalled();
  pushApi.mockResolvedValueOnce({ registered: true });
  await hub().ensurePushRegistered(true);
  expect(hub().pushRegistration).toBe('registered');
});

test('foreground rechecks a registered device after OS permission changes without prompting or posting twice', async () => {
  const permission = jest.mocked(Notifications.getPermissionsAsync);
  pushApi.mockResolvedValue({ registered: true });
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('registered');
  await hub().ensurePushRegistered(true);
  expect(permission).toHaveBeenCalledTimes(2);
  expect(pushApi).toHaveBeenCalledTimes(1);

  permission.mockResolvedValueOnce({ status: 'denied', canAskAgain: true } as Awaited<ReturnType<typeof permission>>);
  await hub().ensurePushRegistered(true);
  expect(hub().pushRegistration).toBe('denied');
  await hub().ensurePushRegistered();
  expect(permission).toHaveBeenCalledTimes(3);
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledTimes(1);
  expect(pushApi).toHaveBeenCalledTimes(1);

  await hub().ensurePushRegistered(true);
  expect(hub().pushRegistration).toBe('registered');
  expect(permission).toHaveBeenCalledTimes(4);
  expect(pushApi).toHaveBeenCalledTimes(2);
});

test('a foreground event during registration rechecks permissions after the server responds', async () => {
  let finish!: (value: unknown) => void;
  pushApi.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const initial = hub().ensurePushRegistered();
  await waitFor(() => expect(pushApi).toHaveBeenCalledTimes(1));
  const permission = jest.mocked(Notifications.getPermissionsAsync);
  permission.mockResolvedValueOnce({ status: 'denied', canAskAgain: true } as Awaited<ReturnType<typeof permission>>);
  await hub().ensurePushRegistered(true);
  finish({ registered: true });
  await initial;
  expect(hub().pushRegistration).toBe('denied');
  expect(pushApi).toHaveBeenCalledTimes(1);
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

test('Android can prompt on first install and remembers the answer across logins', async () => {
  const permission = jest.mocked(Notifications.getPermissionsAsync);
  const denied = { status: 'denied', canAskAgain: true } as Awaited<ReturnType<typeof permission>>;
  permission.mockResolvedValueOnce(denied).mockResolvedValueOnce(denied);
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(denied);
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('denied');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('push_permission_prompted', 'true');
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue('true');
  useToken('another-session');
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('denied');
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(pushApi).not.toHaveBeenCalled();
});

test('an old registration and notification are ignored after switching accounts', async () => {
  let finishOldRequest: (value: unknown) => void = () => undefined;
  pushApi.mockImplementationOnce(() => new Promise((resolve) => {
    finishOldRequest = resolve;
  }));
  const oldRegistration = hub().ensurePushRegistered();
  await waitFor(() => expect(pushApi).toHaveBeenCalledTimes(1));
  const oldSignal = pushApi.mock.calls[0][1]?.signal;
  expect(notificationMatchesSession({ sessionId: 'first-session' })).toBe(true);

  useToken('second-session', 0, { ...member, id: 'another-member' });
  expect(oldSignal?.aborted).toBe(true);
  expect(notificationMatchesSession({ sessionId: 'first-session' })).toBe(false);
  expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
  finishOldRequest({ registered: true });
  await oldRegistration;
  expect(hub().pushRegistration).toBe('idle');

  pushApi.mockResolvedValueOnce({ registered: true });
  await hub().ensurePushRegistered();
  expect(hub().pushRegistration).toBe('registered');
  expect(notificationMatchesSession({ sessionId: 'second-session' })).toBe(true);
});

test('notificationSessionId decodes UTF-8 Vietnamese JWT claims cleanly', () => {
  const utf8Token = `header.${Buffer.from(
    JSON.stringify({ sid: 'utf8-session-1', name: 'Nguyễn Văn Ánh' }),
    'utf8',
  ).toString('base64url')}.signature`;
  expect(notificationSessionId(utf8Token)).toBe('utf8-session-1');
});

test('presentLocalPushNotification passes channelId in trigger for Android SDK 58 and keeps Zero-PII body', async () => {
  await presentLocalPushNotification(
    { id: 'notif-android-1', type: 'DELIVERY_REPORTED', listingId: 'tin-1', orderId: 'order-1' },
    'first-session',
  );
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
    content: expect.objectContaining({
      title: 'UniPass',
      body: 'Bạn có cập nhật đơn hàng mới.',
      sound: true,
      priority: 'max',
      data: expect.objectContaining({
        notificationId: 'notif-android-1',
        sessionId: 'first-session',
        type: 'DELIVERY_REPORTED',
        orderId: 'order-1',
      }),
    }),
    trigger: { channelId: 'orders' },
  });
  const firstCallArg = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0];
  expect((firstCallArg.content as Record<string, unknown>).channelId).toBeUndefined();
});

test('refreshSummary detects new latestNotification even without count increase and fires message push + in-app banner', async () => {
  pushApi
    .mockResolvedValueOnce({
      unreadNotifications: 1,
      unreadMessages: 0,
      pendingOrdersCount: 0,
      pendingTransactionsCount: 0,
      pendingSellerRequestsCount: 0,
      latestNotification: {
        id: 'notif-init',
        type: 'RESERVATION_REQUESTED',
        title: 'Yêu cầu cũ',
        message: 'Đã xem',
        listingId: 'tin-1',
        orderId: 'order-1',
        read: false,
        createdAt: '2026-12-17T07:00:00Z',
      },
      latestUnreadMessage: null,
    })
    .mockResolvedValueOnce({
      items: [
        {
          id: 'notif-init',
          type: 'RESERVATION_REQUESTED',
          title: 'Yêu cầu cũ',
          message: 'Đã xem',
          listingId: 'tin-1',
          orderId: 'order-1',
          read: false,
          createdAt: '2026-12-17T07:00:00Z',
        },
      ],
      unreadCount: 1,
      page: 0,
      size: 15,
      totalElements: 1,
      totalPages: 1,
    });

  await hub().refreshSummary({ triggerPushForNew: false });
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();

  // Unread count remains 1 (e.g. one read, one new arrived), plus a new unread chat message
  pushApi
    .mockResolvedValueOnce({
      unreadNotifications: 1,
      unreadMessages: 1,
      pendingOrdersCount: 1,
      pendingTransactionsCount: 1,
      pendingSellerRequestsCount: 0,
      latestNotification: {
        id: 'notif-new-2',
        type: 'DELIVERY_REPORTED',
        title: 'Người bán đã báo giao hàng',
        message: 'Kiểm tra và nhập mã xác nhận.',
        listingId: 'tin-1',
        orderId: 'order-2',
        read: false,
        createdAt: '2026-12-17T08:00:00Z',
      },
      latestUnreadMessage: {
        id: 'msg-new-1',
        conversationId: 'conv-7',
        listingId: 'tin-1',
        createdAt: '2026-12-17T08:00:01Z',
      },
    })
    .mockResolvedValueOnce({
      items: [],
      unreadCount: 1,
      page: 0,
      size: 5,
      totalElements: 1,
      totalPages: 1,
    });

  await hub().refreshSummary({ triggerPushForNew: true });

  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      trigger: { channelId: 'orders' },
    }),
  );
  expect(Notifications.scheduleNotificationAsync).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      content: expect.objectContaining({
        body: 'Bạn có tin nhắn mới trong hộp thư.',
      }),
      trigger: { channelId: 'messages' },
    }),
  );
  expect(hub().inAppBanner).toMatchObject({
    id: 'notif-new-2',
    title: 'Người bán đã báo giao hàng',
    target: { screen: 'TransactionDetail', params: { orderId: 'order-2' } },
  });
});
