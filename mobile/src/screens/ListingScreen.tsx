import { systemText, translate, useTranslation } from '../i18n';
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaInsetsContext, SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { Nav, RootStack } from '../navigation';
import { MediaImage } from '../components/MediaImage';
import { GoogleMapCard } from '../components/GoogleMapCard';
import { resolveUserRestriction, useSession } from '../auth/session';
import { useChat } from '../chat/store';
import type { InventoryItemStatus } from '../inventory/types';
import { useDiscovery } from '../listings/discoveryStore';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { useSellerListings } from '../listings/sellerStore';
import {
  formatReputationSummary,
  formatShortDate,
  formatVnd,
  LISTING_STATUS_META,
  normalizeListingSummary,
  type ListingSummary,
} from '../listings/types';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import {
  ActionSheet,
  BottomSheet,
  EmptyState,
  HairlineDivider,
  Icon,
  InlineBanner,
  SectionHeading,
  StatusIndicator,
  UserAvatar,
  type ActionSheetOption,
  type StatusTone,
} from '../components/ui';
import { component, primitive, semantic } from '../theme';

const PHOTO_HEIGHT = 344;
const HIGH_TRUST_THRESHOLD = 120;

function formatListingExpiryChip(status: string, expiresAt?: string | null): string {
  if (status === 'NHAP') return translate('Chưa đăng');
  if (status === 'DA_RUT') return translate('Đã rút tin');
  if (status === 'HET_HAN') return translate('Đã hết hạn');
  if (status === 'KET_THUC') return translate('Đã kết thúc');
  if (status === 'GIU_CHO') return translate('Đang giữ chỗ');
  if (!expiresAt) return translate('30 ngày');
  const ms = new Date(expiresAt).getTime();
  if (Number.isNaN(ms)) return translate('30 ngày');
  const daysLeft = Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000));
  if (daysLeft <= 0) return translate('Hết hạn hôm nay');
  return translate('Còn {0} ngày', daysLeft);
}

function getItemStatusMeta(status: InventoryItemStatus): { label: string; tone: StatusTone } {
  if (status === 'DANG_GIU') {
    return { label: translate('Đang giữ'), tone: 'warning' };
  }
  if (status === 'DA_CHUYEN_GIAO') {
    return { label: translate('Đã chuyển giao'), tone: 'neutral' };
  }
  return { label: translate('Khả dụng'), tone: 'success' };
}

function sanitizeErrorMessage(message: string): string {
  const trimmed = message.trim();
  if (!trimmed || trimmed.startsWith('API ')) {
    return translate('Không thể kết nối máy chủ. Vui lòng thử lại.');
  }
  return trimmed;
}

export default function ListingScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<RootStack, 'Listing'>>();
  const { width: windowWidth } = useWindowDimensions();
  const stageWidth = Math.max(windowWidth || 375, 320);
  const insets = useContext(SafeAreaInsetsContext);
  const stickyBottomPad = Math.max(insets?.bottom ?? 0, primitive.space[3]);

  const token = useSession((state) => state.token);
  const user = useSession((state) => state.user);
  const restriction = useSession((state) => state.restriction);
  const dismissed = useSession((state) => state.restrictionDismissed);
  const hasVisibleRestriction = Boolean(
    restriction ?? (dismissed ? null : resolveUserRestriction(user)),
  );

  const {
    selectedDetail,
    detailLoading,
    detailError,
    detailNotFound,
    categories,
    locations,
    loadDetail,
    clearDetail,
  } = useDiscovery();

  const safeLocations = useMemo(() => (Array.isArray(locations) ? locations : []), [locations]);

  const previewSummary = useMemo<ListingSummary | null>(() => {
    if (!params?.listing) return null;
    return normalizeListingSummary(params.listing);
  }, [params?.listing]);

  const listingId = params?.id ?? previewSummary?.id ?? '';
  const carouselRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const lightboxScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [reputationSheetOpen, setReputationSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [ownerNotice, setOwnerNotice] = useState('');
  const [ownerError, setOwnerError] = useState('');
  const [chatBusyMode, setChatBusyMode] = useState<'message' | 'offer' | null>(null);
  const chatSubmittingRef = useRef(false);

  useEffect(() => {
    setActivePhotoIndex(0);
    setLightboxOpen(false);
    setReputationSheetOpen(false);
    setMoreSheetOpen(false);
    setOwnerNotice('');
    setOwnerError('');
    if (listingId) {
      void loadDetail(listingId);
    } else {
      clearDetail();
    }
  }, [listingId, loadDetail, clearDetail]);

  useEffect(() => {
    if (typeof navigation?.addListener !== 'function') return;
    return navigation.addListener('focus', () => {
      if (listingId && !useDiscovery.getState().detailLoading) {
        void loadDetail(listingId);
      }
    });
  }, [navigation, listingId, loadDetail]);

  const detail = selectedDetail?.id === listingId ? selectedDetail : null;
  const display: ListingSummary | null = detail
    ? {
        ...detail,
        distanceKm: detail.distanceKm ?? previewSummary?.distanceKm ?? null,
      }
    : previewSummary;

  const images = useMemo(() => {
    if (!display) return [];
    if (display.images.length > 0) return display.images;
    return display.thumbnailUrl ? [display.thumbnailUrl] : [];
  }, [display]);

  useEffect(() => {
    if (activePhotoIndex >= images.length && images.length > 0) {
      setActivePhotoIndex(0);
    }
  }, [activePhotoIndex, images.length]);

  const categoryBreadcrumb = useMemo(() => {
    const cat = detail?.category;
    const catName = systemText(cat?.name ?? display?.categoryName ?? null);
    if (!catName) return null;
    if (cat?.parentId) {
      const parent = categories.find((entry) => entry.id === cat.parentId);
      if (parent?.name) return `${systemText(parent.name)} › ${catName}`;
    }
    return catName;
  }, [t, categories, detail?.category, display?.categoryName]);

  const handleRetry = useCallback(() => {
    if (listingId) {
      void loadDetail(listingId);
    }
  }, [listingId, loadDetail]);

  const goToPhoto = useCallback(
    (nextIndex: number) => {
      if (images.length === 0) return;
      const wrapped = ((nextIndex % images.length) + images.length) % images.length;
      setActivePhotoIndex(wrapped);
      carouselRef.current?.scrollTo({ x: wrapped * stageWidth, animated: true });
      lightboxScrollRef.current?.scrollTo({ x: wrapped * stageWidth, animated: true });
    },
    [images.length, stageWidth],
  );

  const openLightbox = useCallback(() => {
    setLightboxOpen(true);
    setTimeout(() => {
      lightboxScrollRef.current?.scrollTo({ x: activePhotoIndex * stageWidth, animated: false });
    }, 0);
  }, [activePhotoIndex, stageWidth]);

  const handleFilterShortcut = useCallback(
    (partial: { categoryId?: string; courseCode?: string }) => {
      const discovery = useDiscovery.getState();
      void discovery.search({
        resetPage: true,
        filters: {
          sort: 'newest',
          page: 0,
          size: discovery.size || 20,
          ...partial,
        },
      });
      navigation.navigate('Listings');
    },
    [navigation],
  );

  const handleCarouselScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (stageWidth <= 0 || images.length <= 1) return;
      const offsetX = event.nativeEvent.contentOffset.x;
      const nextIndex = Math.max(0, Math.min(images.length - 1, Math.round(offsetX / stageWidth)));
      setActivePhotoIndex(nextIndex);
    },
    [images.length, stageWidth],
  );

  // Not found / deleted / hidden (404)
  if (detailNotFound || (!listingId && !display)) {
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.centerPage}>
        <EmptyState
          testID="listing-not-found"
          icon="eye-off"
          title={t('Tin không tồn tại hoặc đã bị ẩn')}
          subtitle={t('Tin đăng này có thể đã bị xóa, rút tin, hết hạn hoặc bị ẩn do vi phạm quy định.')}
          primaryActionLabel={t('Quay lại tìm kiếm')}
          primaryActionTestID="back-to-search-button"
          onPrimaryAction={() => navigation.navigate('Listings')}
        />
      </SafeAreaView>
    );
  }

  // Initial loading with no preview
  if (detailLoading && !display) {
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.centerPage}>
        <ActivityIndicator size="large" color={semantic.color.accent} />
        <Text style={styles.loadingText}>{t('Đang tải chi tiết tin đăng…')}</Text>
      </SafeAreaView>
    );
  }

  // Network error with no preview
  if (detailError && !display) {
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.centerPage}>
        <View style={styles.errorContainer} testID="listing-detail-error">
          <InlineBanner
            tone="danger"
            title={t('Không thể tải chi tiết tin')}
            message={sanitizeErrorMessage(detailError)}
            actionLabel={t('Thử lại')}
            actionTestID="detail-retry-button"
            onActionPress={handleRetry}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Quay lại tìm kiếm')}
            onPress={() => navigation.navigate('Listings')}
            style={({ pressed }) => [styles.errorBackBtn, pressed && styles.pressedControl]}
          >
            <Text style={styles.errorBackText}>{t('Quay lại tìm kiếm')}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (!display) {
    return null;
  }

  const statusMeta = LISTING_STATUS_META[display.status] ?? LISTING_STATUS_META.CONG_KHAI;
  const isFree = display.isFree || display.priceVnd === 0;
  const isReserved = display.status === 'GIU_CHO';
  const isAuthenticated = Boolean(token);
  const isRestrictedOrPending = Boolean(
    user?.accountStatus === 'CHO_KICH_HOAT' ||
      user?.accountStatus === 'BI_KHOA' ||
      restriction ||
      (isAuthenticated && !user?.roles.includes('MEMBER')),
  );
  const isActiveMember = Boolean(
    token && user?.roles.includes('MEMBER') && !isRestrictedOrPending,
  );
  const isOwner = Boolean(
    detail?.viewer.isOwner || (user?.id && display.seller.id && user.id === display.seller.id),
  );
  const mediaAuthToken =
    isOwner &&
    ((display.status !== 'CONG_KHAI' && display.status !== 'GIU_CHO') || hasVisibleRestriction)
      ? token
      : null;
  const hasTextbookInfo = Boolean(display.courseCode || display.courseName || display.author);
  const postedDate = formatShortDate(display.publishedAt ?? display.createdAt);
  const locationZoneName = systemText(display.locationName) ?? display.locationCode ?? t('ĐHQG-HCM');
  const matchedLocationZone =
    safeLocations.find((z) => z.code === display.locationCode) ?? null;
  const resolvedLatitude = display.latitude ?? matchedLocationZone?.latitude ?? null;
  const resolvedLongitude = display.longitude ?? matchedLocationZone?.longitude ?? null;
  const actualItemCount = detail ? detail.items.length : display.itemCount;
  const comboItemCount = actualItemCount > 0 ? actualItemCount : 2;
  const showUrgentStatusBadge = display.status !== 'CONG_KHAI';

  const canOwnerEdit = detail
    ? detail.viewer.canEdit
    : display.status !== 'GIU_CHO' && display.status !== 'AN' && display.status !== 'KET_THUC';
  const canOwnerWithdraw = detail
    ? detail.viewer.canWithdraw
    : display.status === 'CONG_KHAI' || display.status === 'CHO_DUYET';
  const canOwnerPublish = Boolean(detail?.viewer.canPublish);
  const canOwnerDelete = Boolean(detail?.viewer.canDelete);
  const canOwnerRenew = Boolean(
    detail?.viewer.canRenew &&
      ((display.status === 'CONG_KHAI' && display.renewalReminderDue) ||
        display.status === 'HET_HAN'),
  );
  const viewerAgreedPriceVnd =
    !isOwner &&
    !isFree &&
    typeof detail?.viewer.agreedPriceVnd === 'number' &&
    detail.viewer.agreedPriceVnd > 0 &&
    detail.viewer.agreedPriceVnd <= display.priceVnd
      ? detail.viewer.agreedPriceVnd
      : null;
  const viewerConversationId = !isOwner ? (detail?.viewer.conversationId ?? null) : null;
  const viewerPendingOrderId = !isOwner ? (detail?.viewer.pendingOrderId ?? null) : null;
  const negotiatedSavings =
    viewerAgreedPriceVnd !== null && viewerAgreedPriceVnd < display.priceVnd
      ? display.priceVnd - viewerAgreedPriceVnd
      : 0;

  const reserveBlockedByListing = isReserved || display.hasUnavailableItems;
  const reserveDisabledForMember =
    isAuthenticated &&
    (!isActiveMember ||
      reserveBlockedByListing ||
      (detail ? !detail.viewer.canReserve : display.status !== 'CONG_KHAI'));
  const reserveDisabled = viewerPendingOrderId
    ? !isActiveMember
    : isAuthenticated
      ? reserveDisabledForMember
      : reserveBlockedByListing;

  const offerDisabledForMember =
    isAuthenticated &&
    (!isActiveMember ||
      reserveBlockedByListing ||
      (detail ? !detail.viewer.canMakeOffer : display.status !== 'CONG_KHAI'));
  const offerDisabled = isAuthenticated ? offerDisabledForMember : reserveBlockedByListing;
  const messageDisabled =
    isAuthenticated && (!isActiveMember || (detail ? !detail.viewer.canMessage : false));
  const reportDisabled = isRestrictedOrPending || isOwner;

  const showUpcomingFeatureNotice = (featureLabel: string) => {
    Alert.alert(
      t('Tính năng sắp ra mắt'),
      t('Tính năng {0} đang được hoàn thiện và sẽ sớm ra mắt.', featureLabel),
    );
  };

  const performOwnerWithdraw = async () => {
    if (!display || ownerBusy) return;
    setOwnerBusy(true);
    setOwnerNotice('');
    setOwnerError('');
    try {
      await useSellerListings.getState().withdraw(display.id, display.version);
      await loadDetail(display.id);
      setOwnerNotice(t('Đã rút tin khỏi hiển thị công khai và giải phóng liên kết đồ vật.'));
    } catch (err) {
      if (!isRestrictedError(err)) {
        const parsed = extractApiError(err, t('Không thể rút tin đăng.'));
        setOwnerError(parsed.message);
      }
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleOwnerWithdrawPress = () => {
    if (!canOwnerWithdraw || ownerBusy) return;
    const comboNote = display.isCombo
      ? t('Toàn bộ {0} đồ vật trong combo sẽ được giải phóng liên kết khỏi tin này.', comboItemCount)
      : t('Đồ vật gắn với tin sẽ được giải phóng liên kết khỏi tin này.');
    Alert.alert(
      t('Xác nhận rút tin'),
      t('Rút tin "{0}" sẽ ngừng hiển thị với người mua và hoàn lại 1 suất hạn mức (nếu đang công khai). {1}', display.title, comboNote),
      [
        { text: t('Hủy'), style: 'cancel' },
        {
          text: t('Rút tin'),
          style: 'destructive',
          onPress: () => void performOwnerWithdraw(),
        },
      ],
    );
  };

  const handleOwnerPublishPress = async () => {
    if (!canOwnerPublish || ownerBusy) return;
    setOwnerBusy(true);
    setOwnerNotice('');
    setOwnerError('');
    try {
      await useSellerListings.getState().publish(display.id, display.version);
      await loadDetail(display.id);
      setOwnerNotice(t('Đã công khai tin đăng thành công.'));
    } catch (err) {
      if (!isRestrictedError(err)) {
        const parsed = extractApiError(err, t('Không thể công khai tin đăng.'));
        setOwnerError(parsed.message);
      }
    } finally {
      setOwnerBusy(false);
    }
  };

  const performOwnerDelete = async () => {
    if (!display || ownerBusy) return;
    setOwnerBusy(true);
    setOwnerNotice('');
    setOwnerError('');
    try {
      await useSellerListings.getState().remove(display.id, display.version);
      if (typeof navigation.replace === 'function') {
        navigation.replace('MyListings');
      } else {
        navigation.navigate('MyListings');
      }
    } catch (err) {
      if (!isRestrictedError(err)) {
        const parsed = extractApiError(err, t('Không thể xóa tin đăng.'));
        setOwnerError(parsed.message);
      }
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleOwnerDeletePress = () => {
    if (!canOwnerDelete || ownerBusy) return;
    Alert.alert(
      t('Xác nhận xóa tin'),
      t('Bạn có chắc chắn muốn xóa vĩnh viễn tin "{0}"? Các liên kết với Kho đồ cá nhân sẽ được gỡ bỏ.', display.title),
      [
        { text: t('Hủy'), style: 'cancel' },
        {
          text: t('Xóa tin'),
          style: 'destructive',
          onPress: () => void performOwnerDelete(),
        },
      ],
    );
  };

  const handleOwnerRenewPress = async () => {
    if (!canOwnerRenew || ownerBusy) return;
    setOwnerBusy(true);
    setOwnerNotice('');
    setOwnerError('');
    try {
      await useSellerListings.getState().renew(display.id, display.version);
      await loadDetail(display.id);
      setOwnerNotice(t('Đã gia hạn tin thêm 30 ngày.'));
    } catch (err) {
      if (!isRestrictedError(err)) {
        const parsed = extractApiError(err, t('Không thể gia hạn tin đăng.'));
        setOwnerError(parsed.message);
      }
    } finally {
      setOwnerBusy(false);
    }
  };

  const openConversationFromListing = async (autoOpenOffer: boolean) => {
    if (!display || chatSubmittingRef.current) return;
    chatSubmittingRef.current = true;
    setChatBusyMode(autoOpenOffer ? 'offer' : 'message');
    setOwnerError('');
    try {
      const conv = await useChat.getState().openOrCreateConversation(display.id);
      navigation.navigate('Chat', {
        conversationId: conv.id,
        autoOpenOffer,
      });
    } catch (err) {
      if (!isRestrictedError(err)) {
        const parsed = extractApiError(err, t('Không thể mở cuộc hội thoại.'));
        setOwnerError(parsed.message);
      }
    } finally {
      chatSubmittingRef.current = false;
      setChatBusyMode(null);
    }
  };

  const handleMessagePress = () => {
    if (messageDisabled || chatBusyMode !== null) return;
    if (!isAuthenticated) {
      navigation.navigate('Login');
      return;
    }
    void openConversationFromListing(false);
  };

  const handleOfferPress = () => {
    if (offerDisabled || chatBusyMode !== null) return;
    if (!isAuthenticated) {
      navigation.navigate('Login');
      return;
    }
    void openConversationFromListing(true);
  };

  const handleReservePress = () => {
    if (reserveDisabled) return;
    if (!isAuthenticated) {
      navigation.navigate('Login');
      return;
    }
    if (viewerPendingOrderId) {
      navigation.navigate('OrderDetail', { id: viewerPendingOrderId });
      return;
    }
    navigation.navigate('ReservationRequest', {
      listingId: display.id,
      listing: display,
      ...(viewerAgreedPriceVnd !== null ? { agreedPriceVnd: viewerAgreedPriceVnd } : {}),
    });
  };

  const handleReportPress = () => {
    if (reportDisabled) return;
    if (!isAuthenticated) {
      navigation.navigate('Login');
      return;
    }
    navigation.navigate('Report', {
      targetType: 'TIN_DANG',
      targetId: display.id,
      targetOwnerId: display.seller.id,
      targetTitle: display.title,
      sellerName: display.seller.displayName,
      listingId: display.id,
      listingTitle: display.title,
    });
  };

  const handleReportSellerPress = () => {
    if (reportDisabled || !display.seller.id) return;
    setReputationSheetOpen(false);
    if (!isAuthenticated) {
      navigation.navigate('Login');
      return;
    }
    navigation.navigate('Report', {
      targetType: 'NGUOI_DUNG',
      targetId: display.seller.id,
      targetTitle: display.seller.displayName,
      listingId: display.id,
      listingTitle: display.title,
    });
  };

  const sellerAvatarUri =
    user?.id && display.seller.id === user.id
      ? (user.avatarUrl ?? display.seller.avatarUrl)
      : display.seller.avatarUrl;
  const reputationSummary = formatReputationSummary(display.seller.reputationScore);
  const isHighTrustSeller = display.seller.reputationScore >= HIGH_TRUST_THRESHOLD;
  const ratingText =
    display.seller.reviewCount > 0 && display.seller.averageRating !== null
      ? t('{0} ({1} đánh giá)', display.seller.averageRating.toFixed(1), display.seller.reviewCount)
      : t('Chưa có đánh giá');

  const ownerStatusBannerTone =
    display.status === 'AN'
      ? 'danger'
      : display.status === 'GIU_CHO' || display.status === 'CHO_DUYET'
        ? 'warning'
        : 'neutral';

  const textbookRows: { key: string; text: string }[] = [];
  if (display.courseCode) {
    textbookRows.push({ key: 'courseCode', text: t('Mã môn học: {0}', display.courseCode) });
  }
  if (display.courseName) {
    textbookRows.push({ key: 'courseName', text: t('Tên môn học: {0}', display.courseName) });
  }
  if (display.author) {
    textbookRows.push({ key: 'author', text: t('Tác giả: {0}', display.author) });
  }

  const actionSheetOptions: ActionSheetOption[] = isOwner
    ? [
        {
          key: 'edit',
          label: t('Sửa tin'),
          icon: 'edit-2',
          disabled: !canOwnerEdit || ownerBusy,
          onPress: () => navigation.navigate('EditListing', { id: display.id }),
          testID: 'action-sheet-edit',
        },
        ...(canOwnerPublish
          ? [
              {
                key: 'publish',
                label: display.status === 'NHAP' ? t('Công khai') : t('Công khai lại'),
                icon: 'send' as const,
                disabled: ownerBusy,
                onPress: () => void handleOwnerPublishPress(),
                testID: 'action-sheet-publish',
              },
            ]
          : []),
        ...(canOwnerRenew
          ? [
              {
                key: 'renew',
                label: t('Gia hạn +30 ngày'),
                icon: 'refresh-cw' as const,
                disabled: ownerBusy,
                onPress: () => void handleOwnerRenewPress(),
                testID: 'action-sheet-renew',
              },
            ]
          : []),
        ...(canOwnerWithdraw
          ? [
              {
                key: 'withdraw',
                label: t('Rút tin'),
                icon: 'eye-off' as const,
                destructive: true,
                disabled: ownerBusy,
                onPress: handleOwnerWithdrawPress,
                testID: 'action-sheet-withdraw',
              },
            ]
          : []),
        ...(canOwnerDelete
          ? [
              {
                key: 'delete',
                label: t('Xóa tin'),
                icon: 'trash-2' as const,
                destructive: true,
                disabled: ownerBusy,
                onPress: handleOwnerDeletePress,
                testID: 'action-sheet-delete',
              },
            ]
          : []),
        {
          key: 'orders',
          label:
            detail && detail.pendingRequestCount > 0
              ? t('Yêu cầu giữ chỗ ({0})', detail.pendingRequestCount)
              : t('Giao dịch của tin này'),
          icon: 'shopping-bag',
          onPress: () =>
            navigation.navigate('Orders', {
              initialRole: 'SELLER',
              initialStatus:
                detail && detail.pendingRequestCount > 0 ? 'YEU_CAU' : 'ALL',
              listingId: display.id,
              listingTitle: display.title,
            }),
          testID: 'action-sheet-orders',
        },
        {
          key: 'manage',
          label: t('Quản lý tin của tôi'),
          icon: 'layers',
          onPress: () => navigation.navigate('MyListings'),
          testID: 'action-sheet-manage',
        },
        {
          key: 'refresh',
          label: t('Tải lại thông tin'),
          icon: 'refresh-cw',
          onPress: handleRetry,
          testID: 'action-sheet-refresh',
        },
      ]
    : [
        {
          key: 'reputation',
          label: t('Tìm hiểu điểm uy tín'),
          icon: 'award',
          onPress: () => setReputationSheetOpen(true),
          testID: 'action-sheet-reputation',
        },
        ...(display.seller.id
          ? [
              {
                key: 'seller-reviews',
                label: t('Xem đánh giá người bán'),
                icon: 'star' as const,
                onPress: () =>
                  navigation.navigate('SellerReviews', {
                    sellerId: display.seller.id,
                    sellerName: display.seller.displayName,
                    reputationScore: display.seller.reputationScore,
                    isOwnProfile: false,
                  }),
                testID: 'action-sheet-seller-reviews',
              },
            ]
          : []),
        {
          key: 'refresh',
          label: t('Tải lại thông tin'),
          icon: 'refresh-cw',
          onPress: handleRetry,
          testID: 'action-sheet-refresh',
        },
        {
          key: 'report',
          label: t('Báo cáo tin này'),
          icon: 'alert-triangle',
          destructive: true,
          disabled: reportDisabled,
          onPress: handleReportPress,
          testID: 'action-sheet-report',
        },
        ...(display.seller.id
          ? [
              {
                key: 'report-seller',
                label: t('Báo cáo người bán'),
                icon: 'flag' as const,
                destructive: true,
                disabled: reportDisabled,
                onPress: handleReportSellerPress,
                testID: 'action-sheet-report-seller',
              },
            ]
          : []),
      ];

  const expiryChipText = formatListingExpiryChip(display.status, display.expiresAt);
  const displayItemCount = detail?.items.length || Math.max(1, display.itemCount);
  const listingTypeReadable = display.isCombo
    ? t('Bán theo bộ')
    : isFree
      ? t('Cho tặng')
      : t('Bán lẻ');

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.container}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Non-blocking sync error, owner feedback & restriction strips */}
        {detailError || ownerError || ownerNotice || hasVisibleRestriction ? (
          <View style={styles.topNoticesWrap}>
            {detailError ? (
              <InlineBanner
                testID="listing-detail-error"
                tone="danger"
                message={sanitizeErrorMessage(detailError)}
                actionLabel={t('Thử lại')}
                actionTestID="detail-retry-button"
                onActionPress={handleRetry}
              />
            ) : null}
            {ownerError ? <InlineBanner tone="danger" message={ownerError} /> : null}
            {ownerNotice ? (
              <InlineBanner testID="owner-action-notice" tone="success" message={ownerNotice} />
            ) : null}
            {hasVisibleRestriction ? <RestrictedAccountNotice /> : null}
          </View>
        ) : null}

        {/* 1. Edge-to-Edge Full-Bleed Photo Carousel + Tap-to-Zoom Lightbox */}
        <View style={styles.galleryRoot} testID="listing-gallery">
          {images.length > 0 ? (
            <>
              <View style={styles.galleryStage}>
                {images.length > 1 ? (
                  <ScrollView
                    ref={carouselRef}
                    horizontal
                    pagingEnabled
                    showsHorizontalScrollIndicator={false}
                    onMomentumScrollEnd={handleCarouselScrollEnd}
                    scrollEventThrottle={16}
                  >
                    {images.map((uri, index) => (
                      <Pressable
                        key={`${uri}-${index}`}
                        testID={index === activePhotoIndex ? 'gallery-zoom-trigger' : undefined}
                        accessibilityRole="button"
                        accessibilityLabel={t('Xem ảnh lớn {0}/{1}', index + 1, images.length)}
                        onPress={openLightbox}
                      >
                        <MediaImage
                          testID={index === activePhotoIndex ? 'gallery-main-image' : undefined}
                          uri={uri}
                          authToken={mediaAuthToken}
                          style={{ width: stageWidth, height: PHOTO_HEIGHT }}
                          resizeMode="cover"
                          accessibilityLabel={t('{0} - ảnh {1}', display.title, index + 1)}
                        />
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : (
                  <Pressable
                    testID="gallery-zoom-trigger"
                    accessibilityRole="button"
                    accessibilityLabel={t('Xem ảnh phóng to')}
                    onPress={openLightbox}
                  >
                    <MediaImage
                      testID="gallery-main-image"
                      uri={images[0]}
                      authToken={mediaAuthToken}
                      style={styles.singlePhoto}
                      resizeMode="cover"
                      accessibilityLabel={t('{0} - ảnh 1', display.title)}
                    />
                  </Pressable>
                )}

                <Pressable
                  testID="listing-more-button"
                  onPress={() => setMoreSheetOpen(true)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('Tùy chọn tin đăng')}
                  style={({ pressed }) => [styles.galleryMoreBtn, pressed && styles.pressedControl]}
                >
                  <Icon name="more-horizontal" size={18} color={semantic.color.textInverse} />
                </Pressable>

                <Pressable
                  testID="gallery-lightbox-button"
                  onPress={openLightbox}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('Phóng to ảnh')}
                  style={({ pressed }) => [styles.zoomPill, pressed && styles.pressedControl]}
                >
                  <Icon name="maximize-2" size={12} color={semantic.color.textInverse} />
                  <Text style={styles.counterText}>{t('Phóng to')}</Text>
                </Pressable>

                <View style={styles.counterBadge} testID="gallery-counter">
                  <Text style={styles.counterText}>
                    {activePhotoIndex + 1}/{images.length}
                  </Text>
                </View>

                {images.length > 1 ? (
                  <>
                    <Pressable
                      testID="gallery-prev"
                      accessibilityRole="button"
                      accessibilityLabel={t('Ảnh trước')}
                      hitSlop={8}
                      onPress={() => goToPhoto(activePhotoIndex - 1)}
                      style={({ pressed }) => [
                        styles.galleryNavBtn,
                        styles.galleryNavPrev,
                        pressed && styles.pressedControl,
                      ]}
                    >
                      <Icon name="chevron-left" size={20} color={semantic.color.textInverse} />
                    </Pressable>
                    <Pressable
                      testID="gallery-next"
                      accessibilityRole="button"
                      accessibilityLabel={t('Ảnh tiếp theo')}
                      hitSlop={8}
                      onPress={() => goToPhoto(activePhotoIndex + 1)}
                      style={({ pressed }) => [
                        styles.galleryNavBtn,
                        styles.galleryNavNext,
                        pressed && styles.pressedControl,
                      ]}
                    >
                      <Icon name="chevron-right" size={20} color={semantic.color.textInverse} />
                    </Pressable>
                  </>
                ) : null}
              </View>

              {images.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.thumbStrip}
                  style={styles.thumbStripContainer}
                >
                  {images.map((uri, index) => {
                    const active = index === activePhotoIndex;
                    return (
                      <Pressable
                        key={`${uri}-${index}`}
                        testID={`gallery-thumb-${index}`}
                        accessibilityRole="button"
                        accessibilityLabel={t('Chọn ảnh {0}', index + 1)}
                        accessibilityState={{ selected: active }}
                        onPress={() => goToPhoto(index)}
                        style={[
                          styles.thumbWrap,
                          active ? styles.thumbWrapActive : styles.thumbWrapInactive,
                        ]}
                      >
                        <MediaImage uri={uri} authToken={mediaAuthToken} style={styles.thumbImage} resizeMode="cover" />
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
            </>
          ) : (
            <View style={styles.noPhotoStage}>
              <Icon name="image" size={32} color={semantic.color.textSecondary} />
              <Text style={styles.captionText}>{t('Tin đăng chưa có hình ảnh đính kèm.')}</Text>
              <Pressable
                testID="listing-more-button"
                onPress={() => setMoreSheetOpen(true)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('Tùy chọn tin đăng')}
                style={({ pressed }) => [styles.galleryMoreBtn, pressed && styles.pressedControl]}
              >
                <Icon name="more-horizontal" size={18} color={semantic.color.textInverse} />
              </Pressable>
            </View>
          )}
        </View>

        {/* Section A — Price, Title, Badges & Quick Spec Grid (E-commerce PDP priority) */}
        <View style={styles.section}>
          <View style={styles.priceRow}>
            <Text style={[styles.price, isFree && styles.priceFree]} testID="listing-price">
              {formatVnd(display.priceVnd)}
            </Text>

            {showUrgentStatusBadge ? (
              <StatusIndicator
                testID="listing-status-badge"
                variant="urgent"
                tone={statusMeta.tone}
                label={statusMeta.label}
              />
            ) : null}

            {display.isCombo ? (
              <StatusIndicator
                variant="soft"
                tone="accent"
                label={t('Combo · {0} món', comboItemCount)}
              />
            ) : null}
          </View>

          <Text style={styles.title} testID="listing-title">
            {display.title}
          </Text>

          {categoryBreadcrumb || postedDate ? (
            <View style={styles.breadcrumbRow}>
              {categoryBreadcrumb ? (
                display.categoryId ? (
                  <Pressable
                    testID="listing-category-shortcut"
                    accessibilityRole="button"
                    accessibilityLabel={t('Xem thêm tin trong danh mục {0}', categoryBreadcrumb)}
                    onPress={() => handleFilterShortcut({ categoryId: display.categoryId! })}
                    style={({ pressed }) => [pressed && styles.pressedControl]}
                  >
                    <Text style={styles.breadcrumbLink} testID="listing-category">
                      {t('Danh mục:')} {categoryBreadcrumb}
                    </Text>
                  </Pressable>
                ) : (
                  <Text style={styles.breadcrumbText} testID="listing-category">
                    {t('Danh mục:')} {categoryBreadcrumb}
                  </Text>
                )
              ) : null}
              {categoryBreadcrumb && postedDate ? (
                <Text style={styles.breadcrumbDot}>·</Text>
              ) : null}
              {postedDate ? (
                <Text style={styles.breadcrumbText}>{t('Đăng ngày:')} {postedDate}</Text>
              ) : null}
              {display.courseCode ? (
                <Pressable
                  testID="listing-course-shortcut"
                  accessibilityRole="button"
                  accessibilityLabel={t('Tìm tin cùng mã môn {0}', display.courseCode)}
                  onPress={() => handleFilterShortcut({ courseCode: display.courseCode! })}
                  style={({ pressed }) => [
                    styles.courseShortcutPill,
                    pressed && styles.pressedControl,
                  ]}
                >
                  <Icon name="book-open" size={11} color={semantic.color.accent} />
                  <Text style={styles.courseShortcutText}>{display.courseCode}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {/* Quick Spec Strip (flat tonal tiles, zero nested cards) */}
          <View style={styles.quickSpecGrid} testID="listing-quick-specs">
            <View style={styles.quickSpecCell}>
              <Text style={styles.quickSpecLabel}>{t('Hình thức')}</Text>
              <Text style={styles.quickSpecValue} numberOfLines={1}>
                {listingTypeReadable}
              </Text>
            </View>
            <View style={styles.quickSpecCell}>
              <Text style={styles.quickSpecLabel}>{t('Số lượng')}</Text>
              <Text style={styles.quickSpecValue} numberOfLines={1}>
                {displayItemCount} {t('món đồ')}
              </Text>
            </View>
            <View style={styles.quickSpecCell}>
              <Text style={styles.quickSpecLabel}>{t('Thời hạn')}</Text>
              <Text style={styles.quickSpecValue} numberOfLines={1}>
                {expiryChipText}
              </Text>
            </View>
          </View>

          {viewerAgreedPriceVnd !== null && !isReserved ? (
            <View style={styles.agreedDealCard} testID="listing-agreed-price-banner">
              <View style={styles.agreedDealHeader}>
                <View style={styles.agreedDealTitleRow}>
                  <Icon name="check-circle" size={16} color={semantic.color.success} />
                  <Text style={styles.agreedDealTitle}>{t('Giá bạn đã chốt qua chat')}</Text>
                </View>
                {negotiatedSavings > 0 ? (
                  <View style={styles.agreedDealSavingsPill}>
                    <Text style={styles.agreedDealSavingsText}>
                      {t('Tiết kiệm')} {formatVnd(negotiatedSavings)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.agreedDealPriceRow}>
                <Text style={styles.agreedDealPrice} testID="listing-agreed-price-value">
                  {formatVnd(viewerAgreedPriceVnd)}
                </Text>
                {negotiatedSavings > 0 ? (
                  <Text style={styles.agreedDealListedPrice}>{formatVnd(display.priceVnd)}</Text>
                ) : null}
              </View>
              <View style={styles.agreedDealFooter}>
                <Text style={styles.agreedDealCaption}>
                  {t('Giá thỏa thuận này sẽ tự động áp dụng khi bạn gửi yêu cầu giữ chỗ.')}
                </Text>
                {viewerConversationId ? (
                  <Pressable
                    testID="listing-agreed-open-chat"
                    accessibilityRole="button"
                    accessibilityLabel={t('Mở hội thoại')}
                    onPress={() =>
                      navigation.navigate('Chat', { conversationId: viewerConversationId })
                    }
                    style={({ pressed }) => [
                      styles.agreedDealChatLink,
                      pressed && styles.pressedControl,
                    ]}
                  >
                    <Text style={styles.agreedDealChatLinkText}>{t('Mở hội thoại')}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {viewerPendingOrderId && !isReserved ? (
            <InlineBanner
              testID="listing-pending-order-banner"
              tone="warning"
              title={t('Bạn đã gửi yêu cầu giữ chỗ')}
              message={t('Đang chờ người bán phản hồi.')}
              actionLabel={t('Xem yêu cầu')}
              actionTestID="listing-view-pending-order-btn"
              onActionPress={() =>
                navigation.navigate('OrderDetail', { id: viewerPendingOrderId })
              }
              style={styles.statusBannerSpacing}
            />
          ) : null}

          {isReserved && !isOwner ? (
            <InlineBanner
              testID="reserved-banner"
              tone="warning"
              title={display.activeTransactionId ? t('Giao dịch giữ chỗ của bạn') : t('Tin đang được giữ chỗ')}
              message={
                display.activeTransactionId
                  ? t('Mở giao dịch để theo dõi bàn giao và xác nhận.')
                  : t('Tin hiện đang được giữ chỗ cho giao dịch khác.')
              }
              actionLabel={display.activeTransactionId ? t('Mở giao dịch') : undefined}
              actionTestID="listing-open-transaction-btn"
              onActionPress={
                display.activeTransactionId
                  ? () => navigation.navigate('TransactionDetail', { id: display.activeTransactionId! })
                  : undefined
              }
              style={styles.statusBannerSpacing}
            />
          ) : null}

          {display.hasUnavailableItems ? (
            <InlineBanner
              testID="unavailable-items-banner"
              tone="warning"
              title={t('Một hoặc nhiều đồ vật trong tin hiện đang được giữ/chuyển giao ở tin khác')}
              message={t('Tin đăng tạm thời không khả dụng để giữ chỗ cho đến khi các đồ vật trở lại trạng thái khả dụng.')}
              style={styles.statusBannerSpacing}
            />
          ) : null}

          {isOwner && display.status !== 'CONG_KHAI' ? (
            <InlineBanner
              testID="owner-status-banner"
              tone={ownerStatusBannerTone}
              title={t('Trạng thái tin của bạn: {0}', statusMeta.label)}
              message={
                display.status === 'GIU_CHO'
                  ? t('Tin đang được giữ chỗ cho giao dịch nên tạm khóa chỉnh sửa.')
                  : display.status === 'AN'
                    ? t('Tin đang bị ẩn.{0}', detail?.hiddenReason ? t(' Lý do: {0}', detail.hiddenReason) : '')
                    : t('Tin hiện không hiển thị công khai trong kết quả tìm kiếm.')
              }
              actionLabel={
                display.status === 'GIU_CHO'
                  ? display.activeTransactionId
                    ? t('Mở giao dịch')
                    : t('Xem giao dịch giữ chỗ')
                  : undefined
              }
              actionTestID={
                display.status === 'GIU_CHO'
                  ? display.activeTransactionId
                    ? 'owner-open-transaction-btn'
                    : 'owner-view-reserved-order-button'
                  : undefined
              }
              onActionPress={
                display.status === 'GIU_CHO'
                  ? () => {
                      if (display.activeTransactionId) {
                        navigation.navigate('TransactionDetail', { id: display.activeTransactionId });
                      } else {
                        navigation.navigate('Orders', {
                          initialRole: 'SELLER',
                          initialStatus: 'ALL',
                          listingId: display.id,
                          listingTitle: display.title,
                        });
                      }
                    }
                  : undefined
              }
              style={styles.statusBannerSpacing}
            />
          ) : null}

          {isOwner && detail && detail.pendingRequestCount > 0 ? (
            <InlineBanner
              testID="owner-pending-requests-banner"
              tone="warning"
              icon="inbox"
              title={t('Có {0} yêu cầu giữ chỗ đang chờ duyệt', detail.pendingRequestCount)}
              message={t('Xem thông tin người mua và phản hồi để chính thức khóa giữ chỗ cho tin này.')}
              actionLabel={t('Xem yêu cầu giữ chỗ')}
              actionTestID="owner-view-pending-requests-button"
              onActionPress={() =>
                navigation.navigate('Orders', {
                  initialRole: 'SELLER',
                  initialStatus: 'YEU_CAU',
                  listingId: display.id,
                  listingTitle: display.title,
                })
              }
              style={styles.statusBannerSpacing}
            />
          ) : null}
        </View>

        <View style={styles.sectionGap} />

        {/* Section B — Seller Trust Strip (public fields only, NFR-01) */}
        <Pressable
          testID="seller-trust-card"
          onPress={() => setReputationSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t('Xem thông tin uy tín của {0}', display.seller.displayName)}
          style={({ pressed }) => [styles.sellerStrip, pressed && styles.rowPressed]}
        >
          <UserAvatar
            size={44}
            uri={sellerAvatarUri}
            name={display.seller.displayName}
          />

          <View style={styles.sellerIdentity}>
            <View style={styles.sellerNameRow}>
              <Text style={styles.sellerName} numberOfLines={1} testID="seller-display-name">
                {display.seller.displayName}
              </Text>
              <View style={styles.verifiedTag}>
                <Icon name="check-circle" size={11} color={semantic.color.freeFg} />
                <Text style={styles.verifiedTagText}>{t('ĐHQG')}</Text>
              </View>
            </View>
            <Text style={styles.sellerZone} numberOfLines={1}>
              {t('Khu vực')} {locationZoneName}
            </Text>
          </View>

          <View style={styles.sellerMetrics}>
            <Text style={styles.reputationText}>
              {t('Điểm uy tín:')} {display.seller.reputationScore}
            </Text>
            <View style={styles.ratingRow}>
              <Icon
                name={display.seller.reviewCount > 0 ? 'star' : 'award'}
                size={13}
                color={
                  display.seller.reviewCount > 0
                    ? semantic.color.ratingStar
                    : semantic.color.textSecondary
                }
              />
              <Text style={styles.ratingText} testID="seller-rating">
                {ratingText}
              </Text>
            </View>
          </View>

          <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
        </Pressable>

        <View style={styles.sectionGap} />

        {/* Section C — Description, Condition & Textbook Metadata */}
        <View style={styles.section}>
          <SectionHeading title={t('Thông tin chi tiết')} />

          <View style={styles.detailBlock}>
            <Text style={styles.detailLabel}>{t('Tình trạng')}</Text>
            <Text style={styles.bodyText}>{display.condition || t('Chưa cập nhật')}</Text>
          </View>

          <View style={styles.detailBlock}>
            <Text style={styles.detailLabel}>{t('Mô tả')}</Text>
            <Text style={styles.bodyText}>
              {display.description || t('Chưa có mô tả chi tiết.')}
            </Text>
          </View>

          {hasTextbookInfo ? (
            <View style={styles.textbookSection} testID="textbook-metadata-card">
              <HairlineDivider spacing={primitive.space[1]} />
              <View style={styles.textbookHeader}>
                <Icon name="book-open" size={16} color={semantic.color.textSecondary} />
                <Text style={styles.textbookTitle}>{t('Thông tin giáo trình')}</Text>
              </View>
              <View style={styles.textbookTable}>
                {textbookRows.map((row, index) => (
                  <Fragment key={row.key}>
                    {index > 0 ? <HairlineDivider /> : null}
                    <View style={styles.textbookRow}>
                      <Text style={styles.bodyText}>{row.text}</Text>
                    </View>
                  </Fragment>
                ))}
              </View>
            </View>
          ) : null}
        </View>

        <HairlineDivider />

        {/* Section D — Included Physical Items */}
        <View style={styles.section} testID="component-items-section">
          <SectionHeading
            title={
              display.isCombo
                ? t('Đồ vật trong combo ({0} món)', detail?.items.length ?? comboItemCount)
                : t('Đồ vật trong tin')
            }
            subtitle={
              display.isCombo
                ? t('Giao dịch nguyên bộ, không tách lẻ.')
                : undefined
            }
          />

          {detailLoading && !detail ? (
            <View style={styles.inlineLoading}>
              <ActivityIndicator size="small" color={semantic.color.accent} />
              <Text style={styles.captionText}>{t('Đang tải danh sách đồ vật…')}</Text>
            </View>
          ) : detail && detail.items.length > 0 ? (
            <View style={styles.itemsList}>
              {detail.items.map((item, index) => {
                const itemMeta = getItemStatusMeta(item.status);
                return (
                  <Fragment key={item.id}>
                    {index > 0 ? <HairlineDivider insetLeft={64} /> : null}
                    <View style={styles.componentItemRow} testID={`component-item-${item.id}`}>
                      {item.images[0] ? (
                        <MediaImage
                          uri={item.images[0]}
                          authToken={mediaAuthToken}
                          style={styles.componentThumb}
                          resizeMode="cover"
                        />
                      ) : (
                        <View style={styles.componentThumbPlaceholder}>
                          <Icon name="package" size={20} color={semantic.color.textSecondary} />
                        </View>
                      )}
                      <View style={styles.componentItemBody}>
                        <Text style={styles.componentItemName} numberOfLines={2}>
                          {item.name}
                        </Text>
                        {item.condition ? (
                          <Text style={styles.componentItemCondition} numberOfLines={1}>
                            {item.condition}
                          </Text>
                        ) : null}
                      </View>
                      <StatusIndicator variant="dot" tone={itemMeta.tone} label={itemMeta.label} />
                    </View>
                  </Fragment>
                );
              })}
            </View>
          ) : (
            <Text style={styles.captionText}>{t('Chưa có thông tin chi tiết đồ vật trong tin.')}</Text>
          )}
        </View>

        <HairlineDivider />

        {/* Section E — Meeting Location, Distance & Subtle Report Link */}
        <View style={styles.section} testID="location-card">
          <SectionHeading title={t('Địa điểm giao dịch')} />

          <View style={styles.locationRow}>
            <View style={styles.locationIconBadge}>
              <Icon name="map-pin" size={18} color={semantic.color.accent} />
            </View>
            <View style={styles.locationBody}>
              <Text style={styles.locationPrimary}>{locationZoneName}</Text>
              {display.locationText ? (
                <Text style={styles.bodyText}>{display.locationText}</Text>
              ) : null}
              {typeof display.distanceKm === 'number' && Number.isFinite(display.distanceKm) ? (
                <Text style={styles.captionText}>
                  {t('Khoảng cách ước tính: ~')}{display.distanceKm.toFixed(1)} km
                </Text>
              ) : null}
            </View>
          </View>

          {resolvedLatitude !== null && resolvedLongitude !== null ? (
            <GoogleMapCard
              mode="detail"
              testID="listing-detail-google-map"
              latitude={resolvedLatitude}
              longitude={resolvedLongitude}
              markerLabel={display.locationText ? `${locationZoneName} · ${display.locationText}` : locationZoneName}
              height={176}
            />
          ) : null}

          <View style={styles.handoffTipRow}>
            <Icon name="shield" size={14} color={semantic.color.freeFg} />
            <Text style={styles.handoffTipText}>
              {t('Ưu tiên gặp trực tiếp tại sảnh KTX hoặc cổng trường.')}
            </Text>
          </View>

          {isOwner && !canOwnerEdit ? (
            <Text style={styles.helperNote}>
              {t('Tin đang giữ chỗ hoặc đã đóng nên không thể chỉnh sửa.')}
            </Text>
          ) : null}

          {!isOwner ? (
            <>
              {!isAuthenticated ? (
                <Text style={styles.helperNote}>
                  {t('Đăng nhập để nhắn tin, đề nghị giá hoặc gửi yêu cầu giữ chỗ với người bán.')}
                </Text>
              ) : !isActiveMember ? (
                <Text style={styles.helperNote}>
                  {t('Tài khoản cần được xác minh và ở trạng thái hoạt động để thực hiện giao dịch.')}
                </Text>
              ) : reserveBlockedByListing ? (
                <Text style={styles.helperNote}>
                  {isReserved
                    ? t('Nút giữ chỗ đang tạm khóa vì tin đã có người giữ chỗ.')
                    : t('Nút giữ chỗ đang tạm khóa vì đồ vật trong tin hiện không khả dụng.')}
                </Text>
              ) : null}

              <HairlineDivider spacing={primitive.space[2]} />

              <View style={styles.reportRow}>
                <Pressable
                  testID="report-button"
                  disabled={reportDisabled}
                  onPress={handleReportPress}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('Báo cáo tin này')}
                  accessibilityState={{ disabled: reportDisabled }}
                  style={({ pressed }) => [
                    styles.reportLink,
                    reportDisabled && styles.disabledControl,
                    pressed && !reportDisabled && styles.pressedControl,
                  ]}
                >
                  <Icon name="alert-triangle" size={14} color={semantic.color.textSecondary} />
                  <Text style={styles.reportLinkText}>{t('Báo cáo tin này')}</Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>

      {/* Sticky Bottom Action Bar */}
      <View
        testID="listing-action-bar"
        style={[styles.stickyBar, { paddingBottom: stickyBottomPad }]}
      >
        {isOwner ? (
          <View style={styles.stickyRow}>
            <Pressable
              testID="owner-manage-button"
              onPress={() => navigation.navigate('MyListings')}
              accessibilityRole="button"
              accessibilityLabel={t('Quản lý tin')}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.ownerManageBtn,
                pressed && styles.secondaryBtnPressed,
              ]}
            >
              <Text style={styles.secondaryBtnText} numberOfLines={1}>
                {t('Quản lý tin')}
              </Text>
            </Pressable>

            {canOwnerWithdraw ? (
              <Pressable
                testID="owner-withdraw-button"
                disabled={ownerBusy}
                onPress={handleOwnerWithdrawPress}
                accessibilityRole="button"
                accessibilityLabel={t('Rút tin')}
                accessibilityState={{ disabled: ownerBusy, busy: ownerBusy }}
                style={({ pressed }) => [
                  styles.withdrawBtn,
                  ownerBusy && styles.disabledControl,
                  pressed && !ownerBusy && styles.pressedControl,
                ]}
              >
                <Icon name="eye-off" size={15} color={semantic.color.danger} />
                <Text style={styles.withdrawBtnText} numberOfLines={1}>
                  {t('Rút tin')}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              testID="owner-edit-button"
              disabled={!canOwnerEdit || ownerBusy}
              onPress={() => navigation.navigate('EditListing', { id: display.id })}
              accessibilityRole="button"
              accessibilityLabel={t('Sửa tin')}
              accessibilityState={{ disabled: !canOwnerEdit || ownerBusy }}
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.ownerEditBtn,
                (!canOwnerEdit || ownerBusy) && styles.disabledControl,
                pressed && canOwnerEdit && !ownerBusy && styles.primaryBtnPressed,
              ]}
            >
              <Text style={styles.primaryBtnText} numberOfLines={1}>
                {t('Sửa tin')}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.stickyRow}>
            <Pressable
              testID="message-button"
              disabled={messageDisabled || chatBusyMode !== null}
              onPress={handleMessagePress}
              accessibilityRole="button"
              accessibilityLabel={t('Nhắn tin')}
              accessibilityState={{
                disabled: messageDisabled || chatBusyMode !== null,
                busy: chatBusyMode === 'message',
              }}
              style={({ pressed }) => [
                styles.iconActionBtn,
                (messageDisabled || chatBusyMode !== null) && styles.disabledControl,
                pressed && !messageDisabled && chatBusyMode === null && styles.secondaryBtnPressed,
              ]}
            >
              <Icon name="message-circle" size={18} color={semantic.color.textPrimary} />
              <Text style={styles.iconActionText} numberOfLines={1}>
                {t('Nhắn tin')}
              </Text>
            </Pressable>

            {!isFree ? (
              <Pressable
                testID="make-offer-button"
                disabled={offerDisabled || chatBusyMode !== null}
                onPress={handleOfferPress}
                accessibilityRole="button"
                accessibilityLabel={t('Đề nghị giá')}
                accessibilityState={{
                  disabled: offerDisabled || chatBusyMode !== null,
                  busy: chatBusyMode === 'offer',
                }}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  styles.offerBtn,
                  (offerDisabled || chatBusyMode !== null) && styles.disabledControl,
                  pressed && !offerDisabled && chatBusyMode === null && styles.secondaryBtnPressed,
                ]}
              >
                <Text style={styles.secondaryBtnText} numberOfLines={1}>
                  {t('Đề nghị giá')}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              testID="reserve-button"
              disabled={reserveDisabled}
              onPress={handleReservePress}
              accessibilityRole="button"
              accessibilityLabel={
                viewerPendingOrderId
                  ? t('Xem yêu cầu giữ chỗ')
                  : viewerAgreedPriceVnd !== null
                    ? t('Giữ chỗ với giá {0}', formatVnd(viewerAgreedPriceVnd))
                    : t('Yêu cầu giữ chỗ')
              }
              accessibilityState={{ disabled: reserveDisabled }}
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.reserveBtn,
                reserveDisabled && styles.disabledControl,
                pressed && !reserveDisabled && styles.primaryBtnPressed,
              ]}
            >
              <Text style={styles.primaryBtnText} numberOfLines={1}>
                {viewerPendingOrderId
                  ? t('Xem yêu cầu giữ chỗ')
                  : viewerAgreedPriceVnd !== null
                    ? t('Giữ chỗ · {0}', formatVnd(viewerAgreedPriceVnd))
                    : t('Yêu cầu giữ chỗ')}
              </Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Swipeable Full-Screen Photo Lightbox Modal with Thumbnail Strip */}
      {lightboxOpen && images.length > 0 ? (
        <Modal
          visible={lightboxOpen}
          transparent
          statusBarTranslucent
          animationType="fade"
          onRequestClose={() => setLightboxOpen(false)}
        >
          <View style={styles.lightboxBackdrop} testID="photo-lightbox-modal">
            <StatusBar barStyle="light-content" />
            <View
              style={[
                styles.lightboxHeader,
                { paddingTop: Math.max((insets?.top ?? 0) + primitive.space[4], primitive.space[8]) },
              ]}
            >
              <Text style={styles.lightboxCounter} testID="lightbox-counter">
                {t('Ảnh')} {activePhotoIndex + 1} / {images.length}
              </Text>
              <Pressable
                testID="lightbox-close-button"
                onPress={() => setLightboxOpen(false)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={t('Đóng xem ảnh lớn')}
                style={({ pressed }) => [styles.lightboxCloseBtn, pressed && styles.pressedControl]}
              >
                <Icon name="x" size={20} color={semantic.color.textInverse} />
              </Pressable>
            </View>

            <View style={styles.lightboxStage}>
              <ScrollView
                ref={lightboxScrollRef}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={handleCarouselScrollEnd}
                scrollEventThrottle={16}
                contentContainerStyle={styles.lightboxScrollContent}
              >
                {images.map((uri, index) => (
                  <View key={`lb-${uri}-${index}`} style={[styles.lightboxSlide, { width: stageWidth }]}>
                    <MediaImage
                      uri={uri}
                      authToken={mediaAuthToken}
                      style={{ width: stageWidth, height: stageWidth * 1.05 }}
                      resizeMode="contain"
                      accessibilityLabel={t('{0} - ảnh phóng to {1}', display.title, index + 1)}
                    />
                  </View>
                ))}
              </ScrollView>

              {images.length > 1 ? (
                <>
                  <Pressable
                    testID="lightbox-prev"
                    accessibilityRole="button"
                    accessibilityLabel={t('Ảnh trước trong trình xem lớn')}
                    hitSlop={8}
                    onPress={() => goToPhoto(activePhotoIndex - 1)}
                    style={({ pressed }) => [
                      styles.galleryNavBtn,
                      styles.galleryNavPrev,
                      pressed && styles.pressedControl,
                    ]}
                  >
                    <Icon name="chevron-left" size={22} color={semantic.color.textInverse} />
                  </Pressable>
                  <Pressable
                    testID="lightbox-next"
                    accessibilityRole="button"
                    accessibilityLabel={t('Ảnh tiếp theo trong trình xem lớn')}
                    hitSlop={8}
                    onPress={() => goToPhoto(activePhotoIndex + 1)}
                    style={({ pressed }) => [
                      styles.galleryNavBtn,
                      styles.galleryNavNext,
                      pressed && styles.pressedControl,
                    ]}
                  >
                    <Icon name="chevron-right" size={22} color={semantic.color.textInverse} />
                  </Pressable>
                </>
              ) : null}
            </View>

            <View style={[styles.lightboxFooter, { paddingBottom: stickyBottomPad }]}>
              {images.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.lightboxThumbStrip}
                >
                  {images.map((uri, index) => {
                    const active = index === activePhotoIndex;
                    return (
                      <Pressable
                        key={`lb-thumb-${uri}-${index}`}
                        testID={`lightbox-thumb-${index}`}
                        accessibilityRole="button"
                        accessibilityLabel={t('Xem ảnh {0}', index + 1)}
                        onPress={() => goToPhoto(index)}
                        style={[
                          styles.lightboxThumbWrap,
                          active && styles.lightboxThumbWrapActive,
                        ]}
                      >
                        <MediaImage uri={uri} authToken={mediaAuthToken} style={styles.lightboxThumbImg} resizeMode="cover" />
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
              <Text style={styles.lightboxTitle} numberOfLines={2}>
                {display.title}
              </Text>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Seller Reputation Explanation BottomSheet */}
      <BottomSheet
        visible={reputationSheetOpen}
        onClose={() => setReputationSheetOpen(false)}
        title={t('Điểm uy tín người bán')}
        subtitle={display.seller.displayName}
        testID="reputation-info-sheet"
        footerSlot={
          <View style={styles.reputationSheetFooter}>
            <Pressable
              testID="reputation-sheet-close-btn"
              accessibilityRole="button"
              accessibilityLabel={t('Đã hiểu')}
              onPress={() => setReputationSheetOpen(false)}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.reputationSheetCloseBtn,
                pressed && styles.secondaryBtnPressed,
              ]}
            >
              <Text style={styles.secondaryBtnText}>{t('Đã hiểu')}</Text>
            </Pressable>
            {display.seller.id ? (
              <Pressable
                testID="open-seller-reviews-from-sheet"
                accessibilityRole="button"
                accessibilityLabel={t('Xem đánh giá công khai')}
                onPress={() => {
                  setReputationSheetOpen(false);
                  navigation.navigate('SellerReviews', {
                    sellerId: display.seller.id,
                    sellerName: display.seller.displayName,
                    reputationScore: display.seller.reputationScore,
                    isOwnProfile: isOwner,
                  });
                }}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  styles.reputationSheetReviewsBtn,
                  pressed && styles.primaryBtnPressed,
                ]}
              >
                <Icon name="star" size={15} color={component.button.primaryFg} />
                <Text style={styles.primaryBtnText}>{t('Xem đánh giá (')}{display.seller.reviewCount})</Text>
              </Pressable>
            ) : null}
          </View>
        }
      >
        <View style={styles.reputationSheetBody}>
          <View style={styles.reputationOverviewRow}>
            <View style={styles.reputationShield}>
              <Icon name="shield" size={20} color={semantic.color.accent} />
            </View>
            <View style={styles.reputationOverviewText}>
              <Text style={styles.reputationOverviewScore}>{reputationSummary.scoreText}</Text>
              <StatusIndicator
                variant="dot"
                tone={isHighTrustSeller ? 'success' : 'neutral'}
                label={reputationSummary.tierLabel}
                style={styles.statusSelfStart}
              />
            </View>
          </View>

          <HairlineDivider />

          <Text style={styles.bodyText}>
            {t('Tài khoản kích hoạt bắt đầu với 100 điểm uy tín. Giao dịch đúng hẹn giúp tăng điểm uy tín và mở rộng hạn mức đăng tin.')}
          </Text>

          <View style={styles.reputationTipsList}>
            <View style={styles.reputationTipRow}>
              <Icon name="check-circle" size={16} color={semantic.color.success} />
              <Text style={styles.reputationTipText}>
                {t('Đạt từ 120 điểm uy tín trở lên được xếp mức Tin cậy cao và đăng tối đa 10 tin công khai.')}
              </Text>
            </View>
            <View style={styles.reputationTipRow}>
              <Icon name="award" size={16} color={semantic.color.textSecondary} />
              <Text style={styles.reputationTipText}>
                {t('Đánh giá được tổng hợp từ nhận xét của người mua sau các giao dịch hoàn tất.')}
              </Text>
            </View>
          </View>

          {!isOwner && display.seller.id ? (
            <>
              <HairlineDivider />
              <Pressable
                testID="report-seller-button"
                disabled={reportDisabled}
                onPress={handleReportSellerPress}
                accessibilityRole="button"
                accessibilityLabel={t('Báo cáo người dùng này')}
                accessibilityState={{ disabled: reportDisabled }}
                style={({ pressed }) => [
                  styles.reportLink,
                  reportDisabled && styles.disabledControl,
                  pressed && !reportDisabled && styles.pressedControl,
                ]}
              >
                <Icon name="flag" size={14} color={semantic.color.danger} />
                <Text style={[styles.reportLinkText, { color: semantic.color.danger }]}>
                  {t('Báo cáo người dùng này')}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      </BottomSheet>

      {/* Contextual More Options ActionSheet */}
      <ActionSheet
        visible={moreSheetOpen}
        onClose={() => setMoreSheetOpen(false)}
        title={t('Tùy chọn tin đăng')}
        options={actionSheetOptions}
        testID="listing-action-sheet"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
  },
  statusSelfStart: {
    alignSelf: 'flex-start',
  },
  centerPage: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
    justifyContent: 'center',
    alignItems: 'center',
    padding: semantic.spacing.section,
  },
  loadingText: {
    ...semantic.type.caption,
    marginTop: primitive.space[3],
  },
  errorContainer: {
    width: '100%',
    maxWidth: 420,
    gap: primitive.space[4],
  },
  errorBackBtn: {
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: component.button.paddingX,
  },
  errorBackText: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.base,
  },
  scrollView: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  scrollContent: {
    paddingBottom: primitive.space[6],
  },
  sectionGap: {
    height: primitive.space[2],
    backgroundColor: semantic.color.bgCanvas,
  },
  topNoticesWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    gap: primitive.space[2.5],
    backgroundColor: semantic.color.bgSurface,
  },
  galleryRoot: {
    backgroundColor: semantic.color.bgSurface,
  },
  galleryStage: {
    position: 'relative',
    width: '100%',
    height: PHOTO_HEIGHT,
    backgroundColor: semantic.color.bgTrack,
  },
  singlePhoto: {
    width: '100%',
    height: PHOTO_HEIGHT,
  },
  noPhotoStage: {
    position: 'relative',
    width: '100%',
    height: 200,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingHorizontal: semantic.spacing.pageX,
  },
  galleryMoreBtn: {
    position: 'absolute',
    top: primitive.space[3],
    right: primitive.space[3],
    width: 36,
    height: 36,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomPill: {
    position: 'absolute',
    left: primitive.space[3],
    bottom: primitive.space[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: semantic.color.overlayDark,
    borderRadius: primitive.radius.full,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
  },
  counterBadge: {
    position: 'absolute',
    right: primitive.space[3],
    bottom: primitive.space[3],
    backgroundColor: semantic.color.overlayDark,
    borderRadius: primitive.radius.full,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
  },
  counterText: {
    color: semantic.color.textInverse,
    fontSize: primitive.fontSize.xs,
    lineHeight: primitive.lineHeight.xs,
    fontWeight: primitive.fontWeight.semibold,
    fontVariant: semantic.type.price.fontVariant,
  },
  galleryNavBtn: {
    position: 'absolute',
    top: '50%',
    marginTop: -18,
    width: 36,
    height: 36,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryNavPrev: {
    left: primitive.space[3],
  },
  galleryNavNext: {
    right: primitive.space[3],
  },
  thumbStripContainer: {
    backgroundColor: semantic.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
  },
  thumbStrip: {
    flexDirection: 'row',
    gap: primitive.space[2],
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[2.5],
  },
  thumbWrap: {
    width: 52,
    height: 52,
    borderRadius: primitive.radius.sm,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  thumbWrapActive: {
    borderColor: semantic.color.accent,
  },
  thumbWrapInactive: {
    borderColor: semantic.color.borderHairline,
    opacity: 0.72,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  sellerStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[4],
    gap: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
  },
  rowPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.heroEspresso,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: semantic.color.textInverse,
    fontSize: primitive.fontSize.md,
    fontWeight: primitive.fontWeight.bold,
  },
  sellerIdentity: {
    flex: 1,
    gap: 3,
  },
  sellerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  sellerName: {
    fontSize: primitive.fontSize.base,
    lineHeight: 20,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
    flexShrink: 1,
  },
  verifiedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.freeBg,
  },
  verifiedTagText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.freeFg,
  },
  sellerZone: {
    ...semantic.type.caption,
  },
  sellerMetrics: {
    alignItems: 'flex-end',
    gap: 3,
  },
  reputationText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
  },
  ratingText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  section: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[4],
    gap: primitive.space[2.5],
    backgroundColor: semantic.color.bgSurface,
  },
  breadcrumbRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  breadcrumbText: {
    ...semantic.type.caption,
  },
  breadcrumbDot: {
    ...semantic.type.caption,
  },
  title: {
    ...semantic.type.screenTitle,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  price: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: semantic.type.price.fontVariant,
    color: semantic.color.accent,
  },
  priceFree: {
    color: semantic.color.freeFg,
  },
  quickSpecGrid: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.bgSubtle,
    overflow: 'hidden',
    marginTop: primitive.space[1],
  },
  quickSpecCell: {
    flex: 1,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[2],
    gap: 2,
  },
  quickSpecLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textSecondary,
  },
  quickSpecValue: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  statusBannerSpacing: {
    marginTop: primitive.space[1],
  },
  agreedDealCard: {
    marginTop: primitive.space[1],
    padding: primitive.space[3],
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.successSoft,
    borderWidth: 1,
    borderColor: semantic.color.success,
    gap: primitive.space[1.5],
  },
  agreedDealHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  agreedDealTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  agreedDealTitle: {
    ...semantic.type.label,
    color: semantic.color.success,
  },
  agreedDealSavingsPill: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
  },
  agreedDealSavingsText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.success,
    fontVariant: ['tabular-nums'],
  },
  agreedDealPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: primitive.space[2],
  },
  agreedDealPrice: {
    fontSize: primitive.fontSize.xl,
    lineHeight: primitive.lineHeight.xl,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.success,
    fontVariant: ['tabular-nums'],
  },
  agreedDealListedPrice: {
    ...semantic.type.caption,
    textDecorationLine: 'line-through',
    fontVariant: ['tabular-nums'],
  },
  agreedDealFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  agreedDealCaption: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    flex: 1,
    lineHeight: 17,
  },
  agreedDealChatLink: {
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.success,
  },
  agreedDealChatLinkText: {
    ...semantic.type.micro,
    color: semantic.color.success,
    fontWeight: primitive.fontWeight.semibold,
  },
  detailBlock: {
    gap: primitive.space[1],
  },
  detailLabel: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
  },
  bodyText: {
    ...semantic.type.body,
  },
  captionText: {
    ...semantic.type.caption,
  },
  textbookSection: {
    marginTop: primitive.space[1],
    gap: primitive.space[2.5],
  },
  textbookHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingTop: primitive.space[1],
  },
  textbookTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.base,
  },
  textbookTable: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  textbookRow: {
    paddingVertical: primitive.space[2.5],
  },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[2],
  },
  itemsList: {
    marginTop: primitive.space[1],
  },
  componentItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
    paddingVertical: primitive.space[2.5],
  },
  componentThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: semantic.color.bgSubtle,
  },
  componentThumbPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  componentItemBody: {
    flex: 1,
    gap: 2,
  },
  componentItemName: {
    ...semantic.type.cardTitle,
  },
  componentItemCondition: {
    ...semantic.type.caption,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[3],
  },
  locationIconBadge: {
    width: 36,
    height: 36,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationBody: {
    flex: 1,
    gap: primitive.space[1],
  },
  locationPrimary: {
    ...semantic.type.cardTitle,
  },
  handoffTipRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2],
    backgroundColor: semantic.color.freeBg,
    borderRadius: primitive.radius.md,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
  },
  handoffTipText: {
    flex: 1,
    ...semantic.type.micro,
    color: semantic.color.freeFg,
    lineHeight: 17,
  },
  helperNote: {
    ...semantic.type.caption,
    marginTop: primitive.space[1],
  },
  reportRow: {
    alignItems: 'flex-start',
    paddingTop: primitive.space[1],
  },
  reportLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    minHeight: 36,
    paddingVertical: primitive.space[1],
  },
  reportLinkText: {
    ...semantic.type.caption,
    fontWeight: primitive.fontWeight.medium,
  },
  stickyBar: {
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
  },
  stickyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  iconActionBtn: {
    minWidth: 64,
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.bgSubtle,
    paddingHorizontal: primitive.space[2.5],
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  iconActionText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  secondaryBtn: {
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: component.button.secondaryBg,
    borderWidth: 1,
    borderColor: component.button.secondaryBorder,
    paddingHorizontal: primitive.space[3],
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  secondaryBtnText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.secondaryFg,
  },
  primaryBtn: {
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: component.button.primaryBg,
    paddingHorizontal: component.button.paddingX,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnPressed: {
    backgroundColor: component.button.primaryPressedBg,
  },
  primaryBtnText: {
    fontSize: primitive.fontSize.base,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.primaryFg,
  },
  ownerManageBtn: {
    flex: 1,
    paddingHorizontal: primitive.space[2.5],
  },
  withdrawBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.dangerSoft,
    paddingHorizontal: primitive.space[2.5],
  },
  withdrawBtnText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.danger,
  },
  ownerEditBtn: {
    flex: 1.1,
    paddingHorizontal: primitive.space[3],
  },
  offerBtn: {
    paddingHorizontal: primitive.space[3],
  },
  reserveBtn: {
    flex: 1,
  },
  breadcrumbLink: {
    ...semantic.type.caption,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.medium,
  },
  courseShortcutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: primitive.space[2],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  courseShortcutText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.accent,
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: semantic.color.lightboxBg,
    justifyContent: 'space-between',
  },
  lightboxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[3],
  },
  lightboxCounter: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
    fontVariant: ['tabular-nums'],
  },
  lightboxCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  lightboxScrollContent: {
    alignItems: 'center',
  },
  lightboxSlide: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxFooter: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[2],
    gap: primitive.space[2.5],
  },
  lightboxThumbStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
  },
  lightboxThumbWrap: {
    width: 48,
    height: 48,
    borderRadius: primitive.radius.sm,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'transparent',
    opacity: 0.55,
  },
  lightboxThumbWrapActive: {
    borderColor: semantic.color.textInverse,
    opacity: 1,
  },
  lightboxThumbImg: {
    width: '100%',
    height: '100%',
  },
  lightboxTitle: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 20,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textInverseMuted,
    textAlign: 'center',
  },
  disabledControl: {
    opacity: primitive.opacity.disabled,
  },
  pressedControl: {
    opacity: primitive.opacity.pressed,
  },
  reputationSheetBody: {
    gap: primitive.space[3],
  },
  reputationOverviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  reputationShield: {
    width: 44,
    height: 44,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reputationOverviewText: {
    flex: 1,
    gap: primitive.space[1],
  },
  reputationOverviewScore: {
    ...semantic.type.sectionTitle,
  },
  reputationTipsList: {
    gap: primitive.space[2.5],
    paddingTop: primitive.space[1],
  },
  reputationTipRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2.5],
  },
  reputationTipText: {
    ...semantic.type.caption,
    flex: 1,
    lineHeight: 19,
  },
  reputationSheetFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  reputationSheetCloseBtn: {
    paddingHorizontal: primitive.space[4],
  },
  reputationSheetReviewsBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: primitive.space[1.5],
  },
});
