import { translate, useTranslation } from '../i18n';
import { useCallback, useContext, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { Nav } from '../navigation';
import { MediaImage } from '../components/MediaImage';
import { useSession } from '../auth/session';
import { useInventory } from '../inventory/store';
import type { InventoryItem, InventoryItemStatus } from '../inventory/types';
import {
  BottomNavBar,
  EmptyState,
  HairlineDivider,
  Icon,
  InlineBanner,
  SkeletonBox,
  StatusIndicator,
  Toast,
  UnderlineTabs,
  type BottomNavTab,
  type StatusTone,
  type ToastTone,
  type UnderlineTabItem,
} from '../components/ui';
import { component, primitive, semantic } from '../theme';

function getItemStatusPresentation(status: InventoryItemStatus): {
  label: string;
  tone: StatusTone;
} {
  if (status === 'DANG_GIU') {
    return { label: translate('Đang giữ'), tone: 'warning' };
  }
  if (status === 'DA_CHUYEN_GIAO') {
    return { label: translate('Đã chuyển giao'), tone: 'neutral' };
  }
  return { label: translate('Khả dụng'), tone: 'success' };
}

type StatusFilter = 'ALL' | InventoryItemStatus;

export default function InventoryListScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const insets = useContext(SafeAreaInsetsContext);
  const token = useSession((s) => s.token);
  const user = useSession((s) => s.user);

  const { items, loading, error, loadItems, deleteItem, clearError } = useInventory();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string>('');
  /**
   * Lý do không thao tác được. Lỗi #1 bỏ Alert; lỗi #9 đổi từ banner tĩnh sang Toast tự tắt.
   * `seq` để chạm cùng một lý do hai lần vẫn reset được bộ đếm tự tắt.
   */
  const [notice, setNotice] = useState<{ message: string; tone: ToastTone; seq: number } | null>(
    null,
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const hasLoadedOnce = useRef(false);

  const canCreate = Boolean(token) && !(user && !user.roles.includes('MEMBER'));
  const readyCount = items.filter((entry) => entry.trangThai === 'KHA_DUNG').length;
  const onHoldCount = items.filter((entry) => entry.trangThai === 'DANG_GIU').length;
  const handedOverCount = items.filter((entry) => entry.trangThai === 'DA_CHUYEN_GIAO').length;
  const linkedCount = items.filter((entry) => entry.linkedListingCount > 0).length;

  const filteredItems = useMemo(
    () =>
      statusFilter === 'ALL'
        ? items
        : items.filter((entry) => entry.trangThai === statusFilter),
    [items, statusFilter],
  );

  const statusTabs = useMemo<UnderlineTabItem<StatusFilter>[]>(
    () => [
      { value: 'ALL', label: t('Tất cả'), count: items.length, testID: 'inventory-filter-ALL' },
      { value: 'KHA_DUNG', label: t('Khả dụng'), count: readyCount, testID: 'inventory-filter-KHA_DUNG' },
      { value: 'DANG_GIU', label: t('Đang giữ'), count: onHoldCount, testID: 'inventory-filter-DANG_GIU' },
      {
        value: 'DA_CHUYEN_GIAO',
        label: t('Đã chuyển giao'),
        count: handedOverCount,
        testID: 'inventory-filter-DA_CHUYEN_GIAO',
      },
    ],
    [t, handedOverCount, items.length, onHoldCount, readyCount],
  );

  /* F-24: `useInventory` khởi tạo `loading: false, items: []` nên khung hình đầu
     `loading` vẫn false → trước đây chớp ngay “Kho đồ trống”. Chỉ coi là đã tải xong
     khi `loadItems` đã kết thúc (hoặc có lỗi), không chỉ dựa vào `loading`. */
  const firstLoadPending = items.length === 0 && !error && (loading || !hasLoadedOnce.current);

  useFocusEffect(
    useCallback(() => {
      setActionError('');
      // Lỗi #9: thông báo chỉ thuộc về lần bấm vừa rồi, rời màn hình là bỏ.
      setNotice(null);
      clearError();
      void loadItems()
        .catch(() => {})
        .finally(() => {
          hasLoadedOnce.current = true;
        });
      /* F-24: rời màn hình phải dọn thông báo luôn, không đợi lần focus sau. */
      return () => setNotice(null);
    }, [loadItems, clearError]),
  );

  const handleRefresh = async () => {
    setActionError('');
    clearError();
    try {
      await loadItems();
    } catch {
      // error handled in store
    }
  };

  const confirmDelete = (item: InventoryItem) => {
    setActionError('');
    setNotice(null);

    Alert.alert(
      t('Xác nhận xóa'),
      t('Bạn có chắc chắn muốn xóa "{0}" khỏi kho cá nhân?', item.ten),
      [
        { text: t('Hủy'), style: 'cancel' },
        {
          text: t('Xóa'),
          style: 'destructive',
          onPress: () => performDelete(item.id, item.version),
        },
      ],
    );
  };

  const performDelete = async (id: string, version?: number) => {
    setDeletingId(id);
    setActionError('');
    setNotice(null);
    try {
      await deleteItem(id, version);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '';
      setActionError(message || t('Không thể xóa đồ vật.'));
    } finally {
      setDeletingId(null);
    }
  };

  const notifyLocked = (reason: string) => {
    // Lỗi #1: không chặn màn hình bằng Alert. Lỗi #9: Toast tự tắt thay vì banner nằm mãi.
    setActionError('');
    setNotice((prev) => ({
      message: reason || t('Bạn không có quyền sửa hoặc xóa đồ vật này.'),
      tone: 'warning',
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleBottomNav = (target: BottomNavTab) => {
    if (target === 'InventoryList') return;
    if (target === 'CreateListing') {
      navigation.navigate('CreateListing');
      return;
    }
    navigation.navigate(target);
  };

  return (
    <View style={styles.screen}>
      {/* SafeArea Flat Top Bar */}
      <View style={[styles.topBar, { paddingTop: (insets?.top ?? 0) + primitive.space[3] }]}>
        <View style={styles.topBarTitleWrap}>
          <Text accessibilityRole="header" style={styles.topBarTitle}>
            {t('Kho đồ cá nhân')}
          </Text>
          {items.length > 0 ? (
            <Text style={styles.topBarSubtitle}>{items.length} {t('đồ vật trong kho')}</Text>
          ) : null}
        </View>

        <Pressable
          testID="add-inventory-item-button"
          accessibilityRole="button"
          accessibilityLabel={t('Thêm đồ vật')}
          accessibilityState={{ disabled: !canCreate }}
          disabled={!canCreate}
          onPress={() => navigation.navigate('InventoryForm', { mode: 'create' })}
          style={({ pressed }) => [
            styles.addButton,
            !canCreate && styles.disabled,
            pressed && canCreate && styles.addButtonPressed,
          ]}
        >
          <Icon name="plus" size={16} color={component.button.primaryFg} />
          <Text style={styles.addButtonText}>{t('Thêm đồ vật')}</Text>
        </Pressable>
      </View>

      {items.length > 0 ? (
        <View style={styles.filterWrap}>
          <View style={styles.summaryStrip} testID="inventory-summary-strip">
            <Pressable
              testID="inventory-summary-tile-all"
              accessibilityRole="button"
              accessibilityLabel={t('Lọc tất cả {0} đồ vật', items.length)}
              accessibilityState={{ selected: statusFilter === 'ALL' }}
              onPress={() => setStatusFilter('ALL')}
              style={({ pressed }) => [
                styles.summaryTile,
                statusFilter === 'ALL' && styles.summaryTileActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.summaryValue}>{items.length}</Text>
              <Text style={styles.summaryLabel}>{t('Tổng món')}</Text>
            </Pressable>
            <Pressable
              testID="inventory-summary-tile-ready"
              accessibilityRole="button"
              accessibilityLabel={t('Lọc {0} đồ vật khả dụng', readyCount)}
              accessibilityState={{ selected: statusFilter === 'KHA_DUNG' }}
              onPress={() => setStatusFilter('KHA_DUNG')}
              style={({ pressed }) => [
                styles.summaryTile,
                statusFilter === 'KHA_DUNG' && styles.summaryTileActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.summaryValue, styles.summaryValueReady]}>{readyCount}</Text>
              <Text style={styles.summaryLabel}>{t('Sẵn sàng')}</Text>
            </Pressable>
            <Pressable
              testID="inventory-summary-tile-linked"
              accessibilityRole="button"
              accessibilityLabel={t('{0} đồ vật đang gắn tin', linkedCount)}
              onPress={() => {
                if (linkedCount === 0) return;
                // Lỗi #9: thông tin ngắn cũng dùng Toast, không chiếm chỗ của danh sách.
                setActionError('');
                setNotice((prev) => ({
                  message: t('Có {0} đồ vật đang gắn với tin đăng.', linkedCount),
                  tone: 'info',
                  seq: (prev?.seq ?? 0) + 1,
                }));
              }}
              style={({ pressed }) => [styles.summaryTile, pressed && styles.pressed]}
            >
              <Text style={styles.summaryValue}>{linkedCount}</Text>
              <Text style={styles.summaryLabel}>{t('Đang gắn tin')}</Text>
            </Pressable>
          </View>

          <View style={styles.filterTabsWrap}>
            <UnderlineTabs
              testID="inventory-status-filter"
              items={statusTabs}
              value={statusFilter}
              onChange={setStatusFilter}
              accessibilityLabel={t('Lọc kho đồ theo trạng thái')}
            />
          </View>
        </View>
      ) : null}

      {error || actionError ? (
        <View style={styles.bannerWrap}>
          <InlineBanner tone="danger" message={actionError || error || ''} />
        </View>
      ) : null}

      {firstLoadPending ? (
        <View style={styles.skeletonWrap} testID="inventory-list-skeleton">
          {[0, 1, 2, 3].map((row) => (
            <View key={row} style={styles.skeletonRow}>
              <SkeletonBox width={80} height={80} radius={primitive.radius.md} />
              <View style={styles.skeletonTextCol}>
                <SkeletonBox width="70%" height={16} />
                <SkeletonBox width="90%" height={12} />
                <SkeletonBox width="45%" height={12} />
              </View>
            </View>
          ))}
        </View>
      ) : (
      <FlatList
        data={filteredItems}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={handleRefresh}
            tintColor={semantic.color.accent}
            colors={[semantic.color.accent]}
          />
        }
        ItemSeparatorComponent={() => (
          <View style={styles.separatorHost}>
            <HairlineDivider insetLeft={semantic.spacing.pageX + 80 + primitive.space[3]} />
          </View>
        )}
        contentContainerStyle={[
          styles.listContent,
          filteredItems.length === 0 && styles.listContentEmpty,
        ]}
        ListEmptyComponent={
          !loading ? (
            statusFilter !== 'ALL' ? (
              <EmptyState
                testID="inventory-filter-empty-state"
                icon="filter"
                title={t('Không có đồ vật {0}', getItemStatusPresentation(
                  statusFilter as InventoryItemStatus,
                ).label.toLowerCase())}
                subtitle={t('Thử chọn trạng thái khác hoặc xem toàn bộ kho đồ của bạn.')}
                primaryActionLabel={t('Xem tất cả')}
                onPrimaryAction={() => setStatusFilter('ALL')}
                primaryActionTestID="inventory-filter-reset-button"
              />
            ) : (
              <EmptyState
                testID="inventory-empty-state"
                icon="package"
                title={t('Kho đồ trống')}
                subtitle={t('Bạn chưa có món đồ nào trong kho cá nhân. Hãy thêm đồ vật để sẵn sàng đăng tin thanh lý!')}
                primaryActionLabel={canCreate ? t('Thêm đồ vật ngay') : undefined}
                onPrimaryAction={
                  canCreate
                    ? () => navigation.navigate('InventoryForm', { mode: 'create' })
                    : undefined
                }
                primaryActionTestID="empty-add-inventory-item-button"
              />
            )
          ) : undefined
        }
        renderItem={({ item }) => {
          const isEditable =
            item.canEdit && item.trangThai === 'KHA_DUNG' && item.linkedListingCount === 0;
          const isDeletable =
            item.canDelete && item.trangThai === 'KHA_DUNG' && item.linkedListingCount === 0;
          const isDeleting = deletingId === item.id;
          const statusMeta = getItemStatusPresentation(item.trangThai);
          const rowLockReason =
            item.linkedListingCount > 0
              ? t('Đồ vật đang gắn với tin đăng, không thể sửa hoặc xóa.')
              : item.trangThai === 'DANG_GIU'
                ? t('Đồ vật đang được giữ chỗ trong giao dịch khác, không thể sửa hoặc xóa.')
                : item.trangThai === 'DA_CHUYEN_GIAO'
                  ? t('Đồ vật đã chuyển giao, không thể sửa hoặc xóa.')
                  : t('Bạn không có quyền sửa hoặc xóa đồ vật này.');

          return (
            <View style={styles.itemSurface} testID={`inventory-item-${item.id}`}>
              <Pressable
                testID={`view-detail-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={t('Xem chi tiết {0}', item.ten)}
                onPress={() => navigation.navigate('InventoryDetail', { id: item.id })}
                style={({ pressed }) => [
                  styles.itemMainRow,
                  pressed && styles.itemMainRowPressed,
                ]}
              >
                <View style={styles.thumbWrap}>
                  {item.hinhAnh && item.hinhAnh.length > 0 ? (
                    <MediaImage
                      uri={item.hinhAnh[0]}
                      authToken={token}
                      style={styles.thumbnail}
                      accessibilityLabel={item.ten}
                    />
                  ) : (
                    <View style={styles.thumbnailPlaceholder}>
                      <Icon name="image" size={22} color={semantic.color.textSecondary} />
                    </View>
                  )}
                  {item.hinhAnh && item.hinhAnh.length > 1 ? (
                    <View style={styles.photoCountBadge}>
                      <Icon name="camera" size={10} color={semantic.color.textInverse} />
                      <Text style={styles.photoCountText}>{item.hinhAnh.length}</Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.itemInfo}>
                  <Text style={styles.itemName} numberOfLines={1}>
                    {item.ten}
                  </Text>

                  <Text style={styles.itemCondition} numberOfLines={2}>
                    {item.tinhTrang}
                  </Text>

                  <View style={styles.metaRow}>
                    <StatusIndicator
                      variant="dot"
                      tone={statusMeta.tone}
                      label={statusMeta.label}
                    />
                    <Text style={styles.metaDot} accessibilityElementsHidden>
                      ·
                    </Text>
                    <Text style={styles.listingCount} numberOfLines={1}>
                      {item.linkedListingCount > 0
                        ? t('Đang gắn với {0} tin đăng', item.linkedListingCount)
                        : t('Chưa gắn tin đăng')}
                    </Text>
                  </View>
                </View>

                <View style={styles.chevronWrap}>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </View>
              </Pressable>

              <View style={styles.rowActions}>
                {canCreate && item.trangThai === 'KHA_DUNG' ? (
                  <Pressable
                    testID={`quick-list-item-${item.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('Đăng tin cho {0}', item.ten)}
                    hitSlop={4}
                    onPress={() =>
                      navigation.navigate('CreateListing', { preselectedItemId: item.id })
                    }
                    style={({ pressed }) => [styles.quickListBtn, pressed && styles.pressed]}
                  >
                    <Icon name="tag" size={13} color={semantic.color.accent} />
                    <Text style={styles.quickListText}>{t('Đăng tin')}</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  testID={`edit-item-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={t('Sửa')}
                  /* F-26: nút luôn bấm được (để hiện lý do khóa) nên không khai báo
                     `accessibilityState.disabled` — TalkBack sẽ chặn kích hoạt. */
                  accessibilityHint={isEditable ? undefined : rowLockReason}
                  onPress={() => {
                    if (!isEditable) {
                      notifyLocked(rowLockReason);
                      return;
                    }
                    navigation.navigate('InventoryForm', { mode: 'edit', id: item.id, item });
                  }}
                  style={({ pressed }) => [
                    styles.inlineActionBtn,
                    !isEditable && styles.disabled,
                    pressed && isEditable && styles.pressed,
                  ]}
                >
                  <Icon name="edit-2" size={14} color={semantic.color.textPrimary} />
                  <Text style={styles.inlineActionText}>{t('Sửa')}</Text>
                </Pressable>

                <Pressable
                  testID={`delete-item-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={t('Xóa')}
                  accessibilityState={{ busy: isDeleting }}
                  accessibilityHint={isDeletable ? undefined : rowLockReason}
                  onPress={() => {
                    if (isDeleting) return;
                    if (!isDeletable) {
                      notifyLocked(rowLockReason);
                      return;
                    }
                    confirmDelete(item);
                  }}
                  style={({ pressed }) => [
                    styles.inlineActionBtn,
                    (!isDeletable || isDeleting) && styles.disabled,
                    pressed && isDeletable && !isDeleting && styles.pressed,
                  ]}
                >
                  {isDeleting ? (
                    <ActivityIndicator size="small" color={semantic.color.danger} />
                  ) : (
                    <Icon name="trash-2" size={14} color={semantic.color.danger} />
                  )}
                  <Text style={styles.inlineActionDangerText}>{t('Xóa')}</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />
      )}

      <BottomNavBar activeTab="InventoryList" onNavigate={handleBottomNav} />

      {/* Lỗi #9: thông báo khóa nằm trên thanh điều hướng, tự tắt sau 3.4s. */}
      <Toast
        testID="inventory-toast"
        visible={Boolean(notice)}
        message={notice?.message ?? ''}
        tone={notice?.tone ?? 'warning'}
        triggerKey={notice?.seq ?? 0}
        bottomOffset={
          component.bottomNav.height +
          Math.max(insets?.bottom ?? 0, primitive.space[2]) +
          primitive.space[2]
        }
        onDismiss={() => setNotice(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[3],
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
  },
  topBarTitleWrap: {
    flex: 1,
    gap: 2,
  },
  topBarTitle: {
    ...semantic.type.screenTitle,
  },
  topBarSubtitle: {
    ...semantic.type.micro,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    minHeight: component.button.minHeightSm,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.md,
    backgroundColor: component.button.primaryBg,
  },
  addButtonPressed: {
    backgroundColor: component.button.primaryPressedBg,
  },
  addButtonText: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.primaryFg,
  },
  summaryStrip: {
    flexDirection: 'row',
    gap: primitive.space[2],
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
  },
  filterWrap: {
    backgroundColor: semantic.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
  },
  filterTabsWrap: {
    paddingHorizontal: semantic.spacing.pageX,
  },
  summaryTileActive: {
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  skeletonWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    gap: primitive.space[4],
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  skeletonTextCol: {
    flex: 1,
    gap: primitive.space[2],
  },
  summaryTile: {
    flex: 1,
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.md,
    paddingVertical: primitive.space[2],
    paddingHorizontal: primitive.space[2],
    alignItems: 'center',
    gap: 2,
  },
  summaryValue: {
    fontSize: primitive.fontSize.lg,
    lineHeight: 22,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textPrimary,
  },
  summaryValueReady: {
    color: semantic.color.freeFg,
  },
  summaryLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textSecondary,
  },
  bannerWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
  },
  listContent: {
    paddingBottom: primitive.space[6],
  },
  listContentEmpty: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  separatorHost: {
    backgroundColor: semantic.color.bgSurface,
  },
  itemSurface: {
    backgroundColor: semantic.color.bgSurface,
  },
  itemMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    paddingBottom: primitive.space[2],
    gap: primitive.space[3],
  },
  itemMainRowPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  thumbWrap: {
    position: 'relative',
    width: 80,
    height: 80,
  },
  thumbnail: {
    width: 80,
    height: 80,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  thumbnailPlaceholder: {
    width: 80,
    height: 80,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoCountBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: semantic.color.overlayDark,
    borderRadius: primitive.radius.xs,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  photoCountText: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
  },
  itemInfo: {
    flex: 1,
    gap: primitive.space[1],
  },
  itemName: {
    ...semantic.type.cardTitle,
  },
  itemCondition: {
    ...semantic.type.caption,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
    marginTop: 2,
  },
  metaDot: {
    ...semantic.type.micro,
  },
  listingCount: {
    ...semantic.type.micro,
    flexShrink: 1,
  },
  chevronWrap: {
    paddingLeft: primitive.space[1],
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    /* F-25: 12dp giữa Sửa/Xóa — trước đây 8dp cộng `hitSlop` 8dp làm 2 vùng chạm
       chồng lấn, dễ bấm nhầm Xóa. */
    gap: primitive.space[3],
    paddingLeft: semantic.spacing.pageX + 80 + primitive.space[3],
    paddingRight: semantic.spacing.pageX,
    paddingBottom: primitive.space[3],
  },
  quickListBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    /* F-25: nâng lên 44dp cho đúng vùng chạm tối thiểu. */
    minHeight: 44,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.accentSoft,
  },
  quickListText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  inlineActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    /* Lỗi #1: hai nút Sửa/Xóa phải dính sát nhau và đủ vùng chạm 44dp. */
    minHeight: 44,
    minWidth: 76,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
  },
  inlineActionText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  inlineActionDangerText: {
    ...semantic.type.micro,
    color: semantic.color.danger,
    fontWeight: primitive.fontWeight.semibold,
  },
  disabled: {
    opacity: primitive.opacity.disabled,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
