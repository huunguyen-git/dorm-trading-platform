import { systemText, useTranslation } from '../i18n';
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { Nav, RootStack } from '../navigation';
import { resolveMediaUrl } from '../api/client';
import { resolveUserRestriction, useSession } from '../auth/session';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { formatReputationSummary } from '../listings/types';
import { useOrders } from '../orders/store';
import { useReviews } from '../reviews/store';
import type { CreateReviewPayload, UpdateReviewPayload } from '../reviews/types';
import { fetchTransactionDetail } from '../transactions/api';
import {
  computeClockOffsetMs,
  computeRemainingSeconds,
  formatOtpDisplay,
  type HandoverOtpInfo,
} from '../transactions/types';
import { CountdownPill } from '../components/transactions/CountdownPill';
import {
  DeleteReviewSheet,
  OrderReviewSection,
  ReviewFormSheet,
} from '../components/reviews';
import {
  buildPresetMeetingTime,
  formatExactVnd,
  formatOrderDateTime,
  getOrderStepperState,
  ORDER_CANCEL_REASONS,
  ORDER_REJECT_REASONS,
  ORDER_STATUS_META,
  parseMeetingTimeInput,
  PROPOSAL_STATUS_META,
  QUICK_MEETING_LOCATIONS,
  SCHEDULE_REJECT_REASONS,
} from '../orders/types';
import { OrderDisputeSection } from '../components/OrderDisputeSection';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import {
  BottomSheet,
  CollapsibleAlert,
  EmptyState,
  FormField,
  HairlineDivider,
  Icon,
  InlineBanner,
  OrderProgressStepper,
  SectionHeading,
  StatusIndicator,
} from '../components/ui';
import { UserAvatar } from '../components/ui/UserAvatar';
import { component, primitive, semantic } from '../theme';

export default function OrderDetailScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<RootStack, 'OrderDetail'>>();
  const insets = useContext(SafeAreaInsetsContext);
  const stickyBottomPad = Math.max(insets?.bottom ?? 0, primitive.space[3]);
  const orderId = params.id;

  const sessionUser = useSession((s) => s.user);
  const sessionRestriction = useSession((s) => s.restriction);
  const isRestricted = Boolean(
    sessionRestriction ||
      resolveUserRestriction(sessionUser) ||
      sessionUser?.accountStatus === 'BI_KHOA' ||
      sessionUser?.accountStatus === 'VO_HIEU_HOA',
  );

  const {
    selectedOrder,
    detailLoading,
    detailError,
    detailRestrictedOrderId,
    submitting,
    loadOrderDetail,
    accept,
    reject,
    cancel,
    proposeSchedule,
    confirmSchedule,
    rejectSchedule,
    startDelivery,
  } = useOrders();

  const {
    orderReviewByOrderId,
    orderReviewLoading,
    orderReviewError,
    submitting: reviewSubmitting,
    loadOrderReview,
    createReview,
    editReview,
    removeReview,
  } = useReviews();

  const [reviewSheetMode, setReviewSheetMode] = useState<'create' | 'edit' | null>(null);
  const [deleteReviewSheetOpen, setDeleteReviewSheetOpen] = useState(false);

  const [actionNotice, setActionNotice] = useState(
    params.justCreated
      ? t('Đã gửi yêu cầu giữ chỗ thành công. Vui lòng chờ người bán phản hồi để chính thức giữ đồ.')
      : '',
  );
  const [actionError, setActionError] = useState('');

  // Lucian #305 BottomSheet modal states
  const [scheduleSheetOpen, setScheduleSheetOpen] = useState(false);
  const [scheduleTimeText, setScheduleTimeText] = useState(() => buildPresetMeetingTime(1, 18));
  const [scheduleLocation, setScheduleLocation] = useState('');
  const [scheduleNote, setScheduleNote] = useState('');
  const [scheduleTimeError, setScheduleTimeError] = useState('');
  const [scheduleLocationError, setScheduleLocationError] = useState('');

  const [rejectSheetOpen, setRejectSheetOpen] = useState(false);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [reasonText, setReasonText] = useState('');

  const [rejectProposalId, setRejectProposalId] = useState<string | null>(null);
  const [scheduleRejectReason, setScheduleRejectReason] = useState('');
  const [fallbackOtp, setFallbackOtp] = useState<HandoverOtpInfo | null>(null);
  const [fallbackClockOffsetMs, setFallbackClockOffsetMs] = useState<number | null>(null);
  const [fallbackOtpLoading, setFallbackOtpLoading] = useState(false);
  const [otpClientExpired, setOtpClientExpired] = useState(false);
  const [hideOrderOtp, setHideOrderOtp] = useState(false);
  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const expiredSyncedOtpIdRef = useRef<string | null>(null);

  const timePresets = useMemo(
    () => [
      { label: t('Ngày mai 10:00'), value: buildPresetMeetingTime(1, 10) },
      { label: t('Ngày mai 18:00'), value: buildPresetMeetingTime(1, 18) },
      { label: t('2 ngày nữa 17:00'), value: buildPresetMeetingTime(2, 17) },
    ],
    [t],
  );

  const skipInitialFocusRef = useRef(true);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const refreshOrderOnly = useCallback(() => {
    void loadOrderDetail(orderId);
  }, [loadOrderDetail, orderId]);

  const refresh = useCallback(() => {
    void loadOrderDetail(orderId);
    setRefreshNonce((prev) => prev + 1);
  }, [loadOrderDetail, orderId]);

  useEffect(() => {
    void loadOrderDetail(orderId);
  }, [loadOrderDetail, orderId]);

  useEffect(() => {
    if (typeof navigation?.addListener !== 'function') return;
    const unsubBlur = navigation.addListener('blur', () => {
      skipInitialFocusRef.current = false;
    });
    const unsubFocus = navigation.addListener('focus', () => {
      if (skipInitialFocusRef.current) {
        skipInitialFocusRef.current = false;
        return;
      }
      refresh();
      const current = useOrders.getState().selectedOrder;
      if (current?.id === orderId && current.status === 'HOAN_TAT') {
        void loadOrderReview(orderId);
      }
    });
    return () => {
      unsubBlur?.();
      unsubFocus?.();
    };
  }, [navigation, refresh, orderId, loadOrderReview]);

  const order = selectedOrder?.id === orderId ? selectedOrder : null;
  const orderReviewState = orderReviewByOrderId[orderId] ?? null;

  useEffect(() => {
    setFallbackOtp(null);
    setFallbackClockOffsetMs(null);
    setFallbackOtpLoading(false);
    setOtpClientExpired(false);
    setHideOrderOtp(false);
    expiredSyncedOtpIdRef.current = null;
  }, [orderId]);

  useEffect(() => {
    if (order?.handoverOtp) {
      setFallbackOtp(order.handoverOtp);
      setFallbackClockOffsetMs(null);
      setFallbackOtpLoading(false);
      return;
    }
    if (
      !order ||
      (order.status !== 'CHO_XAC_NHAN' && order.status !== 'CHO_XU_LY')
    ) {
      setFallbackOtp(null);
      setFallbackClockOffsetMs(null);
      setFallbackOtpLoading(false);
      return;
    }
    if (!order.viewer.isSeller || isRestricted) {
      setFallbackOtpLoading(false);
      return;
    }
    let cancelled = false;
    setFallbackOtpLoading(true);
    void fetchTransactionDetail(order.id)
      .then((tx) => {
        if (!cancelled && tx) {
          setFallbackOtp(tx.otp ?? null);
          setFallbackClockOffsetMs(tx.clockOffsetMs);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setFallbackOtpLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    isRestricted,
    order?.handoverOtp,
    order?.id,
    order?.status,
    order?.version,
    order?.viewer.isSeller,
    refreshNonce,
  ]);

  const activeSellerOtpId = order?.viewer.isSeller ? (order.handoverOtp ?? fallbackOtp)?.id : null;
  const activeSellerOtpExpiresAt = order?.viewer.isSeller
    ? (order.handoverOtp ?? fallbackOtp)?.expiresAt
    : null;
  const activeSellerOtpStatus = order?.viewer.isSeller
    ? (order.handoverOtp ?? fallbackOtp)?.status
    : null;

  useEffect(() => {
    setOtpClientExpired(false);
    setHideOrderOtp(false);
    if (activeSellerOtpStatus === 'ACTIVE') {
      expiredSyncedOtpIdRef.current = null;
    }
  }, [activeSellerOtpId, activeSellerOtpExpiresAt, activeSellerOtpStatus]);

  useEffect(() => {
    if (typeof navigation?.addListener !== 'function') return;
    const unsubFocus = navigation.addListener('focus', () => setIsScreenFocused(true));
    const unsubBlur = navigation.addListener('blur', () => setIsScreenFocused(false));
    return () => {
      unsubFocus?.();
      unsubBlur?.();
    };
  }, [navigation]);

  useEffect(() => {
    if (
      !orderId ||
      !isScreenFocused ||
      (order?.status !== 'DANG_GIAO' && order?.status !== 'CHO_XAC_NHAN')
    ) {
      return;
    }
    const interval = setInterval(() => {
      if (AppState.currentState !== 'active' || submitting) return;
      void loadOrderDetail(orderId);
    }, 8000);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !submitting) {
        void loadOrderDetail(orderId);
      }
    });
    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [isScreenFocused, loadOrderDetail, order?.status, orderId, submitting]);

  const sellerOtpClockOffsetMs = useMemo(() => {
    if (!order?.handoverOtp && fallbackClockOffsetMs !== null) {
      return fallbackClockOffsetMs;
    }
    const anchorMs = order?.receivedAtMs ?? Date.now();
    if (order?.serverNow) {
      const offset = computeClockOffsetMs(order.serverNow, anchorMs);
      return Math.abs(offset) < 2000 ? 0 : offset;
    }
    const otpSnap = order?.handoverOtp;
    if (otpSnap && otpSnap.status === 'ACTIVE' && otpSnap.expiresAt && otpSnap.remainingSeconds > 0) {
      const expiresMs = new Date(otpSnap.expiresAt).getTime();
      if (!Number.isNaN(expiresMs)) {
        const derivedServerNowMs = expiresMs - otpSnap.remainingSeconds * 1000;
        const offset = derivedServerNowMs - anchorMs;
        return Math.abs(offset) < 2000 ? 0 : offset;
      }
    }
    return 0;
  }, [
    fallbackClockOffsetMs,
    order?.handoverOtp?.expiresAt,
    order?.handoverOtp?.id,
    order?.handoverOtp?.remainingSeconds,
    order?.handoverOtp?.status,
    order?.receivedAtMs,
    order?.serverNow,
  ]);

  useEffect(() => {
    if (order?.status === 'HOAN_TAT') {
      void loadOrderReview(order.id);
    }
  }, [order?.id, order?.status, loadOrderReview]);

  const handleCreateReview = async (payload: CreateReviewPayload) => {
    if (!order) return;
    setActionError('');
    setActionNotice('');
    const res = await createReview(order.id, payload);
    setActionNotice(
      res.review.status === 'CHO_XET'
        ? t('Đã gửi đánh giá 1–3 sao. Đánh giá đang ở trạng thái Chờ kiểm duyệt và chưa trừ điểm người bán.')
        : t('Đã gửi đánh giá thành công và công khai trên hồ sơ người bán.'),
    );
    void loadOrderDetail(order.id);
  };

  const handleEditReview = async (reviewId: string, payload: UpdateReviewPayload) => {
    if (!order) return;
    setActionError('');
    setActionNotice('');
    const res = await editReview(reviewId, order.id, payload);
    setActionNotice(
      res.review.status === 'CHO_XET'
        ? t('Đã lưu thay đổi đánh giá. Phiên bản mới đang chờ Kiểm duyệt viên xem xét.')
        : t('Đã lưu thay đổi đánh giá và cập nhật hiển thị công khai.'),
    );
    void loadOrderDetail(order.id);
  };

  const handleDeleteReview = async (reviewId: string, expectedVersion: number) => {
    if (!order) return;
    setActionError('');
    setActionNotice('');
    const res = await removeReview(reviewId, order.id, expectedVersion);
    setActionNotice(
      res.orderReviewState.canReview
        ? t('Đã xóa đánh giá và hoàn lại tác động điểm (nếu có). Bạn có thể đánh giá lại trong hạn 15 ngày.')
        : t('Đã xóa đánh giá và hoàn lại tác động điểm (nếu có).'),
    );
    void loadOrderDetail(order.id);
  };

  const handleRefreshReviewState = async (): Promise<boolean> => {
    if (!order) return false;
    const [freshReview] = await Promise.all([
      loadOrderReview(order.id),
      loadOrderDetail(order.id),
    ]);
    return Boolean(freshReview);
  };

  const runAction = async (fn: () => Promise<void>, successMessage: string): Promise<boolean> => {
    if (submitting) return false;
    setActionError('');
    setActionNotice('');
    try {
      await fn();
      setActionNotice(successMessage);
      return true;
    } catch (err) {
      if (!isRestrictedError(err)) {
        const parsed = extractApiError(err, t('Thao tác không thành công. Vui lòng thử lại.'));
        setActionError(parsed.message);
      }
      return false;
    }
  };

  const handleAcceptPress = () => {
    if (!order || !order.viewer.canAccept || submitting) return;
    const itemSummary =
      order.items.length >= 2
        ? t('Toàn bộ {0} đồ vật trong combo sẽ được khóa giữ chỗ nguyên bộ.', order.items.length)
        : t('Đồ vật trong tin sẽ chuyển sang trạng thái Đang giữ chỗ.');
    Alert.alert(t('Chấp nhận giữ chỗ'), t('{0} Bạn xác nhận chấp nhận yêu cầu này?', itemSummary), [
      { text: t('Hủy'), style: 'cancel' },
      {
        text: t('Chấp nhận giữ chỗ'),
        onPress: () =>
          void runAction(async () => {
            await accept(order.id, order.version);
          }, t('Đã chấp nhận giữ chỗ thành công. Hai bên có thể thống nhất lịch giao nhận.')),
      },
    ]);
  };

  const handleConfirmRejectReservation = async () => {
    if (!order || !order.viewer.canReject || submitting) return;
    const ok = await runAction(async () => {
      await reject(order.id, reasonText.trim() || undefined, order.version);
    }, t('Đã từ chối yêu cầu giữ chỗ.'));
    if (ok) {
      setRejectSheetOpen(false);
      setReasonText('');
    }
  };

  const handleConfirmCancelReservation = async () => {
    if (!order || !order.viewer.canCancel || submitting) return;
    const isWithdrawPending = order.status === 'YEU_CAU';
    const ok = await runAction(
      async () => {
        await cancel(order.id, reasonText.trim() || undefined, order.version);
      },
      isWithdrawPending
        ? t('Đã rút yêu cầu giữ chỗ.')
        : t('Đã hủy giữ chỗ và cập nhật khả dụng đồ vật.'),
    );
    if (ok) {
      setCancelSheetOpen(false);
      setReasonText('');
    }
  };

  const openScheduleSheet = () => {
    if (!order) return;
    setActionError('');
    setScheduleTimeError('');
    setScheduleLocationError('');
    setScheduleLocation(
      order.meetingLocation ??
        order.pendingScheduleProposal?.proposedLocation ??
        order.listing.locationName ??
        systemText(QUICK_MEETING_LOCATIONS[0]),
    );
    setScheduleSheetOpen(true);
  };

  const handleSubmitSchedule = async () => {
    if (!order || !order.viewer.canProposeSchedule || submitting) return;
    setScheduleTimeError('');
    setScheduleLocationError('');

    const iso = parseMeetingTimeInput(scheduleTimeText);
    if (!iso) {
      setScheduleTimeError(t('Định dạng thời gian không hợp lệ. Dùng YYYY-MM-DD HH:mm.'));
      return;
    }
    if (new Date(iso).getTime() <= Date.now()) {
      setScheduleTimeError(t('Thời gian hẹn giao nhận phải ở tương lai.'));
      return;
    }
    if (!scheduleLocation.trim()) {
      setScheduleLocationError(t('Vui lòng nhập địa điểm giao nhận.'));
      return;
    }

    const ok = await runAction(async () => {
      await proposeSchedule(order.id, {
        proposedTime: iso,
        proposedLocation: scheduleLocation.trim(),
        note: scheduleNote.trim() || null,
        expectedVersion: order.version,
      });
    }, t('Đã gửi đề xuất lịch hẹn. Vui lòng chờ bên còn lại xác nhận.'));

    if (ok) {
      setScheduleSheetOpen(false);
      setScheduleNote('');
    }
  };

  const handleConfirmProposal = (proposalId: string) => {
    if (!order || submitting) return;
    void runAction(async () => {
      await confirmSchedule(order.id, proposalId);
    }, t('Hai bên đã thống nhất thời gian và địa điểm giao nhận.'));
  };

  const handleConfirmRejectProposal = async (openCounterProposal = false) => {
    if (!order || !rejectProposalId || submitting) return;
    const reason = scheduleRejectReason.trim() || t('Chưa phù hợp, đề xuất lịch khác.');
    const ok = await runAction(async () => {
      await rejectSchedule(order.id, rejectProposalId, reason);
    }, t('Đã phản hồi chưa đồng ý lịch hẹn. Hai bên có thể gửi đề xuất mới.'));
    if (ok) {
      setRejectProposalId(null);
      setScheduleRejectReason('');
      if (openCounterProposal) {
        openScheduleSheet();
      }
    }
  };

  const handleStartDeliveryPress = () => {
    if (!order || !order.viewer.canStartDelivery || submitting) return;
    Alert.alert(
      t('Thông báo bắt đầu giao hàng'),
      t('Xác nhận bắt đầu giao hàng theo lịch hẹn đã thống nhất. Ảnh bàn giao và mã hoàn tất 6 số sẽ thực hiện khi gặp mặt.'),
      [
        { text: t('Chưa bắt đầu'), style: 'cancel' },
        {
          text: t('Bắt đầu giao hàng'),
          onPress: () =>
            void runAction(async () => {
              await startDelivery(order.id, order.version);
            }, t('Đã ghi nhận bắt đầu giao hàng và thông báo tới người mua.')),
        },
      ],
    );
  };

  if (detailLoading && !order) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={semantic.color.accent} />
        <Text style={styles.caption}>{t('Đang tải chi tiết giao dịch…')}</Text>
      </View>
    );
  }

  if (!order && detailRestrictedOrderId === orderId) {
    return (
      <View style={styles.container} testID="order-detail-restricted-fallback">
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.topNoticesWrap}>
            <RestrictedAccountNotice />
            <InlineBanner
              testID="order-detail-restricted-readonly-banner"
              tone="warning"
              icon="lock"
              title={t('Chế độ xem hồ sơ tranh chấp')}
              message={t('Tài khoản đang bị hạn chế nên không thể mở đầy đủ chi tiết giao dịch. Bạn vẫn có thể theo dõi trạng thái xử lý tranh chấp và quyết định của Kiểm duyệt viên.')}
              actionLabel={t('Tải lại')}
              actionTestID="order-detail-restricted-retry"
              onActionPress={refresh}
            />
          </View>
          <OrderDisputeSection
            orderId={orderId}
            fallbackStatus="CHO_XU_LY"
            isRestricted={true}
            refreshNonce={refreshNonce}
            emptyFallbackMessage={t('Giao dịch này chưa có hồ sơ tranh chấp hoặc quá hạn để hiển thị.')}
          />
        </ScrollView>
      </View>
    );
  }

  if (detailError && !order) {
    return (
      <View style={styles.center}>
        <EmptyState
          testID="order-detail-error"
          icon="alert-circle"
          title={t('Không thể mở giao dịch')}
          subtitle={detailError}
          primaryActionLabel={t('Thử lại')}
          onPrimaryAction={refresh}
        />
      </View>
    );
  }

  if (!order) return null;

  const meta = ORDER_STATUS_META[order.status] ?? ORDER_STATUS_META.YEU_CAU;
  const stepper = getOrderStepperState(order);
  const counterparty = order.viewer.isSeller ? order.buyer : order.seller;
  const counterpartyInitial = (counterparty.displayName.trim()[0] ?? 'T').toUpperCase();
  const counterpartyRep = formatReputationSummary(counterparty.reputationScore);
  const isHighTrustCounterparty = counterparty.reputationScore >= 120;
  const isFreeListing = Boolean(order.listing.isFree || order.listing.listedPriceVnd === 0);
  const hasPriceDiff = order.agreedPriceVnd !== order.listing.listedPriceVnd;
  const listingThumbUri = order.listing.thumbnailUrl
    ? resolveMediaUrl(order.listing.thumbnailUrl)
    : null;
  const pastProposals = order.scheduleProposals.filter(
    (p) => p.id !== order.pendingScheduleProposal?.id,
  );
  const isWithdrawPending = order.status === 'YEU_CAU';
  const hasPendingUnavailability =
    order.status === 'YEU_CAU' &&
    (order.listing.status !== 'CONG_KHAI' ||
      order.items.some((item) => item.status !== 'KHA_DUNG'));
  const deliveryStateLabel = order.reportedDeliveredAt
    ? t('Đã báo đã giao lúc {0}', formatOrderDateTime(order.reportedDeliveredAt))
    : order.deliveryStartedAt
      ? t('Đã bắt đầu giao hàng lúc {0} (chưa báo đã giao)', formatOrderDateTime(order.deliveryStartedAt))
      : t('Chưa bắt đầu giao hàng');

  const sellerOtp = order.viewer.isSeller ? (order.handoverOtp ?? fallbackOtp) : null;
  const sellerOtpExhausted = Boolean(
    sellerOtp && (sellerOtp.status === 'EXHAUSTED' || sellerOtp.remainingAttempts === 0),
  );
  const sellerOtpExpired = Boolean(
    sellerOtp &&
      (sellerOtp.status === 'EXPIRED' ||
        (sellerOtp.status === 'ACTIVE' &&
          (otpClientExpired ||
            computeRemainingSeconds(sellerOtp.expiresAt, sellerOtpClockOffsetMs) <= 0))),
  );
  const sellerOtpActive = Boolean(
    sellerOtp &&
      sellerOtp.status === 'ACTIVE' &&
      !sellerOtpExpired &&
      !sellerOtpExhausted &&
      sellerOtp.inAppCode,
  );

  const hasStickyDock =
    order.viewer.canAccept ||
    order.viewer.canReject ||
    (order.viewer.isSeller && order.status === 'GIU_CHO') ||
    (order.viewer.isSeller && order.status === 'DANG_GIAO') ||
    order.status === 'CHO_XAC_NHAN' ||
    (!order.viewer.requiresPostDeliveryCancel && order.viewer.canCancel);

  return (
    <View style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Non-blocking notices & Lucian #072 feedback */}
          {actionNotice || actionError ? (
            <View style={styles.topNoticesWrap}>
              <RestrictedAccountNotice />
              {actionNotice ? (
                <CollapsibleAlert
                  testID="order-action-notice"
                  tone="success"
                  title={t('Cập nhật giao dịch')}
                  message={actionNotice}
                  onDismiss={() => setActionNotice('')}
                  dismissLabel={t('Đóng thông báo')}
                />
              ) : null}
              {actionError ? (
                <InlineBanner testID="order-action-error" tone="danger" message={actionError} />
              ) : null}
            </View>
          ) : (
            <View style={styles.restrictedWrap}>
              <RestrictedAccountNotice />
            </View>
          )}

          {/* Section 1 — Status Hero + Lucian #444 OrderProgressStepper */}
          <View style={styles.section} testID="order-status-card">
            <View style={styles.rowBetween}>
              <StatusIndicator
                testID="order-status-badge"
                variant="urgent"
                tone={meta.tone}
                label={meta.label}
              />
              <View style={styles.roleChip}>
                <Text style={styles.roleChipText}>
                  {order.viewer.isSeller ? t('Bạn là Người bán') : t('Bạn là Người mua')}
                </Text>
              </View>
            </View>

            <OrderProgressStepper
              testID="order-progress-stepper"
              currentStep={stepper.currentStep}
              cancelled={stepper.cancelled}
              tone={stepper.tone}
              statusNote={stepper.statusNote}
            />

            <Text style={styles.timestampsLine}>
              {t('Tạo {0}{1}{2}', formatOrderDateTime(order.createdAt), order.reservedAt ? t(' · Giữ chỗ {0}', formatOrderDateTime(order.reservedAt)) : '', order.completedAt ? t(' · Hoàn tất {0}', formatOrderDateTime(order.completedAt)) : '')}
            </Text>

            {order.deliveryStartedAt && order.status === 'DANG_GIAO' ? (
              <InlineBanner
                testID="delivery-started-banner"
                tone="success"
                icon="navigation"
                title={t('Đã bắt đầu giao hàng')}
                message={t('Bắt đầu lúc {0}. Chụp ảnh bàn giao và xác nhận khi gặp mặt.', formatOrderDateTime(order.deliveryStartedAt))}
                actionLabel={
                  order.viewer.isSeller ? t('Gửi ảnh & báo đã giao') : t('Mở màn hình bàn giao')
                }
                actionTestID="order-open-handover-button"
                onActionPress={() => navigation.navigate('TransactionDetail', { id: order.id })}
              />
            ) : null}

            {order.status === 'HUY' && order.cancelReason ? (
              <InlineBanner
                testID="order-cancelled-banner"
                tone="neutral"
                title={t('Lý do hủy')}
                message={order.cancelReason}
              />
            ) : null}

            {order.viewer.requiresPostDeliveryCancel ? (
              <InlineBanner
                testID="post-delivery-cancel-notice"
                tone="warning"
                title={t('Đã ghi nhận báo đã giao')}
                message={t('Đã báo giao kèm ảnh. Muốn hủy cần hai bên đồng ý trên màn hình bàn giao.')}
                actionLabel={t('Mở bàn giao & yêu cầu hủy')}
                actionTestID="order-open-post-delivery-handover-button"
                onActionPress={() => navigation.navigate('TransactionDetail', { id: order.id })}
              />
            ) : null}

            {hasPendingUnavailability ? (
              <InlineBanner
                testID="order-pending-unavailability-banner"
                tone="warning"
                title={t('Tin đăng hoặc đồ vật hiện không còn khả dụng')}
                message={t('Tin đăng không còn ở trạng thái công khai hoặc có đồ vật đang được giữ/đã chuyển giao ở giao dịch khác nên không thể chấp nhận giữ chỗ lúc này.')}
              />
            ) : null}
          </View>

          {order.viewer.isSeller &&
          (order.status === 'CHO_XAC_NHAN' || order.status === 'CHO_XU_LY') ? (
            <>
              <View style={styles.sectionGap} />
              <View style={styles.section} testID="order-seller-otp-card">
                <View style={styles.sellerOtpHeader}>
                  <View style={styles.sellerOtpTitleRow}>
                    <View style={styles.sellerOtpIconBadge}>
                      <Icon name="key" size={14} color={semantic.color.accent} />
                    </View>
                    <Text style={styles.sellerOtpTitle}>{t('Mã xác nhận giao hàng')}</Text>
                  </View>
                  {sellerOtpActive ? (
                    <Pressable
                      testID="order-toggle-otp-visibility"
                      onPress={() => setHideOrderOtp((prev) => !prev)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={hideOrderOtp ? t('Hiện mã xác nhận') : t('Ẩn mã xác nhận')}
                      style={({ pressed }) => [styles.otpEyeBtn, pressed && styles.pressed]}
                    >
                      <Icon
                        name={hideOrderOtp ? 'eye' : 'eye-off'}
                        size={15}
                        color={semantic.color.textSecondary}
                      />
                    </Pressable>
                  ) : null}
                </View>

                {sellerOtp ? (
                  <CountdownPill
                    expiresAt={sellerOtp.expiresAt}
                    clockOffsetMs={sellerOtpClockOffsetMs}
                    ttlSeconds={sellerOtp.ttlSeconds}
                    showProgressBar
                    inactiveLabel={
                      sellerOtpExhausted
                        ? t('Đã khóa (5/5 lượt)')
                        : sellerOtpExpired
                          ? t('00:00 · Hết hạn')
                          : sellerOtp.status === 'USED'
                            ? t('Đã xác nhận')
                            : sellerOtp.status === 'INVALIDATED'
                              ? t('Đã đổi mã')
                              : undefined
                    }
                    inactiveTone={
                      sellerOtpExhausted || sellerOtpExpired ? 'danger' : 'neutral'
                    }
                    onExpired={() => {
                      setOtpClientExpired(true);
                      if (
                        order.id &&
                        !submitting &&
                        sellerOtp.status === 'ACTIVE' &&
                        expiredSyncedOtpIdRef.current !== sellerOtp.id
                      ) {
                        expiredSyncedOtpIdRef.current = sellerOtp.id;
                        void loadOrderDetail(order.id);
                      }
                    }}
                  />
                ) : null}

                {isRestricted ? (
                  <InlineBanner
                    testID="order-seller-otp-restricted-banner"
                    tone="danger"
                    message={t('Tài khoản đang bị hạn chế nên không thể hiển thị hoặc cấp lại mã xác nhận.')}
                  />
                ) : sellerOtpActive && sellerOtp?.inAppCode ? (
                  <View style={styles.sellerOtpCodeBox}>
                    <Text
                      selectable
                      testID="order-seller-otp-code"
                      style={styles.sellerOtpCodeText}
                    >
                      {hideOrderOtp ? '••• · •••' : formatOtpDisplay(sellerOtp.inAppCode)}
                    </Text>
                    <Text style={styles.sellerOtpCodeHint}>
                      {t('Đưa mã này cho người mua nhập sau khi đã kiểm tra đủ đồ.')}
                    </Text>
                  </View>
                ) : !sellerOtp && fallbackOtpLoading ? (
                  <View style={styles.sellerOtpLoadingRow} testID="order-seller-otp-loading">
                    <ActivityIndicator size="small" color={semantic.color.accent} />
                    <Text style={styles.caption}>{t('Đang tải mã xác nhận…')}</Text>
                  </View>
                ) : (
                  <InlineBanner
                    testID="order-seller-otp-inactive-banner"
                    tone={sellerOtpExhausted ? 'danger' : 'warning'}
                    message={
                      !sellerOtp
                        ? t('Chưa tải được mã xác nhận. Bấm Tải lại hoặc mở màn hình bàn giao để xem/cấp mã mới.')
                        : sellerOtpExhausted
                          ? t('Người mua đã nhập sai 5/5 lượt. Mở màn hình bàn giao để cấp lại mã mới.')
                          : sellerOtpExpired
                            ? t('Mã xác nhận đã hết hạn sau 10 phút. Mở màn hình bàn giao để cấp mã mới.')
                            : t('Mã xác nhận hiện không còn hiệu lực. Mở màn hình bàn giao để cấp mã mới.')
                    }
                    actionLabel={!sellerOtp ? t('Tải lại') : undefined}
                    actionTestID={!sellerOtp ? 'order-seller-otp-retry' : undefined}
                    onActionPress={!sellerOtp ? refresh : undefined}
                  />
                )}

                <Pressable
                  testID="order-seller-otp-open-handover"
                  accessibilityRole="button"
                  accessibilityLabel={t('Mở màn hình bàn giao')}
                  onPress={() => navigation.navigate('TransactionDetail', { id: order.id })}
                  style={({ pressed }) => [styles.scheduleTriggerBtn, pressed && styles.pressed]}
                >
                  <Icon name="truck" size={16} color={semantic.color.accent} />
                  <Text style={styles.scheduleTriggerText}>{t('Mở màn hình bàn giao')}</Text>
                </Pressable>
              </View>
            </>
          ) : null}

          {order.viewer.isBuyer && order.status === 'CHO_XAC_NHAN' ? (
            <>
              <View style={styles.sectionGap} />
              <View style={styles.section} testID="order-buyer-handover-card">
                <SectionHeading
                  title={t('Xác nhận nhận hàng')}
                  subtitle={t('Kiểm tra đồ thực tế và hỏi người bán mã xác nhận để hoàn tất đơn.')}
                />
                <Pressable
                  testID="order-buyer-enter-otp-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('Nhập mã xác nhận nhận hàng')}
                  onPress={() => navigation.navigate('TransactionDetail', { id: order.id })}
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.primaryBtnPressed]}
                >
                  <Icon name="check-circle" size={16} color={component.button.primaryFg} />
                  <Text style={styles.primaryBtnText}>{t('Nhập mã xác nhận nhận hàng')}</Text>
                </Pressable>
              </View>
            </>
          ) : null}

          {order.status === 'CHO_XU_LY' ||
          order.status === 'HOAN_TAT' ||
          order.status === 'HUY' ? (
            <OrderDisputeSection
              order={order}
              isRestricted={isRestricted}
              refreshNonce={refreshNonce}
              onDisputeUpdated={refreshOrderOnly}
            />
          ) : null}

          <View style={styles.sectionGap} />

          {/* Section 2 — Listing & Counterparty Public Strip (Zero-PII NFR-01) */}
          <View style={styles.section}>
            <Pressable
              testID="order-listing-link"
              accessibilityRole="button"
              accessibilityLabel={t('Xem tin đăng {0}', order.listing.title)}
              onPress={() => navigation.navigate('Listing', { id: order.listing.id })}
              style={({ pressed }) => [styles.listingRow, pressed && styles.pressed]}
            >
              {listingThumbUri ? (
                <Image
                  source={{ uri: listingThumbUri }}
                  style={styles.listingThumb}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.listingThumbPlaceholder}>
                  <Icon name="image" size={20} color={semantic.color.textSecondary} />
                </View>
              )}

              <View style={styles.flex}>
                <Text style={styles.listingTitle} numberOfLines={2}>
                  {order.listing.title}
                </Text>
                <View style={styles.priceBlock}>
                  <View style={styles.priceBadgeRow}>
                    <Text
                      testID="order-detail-agreed-price"
                      style={[styles.price, isFreeListing && !hasPriceDiff && styles.priceFree]}
                    >
                      {isFreeListing && !hasPriceDiff
                        ? t('0đ · Cho tặng')
                        : hasPriceDiff
                          ? t('Giá thỏa thuận: {0}', formatExactVnd(order.agreedPriceVnd))
                          : formatExactVnd(order.agreedPriceVnd)}
                    </Text>
                    {order.listing.isCombo ? (
                      <StatusIndicator variant="soft" tone="accent" label={t('Combo nguyên bộ')} />
                    ) : null}
                  </View>
                  {hasPriceDiff ? (
                    <Text testID="order-detail-listed-price" style={styles.listedPriceText}>
                      {t('Giá niêm yết: {0}', isFreeListing ? t('0đ · Cho tặng') : formatExactVnd(order.listing.listedPriceVnd))}
                    </Text>
                  ) : null}
                </View>
              </View>
              <Icon name="chevron-right" size={18} color={semantic.color.textSecondary} />
            </Pressable>

            <HairlineDivider />

            <View style={styles.counterpartyRow} testID="order-counterparty-strip">
              <UserAvatar
                size={42}
                uri={counterparty.avatarUrl}
                name={counterparty.displayName}
              />

              <View style={styles.flex}>
                <View style={styles.counterpartyNameRow}>
                  <Text style={styles.counterpartyName} numberOfLines={1}>
                    {counterparty.displayName}
                  </Text>
                  <View style={styles.verifiedTag}>
                    <Icon name="check-circle" size={11} color={semantic.color.freeFg} />
                    <Text style={styles.verifiedTagText}>{t('ĐHQG')}</Text>
                  </View>
                </View>
                <Text style={styles.caption}>
                  {order.viewer.isSeller ? t('Người mua') : t('Người bán')}
                </Text>
              </View>

              <View style={styles.counterpartyMetrics}>
                <Text style={styles.reputationScoreText}>
                  {t('Điểm uy tín:')} {counterparty.reputationScore}
                </Text>
                <StatusIndicator
                  variant="dot"
                  tone={isHighTrustCounterparty ? 'success' : 'neutral'}
                  label={counterpartyRep.tierLabel}
                />
              </View>
            </View>

            {order.note || order.proposedMeetingTime || order.proposedMeetingLocation ? (
              <View style={styles.buyerHintBox}>
                {order.proposedMeetingTime || order.proposedMeetingLocation ? (
                  <View style={styles.hintLine}>
                    <Icon name="clock" size={14} color={semantic.color.textSecondary} />
                    <Text style={styles.hintText}>
                      {t('Gợi ý ban đầu:')} {formatOrderDateTime(order.proposedMeetingTime)} ·{' '}
                      {order.proposedMeetingLocation || t('Chưa ghi địa điểm')}
                    </Text>
                  </View>
                ) : null}
                {order.note ? (
                  <View style={styles.hintLine}>
                    <Icon name="message-circle" size={14} color={semantic.color.textSecondary} />
                    <Text style={styles.hintText}>{t('Ghi chú:')} {order.note}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          <View style={styles.sectionGap} />

          {/* Section 3 — Physical Items in Order */}
          <View style={styles.section} testID="order-items-card">
            <SectionHeading
              title={t('Đồ vật trong giao dịch ({0})', order.items.length)}
              subtitle={
                order.items.length >= 2
                  ? t('Combo được giữ và hủy nguyên bộ, không tách lẻ.')
                  : undefined
              }
            />

            <View style={styles.itemsList}>
              {order.items.map((item, idx) => {
                const itemThumb = item.images[0] ? resolveMediaUrl(item.images[0]) : null;
                return (
                  <Fragment key={item.id}>
                    {idx > 0 ? <HairlineDivider insetLeft={64} /> : null}
                    <View style={styles.itemRow}>
                      {itemThumb ? (
                        <Image
                          source={{ uri: itemThumb }}
                          style={styles.itemThumb}
                          resizeMode="cover"
                        />
                      ) : (
                        <View style={styles.itemThumbPlaceholder}>
                          <Icon name="package" size={18} color={semantic.color.textSecondary} />
                        </View>
                      )}
                      <View style={styles.flex}>
                        <Text style={styles.itemName} numberOfLines={2}>
                          {item.name}
                        </Text>
                        <Text style={styles.caption} numberOfLines={1}>
                          {item.condition}
                        </Text>
                      </View>
                      <StatusIndicator
                        testID={`order-item-status-${item.id}`}
                        variant="dot"
                        tone={
                          item.status === 'DANG_GIU'
                            ? 'warning'
                            : item.status === 'DA_CHUYEN_GIAO' || item.status === 'DA_XOA'
                              ? 'neutral'
                              : 'success'
                        }
                        label={
                          item.status === 'DANG_GIU'
                            ? t('Đang giữ')
                            : item.status === 'DA_CHUYEN_GIAO'
                              ? t('Đã chuyển giao')
                              : item.status === 'DA_XOA'
                                ? t('Đã xóa khỏi kho')
                                : t('Khả dụng')
                        }
                      />
                    </View>
                  </Fragment>
                );
              })}
            </View>
          </View>

          {/* Section 4 — Two-Party Schedule Coordination (UC-25) */}
          {order.status === 'GIU_CHO' || order.status === 'DANG_GIAO' ? (
            <>
              <View style={styles.sectionGap} />
              <View style={styles.section} testID="schedule-section">
                <SectionHeading
                  title={t('Lịch hẹn giao nhận')}
                  subtitle={t('Hai bên xác nhận lịch trước khi bắt đầu giao hàng.')}
                />

                {order.scheduleConfirmed && order.meetingTime && order.meetingLocation ? (
                  <InlineBanner
                    testID="confirmed-schedule-banner"
                    tone="success"
                    icon="check-circle"
                    title={t('Lịch hẹn đã thống nhất')}
                    message={t('{0} tại {1}.', formatOrderDateTime(order.meetingTime), order.meetingLocation)}
                  />
                ) : (
                  <InlineBanner
                    testID="unconfirmed-schedule-banner"
                    tone="neutral"
                    icon="clock"
                    message={t('Chưa có lịch hẹn chung được hai bên xác nhận.')}
                  />
                )}

                {order.pendingScheduleProposal ? (
                  <View style={styles.proposalBox} testID="pending-schedule-proposal">
                    <View style={styles.rowBetween}>
                      <Text style={styles.proposalAuthor}>
                        {t('Đề xuất bởi')} {order.pendingScheduleProposal.proposedByName}
                      </Text>
                      <StatusIndicator
                        variant="soft"
                        tone={PROPOSAL_STATUS_META[order.pendingScheduleProposal.status].tone}
                        label={PROPOSAL_STATUS_META[order.pendingScheduleProposal.status].label}
                      />
                    </View>

                    <View style={styles.proposalDetails}>
                      <View style={styles.hintLine}>
                        <Icon name="calendar" size={14} color={semantic.color.accent} />
                        <Text style={styles.proposalValue}>
                          {formatOrderDateTime(order.pendingScheduleProposal.proposedTime)}
                        </Text>
                      </View>
                      <View style={styles.hintLine}>
                        <Icon name="map-pin" size={14} color={semantic.color.accent} />
                        <Text style={styles.proposalValue}>
                          {order.pendingScheduleProposal.proposedLocation}
                        </Text>
                      </View>
                      {order.pendingScheduleProposal.note ? (
                        <Text style={styles.caption}>
                          {t('Ghi chú:')} {order.pendingScheduleProposal.note}
                        </Text>
                      ) : null}
                    </View>

                    {order.pendingScheduleProposal.canConfirm ? (
                      <View style={styles.rowActions}>
                        <Pressable
                          testID="reject-schedule-button"
                          disabled={submitting}
                          accessibilityRole="button"
                          accessibilityLabel={t('Chưa đồng ý lịch hẹn')}
                          onPress={() => {
                            setActionError('');
                            setScheduleRejectReason('');
                            setRejectProposalId(order.pendingScheduleProposal!.id);
                          }}
                          style={({ pressed }) => [
                            styles.secondaryBtn,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.secondaryBtnText}>{t('Chưa đồng ý')}</Text>
                        </Pressable>
                        <Pressable
                          testID="confirm-schedule-button"
                          disabled={submitting}
                          accessibilityRole="button"
                          accessibilityLabel={t('Xác nhận lịch hẹn')}
                          onPress={() => handleConfirmProposal(order.pendingScheduleProposal!.id)}
                          style={({ pressed }) => [
                            styles.primaryBtn,
                            styles.flex,
                            submitting && styles.disabledBtn,
                            pressed && !submitting && styles.primaryBtnPressed,
                          ]}
                        >
                          <Icon name="check" size={15} color={component.button.primaryFg} />
                          <Text style={styles.primaryBtnText}>{t('Xác nhận lịch hẹn')}</Text>
                        </Pressable>
                      </View>
                    ) : order.pendingScheduleProposal.canReject ? (
                      <View style={styles.proposalDetails}>
                        <Text style={styles.waitingText} testID="expired-schedule-proposal-notice">
                          {t('Đề xuất lịch hẹn này đã quá thời gian dự kiến nên không thể xác nhận. Bạn có thể từ chối hoặc đề xuất lại lịch mới.')}
                        </Text>
                        <View style={styles.rowActions}>
                          <Pressable
                            testID="reject-schedule-button"
                            disabled={submitting}
                            accessibilityRole="button"
                            accessibilityLabel={t('Chưa đồng ý lịch hẹn')}
                            onPress={() => {
                              setActionError('');
                              setScheduleRejectReason('');
                              setRejectProposalId(order.pendingScheduleProposal!.id);
                            }}
                            style={({ pressed }) => [
                              styles.secondaryBtn,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={styles.secondaryBtnText}>{t('Chưa đồng ý')}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <Text style={styles.waitingText} testID="waiting-counterparty-schedule">
                        {t('Đang chờ bên còn lại xác nhận đề xuất lịch hẹn này.')}
                      </Text>
                    )}
                  </View>
                ) : null}

                {order.viewer.canProposeSchedule ? (
                  <Pressable
                    testID="open-schedule-form-button"
                    accessibilityRole="button"
                    accessibilityLabel={
                      order.scheduleConfirmed
                        ? t('Đề xuất đổi lịch hẹn')
                        : t('Đề xuất thời gian & địa điểm')
                    }
                    onPress={openScheduleSheet}
                    style={({ pressed }) => [styles.scheduleTriggerBtn, pressed && styles.pressed]}
                  >
                    <Icon name="calendar" size={16} color={semantic.color.accent} />
                    <Text style={styles.scheduleTriggerText}>
                      {order.scheduleConfirmed
                        ? t('Đề xuất đổi lịch hẹn')
                        : t('Đề xuất thời gian & địa điểm')}
                    </Text>
                  </Pressable>
                ) : null}

                {pastProposals.length > 0 ? (
                  <View style={styles.historyWrap} testID="schedule-history-list">
                    <Text style={styles.historyHeading}>{t('Lịch sử đề xuất gần đây')}</Text>
                    {pastProposals.map((prop, idx) => {
                      const propMeta = PROPOSAL_STATUS_META[prop.status];
                      return (
                        <Fragment key={prop.id}>
                          {idx > 0 ? <HairlineDivider /> : null}
                          <View style={styles.historyRow}>
                            <View style={styles.flex}>
                              <Text style={styles.historyTime}>
                                {formatOrderDateTime(prop.proposedTime)} · {prop.proposedLocation}
                              </Text>
                              <Text style={styles.caption}>
                                {prop.proposedByName}
                                {prop.rejectReason ? ` · ${prop.rejectReason}` : ''}
                              </Text>
                            </View>
                            <StatusIndicator
                              variant="dot"
                              tone={propMeta.tone}
                              label={propMeta.label}
                            />
                          </View>
                        </Fragment>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            </>
          ) : null}

          {/* Section 5 — Transaction Review (UC-30, UC-31, UC-32) when HOAN_TAT */}
          {order.status === 'HOAN_TAT' ? (
            <>
              <View style={styles.sectionGap} />
              <OrderReviewSection
                reviewState={orderReviewState}
                loading={orderReviewLoading}
                error={orderReviewError}
                isBuyer={order.viewer.isBuyer}
                isSeller={order.viewer.isSeller}
                submitting={reviewSubmitting}
                onRetry={() => void loadOrderReview(order.id)}
                onOpenCreate={() => setReviewSheetMode('create')}
                onOpenEdit={() => setReviewSheetMode('edit')}
                onOpenDelete={() => setDeleteReviewSheetOpen(true)}
                onViewSellerReviews={() =>
                  navigation.navigate('SellerReviews', {
                    sellerId: order.seller.id,
                    sellerName: order.seller.displayName,
                    reputationScore: order.seller.reputationScore,
                    isOwnProfile: order.viewer.isSeller,
                  })
                }
              />
            </>
          ) : null}
        </ScrollView>

        {/* Sticky Bottom CTA Dock */}
        {hasStickyDock ? (
          <View style={[styles.stickyBar, { paddingBottom: stickyBottomPad }]}>
            {order.viewer.canAccept || order.viewer.canReject ? (
              <View style={styles.dockColumn} testID="seller-decision-section">
                <Text style={styles.dockHint}>
                  {t('Chấp nhận sẽ khóa tin đăng và toàn bộ đồ vật thành phần cho người mua này.')}
                </Text>
                <View style={styles.rowActions}>
                  {order.viewer.canReject ? (
                    <Pressable
                      testID="reject-reservation-button"
                      disabled={submitting}
                      accessibilityRole="button"
                      accessibilityLabel={t('Từ chối yêu cầu')}
                      onPress={() => {
                        setActionError('');
                        setReasonText('');
                        setRejectSheetOpen(true);
                      }}
                      style={({ pressed }) => [
                        styles.dangerSoftBtn,
                        submitting && styles.disabledBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.dangerSoftBtnText}>{t('Từ chối')}</Text>
                    </Pressable>
                  ) : null}

                  {order.viewer.canAccept ? (
                    <Pressable
                      testID="accept-reservation-button"
                      disabled={submitting}
                      accessibilityRole="button"
                      accessibilityLabel={t('Chấp nhận giữ chỗ')}
                      onPress={handleAcceptPress}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        styles.flex,
                        submitting && styles.disabledBtn,
                        pressed && !submitting && styles.primaryBtnPressed,
                      ]}
                    >
                      <Icon name="check" size={16} color={component.button.primaryFg} />
                      <Text style={styles.primaryBtnText}>{t('Chấp nhận giữ chỗ')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : order.viewer.isSeller && order.status === 'GIU_CHO' ? (
              <View style={styles.dockColumn} testID="start-delivery-section">
                {!order.viewer.canStartDelivery ? (
                  <Text style={styles.dockHint} testID="start-delivery-hint">
                    {t('Cần hai bên thống nhất thời gian và địa điểm hẹn trước khi bấm bắt đầu giao hàng.')}
                  </Text>
                ) : null}
                <View style={styles.rowActions}>
                  {order.viewer.canCancel ? (
                    <Pressable
                      testID="cancel-reservation-button"
                      disabled={submitting}
                      accessibilityRole="button"
                      accessibilityLabel={t('Hủy giữ chỗ')}
                      onPress={() => {
                        setActionError('');
                        setReasonText('');
                        setCancelSheetOpen(true);
                      }}
                      style={({ pressed }) => [
                        styles.dangerSoftBtn,
                        submitting && styles.disabledBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.dangerSoftBtnText}>{t('Hủy giữ chỗ')}</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    testID="start-delivery-button"
                    disabled={!order.viewer.canStartDelivery || submitting}
                    accessibilityRole="button"
                    accessibilityLabel={t('Thông báo bắt đầu giao hàng')}
                    accessibilityState={{ disabled: !order.viewer.canStartDelivery || submitting }}
                    onPress={handleStartDeliveryPress}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      styles.flex,
                      (!order.viewer.canStartDelivery || submitting) && styles.disabledBtn,
                      pressed && order.viewer.canStartDelivery && styles.primaryBtnPressed,
                    ]}
                  >
                    <Icon name="navigation" size={16} color={component.button.primaryFg} />
                    <Text style={styles.primaryBtnText}>{t('Bắt đầu giao hàng')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : order.viewer.isSeller && order.status === 'DANG_GIAO' ? (
              <View style={styles.dockColumn} testID="seller-handover-dock">
                <View style={styles.rowActions}>
                  {order.viewer.canCancel ? (
                    <Pressable
                      testID="cancel-reservation-button"
                      disabled={submitting}
                      accessibilityRole="button"
                      accessibilityLabel={t('Hủy giữ chỗ')}
                      onPress={() => {
                        setActionError('');
                        setReasonText('');
                        setCancelSheetOpen(true);
                      }}
                      style={({ pressed }) => [
                        styles.dangerSoftBtn,
                        submitting && styles.disabledBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.dangerSoftBtnText}>{t('Hủy giữ chỗ')}</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    testID="dock-open-handover-button"
                    accessibilityRole="button"
                    accessibilityLabel={t('Chụp ảnh và báo đã giao')}
                    onPress={() => navigation.navigate('TransactionDetail', { id: order.id })}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      styles.flex,
                      pressed && styles.primaryBtnPressed,
                    ]}
                  >
                    <Icon name="camera" size={16} color={component.button.primaryFg} />
                    <Text style={styles.primaryBtnText}>{t('Chụp ảnh & báo đã giao')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : order.status === 'CHO_XAC_NHAN' ? (
              <View style={styles.dockColumn} testID="post-delivery-dock">
                <Pressable
                  testID="dock-post-delivery-handover-button"
                  accessibilityRole="button"
                  accessibilityLabel={
                    order.viewer.isBuyer ? t('Nhập mã xác nhận nhận hàng') : t('Mở chi tiết bàn giao')
                  }
                  onPress={() => navigation.navigate('TransactionDetail', { id: order.id })}
                  style={({ pressed }) => [
                    order.viewer.isBuyer ? styles.primaryBtn : styles.secondaryBtn,
                    pressed && (order.viewer.isBuyer ? styles.primaryBtnPressed : styles.pressed),
                  ]}
                >
                  <Icon
                    name={order.viewer.isBuyer ? 'check-circle' : 'truck'}
                    size={16}
                    color={order.viewer.isBuyer ? component.button.primaryFg : semantic.color.textPrimary}
                  />
                  <Text
                    style={
                      order.viewer.isBuyer ? styles.primaryBtnText : styles.secondaryBtnText
                    }
                  >
                    {order.viewer.isBuyer ? t('Nhập mã xác nhận nhận hàng') : t('Mở chi tiết bàn giao')}
                  </Text>
                </Pressable>
              </View>
            ) : order.viewer.canCancel ? (
              <View style={styles.dockColumn} testID="cancel-reservation-section">
                {order.status === 'DANG_GIAO' ? (
                  <Text style={styles.dockHint}>
                    {t('Người bán chưa báo đã giao, hai bên vẫn có thể hủy giữ chỗ nếu cần.')}
                  </Text>
                ) : null}
                <View style={styles.rowActions}>
                  {order.viewer.canProposeSchedule ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('Đề xuất lịch hẹn')}
                      onPress={openScheduleSheet}
                      style={({ pressed }) => [
                        styles.secondaryBtn,
                        styles.flex,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {order.scheduleConfirmed ? t('Đổi lịch hẹn') : t('Đề xuất lịch')}
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    testID="cancel-reservation-button"
                    disabled={submitting}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isWithdrawPending ? t('Rút yêu cầu giữ chỗ') : t('Hủy giữ chỗ')
                    }
                    onPress={() => {
                      setActionError('');
                      setReasonText('');
                      setCancelSheetOpen(true);
                    }}
                    style={({ pressed }) => [
                      styles.dangerSoftBtn,
                      !order.viewer.canProposeSchedule && styles.flex,
                      submitting && styles.disabledBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.dangerSoftBtnText}>
                      {isWithdrawPending ? t('Rút yêu cầu giữ chỗ') : t('Hủy giữ chỗ')}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </KeyboardAvoidingView>

      {/* Lucian #305 BottomSheet: Schedule Proposal Form (UC-25) */}
      <BottomSheet
        visible={scheduleSheetOpen}
        onClose={() => setScheduleSheetOpen(false)}
        title={order.scheduleConfirmed ? t('Đề xuất đổi lịch hẹn') : t('Đề xuất lịch giao nhận')}
        subtitle={t('Bên còn lại cần xác nhận để lịch có hiệu lực chung.')}
        footerLabel={submitting ? t('Đang gửi…') : t('Gửi đề xuất lịch')}
        footerDisabled={submitting}
        footerTestID="submit-schedule-proposal-button"
        onFooterPress={() => void handleSubmitSchedule()}
        testID="schedule-proposal-sheet"
      >
        <View style={styles.sheetBody} testID="schedule-proposal-form">
          {actionError ? (
            <InlineBanner testID="schedule-sheet-error" tone="danger" message={actionError} />
          ) : null}
          <View style={styles.chipRow}>
            {timePresets.map((preset) => {
              const active = scheduleTimeText.trim() === preset.value;
              return (
                <Pressable
                  key={preset.label}
                  onPress={() => {
                    setScheduleTimeText(preset.value);
                    setScheduleTimeError('');
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Icon
                    name="clock"
                    size={12}
                    color={active ? semantic.color.accent : semantic.color.textSecondary}
                  />
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <FormField
            testID="schedule-time-input"
            label={t('Thời gian đề xuất')}
            required
            placeholder="YYYY-MM-DD HH:mm"
            helperText={t('Ví dụ: 2026-12-01 18:00')}
            value={scheduleTimeText}
            onChangeText={(text) => {
              setScheduleTimeText(text);
              if (scheduleTimeError) setScheduleTimeError('');
            }}
            error={scheduleTimeError}
            leadingIcon="calendar"
          />

          <FormField
            testID="schedule-location-input"
            label={t('Địa điểm gặp mặt')}
            required
            placeholder={t('Nhập địa điểm trong ĐHQG-HCM / KTX…')}
            value={scheduleLocation}
            onChangeText={(text) => {
              setScheduleLocation(text);
              if (scheduleLocationError) setScheduleLocationError('');
            }}
            error={scheduleLocationError}
            leadingIcon="map-pin"
          />

          <View style={styles.chipRow}>
            {QUICK_MEETING_LOCATIONS.map((key, i) => {
                const loc = systemText(key);
              const active = scheduleLocation === loc;
              return (
                <Pressable
                  key={loc}
                  testID={`schedule-loc-chip-${i}`}
                  onPress={() => {
                    setScheduleLocation(loc);
                    setScheduleLocationError('');
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{loc}</Text>
                </Pressable>
              );
            })}
          </View>

          <FormField
            testID="schedule-note-input"
            label={t('Ghi chú (tùy chọn)')}
            placeholder={t('Ví dụ: Gặp trước cổng bảo vệ')}
            value={scheduleNote}
            onChangeText={setScheduleNote}
          />
        </View>
      </BottomSheet>

      {/* Lucian #305 BottomSheet: Seller Reject Reservation (UC-23 A1) */}
      <BottomSheet
        visible={rejectSheetOpen}
        onClose={() => setRejectSheetOpen(false)}
        title={t('Từ chối yêu cầu giữ chỗ')}
        subtitle={t('Từ chối sẽ không khóa tin đăng hay đồ vật.')}
        testID="reject-reservation-sheet"
        footerSlot={
          <View style={styles.rowActions}>
            <Pressable
              onPress={() => setRejectSheetOpen(false)}
              style={[styles.secondaryBtn, styles.flex]}
            >
              <Text style={styles.secondaryBtnText}>{t('Quay lại')}</Text>
            </Pressable>
            <Pressable
              testID="confirm-reject-reservation-button"
              disabled={submitting}
              onPress={() => void handleConfirmRejectReservation()}
              style={({ pressed }) => [
                styles.dangerPrimaryBtn,
                styles.flex,
                submitting && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.dangerPrimaryBtnText}>
                {submitting ? t('Đang xử lý…') : t('Xác nhận từ chối')}
              </Text>
            </Pressable>
          </View>
        }
      >
        <View style={styles.sheetBody}>
          {actionError ? (
            <InlineBanner testID="reject-sheet-error" tone="danger" message={actionError} />
          ) : null}
          <View style={styles.chipRow}>
            {ORDER_REJECT_REASONS.map((key) => {
                const preset = systemText(key);
              const active = reasonText === preset;
              return (
                <Pressable
                  key={preset}
                  onPress={() => setReasonText(preset)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{preset}</Text>
                </Pressable>
              );
            })}
          </View>
          <FormField
            testID="seller-reject-reason-input"
            label={t('Lý do từ chối (tùy chọn)')}
            placeholder={t('Nhập lý do gửi cho người mua…')}
            multiline
            maxLength={500}
            value={reasonText}
            onChangeText={setReasonText}
            editable={!submitting}
          />
        </View>
      </BottomSheet>

      {/* Lucian #305 BottomSheet: Cancel / Withdraw Reservation (UC-24) */}
      <BottomSheet
        visible={cancelSheetOpen}
        onClose={() => setCancelSheetOpen(false)}
        title={isWithdrawPending ? t('Rút yêu cầu giữ chỗ') : t('Xác nhận hủy giữ chỗ')}
        subtitle={
          isWithdrawPending
            ? t('Yêu cầu đang chờ phản hồi này sẽ bị hủy.')
            : t('Chấm dứt giữ chỗ toàn bộ đồ vật (không tách combo) và cập nhật lại khả dụng.')
        }
        testID="cancel-reservation-sheet"
        footerSlot={
          <View style={styles.rowActions}>
            <Pressable
              onPress={() => setCancelSheetOpen(false)}
              style={[styles.secondaryBtn, styles.flex]}
            >
              <Text style={styles.secondaryBtnText}>{t('Giữ lại')}</Text>
            </Pressable>
            <Pressable
              testID="confirm-cancel-reservation-button"
              disabled={submitting}
              onPress={() => void handleConfirmCancelReservation()}
              style={({ pressed }) => [
                styles.dangerPrimaryBtn,
                styles.flex,
                submitting && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.dangerPrimaryBtnText}>
                {submitting
                  ? t('Đang xử lý…')
                  : isWithdrawPending
                    ? t('Rút yêu cầu')
                    : t('Hủy giữ chỗ')}
              </Text>
            </Pressable>
          </View>
        }
      >
        <View style={styles.sheetBody}>
          {actionError ? (
            <InlineBanner testID="cancel-sheet-error" tone="danger" message={actionError} />
          ) : null}
          <View style={styles.cancelContextBox} testID="cancel-sheet-delivery-state">
            <View style={styles.hintLine}>
              <Icon name="navigation" size={14} color={semantic.color.textSecondary} />
              <Text style={styles.hintText}>{t('Trạng thái giao hàng:')} {deliveryStateLabel}</Text>
            </View>
            <View style={styles.hintLine}>
              <Icon name="package" size={14} color={semantic.color.textSecondary} />
              <Text style={styles.hintText}>
                {t('Đồ vật:')} {order.items.length} {t('món')}
                {order.items.length >= 2 ? t(' (hủy nguyên bộ combo)') : ''}
              </Text>
            </View>
          </View>
          <View style={styles.chipRow}>
            {ORDER_CANCEL_REASONS.map((key) => {
                const preset = systemText(key);
              const active = reasonText === preset;
              return (
                <Pressable
                  key={preset}
                  onPress={() => setReasonText(preset)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{preset}</Text>
                </Pressable>
              );
            })}
          </View>
          <FormField
            testID="cancel-reason-input"
            label={t('Lý do hủy (tùy chọn)')}
            placeholder={t('Nhập lý do để thông báo cho đối tác…')}
            multiline
            maxLength={500}
            value={reasonText}
            onChangeText={setReasonText}
            editable={!submitting}
          />
        </View>
      </BottomSheet>

      {/* Lucian #305 BottomSheet: Reject Schedule Proposal (UC-25 A1) */}
      <BottomSheet
        visible={Boolean(rejectProposalId)}
        onClose={() => setRejectProposalId(null)}
        title={t('Chưa đồng ý lịch hẹn này')}
        subtitle={t('Giữ chỗ vẫn giữ nguyên hiệu lực để hai bên thống nhất khung giờ khác.')}
        testID="reject-schedule-sheet"
        footerSlot={
          <View style={styles.rowActions}>
            <Pressable
              testID="confirm-reject-schedule-button"
              disabled={submitting}
              onPress={() => void handleConfirmRejectProposal(false)}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.flex,
                submitting && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.secondaryBtnText}>
                {submitting ? t('Đang gửi…') : t('Chỉ phản hồi')}
              </Text>
            </Pressable>
            <Pressable
              testID="reject-and-counter-propose-button"
              disabled={submitting}
              onPress={() => void handleConfirmRejectProposal(true)}
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.flex,
                submitting && styles.disabledBtn,
                pressed && styles.primaryBtnPressed,
              ]}
            >
              <Text style={styles.primaryBtnText}>{t('Đề xuất lịch khác')}</Text>
            </Pressable>
          </View>
        }
      >
        <View style={styles.sheetBody}>
          {actionError ? (
            <InlineBanner testID="reject-schedule-sheet-error" tone="danger" message={actionError} />
          ) : null}
          <View style={styles.chipRow}>
            {SCHEDULE_REJECT_REASONS.map((key) => {
                const preset = systemText(key);
              const active = scheduleRejectReason === preset;
              return (
                <Pressable
                  key={preset}
                  onPress={() => setScheduleRejectReason(preset)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{preset}</Text>
                </Pressable>
              );
            })}
          </View>
          <FormField
            testID="schedule-reject-reason-input"
            label={t('Lý do chưa phù hợp (tùy chọn)')}
            placeholder={t('Ví dụ: Mình có lịch học, hẹn sau 18h nhé…')}
            multiline
            maxLength={300}
            value={scheduleRejectReason}
            onChangeText={setScheduleRejectReason}
            editable={!submitting}
          />
        </View>
      </BottomSheet>

      {/* P3-04 BottomSheets: Create / Edit Review (UC-30 / UC-31) & Delete Confirmation (UC-32) */}
      {orderReviewState ? (
        <ReviewFormSheet
          visible={reviewSheetMode !== null}
          mode={reviewSheetMode ?? 'create'}
          orderReviewState={orderReviewState}
          submitting={reviewSubmitting}
          onClose={() => setReviewSheetMode(null)}
          onSubmitCreate={handleCreateReview}
          onSubmitEdit={handleEditReview}
          onRefreshState={handleRefreshReviewState}
        />
      ) : null}

      {orderReviewState?.review ? (
        <DeleteReviewSheet
          visible={deleteReviewSheetOpen}
          review={orderReviewState.review}
          withinReviewWindow={orderReviewState.withinReviewWindow}
          daysRemaining={orderReviewState.daysRemaining}
          submitting={reviewSubmitting}
          onClose={() => setDeleteReviewSheetOpen(false)}
          onConfirmDelete={handleDeleteReview}
          onRefreshState={handleRefreshReviewState}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
  },
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: primitive.space[6],
    gap: primitive.space[2.5],
    backgroundColor: semantic.color.bgSurface,
  },
  scrollView: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  scrollContent: {
    paddingBottom: primitive.space[6],
  },
  topNoticesWrap: {
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    paddingBottom: primitive.space[1],
    gap: primitive.space[2.5],
  },
  restrictedWrap: {
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
  },
  section: {
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3.5 as keyof typeof primitive.space] ?? 14,
    gap: primitive.space[2.5],
  },
  sectionGap: {
    height: primitive.space[2],
    backgroundColor: semantic.color.bgCanvas,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  roleChip: {
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
  },
  roleChipText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  timestampsLine: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  listingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  listingThumb: {
    width: 64,
    height: 64,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgTrack,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  listingThumbPlaceholder: {
    width: 64,
    height: 64,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listingTitle: {
    ...semantic.type.cardTitle,
  },
  priceBlock: {
    marginTop: primitive.space[1],
    gap: 2,
  },
  priceBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  price: {
    ...semantic.type.price,
    color: semantic.color.accent,
  },
  priceFree: {
    color: semantic.color.freeFg,
  },
  listedPriceText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  counterpartyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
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
  counterpartyNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  counterpartyName: {
    ...semantic.type.cardTitle,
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
  counterpartyMetrics: {
    alignItems: 'flex-end',
    gap: 3,
  },
  reputationScoreText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  buyerHintBox: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.md,
    padding: primitive.space[3],
    gap: primitive.space[1.5],
  },
  hintLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2],
  },
  hintText: {
    flex: 1,
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
  },
  caption: {
    ...semantic.type.caption,
  },
  itemsList: {
    gap: 0,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
    paddingVertical: primitive.space[2.5],
  },
  itemThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: semantic.color.bgSubtle,
  },
  itemThumbPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemName: {
    ...semantic.type.cardTitle,
  },
  proposalBox: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    padding: primitive.space[3.5 as keyof typeof primitive.space] ?? 14,
    gap: primitive.space[2.5],
  },
  proposalAuthor: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
    flex: 1,
  },
  proposalDetails: {
    gap: primitive.space[1.5],
  },
  proposalValue: {
    flex: 1,
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.medium,
  },
  waitingText: {
    ...semantic.type.caption,
    color: semantic.color.warning,
    fontWeight: primitive.fontWeight.semibold,
  },
  scheduleTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    backgroundColor: semantic.color.accentSoft,
    paddingHorizontal: component.button.paddingX,
  },
  scheduleTriggerText: {
    ...semantic.type.label,
    color: semantic.color.accent,
  },
  historyWrap: {
    paddingTop: primitive.space[1],
    gap: primitive.space[1.5],
  },
  historyHeading: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[2],
  },
  historyTime: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.medium,
  },
  stickyBar: {
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
  },
  dockColumn: {
    gap: primitive.space[2],
  },
  dockHint: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    backgroundColor: component.button.primaryBg,
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    paddingHorizontal: component.button.paddingX,
  },
  primaryBtnPressed: {
    backgroundColor: component.button.primaryPressedBg,
  },
  primaryBtnText: {
    fontSize: primitive.fontSize.base,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.primaryFg,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    borderWidth: 1,
    borderColor: component.button.secondaryBorder,
    backgroundColor: component.button.secondaryBg,
    paddingHorizontal: primitive.space[3.5 as keyof typeof primitive.space] ?? 14,
  },
  secondaryBtnText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.secondaryFg,
  },
  dangerSoftBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: component.button.destructiveSoftBg,
    paddingHorizontal: primitive.space[4],
  },
  dangerSoftBtnText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.destructiveFg,
  },
  dangerPrimaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    backgroundColor: component.button.destructiveBg,
    paddingHorizontal: component.button.paddingX,
  },
  dangerPrimaryBtnText: {
    fontSize: primitive.fontSize.base,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
  },
  sheetBody: {
    gap: primitive.space[3],
  },
  cancelContextBox: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.md,
    padding: primitive.space[3],
    gap: primitive.space[1.5],
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    minHeight: component.chip.height,
    backgroundColor: component.chip.bg,
    borderWidth: 1,
    borderColor: component.chip.border,
    borderRadius: component.chip.radius,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1],
  },
  chipActive: {
    backgroundColor: component.chip.activeBg,
    borderColor: component.chip.activeBorder,
  },
  chipText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  chipTextActive: {
    color: component.chip.activeFg,
    fontWeight: primitive.fontWeight.semibold,
  },
  sellerOtpHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  sellerOtpTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  sellerOtpIconBadge: {
    width: 28,
    height: 28,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sellerOtpTitle: {
    ...semantic.type.sectionTitle,
  },
  otpEyeBtn: {
    width: 32,
    height: 32,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sellerOtpCodeBox: {
    backgroundColor: semantic.color.bgWarmTint,
    borderWidth: 1.5,
    borderColor: semantic.color.accentBorder,
    borderRadius: primitive.radius.lg,
    paddingHorizontal: primitive.space[4],
    paddingVertical: primitive.space[3],
    alignItems: 'center',
    gap: primitive.space[1],
  },
  sellerOtpCodeText: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    letterSpacing: 4,
    color: semantic.color.textPrimary,
  },
  sellerOtpCodeHint: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
    textAlign: 'center',
  },
  sellerOtpLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[3],
  },
  disabledBtn: {
    opacity: primitive.opacity.disabled,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
