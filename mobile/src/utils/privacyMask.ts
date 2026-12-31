import { translate } from '../i18n';
export function maskEmail(email?: string | null): string {
  const raw = (email ?? '').trim();
  if (!raw) return translate('Chưa cập nhật');
  const atIndex = raw.indexOf('@');
  if (atIndex <= 0) return raw;
  const local = raw.slice(0, atIndex);
  const domain = raw.slice(atIndex);
  const visibleCount = local.length <= 2 ? 1 : 2;
  const prefix = Array.from(local).slice(0, visibleCount).join('');
  return `${prefix}*****${domain}`;
}

export function maskPhone(phone?: string | null): string {
  const raw = (phone ?? '').trim();
  if (!raw) return translate('Chưa cập nhật');
  const compact = raw.replace(/\s+/g, '');
  if (compact.length <= 4) {
    return `${compact[0] ?? '*'}***`;
  }
  if (compact.length <= 6) {
    return `${compact.slice(0, 2)}•••${compact.slice(-1)}`;
  }
  const visiblePrefix = compact.slice(0, 3);
  const visibleSuffix = compact.slice(-2);
  return `${visiblePrefix}${'•'.repeat(Math.max(3, compact.length - 5))}${visibleSuffix}`;
}

export function maskStudentId(studentId?: string | null): string {
  const raw = (studentId ?? '').trim();
  if (!raw) return translate('Chưa cập nhật');
  const chars = Array.from(raw);
  if (chars.length <= 4) {
    return `${chars[0] ?? '*'}${'•'.repeat(Math.max(2, chars.length - 1))}`;
  }
  const head = chars.slice(0, Math.min(4, chars.length - 3)).join('');
  const maskedTail = '•'.repeat(Math.max(3, chars.length - head.length));
  return `${head}${maskedTail}`;
}
