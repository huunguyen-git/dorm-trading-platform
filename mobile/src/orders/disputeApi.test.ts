import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { Platform } from 'react-native';
import { tokenStore } from '../auth/tokenStore';
import { useSession, type User } from '../auth/session';
import { submitDisputeEvidenceResponse } from './disputeApi';

jest.mock('../auth/tokenStore', () => ({
  tokenStore: {
    save: jest.fn(),
    get: jest.fn(),
    clear: jest.fn(),
    getRefresh: jest.fn(),
    saveRefresh: jest.fn(),
  },
}));

const store = tokenStore as jest.Mocked<typeof tokenStore>;
const fetchMock = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const originalPlatformOS = Platform.OS;

const activeUser: User = {
  id: 'buyer-1',
  name: 'Nguyễn Minh Quân',
  email: 'quan@uit.edu.vn',
  studentId: '22520001',
  role: 'member',
  roles: ['MEMBER'],
  emailVerified: true,
  profileApproved: true,
  accountStatus: 'HOAT_DONG',
};

function makeServerDisputePayload(overrides: Record<string, unknown> = {}) {
  return {
    orderId: 'order-1',
    status: 'CHO_XU_LY',
    version: 4,
    viewerRole: 'BUYER',
    escalationReason: 'OVERDUE_24H',
    escalatedAt: '2026-11-26T10:05:00Z',
    responseDeadlineAt: '2026-12-01T10:05:00Z',
    reviewDeadlineAt: null,
    decision: null,
    evidenceRequests: [],
    timeline: [],
    ...overrides,
  };
}

describe('P3-03 disputeApi real client.ts apiMultipart + appendMultipartFile integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    store.get.mockResolvedValue('valid-jwt');
    store.getRefresh.mockResolvedValue(null);
    store.save.mockResolvedValue(undefined);
    store.saveRefresh.mockResolvedValue(undefined);
    store.clear.mockResolvedValue(undefined);
    useSession.setState({
      token: 'valid-jwt',
      user: activeUser,
      loading: false,
      restriction: null,
      restrictionDismissed: false,
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8082/api/v1/';
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    jest.restoreAllMocks();
  });

  test('submitDisputeEvidenceResponse appends WinterCG file parts via unified apiMultipart and rebuilds FormData on 401 refresh', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });

    let token: string | null = 'expired-jwt';
    store.get.mockImplementation(async () => token);
    store.getRefresh.mockResolvedValue('refresh-tok');
    store.save.mockImplementation(async (next) => {
      token = next;
    });

    fetchMock
      .mockResolvedValueOnce({
        status: 401,
        ok: false,
        headers: { get: (name: string) => (name.toLowerCase() === 'www-authenticate' ? 'Bearer error="invalid_token"' : null) },
        text: async () => JSON.stringify({ code: 'UNAUTHORIZED', message: 'Expired' }),
      })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        json: async () => ({
          token: 'refreshed-jwt',
          refreshToken: 'refresh-tok-2',
          user: activeUser,
        }),
      })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        headers: { get: () => null },
        json: async () => makeServerDisputePayload(),
      });

    const appendSpy = jest.spyOn(FormData.prototype, 'append');

    const result = await submitDisputeEvidenceResponse(
      'order-1',
      'req-1',
      'Đã chụp ảnh vết nứt tại cổng KTX Khu A.',
      [
        {
          uri: 'content://media/external/images/media/99',
          fileName: 'ban-giao.jpg',
          mimeType: 'image/jpeg',
          fileSize: 150000,
        },
      ],
    );

    expect(result.orderId).toBe('order-1');
    expect(result.version).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [firstUrl, firstInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [refreshUrl] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    const [retryUrl, retryInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];

    expect(firstUrl).toBe(
      'http://10.0.2.2:8082/api/v1/orders/order-1/dispute/evidence-requests/req-1/responses',
    );
    expect(refreshUrl).toBe('http://10.0.2.2:8082/api/v1/auth/refresh');
    expect(retryUrl).toBe(firstUrl);
    expect((firstInit.headers as Record<string, string>).Authorization).toBe('Bearer expired-jwt');
    expect((retryInit.headers as Record<string, string>).Authorization).toBe('Bearer refreshed-jwt');
    expect(firstInit.body).toBeInstanceOf(FormData);
    expect(retryInit.body).toBeInstanceOf(FormData);
    expect(firstInit.body).not.toBe(retryInit.body);

    const fileAppends = appendSpy.mock.calls.filter((call) => call[0] === 'files');
    expect(fileAppends).toHaveLength(2);
    expect(fileAppends[0][1]).toEqual({
      uri: 'content://media/external/images/media/99',
      name: 'ban-giao.jpg',
      type: 'image/jpeg',
    });
    expect(typeof (fileAppends[0][1] as { bytes?: unknown }).bytes).toBe('function');
  });

  test('submitDisputeEvidenceResponse sends note-only multipart via unified apiMultipart on web without Content-Type header', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    fetchMock.mockResolvedValueOnce({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => makeServerDisputePayload({ version: 5 }),
    });

    const result = await submitDisputeEvidenceResponse(
      'order-1',
      'req-1',
      'Giải trình không đính kèm ảnh.',
      [],
    );

    expect(result.version).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe(
      'http://10.0.2.2:8082/api/v1/orders/order-1/dispute/evidence-requests/req-1/responses',
    );
    expect(calledInit.method).toBe('POST');
    expect(calledInit.body).toBeInstanceOf(FormData);
    expect((calledInit.headers as Record<string, string>).Authorization).toBe('Bearer valid-jwt');
    expect((calledInit.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });
});
