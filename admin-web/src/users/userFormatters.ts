import { locale, translate } from '../i18n';
import type { AccountStatus, RestrictionType, StudentStatus, TransactionRole } from './userAdminApi';

const DATA_IMAGE_CARD_PATTERN = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;
const RELATIVE_CARD_PATH_PATTERN = /^\/(?:uploads|student-cards)\/[A-Za-z0-9._/-]+$/;
const ALLOWED_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

function hasAllowedOrNoExtension(path: string): boolean {
  const lastSlash = path.lastIndexOf('/');
  const filename = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
  if (!filename.trim()) return false;
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return true;
  const ext = filename.slice(dot + 1).toLowerCase();
  return ALLOWED_IMAGE_EXTENSIONS.has(ext);
}

export function isValidStudentCardRef(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed.charCodeAt(i) < 32) return false;
  }
  if (trimmed.slice(0, 5).toLowerCase() === 'data:') {
    return trimmed.length <= 2_097_152 && DATA_IMAGE_CARD_PATTERN.test(trimmed);
  }
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/student-cards/')) {
    return (
      trimmed.length <= 512 &&
      !trimmed.includes('..') &&
      RELATIVE_CARD_PATH_PATTERN.test(trimmed) &&
      hasAllowedOrNoExtension(trimmed)
    );
  }
  if (trimmed.length <= 2048 && !/\s/.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const protocol = url.protocol.toLowerCase();
      const host = url.hostname.toLowerCase();
      const allowedScheme =
        protocol === 'https:' || (protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1'));
      return (
        allowedScheme &&
        Boolean(host) &&
        url.pathname.length > 1 &&
        !url.pathname.includes('..') &&
        hasAllowedOrNoExtension(url.pathname)
      );
    } catch {
      return false;
    }
  }
  return false;
}

export function isPreviewableImageSrc(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.includes('..')) return false;
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/student-cards/') ||
    trimmed.startsWith('data:image/')
  );
}

export function getAccountStatusBadge(
  accountStatus: AccountStatus | string,
  restrictionType: RestrictionType | string | null,
): { label: string; className: string } {
  if (accountStatus === 'BI_KHOA') {
    if (restrictionType === 'KHOA_TAM_THOI') {
      return { label: translate('Khóa tạm thời'), className: 'status-badge status-badge-temp-lock' };
    }
    if (restrictionType === 'KHOA_VINH_VIEN') {
      return { label: translate('Khóa vĩnh viễn'), className: 'status-badge status-badge-perm-lock' };
    }
    return { label: translate('Đang bị khóa'), className: 'status-badge status-badge-temp-lock' };
  }
  if (accountStatus === 'HOAT_DONG') {
    return { label: translate('Đang hoạt động'), className: 'status-badge status-badge-active' };
  }
  if (accountStatus === 'CHO_KICH_HOAT') {
    return { label: translate('Chờ kích hoạt'), className: 'status-badge status-badge-pending' };
  }
  if (accountStatus === 'VO_HIEU_HOA') {
    return { label: translate('Vô hiệu hóa'), className: 'status-badge status-badge-disabled' };
  }
  return { label: accountStatus, className: 'status-badge' };
}

export function formatAccountStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  switch (status) {
    case 'CHO_KICH_HOAT':
      return translate('Chờ kích hoạt');
    case 'HOAT_DONG':
      return translate('Đang hoạt động');
    case 'BI_KHOA':
      return translate('Đang bị khóa');
    case 'VO_HIEU_HOA':
      return translate('Vô hiệu hóa');
    default:
      return status;
  }
}

export function formatStudentStatus(status: StudentStatus | string): string {
  if (status === 'DANG_HOC') return translate('Đang học');
  if (status === 'DA_TOT_NGHIEP') return translate('Đã tốt nghiệp');
  return status;
}

export function formatSystemRole(role: string): string {
  switch (role) {
    case 'SENIOR_ADMIN':
      return translate('Quản trị viên cấp cao');
    case 'MODERATOR':
      return translate('Kiểm duyệt viên');
    case 'MEMBER':
      return translate('Thành viên');
    default:
      return role;
  }
}

export function formatTransactionRole(role: TransactionRole | string): string {
  if (role === 'BUYER') return translate('Người mua');
  if (role === 'SELLER') return translate('Người bán');
  return role;
}

export function formatTransactionStatus(status: string): string {
  switch (status) {
    case 'YEU_CAU':
      return translate('Chờ chấp nhận');
    case 'GIU_CHO':
    case 'DANG_GIU_CHO':
      return translate('Đang giữ chỗ');
    case 'DA_HEN_GIAO':
      return translate('Đã hẹn giao');
    case 'DANG_GIAO':
      return translate('Đang giao dịch');
    case 'CHO_XAC_NHAN':
      return translate('Chờ xác nhận bàn giao');
    case 'DA_BAO_GIAO':
      return translate('Đã báo giao');
    case 'CHO_XU_LY':
      return translate('Chờ xử lý');
    case 'HOAN_TAT':
      return translate('Hoàn tất');
    case 'HUY':
    case 'DA_HUY':
      return translate('Đã hủy');
    case 'TRANH_CHAP':
      return translate('Đang tranh chấp');
    default:
      return status;
  }
}

export function formatReputationChangeType(changeType: string): string {
  switch (changeType) {
    case 'KHOI_TAO_KICH_HOAT':
      return translate('Khởi tạo khi kích hoạt');
    case 'XU_PHAT_THANG_PHAT':
      return translate('Xử phạt theo thang phạt');
    case 'DIEU_CHINH_KIEM_DUYET':
      return translate('Điều chỉnh kiểm duyệt');
    case 'DANH_GIA_GIAO_DICH':
      return translate('Đánh giá giao dịch');
    case 'KHIEU_NAI_HOAN_DIEM':
      return translate('Khiếu nại hoàn điểm');
    default:
      return changeType;
  }
}

export function formatModerationActionType(actionType: string): string {
  switch (actionType) {
    case 'UPDATE_IDENTITY':
      return translate('Cập nhật hồ sơ định danh');
    case 'LOCK_TEMPORARY':
      return translate('Khóa tạm thời');
    case 'LOCK_PERMANENT':
      return translate('Khóa vĩnh viễn');
    case 'UNLOCK_MANUAL':
      return translate('Mở khóa thủ công');
    case 'UNLOCK_EXPIRED_TEMP':
      return translate('Tự mở khóa khi hết hạn');
    case 'THRESHOLD_LOCK_TEMPORARY':
      return translate('Tự khóa tạm theo ngưỡng điểm');
    case 'THRESHOLD_LOCK_PERMANENT':
      return translate('Tự khóa vĩnh viễn theo ngưỡng điểm');
    case 'DELETE_ACCOUNT_SELF':
      return translate('Người dùng tự xóa tài khoản');
    case 'DELETE_ACCOUNT_MODERATOR':
      return translate('Kiểm duyệt viên xóa tài khoản');
    default:
      return actionType;
  }
}

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat(locale()).format(amount)} ₫`;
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
