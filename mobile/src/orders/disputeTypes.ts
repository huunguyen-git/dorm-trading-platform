import { translate } from '../i18n';
import type { StatusTone } from '../components/ui';

export type DisputePartyRole = 'BUYER' | 'SELLER';
export type DisputeTargetParty = 'BUYER' | 'SELLER' | 'BOTH';
export type DisputeEscalationReason = 'OVERDUE_24H' | 'CANCEL_DISPUTE';
export type DisputeEvidenceRequestStatus =
  | 'CHO_BO_SUNG'
  | 'DA_PHAN_HOI'
  | 'QUA_HAN'
  | 'DA_DONG';
export type DisputeConclusion = 'HOAN_TAT' | 'HUY';
export type DisputeTimelineActorRole = 'SELLER' | 'BUYER' | 'SYSTEM' | 'MODERATOR';

export interface DisputeAttachment {
  id: string;
  url: string;
  originalFilename: string | null;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface DisputeEvidenceResponse {
  id: string;
  senderRole: DisputePartyRole;
  senderName: string;
  note: string;
  createdAt: string;
  attachments: DisputeAttachment[];
}

export interface DisputeEvidenceRequest {
  id: string;
  targetParty: DisputeTargetParty;
  instruction: string;
  dueAt: string;
  status: DisputeEvidenceRequestStatus;
  createdAt: string;
  canSubmitResponse: boolean;
  hasViewerResponded: boolean;
  responses: DisputeEvidenceResponse[];
}

export interface MemberDisputeDecision {
  id: string;
  conclusion: DisputeConclusion;
  basis: string;
  decidedAt: string;
  listingStatusAfter: string | null;
  listingHiddenReason: string | null;
}

export interface DisputeTimelineEntry {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string;
  actorRole: DisputeTimelineActorRole;
  note: string | null;
  createdAt: string;
}

export interface MemberDispute {
  orderId: string;
  status: string;
  version: number;
  viewerRole: DisputePartyRole;
  escalationReason: DisputeEscalationReason | null;
  escalatedAt: string | null;
  responseDeadlineAt: string | null;
  reviewDeadlineAt: string | null;
  decision: MemberDisputeDecision | null;
  evidenceRequests: DisputeEvidenceRequest[];
  timeline: DisputeTimelineEntry[];
}

export const DISPUTE_EVIDENCE_NOTE_MIN_LENGTH = 3;
export const DISPUTE_EVIDENCE_NOTE_MAX_LENGTH = 2000;
export const MAX_DISPUTE_EVIDENCE_FILES = 5;

export function hasDisputeContent(
  dispute: MemberDispute | null | undefined,
): dispute is MemberDispute {
  if (!dispute || typeof dispute !== 'object') return false;
  const hasReason = dispute.escalationReason !== null && dispute.escalationReason !== undefined;
  const hasDecision = dispute.decision !== null && dispute.decision !== undefined;
  const hasEvidenceRequests =
    Array.isArray(dispute.evidenceRequests) && dispute.evidenceRequests.length > 0;
  return hasReason || hasDecision || hasEvidenceRequests || dispute.status === 'CHO_XU_LY';
}

export function getEscalationReasonMeta(reason: DisputeEscalationReason | null): {
  label: string;
  description: string;
  tone: StatusTone;
} {
  if (reason === 'OVERDUE_24H') {
    return {
      label: translate('Quá hạn 24 giờ chưa xác nhận'),
      description:
        translate('Người bán đã báo đã giao nhưng quá 24 giờ chưa có xác nhận nhận hàng từ người mua.'),
      tone: 'warning',
    };
  }
  if (reason === 'CANCEL_DISPUTE') {
    return {
      label: translate('Tranh chấp yêu cầu hủy'),
      description:
        translate('Yêu cầu hủy giao dịch sau khi báo đã giao chưa đạt đồng thuận giữa hai bên.'),
      tone: 'danger',
    };
  }
  return {
    label: translate('Chờ Kiểm duyệt viên xem xét'),
    description: translate('Giao dịch đang được Kiểm duyệt viên rà soát hồ sơ theo quy định.'),
    tone: 'danger',
  };
}

export function getTargetPartyLabel(party: DisputeTargetParty): string {
  switch (party) {
    case 'BUYER':
      return translate('Người mua');
    case 'SELLER':
      return translate('Người bán');
    case 'BOTH':
      return translate('Cả hai bên');
  }
}

export function getEvidenceRequestStatusMeta(status: DisputeEvidenceRequestStatus): {
  label: string;
  tone: StatusTone;
} {
  switch (status) {
    case 'CHO_BO_SUNG':
      return { label: translate('Chờ bổ sung'), tone: 'warning' };
    case 'DA_PHAN_HOI':
      return { label: translate('Đã phản hồi'), tone: 'success' };
    case 'QUA_HAN':
      return { label: translate('Quá hạn bổ sung'), tone: 'danger' };
    case 'DA_DONG':
      return { label: translate('Đã đóng'), tone: 'neutral' };
  }
}

export function isEvidenceRequestExpired(
  req: Pick<DisputeEvidenceRequest, 'status' | 'dueAt'>,
  nowMs: number = Date.now(),
): boolean {
  if (req.status === 'QUA_HAN') return true;
  if (req.status !== 'CHO_BO_SUNG') return false;
  const dueMs = Date.parse(req.dueAt);
  return Number.isFinite(dueMs) && dueMs <= nowMs;
}

export function getTimelineActorLabel(role: DisputeTimelineActorRole): string {
  switch (role) {
    case 'BUYER':
      return translate('Người mua');
    case 'SELLER':
      return translate('Người bán');
    case 'MODERATOR':
      return translate('Kiểm duyệt viên');
    case 'SYSTEM':
      return translate('Hệ thống');
  }
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  get YEU_CAU() { return translate('Chờ duyệt'); },
  get GIU_CHO() { return translate('Đang giữ chỗ'); },
  get DANG_GIAO() { return translate('Đang giao hàng'); },
  get CHO_XAC_NHAN() { return translate('Chờ xác nhận'); },
  get CHO_XU_LY() { return translate('Chờ xử lý'); },
  get HOAN_TAT() { return translate('Hoàn tất'); },
  get HUY() { return translate('Đã hủy'); },
};

export function formatDisputeOrderStatus(status: string | null | undefined): string {
  if (!status) return '';
  return ORDER_STATUS_LABELS[status] ?? status;
}

const TIMELINE_ACTION_LABELS: Record<string, string> = {
  get AUTO_ESCALATED_OVERDUE_24H() { return translate('Tự động chuyển Chờ xử lý (quá hạn 24 giờ)'); },
  get ORDER_ESCALATED_OVERDUE_24H() { return translate('Chuyển Chờ xử lý do quá hạn 24 giờ'); },
  get CANCEL_DISPUTE_ESCALATED() { return translate('Chuyển Chờ xử lý do tranh chấp yêu cầu hủy'); },
  get ORDER_ESCALATED_CANCEL_DISPUTE() { return translate('Chuyển Chờ xử lý do tranh chấp yêu cầu hủy'); },
  get MODERATOR_REQUESTED_EVIDENCE() { return translate('Kiểm duyệt viên yêu cầu bổ sung bằng chứng'); },
  get DISPUTE_EVIDENCE_REQUESTED() { return translate('Kiểm duyệt viên yêu cầu bổ sung bằng chứng'); },
  get EVIDENCE_SUBMITTED() { return translate('Đã gửi bổ sung bằng chứng'); },
  get DISPUTE_EVIDENCE_SUBMITTED() { return translate('Đã gửi bổ sung bằng chứng'); },
  get MEMBER_SUBMITTED_EVIDENCE() { return translate('Thành viên gửi bổ sung bằng chứng'); },
  get EVIDENCE_REQUEST_EXPIRED() { return translate('Hết thời hạn bổ sung bằng chứng'); },
  get MODERATOR_DECIDED_COMPLETE() { return translate('Kiểm duyệt viên xác nhận hoàn tất giao dịch'); },
  get MODERATOR_DECIDED_CANCEL() { return translate('Kiểm duyệt viên quyết định hủy giao dịch'); },
  get DISPUTE_RESOLVED_COMPLETED() { return translate('Kiểm duyệt viên xác nhận hoàn tất giao dịch'); },
  get DISPUTE_RESOLVED_CANCELLED() { return translate('Kiểm duyệt viên quyết định hủy giao dịch'); },
  get REPORT_DELIVERED() { return translate('Người bán báo đã giao hàng'); },
  get BUYER_CONFIRMED_OTP() { return translate('Người mua xác nhận hoàn tất bằng mã OTP'); },
  get CANCEL_REQUESTED() { return translate('Gửi yêu cầu hủy sau báo giao'); },
  get CANCEL_REJECTED() { return translate('Từ chối yêu cầu hủy sau báo giao'); },
  get CANCEL_CONFIRMED() { return translate('Đồng ý hủy giao dịch'); },
};

export function getTimelineActionLabel(
  action: string,
  fromStatus: string | null,
  toStatus: string,
): string {
  const normalized = (action || '').trim().toUpperCase();
  if (normalized && normalized in TIMELINE_ACTION_LABELS) {
    return TIMELINE_ACTION_LABELS[normalized];
  }
  const fromLabel = formatDisputeOrderStatus(fromStatus);
  const toLabel = formatDisputeOrderStatus(toStatus);
  if (fromLabel && toLabel && fromLabel !== toLabel) {
    return translate('Chuyển trạng thái: {0} → {1}', fromLabel, toLabel);
  }
  if (toLabel) {
    return translate('Cập nhật trạng thái: {0}', toLabel);
  }
  return action || translate('Cập nhật hồ sơ xử lý');
}

export function formatEvidenceFileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return '';
  if (sizeBytes < 1024) return `${Math.round(sizeBytes)} B`;
  const kb = sizeBytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
