import { locale, translate } from '../i18n';
import { api, ApiError, attachment } from '../api/client';
import type {
  DisputeConclusion,
  DisputeDecisionPayload,
  DisputeDetail,
  DisputeEscalationReason,
  DisputePage,
  DisputeQueueQuery,
  DisputeQueueState,
  EvidenceRequestStatus,
  EvidenceTargetParty,
  PartyRole,
  RequestEvidencePayload,
  TimelineActorRole,
} from './types';

function resolveApiOrigin(configuredBaseUrl: string | undefined): string | null {
  const raw = configuredBaseUrl?.trim();
  if (!raw) return null;
  try {
    if (/^https?:\/\//i.test(raw)) {
      return new URL(raw).origin;
    }
    if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
      return new URL(raw, window.location.origin).origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function isExternalHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Chuẩn hóa đường dẫn tệp đính kèm do backend trả về trước khi gọi `attachment(path)`.
 * Chỉ tách tiền tố `/api/v1` và đi qua `attachment()` có Bearer token khi đường dẫn là
 * relative (`/api/v1/...`, `/admin/...`) hoặc cùng origin với `VITE_API_URL`.
 * URL cross-origin `http(s)://` từ dữ liệu cũ được trả nguyên vẹn để hiển thị trực tiếp
 * qua `<img src>` mà không gửi Bearer token sang host ngoài hay gây lỗi 404.
 */
export function normalizeApiPath(
  rawUrl: string,
  configuredBaseUrl: string | undefined = import.meta.env.VITE_API_URL,
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return '';
      }
      const apiOrigin = resolveApiOrigin(configuredBaseUrl);
      if (!apiOrigin || parsed.origin !== apiOrigin) {
        return parsed.href;
      }
      const pathname = parsed.pathname.startsWith('/api/v1/')
        ? parsed.pathname.slice('/api/v1'.length)
        : parsed.pathname === '/api/v1'
          ? '/'
          : parsed.pathname;
      return `${pathname}${parsed.search}`;
    } catch {
      return '';
    }
  }

  if (trimmed.startsWith('//')) {
    return '';
  }

  if (trimmed.startsWith('/api/v1/')) {
    return trimmed.slice('/api/v1'.length);
  }
  if (trimmed === '/api/v1') {
    return '/';
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export async function listDisputes(query: DisputeQueueQuery = {}): Promise<DisputePage> {
  const params = new URLSearchParams();
  params.set('reason', query.reason ?? 'ALL');
  params.set('queueState', query.queueState ?? 'ALL');
  params.set('q', (query.q ?? '').trim());
  params.set('page', String(query.page ?? 0));
  params.set('size', String(query.size ?? 20));
  return api<DisputePage>(`/admin/disputes?${params.toString()}`);
}

export async function getDisputeDetail(orderId: string): Promise<DisputeDetail> {
  return api<DisputeDetail>(`/admin/disputes/${encodeURIComponent(orderId)}`);
}

export async function completeDispute(
  orderId: string,
  payload: DisputeDecisionPayload,
): Promise<DisputeDetail> {
  return api<DisputeDetail>(`/admin/disputes/${encodeURIComponent(orderId)}/complete`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function cancelDispute(
  orderId: string,
  payload: DisputeDecisionPayload,
): Promise<DisputeDetail> {
  return api<DisputeDetail>(`/admin/disputes/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function requestDisputeEvidence(
  orderId: string,
  payload: RequestEvidencePayload,
): Promise<DisputeDetail> {
  return api<DisputeDetail>(`/admin/disputes/${encodeURIComponent(orderId)}/request-evidence`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * Tải ảnh bàn giao / bằng chứng bổ sung có xác thực Bearer token thành blob URL.
 * Ném lỗi rõ ràng khi không tồn tại (404 -> null) hoặc tải thất bại để kích hoạt cổng chặn UC-29 §3.3.
 */
export async function loadEvidenceBlobUrl(rawUrl: string): Promise<string> {
  const resolved = normalizeApiPath(rawUrl);
  if (!resolved) {
    throw new ApiError(400, translate('Đường dẫn ảnh bằng chứng không hợp lệ.'), 'INVALID_EVIDENCE_URL');
  }
  if (isExternalHttpUrl(resolved)) {
    return resolved;
  }
  const blob = await attachment(resolved);
  if (!blob) {
    throw new ApiError(404, translate('Không tìm thấy tệp ảnh bằng chứng trên hệ thống.'), 'EVIDENCE_NOT_FOUND');
  }
  return URL.createObjectURL(blob);
}

export function formatShortOrderId(orderId: string): string {
  const compact = orderId.replace(/-/g, '');
  return `#${compact.slice(0, 8).toUpperCase()}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatVnd(amount: number | null | undefined, isFree = false): string {
  if (isFree || amount === 0) return translate('Miễn phí');
  if (amount == null) return translate('Thỏa thuận');
  return `${new Intl.NumberFormat(locale()).format(amount)} ₫`;
}

export function formatFileSize(sizeBytes: number | null | undefined): string {
  if (sizeBytes == null || sizeBytes <= 0) return '';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatEscalationReason(reason: DisputeEscalationReason | null | undefined): string {
  if (reason === 'OVERDUE_24H') return translate('Quá hạn 24 giờ');
  if (reason === 'CANCEL_DISPUTE') return translate('Tranh chấp hủy');
  return translate('Đang xem xét');
}

export function formatEscalationReasonShort(reason: DisputeEscalationReason | null | undefined): string {
  if (reason === 'OVERDUE_24H') return translate('Quá hạn 24h');
  if (reason === 'CANCEL_DISPUTE') return translate('Tranh chấp hủy');
  return translate('Đang xem xét');
}

export function formatQueueState(state: DisputeQueueState): string {
  switch (state) {
    case 'READY':
      return translate('Cần xử lý');
    case 'WAITING_EVIDENCE':
      return translate('Chờ bổ sung');
    case 'RESOLVED':
      return translate('Đã xử lý');
    default:
      return state;
  }
}

export function formatOrderStatus(status: string): string {
  switch (status) {
    case 'YEU_CAU':
      return translate('Yêu cầu mua');
    case 'GIU_CHO':
      return translate('Đang giữ chỗ');
    case 'DA_HEN_GIAO':
      return translate('Đã hẹn giao');
    case 'DANG_GIAO':
      return translate('Đang giao');
    case 'CHO_XAC_NHAN':
      return translate('Chờ xác nhận bàn giao');
    case 'CHO_XU_LY':
      return translate('Chờ xử lý');
    case 'HOAN_TAT':
      return translate('Hoàn tất');
    case 'HUY':
      return translate('Đã hủy');
    default:
      return status;
  }
}

export function formatListingStatus(status: string | null | undefined): string {
  if (!status) return '—';
  switch (status) {
    case 'CONG_KHAI':
      return translate('Công khai');
    case 'GIU_CHO':
      return translate('Đang giữ chỗ');
    case 'CHO_DUYET':
      return translate('Chờ duyệt');
    case 'AN':
      return translate('Đang ẩn');
    case 'DA_RUT':
      return translate('Đã rút');
    case 'HET_HAN':
      return translate('Hết hạn');
    case 'KET_THUC':
      return translate('Đã kết thúc (Lưu trữ)');
    case 'NHAP':
      return translate('Bản nháp');
    default:
      return status;
  }
}

export function formatItemStatus(status: string): string {
  switch (status) {
    case 'KHA_DUNG':
      return translate('Còn hàng');
    case 'DANG_GIU':
      return translate('Đang giữ chỗ');
    case 'DA_CHUYEN_GIAO':
      return translate('Đã bán / Đã cho');
    case 'DA_XOA':
      return translate('Đã xóa khỏi kho');
    default:
      return status;
  }
}

export function formatItemCondition(condition: string | null | undefined): string {
  if (!condition) return '—';
  switch (condition) {
    case 'MOI':
      return translate('Mới');
    case 'NHU_MOI':
      return translate('Như mới');
    case 'TOT':
      return translate('Tốt');
    case 'KHA':
      return translate('Khá');
    case 'CU':
      return translate('Đã qua sử dụng');
    default:
      return condition;
  }
}

export function formatPartyRole(role: PartyRole | EvidenceTargetParty | TimelineActorRole | string): string {
  switch (role) {
    case 'BUYER':
      return translate('Người mua');
    case 'SELLER':
      return translate('Người bán');
    case 'BOTH':
      return translate('Cả hai bên');
    case 'MODERATOR':
      return translate('Kiểm duyệt viên');
    case 'SYSTEM':
      return translate('Hệ thống');
    default:
      return role;
  }
}

export function formatEvidenceRequestStatus(status: EvidenceRequestStatus): string {
  switch (status) {
    case 'CHO_BO_SUNG':
      return translate('Đang chờ bổ sung');
    case 'DA_PHAN_HOI':
      return translate('Đã phản hồi');
    case 'QUA_HAN':
      return translate('Quá hạn bổ sung');
    case 'DA_DONG':
      return translate('Đã đóng');
    default:
      return status;
  }
}

export function formatScheduleStatus(status: string): string {
  switch (status) {
    case 'CHO_XAC_NHAN':
      return translate('Chờ xác nhận');
    case 'DA_XAC_NHAN':
      return translate('Đã xác nhận');
    case 'DA_CHAP_NHAN':
    case 'CHAP_NHAN':
      return translate('Đã chấp nhận');
    case 'DA_THAY_THE':
      return translate('Đã thay thế');
    case 'BI_TU_CHOI':
    case 'TU_CHOI':
      return translate('Bị từ chối');
    case 'DA_HUY':
    case 'HUY':
      return translate('Đã hủy');
    default:
      return status;
  }
}

export function formatCancelReasonCode(reasonCode: string | null | undefined): string {
  if (!reasonCode) return '';
  switch (reasonCode) {
    case 'ITEM_NOT_AS_DESCRIBED':
      return translate('Sản phẩm không đúng mô tả');
    case 'DEFECT_AT_HANDOVER':
      return translate('Phát hiện lỗi/hư hỏng khi bàn giao');
    case 'COMBO_MISSING_ITEM':
      return translate('Combo thiếu đồ vật thành phần');
    case 'MUTUAL_AGREEMENT':
      return translate('Hai bên thỏa thuận hủy');
    case 'OTHER':
      return translate('Lý do khác');
    default:
      return reasonCode;
  }
}

export function formatCancelStatus(status: string): string {
  switch (status) {
    case 'CHO_XAC_NHAN':
      return translate('Chờ xác nhận');
    case 'CHO_PHAN_HOI':
      return translate('Chờ phản hồi');
    case 'DA_DONG_Y':
    case 'DONG_Y':
      return translate('Đã đồng ý');
    case 'BI_TU_CHOI':
    case 'TU_CHOI':
      return translate('Bị từ chối');
    case 'QUA_HAN':
      return translate('Quá hạn phản hồi');
    case 'DA_CHUYEN_XU_LY':
      return translate('Đã chuyển kiểm duyệt');
    case 'DA_DONG_DO_HOAN_TAT':
      return translate('Đã đóng do hoàn tất');
    case 'DA_DONG_DO_HUY':
      return translate('Đã đóng do hủy giao dịch');
    default:
      return status;
  }
}

export function formatConclusion(conclusion: DisputeConclusion): string {
  return conclusion === 'HOAN_TAT' ? translate('Xác nhận hoàn tất') : translate('Hủy giao dịch');
}

export function formatTimelineAction(action: string): string {
  switch (action) {
    case 'ORDER_CREATED':
      return translate('Tạo yêu cầu giao dịch');
    case 'ORDER_ACCEPTED':
      return translate('Người bán chấp nhận giữ chỗ');
    case 'SCHEDULE_PROPOSED':
      return translate('Đề xuất lịch hẹn');
    case 'SCHEDULE_ACCEPTED':
      return translate('Chốt lịch hẹn bàn giao');
    case 'DELIVERY_STARTED':
      return translate('Bắt đầu bàn giao');
    case 'REPORTED_DELIVERED':
      return translate('Người bán báo đã bàn giao');
    case 'AUTO_ESCALATED_OVERDUE_24H':
      return translate('Tự động chuyển xử lý do quá hạn 24 giờ');
    case 'ORDER_ESCALATED_OVERDUE_24H':
      return translate('Chuyển xử lý do quá hạn 24 giờ');
    case 'CANCEL_REQUESTED':
      return translate('Gửi yêu cầu hủy giao dịch');
    case 'CANCEL_REJECTED':
      return translate('Từ chối yêu cầu hủy');
    case 'CANCEL_ESCALATED':
    case 'CANCEL_DISPUTE_ESCALATED':
    case 'ORDER_ESCALATED_CANCEL_DISPUTE':
      return translate('Chuyển tranh chấp hủy lên kiểm duyệt');
    case 'MODERATOR_REQUESTED_EVIDENCE':
      return translate('Kiểm duyệt viên yêu cầu bổ sung bằng chứng');
    case 'EVIDENCE_SUBMITTED':
    case 'DISPUTE_EVIDENCE_SUBMITTED':
      return translate('Bên liên quan đã nộp bằng chứng bổ sung');
    case 'EVIDENCE_REQUEST_EXPIRED':
      return translate('Hết hạn bổ sung bằng chứng');
    case 'MODERATOR_DECIDED_COMPLETE':
      return translate('Kiểm duyệt viên quyết định hoàn tất giao dịch');
    case 'MODERATOR_DECIDED_CANCEL':
      return translate('Kiểm duyệt viên quyết định hủy giao dịch');
    case 'BUYER_CONFIRMED_OTP':
      return translate('Người mua xác nhận mã hoàn tất');
    case 'MUTUAL_CANCEL_COMPLETED':
      return translate('Hai bên đồng thuận hủy giao dịch');
    default:
      return action;
  }
}
