import { useCallback } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Nav } from '../navigation';
import { resolveUserRestriction, useSession } from '../auth/session';
import {
  isConversationUnread,
  useInboxRead,
  useInboxUnreadCount,
} from '../chat/inboxRead';
import { useChat } from '../chat/store';
import { useConversationRefresh } from '../chat/useConversationRefresh';
import type { ConversationLoadOptions, ConversationSummary } from '../chat/types';
import { Notice, ui } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { Icon } from '../components/ui/Icon';
import { UserAvatar } from '../components/ui/UserAvatar';
import { colors, primitive, radius, semantic, space } from '../theme';

function formatConversationTime(iso?: string | null): string | null {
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

export default function ConversationsScreen() {
  const navigation = useNavigation<Nav>();
  const token = useSession((s) => s.token);
  const user = useSession((s) => s.user);
  const restriction = useSession((s) => s.restriction);
  const restrictionDismissed = useSession((s) => s.restrictionDismissed);
  const hasVisibleRestriction = Boolean(
    restriction ?? (restrictionDismissed ? null : resolveUserRestriction(user)),
  );
  const conversations = useChat((s) => s.conversations);
  const error = useChat((s) => s.error);
  const loadConversations = useChat((s) => s.loadConversations);
  const clearError = useChat((s) => s.clearError);
  const seenThrough = useInboxRead((s) =>
    s.viewerId === user?.id && s.initialized ? s.seenThrough : null,
  );
  const seenByConversation = useInboxRead((s) =>
    s.viewerId === user?.id ? s.seenByConversation : EMPTY_SEEN_MAP,
  );
  const unreadCount = useInboxUnreadCount();

  const loadInbox = useCallback(
    async (options: ConversationLoadOptions) => {
      const rows = await loadConversations(options);
      const viewerId = user?.id;
      if (!viewerId || options.signal?.aborted) return;
      await useInboxRead.getState().hydrate(viewerId);
      if (options.signal?.aborted || useSession.getState().user?.id !== viewerId) return;
      useInboxRead.getState().syncBaseline(viewerId, rows);
    },
    [loadConversations, user?.id],
  );
  const { refreshing, refresh } = useConversationRefresh(loadInbox, clearError);
  const canRefresh = Boolean(token && user?.roles.includes('MEMBER'));

  const handleMarkAllRead = () => {
    const viewerId = user?.id;
    if (!viewerId) return;
    const newest = conversations.reduce(
      (maxSeq, row) => Math.max(maxSeq, row.lastMessage?.sequenceNumber ?? 0),
      0,
    );
    useInboxRead.getState().markSeen(viewerId, newest);
  };

  const renderConversationCard = ({ item }: { item: ConversationSummary }) => {
    const listingTitle =
      item.listing?.title ?? item.listingTitle ?? 'Tin đăng đã bị gỡ hoặc không còn tồn tại';
    const isListingRemoved = item.listingId === null;
    const isFree = item.listingType === 'CHO_TANG' || item.listingPrice === 0;
    const isCounterpartyRestricted = Boolean(
      item.counterpartyRestricted ||
        (item.counterpartyStatus && item.counterpartyStatus !== 'HOAT_DONG'),
    );
    const lastMessagePreview = item.lastMessage
      ? item.lastMessage.content && item.lastMessage.content.trim().length > 0
        ? `${item.lastMessage.senderName}: ${item.lastMessage.content}`
        : item.lastMessage.type === 'DE_NGHI_GIA' || item.lastMessage.messageType === 'DE_NGHI_GIA'
          ? `${item.lastMessage.senderName}: Đề nghị giá ${(item.lastMessage.offeredPrice ?? 0).toLocaleString('vi-VN')} ₫`
          : `${item.lastMessage.senderName}:`
      : 'Chưa có tin nhắn nào.';

    const roleLabel =
      user?.id && item.buyerId === user.id
        ? 'Vai trò: Mua'
        : user?.id && item.sellerId === user.id
          ? 'Vai trò: Bán'
          : null;
    const isBuyerRole = Boolean(user?.id && item.buyerId === user.id);
    const counterpartyAvatar = isBuyerRole ? item.seller?.avatarUrl : item.buyer?.avatarUrl;
    const updatedTime = formatConversationTime(item.lastMessage?.createdAt ?? item.updatedAt);
    const unread = isConversationUnread(item, user?.id, seenThrough, seenByConversation);

    return (
      <Pressable
        testID={`conversation-item-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={`Hội thoại với ${item.counterpartyName}${unread ? ', có tin mới' : ''}`}
        onPress={() => navigation.navigate('Chat', { conversationId: item.id })}
        style={({ pressed }) => [
          styles.card,
          unread && styles.cardUnread,
          pressed && { opacity: primitive.opacity.pressed },
        ]}
      >
        <View style={styles.cardHeader}>
          <UserAvatar
            size={36}
            uri={counterpartyAvatar}
            name={item.counterpartyName}
          />
          <Text style={styles.counterpartyName} numberOfLines={1}>
            {item.counterpartyName}
          </Text>
          <View style={styles.timeUnreadGroup}>
            {updatedTime ? (
              <Text
                style={[styles.updatedTime, unread && styles.updatedTimeUnread]}
                testID={`conversation-time-${item.id}`}
              >
                {updatedTime}
              </Text>
            ) : null}
            {unread ? (
              <View
                testID={`conversation-unread-dot-${item.id}`}
                accessibilityLabel="Tin nhắn chưa đọc"
                style={styles.unreadDot}
              />
            ) : null}
          </View>
        </View>

        {roleLabel || isCounterpartyRestricted ? (
          <View style={styles.metaBadgeRow}>
            {roleLabel ? (
              <View
                testID={`conversation-role-${item.id}`}
                style={[styles.badge, isBuyerRole ? styles.badgeBuyer : styles.badgeSeller]}
              >
                <Text style={isBuyerRole ? styles.badgeBuyerText : styles.badgeSellerText}>
                  {roleLabel}
                </Text>
              </View>
            ) : null}
            {isCounterpartyRestricted ? (
              <View style={[styles.badge, styles.badgeDanger]}>
                <Text style={styles.badgeDangerText}>Tài khoản hạn chế</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <Text
          style={[styles.listingTitle, isListingRemoved && { fontStyle: 'italic', color: colors.muted }]}
          numberOfLines={1}
        >
          {isListingRemoved ? 'Tin đăng đã bị gỡ' : listingTitle}
        </Text>

        <View style={styles.priceRow}>
          {item.agreedPrice != null ? (
            <View style={[styles.badge, styles.badgeSuccess]}>
              <Text style={styles.badgeSuccessText}>
                Giá thỏa thuận: {item.agreedPrice.toLocaleString('vi-VN')} ₫
              </Text>
            </View>
          ) : null}
          {item.pendingOfferPrice != null ? (
            <View style={[styles.badge, styles.badgePending]}>
              <Text style={styles.badgePendingText}>
                Đề nghị đang chờ: {item.pendingOfferPrice.toLocaleString('vi-VN')} ₫
              </Text>
            </View>
          ) : null}
          {item.agreedPrice == null && item.pendingOfferPrice == null ? (
            isFree && !isListingRemoved ? (
              <View style={[styles.badge, styles.badgeNeutral]}>
                <Text style={styles.badgeNeutralText}>Cho tặng miễn phí (0 ₫)</Text>
              </View>
            ) : item.listingPrice != null ? (
              <Text style={styles.listingPriceText}>
                Giá niêm yết: {item.listingPrice.toLocaleString('vi-VN')} ₫
              </Text>
            ) : null
          ) : null}
        </View>

        <Text
          testID={`conversation-preview-${item.id}`}
          style={[styles.lastMessage, unread && styles.lastMessageUnread]}
          numberOfLines={2}
        >
          {lastMessagePreview}
        </Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
      {canRefresh ? (
        <View style={styles.toolbar}>
          <View style={styles.toolbarLeft}>
            {conversations.length > 0 ? (
              <Text style={ui.caption}>{conversations.length} cuộc trò chuyện</Text>
            ) : null}
            {unreadCount > 0 ? (
              <Pressable
                testID="inbox-mark-all-read"
                accessibilityRole="button"
                accessibilityLabel="Đánh dấu tất cả đã đọc"
                onPress={handleMarkAllRead}
                style={({ pressed }) => [styles.markAllBtn, pressed && styles.pressed]}
              >
                <Icon name="check" size={12} color={semantic.color.accent} />
                <Text style={styles.markAllText}>Đánh dấu đã đọc</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Làm mới hộp thư"
            accessibilityState={{ disabled: refreshing, busy: refreshing }}
            testID="refresh-conversations-button"
            disabled={refreshing}
            style={({ pressed }) => [
              styles.refreshButton,
              refreshing && styles.disabled,
              pressed && !refreshing && styles.pressed,
            ]}
            onPress={refresh}
          >
            <Icon name="refresh-cw" size={18} color={colors.brand} />
          </Pressable>
        </View>
      ) : null}

      {hasVisibleRestriction ? (
        <View style={{ marginHorizontal: space.lg, marginBottom: space.sm }}>
          <RestrictedAccountNotice />
        </View>
      ) : null}

      {error ? (
        <View style={{ marginHorizontal: space.lg, marginBottom: space.sm }}>
          <Notice message={error} error />
        </View>
      ) : null}

      <FlatList
        data={conversations}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={semantic.color.accent}
            colors={[semantic.color.accent]}
          />
        }
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          !refreshing ? (
            <View style={styles.emptyContainer} testID="conversations-empty-state">
              <Text style={styles.emptyTitle}>Chưa có cuộc hội thoại nào</Text>
              <Text style={ui.caption}>
                Hãy chọn một tin đăng công khai và nhấn "Nhắn tin" hoặc "Thương lượng giá" để bắt đầu trao đổi.
              </Text>
            </View>
          ) : undefined
        }
        renderItem={renderConversationCard}
      />
    </SafeAreaView>
  );
}

const EMPTY_SEEN_MAP: Record<string, number> = {};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  toolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    flex: 1,
  },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
  },
  markAllText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  refreshButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  listContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.md,
    flexGrow: 1,
  },
  card: {
    backgroundColor: colors.surface,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    gap: space.xs,
  },
  cardUnread: {
    backgroundColor: semantic.color.bgWarmTint,
    borderColor: semantic.color.accentBorder,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.sm,
  },
  counterpartyName: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  timeUnreadGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  updatedTime: {
    fontSize: 12,
    color: colors.muted,
  },
  updatedTimeUnread: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: semantic.color.accent,
  },
  metaBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
  },
  listingTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.brand,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
    marginVertical: 2,
  },
  listingPriceText: {
    fontSize: 13,
    color: colors.muted,
  },
  lastMessage: {
    fontSize: 13,
    color: colors.muted,
    marginTop: 2,
  },
  lastMessageUnread: {
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: 12,
  },
  badgeSuccess: {
    backgroundColor: '#e6f4ea',
  },
  badgeSuccessText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#137333',
  },
  badgePending: {
    backgroundColor: '#fef7e0',
  },
  badgePendingText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#b06000',
  },
  badgeNeutral: {
    backgroundColor: '#f1f3f4',
  },
  badgeNeutralText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#5f6368',
  },
  badgeDanger: {
    backgroundColor: '#fff0ec',
  },
  badgeDangerText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.danger,
  },
  badgeBuyer: {
    backgroundColor: '#e8f0fe',
  },
  badgeBuyerText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#1a73e8',
  },
  badgeSeller: {
    backgroundColor: '#f3e8fd',
  },
  badgeSellerText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#7627bb',
  },
  emptyContainer: {
    padding: space.xl,
    borderRadius: radius.md,
    backgroundColor: '#f2ede4',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.xl,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  disabled: {
    opacity: primitive.opacity.disabled,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
