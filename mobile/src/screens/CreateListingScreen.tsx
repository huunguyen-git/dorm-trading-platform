import { useTranslation } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { Nav, RootStack } from '../navigation';
import { resolveUserRestriction, useSession } from '../auth/session';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { useSellerListings } from '../listings/sellerStore';
import type { CreateListingPayload } from '../listings/types';
import ListingFormContent, {
  type ListingFormConflictState,
} from '../components/ListingFormContent';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { EmptyState } from '../components/ui';
import { component, primitive, semantic } from '../theme';

type CreateListingRoute = RouteProp<RootStack, 'CreateListing'>;

export default function CreateListingScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<CreateListingRoute>();
  const preselectedItemId = route.params?.preselectedItemId;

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
    create,
    clearError,
  } = useSellerListings();

  const [submitError, setSubmitError] = useState('');
  const [conflictState, setConflictState] = useState<ListingFormConflictState | null>(null);
  /**
   * Lỗi #7: trước đây màn hình này tự mount `Toast` rồi mới `replace()` sang MyListings.
   * Trong lúc teardown, Fabric cố gắn lại view của ScrollView đã có parent khác
   * (`addViewAt: The specified child already has a parent`) nên app crash ở release.
   * Cách sửa: không tạo state/Toast nào trên màn hình đang bị thay thế, chuyển
   * thông báo sang màn hình đích qua route param `flash`.
   */
  const [dirty, setDirty] = useState(false);
  const leavingRef = useRef(false);

  useEffect(() => {
    if (!isActiveMember) return;
    void loadQuota().catch(() => {});
    void loadReferences().catch(() => {});
  }, [isActiveMember, loadQuota, loadReferences]);

  useEffect(() => {
    return () => {
      clearError();
    };
  }, [clearError]);

  // Lỗi #3: chặn thoát khi form còn thay đổi chưa lưu (đồng bộ với InventoryFormScreen).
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

  const handleSubmitCreate = async (payload: CreateListingPayload) => {
    if (!isActiveMember) {
      setSubmitError(t('Tài khoản chưa được phép đăng tin.'));
      return;
    }

    setSubmitError('');
    setConflictState(null);

    try {
      await create(payload);
      // Tính thông báo trước khi ghi state, và không setState trên màn hình sắp bị thay thế (lỗi #7).
      const flash =
        payload.action === 'PUBLISH'
          ? t('Đã đăng tin thành công! Tin đang hiển thị công khai trên sàn.')
          : t('Đã lưu tin nháp thành công!');
      leavingRef.current = true;
      if (typeof navigation.replace === 'function') {
        navigation.replace('MyListings', { flash });
      } else {
        navigation.navigate('MyListings', { flash });
      }
    } catch (err) {
      if (isRestrictedError(err)) {
        setSubmitError('');
        return;
      }
      const parsed = extractApiError(err, t('Không thể tạo tin đăng. Vui lòng thử lại.'));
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
          title={t('Đăng nhập để đăng tin')}
          subtitle={t('Đăng nhập bằng tài khoản sinh viên đã kích hoạt để đăng bán hoặc cho tặng đồ dùng.')}
          primaryActionLabel={t('Đăng nhập')}
          primaryActionTestID="create-listing-login-btn"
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
          testID="create-listing-back-btn"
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
          title={t('Cần hoàn tất xác minh tài khoản')}
          subtitle={t('Tài khoản đang chờ hoàn tất xác minh email hoặc duyệt hồ sơ. Bạn chưa thể đăng tin.')}
          primaryActionLabel={t('Quay lại')}
          primaryActionTestID="create-listing-back-btn"
          onPrimaryAction={() => navigation.goBack()}
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ListingFormContent
        mode="create"
        preselectedItemId={preselectedItemId}
        quota={quota}
        categories={categories}
        categoryTree={categoryTree}
        locations={locations}
        loadingReferences={loadingReferences}
        submitting={submitting}
        submitError={submitError}
        conflictState={conflictState}
        headerSlot={visibleRestriction ? <RestrictedAccountNotice /> : undefined}
        onDirtyChange={setDirty}
        onNavigateToInventoryCreate={() =>
          navigation.navigate('InventoryForm', { mode: 'create' })
        }
        // Làm mới hạn mức + danh mục/khu vực tại chỗ, không mất dữ liệu đang nhập (lỗi #22).
        onRefreshData={async () => {
          await Promise.all([loadQuota(), loadReferences(true)]);
        }}
        onCancel={() => {
          clearError();
          navigation.goBack();
        }}
        onSubmitCreate={handleSubmitCreate}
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
