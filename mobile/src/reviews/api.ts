import { translate } from '../i18n';
import {
  api,
  apiMultipart,
  attachment,
} from '../api/client';
import { appendMultipartFile } from '../api/multipart';
import { useSession } from '../auth/session';
import {
  extractApiError,
  isRestrictedError,
  type ExtractedApiError,
} from '../listings/sellerApi';
import {
  validateImageAsset,
  type AllowedImageMimeType,
  type PickableImageAsset,
} from '../media/imagePicker';
import {
  MAX_REVIEW_EVIDENCE,
  normalizeOrderReviewState,
  normalizeReviewEvidenceItem,
  normalizeReviewMutationResponse,
  normalizeSellerReviewsResponse,
  type CreateReviewPayload,
  type OrderReviewState,
  type ReviewEvidenceItem,
  type ReviewMutationResponse,
  type SellerReviewsResponse,
  type UpdateReviewPayload,
  MAX_COMPLAINT_IMAGES,
  type ComplaintReason,
  type ComplaintSummary,
  type CreateComplaintPayload,
  type ReviewChatConversationOption,
  type ReviewComplaintCase,
  type SupplementalRequestItem,
  type UploadedReviewEvidence,
} from './types';

const MIME_TO_EXT: Record<AllowedImageMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVIDENCE_URL_UUID_RE =
  /\/api\/v1\/reviews\/evidence\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const MAX_EVIDENCE_CACHE_ENTRIES = 32;
const evidenceDataUriCache = new Map<string, string>();

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === 'function') {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return globalThis.btoa(binary);
  }
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (a << 16) | (b << 8) | c;
    output += BASE64_ALPHABET[(triplet >> 18) & 63];
    output += BASE64_ALPHABET[(triplet >> 12) & 63];
    output += i + 1 < bytes.length ? BASE64_ALPHABET[(triplet >> 6) & 63] : '=';
    output += i + 2 < bytes.length ? BASE64_ALPHABET[triplet & 63] : '=';
  }
  return output;
}

export function clearReviewEvidenceCache(): void {
  evidenceDataUriCache.clear();
}

export function toReviewEvidenceApiPath(evidence: {
  id?: string | null;
  url?: string | null;
}): string | null {
  const id = typeof evidence.id === 'string' ? evidence.id.trim() : '';
  if (UUID_RE.test(id)) {
    return `/reviews/evidence/${id}`;
  }
  const rawUrl = typeof evidence.url === 'string' ? evidence.url.trim() : '';
  if (!rawUrl) return null;
  const cleanedPath = rawUrl.split('?')[0]?.split('#')[0] ?? '';
  const match = EVIDENCE_URL_UUID_RE.exec(cleanedPath);
  if (match?.[1]) {
    return `/reviews/evidence/${match[1]}`;
  }
  return null;
}

/**
 * Tải ảnh bằng chứng riêng tư qua `attachment()` (tự động gửi Bearer token + refresh/retry 401)
 * và chuyển sang data URI để hiển thị nhất quán trên cả Native (iOS/Android), Expo Web và Jest.
 */
export async function loadReviewEvidenceDataUri(
  evidence: { id?: string | null; url?: string | null },
  options?: { force?: boolean },
): Promise<string | null> {
  const path = toReviewEvidenceApiPath(evidence);
  if (!path) {
    return null;
  }
  const viewerScope = useSession.getState().user?.id ?? 'anon';
  const cacheKey = `${viewerScope}:${path}`;
  if (!options?.force && evidenceDataUriCache.has(cacheKey)) {
    return evidenceDataUriCache.get(cacheKey) ?? null;
  }

  const file = await attachment(path);
  if (!file) {
    evidenceDataUriCache.delete(cacheKey);
    return null;
  }
  const bytes = new Uint8Array(file.bytes);
  const dataUri = `data:${file.type};base64,${bytesToBase64(bytes)}`;

  if (evidenceDataUriCache.size >= MAX_EVIDENCE_CACHE_ENTRIES) {
    const oldestKey = evidenceDataUriCache.keys().next().value;
    if (oldestKey) evidenceDataUriCache.delete(oldestKey);
  }
  evidenceDataUriCache.set(cacheKey, dataUri);
  return dataUri;
}

function resolveEvidenceFileName(
  asset: PickableImageAsset,
  mimeType: AllowedImageMimeType,
  index: number,
  prefix: string,
): string {
  const candidate = (asset.fileName ?? asset.file?.name ?? '').trim();
  if (candidate) return candidate;
  const withoutQuery = asset.uri.split('?')[0]?.split('#')[0] ?? '';
  const tail = withoutQuery.split('/').pop()?.trim() ?? '';
  if (tail && /\.[a-z0-9]{2,5}$/i.test(tail)) {
    return tail;
  }
  return `${prefix}-${index + 1}.${MIME_TO_EXT[mimeType]}`;
}

const REVIEW_FRIENDLY_ERRORS: Record<string, string> = {
  get ACCOUNT_RESTRICTED() { return translate('Tài khoản của bạn đang bị hạn chế nên không thể thực hiện thao tác đánh giá.'); },
  get ACCOUNT_NOT_ACTIVE() { return translate('Tài khoản cần được kích hoạt hoàn tất trước khi thực hiện thao tác đánh giá.'); },
  get REVIEW_DETAILS_REQUIRED() { return translate('Đánh giá 1–3 sao bắt buộc nhập nhận xét hoặc đính kèm ít nhất 1 ảnh bằng chứng.'); },
  get REVIEW_NO_CHANGES() { return translate('Bạn chưa thay đổi số sao, nhận xét hoặc bằng chứng nào so với phiên bản cũ.'); },
  get REVIEW_ALREADY_EXISTS() { return translate('Giao dịch này đã được đánh giá. Bạn có thể chọn "Chỉnh sửa đánh giá" để cập nhật.'); },
  get REVIEW_WINDOW_EXPIRED() { return translate('Đã hết thời hạn 15 ngày kể từ khi giao dịch hoàn tất nên không thể đánh giá hoặc chỉnh sửa.'); },
  get NO_REVIEW_BONUS_APPLIED() { return translate('Giao dịch đã hết hạn 15 ngày và đã cộng +1 điểm uy tín cho người bán nên không thể đánh giá.'); },
  get NO_REVIEW_BONUS_ALREADY_APPLIED() { return translate('Giao dịch đã hết hạn 15 ngày và đã cộng +1 điểm uy tín cho người bán nên không thể đánh giá.'); },
  get REVIEW_MODERATED() { return translate('Đánh giá đã có quyết định xét duyệt từ Kiểm duyệt viên nên không thể chỉnh sửa hoặc xóa.'); },
  get REVIEW_COMPLAINT_LOCKED() { return translate('Đánh giá đang bị khiếu nại hoặc đã có kết quả xử lý khiếu nại nên không thể chỉnh sửa hoặc xóa.'); },
  get REVIEW_DELETED() { return translate('Đánh giá này đã bị xóa trước đó.'); },
  get VERSION_CONFLICT() { return translate('Đánh giá vừa thay đổi từ thao tác khác. Vui lòng tải lại phiên bản mới nhất trước khi lưu.'); },
  get ORDER_NOT_COMPLETED() { return translate('Chỉ có thể đánh giá sau khi giao dịch chuyển sang trạng thái Hoàn tất.'); },
  get ORDER_NOT_FOUND() { return translate('Không tìm thấy giao dịch yêu cầu.'); },
  get REVIEW_NOT_FOUND() { return translate('Không tìm thấy đánh giá yêu cầu.'); },
  get EVIDENCE_NOT_FOUND() { return translate('Không tìm thấy ảnh bằng chứng yêu cầu.'); },
  get EVIDENCE_ALREADY_ATTACHED() { return translate('Ảnh bằng chứng này đã được gắn vào đánh giá nên không thể xóa trực tiếp ở bước nháp.'); },
  get SELLER_NOT_FOUND() { return translate('Không tìm thấy hồ sơ người bán.'); },
  get INVALID_MEDIA() { return translate('Tệp bằng chứng không hợp lệ. Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.'); },
  get FILE_TOO_LARGE() { return translate('Kích thước mỗi ảnh bằng chứng không được vượt quá 5MB.'); },
  get MEDIA_QUOTA_EXCEEDED() { return translate('Bạn đã vượt giới hạn lưu trữ ảnh bằng chứng. Vui lòng thử lại sau.'); },
  get FORBIDDEN() { return translate('Bạn không có quyền thực hiện thao tác này trên giao dịch hoặc đánh giá.'); },
};

export function extractReviewApiError(error: unknown, fallback: string): ExtractedApiError {
  if (isRestrictedError(error)) {
    return extractApiError(error, fallback);
  }
  const base = extractApiError(error, fallback);
  const rawMessage =
    typeof base.message === 'string' && !base.message.startsWith('API ') ? base.message.trim() : '';
  if (base.code && base.code in REVIEW_FRIENDLY_ERRORS) {
    return {
      ...base,
      message: rawMessage || REVIEW_FRIENDLY_ERRORS[base.code],
    };
  }
  return {
    ...base,
    message: rawMessage || fallback,
  };
}

export async function fetchOrderReviewState(orderId: string): Promise<OrderReviewState> {
  const data = await api<unknown>(`/orders/${encodeURIComponent(orderId)}/review`);
  return normalizeOrderReviewState(data);
}

export { isRestrictedError as isReviewRestrictedError };

export async function fetchComplaintReasons(): Promise<ComplaintReason[]> {
  const res = await api<{ items?: ComplaintReason[] }>('/review-complaints/reasons');
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchReviewComplaintCases(): Promise<ReviewComplaintCase[]> {
  const res = await api<{ items?: ReviewComplaintCase[] }>('/review-complaints/received');
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchReviewChatEvidenceOptions(
  reviewId: string,
): Promise<ReviewChatConversationOption[]> {
  const res = await api<{ conversations?: ReviewChatConversationOption[] }>(
    `/review-complaints/chat-evidence-options?reviewId=${encodeURIComponent(reviewId)}`,
  );
  return Array.isArray(res?.conversations) ? res.conversations : [];
}

type EvidenceImage = { asset: PickableImageAsset; mimeType: AllowedImageMimeType };

function validateEvidenceImages(assets: PickableImageAsset[], limit: number): EvidenceImage[] {
  if (assets.length > limit) {
    throw new Error(translate('Chỉ được tải lên tối đa {0} ảnh bằng chứng mỗi lần.', limit));
  }

  const validated: EvidenceImage[] = [];
  for (const asset of assets) {
    const check = validateImageAsset(asset);
    if (!check.valid || !check.mimeType) {
      throw new Error(check.error ?? translate('Tệp bằng chứng không hợp lệ.'));
    }
    validated.push({ asset, mimeType: check.mimeType });
  }
  return validated;
}

function uploadEvidence<T>(
  path: string,
  validated: EvidenceImage[],
  prefix: string,
  reviewId?: string,
): Promise<T> {
  // Dùng apiMultipart với factory dựng FormData mới mỗi lần gửi để retry sau 401 luôn sạch
  // và await tuần tự appendMultipartFile (async trên Expo Web khi đọc blob:/file: URI).
  return apiMultipart<T>(
    path,
    async () => {
      const formData = new FormData();
      if (reviewId) formData.append('reviewId', reviewId);
      for (let index = 0; index < validated.length; index += 1) {
        const { asset, mimeType } = validated[index];
        const fileName = resolveEvidenceFileName(asset, mimeType, index, prefix);
        await appendMultipartFile(formData, 'files', {
          uri: asset.uri,
          name: fileName,
          type: mimeType,
          file: asset.file,
        });
      }
      return formData;
    },
  );
}

export async function uploadReviewEvidence(
  orderId: string,
  assets: PickableImageAsset[],
): Promise<ReviewEvidenceItem[]> {
  if (!Array.isArray(assets) || assets.length === 0) return [];
  const validated = validateEvidenceImages(assets, MAX_REVIEW_EVIDENCE);
  const response = await uploadEvidence<{ items?: unknown[] }>(
    `/orders/${encodeURIComponent(orderId)}/review/evidence`,
    validated,
    'review-evidence',
  );

  const items = Array.isArray(response?.items) ? response.items : [];
  return items.map(normalizeReviewEvidenceItem).filter((item) => Boolean(item.id && item.url));
}

export async function deleteReviewEvidenceDraft(
  orderId: string,
  evidenceId: string,
): Promise<void> {
  await api<void>(
    `/orders/${encodeURIComponent(orderId)}/review/evidence/${encodeURIComponent(evidenceId)}`,
    { method: 'DELETE' },
  );
  const viewerScope = useSession.getState().user?.id ?? 'anon';
  evidenceDataUriCache.delete(`${viewerScope}:/reviews/evidence/${evidenceId.trim()}`);
}

function dedupeEvidenceIds(ids?: string[]): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

export async function createOrderReview(
  orderId: string,
  payload: CreateReviewPayload,
): Promise<ReviewMutationResponse> {
  const headers: Record<string, string> = {};
  if (payload.idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = payload.idempotencyKey.trim();
  }
  const data = await api<unknown>(`/orders/${encodeURIComponent(orderId)}/review`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      rating: payload.rating,
      comment: payload.comment?.trim() ? payload.comment.trim() : null,
      evidenceIds: dedupeEvidenceIds(payload.evidenceIds),
      ...(payload.idempotencyKey?.trim() ? { idempotencyKey: payload.idempotencyKey.trim() } : {}),
    }),
  });
  return normalizeReviewMutationResponse(data);
}

export async function updateReview(
  reviewId: string,
  payload: UpdateReviewPayload,
): Promise<ReviewMutationResponse> {
  const data = await api<unknown>(`/reviews/${encodeURIComponent(reviewId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      rating: payload.rating,
      comment: payload.comment?.trim() ? payload.comment.trim() : null,
      evidenceIds: dedupeEvidenceIds(payload.evidenceIds),
      expectedVersion: payload.expectedVersion,
    }),
  });
  return normalizeReviewMutationResponse(data);
}

export async function deleteReview(
  reviewId: string,
  expectedVersion?: number,
): Promise<ReviewMutationResponse> {
  const query =
    typeof expectedVersion === 'number' && Number.isFinite(expectedVersion)
      ? `?expectedVersion=${encodeURIComponent(String(expectedVersion))}`
      : '';
  const data = await api<unknown>(`/reviews/${encodeURIComponent(reviewId)}${query}`, {
    method: 'DELETE',
  });
  return normalizeReviewMutationResponse(data);
}

export async function fetchSellerReviews(
  sellerId: string,
  params?: { rating?: number | null; page?: number; size?: number },
): Promise<SellerReviewsResponse | null> {
  const query = new URLSearchParams();
  if (
    typeof params?.rating === 'number' &&
    Number.isInteger(params.rating) &&
    params.rating >= 1 &&
    params.rating <= 5
  ) {
    query.set('rating', String(params.rating));
  }
  query.set('page', String(Math.max(0, params?.page ?? 0)));
  query.set('size', String(Math.max(1, params?.size ?? 20)));
  const raw = await api<unknown>(
    `/sellers/${encodeURIComponent(sellerId)}/reviews?${query.toString()}`,
  );
  return normalizeSellerReviewsResponse(raw);
}

export async function uploadComplaintEvidenceImages(
  reviewId: string,
  assets: PickableImageAsset[],
): Promise<UploadedReviewEvidence[]> {
  if (!Array.isArray(assets) || assets.length === 0) return [];
  const validated = validateEvidenceImages(assets, MAX_COMPLAINT_IMAGES);

  const res = await uploadEvidence<{
    items?: Array<{ id: string; originalFilename?: string | null; contentType?: string; sizeBytes?: number }>;
  }>('/review-complaints/evidence', validated, 'complaint-evidence', reviewId);

  const items = Array.isArray(res?.items) ? res.items : [];
  return items.map((item, idx) => ({
    id: String(item.id),
    localUri: validated[idx]?.asset.uri ?? '',
    originalFilename: item.originalFilename ?? validated[idx]?.asset.fileName ?? null,
    contentType: String(item.contentType ?? validated[idx]?.mimeType ?? 'image/jpeg'),
    sizeBytes: typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) ? item.sizeBytes : 0,
  }));
}

export async function submitReviewComplaint(
  payload: CreateComplaintPayload,
): Promise<ComplaintSummary> {
  return api<ComplaintSummary>('/review-complaints', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function withdrawReviewComplaint(complaintId: string): Promise<ComplaintSummary> {
  return api<ComplaintSummary>(`/review-complaints/${encodeURIComponent(complaintId)}/withdraw`, {
    method: 'POST',
  });
}

export async function respondSupplementalRequest(
  requestId: string,
  responseNote: string,
  evidenceIds: string[] = [],
): Promise<SupplementalRequestItem> {
  return api<SupplementalRequestItem>(
    `/review-complaints/supplemental/${encodeURIComponent(requestId)}/respond`,
    {
      method: 'POST',
      body: JSON.stringify({ responseNote, evidenceIds }),
    },
  );
}
