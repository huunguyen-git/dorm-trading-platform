import { useEffect, useRef, useState } from 'react';
import { Image, View, type ImageProps } from 'react-native';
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

type AuthFetchStatus = 'loading' | 'ready' | 'failed';

/**
 * Hiển thị ảnh tin đăng/đồ vật: dùng URL trực tiếp cho ảnh công khai và tải data URI có
 * Authorization qua `fetchAuthorizedMediaDataUri` cho ảnh bản nháp/kho trên Android Expo Go.
 * Không render `<Image>` trùng khi đang tải và luôn gọi `onError` khi tải ảnh nội bộ thất bại
 * để giữ nguyên luồng "Không tải được ảnh · Thử lại" (F-02 / F-22).
 */
export function MediaImage({
  uri,
  authToken,
  onError,
  style,
  testID,
  accessibilityLabel,
  ...rest
}: MediaImageProps) {
  const needsAuthFetch = Boolean(authToken && isAppMediaUrl(resolveMediaUrl(uri)));
  const hasErrorHandler = typeof onError === 'function';
  const [dataUri, setDataUri] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthFetchStatus>(needsAuthFetch ? 'loading' : 'ready');
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let active = true;
    setDataUri(null);
    if (!needsAuthFetch) {
      setStatus('ready');
      return () => {
        active = false;
      };
    }

    setStatus('loading');
    void fetchAuthorizedMediaDataUri(uri, authToken)
      .then((resolved) => {
        if (!active) return;
        if (resolved) {
          setDataUri(resolved);
          setStatus('ready');
        } else {
          setStatus('failed');
          onErrorRef.current?.({
            nativeEvent: { error: 'Failed to load authorized media' },
          } as never);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setStatus('failed');
        onErrorRef.current?.({
          nativeEvent: {
            error: err instanceof Error ? err.message : 'Failed to load authorized media',
          },
        } as never);
      });

    return () => {
      active = false;
    };
  }, [uri, authToken, needsAuthFetch]);

  if (needsAuthFetch) {
    if (status === 'ready' && dataUri) {
      return (
        <Image
          {...rest}
          style={style}
          testID={testID}
          accessibilityLabel={accessibilityLabel}
          source={{ uri: dataUri }}
          onError={onError}
        />
      );
    }
    if (hasErrorHandler) {
      return <View style={style} testID={testID} accessibilityLabel={accessibilityLabel} />;
    }
  }

  return (
    <Image
      {...rest}
      style={style}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      source={buildMediaImageSource(uri, authToken)}
      onError={onError}
    />
  );
}
