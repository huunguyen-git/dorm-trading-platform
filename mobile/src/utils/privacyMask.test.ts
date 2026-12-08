import { describe, expect, test } from '@jest/globals';
import { maskEmail, maskPhone, maskStudentId } from './privacyMask';

describe('privacyMask', () => {
  test('masks email while keeping domain and leading prefix', () => {
    expect(maskEmail('an.seller@gm.uit.edu.vn')).toBe('an*****@gm.uit.edu.vn');
    expect(maskEmail('a@uit.edu.vn')).toBe('a*****@uit.edu.vn');
    expect(maskEmail('')).toBe('Chưa cập nhật');
    expect(maskEmail(null)).toBe('Chưa cập nhật');
  });

  test('masks phone number preserving leading 3 and trailing 2 digits', () => {
    expect(maskPhone('0901234589')).toBe('090•••••89');
    expect(maskPhone('+84 901 234 589')).toBe('+84•••••••89');
    expect(maskPhone('')).toBe('Chưa cập nhật');
  });

  test('masks studentId preserving leading cohort digits', () => {
    expect(maskStudentId('22520001')).toBe('2252••••');
    expect(maskStudentId('22521')).toBe('22•••');
    expect(maskStudentId(null)).toBe('Chưa cập nhật');
  });
});
