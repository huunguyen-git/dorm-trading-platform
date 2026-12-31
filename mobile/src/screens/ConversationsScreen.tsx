import { locale, useTranslation } from '../i18n';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { Nav } from '../navigation';
import { MediaImage } from '../components/MediaImage';
import { resolveUserRestriction, useSession } from '../auth/session';
import { useChat } from '../chat/store';
import { useConversationRefresh } from '../chat/useConversationRefresh';
import type { ConversationSummary } from '../chat/types';
import { Action, Notice, ui } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { Icon, NotificationBadge } from '../components/ui';
import { UserAvatar } from '../components/ui/UserAvatar';
import { primitive, semantic } from '../theme';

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
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const token = useSession((s) => s.token);
  const user = useSession((s) => s.user);
  const restriction = useSession((s) => s.restriction);
  const restrictionDismissed = useSession((s) => s.restrictionDismissed);
  const hasVisibleRestriction = Boolean(
    restriction ?? (restrictionDismissed ? null : resolveUserRestriction(user)),
  );
  const { conversations, error, loadConversations, clearError,
    nextConversationCursor, loadMoreConversations, loadingMoreConversations } = useChat();
  const { refreshing, refresh } = useConversationRefresh(loadConversations, clearError);

  const renderConversationCard = ({ item }: { item: ConversationSummary }) => {
    const listingTitle =
      item.listing?.title ?? item.listingTitle ?? t('Tin đăng đã bị gỡ hoặc không còn tồn tại');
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
          ? t('{0}: Đề nghị giá {1} ₫', item.lastMessage.senderName, (item.lastMessage.offeredPrice ?? 0).toLocaleString(locale()))
          : `${item.lastMessage.senderName}:`
      : t('Chưa có tin nhắn nào.');

    const roleLabel =
      user?.id && item.buyerId === user.id
        ? t('Vai trò: Mua')
        : user?.id && item.sellerId === user.id
          ? t('Vai trò: Bán')
          : null;
    const isBuyerRole = Boolean(user?.id && item.buyerId === user.id);
    const counterpartyAvatar = isBuyerRole ? item.seller?.avatarUrl : item.buyer?.avatarUrl;
    const updatedTime = formatConversationTime(item.lastMessage?.createdAt ?? item.updatedAt);

    const orderCue =
      item.activeOrderStatus === 'YEU_CAU'
        ? { label: t('Đã gửi yêu cầu giữ chỗ'), tone: 'warning' as const }
        : item.activeOrderStatus
          ? { label: t('Đang giữ chỗ'), tone: 'accent' as const }
          : isBuyerRole && item.agreedPrice != null && item.listingStatus === 'CONG_KHAI'
            ? { label: t('Sẵn sàng giữ chỗ →'), tone: 'success' as const }
            : null;

    return (
      <Pressable
        testID={`conversation-item-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={t('Hội thoại với {0}', item.counterpartyName)}
        onPress={() => navigation.navigate('Chat', { conversationId: item.id })}
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      >
        <View style={styles.cardHeader}>
          <UserAvatar
            size={40}
            uri={counterpartyAvatar}
            name={item.counterpartyName}
          />
          <View style={styles.headerTextCol}>
            <View style={styles.headerTopRow}>
              <Text style={styles.counterpartyName} numberOfLines={1}>
                {item.counterpartyName}
              </Text>
              <View style={styles.headerTimeBadgeRow}>
                {(item.unreadCount ?? 0) > 0 ? (
                  <NotificationBadge
                    count={item.unreadCount}
                    size="sm"
                    testID={`conversation-unread-${item.id}`}
                  />
                ) : null}
                {updatedTime ? (
                  <Text style={styles.updatedTime} testID={`conversation-time-${item.id}`}>
                    {updatedTime}
                  </Text>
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
                    <Text style={styles.badgeDangerText}>{t('Tài khoản hạn chế')}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.listingRow}>
          {item.listingThumbnailUrl ? (
            <MediaImage
              uri={item.listingThumbnailUrl}
              style={styles.listingThumb}
              resizeMode="cover"
              accessibilityLabel={listingTitle}
            />
          ) : null}
          <View style={styles.listingBody}>
            <Text
              style={[
                styles.listingTitle,
                isListingRemoved && styles.listingTitleRemoved,
              ]}
              numberOfLines={1}
            >
              {isListingRemoved ? t('Tin đăng đã bị gỡ') : listingTitle}
            </Text>

            <View style={styles.priceRow}>
              {item.agreedPrice != null ? (
                <View style={[styles.badge, styles.badgeSuccess]}>
                  <Text style={styles.badgeSuccessText}>
                    {t('Giá thỏa thuận:')} {item.agreedPrice.toLocaleString(locale())} ₫
                  </Text>
                </View>
              ) : null}
              {item.agreedPrice != null &&
              item.listingPrice != null &&
              item.agreedPrice < item.listingPrice ? (
                <View style={[styles.badge, styles.badgeNeutral]}>
                  <Text style={styles.badgeNeutralText}>
                    -{(item.listingPrice - item.agreedPrice).toLocaleString(locale())} ₫
                  </Text>
                </View>
              ) : null}
              {item.pendingOfferPrice != null ? (
                <View style={[styles.badge, styles.badgePending]}>
                  <Text style={styles.badgePendingText}>
                    {t('Đề nghị đang chờ:')} {item.pendingOfferPrice.toLocaleString(locale())} ₫
                  </Text>
                </View>
              ) : null}
              {item.agreedPrice == null && item.pendingOfferPrice == null ? (
                isFree && !isListingRemoved ? (
                  <View style={[styles.badge, styles.badgeNeutral]}>
                    <Text style={styles.badgeNeutralText}>{t('Cho tặng miễn phí (0 ₫)')}</Text>
                  </View>
                ) : item.listingPrice != null ? (
                  <Text style={styles.listingPriceText}>
                    {t('Giá niêm yết:')} {item.listingPrice.toLocaleString(locale())} ₫
                  </Text>
                ) : null
              ) : null}
            </View>
          </View>
        </View>

        <View style={styles.footerRow}>
          <Text
            style={[
              styles.lastMessage,
              (item.unreadCount ?? 0) > 0 && styles.lastMessageUnread,
            ]}
            numberOfLines={2}
          >
            {lastMessagePreview}
          </Text>
          {orderCue ? (
            <View
              style={[
                styles.cuePill,
                orderCue.tone === 'success' && styles.badgeSuccess,
                orderCue.tone === 'warning' && styles.badgePending,
                orderCue.tone === 'accent' && styles.badgeAccent,
              ]}
            >
              <Text
                style={[
                  styles.cuePillText,
                  orderCue.tone === 'success' && styles.badgeSuccessText,
                  orderCue.tone === 'warning' && styles.badgePendingText,
                  orderCue.tone === 'accent' && styles.badgeAccentText,
                ]}
              >
                {orderCue.label}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.container}>
      <View style={styles.header}>
        <View style={ui.brandPill}>
          <Icon name="message-circle" size={12} color={semantic.color.accent} />
          <Text style={ui.brand}>UNIPASS</Text>
        </View>
        <Text style={styles.pageTitle}>{t('Hộp thư cá nhân')}</Text>
        <Text style={ui.caption}>
          {t('Trao đổi trực tiếp về tình trạng đồ, địa điểm hẹn gặp và thương lượng mức giá.')}
        </Text>
        <View style={styles.actionsBar}>
          <Action
            secondary
            compact
            icon="refresh-cw"
            title={t('Làm mới')}
            testID="refresh-conversations-button"
            disabled={!token || Boolean(user && !user.roles.includes('MEMBER'))}
            onPress={refresh}
          />
        </View>
      </View>

      {hasVisibleRestriction ? (
        <View style={styles.noticeWrap}>
          <RestrictedAccountNotice />
        </View>
      ) : null}

      {error ? (
        <View style={styles.noticeWrap}>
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
          />
        }
        contentContainerStyle={styles.listContent}
        ListFooterComponent={nextConversationCursor ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void loadMoreConversations()}
            disabled={loadingMoreConversations}
            style={{ alignSelf: 'center', padding: primitive.space[3] }}
          >
            <Text style={ui.caption}>{loadingMoreConversations ? t('Đang tải…') : t('Xem thêm hội thoại')}</Text>
          </Pressable>
        ) : undefined}
        ListEmptyComponent={
          !refreshing ? (
            <View style={styles.emptyContainer} testID="conversations-empty-state">
              <View style={styles.emptyIconCircle}>
                <Icon name="inbox" size={24} color={semantic.color.accent} />
              </View>
              <Text style={styles.emptyTitle}>{t('Chưa có cuộc hội thoại nào')}</Text>
              <Text style={[ui.caption, styles.emptyCaption]}>
                {t('Hãy chọn một tin đăng công khai và nhấn "Nhắn tin" hoặc "Thương lượng giá" để bắt đầu trao đổi.')}
              </Text>
            </View>
          ) : undefined
        }
        renderItem={renderConversationCard}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  header: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[4],
    paddingBottom: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: semantic.color.borderHairline,
    gap: primitive.space[1],
  },
  pageTitle: {
    ...semantic.type.screenTitle,
  },
  actionsBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
    marginTop: primitive.space[2.5],
  },
  noticeWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[2.5],
  },
  listContent: {
    padding: semantic.spacing.pageX,
    gap: primitive.space[3],
    flexGrow: 1,
  },
  card: {
    backgroundColor: semantic.color.bgSurface,
    padding: primitive.space[4],
    borderRadius: primitive.radius.lg,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    gap: primitive.space[2.5],
    ...primitive.elevation.thumb,
  },
  cardPressed: {
    opacity: primitive.opacity.pressed,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  headerTextCol: {
    flex: 1,
    gap: 3,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  counterpartyName: {
    flex: 1,
    ...semantic.type.cardTitle,
  },
  headerTimeBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  updatedTime: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  metaBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  listingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    padding: primitive.space[2],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
  },
  listingThumb: {
    width: 40,
    height: 40,
    borderRadius: primitive.radius.sm,
    backgroundColor: semantic.color.bgTrack,
  },
  listingBody: {
    flex: 1,
    gap: 3,
  },
  listingTitle: {
    ...semantic.type.label,
    color: semantic.color.accent,
  },
  listingTitleRemoved: {
    fontStyle: 'italic',
    color: semantic.color.textSecondary,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  listingPriceText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  lastMessage: {
    ...semantic.type.caption,
    flex: 1,
  },
  lastMessageUnread: {
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  cuePill: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 3,
    borderRadius: primitive.radius.full,
  },
  cuePillText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
  },
  badge: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
  },
  badgeSuccess: {
    backgroundColor: semantic.color.successSoft,
  },
  badgeSuccessText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.success,
  },
  badgePending: {
    backgroundColor: semantic.color.warningSoft,
  },
  badgePendingText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.warning,
  },
  badgeAccent: {
    backgroundColor: semantic.color.accentSoft,
  },
  badgeAccentText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  badgeNeutral: {
    backgroundColor: semantic.color.bgTrack,
  },
  badgeNeutralText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textSecondary,
  },
  badgeDanger: {
    backgroundColor: semantic.color.dangerSoft,
  },
  badgeDangerText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.danger,
  },
  badgeBuyer: {
    backgroundColor: semantic.color.freeBg,
  },
  badgeBuyerText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.freeFg,
  },
  badgeSeller: {
    backgroundColor: semantic.color.accentSoft,
  },
  badgeSellerText: {
    fontSize: 11,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  emptyContainer: {
    padding: primitive.space[6],
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    alignItems: 'center',
    gap: primitive.space[2.5],
    marginTop: primitive.space[6],
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    ...semantic.type.sectionTitle,
  },
  emptyCaption: {
    textAlign: 'center',
  },
});
