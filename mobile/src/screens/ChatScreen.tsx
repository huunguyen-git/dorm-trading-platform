import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Nav, RootStack } from '../navigation';
import { resolveUserRestriction, useSession } from '../auth/session';
import { useInboxRead } from '../chat/inboxRead';
import { useChat } from '../chat/store';
import { useConversationRefresh } from '../chat/useConversationRefresh';
import type {
  ChatMessage,
  ConversationLoadOptions,
  OfferStatus,
  PendingOutgoingMessage,
  RestrictionReason,
} from '../chat/types';
import { Action, Notice, ui } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { Icon } from '../components/ui/Icon';
import { colors, primitive, radius, semantic, space } from '../theme';

const EMPTY_PENDING: PendingOutgoingMessage[] = [];
const MAX_OFFER_NOTE_LENGTH = 1000;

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

function validateOfferAmount(
  raw: string,
  listingPrice: number | null,
): { price?: number; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: 'Vui lòng nhập mức giá đề nghị.' };
  }
  const parsed = parsePositiveIntegerPrice(trimmed);
  if (parsed === null) {
    return {
      error:
        'Mức giá đề nghị phải là số nguyên VND hợp lệ (chỉ nhập chữ số, không dùng dấu chấm hoặc dấu phẩy).',
    };
  }
  if (parsed <= 0) {
    return { error: 'Mức giá đề nghị phải lớn hơn 0 ₫.' };
  }
  if (listingPrice != null && parsed > listingPrice) {
    return {
      error: `Mức giá đề nghị không được cao hơn giá niêm yết (${listingPrice.toLocaleString('vi-VN')} ₫).`,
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
      return 'Tài khoản của đối phương hiện đang bị khóa hoặc hạn chế giao dịch. Tính năng nhắn tin và thương lượng đã bị khóa.';
    case 'LISTING_NOT_AVAILABLE':
      if (canSendMessage) {
        return 'Tin đăng đang được giữ chỗ nên tạm khóa thương lượng giá. Bạn vẫn có thể nhắn tin trao đổi thông thường.';
      }
      return 'Tin đăng không còn ở trạng thái công khai. Lịch sử hội thoại được giữ ở chế độ chỉ đọc.';
    case 'FREE_LISTING_NO_NEGOTIATION':
      return 'Tin đăng cho tặng miễn phí (0đ) không hỗ trợ thương lượng giá. Bạn vẫn có thể nhắn tin trao đổi thông thường.';
    case 'ACCOUNT_RESTRICTED':
      return 'Tài khoản của bạn đang bị khóa hoặc hạn chế giao dịch.';
    default:
      return null;
  }
}

function renderOfferStatusLabel(status: OfferStatus | null): {
  label: string;
  bg: string;
  fg: string;
} {
  switch (status) {
    case 'DA_DONG_Y':
      return { label: 'Đã đồng ý giá', bg: '#e6f4ea', fg: '#137333' };
    case 'DA_TU_CHOI':
      return { label: 'Đã từ chối', bg: '#fff0ec', fg: colors.danger };
    case 'DA_THAY_THE':
      return { label: 'Đã thay thế', bg: '#f1f3f4', fg: '#5f6368' };
    case 'CHO_PHAN_HOI':
    default:
      return { label: 'Đang chờ phản hồi', bg: '#fef7e0', fg: '#b06000' };
  }
}

export default function ChatScreen() {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<RootStack, 'Chat'>>();
  const { conversationId, autoOpenOffer } = params;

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
  const [sendingText, setSendingText] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [submittingOffer, setSubmittingOffer] = useState(false);
  const [respondingMessageId, setRespondingMessageId] = useState<string | null>(null);

  const autoOpenedOfferRef = useRef(false);
  const sendingTextRef = useRef(false);
  const submittingOfferRef = useRef(false);
  const respondingOfferRef = useRef(false);
  const flatListRef = useRef<FlatList<TimelineItem>>(null);
  const lastScrollStateRef = useRef<{
    conversationId: string;
    count: number;
    hasScrolledInitial: boolean;
  }>({
    conversationId,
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

  // Single unified offer UX: suppress chat-bar offer trigger while a counterparty offer awaits response
  const pendingCounterpartyOffer = useMemo(
    () =>
      (detail?.messages ?? []).find(
        (m) =>
          (m.type === 'DE_NGHI_GIA' || m.messageType === 'DE_NGHI_GIA') &&
          m.offerStatus === 'CHO_PHAN_HOI' &&
          m.senderId !== currentUserId &&
          Boolean(m.canRespond),
      ) ?? null,
    [detail?.messages, currentUserId],
  );
  const hasPendingCounterpartyOffer = Boolean(pendingCounterpartyOffer);
  const canOpenOfferComposer = canMakeOffer && !hasPendingCounterpartyOffer;

  const hasAgreedPrice = detail?.agreedPrice != null;
  const isBuyer = Boolean(detail && currentUserId && detail.buyerId === currentUserId);
  const reservableListingId =
    hasAgreedPrice &&
    isBuyer &&
    detail?.listingId &&
    detail.listingStatus === 'CONG_KHAI' &&
    canSendMessage
      ? detail.listingId
      : null;

  // Mark this conversation seen whenever opened or new messages arrive (including direct entry from ListingScreen)
  useEffect(() => {
    const viewerId = user?.id;
    if (!viewerId || !detail) return;
    const newestSeq = detail.messages.reduce(
      (maxSeq, m) => Math.max(maxSeq, m.sequenceNumber ?? 0),
      0,
    );
    if (newestSeq <= 0) return;
    let active = true;
    void useInboxRead
      .getState()
      .hydrate(viewerId)
      .then(() => {
        if (!active || useSession.getState().user?.id !== viewerId) return;
        useInboxRead.getState().markConversationSeen(viewerId, conversationId, newestSeq);
      });
    return () => {
      active = false;
    };
  }, [conversationId, detail, user?.id]);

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
  }, [conversationId]);

  useEffect(() => {
    autoOpenedOfferRef.current = false;
  }, [autoOpenOffer]);

  useEffect(() => {
    if (hasPendingCounterpartyOffer && showOfferForm) {
      setShowOfferForm(false);
    }
  }, [hasPendingCounterpartyOffer, showOfferForm]);

  useEffect(() => {
    if (autoOpenOffer && canOpenOfferComposer && !autoOpenedOfferRef.current) {
      autoOpenedOfferRef.current = true;
      setShowOfferForm(true);
    }
  }, [conversationId, autoOpenOffer, canOpenOfferComposer]);

  useEffect(() => {
    const prev = lastScrollStateRef.current;
    const isNewConversation = prev.conversationId !== conversationId;
    const prevCount = isNewConversation ? 0 : prev.count;
    const hasScrolledInitial = isNewConversation ? false : prev.hasScrolledInitial;
    const currentCount = timelineItems.length;

    const shouldScroll =
      currentCount > 0 && (!hasScrolledInitial || currentCount > prevCount);

    lastScrollStateRef.current = {
      conversationId,
      count: currentCount,
      hasScrolledInitial: hasScrolledInitial || shouldScroll,
    };

    if (shouldScroll) {
      flatListRef.current?.scrollToEnd?.({ animated: true });
    }
  }, [conversationId, timelineItems.length]);

  const handleSendText = async () => {
    if (sendingTextRef.current || sendingText) return;
    setLocalError('');
    clearError();
    if (!canSendMessage) {
      setLocalError(
        restrictionBanner || 'Không thể gửi tin nhắn trong trạng thái hội thoại hiện tại.',
      );
      return;
    }
    const content = messageInput.trim();
    if (!content) {
      setLocalError('Nội dung tin nhắn không được để trống.');
      return;
    }
    if (content.length > 2000) {
      setLocalError('Nội dung tin nhắn không được vượt quá 2000 ký tự.');
      return;
    }
    sendingTextRef.current = true;
    setSendingText(true);
    setMessageInput('');
    try {
      await sendMessage(conversationId, content);
    } catch (err: any) {
      setLocalError(err?.message || 'Gửi tin nhắn thất bại.');
    } finally {
      sendingTextRef.current = false;
      setSendingText(false);
    }
  };

  const handleRetryMessage = async (clientMessageId: string) => {
    if (retryingId) return;
    setLocalError('');
    clearError();
    setRetryingId(clientMessageId);
    try {
      await retryMessage(conversationId, clientMessageId);
    } catch (err: any) {
      setLocalError(err?.message || 'Gửi lại tin nhắn thất bại.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleCreateOffer = async () => {
    if (submittingOfferRef.current || submittingOffer) return;
    setLocalError('');
    clearError();
    if (!canOpenOfferComposer) {
      setLocalError(
        restrictionBanner || 'Không thể gửi đề nghị giá cho tin đăng này.',
      );
      return;
    }
    const validation = validateOfferAmount(offerPriceInput, detail?.listingPrice ?? null);
    if (validation.error || validation.price === undefined) {
      setLocalError(validation.error || 'Mức giá đề nghị không hợp lệ.');
      return;
    }
    if (offerNoteInput.trim().length > MAX_OFFER_NOTE_LENGTH) {
      setLocalError('Ghi chú kèm đề nghị giá không được vượt quá 1000 ký tự.');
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
    } catch (err: any) {
      setLocalError(err?.message || 'Không thể gửi đề nghị giá.');
    } finally {
      submittingOfferRef.current = false;
      setSubmittingOffer(false);
    }
  };

  const handleRespondOffer = async (
    messageId: string,
    action: 'ACCEPT' | 'REJECT' | 'COUNTER',
  ) => {
    if (respondingOfferRef.current || respondingMessageId !== null) return;
    setLocalError('');
    clearError();

    let counterPrice: number | undefined;
    if (action === 'COUNTER') {
      const validation = validateOfferAmount(counterPriceInput, detail?.listingPrice ?? null);
      if (validation.error || validation.price === undefined) {
        setLocalError(validation.error || 'Mức giá đề xuất lại không hợp lệ.');
        return;
      }
      counterPrice = validation.price;
    }
    if (responseNoteInput.trim().length > MAX_OFFER_NOTE_LENGTH) {
      setLocalError('Ghi chú phản hồi đề nghị giá không được vượt quá 1000 ký tự.');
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
    } catch (err: any) {
      setLocalError(err?.message || 'Không thể phản hồi đề nghị giá.');
    } finally {
      respondingOfferRef.current = false;
      setRespondingMessageId(null);
    }
  };

  const renderTimelineItem = ({ item }: { item: TimelineItem }) => {
    if (item.kind === 'pending') {
      const pending = item.pending;
      const pendingTime = formatChatTime(pending.createdAt);
      const isFailed = pending.status === 'failed';
      const isRetrying = retryingId === pending.clientMessageId;
      return (
        <View
          testID={`pending-message-${pending.clientMessageId}`}
          style={[
            styles.messageBubble,
            styles.myMessageAlign,
            isFailed ? styles.failedPendingBubble : styles.myPendingBubble,
          ]}
        >
          <Text style={[styles.messageText, !isFailed && styles.myMessageText]}>
            {pending.content}
          </Text>
          {pendingTime ? (
            <Text
              style={[styles.timestampText, !isFailed && styles.myTimestampText]}
              testID={`pending-time-${pending.clientMessageId}`}
            >
              {pendingTime}
            </Text>
          ) : null}
          {pending.status === 'sending' ? (
            <View style={styles.sendingIndicatorRow}>
              <ActivityIndicator size="small" color={semantic.color.textInverse} />
              <Text style={styles.pendingStatusText}>Đang gửi...</Text>
            </View>
          ) : (
            <View style={styles.failedRow}>
              <Text style={styles.failedStatusText}>
                Gửi thất bại{pending.error ? `: ${pending.error}` : ''}
              </Text>
              <View style={styles.offerButtonsRow}>
                {pending.retryable !== false ? (
                  <Action
                    secondary
                    title="Thử gửi lại"
                    testID={`retry-message-${pending.clientMessageId}`}
                    busy={isRetrying}
                    disabled={isRetrying}
                    onPress={() => void handleRetryMessage(pending.clientMessageId)}
                  />
                ) : null}
                <Action
                  secondary
                  title="Xóa"
                  testID={`dismiss-message-${pending.clientMessageId}`}
                  disabled={isRetrying}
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
      const isCounterOpen = activeCounterMessageId === msg.id;
      const isResponding = respondingMessageId === msg.id;
      const anyResponding = respondingMessageId !== null;
      const respondedTime = formatChatTime(msg.respondedAt);

      return (
        <View
          testID={`offer-card-${msg.id}`}
          style={[
            styles.offerCard,
            isMine ? styles.myOfferCard : styles.theirOfferCard,
            isMine ? styles.myMessageAlign : styles.theirMessageAlign,
          ]}
        >
          <View style={styles.offerHeader}>
            <View style={styles.offerTitleGroup}>
              <Icon
                name="tag"
                size={13}
                color={isMine ? semantic.color.accent : semantic.color.textPrimary}
              />
              <Text style={[styles.offerTitle, !isMine && styles.theirOfferTitle]}>
                {isMine ? 'Bạn đề nghị giá' : 'Đối phương đề nghị giá'}
              </Text>
            </View>
            <View style={[styles.badge, { backgroundColor: statusBadge.bg }]}>
              <Text style={[styles.badgeText, { color: statusBadge.fg }]}>{statusBadge.label}</Text>
            </View>
          </View>

          {!isMine ? (
            <Text style={styles.offerSenderMeta}>{msg.senderName}</Text>
          ) : null}

          <Text style={styles.offerAmount} testID={`offer-amount-${msg.id}`}>
            {(msg.offeredPrice ?? 0).toLocaleString('vi-VN')} ₫
          </Text>

          {msg.content && msg.content.trim().length > 0 ? (
            <Text style={styles.offerContent} testID={`offer-content-${msg.id}`}>
              {msg.content}
            </Text>
          ) : null}

          {msg.responseNote && msg.responseNote.trim().length > 0 ? (
            <Text style={styles.responseNote} testID={`offer-response-note-${msg.id}`}>
              Ghi chú phản hồi: {msg.responseNote}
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
                  Phản hồi: {respondedTime}
                </Text>
              ) : null}
            </View>
          ) : null}

          {canUserRespond ? (
            <View style={styles.offerActionsContainer} testID={`offer-actions-${msg.id}`}>
              <TextInput
                testID={`offer-response-note-input-${msg.id}`}
                accessibilityLabel="Ghi chú phản hồi"
                placeholder="Ghi chú phản hồi (tùy chọn)"
                placeholderTextColor={colors.muted}
                editable={!anyResponding}
                value={responseNoteInput}
                onChangeText={setResponseNoteInput}
                style={[styles.smallInput, anyResponding && styles.inputDisabled]}
              />
              <View style={styles.offerButtonsRow}>
                <Action
                  title="Chấp nhận"
                  testID={`accept-offer-${msg.id}`}
                  busy={isResponding}
                  disabled={anyResponding}
                  onPress={() => void handleRespondOffer(msg.id, 'ACCEPT')}
                />
                <Action
                  secondary
                  title="Đề xuất lại giá"
                  testID={`toggle-counter-offer-${msg.id}`}
                  disabled={anyResponding}
                  onPress={() =>
                    setActiveCounterMessageId(isCounterOpen ? null : msg.id)
                  }
                />
                <Action
                  secondary
                  title="Từ chối"
                  testID={`reject-offer-${msg.id}`}
                  disabled={anyResponding}
                  onPress={() => void handleRespondOffer(msg.id, 'REJECT')}
                />
              </View>

              {isCounterOpen ? (
                <View style={styles.counterForm} testID={`counter-offer-form-${msg.id}`}>
                  <TextInput
                    testID={`counter-price-input-${msg.id}`}
                    accessibilityLabel="Mức giá đề xuất lại"
                    placeholder="Nhập mức giá đề xuất lại (VND)"
                    placeholderTextColor={colors.muted}
                    keyboardType="numeric"
                    editable={!anyResponding}
                    value={counterPriceInput}
                    onChangeText={setCounterPriceInput}
                    style={[styles.smallInput, anyResponding && styles.inputDisabled]}
                  />
                  <Action
                    title="Gửi đề xuất lại"
                    testID={`submit-counter-offer-${msg.id}`}
                    busy={isResponding}
                    disabled={anyResponding}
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
        {!isMine ? <Text style={styles.senderLabel}>{msg.senderName}</Text> : null}
        <Text style={[styles.messageText, isMine && styles.myMessageText]}>{msg.content}</Text>
        {createdTime ? (
          <Text
            style={[styles.timestampText, isMine && styles.myTimestampText]}
            testID={`message-time-${msg.id}`}
          >
            {createdTime}
          </Text>
        ) : null}
      </View>
    );
  };

  const listingTitle =
    detail?.listingTitle ??
    detail?.listing?.title ??
    (detail && detail.listingId === null
      ? 'Tin đăng đã bị gỡ'
      : 'Đang tải thông tin tin đăng...');

  return (
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
        style={{ flex: 1 }}
      >
        {hasVisibleRestriction ? (
          <View style={styles.restrictedNoticeWrapper}>
            <RestrictedAccountNotice />
          </View>
        ) : null}

        <View style={styles.topBar}>
          <View style={styles.topBarRow}>
            <View style={{ flex: 1 }}>
              <Text style={ui.brand}>
                {detail?.counterpartyName ? `Đối phương: ${detail.counterpartyName}` : 'CUỘC HỘI THOẠI'}
              </Text>
              <Text style={styles.headerListingTitle} numberOfLines={1}>
                {listingTitle}
              </Text>
              {detail?.listingPrice != null ? (
                <Text style={styles.headerPrice}>
                  Giá niêm yết: {detail.listingPrice.toLocaleString('vi-VN')} ₫
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Làm mới hội thoại"
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
              testID="chat-refresh-button"
              disabled={refreshing}
              onPress={refresh}
              style={({ pressed }) => [
                styles.refreshIconBtn,
                refreshing && styles.disabled,
                pressed && !refreshing && styles.pressed,
              ]}
            >
              <Icon name="refresh-cw" size={18} color={colors.brand} />
            </Pressable>
          </View>

          {hasAgreedPrice ? (
            <View style={styles.dealAgreedBar} testID="reservation-notice-banner">
              <View style={styles.dealAgreedInfo}>
                <View style={styles.dealAgreedTitleRow}>
                  <Icon name="check-circle" size={15} color={semantic.color.freeFg} />
                  <Text style={styles.dealAgreedTitle}>
                    Đã chốt giá {(detail?.agreedPrice ?? 0).toLocaleString('vi-VN')} ₫
                  </Text>
                </View>
                <Text style={styles.dealAgreedCaption}>
                  Giữ chỗ có hiệu lực sau khi người bán duyệt.
                </Text>
              </View>
              {reservableListingId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Yêu cầu giữ chỗ với giá ${(detail?.agreedPrice ?? 0).toLocaleString('vi-VN')} ₫`}
                  testID="chat-reserve-button"
                  onPress={() =>
                    navigation.navigate('ReservationRequest', {
                      listingId: reservableListingId,
                      conversationId,
                      agreedPriceVnd: detail?.agreedPrice ?? undefined,
                    })
                  }
                  style={({ pressed }) => [styles.reserveButton, pressed && styles.pressed]}
                >
                  <Text style={styles.reserveButtonText}>
                    Yêu cầu giữ chỗ · {(detail?.agreedPrice ?? 0).toLocaleString('vi-VN')} ₫
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {restrictionBanner ? (
            <View style={styles.restrictionBox} testID="chat-restriction-banner">
              <Text style={styles.restrictionText}>{restrictionBanner}</Text>
            </View>
          ) : null}

          {localError || storeError ? (
            <View style={{ marginTop: space.xs }}>
              <Notice message={localError || storeError || ''} error />
            </View>
          ) : null}
        </View>

        <FlatList
          ref={flatListRef}
          data={timelineItems}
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
              colors={[semantic.color.accent]}
            />
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.messagesList}
          ListEmptyComponent={
            !refreshing ? (
              <View style={styles.emptyChat} testID="chat-empty-messages">
                <Text style={ui.caption}>
                  Chưa có tin nhắn nào. Hãy gửi lời chào hoặc đề nghị mức giá phù hợp!
                </Text>
              </View>
            ) : undefined
          }
          renderItem={renderTimelineItem}
        />

        {canOpenOfferComposer ? (
          <View style={styles.offerComposerSection} testID="offer-composer-section">
            {!showOfferForm ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Đề nghị giá"
                testID="open-offer-form-button"
                onPress={() => {
                  setLocalError('');
                  setShowOfferForm(true);
                }}
                style={({ pressed }) => [styles.offerTriggerPill, pressed && styles.pressed]}
              >
                <Icon name="tag" size={14} color={semantic.color.accent} />
                <Text style={styles.offerTriggerText}>Đề nghị giá</Text>
              </Pressable>
            ) : (
              <View style={styles.offerFormBox} testID="offer-form-box">
                <Text style={ui.label}>Đề nghị mức giá mới (VND)</Text>
                <TextInput
                  testID="offer-price-input"
                  accessibilityLabel="Số tiền đề nghị"
                  placeholder="Nhập mức giá mong muốn (VND)"
                  placeholderTextColor={colors.muted}
                  keyboardType="numeric"
                  editable={!submittingOffer}
                  value={offerPriceInput}
                  onChangeText={setOfferPriceInput}
                  style={[styles.smallInput, submittingOffer && styles.inputDisabled]}
                />
                <TextInput
                  testID="offer-note-input"
                  accessibilityLabel="Ghi chú đề nghị giá"
                  placeholder="Ghi chú kèm đề nghị (tùy chọn)"
                  placeholderTextColor={colors.muted}
                  editable={!submittingOffer}
                  value={offerNoteInput}
                  onChangeText={setOfferNoteInput}
                  style={[styles.smallInput, submittingOffer && styles.inputDisabled]}
                />
                <View style={styles.offerButtonsRow}>
                  <Action
                    title="Gửi đề nghị giá"
                    testID="submit-offer-button"
                    busy={submittingOffer}
                    disabled={submittingOffer}
                    onPress={() => void handleCreateOffer()}
                  />
                  <Action
                    secondary
                    title="Đóng"
                    testID="cancel-offer-button"
                    disabled={submittingOffer}
                    onPress={() => setShowOfferForm(false)}
                  />
                </View>
              </View>
            )}
          </View>
        ) : null}

        <View style={styles.composerBar}>
          <TextInput
            testID="chat-message-input"
            accessibilityLabel="Tin nhắn"
            multiline
            placeholder={
              canSendMessage
                ? 'Nhập tin nhắn trao đổi đồ dùng, địa điểm hẹn gặp...'
                : 'Tính năng nhắn tin hiện đang bị khóa'
            }
            placeholderTextColor={colors.muted}
            editable={canSendMessage && !sendingText}
            value={messageInput}
            onChangeText={setMessageInput}
            style={[
              styles.textInput,
              (!canSendMessage || sendingText) && styles.inputDisabled,
            ]}
          />
          <Action
            title="Gửi"
            testID="chat-send-button"
            busy={sendingText}
            disabled={!canSendMessage || sendingText}
            onPress={() => void handleSendText()}
          />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
  },
  restrictedNoticeWrapper: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  topBar: {
    padding: space.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    gap: space.xs,
  },
  topBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  refreshIconBtn: {
    width: 40,
    height: 40,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerListingTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  headerPrice: {
    fontSize: 13,
    color: colors.muted,
  },
  dealAgreedBar: {
    marginTop: space.xs,
    padding: primitive.space[2.5],
    borderRadius: radius.md,
    backgroundColor: semantic.color.freeBg,
    borderWidth: 1,
    borderColor: '#C5E6D5',
    gap: space.sm,
  },
  dealAgreedInfo: {
    gap: 2,
  },
  dealAgreedTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dealAgreedTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: semantic.color.freeFg,
  },
  dealAgreedCaption: {
    fontSize: 12,
    color: semantic.color.textSecondary,
    lineHeight: 17,
  },
  reserveButton: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.brand,
  },
  reserveButtonText: {
    color: semantic.color.textInverse,
    fontSize: 13,
    fontWeight: '700',
  },
  restrictionBox: {
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: '#fef7e0',
    borderWidth: 1,
    borderColor: '#b06000',
    marginTop: space.xs,
  },
  restrictionText: {
    fontSize: 13,
    color: '#b06000',
    lineHeight: 18,
  },
  messagesList: {
    padding: space.md,
    gap: space.sm,
    flexGrow: 1,
  },
  emptyChat: {
    padding: space.xl,
    alignItems: 'center',
  },
  messageBubble: {
    maxWidth: '80%',
    paddingHorizontal: primitive.space[3.5 as keyof typeof primitive.space] ?? 14,
    paddingVertical: primitive.space[2.5],
    borderRadius: 18,
    gap: 4,
  },
  myBubble: {
    backgroundColor: colors.brand,
    borderBottomRightRadius: 4,
  },
  myPendingBubble: {
    backgroundColor: semantic.color.accentPressed,
    borderBottomRightRadius: 4,
    opacity: 0.9,
  },
  failedPendingBubble: {
    backgroundColor: semantic.color.dangerSoft,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.danger,
    borderBottomRightRadius: 4,
  },
  theirBubble: {
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    borderBottomLeftRadius: 4,
  },
  myMessageAlign: {
    alignSelf: 'flex-end',
  },
  theirMessageAlign: {
    alignSelf: 'flex-start',
  },
  senderLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
  },
  messageText: {
    fontSize: 15,
    color: colors.ink,
    lineHeight: 20,
  },
  myMessageText: {
    color: '#FFFFFF',
  },
  timestampRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.xs,
    marginTop: 2,
  },
  timestampText: {
    fontSize: 11,
    color: colors.muted,
  },
  myTimestampText: {
    color: semantic.color.textInverseMuted,
    textAlign: 'right',
  },
  sendingIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  pendingStatusText: {
    fontSize: 12,
    color: semantic.color.textInverseMuted,
    fontStyle: 'italic',
  },
  failedRow: {
    marginTop: space.xs,
    gap: space.xs,
  },
  failedStatusText: {
    fontSize: 12,
    color: colors.danger,
    fontWeight: '600',
  },
  offerCard: {
    maxWidth: '82%',
    minWidth: '68%',
    padding: space.md,
    borderRadius: 16,
    borderWidth: 1.5,
    gap: space.xs,
  },
  myOfferCard: {
    backgroundColor: semantic.color.accentSoft,
    borderColor: semantic.color.accent,
    borderBottomRightRadius: 4,
  },
  theirOfferCard: {
    backgroundColor: semantic.color.bgSurface,
    borderColor: semantic.color.borderStrong,
    borderBottomLeftRadius: 4,
  },
  offerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.xs,
  },
  offerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  offerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: semantic.color.accent,
  },
  theirOfferTitle: {
    color: semantic.color.textPrimary,
  },
  offerSenderMeta: {
    fontSize: 11,
    color: semantic.color.textSecondary,
  },
  offerAmount: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  offerContent: {
    fontSize: 14,
    color: colors.ink,
  },
  responseNote: {
    fontSize: 13,
    color: colors.muted,
    fontStyle: 'italic',
  },
  offerActionsContainer: {
    marginTop: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: space.sm,
  },
  offerButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
  },
  counterForm: {
    gap: space.xs,
    marginTop: space.xs,
  },
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: 12,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  offerComposerSection: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  offerTriggerPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  offerTriggerText: {
    fontSize: 13,
    fontWeight: '600',
    color: semantic.color.accent,
  },
  offerFormBox: {
    gap: space.xs,
    paddingBottom: space.xs,
  },
  smallInput: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  inputDisabled: {
    backgroundColor: semantic.color.bgSubtle,
    opacity: primitive.opacity.disabled,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: space.md,
    gap: space.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  textInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 44,
    maxHeight: 120,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  disabled: {
    opacity: primitive.opacity.disabled,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
