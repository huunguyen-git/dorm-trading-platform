import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { api } from '../api/client';
import { useSession, type User } from '../auth/session';
import { notificationMatchesSession } from './pushService';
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
