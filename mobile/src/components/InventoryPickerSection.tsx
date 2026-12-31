import { translate, useTranslation } from '../i18n';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  useNavigation,
  type NavigationProp,
  type ParamListBase,
} from '@react-navigation/native';
import { fetchInventoryItems } from '../inventory/api';
import type { InventoryItem, InventoryItemStatus } from '../inventory/types';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { useSession } from '../auth/session';
import { MediaImage } from './MediaImage';
import {
  EmptyState,
  HairlineDivider,
  Icon,
  InlineBanner,
  SegmentedControl,
  StatusIndicator,
  type StatusTone,
} from './ui';
import { component, primitive, semantic } from '../theme';

export type InventoryPickerMode = 'single' | 'combo';

export interface InventoryPickerSectionProps {
  selectedItemIds: string[];
  onChangeSelectedItemIds: (nextIds: string[]) => void;
  mode: InventoryPickerMode;
  onChangeMode: (nextMode: InventoryPickerMode) => void;
  disabled?: boolean;
  error?: string;
  preselectedItemId?: string;
  currentListingItemIds?: string[];
  currentListingCountsTowardLinked?: boolean;
  /**
   * Tín hiệu từ form cha để tải lại danh sách đồ tại chỗ (form cha vuốt để làm
   * mới). Mỗi lần giá trị tăng thì gọi lại API — không remount, không mất lựa chọn.
   */
  refreshKey?: number;
  onNavigateToInventoryCreate: () => void;
  onSelectedItemsChange?: (selectedItems: InventoryItem[]) => void;
}

const ITEM_STATUS_META: Record<
  InventoryItemStatus,
  { label: string; tone: StatusTone; lockReason?: string }
> = {
  KHA_DUNG: {
    get label() { return translate('Khả dụng'); },
    tone: 'success',
  },
  DANG_GIU: {
    get label() { return translate('Đang giữ'); },
    tone: 'warning',
    get lockReason() { return translate('Đang được giữ chỗ trong một giao dịch khác, không thể chọn.'); },
  },
  DA_CHUYEN_GIAO: {
    get label() { return translate('Đã chuyển giao'); },
    tone: 'neutral',
    get lockReason() { return translate('Đồ vật đã chuyển giao xong, không thể đăng lại.'); },
  },
};

const MODE_OPTIONS: Array<{
  value: InventoryPickerMode;
  label: string;
  testID: string;
}> = [
  { value: 'single', get label() { return translate('Tin đơn'); }, testID: 'listing-mode-single' },
  { value: 'combo', get label() { return translate('Combo (≥2 món)'); }, testID: 'listing-mode-combo' },
];

/**
 * Lỗi #25: kho đồ có thể lên tới hàng trăm món. Trước đây picker render toàn
 * bộ danh sách ngay trong `ScrollView` của form nên mỗi lần gõ phím đều phải
 * dựng lại hàng trăm dòng kèm ảnh. Nay chỉ dựng một trang, phần còn lại mở dần
 * bằng nút "Xem thêm" để số dòng đang mount luôn có trần.
 */
const PICKER_PAGE_SIZE = 6;

function useOptionalNavigation(): NavigationProp<ParamListBase> | null {
  try {
    return useNavigation<NavigationProp<ParamListBase>>();
  } catch {
    return null;
  }
}

export default function InventoryPickerSection({
  selectedItemIds,
  onChangeSelectedItemIds,
  mode,
  onChangeMode,
  disabled = false,
  error,
  preselectedItemId,
  currentListingItemIds,
  currentListingCountsTowardLinked = true,
  refreshKey = 0,
  onNavigateToInventoryCreate,
  onSelectedItemsChange,
}: InventoryPickerSectionProps) {
  const t = useTranslation();
  const navigation = useOptionalNavigation();
  const token = useSession((s) => s.token);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Ô tìm kiếm lọc theo tên đồ vật (lỗi #11).
  const [search, setSearch] = useState('');
  const appliedPreselectRef = useRef<string | null>(null);
  const loadingRef = useRef(false);

  const loadInventory = useCallback(async () => {
    loadingRef.current = true;
    setLoading(true);
    setLoadError('');
    try {
      const data = await fetchInventoryItems();
      setItems(data);
    } catch (err) {
      if (isRestrictedError(err)) {
        if (!useSession.getState().restriction) {
          useSession.setState({ restriction: err.restriction, restrictionDismissed: false });
        }
        setLoadError('');
        return;
      }
      const parsed = extractApiError(err, t('Không thể tải danh sách kho đồ cá nhân.'));
      setLoadError(parsed.message);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  /* Nút "Làm mới" ở form cha tăng `refreshKey`; bỏ qua nhịp mount đầu vì
     `loadInventory` phía trên đã tải rồi, tránh gọi API hai lần. */
  const appliedRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === appliedRefreshKeyRef.current) return;
    appliedRefreshKeyRef.current = refreshKey;
    if (!loadingRef.current) {
      void loadInventory();
    }
  }, [refreshKey, loadInventory]);

  useEffect(() => {
    if (typeof navigation?.addListener !== 'function') return;
    return navigation.addListener('focus', () => {
      if (!loadingRef.current) {
        void loadInventory();
      }
    });
  }, [navigation, loadInventory]);

  useEffect(() => {
    if (selectedItemIds.length >= 2 && mode !== 'combo') {
      onChangeMode('combo');
    }
  }, [selectedItemIds.length, mode, onChangeMode]);

  useEffect(() => {
    if (!onSelectedItemsChange) return;
    const byId = new Map(items.map((item) => [item.id, item]));
    const selected = selectedItemIds
      .map((id) => byId.get(id))
      .filter((item): item is InventoryItem => Boolean(item));
    onSelectedItemsChange(selected);
  }, [items, onSelectedItemsChange, selectedItemIds]);

  useEffect(() => {
    if (!preselectedItemId || loading) return;
    if (appliedPreselectRef.current === preselectedItemId) return;
    if (selectedItemIds.length > 0) {
      appliedPreselectRef.current = preselectedItemId;
      return;
    }

    const match = items.find(
      (item) => item.id === preselectedItemId && item.trangThai === 'KHA_DUNG',
    );
    if (match) {
      appliedPreselectRef.current = preselectedItemId;
      onChangeSelectedItemIds([match.id]);
    }
  }, [preselectedItemId, loading, items, selectedItemIds.length, onChangeSelectedItemIds]);

  const handleSwitchMode = (nextMode: InventoryPickerMode) => {
    if (disabled || nextMode === mode) return;
    onChangeMode(nextMode);
    if (nextMode === 'single' && selectedItemIds.length > 1) {
      onChangeSelectedItemIds([selectedItemIds[0]]);
    }
  };

  const handleToggleItem = (item: InventoryItem) => {
    if (disabled) return;

    const alreadySelected = selectedItemIds.includes(item.id);
    if (alreadySelected) {
      onChangeSelectedItemIds(selectedItemIds.filter((id) => id !== item.id));
      return;
    }

    if (item.trangThai !== 'KHA_DUNG') return;

    if (mode === 'single') {
      const previous = selectedItemIds[0];
      if (!previous) {
        onChangeSelectedItemIds([item.id]);
        return;
      }
      // Đang có 1 món khác: tự chuyển sang Combo và giữ cả 2 món (lỗi #13).
      onChangeSelectedItemIds([previous, item.id]);
      onChangeMode('combo');
      return;
    }

    const next = [...selectedItemIds, item.id];
    onChangeSelectedItemIds(next);
    if (next.length >= 2 && mode !== 'combo') {
      onChangeMode('combo');
    }
  };

  /**
   * Lỗi #5: bỏ dấu tiếng Việt trước khi so khớp để gõ "Gia" vẫn ra "Giá".
   * `normalize('NFD')` tách dấu thành ký tự tổ hợp, xoá dải U+0300–U+036F,
   * sau đó xử lý riêng chữ đ/Đ (không tách được bằng NFD).
   */
  const foldDiacritics = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();

  const normalizedQuery = foldDiacritics(search.trim());
  const searchedItems = useMemo(
    () =>
      normalizedQuery
        ? items.filter((item) => foldDiacritics(item.ten).includes(normalizedQuery))
        : items,
    [items, normalizedQuery],
  );
  // Gom món không chọn được xuống cuối danh sách dưới nhãn riêng (lỗi #12).
  const selectableItems = searchedItems.filter((item) => item.trangThai === 'KHA_DUNG');
  const unavailableItems = searchedItems.filter((item) => item.trangThai !== 'KHA_DUNG');

  // Lỗi #25: chỉ dựng một trang món khả dụng. Chỉ đổi từ khóa mới quay về trang
  // đầu — pull-to-refresh/tải lại kho không được nuốt trạng thái "Xem thêm" (F-04).
  const [visibleCount, setVisibleCount] = useState(PICKER_PAGE_SIZE);
  useEffect(() => {
    setVisibleCount(PICKER_PAGE_SIZE);
  }, [normalizedQuery]);
  const visibleSelectableItems = selectableItems.slice(0, visibleCount);
  const remainingSelectableCount = selectableItems.length - visibleSelectableItems.length;

  /**
   * F-03: món đang chọn phải luôn nhìn thấy được để bỏ chọn, kể cả khi nó nằm
   * ngoài trang đang mở (preselect, hoặc sửa tin gắn món thứ 7 trở đi).
   */
  const visibleSelectableIds = new Set(visibleSelectableItems.map((item) => item.id));
  const pinnedSelectedItems = selectableItems.filter(
    (item) => selectedItemIds.includes(item.id) && !visibleSelectableIds.has(item.id),
  );
  const renderedSelectableItems = [...pinnedSelectedItems, ...visibleSelectableItems];
  // Món không khả dụng chỉ hiện khi đã gắn sẵn vào tin (để còn bỏ chọn được).
  const renderedUnavailableItems = unavailableItems.filter((item) =>
    selectedItemIds.includes(item.id),
  );
  // F-05/F-06: empty state dựa trên số dòng thực sự render, không dựa `searchedItems`.
  const renderedRowCount = renderedSelectableItems.length + renderedUnavailableItems.length;

  const availableCount = items.filter((item) => item.trangThai === 'KHA_DUNG').length;
  /** Audit #11: tình trạng dài bị cắt 2 dòng, mở rộng được tại chỗ. */
  const [expandedConditionIds, setExpandedConditionIds] = useState<string[]>([]);
  const toggleCondition = (id: string) =>
    setExpandedConditionIds((prev) =>
      prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id],
    );
  const selectionSummary =
    selectedItemIds.length === 0
      ? t('Chưa chọn đồ vật')
      : selectedItemIds.length >= 2 || mode === 'combo'
        ? t('Đã chọn {0} món · Combo', selectedItemIds.length)
        : t('Đã chọn 1 món · Tin đơn');

  const renderItemRow = (item: InventoryItem, index: number) => {
    const statusMeta = ITEM_STATUS_META[item.trangThai] ?? ITEM_STATUS_META.KHA_DUNG;
    const isSelected = selectedItemIds.includes(item.id);
    const isUnavailable = item.trangThai !== 'KHA_DUNG';
    const canToggle = !disabled && (!isUnavailable || isSelected);
    const thumb = item.hinhAnh[0];

    const isInCurrentListing = Boolean(currentListingItemIds?.includes(item.id));
    const otherLinkedCount =
      isInCurrentListing && currentListingCountsTowardLinked
        ? Math.max(0, item.linkedListingCount - 1)
        : item.linkedListingCount;
    const sharedLinkLabel = isInCurrentListing
      ? otherLinkedCount > 0
        ? t('Đang gắn tin này và {0} tin khác', otherLinkedCount)
        : t('Đang gắn tin này')
      : item.linkedListingCount > 0
        ? t('Đang gắn {0} tin khác', item.linkedListingCount)
        : null;

    return (
      <Fragment key={item.id}>
        {index > 0 ? <HairlineDivider insetLeft={36} /> : null}
        <Pressable
          testID={`inventory-picker-item-${item.id}`}
          accessibilityRole="checkbox"
          accessibilityLabel={item.ten}
          accessibilityState={{ checked: isSelected, disabled: !canToggle }}
          disabled={!canToggle}
          onPress={() => handleToggleItem(item)}
          style={({ pressed }) => [
            styles.itemRow,
            isSelected && !isUnavailable && styles.itemRowSelected,
            isSelected && isUnavailable && styles.itemRowConflict,
            !canToggle && styles.itemRowDisabled,
            pressed && canToggle && styles.itemRowPressed,
          ]}
        >
          <View
            style={[
              styles.checkboxBox,
              isSelected && !isUnavailable && styles.checkboxChecked,
              isSelected && isUnavailable && styles.checkboxConflict,
              !canToggle && styles.checkboxDisabled,
            ]}
          >
            {isSelected ? <Icon name="check" size={14} color={semantic.color.textInverse} /> : null}
          </View>

          {thumb ? (
            <MediaImage
              uri={thumb}
              authToken={token}
              style={styles.thumb}
              resizeMode="cover"
              accessibilityLabel={item.ten}
            />
          ) : (
            <View style={styles.thumbPlaceholder}>
              <Icon name="package" size={18} color={semantic.color.textSecondary} />
            </View>
          )}

          <View style={styles.itemBody}>
            <View style={styles.itemTopRow}>
              <Text style={styles.itemName} numberOfLines={1}>
                {item.ten}
              </Text>
              <StatusIndicator label={statusMeta.label} tone={statusMeta.tone} variant="dot" />
            </View>

            <Text
              style={styles.itemCondition}
              numberOfLines={expandedConditionIds.includes(item.id) ? undefined : 2}
              testID={`inventory-picker-condition-${item.id}`}
            >
              {item.tinhTrang}
            </Text>

            {/* Audit #11: tình trạng bị cắt 2 dòng thì có nút mở rộng tại chỗ. */}
            {item.tinhTrang.length > 48 ? (
              <Pressable
                testID={`inventory-picker-condition-toggle-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={
                  expandedConditionIds.includes(item.id) ? t('Thu gọn tình trạng') : t('Xem đầy đủ tình trạng')
                }
                onPress={() => toggleCondition(item.id)}
                hitSlop={8}
              >
                <Text style={styles.conditionToggle}>
                  {expandedConditionIds.includes(item.id) ? t('Thu gọn') : t('Xem thêm')}
                </Text>
              </Pressable>
            ) : null}

            {isUnavailable && isSelected ? (
              <Text
                style={styles.conflictHint}
                testID={`inventory-picker-unselect-hint-${item.id}`}
              >
                {t('Đồ vật không còn khả dụng — chạm để bỏ chọn')}
              </Text>
            ) : statusMeta.lockReason ? (
              <Text style={styles.lockReason}>{statusMeta.lockReason}</Text>
            ) : sharedLinkLabel ? (
              <Text style={styles.sharedInfo}>{sharedLinkLabel}</Text>
            ) : null}
          </View>
        </Pressable>
      </Fragment>
    );
  };

  return (
    <View style={styles.container} testID="inventory-picker-section">
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('Đồ vật từ Kho đồ')}
          </Text>
          <Text style={styles.requiredMark}>*</Text>
        </View>
        <Text
          style={[styles.summaryCaption, selectedItemIds.length > 0 && styles.summaryCaptionActive]}
          testID="inventory-selection-summary"
        >
          {selectionSummary}
        </Text>
      </View>

      <Text style={styles.caption}>
        {t('Chọn 1 đồ vật cho Tin đơn, hoặc từ 2 đồ vật trở lên cho Combo.')}
      </Text>

      <SegmentedControl
        options={MODE_OPTIONS}
        value={mode}
        onChange={handleSwitchMode}
        disabled={disabled}
        accessibilityLabel={t('Hình thức tin đăng')}
        testID="inventory-mode-segmented"
      />

      {mode === 'combo' && selectedItemIds.length < 2 ? (
        <InlineBanner
          tone="warning"
          testID="combo-mode-hint"
          message={t('Chế độ Combo yêu cầu chọn ít nhất 2 đồ vật khả dụng (hiện đã chọn {0}).', selectedItemIds.length)}
        />
      ) : null}

      {items.length > 0 ? (
        <View style={styles.searchWrap}>
          <Icon name="search" size={16} color={semantic.color.textSecondary} />
          <TextInput
            testID="inventory-picker-search"
            accessibilityLabel={t('Tìm đồ vật trong kho')}
            placeholder={t('Tìm theo tên đồ vật...')}
            placeholderTextColor={semantic.color.textSecondary}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            autoCapitalize="none"
            editable={!disabled}
            style={styles.searchInput}
          />
          {search.length > 0 ? (
            <Pressable
              testID="inventory-picker-search-clear"
              accessibilityRole="button"
              accessibilityLabel={t('Xóa từ khóa tìm kiếm')}
              hitSlop={8}
              onPress={() => setSearch('')}
              style={({ pressed }) => [styles.searchClear, pressed && styles.searchClearPressed]}
            >
              <Icon name="x" size={14} color={semantic.color.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingRow} testID="inventory-picker-loading">
          <ActivityIndicator color={semantic.color.accent} size="small" />
          <Text style={styles.caption}>{t('Đang tải Kho đồ cá nhân...')}</Text>
        </View>
      ) : loadError ? (
        <InlineBanner
          tone="danger"
          message={loadError}
          actionLabel={t('Tải lại kho đồ')}
          actionTestID="inventory-picker-retry"
          onActionPress={() => void loadInventory()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          testID="inventory-picker-empty"
          icon="package"
          title={t('Kho đồ cá nhân đang trống')}
          subtitle={t('Thêm ít nhất 1 đồ vật thực tế vào Kho đồ cá nhân trước khi đăng tin bán hoặc cho tặng.')}
          primaryActionLabel={t('Tạo đồ vật trong Kho')}
          onPrimaryAction={onNavigateToInventoryCreate}
          primaryActionTestID="go-to-inventory-cta"
          secondaryActionLabel={t('Tải lại kho đồ')}
          onSecondaryAction={() => void loadInventory()}
          secondaryActionTestID="inventory-picker-refresh-empty"
          style={styles.emptyStateFlush}
        />
      ) : (
        <View style={styles.listWrap}>
          {/* F-06: chỉ một empty state — ưu tiên "không tìm thấy" khi có từ khóa. */}
          {renderedRowCount === 0 && normalizedQuery.length > 0 ? (
            <EmptyState
              testID="inventory-picker-search-empty"
              icon="search"
              title={t('Không tìm thấy đồ vật phù hợp')}
              subtitle={t('Không có đồ vật nào có tên chứa "{0}" có thể chọn. Thử từ khóa khác hoặc xóa bộ lọc.', search.trim())}
              primaryActionLabel={t('Xóa từ khóa')}
              onPrimaryAction={() => setSearch('')}
              primaryActionTestID="inventory-picker-search-reset"
              style={styles.emptyStateFlush}
            />
          ) : null}

          {renderedRowCount === 0 && normalizedQuery.length === 0 && availableCount === 0 ? (
            <EmptyState
              testID="inventory-picker-no-available"
              icon="package"
              title={t('Chưa có đồ vật khả dụng')}
              subtitle={t('Tất cả đồ vật hiện đang được giữ chỗ hoặc đã chuyển giao. Bạn có thể thêm đồ vật mới vào kho.')}
              primaryActionLabel={t('Tạo đồ vật trong Kho')}
              onPrimaryAction={onNavigateToInventoryCreate}
              primaryActionTestID="go-to-inventory-cta"
              secondaryActionLabel={t('Tải lại kho đồ')}
              onSecondaryAction={() => void loadInventory()}
              secondaryActionTestID="inventory-picker-refresh-no-available"
              style={styles.emptyStateFlush}
            />
          ) : null}

          {renderedSelectableItems.map(renderItemRow)}

          {/*
            Lỗi #6: không hiển thị đồ vật không chọn được nữa.
            Ngoại lệ: đồ vật đã gắn sẵn vào tin (khi sửa tin) vẫn phải hiện để
            người dùng còn bỏ chọn được.
          */}
          {renderedUnavailableItems.map((item, index) =>
            renderItemRow(item, renderedSelectableItems.length + index),
          )}

          {/* Lỗi #25: phần còn lại của kho mở dần, không dựng sẵn toàn bộ. */}
          {remainingSelectableCount > 0 ? (
            <Pressable
              testID="inventory-picker-show-more"
              accessibilityRole="button"
              accessibilityLabel={t('Xem thêm {0} món khả dụng, còn {1} món chưa hiển thị', Math.min(
                remainingSelectableCount,
                PICKER_PAGE_SIZE,
              ), remainingSelectableCount)}
              onPress={() => setVisibleCount((prev) => prev + PICKER_PAGE_SIZE)}
              style={({ pressed }) => [styles.showMore, pressed && styles.showMorePressed]}
            >
              <Text style={styles.showMoreText}>
                {t('Xem thêm {0} món', Math.min(remainingSelectableCount, PICKER_PAGE_SIZE))}
              </Text>
              <Text style={styles.showMoreCount} testID="inventory-picker-visible-count">
                {t('Đang hiện {0}/{1}', visibleSelectableItems.length, selectableItems.length)}
              </Text>
            </Pressable>
          ) : selectableItems.length > PICKER_PAGE_SIZE ? (
            <Text style={styles.showMoreCount} testID="inventory-picker-visible-count">
              {t('Đang hiện {0}/{1}', visibleSelectableItems.length, selectableItems.length)}
            </Text>
          ) : null}
        </View>
      )}

      {error ? <InlineBanner tone="danger" message={error} /> : null}
    </View>
  );
}

const THUMB_SIZE = 48;

const styles = StyleSheet.create({
  container: {
    gap: primitive.space[3],
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
  },
  sectionTitle: {
    ...semantic.type.sectionTitle,
  },
  requiredMark: {
    ...semantic.type.sectionTitle,
    color: semantic.color.accent,
  },
  summaryCaption: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  summaryCaptionActive: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  caption: {
    ...semantic.type.caption,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    minHeight: 44,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
  },
  searchInput: {
    flex: 1,
    fontSize: primitive.fontSize.base,
    color: semantic.color.textPrimary,
    paddingVertical: primitive.space[2],
  },
  searchClear: {
    padding: primitive.space[1],
    borderRadius: primitive.radius.full,
  },
  searchClearPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[3],
  },
  emptyStateFlush: {
    paddingVertical: primitive.space[5],
    paddingHorizontal: primitive.space[2],
  },
  listWrap: {
    backgroundColor: semantic.color.bgSurface,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 68,
    paddingVertical: primitive.space[3],
    paddingHorizontal: primitive.space[1.5],
    gap: primitive.space[3],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSurface,
  },
  itemRowSelected: {
    backgroundColor: semantic.color.accentSoft,
  },
  itemRowConflict: {
    backgroundColor: semantic.color.dangerSoft,
  },
  itemRowDisabled: {
    opacity: 0.55,
  },
  itemRowPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  checkboxBox: {
    width: component.toggle.checkboxSize,
    height: component.toggle.checkboxSize,
    borderRadius: component.toggle.checkboxRadius,
    borderWidth: 1.5,
    borderColor: semantic.color.borderStrong,
    backgroundColor: semantic.color.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: component.toggle.onBg,
    borderColor: component.toggle.onBg,
  },
  checkboxConflict: {
    backgroundColor: semantic.color.danger,
    borderColor: semantic.color.danger,
  },
  checkboxDisabled: {
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgTrack,
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: 8,
    backgroundColor: semantic.color.bgTrack,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  thumbPlaceholder: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: 8,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: {
    flex: 1,
    gap: 3,
  },
  itemTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  itemName: {
    ...semantic.type.cardTitle,
    flex: 1,
  },
  itemCondition: {
    ...semantic.type.caption,
  },
  conditionToggle: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  conflictHint: {
    ...semantic.type.micro,
    color: semantic.color.danger,
    fontWeight: primitive.fontWeight.semibold,
  },
  lockReason: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  sharedInfo: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  showMore: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
    minHeight: 44,
    paddingHorizontal: primitive.space[1.5],
    borderRadius: primitive.radius.md,
  },
  showMorePressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  showMoreText: {
    ...semantic.type.caption,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  showMoreCount: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    paddingHorizontal: primitive.space[1.5],
    paddingVertical: primitive.space[2],
  },
});
