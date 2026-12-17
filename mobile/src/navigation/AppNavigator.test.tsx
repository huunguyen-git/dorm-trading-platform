import React from 'react';
import { beforeEach, afterEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useSession } from '../auth/session';
import { useNotificationsHub } from '../notifications/store';
import AppNavigator from './AppNavigator';

const mockNavigate = jest.fn();
let capturedOnStateChange: ((state: unknown) => void) | undefined;
let capturedOnReady: (() => void) | undefined;
let mockRootState: unknown = {
  index: 0,
  routes: [{ name: 'Listings' }],
};

jest.mock('@react-navigation/native', () => {
  const ReactMod = require('react');
  return {
    NavigationContainer: ({
      children,
      onStateChange,
      onReady,
    }: {
      children: React.ReactNode;
      onStateChange?: (state: unknown) => void;
      onReady?: () => void;
    }) => {
      capturedOnStateChange = onStateChange;
      capturedOnReady = onReady;
      const onReadyRef = ReactMod.useRef(onReady);
      onReadyRef.current = onReady;
      ReactMod.useEffect(() => {
        onReadyRef.current?.();
      }, []);
      return ReactMod.createElement(ReactMod.Fragment, null, children);
    },
    useNavigationContainerRef: () => ({
      isReady: () => true,
      navigate: mockNavigate,
      getRootState: () => mockRootState,
    }),
  };
});

jest.mock('@react-navigation/native-stack', () => {
  const ReactMod = require('react');
  const { View } = require('react-native');
  return {
    createNativeStackNavigator: () => ({
      Navigator: ({ children }: { children?: React.ReactNode }) =>
        ReactMod.createElement(View, { testID: 'mock-stack-navigator' }, children),
      Screen: ({ name }: { name: string }) =>
        ReactMod.createElement(View, { testID: `mock-screen-${name}` }),
    }),
  };
});

jest.mock('expo-status-bar', () => ({
  StatusBar: () => null,
}));

jest.mock('../api/client', () => ({
  api: jest.fn(async () => ({
    unreadNotifications: 0,
    unreadMessages: 0,
    pendingOrdersCount: 0,
    pendingTransactionsCount: 0,
    pendingSellerRequestsCount: 0,
    latestNotification: null,
    latestUnreadMessage: null,
  })),
}));

jest.mock('../screens/NotificationsScreen', () => () => null);
jest.mock('../screens/ListingsScreen', () => () => null);
jest.mock('../screens/AuthFlowScreen', () => () => null);
jest.mock('../screens/LoginScreen', () => () => null);
jest.mock('../screens/ListingScreen', () => () => null);
jest.mock('../screens/CreateListingScreen', () => () => null);
jest.mock('../screens/MyListingsScreen', () => () => null);
jest.mock('../screens/EditListingScreen', () => () => null);
jest.mock('../screens/ProfileScreen', () => () => null);
jest.mock('../screens/SettingsScreen', () => () => null);
jest.mock('../screens/HelpCenterScreen', () => () => null);
jest.mock('../screens/InventoryListScreen', () => () => null);
jest.mock('../screens/InventoryDetailScreen', () => () => null);
jest.mock('../screens/InventoryFormScreen', () => () => null);
jest.mock('../screens/TransactionsScreen', () => () => null);
jest.mock('../screens/TransactionDetailScreen', () => () => null);
jest.mock('../screens/ReservationRequestScreen', () => () => null);
jest.mock('../screens/OrdersScreen', () => () => null);
jest.mock('../screens/OrderDetailScreen', () => () => null);
jest.mock('../screens/ConversationsScreen', () => () => null);
jest.mock('../screens/ChatScreen', () => () => null);
jest.mock('../screens/SellerReviewsScreen', () => () => null);
jest.mock('../screens/ReportScreen', () => () => null);
jest.mock('../screens/MyReviewsScreen', () => () => null);
jest.mock('../screens/ReviewComplaintScreen', () => () => null);

describe('AppNavigator floating notification banner & active chat suppression', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedOnStateChange = undefined;
    capturedOnReady = undefined;
    mockRootState = { index: 0, routes: [{ name: 'Listings' }] };
    act(() => {
      useSession.setState({ token: null, user: null, loading: false, restriction: null });
      useNotificationsHub.getState().reset();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationsHub.getState().reset();
    });
  });

  test('renders floating banner, navigates to target on tap, and dismisses cleanly', () => {
    render(<AppNavigator />);

    act(() => {
      useNotificationsHub.setState({
        inAppBanner: {
          id: 'notif-nav-1',
          title: 'Người bán đã giao hàng',
          body: 'Kiểm tra đồ và nhập mã xác nhận.',
          target: { screen: 'TransactionDetail', params: { orderId: 'order-88' } },
          seq: 1,
        },
      });
    });

    expect(screen.getByTestId('in-app-notification-banner')).toBeTruthy();
    expect(screen.getByText('Người bán đã giao hàng')).toBeTruthy();

    fireEvent.press(screen.getByTestId('in-app-notification-banner'));
    expect(mockNavigate).toHaveBeenCalledWith('TransactionDetail', { id: 'order-88' });
    expect(useNotificationsHub.getState().inAppBanner).toBeNull();
    expect(screen.queryByTestId('in-app-notification-banner')).toBeNull();

    // Dismiss button hides banner without navigating
    act(() => {
      useNotificationsHub.setState({
        inAppBanner: {
          id: 'notif-nav-2',
          title: 'Tin nhắn mới',
          body: 'Bạn có tin nhắn mới trong hộp thư.',
          target: { screen: 'Chat', params: { conversationId: 'conv-42' } },
          seq: 2,
        },
      });
    });
    expect(screen.getByTestId('in-app-notification-banner')).toBeTruthy();
    fireEvent.press(screen.getByTestId('in-app-notification-dismiss'));
    expect(useNotificationsHub.getState().inAppBanner).toBeNull();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  test('syncs activeChatConversationId and suppresses banner only for the open Chat conversation', () => {
    render(<AppNavigator />);
    expect(capturedOnReady).toBeDefined();
    expect(useNotificationsHub.getState().activeChatConversationId).toBeNull();

    // Navigate into Chat for conv-10
    act(() => {
      capturedOnStateChange?.({
        index: 1,
        routes: [
          { name: 'Listings' },
          { name: 'Chat', params: { conversationId: 'conv-10' } },
        ],
      });
    });
    expect(useNotificationsHub.getState().activeChatConversationId).toBe('conv-10');

    // Banner for a DIFFERENT conversation conv-99 stays visible
    act(() => {
      useNotificationsHub.setState({
        inAppBanner: {
          id: 'msg-99',
          title: 'Tin nhắn mới',
          body: 'Bạn có tin nhắn mới từ người khác.',
          target: { screen: 'Chat', params: { conversationId: 'conv-99' } },
          seq: 1,
        },
      });
    });
    expect(screen.getByTestId('in-app-notification-banner')).toBeTruthy();

    // Banner for the CURRENTLY OPEN conv-10 is hidden & auto-dismissed
    act(() => {
      useNotificationsHub.setState({
        inAppBanner: {
          id: 'msg-10',
          title: 'Tin nhắn mới',
          body: 'Bạn có tin nhắn mới trong hội thoại này.',
          target: { screen: 'Chat', params: { conversationId: 'conv-10' } },
          seq: 2,
        },
      });
    });
    expect(screen.queryByTestId('in-app-notification-banner')).toBeNull();
    expect(useNotificationsHub.getState().inAppBanner).toBeNull();

    // Leaving Chat clears activeChatConversationId and allows conv-10 banners again
    act(() => {
      capturedOnStateChange?.({
        index: 0,
        routes: [{ name: 'Listings' }],
      });
    });
    expect(useNotificationsHub.getState().activeChatConversationId).toBeNull();

    act(() => {
      useNotificationsHub.setState({
        inAppBanner: {
          id: 'msg-10-after',
          title: 'Tin nhắn mới',
          body: 'Tin nhắn mới khi đã rời màn hình chat.',
          target: { screen: 'Chat', params: { conversationId: 'conv-10' } },
          seq: 3,
        },
      });
    });
    expect(screen.getByTestId('in-app-notification-banner')).toBeTruthy();
  });
});
