import { translate, useTranslation } from '../i18n';
import { Fragment, useCallback, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import type { Nav } from '../navigation';
import { api, resolveMediaUrl, RestrictedAccountError } from '../api/client';
import { resolveUserRestriction, useSession, type User } from '../auth/session';
import { profileApi, statusLabel, type Profile, type ProfileUpdate } from '../profile/api';
import { pickAvatarFromLibrary, takeAvatarPhoto } from '../media/imagePicker';
import { usePreferences } from '../preferences/store';
import { useSellerListings } from '../listings/sellerStore';
import { useTransactions } from '../transactions/store';
import { formatReputationSummary, formatShortDate } from '../listings/types';
import { useOrders } from '../orders/store';
import { useNotificationsHub } from '../notifications/store';
import { useReviews } from '../reviews/store';
import { selectReviewComplaintUserId } from '../reviews/types';
import { StarRatingRow } from '../components/reviews';
import { Action, Field, Notice } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import {
  ActionSheet,
  BottomNavBar,
  BottomSheet,
  HairlineDivider,
  Icon,
  InlineBanner,
  NotificationBadge,
  SectionHeading,
  SegmentedControl,
  StatusIndicator,
  UserAvatar,
  type ActionSheetOption,
  type BottomNavTab,
} from '../components/ui';
import { maskEmail, maskPhone, maskStudentId } from '../utils/privacyMask';
import { primitive, semantic } from '../theme';

type Draft = { [K in keyof Required<ProfileUpdate>]: string };

const emptyDraft: Draft = {
  name: '',
  studentId: '',
  phone: '',
  school: '',
  campus: '',
  major: '',
  cohort: '',
  studyStatus: '',
};

const toDraft = (p: Profile): Draft => ({
  name: p.name ?? '',
  studentId: p.studentId ?? '',
  phone: p.phone ?? '',
  school: p.school ?? '',
  campus: p.campus ?? '',
  major: p.major ?? '',
  cohort: p.cohort ?? '',
  studyStatus: p.studyStatus ?? '',
});

const STUDY_OPTIONS: { value: 'DANG_HOC' | 'DA_TOT_NGHIEP'; label: string }[] = [
  { value: 'DANG_HOC', get label() { return translate('Đang học'); } },
  { value: 'DA_TOT_NGHIEP', get label() { return translate('Đã tốt nghiệp'); } },
];

const studyLabel = (value: string | null) =>
  value === 'DA_TOT_NGHIEP' ? translate('Đã tốt nghiệp') : translate('Đang học');

const MAX_CARD_BYTES = 5 * 1024 * 1024;

const isProfileLocked = (p: Profile) =>
  p.accountStatus === 'BI_KHOA' || p.accountStatus === 'VO_HIEU_HOA';

function sanitizeProfileError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('API ')) {
    return translate('Không thể kết nối máy chủ. Vui lòng thử lại.');
  }
  return trimmed;
}

export default function ProfileScreen() {
  const t = useTranslation();
  const nav = useNavigation<Nav>();
  const insets = useContext(SafeAreaInsetsContext);
  const token = useSession((s) => s.token);
  const sessionUser = useSession((s) => s.user);
  const reviewComplaintUserId = useSession(selectReviewComplaintUserId);
  const sessionRestriction = useSession((s) => s.restriction);
  const restrictionDismissed = useSession((s) => s.restrictionDismissed);
  const quota = useSellerListings((s) => s.quota);
  const loadQuota = useSellerListings((s) => s.loadQuota);
  const pendingTxCount = useTransactions((s) => s.pendingActionCount);
  const loadPendingTxCount = useTransactions((s) => s.loadPendingActionCount);
  const unreadOrderNotifications = useOrders((s) => s.unreadCount);
  const badgeSummary = useNotificationsHub((s) => s.summary);
  const myReceivedReviews = useReviews((s) => s.myReceivedReviews);
  const maskSensitiveInfo = usePreferences((s) => s.maskSensitiveInfo);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [cardUri, setCardUri] = useState<string | null>(null);
  const [pick, setPick] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState(false);
  const [revealPii, setRevealPii] = useState(!maskSensitiveInfo);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarSheetOpen, setAvatarSheetOpen] = useState(false);
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [cardLightboxOpen, setCardLightboxOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [logoutSheetOpen, setLogoutSheetOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  const isLocked = Boolean(
    (profile && isProfileLocked(profile)) ||
    sessionUser?.accountStatus === 'BI_KHOA' ||
    sessionUser?.accountStatus === 'VO_HIEU_HOA',
  );
  const hasRestriction = Boolean(
    sessionRestriction ?? (restrictionDismissed ? null : resolveUserRestriction(sessionUser)),
  );
  const isActiveMember = Boolean(token && sessionUser?.roles.includes('MEMBER') && !isLocked);
  const canOpenRestrictedReviews = isLocked && Boolean(reviewComplaintUserId);

  const load = useCallback(async (isPullRefresh = false) => {
    if (isPullRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      const fresh = await profileApi.me();
      setProfile(fresh);
      setDraft(toDraft(fresh));
      setCardUri(fresh.hasStudentCard ? await profileApi.cardUri(fresh.id) : null);
      const sessionFresh = await api<User>('/auth/me');
      useSession.setState({
        user: sessionFresh,
        restriction: resolveUserRestriction(sessionFresh),
        restrictionDismissed: false,
      });
    } catch (e) {
      setError(sanitizeProfileError(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const syncQuota = useCallback(() => {
    if (!isActiveMember) return;
    void loadQuota().catch(() => { });
    void loadPendingTxCount().catch(() => { });
    if (
      sessionUser?.accountStatus === 'HOAT_DONG' &&
      sessionUser.emailVerified &&
      sessionUser.profileApproved
    ) {
      void useOrders.getState().loadNotifications().catch(() => { });
      void useNotificationsHub.getState().refreshSummary().catch(() => { });
      if (sessionUser.id) {
        void useReviews.getState().loadMyReceivedReviews(sessionUser.id).catch(() => { });
      }
    }
  }, [
    isActiveMember,
    loadQuota,
    loadPendingTxCount,
    sessionUser?.accountStatus,
    sessionUser?.emailVerified,
    sessionUser?.id,
    sessionUser?.profileApproved,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    syncQuota();
  }, [syncQuota]);

  useEffect(() => {
    setRevealPii(!maskSensitiveInfo);
  }, [maskSensitiveInfo]);

  useEffect(() => {
    if (typeof nav?.addListener !== 'function') return;
    return nav.addListener('focus', syncQuota);
  }, [nav, syncQuota]);

  const scheduleAfterSheetClose = useCallback((fn: () => void) => {
    const delay = Platform.OS === 'web' || process.env.NODE_ENV === 'test' ? 0 : 320;
    if (delay === 0) {
      fn();
      return;
    }
    setTimeout(fn, delay);
  }, []);

  async function handleAvatarPick(source: 'library' | 'camera') {
    if (isLocked || avatarBusy) return;
    setError('');
    setMessage('');
    try {
      const chosen = source === 'camera' ? await takeAvatarPhoto() : await pickAvatarFromLibrary();
      if (!chosen) return;
      setAvatarBusy(true);
      const ext = chosen.mimeType === 'image/png' ? 'png' : chosen.mimeType === 'image/webp' ? 'webp' : 'jpg';
      const uploaded = await profileApi.uploadAvatar({
        uri: chosen.asset.uri,
        name: chosen.asset.fileName ?? `avatar.${ext}`,
        type: chosen.mimeType,
      });
      const nextAvatarUrl = uploaded.avatarUrl;
      setProfile((prev) => (prev ? { ...prev, avatarUrl: nextAvatarUrl } : prev));
      const curUser = useSession.getState().user;
      if (curUser) {
        useSession.setState({ user: { ...curUser, avatarUrl: nextAvatarUrl } });
      }
      setMessage(t('Đã cập nhật ảnh đại diện.'));
    } catch (e) {
      setError(sanitizeProfileError(e));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleRemoveAvatar() {
    if (isLocked || avatarBusy) return;
    setAvatarBusy(true);
    setError('');
    setMessage('');
    try {
      await profileApi.deleteAvatar();
      setProfile((prev) => (prev ? { ...prev, avatarUrl: null } : prev));
      const curUser = useSession.getState().user;
      if (curUser) {
        useSession.setState({ user: { ...curUser, avatarUrl: null } });
      }
      setMessage(t('Đã gỡ ảnh đại diện.'));
    } catch (e) {
      setError(sanitizeProfileError(e));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function chooseCard() {
    setError('');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > MAX_CARD_BYTES) {
      setError(t('Ảnh thẻ tối đa 5MB.'));
      return;
    }
    const type = asset.mimeType ?? 'image/jpeg';
    if (type !== 'image/jpeg' && type !== 'image/png') {
      setError(t('Ảnh thẻ chỉ nhận JPEG hoặc PNG.'));
      return;
    }
    setPick({ uri: asset.uri, name: asset.fileName ?? 'the-sinh-vien.jpg', type });
    setCardUri(asset.uri);
  }

  async function save() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (!draft.name.trim() || !draft.studentId.trim()) {
        throw new Error(t('Nhập họ tên và MSSV.'));
      }
      if (draft.phone.trim() && !/^\+?[0-9][0-9 -]{7,19}$/.test(draft.phone.trim())) {
        throw new Error(t('Số điện thoại không hợp lệ.'));
      }
      const body = Object.fromEntries(
        Object.entries(draft).map(([key, value]) => [key, value.trim()]),
      ) as ProfileUpdate;
      const updated = await profileApi.update(body);
      setProfile(updated);
      setDraft(toDraft(updated));
      if (pick) {
        await profileApi.uploadCard(pick);
        setPick(null);
      }
      const fresh = pick ? await profileApi.me() : updated;
      setProfile(fresh);
      setDraft(toDraft(fresh));
      setCardUri(fresh.hasStudentCard ? await profileApi.cardUri(fresh.id) : null);
      const sessionFresh = await api<User>('/auth/me');
      useSession.setState({
        user: sessionFresh,
        restriction: resolveUserRestriction(sessionFresh),
      });
      setEditing(false);
      setMessage(
        fresh.profileStatus === 'CHO_DUYET'
          ? t('Đã lưu. Thông tin định danh đang chờ kiểm duyệt.')
          : t('Đã lưu hồ sơ.'),
      );
    } catch (e) {
      if (typeof RestrictedAccountError === 'function' && e instanceof RestrictedAccountError) {
        if (!useSession.getState().restriction) {
          useSession.setState({ restriction: e.restriction, restrictionDismissed: false });
        }
        return;
      }
      setError(sanitizeProfileError(e));
    } finally {
      setBusy(false);
    }
  }

  function cancelEdit() {
    setDraft(profile ? toDraft(profile) : emptyDraft);
    setPick(null);
    setEditing(false);
    setError('');
  }

  const handleBottomNav = (target: BottomNavTab) => {
    if (target === 'Profile') return;
    if (target === 'CreateListing') {
      nav.navigate('CreateListing');
      return;
    }
    nav.navigate(target);
  };

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError('');
    try {
      await useSession.getState().logout();
      setLogoutSheetOpen(false);
      if (typeof nav.reset === 'function') {
        nav.reset({ index: 0, routes: [{ name: 'Listings' }] });
      } else {
        nav.replace('Listings');
      }
    } catch (e) {
      setLogoutError(sanitizeProfileError(e));
    } finally {
      setLoggingOut(false);
    }
  }

  const displayName = profile?.name || sessionUser?.name || t('Thành viên');
  const displayEmail = sessionUser?.email ?? profile?.email ?? '';
  const displayStudentId = profile?.studentId || sessionUser?.studentId || '';
  const activeAvatarUri = profile?.avatarUrl ?? sessionUser?.avatarUrl ?? null;
  const resolvedAvatarUri = activeAvatarUri ? resolveMediaUrl(activeAvatarUri) : '';

  const reputationScore = quota && quota.limit > 0 ? quota.reputationScore : profile?.reputation;
  const reputationSummary =
    typeof reputationScore === 'number' ? formatReputationSummary(reputationScore) : null;

  const status = profile ? statusLabel(profile) : null;
  const statusTone =
    status?.tone === 'ok' ? 'success' : status?.tone === 'danger' ? 'danger' : 'warning';

  const academicSummary = [
    profile?.school,
    profile?.campus,
    profile?.major,
    profile?.cohort,
    profile ? studyLabel(profile.studyStatus) : null,
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(' · ');

  const avatarOptions: ActionSheetOption[] = [
    {
      key: 'library',
      testID: 'avatar-option-library',
      label: t('Chọn ảnh từ thư viện'),
      icon: 'image',
      disabled: isLocked || avatarBusy,
      onPress: () => scheduleAfterSheetClose(() => void handleAvatarPick('library')),
    },
    {
      key: 'camera',
      testID: 'avatar-option-camera',
      label: t('Chụp ảnh mới'),
      icon: 'camera',
      disabled: isLocked || avatarBusy,
      onPress: () => scheduleAfterSheetClose(() => void handleAvatarPick('camera')),
    },
    ...(resolvedAvatarUri
      ? [
          {
            key: 'view',
            testID: 'avatar-option-view',
            label: t('Xem ảnh đại diện'),
            icon: 'maximize-2' as const,
            onPress: () => scheduleAfterSheetClose(() => setAvatarLightboxOpen(true)),
          },
          {
            key: 'remove',
            testID: 'avatar-option-remove',
            label: t('Gỡ ảnh đại diện'),
            icon: 'trash-2' as const,
            destructive: true,
            disabled: isLocked || avatarBusy,
            onPress: () => void handleRemoveAvatar(),
          },
        ]
      : []),
  ];

  const ratingLabel =
    myReceivedReviews &&
    myReceivedReviews.sellerId === profile?.id &&
    myReceivedReviews.reviewCount > 0 &&
    myReceivedReviews.averageRating !== null
      ? `${myReceivedReviews.averageRating.toFixed(1)} ★`
      : '—';
  const ratingSubLabel =
    myReceivedReviews && myReceivedReviews.sellerId === profile?.id
      ? t('{0} đánh giá', myReceivedReviews.reviewCount)
      : t('Chưa có đánh giá');

  return (
    <View style={styles.screen}>
      {/* Expressive Branded Terracotta Identity Hero */}
      <View style={[styles.heroHeader, { paddingTop: (insets?.top ?? 0) + primitive.space[3] }]}>
        {/* Subtle decorative background orbs using inverse translucent tokens */}
        <View style={styles.heroOrbTop} pointerEvents="none" />
        <View style={styles.heroOrbBottom} pointerEvents="none" />

        <View style={styles.heroTopBar}>
          <Text accessibilityRole="header" style={styles.heroTitle} numberOfLines={1}>
            {t('Hồ sơ của bạn')}
          </Text>
          <View style={styles.heroActions}>
            <Pressable
              testID="profile-header-notifications"
              accessibilityRole="button"
              accessibilityLabel={t('Thông báo')}
              hitSlop={6}
              disabled={!isActiveMember}
              onPress={() => nav.navigate('Notifications')}
              style={({ pressed }) => [
                styles.heroIconBtn,
                !isActiveMember && styles.heroIconBtnMuted,
                pressed && isActiveMember && styles.tilePressed,
              ]}
            >
              <Icon name="bell" size={18} color={semantic.color.textInverse} />
              {isActiveMember && (badgeSummary.unreadNotifications || unreadOrderNotifications) > 0 ? (
                <NotificationBadge
                  count={badgeSummary.unreadNotifications || unreadOrderNotifications}
                  size="sm"
                  testID="profile-header-notifications-badge"
                  style={styles.heroBadgeOverlay}
                />
              ) : null}
            </Pressable>

            <Pressable
              testID="profile-header-cart"
              accessibilityRole="button"
              accessibilityLabel={t('Giỏ giữ chỗ và đơn mua')}
              hitSlop={6}
              disabled={!isActiveMember}
              onPress={() => nav.navigate('Orders', { initialRole: 'BUYER' })}
              style={({ pressed }) => [
                styles.heroIconBtn,
                !isActiveMember && styles.heroIconBtnMuted,
                pressed && isActiveMember && styles.tilePressed,
              ]}
            >
              <Icon name="shopping-cart" size={18} color={semantic.color.textInverse} />
              {isActiveMember &&
              badgeSummary.pendingOrdersCount + badgeSummary.pendingTransactionsCount > 0 ? (
                <NotificationBadge
                  count={badgeSummary.pendingOrdersCount + badgeSummary.pendingTransactionsCount}
                  size="sm"
                  testID="profile-header-cart-badge"
                  style={styles.heroBadgeOverlay}
                />
              ) : null}
            </Pressable>

            <Pressable
              testID="profile-header-chat"
              accessibilityRole="button"
              accessibilityLabel={t('Mở hộp thư chat')}
              hitSlop={6}
              disabled={!isActiveMember}
              onPress={() => nav.navigate('Conversations')}
              style={({ pressed }) => [
                styles.heroIconBtn,
                !isActiveMember && styles.heroIconBtnMuted,
                pressed && isActiveMember && styles.tilePressed,
              ]}
            >
              <Icon name="message-circle" size={18} color={semantic.color.textInverse} />
              {isActiveMember && badgeSummary.unreadMessages > 0 ? (
                <NotificationBadge
                  count={badgeSummary.unreadMessages}
                  size="sm"
                  testID="profile-header-chat-badge"
                  style={styles.heroBadgeOverlay}
                />
              ) : null}
            </Pressable>

            <Pressable
              testID="profile-header-settings"
              accessibilityRole="button"
              accessibilityLabel={t('Mở cài đặt')}
              hitSlop={6}
              onPress={() => nav.navigate('Settings')}
              style={({ pressed }) => [styles.heroIconBtn, pressed && styles.tilePressed]}
            >
              <Icon name="settings" size={18} color={semantic.color.textInverse} />
            </Pressable>
          </View>
        </View>

        <View style={styles.identityRow}>
          <UserAvatar
            testID="profile-avatar-btn"
            accessibilityLabel={isLocked ? t('Ảnh đại diện') : t('Thay đổi ảnh đại diện')}
            size={68}
            tone="inverse"
            ring
            editable={!isLocked}
            busy={avatarBusy}
            uri={activeAvatarUri}
            name={displayName}
            email={displayEmail}
            onPress={() => {
              if (!isLocked) {
                setAvatarSheetOpen(true);
              } else if (resolvedAvatarUri) {
                setAvatarLightboxOpen(true);
              }
            }}
          />

          <View style={styles.identityMeta}>
            <Text style={styles.displayName} numberOfLines={1}>
              {displayName}
            </Text>

            <View style={styles.heroBadgeRow}>
              {isLocked ? (
                <View style={styles.heroPillWarn}>
                  <Icon name="lock" size={11} color={semantic.color.textInverse} />
                  <Text style={styles.heroPillText}>{t('Tài khoản bị khóa')}</Text>
                </View>
              ) : status ? (
                <View style={styles.heroPill}>
                  <Icon
                    name={status.tone === 'ok' ? 'check-circle' : status.tone === 'danger' ? 'alert-circle' : 'clock'}
                    size={11}
                    color={semantic.color.textInverse}
                  />
                  <Text style={styles.heroPillText}>{status.text}</Text>
                </View>
              ) : null}
            </View>

            {displayEmail ? (
              <Text style={styles.emailText} numberOfLines={1}>
                {maskSensitiveInfo && !revealPii ? maskEmail(displayEmail) : displayEmail}
              </Text>
            ) : null}
          </View>

          <Pressable
            testID="profile-header-logout"
            accessibilityRole="button"
            accessibilityLabel={t('Đăng xuất')}
            hitSlop={6}
            disabled={busy || loggingOut}
            onPress={() => {
              setLogoutError('');
              setLogoutSheetOpen(true);
            }}
            style={({ pressed }) => [styles.heroLogoutPill, pressed && styles.tilePressed]}
          >
            <Icon name="log-out" size={14} color={semantic.color.textInverse} />
            <Text style={styles.heroLogoutText}>{t('Đăng xuất')}</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        testID="profile-scroll"
        ref={scrollViewRef}
        style={styles.bodyWrap}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={semantic.color.accent}
            colors={[semantic.color.accent]}
          />
        }
      >
        {loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="small" color={semantic.color.accent} />
            <Text style={styles.centerStateText}>{t('Đang tải hồ sơ…')}</Text>
          </View>
        ) : !profile ? (
          <View style={styles.surfaceSection}>
            <RestrictedAccountNotice />
            <Notice message={error || t('Không tải được hồ sơ.')} error />
            <View style={styles.actionStack}>
              {canOpenRestrictedReviews ? (
                <Action
                  title={t('Đánh giá & Khiếu nại')}
                  variant="secondary"
                  testID="profile-locked-shortcut-reviews"
                  onPress={() => nav.navigate('MyReviews')}
                />
              ) : null}
              <Action title={t('Thử lại')} onPress={() => void load()} />
              <Action
                title={t('Về trang tin đăng')}
                variant="secondary"
                onPress={() => nav.navigate('Listings')}
              />
            </View>
          </View>
        ) : (
          <>
            {/* Floating Metric Dock (Shopee / Carousell inspired — rendered with half-terracotta backdrop inside ScrollView to prevent top clipping) */}
            <View style={styles.metricDockWrap}>
              <View style={styles.metricBackdropTop} pointerEvents="none" />
              {isActiveMember && reputationSummary ? (
                <View style={styles.metricDock}>
                  <View style={styles.metricCol}>
                    <View style={styles.metricValueRow}>
                      <Icon name="shield" size={14} color={semantic.color.accent} />
                      <Text style={styles.metricValue}>{reputationScore}</Text>
                    </View>
                    <Text style={styles.metricLabel} numberOfLines={1}>
                      {reputationSummary.tierLabel}
                    </Text>
                  </View>

                  <View style={styles.metricDivider} />

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('Mở Tin của tôi')}
                    onPress={() => nav.navigate('MyListings')}
                    style={({ pressed }) => [styles.metricCol, pressed && styles.tilePressed]}
                  >
                    <View style={styles.metricValueRow}>
                      <Icon name="tag" size={14} color={semantic.color.freeFg} />
                      <Text style={styles.metricValue}>
                        {quota && quota.limit > 0 ? `${quota.activeCount}/${quota.limit}` : '0'}
                      </Text>
                    </View>
                    <Text style={styles.metricLabel} numberOfLines={1}>
                      {t('Tin đang mở')}
                    </Text>
                  </Pressable>

                  <View style={styles.metricDivider} />

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('Xem Đánh giá nhận được')}
                    onPress={() =>
                      nav.navigate('SellerReviews', {
                        sellerId: profile.id,
                        sellerName: displayName,
                        reputationScore: typeof reputationScore === 'number' ? reputationScore : 100,
                        isOwnProfile: true,
                      })
                    }
                    style={({ pressed }) => [styles.metricCol, pressed && styles.tilePressed]}
                  >
                    <View style={styles.metricValueRow}>
                      <Icon name="star" size={14} color={semantic.color.ratingStar} />
                      <Text style={styles.metricValue}>{ratingLabel}</Text>
                    </View>
                    <Text style={styles.metricLabel} numberOfLines={1}>
                      {ratingSubLabel}
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.verificationStrip}>
                  <StatusIndicator
                    variant="dot"
                    tone={profile.emailVerified ? 'success' : 'warning'}
                    label={profile.emailVerified ? t('Email đã xác minh') : t('Chưa xác minh email')}
                  />
                  <StatusIndicator
                    variant="dot"
                    tone={profile.hasStudentCard ? 'success' : 'neutral'}
                    label={profile.hasStudentCard ? t('Đã tải ảnh thẻ SV') : t('Chưa tải ảnh thẻ SV')}
                  />
                </View>
              )}
            </View>

            {/* Feedback Banner after Avatar Upload / Save / Rejection */}
            {message || error ? (
              <View style={styles.feedbackWrap}>
                {error ? (
                  <InlineBanner tone="danger" message={error} />
                ) : (
                  <InlineBanner tone="success" message={message} />
                )}
              </View>
            ) : null}

            {/* Account Alerts (preserved acceptance copy) */}
            {hasRestriction ||
              status?.tone === 'danger' ||
              status?.tone === 'warn' ||
              (!isLocked && !profile.profileApproved) ||
              isLocked ||
              !profile.emailVerified ? (
              <View style={styles.noticeStack}>
                <RestrictedAccountNotice />
                {status?.tone === 'danger' ? (
                  <Notice
                    message={t('Lý do từ chối: {0}', status.note || t('Chưa có ghi chú cụ thể.'))}
                    error
                  />
                ) : null}
                {status?.tone === 'warn' && status.note ? <Notice message={status.note} /> : null}
                {!isLocked && !profile.profileApproved ? (
                  <Notice message={t('Bạn vẫn xem được mặt hàng và sửa hồ sơ. Cần được duyệt trước khi giao dịch.')} />
                ) : null}
                {isLocked ? (
                  <Notice
                    message={t('Tài khoản đang bị khóa nên không thể lưu thay đổi hồ sơ.')}
                    error
                  />
                ) : null}
                {!profile.emailVerified ? (
                  <Action
                    title={t('Xác minh email')}
                    variant="secondary"
                    icon="mail"
                    disabled={busy || isLocked}
                    onPress={() => nav.navigate('AuthFlow', { mode: 'verify' })}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Active Member Commerce Hub */}
            {isActiveMember ? (
              <View style={styles.sectionCard} testID="profile-commerce-hub">
                <SectionHeading title={t('Hoạt động trao đổi')} />

                <View style={styles.hubGrid}>
                  <Pressable
                    testID="profile-shortcut-transactions"
                    accessibilityRole="button"
                    accessibilityLabel={t('Mở Giao dịch của tôi')}
                    onPress={() => nav.navigate('Transactions')}
                    style={({ pressed }) => [styles.hubTile, styles.hubTileAccent, pressed && styles.tilePressed]}
                  >
                    <View style={styles.hubTileTop}>
                      <View style={styles.quickLinkIcon}>
                        <Icon name="shopping-bag" size={18} color={semantic.color.accent} />
                      </View>
                      {pendingTxCount > 0 ? (
                        <StatusIndicator
                          testID="profile-transactions-badge"
                          variant="urgent"
                          tone="accent"
                          label={String(pendingTxCount)}
                        />
                      ) : null}
                    </View>
                    <Text style={styles.hubTileTitle}>{t('Giao dịch của tôi')}</Text>
                    <Text style={styles.hubTileSub} numberOfLines={1}>{t('Bàn giao & xác nhận')}</Text>
                  </Pressable>

                  <Pressable
                    testID="profile-shortcut-orders"
                    accessibilityRole="button"
                    accessibilityLabel={t('Mở Giữ chỗ & lịch hẹn')}
                    onPress={() => nav.navigate('Orders')}
                    style={({ pressed }) => [styles.hubTile, pressed && styles.tilePressed]}
                  >
                    <View style={styles.hubTileTop}>
                      <View style={styles.quickLinkIcon}>
                        <Icon name="calendar" size={18} color={semantic.color.accent} />
                      </View>
                      {unreadOrderNotifications > 0 ? (
                        <View
                          testID="profile-orders-unread-badge"
                          style={styles.ordersUnreadPill}
                        >
                          <Text style={styles.ordersUnreadText}>
                            {unreadOrderNotifications > 99 ? '99+' : unreadOrderNotifications}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.hubTileTitle}>{t('Giữ chỗ & lịch hẹn')}</Text>
                    <Text style={styles.hubTileSub} numberOfLines={1}>{t('Duyệt & hẹn giao đồ')}</Text>
                  </Pressable>

                  <Pressable
                    testID="profile-shortcut-my-listings"
                    accessibilityRole="button"
                    accessibilityLabel={t('Mở Tin của tôi')}
                    onPress={() => nav.navigate('MyListings')}
                    style={({ pressed }) => [styles.hubTile, pressed && styles.tilePressed]}
                  >
                    <View style={styles.hubTileTop}>
                      <View style={styles.quickLinkIcon}>
                        <Icon name="layers" size={18} color={semantic.color.accent} />
                      </View>
                    </View>
                    <Text style={styles.hubTileTitle}>{t('Tin của tôi')}</Text>
                    <Text style={styles.hubTileSub} numberOfLines={1}>{t('Quản lý & gia hạn')}</Text>
                  </Pressable>

                  <Pressable
                    testID="profile-shortcut-inventory"
                    accessibilityRole="button"
                    accessibilityLabel={t('Mở Kho đồ cá nhân')}
                    onPress={() => nav.navigate('InventoryList')}
                    style={({ pressed }) => [styles.hubTile, pressed && styles.tilePressed]}
                  >
                    <View style={styles.hubTileTop}>
                      <View style={[styles.quickLinkIcon, styles.quickLinkIconEmerald]}>
                        <Icon name="package" size={18} color={semantic.color.freeFg} />
                      </View>
                    </View>
                    <Text style={styles.hubTileTitle}>{t('Kho đồ cá nhân')}</Text>
                    <Text style={styles.hubTileSub} numberOfLines={1}>{t('Tài sản muốn bán')}</Text>
                  </Pressable>
                </View>

                <Pressable
                  testID="profile-shortcut-reviews"
                  accessibilityRole="button"
                  accessibilityLabel={t('Xem Đánh giá nhận được')}
                  onPress={() =>
                    nav.navigate('SellerReviews', {
                      sellerId: profile.id,
                      sellerName: displayName,
                      reputationScore: typeof reputationScore === 'number' ? reputationScore : 100,
                      isOwnProfile: true,
                    })
                  }
                  style={({ pressed }) => [styles.quickLinkTileFull, pressed && styles.tilePressed]}
                >
                  <View style={[styles.quickLinkIcon, styles.quickLinkIconGold]}>
                    <Icon name="star" size={18} color={semantic.color.ratingStar} />
                  </View>
                  <View style={styles.quickLinkTextWrap}>
                    <Text style={styles.quickLinkTitle}>{t('Đánh giá nhận được')}</Text>
                    <Text style={styles.quickLinkSub} testID="profile-reviews-summary-sub">
                      {myReceivedReviews &&
                      myReceivedReviews.sellerId === profile.id &&
                      myReceivedReviews.reviewCount > 0 &&
                      myReceivedReviews.averageRating !== null
                        ? t('{0} · {1} đánh giá công khai', myReceivedReviews.averageRating.toFixed(1), myReceivedReviews.reviewCount)
                        : t('Xem các đánh giá công khai từ người mua')}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </Pressable>

                {myReceivedReviews &&
                myReceivedReviews.sellerId === profile.id &&
                myReceivedReviews.items.length > 0 ? (
                  <View style={styles.receivedReviewsPreview} testID="profile-received-reviews-preview">
                    {myReceivedReviews.items.map((rev, idx) => (
                      <View
                        key={rev.id}
                        style={[
                          styles.receivedReviewRow,
                          idx > 0 && styles.detailRowBorder,
                        ]}
                      >
                        <View style={styles.receivedReviewHeader}>
                          <Text style={styles.receivedReviewBuyer} numberOfLines={1}>
                            {rev.buyerDisplayName}
                          </Text>
                          <StarRatingRow
                            value={rev.rating}
                            readOnly
                            size="sm"
                            testIDPrefix={`profile-review-stars-${rev.id}`}
                          />
                        </View>
                        {rev.comment ? (
                          <Text style={styles.receivedReviewComment} numberOfLines={2}>
                            {rev.comment}
                          </Text>
                        ) : null}
                        {rev.publishedAt || rev.createdAt ? (
                          <Text style={styles.receivedReviewDate}>
                            {formatShortDate(rev.publishedAt ?? rev.createdAt)}
                          </Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Locked Account Read-only Transactions Entry */}
            {token && isLocked ? (
              <View style={styles.sectionCard}>
                <Pressable
                  testID="profile-locked-shortcut-transactions"
                  accessibilityRole="button"
                  accessibilityLabel={t('Mở Giao dịch của tôi (chỉ đọc)')}
                  onPress={() => nav.navigate('Transactions')}
                  style={({ pressed }) => [styles.featuredLinkTile, pressed && styles.tilePressed]}
                >
                  <View style={styles.quickLinkIcon}>
                    <Icon name="shopping-bag" size={18} color={semantic.color.accent} />
                  </View>
                  <View style={styles.quickLinkTextWrap}>
                    <Text style={styles.quickLinkTitle}>{t('Giao dịch của tôi')}</Text>
                    <Text style={styles.quickLinkSub}>
                      {t('Xem lại lịch sử bàn giao & bằng chứng (chỉ đọc)')}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </Pressable>
                {canOpenRestrictedReviews ? (
                  <>
                    <HairlineDivider />
                    <Action
                      title={t('Đánh giá & Khiếu nại')}
                      variant="secondary"
                      testID="profile-locked-shortcut-reviews"
                      onPress={() => nav.navigate('MyReviews')}
                    />
                  </>
                ) : null}
              </View>
            ) : null}

            {/* Privacy-First Personal Identity Card */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeaderRow}>
                <View style={styles.sectionHeaderText}>
                  <Text style={styles.sectionTitle}>{t('Thông tin cá nhân')}</Text>
                </View>

                <Pressable
                  testID="profile-privacy-toggle"
                  accessibilityRole="button"
                  accessibilityLabel={revealPii ? t('Ẩn thông tin nhạy cảm') : t('Hiện thông tin nhạy cảm')}
                  hitSlop={6}
                  onPress={() => setRevealPii((prev) => !prev)}
                  style={({ pressed }) => [styles.privacyPill, pressed && styles.tilePressed]}
                >
                  <Icon
                    name={revealPii ? 'eye-off' : 'eye'}
                    size={13}
                    color={semantic.color.accent}
                  />
                  <Text style={styles.privacyPillText}>{revealPii ? t('Ẩn') : t('Hiện')}</Text>
                </Pressable>
              </View>

              <View style={styles.detailList}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Email</Text>
                  <Text style={styles.detailValue} numberOfLines={1} testID="profile-email-value">
                    {revealPii ? (displayEmail || t('Chưa cập nhật')) : maskEmail(displayEmail)}
                  </Text>
                </View>
                <View style={[styles.detailRow, styles.detailRowBorder]}>
                  <Text style={styles.detailLabel}>{t('MSSV')}</Text>
                  <Text style={styles.detailValue} numberOfLines={1} testID="profile-student-id-value">
                    {revealPii ? (displayStudentId || t('Chưa cập nhật')) : maskStudentId(displayStudentId)}
                  </Text>
                </View>
                <View style={[styles.detailRow, styles.detailRowBorder]}>
                  <Text style={styles.detailLabel}>{t('Số điện thoại')}</Text>
                  <Text style={styles.detailValue} numberOfLines={1} testID="profile-phone-value">
                    {profile.phone
                      ? (revealPii ? profile.phone : maskPhone(profile.phone))
                      : t('Chưa cập nhật')}
                  </Text>
                </View>
              </View>

              {academicSummary ? (
                <View style={styles.academicChip}>
                  <Icon name="book-open" size={14} color={semantic.color.textSecondary} />
                  <Text style={styles.academicText} numberOfLines={2}>
                    {academicSummary}
                  </Text>
                </View>
              ) : null}

              {/* Clean Grouped Management Menu */}
              <View style={styles.menuGroup}>
                <Pressable
                  testID="profile-edit"
                  accessibilityRole="button"
                  accessibilityLabel={t('Cập nhật hồ sơ')}
                  accessibilityState={{ disabled: isLocked }}
                  disabled={isLocked}
                  onPress={() => {
                    setDraft(toDraft(profile));
                    setError('');
                    setEditing(true);
                  }}
                  style={({ pressed }) => [
                    styles.menuRow,
                    isLocked && styles.rowDisabled,
                    pressed && !isLocked && styles.rowPressed,
                  ]}
                >
                  <View style={styles.quickLinkIcon}>
                    <Icon name="edit-2" size={17} color={semantic.color.accent} />
                  </View>
                  <View style={styles.quickLinkTextWrap}>
                    <Text style={styles.quickLinkTitle}>{t('Cập nhật hồ sơ')}</Text>
                    <Text style={styles.quickLinkSub}>
                      {t('Sửa thông tin sinh viên, SĐT & xác minh thẻ')}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </Pressable>

                {!isLocked ? (
                  <>
                    <HairlineDivider insetLeft={54} />
                    <Pressable
                      testID="profile-reviews"
                      accessibilityRole="button"
                      accessibilityLabel={t('Đánh giá & Khiếu nại')}
                      disabled={busy}
                      onPress={() => nav.navigate('MyReviews')}
                      style={({ pressed }) => [
                        styles.menuRow,
                        busy && styles.rowDisabled,
                        pressed && !busy && styles.rowPressed,
                      ]}
                    >
                      <View style={styles.quickLinkIcon}>
                        <Icon name="award" size={17} color={semantic.color.accent} />
                      </View>
                      <View style={styles.quickLinkTextWrap}>
                        <Text style={styles.quickLinkTitle}>{t('Đánh giá & Khiếu nại')}</Text>
                        <Text style={styles.quickLinkSub}>{t('Gửi khiếu nại, bổ sung bằng chứng và xem kết quả')}</Text>
                      </View>
                      <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                    </Pressable>
                  </>
                ) : null}

                <HairlineDivider insetLeft={54} />

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Cài đặt tài khoản')}
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => nav.navigate('Settings')}
                  style={({ pressed }) => [
                    styles.menuRow,
                    busy && styles.rowDisabled,
                    pressed && !busy && styles.rowPressed,
                  ]}
                >
                  <View style={[styles.quickLinkIcon, styles.quickLinkIconNeutral]}>
                    <Icon name="settings" size={17} color={semantic.color.textPrimary} />
                  </View>
                  <View style={styles.quickLinkTextWrap}>
                    <Text style={styles.quickLinkTitle}>{t('Cài đặt tài khoản')}</Text>
                    <Text style={styles.quickLinkSub}>
                      {t('Email đăng nhập, mật khẩu & tùy chọn')}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </Pressable>
              </View>
            </View>

            {/* Support & Utilities Card (Shopee / TikTok Shop style) */}
            <View style={styles.sectionCard} testID="profile-support-hub">
              <SectionHeading title={t('Hỗ trợ & Tiện ích')} />

              <View style={styles.menuGroup}>
                {isActiveMember ? (
                  <>
                    <Pressable
                      testID="profile-shortcut-chat"
                      accessibilityRole="button"
                      accessibilityLabel={t('Tin nhắn và thương lượng')}
                      onPress={() => nav.navigate('Conversations')}
                      style={({ pressed }) => [styles.menuRow, pressed && styles.rowPressed]}
                    >
                      <View style={styles.quickLinkIcon}>
                        <Icon name="message-circle" size={17} color={semantic.color.accent} />
                      </View>
                      <View style={styles.quickLinkTextWrap}>
                        <Text style={styles.quickLinkTitle}>{t('Tin nhắn & Thương lượng')}</Text>
                        <Text style={styles.quickLinkSub}>{t('Trao đổi giá với người mua, người bán')}</Text>
                      </View>
                      <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                    </Pressable>

                    <HairlineDivider insetLeft={54} />

                    <Pressable
                      testID="profile-shortcut-buyer-orders"
                      accessibilityRole="button"
                      accessibilityLabel={t('Đơn mua và giữ chỗ')}
                      onPress={() => nav.navigate('Orders', { initialRole: 'BUYER' })}
                      style={({ pressed }) => [styles.menuRow, pressed && styles.rowPressed]}
                    >
                      <View style={styles.quickLinkIcon}>
                        <Icon name="shopping-cart" size={17} color={semantic.color.accent} />
                      </View>
                      <View style={styles.quickLinkTextWrap}>
                        <Text style={styles.quickLinkTitle}>{t('Đơn mua & Giữ chỗ')}</Text>
                        <Text style={styles.quickLinkSub}>{t('Theo dõi mặt hàng bạn đang đặt giữ')}</Text>
                      </View>
                      <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                    </Pressable>

                    <HairlineDivider insetLeft={54} />
                  </>
                ) : null}

                <Pressable
                  testID="profile-help-center"
                  accessibilityRole="button"
                  accessibilityLabel={t('Trung tâm trợ giúp')}
                  onPress={() => nav.navigate('HelpCenter')}
                  style={({ pressed }) => [styles.menuRow, pressed && styles.rowPressed]}
                >
                  <View style={[styles.quickLinkIcon, styles.quickLinkIconEmerald]}>
                    <Icon name="help-circle" size={17} color={semantic.color.freeFg} />
                  </View>
                  <View style={styles.quickLinkTextWrap}>
                    <Text style={styles.quickLinkTitle}>{t('Trung tâm trợ giúp')}</Text>
                    <Text style={styles.quickLinkSub}>{t('Quy định giữ chỗ, uy tín, đăng tin & OTP')}</Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </Pressable>

                <HairlineDivider insetLeft={54} />

                <Pressable
                  testID="profile-customer-care"
                  accessibilityRole="button"
                  accessibilityLabel={t('Hỗ trợ sinh viên')}
                  onPress={() => nav.navigate('HelpCenter', { initialTab: 'support' })}
                  style={({ pressed }) => [styles.menuRow, pressed && styles.rowPressed]}
                >
                  <View style={[styles.quickLinkIcon, styles.quickLinkIconGold]}>
                    <Icon name="headphones" size={17} color={semantic.color.ratingStar} />
                  </View>
                  <View style={styles.quickLinkTextWrap}>
                    <Text style={styles.quickLinkTitle}>{t('Hỗ trợ sinh viên')}</Text>
                    <Text style={styles.quickLinkSub}>{t('Khiếu nại, tranh chấp & xử lý sự cố')}</Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                </Pressable>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <BottomNavBar activeTab="Profile" onNavigate={handleBottomNav} />

      {/* Avatar Action Sheet */}
      {avatarSheetOpen ? (
        <ActionSheet
          testID="profile-avatar-sheet"
          visible={avatarSheetOpen}
          onClose={() => setAvatarSheetOpen(false)}
          title={t('Ảnh đại diện')}
          options={avatarOptions}
        />
      ) : null}

      {/* Edit Profile & Student Verification Sheet */}
      {editing ? (
        <BottomSheet
          visible={editing}
          onClose={() => {
            if (!busy) cancelEdit();
          }}
          title={t('Cập nhật hồ sơ & Định danh')}
          subtitle={t('Số điện thoại lưu ngay; họ tên, MSSV và học tập sẽ gửi kiểm duyệt lại.')}
          testID="profile-edit-sheet"
          maxHeightRatio={0.9}
        >
          <View style={styles.editStack}>
            <Field
              label={t('Họ tên')}
              testID="profile-name"
              maxLength={150}
              value={draft.name}
              onChangeText={(name) => setDraft({ ...draft, name })}
              editable={!busy}
            />
            <Field
              label={t('MSSV')}
              testID="profile-student-id"
              maxLength={20}
              value={draft.studentId}
              onChangeText={(studentId) => setDraft({ ...draft, studentId })}
              editable={!busy}
            />
            <Field
              label={t('Số điện thoại')}
              testID="profile-phone"
              maxLength={20}
              keyboardType="phone-pad"
              value={draft.phone}
              onChangeText={(phone) => setDraft({ ...draft, phone })}
              editable={!busy}
              hint={t('Chỉ đổi số điện thoại thì lưu ngay, không cần duyệt lại.')}
            />
            <Field
              label={t('Trường')}
              maxLength={150}
              value={draft.school}
              onChangeText={(school) => setDraft({ ...draft, school })}
              editable={!busy}
            />
            <Field
              label={t('Cơ sở')}
              maxLength={150}
              value={draft.campus}
              onChangeText={(campus) => setDraft({ ...draft, campus })}
              editable={!busy}
            />
            <Field
              label={t('Ngành học')}
              maxLength={150}
              value={draft.major}
              onChangeText={(major) => setDraft({ ...draft, major })}
              editable={!busy}
            />
            <Field
              label={t('Niên khóa')}
              maxLength={50}
              value={draft.cohort}
              onChangeText={(cohort) => setDraft({ ...draft, cohort })}
              editable={!busy}
            />

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>{t('Tình trạng học tập')}</Text>
              <SegmentedControl
                options={STUDY_OPTIONS}
                value={draft.studyStatus === 'DA_TOT_NGHIEP' ? 'DA_TOT_NGHIEP' : 'DANG_HOC'}
                onChange={(value) => setDraft({ ...draft, studyStatus: value })}
                disabled={busy}
              />
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>{t('Xác minh sinh viên (Ảnh thẻ nội bộ)')}</Text>
              <Text style={styles.mutedHint}>
                {t('Chỉ dùng cho Kiểm duyệt viên đối chiếu MSSV — không dùng làm ảnh đại diện công khai.')}
              </Text>
              {cardUri ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Phóng to ảnh thẻ sinh viên')}
                  onPress={() => setCardLightboxOpen(true)}
                  style={({ pressed }) => [styles.cardPreviewWrap, pressed && styles.tilePressed]}
                >
                  <Image
                    testID="profile-card-preview"
                    source={{ uri: cardUri }}
                    style={styles.cardPreview}
                    resizeMode="contain"
                    accessibilityLabel={t('Ảnh thẻ sinh viên')}
                  />
                  <View style={styles.zoomHintPill}>
                    <Icon name="maximize-2" size={12} color={semantic.color.textInverse} />
                    <Text style={styles.zoomHintText}>{t('Phóng to')}</Text>
                  </View>
                </Pressable>
              ) : (
                <View style={styles.cardEmptyBox}>
                  <Icon name="image" size={18} color={semantic.color.textSecondary} />
                  <Text style={styles.mutedHint}>{t('Chưa có ảnh thẻ.')}</Text>
                </View>
              )}
              <Action
                title={pick ? t('Chọn ảnh thẻ khác') : t('Tải ảnh thẻ sinh viên')}
                variant="secondary"
                icon="image"
                disabled={busy}
                onPress={() => void chooseCard()}
              />
            </View>

            <Notice message={error} error />

            <View style={styles.actionStack}>
              <Action
                title={t('Lưu')}
                testID="profile-save"
                busy={busy}
                disabled={isLocked}
                onPress={() => void save()}
              />
              <Action title={t('Hủy')} variant="secondary" disabled={busy} onPress={cancelEdit} />
            </View>
          </View>
        </BottomSheet>
      ) : null}

      {/* Quick Logout Sheet */}
      {logoutSheetOpen ? (
        <BottomSheet
          visible={logoutSheetOpen}
          onClose={() => {
            if (!loggingOut) {
              setLogoutSheetOpen(false);
              setLogoutError('');
            }
          }}
          title={t('Đăng xuất khỏi thiết bị này?')}
          subtitle={t('Phiên đăng nhập trên điện thoại này sẽ kết thúc. Bạn có thể đăng nhập lại bất cứ lúc nào.')}
          testID="profile-logout-sheet"
        >
          <View style={styles.actionStack}>
            <Notice message={logoutError} error />
            <Action
              title={t('Đăng xuất')}
              variant="destructive"
              icon="log-out"
              testID="profile-logout-confirm"
              busy={loggingOut}
              onPress={() => void handleLogout()}
            />
            <Action
              title={t('Hủy')}
              secondary
              disabled={loggingOut}
              onPress={() => {
                setLogoutSheetOpen(false);
                setLogoutError('');
              }}
            />
          </View>
        </BottomSheet>
      ) : null}

      {/* Avatar Lightbox */}
      <Modal
        visible={avatarLightboxOpen && Boolean(resolvedAvatarUri)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setAvatarLightboxOpen(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Đóng ảnh đại diện')}
            onPress={() => setAvatarLightboxOpen(false)}
            style={[styles.lightboxCloseBtn, { top: (insets?.top ?? 0) + primitive.space[3] }]}
          >
            <Icon name="x" size={20} color={semantic.color.textInverse} />
          </Pressable>
          {resolvedAvatarUri ? (
            <Image
              source={{ uri: resolvedAvatarUri }}
              style={styles.lightboxAvatar}
              resizeMode="contain"
              accessibilityLabel={t('Ảnh đại diện phóng to')}
            />
          ) : null}
        </View>
      </Modal>

      {/* Student Card Lightbox */}
      <Modal
        visible={cardLightboxOpen && Boolean(cardUri)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setCardLightboxOpen(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Đóng ảnh thẻ')}
            onPress={() => setCardLightboxOpen(false)}
            style={[styles.lightboxCloseBtn, { top: (insets?.top ?? 0) + primitive.space[3] }]}
          >
            <Icon name="x" size={20} color={semantic.color.textInverse} />
          </Pressable>
          {cardUri ? (
            <Image
              source={{ uri: cardUri }}
              style={styles.lightboxImage}
              resizeMode="contain"
              accessibilityLabel={t('Ảnh thẻ sinh viên phóng to')}
            />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  heroHeader: {
    backgroundColor: semantic.color.accent,
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[4],
    gap: primitive.space[4],
    overflow: 'hidden',
    position: 'relative',
  },
  heroOrbTop: {
    position: 'absolute',
    top: -36,
    right: -28,
    width: 148,
    height: 148,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
  },
  heroOrbBottom: {
    position: 'absolute',
    bottom: -48,
    left: -34,
    width: 112,
    height: 112,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
  },
  heroTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2.5],
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    flexShrink: 0,
  },
  heroLogoutPill: {
    height: 32,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
    borderWidth: 1,
    borderColor: semantic.color.inversePillBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1],
    alignSelf: 'center',
    flexShrink: 0,
  },
  heroLogoutText: {
    ...semantic.type.micro,
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
  },
  heroIconBtn: {
    width: 36,
    height: 36,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
    borderWidth: 1,
    borderColor: semantic.color.inversePillBorder,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  heroIconBtnMuted: {
    opacity: primitive.opacity.disabled,
  },
  heroBadgeOverlay: {
    position: 'absolute',
    top: -4,
    right: -4,
  },
  heroBadgeDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1.5,
    borderColor: semantic.color.accent,
  },
  heroTitle: {
    ...semantic.type.screenTitle,
    color: semantic.color.textInverse,
    flexShrink: 1,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  identityMeta: {
    flex: 1,
    gap: 4,
  },
  displayName: {
    fontSize: primitive.fontSize.lg,
    lineHeight: 24,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.textInverse,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: 3,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
    borderWidth: 1,
    borderColor: semantic.color.inversePillBorder,
  },
  heroPillWarn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: 3,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
  },
  heroPillText: {
    ...semantic.type.micro,
    fontSize: 11,
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
  },
  emailText: {
    ...semantic.type.caption,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.textInverseMuted,
  },
  bodyWrap: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  scrollContent: {
    paddingBottom: primitive.space[6],
    gap: primitive.space[3],
  },
  metricDockWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[1.5],
    position: 'relative',
  },
  metricBackdropTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 36,
    backgroundColor: semantic.color.accent,
  },
  metricDock: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    paddingVertical: primitive.space[3],
    paddingHorizontal: primitive.space[2],
    ...primitive.elevation.floating,
  },
  metricCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: primitive.space[1],
  },
  metricDivider: {
    width: 1,
    height: 30,
    backgroundColor: semantic.color.borderHairline,
  },
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metricValue: {
    fontSize: primitive.fontSize.md,
    lineHeight: 22,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textPrimary,
  },
  metricLabel: {
    ...semantic.type.micro,
    fontSize: 11,
    color: semantic.color.textSecondary,
    textAlign: 'center',
  },
  verificationStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    ...primitive.elevation.floating,
  },
  feedbackWrap: {
    paddingHorizontal: semantic.spacing.pageX,
  },
  centerState: {
    paddingVertical: primitive.space[8],
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2.5],
  },
  centerStateText: {
    ...semantic.type.caption,
  },
  surfaceSection: {
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[5],
    gap: primitive.space[4],
  },
  sectionCard: {
    marginHorizontal: semantic.spacing.pageX,
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    padding: semantic.spacing.pageX,
    gap: primitive.space[3],
    ...primitive.elevation.thumb,
  },
  hubGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2.5],
  },
  hubTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    padding: primitive.space[3],
    gap: 4,
  },
  hubTileAccent: {
    backgroundColor: semantic.color.bgWarmTint,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  hubTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  hubTileTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.sm,
  },
  hubTileSub: {
    ...semantic.type.micro,
    fontSize: 11,
    color: semantic.color.textSecondary,
  },
  featuredLinkTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    backgroundColor: semantic.color.bgWarmTint,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    borderRadius: primitive.radius.lg,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[3],
  },
  quickLinkTileFull: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
  },
  ordersUnreadPill: {
    minWidth: 22,
    height: 22,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accent,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ordersUnreadText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textInverse,
  },
  tilePressed: {
    opacity: primitive.opacity.pressed,
  },
  quickLinkIcon: {
    width: 34,
    height: 34,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickLinkIconEmerald: {
    backgroundColor: semantic.color.freeBg,
  },
  quickLinkIconGold: {
    backgroundColor: semantic.color.ratingBg,
  },
  quickLinkIconNeutral: {
    backgroundColor: semantic.color.bgTrack,
  },
  receivedReviewsPreview: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.md,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1.5],
  },
  receivedReviewRow: {
    paddingVertical: primitive.space[2],
    gap: 4,
  },
  receivedReviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  receivedReviewBuyer: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.sm,
    flex: 1,
  },
  receivedReviewComment: {
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
  },
  receivedReviewDate: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  quickLinkTextWrap: {
    flex: 1,
    gap: 1,
  },
  quickLinkTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.sm,
  },
  quickLinkSub: {
    fontSize: 11,
    lineHeight: 15,
    color: semantic.color.textSecondary,
  },
  noticeStack: {
    paddingHorizontal: semantic.spacing.pageX,
    gap: primitive.space[2.5],
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  sectionHeaderText: {
    flex: 1,
    gap: 2,
  },
  sectionTitle: {
    ...semantic.type.sectionTitle,
  },
  sectionSub: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  privacyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  privacyPillText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  detailList: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    paddingHorizontal: primitive.space[3],
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: primitive.space[2.5],
    gap: primitive.space[3],
  },
  detailRowBorder: {
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
  },
  detailLabel: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
    flexShrink: 0,
  },
  detailValue: {
    ...semantic.type.body,
    fontSize: primitive.fontSize.sm,
    lineHeight: 20,
    fontWeight: primitive.fontWeight.semibold,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flex: 1,
  },
  academicChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    backgroundColor: semantic.color.bgWarmTint,
    borderRadius: primitive.radius.md,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
  },
  academicText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    flex: 1,
  },
  menuGroup: {
    borderRadius: primitive.radius.lg,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[3],
    gap: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
  },
  rowPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  rowDisabled: {
    opacity: primitive.opacity.disabled,
  },
  editStack: {
    gap: primitive.space[3],
  },
  fieldBlock: {
    gap: primitive.space[2],
  },
  fieldLabel: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
  },
  cardPreviewWrap: {
    position: 'relative',
    borderRadius: primitive.radius.md,
    overflow: 'hidden',
  },
  cardPreview: {
    width: '100%',
    height: 180,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  zoomHintPill: {
    position: 'absolute',
    right: primitive.space[2.5],
    bottom: primitive.space[2.5],
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
  },
  zoomHintText: {
    ...semantic.type.micro,
    color: semantic.color.textInverse,
  },
  cardEmptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[4],
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: semantic.color.borderStrong,
    backgroundColor: semantic.color.bgSubtle,
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: semantic.color.lightboxBg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: primitive.space[4],
  },
  lightboxCloseBtn: {
    position: 'absolute',
    right: primitive.space[4],
    zIndex: 2,
    width: 42,
    height: 42,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImage: {
    width: '100%',
    height: '80%',
  },
  lightboxAvatar: {
    width: 300,
    height: 300,
    borderRadius: 150,
  },
  mutedHint: {
    ...semantic.type.caption,
  },
  actionStack: {
    gap: primitive.space[2.5],
  },
});
