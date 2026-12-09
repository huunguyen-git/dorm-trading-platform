import { Platform } from 'react-native';
import { beforeEach, expect, jest, test } from '@jest/globals';
import {
  api,
  apiMultipart,
  apiUrl,
  attachment,
  buildMediaImageSource,
  buildReviewEvidenceImageSource,
  fetchAuthorizedMediaDataUri,
  resolveMediaUrl,
  resolveReviewEvidenceUrl,
  RestrictedAccountError,
  toPersistableMediaUrl,
  upload,
} from './client';
import { reportDelivered } from '../transactions/api';
import { uploadComplaintEvidenceImages, uploadReviewEvidence } from '../reviews/api';
import { uploadReportEvidenceImages } from '../reports/api';
import * as multipart from './multipart';
import {
  appendMultipartFile,
  createWinterCGFilePart,
  readLocalUriBytes,
} from './multipart';
import { tokenStore } from '../auth/tokenStore';
import { useSession, type AccountRestriction, type User } from '../auth/session';

jest.mock('../auth/tokenStore', () => ({
  tokenStore: { save: jest.fn(), get: jest.fn(), clear: jest.fn(), getRefresh: jest.fn(), saveRefresh: jest.fn() },
}));

const store = tokenStore as jest.Mocked<typeof tokenStore>;
const fetchMock = jest.fn<(...args: unknown[]) => Promise<unknown>>();

const activeUser: User = {
  id: 'u-1',
  name: 'Sinh Viên A',
  email: 'sv@uni.edu.vn',
  studentId: '22120001',
  role: 'member',
  roles: ['MEMBER'],
  emailVerified: true,
  profileApproved: true,
  accountStatus: 'HOAT_DONG',
};

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  store.get.mockResolvedValue(null);
  store.getRefresh.mockResolvedValue(null);
  store.save.mockResolvedValue(undefined);
  store.saveRefresh.mockResolvedValue(undefined);
  store.clear.mockResolvedValue(undefined);
  useSession.setState({
    token: null,
    user: null,
    loading: false,
    restriction: null,
    restrictionDismissed: false,
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  delete process.env.EXPO_PUBLIC_API_URL;
});

test.each(['offline', '503', '403', 'retry-offline'])('keeps mobile credentials until logout succeeds after %s', async (failure) => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let access: string | null = 'expired'; let refresh: string | null = 'refresh-original';
  store.get.mockImplementation(async () => access);
  store.getRefresh.mockImplementation(async () => refresh);
  store.save.mockImplementation(async (value) => { access = value; });
  store.saveRefresh.mockImplementation(async (value) => { refresh = value; });
  store.clear.mockImplementation(async () => { access = null; refresh = null; });
  useSession.setState({ token: 'expired', user: null, loading: false });
  const expired = { status: 401, ok: false, headers: { get: () => 'Bearer' }, text: async () => '' };
  const fresh = { status: 200, ok: true, json: async () => ({ token: 'fresh', refreshToken: 'refresh-new', user: null }) };
  fetchMock.mockResolvedValueOnce(expired);
  if (failure === 'offline') fetchMock.mockRejectedValueOnce(new TypeError('offline'));
  else if (failure === 'retry-offline') fetchMock.mockResolvedValueOnce(fresh).mockRejectedValueOnce(new TypeError('offline'));
  else fetchMock.mockResolvedValueOnce({ status: Number(failure), ok: false });
  await expect(useSession.getState().logout()).rejects.toThrow();
  expect(store.clear).not.toHaveBeenCalled();
  expect(access).toBe(failure === 'retry-offline' ? 'fresh' : 'expired');
  expect(refresh).toBe(failure === 'retry-offline' ? 'refresh-new' : 'refresh-original');
  expect(useSession.getState().token).toBe(access);
  fetchMock.mockResolvedValueOnce(expired).mockResolvedValueOnce(fresh).mockResolvedValueOnce({ status: 204, ok: true });
  await expect(useSession.getState().logout()).resolves.toBeUndefined();
  expect(access).toBeNull(); expect(refresh).toBeNull(); expect(useSession.getState().token).toBeNull();
});

test('finishes mobile logout after refresh returns an explicit 401', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('expired'); store.getRefresh.mockResolvedValue('rejected');
  fetchMock.mockResolvedValueOnce({ status: 401, ok: false, headers: { get: () => 'Bearer' }, text: async () => '' })
    .mockResolvedValueOnce({ status: 401, ok: false });
  await expect(useSession.getState().logout()).resolves.toBeUndefined();
  expect(store.clear).toHaveBeenCalled(); expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('rejects without calling fetch when EXPO_PUBLIC_API_URL is missing', async () => {
  await expect(api('/auth/me')).rejects.toThrow('EXPO_PUBLIC_API_URL is required');
  expect(fetchMock).not.toHaveBeenCalled();
});

test('clears the stored token and resets the session on 401 with a Bearer challenge', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('stale');
  fetchMock.mockResolvedValue({ status: 401, ok: false, headers: { get: () => 'Bearer' }, text: async () => '' });

  await expect(api('/auth/me')).rejects.toMatchObject({ status: 401 });

  expect(store.clear).toHaveBeenCalled();
  expect(useSession.getState().token).toBeNull();
});

test('keeps the session on a 401 without a Bearer challenge (wrong current password)', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('valid-jwt');
  useSession.setState({ token: 'valid-jwt', user: activeUser, loading: false });
  fetchMock.mockResolvedValue({
    status: 401,
    ok: false,
    text: async () => JSON.stringify({ code: 'INVALID_CREDENTIALS', message: 'Mật khẩu hiện tại không đúng.' }),
  });

  await expect(api('/profile/email', { method: 'PATCH', body: '{}' })).rejects.toMatchObject({
    status: 401,
    code: 'INVALID_CREDENTIALS',
  });
  expect(store.clear).not.toHaveBeenCalled();
  expect(useSession.getState().token).toBe('valid-jwt');
});

test('sends the bearer token and returns parsed json', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('abc');
  fetchMock.mockResolvedValue({ status: 200, ok: true, json: async () => ({ id: '1' }) });

  await expect(api('/auth/me')).resolves.toEqual({ id: '1' });

  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:8082/api/v1/auth/me',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer abc' }),
    }),
  );
});

test('setSession and restore keep limited session and populate restriction for BI_KHOA user (UC-03 3.2)', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  const lockedUserWithPayload: User = {
    ...activeUser,
    roles: [],
    accountStatus: 'BI_KHOA',
    restriction: {
      accountStatus: 'BI_KHOA',
      lockType: 'KHOA_TAM_THOI',
      reason: 'Vi phạm nội quy đăng tin',
      lockedUntil: '2026-12-02T10:00:00Z',
      appealable: false,
      reputationScore: 45,
    } as unknown as AccountRestriction,
  };

  await useSession.getState().setSession('limited-jwt', lockedUserWithPayload, 'limited-refresh');
  expect(useSession.getState().token).toBe('limited-jwt');
  expect(useSession.getState().user).toEqual(lockedUserWithPayload);
  expect(useSession.getState().restriction).toEqual({
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_TAM_THOI',
    reason: 'Vi phạm nội quy đăng tin',
    lockedUntil: '2026-12-02T10:00:00Z',
    appealable: false,
    reputationScore: 45,
    message: 'Tài khoản của bạn đang bị khóa tạm thời. Các chức năng giao dịch tạm thời bị giới hạn.',
  });

  // Fallback when user only has accountStatus === 'BI_KHOA' without restriction object
  store.get.mockResolvedValue('limited-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 200,
    ok: true,
    json: async () => ({ ...activeUser, roles: [], accountStatus: 'BI_KHOA' }),
  });
  await useSession.getState().restore();
  expect(useSession.getState().token).toBe('limited-jwt');
  expect(useSession.getState().user?.accountStatus).toBe('BI_KHOA');
  expect(useSession.getState().restriction).toMatchObject({
    accountStatus: 'BI_KHOA',
    lockType: null,
    appealable: false,
  });

  // Unlocking clears restriction on next setSession / restore
  await useSession.getState().setSession('active-jwt', activeUser, 'active-refresh');
  expect(useSession.getState().restriction).toBeNull();
});

test('handles 403 ACCOUNT_RESTRICTED on /auth/login for temporary lock', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  fetchMock.mockResolvedValue({
    status: 403,
    ok: false,
    text: async () =>
      JSON.stringify({
        code: 'ACCOUNT_RESTRICTED',
        message: 'Tài khoản đang bị khóa tạm thời 14 ngày.',
        restriction: {
          accountStatus: 'BI_KHOA',
          lockType: 'KHOA_TAM_THOI',
          reason: 'Vi phạm quy định giao dịch',
          lockedUntil: '2026-12-02T10:00:00Z',
          appealable: false,
          reputationScore: 45,
        },
      }),
  });

  let caught: unknown;
  try {
    await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: 'sv@uni.edu.vn', password: 'secret' }) });
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(RestrictedAccountError);
  const restrictedError = caught as RestrictedAccountError;
  expect(restrictedError.message).toBe('Tài khoản đang bị khóa tạm thời 14 ngày.');
  expect(restrictedError.restriction).toEqual({
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_TAM_THOI',
    reason: 'Vi phạm quy định giao dịch',
    lockedUntil: '2026-12-02T10:00:00Z',
    appealable: false,
    reputationScore: 45,
    message: 'Tài khoản đang bị khóa tạm thời 14 ngày.',
  });
  expect(store.clear).toHaveBeenCalled();
  expect(useSession.getState().token).toBeNull();
  expect(useSession.getState().user).toBeNull();
  expect(useSession.getState().restriction).toEqual(restrictedError.restriction);
});

test('handles 403 ACCOUNT_RESTRICTED on /auth/login for permanent lock with appeal right', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  fetchMock.mockResolvedValue({
    status: 403,
    ok: false,
    text: async () =>
      JSON.stringify({
        code: 'ACCOUNT_RESTRICTED',
        message: 'Tài khoản bị khóa vĩnh viễn do điểm uy tín từ 30 trở xuống.',
        restriction: {
          accountStatus: 'BI_KHOA',
          lockType: 'KHOA_VINH_VIEN',
          reason: 'Điểm uy tín giảm xuống 30',
          lockedUntil: null,
          appealable: true,
          reputationScore: 30,
        },
      }),
  });

  await expect(
    api('/auth/login', { method: 'POST', body: JSON.stringify({ email: 'sv@uni.edu.vn', password: 'secret' }) }),
  ).rejects.toBeInstanceOf(RestrictedAccountError);

  expect(useSession.getState().restriction).toEqual({
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_VINH_VIEN',
    reason: 'Điểm uy tín giảm xuống 30',
    lockedUntil: null,
    appealable: true,
    reputationScore: 30,
    message: 'Tài khoản bị khóa vĩnh viễn do điểm uy tín từ 30 trở xuống.',
  });
});

test('surfaces RestrictedAccountError when 401 Bearer triggers /auth/refresh returning 403 ACCOUNT_RESTRICTED', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  useSession.setState({ token: 'expired-access', user: activeUser, loading: false, restriction: null });
  store.get.mockResolvedValue('expired-access');
  store.getRefresh.mockResolvedValue('revoked-refresh');

  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: { get: (name: string) => (name.toLowerCase() === 'www-authenticate' ? 'Bearer error="invalid_token"' : null) },
      text: async () => '',
    })
    .mockResolvedValueOnce({
      status: 403,
      ok: false,
      text: async () =>
        JSON.stringify({
          code: 'ACCOUNT_RESTRICTED',
          message: 'Phiên đăng nhập đã bị thu hồi do tài khoản bị khóa.',
          restriction: {
            accountStatus: 'BI_KHOA',
            lockType: 'KHOA_TAM_THOI',
            reason: 'Báo cáo vi phạm được xác nhận',
            lockedUntil: '2026-12-05T08:30:00Z',
            appealable: false,
            reputationScore: 40,
          },
        }),
    });

  let caught: unknown;
  try {
    await api('/auth/me');
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(RestrictedAccountError);
  expect((caught as RestrictedAccountError).message).toBe('Phiên đăng nhập đã bị thu hồi do tài khoản bị khóa.');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(store.clear).toHaveBeenCalledTimes(1);
  expect(useSession.getState().token).toBeNull();
  expect(useSession.getState().user).toBeNull();
  expect(useSession.getState().restriction).toEqual({
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_TAM_THOI',
    reason: 'Báo cáo vi phạm được xác nhận',
    lockedUntil: '2026-12-05T08:30:00Z',
    appealable: false,
    reputationScore: 40,
    message: 'Phiên đăng nhập đã bị thu hồi do tài khoản bị khóa.',
  });
});

test('syncs limited user state and populates restriction on mid-session 403 ACCOUNT_RESTRICTED', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  useSession.setState({ token: 'valid-jwt', user: activeUser, loading: false, restriction: null });
  store.get.mockResolvedValue('valid-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 403,
    ok: false,
    text: async () =>
      JSON.stringify({
        code: 'ACCOUNT_RESTRICTED',
        message: 'Tài khoản bị khóa vĩnh viễn.',
        restriction: {
          accountStatus: 'BI_KHOA',
          lockType: 'KHOA_VINH_VIEN',
          reason: 'Điểm uy tín giảm xuống 25',
          lockedUntil: null,
          appealable: true,
          reputationScore: 25,
        },
      }),
  });

  await expect(api('/auth/profile', { method: 'PATCH', body: JSON.stringify({ name: 'Mới' }) })).rejects.toBeInstanceOf(
    RestrictedAccountError,
  );

  expect(store.clear).not.toHaveBeenCalled();
  expect(useSession.getState().token).toBe('valid-jwt');
  expect(useSession.getState().user).toEqual({
    ...activeUser,
    accountStatus: 'BI_KHOA',
    roles: [],
  });
  expect(useSession.getState().restriction).toEqual({
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_VINH_VIEN',
    reason: 'Điểm uy tín giảm xuống 25',
    lockedUntil: null,
    appealable: true,
    reputationScore: 25,
    message: 'Tài khoản bị khóa vĩnh viễn.',
  });
});

test('leaves session intact on ordinary non-restriction 403 error', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  useSession.setState({ token: 'valid-jwt', user: activeUser, loading: false, restriction: null });
  store.get.mockResolvedValue('valid-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 403,
    ok: false,
    text: async () => JSON.stringify({ code: 'INSUFFICIENT_PRIVILEGE', message: 'Không đủ quyền thực hiện.' }),
  });

  await expect(api('/listings', { method: 'POST', body: '{}' })).rejects.toThrow('Không đủ quyền thực hiện.');
  expect(store.clear).not.toHaveBeenCalled();
  expect(useSession.getState().token).toBe('valid-jwt');
  expect(useSession.getState().restriction).toBeNull();
});

test('omits Content-Type header for FormData uploads while preserving Bearer auth', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('upload-jwt');
  const formData = new FormData();
  formData.append('files', { uri: 'file:///photo.jpg', name: 'photo.jpg', type: 'image/jpeg' } as unknown as Blob);
  const responseBody = {
    items: [
      {
        id: 'm-1',
        url: 'http://localhost:8082/api/v1/media/m-1',
        contentType: 'image/jpeg',
        sizeBytes: 12345,
      },
    ],
  };
  fetchMock.mockResolvedValueOnce({
    status: 201,
    ok: true,
    json: async () => responseBody,
  });

  await expect(api('/media/images', { method: 'POST', body: formData })).resolves.toEqual(responseBody);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(calledUrl).toBe('http://localhost:8082/api/v1/media/images');
  expect(calledInit.method).toBe('POST');
  expect(calledInit.body).toBe(formData);
  const headers = calledInit.headers as Record<string, string>;
  expect(headers.Authorization).toBe('Bearer upload-jwt');
  expect(headers['Content-Type']).toBeUndefined();
  expect(headers['content-type']).toBeUndefined();
});

test('preserves Content-Type application/json for non-FormData JSON requests', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('json-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 200,
    ok: true,
    json: async () => ({ ok: true }),
  });

  await expect(api('/listings', { method: 'POST', body: JSON.stringify({ title: 'Sách' }) })).resolves.toEqual({
    ok: true,
  });

  const [, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  const headers = calledInit.headers as Record<string, string>;
  expect(headers['Content-Type']).toBe('application/json');
  expect(headers.Authorization).toBe('Bearer json-jwt');
});

test('retries FormData upload after 401 Bearer single-flight refresh without injecting JSON Content-Type', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let currentToken = 'expired-upload-jwt';
  store.get.mockImplementation(async () => currentToken);
  store.getRefresh.mockResolvedValue('valid-refresh-token');
  store.save.mockImplementation(async (nextToken) => {
    currentToken = nextToken;
  });

  const formData = new FormData();
  formData.append('files', { uri: 'file:///desk.png', name: 'desk.png', type: 'image/png' } as unknown as Blob);

  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: { get: (name: string) => (name.toLowerCase() === 'www-authenticate' ? 'Bearer error="invalid_token"' : null) },
      text: async () => '',
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        token: 'refreshed-upload-jwt',
        refreshToken: 'next-refresh-token',
        user: activeUser,
      }),
    })
    .mockResolvedValueOnce({
      status: 201,
      ok: true,
      json: async () => ({ items: [{ id: 'm-2', url: 'http://localhost:8082/api/v1/media/m-2', contentType: 'image/png', sizeBytes: 2048 }] }),
    });

  await expect(api('/media/images', { method: 'POST', body: formData })).resolves.toEqual({
    items: [{ id: 'm-2', url: 'http://localhost:8082/api/v1/media/m-2', contentType: 'image/png', sizeBytes: 2048 }],
  });

  expect(fetchMock).toHaveBeenCalledTimes(3);
  const [, retryInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
  const retryHeaders = retryInit.headers as Record<string, string>;
  expect(retryHeaders.Authorization).toBe('Bearer refreshed-upload-jwt');
  expect(retryHeaders['Content-Type']).toBeUndefined();
  expect(retryInit.body).toBe(formData);
});

test('handles 403 ACCOUNT_RESTRICTED and preserves error status/code on FormData upload', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  useSession.setState({ token: 'valid-jwt', user: activeUser, loading: false, restriction: null });
  store.get.mockResolvedValue('valid-jwt');
  const formData = new FormData();
  formData.append('files', { uri: 'file:///a.webp', name: 'a.webp', type: 'image/webp' } as unknown as Blob);

  fetchMock.mockResolvedValueOnce({
    status: 403,
    ok: false,
    text: async () =>
      JSON.stringify({
        code: 'ACCOUNT_RESTRICTED',
        message: 'Tài khoản bị khóa tạm thời.',
        restriction: {
          accountStatus: 'BI_KHOA',
          lockType: 'KHOA_TAM_THOI',
          reason: 'Vi phạm nội quy',
          lockedUntil: '2026-12-10T00:00:00Z',
          appealable: false,
          reputationScore: 40,
        },
      }),
  });

  await expect(api('/media/images', { method: 'POST', body: formData })).rejects.toBeInstanceOf(RestrictedAccountError);
  expect(useSession.getState().restriction?.lockType).toBe('KHOA_TAM_THOI');

  fetchMock.mockResolvedValueOnce({
    status: 413,
    ok: false,
    text: async () => JSON.stringify({ code: 'FILE_TOO_LARGE', message: 'Ảnh vượt quá giới hạn 5MB.' }),
  });

  let mediaError: (Error & { status?: number; code?: string }) | undefined;
  try {
    await api('/media/images', { method: 'POST', body: formData });
  } catch (err) {
    mediaError = err as Error & { status?: number; code?: string };
  }
  expect(mediaError?.message).toBe('Ảnh vượt quá giới hạn 5MB.');
  expect(mediaError?.status).toBe(413);
  expect(mediaError?.code).toBe('FILE_TOO_LARGE');
});

test('logout succeeds on expired credentials but does not hide network failure', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('expired');
  fetchMock.mockResolvedValue({ status: 401, ok: false, text: async () => '' });
  await expect(useSession.getState().logout()).resolves.toBeUndefined();
  expect(useSession.getState().token).toBeNull();
  store.clear.mockClear();
  fetchMock.mockRejectedValueOnce(new TypeError('offline'));
  await expect(useSession.getState().logout()).rejects.toThrow('offline');
  expect(store.clear).not.toHaveBeenCalled();
});

test('handles lowercase www-authenticate bearer challenge on password change, clears restriction, and preserves Vietnamese refresh 401 message', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('expired');
  store.getRefresh.mockResolvedValue('expired-refresh');
  useSession.setState({
    token: 'expired',
    user: activeUser,
    loading: false,
    restriction: {
      accountStatus: 'BI_KHOA',
      lockType: 'KHOA_TAM_THOI',
      reason: 'Cũ',
      lockedUntil: null,
      appealable: false,
      reputationScore: 45,
      message: 'Cũ',
    },
    restrictionDismissed: true,
  });
  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: { get: (name: string) => (name === 'www-authenticate' ? 'bearer error="invalid_token"' : null) },
      text: async () => '',
    })
    .mockResolvedValueOnce({ status: 401, ok: false, text: async () => '' });

  await expect(api('/auth/password/change', { method: 'POST', body: '{}' })).rejects.toMatchObject({
    status: 401,
    message: 'Phiên đã hết hạn.',
  });
  expect(store.clear).toHaveBeenCalledTimes(1);
  expect(useSession.getState().token).toBeNull();
  expect(useSession.getState().user).toBeNull();
  expect(useSession.getState().restriction).toBeNull();
  expect(useSession.getState().restrictionDismissed).toBe(false);
});

test('resolveMediaUrl rewrites local/private /api/v1/media URLs to EXPO_PUBLIC_API_URL for iOS and Android devices', () => {
  const sampleId = '7f255386-74df-4ed0-8334-c0a345ea24f4';
  expect(resolveMediaUrl(`http://127.0.0.1:8082/api/v1/media/${sampleId}`)).toBe(
    `http://127.0.0.1:8082/api/v1/media/${sampleId}`,
  );

  process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.181:8082/api/v1/';
  expect(resolveMediaUrl(`http://127.0.0.1:8082/api/v1/media/${sampleId}`)).toBe(
    `http://192.168.100.181:8082/api/v1/media/${sampleId}`,
  );
  expect(resolveMediaUrl(`http://10.0.2.2:8082/api/v1/media/${sampleId}`)).toBe(
    `http://192.168.100.181:8082/api/v1/media/${sampleId}`,
  );
  expect(resolveMediaUrl(`/api/v1/media/${sampleId}`)).toBe(
    `http://192.168.100.181:8082/api/v1/media/${sampleId}`,
  );

  process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8082/api/v1';
  expect(resolveMediaUrl(`http://192.168.1.42:8082/api/v1/media/${sampleId}`)).toBe(
    `http://10.0.2.2:8082/api/v1/media/${sampleId}`,
  );

  expect(resolveMediaUrl('https://cdn.example.com/books/se100.jpg')).toBe(
    'https://cdn.example.com/books/se100.jpg',
  );
  expect(resolveMediaUrl(`https://api.dormtrading.vn/api/v1/media/${sampleId}`)).toBe(
    `https://api.dormtrading.vn/api/v1/media/${sampleId}`,
  );
});

test('toPersistableMediaUrl normalizes app media URLs to relative /api/v1/media/{id} and preserves external URLs', () => {
  const sampleId = '7f255386-74df-4ed0-8334-c0a345ea24f4';
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dormtrading.vn/api/v1';

  expect(toPersistableMediaUrl(`/api/v1/media/${sampleId}`)).toBe(`/api/v1/media/${sampleId}`);
  expect(toPersistableMediaUrl(`http://10.0.2.2:8082/api/v1/media/${sampleId}`)).toBe(`/api/v1/media/${sampleId}`);
  expect(toPersistableMediaUrl(`http://192.168.1.42:8082/api/v1/media/${sampleId}`)).toBe(`/api/v1/media/${sampleId}`);
  expect(toPersistableMediaUrl(`https://api.dormtrading.vn/api/v1/media/${sampleId}`)).toBe(
    `/api/v1/media/${sampleId}`,
  );
  expect(toPersistableMediaUrl('https://cdn.example.com/books/se100.jpg')).toBe(
    'https://cdn.example.com/books/se100.jpg',
  );
});

test('buildMediaImageSource attaches Bearer Authorization header only to same-origin canonical app media URLs and never leaks on protocol/port/path mismatch', () => {
  const sampleId = '7f255386-74df-4ed0-8334-c0a345ea24f4';
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dormtrading.vn/api/v1';

  expect(buildMediaImageSource(`/api/v1/media/${sampleId}`, 'secret-jwt')).toEqual({
    uri: `https://api.dormtrading.vn/api/v1/media/${sampleId}`,
    headers: { Authorization: 'Bearer secret-jwt' },
  });
  expect(buildMediaImageSource(`/api/v1/media/${sampleId}`, null)).toEqual({
    uri: `https://api.dormtrading.vn/api/v1/media/${sampleId}`,
  });
  // External URL must NEVER receive Bearer token!
  expect(buildMediaImageSource('https://cdn.example.com/books/se100.jpg', 'secret-jwt')).toEqual({
    uri: 'https://cdn.example.com/books/se100.jpg',
  });
  // Same hostname with downgraded protocol or different port must NEVER receive Bearer token!
  expect(
    buildMediaImageSource(`http://api.dormtrading.vn:9999/api/v1/media/${sampleId}`, 'secret-jwt'),
  ).toEqual({
    uri: `http://api.dormtrading.vn:9999/api/v1/media/${sampleId}`,
  });
  expect(
    buildMediaImageSource(`http://api.dormtrading.vn/api/v1/media/${sampleId}`, 'secret-jwt'),
  ).toEqual({
    uri: `http://api.dormtrading.vn/api/v1/media/${sampleId}`,
  });
  // Path traversal or non-UUID media subpath must NEVER receive Bearer token or be rewritten!
  expect(
    buildMediaImageSource('/api/v1/media/../../admin/secret', 'secret-jwt'),
  ).toEqual({
    uri: '/api/v1/media/../../admin/secret',
  });
  expect(
    buildMediaImageSource('http://192.168.1.99:8080/api/v1/media/not-a-uuid', 'secret-jwt'),
  ).toEqual({
    uri: 'http://192.168.1.99:8080/api/v1/media/not-a-uuid',
  });
});

test('importing client.ts before session.ts still persists refreshed tokens and updates session state without silent no-op', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let isolatedApi!: typeof api;
  let isolatedStore!: jest.Mocked<typeof tokenStore>;
  let isolatedSessionStore!: { getState: () => { token: string | null; user: User | null } };

  jest.isolateModules(() => {
    // Deliberately load client.ts WITHOUT importing auth/session.ts first
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const clientMod = require('./client') as typeof import('./client');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const tokenMod = require('../auth/tokenStore') as { tokenStore: jest.Mocked<typeof tokenStore> };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sessionStateMod = require('../auth/sessionStore') as typeof import('../auth/sessionStore');
    isolatedApi = clientMod.api;
    isolatedStore = tokenMod.tokenStore;
    isolatedSessionStore = sessionStateMod.useSessionStore;
  });

  isolatedStore.get.mockResolvedValueOnce('expired-jwt').mockResolvedValueOnce('expired-jwt')
    .mockResolvedValueOnce('expired-jwt').mockResolvedValue('fresh-jwt');
  isolatedStore.getRefresh.mockResolvedValueOnce('refresh-tok');
  fetchMock
    .mockResolvedValueOnce({
      ok: false,
      status: 401,
      headers: new Headers({ 'WWW-Authenticate': 'Bearer error="invalid_token"' }),
      text: async () => JSON.stringify({ code: 'UNAUTHORIZED', message: 'Expired' }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ token: 'fresh-jwt', refreshToken: 'fresh-refresh', user: activeUser }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ ok: true }),
    });

  await expect(isolatedApi('/listings/quota')).resolves.toEqual({ ok: true });
  expect(isolatedStore.saveRefresh).toHaveBeenCalledWith('fresh-refresh');
  expect(isolatedStore.save).toHaveBeenCalledWith('fresh-jwt');
  expect(isolatedSessionStore.getState().token).toBe('fresh-jwt');
  expect(isolatedSessionStore.getState().user?.id).toBe('u-1');
});

test('preserves server error code on ApiError for 409 inventory conflicts', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('valid-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 409,
    ok: false,
    text: async () => JSON.stringify({ code: 'VERSION_CONFLICT', message: 'Phiên bản dữ liệu đã cũ.' }),
  });

  await expect(api('/inventory/item-1', { method: 'PUT', body: '{}' })).rejects.toMatchObject({
    status: 409,
    code: 'VERSION_CONFLICT',
    message: 'Phiên bản dữ liệu đã cũ.',
  });
});

test('preserves structured OTP error details on ApiError for P3-02 handover verification', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('valid-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 400,
    ok: false,
    text: async () =>
      JSON.stringify({
        code: 'OTP_INVALID',
        message: 'Mã xác nhận không đúng. Còn 4/5 lần thử.',
        attemptsUsed: 1,
        maxAttempts: 5,
        remainingAttempts: 4,
        locked: false,
        expiresAt: '2026-11-28T01:10:00Z',
      }),
  });

  await expect(
    api('/transactions/tx-1/complete', { method: 'POST', body: JSON.stringify({ otp: '000000', version: 2 }) }),
  ).rejects.toMatchObject({
    status: 400,
    code: 'OTP_INVALID',
    message: 'Mã xác nhận không đúng. Còn 4/5 lần thử.',
    details: {
      attemptsUsed: 1,
      maxAttempts: 5,
      remainingAttempts: 4,
      locked: false,
      expiresAt: '2026-11-28T01:10:00Z',
    },
  });
});

test('refreshes once and retries a multipart upload with a fresh form body', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let access: string | null = 'expired';
  store.get.mockImplementation(async () => access);
  store.getRefresh.mockResolvedValue('refresh-ok');
  store.save.mockImplementation(async (value) => { access = value; });
  const expired = { status: 401, ok: false, headers: { get: () => 'Bearer' }, text: async () => '' };
  const refreshed = { status: 200, ok: true, json: async () => ({ token: 'fresh', refreshToken: 'refresh-new', user: null }) };
  fetchMock.mockResolvedValueOnce(expired).mockResolvedValueOnce(refreshed).mockResolvedValueOnce({ status: 204, ok: true });

  await upload('/profile/me/student-card', { uri: 'file://card.jpg', name: 'card.jpg', type: 'image/jpeg' });

  expect(fetchMock).toHaveBeenCalledTimes(3);
  const [firstUrl] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  expect(firstUrl).toContain('/auth/refresh');
  const [retryUrl, retryInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
  expect(retryUrl).toContain('/profile/me/student-card');
  expect((retryInit.headers as Record<string, string>).Authorization).toBe('Bearer fresh');
  expect(retryInit.body).toBeInstanceOf(FormData);
  expect(retryInit.headers).not.toHaveProperty('Content-Type');
});

test('keeps the mobile session when the upload refresh fails with 503', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue('expired');
  store.getRefresh.mockResolvedValue('refresh-original');
  fetchMock.mockResolvedValueOnce({ status: 401, ok: false, headers: { get: () => 'Bearer' }, text: async () => '' })
    .mockResolvedValueOnce({ status: 503, ok: false, text: async () => '' });

  await expect(upload('/profile/me/student-card', { uri: 'file://card.jpg', name: 'card.jpg', type: 'image/jpeg' }))
    .rejects.toMatchObject({ status: 503 });
  expect(store.clear).not.toHaveBeenCalled();
});

test('refreshes then retries a protected attachment download, clears the session on a real 401 and returns null on 404', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let access: string | null = 'expired';
  store.get.mockImplementation(async () => access);
  store.getRefresh.mockResolvedValue('refresh-ok');
  store.save.mockImplementation(async (value) => { access = value; });
  const expired = () => ({ status: 401, ok: false, headers: { get: () => 'Bearer' }, text: async () => '' });
  const refreshed = { status: 200, ok: true, json: async () => ({ token: 'fresh', refreshToken: 'refresh-new', user: null }) };
  const blob = { status: 200, ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new ArrayBuffer(4) };

  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(refreshed).mockResolvedValueOnce(blob);
  await expect(attachment('/profile/me/student-card')).resolves.toMatchObject({ type: 'image/png' });
  const retry = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
  expect((retry[1].headers as Record<string, string>).Authorization).toBe('Bearer fresh');

  fetchMock.mockResolvedValueOnce({ status: 404, ok: false, headers: { get: () => null } });
  await expect(attachment('/profile/me/student-card')).resolves.toBeNull();

  // Retry vẫn 401: phiên chết thật thì xóa token, không trả ảnh cũ.
  access = 'expired';
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(expired()).mockResolvedValueOnce(expired());
  await expect(attachment('/profile/me/student-card')).rejects.toMatchObject({ status: 401 });
  expect(store.clear).toHaveBeenCalled();
});

test('multipart helper produces WinterCG-compatible FormData parts accepted by Expo SDK 58 convertFormDataAsync for file://, content://, and data: URIs', async () => {
  const RNFormData = (
    jest.requireActual('react-native/Libraries/Network/FormData') as { default: new () => FormData }
  ).default;
  const { installFormDataPatch } = jest.requireActual('expo/build/winter/FormData') as {
    installFormDataPatch: (ctor: new () => FormData) => new () => FormData;
  };
  const { convertFormDataAsync } = jest.requireActual('expo/build/winter/fetch/convertFormData') as {
    convertFormDataAsync: (
      formData: FormData,
      boundary?: string,
    ) => Promise<{ body: Uint8Array; boundary: string }>;
  };

  class TestExpoFormData extends RNFormData {}
  const ExpoFormData = installFormDataPatch(TestExpoFormData);

  // 1. file:// URI read via fetch(uri).arrayBuffer() (Expo 58 OkHttpFileUrlInterceptor / iOS URLSession path)
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  fetchMock.mockResolvedValueOnce({
    ok: true,
    arrayBuffer: async () => jpegBytes.buffer,
  });

  const form = new ExpoFormData();
  await appendMultipartFile(form, 'files', {
    uri: 'file:///cache/ImagePicker/ktx_handover_lamp.jpg',
    name: 'ktx_handover_lamp.jpg',
    type: 'image/jpeg',
  });
  form.append('note', 'Đã bàn giao tại sảnh A');

  // Non-enumerable `bytes` keeps `{ uri, name, type }` clean for legacy RN getParts() while satisfying `'bytes' in entry`
  const entries = Array.from(form.entries());
  const filePart = entries[0]?.[1] as unknown as Record<string, unknown>;
  expect(Object.keys(filePart)).toEqual(['uri', 'name', 'type']);
  expect('bytes' in filePart).toBe(true);
  expect(typeof filePart.bytes).toBe('function');

  // Execute Expo SDK 58's actual WinterCG convertFormDataAsync — must NOT throw Unsupported FormDataPart implementation
  const boundary = '----ExpoFetchFormBoundaryTest123456';
  const converted = await convertFormDataAsync(form, boundary);
  const bodyText = Buffer.from(converted.body).toString('latin1');
  expect(converted.boundary).toBe(boundary);
  expect(bodyText).toContain('content-disposition: form-data; name="files"; filename="ktx_handover_lamp.jpg"');
  expect(bodyText).toContain('content-type: image/jpeg');
  expect(bodyText).toContain('content-disposition: form-data; name="note"');
  expect(Buffer.from(converted.body).includes(Buffer.from(jpegBytes))).toBe(true);

  // Calling bytes() a second time (e.g. on 401 refresh retry) reuses cached bytes cleanly
  const part = createWinterCGFilePart({
    uri: 'data:image/png;base64,iVBORw0KGgo=',
    name: 'proof.png',
    type: 'image/png',
  });
  const firstRead = await part.bytes();
  const secondRead = await part.bytes();
  expect(firstRead).toEqual(secondRead);
  expect(Array.from(firstRead.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

  // 2. content:// URI (Android 15 Photo Picker) reads via XMLHttpRequest blob + ContentResolver path without touching fetch()
  const contentBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
  const originalXhr = globalThis.XMLHttpRequest;
  const closeSpy = jest.fn();
  class MockXhr {
    responseType = '';
    response: unknown = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    open = jest.fn();
    send = jest.fn(() => {
      this.response = {
        size: contentBytes.byteLength,
        arrayBuffer: async () => contentBytes.buffer,
        close: closeSpy,
      };
      this.onload?.();
    });
  }
  globalThis.XMLHttpRequest = MockXhr as unknown as typeof XMLHttpRequest;
  try {
    fetchMock.mockClear();
    const readContent = await readLocalUriBytes('content://media/picker_get_content/0/123');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(Array.from(readContent)).toEqual([0x52, 0x49, 0x46, 0x46]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  } finally {
    globalThis.XMLHttpRequest = originalXhr;
  }
});

test('reportDelivered uses apiMultipart to build a fresh FormData instance when retrying after 401 token refresh', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let access: string | null = 'expired-jwt';
  store.get.mockImplementation(async () => access);
  store.getRefresh.mockResolvedValue('refresh-ok');
  store.save.mockImplementation(async (value) => { access = value; });

  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: new Headers({ 'WWW-Authenticate': 'Bearer error="invalid_token"' }),
      text: async () => JSON.stringify({ code: 'UNAUTHORIZED', message: 'Expired' }),
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      headers: new Headers(),
      json: async () => ({ token: 'fresh-jwt', refreshToken: 'refresh-new', user: activeUser }),
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      headers: new Headers(),
      json: async () => ({
        id: 'tx-retry',
        version: 2,
        serverNow: '2026-11-28T10:00:00Z',
        status: 'CHO_XAC_NHAN',
        viewerRole: 'SELLER',
        agreedPriceVnd: 120000,
        isFree: false,
        listing: { id: 'l-1', title: 'Đèn bàn', isCombo: false, isFree: false, status: 'GIU_CHO' },
        items: [],
        counterparty: { id: 'u-2', displayName: 'Trần B', reputationScore: 100 },
        actions: {
          canReportDelivered: false,
          canVerifyOtp: false,
          canReissueOtp: false,
          canRequestCancel: true,
          canRespondCancel: false,
          canViewHandoverPhoto: true,
        },
      }),
    });

  const detail = await reportDelivered('tx-retry', {
    photos: [{ uri: 'data:image/jpeg;base64,/9j/4AAQ', fileName: 'proof.jpg', mimeType: 'image/jpeg', fileSize: 1024 }],
    note: 'Đã giao',
    version: 1,
  });

  expect(detail.status).toBe('CHO_XAC_NHAN');
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const firstAttempt = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  const retryAttempt = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
  expect(firstAttempt[0]).toContain('/transactions/tx-retry/deliver');
  expect(retryAttempt[0]).toContain('/transactions/tx-retry/deliver');
  expect(firstAttempt[1].body).toBeInstanceOf(FormData);
  expect(retryAttempt[1].body).toBeInstanceOf(FormData);
  expect(retryAttempt[1].body).not.toBe(firstAttempt[1].body);
  expect((retryAttempt[1].headers as Record<string, string>).Authorization).toBe('Bearer fresh-jwt');
  expect(typeof apiMultipart).toBe('function');
});

test('leaves caller session intact on 403 COUNTERPARTY_RESTRICTED from chat endpoints', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  useSession.setState({ token: 'valid-jwt', user: activeUser, loading: false, restriction: null });
  store.get.mockResolvedValue('valid-jwt');
  fetchMock.mockResolvedValueOnce({
    status: 403,
    ok: false,
    text: async () =>
      JSON.stringify({
        code: 'COUNTERPARTY_RESTRICTED',
        message: 'Tài khoản của đối phương hiện đang bị khóa hoặc hạn chế giao dịch.',
      }),
  });

  await expect(
    api('/conversations/conv-1/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'Xin chào' }),
    }),
  ).rejects.toMatchObject({
    status: 403,
    code: 'COUNTERPARTY_RESTRICTED',
    message: 'Tài khoản của đối phương hiện đang bị khóa hoặc hạn chế giao dịch.',
  });
  expect(store.clear).not.toHaveBeenCalled();
  expect(useSession.getState().token).toBe('valid-jwt');
  expect(useSession.getState().user).toEqual(activeUser);
  expect(useSession.getState().restriction).toBeNull();
});

test('baseUrl strips trailing slashes so api() and apiUrl() never emit double slashes', async () => {
  process.env.EXPO_PUBLIC_API_URL = '  http://localhost:8082/api/v1///  ';
  store.get.mockResolvedValue('abc');
  fetchMock.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ ok: true }) });

  expect(apiUrl('/orders/order-1/dispute')).toBe('http://localhost:8082/api/v1/orders/order-1/dispute');
  await expect(api('/orders/order-1/dispute')).resolves.toEqual({ ok: true });
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:8082/api/v1/orders/order-1/dispute',
    expect.any(Object),
  );
});

test('apiMultipart supports async FormData builders, preserves ApiError.details, handles 204 and rebuilds on 401 refresh', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1///';
  let currentToken: string | null = 'expired-jwt';
  store.get.mockImplementation(async () => currentToken);
  store.getRefresh.mockResolvedValue('refresh-token-ok');
  store.save.mockImplementation(async (nextToken) => {
    currentToken = nextToken;
  });

  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: { get: (name: string) => (name.toLowerCase() === 'www-authenticate' ? 'Bearer' : null) },
      text: async () => '',
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        token: 'fresh-jwt',
        refreshToken: 'next-refresh-token',
        user: activeUser,
      }),
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => ({ orderId: 'order-dispute', version: 3 }),
    })
    .mockResolvedValueOnce({
      status: 413,
      ok: false,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          code: 'FILE_TOO_LARGE',
          message: 'Ảnh vượt quá giới hạn 5MB.',
          maxFileSizeBytes: 5242880,
        }),
    })
    .mockResolvedValueOnce({
      status: 204,
      ok: true,
      headers: { get: () => null },
    });

  const builtForms: FormData[] = [];
  const res = await apiMultipart<{ orderId: string; version: number }>(
    '/orders/order-dispute/dispute/evidence-requests/req-1/responses',
    async () => {
      const form = new FormData();
      form.append('note', 'Bổ sung ảnh giao dịch.');
      builtForms.push(form);
      return form;
    },
  );

  expect(res).toEqual({ orderId: 'order-dispute', version: 3 });
  expect(builtForms).toHaveLength(2);
  expect(builtForms[0]).not.toBe(builtForms[1]);
  expect((fetchMock.mock.calls[2][1] as RequestInit).headers).toMatchObject({
    Authorization: 'Bearer fresh-jwt',
  });

  await expect(apiMultipart('/orders/order-dispute/dispute/evidence-requests/req-1/responses', async () => new FormData())).rejects.toMatchObject({
    status: 413,
    code: 'FILE_TOO_LARGE',
    message: 'Ảnh vượt quá giới hạn 5MB.',
    details: { maxFileSizeBytes: 5242880 },
  });

  await expect(apiMultipart('/orders/order-dispute/dispute/evidence-requests/req-1/responses', async () => new FormData())).resolves.toBeUndefined();
});

test('converts raw ConnectException/network transport errors to Vietnamese message while keeping custom test errors', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  store.get.mockResolvedValue(null);
  fetchMock.mockRejectedValueOnce(
    new Error('fetch failed: java.net.ConnectException: Failed to connect to /172.16.3.46:8082'),
  );
  await expect(api('/listings')).rejects.toThrow(
    'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại.',
  );

  fetchMock.mockRejectedValueOnce(new TypeError('offline'));
  await expect(api('/listings')).rejects.toThrow('offline');
});

test('fetchAuthorizedMediaDataUri fetches private app media with Bearer token and caches data URI', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://192.168.137.1:8082/api/v1';
  store.get.mockResolvedValue('draft-owner-jwt');
  const bytes = Uint8Array.from([137, 80, 78, 71]);
  fetchMock.mockResolvedValueOnce({
    status: 200,
    ok: true,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'image/png' : null) },
    arrayBuffer: async () => bytes.buffer,
  });

  const mediaUrl = '/api/v1/media/11111111-2222-4333-8444-555555556666';
  const first = await fetchAuthorizedMediaDataUri(mediaUrl, 'draft-owner-jwt');
  const second = await fetchAuthorizedMediaDataUri(mediaUrl, 'draft-owner-jwt');

  expect(first).toMatch(/^data:image\/png;base64,/);
  expect(second).toBe(first);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe(
    'http://192.168.137.1:8082/api/v1/media/11111111-2222-4333-8444-555555556666',
  );
});

test('resolveReviewEvidenceUrl and buildReviewEvidenceImageSource attach Bearer auth only to same-origin canonical review evidence URLs (NFR-01)', () => {
  const evId = 'a8d451c2-9f4e-4b3a-8b11-62e78b9104df';
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dormtrading.vn/api/v1';

  expect(resolveReviewEvidenceUrl(`/api/v1/reviews/evidence/${evId}`)).toBe(
    `https://api.dormtrading.vn/api/v1/reviews/evidence/${evId}`,
  );
  expect(resolveReviewEvidenceUrl(`http://10.0.2.2:8082/api/v1/reviews/evidence/${evId}`)).toBe(
    `https://api.dormtrading.vn/api/v1/reviews/evidence/${evId}`,
  );

  expect(buildReviewEvidenceImageSource(`/api/v1/reviews/evidence/${evId}`, 'buyer-jwt')).toEqual({
    uri: `https://api.dormtrading.vn/api/v1/reviews/evidence/${evId}`,
    headers: { Authorization: 'Bearer buyer-jwt' },
  });
  expect(buildReviewEvidenceImageSource(`/api/v1/reviews/evidence/${evId}`, null)).toEqual({
    uri: `https://api.dormtrading.vn/api/v1/reviews/evidence/${evId}`,
  });

  // Must NEVER attach Bearer token to external host, downgraded protocol, wrong port, or path traversal
  expect(
    buildReviewEvidenceImageSource('https://evil.example.com/api/v1/reviews/evidence/' + evId, 'buyer-jwt'),
  ).toEqual({
    uri: 'https://evil.example.com/api/v1/reviews/evidence/' + evId,
  });
  expect(
    buildReviewEvidenceImageSource(`http://api.dormtrading.vn/api/v1/reviews/evidence/${evId}`, 'buyer-jwt'),
  ).toEqual({
    uri: `http://api.dormtrading.vn/api/v1/reviews/evidence/${evId}`,
  });
  expect(
    buildReviewEvidenceImageSource(`https://api.dormtrading.vn:9443/api/v1/reviews/evidence/${evId}`, 'buyer-jwt'),
  ).toEqual({
    uri: `https://api.dormtrading.vn:9443/api/v1/reviews/evidence/${evId}`,
  });
  expect(
    buildReviewEvidenceImageSource('/api/v1/reviews/evidence/../../admin/secret', 'buyer-jwt'),
  ).toEqual({
    uri: '/api/v1/reviews/evidence/../../admin/secret',
  });
});

test('retries scoped complaint evidence with a refreshed locked session without clearing the restriction', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dormtrading.vn/api/v1';
  let token = 'expired-locked-access';
  const lockedUser = { ...activeUser, roles: [], accountStatus: 'BI_KHOA' };
  useSession.setState({ token, user: lockedUser });
  store.get.mockImplementation(async () => token);
  store.getRefresh.mockResolvedValue('valid-refresh');
  store.save.mockImplementation(async (value) => { token = value; });

  const reviewId = '33333333-3333-4333-8333-333333333333';
  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: { get: () => 'Bearer error="invalid_token"' },
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ token: 'fresh-locked-access', refreshToken: 'rotated', user: lockedUser }),
    })
    .mockResolvedValueOnce({
      status: 201,
      ok: true,
      json: async () => ({ items: [{ id: 'approved-evidence', originalFilename: 'proof.jpg' }] }),
    });

  await expect(uploadComplaintEvidenceImages(reviewId, [
    { uri: 'file:///proof.jpg', fileName: 'proof.jpg', mimeType: 'image/jpeg', fileSize: 1024 },
  ])).resolves.toEqual([expect.objectContaining({ id: 'approved-evidence' })]);

  const [retryUrl, retry] = fetchMock.mock.calls[2] as [string, RequestInit];
  expect(retryUrl).toBe('https://api.dormtrading.vn/api/v1/review-complaints/evidence');
  expect(retry.headers).toEqual({ Authorization: 'Bearer fresh-locked-access' });
  const body = retry.body as FormData & { getParts?: () => Array<{ fieldName: string; string?: string }> };
  const scopedReviewId = body.getParts
    ? body.getParts().find((part) => part.fieldName === 'reviewId')?.string
    : body.get('reviewId');
  expect(scopedReviewId).toBe(reviewId);
  expect(useSession.getState().restriction?.accountStatus).toBe('BI_KHOA');
  expect(useSession.getState().user?.roles).toEqual([]);
  expect(store.clear).not.toHaveBeenCalled();
});

test('apiMultipart and uploadReviewEvidence build a fresh FormData instance on 401 Bearer refresh retry and succeed', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dormtrading.vn/api/v1';
  let access: string | null = 'expired-access';
  store.get.mockImplementation(async () => access);
  store.getRefresh.mockResolvedValue('valid-refresh');
  store.save.mockImplementation(async (value) => {
    access = value;
  });

  const evId = '33333333-3333-4333-8333-333333333333';
  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: { get: (name: string) => (name.toLowerCase() === 'www-authenticate' ? 'Bearer error="invalid_token"' : null) },
      text: async () => '',
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        token: 'refreshed-access',
        refreshToken: 'next-refresh',
        user: activeUser,
      }),
    })
    .mockResolvedValueOnce({
      status: 201,
      ok: true,
      json: async () => ({
        items: [
          {
            id: evId,
            url: `/api/v1/reviews/evidence/${evId}`,
            contentType: 'image/jpeg',
            sizeBytes: 4096,
            originalFilename: 'proof.jpg',
            createdAt: '2026-11-28T10:00:00Z',
          },
        ],
      }),
    });

  const uploaded = await uploadReviewEvidence('order-401-retry', [
    {
      uri: 'file:///proof.jpg',
      fileName: 'proof.jpg',
      mimeType: 'image/jpeg',
      fileSize: 4096,
    },
  ]);

  expect(uploaded).toHaveLength(1);
  expect(uploaded[0].id).toBe(evId);
  expect(fetchMock).toHaveBeenCalledTimes(3);

  const [firstUrl, firstInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  const [refreshUrl] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  const [retryUrl, retryInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];

  expect(firstUrl).toBe('https://api.dormtrading.vn/api/v1/orders/order-401-retry/review/evidence');
  expect(refreshUrl).toContain('/auth/refresh');
  expect(retryUrl).toBe('https://api.dormtrading.vn/api/v1/orders/order-401-retry/review/evidence');
  expect(firstInit.body).toBeInstanceOf(FormData);
  expect(retryInit.body).toBeInstanceOf(FormData);
  // Critical: retry MUST use a freshly constructed FormData instance, never reusing the consumed one!
  expect(retryInit.body).not.toBe(firstInit.body);
  expect((retryInit.headers as Record<string, string>).Authorization).toBe('Bearer refreshed-access');
  expect((retryInit.headers as Record<string, string>)['Content-Type']).toBeUndefined();

  // Also verify appendMultipartFile supports File/Blob & data URI cleanly without throwing
  const webForm = new FormData();
  const blob = new Blob(['abc'], { type: 'image/png' });
  await appendMultipartFile(webForm, 'files', {
    uri: 'blob:http://localhost/1',
    name: 'web.png',
    type: 'image/png',
    file: blob,
  });
  await appendMultipartFile(webForm, 'files', {
    uri: 'data:image/png;base64,iVBORw0KGgo=',
    name: 'data.png',
    type: 'image/png',
  });
  expect(webForm).toBeInstanceOf(FormData);

  // Verify apiMultipart strips manual Content-Type headers (case-insensitively) while preserving custom headers
  fetchMock.mockResolvedValueOnce({
    status: 200,
    ok: true,
    json: async () => ({ ok: true }),
  });
  await expect(
    apiMultipart('/orders/o-1/review/evidence', () => new FormData(), {
      headers: {
        'CONTENT-TYPE': 'application/json',
        'X-Client-Trace': 'trace-p3-04',
      },
    }),
  ).resolves.toEqual({ ok: true });
  const [, cleanInit] = fetchMock.mock.calls[3] as unknown as [string, RequestInit];
  const cleanHeaders = cleanInit.headers as Record<string, string>;
  expect(cleanHeaders['Content-Type']).toBeUndefined();
  expect(cleanHeaders['CONTENT-TYPE']).toBeUndefined();
  expect(cleanHeaders['X-Client-Trace']).toBe('trace-p3-04');
});

test('uploadReviewEvidence awaits async appendMultipartFile sequentially so FormData is populated before fetch (including 401 retry)', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dormtrading.vn/api/v1';
  let access: string | null = 'expired-access';
  store.get.mockImplementation(async () => access);
  store.getRefresh.mockResolvedValue('valid-refresh');
  store.save.mockImplementation(async (value) => {
    access = value;
  });

  const appendOrder: string[] = [];
  const realAppend = multipart.appendMultipartFile;
  const appendSpy = jest
    .spyOn(multipart, 'appendMultipartFile')
    .mockImplementation(async (formData, fieldName, input) => {
      // Simulate async Expo Web blob:/file: read before formData.append()
      await new Promise((resolve) => setTimeout(resolve, 10));
      appendOrder.push(input.name);
      await realAppend(formData, fieldName, input);
    });

  const evId1 = '44444444-4444-4444-8444-444444444441';
  const evId2 = '44444444-4444-4444-8444-444444444442';
  const countFormParts = (body: unknown): number => {
    const fd = body as FormData & { getParts?: () => unknown[]; getAll?: (name: string) => unknown[] };
    if (typeof fd.getParts === 'function') return fd.getParts().length;
    if (typeof fd.getAll === 'function') return fd.getAll('files').length;
    return Array.from(fd.entries()).length;
  };

  fetchMock
    .mockResolvedValueOnce({
      status: 401,
      ok: false,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'www-authenticate' ? 'Bearer error="invalid_token"' : null,
      },
      text: async () => '',
    })
    .mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        token: 'fresh-access',
        refreshToken: 'next-refresh',
        user: activeUser,
      }),
    })
    .mockResolvedValueOnce({
      status: 201,
      ok: true,
      json: async () => ({
        items: [
          {
            id: evId1,
            url: `/api/v1/reviews/evidence/${evId1}`,
            contentType: 'image/jpeg',
            sizeBytes: 2048,
            originalFilename: 'ev-1.jpg',
            createdAt: '2026-11-28T10:00:00Z',
          },
          {
            id: evId2,
            url: `/api/v1/reviews/evidence/${evId2}`,
            contentType: 'image/png',
            sizeBytes: 4096,
            originalFilename: 'ev-2.png',
            createdAt: '2026-11-28T10:00:01Z',
          },
        ],
      }),
    });

  try {
    const uploaded = await uploadReviewEvidence('order-async-multipart', [
      {
        uri: 'data:image/jpeg;base64,/9j/4AAQ',
        fileName: 'ev-1.jpg',
        mimeType: 'image/jpeg',
        fileSize: 2048,
      },
      {
        uri: 'data:image/png;base64,iVBORw0KGgo=',
        fileName: 'ev-2.png',
        mimeType: 'image/png',
        fileSize: 4096,
      },
    ]);

    expect(uploaded.map((item) => item.id)).toEqual([evId1, evId2]);
    // Both files awaited sequentially on attempt 1 AND rebuilt sequentially on 401 retry
    expect(appendOrder).toEqual(['ev-1.jpg', 'ev-2.png', 'ev-1.jpg', 'ev-2.png']);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [, firstInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [, retryInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect(countFormParts(firstInit.body)).toBe(2);
    expect(countFormParts(retryInit.body)).toBe(2);
    expect(retryInit.body).not.toBe(firstInit.body);
  } finally {
    appendSpy.mockRestore();
  }
});


test('report evidence sends native image bytes again in a fresh multipart body after token refresh', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  let access = 'expired';
  store.get.mockImplementation(async () => access);
  store.save.mockImplementation(async (token) => { access = token; });
  store.getRefresh.mockResolvedValue('refresh');
  fetchMock.mockResolvedValueOnce({ status: 401, ok: false,
    headers: new Headers({ 'WWW-Authenticate': 'Bearer error="invalid_token"' }) });
  fetchMock.mockResolvedValueOnce({ status: 200, ok: true, headers: new Headers(),
    json: async () => ({ token: 'new-jwt', refreshToken: 'next', user: activeUser }) });
  fetchMock.mockResolvedValueOnce({ status: 201, ok: true, headers: new Headers(),
    json: async () => ({ items: [{ id: 'ev-1', contentType: 'image/png', sizeBytes: 4 }] }) });

  const RNFormData = (
    jest.requireActual('react-native/Libraries/Network/FormData') as { default: new () => FormData }
  ).default;
  const { installFormDataPatch } = jest.requireActual('expo/build/winter/FormData') as {
    installFormDataPatch: (ctor: new () => FormData) => new () => FormData;
  };
  const { convertFormDataAsync } = jest.requireActual('expo/build/winter/fetch/convertFormData') as {
    convertFormDataAsync: (form: FormData) => Promise<{ body: Uint8Array }>;
  };
  class TestExpoFormData extends RNFormData {}
  const original = globalThis.FormData;
  globalThis.FormData = installFormDataPatch(TestExpoFormData) as typeof FormData;
  try {
    const uploaded = await uploadReportEvidenceImages([
      { uri: 'data:image/png;base64,iVBORw==', fileName: 'proof.png', mimeType: 'image/png', fileSize: 4 },
    ]);
    expect(uploaded[0].id).toBe('ev-1');
    const multipartCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/reports/evidence'));
    expect(multipartCalls).toHaveLength(2);
    const bodies = multipartCalls.map(([, init]) => {
      const requestInit = init as RequestInit;
      return requestInit.body as FormData;
    });
    expect(bodies[0]).not.toBe(bodies[1]);
    for (const form of bodies) {
      const { body } = await convertFormDataAsync(form);
      expect(Buffer.from(body).indexOf(Buffer.from([137, 80, 78, 71]))).toBeGreaterThan(0);
      expect(Buffer.from(body).toString()).toContain('name="files"; filename="proof.png"');
    }
  } finally {
    globalThis.FormData = original;
  }
});


test('report evidence sends an Expo Web blob URI as a PNG file part', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
  const platform = Platform.OS;
  Platform.OS = 'web';
  try {
    const expected = Uint8Array.of(137, 80, 78, 71);
    fetchMock.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => expected.buffer });
    fetchMock.mockResolvedValueOnce({ status: 201, ok: true, headers: new Headers(),
      json: async () => ({ items: [{ id: 'web-evidence', contentType: 'image/png', sizeBytes: 4 }] }) });
    await expect(uploadReportEvidenceImages([
      { uri: 'blob:http://localhost/photo', fileName: 'web.png', mimeType: 'image/png', fileSize: 4 },
    ])).resolves.toMatchObject([{ id: 'web-evidence' }]);
    const options = fetchMock.mock.calls[1][1] as RequestInit;
    const form = options.body as FormData;
    const uploaded = form.get('files') as File;
    expect(uploaded.name).toBe('web.png');
    expect(uploaded.type).toBe('image/png');
    expect(new Uint8Array(await uploaded.arrayBuffer())).toEqual(expected);
  } finally {
    Platform.OS = platform;
  }
});
