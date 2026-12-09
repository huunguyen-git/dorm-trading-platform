import React from 'react';
import { beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import App from './App';
import { api, apiMultipart, RestrictedAccountError } from './src/api/client';
import { resolveUserRestriction, useSession, type AccountRestriction, type User } from './src/auth/session';
import { useChat } from './src/chat/store';
import { useListings } from './src/listings/store';

jest.mock('./src/api/client', () => {
  const actual = jest.requireActual<typeof import('./src/api/client')>('./src/api/client');
  return {
    ...actual,
    api: jest.fn(async () => []),
    upload: jest.fn(async () => undefined),
    apiMultipart: jest.fn(async () => ({})),
  };
});

const profile = {
  id: '1', name: 'Pending', studentId: 'pending', email: 'pending@uni.edu.vn', phone: null,
  school: null, campus: null, major: null, cohort: null, studyStatus: null, reputation: 100,
  emailVerified: true, profileApproved: false, profileStatus: 'CHO_DUYET' as const, rejectReason: null,
  pendingUpdate: false, hasStudentCard: false, accountStatus: 'CHO_KICH_HOAT',
};

function routes(handlers: Record<string, unknown>) {
  jest.mocked(api).mockImplementation(((path: string) => {
    if (path === '/auth/me') return Promise.resolve(useSession.getState().user);
    return Promise.resolve(path in handlers ? handlers[path] : []);
  }) as never);
}

beforeEach(() => {
  useSession.setState({
    token: null,
    user: null,
    loading: false,
    restriction: null,
    restrictionDismissed: false,
    clearRestriction: () => useSession.setState({ restriction: null, restrictionDismissed: true }),
    restore: jest.fn<() => Promise<void>>(async () => {}),
    logout: jest.fn<() => Promise<void>>(async () => {
      useSession.setState({
        token: null,
        user: null,
        loading: false,
        restriction: null,
        restrictionDismissed: false,
      });
    }),
    setSession: jest.fn<(token: string, user: User, refreshToken?: string) => Promise<void>>(async (token, user) => {
      useSession.setState({
        token,
        user,
        loading: false,
        restriction: resolveUserRestriction(user),
        restrictionDismissed: false,
      });
    }),
  });
  useListings.setState({
    listings: [],
    loading: false,
    load: jest.fn<() => Promise<void>>(async () => {}),
    create: jest.fn(async () => {}),
  });
  useChat.getState().reset();
});

test('shows empty listing state', async () => {
  render(<App />);
  await waitFor(() => expect(screen.getByText('Chưa có tin đăng.')).toBeTruthy());
});

test('pending account can browse and open profile but cannot publish', async () => {
  routes({ '/profile/me': profile });
  useSession.setState({
    token: 'pending',
    user: {
      id: '1',
      name: 'Pending',
      role: 'member',
      email: 'pending@uni.edu.vn',
      studentId: 'pending',
      roles: [],
      emailVerified: true,
      profileApproved: false,
      accountStatus: 'CHO_KICH_HOAT',
    },
    loading: false,
  });
  render(<App />);
  expect(await screen.findByText('Chưa có tin đăng.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đăng tin' }).props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByRole('button', { name: 'Hồ sơ' }));
  expect(await screen.findByText('Bạn vẫn xem được mặt hàng và sửa hồ sơ. Cần được duyệt trước khi giao dịch.')).toBeTruthy();
  expect(screen.getByText('Hồ sơ chờ duyệt')).toBeTruthy();
});

test('saving profile identity moves it to pending review', async () => {
  routes({ '/profile/me': { ...profile, profileStatus: 'DA_DUYET', profileApproved: true, accountStatus: 'HOAT_DONG' } });
  useSession.setState({ token: 'token', user: { id: '1', name: 'Pending', role: 'member', email: 'pending@uni.edu.vn', studentId: 'pending', roles: ['MEMBER'], emailVerified: true, profileApproved: true, accountStatus: 'HOAT_DONG' }, loading: false });
  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Hồ sơ' }));
  fireEvent.press(await screen.findByTestId('profile-edit'));
  routes({ '/profile/me': profile });
  fireEvent.press(screen.getByTestId('profile-save'));
  expect(await screen.findByText('Đã lưu. Thông tin định danh đang chờ kiểm duyệt.')).toBeTruthy();
  expect(screen.getByText('Hồ sơ chờ duyệt')).toBeTruthy();
});

test('approved profile still shows the rejection reason of a rejected update (UC-02)', async () => {
  routes({
    '/profile/me': {
      ...profile,
      profileApproved: true,
      profileStatus: 'DA_DUYET',
      rejectReason: 'Ảnh thẻ mờ, không đọc được MSSV.',
      accountStatus: 'HOAT_DONG',
    },
  });
  useSession.setState({ token: 'token', user: { id: '1', name: 'Pending', role: 'member', email: 'pending@uni.edu.vn', studentId: 'pending', roles: ['MEMBER'], emailVerified: true, profileApproved: true, accountStatus: 'HOAT_DONG' }, loading: false });
  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Hồ sơ' }));
  expect(await screen.findByText('Lý do từ chối: Ảnh thẻ mờ, không đọc được MSSV.')).toBeTruthy();
  expect(screen.getAllByText('Hồ sơ đã duyệt').length).toBeGreaterThan(0);
});

test('reloading the profile clears a stale restriction banner (UC-03)', async () => {
  routes({ '/profile/me': { ...profile, profileApproved: true, profileStatus: 'DA_DUYET', accountStatus: 'BI_KHOA' } });
  useSession.setState({
    token: 'token',
    user: {
      id: '1', name: 'Pending', role: 'member', email: 'pending@uni.edu.vn', studentId: 'pending', roles: [],
      emailVerified: true, profileApproved: true, accountStatus: 'BI_KHOA',
      restriction: {
        accountStatus: 'BI_KHOA', lockType: 'KHOA_TAM_THOI', reason: 'Vi phạm nội quy',
        lockedUntil: null, appealable: false, reputationScore: 45,
        message: 'Tài khoản của bạn đang bị khóa tạm thời. Các chức năng giao dịch tạm thời bị giới hạn.',
      },
    },
    loading: false,
    restriction: resolveUserRestriction(useSession.getState().user),
  });
  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Hồ sơ' }));
  expect(await screen.findByTestId('restricted-account-notice')).toBeTruthy();

  // Moderation đã mở khóa: /auth/me trả tài khoản hoạt động bình thường, banner phải biến mất sau khi tải lại.
  act(() => {
    useSession.setState({
      user: { id: '1', name: 'Pending', role: 'member', email: 'pending@uni.edu.vn', studentId: 'pending', roles: ['MEMBER'], emailVerified: true, profileApproved: true, accountStatus: 'HOAT_DONG' },
    });
  });
  routes({ '/profile/me': { ...profile, profileApproved: true, profileStatus: 'DA_DUYET', accountStatus: 'HOAT_DONG' } });
  const scrollView = screen.getByTestId('profile-scroll');
  await act(async () => {
    await scrollView.props.refreshControl.props.onRefresh();
  });
  await waitFor(() => expect(screen.queryByTestId('restricted-account-notice')).toBeNull());
  expect(useSession.getState().restriction).toBeNull();
});

test('changes email after verifying the OTP and reports a wrong code', async () => {
  routes({ '/profile/me': { ...profile, profileApproved: true, profileStatus: 'DA_DUYET', accountStatus: 'HOAT_DONG' } });
  useSession.setState({ token: 'token', user: { id: '1', name: 'Pending', role: 'member', email: 'pending@uni.edu.vn', studentId: 'pending', roles: ['MEMBER'], emailVerified: true, profileApproved: true, accountStatus: 'HOAT_DONG' }, loading: false });
  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Hồ sơ' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Cài đặt tài khoản' }));
  fireEvent.press(await screen.findByTestId('settings-change-email-row'));
  fireEvent.changeText(await screen.findByTestId('settings-password'), 'mat khau hien tai');
  fireEvent.changeText(screen.getByTestId('settings-email'), 'moi@uni.edu.vn');
  jest.mocked(api).mockResolvedValueOnce({ challengeId: 'c1', expiresIn: 300, resendAfter: 60, message: 'Đã gửi mã tới email mới.' });
  fireEvent.press(screen.getByTestId('settings-request'));
  expect(await screen.findByText('Đã gửi mã tới email mới.')).toBeTruthy();
  fireEvent.changeText(screen.getByTestId('settings-otp'), '111111');
  jest.mocked(api).mockRejectedValueOnce(new Error('Mã xác minh không đúng.'));
  fireEvent.press(screen.getByTestId('settings-verify'));
  expect(await screen.findByText('Mã xác minh không đúng.')).toBeTruthy();
  fireEvent.changeText(screen.getByTestId('settings-otp'), '123456');
  jest.mocked(api).mockResolvedValueOnce(undefined);
  fireEvent.press(screen.getByTestId('settings-verify'));
  expect(await screen.findByText('Đã đổi email. Lần đăng nhập sau dùng email mới.')).toBeTruthy();
});

test('requires inventory item, title, description, price and photo before publishing listing', async () => {
  useSession.setState({
    token: 'token',
    user: {
      id: '1',
      name: 'Test',
      role: 'member',
      email: 'test@uni.edu.vn',
      studentId: 'test',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
  });
  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Đăng tin' }));
  await waitFor(() => expect(screen.getByTestId('listing-title-input')).toBeTruthy());
  await waitFor(() => expect(screen.getByTestId('inventory-picker-empty')).toBeTruthy());
  fireEvent.press(screen.getByTestId('submit-publish-listing'));
  expect(
    await screen.findByText('Vui lòng chọn ít nhất 1 đồ vật khả dụng từ Kho đồ cá nhân.'),
  ).toBeTruthy();
  expect(screen.getByText('Vui lòng nhập tiêu đề tin đăng.')).toBeTruthy();
});

test('signup blocks mismatched passwords then verifies OTP with an explicit success screen', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  mockedApi.mockResolvedValueOnce({ challengeId: 'signup-test', expiresIn: 300, resendAfter: 60, message: 'Đã gửi mã.' });
  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Đăng nhập' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Đăng ký' }));
  fireEvent.changeText(await screen.findByLabelText('Email'), 'an@truong.edu.vn');
  fireEvent.changeText(screen.getByLabelText('Họ tên'), 'Nguyễn An');
  fireEvent.changeText(screen.getByLabelText('MSSV'), '123456');
  fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'River!8');
  fireEvent.changeText(screen.getByLabelText('Xác nhận mật khẩu mới'), 'River!8');
  fireEvent.press(screen.getByTestId('auth-submit'));
  expect(await screen.findByText('Mật khẩu mới cần từ 8 đến 128 ký tự.')).toBeTruthy();
  expect(mockedApi).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'River!82');
  fireEvent.changeText(screen.getByLabelText('Xác nhận mật khẩu mới'), 'khong khop');
  fireEvent.press(screen.getByTestId('auth-submit'));
  expect(await screen.findByText('Mật khẩu xác nhận chưa khớp.')).toBeTruthy();
  expect(mockedApi).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Xác nhận mật khẩu mới'), 'River!82');
  fireEvent.press(screen.getByTestId('auth-submit'));
  expect(await screen.findByTestId('auth-otp')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Gửi lại sau 60s' }).props.accessibilityState.disabled).toBe(true);
  mockedApi.mockRejectedValueOnce(new Error('Mã không hợp lệ.'));
  fireEvent.changeText(screen.getByTestId('auth-otp'), '111111');
  fireEvent.press(screen.getByTestId('auth-submit'));
  expect(await screen.findByText('Mã không hợp lệ.')).toBeTruthy();
  mockedApi.mockResolvedValueOnce({ resetToken: null });
  fireEvent.changeText(screen.getByTestId('auth-otp'), '123456');
  fireEvent.press(screen.getByTestId('auth-submit'));
  expect(await screen.findByText('Hoàn tất')).toBeTruthy();
  fireEvent.press(screen.getByTestId('auth-success-continue'));
  expect(await screen.findByTestId('login-submit')).toBeTruthy();
});

test('locked BI_KHOA account can sign in with limited permissions on listings and profile (UC-03 3.2)', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  mockedApi.mockResolvedValueOnce({
    token: 'locked-mobile-token',
    refreshToken: 'locked-mobile-refresh',
    user: {
      id: 'u-locked',
      name: 'Trần B',
      email: 'locked@truong.edu.vn',
      studentId: '22120999',
      role: 'member',
      roles: [],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'BI_KHOA',
      restriction: {
        accountStatus: 'BI_KHOA',
        lockType: 'KHOA_VINH_VIEN',
        reason: 'Điểm uy tín giảm xuống ngưỡng 30',
        lockedUntil: null,
        appealable: true,
        reputationScore: 30,
        message: 'Tài khoản bị khóa vĩnh viễn.',
      },
    },
  });

  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Đăng nhập' }));
  fireEvent.changeText(await screen.findByTestId('login-email'), 'locked@truong.edu.vn');
  fireEvent.changeText(screen.getByTestId('login-password'), 'Cau mat khau rieng 123!');
  fireEvent.press(screen.getByTestId('login-submit'));

  // ListingsScreen: shows restriction notice + FR-12 appeal guidance, disables publish, hides pending approval notice
  expect(await screen.findByTestId('restricted-account-notice')).toBeTruthy();
  expect(screen.getByText('Tài khoản bị khóa vĩnh viễn')).toBeTruthy();
  expect(screen.getByText('Lý do: Điểm uy tín giảm xuống ngưỡng 30')).toBeTruthy();
  expect(screen.getByText('Điểm uy tín: 30')).toBeTruthy();
  expect(
    screen.getByText('Bạn có quyền gửi khiếu nại kèm bằng chứng tới Kiểm duyệt viên để được xem xét lại.'),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đăng tin' }).props.accessibilityState.disabled).toBe(true);
  expect(
    screen.queryByText('Tài khoản đang chờ hoàn tất xác minh hoặc duyệt hồ sơ. Bạn vẫn có thể xem các mặt hàng công khai.'),
  ).toBeNull();

  // Navigate to ProfileScreen: shows restriction notice, hides pending notice, disables edit but keeps account settings and reload enabled
  routes({ '/profile/me': { ...profile, accountStatus: 'BI_KHOA' } });
  fireEvent.press(screen.getByRole('button', { name: 'Hồ sơ' }));
  expect(await screen.findByText('Hồ sơ của bạn')).toBeTruthy();
  expect(screen.getByTestId('restricted-account-notice')).toBeTruthy();
  expect(
    screen.queryByText('Bạn vẫn xem được mặt hàng và sửa hồ sơ. Cần được duyệt trước khi giao dịch.'),
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Cập nhật hồ sơ' }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Trung tâm trợ giúp' }).props.accessibilityState?.disabled).not.toBe(true);

  // Tài khoản bị khóa vẫn phải mở được Cài đặt để đăng xuất (qua hộp thoại xác nhận).
  expect(screen.getByRole('button', { name: 'Cài đặt tài khoản' }).props.accessibilityState.disabled).toBe(false);
  fireEvent.press(screen.getByRole('button', { name: 'Cài đặt tài khoản' }));
  expect(await screen.findByText('Cài đặt tài khoản')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đăng xuất' }).props.accessibilityState.disabled).toBe(false);
  fireEvent.press(screen.getByRole('button', { name: 'Đăng xuất' }));
  expect(await screen.findByTestId('settings-logout-sheet')).toBeTruthy();
  fireEvent.press(screen.getByTestId('settings-logout-confirm'));
  expect(await screen.findByRole('button', { name: 'Đăng nhập' })).toBeTruthy();
});

test('renders temporary lock details on 403 ACCOUNT_RESTRICTED login without duplicate error notice and dismisses', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  const tempRestriction: AccountRestriction = {
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_TAM_THOI',
    reason: 'Vi phạm quy định giao dịch',
    lockedUntil: '2026-12-02T10:00:00Z',
    appealable: false,
    reputationScore: 45,
    message: 'Tài khoản của bạn đang tạm khóa trong 14 ngày.',
  };
  mockedApi.mockImplementationOnce(async () => {
    useSession.setState({
      token: null,
      user: null,
      loading: false,
      restriction: tempRestriction,
      restrictionDismissed: false,
    });
    throw new RestrictedAccountError(tempRestriction.message, tempRestriction);
  });

  render(<App />);
  fireEvent.press(screen.getByRole('button', { name: 'Đăng nhập' }));
  fireEvent.changeText(await screen.findByTestId('login-email'), 'locked@truong.edu.vn');
  fireEvent.changeText(screen.getByTestId('login-password'), 'Cau mat khau rieng 123!');
  fireEvent.press(screen.getByTestId('login-submit'));

  expect(await screen.findByTestId('restricted-account-notice')).toBeTruthy();
  expect(screen.getByText('Tài khoản đang bị khóa tạm thời')).toBeTruthy();
  expect(screen.getByText('Lý do: Vi phạm quy định giao dịch')).toBeTruthy();
  expect(screen.getByText(/Mở khóa sau:/)).toBeTruthy();
  expect(screen.getByText('Điểm uy tín: 45')).toBeTruthy();
  expect(
    screen.queryByText('Bạn có quyền gửi khiếu nại kèm bằng chứng tới Kiểm duyệt viên để được xem xét lại.'),
  ).toBeNull();
  expect(screen.getAllByText('Tài khoản của bạn đang tạm khóa trong 14 ngày.')).toHaveLength(1);

  fireEvent.press(screen.getByTestId('dismiss-restriction'));
  await waitFor(() => expect(screen.queryByTestId('restricted-account-notice')).toBeNull());
});

test('clears stale restriction when submitting a new login attempt for another account', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  useSession.setState({
    token: null,
    user: null,
    loading: false,
    restriction: {
      accountStatus: 'VO_HIEU_HOA',
      lockType: null,
      reason: null,
      lockedUntil: null,
      appealable: false,
      reputationScore: null,
      message: 'Tài khoản này đang bị hạn chế truy cập.',
    },
    restrictionDismissed: false,
  });
  mockedApi.mockRejectedValueOnce(new Error('Sai email hoặc mật khẩu.'));

  render(<App />);
  expect(await screen.findByText('Tài khoản đang bị hạn chế')).toBeTruthy();

  fireEvent.press(screen.getByRole('button', { name: 'Đăng nhập' }));
  expect(await screen.findByTestId('restricted-account-notice')).toBeTruthy();

  fireEvent.changeText(screen.getByTestId('login-email'), 'other@truong.edu.vn');
  fireEvent.changeText(screen.getByTestId('login-password'), 'Cau mat khau rieng 123!');
  fireEvent.press(screen.getByTestId('login-submit'));

  expect(await screen.findByText('Sai email hoặc mật khẩu.')).toBeTruthy();
  expect(screen.queryByTestId('restricted-account-notice')).toBeNull();
});

test('password change clears restriction and resets navigation stack to Login without leaving Profile behind', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  routes({ '/profile/me': { ...profile, profileApproved: true, profileStatus: 'DA_DUYET', accountStatus: 'HOAT_DONG' } });
  useSession.setState({
    token: 'active-token',
    user: {
      id: '1',
      name: 'Active User',
      role: 'member',
      email: 'active@uni.edu.vn',
      studentId: '22120001',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
    restriction: {
      accountStatus: 'BI_KHOA',
      lockType: 'KHOA_TAM_THOI',
      reason: 'Stale banner',
      lockedUntil: null,
      appealable: false,
      reputationScore: 45,
      message: 'Stale banner',
    },
    restrictionDismissed: true,
  });

  render(<App />);
  fireEvent.press(await screen.findByRole('button', { name: 'Hồ sơ' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Cài đặt tài khoản' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Đổi mật khẩu' }));
  fireEvent.changeText(await screen.findByLabelText('Mật khẩu hiện tại'), 'old password');
  fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'River!82');
  fireEvent.changeText(screen.getByLabelText('Xác nhận mật khẩu mới'), 'River!82');
  fireEvent.press(screen.getByTestId('auth-submit'));

  expect(await screen.findByText('Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.')).toBeTruthy();
  expect(useSession.getState().restriction).toBeNull();
  expect(useSession.getState().restrictionDismissed).toBe(false);

  fireEvent.press(screen.getByTestId('auth-success-continue'));
  expect(await screen.findByTestId('login-submit')).toBeTruthy();
  expect(screen.queryByTestId('restricted-account-notice')).toBeNull();
  expect(screen.queryByText('Hồ sơ của bạn')).toBeNull();
});

test('mid-flow 401 during password change switches back action to Login instead of empty Profile', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  useSession.setState({
    token: 'active-token',
    user: {
      id: '1',
      name: 'Active User',
      role: 'member',
      email: 'active@uni.edu.vn',
      studentId: '22120001',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
  });
  mockedApi.mockImplementation((async (path: string) => {
    if (path === '/profile/me') return { ...profile, profileApproved: true, profileStatus: 'DA_DUYET', accountStatus: 'HOAT_DONG' };
    if (path === '/auth/me') return useSession.getState().user;
    if (path === '/auth/password/change') {
      useSession.setState({ token: null, user: null, loading: false, restriction: null, restrictionDismissed: false });
      throw new Error('Phiên đã hết hạn.');
    }
    return [];
  }) as never);

  render(<App />);
  fireEvent.press(await screen.findByRole('button', { name: 'Hồ sơ' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Cài đặt tài khoản' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Đổi mật khẩu' }));
  expect(await screen.findByRole('button', { name: 'Về hồ sơ' })).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Mật khẩu hiện tại'), 'old password');
  fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'River!82');
  fireEvent.changeText(screen.getByLabelText('Xác nhận mật khẩu mới'), 'River!82');
  fireEvent.press(screen.getByTestId('auth-submit'));

  expect(await screen.findByText('Phiên đã hết hạn.')).toBeTruthy();
  const backToLogin = await screen.findByRole('button', { name: 'Về đăng nhập' });
  fireEvent.press(backToLogin);
  expect(await screen.findByTestId('login-submit')).toBeTruthy();
  expect(screen.queryByText('Hồ sơ của bạn')).toBeNull();
});

test('password reset clears stale restriction before returning to Login', async () => {
  const mockedApi = jest.mocked(api);
  mockedApi.mockReset();
  mockedApi
    .mockResolvedValueOnce({ challengeId: 'reset-1', expiresIn: 300, resendAfter: 60, message: 'Đã gửi mã.' })
    .mockResolvedValueOnce({ resetToken: 'grant-1' })
    .mockResolvedValueOnce(undefined);
  useSession.setState({
    token: null,
    user: null,
    loading: false,
    restriction: {
      accountStatus: 'BI_KHOA',
      lockType: 'KHOA_TAM_THOI',
      reason: 'Stale lock notice',
      lockedUntil: null,
      appealable: false,
      reputationScore: 45,
      message: 'Stale lock notice',
    },
    restrictionDismissed: false,
  });

  render(<App />);
  fireEvent.press(await screen.findByRole('button', { name: 'Đăng nhập' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Quên mật khẩu' }));
  fireEvent.changeText(await screen.findByTestId('auth-email'), 'locked@truong.edu.vn');
  fireEvent.press(screen.getByTestId('auth-submit'));
  fireEvent.changeText(await screen.findByTestId('auth-otp'), '123456');
  fireEvent.press(screen.getByTestId('auth-submit'));
  fireEvent.changeText(await screen.findByLabelText('Mật khẩu mới'), 'River!82');
  fireEvent.changeText(screen.getByLabelText('Xác nhận mật khẩu mới'), 'River!82');
  fireEvent.press(screen.getByTestId('auth-submit'));

  expect(await screen.findByText('Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.')).toBeTruthy();
  expect(useSession.getState().restriction).toBeNull();
  fireEvent.press(screen.getByTestId('auth-success-continue'));
  expect(await screen.findByTestId('login-submit')).toBeTruthy();
  expect(screen.queryByTestId('restricted-account-notice')).toBeNull();
});

test('clears useChat cache when useSession logs out or switches accounts', async () => {
  const buyerAccount: User = {
    id: 'buyer-1',
    name: 'Nguyễn Văn Mua',
    role: 'member',
    email: 'buyer@uni.edu.vn',
    studentId: '22120001',
    roles: ['MEMBER'],
    emailVerified: true,
    profileApproved: true,
    accountStatus: 'HOAT_DONG',
  };
  const sellerAccount: User = {
    id: 'seller-2',
    name: 'Trần Thị Bán',
    role: 'member',
    email: 'seller@uni.edu.vn',
    studentId: '22120002',
    roles: ['MEMBER'],
    emailVerified: true,
    profileApproved: true,
    accountStatus: 'HOAT_DONG',
  };

  const sampleConv = {
    id: 'conv-cache-1',
    currentUserId: buyerAccount.id,
    listing: null,
    listingId: 'listing-1',
    listingTitle: 'Đèn học LED',
    listingPrice: 90000,
    listingType: 'BAN_LE' as const,
    listingStatus: 'CONG_KHAI' as const,
    buyer: { id: buyerAccount.id, name: buyerAccount.name },
    buyerId: buyerAccount.id,
    buyerName: buyerAccount.name,
    seller: { id: sellerAccount.id, name: sellerAccount.name },
    sellerId: sellerAccount.id,
    sellerName: sellerAccount.name,
    counterpartyId: sellerAccount.id,
    counterpartyName: sellerAccount.name,
    counterpartyStatus: 'HOAT_DONG',
    counterpartyRestricted: false,
    agreedPrice: null,
    agreedOfferId: null,
    pendingOfferId: null,
    pendingOfferPrice: null,
    pendingOfferSenderId: null,
    reservationNotice: null,
    lastMessage: null,
    canSendMessage: true,
    canMakeOffer: true,
    restrictionReason: null,
    messages: [],
    version: 1,
    createdAt: '2026-11-26T04:00:00Z',
    updatedAt: '2026-11-26T04:00:00Z',
  };

  await useSession.getState().setSession('buyer-token', buyerAccount);
  useChat.setState({
    conversations: [sampleConv],
    detailsById: { [sampleConv.id]: sampleConv },
    pendingMessagesByConversation: {
      [sampleConv.id]: [
        {
          clientMessageId: 'cmsg-pending-1',
          conversationId: sampleConv.id,
          content: 'Chào bạn',
          status: 'failed',
          createdAt: '2026-11-26T04:01:00Z',
        },
      ],
    },
  });

  expect(useChat.getState().conversations).toHaveLength(1);
  expect(useChat.getState().detailsById[sampleConv.id]).toBeTruthy();

  await useSession.getState().logout();
  expect(useChat.getState().conversations).toEqual([]);
  expect(useChat.getState().detailsById).toEqual({});
  expect(useChat.getState().pendingMessagesByConversation).toEqual({});

  await useSession.getState().setSession('buyer-token-2', buyerAccount);
  useChat.setState({
    conversations: [sampleConv],
    detailsById: { [sampleConv.id]: sampleConv },
    pendingMessagesByConversation: {
      [sampleConv.id]: [
        {
          clientMessageId: 'cmsg-pending-2',
          conversationId: sampleConv.id,
          content: 'Hỏi lại',
          status: 'sending',
          createdAt: '2026-11-26T04:02:00Z',
        },
      ],
    },
  });

  await useSession.getState().setSession('seller-token', sellerAccount);
  expect(useChat.getState().conversations).toEqual([]);
  expect(useChat.getState().detailsById).toEqual({});
  expect(useChat.getState().pendingMessagesByConversation).toEqual({});
});

test('allows quick logout directly from Profile header with confirmation sheet', async () => {
  routes({ '/profile/me': { ...profile, profileApproved: true, profileStatus: 'DA_DUYET', accountStatus: 'HOAT_DONG' } });
  useSession.setState({
    token: 'active-token',
    user: {
      id: '1',
      name: 'Active User',
      role: 'member',
      email: 'active@uni.edu.vn',
      studentId: '22120001',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
  });

  render(<App />);
  fireEvent.press(await screen.findByRole('button', { name: 'Hồ sơ' }));
  fireEvent.press(await screen.findByTestId('profile-header-logout'));
  expect(await screen.findByTestId('profile-logout-confirm')).toBeTruthy();

  fireEvent.press(screen.getByTestId('profile-logout-confirm'));
  await waitFor(() => expect(useSession.getState().token).toBeNull());
  expect(await screen.findByRole('button', { name: 'Đăng nhập' })).toBeTruthy();
});

test('masks sensitive PII on Profile by default and toggles reveal', async () => {
  routes({
    '/profile/me': {
      ...profile,
      email: 'an.seller@gm.uit.edu.vn',
      studentId: '22520001',
      phone: '0901234589',
      profileApproved: true,
      profileStatus: 'DA_DUYET',
      accountStatus: 'HOAT_DONG',
    },
  });
  useSession.setState({
    token: 'active-token',
    user: {
      id: '1',
      name: 'Nguyễn Văn An',
      role: 'member',
      email: 'an.seller@gm.uit.edu.vn',
      studentId: '22520001',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
  });

  render(<App />);
  fireEvent.press(await screen.findByRole('button', { name: 'Hồ sơ' }));
  expect(await screen.findByTestId('profile-email-value')).toHaveTextContent('an*****@gm.uit.edu.vn');
  expect(screen.getByTestId('profile-student-id-value')).toHaveTextContent('2252••••');
  expect(screen.getByTestId('profile-phone-value')).toHaveTextContent('090•••••89');

  fireEvent.press(screen.getByTestId('profile-privacy-toggle'));
  expect(screen.getByTestId('profile-email-value')).toHaveTextContent('an.seller@gm.uit.edu.vn');
  expect(screen.getByTestId('profile-student-id-value')).toHaveTextContent('22520001');
  expect(screen.getByTestId('profile-phone-value')).toHaveTextContent('0901234589');
});

test('tapping avatar opens crop picker, uploads immediately, and supports removal', async () => {
  routes({
    '/profile/me': {
      ...profile,
      profileApproved: true,
      profileStatus: 'DA_DUYET',
      accountStatus: 'HOAT_DONG',
    },
  });
  useSession.setState({
    token: 'active-token',
    user: {
      id: '1',
      name: 'Active User',
      role: 'member',
      email: 'active@uni.edu.vn',
      studentId: '22120001',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
  });

  const permSpy = jest
    .spyOn(ImagePicker, 'requestMediaLibraryPermissionsAsync')
    .mockResolvedValueOnce({
      granted: true,
      status: 'granted',
      canAskAgain: true,
      expires: 'never',
      accessPrivileges: 'all',
    } as ImagePicker.MediaLibraryPermissionResponse);
  const libSpy = jest.spyOn(ImagePicker, 'launchImageLibraryAsync').mockResolvedValueOnce({
    canceled: false,
    assets: [
      {
        uri: 'file:///cropped-avatar.jpg',
        fileName: 'cropped-avatar.jpg',
        mimeType: 'image/jpeg',
        fileSize: 25000,
        width: 400,
        height: 400,
      },
    ],
  });
  jest.mocked(apiMultipart).mockResolvedValueOnce({
    avatarUrl: '/api/v1/avatars/1?v=12345',
    updatedAt: '2026-12-06T16:00:00Z',
  });

  try {
    render(<App />);
    fireEvent.press(await screen.findByRole('button', { name: 'Hồ sơ' }));
    fireEvent.press(await screen.findByTestId('profile-avatar-btn'));
    fireEvent.press(await screen.findByTestId('avatar-option-library'));

    await waitFor(() =>
      expect(libSpy).toHaveBeenCalledWith(
        expect.objectContaining({ allowsEditing: true, aspect: [1, 1] }),
      ),
    );
    expect(await screen.findByText('Đã cập nhật ảnh đại diện.')).toBeTruthy();
    expect(useSession.getState().user?.avatarUrl).toBe('/api/v1/avatars/1?v=12345');

    // Removing avatar clears session avatarUrl immediately
    fireEvent.press(screen.getByTestId('profile-avatar-btn'));
    fireEvent.press(await screen.findByTestId('avatar-option-remove'));
    expect(await screen.findByText('Đã gỡ ảnh đại diện.')).toBeTruthy();
    expect(useSession.getState().user?.avatarUrl).toBeNull();
  } finally {
    permSpy.mockRestore();
    libSpy.mockRestore();
  }
});
