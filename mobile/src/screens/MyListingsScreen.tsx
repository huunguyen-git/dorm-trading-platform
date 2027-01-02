import { systemText, translate, useTranslation } from '../i18n';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { Nav, RootStack } from '../navigation';
import { MediaImage } from '../components/MediaImage';
import { buildMediaImageSource } from '../api/client';
import { resolveUserRestriction, useSession } from '../auth/session';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { useSellerListings } from '../listings/sellerStore';
import { useTransactions } from '../transactions/store';
import {
  formatShortDate,
  formatVnd,
  LISTING_STATUS_META,
  type ListingStatus,
  type ListingSummary,
} from '../listings/types';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import {
  ActionSheet,
  BottomNavBar,
  EmptyState,
  HairlineDivider,
  Icon,
  InlineBanner,
  QuotaMeter,
  StatusIndicator,
  Toast,
  UnderlineTabs,
  type ActionSheetOption,
  type UnderlineTabItem,
} from '../components/ui';
import { component, primitive, semantic } from '../theme';

const STATUS_TABS: UnderlineTabItem<ListingStatus | ''>[] = [
  { value: '', get label() { return translate('Tất cả'); }, testID: 'filter-status-ALL' },
  { value: 'CONG_KHAI', get label() { return translate('Đang hiển thị'); }, testID: 'filter-status-CONG_KHAI' },
  { value: 'NHAP', get label() { return translate('Bản nháp'); }, testID: 'filter-status-NHAP' },
  { value: 'GIU_CHO', get label() { return translate('Đang giữ chỗ'); }, testID: 'filter-status-GIU_CHO' },
  { value: 'CHO_DUYET', get label() { return translate('Chờ duyệt'); }, testID: 'filter-status-CHO_DUYET' },
  { value: 'HET_HAN', get label() { return translate('Hết hạn'); }, testID: 'filter-status-HET_HAN' },
  { value: 'DA_RUT', get label() { return translate('Đã rút'); }, testID: 'filter-status-DA_RUT' },
  // Bổ sung trạng thái Đã kết thúc để lọc được tin đã bán xong (lỗi #24).
  { value: 'KET_THUC', get label() { return translate('Đã kết thúc'); }, testID: 'filter-status-KET_THUC' },
];

const EDITABLE_STATUSES: ReadonlySet<ListingStatus> = new Set([
  'NHAP',
  'CHO_DUYET',
  'CONG_KHAI',
  'DA_RUT',
  'HET_HAN',
]);

const DELETABLE_STATUSES: ReadonlySet<ListingStatus> = new Set([
  'NHAP',
  'CHO_DUYET',
  'CONG_KHAI',
  'DA_RUT',
  'HET_HAN',
]);

function formatExpiryMeta(item: ListingSummary): string {
  if (item.status === 'NHAP') {
    return translate('Bản nháp · Chưa công khai');
  }
  if (item.status === 'GIU_CHO') {
    return translate('Đang giữ chỗ cho giao dịch');
  }
  if (item.status === 'HET_HAN') {
    const dateStr = formatShortDate(item.expiresAt);
    return dateStr ? translate('Hết hạn {0}', dateStr) : translate('Đã hết hạn');
  }
  if (item.status === 'DA_RUT') {
    return translate('Đã rút tin');
  }
  if (item.status === 'CONG_KHAI' && item.expiresAt) {
    const expiresMs = new Date(item.expiresAt).getTime();
    if (!Number.isNaN(expiresMs)) {
      const daysLeft = Math.ceil((expiresMs - Date.now()) / (24 * 60 * 60 * 1000));
      if (daysLeft <= 0) {
        return translate('Hết hạn hôm nay');
      }
      return translate('Còn {0} ngày', daysLeft);
    }
  }
  if (item.createdAt) {
    return translate('Tạo {0}', formatShortDate(item.createdAt));
  }
  return '';
}

export default function MyListingsScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<RootStack, 'MyListings'>>();
  const insets = useContext(SafeAreaInsetsContext);
  const token = useSession((state) => state.token);
  const user = useSession((state) => state.user);
  const restriction = useSession((state) => state.restriction);
  const restrictionDismissed = useSession((state) => state.restrictionDismissed);

  const visibleRestriction =
    restriction ?? (restrictionDismissed ? null : resolveUserRestriction(user));
  const isLocked = Boolean(visibleRestriction) || user?.accountStatus === 'BI_KHOA';
  const isActiveMember = Boolean(
    token && user?.roles.includes('MEMBER') && user?.accountStatus !== 'BI_KHOA',
  );

  const {
    myListings,
    page,
    totalElements,
    totalPages,
    statusFilter,
    quota,
    loading,
    error,
    loadMyListings,
    publish,
    withdraw,
    renew,
    remove,
    clearError,
  } = useSellerListings();
  const pendingTxCount = useTransactions((state) => state.pendingActionCount);

  const statusFilterRef = useRef<ListingStatus | ''>(statusFilter);
  statusFilterRef.current = statusFilter;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [actionSheetItem, setActionSheetItem] = useState<ListingSummary | null>(null);

  const topPad = (insets?.top ?? 0) + primitive.space[3];

  useFocusEffect(
    useCallback(() => {
      if (!isActiveMember) return;
      setActionError('');
      clearError();
      void loadMyListings({ status: statusFilterRef.current, page: 0 }).catch(() => {});
    }, [isActiveMember, loadMyListings, clearError]),
  );

  // Hiển thị thông báo chuyển tiếp từ màn hình Đăng tin/Sửa tin (lỗi #7, #20).
  // Tách khỏi useFocusEffect và dùng ref chống lặp: `navigation` từ hook không ổn định.
  const routeFlash = route.params?.flash;
  const appliedFlashRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!routeFlash) {
      /* F-16: param đã bị xoá thì phải quên chuỗi cũ, nếu không lần sau đăng tin với
         cùng nội dung thông báo sẽ bị bỏ qua. */
      appliedFlashRef.current = undefined;
      return;
    }
    if (appliedFlashRef.current === routeFlash) return;
    appliedFlashRef.current = routeFlash;
    setActionSuccess(routeFlash);
    if (typeof navigation.setParams === 'function') {
      navigation.setParams({ flash: undefined });
    }
  }, [routeFlash, navigation]);

  const handleSelectFilter = (nextStatus: ListingStatus | '') => {
    setActionError('');
    setActionSuccess('');
    clearError();
    void loadMyListings({ status: nextStatus, page: 0 }).catch(() => {});
  };

  const handleRefresh = () => {
    if (!isActiveMember) return;
    setActionError('');
    setActionSuccess('');
    clearError();
    void loadMyListings({ status: statusFilter, page: 0 }).catch(() => {});
  };

  const handleLoadMore = () => {
    if (!isActiveMember || loading || page + 1 >= totalPages) return;
    void loadMyListings({ status: statusFilter, page: page + 1 }).catch(() => {});
  };

  const handleMutationError = useCallback((err: unknown, fallback: string) => {
    if (isRestrictedError(err)) {
      setActionError('');
      return;
    }
    const parsed = extractApiError(err, fallback);
    setActionError(parsed.message);
  }, []);

  const handlePublish = useCallback(
    async (item: ListingSummary) => {
      setBusyId(item.id);
      setActionError('');
      setActionSuccess('');
      try {
        await publish(item.id, item.version);
        setActionSuccess(t('Đã công khai tin "{0}".', item.title));
      } catch (err) {
        handleMutationError(err, t('Không thể công khai tin đăng.'));
      } finally {
        setBusyId(null);
      }
    },
    [t, publish, handleMutationError],
  );

  const handleRenew = useCallback(
    async (item: ListingSummary) => {
      setBusyId(item.id);
      setActionError('');
      setActionSuccess('');
      try {
        await renew(item.id, item.version);
        setActionSuccess(t('Đã gia hạn tin "{0}" thêm 30 ngày.', item.title));
      } catch (err) {
        handleMutationError(err, t('Không thể gia hạn tin đăng.'));
      } finally {
        setBusyId(null);
      }
    },
    [t, renew, handleMutationError],
  );

  const performWithdraw = useCallback(
    async (item: ListingSummary) => {
      setBusyId(item.id);
      setActionError('');
      setActionSuccess('');
      try {
        await withdraw(item.id, item.version);
        setActionSuccess(
          t('Đã rút tin "{0}" khỏi hiển thị công khai và giải phóng liên kết đồ vật.', item.title),
        );
      } catch (err) {
        handleMutationError(err, t('Không thể rút tin đăng.'));
      } finally {
        setBusyId(null);
      }
    },
    [t, withdraw, handleMutationError],
  );

  const confirmWithdraw = useCallback(
    (item: ListingSummary) => {
      setActionError('');
      setActionSuccess('');
      const comboNote = item.isCombo
        ? t('Toàn bộ {0} đồ vật trong combo sẽ được giải phóng liên kết khỏi tin này.', item.itemCount)
        : t('Đồ vật gắn với tin sẽ được giải phóng liên kết khỏi tin này.');
      Alert.alert(
        t('Xác nhận rút tin'),
        t('Rút tin "{0}" sẽ ngừng hiển thị tin với người mua và hoàn lại 1 suất hạn mức (nếu đang công khai). {1}', item.title, comboNote),
        [
          { text: t('Hủy'), style: 'cancel' },
          {
            text: t('Rút tin'),
            style: 'destructive',
            onPress: () => void performWithdraw(item),
          },
        ],
      );
    },
    [t, performWithdraw],
  );

  const performDelete = useCallback(
    async (item: ListingSummary) => {
      setBusyId(item.id);
      setActionError('');
      setActionSuccess('');
      try {
        await remove(item.id, item.version);
        setActionSuccess(t('Đã xóa tin "{0}".', item.title));
      } catch (err) {
        handleMutationError(err, t('Không thể xóa tin đăng.'));
      } finally {
        setBusyId(null);
      }
    },
    [t, remove, handleMutationError],
  );

  const confirmDelete = useCallback(
    (item: ListingSummary) => {
      setActionError('');
      setActionSuccess('');
      Alert.alert(
        t('Xác nhận xóa tin'),
        t('Bạn có chắc chắn muốn xóa vĩnh viễn tin "{0}"? Các liên kết với Kho đồ cá nhân sẽ được gỡ bỏ (nếu tin đã có lịch sử giao dịch, vui lòng dùng nút "Rút tin").', item.title),
        [
          { text: t('Hủy'), style: 'cancel' },
          {
            text: t('Xóa tin'),
            style: 'destructive',
            onPress: () => void performDelete(item),
          },
        ],
      );
    },
    [t, performDelete],
  );

  const actionSheetOptions = useMemo<ActionSheetOption[]>(() => {
    if (!actionSheetItem) return [];
    const item = actionSheetItem;
    const isBusy = busyId === item.id;
    const canEdit = EDITABLE_STATUSES.has(item.status);
    const canPublish =
      item.status === 'NHAP' || item.status === 'DA_RUT' || item.status === 'HET_HAN';
    const canWithdraw = item.status === 'CONG_KHAI' || item.status === 'CHO_DUYET';
    const canRenew =
      (item.status === 'CONG_KHAI' && item.renewalReminderDue) || item.status === 'HET_HAN';
    const canDelete = DELETABLE_STATUSES.has(item.status);

    const options: ActionSheetOption[] = [
      {
        key: 'view',
        label: t('Xem chi tiết'),
        icon: 'eye',
        testID: `action-sheet-view-${item.id}`,
        onPress: () => navigation.navigate('Listing', { id: item.id, listing: item }),
      },
      {
        key: 'orders',
        label: t('Giao dịch của tin này'),
        icon: 'shopping-bag',
        testID: `action-sheet-orders-${item.id}`,
        onPress: () =>
          navigation.navigate('Orders', {
            initialRole: 'SELLER',
            initialStatus: 'ALL',
            listingId: item.id,
            listingTitle: item.title,
          }),
      },
    ];

    if (canEdit) {
      options.push({
        key: 'edit',
        label: t('Sửa tin'),
        icon: 'edit-2',
        disabled: isBusy,
        testID: `action-sheet-edit-${item.id}`,
        onPress: () => navigation.navigate('EditListing', { id: item.id }),
      });
    }

    if (canPublish) {
      options.push({
        key: 'publish',
        label: item.status === 'NHAP' ? t('Công khai') : t('Công khai lại'),
        icon: 'send',
        disabled: isBusy || Boolean(quota && !quota.canPublish),
        testID: `action-sheet-publish-${item.id}`,
        onPress: () => void handlePublish(item),
      });
    }

    if (canRenew) {
      const renewBlockedByQuota =
        item.status === 'HET_HAN' && Boolean(quota && !quota.canPublish);
      options.push({
        key: 'renew',
        label: t('Gia hạn +30 ngày'),
        icon: 'refresh-cw',
        disabled: isBusy || renewBlockedByQuota,
        testID: `action-sheet-renew-${item.id}`,
        onPress: () => void handleRenew(item),
      });
    }

    if (canWithdraw) {
      options.push({
        key: 'withdraw',
        label: t('Rút tin'),
        icon: 'eye-off',
        disabled: isBusy,
        testID: `my-listing-withdraw-${item.id}`,
        onPress: () => confirmWithdraw(item),
      });
    }

    if (canDelete) {
      options.push({
        key: 'delete',
        label: t('Xóa tin'),
        icon: 'trash-2',
        destructive: true,
        disabled: isBusy,
        testID: `my-listing-delete-${item.id}`,
        onPress: () => confirmDelete(item),
      });
    }

    return options;
  }, [t, 
    actionSheetItem,
    busyId,
    quota,
    navigation,
    handlePublish,
    handleRenew,
    confirmWithdraw,
    confirmDelete,
  ]);

  if (!token) {
    return (
      <View style={styles.screen}>
        <View style={[styles.topBar, { paddingTop: topPad }]}>
          <Text accessibilityRole="header" style={styles.screenTitle}>
            {t('Tin của tôi')}
          </Text>
        </View>
        <HairlineDivider />
        <View style={styles.gatedBody}>
          <EmptyState
            icon="log-in"
            title={t('Đăng nhập để quản lý tin')}
            subtitle={t('Vui lòng đăng nhập bằng tài khoản sinh viên để quản lý tin đăng cá nhân.')}
            primaryActionLabel={t('Đăng nhập')}
            primaryActionTestID="my-listings-login-btn"
            onPrimaryAction={() => navigation.navigate('Login')}
          />
        </View>
        <BottomNavBar activeTab="MyListings" />
      </View>
    );
  }

  if (isLocked) {
    return (
      <View style={styles.screen}>
        <View style={[styles.topBar, { paddingTop: topPad }]}>
          <Text accessibilityRole="header" style={styles.screenTitle}>
            {t('Tin của tôi')}
          </Text>
        </View>
        <HairlineDivider />
        <View style={styles.lockedBody}>
          <RestrictedAccountNotice />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Quay lại tin công khai')}
            onPress={() => navigation.navigate('Listings')}
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressedState]}
          >
            <Text style={styles.secondaryBtnText}>{t('Quay lại tin công khai')}</Text>
          </Pressable>
        </View>
        <BottomNavBar activeTab="MyListings" />
      </View>
    );
  }

  if (!isActiveMember) {
    return (
      <View style={styles.screen}>
        <View style={[styles.topBar, { paddingTop: topPad }]}>
          <Text accessibilityRole="header" style={styles.screenTitle}>
            {t('Tin của tôi')}
          </Text>
        </View>
        <HairlineDivider />
        <View style={styles.gatedBody}>
          <EmptyState
            icon="shield"
            title={t('Tài khoản chưa kích hoạt')}
            subtitle={t('Tài khoản đang chờ hoàn tất xác minh email hoặc duyệt hồ sơ. Bạn chưa thể quản lý tin đăng.')}
            primaryActionLabel={t('Quay lại tin công khai')}
            onPrimaryAction={() => navigation.navigate('Listings')}
          />
        </View>
        <BottomNavBar activeTab="MyListings" />
      </View>
    );
  }

  const visibleError = actionError || error || '';

  return (
    <View style={styles.screen}>
      {/* Top SafeArea Header */}
      <View style={[styles.topBar, { paddingTop: topPad }]}>
        <Text accessibilityRole="header" style={styles.screenTitle}>
          {t('Tin của tôi')}
        </Text>
        <View style={styles.topBarActions}>
          <Pressable
            testID="my-listings-transactions-btn"
            accessibilityRole="button"
            accessibilityLabel={
              pendingTxCount > 0
                ? t('Giao dịch của tôi ({0} cần xử lý)', pendingTxCount)
                : t('Giao dịch của tôi')
            }
            onPress={() => navigation.navigate('Transactions', { initialRole: 'SELLER' })}
            style={({ pressed }) => [styles.txShortcutBtn, pressed && styles.pressedState]}
          >
            <Icon name="shopping-bag" size={16} color={semantic.color.textPrimary} />
            {pendingTxCount > 0 ? (
              <View style={styles.txShortcutBadge} testID="my-listings-transactions-badge">
                <Text style={styles.txShortcutBadgeText}>
                  {pendingTxCount > 9 ? '9+' : String(pendingTxCount)}
                </Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            testID="my-listings-orders-btn"
            accessibilityRole="button"
            accessibilityLabel={t('Yêu cầu giữ chỗ & lịch hẹn')}
            onPress={() => navigation.navigate('Orders', { initialRole: 'SELLER' })}
            style={({ pressed }) => [styles.ordersBtn, pressed && styles.pressedState]}
          >
            <Icon name="calendar" size={14} color={semantic.color.textPrimary} />
            <Text style={styles.ordersBtnText}>{t('Giữ chỗ')}</Text>
          </Pressable>
          <Pressable
            testID="my-listings-create-btn"
            accessibilityRole="button"
            accessibilityLabel={t('Tạo tin')}
            onPress={() => navigation.navigate('CreateListing')}
            style={({ pressed }) => [styles.createBtn, pressed && styles.createBtnPressed]}
          >
            <Icon name="plus" size={16} color={component.button.primaryFg} />
            <Text style={styles.createBtnText}>{t('Tạo tin')}</Text>
          </Pressable>
        </View>
      </View>

      {/* Flush Seller Summary + Lucian #299 QuotaMeter */}
      {quota ? (
        <View style={styles.quotaStrip} testID="my-listings-quota-card">
          <View style={styles.metricsRow} testID="seller-summary-metrics">
            <View style={styles.metricTile}>
              <Text style={styles.metricValue}>
                {quota.activeCount}/{quota.limit}
              </Text>
              <Text style={styles.metricLabel}>{t('Đang mở')}</Text>
            </View>
            <View style={styles.metricTile}>
              <Text style={styles.metricValue}>{totalElements}</Text>
              <Text style={styles.metricLabel}>
                {statusFilter ? t('Trong mục này') : t('Tổng tin')}
              </Text>
            </View>
            <View style={styles.metricTile}>
              <Text
                style={[
                  styles.metricValue,
                  quota.reputationScore >= quota.highTierThreshold && styles.metricValueHighTrust,
                ]}
              >
                {quota.reputationScore}
              </Text>
              <Text style={styles.metricLabel}>{t('Điểm uy tín')}</Text>
            </View>
          </View>

          <QuotaMeter
            activeCount={quota.activeCount}
            limit={quota.limit}
            reputationScore={quota.reputationScore}
            highTierThreshold={quota.highTierThreshold}
            standardLimit={quota.standardLimit}
            highTierLimit={quota.highTierLimit}
            label={t('Hạn mức tin đang mở')}
            showUnlockCue={false}
            warningMessage={
              quota.remaining === 0
                ? t('Đã dùng hết hạn mức công khai. Bạn vẫn có thể lưu Bản nháp hoặc rút bớt tin cũ.')
                : undefined
            }
            style={styles.quotaMeterFlush}
          />
          <View style={styles.quotaSubRow}>
            <Text style={styles.quotaCountText}>
              {t('Đang mở/giữ chỗ:')} {quota.activeCount} / {quota.limit} tin
            </Text>
            <Text style={styles.quotaRepText}>{t('Uy tín:')} {quota.reputationScore}</Text>
          </View>
        </View>
      ) : null}

      {/* Lucian #048 UnderlineTabs */}
      <UnderlineTabs
        items={STATUS_TABS}
        value={statusFilter}
        onChange={handleSelectFilter}
        accessibilityLabel={t('Lọc trạng thái tin đăng')}
        testID="my-listings-status-tabs"
      />

      {visibleRestriction || visibleError ? (
        <View style={styles.alertsStack}>
          {visibleRestriction ? <RestrictedAccountNotice /> : null}
          {visibleError ? <InlineBanner tone="danger" message={visibleError} /> : null}
        </View>
      ) : null}

      <FlatList
        data={myListings}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={handleRefresh}
            tintColor={semantic.color.accent}
          />
        }
        ItemSeparatorComponent={() => <HairlineDivider insetLeft={semantic.spacing.pageX} />}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          !loading ? (
            <EmptyState
              testID="my-listings-empty"
              icon="tag"
              title={
                statusFilter ? t('Không có tin đăng ở trạng thái này') : t('Bạn chưa có tin đăng nào')
              }
              subtitle={
                statusFilter
                  ? t('Hãy thử chuyển sang mục khác hoặc tạo tin đăng mới từ Kho đồ cá nhân.')
                  : t('Bắt đầu đăng bán hoặc cho tặng đồ dùng KTX ngay từ Kho đồ cá nhân của bạn.')
              }
              primaryActionLabel={t('Tạo tin mới')}
              primaryActionTestID="my-listings-empty-create-btn"
              onPrimaryAction={() => navigation.navigate('CreateListing')}
            />
          ) : undefined
        }
        ListFooterComponent={
          page + 1 < totalPages ? (
            <View style={styles.loadMoreWrap}>
              <Pressable
                testID="my-listings-load-more"
                accessibilityRole="button"
                accessibilityLabel={t('Tải thêm tin')}
                accessibilityState={{ disabled: loading, busy: loading }}
                disabled={loading}
                onPress={handleLoadMore}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  loading && styles.disabledState,
                  pressed && !loading && styles.pressedState,
                ]}
              >
                <Text style={styles.secondaryBtnText}>
                  {loading ? t('Đang tải...') : t('Tải thêm tin')}
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => {
          const statusMeta = LISTING_STATUS_META[item.status];
          const isBusy = busyId === item.id;
          const isReserved = item.status === 'GIU_CHO';
          const canEdit = EDITABLE_STATUSES.has(item.status);
          const canPublish = item.status === 'NHAP' || item.status === 'DA_RUT';
          const canRenewExpired = item.status === 'HET_HAN';
          const thumb = item.thumbnailUrl ?? item.images[0] ?? null;
          const expiryMeta = formatExpiryMeta(item);
          const locationLabel = systemText(item.locationName) || item.locationText || '';
          const metaLine = [locationLabel, expiryMeta, item.courseCode].filter(Boolean).join(' · ');
          const publishDisabled = isBusy || Boolean(quota && !quota.canPublish);
          const renewExpiredDisabled = isBusy || Boolean(quota && !quota.canPublish);

          return (
            <View style={styles.rowContainer} testID={`my-listing-card-${item.id}`}>
              <Pressable
                testID={`my-listing-view-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={`Xem ${item.title}`}
                onPress={() => navigation.navigate('Listing', { id: item.id, listing: item })}
                style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
              >
                <View style={styles.thumbWrap}>
                  {thumb ? (
                    <MediaImage
                      uri={thumb}
                      authToken={
                        item.status === 'CONG_KHAI' || item.status === 'GIU_CHO' ? null : token
                      }
                      style={styles.thumb}
                      resizeMode="cover"
                      accessibilityLabel={item.title}
                    />
                  ) : (
                    <View style={styles.thumbPlaceholder}>
                      <Icon name="image" size={22} color={semantic.color.textSecondary} />
                    </View>
                  )}
                  {item.images.length > 1 ? (
                    <View style={styles.thumbCountBadge}>
                      <Icon name="camera" size={10} color={semantic.color.textInverse} />
                      <Text style={styles.thumbCountText}>{item.images.length}</Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.rowInfo}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {item.title}
                  </Text>

                  <View style={styles.priceRow}>
                    <Text style={[styles.priceText, item.isFree && styles.priceFreeText]}>
                      {formatVnd(item.priceVnd)}
                    </Text>
                    {item.isCombo ? (
                      <StatusIndicator
                        label={t('Combo · {0} món', item.itemCount)}
                        tone="neutral"
                        variant="soft"
                      />
                    ) : null}
                  </View>

                  {metaLine ? (
                    <Text style={styles.metaLine} numberOfLines={1}>
                      {metaLine}
                    </Text>
                  ) : null}

                  <StatusIndicator
                    testID={`my-listing-status-${item.id}`}
                    label={statusMeta.label}
                    tone={statusMeta.tone}
                    variant={statusMeta.tier}
                    style={styles.statusSelfStart}
                  />
                </View>
              </Pressable>

              {item.hasUnavailableItems &&
              item.status !== 'KET_THUC' &&
              !(isReserved && Boolean(item.activeTransactionId)) ? (
                <InlineBanner
                  tone="warning"
                  testID={`unavailable-items-${item.id}`}
                  message={t('Một đồ vật trong tin hiện đang được giữ hoặc đã chuyển giao ở tin khác.')}
                />
              ) : null}

              {item.renewalReminderDue && item.status === 'CONG_KHAI' ? (
                <InlineBanner
                  tone="warning"
                  testID={`renewal-banner-${item.id}`}
                  message={t('Tin sắp hết hạn trong 7 ngày tới. Gia hạn để tiếp tục hiển thị thêm 30 ngày.')}
                  actionLabel={isBusy ? t('Đang gia hạn...') : t('Gia hạn +30 ngày')}
                  actionTestID={`renew-banner-btn-${item.id}`}
                  onActionPress={() => {
                    if (!isBusy) {
                      void handleRenew(item);
                    }
                  }}
                />
              ) : null}

              {isReserved ? (
                <InlineBanner
                  tone="warning"
                  icon="lock"
                  testID={`locked-badge-${item.id}`}
                  message={t('Tin đang được giữ chỗ cho giao dịch — không thể sửa, rút tin hoặc xóa lúc này.')}
                  actionLabel={t('Xem giao dịch')}
                  actionTestID={`my-listing-view-order-${item.id}`}
                  onActionPress={() =>
                    navigation.navigate('Orders', {
                      initialRole: 'SELLER',
                      initialStatus: 'ALL',
                      listingId: item.id,
                      listingTitle: item.title,
                    })
                  }
                />
              ) : null}

              {/* Compact Row Actions: max 1 primary contextual action + overflow trigger */}
              <View style={styles.rowActions}>
                <View style={styles.primaryActionSlot}>
                  {isReserved ? (
                    <Pressable
                      testID={`my-listing-handover-${item.id}`}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={t('Xử lý bàn giao {0}', item.title)}
                      onPress={() => {
                        if (item.activeTransactionId) {
                          navigation.navigate('TransactionDetail', { id: item.activeTransactionId });
                        } else {
                          navigation.navigate('Transactions', { initialRole: 'SELLER' });
                        }
                      }}
                      style={({ pressed }) => [
                        styles.inlinePrimaryBtn,
                        pressed && styles.pressedState,
                      ]}
                    >
                      <Text style={styles.inlinePrimaryText}>{t('Xử lý bàn giao')}</Text>
                    </Pressable>
                  ) : canPublish ? (
                    <Pressable
                      testID={`my-listing-publish-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('Công khai {0}', item.title)}
                      accessibilityState={{ disabled: publishDisabled }}
                      disabled={publishDisabled}
                      onPress={() => void handlePublish(item)}
                      style={({ pressed }) => [
                        styles.inlinePrimaryBtn,
                        publishDisabled && styles.disabledState,
                        pressed && !publishDisabled && styles.pressedState,
                      ]}
                    >
                      <Text style={styles.inlinePrimaryText}>{t('Công khai')}</Text>
                    </Pressable>
                  ) : canRenewExpired ? (
                    <Pressable
                      testID={`my-listing-renew-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('Gia hạn {0}', item.title)}
                      accessibilityState={{ disabled: renewExpiredDisabled }}
                      disabled={renewExpiredDisabled}
                      onPress={() => void handleRenew(item)}
                      style={({ pressed }) => [
                        styles.inlinePrimaryBtn,
                        renewExpiredDisabled && styles.disabledState,
                        pressed && !renewExpiredDisabled && styles.pressedState,
                      ]}
                    >
                      <Text style={styles.inlinePrimaryText}>{t('Gia hạn')}</Text>
                    </Pressable>
                  ) : canEdit ? (
                    <Pressable
                      testID={`my-listing-edit-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('Sửa {0}', item.title)}
                      accessibilityState={{ disabled: isBusy }}
                      disabled={isBusy}
                      onPress={() => navigation.navigate('EditListing', { id: item.id })}
                      style={({ pressed }) => [
                        styles.inlineSecondaryBtn,
                        isBusy && styles.disabledState,
                        pressed && !isBusy && styles.pressedState,
                      ]}
                    >
                      <Icon name="edit-2" size={14} color={semantic.color.textPrimary} />
                      <Text style={styles.inlineSecondaryText}>{t('Sửa')}</Text>
                    </Pressable>
                  ) : null}
                </View>

                <Pressable
                  testID={`my-listing-more-${item.id}`}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('Tùy chọn {0}', item.title)}
                  accessibilityState={{ disabled: isBusy }}
                  disabled={isBusy}
                  onPress={() => setActionSheetItem(item)}
                  style={({ pressed }) => [
                    styles.moreBtn,
                    isBusy && styles.disabledState,
                    pressed && !isBusy && styles.pressedState,
                  ]}
                >
                  <Icon name="more-horizontal" size={16} color={semantic.color.textSecondary} />
                  <Text style={styles.moreBtnText}>{t('Tùy chọn')}</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />

      <ActionSheet
        visible={Boolean(actionSheetItem)}
        onClose={() => setActionSheetItem(null)}
        title={actionSheetItem?.title}
        subtitle={actionSheetItem ? LISTING_STATUS_META[actionSheetItem.status].label : undefined}
        options={actionSheetOptions}
        cancelLabel={t('Hủy')}
        testID="my-listing-action-sheet"
      />

      {/* F-17: xác nhận thành công phải tự tắt và không đẩy danh sách xuống (ADR §4). */}
      <Toast
        testID="my-listings-toast"
        visible={Boolean(actionSuccess)}
        message={actionSuccess}
        tone="success"
        triggerKey={actionSuccess}
        bottomOffset={
          component.bottomNav.height +
          Math.max(insets?.bottom ?? 0, primitive.space[2]) +
          primitive.space[2]
        }
        onDismiss={() => setActionSuccess('')}
      />

      <BottomNavBar activeTab="MyListings" />
    </View>
  );
}

const THUMB_SIZE = 88;

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    gap: primitive.space[3],
  },
  screenTitle: {
    ...semantic.type.screenTitle,
  },
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  txShortcutBtn: {
    width: component.button.minHeightSm,
    height: component.button.minHeightSm,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  txShortcutBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accent,
    borderWidth: 1.5,
    borderColor: semantic.color.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txShortcutBadgeText: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textInverse,
  },
  ordersBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    minHeight: component.button.minHeightSm,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
  },
  ordersBtnText: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    minHeight: component.button.minHeightSm,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.full,
    backgroundColor: component.button.primaryBg,
  },
  createBtnPressed: {
    backgroundColor: component.button.primaryPressedBg,
  },
  createBtnText: {
    ...semantic.type.label,
    color: component.button.primaryFg,
  },
  quotaStrip: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    gap: primitive.space[2],
  },
  metricsRow: {
    flexDirection: 'row',
    gap: primitive.space[2],
  },
  metricTile: {
    flex: 1,
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.md,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[2],
    alignItems: 'center',
    gap: 2,
  },
  metricValue: {
    fontSize: primitive.fontSize.lg,
    lineHeight: 22,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textPrimary,
  },
  metricValueHighTrust: {
    color: semantic.color.freeFg,
  },
  metricLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textSecondary,
  },
  quotaMeterFlush: {
    paddingVertical: 0,
  },
  quotaSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  quotaCountText: {
    ...semantic.type.micro,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textSecondary,
  },
  quotaRepText: {
    ...semantic.type.micro,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  alertsStack: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    gap: primitive.space[2],
    backgroundColor: semantic.color.bgSurface,
  },
  gatedBody: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
    justifyContent: 'center',
  },
  lockedBody: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[6],
    gap: primitive.space[4],
  },
  listContent: {
    flexGrow: 1,
    paddingBottom: primitive.space[4],
    backgroundColor: semantic.color.bgSurface,
  },
  loadMoreWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[4],
  },
  rowContainer: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    gap: primitive.space[2.5],
  },
  rowMain: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[3],
  },
  rowPressed: {
    opacity: primitive.opacity.pressed,
  },
  thumbWrap: {
    position: 'relative',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgTrack,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  thumbPlaceholder: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbCountBadge: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: semantic.color.overlayDark,
    borderRadius: primitive.radius.xs,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  thumbCountText: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
  },
  rowInfo: {
    flex: 1,
    gap: primitive.space[1],
  },
  rowTitle: {
    ...semantic.type.cardTitle,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  priceText: {
    ...semantic.type.price,
    color: semantic.color.accent,
  },
  priceFreeText: {
    color: semantic.color.freeFg,
  },
  metaLine: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    /* Lỗi #1: nút thao tác phải dính sát nhau, không đẩy "Tùy chọn" sang mép phải. */
    justifyContent: 'flex-start',
    gap: primitive.space[2],
    paddingTop: primitive.space[1],
    flexWrap: 'wrap',
  },
  primaryActionSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    flexWrap: 'wrap',
  },
  statusSelfStart: {
    alignSelf: 'flex-start',
  },
  inlinePrimaryBtn: {
    minHeight: 40,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlinePrimaryText: {
    ...semantic.type.label,
    color: semantic.color.accent,
  },
  inlineSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    minHeight: 34,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
  },
  inlineSecondaryText: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  moreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    minHeight: 34,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
  },
  moreBtnText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  secondaryBtn: {
    minHeight: component.button.minHeight,
    paddingHorizontal: component.button.paddingX,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: primitive.fontSize.base,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  disabledState: {
    opacity: primitive.opacity.disabled,
  },
  pressedState: {
    opacity: primitive.opacity.pressed,
  },
});
