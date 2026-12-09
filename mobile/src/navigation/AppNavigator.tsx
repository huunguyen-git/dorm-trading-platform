import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { NavigationContainer, type NavigationState } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import type { RootStack } from '../navigation';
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
import { semantic } from '../theme';
import { useSession } from '../auth/session';
import { useInboxRead } from '../chat/inboxRead';
import { useChat } from '../chat/store';
import { useOrders } from '../orders/store';
import { useTransactions } from '../transactions/store';

const Stack = createNativeStackNavigator<RootStack>();
const TERRACOTTA_HEADER_ROUTES = new Set(['Listings', 'Profile', 'Login', 'HelpCenter']);
const ACTIVITY_POLL_ROUTES = new Set(['Listings', 'Profile', 'Orders', 'Transactions', 'MyListings']);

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
  const hasTerracottaHeader = TERRACOTTA_HEADER_ROUTES.has(activeRoute);
  const memberId = useSession((state) =>
    state.token && state.user?.roles.includes('MEMBER') ? state.user.id : null,
  );
  const lastActivityRefresh = useRef<{ viewerId: string; time: number } | null>(null);

  useEffect(() => {
    if (memberId) {
      void useInboxRead.getState().hydrate(memberId);
    }
  }, [memberId]);

  useEffect(() => {
    if (!memberId || !ACTIVITY_POLL_ROUTES.has(activeRoute)) return;
    const controller = new AbortController();
    let loading = false;
    const refreshActivity = async () => {
      if (
        controller.signal.aborted ||
        loading ||
        AppState.currentState === 'background' ||
        AppState.currentState === 'inactive'
      ) {
        return;
      }
      const now = Date.now();
      const last = lastActivityRefresh.current;
      if (last?.viewerId === memberId && now - last.time < 4000) return;
      lastActivityRefresh.current = { viewerId: memberId, time: now };
      loading = true;
      try {
        await useInboxRead.getState().hydrate(memberId);
        const [chatResult] = await Promise.allSettled([
          useChat.getState().loadConversations({ silent: true, signal: controller.signal }),
          useOrders.getState().loadNotifications(),
          useTransactions.getState().loadPendingActionCount(),
        ]);
        if (
          chatResult.status === 'fulfilled' &&
          !controller.signal.aborted &&
          useSession.getState().user?.id === memberId
        ) {
          useInboxRead.getState().syncBaseline(memberId, chatResult.value);
        }
      } catch {
        // Ignore transient background poll failures
      } finally {
        loading = false;
      }
    };
    void refreshActivity();
    const timer = setInterval(() => void refreshActivity(), 8000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshActivity();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
      controller.abort();
    };
  }, [activeRoute, memberId]);

  return (
    <NavigationContainer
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
          options={{ title: 'Giữ chỗ & lịch hẹn', headerShown: false }}
        />
        <Stack.Screen
          name="OrderDetail"
          component={OrderDetailScreen}
          options={{ title: 'Chi tiết giao dịch' }}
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
      </Stack.Navigator>
    </NavigationContainer>
  );
}
