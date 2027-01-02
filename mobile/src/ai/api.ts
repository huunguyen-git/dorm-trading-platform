import { api, toPersistableMediaUrl } from '../api/client';
import {
  normalizeAiListingDraft,
  type AiDraftRequestPayload,
  type AiListingDraftResponse,
} from './types';

const CANONICAL_MEDIA_PATH_RE =
  /^\/api\/v1\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Kiểm tra đường dẫn ảnh có phải ảnh đã tải lên hệ thống `/api/v1/media/{uuid}` hay không.
 * Backend chỉ phân tích ảnh thuộc sở hữu người dùng trên hệ thống để bảo đảm NFR-01 & chống SSRF.
 */
export function isAnalyzableMediaUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  const canonical = toPersistableMediaUrl(rawUrl);
  return CANONICAL_MEDIA_PATH_RE.test(canonical);
}

export function extractAnalyzableMediaUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of urls) {
    const canonical = toPersistableMediaUrl(raw);
    if (CANONICAL_MEDIA_PATH_RE.test(canonical) && !seen.has(canonical)) {
      seen.add(canonical);
      result.push(canonical);
    }
  }
  return result;
}

export async function generateAiListingDraft(
  payload: AiDraftRequestPayload,
): Promise<AiListingDraftResponse> {
  const canonicalUrls = extractAnalyzableMediaUrls(payload.mediaUrls);
  if (canonicalUrls.length === 0) {
    throw new Error(
      'Vui lòng chụp hoặc tải lên ít nhất 1 ảnh thực tế vào hệ thống trước khi dùng AI tự điền.',
    );
  }

  const body = {
    mediaUrls: canonicalUrls.slice(0, 5),
    contextMode: payload.contextMode ?? 'LISTING',
    sellerHint: payload.sellerHint?.trim() || undefined,
    forceRefresh: Boolean(payload.forceRefresh),
  };

  const data = await api<unknown>('/listings/ai-draft', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return normalizeAiListingDraft(data);
}
