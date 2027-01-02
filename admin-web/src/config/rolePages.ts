import { translate } from '../i18n';
import type { Role } from '../auth/session';

export const rolePages: Record<Role, { path: string; label: string }[]> = {
  admin: [
    { path: 'overview', get label() { return translate('Tổng quan'); } },
    { path: 'profiles', get label() { return translate('Hồ sơ chờ duyệt'); } },
    { path: 'users', get label() { return translate('Người dùng'); } },
    { path: 'disputes', get label() { return translate('Tranh chấp giao dịch'); } },
    { path: 'reviews', get label() { return translate('Kiểm duyệt đánh giá'); } },
    { path: 'transactions', get label() { return translate('Giao dịch'); } },
    { path: 'categories', get label() { return translate('Danh mục'); } },
    { path: 'moderators', get label() { return translate('Kiểm duyệt viên'); } },
    { path: 'penalties', get label() { return translate('Thang phạt'); } },
    { path: 'reports', get label() { return translate('Báo cáo'); } },
    { path: 'statistics', get label() { return translate('Thống kê'); } },
  ],
  moderator: [
    { path: 'overview', get label() { return translate('Tổng quan'); } },
    { path: 'profiles', get label() { return translate('Hồ sơ chờ duyệt'); } },
    { path: 'users', get label() { return translate('Người dùng'); } },
    { path: 'disputes', get label() { return translate('Tranh chấp giao dịch'); } },
    { path: 'reviews', get label() { return translate('Kiểm duyệt đánh giá'); } },
    { path: 'listings', get label() { return translate('Tin đăng'); } },
    { path: 'reports', get label() { return translate('Báo cáo'); } },
  ],
  member: [
    { path: 'overview', get label() { return translate('Tổng quan'); } },
  ],
};
