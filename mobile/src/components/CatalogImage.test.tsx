import React from 'react';
import { ActivityIndicator, Image } from 'react-native';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, render, waitFor } from '@testing-library/react-native';
import * as apiClient from '../api/client';
import { useSession, type User } from '../auth/session';
import CatalogImage, { clearCatalogImageCache } from './CatalogImage';

jest.mock('../api/client', () => {
  const actual = jest.requireActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    attachment: jest.fn(),
  };
});

const mockedAttachment = jest.mocked(apiClient.attachment);

const MEDIA_ID_1 = '11111111-2222-3333-4444-555555555555';
const MEDIA_ID_2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SAMPLE_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;

function makeUser(id: string): User {
  return {
    id,
    name: 'Sinh viên Test',
    email: `${id}@gm.uit.edu.vn`,
    studentId: '22520001',
    role: 'member',
    roles: ['MEMBER'],
    emailVerified: true,
    profileApproved: true,
    accountStatus: 'HOAT_DONG',
    avatarUrl: null,
  };
}

const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.dorm.test/api/v1';
  jest.clearAllMocks();
  clearCatalogImageCache();
  useSession.setState({
    token: 'jwt-user-1',
    user: makeUser('user-1'),
    loading: false,
    restriction: null,
    restrictionDismissed: false,
  });
});

afterEach(() => {
  clearCatalogImageCache();
  process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
});

describe('CatalogImage caching and authenticated media loading', () => {
  test('renders direct URI without calling attachment when authenticated=false', () => {
    const { UNSAFE_getByType } = render(
      <CatalogImage
        url={`/api/v1/media/${MEDIA_ID_1}`}
        authenticated={false}
        style={{ width: 80, height: 80 }}
      />,
    );

    expect(mockedAttachment).not.toHaveBeenCalled();
    const img = UNSAFE_getByType(Image);
    expect(img.props.source).toEqual({
      uri: `https://api.dorm.test/api/v1/media/${MEDIA_ID_1}`,
    });
  });

  test('fetches protected media once, renders base64 data URI, and serves subsequent mounts from memory cache', async () => {
    mockedAttachment.mockResolvedValueOnce({
      type: 'image/jpeg',
      bytes: SAMPLE_JPEG_BYTES,
    });

    const first = render(
      <CatalogImage
        url={`/api/v1/media/${MEDIA_ID_1}`}
        showLoadingIndicator
        style={{ width: 80, height: 80 }}
      />,
    );

    expect(first.UNSAFE_getByType(ActivityIndicator)).toBeTruthy();

    await waitFor(() => {
      const img = first.UNSAFE_getByType(Image);
      expect(img.props.source.uri).toMatch(/^data:image\/jpeg;base64,/);
    });
    expect(mockedAttachment).toHaveBeenCalledTimes(1);
    expect(mockedAttachment).toHaveBeenCalledWith(`/media/${MEDIA_ID_1}`, expect.any(Object));

    first.unmount();

    // Remounting in a scrolled FlatList hits in-memory cache immediately with zero extra fetch
    const second = render(
      <CatalogImage
        url={`/api/v1/media/${MEDIA_ID_1}`}
        showLoadingIndicator
        style={{ width: 80, height: 80 }}
      />,
    );

    const cachedImg = second.UNSAFE_getByType(Image);
    expect(cachedImg.props.source.uri).toMatch(/^data:image\/jpeg;base64,/);
    expect(mockedAttachment).toHaveBeenCalledTimes(1);
  });

  test('deduplicates concurrent in-flight fetches for the same protected media URL', async () => {
    let resolveFetch: ((val: { type: string; bytes: ArrayBuffer } | null) => void) | null = null;
    mockedAttachment.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const view = render(
      <>
        <CatalogImage url={`/api/v1/media/${MEDIA_ID_2}`} style={{ width: 48, height: 48 }} />
        <CatalogImage url={`/api/v1/media/${MEDIA_ID_2}`} style={{ width: 48, height: 48 }} />
      </>,
    );

    expect(mockedAttachment).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch?.({ type: 'image/png', bytes: SAMPLE_JPEG_BYTES });
    });

    await waitFor(() => {
      const imgs = view.UNSAFE_getAllByType(Image);
      expect(imgs).toHaveLength(2);
      expect(imgs[0].props.source.uri).toMatch(/^data:image\/png;base64,/);
      expect(imgs[1].props.source.uri).toMatch(/^data:image\/png;base64,/);
    });
    expect(mockedAttachment).toHaveBeenCalledTimes(1);
  });

  test('clears cached images when session auth changes to another user', async () => {
    mockedAttachment.mockResolvedValue({
      type: 'image/jpeg',
      bytes: SAMPLE_JPEG_BYTES,
    });

    const first = render(
      <CatalogImage url={`/api/v1/media/${MEDIA_ID_1}`} style={{ width: 64, height: 64 }} />,
    );
    await waitFor(() => {
      expect(first.UNSAFE_getByType(Image)).toBeTruthy();
    });
    expect(mockedAttachment).toHaveBeenCalledTimes(1);
    first.unmount();

    // Switch authenticated user -> cache must be evicted
    act(() => {
      useSession.setState({
        token: 'jwt-user-2',
        user: makeUser('user-2'),
      });
    });

    const second = render(
      <CatalogImage url={`/api/v1/media/${MEDIA_ID_1}`} style={{ width: 64, height: 64 }} />,
    );
    await waitFor(() => {
      expect(second.UNSAFE_getByType(Image)).toBeTruthy();
    });
    expect(mockedAttachment).toHaveBeenCalledTimes(2);
  });

  test('renders fallback placeholder on 404 without caching failure', async () => {
    mockedAttachment.mockResolvedValueOnce(null);

    const first = render(
      <CatalogImage url={`/api/v1/media/${MEDIA_ID_1}`} style={{ width: 64, height: 64 }} />,
    );

    await waitFor(() => {
      expect(first.getByLabelText('Không tải được ảnh')).toBeTruthy();
    });
    first.unmount();

    // Next attempt retries instead of sticking to cached failure
    mockedAttachment.mockResolvedValueOnce({
      type: 'image/webp',
      bytes: SAMPLE_JPEG_BYTES,
    });
    const second = render(
      <CatalogImage url={`/api/v1/media/${MEDIA_ID_1}`} style={{ width: 64, height: 64 }} />,
    );
    await waitFor(() => {
      expect(second.UNSAFE_getByType(Image).props.source.uri).toMatch(/^data:image\/webp;base64,/);
    });
    expect(mockedAttachment).toHaveBeenCalledTimes(2);
  });
});
