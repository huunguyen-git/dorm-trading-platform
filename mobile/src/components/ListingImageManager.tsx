import { useTranslation } from '../i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  MAX_LISTING_IMAGES,
  pickImagesFromLibrary,
  takePhotoWithCamera,
  uploadListingImages,
  validateImageUrl,
} from '../media/imagePicker';
import { toPersistableMediaUrl } from '../api/client';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import { useSession } from '../auth/session';
import { MediaImage } from './MediaImage';
import { ActionSheet, Icon, InlineBanner, type ActionSheetOption } from './ui';
import { component, primitive, semantic } from '../theme';

export interface ListingImageManagerProps {
  images: string[];
  onChange: (nextImages: string[]) => void;
  disabled?: boolean;
  error?: string;
  maxImages?: number;
  onUploadingChange?: (uploading: boolean) => void;
  inventoryDefaultImages?: string[];
  usingInventoryDefaults?: boolean;
  onRestoreInventoryImages?: () => void;
}

/**
 * Ảnh trong khay: lỗi tải mạng chỉ hiện khung "Thử lại", **không** tự xóa URI
 * khỏi form (lỗi F-02 / #25). Người dùng tự bấm `×` nếu muốn bỏ ảnh.
 */
function ListingThumb({
  uri,
  index,
  token,
  badge,
}: {
  uri: string;
  index: number;
  token: string | null;
  badge?: ReactNode;
}) {
  const t = useTranslation();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  if (failed) {
    return (
      <Pressable
        testID={`listing-image-retry-${index}`}
        accessibilityRole="button"
        accessibilityLabel={t('Không tải được ảnh {0}, chạm để thử lại', index + 1)}
        onPress={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
        style={[styles.photoImage, styles.photoError]}
      >
        <Icon name="alert-triangle" size={16} color={semantic.color.textSecondary} />
        <Text style={styles.photoErrorText} numberOfLines={2}>
          {t('Không tải được ảnh')}
        </Text>
        <Text style={styles.photoRetryText}>{t('Thử lại')}</Text>
      </Pressable>
    );
  }

  return (
    <>
      <MediaImage
        key={`${uri}-${attempt}`}
        uri={uri}
        authToken={token}
        style={styles.photoImage}
        resizeMode="cover"
        onError={() => setFailed(true)}
        accessibilityLabel={t('Ảnh tin đăng {0}', index + 1)}
      />
      {badge}
    </>
  );
}

export default function ListingImageManager({
  images,
  onChange,
  disabled = false,
  error,
  maxImages = MAX_LISTING_IMAGES,
  onUploadingChange,
  inventoryDefaultImages = [],
  usingInventoryDefaults = false,
  onRestoreInventoryImages,
}: ListingImageManagerProps) {
  const t = useTranslation();
  const token = useSession((s) => s.token);
  const [uploading, setUploading] = useState(false);
  const [localError, setLocalError] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const [sourceSheetVisible, setSourceSheetVisible] = useState(false);
  const pickerInFlightRef = useRef(false);
  const latestImagesRef = useRef(images);
  latestImagesRef.current = images;

  useEffect(() => {
    if (error) {
      setLocalError('');
    }
  }, [error]);

  const remainingSlots = Math.max(0, maxImages - images.length);
  const busyOrDisabled = disabled || uploading;
  const canAddMore = !busyOrDisabled && remainingSlots > 0;

  const setUploadFlag = (value: boolean) => {
    setUploading(value);
    onUploadingChange?.(value);
  };

  const handleUploadFailure = (err: unknown, fallback: string) => {
    if (isRestrictedError(err)) {
      if (!useSession.getState().restriction) {
        useSession.setState({ restriction: err.restriction, restrictionDismissed: false });
      }
      setLocalError('');
      return;
    }
    const parsed = extractApiError(err, fallback);
    setLocalError(parsed.message);
  };

  const appendUniqueUrls = (urls: string[]) => {
    const merged = [...latestImagesRef.current];
    const existingCanonical = new Set(merged.map(toPersistableMediaUrl));
    for (const rawUrl of urls) {
      const cleaned = rawUrl.trim();
      if (!cleaned) continue;
      if (merged.length >= maxImages) break;
      const canonical = toPersistableMediaUrl(cleaned);
      if (!existingCanonical.has(canonical)) {
        existingCanonical.add(canonical);
        merged.push(cleaned);
      }
    }
    onChange(merged);
  };

  const handlePickFromLibrary = async () => {
    if (pickerInFlightRef.current || busyOrDisabled) return;
    setLocalError('');
    const currentRemaining = Math.max(0, maxImages - latestImagesRef.current.length);
    if (currentRemaining <= 0) {
      setLocalError(t('Bạn chỉ có thể đính kèm tối đa {0} ảnh thực tế cho mỗi tin đăng.', maxImages));
      return;
    }

    pickerInFlightRef.current = true;
    try {
      const picked = await pickImagesFromLibrary(currentRemaining);
      if (picked.length === 0) return;

      setUploadFlag(true);
      const uploaded = await uploadListingImages(picked);
      if (uploaded.length === 0) {
        setLocalError(t('Không nhận được đường dẫn ảnh sau khi tải lên. Vui lòng thử lại.'));
        return;
      }
      appendUniqueUrls(uploaded.map((item) => item.url));
    } catch (err) {
      handleUploadFailure(err, t('Không thể chọn hoặc tải ảnh từ thư viện lên máy chủ.'));
    } finally {
      pickerInFlightRef.current = false;
      setUploadFlag(false);
    }
  };

  const handleTakePhoto = async () => {
    if (pickerInFlightRef.current || busyOrDisabled) return;
    setLocalError('');
    const currentRemaining = Math.max(0, maxImages - latestImagesRef.current.length);
    if (currentRemaining <= 0) {
      setLocalError(t('Bạn chỉ có thể đính kèm tối đa {0} ảnh thực tế cho mỗi tin đăng.', maxImages));
      return;
    }

    pickerInFlightRef.current = true;
    try {
      const photo = await takePhotoWithCamera();
      if (!photo) return;

      setUploadFlag(true);
      const uploaded = await uploadListingImages([photo]);
      if (uploaded.length === 0) {
        setLocalError(t('Không nhận được đường dẫn ảnh sau khi chụp. Vui lòng thử lại.'));
        return;
      }
      appendUniqueUrls(uploaded.map((item) => item.url));
    } catch (err) {
      handleUploadFailure(err, t('Không thể chụp hoặc tải ảnh lên máy chủ.'));
    } finally {
      pickerInFlightRef.current = false;
      setUploadFlag(false);
    }
  };

  const handleAddLink = () => {
    setLocalError('');
    if (remainingSlots <= 0) {
      setLocalError(t('Bạn chỉ có thể đính kèm tối đa {0} ảnh thực tế cho mỗi tin đăng.', maxImages));
      return;
    }
    const validation = validateImageUrl(linkDraft);
    if (!validation.valid) {
      setLocalError(validation.error ?? t('Đường dẫn ảnh không hợp lệ.'));
      return;
    }
    const cleaned = linkDraft.trim();
    const cleanedCanonical = toPersistableMediaUrl(cleaned);
    if (images.some((existing) => toPersistableMediaUrl(existing) === cleanedCanonical)) {
      setLocalError(t('Ảnh này đã có trong danh sách.'));
      return;
    }
    onChange([...images, cleaned]);
    setLinkDraft('');
  };

  const handleMove = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= images.length) return;
    setLocalError('');
    const next = [...images];
    const [moved] = next.splice(index, 1);
    next.splice(targetIndex, 0, moved);
    onChange(next);
  };

  const handleRemove = (index: number) => {
    setLocalError('');
    onChange(images.filter((_, idx) => idx !== index));
  };

  const sourceSheetOptions: ActionSheetOption[] = [
    {
      key: 'gallery',
      label: t('Chọn từ thư viện'),
      description: t('Chọn tối đa {0} ảnh từ máy', remainingSlots),
      icon: 'image',
      disabled: !canAddMore,
      testID: 'pick-gallery-btn',
      onPress: () => void handlePickFromLibrary(),
    },
    {
      key: 'camera',
      label: t('Chụp ảnh mới'),
      description: t('Chụp trực tiếp tình trạng đồ vật'),
      icon: 'camera',
      disabled: !canAddMore,
      testID: 'take-photo-btn',
      onPress: () => void handleTakePhoto(),
    },
    {
      key: 'link',
      label: t('Dán liên kết ảnh'),
      description: t('Nhập đường dẫn ảnh có sẵn'),
      icon: 'link',
      disabled,
      testID: 'toggle-url-input-btn',
      onPress: () => {
        setLocalError('');
        setShowLinkInput(true);
      },
    },
  ];

  const visibleError = localError || error || '';

  return (
    <View style={styles.container} testID="listing-image-manager">
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('Ảnh thực tế')}
          </Text>
          <Text style={styles.requiredMark}>*</Text>
        </View>
        <Text
          style={[styles.counterText, images.length > 0 && styles.counterTextActive]}
          testID="listing-image-count"
        >
          {images.length}/{maxImages} {t('ảnh thực tế')}
        </Text>
      </View>

      <Text style={styles.caption}>
        {usingInventoryDefaults
          ? t('Đang dùng sẵn {0} ảnh từ đồ vật bạn đã chọn — không cần chụp lại. Bạn vẫn có thể chụp thêm hoặc đổi ảnh bìa.', images.length)
          : t('Cần 1–{0} ảnh thực tế khi công khai (JPEG, PNG, WebP, tối đa 5MB/ảnh). Ảnh đầu tiên là ảnh bìa.', maxImages)}
      </Text>

      {usingInventoryDefaults ? (
        <View style={styles.inventoryDefaultBanner} testID="using-inventory-images-pill">
          <Icon name="check-circle" size={14} color={semantic.color.freeFg} />
          <Text style={styles.inventoryDefaultText}>{t('Đã lấy tự động ảnh từ đồ vật')}</Text>
        </View>
      ) : null}

      {uploading ? (
        <View style={styles.uploadingRow} testID="listing-image-uploading">
          <ActivityIndicator color={semantic.color.accent} size="small" />
          <Text style={styles.uploadingText}>{t('Đang tải ảnh lên máy chủ...')}</Text>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.railContent}
      >
        <Pressable
          testID="add-photo-tile"
          accessibilityRole="button"
          accessibilityLabel={t('Thêm ảnh thực tế')}
          accessibilityState={{ disabled: !canAddMore }}
          disabled={!canAddMore}
          onPress={() => {
            setLocalError('');
            setSourceSheetVisible(true);
          }}
          style={({ pressed }) => [
            styles.addTile,
            !canAddMore && styles.disabledState,
            pressed && canAddMore && styles.pressedState,
          ]}
        >
          <Icon
            name="camera"
            size={20}
            color={canAddMore ? semantic.color.accent : semantic.color.textSecondary}
          />
          <Text style={styles.addTileLabel}>{t('Thêm ảnh')}</Text>
          <Text style={styles.addTileCount}>
            {images.length}/{maxImages}
          </Text>
        </Pressable>

        {images.map((uri, index) => {
          const canMoveLeft = !busyOrDisabled && index > 0;
          const canMoveRight = !busyOrDisabled && index < images.length - 1;

          return (
            <View
              key={`${uri}-${index}`}
              style={styles.photoColumn}
              testID={`listing-image-card-${index}`}
            >
              <View style={styles.photoTile}>
                <ListingThumb
                  uri={uri}
                  index={index}
                  token={token}
                  badge={
                    index === 0 ? (
                      <View style={styles.coverPill} testID="listing-image-cover-badge">
                        <Text style={styles.coverPillText}>{t('Ảnh bìa')}</Text>
                      </View>
                    ) : null
                  }
                />

                <Pressable
                  testID={`remove-image-${index}`}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('Xóa ảnh {0}', index + 1)}
                  accessibilityState={{ disabled: busyOrDisabled }}
                  disabled={busyOrDisabled}
                  onPress={() => handleRemove(index)}
                  style={({ pressed }) => [
                    styles.removeBadge,
                    busyOrDisabled && styles.disabledState,
                    pressed && !busyOrDisabled && styles.pressedState,
                  ]}
                >
                  <Icon name="x" size={12} color={semantic.color.textInverse} />
                </Pressable>
              </View>

              {images.length > 1 ? (
                <View style={styles.reorderRow}>
                  <Pressable
                    testID={`listing-image-move-left-${index}`}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={t('Di chuyển ảnh {0} sang trái', index + 1)}
                    accessibilityState={{ disabled: !canMoveLeft }}
                    disabled={!canMoveLeft}
                    onPress={() => handleMove(index, -1)}
                    style={({ pressed }) => [
                      styles.reorderBtn,
                      !canMoveLeft && styles.disabledState,
                      pressed && canMoveLeft && styles.reorderBtnPressed,
                    ]}
                  >
                    <Icon name="chevron-left" size={14} color={semantic.color.textPrimary} />
                  </Pressable>
                  <Pressable
                    testID={`listing-image-move-right-${index}`}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={t('Di chuyển ảnh {0} sang phải', index + 1)}
                    accessibilityState={{ disabled: !canMoveRight }}
                    disabled={!canMoveRight}
                    onPress={() => handleMove(index, 1)}
                    style={({ pressed }) => [
                      styles.reorderBtn,
                      !canMoveRight && styles.disabledState,
                      pressed && canMoveRight && styles.reorderBtnPressed,
                    ]}
                  >
                    <Icon name="chevron-right" size={14} color={semantic.color.textPrimary} />
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      {images.length === 0 ? (
        <Text style={styles.emptyHint} testID="listing-image-empty">
          {t('Chưa có ảnh nào. Hãy chọn từ thư viện, chụp ảnh mới hoặc dán liên kết ảnh.')}
        </Text>
      ) : null}

      <View style={styles.quickActionBar}>
        <Pressable
          testID="listing-pick-library-btn"
          accessibilityRole="button"
          accessibilityLabel={t('Thư viện')}
          accessibilityState={{ disabled: !canAddMore, busy: uploading }}
          disabled={!canAddMore}
          onPress={() => void handlePickFromLibrary()}
          style={({ pressed }) => [
            styles.quickActionBtn,
            !canAddMore && styles.disabledState,
            pressed && canAddMore && styles.pressedState,
          ]}
        >
          <Icon name="image" size={15} color={semantic.color.textPrimary} />
          <Text style={styles.quickActionText}>{t('Thư viện')}</Text>
        </Pressable>

        <Pressable
          testID="listing-take-photo-btn"
          accessibilityRole="button"
          accessibilityLabel={t('Chụp ảnh')}
          accessibilityState={{ disabled: !canAddMore }}
          disabled={!canAddMore}
          onPress={() => void handleTakePhoto()}
          style={({ pressed }) => [
            styles.quickActionBtn,
            !canAddMore && styles.disabledState,
            pressed && canAddMore && styles.pressedState,
          ]}
        >
          <Icon name="camera" size={15} color={semantic.color.textPrimary} />
          <Text style={styles.quickActionText}>{t('Chụp ảnh')}</Text>
        </Pressable>

        <Pressable
          testID="listing-toggle-url-input"
          accessibilityRole="button"
          accessibilityLabel={t('Liên kết')}
          accessibilityState={{ expanded: showLinkInput, disabled }}
          disabled={disabled}
          onPress={() => {
            setLocalError('');
            setShowLinkInput((prev) => !prev);
          }}
          style={({ pressed }) => [
            styles.quickActionBtn,
            showLinkInput && styles.quickActionBtnActive,
            disabled && styles.disabledState,
            pressed && !disabled && styles.pressedState,
          ]}
        >
          <Icon
            name="link"
            size={15}
            color={showLinkInput ? semantic.color.accent : semantic.color.textPrimary}
          />
          <Text
            style={[styles.quickActionText, showLinkInput && styles.quickActionTextActive]}
          >
            {t('Liên kết')}
          </Text>
        </Pressable>

        {inventoryDefaultImages.length > 0 && !usingInventoryDefaults && onRestoreInventoryImages ? (
          <Pressable
            testID="restore-inventory-images-btn"
            accessibilityRole="button"
            accessibilityLabel={t('Dùng ảnh đồ vật')}
            disabled={disabled}
            onPress={onRestoreInventoryImages}
            style={({ pressed }) => [
              styles.quickActionBtn,
              styles.quickActionBtnActive,
              disabled && styles.disabledState,
              pressed && !disabled && styles.pressedState,
            ]}
          >
            <Icon name="package" size={15} color={semantic.color.accent} />
            <Text style={[styles.quickActionText, styles.quickActionTextActive]}>
              {t('Dùng ảnh đồ vật')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {showLinkInput ? (
        <View style={styles.linkInputRow}>
          <TextInput
            testID="listing-image-url-input"
            accessibilityLabel={t('Đường dẫn ảnh')}
            placeholder={t('Dán liên kết ảnh (https://...)')}
            placeholderTextColor={semantic.color.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            editable={canAddMore}
            value={linkDraft}
            onChangeText={(value) => {
              setLocalError('');
              setLinkDraft(value);
            }}
            style={[styles.linkInput, !canAddMore && styles.linkInputDisabled]}
          />
          <Pressable
            testID="listing-add-url-btn"
            accessibilityRole="button"
            accessibilityLabel={t('Thêm ảnh')}
            accessibilityState={{ disabled: !canAddMore || !linkDraft.trim() }}
            disabled={!canAddMore || !linkDraft.trim()}
            onPress={handleAddLink}
            style={({ pressed }) => [
              styles.addLinkBtn,
              (!canAddMore || !linkDraft.trim()) && styles.disabledState,
              pressed && canAddMore && Boolean(linkDraft.trim()) && styles.pressedState,
            ]}
          >
            <Text style={styles.addLinkBtnText}>{t('Thêm')}</Text>
          </Pressable>
        </View>
      ) : null}

      {visibleError ? <InlineBanner tone="danger" message={visibleError} /> : null}

      <ActionSheet
        visible={sourceSheetVisible}
        onClose={() => setSourceSheetVisible(false)}
        title={t('Thêm ảnh thực tế')}
        subtitle={t('Còn {0}/{1} ảnh có thể thêm', remainingSlots, maxImages)}
        options={sourceSheetOptions}
        cancelLabel={t('Hủy')}
        testID="photo-source-sheet"
      />
    </View>
  );
}

const TILE_SIZE = 84;
const TILE_RADIUS = 12;

const styles = StyleSheet.create({
  container: {
    gap: primitive.space[2.5],
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: primitive.space[2],
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
  },
  sectionTitle: {
    ...semantic.type.sectionTitle,
  },
  requiredMark: {
    ...semantic.type.sectionTitle,
    color: semantic.color.accent,
  },
  counterText: {
    ...semantic.type.micro,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textSecondary,
  },
  counterTextActive: {
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  caption: {
    ...semantic.type.caption,
  },
  inventoryDefaultBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.freeBg,
    alignSelf: 'flex-start',
  },
  inventoryDefaultText: {
    ...semantic.type.micro,
    color: semantic.color.freeFg,
    fontWeight: primitive.fontWeight.semibold,
  },
  uploadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.bgSubtle,
  },
  uploadingText: {
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.medium,
  },
  railContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2.5],
    paddingVertical: primitive.space[1],
  },
  addTile: {
    width: TILE_SIZE,
    height: TILE_SIZE,
    borderRadius: TILE_RADIUS,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: semantic.color.borderStrong,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    padding: primitive.space[1.5],
  },
  addTileLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  addTileCount: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.medium,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textSecondary,
  },
  photoColumn: {
    width: TILE_SIZE,
    gap: primitive.space[1.5],
  },
  photoTile: {
    width: TILE_SIZE,
    height: TILE_SIZE,
    borderRadius: TILE_RADIUS,
    overflow: 'hidden',
    backgroundColor: semantic.color.bgTrack,
    position: 'relative',
  },
  photoImage: {
    width: '100%',
    height: '100%',
  },
  photoError: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: primitive.space[1],
    backgroundColor: semantic.color.bgSubtle,
  },
  photoErrorText: {
    fontSize: 10,
    lineHeight: 13,
    textAlign: 'center',
    color: semantic.color.textSecondary,
  },
  photoRetryText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.accent,
  },
  coverPill: {
    position: 'absolute',
    left: primitive.space[1],
    right: primitive.space[1],
    bottom: primitive.space[1],
    paddingHorizontal: primitive.space[1.5],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
    alignItems: 'center',
  },
  coverPillText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textInverse,
  },
  removeBadge: {
    position: 'absolute',
    top: primitive.space[1],
    right: primitive.space[1],
    width: 22,
    height: 22,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.overlayDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderRow: {
    flexDirection: 'row',
    gap: primitive.space[1],
  },
  reorderBtn: {
    flex: 1,
    // Nút đổi thứ tự phải đủ vùng chạm (lỗi #18).
    height: 40,
    borderRadius: primitive.radius.sm,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderBtnPressed: {
    backgroundColor: semantic.color.accentSoft,
    borderColor: semantic.color.accentBorder,
  },
  emptyHint: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  quickActionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  quickActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[1.5],
    minHeight: component.button.minHeightSm,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
  },
  quickActionBtnActive: {
    backgroundColor: semantic.color.accentSoft,
  },
  quickActionText: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  quickActionTextActive: {
    color: semantic.color.accent,
  },
  linkInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  linkInput: {
    flex: 1,
    minHeight: 46,
    borderRadius: component.input.radius,
    borderWidth: 1,
    borderColor: component.input.border,
    backgroundColor: component.input.bg,
    paddingHorizontal: primitive.space[3],
    fontSize: primitive.fontSize.base,
    color: semantic.color.textPrimary,
  },
  linkInputDisabled: {
    backgroundColor: component.input.disabledBg,
    color: semantic.color.textSecondary,
  },
  addLinkBtn: {
    minHeight: 46,
    paddingHorizontal: primitive.space[4],
    borderRadius: component.button.radius,
    backgroundColor: component.button.primaryBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addLinkBtnText: {
    ...semantic.type.label,
    color: component.button.primaryFg,
  },
  disabledState: {
    opacity: primitive.opacity.disabled,
  },
  pressedState: {
    opacity: primitive.opacity.pressed,
  },
});
