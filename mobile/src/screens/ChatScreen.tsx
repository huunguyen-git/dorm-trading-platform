import { locale, translate, useTranslation } from '../i18n';
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaInsetsContext, SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { Nav, RootStack } from '../navigation';
import { MediaImage } from '../components/MediaImage';
import { resolveUserRestriction, useSession } from '../auth/session';
import { useChat } from '../chat/store';
import { useConversationRefresh } from '../chat/useConversationRefresh';
import type {
  ChatMessage,
  ConversationLoadOptions,
  ListingStatus,
  OfferStatus,
  PendingOutgoingMessage,
  RestrictionReason,
} from '../chat/types';
import { Action, Notice, ui } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { Icon, StatusIndicator, Toast, UserAvatar, type StatusTone, type ToastTone } from '../components/ui';
import { component, primitive, semantic } from '../theme';

const EMPTY_PENDING: PendingOutgoingMessage[] = [];
const MAX_OFFER_NOTE_LENGTH = 1000;
const POST_DELIVERY_DETAIL_STATUSES = new Set(['CHO_XAC_NHAN', 'CHO_XU_LY']);

type TimelineItem =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'pending'; pending: PendingOutgoingMessage };

function formatChatTime(iso?: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const dd = pad(date.getDate());
  const MM = pad(date.getMonth() + 1);
  return `${hh}:${mm} ${dd}/${MM}`;
}

function parsePositiveIntegerPrice(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num)) {
    return null;
  }
  return num;
}

function validateOfferAmount(raw: string, listingPrice: number | null): { price?: number; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: translate('Vui lòng nhập mức giá đề nghị.') };
  }
  const parsed = parsePositiveIntegerPrice(trimmed);
  if (parsed === null) {
    return {
      error:
        translate('Mức giá đề nghị phải là số nguyên VND hợp lệ (chỉ nhập chữ số, không dùng dấu chấm hoặc dấu phẩy).'),
    };
  }
  if (parsed <= 0) {
    return { error: translate('Mức giá đề nghị phải lớn hơn 0 ₫.') };
  }
  if (listingPrice != null && parsed > listingPrice) {
    return {
      error: translate('Mức giá đề nghị không được cao hơn giá niêm yết ({0} ₫).', listingPrice.toLocaleString(locale())),
    };
  }
  return { price: parsed };
}

function getRestrictionMessage(
  reason: RestrictionReason,
  canSendMessage?: boolean,
): string | null {
  switch (reason) {
    case 'COUNTERPARTY_RESTRICTED':
      return translate('Tài khoản của đối phương hiện đang bị khóa hoặc hạn chế giao dịch. Tính năng nhắn tin và thương lượng đã bị khóa.');
    case 'LISTING_NOT_AVAILABLE':
      if (canSendMessage) {
        return translate('Tin đăng đang được giữ chỗ nên tạm khóa thương lượng giá. Bạn vẫn có thể nhắn tin trao đổi thông thường.');
      }
      return translate('Tin đăng không còn ở trạng thái công khai. Lịch sử hội thoại được giữ ở chế độ chỉ đọc.');
    case 'FREE_LISTING_NO_NEGOTIATION':
      return translate('Tin đăng cho tặng miễn phí (0đ) không hỗ trợ thương lượng giá. Bạn vẫn có thể nhắn tin trao đổi thông thường.');
    case 'ACCOUNT_RESTRICTED':
      return translate('Tài khoản của bạn đang bị khóa hoặc hạn chế giao dịch.');
    default:
      return null;
  }
}

function renderOfferStatusLabel(status: OfferStatus | null): { label: string; bg: string; fg: string } {
  switch (status) {
    case 'DA_DONG_Y':
      return {
        label: translate('Đã đồng ý giá'),
        bg: semantic.color.successSoft,
        fg: semantic.color.success,
      };
    case 'DA_TU_CHOI':
      return {
        label: translate('Đã từ chối'),
        bg: semantic.color.dangerSoft,
        fg: semantic.color.danger,
      };
    case 'DA_THAY_THE':
      return {
        label: translate('Đã thay thế'),
        bg: semantic.color.bgTrack,
        fg: semantic.color.textSecondary,
      };
    case 'CHO_PHAN_HOI':
    default:
      return {
        label: translate('Đang chờ phản hồi'),
        bg: semantic.color.warningSoft,
        fg: semantic.color.warning,
      };
  }
}

function getListingStatusBadge(
  status: ListingStatus | null | undefined,
): { label: string; tone: StatusTone } | null {
  switch (status) {
    case 'CONG_KHAI':
      return { label: translate('Đang mở'), tone: 'success' };
    case 'GIU_CHO':
      return { label: translate('Đang giữ chỗ'), tone: 'warning' };
    case 'DA_RUT':
      return { label: translate('Đã rút'), tone: 'neutral' };
    case 'HET_HAN':
      return { label: translate('Hết hạn'), tone: 'danger' };
    case 'KET_THUC':
      return { label: translate('Đã kết thúc'), tone: 'neutral' };
    case 'AN':
      return { label: translate('Đang ẩn'), tone: 'danger' };
    default:
      return null;
  }
}

function getOrderBannerCopy(
  status: string | null | undefined,
  isBuyer: boolean,
): { title: string; ctaLabel: string; tone: 'warning' | 'success' | 'accent' } {
  if (status === 'YEU_CAU') {
    return isBuyer
      ? {
          title: translate('Đã gửi yêu cầu giữ chỗ · Chờ người bán duyệt'),
          ctaLabel: translate('Xem yêu cầu giữ chỗ'),
          tone: 'warning',
        }
      : {
          title: translate('Người mua đã gửi yêu cầu giữ chỗ'),
          ctaLabel: translate('Xem & duyệt giữ chỗ'),
          tone: 'warning',
        };
  }
  if (status === 'DANG_GIAO') {
    return {
      title: translate('Đang giao nhận · Hẹn gặp bàn giao'),
      ctaLabel: translate('Mở đơn hàng'),
      tone: 'accent',
    };
  }
  if (status === 'CHO_XAC_NHAN' || status === 'CHO_XU_LY') {
    return {
      title: translate('Đã báo giao · Chờ xác nhận hoàn tất'),
      ctaLabel: translate('Mở giao dịch'),
      tone: 'accent',
    };
  }
  return {
    title: translate('Đã giữ chỗ · Sẵn sàng hẹn giao nhận'),
    ctaLabel: translate('Mở đơn hàng'),
    tone: 'success',
  };
}

function computeQuickOffers(listingPrice: number | null | undefined): { label: string; amount: number }[] {
  if (typeof listingPrice !== 'number' || !Number.isFinite(listingPrice) || listingPrice < 10000) {
    return [];
  }
  const presets = [
    { label: '-5%', ratio: 0.95 },
    { label: '-10%', ratio: 0.9 },
    { label: '-15%', ratio: 0.85 },
  ];
  const seen = new Set<number>();
  const result: { label: string; amount: number }[] = [];
  for (const preset of presets) {
    const raw = Math.floor((listingPrice * preset.ratio) / 1000) * 1000;
    if (raw > 0 && raw < listingPrice && !seen.has(raw)) {
      seen.add(raw);
      result.push({ label: preset.label, amount: raw });
    }
  }
  return result;
}

function computeCounterQuickOffers(
  incomingOfferPrice: number | null | undefined,
  listingPrice: number | null | undefined,
): { label: string; amount: number }[] {
  if (
    typeof incomingOfferPrice !== 'number' ||
    typeof listingPrice !== 'number' ||
    !Number.isFinite(incomingOfferPrice) ||
    !Number.isFinite(listingPrice) ||
    incomingOfferPrice <= 0 ||
    incomingOfferPrice >= listingPrice
  ) {
    return [];
  }
  const midpoint = Math.round(((incomingOfferPrice + listingPrice) / 2) / 1000) * 1000;
  const higherStep = Math.round(((midpoint + listingPrice) / 2) / 1000) * 1000;
  const candidates: { label: string; amount: number }[] = [
    { label: translate('Mức giữa'), amount: midpoint },
    { label: translate('Nhích nhẹ'), amount: higherStep },
    { label: translate('Giá niêm yết'), amount: listingPrice },
  ];
  const seen = new Set<number>();
  const result: { label: string; amount: number }[] = [];
  for (const item of candidates) {
    if (item.amount > incomingOfferPrice && item.amount <= listingPrice && !seen.has(item.amount)) {
      seen.add(item.amount);
      result.push(item);
    }
  }
  return result;
}

function formatOfferDeltaHint(
  rawInput: string,
  listingPrice: number | null | undefined,
): { text: string; tone: 'success' | 'warning' | 'neutral' } | null {
  const parsed = parsePositiveIntegerPrice(rawInput);
  if (
    parsed === null ||
    parsed <= 0 ||
    typeof listingPrice !== 'number' ||
    !Number.isFinite(listingPrice) ||
    listingPrice <= 0 ||
    parsed > listingPrice
  ) {
    return null;
  }
  if (parsed === listingPrice) {
    return { text: translate('Bằng giá niêm yết'), tone: 'neutral' };
  }
  const diff = listingPrice - parsed;
  const pct = Math.round((diff / listingPrice) * 100);
  if (pct >= 50) {
    return {
      text: translate('Thấp hơn giá niêm yết {0} ₫ (-{1}%) · Kiểm tra lại số 0 nếu nhập nhầm', diff.toLocaleString(locale()), pct),
      tone: 'warning',
    };
  }
  return {
    text: translate('Thấp hơn giá niêm yết {0} ₫ (-{1}%)', diff.toLocaleString(locale()), pct),
    tone: 'success',
  };
}

export default function ChatScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<RootStack, 'Chat'>>();
  const { conversationId, autoOpenOffer } = params;
  const insets = useContext(SafeAreaInsetsContext);
  const bottomPad = Math.max(insets?.bottom ?? 0, primitive.space[3]);

  const user = useSession((s) => s.user);
  const restriction = useSession((s) => s.restriction);
  const restrictionDismissed = useSession((s) => s.restrictionDismissed);
  const hasVisibleRestriction = Boolean(
    restriction ?? (restrictionDismissed ? null : resolveUserRestriction(user)),
  );
  const detail = useChat((s) => s.detailsById[conversationId]);
  const pendingMessages = useChat(
    (s) => s.pendingMessagesByConversation[conversationId] ?? EMPTY_PENDING,
  );
  const storeError = useChat((s) => s.error);
  const loadConversationDetail = useChat((s) => s.loadConversationDetail);
  const loadOlderMessages = useChat((s) => s.loadOlderMessages);
  const loadingOlderMessages = useChat((s) => s.loadingOlderMessages[conversationId]);
  const sendMessage = useChat((s) => s.sendMessage);
  const retryMessage = useChat((s) => s.retryMessage);
  const dismissPendingMessage = useChat((s) => s.dismissPendingMessage);
  const createOffer = useChat((s) => s.createOffer);
  const respondToOffer = useChat((s) => s.respondToOffer);
  const clearError = useChat((s) => s.clearError);

  const [messageInput, setMessageInput] = useState('');
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [offerPriceInput, setOfferPriceInput] = useState('');
  const [offerNoteInput, setOfferNoteInput] = useState('');
  const [activeCounterMessageId, setActiveCounterMessageId] = useState<string | null>(null);
  const [counterPriceInput, setCounterPriceInput] = useState('');
  const [responseNoteInput, setResponseNoteInput] = useState('');
  const [localError, setLocalError] = useState('');
  const [submittingOffer, setSubmittingOffer] = useState(false);
  const [respondingMessageId, setRespondingMessageId] = useState<string | null>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [toast, setToast] = useState<{ message: string; tone: ToastTone; seq: number } | null>(
    null,
  );

  const shellRef = useRef<ComponentRef<typeof View> | null>(null);
  const autoOpenedOfferRef = useRef(false);

  const showToast = useCallback((message: string, tone: ToastTone = 'success') => {
    setToast((prev) => ({ message, tone, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  const sendingTextRef = useRef(false);
  const submittingOfferRef = useRef(false);
  const respondingOfferRef = useRef(false);
  const flatListRef = useRef<FlatList<TimelineItem>>(null);
  const nearBottom = useRef(true);
  const lastScrollStateRef = useRef<{
    conversationId: string;
    lastKey: string | undefined;
    count: number;
    hasScrolledInitial: boolean;
  }>({
    conversationId,
    lastKey: undefined,
    count: 0,
    hasScrolledInitial: false,
  });

  const timelineItems = useMemo<TimelineItem[]>(() => {
    const delivered: TimelineItem[] = (detail?.messages ?? []).map((message) => ({
      kind: 'message',
      message,
    }));
    const pending: TimelineItem[] = pendingMessages.map((pendingItem) => ({
      kind: 'pending',
      pending: pendingItem,
    }));
    return [...delivered, ...pending];
  }, [detail?.messages, pendingMessages]);
  const newestItem = timelineItems.at(-1);
  const newestKey = newestItem?.kind === 'message' ? newestItem.message.id : newestItem?.pending.clientMessageId;
  const timelineCount = timelineItems.length;

  const loadDetail = useCallback(
    (options: ConversationLoadOptions) => loadConversationDetail(conversationId, options),
    [conversationId, loadConversationDetail],
  );
  const clearRefreshError = useCallback(() => {
    setLocalError('');
    clearError();
  }, [clearError]);
  const { refreshing, refresh } = useConversationRefresh(loadDetail, clearRefreshError);

  const currentUserId = detail?.currentUserId ?? user?.id ?? '';
  const isBuyer = Boolean(detail && currentUserId && detail.buyerId === currentUserId);
  const isSeller = Boolean(detail && currentUserId && detail.sellerId === currentUserId);
  const isFreeListing =
    detail?.listingType === 'CHO_TANG' ||
    detail?.listingPrice === 0 ||
    detail?.restrictionReason === 'FREE_LISTING_NO_NEGOTIATION';
  const isCallerMember =
    Boolean(user?.roles.includes('MEMBER')) &&
    user?.accountStatus !== 'BI_KHOA' &&
    !restriction;
  const canSendMessage = Boolean(detail && detail.canSendMessage && isCallerMember);
  const canMakeOffer = Boolean(
    detail?.canMakeOffer && detail.listingPrice != null && !isFreeListing && isCallerMember,
  );
  const isCounterpartyRestricted = Boolean(
    detail?.counterpartyRestricted ||
      (detail?.counterpartyStatus && detail.counterpartyStatus !== 'HOAT_DONG') ||
      detail?.restrictionReason === 'COUNTERPARTY_RESTRICTED',
  );
  const restrictionBanner =
    getRestrictionMessage(detail?.restrictionReason ?? null, detail?.canSendMessage) ||
    (isCounterpartyRestricted ? getRestrictionMessage('COUNTERPARTY_RESTRICTED') : null);

  const reservationNotice =
    detail?.agreedPrice != null
      ? detail.reservationNotice ||
        t('Đã ghi nhận mức giá thỏa thuận. Lưu ý: Đồng ý giá chưa phải là giữ chỗ hàng, bạn cần gửi yêu cầu giữ chỗ để chính thức giữ đồ.')
      : null;

  const canBuyerReserve = Boolean(
    detail &&
      isBuyer &&
      detail.listingId &&
      !detail.activeOrderId &&
      (detail.canReserve ?? (detail.listingStatus === 'CONG_KHAI' && !isCounterpartyRestricted)) &&
      isCallerMember,
  );

  const priceSavings =
    detail?.listingPrice != null &&
    detail?.agreedPrice != null &&
    detail.agreedPrice < detail.listingPrice
      ? detail.listingPrice - detail.agreedPrice
      : 0;

  const quickOffers = useMemo(
    () => computeQuickOffers(detail?.listingPrice),
    [detail?.listingPrice],
  );

  const counterpartyAvatar = isBuyer ? detail?.seller?.avatarUrl : detail?.buyer?.avatarUrl;
  const listingStatusBadge = getListingStatusBadge(detail?.listingStatus ?? detail?.listing?.status);
  const orderBannerCopy = detail?.activeOrderId
    ? getOrderBannerCopy(detail.activeOrderStatus, isBuyer)
    : null;

  useEffect(() => {
    autoOpenedOfferRef.current = false;
    setMessageInput('');
    setShowOfferForm(false);
    setOfferPriceInput('');
    setOfferNoteInput('');
    setActiveCounterMessageId(null);
    setCounterPriceInput('');
    setResponseNoteInput('');
    setLocalError('');
    setToast(null);
  }, [conversationId]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        setToast(null);
      };
    }, []),
  );

  const measureShellOffset = useCallback(() => {
    if (Platform.OS === 'ios') return;
    shellRef.current?.measureInWindow?.((_x: number, y: number) => {
      if (typeof y === 'number' && Number.isFinite(y) && y >= 0) {
        setKeyboardOffset(Math.round(y));
      }
    });
  }, []);

  useEffect(() => {
    if (Platform.OS === 'ios' || typeof Keyboard?.addListener !== 'function') return;
    const sub = Keyboard.addListener('keyboardDidShow', measureShellOffset);
    return () => sub.remove();
  }, [measureShellOffset]);

  useEffect(() => {
    autoOpenedOfferRef.current = false;
  }, [autoOpenOffer]);

  useEffect(() => {
    if (autoOpenOffer && canMakeOffer && !autoOpenedOfferRef.current) {
      autoOpenedOfferRef.current = true;
      setShowOfferForm(true);
    }
  }, [conversationId, autoOpenOffer, canMakeOffer]);

  useEffect(() => {
    const prev = lastScrollStateRef.current;
    const isNewConversation = prev.conversationId !== conversationId;
    const hasScrolledInitial = isNewConversation ? false : prev.hasScrolledInitial;
    const shouldScroll = newestKey !== undefined &&
      (!hasScrolledInitial ||
        (timelineCount > prev.count && newestKey !== prev.lastKey && nearBottom.current));

    lastScrollStateRef.current = {
      conversationId,
      lastKey: newestKey,
      count: timelineCount,
      hasScrolledInitial: hasScrolledInitial || shouldScroll,
    };

    if (shouldScroll) {
      flatListRef.current?.scrollToEnd?.({ animated: true });
    }
  }, [conversationId, newestKey, timelineCount]);

  const handleOpenListing = () => {
    if (!detail?.listingId) return;
    navigation.navigate('Listing', { id: detail.listingId });
  };

  const handleReserveFromChat = () => {
    if (!detail?.listingId || !canBuyerReserve) return;
    navigation.navigate('ReservationRequest', {
      listingId: detail.listingId,
      ...(detail.agreedPrice != null && !isFreeListing
        ? { agreedPriceVnd: detail.agreedPrice }
        : {}),
    });
  };

  const handleOpenActiveOrder = () => {
    if (!detail?.activeOrderId) return;
    if (detail.activeOrderStatus && POST_DELIVERY_DETAIL_STATUSES.has(detail.activeOrderStatus)) {
      navigation.navigate('TransactionDetail', { id: detail.activeOrderId });
      return;
    }
    navigation.navigate('OrderDetail', { id: detail.activeOrderId });
  };

  const handleSendText = async () => {
    if (sendingTextRef.current) return;
    setLocalError('');
    clearError();
    if (!canSendMessage) {
      setLocalError(
        restrictionBanner || t('Không thể gửi tin nhắn trong trạng thái hội thoại hiện tại.'),
      );
      return;
    }
    const content = messageInput.trim();
    if (!content) {
      setLocalError(t('Nội dung tin nhắn không được để trống.'));
      return;
    }
    if (content.length > 2000) {
      setLocalError(t('Nội dung tin nhắn không được vượt quá 2000 ký tự.'));
      return;
    }
    sendingTextRef.current = true;
    setMessageInput('');
    try {
      await sendMessage(conversationId, content);
    } catch (err: any) {
      setLocalError(err?.message || t('Gửi tin nhắn thất bại.'));
    } finally {
      sendingTextRef.current = false;
    }
  };

  const handleRetryMessage = async (clientMessageId: string) => {
    setLocalError('');
    clearError();
    try {
      await retryMessage(conversationId, clientMessageId);
    } catch (err: any) {
      setLocalError(err?.message || t('Gửi lại tin nhắn thất bại.'));
    }
  };

  const handleCreateOffer = async () => {
    if (submittingOfferRef.current || submittingOffer) return;
    setLocalError('');
    clearError();
    if (!canMakeOffer) {
      setLocalError(
        restrictionBanner || t('Không thể gửi đề nghị giá cho tin đăng này.'),
      );
      return;
    }
    const validation = validateOfferAmount(offerPriceInput, detail?.listingPrice ?? null);
    if (validation.error || validation.price === undefined) {
      setLocalError(validation.error || t('Mức giá đề nghị không hợp lệ.'));
      return;
    }
    if (offerNoteInput.trim().length > MAX_OFFER_NOTE_LENGTH) {
      setLocalError(t('Ghi chú kèm đề nghị giá không được vượt quá 1000 ký tự.'));
      return;
    }

    submittingOfferRef.current = true;
    setSubmittingOffer(true);
    try {
      await createOffer(conversationId, {
        offeredPrice: validation.price,
        note: offerNoteInput.trim() || undefined,
      });
      setOfferPriceInput('');
      setOfferNoteInput('');
      setShowOfferForm(false);
      showToast(t('Đã gửi đề nghị giá {0} ₫', validation.price.toLocaleString(locale())), 'info');
    } catch (err: any) {
      setLocalError(err?.message || t('Không thể gửi đề nghị giá.'));
    } finally {
      submittingOfferRef.current = false;
      setSubmittingOffer(false);
    }
  };

  const handleRespondOffer = async (
    messageId: string,
    action: 'ACCEPT' | 'REJECT' | 'COUNTER',
    targetOfferPrice?: number | null,
  ) => {
    if (respondingOfferRef.current || respondingMessageId !== null) return;
    setLocalError('');
    clearError();

    let counterPrice: number | undefined;
    if (action === 'COUNTER') {
      const validation = validateOfferAmount(counterPriceInput, detail?.listingPrice ?? null);
      if (validation.error || validation.price === undefined) {
        setLocalError(validation.error || t('Mức giá đề xuất lại không hợp lệ.'));
        return;
      }
      counterPrice = validation.price;
    }
    if (responseNoteInput.trim().length > MAX_OFFER_NOTE_LENGTH) {
      setLocalError(t('Ghi chú phản hồi đề nghị giá không được vượt quá 1000 ký tự.'));
      return;
    }

    respondingOfferRef.current = true;
    setRespondingMessageId(messageId);
    try {
      await respondToOffer(conversationId, messageId, {
        action,
        counterPrice,
        note: responseNoteInput.trim() || undefined,
      });
      setActiveCounterMessageId(null);
      setCounterPriceInput('');
      setResponseNoteInput('');
      if (action === 'ACCEPT') {
        showToast(
          targetOfferPrice
            ? t('Đã chốt giá {0} ₫!', targetOfferPrice.toLocaleString(locale()))
            : t('Đã chấp nhận mức giá thỏa thuận!'),
          'success',
        );
      } else if (action === 'REJECT') {
        showToast(t('Đã từ chối đề nghị giá.'), 'info');
      } else if (counterPrice != null) {
        showToast(t('Đã gửi đề xuất giá mới {0} ₫', counterPrice.toLocaleString(locale())), 'info');
      }
    } catch (err: any) {
      setLocalError(err?.message || t('Không thể phản hồi đề nghị giá.'));
    } finally {
      respondingOfferRef.current = false;
      setRespondingMessageId(null);
    }
  };

  const renderTimelineItem = ({ item }: { item: TimelineItem }) => {
    if (item.kind === 'pending') {
      const pending = item.pending;
      const pendingTime = formatChatTime(pending.createdAt);
      return (
        <View
          testID={`pending-message-${pending.clientMessageId}`}
          style={[styles.messageBubble, styles.myBubble, styles.myMessageAlign, styles.pendingBubble]}
        >
          <Text style={styles.messageText}>{pending.content}</Text>
          {pendingTime ? (
            <Text style={styles.timestampText} testID={`pending-time-${pending.clientMessageId}`}>
              {pendingTime}
            </Text>
          ) : null}
          {pending.status === 'sending' ? (
            <Text style={styles.pendingStatusText}>{t('Đang gửi...')}</Text>
          ) : (
            <View style={styles.failedRow}>
              <Text style={styles.failedStatusText}>
                {t('Gửi thất bại')}{pending.error ? `: ${pending.error}` : ''}
              </Text>
              <View style={styles.offerButtonsRow}>
                {pending.retryable !== false ? (
                  <Action
                    secondary
                    compact
                    title={t('Thử gửi lại')}
                    testID={`retry-message-${pending.clientMessageId}`}
                    onPress={() => void handleRetryMessage(pending.clientMessageId)}
                  />
                ) : null}
                <Action
                  secondary
                  compact
                  title={t('Xóa')}
                  testID={`dismiss-message-${pending.clientMessageId}`}
                  onPress={() => dismissPendingMessage(conversationId, pending.clientMessageId)}
                />
              </View>
            </View>
          )}
        </View>
      );
    }

    const msg = item.message;
    const isMine = msg.senderId === currentUserId;
    const isOffer = msg.type === 'DE_NGHI_GIA' || msg.messageType === 'DE_NGHI_GIA';
    const canUserRespond =
      Boolean(msg.canRespond) &&
      msg.offerStatus === 'CHO_PHAN_HOI' &&
      msg.senderId !== currentUserId &&
      canMakeOffer;
    const createdTime = formatChatTime(msg.createdAt);

    if (isOffer) {
      const statusBadge = renderOfferStatusLabel(msg.offerStatus);
      const isAcceptedOffer = msg.offerStatus === 'DA_DONG_Y';
      const isCurrentAgreedOffer =
        isAcceptedOffer && (!detail?.agreedOfferId || msg.id === detail.agreedOfferId);
      const showInlineReserveCta = isCurrentAgreedOffer && isBuyer && canBuyerReserve;
      const isCounterOpen = activeCounterMessageId === msg.id;
      const isResponding = respondingMessageId === msg.id;
      const respondedTime = formatChatTime(msg.respondedAt);
      const counterQuickOffers = isCounterOpen
        ? computeCounterQuickOffers(msg.offeredPrice, detail?.listingPrice)
        : [];
      const counterDeltaHint = isCounterOpen
        ? formatOfferDeltaHint(counterPriceInput, detail?.listingPrice)
        : null;

      return (
        <View
          testID={`offer-card-${msg.id}`}
          style={[
            styles.offerCard,
            isAcceptedOffer && styles.offerCardAccepted,
            isMine ? styles.myMessageAlign : styles.theirMessageAlign,
          ]}
        >
          <View style={styles.offerHeader}>
            <View style={styles.offerTitleRow}>
              <Icon
                name={isAcceptedOffer ? 'check-circle' : 'tag'}
                size={14}
                color={isAcceptedOffer ? semantic.color.success : semantic.color.accent}
              />
              <Text
                style={[styles.offerTitle, isAcceptedOffer && styles.offerTitleAccepted]}
                numberOfLines={1}
              >
                {t('Đề nghị giá ·')} {msg.senderName}
              </Text>
            </View>
            <View style={[styles.badge, { backgroundColor: statusBadge.bg }]}>
              <Text style={[styles.badgeText, { color: statusBadge.fg }]}>{statusBadge.label}</Text>
            </View>
          </View>

          <Text style={styles.offerAmount} testID={`offer-amount-${msg.id}`}>
            {(msg.offeredPrice ?? 0).toLocaleString(locale())} ₫
          </Text>

          {msg.content && msg.content.trim().length > 0 ? (
            <Text style={styles.offerContent} testID={`offer-content-${msg.id}`}>
              {msg.content}
            </Text>
          ) : null}

          {msg.responseNote && msg.responseNote.trim().length > 0 ? (
            <Text style={styles.responseNote} testID={`offer-response-note-${msg.id}`}>
              {t('Ghi chú phản hồi:')} {msg.responseNote}
            </Text>
          ) : null}

          {createdTime || respondedTime ? (
            <View style={styles.timestampRow}>
              {createdTime ? (
                <Text style={styles.timestampText} testID={`offer-time-${msg.id}`}>
                  {createdTime}
                </Text>
              ) : null}
              {respondedTime ? (
                <Text style={styles.timestampText} testID={`offer-responded-time-${msg.id}`}>
                  {t('Phản hồi: {0}', respondedTime)}
                </Text>
              ) : null}
            </View>
          ) : null}

          {showInlineReserveCta ? (
            <Pressable
              testID="offer-card-reserve-button"
              accessibilityRole="button"
              accessibilityLabel={t('Giữ chỗ ngay với giá {0} đồng', (msg.offeredPrice ?? 0).toLocaleString(locale()))}
              onPress={handleReserveFromChat}
              style={({ pressed }) => [
                styles.inlineReserveCta,
                pressed && styles.primaryCtaPressed,
              ]}
            >
              <Icon name="bookmark" size={15} color={component.button.primaryFg} />
              <Text style={styles.inlineReserveCtaText}>
                {t('Giữ chỗ ngay với giá')} {(msg.offeredPrice ?? 0).toLocaleString(locale())} ₫
              </Text>
              <Icon name="arrow-right" size={15} color={component.button.primaryFg} />
            </Pressable>
          ) : null}

          {canUserRespond ? (
            <View style={styles.offerActionsContainer} testID={`offer-actions-${msg.id}`}>
              <TextInput
                testID={`offer-response-note-input-${msg.id}`}
                accessibilityLabel={t('Ghi chú phản hồi')}
                placeholder={t('Ghi chú phản hồi (tùy chọn)')}
                placeholderTextColor={semantic.color.textSecondary}
                value={responseNoteInput}
                onChangeText={setResponseNoteInput}
                style={styles.smallInput}
              />
              <View style={styles.offerButtonsRow}>
                <Action
                  compact
                  title={t('Chấp nhận')}
                  testID={`accept-offer-${msg.id}`}
                  busy={isResponding}
                  disabled={isResponding}
                  onPress={() => void handleRespondOffer(msg.id, 'ACCEPT', msg.offeredPrice)}
                />
                <Action
                  secondary
                  compact
                  title={t('Từ chối')}
                  testID={`reject-offer-${msg.id}`}
                  disabled={isResponding}
                  onPress={() => void handleRespondOffer(msg.id, 'REJECT')}
                />
                <Action
                  secondary
                  compact
                  title={t('Đề xuất lại giá')}
                  testID={`toggle-counter-offer-${msg.id}`}
                  disabled={isResponding}
                  onPress={() =>
                    setActiveCounterMessageId(isCounterOpen ? null : msg.id)
                  }
                />
              </View>

              {isCounterOpen ? (
                <View style={styles.counterForm} testID={`counter-offer-form-${msg.id}`}>
                  {counterQuickOffers.length > 0 ? (
                    <View style={styles.quickOfferRow}>
                      {counterQuickOffers.map((preset) => {
                        const active = counterPriceInput.trim() === String(preset.amount);
                        return (
                          <Pressable
                            key={preset.label}
                            testID={`counter-quick-chip-${msg.id}-${preset.amount}`}
                            accessibilityRole="button"
                            accessibilityLabel={t('Đề xuất lại {0} đồng', preset.amount.toLocaleString(locale()))}
                            onPress={() => setCounterPriceInput(String(preset.amount))}
                            style={({ pressed }) => [
                              styles.quickOfferChip,
                              active && styles.quickOfferChipActive,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.quickOfferChipText,
                                active && styles.quickOfferChipTextActive,
                              ]}
                            >
                              {preset.label} · {preset.amount.toLocaleString(locale())} ₫
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                  <TextInput
                    testID={`counter-price-input-${msg.id}`}
                    accessibilityLabel={t('Mức giá đề xuất lại')}
                    placeholder={t('Nhập mức giá đề xuất lại (VND)')}
                    placeholderTextColor={semantic.color.textSecondary}
                    keyboardType="numeric"
                    value={counterPriceInput}
                    onChangeText={setCounterPriceInput}
                    style={styles.smallInput}
                  />
                  {counterDeltaHint ? (
                    <Text
                      testID={`counter-price-preview-${msg.id}`}
                      style={[
                        styles.deltaHintText,
                        counterDeltaHint.tone === 'success' && styles.deltaHintSuccess,
                        counterDeltaHint.tone === 'warning' && styles.deltaHintWarning,
                      ]}
                    >
                      {counterDeltaHint.text}
                    </Text>
                  ) : null}
                  <Action
                    compact
                    title={t('Gửi đề xuất lại')}
                    testID={`submit-counter-offer-${msg.id}`}
                    busy={isResponding}
                    disabled={isResponding}
                    onPress={() => void handleRespondOffer(msg.id, 'COUNTER')}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      );
    }

    return (
      <View
        testID={`message-bubble-${msg.id}`}
        style={[
          styles.messageBubble,
          isMine ? styles.myBubble : styles.theirBubble,
          isMine ? styles.myMessageAlign : styles.theirMessageAlign,
        ]}
      >
        <Text style={styles.senderLabel}>{msg.senderName}</Text>
        <Text style={styles.messageText}>{msg.content}</Text>
        {createdTime ? (
          <Text style={styles.timestampText} testID={`message-time-${msg.id}`}>
            {createdTime}
          </Text>
        ) : null}
      </View>
    );
  };

  const offerDeltaHint = useMemo(
    () => formatOfferDeltaHint(offerPriceInput, detail?.listingPrice),
    [offerPriceInput, detail?.listingPrice],
  );

  const listingTitle =
    detail?.listingTitle ??
    detail?.listing?.title ??
    (detail && detail.listingId === null
      ? t('Tin đăng đã bị gỡ')
      : t('Đang tải thông tin tin đăng...'));

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.container}>
      <View ref={shellRef} style={styles.flex} onLayout={measureShellOffset}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : keyboardOffset}
          style={styles.flex}
        >
        {hasVisibleRestriction ? (
          <View style={styles.restrictedNoticeWrapper}>
            <RestrictedAccountNotice />
          </View>
        ) : null}

        <View style={styles.topBar}>
          <View style={styles.topBarRow}>
            <UserAvatar
              size={38}
              uri={counterpartyAvatar}
              name={detail?.counterpartyName || t('Thành viên')}
            />
            <View style={styles.counterpartyMeta}>
              <View style={styles.counterpartyNameRow}>
                <Text style={styles.counterpartyName} numberOfLines={1}>
                  {detail?.counterpartyName
                    ? t('Đối phương: {0}', detail.counterpartyName)
                    : t('CUỘC HỘI THOẠI')}
                </Text>
                {isBuyer || isSeller ? (
                  <View style={styles.rolePill}>
                    <Text style={styles.rolePillText}>
                      {isBuyer ? t('Người bán') : t('Người mua')}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
            <Pressable
              testID="chat-refresh-button"
              accessibilityRole="button"
              accessibilityLabel={t('Làm mới')}
              onPress={refresh}
              style={({ pressed }) => [styles.refreshPillBtn, pressed && styles.pressed]}
            >
              <Icon name="refresh-cw" size={14} color={semantic.color.textPrimary} />
              <Text style={styles.refreshPillText}>{t('Làm mới')}</Text>
            </Pressable>
          </View>

          <Pressable
            testID="chat-listing-context"
            accessibilityRole="button"
            accessibilityLabel={t('Xem tin đăng {0}', listingTitle)}
            disabled={!detail?.listingId}
            onPress={handleOpenListing}
            style={({ pressed }) => [
              styles.listingContextCard,
              pressed && detail?.listingId ? styles.listingContextCardPressed : null,
            ]}
          >
            {detail?.listingThumbnailUrl ? (
              <MediaImage
                uri={detail.listingThumbnailUrl}
                style={styles.listingThumb}
                resizeMode="cover"
                accessibilityLabel={listingTitle}
              />
            ) : (
              <View style={styles.listingThumbPlaceholder}>
                <Icon name="package" size={20} color={semantic.color.textSecondary} />
              </View>
            )}
            <View style={styles.listingContextBody}>
              <View style={styles.listingTitleRow}>
                <Text style={styles.headerListingTitle} numberOfLines={1}>
                  {listingTitle}
                </Text>
                {listingStatusBadge ? (
                  <StatusIndicator
                    variant="dot"
                    tone={listingStatusBadge.tone}
                    label={listingStatusBadge.label}
                  />
                ) : null}
              </View>
              <View style={styles.listingPriceLine}>
                {isFreeListing ? (
                  <Text style={styles.freePriceTag}>{t('Miễn phí (0đ)')}</Text>
                ) : detail?.listingPrice != null ? (
                  <Text
                    style={[
                      styles.headerPrice,
                      detail.agreedPrice != null &&
                        detail.agreedPrice < detail.listingPrice &&
                        styles.headerPriceStrike,
                    ]}
                  >
                    {t('Giá niêm yết:')} {detail.listingPrice.toLocaleString(locale())} ₫
                  </Text>
                ) : null}
                {detail?.agreedPrice != null ? (
                  <View style={styles.agreedPriceRow}>
                    <Text style={styles.agreedPriceHighlight} testID="agreed-price-banner">
                      {t('Giá thỏa thuận:')} {detail.agreedPrice.toLocaleString(locale())} ₫
                    </Text>
                    {priceSavings > 0 ? (
                      <View style={styles.savingsPill}>
                        <Text style={styles.savingsPillText}>
                          -{priceSavings.toLocaleString(locale())} ₫
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
            {detail?.listingId ? (
              <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
            ) : null}
          </Pressable>

          {detail?.activeOrderId && orderBannerCopy ? (
            <View
              testID="chat-active-order-banner"
              style={[
                styles.orderStatusBanner,
                orderBannerCopy.tone === 'warning' && styles.orderStatusBannerWarning,
                orderBannerCopy.tone === 'success' && styles.orderStatusBannerSuccess,
                orderBannerCopy.tone === 'accent' && styles.orderStatusBannerAccent,
              ]}
            >
              <View style={styles.orderStatusRow}>
                <Icon
                  name={orderBannerCopy.tone === 'warning' ? 'clock' : 'shopping-bag'}
                  size={16}
                  color={
                    orderBannerCopy.tone === 'warning'
                      ? semantic.color.warning
                      : orderBannerCopy.tone === 'success'
                        ? semantic.color.success
                        : semantic.color.accent
                  }
                />
                <View style={styles.orderStatusTextWrap}>
                  <Text style={styles.orderStatusTitle}>{orderBannerCopy.title}</Text>
                  {(detail.activeOrderAgreedPrice ?? detail.agreedPrice) != null ? (
                    <Text style={styles.orderStatusSub}>
                      {t('Giá giữ chỗ:')}{' '}
                      {(
                        detail.activeOrderAgreedPrice ??
                        detail.agreedPrice ??
                        0
                      ).toLocaleString(locale())}{' '}
                      ₫
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  testID="chat-view-order-button"
                  accessibilityRole="button"
                  accessibilityLabel={orderBannerCopy.ctaLabel}
                  onPress={handleOpenActiveOrder}
                  style={({ pressed }) => [
                    styles.orderStatusCta,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.orderStatusCtaText}>{orderBannerCopy.ctaLabel}</Text>
                  <Icon name="chevron-right" size={14} color={semantic.color.textPrimary} />
                </Pressable>
              </View>
            </View>
          ) : null}

          {reservationNotice && !detail?.activeOrderId ? (
            <View style={styles.reservationNoticeBox} testID="reservation-notice-banner">
              <View style={styles.dealBannerHeader}>
                <View style={styles.dealBannerTitleRow}>
                  <Icon name="check-circle" size={16} color={semantic.color.success} />
                  <Text style={styles.dealBannerTitle}>
                    {t('Đã chốt giá')} {(detail?.agreedPrice ?? 0).toLocaleString(locale())} ₫
                  </Text>
                </View>
                {priceSavings > 0 ? (
                  <View style={styles.savingsBadgeLarge}>
                    <Text style={styles.savingsBadgeLargeText}>
                      {t('Tiết kiệm')} {priceSavings.toLocaleString(locale())} ₫
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.reservationNoticeText}>{reservationNotice}</Text>
              {isBuyer && canBuyerReserve ? (
                <Pressable
                  testID="chat-reserve-agreed-button"
                  accessibilityRole="button"
                  accessibilityLabel={t('Giữ chỗ với giá {0} đồng', (detail?.agreedPrice ?? 0).toLocaleString(locale()))}
                  onPress={handleReserveFromChat}
                  style={({ pressed }) => [
                    styles.reserveBannerCta,
                    pressed && styles.primaryCtaPressed,
                  ]}
                >
                  <Icon name="bookmark" size={16} color={component.button.primaryFg} />
                  <Text style={styles.reserveBannerCtaText}>
                    {t('Giữ chỗ với giá')} {(detail?.agreedPrice ?? 0).toLocaleString(locale())} ₫
                  </Text>
                  <Icon name="arrow-right" size={16} color={component.button.primaryFg} />
                </Pressable>
              ) : isSeller ? (
                <Text style={styles.dealRoleHint}>
                  {t('Đang chờ người mua gửi yêu cầu giữ chỗ với mức giá đã chốt.')}
                </Text>
              ) : isBuyer && !canBuyerReserve ? (
                <Text style={styles.dealRoleHint}>
                  {detail?.listingStatus === 'GIU_CHO'
                    ? t('Tin đăng hiện đang được giữ chỗ cho một giao dịch khác.')
                    : t('Tin đăng tạm thời không thể gửi yêu cầu giữ chỗ mới.')}
                </Text>
              ) : null}
            </View>
          ) : null}

          {restrictionBanner ? (
            <View style={styles.restrictionBox} testID="chat-restriction-banner">
              <Icon name="info" size={15} color={semantic.color.warning} />
              <Text style={styles.restrictionText}>{restrictionBanner}</Text>
            </View>
          ) : null}

          {localError || storeError ? (
            <View style={styles.errorStrip}>
              <Notice message={localError || storeError || ''} error />
            </View>
          ) : null}
        </View>

        <FlatList
          ref={flatListRef}
          data={timelineItems}
          maintainVisibleContentPosition={
            detail?.olderCursor || loadingOlderMessages !== undefined ? { minIndexForVisible: 1 } : undefined
          }
          onScroll={({ nativeEvent: { contentSize, contentOffset, layoutMeasurement } }) => {
            if (contentSize && contentOffset && layoutMeasurement) {
              nearBottom.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 100;
            }
          }}
          scrollEventThrottle={100}
          keyExtractor={(item) =>
            item.kind === 'message'
              ? `msg:${item.message.id}`
              : `pending:${item.pending.clientMessageId}`
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={semantic.color.accent}
            />
          }
          contentContainerStyle={styles.messagesList}
          ListHeaderComponent={<View>{detail?.olderCursor ? (
            <Pressable
              accessibilityRole="button"
              disabled={loadingOlderMessages}
              onPress={() => void loadOlderMessages(conversationId)}
              style={{ alignSelf: 'center', padding: primitive.space[3] }}
            >
              <Text style={ui.caption}>{loadingOlderMessages ? t('Đang tải…') : t('Xem tin cũ hơn')}</Text>
            </Pressable>
          ) : null}</View>}
          ListEmptyComponent={
            !refreshing ? (
              <View style={styles.emptyChat} testID="chat-empty-messages">
                <View style={styles.emptyIconWrap}>
                  <Icon name="message-circle" size={22} color={semantic.color.accent} />
                </View>
                <Text style={styles.emptyChatText}>
                  {t('Chưa có tin nhắn nào. Hãy gửi lời chào hoặc đề nghị mức giá phù hợp!')}
                </Text>
              </View>
            ) : undefined
          }
          renderItem={renderTimelineItem}
        />

        {canMakeOffer ? (
          <View style={styles.offerComposerSection} testID="offer-composer-section">
            {!showOfferForm ? (
              <Pressable
                testID="open-offer-form-button"
                accessibilityRole="button"
                accessibilityLabel={t('Đề nghị giá')}
                onPress={() => {
                  setLocalError('');
                  setShowOfferForm(true);
                }}
                style={({ pressed }) => [styles.openOfferPill, pressed && styles.pressed]}
              >
                <Icon name="tag" size={15} color={semantic.color.accent} />
                <Text style={styles.openOfferPillText}>{t('Đề nghị giá')}</Text>
              </Pressable>
            ) : (
              <View style={styles.offerFormBox} testID="offer-form-box">
                <View style={styles.offerFormHeader}>
                  <Text style={ui.label}>{t('Đề nghị mức giá mới (VND)')}</Text>
                  {detail?.listingPrice ? (
                    <Text style={styles.offerFormListedHint}>
                      {t('Niêm yết:')} {detail.listingPrice.toLocaleString(locale())} ₫
                    </Text>
                  ) : null}
                </View>
                {quickOffers.length > 0 ? (
                  <View style={styles.quickOfferRow}>
                    {quickOffers.map((preset) => {
                      const active = offerPriceInput.trim() === String(preset.amount);
                      return (
                        <Pressable
                          key={preset.label}
                          accessibilityRole="button"
                          accessibilityLabel={t('Chọn giá {0} đồng', preset.amount.toLocaleString(locale()))}
                          onPress={() => setOfferPriceInput(String(preset.amount))}
                          style={({ pressed }) => [
                            styles.quickOfferChip,
                            active && styles.quickOfferChipActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.quickOfferChipText,
                              active && styles.quickOfferChipTextActive,
                            ]}
                          >
                            {preset.label} · {preset.amount.toLocaleString(locale())} ₫
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                <TextInput
                  testID="offer-price-input"
                  accessibilityLabel={t('Số tiền đề nghị')}
                  placeholder={t('Nhập mức giá mong muốn (VND)')}
                  placeholderTextColor={semantic.color.textSecondary}
                  keyboardType="numeric"
                  value={offerPriceInput}
                  onChangeText={setOfferPriceInput}
                  style={styles.smallInput}
                />
                {offerDeltaHint ? (
                  <Text
                    testID="offer-price-preview"
                    style={[
                      styles.deltaHintText,
                      offerDeltaHint.tone === 'success' && styles.deltaHintSuccess,
                      offerDeltaHint.tone === 'warning' && styles.deltaHintWarning,
                    ]}
                  >
                    {offerDeltaHint.text}
                  </Text>
                ) : null}
                <TextInput
                  testID="offer-note-input"
                  accessibilityLabel={t('Ghi chú đề nghị giá')}
                  placeholder={t('Ghi chú kèm đề nghị (tùy chọn)')}
                  placeholderTextColor={semantic.color.textSecondary}
                  value={offerNoteInput}
                  onChangeText={setOfferNoteInput}
                  style={styles.smallInput}
                />
                <View style={styles.offerButtonsRow}>
                  <Action
                    compact
                    title={t('Gửi đề nghị giá')}
                    testID="submit-offer-button"
                    busy={submittingOffer}
                    disabled={submittingOffer}
                    onPress={() => void handleCreateOffer()}
                  />
                  <Action
                    secondary
                    compact
                    title={t('Đóng')}
                    testID="cancel-offer-button"
                    disabled={submittingOffer}
                    onPress={() => setShowOfferForm(false)}
                  />
                </View>
              </View>
            )}
          </View>
        ) : null}

        <View style={[styles.composerBar, { paddingBottom: bottomPad }]}>
          <TextInput
            testID="chat-message-input"
            accessibilityLabel={t('Tin nhắn')}
            multiline
            placeholder={
              canSendMessage
                ? t('Nhập tin nhắn trao đổi đồ dùng, địa điểm hẹn gặp...')
                : t('Tính năng nhắn tin hiện đang bị khóa')
            }
            placeholderTextColor={semantic.color.textSecondary}
            editable={canSendMessage}
            value={messageInput}
            onChangeText={setMessageInput}
            style={[styles.textInput, !canSendMessage && styles.textInputDisabled]}
          />
          <Pressable
            testID="chat-send-button"
            accessibilityRole="button"
            accessibilityLabel={t('Gửi')}
            accessibilityState={{ disabled: !canSendMessage }}
            disabled={!canSendMessage}
            onPress={() => void handleSendText()}
            style={({ pressed }) => [
              styles.sendBtn,
              !canSendMessage && styles.disabledControl,
              pressed && canSendMessage && styles.primaryCtaPressed,
            ]}
          >
            <Icon name="send" size={16} color={component.button.primaryFg} />
            <Text style={styles.sendBtnText}>{t('Gửi')}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
      <Toast
        visible={Boolean(toast)}
        message={toast?.message ?? ''}
        tone={toast?.tone ?? 'success'}
        triggerKey={toast?.seq}
        onDismiss={() => setToast(null)}
        bottomOffset={bottomPad + 72}
        testID="chat-action-toast"
      />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  flex: {
    flex: 1,
  },
  restrictedNoticeWrapper: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[2],
    backgroundColor: semantic.color.bgSurface,
  },
  topBar: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
    gap: primitive.space[2.5],
  },
  topBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  counterpartyMeta: {
    flex: 1,
    gap: 2,
  },
  counterpartyNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  counterpartyName: {
    ...semantic.type.cardTitle,
    flexShrink: 1,
  },
  rolePill: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgTrack,
  },
  rolePillText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  refreshPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.full,
    borderWidth: 1,
    borderColor: semantic.color.borderStrong,
    backgroundColor: semantic.color.bgSurface,
  },
  refreshPillText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  listingContextCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    padding: primitive.space[2.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  listingContextCardPressed: {
    backgroundColor: semantic.color.bgTrack,
  },
  listingThumb: {
    width: 46,
    height: 46,
    borderRadius: primitive.radius.sm,
    backgroundColor: semantic.color.bgTrack,
  },
  listingThumbPlaceholder: {
    width: 46,
    height: 46,
    borderRadius: primitive.radius.sm,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listingContextBody: {
    flex: 1,
    gap: 3,
  },
  listingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  headerListingTitle: {
    ...semantic.type.label,
    flex: 1,
  },
  listingPriceLine: {
    gap: 2,
  },
  headerPrice: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  headerPriceStrike: {
    textDecorationLine: 'line-through',
  },
  freePriceTag: {
    ...semantic.type.micro,
    color: semantic.color.freeFg,
    fontWeight: primitive.fontWeight.semibold,
  },
  agreedPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  agreedPriceHighlight: {
    ...semantic.type.label,
    color: semantic.color.success,
    fontVariant: ['tabular-nums'],
  },
  savingsPill: {
    paddingHorizontal: primitive.space[1.5],
    paddingVertical: 1,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.successSoft,
  },
  savingsPillText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.success,
    fontVariant: ['tabular-nums'],
  },
  orderStatusBanner: {
    padding: primitive.space[2.5],
    borderRadius: primitive.radius.md,
    borderWidth: 1,
  },
  orderStatusBannerWarning: {
    backgroundColor: semantic.color.warningSoft,
    borderColor: semantic.color.warning,
  },
  orderStatusBannerSuccess: {
    backgroundColor: semantic.color.successSoft,
    borderColor: semantic.color.success,
  },
  orderStatusBannerAccent: {
    backgroundColor: semantic.color.accentSoft,
    borderColor: semantic.color.accentBorder,
  },
  orderStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  orderStatusTextWrap: {
    flex: 1,
    gap: 2,
  },
  orderStatusTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.xs,
  },
  orderStatusSub: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  orderStatusCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderStrong,
  },
  orderStatusCtaText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  reservationNoticeBox: {
    padding: primitive.space[3],
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.successSoft,
    borderWidth: 1,
    borderColor: semantic.color.success,
    gap: primitive.space[2],
  },
  dealBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  dealBannerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  dealBannerTitle: {
    ...semantic.type.label,
    color: semantic.color.success,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
  },
  savingsBadgeLarge: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
  },
  savingsBadgeLargeText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.success,
    fontVariant: ['tabular-nums'],
  },
  reservationNoticeText: {
    fontSize: primitive.fontSize.sm,
    color: semantic.color.textPrimary,
    lineHeight: 19,
  },
  reserveBannerCta: {
    minHeight: 42,
    borderRadius: primitive.radius.md,
    backgroundColor: component.button.primaryBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingHorizontal: primitive.space[3],
  },
  reserveBannerCtaText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.primaryFg,
    fontVariant: ['tabular-nums'],
  },
  dealRoleHint: {
    ...semantic.type.micro,
    color: semantic.color.success,
  },
  restrictionBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2],
    padding: primitive.space[2.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.warningSoft,
    borderWidth: 1,
    borderColor: semantic.color.warning,
  },
  restrictionText: {
    flex: 1,
    fontSize: primitive.fontSize.sm,
    color: semantic.color.warning,
    lineHeight: 18,
  },
  errorStrip: {
    marginTop: primitive.space[1],
  },
  messagesList: {
    padding: semantic.spacing.pageX,
    gap: primitive.space[2.5],
    flexGrow: 1,
  },
  emptyChat: {
    paddingVertical: primitive.space[8],
    paddingHorizontal: primitive.space[5],
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  emptyIconWrap: {
    width: 48,
    height: 48,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyChatText: {
    ...semantic.type.caption,
    textAlign: 'center',
    lineHeight: 19,
  },
  messageBubble: {
    maxWidth: '84%',
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
    borderRadius: primitive.radius.lg,
    borderWidth: 1,
    gap: 4,
  },
  myBubble: {
    backgroundColor: semantic.color.bgWarmTint,
    borderColor: semantic.color.accentBorder,
  },
  theirBubble: {
    backgroundColor: semantic.color.bgSurface,
    borderColor: semantic.color.borderHairline,
  },
  myMessageAlign: {
    alignSelf: 'flex-end',
  },
  theirMessageAlign: {
    alignSelf: 'flex-start',
  },
  senderLabel: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  messageText: {
    ...semantic.type.body,
    lineHeight: 21,
  },
  timestampRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: primitive.space[1],
    marginTop: 2,
  },
  timestampText: {
    fontSize: 11,
    color: semantic.color.textSecondary,
  },
  pendingBubble: {
    borderStyle: 'dashed',
  },
  pendingStatusText: {
    ...semantic.type.micro,
    fontStyle: 'italic',
  },
  failedRow: {
    marginTop: primitive.space[1],
    gap: primitive.space[1],
  },
  failedStatusText: {
    ...semantic.type.micro,
    color: semantic.color.danger,
    fontWeight: primitive.fontWeight.semibold,
  },
  offerCard: {
    width: '90%',
    padding: primitive.space[3],
    borderRadius: primitive.radius.lg,
    borderWidth: 1.5,
    borderColor: semantic.color.accent,
    backgroundColor: semantic.color.bgSurface,
    gap: primitive.space[1.5],
    ...primitive.elevation.thumb,
  },
  offerCardAccepted: {
    borderColor: semantic.color.success,
    backgroundColor: semantic.color.successSoft,
  },
  offerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  offerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    flexShrink: 1,
  },
  offerTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.accent,
    flexShrink: 1,
  },
  offerTitleAccepted: {
    color: semantic.color.success,
  },
  offerAmount: {
    fontSize: primitive.fontSize.xl,
    lineHeight: primitive.lineHeight.xl,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  offerContent: {
    ...semantic.type.body,
    fontSize: primitive.fontSize.sm,
    lineHeight: 20,
  },
  responseNote: {
    ...semantic.type.caption,
    fontStyle: 'italic',
  },
  inlineReserveCta: {
    marginTop: primitive.space[1],
    minHeight: 40,
    borderRadius: primitive.radius.md,
    backgroundColor: component.button.primaryBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
  },
  inlineReserveCtaText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.primaryFg,
    fontVariant: ['tabular-nums'],
  },
  offerActionsContainer: {
    marginTop: primitive.space[2],
    paddingTop: primitive.space[2.5],
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
    gap: primitive.space[2],
  },
  offerButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  counterForm: {
    gap: primitive.space[1.5],
    marginTop: primitive.space[1],
  },
  badge: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 3,
    borderRadius: primitive.radius.full,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
  },
  offerComposerSection: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[2.5],
    paddingBottom: primitive.space[1],
    backgroundColor: semantic.color.bgSurface,
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
  },
  openOfferPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  openOfferPillText: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.sm,
    color: semantic.color.accent,
  },
  offerFormBox: {
    gap: primitive.space[2],
    paddingBottom: primitive.space[1.5],
  },
  offerFormHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  offerFormListedHint: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  quickOfferRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  quickOfferChip: {
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  quickOfferChipActive: {
    backgroundColor: semantic.color.accentSoft,
    borderColor: semantic.color.accentBorder,
  },
  quickOfferChipText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  quickOfferChipTextActive: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  deltaHintText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  deltaHintSuccess: {
    color: semantic.color.success,
    fontWeight: primitive.fontWeight.medium,
  },
  deltaHintWarning: {
    color: semantic.color.warning,
    fontWeight: primitive.fontWeight.semibold,
  },
  smallInput: {
    borderWidth: 1,
    borderColor: component.input.border,
    borderRadius: primitive.radius.md,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    fontSize: primitive.fontSize.sm,
    color: semantic.color.textPrimary,
    backgroundColor: semantic.color.bgSurface,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[2.5],
    gap: primitive.space[2],
    backgroundColor: semantic.color.bgSurface,
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
  },
  textInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: component.input.border,
    borderRadius: component.input.radius,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
    minHeight: 44,
    maxHeight: 120,
    fontSize: primitive.fontSize.base,
    color: semantic.color.textPrimary,
    backgroundColor: semantic.color.bgSurface,
  },
  textInputDisabled: {
    backgroundColor: component.input.disabledBg,
    borderColor: semantic.color.borderHairline,
    color: semantic.color.textSecondary,
  },
  sendBtn: {
    minHeight: 44,
    paddingHorizontal: primitive.space[4],
    borderRadius: component.button.radius,
    backgroundColor: component.button.primaryBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
  },
  sendBtnText: {
    fontSize: primitive.fontSize.sm,
    fontWeight: primitive.fontWeight.semibold,
    color: component.button.primaryFg,
  },
  primaryCtaPressed: {
    backgroundColor: component.button.primaryPressedBg,
  },
  disabledControl: {
    opacity: primitive.opacity.disabled,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
