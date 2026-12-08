import React from 'react';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSession, type User } from '../auth/session';
import { HELP_ARTICLES, HELP_CATEGORIES } from '../help/helpContent';
import HelpCenterScreen from './HelpCenterScreen';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockRouteParams: { initialTab?: 'faq' | 'support'; initialCategory?: string } = {};

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native') as Record<string, unknown>;
  return {
    ...actual,
    useNavigation: () => ({
      navigate: mockNavigate,
      goBack: mockGoBack,
      canGoBack: () => true,
    }),
    useRoute: () => ({ params: mockRouteParams }),
  };
});

const activeUser: User = {
  id: 'u-1',
  name: 'Nguyễn Minh An',
  email: 'an@gm.uit.edu.vn',
  studentId: '22520001',
  role: 'member',
  roles: ['MEMBER'],
  emailVerified: true,
  profileApproved: true,
  accountStatus: 'HOAT_DONG',
};

describe('HelpCenterScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete mockRouteParams.initialTab;
    delete mockRouteParams.initialCategory;
    useSession.setState({
      token: 'jwt-1',
      user: activeUser,
      loading: false,
      restriction: null,
      restrictionDismissed: false,
    });
  });

  test('hiển thị đầy đủ danh mục, tìm kiếm không dấu chính xác và mở câu trả lời', () => {
    render(<HelpCenterScreen />);

    expect(screen.getByTestId('help-result-count').props.children).toEqual([
      HELP_ARTICLES.length,
      ' hướng dẫn',
    ]);
    for (const cat of HELP_CATEGORIES) {
      expect(screen.getByTestId(`help-cat-${cat.id}`)).toBeTruthy();
    }

    fireEvent.changeText(screen.getByTestId('help-search-input'), 'ma 6 chu so');
    expect(screen.getByTestId('help-article-ho-code-6-digits')).toBeTruthy();

    fireEvent.press(screen.getByTestId('help-article-ho-code-6-digits'));
    expect(screen.getByText(/Mã 6 chữ số dùng một lần để xác nhận đã nhận đồ/)).toBeTruthy();

    fireEvent.press(screen.getByTestId('help-search-clear'));
    fireEvent.press(screen.getByTestId('help-cat-reputation'));
    expect(screen.getByTestId('help-article-rep-scoring')).toBeTruthy();
    expect(screen.queryByTestId('help-article-acc-activation')).toBeNull();
  });

  test('chuyển sang tab Chăm sóc khách hàng hiển thị chẩn đoán tài khoản, tình huống và lối tắt', () => {
    render(<HelpCenterScreen />);

    fireEvent.press(screen.getByText('Chăm sóc khách hàng'));
    expect(screen.getByTestId('support-diagnostic-card')).toBeTruthy();
    expect(screen.getByText('Đang hoạt động')).toBeTruthy();
    expect(screen.getByTestId('support-scenario-sup-dispute')).toBeTruthy();

    fireEvent.press(screen.getByTestId('support-shortcut-orders'));
    expect(mockNavigate).toHaveBeenCalledWith('Orders', { initialRole: 'ALL' });

    fireEvent.press(screen.getByTestId('support-shortcut-chat'));
    expect(mockNavigate).toHaveBeenCalledWith('Conversations');
  });
});
