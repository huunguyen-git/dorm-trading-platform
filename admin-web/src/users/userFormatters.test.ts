import { describe, expect, it } from 'vitest';
import { formatModerationActionType } from './userFormatters';

describe('formatModerationActionType', () => {
  it('hiển thị nhãn tiếng Việt cho hành động xóa tài khoản (UC-15, UC-16)', () => {
    expect(formatModerationActionType('DELETE_ACCOUNT_SELF')).toBe('Người dùng tự xóa tài khoản');
    expect(formatModerationActionType('DELETE_ACCOUNT_MODERATOR')).toBe('Kiểm duyệt viên xóa tài khoản');
  });

  it('giữ nhãn của các hành động kiểm duyệt đã có', () => {
    expect(formatModerationActionType('LOCK_TEMPORARY')).toBe('Khóa tạm thời');
    expect(formatModerationActionType('LOCK_PERMANENT')).toBe('Khóa vĩnh viễn');
    expect(formatModerationActionType('UNLOCK_MANUAL')).toBe('Mở khóa thủ công');
    expect(formatModerationActionType('UNLOCK_EXPIRED_TEMP')).toBe('Tự mở khóa khi hết hạn');
    expect(formatModerationActionType('THRESHOLD_LOCK_TEMPORARY')).toBe('Tự khóa tạm theo ngưỡng điểm');
    expect(formatModerationActionType('THRESHOLD_LOCK_PERMANENT')).toBe('Tự khóa vĩnh viễn theo ngưỡng điểm');
    expect(formatModerationActionType('UPDATE_IDENTITY')).toBe('Cập nhật hồ sơ định danh');
  });

  it('trả về nguyên giá trị khi gặp mã chưa được ánh xạ', () => {
    expect(formatModerationActionType('SOME_FUTURE_ACTION')).toBe('SOME_FUTURE_ACTION');
  });
});
