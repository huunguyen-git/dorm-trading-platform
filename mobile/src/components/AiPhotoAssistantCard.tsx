import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { toPersistableMediaUrl } from '../api/client';
import { MediaImage } from './MediaImage';
import { useSession } from '../auth/session';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { formatVnd } from '../listings/types';
import {
  MAX_LISTING_IMAGES,
  pickImagesFromLibrary,
  takePhotoWithCamera,
  uploadListingImages,
} from '../media/imagePicker';
import { extractAnalyzableMediaUrls, generateAiListingDraft, isAbortError } from '../ai/api';
import type {
  AiApplyResult,
  AiDefectSeverity,
  AiDraftContextMode,
  AiListingDraftResponse,
  AiMissingAngle,
} from '../ai/types';
import { Icon, InlineBanner } from './ui';
import { component, primitive, semantic } from '../theme';

export interface AiPhotoAssistantCardProps {
  contextMode: AiDraftContextMode;
  images: string[];
  maxImages?: number;
  disabled?: boolean;
  onAddUploadedImages: (uploadedUrls: string[]) => void;
  onReplaceImageAt?: (index: number, newUrl: string) => void;
  onApplyDraft: (
    draft: AiListingDraftResponse,
    options: { overwriteExisting: boolean; includePrice?: boolean },
  ) => AiApplyResult;
  onApplySuggestedPrice?: (priceVnd: number) => void;
  onUndoAiApply?: () => void;
  canUndo?: boolean;
  onBusyChange?: (busy: boolean) => void;
  needsInventoryLink?: boolean;
  quickCreatingInventory?: boolean;
  onQuickCreateAndLinkInventory?: (draft: AiListingDraftResponse) => Promise<void>;
}

const DEFECT_SEVERITY_META: Record<
  AiDefectSeverity,
  { label: string; bg: string; fg: string }
> = {
  MINOR: {
    label: 'Nhẹ',
    bg: semantic.color.warningSoft,
    fg: semantic.color.warning,
  },
  MODERATE: {
    label: 'Vừa',
    bg: semantic.color.accentSoft,
    fg: semantic.color.accent,
  },
  MAJOR: {
    label: 'Nặng',
    bg: semantic.color.dangerSoft,
    fg: semantic.color.danger,
  },
};

const ANALYSIS_STAGES = [
  'Kiểm tra chất lượng ảnh',
  'Nhận diện sản phẩm & mã vạch',
  'Đánh giá tình trạng & góc chụp',
];

const QUALITY_ISSUE_LABELS: Record<string, string> = {
  BLURRY: 'Ảnh mờ',
  SLIGHTLY_BLURRY: 'Hơi thiếu nét',
  TOO_DARK: 'Thiếu sáng',
  OVEREXPOSED: 'Chói sáng',
  LOW_RESOLUTION: 'Độ phân giải thấp',
  UNREADABLE: 'Không đọc được',
};

export default function AiPhotoAssistantCard({
  contextMode,
  images,
  maxImages = MAX_LISTING_IMAGES,
  disabled = false,
  onAddUploadedImages,
  onReplaceImageAt,
  onApplyDraft,
  onApplySuggestedPrice,
  onUndoAiApply,
  canUndo = false,
  onBusyChange,
  needsInventoryLink = false,
  quickCreatingInventory = false,
  onQuickCreateAndLinkInventory,
}: AiPhotoAssistantCardProps) {
  const token = useSession((s) => s.token);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'analyzing'>('idle');
  const [stageIndex, setStageIndex] = useState(0);
  const [activeAngleLabel, setActiveAngleLabel] = useState<string | null>(null);
  const [sellerHint, setSellerHint] = useState('');
  const [hintExpanded, setHintExpanded] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(true);
  const [draft, setDraft] = useState<AiListingDraftResponse | null>(null);
  const [applySummary, setApplySummary] = useState<AiApplyResult | null>(null);
  const [priceApplied, setPriceApplied] = useState(false);
  const [error, setError] = useState('');
  const [lastAnalyzedKey, setLastAnalyzedKey] = useState('');
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const activeAbortRef = useRef<AbortController | null>(null);
  const latestImagesRef = useRef(images);
  latestImagesRef.current = images;
  const latestDraftRef = useRef(draft);
  latestDraftRef.current = draft;
  const latestSellerHintRef = useRef(sellerHint);
  latestSellerHintRef.current = sellerHint;
  const onAddUploadedImagesRef = useRef(onAddUploadedImages);
  onAddUploadedImagesRef.current = onAddUploadedImages;
  const onReplaceImageAtRef = useRef(onReplaceImageAt);
  onReplaceImageAtRef.current = onReplaceImageAt;
  const onApplyDraftRef = useRef(onApplyDraft);
  onApplyDraftRef.current = onApplyDraft;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  const analyzableUrls = useMemo(() => extractAnalyzableMediaUrls(images), [images]);
  const currentImagesKey = analyzableUrls.join('|');
  const hasNewUnanalyzedPhotos =
    Boolean(draft) && analyzableUrls.length > 0 && currentImagesKey !== lastAnalyzedKey;
  const remainingSlots = Math.max(0, maxImages - images.length);
  const isBusy = phase !== 'idle';
  const controlsDisabled = disabled || isBusy || quickCreatingInventory;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      onBusyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  const resolveLiveRetakeIndex = (
    angle: AiMissingAngle | undefined,
    currentDraft: AiListingDraftResponse | null,
    currentImages: string[],
  ): number | null => {
    if (!angle || typeof angle.retakePhotoIndex !== 'number' || angle.retakePhotoIndex < 0) {
      return null;
    }
    const qualityEntry = currentDraft?.photoQuality.find(
      (q) => q.photoIndex === angle.retakePhotoIndex,
    );
    if (qualityEntry?.mediaUrl) {
      const targetCanonical = toPersistableMediaUrl(qualityEntry.mediaUrl);
      const matchedIdx = currentImages.findIndex(
        (img) => toPersistableMediaUrl(img) === targetCanonical,
      );
      return matchedIdx >= 0 ? matchedIdx : null;
    }
    return angle.retakePhotoIndex < currentImages.length ? angle.retakePhotoIndex : null;
  };

  useEffect(() => {
    if (phase !== 'analyzing') {
      setStageIndex(0);
      return;
    }
    const t1 = setTimeout(() => setStageIndex(1), 1100);
    const t2 = setTimeout(() => setStageIndex(2), 2600);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [phase]);

  const handleFailure = (err: unknown, fallback: string) => {
    if (isRestrictedError(err)) {
      if (!useSession.getState().restriction) {
        useSession.setState({ restriction: err.restriction, restrictionDismissed: false });
      }
      setError('');
      return;
    }
    const parsed = extractApiError(err, fallback);
    if (parsed.code === 'AI_SERVICE_UNAVAILABLE' || parsed.code === 'AI_SERVICE_DISABLED') {
      setError(
        parsed.message ||
          'Trợ lý AI đang tạm bận. Bạn vẫn có thể nhập thông tin bài đăng thủ công bên dưới.',
      );
      return;
    }
    if (parsed.code === 'RATE_LIMITED') {
      setError(
        parsed.message ||
          'Bạn đã dùng AI quá nhiều lần trong ít phút. Vui lòng đợi một lát rồi thử lại.',
      );
      return;
    }
    setError(parsed.message);
  };

  const runAnalysis = async (
    targetUrls: string[],
    options?: { forceRefresh?: boolean; overwriteExisting?: boolean },
  ) => {
    const cleanUrls = extractAnalyzableMediaUrls(targetUrls);
    if (cleanUrls.length === 0) {
      if (isMountedRef.current) {
        setError(
          'Vui lòng chụp hoặc chọn ít nhất 1 ảnh từ thiết bị để AI phân tích (không áp dụng cho liên kết ảnh ngoài).',
        );
      }
      return;
    }

    activeAbortRef.current?.abort();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    activeAbortRef.current = controller;

    if (isMountedRef.current) {
      setError('');
      setPhase('analyzing');
    }

    try {
      const result = await generateAiListingDraft(
        {
          mediaUrls: cleanUrls,
          contextMode,
          sellerHint: latestSellerHintRef.current.trim() || undefined,
          forceRefresh: options?.forceRefresh,
        },
        controller ? { signal: controller.signal } : undefined,
      );
      if (!isMountedRef.current || controller?.signal.aborted) {
        return;
      }

      setDraft(result);
      setLastAnalyzedKey(cleanUrls.join('|'));
      setDetailsExpanded(true);
      setPriceApplied(false);

      const applied = onApplyDraftRef.current(result, {
        overwriteExisting: Boolean(options?.overwriteExisting),
      });
      setApplySummary(applied);
    } catch (err) {
      if (!isMountedRef.current || controller?.signal.aborted || isAbortError(err)) {
        return;
      }
      handleFailure(
        err,
        'Không thể phân tích ảnh bằng AI lúc này. Bạn vẫn có thể tự nhập thông tin bên dưới.',
      );
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setPhase('idle');
        setActiveAngleLabel(null);
      }
    }
  };

  const mergeAndDeduplicateUrls = (base: string[], added: string[]): string[] => {
    const next = [...base];
    const seen = new Set(next.map(toPersistableMediaUrl));
    for (const raw of added) {
      const trimmed = raw.trim();
      if (!trimmed || next.length >= maxImages) continue;
      const canonical = toPersistableMediaUrl(trimmed);
      if (!seen.has(canonical)) {
        seen.add(canonical);
        next.push(trimmed);
      }
    }
    return next;
  };

  const handleCaptureAndAnalyze = async (
    source: 'camera' | 'library',
    angleContext?: AiMissingAngle,
  ) => {
    if (inFlightRef.current || controlsDisabled) return;
    const currentImages = latestImagesRef.current;
    const initialRetakeIndex = resolveLiveRetakeIndex(
      angleContext,
      latestDraftRef.current,
      currentImages,
    );
    const isRetake = initialRetakeIndex !== null && Boolean(onReplaceImageAtRef.current);
    const currentRemaining = Math.max(0, maxImages - currentImages.length);

    if (!isRetake && currentRemaining <= 0) {
      setError(`Đã đủ tối đa ${maxImages} ảnh. Hãy xóa bớt 1 ảnh nếu muốn chụp thêm góc mới.`);
      return;
    }

    inFlightRef.current = true;
    setError('');
    setActiveAngleLabel(angleContext?.label ?? null);

    try {
      let picked;
      if (source === 'camera') {
        const photo = await takePhotoWithCamera();
        picked = photo ? [photo] : [];
      } else {
        const slots = isRetake ? 1 : currentRemaining;
        picked = await pickImagesFromLibrary(slots);
      }

      if (!isMountedRef.current) return;
      if (picked.length === 0) {
        setActiveAngleLabel(null);
        return;
      }

      setPhase('uploading');
      const uploaded = await uploadListingImages(picked);
      if (!isMountedRef.current) return;
      if (uploaded.length === 0) {
        setError('Không nhận được đường dẫn ảnh sau khi tải lên. Vui lòng thử lại.');
        setPhase('idle');
        setActiveAngleLabel(null);
        return;
      }

      const uploadedUrls = uploaded.map((item) => item.url);
      const liveImages = latestImagesRef.current;
      const liveRetakeIndex = resolveLiveRetakeIndex(
        angleContext,
        latestDraftRef.current,
        liveImages,
      );
      let nextImages: string[];
      if (liveRetakeIndex !== null && onReplaceImageAtRef.current) {
        onReplaceImageAtRef.current(liveRetakeIndex, uploadedUrls[0]);
        nextImages = liveImages.map((img, idx) =>
          idx === liveRetakeIndex ? uploadedUrls[0] : img,
        );
      } else {
        onAddUploadedImagesRef.current(uploadedUrls);
        nextImages = mergeAndDeduplicateUrls(liveImages, uploadedUrls);
      }

      // Luôn giữ nguyên các trường người bán tự sửa tay; chỉ điền ô trống hoặc ô đang mang gợi ý AI.
      await runAnalysis(nextImages, {
        overwriteExisting: false,
      });
    } catch (err) {
      if (!isMountedRef.current || isAbortError(err)) {
        return;
      }
      handleFailure(err, 'Không thể chụp hoặc tải ảnh lên để phân tích.');
      setPhase('idle');
      setActiveAngleLabel(null);
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleAnalyzeExisting = async (forceRefresh = false) => {
    if (inFlightRef.current || controlsDisabled) return;
    inFlightRef.current = true;
    try {
      await runAnalysis(latestImagesRef.current, {
        forceRefresh,
        overwriteExisting: false,
      });
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleOverwriteWithAi = () => {
    if (!draft || controlsDisabled) return;
    const summary = onApplyDraftRef.current(draft, { overwriteExisting: true });
    setApplySummary(summary);
  };

  const handleApplyPrice = () => {
    if (!draft?.suggested.suggestedPriceVnd || !onApplySuggestedPrice || controlsDisabled) return;
    onApplySuggestedPrice(draft.suggested.suggestedPriceVnd);
    setPriceApplied(true);
  };

  const isInventoryMode = contextMode === 'INVENTORY';
  const hasPhotoQualityIssues = Boolean(
    draft?.photoQuality.some((q) => q.status !== 'GOOD'),
  );
  const hasMultiplePhotos = (draft?.photoQuality.length ?? 0) > 1;
  const hasDetailSections = Boolean(
    draft &&
      (draft.barcodes.length > 0 ||
        hasPhotoQualityIssues ||
        draft.missingAngles.length > 0 ||
        draft.defects.length > 0 ||
        (!isInventoryMode &&
          Boolean(draft.suggested.suggestedPriceVnd) &&
          Boolean(onApplySuggestedPrice)) ||
        (!isInventoryMode &&
          needsInventoryLink &&
          Boolean(onQuickCreateAndLinkInventory))),
  );

  return (
    <View style={styles.card} testID="ai-photo-assistant-card">
      {/* Warm Espresso Editorial Top Strip */}
      <View style={styles.headerBanner}>
        <View style={styles.headerLeft}>
          <View style={styles.apertureBadge}>
            <Icon name="aperture" size={18} color={semantic.color.textInverse} />
          </View>
          <View style={styles.headerTitleCol}>
            <Text style={styles.headerTitle}>Tự điền từ ảnh</Text>
            <Text style={styles.headerSubtitle}>
              {isInventoryMode
                ? 'Chụp hoặc chọn ảnh để điền sẵn tên và tình trạng.'
                : 'Chụp hoặc chọn ảnh để điền sẵn thông tin tin đăng.'}
            </Text>
          </View>
        </View>
      </View>

      {/* Main Warm Surface Body */}
      <View style={styles.body}>
        {/* Quick Camera / Library Studio Actions */}
        <View style={styles.actionRow}>
          <Pressable
            testID="ai-capture-camera-btn"
            accessibilityRole="button"
            accessibilityLabel="Chụp ảnh để tự điền thông tin"
            accessibilityState={{ disabled: controlsDisabled || remainingSlots <= 0, busy: isBusy }}
            disabled={controlsDisabled || remainingSlots <= 0}
            onPress={() => void handleCaptureAndAnalyze('camera')}
            style={({ pressed }) => [
              styles.primaryActionBtn,
              (controlsDisabled || remainingSlots <= 0) && styles.disabledControl,
              pressed && !controlsDisabled && remainingSlots > 0 && styles.primaryActionPressed,
            ]}
          >
            <Icon name="camera" size={16} color={semantic.color.textInverse} />
            <Text style={styles.primaryActionText}>Chụp ảnh</Text>
          </Pressable>

          <Pressable
            testID="ai-pick-library-btn"
            accessibilityRole="button"
            accessibilityLabel="Chọn ảnh từ thư viện để tự điền thông tin"
            accessibilityState={{ disabled: controlsDisabled || remainingSlots <= 0, busy: isBusy }}
            disabled={controlsDisabled || remainingSlots <= 0}
            onPress={() => void handleCaptureAndAnalyze('library')}
            style={({ pressed }) => [
              styles.secondaryActionBtn,
              (controlsDisabled || remainingSlots <= 0) && styles.disabledControl,
              pressed && !controlsDisabled && remainingSlots > 0 && styles.pressedState,
            ]}
          >
            <Icon name="image" size={16} color={semantic.color.textPrimary} />
            <Text style={styles.secondaryActionText}>Thư viện</Text>
          </Pressable>
        </View>

        {/* Analyze Already-Uploaded Photos Button */}
        {analyzableUrls.length > 0 && (!draft || hasNewUnanalyzedPhotos) && !isBusy ? (
          <Pressable
            testID="ai-analyze-existing-btn"
            accessibilityRole="button"
            accessibilityLabel={`Phân tích ${analyzableUrls.length} ảnh hiện có`}
            disabled={controlsDisabled}
            onPress={() => void handleAnalyzeExisting(false)}
            style={({ pressed }) => [
              styles.analyzeExistingBtn,
              controlsDisabled && styles.disabledControl,
              pressed && !controlsDisabled && styles.pressedState,
            ]}
          >
            <Icon name="zap" size={15} color={semantic.color.accent} />
            <Text style={styles.analyzeExistingText}>
              {hasNewUnanalyzedPhotos
                ? `Cập nhật từ ${analyzableUrls.length} ảnh mới`
                : `Tự điền từ ${analyzableUrls.length} ảnh đã có`}
            </Text>
            <Icon name="arrow-right" size={14} color={semantic.color.accent} />
          </Pressable>
        ) : null}

        {/* Optional Seller Context Seed */}
        {!isBusy ? (
          <View style={styles.hintWrap}>
            {!hintExpanded ? (
              <Pressable
                testID="ai-toggle-hint-btn"
                accessibilityRole="button"
                onPress={() => setHintExpanded(true)}
                style={styles.hintToggleLink}
              >
                <Icon name="edit-2" size={13} color={semantic.color.textSecondary} />
                <Text style={styles.hintToggleText} numberOfLines={1}>
                  {sellerHint.trim() ? `Ghi chú: "${sellerHint.trim()}"` : 'Thêm ghi chú'}
                </Text>
              </Pressable>
            ) : (
              <View style={styles.hintInputRow}>
                <TextInput
                  testID="ai-seller-hint-input"
                  accessibilityLabel="Ghi chú thêm cho ảnh"
                  placeholder="VD: Mua 3 tháng, còn hộp, dùng tốt..."
                  placeholderTextColor={semantic.color.textSecondary}
                  value={sellerHint}
                  onChangeText={setSellerHint}
                  maxLength={200}
                  editable={!controlsDisabled}
                  style={styles.hintInput}
                />
                <Pressable
                  testID="ai-close-hint-btn"
                  accessibilityRole="button"
                  accessibilityLabel="Xong ghi chú"
                  onPress={() => setHintExpanded(false)}
                  style={styles.hintCloseBtn}
                >
                  <Icon name="check" size={15} color={semantic.color.accent} />
                </Pressable>
              </View>
            )}
          </View>
        ) : null}

        {/* Live Multi-Stage Progress */}
        {isBusy ? (
          <View style={styles.progressBox} testID="ai-analysis-progress">
            <View style={styles.progressHeader}>
              <ActivityIndicator size="small" color={semantic.color.accent} />
              <Text style={styles.progressTitle}>
                {phase === 'uploading'
                  ? 'Đang tải ảnh lên…'
                  : activeAngleLabel
                    ? `Đang cập nhật góc "${activeAngleLabel}"…`
                    : 'Đang phân tích hình ảnh…'}
              </Text>
            </View>

            {phase === 'analyzing' ? (
              <View style={styles.stagesList}>
                {ANALYSIS_STAGES.map((label, idx) => {
                  const done = idx < stageIndex;
                  const active = idx === stageIndex;
                  return (
                    <View key={label} style={styles.stageRow}>
                      <Icon
                        name={done ? 'check-circle' : active ? 'refresh-cw' : 'circle'}
                        size={13}
                        color={
                          done
                            ? semantic.color.success
                            : active
                              ? semantic.color.accent
                              : semantic.color.borderStrong
                        }
                      />
                      <Text
                        style={[
                          styles.stageText,
                          active && styles.stageTextActive,
                          done && styles.stageTextDone,
                        ]}
                      >
                        {label}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Error Banner */}
        {error ? <InlineBanner tone="danger" message={error} testID="ai-assistant-error" /> : null}

        {/* Compact AI Review Deck */}
        {draft && !isBusy ? (
          <View style={styles.resultDeck} testID="ai-draft-result-deck">
            {/* Concise Summary + Actions */}
            <View style={styles.resultHeaderRow}>
              <View style={styles.resultSummaryCol}>
                <View style={styles.summaryStatusRow}>
                  <Icon
                    name={draft.overallConfidence === 'LOW' ? 'alert-triangle' : 'check-circle'}
                    size={14}
                    color={
                      draft.overallConfidence === 'LOW'
                        ? semantic.color.warning
                        : semantic.color.success
                    }
                  />
                  <Text style={styles.appliedStatusText} testID="ai-applied-status">
                    {applySummary && applySummary.appliedFields.length > 0
                      ? `Đã điền ${applySummary.appliedFields.length} mục`
                      : 'Giữ nguyên các ô đã nhập'}
                  </Text>
                  {draft.overallConfidence === 'LOW' ? (
                    <View style={styles.lowConfBadge} testID="ai-confidence-badge">
                      <Text style={styles.lowConfBadgeText}>Ảnh chưa rõ</Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  style={styles.detectedSummary}
                  testID="ai-detected-summary"
                  numberOfLines={2}
                >
                  {draft.detectedItemSummary}
                </Text>
              </View>

              {hasDetailSections ? (
                <Pressable
                  testID="ai-toggle-details-btn"
                  accessibilityRole="button"
                  accessibilityLabel={detailsExpanded ? 'Thu gọn chi tiết' : 'Mở chi tiết'}
                  onPress={() => setDetailsExpanded((prev) => !prev)}
                  hitSlop={8}
                  style={styles.collapseBtn}
                >
                  <Icon
                    name={detailsExpanded ? 'chevron-up' : 'chevron-down'}
                    size={17}
                    color={semantic.color.textSecondary}
                  />
                </Pressable>
              ) : null}
            </View>

            <View style={styles.utilityChipRow}>
              {applySummary && applySummary.skippedFields.length > 0 ? (
                <Pressable
                  testID="ai-overwrite-all-btn"
                  accessibilityRole="button"
                  disabled={controlsDisabled}
                  onPress={handleOverwriteWithAi}
                  style={({ pressed }) => [
                    styles.utilityChipAccent,
                    pressed && styles.pressedState,
                  ]}
                >
                  <Text style={styles.utilityChipAccentText}>
                    Điền đè ({applySummary.skippedFields.length})
                  </Text>
                </Pressable>
              ) : null}

              {canUndo && onUndoAiApply ? (
                <Pressable
                  testID="ai-undo-btn"
                  accessibilityRole="button"
                  disabled={controlsDisabled}
                  onPress={() => {
                    onUndoAiApply();
                    setApplySummary(null);
                    setPriceApplied(false);
                  }}
                  style={({ pressed }) => [styles.utilityChip, pressed && styles.pressedState]}
                >
                  <Icon name="rotate-ccw" size={12} color={semantic.color.textPrimary} />
                  <Text style={styles.utilityChipText}>Hoàn tác</Text>
                </Pressable>
              ) : null}

              <Pressable
                testID="ai-reanalyze-btn"
                accessibilityRole="button"
                disabled={controlsDisabled}
                onPress={() => void handleAnalyzeExisting(true)}
                style={({ pressed }) => [styles.utilityChip, pressed && styles.pressedState]}
              >
                <Icon name="refresh-cw" size={12} color={semantic.color.textPrimary} />
                <Text style={styles.utilityChipText}>Thử lại</Text>
              </Pressable>
            </View>

            {detailsExpanded && hasDetailSections ? (
              <View style={styles.detailsStack}>
                {/* 1. Verified Barcode / ISBN */}
                {draft.barcodes.length > 0 ? (
                  <View style={styles.barcodeCard} testID="ai-barcode-section">
                    {draft.barcodes.map((b, idx) => (
                      <View key={`${b.rawValue}-${idx}`} style={styles.barcodeItem}>
                        <View style={styles.sectionMiniHeader}>
                          <Icon name="book-open" size={13} color={semantic.color.freeFg} />
                          <Text style={styles.barcodeCode}>
                            {b.isbn13 ? `ISBN ${b.isbn13}` : `${b.format} ${b.rawValue}`}
                            {hasMultiplePhotos ? ` · Ảnh #${b.photoIndex + 1}` : ''}
                          </Text>
                        </View>
                        {b.bookTitle ? (
                          <Text style={styles.barcodeBookTitle} numberOfLines={2}>
                            {b.bookTitle}
                            {b.authors.length > 0 ? ` — ${b.authors.join(', ')}` : ''}
                          </Text>
                        ) : null}
                        {b.matchedCourseCode ? (
                          <View style={styles.coursePill}>
                            <Text style={styles.coursePillText} numberOfLines={1}>
                              {b.matchedCourseCode}
                              {b.matchedCourseName ? ` · ${b.matchedCourseName}` : ''}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ))}
                  </View>
                ) : null}

                {/* 2. Photo Quality Alerts (only shown when a photo has quality issues) */}
                {hasPhotoQualityIssues ? (
                  <View style={styles.subCard} testID="ai-photo-quality-strip">
                    <Text style={styles.subCardTitle}>Chất lượng ảnh</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.qualityRail}
                    >
                      {draft.photoQuality.map((q) => {
                        const isGood = q.status === 'GOOD';
                        const isPoor = q.status === 'POOR';
                        const issueText = q.issues
                          .map((code) => QUALITY_ISSUE_LABELS[code] ?? code)
                          .join(', ');
                        return (
                          <View
                            key={`${q.mediaUrl}-${q.photoIndex}`}
                            style={[
                              styles.qualityTile,
                              isPoor && styles.qualityTilePoor,
                              !isGood && !isPoor && styles.qualityTileWarn,
                            ]}
                          >
                            {q.mediaUrl ? (
                              <MediaImage
                                uri={q.mediaUrl}
                                authToken={token}
                                style={styles.qualityThumb}
                                resizeMode="cover"
                              />
                            ) : null}
                            <View style={styles.qualityInfo}>
                              <Text style={styles.qualityIndex}>Ảnh #{q.photoIndex + 1}</Text>
                              <Text
                                style={[
                                  styles.qualityStatusText,
                                  isGood
                                    ? styles.qualityTextGood
                                    : isPoor
                                      ? styles.qualityTextPoor
                                      : styles.qualityTextWarn,
                                ]}
                                numberOfLines={1}
                              >
                                {isGood ? 'Rõ nét' : issueText || 'Cần kiểm tra'}
                              </Text>
                            </View>
                          </View>
                        );
                      })}
                    </ScrollView>
                  </View>
                ) : null}

                {/* 3. Missing Angles (concise actionable guidance) */}
                {draft.missingAngles.length > 0 ? (
                  <View style={styles.missingAnglesCard} testID="ai-missing-angles-section">
                    <View style={styles.sectionMiniHeader}>
                      <Icon name="camera" size={13} color={semantic.color.warning} />
                      <Text style={styles.missingHeaderTitle}>Góc nên chụp thêm</Text>
                    </View>

                    <View style={styles.missingList}>
                      {draft.missingAngles.map((angle, idx) => {
                        const isRequired = angle.priority === 'REQUIRED';
                        const liveRetakeIndex = resolveLiveRetakeIndex(angle, draft, images);
                        const isRetake = liveRetakeIndex !== null;
                        const canAddOrRetake =
                          !controlsDisabled &&
                          (remainingSlots > 0 || (isRetake && Boolean(onReplaceImageAt)));
                        return (
                          <View
                            key={`${angle.code}-${idx}`}
                            style={styles.angleItemCard}
                            testID={`ai-missing-angle-${angle.code}`}
                          >
                            <View style={styles.angleTopRow}>
                              <View style={styles.angleLabelWrap}>
                                <View
                                  style={[
                                    styles.priorityDot,
                                    isRequired ? styles.priorityDotRequired : styles.priorityDotRec,
                                  ]}
                                />
                                <Text style={styles.angleLabel} numberOfLines={1}>
                                  {angle.label}
                                </Text>
                              </View>
                              {isRetake ? (
                                <Text style={[styles.anglePriorityTag, styles.anglePriorityTagRequired]}>
                                  Chụp lại
                                </Text>
                              ) : null}
                            </View>
                            <Text style={styles.angleReason} numberOfLines={2}>
                              {angle.reason}
                            </Text>

                            {canAddOrRetake ? (
                              <View style={styles.angleActionRow}>
                                <Pressable
                                  testID={`ai-angle-camera-${angle.code}`}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Chụp ảnh cho góc ${angle.label}`}
                                  onPress={() => void handleCaptureAndAnalyze('camera', angle)}
                                  style={({ pressed }) => [
                                    styles.angleActionBtnPrimary,
                                    pressed && styles.pressedState,
                                  ]}
                                >
                                  <Icon name="camera" size={13} color={semantic.color.accent} />
                                  <Text style={styles.angleActionPrimaryText} numberOfLines={1}>
                                    {liveRetakeIndex !== null
                                      ? `Chụp lại #${liveRetakeIndex + 1}`
                                      : 'Chụp'}
                                  </Text>
                                </Pressable>

                                <Pressable
                                  testID={`ai-angle-library-${angle.code}`}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Chọn ảnh từ thư viện cho góc ${angle.label}`}
                                  onPress={() => void handleCaptureAndAnalyze('library', angle)}
                                  style={({ pressed }) => [
                                    styles.angleActionBtnSecondary,
                                    pressed && styles.pressedState,
                                  ]}
                                >
                                  <Icon name="image" size={13} color={semantic.color.textPrimary} />
                                  <Text style={styles.angleActionSecondaryText} numberOfLines={1}>
                                    Thư viện
                                  </Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {/* 4. Honest Defects (only shown when wear/defects are actually spotted) */}
                {draft.defects.length > 0 ? (
                  <View style={styles.subCard} testID="ai-defects-section">
                    <Text style={styles.subCardTitle}>Ghi chú ngoại hình</Text>
                    <View style={styles.defectList}>
                      {draft.defects.map((defect, idx) => {
                        const sev = DEFECT_SEVERITY_META[defect.severity];
                        return (
                          <View key={`${defect.area}-${idx}`} style={styles.defectRow}>
                            <View style={[styles.sevPill, { backgroundColor: sev.bg }]}>
                              <Text style={[styles.sevPillText, { color: sev.fg }]}>
                                {sev.label}
                              </Text>
                            </View>
                            <View style={styles.defectBody}>
                              <Text style={styles.defectArea}>
                                {defect.area}
                                {hasMultiplePhotos && typeof defect.photoIndex === 'number'
                                  ? ` · Ảnh #${defect.photoIndex + 1}`
                                  : ''}
                              </Text>
                              <Text style={styles.defectDesc} numberOfLines={2}>
                                {defect.description}
                              </Text>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {/* 5. Optional Reference Price (Listing mode only) */}
                {!isInventoryMode &&
                draft.suggested.suggestedPriceVnd &&
                onApplySuggestedPrice ? (
                  <View style={styles.priceHintCard} testID="ai-price-hint-card">
                    <View style={styles.priceHintCol}>
                      <Text style={styles.priceHintLabel}>Giá gợi ý</Text>
                      <Text style={styles.priceHintValue}>
                        {formatVnd(draft.suggested.suggestedPriceVnd)}
                      </Text>
                    </View>
                    <Pressable
                      testID="ai-apply-price-btn"
                      accessibilityRole="button"
                      disabled={controlsDisabled}
                      onPress={handleApplyPrice}
                      style={({ pressed }) => [
                        styles.applyPriceBtn,
                        priceApplied && styles.applyPriceBtnDone,
                        pressed && styles.pressedState,
                      ]}
                    >
                      <Text
                        style={[
                          styles.applyPriceBtnText,
                          priceApplied && styles.applyPriceBtnTextDone,
                        ]}
                      >
                        {priceApplied ? 'Đã áp dụng' : 'Áp dụng'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {/* 6. One-Tap Inventory Bridge (CreateListing only when no item linked yet) */}
                {!isInventoryMode &&
                needsInventoryLink &&
                onQuickCreateAndLinkInventory ? (
                  <View style={styles.inventoryBridgeCard} testID="ai-inventory-bridge">
                    <Text style={styles.bridgeCaption}>Chưa gắn đồ vật từ Kho đồ.</Text>
                    <Pressable
                      testID="ai-quick-create-inventory-btn"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: controlsDisabled, busy: quickCreatingInventory }}
                      disabled={controlsDisabled}
                      onPress={() => void onQuickCreateAndLinkInventory(draft)}
                      style={({ pressed }) => [
                        styles.bridgeActionBtn,
                        controlsDisabled && styles.disabledControl,
                        pressed && !controlsDisabled && styles.pressedState,
                      ]}
                    >
                      {quickCreatingInventory ? (
                        <ActivityIndicator size="small" color={semantic.color.textInverse} />
                      ) : (
                        <Icon name="plus-circle" size={15} color={semantic.color.textInverse} />
                      )}
                      <Text style={styles.bridgeActionText}>
                        {quickCreatingInventory
                          ? 'Đang lưu…'
                          : 'Lưu vào Kho đồ & gắn ngay'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    backgroundColor: semantic.color.bgSurface,
    overflow: 'hidden',
    ...primitive.elevation.thumb,
  },
  headerBanner: {
    backgroundColor: semantic.color.heroEspresso,
    paddingHorizontal: primitive.space[4],
    paddingVertical: primitive.space[3.5 as keyof typeof primitive.space] ?? 14,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[3],
  },
  apertureBadge: {
    width: 38,
    height: 38,
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  headerTitleCol: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    fontSize: primitive.fontSize.md,
    lineHeight: primitive.lineHeight.md,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.textInverse,
  },
  headerSubtitle: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    color: semantic.color.textInverseMuted,
  },
  body: {
    padding: primitive.space[4],
    gap: primitive.space[3],
    backgroundColor: semantic.color.bgWarmTint,
  },
  actionRow: {
    flexDirection: 'row',
    gap: primitive.space[2.5],
  },
  primaryActionBtn: {
    flex: 1.4,
    minHeight: 46,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingHorizontal: primitive.space[3],
  },
  primaryActionPressed: {
    backgroundColor: semantic.color.accentPressed,
  },
  primaryActionText: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
  },
  secondaryActionBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
  },
  secondaryActionText: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  analyzeExistingBtn: {
    minHeight: 42,
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    backgroundColor: semantic.color.accentSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingHorizontal: primitive.space[3],
  },
  analyzeExistingText: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  hintWrap: {
    marginTop: -2,
  },
  hintToggleLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingVertical: 4,
  },
  hintToggleText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    flex: 1,
  },
  hintInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  hintInput: {
    flex: 1,
    minHeight: 40,
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.borderStrong,
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: primitive.space[3],
    fontSize: primitive.fontSize.sm,
    color: semantic.color.textPrimary,
  },
  hintCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressBox: {
    borderRadius: primitive.radius.lg,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    backgroundColor: semantic.color.bgSurface,
    padding: primitive.space[3],
    gap: primitive.space[2.5],
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
  },
  progressTitle: {
    ...semantic.type.label,
    flex: 1,
    color: semantic.color.textPrimary,
  },
  stagesList: {
    gap: primitive.space[1.5],
    paddingLeft: 4,
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  stageText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  stageTextActive: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  stageTextDone: {
    color: semantic.color.success,
  },
  resultDeck: {
    borderRadius: primitive.radius.lg,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
    padding: primitive.space[3],
    gap: primitive.space[3],
  },
  resultHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2],
  },
  resultSummaryCol: {
    flex: 1,
    gap: 4,
  },
  summaryStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  lowConfBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.warningSoft,
  },
  lowConfBadgeText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.warning,
  },
  detectedSummary: {
    ...semantic.type.cardTitle,
    color: semantic.color.textPrimary,
  },
  collapseBtn: {
    width: 30,
    height: 30,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appliedStatusText: {
    ...semantic.type.micro,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.success,
  },
  utilityChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  utilityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  utilityChipText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  utilityChipAccent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  utilityChipAccentText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  detailsStack: {
    gap: primitive.space[2.5],
  },
  sectionMiniHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  barcodeCard: {
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: '#C9E5D7',
    backgroundColor: semantic.color.freeBg,
    padding: primitive.space[2.5],
    gap: primitive.space[1.5],
  },
  barcodeItem: {
    gap: 4,
  },
  barcodeCode: {
    ...semantic.type.micro,
    fontVariant: ['tabular-nums'],
    color: semantic.color.freeFg,
    fontWeight: primitive.fontWeight.semibold,
  },
  barcodeBookTitle: {
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.medium,
  },
  coursePill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    marginTop: 2,
  },
  coursePillText: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.freeFg,
  },
  subCard: {
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgPage,
    padding: primitive.space[3],
    gap: primitive.space[2],
  },
  subCardTitle: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  qualityRail: {
    flexDirection: 'row',
    gap: primitive.space[2],
  },
  qualityTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    padding: 6,
    paddingRight: 10,
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
  },
  qualityTileWarn: {
    borderColor: '#E5C68C',
    backgroundColor: semantic.color.warningSoft,
  },
  qualityTilePoor: {
    borderColor: '#E8B7B2',
    backgroundColor: semantic.color.dangerSoft,
  },
  qualityThumb: {
    width: 34,
    height: 34,
    borderRadius: primitive.radius.sm,
    backgroundColor: semantic.color.bgTrack,
  },
  qualityInfo: {
    gap: 1,
  },
  qualityIndex: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  qualityStatusText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.medium,
  },
  qualityTextGood: {
    color: semantic.color.success,
  },
  qualityTextWarn: {
    color: semantic.color.warning,
  },
  qualityTextPoor: {
    color: semantic.color.danger,
  },
  missingAnglesCard: {
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: '#E5C68C',
    backgroundColor: semantic.color.warningSoft,
    padding: primitive.space[3],
    gap: primitive.space[2],
  },
  missingHeaderTitle: {
    ...semantic.type.label,
    color: semantic.color.warning,
  },
  missingList: {
    gap: primitive.space[2],
  },
  angleItemCard: {
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    padding: primitive.space[2.5],
    gap: primitive.space[1.5],
  },
  angleTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  angleLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  priorityDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  priorityDotRequired: {
    backgroundColor: semantic.color.danger,
  },
  priorityDotRec: {
    backgroundColor: semantic.color.warning,
  },
  angleLabel: {
    ...semantic.type.label,
    flex: 1,
  },
  anglePriorityTag: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.warning,
  },
  anglePriorityTagRequired: {
    color: semantic.color.danger,
  },
  angleReason: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    lineHeight: 17,
  },
  angleActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
    marginTop: 4,
  },
  angleActionBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  angleActionPrimaryText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  angleActionBtnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  angleActionSecondaryText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  defectList: {
    gap: primitive.space[2],
  },
  defectRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2],
  },
  sevPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: primitive.radius.sm,
    marginTop: 2,
  },
  sevPillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.semibold,
  },
  defectBody: {
    flex: 1,
    gap: 2,
  },
  defectArea: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  defectDesc: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    lineHeight: 17,
  },
  priceHintCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[3],
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
  },
  priceHintCol: {
    flex: 1,
    gap: 2,
  },
  priceHintLabel: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  priceHintValue: {
    ...semantic.type.price,
    color: semantic.color.accent,
  },
  applyPriceBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyPriceBtnDone: {
    backgroundColor: semantic.color.successSoft,
    borderColor: '#C9E5D7',
  },
  applyPriceBtnText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  applyPriceBtnTextDone: {
    color: semantic.color.success,
  },
  inventoryBridgeCard: {
    borderRadius: primitive.radius.md,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    backgroundColor: semantic.color.accentSoft,
    padding: primitive.space[2.5],
    gap: primitive.space[2],
  },
  bridgeCaption: {
    ...semantic.type.micro,
    color: semantic.color.accentDeep,
    fontWeight: primitive.fontWeight.medium,
  },
  bridgeActionBtn: {
    minHeight: 42,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
    paddingHorizontal: primitive.space[3],
  },
  bridgeActionText: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
  },
  disabledControl: {
    opacity: primitive.opacity.disabled,
  },
  pressedState: {
    opacity: primitive.opacity.pressed,
  },
});
