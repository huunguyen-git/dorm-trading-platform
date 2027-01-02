import { systemText, translate, useTranslation } from '../i18n';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  EmptyState,
  Icon,
  InlineBanner,
  type AppIconName,
} from '../components/ui';
import type { RootStack } from '../navigation';
import { resolveNotificationTarget } from '../notifications/pushService';
import { useNotificationsHub } from '../notifications/store';
import { useOrders } from '../orders/store';
import {
  formatOrderDateTime,
  getNotificationTone,
  type AppNotification,
} from '../orders/types';
import { primitive, semantic } from '../theme';

type Props = NativeStackScreenProps<RootStack, 'Notifications'>;
type FilterKey = 'ALL' | 'UNREAD' | 'ORDERS' | 'REVIEWS';

const FILTER_TABS: Array<{ key: FilterKey; label: string }> = [
  { key: 'ALL', get label() { return translate('Tất cả'); } },
  { key: 'UNREAD', get label() { return translate('Chưa đọc'); } },
  { key: 'ORDERS', get label() { return translate('Đơn & Giữ chỗ'); } },
  { key: 'REVIEWS', get label() { return translate('Đánh giá'); } },
];

function resolveNotificationIcon(type: string): AppIconName {
  const upper = (type || '').toUpperCase();
  if (upper.includes('REVIEW') || upper.includes('BONUS')) return 'star';
  if (upper.includes('DELIVERY') || upper.includes('OTP')) return 'truck';
  if (upper.includes('SCHEDULE')) return 'calendar';
  if (upper.includes('DISPUTE') || upper.includes('ESCALATED')) return 'shield';
  if (upper.includes('CANCEL') || upper.includes('REJECT') || upper.includes('COMPETING')) {
    return 'alert-circle';
  }
  if (upper.includes('RESERVATION') || upper.includes('ORDER')) return 'shopping-bag';
  return 'bell';
}

function isOrderRelatedNotification(type: string): boolean {
  const upper = (type || '').toUpperCase();
  return (
    upper.startsWith('RESERVATION_') ||
    upper.startsWith('SCHEDULE_') ||
    upper.startsWith('DELIVERY_') ||
    upper.startsWith('OTP_') ||
    upper.startsWith('CANCEL_') ||
    upper.startsWith('ORDER_') ||
    upper.startsWith('DISPUTE_')
  );
}

export default function NotificationsScreen({ navigation }: Props) {
  const t = useTranslation();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const notifications = useOrders((s) => s.notifications);
  const unreadCount = useOrders((s) => s.unreadCount);
  const loadNotifications = useOrders((s) => s.loadNotifications);
  const markNotificationRead = useOrders((s) => s.markNotificationRead);
  const markAllNotificationsRead = useOrders((s) => s.markAllNotificationsRead);
  const refreshSummary = useNotificationsHub((s) => s.refreshSummary);
  const pushRegistration = useNotificationsHub((s) => s.pushRegistration);
  const decrementUnreadNotifications = useNotificationsHub((s) => s.decrementUnreadNotifications);
  const clearUnreadNotifications = useNotificationsHub((s) => s.clearUnreadNotifications);

  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);

  const sync = useCallback(async () => {
    await Promise.all([loadNotifications(), refreshSummary()]);
  }, [loadNotifications, refreshSummary]);

  useEffect(() => {
    let active = true;
    void sync().finally(() => {
      if (active) setInitialLoading(false);
    });
    return () => {
      active = false;
    };
  }, [sync]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await sync();
    } finally {
      setRefreshing(false);
    }
  }, [sync]);

  const filteredItems = useMemo(() => {
    switch (filter) {
      case 'UNREAD':
        return notifications.filter((item) => !item.read);
      case 'ORDERS':
        return notifications.filter((item) => isOrderRelatedNotification(item.type));
      case 'REVIEWS':
        return notifications.filter((item) => {
          const upper = (item.type || '').toUpperCase();
          return upper.includes('REVIEW') || upper.includes('BONUS');
        });
      default:
        return notifications;
    }
  }, [filter, notifications]);

  const handleOpenNotification = async (item: AppNotification) => {
    if (!item.read) {
      decrementUnreadNotifications();
      void markNotificationRead(item.id);
    }
    const target = resolveNotificationTarget({
      type: item.type,
      orderId: item.orderId,
      listingId: item.listingId,
    });
    if (target.screen === 'TransactionDetail' && typeof target.params?.orderId === 'string') {
      navigation.navigate('TransactionDetail', { id: target.params.orderId });
      return;
    }
    if (target.screen === 'OrderDetail' && typeof target.params?.orderId === 'string') {
      navigation.navigate('OrderDetail', { id: target.params.orderId });
      return;
    }
    if (target.screen === 'Listing' && typeof target.params?.listingId === 'string') {
      navigation.navigate('Listing', { id: target.params.listingId });
      return;
    }
  };

  const handleMarkAllRead = async () => {
    clearUnreadNotifications();
    await markAllNotificationsRead();
    await refreshSummary();
  };

  const renderItem = ({ item }: { item: AppNotification }) => {
    const tone = getNotificationTone(item.type);
    const iconName = resolveNotificationIcon(item.type);
    const toneColors =
      tone === 'success'
        ? { bg: semantic.color.successSoft, fg: semantic.color.success }
        : tone === 'danger'
          ? { bg: semantic.color.dangerSoft, fg: semantic.color.danger }
          : tone === 'warning'
            ? { bg: semantic.color.warningSoft, fg: semantic.color.warning }
            : { bg: semantic.color.accentSoft, fg: semantic.color.accent };

    return (
      <Pressable
        testID={`notification-item-${item.id}`}
        onPress={() => void handleOpenNotification(item)}
        style={({ pressed }) => [
          styles.card,
          !item.read && styles.cardUnread,
          pressed && styles.pressed,
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: toneColors.bg }]}>
          <Icon name={iconName} size={18} color={toneColors.fg} />
        </View>
        <View style={styles.cardBody}>
          <View style={styles.cardTopRow}>
            <Text style={[styles.cardTitle, !item.read && styles.cardTitleUnread]} numberOfLines={2}>
              {systemText(item.title)}
            </Text>
            {!item.read ? <View style={styles.unreadDot} testID={`notification-unread-${item.id}`} /> : null}
          </View>
          <Text style={styles.cardMessage}>{systemText(item.message)}</Text>
          <View style={styles.cardFooter}>
            <Text style={styles.cardTime}>{formatOrderDateTime(item.createdAt)}</Text>
            {item.orderId || item.listingId ? (
              <View style={styles.linkHint}>
                <Text style={styles.linkHintText}>{t('Xem chi tiết')}</Text>
                <Icon name="chevron-right" size={12} color={semantic.color.accent} />
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          testID="notifications-back-button"
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.headerBack, pressed && styles.pressed]}
          accessibilityLabel={t('Quay lại')}
        >
          <Icon name="arrow-left" size={20} color={semantic.color.textPrimary} />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>{t('Thông báo')}</Text>
          <Text style={styles.headerSubtitle}>
            {unreadCount > 0 ? t('{0} thông báo chưa đọc', unreadCount) : t('Đã cập nhật mới nhất')}
          </Text>
        </View>
        {unreadCount > 0 ? (
          <Pressable
            testID="mark-all-notifications-read"
            onPress={() => void handleMarkAllRead()}
            style={({ pressed }) => [styles.markAllBtn, pressed && styles.pressed]}
          >
            <Icon name="check-square" size={14} color={semantic.color.accent} />
            <Text style={styles.markAllText}>{t('Đọc tất cả')}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.filterRow}>
        {FILTER_TABS.map((tab) => {
          const active = tab.key === filter;
          return (
            <Pressable
              key={tab.key}
              testID={`notifications-filter-${tab.key}`}
              onPress={() => setFilter(tab.key)}
              style={[styles.filterChip, active && styles.filterChipActive]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {pushRegistration === 'denied' ? (
        <View style={styles.permissionBannerWrap}>
          <InlineBanner
            testID="notifications-permission-denied-banner"
            tone="warning"
            title={t('Thông báo đẩy đang tắt trên thiết bị')}
            message={t('Bật quyền thông báo trong Cài đặt để nhận tin nhắn và cập nhật giữ chỗ tức thời.')}
            actionLabel={t('Bật thông báo')}
            actionTestID="notifications-open-settings-btn"
            onActionPress={() => {
              void Linking.openSettings?.();
            }}
          />
        </View>
      ) : null}

      {initialLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={semantic.color.accent} />
        </View>
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom, 20) + 16 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor={semantic.color.accent}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="bell"
              title={t('Chưa có thông báo')}
              subtitle={
                filter === 'UNREAD'
                  ? t('Bạn đã xem hết các thông báo quan trọng.')
                  : t('Mọi cập nhật về giữ chỗ, lịch hẹn, giao hàng và đánh giá sẽ hiển thị tại đây.')
              }
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
  },
  headerBack: {
    width: 36,
    height: 36,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: semantic.color.bgSubtle,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    ...semantic.type.sectionTitle,
    color: semantic.color.textPrimary,
  },
  headerSubtitle: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
  },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
  },
  markAllText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[2.5],
    backgroundColor: semantic.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
  },
  permissionBannerWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[2.5],
  },
  filterChip: {
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
  },
  filterChipActive: {
    backgroundColor: semantic.color.accent,
  },
  filterText: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
    fontWeight: primitive.fontWeight.medium,
  },
  filterTextActive: {
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    gap: primitive.space[2.5],
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[3],
    padding: primitive.space[3],
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  cardUnread: {
    backgroundColor: semantic.color.bgWarmTint,
    borderColor: semantic.color.accentBorder,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: {
    flex: 1,
    gap: primitive.space[1],
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  cardTitle: {
    flex: 1,
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  cardTitleUnread: {
    fontWeight: primitive.fontWeight.bold,
  },
  unreadDot: {
    width: 9,
    height: 9,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.badgeRed,
    marginTop: 4,
  },
  cardMessage: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
    lineHeight: 19,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: primitive.space[1],
  },
  cardTime: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  linkHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  linkHintText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
