import { expect, jest, test } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import { restoreLanguage, setLanguage } from './language';
import { formatVndAmount, systemText, translate } from './index';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));

test('restores English, preserves interpolated content, and keeps the last choice across rapid changes', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('fr').mockResolvedValueOnce('en');
  await restoreLanguage();
  expect(translate('Cài đặt tài khoản')).toBe('Cài đặt tài khoản');
  expect(formatVndAmount(120000)).toBe('120.000đ');
  await restoreLanguage();
  expect(translate('Cài đặt tài khoản')).toBe('Account settings');
  expect(translate('Tin nổi bật {0}', 'Đăng nhập {1}')).toContain('Đăng nhập {1}');
  expect(formatVndAmount(120000)).toBe('₫120,000');
  expect(systemText('Mật khẩu hiện tại không đúng.')).toMatch(/password/i);

  const writes: string[] = [];
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (_, value) => { writes.push(value); });
  void setLanguage('vi');
  void setLanguage('en');
  await setLanguage('vi');
  expect(writes.at(-1)).toBe('vi');
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('Storage unavailable'));
  await setLanguage('en');
  expect(translate('Cài đặt tài khoản')).toBe('Account settings');
  await setLanguage('vi');
});
