import { translate, useTranslation } from '../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { Nav, RootStack } from '../navigation';
import { resolveUserRestriction, useSession } from '../auth/session';
import {
  extractApiError,
  fetchSellerListingDetail,
  isRestrictedError,
} from '../listings/sellerApi';
import { useSellerListings } from '../listings/sellerStore';
import {
  LISTING_STATUS_META,
  type ListingDetail,
  type ListingStatus,
  type UpdateListingPayload,
} from '../listings/types';
import ListingFormContent, {
  type ListingFormConflictState,
  type ListingFormInitialValues,
} from '../components/ListingFormContent';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { EmptyState, StatusIndicator } from '../components/ui';
import { component, primitive, semantic } from '../theme';

type EditListingRoute = RouteProp<RootStack, 'EditListing'>;

const NON_EDITABLE_STATUSES: ReadonlySet<ListingStatus> = new Set([
  'GIU_CHO',
  'KET_THUC',
  'AN',
]);

function getReadOnlyReason(detail: ListingDetail): string {
  if (detail.status === 'GIU_CHO') {
    return translate('Tin đăng đang được giữ chỗ trong một giao dịch đang hoạt động nên không thể chỉnh sửa.');
  }
  if (detail.status === 'KET_THUC') {
    return translate('Tin đăng đã kết thúc giao dịch nên không thể chỉnh sửa.');
  }
  if (detail.status === 'AN') {
    return detail.hiddenReason
      ? translate('Tin đăng đang bị ẩn ({0}) nên không thể chỉnh sửa.', detail.hiddenReason)
      : translate('Tin đăng đang bị ẩn do kiểm duyệt nên không thể chỉnh sửa.');
  }
  return translate('Tin đăng hiện không ở trạng thái cho phép chỉnh sửa.');
}

export default function EditListingScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<EditListingRoute>();
  const listingId = route.params?.id;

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
    quota,
    categories,
    categoryTree,
    locations,
    loadingReferences,
    submitting,
    loadQuota,
    loadReferences,
    update,
    clearError,
  } = useSellerListings();

  const [detail, setDetail] = useState<ListingDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [conflictState, setConflictState] = useState<ListingFormConflictState | null>(null);
  const [formReloadKey, setFormReloadKey] = useState(0);

  const loadDetail = useCallback(
    async (options?: { incrementKey?: boolean }) => {
      if (!listingId || !isActiveMember) {
        setLoadingDetail(false);
        return;
      }
      setLoadingDetail(true);
      setLoadError('');
      try {
        const fetched = await fetchSellerListingDetail(listingId);
        setDetail(fetched);
        setConflictState(null);
        setSubmitError('');
        if (options?.incrementKey) {
          setFormReloadKey((prev) => prev + 1);
        }
      } catch (err) {
        if (isRestrictedError(err)) {
          setLoadError('');
          return;
        }
        const parsed = extractApiError(err, t('Không thể tải thông tin chi tiết tin đăng.'));
        setLoadError(parsed.message);
      } finally {
        setLoadingDetail(false);
      }
    },
    [t, listingId, isActiveMember],
  );

  useEffect(() => {
    if (!isActiveMember) return;
    void loadDetail();
    void loadQuota().catch(() => {});
    void loadReferences().catch(() => {});
  }, [isActiveMember, loadDetail, loadQuota, loadReferences]);

  useEffect(() => {
    return () => {
      clearError();
    };
  }, [clearError]);

  // Lỗi #3: chặn thoát khi form còn thay đổi chưa lưu (đồng bộ với InventoryFormScreen).
  const [dirty, setDirty] = useState(false);
  const leavingRef = useRef(false);

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event) => {
      /* F-14: `RESET` là điều hướng cưỡng bức của hệ thống (hết phiên, khoá tài khoản) —
         hỏi "Bỏ thay đổi?" ở đây sẽ chặn luồng đưa người dùng về Login. */
      if (event.data.action.type === 'RESET') return;
      if (leavingRef.current || !dirty || submitting) return;
      event.preventDefault();
      Alert.alert(
        t('Bỏ thay đổi?'),
        t('Bạn đã nhập thông tin cho tin đăng này. Thoát bây giờ sẽ mất các thay đổi chưa lưu.'),
        [
          { text: t('Ở lại'), style: 'cancel' },
          {
            text: t('Thoát'),
            style: 'destructive',
            onPress: () => {
              leavingRef.current = true;
              clearError();
              navigation.dispatch(event.data.action);
            },
          },
        ],
      );
    });
    return unsubscribe;
  }, [navigation, dirty, submitting, clearError]);

  const isStatusReadOnly = Boolean(
    detail &&
      (NON_EDITABLE_STATUSES.has(detail.status) ||
        (detail.viewer.isOwner && !detail.viewer.canEdit)),
  );

  const initialValues = useMemo<ListingFormInitialValues | undefined>(() => {
    if (!detail) return undefined;
    return {
      title: detail.title,
      description: detail.description,
      condition: detail.condition ?? '',
      priceVnd: detail.priceVnd,
      categoryId: detail.categoryId ?? '',
      locationCode: detail.locationCode ?? '',
      locationText: detail.locationText ?? '',
      latitude: detail.latitude,
      longitude: detail.longitude,
      courseCode: detail.courseCode ?? '',
      courseName: detail.courseName ?? '',
      author: detail.author ?? '',
      images: detail.images,
      itemIds: detail.items.map((item) => item.id),
    };
  }, [t, detail]);

  const handleSubmitEdit = async (payload: UpdateListingPayload) => {
    if (!detail || isStatusReadOnly) return;
    setSubmitError('');
    setConflictState(null);

    try {
      await update(detail.id, payload);
      leavingRef.current = true;
      /* F-18: mang thông báo sang `MyListings` giống luồng Đăng tin, để màn hình đích
         xác nhận đã lưu và tự tắt (thay vì không có phản hồi nào). `navigate` tới
         màn hình đã có trong stack cũng chính là lùi về đó như `goBack`. */
      const flash = t('Đã lưu thay đổi tin đăng thành công!');
      navigation.navigate('MyListings', { flash });
    } catch (err) {
      if (isRestrictedError(err)) {
        setSubmitError('');
        return;
      }
      const parsed = extractApiError(err, t('Không thể lưu thay đổi tin đăng.'));
      if (parsed.code === 'VERSION_CONFLICT') {
        setConflictState({
          type: 'VERSION_CONFLICT',
          message: parsed.message,
        });
        return;
      }
      if (parsed.code === 'QUOTA_EXCEEDED') {
        void loadQuota().catch(() => {});
        setConflictState({
          type: 'QUOTA_EXCEEDED',
          message: parsed.message,
        });
        return;
      }
      setSubmitError(parsed.message);
    }
  };

  if (!token) {
    return (
      <View style={styles.gatedScreen}>
        <EmptyState
          icon="log-in"
          title={t('Đăng nhập để chỉnh sửa tin')}
          subtitle={t('Vui lòng đăng nhập bằng tài khoản chủ sở hữu để cập nhật nội dung tin đăng.')}
          primaryActionLabel={t('Đăng nhập')}
          onPrimaryAction={() => navigation.navigate('Login')}
        />
      </View>
    );
  }

  if (isLocked) {
    return (
      <View style={styles.lockedScreen}>
        <RestrictedAccountNotice />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Quay lại')}
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressedState]}
        >
          <Text style={styles.backBtnText}>{t('Quay lại')}</Text>
        </Pressable>
      </View>
    );
  }

  if (!isActiveMember) {
    return (
      <View style={styles.gatedScreen}>
        <EmptyState
          icon="shield"
          title={t('Tài khoản chưa đủ điều kiện')}
          subtitle={t('Tài khoản đang chờ hoàn tất xác minh email hoặc duyệt hồ sơ.')}
          primaryActionLabel={t('Quay lại')}
          onPrimaryAction={() => navigation.goBack()}
        />
      </View>
    );
  }

  if (loadingDetail) {
    return (
      <View style={styles.loadingScreen} testID="edit-listing-loading">
        <ActivityIndicator color={semantic.color.accent} />
        <Text style={styles.loadingText}>{t('Đang tải thông tin tin đăng...')}</Text>
      </View>
    );
  }

  if (loadError || !detail) {
    return (
      <View style={styles.gatedScreen}>
        <EmptyState
          icon="alert-circle"
          title={t('Không thể mở biểu mẫu chỉnh sửa')}
          subtitle={loadError || t('Không tìm thấy tin đăng.')}
          primaryActionLabel={t('Thử tải lại')}
          primaryActionTestID="edit-listing-retry-btn"
          onPrimaryAction={() => void loadDetail({ incrementKey: true })}
          secondaryActionLabel={t('Quay lại')}
          onSecondaryAction={() => navigation.goBack()}
        />
      </View>
    );
  }

  const statusMeta = LISTING_STATUS_META[detail.status];

  return (
    <View style={styles.screen}>
      <ListingFormContent
        key={`${detail.id}-${formReloadKey}`}
        mode="edit"
        listingStatus={detail.status}
        listingVersion={detail.version}
        pendingRequestCount={detail.pendingRequestCount}
        initialValues={initialValues}
        quota={quota}
        categories={categories}
        categoryTree={categoryTree}
        locations={locations}
        loadingReferences={loadingReferences}
        submitting={submitting}
        readOnly={isStatusReadOnly}
        readOnlyMessage={isStatusReadOnly ? getReadOnlyReason(detail) : undefined}
        submitError={submitError}
        conflictState={conflictState}
        headerSlot={
          <View style={styles.statusHeader}>
            <View style={styles.statusStrip} testID="edit-listing-status-strip">
              <Text style={styles.statusLabel}>{t('Trạng thái:')}</Text>
              <StatusIndicator
                label={statusMeta.label}
                tone={statusMeta.tone}
                variant={statusMeta.tier}
              />
            </View>
            {visibleRestriction ? <RestrictedAccountNotice /> : null}
          </View>
        }
        onReloadConflict={() => void loadDetail({ incrementKey: true })}
        onDirtyChange={setDirty}
        // Làm mới hạn mức + danh mục/khu vực tại chỗ, không mất dữ liệu đang nhập (lỗi #22).
        onRefreshData={async () => {
          await Promise.all([loadQuota(), loadReferences(true)]);
        }}
        onNavigateToInventoryCreate={() =>
          navigation.navigate('InventoryForm', { mode: 'create' })
        }
        onCancel={() => {
          clearError();
          // Đi qua beforeRemove để vẫn hỏi xác nhận nếu form đang bẩn (lỗi #3).
          navigation.goBack();
        }}
        onSubmitEdit={handleSubmitEdit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
  },
  gatedScreen: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
    justifyContent: 'center',
  },
  lockedScreen: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[6],
    gap: primitive.space[4],
  },
  loadingScreen: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: primitive.space[2.5],
  },
  loadingText: {
    ...semantic.type.caption,
  },
  statusHeader: {
    gap: primitive.space[3],
  },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[1],
  },
  statusLabel: {
    ...semantic.type.caption,
  },
  backBtn: {
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: component.button.paddingX,
  },
  backBtnText: {
    fontSize: primitive.fontSize.base,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  pressedState: {
    opacity: primitive.opacity.pressed,
  },
});
