import React from 'react';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { WebView } from 'react-native-webview';
import { api } from '../api/client';
import { useSession, type User } from '../auth/session';
import { useChat } from '../chat/store';
import { GoogleMapCard } from '../components/GoogleMapCard';
import ListingFormContent from '../components/ListingFormContent';
import { NotificationBadge } from '../components/ui/NotificationBadge';
import { fetchInventoryItems } from '../inventory/api';
import type { InventoryItem } from '../inventory/types';
import { useNotificationsHub } from './store';
import { useOrders } from '../orders/store';
import ConversationsScreen from '../screens/ConversationsScreen';
import NotificationsScreen from '../screens/NotificationsScreen';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockNavigation = {
  navigate: mockNavigate,
  goBack: mockGoBack,
  addListener: jest.fn(() => () => {}),
};

jest.mock('@react-navigation/native', () => {
  const ReactMod = require('react');
  const actual = jest.requireActual('@react-navigation/native') as Record<string, unknown>;
  return {
    ...actual,
    useNavigation: () => mockNavigation,
    useFocusEffect: (cb: () => void) => {
      ReactMod.useEffect(() => cb(), [cb]);
    },
  };
});

jest.mock('../api/client', () => {
  const actual = jest.requireActual('../api/client') as Record<string, unknown>;
  return {
    ...actual,
    api: jest.fn(),
  };
});

jest.mock('../inventory/api', () => ({
  fetchInventoryItems: jest.fn(),
}));

const mockedApi = api as unknown as jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mockedFetchInventory = fetchInventoryItems as unknown as jest.Mock<() => Promise<InventoryItem[]>>;

const memberUser: User = {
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

describe('UX Upgrade: Badges, Notifications, Chat Cleanup, Default Photos & Google Maps', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
      useSession.setState({
        token: 'jwt-member-1',
        user: memberUser,
        loading: false,
        restriction: null,
        restrictionDismissed: false,
      });
      useOrders.getState().reset();
      useChat.getState().reset();
      useNotificationsHub.getState().reset();
    });
  });

  test('NotificationBadge formats numbers cleanly and caps at 99+', () => {
    const zeroTree = render(<NotificationBadge count={0} testID="badge-zero" />);
    expect(zeroTree.queryByTestId('badge-zero')).toBeNull();

    render(<NotificationBadge count={7} testID="badge-7" />);
    expect(screen.getByText('7')).toBeTruthy();

    render(<NotificationBadge count={128} testID="badge-cap" />);
    expect(screen.getByText('99+')).toBeTruthy();
  });

  test('GoogleMapCard renders locate and Google Maps action buttons', () => {
    const onLocate = jest.fn();
    render(
      <GoogleMapCard
        mode="explore"
        testID="map-card"
        latitude={10.8715}
        longitude={106.7972}
        markerLabel="Chung cư Bcons Suối Tiên"
        onPressCurrentLocation={onLocate}
      />,
    );

    expect(screen.getByText('Chung cư Bcons Suối Tiên')).toBeTruthy();
    expect(screen.getByText('Mở Google Maps')).toBeTruthy();
    fireEvent.press(screen.getByTestId('map-card-locate-btn'));
    expect(onLocate).toHaveBeenCalledTimes(1);
  });

  test('map labels round-trip as plain text and the bridge accepts only valid picker events', () => {
    const label = 'Điểm hẹn <sân A> & "Đợi nhé"';
    const zone = { code: 'KTX_A', name: label, group: 'KTX' as const, latitude: 10.88, longitude: 106.8 };
    const onSelectCoordinates = jest.fn();
    const onSelectZone = jest.fn();
    const map = () => <GoogleMapCard mode="picker" markerLabel={label} zones={[zone]}
      latitude={zone.latitude} longitude={zone.longitude}
      onSelectCoordinates={onSelectCoordinates} onSelectZone={onSelectZone} />;
    const view = render(map());
    const webView = () => view.UNSAFE_getByType(WebView).props;
    const { html, baseUrl } = webView().source;
    const match = /<script id="map-data" type="application\/json">([^<]+)<\/script>/.exec(html);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1])).toMatchObject({ markerLabel: label, zones: [{ name: label }] });
    expect(html).not.toContain(label);
    expect(html).toContain('popupLabel.textContent = data.markerLabel');
    expect(html).toContain('label.textContent = z.name');
    expect(webView().onShouldStartLoadWithRequest({ url: baseUrl })).toBe(true);
    expect(webView().onShouldStartLoadWithRequest({ url: 'https://example.test/' })).toBe(false);

    const fromMap = (value: unknown, url = baseUrl) =>
      webView().onMessage({ nativeEvent: { url, data: JSON.stringify(value) } });
    fromMap({ type: 'pick_location', latitude: 91, longitude: 106.8 });
    fromMap({ type: 'pick_location', latitude: 10.88, longitude: 106.8 }, 'https://example.test/');
    fromMap({ type: 'select_zone', code: 'OTHER' });
    expect(onSelectCoordinates).not.toHaveBeenCalled();
    expect(onSelectZone).not.toHaveBeenCalled();
    fromMap({ type: 'pick_location', latitude: 10.88, longitude: 106.8 });
    fromMap({ type: 'select_zone', code: zone.code });
    expect(onSelectCoordinates).toHaveBeenCalledWith({ latitude: 10.88, longitude: 106.8 });
    expect(onSelectZone).toHaveBeenCalledWith(zone);

    view.rerender(<GoogleMapCard mode="detail" onSelectCoordinates={onSelectCoordinates} />);
    fromMap({ type: 'pick_location', latitude: 10.88, longitude: 106.8 });
    expect(onSelectCoordinates).toHaveBeenCalledTimes(1);
  });

  test('NotificationsScreen filters unread items, marks read on tap, and navigates to TransactionDetail', async () => {
    mockedApi.mockImplementation(async (path: unknown, init?: unknown) => {
      const p = String(path);
      const method = (init as { method?: string } | undefined)?.method ?? 'GET';
      if (p.startsWith('/notifications/summary')) {
        return {
          unreadNotifications: 1,
          unreadMessages: 2,
          pendingOrdersCount: 1,
          pendingTransactionsCount: 1,
          pendingSellerRequestsCount: 0,
        };
      }
      if (p.startsWith('/notifications/notif-1/read') && method === 'POST') {
        return {
          id: 'notif-1',
          type: 'DELIVERY_REPORTED',
          title: 'Người bán đã giao hàng',
          message: 'Hãy kiểm tra đồ và nhập mã xác nhận.',
          listingId: 'tin-1',
          orderId: 'order-99',
          read: true,
          createdAt: '2026-12-10T09:00:00Z',
        };
      }
      if (p.startsWith('/notifications')) {
        return {
          items: [
            {
              id: 'notif-1',
              type: 'DELIVERY_REPORTED',
              title: 'Người bán đã giao hàng',
              message: 'Hãy kiểm tra đồ và nhập mã xác nhận.',
              listingId: 'tin-1',
              orderId: 'order-99',
              read: false,
              createdAt: '2026-12-10T09:00:00Z',
            },
            {
              id: 'notif-2',
              type: 'RESERVATION_ACCEPTED',
              title: 'Đã duyệt giữ chỗ',
              message: 'Người bán đã giữ đồ cho bạn.',
              listingId: 'tin-2',
              orderId: 'order-88',
              read: true,
              createdAt: '2026-12-09T10:00:00Z',
            },
          ],
          unreadCount: 1,
          page: 0,
          size: 20,
          totalElements: 2,
          totalPages: 1,
        };
      }
      return {};
    });

    render(
      <NotificationsScreen
        navigation={mockNavigation as never}
        route={{ key: 'Notifications', name: 'Notifications', params: undefined }}
      />,
    );

    expect(await screen.findByText('Người bán đã giao hàng')).toBeTruthy();
    expect(screen.getByText('Đã duyệt giữ chỗ')).toBeTruthy();

    fireEvent.press(screen.getByTestId('notifications-filter-UNREAD'));
    expect(screen.queryByText('Đã duyệt giữ chỗ')).toBeNull();
    expect(screen.getByText('Người bán đã giao hàng')).toBeTruthy();

    fireEvent.press(screen.getByTestId('notification-item-notif-1'));
    expect(mockNavigate).toHaveBeenCalledWith('TransactionDetail', { id: 'order-99' });
  });

  test('ConversationsScreen removes Tin đăng công khai button, shows UNIPASS and unread count badge', async () => {
    mockedApi.mockResolvedValueOnce([
      {
        id: 'conv-1',
        listingId: 'tin-1',
        listingTitle: 'Quạt mini Bcons Suối Tiên',
        listingPrice: 90000,
        listingType: 'BAN_LE',
        listingStatus: 'CONG_KHAI',
        listingThumbnailUrl: null,
        buyer: { id: 'buyer-2', name: 'Trần Anh Khoa' },
        buyerId: 'buyer-2',
        buyerName: 'Trần Anh Khoa',
        seller: { id: 'member-1', name: 'Nguyễn Minh Quân' },
        sellerId: 'member-1',
        sellerName: 'Nguyễn Minh Quân',
        counterpartyId: 'buyer-2',
        counterpartyName: 'Trần Anh Khoa',
        counterpartyStatus: 'HOAT_DONG',
        agreedPrice: null,
        pendingOfferId: null,
        pendingOfferPrice: null,
        pendingOfferSenderId: null,
        lastMessage: {
          id: 'msg-1',
          conversationId: 'conv-1',
          senderId: 'buyer-2',
          senderName: 'Trần Anh Khoa',
          type: 'VAN_BAN',
          content: 'Chiều 4h gặp ở Bcons nhé bạn',
          offeredPrice: null,
          offerStatus: null,
          createdAt: '2026-12-10T08:30:00Z',
          canRespond: false,
        },
        unreadCount: 3,
        canSendMessage: true,
        canMakeOffer: true,
        restrictionReason: null,
        version: 1,
        createdAt: '2026-12-10T08:00:00Z',
        updatedAt: '2026-12-10T08:30:00Z',
      },
    ]);

    render(<ConversationsScreen />);

    expect(await screen.findByText('Trần Anh Khoa')).toBeTruthy();
    expect(screen.getByText('UNIPASS')).toBeTruthy();
    expect(screen.queryByText('DORM TRADING')).toBeNull();
    expect(screen.queryByText('Tin đăng công khai')).toBeNull();
    expect(screen.getByTestId('conversation-unread-conv-1')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  test('ListingFormContent defaults images from selected inventory item without requiring new camera capture', async () => {
    mockedFetchInventory.mockResolvedValueOnce([
      {
        id: 'inv-photo-1',
        ten: 'Đèn bàn học Rạng Đông',
        tinhTrang: 'Mới 95%',
        hinhAnh: ['https://cdn.example.com/lamp-1.jpg', 'https://cdn.example.com/lamp-2.jpg'],
        images: ['https://cdn.example.com/lamp-1.jpg', 'https://cdn.example.com/lamp-2.jpg'],
        trangThai: 'KHA_DUNG',
        linkedListingCount: 0,
        canEdit: true,
        canDelete: true,
        version: 1,
      },
    ]);

    render(
      <ListingFormContent
        mode="create"
        quota={{
          reputationScore: 120,
          activeCount: 1,
          limit: 5,
          remaining: 4,
          canPublish: true,
          highTierThreshold: 120,
          standardLimit: 3,
          highTierLimit: 5,
        }}
        categories={[{ id: 'DO_HOC_TAP', name: 'Đồ học tập', parentId: null, description: null }]}
        categoryTree={[]}
        locations={[
          {
            code: 'BCONS_SUOI_TIEN',
            name: 'Chung cư Bcons Suối Tiên',
            group: 'LAN_CAN',
            latitude: 10.8715,
            longitude: 106.7972,
          },
        ]}
        onNavigateToInventoryCreate={jest.fn()}
        onCancel={jest.fn()}
        onSubmitCreate={jest.fn(async () => {})}
      />,
    );

    const pickerItem = await screen.findByTestId('inventory-picker-item-inv-photo-1');
    fireEvent.press(pickerItem);

    await waitFor(() => {
      expect(screen.getByTestId('using-inventory-images-pill')).toBeTruthy();
      expect(screen.getByText('2/5 ảnh thực tế')).toBeTruthy();
    });
    expect(screen.getByTestId('listing-form-use-current-location')).toBeTruthy();
    expect(screen.getByTestId('listing-form-google-map')).toBeTruthy();
  });

  test('NotificationsScreen shows open-settings banner when push permission is denied', async () => {
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    act(() => {
      useNotificationsHub.setState({ pushRegistration: 'denied' });
    });
    mockedApi.mockResolvedValue({
      items: [],
      unreadCount: 0,
      unreadNotifications: 0,
      unreadMessages: 0,
      pendingOrdersCount: 0,
      pendingTransactionsCount: 0,
      pendingSellerRequestsCount: 0,
      page: 0,
      size: 20,
      totalElements: 0,
      totalPages: 0,
    });

    render(
      <NotificationsScreen
        navigation={mockNavigation as never}
        route={{ key: 'Notifications', name: 'Notifications', params: undefined }}
      />,
    );

    expect(await screen.findByTestId('notifications-permission-denied-banner')).toBeTruthy();
    fireEvent.press(screen.getByTestId('notifications-open-settings-btn'));
    expect(openSettingsSpy).toHaveBeenCalledTimes(1);
    openSettingsSpy.mockRestore();
  });
});
