import React from 'react';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { profileApi } from '../profile/api';
import { useSession, type User } from '../auth/session';
import { usePreferences } from '../preferences/store';
import SettingsScreen from './SettingsScreen';
import { BottomNavBar } from '../components/ui/BottomNavBar';

const mockReset = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockNavigation = {
  navigate: mockNavigate,
  replace: mockReplace,
  reset: mockReset,
  goBack: jest.fn(),
  canGoBack: jest.fn(() => true),
  addListener: jest.fn(() => () => {}),
};

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native') as Record<string, unknown>;
  return { ...actual, useNavigation: () => mockNavigation };
});

jest.mock('../profile/api', () => ({
  profileApi: {
    changeEmail: jest.fn(),
    verifyEmail: jest.fn(),
    deleteAccount: jest.fn(),
  },
}));

const mockedDeleteAccount = profileApi.deleteAccount as unknown as jest.Mock<() => Promise<void>>;
const mockedLogout = jest.fn(async () => {});

const activeMember: User = {
  id: 'member-1',
  name: 'Nguyễn Minh Quân',
  email: 'quan@uit.edu.vn',
  studentId: '22520001',
  role: 'member',
  roles: ['MEMBER'],
  emailVerified: true,
  profileApproved: true,
  accountStatus: 'HOAT_DONG',
};

test('chọn ngôn ngữ đổi cả cài đặt và thanh điều hướng ngay, không đổi dữ liệu cá nhân', () => {
  useSession.setState({ token: 'member-jwt', user: { ...activeMember, name: 'Đăng nhập' } });
  usePreferences.setState({ maskSensitiveInfo: false });
  render(<><SettingsScreen /><BottomNavBar activeTab="Profile" /></>);

  fireEvent.press(screen.getByRole('button', { name: 'Ngôn ngữ' }));
  expect(screen.getByTestId('settings-language-option-vi').props.accessibilityState.selected).toBe(true);
  fireEvent.press(screen.getByText('English'));

  expect(screen.getByText('Account settings')).toBeTruthy();
  expect(screen.getByText('App preferences')).toBeTruthy();
  expect(screen.getByText('Explore')).toBeTruthy();
  expect(screen.getByText('Profile')).toBeTruthy();
  expect(screen.getByText('Đăng nhập')).toBeTruthy();
  expect(screen.getByTestId('settings-header-email').props.children).toBe(activeMember.email);
  expect(mockReset).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole('button', { name: 'Language' }));
  expect(screen.getByTestId('settings-language-option-en').props.accessibilityState.selected).toBe(true);
  fireEvent.press(screen.getByText('Cancel'));
  expect(screen.getByText('Account settings')).toBeTruthy();

  fireEvent.press(screen.getByRole('button', { name: 'Language' }));
  fireEvent.press(screen.getByText('Tiếng Việt'));
  expect(screen.getByText('Cài đặt tài khoản')).toBeTruthy();
  expect(screen.getByText('Khám phá')).toBeTruthy();
});

describe('UC-15 · Tự xóa tài khoản trên màn hình Cài đặt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePreferences.getState().resetForTests();
    useSession.setState({
      token: 'member-jwt',
      user: activeMember,
      loading: false,
      restriction: null,
      restrictionDismissed: false,
      logout: mockedLogout,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('UC-15 §3.2: xác nhận 2 bước — bấm Hủy thì không gọi API và giữ nguyên phiên', async () => {
    render(<SettingsScreen />);

    fireEvent.press(screen.getByTestId('settings-delete'));
    expect(screen.getByTestId('settings-delete-confirm')).toBeTruthy();

    fireEvent.press(screen.getByText('Hủy'));
    await waitFor(() => expect(screen.queryByTestId('settings-delete-confirm')).toBeNull());

    expect(mockedDeleteAccount).not.toHaveBeenCalled();
    expect(mockedLogout).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
    // Bước 1 vẫn còn để người dùng mở lại luồng xóa.
    expect(screen.getByTestId('settings-delete')).toBeTruthy();
    expect(useSession.getState().token).toBe('member-jwt');
  });

  test('UC-15 §3.1: xác nhận xóa — gọi DELETE, clear phiên và về danh sách tin', async () => {
    mockedDeleteAccount.mockResolvedValueOnce(undefined);
    render(<SettingsScreen />);

    fireEvent.press(screen.getByTestId('settings-delete'));
    fireEvent.press(screen.getByTestId('settings-delete-confirm'));

    await waitFor(() => expect(mockedDeleteAccount).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockedLogout).toHaveBeenCalledTimes(1));
    expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Listings' }] });
  });

  test('UC-15 §3.3: lỗi 409 ACTIVE_TRANSACTIONS hiển thị thông báo và giữ phiên', async () => {
    mockedDeleteAccount.mockRejectedValueOnce(
      new Error('Tài khoản đang có 1 giao dịch chưa hoàn tất. Hãy hoàn tất hoặc hủy các giao dịch đang xử lý trước khi xóa.'),
    );
    render(<SettingsScreen />);

    fireEvent.press(screen.getByTestId('settings-delete'));
    fireEvent.press(screen.getByTestId('settings-delete-confirm'));

    expect(await screen.findByText(/giao dịch chưa hoàn tất/)).toBeTruthy();
    expect(mockedLogout).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
    expect(useSession.getState().token).toBe('member-jwt');
    // Vẫn ở bước xác nhận để người dùng thử lại sau khi xử lý giao dịch.
    expect(screen.getByTestId('settings-delete-confirm')).toBeTruthy();
  });

  test('UC-15 §2: tài khoản BI_KHOA không thấy lối vào xóa tài khoản', () => {
    useSession.setState({ user: { ...activeMember, accountStatus: 'BI_KHOA' } });
    render(<SettingsScreen />);

    expect(screen.queryByTestId('settings-delete')).toBeNull();
    expect(screen.getByText(/Tài khoản đang bị khóa nên không thể đổi email hay mật khẩu/)).toBeTruthy();
  });

  test('không còn mục thông tin thừa và các tùy chọn ứng dụng hoạt động thật', async () => {
    render(<SettingsScreen />);

    expect(screen.queryByText('Bảo vệ dữ liệu cá nhân')).toBeNull();
    expect(screen.getByTestId('settings-header-email').props.children).toContain('***');

    fireEvent.press(screen.getByTestId('settings-mask-pii-switch'));
    expect(usePreferences.getState().maskSensitiveInfo).toBe(false);
    expect(screen.getByTestId('settings-header-email').props.children).toBe('quan@uit.edu.vn');

    fireEvent.press(screen.getByTestId('settings-haptics-switch'));
    expect(usePreferences.getState().hapticsEnabled).toBe(false);

    fireEvent.press(screen.getByTestId('settings-location-row'));
    expect(screen.getByTestId('settings-location-sheet')).toBeTruthy();
    fireEvent.press(screen.getByTestId('settings-location-option-KTX_KHU_A'));
    await waitFor(() => expect(usePreferences.getState().defaultLocationCode).toBe('KTX_KHU_A'));
    expect(screen.getByTestId('settings-location-value').props.children).toBe('KTX Khu A');

    fireEvent.press(screen.getByTestId('settings-safety-row'));
    expect(screen.getByTestId('settings-safety-sheet')).toBeTruthy();

    fireEvent.press(screen.getByTestId('settings-help-center'));
    expect(mockNavigate).toHaveBeenCalledWith('HelpCenter');

    fireEvent.press(screen.getByTestId('settings-customer-care'));
    expect(mockNavigate).toHaveBeenCalledWith('HelpCenter', { initialTab: 'support' });
  });
});
