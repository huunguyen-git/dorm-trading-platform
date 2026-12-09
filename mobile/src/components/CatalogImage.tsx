import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, View, type ImageProps, type ViewStyle } from 'react-native';
import { attachment, resolveMediaUrl } from '../api/client';
import { useSession } from '../auth/session';
import { semantic } from '../theme';
import { Icon } from './ui/Icon';

const MEDIA_PATH = /^\/media\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_CACHE_ENTRIES = 80;

interface InFlightEntry {
  controller: AbortController;
  consumers: number;
  promise: Promise<string | null>;
}

const dataUriCache = new Map<string, string>();
const inFlightRequests = new Map<string, InFlightEntry>();

export function clearCatalogImageCache(): void {
  for (const entry of inFlightRequests.values()) {
    entry.controller.abort();
  }
  inFlightRequests.clear();
  dataUriCache.clear();
}

if (typeof useSession?.subscribe === 'function') {
  useSession.subscribe((state, prev) => {
    if (state.token !== prev.token || state.user?.id !== prev.user?.id) {
      clearCatalogImageCache();
    }
  });
}

function getApiRoot(): string {
  const base = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') ?? '';
  if (!base) return '';
  return base.endsWith('/api/v1') ? base : `${base}/api/v1`;
}

function protectedMediaPath(uri: string, apiRoot: string): string | null {
  if (!apiRoot) return null;
  if (!uri.startsWith(`${apiRoot}/`)) return null;
  const path = uri.slice(apiRoot.length).split('?')[0];
  return MEDIA_PATH.test(path) ? path : null;
}

function buildCacheKey(apiRoot: string, userId: string, path: string): string {
  return `${apiRoot}|${userId}|${path}`;
}

function readCache(key: string): string | null {
  const hit = dataUriCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  dataUriCache.delete(key);
  dataUriCache.set(key, hit);
  return hit;
}

function writeCache(key: string, value: string): void {
  if (dataUriCache.has(key)) {
    dataUriCache.delete(key);
  }
  dataUriCache.set(key, value);
  if (dataUriCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = dataUriCache.keys().next().value;
    if (oldestKey !== undefined) {
      dataUriCache.delete(oldestKey);
    }
  }
}

function imageDataUri(type: string, bytes: ArrayBuffer): string | null {
  const mime = type.split(';')[0].trim().toLowerCase();
  if (!IMAGE_TYPES.has(mime)) return null;
  const data = new Uint8Array(bytes);
  let binary = '';
  for (let index = 0; index < data.length; index += 8192) {
    binary += String.fromCharCode(...data.subarray(index, index + 8192));
  }
  return `data:${mime};base64,${globalThis.btoa(binary)}`;
}

function subscribeProtectedImage(
  cacheKey: string,
  path: string,
  onResolved: (dataUri: string | null) => void,
  onError: () => void,
): () => void {
  let entry = inFlightRequests.get(cacheKey);
  if (entry) {
    entry.consumers += 1;
  } else {
    const controller = new AbortController();
    const promise = attachment(path, controller.signal)
      .then((file) => {
        if (controller.signal.aborted) return null;
        const dataUri = file ? imageDataUri(file.type, file.bytes) : null;
        if (dataUri) {
          writeCache(cacheKey, dataUri);
        }
        return dataUri;
      })
      .finally(() => {
        if (inFlightRequests.get(cacheKey) === entry) {
          inFlightRequests.delete(cacheKey);
        }
      });
    entry = { controller, consumers: 1, promise };
    inFlightRequests.set(cacheKey, entry);
  }

  let cancelled = false;
  void entry.promise
    .then((dataUri) => {
      if (cancelled) return;
      onResolved(dataUri);
    })
    .catch(() => {
      if (cancelled) return;
      onError();
    });

  return () => {
    cancelled = true;
    const current = inFlightRequests.get(cacheKey);
    if (current === entry) {
      current.consumers -= 1;
      if (current.consumers <= 0) {
        inFlightRequests.delete(cacheKey);
        current.controller.abort();
      }
    }
  };
}

type Props = Omit<ImageProps, 'source'> & {
  url: string;
  authenticated?: boolean;
  showLoadingIndicator?: boolean;
};

export default function CatalogImage({ url, authenticated = true, ...props }: Props) {
  const authScope = useSession((state) =>
    authenticated && state.token ? (state.user?.id ?? 'authenticated') : undefined,
  );
  const uri = resolveMediaUrl(url);
  const apiRoot = getApiRoot();
  const path = authScope ? protectedMediaPath(uri, apiRoot) : null;
  const cacheKey = path && authScope ? buildCacheKey(apiRoot, authScope, path) : null;

  return (
    <CatalogImageContent
      key={`${cacheKey ?? uri}`}
      {...props}
      cacheKey={cacheKey}
      path={path}
      uri={uri}
    />
  );
}

function CatalogImageContent({
  cacheKey,
  path,
  uri,
  style,
  showLoadingIndicator,
  ...props
}: Omit<ImageProps, 'source'> & {
  cacheKey: string | null;
  path: string | null;
  uri: string;
  showLoadingIndicator?: boolean;
}) {
  const [sourceUri, setSourceUri] = useState<string | null>(() => {
    if (!path || !cacheKey) return uri || null;
    return readCache(cacheKey);
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!path || !cacheKey) return;
    const cached = readCache(cacheKey);
    if (cached) {
      setSourceUri(cached);
      setFailed(false);
      return;
    }

    return subscribeProtectedImage(
      cacheKey,
      path,
      (dataUri) => {
        setSourceUri(dataUri);
        setFailed(!dataUri);
      },
      () => {
        setFailed(true);
      },
    );
  }, [cacheKey, path]);

  if (failed || !sourceUri) {
    return (
      <View
        accessible
        accessibilityLabel={failed ? 'Không tải được ảnh' : 'Đang tải ảnh'}
        accessibilityState={{ busy: !failed && Boolean(path) }}
        style={[style as ViewStyle, { alignItems: 'center', justifyContent: 'center' }]}
      >
        {!failed && showLoadingIndicator && Boolean(path) ? (
          <ActivityIndicator size="small" color={semantic.color.accent} />
        ) : (
          <Icon name="image" size={19} color={semantic.color.textSecondary} />
        )}
      </View>
    );
  }

  return (
    <Image
      {...props}
      source={{ uri: sourceUri }}
      style={style}
      onError={(event) => {
        setFailed(true);
        props.onError?.(event);
      }}
    />
  );
}
