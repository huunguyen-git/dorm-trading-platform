import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import {
  NavigationContainer,
  useNavigationContainerRef,
  type NavigationState,
} from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import type { RootStack } from '../navigation';
import { useSession } from '../auth/session';
import {
  configureForegroundPushHandler,
  notificationMatchesSession,
  notificationSessionId,
  resolveNotificationTarget,
} from '../notifications/pushService';
import { useNotificationsHub } from '../notifications/store';
import NotificationsScreen from '../screens/NotificationsScreen';
import ListingsScreen from '../screens/ListingsScreen';
import AuthFlowScreen from '../screens/AuthFlowScreen';
import LoginScreen from '../screens/LoginScreen';
import ListingScreen from '../screens/ListingScreen';
import CreateListingScreen from '../screens/CreateListingScreen';
import MyListingsScreen from '../screens/MyListingsScreen';
import EditListingScreen from '../screens/EditListingScreen';
import ProfileScreen from '../screens/ProfileScreen';
import SettingsScreen from '../screens/SettingsScreen';
import HelpCenterScreen from '../screens/HelpCenterScreen';
import InventoryListScreen from '../screens/InventoryListScreen';
import InventoryDetailScreen from '../screens/InventoryDetailScreen';
import InventoryFormScreen from '../screens/InventoryFormScreen';
import TransactionsScreen from '../screens/TransactionsScreen';
import TransactionDetailScreen from '../screens/TransactionDetailScreen';
import ReservationRequestScreen from '../screens/ReservationRequestScreen';
import OrdersScreen from '../screens/OrdersScreen';
import OrderDetailScreen from '../screens/OrderDetailScreen';
import ConversationsScreen from '../screens/ConversationsScreen';
import ChatScreen from '../screens/ChatScreen';
import SellerReviewsScreen from '../screens/SellerReviewsScreen';
import ReportScreen from '../screens/ReportScreen';
import MyReviewsScreen from '../screens/MyReviewsScreen';
import ReviewComplaintScreen from '../screens/ReviewComplaintScreen';
import { semantic } from '../theme';

const Stack = createNativeStackNavigator<RootStack>();
const TERRACOTTA_HEADER_ROUTES = new Set(['Listings', 'Profile', 'Login', 'HelpCenter']);

function getActiveRouteName(state: NavigationState | undefined): string {
  if (!state || !state.routes || state.routes.length === 0) {
    return 'Listings';
  }
  const index = typeof state.index === 'number' ? state.index : state.routes.length - 1;
  const route = state.routes[index];
  if (route?.state && 'routes' in route.state) {
    return getActiveRouteName(route.state as NavigationState);
  }
  return route?.name ?? 'Listings';
}

export default function AppNavigator() {
  const [activeRoute, setActiveRoute] = useState<string>('Listings');
  const navigationRef = useNavigationContainerRef<RootStack>();
  const token = useSession((s) => s.token);
  const user = useSession((s) => s.user);
  const pushSession = notificationSessionId(token);
  const isActiveMember =
    Boolean(token) &&
    Boolean(user?.roles.includes('MEMBER')) &&
    user?.accountStatus !== 'KHOA_VINH_VIEN';
  const hasTerracottaHeader = TERRACOTTA_HEADER_ROUTES.has(activeRoute);

  useEffect(() => {
    configureForegroundPushHandler();
  }, []);

  useEffect(() => {
    if (!isActiveMember) return;
    void useNotificationsHub.getState().ensurePushRegistered();
    void useNotificationsHub.getState().refreshSummary({ triggerPushForNew: false });

    const interval = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void useNotificationsHub.getState().ensurePushRegistered();
      void useNotificationsHub.getState().refreshSummary({ triggerPushForNew: true });
    }, 25000);

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void useNotificationsHub.getState().ensurePushRegistered(true);
        void useNotificationsHub.getState().refreshSummary({ triggerPushForNew: true });
      }
    });

    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [isActiveMember, pushSession]);

  useEffect(() => {
    let active = true;
    const navigateFromData = (data: Record<string, unknown> | undefined) => {
      if (!active || !navigationRef.isReady() || !notificationMatchesSession(data)) return;
      const target = resolveNotificationTarget(data);
      if (target.screen === 'TransactionDetail' && typeof target.params?.orderId === 'string') {
        navigationRef.navigate('TransactionDetail', { id: target.params.orderId });
      } else if (target.screen === 'OrderDetail' && typeof target.params?.orderId === 'string') {
        navigationRef.navigate('OrderDetail', { id: target.params.orderId });
      } else if (target.screen === 'Listing' && typeof target.params?.listingId === 'string') {
        navigationRef.navigate('Listing', { id: target.params.listingId });
      } else if (target.screen === 'Chat' && typeof target.params?.conversationId === 'string') {
        navigationRef.navigate('Chat', { conversationId: target.params.conversationId });
      } else {
        navigationRef.navigate('Notifications');
      }
    };

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      navigateFromData(response.notification.request.content.data as Record<string, unknown>);
    });

    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) {
        navigateFromData(response.notification.request.content.data as Record<string, unknown>);
      }
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, [navigationRef]);

  return (
    <NavigationContainer
      ref={navigationRef}
      onStateChange={(state) => {
        setActiveRoute(getActiveRouteName(state));
      }}
    >
      <StatusBar style={hasTerracottaHeader ? 'light' : 'dark'} />
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: semantic.color.bgSurface },
          headerTintColor: semantic.color.textPrimary,
          headerTitleStyle: {
            fontSize: semantic.type.sectionTitle.fontSize,
            fontWeight: semantic.type.sectionTitle.fontWeight,
            color: semantic.color.textPrimary,
          },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: semantic.color.bgPage },
        }}
      >
        <Stack.Screen
          name="Listings"
          component={ListingsScreen}
          options={{ title: 'Khám phá', headerShown: false }}
        />
        <Stack.Screen
          name="AuthFlow"
          component={AuthFlowScreen}
          options={({ route }) => ({
            title:
              route.params?.mode === 'register'
                ? 'Đăng ký'
                : route.params?.mode === 'verify'
                  ? 'Xác minh email'
                  : route.params?.mode === 'reset'
                    ? 'Quên mật khẩu'
                    : 'Đổi mật khẩu',
          })}
        />
        <Stack.Screen
          name="Login"
          component={LoginScreen}
          options={{ title: 'Đăng nhập', headerShown: false }}
        />
        <Stack.Screen name="Listing" component={ListingScreen} options={{ title: 'Chi tiết tin' }} />
        <Stack.Screen
          name="CreateListing"
          component={CreateListingScreen}
          options={{ title: 'Đăng tin mới' }}
        />
        <Stack.Screen
          name="MyListings"
          component={MyListingsScreen}
          options={{ title: 'Tin của tôi', headerShown: false }}
        />
        <Stack.Screen
          name="EditListing"
          component={EditListingScreen}
          options={{ title: 'Chỉnh sửa tin' }}
        />
        <Stack.Screen
          name="Profile"
          component={ProfileScreen}
          options={{ title: 'Hồ sơ', headerShown: false }}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{ title: 'Cài đặt tài khoản', headerShown: false }}
        />
        <Stack.Screen
          name="HelpCenter"
          component={HelpCenterScreen}
          options={{ title: 'Trung tâm trợ giúp', headerShown: false }}
        />
        <Stack.Screen
          name="InventoryList"
          component={InventoryListScreen}
          options={{ title: 'Kho đồ cá nhân', headerShown: false }}
        />
        <Stack.Screen
          name="InventoryDetail"
          component={InventoryDetailScreen}
          options={{ title: 'Chi tiết đồ vật' }}
        />
        <Stack.Screen
          name="InventoryForm"
          component={InventoryFormScreen}
          options={({ route }) => ({
            title: route.params?.mode === 'edit' ? 'Sửa đồ vật' : 'Thêm đồ vật',
          })}
        />
        <Stack.Screen
          name="Transactions"
          component={TransactionsScreen}
          options={{ title: 'Giao dịch của tôi', headerShown: false }}
        />
        <Stack.Screen
          name="TransactionDetail"
          component={TransactionDetailScreen}
          options={{ title: 'Chi tiết giao dịch' }}
        />
        <Stack.Screen
          name="ReservationRequest"
          component={ReservationRequestScreen}
          options={{ title: 'Gửi yêu cầu giữ chỗ' }}
        />
        <Stack.Screen
          name="Orders"
          component={OrdersScreen}
          options={{ title: 'Giao dịch của tôi', headerShown: false }}
        />
        <Stack.Screen
          name="OrderDetail"
          component={OrderDetailScreen}
          options={{ title: 'Chi tiết giao dịch' }}
        />
        <Stack.Screen
          name="Notifications"
          component={NotificationsScreen}
          options={{ title: 'Thông báo', headerShown: false }}
        />
        <Stack.Screen
          name="Conversations"
          component={ConversationsScreen}
          options={{ title: 'Hộp thư cá nhân' }}
        />
        <Stack.Screen
          name="Chat"
          component={ChatScreen}
          options={{ title: 'Trò chuyện & Thương lượng' }}
        />
        <Stack.Screen
          name="SellerReviews"
          component={SellerReviewsScreen}
          options={({ route }) => ({
            title: route.params?.isOwnProfile ? 'Đánh giá nhận được' : 'Đánh giá người bán',
          })}
        />
        <Stack.Screen
          name="Report"
          component={ReportScreen}
          options={({ route }) => ({
            title:
              route.params?.targetType === 'NGUOI_DUNG'
                ? 'Báo cáo người dùng'
                : 'Báo cáo tin đăng',
          })}
        />
        <Stack.Screen
          name="MyReviews"
          component={MyReviewsScreen}
          options={{ title: 'Đánh giá & Khiếu nại' }}
        />
        <Stack.Screen
          name="ReviewComplaint"
          component={ReviewComplaintScreen}
          options={{ title: 'Khiếu nại đánh giá' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
