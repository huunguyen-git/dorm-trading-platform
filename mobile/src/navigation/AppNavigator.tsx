import { systemText, useTranslation } from '../i18n';
import { useCallback, useContext, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import {
  NavigationContainer,
  useNavigationContainerRef,
  type NavigationState,
} from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import type { RootStack } from '../navigation';
import { useSession } from '../auth/session';
import {
  configureForegroundPushHandler,
  ensureAndroidChannels,
  notificationMatchesSession,
  notificationSessionId,
  resolveNotificationTarget,
  type NotificationRouteTarget,
} from '../notifications/pushService';
import { useNotificationsHub } from '../notifications/store';
import { Icon } from '../components/ui';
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

function getActiveRouteInfo(state: NavigationState | undefined): {
  name: string;
  conversationId: string | null;
} {
  if (!state || !state.routes || state.routes.length === 0) {
    return { name: 'Listings', conversationId: null };
  }
  const index = typeof state.index === 'number' ? state.index : state.routes.length - 1;
  const route = state.routes[index];
  if (route?.state && 'routes' in route.state) {
    return getActiveRouteInfo(route.state as NavigationState);
  }
  const params = route?.params as { conversationId?: unknown } | undefined;
  return {
    name: route?.name ?? 'Listings',
    conversationId: typeof params?.conversationId === 'string' ? params.conversationId : null,
  };
}

export default function AppNavigator() {
  const t = useTranslation();
  const [activeRoute, setActiveRoute] = useState<string>('Listings');
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const insets = useContext(SafeAreaInsetsContext);
  const navigationRef = useNavigationContainerRef<RootStack>();
  const token = useSession((s) => s.token);
  const user = useSession((s) => s.user);
  const inAppBanner = useNotificationsHub((s) => s.inAppBanner);
  const dismissInAppBanner = useNotificationsHub((s) => s.dismissInAppBanner);
  const pushSession = notificationSessionId(token);
  const isActiveMember =
    Boolean(token) &&
    Boolean(user?.roles.includes('MEMBER')) &&
    user?.accountStatus !== 'KHOA_VINH_VIEN';
  const hasTerracottaHeader = TERRACOTTA_HEADER_ROUTES.has(activeRoute);

  const navigateToTarget = useCallback(
    (target: NotificationRouteTarget) => {
      if (!navigationRef.isReady()) return;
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
    },
    [navigationRef],
  );

  const syncActiveRoute = useCallback((state: NavigationState | undefined) => {
    const info = getActiveRouteInfo(state);
    setActiveRoute(info.name);
    setActiveConversationId(info.conversationId);
    useNotificationsHub
      .getState()
      .setActiveChatConversationId(info.name === 'Chat' ? info.conversationId : null);
  }, []);

  useEffect(() => {
    configureForegroundPushHandler();
    void ensureAndroidChannels();
    return () => {
      useNotificationsHub.getState().setActiveChatConversationId(null);
    };
  }, []);

  useEffect(() => {
    if (!inAppBanner) return;
    if (
      inAppBanner.target.screen === 'Chat' &&
      activeRoute === 'Chat' &&
      activeConversationId &&
      inAppBanner.target.params?.conversationId === activeConversationId
    ) {
      dismissInAppBanner();
      return;
    }
    const timer = setTimeout(() => {
      dismissInAppBanner();
    }, 5000);
    return () => clearTimeout(timer);
  }, [activeConversationId, activeRoute, dismissInAppBanner, inAppBanner]);

  useEffect(() => {
    if (!isActiveMember) return;
    void useNotificationsHub.getState().ensurePushRegistered();
    void useNotificationsHub.getState().refreshSummary({ triggerPushForNew: false });

    const interval = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void useNotificationsHub.getState().ensurePushRegistered();
      void useNotificationsHub.getState().refreshSummary({ triggerPushForNew: true });
    }, 6000);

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
      navigateToTarget(resolveNotificationTarget(data));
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
  }, [navigateToTarget, navigationRef]);

  const showFloatingBanner = Boolean(
    inAppBanner &&
      !(
        inAppBanner.target.screen === 'Chat' &&
        activeRoute === 'Chat' &&
        activeConversationId &&
        inAppBanner.target.params?.conversationId === activeConversationId
      ),
  );

  return (
    <View style={navStyles.root}>
      <NavigationContainer
        ref={navigationRef}
        onReady={() => {
          syncActiveRoute(navigationRef.getRootState());
        }}
        onStateChange={(state) => {
          syncActiveRoute(state);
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
          options={{ title: t('Khám phá'), headerShown: false }}
        />
        <Stack.Screen
          name="AuthFlow"
          component={AuthFlowScreen}
          options={({ route }) => ({
            title:
              route.params?.mode === 'register'
                ? t('Đăng ký')
                : route.params?.mode === 'verify'
                  ? t('Xác minh email')
                  : route.params?.mode === 'reset'
                    ? t('Quên mật khẩu')
                    : t('Đổi mật khẩu'),
          })}
        />
        <Stack.Screen
          name="Login"
          component={LoginScreen}
          options={{ title: t('Đăng nhập'), headerShown: false }}
        />
        <Stack.Screen name="Listing" component={ListingScreen} options={{ title: t('Chi tiết tin') }} />
        <Stack.Screen
          name="CreateListing"
          component={CreateListingScreen}
          options={{ title: t('Đăng tin mới') }}
        />
        <Stack.Screen
          name="MyListings"
          component={MyListingsScreen}
          options={{ title: t('Tin của tôi'), headerShown: false }}
        />
        <Stack.Screen
          name="EditListing"
          component={EditListingScreen}
          options={{ title: t('Chỉnh sửa tin') }}
        />
        <Stack.Screen
          name="Profile"
          component={ProfileScreen}
          options={{ title: t('Hồ sơ'), headerShown: false }}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{ title: t('Cài đặt tài khoản'), headerShown: false }}
        />
        <Stack.Screen
          name="HelpCenter"
          component={HelpCenterScreen}
          options={{ title: t('Trung tâm trợ giúp'), headerShown: false }}
        />
        <Stack.Screen
          name="InventoryList"
          component={InventoryListScreen}
          options={{ title: t('Kho đồ cá nhân'), headerShown: false }}
        />
        <Stack.Screen
          name="InventoryDetail"
          component={InventoryDetailScreen}
          options={{ title: t('Chi tiết đồ vật') }}
        />
        <Stack.Screen
          name="InventoryForm"
          component={InventoryFormScreen}
          options={({ route }) => ({
            title: route.params?.mode === 'edit' ? t('Sửa đồ vật') : t('Thêm đồ vật'),
          })}
        />
        <Stack.Screen
          name="Transactions"
          component={TransactionsScreen}
          options={{ title: t('Giao dịch của tôi'), headerShown: false }}
        />
        <Stack.Screen
          name="TransactionDetail"
          component={TransactionDetailScreen}
          options={{ title: t('Chi tiết giao dịch') }}
        />
        <Stack.Screen
          name="ReservationRequest"
          component={ReservationRequestScreen}
          options={{ title: t('Gửi yêu cầu giữ chỗ') }}
        />
        <Stack.Screen
          name="Orders"
          component={OrdersScreen}
          options={{ title: t('Giao dịch của tôi'), headerShown: false }}
        />
        <Stack.Screen
          name="OrderDetail"
          component={OrderDetailScreen}
          options={{ title: t('Chi tiết giao dịch') }}
        />
        <Stack.Screen
          name="Notifications"
          component={NotificationsScreen}
          options={{ title: t('Thông báo'), headerShown: false }}
        />
        <Stack.Screen
          name="Conversations"
          component={ConversationsScreen}
          options={{ title: t('Hộp thư cá nhân') }}
        />
        <Stack.Screen
          name="Chat"
          component={ChatScreen}
          options={{ title: t('Trò chuyện & Thương lượng') }}
        />
        <Stack.Screen
          name="SellerReviews"
          component={SellerReviewsScreen}
          options={({ route }) => ({
            title: route.params?.isOwnProfile ? t('Đánh giá nhận được') : t('Đánh giá người bán'),
          })}
        />
        <Stack.Screen
          name="Report"
          component={ReportScreen}
          options={({ route }) => ({
            title:
              route.params?.targetType === 'NGUOI_DUNG'
                ? t('Báo cáo người dùng')
                : t('Báo cáo tin đăng'),
          })}
        />
        <Stack.Screen
          name="MyReviews"
          component={MyReviewsScreen}
          options={{ title: t('Đánh giá & Khiếu nại') }}
        />
        <Stack.Screen
          name="ReviewComplaint"
          component={ReviewComplaintScreen}
          options={{ title: t('Khiếu nại đánh giá') }}
        />
      </Stack.Navigator>
    </NavigationContainer>
    {showFloatingBanner && inAppBanner ? (
      <View
        pointerEvents="box-none"
        style={[navStyles.bannerHost, { top: (insets?.top ?? 0) + 8 }]}
      >
        <Pressable
          testID="in-app-notification-banner"
          accessibilityRole="button"
          accessibilityLabel={`${systemText(inAppBanner.title)}. ${systemText(inAppBanner.body)}`}
          onPress={() => {
            const target = inAppBanner.target;
            dismissInAppBanner();
            navigateToTarget(target);
          }}
          style={({ pressed }) => [navStyles.bannerCard, pressed && navStyles.bannerPressed]}
        >
          <View style={navStyles.bannerIconWrap}>
            <Icon name="bell" size={16} color={semantic.color.accent} />
          </View>
          <View style={navStyles.bannerTextCol}>
            <Text style={navStyles.bannerTitle} numberOfLines={1}>
              {systemText(inAppBanner.title)}
            </Text>
            <Text style={navStyles.bannerBody} numberOfLines={2}>
              {systemText(inAppBanner.body)}
            </Text>
          </View>
          <Pressable
            testID="in-app-notification-dismiss"
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('Đóng thông báo')}
            onPress={dismissInAppBanner}
            style={navStyles.bannerCloseBtn}
          >
            <Icon name="x" size={15} color={semantic.color.textSecondary} />
          </Pressable>
        </Pressable>
      </View>
    ) : null}
  </View>
  );
}

const navStyles = StyleSheet.create({
  root: {
    flex: 1,
  },
  bannerHost: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 1000,
  },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: semantic.color.bgSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
    elevation: 6,
  },
  bannerPressed: {
    opacity: 0.9,
  },
  bannerIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTextCol: {
    flex: 1,
    gap: 2,
  },
  bannerTitle: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  bannerBody: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  bannerCloseBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
