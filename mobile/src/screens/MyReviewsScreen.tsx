import { useTranslation } from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { Nav } from '../navigation';
import { useSession } from '../auth/session';
import { pickImagesFromLibrary } from '../media/imagePicker';
import {
  extractReviewApiError,
  fetchReviewComplaintCases,
  respondSupplementalRequest,
  uploadComplaintEvidenceImages,
  withdrawReviewComplaint,
} from '../reviews/api';
import {
  formatComplaintStatusLabel,
  formatReviewStatusLabel,
  MAX_COMPLAINT_DESCRIPTION_LENGTH,
  MAX_COMPLAINT_IMAGES,
  selectReviewComplaintUserId,
  type ReviewComplaintCase,
  type SupplementalRequestItem,
  type UploadedReviewEvidence,
} from '../reviews/types';
import { formatShortDate } from '../listings/types';
import { Action } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { EmptyState, HairlineDivider, Icon, InlineBanner, StatusIndicator } from '../components/ui';
import { component, primitive, semantic } from '../theme';

export default function MyReviewsScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const userId = useSession(selectReviewComplaintUserId);
  const signedIn = useSession((s) => Boolean(s.token && s.user));

  if (!userId) {
    return (
      <SafeAreaView style={styles.center}>
        <RestrictedAccountNotice />
        <EmptyState
          icon="lock"
          title={signedIn ? t('Tài khoản chưa đủ điều kiện') : t('Cần đăng nhập')}
          subtitle={signedIn
            ? t('Chỉ thành viên đã xác minh mới có thể theo dõi đánh giá và khiếu nại.')
            : t('Đăng nhập để xem đánh giá và theo dõi trạng thái khiếu nại.')}
          primaryActionLabel={signedIn ? undefined : t('Đăng nhập')}
          onPrimaryAction={signedIn ? undefined : () => navigation.navigate('Login')}
        />
      </SafeAreaView>
    );
  }

  return <ReviewCases key={userId} userId={userId} />;
}

function ReviewCases({ userId }: { userId: string }) {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const locked = useSession((s) => s.user?.accountStatus === 'BI_KHOA');
  const [snapshot, setSnapshot] = useState<{ locked: boolean; items: ReviewComplaintCase[] } | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const loadingSequence = useRef(0);
  const withdrawing = useRef(false);

  const load = useCallback(async () => {
    if (selectReviewComplaintUserId(useSession.getState()) !== userId) return;
    const sequence = ++loadingSequence.current;
    setLoadError('');
    try {
      const cases = await fetchReviewComplaintCases();
      if (sequence === loadingSequence.current) setSnapshot({ locked, items: cases });
    } catch (err) {
      if (sequence === loadingSequence.current) {
        setLoadError(extractReviewApiError(err, t('Không thể tải danh sách đánh giá.')).message);
      }
    }
  }, [t, locked, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => navigation.addListener?.('focus', () => void load()), [navigation, load]);

  const confirmWithdraw = (complaintId: string) => {
    Alert.alert(
      t('Rút khiếu nại đánh giá'),
      t('Sau khi rút khiếu nại, người mua sẽ được mở lại quyền sửa/xóa và bạn không thể gửi khiếu nại mới cho cùng đánh giá này. Tiếp tục?'),
      [
        { text: t('Giữ nguyên'), style: 'cancel' },
        {
          text: t('Rút khiếu nại'),
          style: 'destructive',
          onPress: () => void performWithdraw(complaintId),
        },
      ],
    );
  };

  const performWithdraw = async (complaintId: string) => {
    if (withdrawing.current || selectReviewComplaintUserId(useSession.getState()) !== userId) return;
    withdrawing.current = true;
    setBusyId(complaintId);
    setError('');
    setNotice('');
    try {
      await withdrawReviewComplaint(complaintId);
      setNotice(t('Đã rút khiếu nại đánh giá.'));
      await load();
    } catch (err) {
      setError(extractReviewApiError(err, t('Không thể rút khiếu nại.')).message);
    } finally {
      withdrawing.current = false;
      setBusyId(null);
    }
  };

  const handleResponded = (reviewId: string, requestId: string) => {
    setSnapshot((previous) => previous && {
      ...previous,
      items: previous.items.map((item) => item.reviewId === reviewId
        ? {
            ...item,
            pendingSupplementalRequests: item.pendingSupplementalRequests.filter((req) => req.id !== requestId),
          }
        : item),
    });
    setNotice(t('Đã gửi thông tin bổ sung cho Kiểm duyệt viên.'));
    void load();
  };

  const visibleReviews = snapshot?.locked === locked ? snapshot.items : null;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <RestrictedAccountNotice />
        {notice ? <InlineBanner testID="reviews-notice" tone="success" message={notice} /> : null}
        {error ? <InlineBanner testID="reviews-error" tone="danger" message={error} /> : null}
        {loadError ? (
          <InlineBanner
            testID="reviews-load-error"
            tone="danger"
            message={loadError}
            actionLabel={t('Tải lại')}
            onActionPress={() => void load()}
          />
        ) : null}

        {visibleReviews == null && !loadError ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={semantic.color.accent} />
            <Text style={styles.caption}>{t('Đang tải đánh giá và khiếu nại…')}</Text>
          </View>
        ) : visibleReviews?.length === 0 ? (
          <EmptyState
            testID="reviews-empty"
            icon="award"
            title={t('Chưa có đánh giá nào')}
            subtitle={t('Đánh giá đã nhận, kết quả khiếu nại và yêu cầu bổ sung sẽ hiển thị tại đây.')}
          />
        ) : (
          visibleReviews?.map((item) => {
            const isBuyer = item.viewerRole === 'BUYER';
            const unpublishedForSeller = !isBuyer && item.status === 'CHO_XET';
            const complaint = isBuyer ? null : item.complaint;
            const complaintTone =
              complaint?.status === 'DA_XU_LY'
                ? complaint.conclusion === 'CHAP_NHAN_KHIEU_NAI'
                  ? 'success'
                  : 'neutral'
                : complaint?.status === 'DA_RUT'
                  ? 'neutral'
                  : 'warning';

            return (
              <View key={item.reviewId} style={styles.card} testID={`received-review-${item.reviewId}`}>
                <View style={styles.cardHeader}>
                  {!unpublishedForSeller ? (
                    <View style={styles.starBadge}>
                      <Icon name="star" size={14} color={semantic.color.ratingStar} />
                      <Text style={styles.starText}>{item.stars}/5 sao</Text>
                    </View>
                  ) : null}
                  <StatusIndicator
                    variant="soft"
                    tone={item.status === 'CHO_XET' ? 'warning' : item.status === 'CHAP_NHAN' ? 'success' : 'neutral'}
                    label={formatReviewStatusLabel(item.status)}
                  />
                </View>

                <Text style={styles.listingTitle}>{item.listingTitle}</Text>
                {isBuyer ? (
                  <Text style={styles.meta}>{t('Đánh giá bạn đã gửi')}</Text>
                ) : !unpublishedForSeller ? (
                  <Text style={styles.meta}>
                    {t('Người mua:')} {item.buyerName}
                    {item.publishedAt ? t(' · Công khai: {0}', formatShortDate(item.publishedAt)) : ''}
                  </Text>
                ) : null}

                {!unpublishedForSeller && item.comment ? <Text style={styles.comment}>“{item.comment}”</Text> : null}

                {!isBuyer && !unpublishedForSeller && typeof item.appliedScoreDelta === 'number' &&
                item.appliedScoreDelta !== 0 ? (
                  <Text style={styles.scoreDelta}>
                    {t('Tác động điểm đánh giá:')} {item.appliedScoreDelta > 0 ? '+' : ''}
                    {item.appliedScoreDelta} {t('điểm')}
                  </Text>
                ) : null}

                {complaint ? (
                  <View style={styles.complaintBox} testID={`complaint-status-${complaint.id}`}>
                    <View style={styles.complaintHeader}>
                      <StatusIndicator
                        variant="urgent"
                        tone={complaintTone}
                        label={formatComplaintStatusLabel(complaint.status, complaint.conclusion)}
                      />
                    </View>
                    <Text style={styles.complaintReason}>{t('Lý do:')} {complaint.reasonLabel}</Text>
                    {complaint.description ? (
                      <Text style={styles.meta}>{complaint.description}</Text>
                    ) : null}
                    {complaint.moderationRationale ? (
                      <Text style={styles.rationale}>
                        {t('Kết luận kiểm duyệt:')} {complaint.moderationRationale}
                      </Text>
                    ) : null}
                    {complaint.status === 'CHO_XU_LY' ? (
                      <Pressable
                        testID={`withdraw-complaint-${complaint.id}`}
                        disabled={busyId !== null}
                        onPress={() => confirmWithdraw(complaint.id)}
                        style={({ pressed }) => [styles.withdrawBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.withdrawBtnText}>
                          {busyId === complaint.id ? t('Đang rút…') : t('Rút khiếu nại')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : isBuyer || unpublishedForSeller ? null : item.canComplain ? (
                  <>
                    <HairlineDivider />
                    <View style={styles.complainFooter}>
                      <Text style={styles.deadlineText}>
                        {t('Còn')} {item.daysRemainingToComplain} {t('ngày để khiếu nại')}
                      </Text>
                      <Pressable
                        testID={`complain-review-${item.reviewId}`}
                        onPress={() =>
                          navigation.navigate('ReviewComplaint', {
                            viewerId: userId,
                            reviewId: item.reviewId,
                            reviewVersion: item.version,
                            listingTitle: item.listingTitle,
                            buyerName: item.buyerName,
                            stars: item.stars,
                            comment: item.comment,
                            daysRemaining: item.daysRemainingToComplain,
                          })
                        }
                        style={({ pressed }) => [styles.complainBtn, pressed && styles.pressed]}
                      >
                        <Icon name="flag" size={14} color={semantic.color.danger} />
                        <Text style={styles.complainBtnText}>{t('Khiếu nại đánh giá')}</Text>
                      </Pressable>
                    </View>
                  </>
                ) : (
                  <Text style={styles.expiredNote}>
                    {item.status === 'DA_GO'
                      ? t('Đánh giá đã được gỡ khỏi hồ sơ.')
                      : t('Đã hết thời hạn 7 ngày để khiếu nại đánh giá này.')}
                  </Text>
                )}

                {item.pendingSupplementalRequests.map((req) =>
                  req.status === 'CHO_PHAN_HOI' ? (
                    <SupplementalReply
                      key={req.id}
                      userId={userId}
                      reviewId={item.reviewId}
                      request={req}
                      onResponded={handleResponded}
                    />
                  ) : null,
                )}
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SupplementalReply({
  userId,
  reviewId,
  request,
  onResponded,
}: {
  userId: string;
  reviewId: string;
  request: SupplementalRequestItem;
  onResponded: (reviewId: string, requestId: string) => void;
}) {
  const t = useTranslation();
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState<UploadedReviewEvidence[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'uploading' | 'sending' | null>(null);
  const operationInFlight = useRef(false);
  const remaining = MAX_COMPLAINT_IMAGES - evidence.length;

  const attachImages = async () => {
    if (operationInFlight.current || remaining <= 0) return;
    operationInFlight.current = true;
    setPending('uploading');
    setError('');
    try {
      const assets = await pickImagesFromLibrary(remaining);
      if (!assets.length || selectReviewComplaintUserId(useSession.getState()) !== userId) return;
      const uploaded = await uploadComplaintEvidenceImages(reviewId, assets);
      setEvidence((previous) => [...previous, ...uploaded]);
    } catch (err) {
      setError(extractReviewApiError(err, t('Không thể tải ảnh bổ sung.')).message);
    } finally {
      operationInFlight.current = false;
      setPending(null);
    }
  };

  const send = async () => {
    if (operationInFlight.current || selectReviewComplaintUserId(useSession.getState()) !== userId) return;
    const responseNote = note.trim();
    if (!responseNote && !evidence.length) {
      setError(t('Vui lòng nhập phản hồi hoặc đính kèm ít nhất một ảnh bổ sung.'));
      return;
    }
    operationInFlight.current = true;
    setPending('sending');
    setError('');
    try {
      await respondSupplementalRequest(request.id, responseNote, evidence.map((item) => item.id));
      onResponded(reviewId, request.id);
    } catch (err) {
      setError(extractReviewApiError(err, t('Không thể gửi phản hồi bổ sung.')).message);
    } finally {
      operationInFlight.current = false;
      setPending(null);
    }
  };

  return (
    <View style={styles.supplementalBox} testID={`supplemental-req-${request.id}`}>
      <Text style={styles.supplementalTitle}>{t('Yêu cầu bổ sung từ Kiểm duyệt viên')}</Text>
      <Text style={styles.meta}>{request.requestNote}</Text>
      <TextInput
        testID={`supplemental-input-${request.id}`}
        accessibilityLabel={t('Nội dung phản hồi bổ sung')}
        multiline
        editable={pending !== 'sending'}
        maxLength={MAX_COMPLAINT_DESCRIPTION_LENGTH}
        value={note}
        onChangeText={setNote}
        placeholder={t('Nhập thông tin giải trình bổ sung…')}
        placeholderTextColor={semantic.color.textSecondary}
        style={styles.supplementalInput}
      />
      <Action
        testID={`supplemental-pick-images-${request.id}`}
        title={pending === 'uploading' ? t('Đang đính kèm ảnh…') : t('Đính kèm ảnh ({0}/{1})', evidence.length, MAX_COMPLAINT_IMAGES)}
        variant="secondary"
        icon="image"
        disabled={pending !== null || remaining <= 0}
        onPress={() => void attachImages()}
      />
      {evidence.map((item, index) => (
        <View key={item.id} style={styles.evidenceRow}>
          {item.localUri ? <Image source={{ uri: item.localUri }} style={styles.evidenceThumb} /> : null}
          <Text style={styles.evidenceName} numberOfLines={1}>{item.originalFilename ?? t('Ảnh {0}', index + 1)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Bỏ ảnh {0}', index + 1)}
            disabled={pending !== null}
            onPress={() => setEvidence((previous) => previous.filter((image) => image.id !== item.id))}
            style={({ pressed }) => [styles.removeEvidenceButton, pressed && styles.pressed]}
          >
            <Icon name="x" size={16} color={semantic.color.textSecondary} />
          </Pressable>
        </View>
      ))}
      {error ? <InlineBanner testID={`supplemental-error-${request.id}`} tone="danger" message={error} /> : null}
      <Action
        testID={`supplemental-send-${request.id}`}
        title={pending === 'sending' ? t('Đang gửi…') : t('Gửi phản hồi bổ sung')}
        disabled={pending !== null}
        onPress={() => void send()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.color.bgCanvas },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: semantic.spacing.section },
  content: { padding: semantic.spacing.pageX, gap: primitive.space[3], paddingBottom: primitive.space[8] },
  loadingWrap: { paddingVertical: primitive.space[8], alignItems: 'center', gap: primitive.space[2] },
  caption: { ...semantic.type.caption },
  card: {
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    padding: primitive.space[4],
    gap: primitive.space[2.5],
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: primitive.space[2] },
  starBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: semantic.color.ratingBg,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
  },
  starText: { ...semantic.type.label, color: semantic.color.ratingText },
  listingTitle: { ...semantic.type.cardTitle },
  meta: { ...semantic.type.caption },
  comment: { ...semantic.type.body, fontStyle: 'italic' },
  scoreDelta: { ...semantic.type.micro, color: semantic.color.textSecondary },
  complaintBox: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    padding: primitive.space[3],
    gap: primitive.space[1.5],
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  complaintHeader: { flexDirection: 'row', alignItems: 'center' },
  complaintReason: { ...semantic.type.label },
  rationale: { ...semantic.type.caption, color: semantic.color.textPrimary },
  withdrawBtn: {
    alignSelf: 'flex-start',
    marginTop: primitive.space[1],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.danger,
  },
  withdrawBtnText: { ...semantic.type.label, color: semantic.color.danger },
  complainFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: primitive.space[2] },
  deadlineText: { ...semantic.type.micro, color: semantic.color.warning },
  complainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.dangerSoft,
  },
  complainBtnText: { ...semantic.type.label, color: semantic.color.danger },
  expiredNote: { ...semantic.type.micro },
  supplementalBox: {
    backgroundColor: semantic.color.warningSoft,
    borderRadius: primitive.radius.lg,
    padding: primitive.space[3],
    gap: primitive.space[2],
  },
  supplementalTitle: { ...semantic.type.label, color: semantic.color.warning },
  supplementalInput: {
    minHeight: 72,
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.borderStrong,
    backgroundColor: semantic.color.bgSurface,
    padding: primitive.space[2.5],
    color: semantic.color.textPrimary,
    textAlignVertical: 'top',
  },
  evidenceRow: { flexDirection: 'row', alignItems: 'center', gap: primitive.space[2] },
  evidenceThumb: { width: 44, height: 44, borderRadius: primitive.radius.sm },
  evidenceName: { ...semantic.type.caption, flex: 1 },
  removeEvidenceButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: primitive.opacity.pressed },
});
