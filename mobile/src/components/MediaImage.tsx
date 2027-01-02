import { useEffect, useState } from 'react';
import { Image, type ImageProps } from 'react-native';
import {
  buildMediaImageSource,
  fetchAuthorizedMediaDataUri,
  isAppMediaUrl,
  resolveMediaUrl,
} from '../api/client';

export interface MediaImageProps extends Omit<ImageProps, 'source'> {
  uri: string;
  authToken?: string | null;
}

/**
 * Hiển thị ảnh tin đăng/đồ vật: dùng URL trực tiếp cho ảnh công khai và tải data URI có
 * Authorization qua `fetchAuthorizedMediaDataUri` cho ảnh bản nháp/kho trên Android Expo Go.
 */
export function MediaImage({ uri, authToken, onError, ...rest }: MediaImageProps) {
  const needsAuthFetch = Boolean(authToken && isAppMediaUrl(resolveMediaUrl(uri)));
  const [dataUri, setDataUri] = useState<string | null>(null);
  const [authFetchSettled, setAuthFetchSettled] = useState(!needsAuthFetch);

  useEffect(() => {
    let active = true;
    setDataUri(null);
    setAuthFetchSettled(!needsAuthFetch);
    if (!needsAuthFetch) {
      return () => {
        active = false;
      };
    }

    void fetchAuthorizedMediaDataUri(uri, authToken)
      .then((resolved) => {
        if (active) {
          if (resolved) {
            setDataUri(resolved);
          }
          setAuthFetchSettled(true);
        }
      })
      .catch(() => {
        /* Giữ fallback source để không làm vỡ UI nếu tải nền lỗi hoặc trong test */
        if (active) {
          setAuthFetchSettled(true);
        }
      });

    return () => {
      active = false;
    };
  }, [uri, authToken, needsAuthFetch]);

  const source = dataUri ? { uri: dataUri } : buildMediaImageSource(uri, authToken);
  return <Image {...rest} source={source} onError={authFetchSettled ? onError : undefined} />;
}
