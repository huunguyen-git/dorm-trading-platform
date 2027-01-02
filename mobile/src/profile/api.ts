import { translate } from '../i18n';
import { api, apiMultipart, appendMultipartFile, attachment, upload } from '../api/client';

export type Profile = {
  id: string; name: string; studentId: string; email: string; phone: string | null;
  school: string | null; campus: string | null; major: string | null; cohort: string | null;
  studyStatus: string | null; reputation: number; emailVerified: boolean; profileApproved: boolean;
  profileStatus: 'DA_DUYET' | 'CHO_DUYET' | 'BI_TU_CHOI'; rejectReason: string | null;
  pendingUpdate: boolean; hasStudentCard: boolean; accountStatus: string;
  avatarUrl?: string | null;
};

export type ProfileUpdate = Partial<Pick<Profile, 'name' | 'studentId' | 'phone' | 'school' | 'campus' | 'major' | 'cohort' | 'studyStatus'>>;
export type Challenge = { challengeId: string; expiresIn: number; resendAfter: number; message: string };
export type AvatarUploadResult = { avatarUrl: string; updatedAt: string };

export const profileApi = {
  me: () => api<Profile>('/profile/me'),
  update: (body: ProfileUpdate) => api<Profile>('/profile/me', { method: 'PATCH', body: JSON.stringify(body) }),
  uploadCard: (file: { uri: string; name: string; type: string }) => upload('/profile/me/student-card', file),
  uploadAvatar: (file: { uri: string; name: string; type: string }) =>
    apiMultipart<AvatarUploadResult>('/profile/me/avatar', async () => {
      const form = new FormData();
      await appendMultipartFile(form, 'file', file);
      return form;
    }),
  deleteAvatar: () => api<void>('/profile/me/avatar', { method: 'DELETE' }),
  changeEmail: (currentPassword: string, newEmail: string) =>
    api<Challenge>('/profile/email', { method: 'PATCH', body: JSON.stringify({ currentPassword, newEmail }) }),
  verifyEmail: (challengeId: string, code: string) =>
    api<void>('/profile/email/verify', { method: 'POST', body: JSON.stringify({ challengeId, code }) }),
  /** UC-15: tự xóa tài khoản. Thành công 204; server revoke mọi phiên nên token cũ chết ngay. */
  deleteAccount: () => api<void>('/profile/account', { method: 'DELETE' }),
  /** Ảnh thẻ cần Authorization nên tải qua client rồi đổi sang data URI để <Image> hiển thị. */
  async cardUri(ownerId: string) {
    const file = await attachment(`/profile/student-cards/${ownerId}`);
    if (!file) return null;
    const bytes = new Uint8Array(file.bytes);
    // Ghép theo lô để tránh cộng chuỗi O(n²) với ảnh tới 5MB.
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return `data:${file.type};base64,${globalThis.btoa(binary)}`;
  },
};

/** Nhãn trạng thái hồ sơ dùng chung cho màn hình hồ sơ. */
export function statusLabel(profile: Profile) {
  if (profile.profileStatus === 'BI_TU_CHOI') return { text: translate('Hồ sơ bị từ chối'), tone: 'danger' as const, note: profile.rejectReason ?? '' };
  if (profile.profileStatus === 'CHO_DUYET') return { text: profile.profileApproved ? translate('Cập nhật chờ duyệt') : translate('Hồ sơ chờ duyệt'), tone: 'warn' as const, note: translate('Kiểm duyệt viên sẽ xem ảnh thẻ và thông tin mới.') };
  // UC-02: hồ sơ đã duyệt vẫn có thể có bản cập nhật bị từ chối, cần hiện lý do.
  if (profile.rejectReason) return { text: translate('Hồ sơ đã duyệt'), tone: 'danger' as const, note: profile.rejectReason };
  return { text: translate('Hồ sơ đã duyệt'), tone: 'ok' as const, note: '' };
}
