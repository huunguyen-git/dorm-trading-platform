import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { useSessionStore } from '../auth/sessionStore';
import { generateAiListingDraft, isAbortError } from './api';

const MEDIA_1 = '/api/v1/media/11111111-1111-4111-8111-111111111111';

describe('AI listing draft API client timeout & abort handling', () => {
  const originalFetch = global.fetch;
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';
    useSessionStore.setState({ token: 'valid-jwt', user: null });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    jest.restoreAllMocks();
  });

  test('aborts request when timeoutMs elapses and throws Vietnamese timeout error', async () => {
    let observedSignal: AbortSignal | undefined;
    global.fetch = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          },
          { once: true },
        );
      });
    }) as typeof fetch;

    await expect(
      generateAiListingDraft({ mediaUrls: [MEDIA_1] }, { timeoutMs: 25 }),
    ).rejects.toThrow(
      'Phân tích ảnh mất quá nhiều thời gian. Vui lòng thử lại hoặc nhập thông tin thủ công.',
    );
    expect(observedSignal?.aborted).toBe(true);
  });

  test('propagates caller AbortSignal cancellation as AbortError without timeout message', async () => {
    const callerController = new AbortController();
    let resolveFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      resolveFetchStarted = resolve;
    });

    global.fetch = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      resolveFetchStarted();
      return new Promise<Response>((_resolve, reject) => {
        const abortNow = () => {
          const abortErr = new Error('Aborted by caller');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        if (init?.signal?.aborted) {
          abortNow();
          return;
        }
        init?.signal?.addEventListener('abort', abortNow, { once: true });
      });
    }) as typeof fetch;

    const pending = generateAiListingDraft(
      { mediaUrls: [MEDIA_1] },
      { signal: callerController.signal, timeoutMs: 5000 },
    );
    await fetchStarted;
    callerController.abort();

    let caught: unknown;
    try {
      await pending;
    } catch (err) {
      caught = err;
    }
    expect(isAbortError(caught)).toBe(true);
  });
});
