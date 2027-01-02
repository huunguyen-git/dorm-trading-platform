import { translate, useTranslation } from '../i18n';
import { useCallback, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { Nav, RootStack } from '../navigation';
import { RestrictedAccountError, toPersistableMediaUrl } from '../api/client';
import { useSession } from '../auth/session';
import { useInventory } from '../inventory/store';
import {
  MAX_LISTING_IMAGES,
  pickImagesFromLibrary,
  takePhotoWithCamera,
  uploadListingImages,
  validateImageUrl,
} from '../media/imagePicker';
import { Action, Field, ui } from '../components/AuthUI';
import AiPhotoAssistantCard from '../components/AiPhotoAssistantCard';
import { MediaImage } from '../components/MediaImage';
import type { AiApplicableField, AiApplyResult, AiListingDraftResponse } from '../ai/types';
import { HairlineDivider, Icon, InlineBanner, SectionHeading } from '../components/ui';
import { component, primitive, semantic } from '../theme';

type RouteProps = RouteProp<RootStack, 'InventoryForm'>;

const THUMB_SIZE = 80;

function sanitizeFormError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('API ')) {
    return translate('Không thể kết nối máy chủ. Vui lòng thử lại.');
  }
  return trimmed;
}

/**
 * Tách state focus ra khỏi màn hình để bấm vào ô không re-render toàn form (lỗi #7).
 */
function ConditionInput({
  value,
  onChangeText,
  editable,
  onFocus,
  onBlur,
}: {
  value: string;
  onChangeText: (next: string) => void;
  editable: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const t = useTranslation();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      accessibilityLabel={t('Mô tả tình trạng')}
      testID="input-item-condition"
      placeholder={t('VD: Còn mới 95%, chỉ dùng 1 học kỳ, không trầy xước, đầy đủ phụ kiện...')}
      placeholderTextColor={semantic.color.textSecondary}
      multiline
      numberOfLines={4}
      onFocus={() => {
        setFocused(true);
        onFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        onBlur?.();
      }}
      style={[
        ui.field,
        styles.textArea,
        focused && editable && styles.inputFocused,
        !editable && styles.inputDisabled,
      ]}
      value={value}
      onChangeText={onChangeText}
      editable={editable}
    />
  );
}

/** Tách state focus của ô dán liên kết ảnh khỏi màn hình (lỗi #7). */
function ImageUrlInput({
  value,
  onChangeText,
  editable,
  onFocus,
  onBlur,
}: {
  value: string;
  onChangeText: (next: string) => void;
  editable: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const t = useTranslation();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      accessibilityLabel={t('Đường dẫn ảnh')}
      testID="input-image-url"
      placeholder={t('Hoặc dán liên kết ảnh (https://...)')}
      placeholderTextColor={semantic.color.textSecondary}
      autoCapitalize="none"
      autoCorrect={false}
      onFocus={() => {
        setFocused(true);
        onFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        onBlur?.();
      }}
      style={[
        ui.field,
        styles.imageInput,
        focused && editable && styles.inputFocused,
        !editable && styles.inputDisabled,
      ]}
      value={value}
      onChangeText={onChangeText}
      editable={editable}
    />
  );
}

/**
 * Thumbnail ảnh đồ vật có trạng thái lỗi + thử lại (lỗi #5).
 * Khung ảnh luôn giữ kích thước cố định nên ảnh lỗi không làm trống ô vô nghĩa.
 */
function InventoryThumb({
  imgUri,
  index,
  token,
}: {
  imgUri: string;
  index: number;
  token: string | null;
}) {
  const t = useTranslation();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  if (failed) {
    return (
      <Pressable
        testID={`image-thumb-error-${index}`}
        accessibilityRole="button"
        accessibilityLabel={t('Không tải được ảnh {0}, chạm để thử lại', index + 1)}
        onPress={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
        style={[styles.thumbImage, styles.thumbError]}
      >
        <Icon name="alert-triangle" size={18} color={semantic.color.textSecondary} />
        <Text style={styles.thumbErrorText} numberOfLines={2}>
          {t('Không tải được ảnh')}
        </Text>
        <Text style={styles.thumbRetryText}>{t('Thử lại')}</Text>
      </Pressable>
    );
  }

  return (
    <MediaImage
      key={`${imgUri}-${attempt}`}
      testID={`image-thumb-${index}`}
      uri={imgUri}
      authToken={token}
      style={styles.thumbImage}
      resizeMode="cover"
      onError={() => setFailed(true)}
    />
  );
}

export default function InventoryFormScreen() {
  const t = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProps>();
  const insets = useContext(SafeAreaInsetsContext);
  const token = useSession((s) => s.token);
  const mode = route.params?.mode || 'create';
  const existingItem = route.params?.item;
  const itemId = route.params?.id || existingItem?.id;

  const isBlocked = Boolean(
    mode === 'edit' &&
      existingItem &&
      (!existingItem.canEdit ||
        existingItem.trangThai !== 'KHA_DUNG' ||
        existingItem.linkedListingCount > 0),
  );

  const { addItem, updateItem, clearError } = useInventory();

  useEffect(() => {
    return () => {
      clearError();
    };
  }, [clearError]);

  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const pickerInFlightRef = useRef(false);
  const leavingRef = useRef(false);
  /* F-21: đồng bộ pattern edge-to-edge của `ListingFormContent` — đo vị trí khung
     trong cửa sổ thay vì hardcode 88, và bỏ đệm `insets.bottom` khi bàn phím mở. */
  const shellRef = useRef<ComponentRef<typeof View> | null>(null);
  const [windowTopOffset, setWindowTopOffset] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const scrollOffsetRef = useRef(0);
  const realignFrameRef = useRef<number | null>(null);
  const realignShortRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realignLongRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [ten, setTen] = useState(existingItem?.ten || '');
  const [tinhTrang, setTinhTrang] = useState(existingItem?.tinhTrang || '');
  const [hinhAnh, setHinhAnh] = useState<string[]>(existingItem?.hinhAnh || []);
  const [newImageUrl, setNewImageUrl] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSuggestedFields, setAiSuggestedFields] = useState<Set<AiApplicableField>>(new Set());
  const [aiSnapshot, setAiSnapshot] = useState<{ ten: string; tinhTrang: string } | null>(null);
  const [error, setError] = useState(
    isBlocked
      ? t('Đồ vật này đang nằm trong tin đăng hoặc không ở trạng thái khả dụng, không thể chỉnh sửa.')
      : '',
  );
  const [busy, setBusy] = useState(false);

  const initialTen = existingItem?.ten || '';
  const initialTinhTrang = existingItem?.tinhTrang || '';
  const initialImages = existingItem?.hinhAnh || [];
  /* F-15: so nội dung ảnh, không so độ dài — xóa 1 ảnh cũ + thêm 1 ảnh mới vẫn là
     thay đổi. `newImageUrl` đã gõ nhưng chưa bấm Thêm cũng tính là dirty. */
  const isDirty =
    ten.trim() !== initialTen.trim() ||
    tinhTrang.trim() !== initialTinhTrang.trim() ||
    hinhAnh.join('|') !== initialImages.join('|') ||
    Boolean(newImageUrl.trim());

  /** Hủy chỉ rời màn hình; xác nhận dirty do listener `beforeRemove` lo (lỗi #9). */
  const requestClose = () => {
    clearError();
    navigation.goBack();
  };

  const reportError = (message: string) => {
    setError(message);
    if (message) {
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    }
  };

  const appendUniqueImages = (urls: string[]) => {
    setHinhAnh((prev) => {
      const next = [...prev];
      const existingCanonical = new Set(next.map(toPersistableMediaUrl));
      for (const rawUrl of urls) {
        const cleaned = rawUrl.trim();
        if (!cleaned || next.length >= MAX_LISTING_IMAGES) continue;
        const canonical = toPersistableMediaUrl(cleaned);
        if (!existingCanonical.has(canonical)) {
          existingCanonical.add(canonical);
          next.push(cleaned);
        }
      }
      return next;
    });
  };

  const handleUploadFailure = (err: unknown, fallback: string) => {
    if (typeof RestrictedAccountError === 'function' && err instanceof RestrictedAccountError) {
      if (!useSession.getState().restriction) {
        useSession.setState({ restriction: err.restriction, restrictionDismissed: false });
      }
      setError('');
      return;
    }
    reportError(sanitizeFormError(err, fallback));
  };

  const handlePickFromLibrary = async () => {
    if (pickerInFlightRef.current || uploadingImage || busy || isBlocked) return;
    const remainingSlots = Math.max(0, MAX_LISTING_IMAGES - hinhAnh.length);
    if (remainingSlots <= 0) {
      reportError(t('Đã đạt tối đa {0} ảnh thực tế.', MAX_LISTING_IMAGES));
      return;
    }
    pickerInFlightRef.current = true;
    setError('');
    try {
      const picked = await pickImagesFromLibrary(remainingSlots);
      if (picked.length === 0) return;
      setUploadingImage(true);
      const uploaded = await uploadListingImages(picked);
      if (uploaded.length === 0) {
        reportError(t('Không nhận được đường dẫn ảnh sau khi tải lên. Vui lòng thử lại.'));
        return;
      }
      appendUniqueImages(uploaded.map((item) => item.url));
    } catch (err: unknown) {
      handleUploadFailure(err, t('Không thể chọn hoặc tải ảnh từ thư viện lên máy chủ.'));
    } finally {
      pickerInFlightRef.current = false;
      setUploadingImage(false);
    }
  };

  const handleTakePhoto = async () => {
    if (pickerInFlightRef.current || uploadingImage || busy || isBlocked) return;
    const remainingSlots = Math.max(0, MAX_LISTING_IMAGES - hinhAnh.length);
    if (remainingSlots <= 0) {
      reportError(t('Đã đạt tối đa {0} ảnh thực tế.', MAX_LISTING_IMAGES));
      return;
    }
    pickerInFlightRef.current = true;
    setError('');
    try {
      const photo = await takePhotoWithCamera();
      if (!photo) return;
      setUploadingImage(true);
      const uploaded = await uploadListingImages([photo]);
      if (uploaded.length === 0) {
        reportError(t('Không nhận được đường dẫn ảnh sau khi chụp. Vui lòng thử lại.'));
        return;
      }
      appendUniqueImages(uploaded.map((item) => item.url));
    } catch (err: unknown) {
      handleUploadFailure(err, t('Không thể chụp hoặc tải ảnh lên máy chủ.'));
    } finally {
      pickerInFlightRef.current = false;
      setUploadingImage(false);
    }
  };

  const handleAddImage = (urlToAdd?: string) => {
    const targetUrl = (urlToAdd || newImageUrl).trim();
    if (!targetUrl) return;

    if (hinhAnh.length >= MAX_LISTING_IMAGES) {
      reportError(t('Đã đạt tối đa 5 ảnh thực tế.'));
      return;
    }

    const validation = validateImageUrl(targetUrl);
    if (!validation.valid) {
      reportError(validation.error ?? t('Đường dẫn ảnh không hợp lệ.'));
      return;
    }

    const targetCanonical = toPersistableMediaUrl(targetUrl);
    if (hinhAnh.some((existing) => toPersistableMediaUrl(existing) === targetCanonical)) {
      reportError(t('Ảnh này đã được thêm.'));
      return;
    }

    setError('');
    setHinhAnh([...hinhAnh, targetUrl]);
    setNewImageUrl('');
  };

  const handleRemoveImage = (indexToRemove: number) => {
    setError('');
    setHinhAnh(hinhAnh.filter((_, idx) => idx !== indexToRemove));
  };

  const handleReplaceImageAt = (index: number, newUrl: string) => {
    setError('');
    setHinhAnh((prev) => prev.map((img, idx) => (idx === index ? newUrl : img)));
  };

  const aiFormStateRef = useRef({
    ten,
    tinhTrang,
    aiSuggestedFields,
    aiSnapshot,
  });
  aiFormStateRef.current = {
    ten,
    tinhTrang,
    aiSuggestedFields,
    aiSnapshot,
  };

  const clearAiFieldMarker = (field: AiApplicableField) => {
    if (aiFormStateRef.current.aiSuggestedFields.has(field)) {
      const updated = new Set(aiFormStateRef.current.aiSuggestedFields);
      updated.delete(field);
      aiFormStateRef.current.aiSuggestedFields = updated;
    }
    setAiSuggestedFields((prev) => {
      if (!prev.has(field)) return prev;
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
  };

  const handleApplyAiDraft = (
    draft: AiListingDraftResponse,
    options: { overwriteExisting: boolean },
  ): AiApplyResult => {
    const current = aiFormStateRef.current;
    if (!current.aiSnapshot) {
      const snapshot = { ten: current.ten, tinhTrang: current.tinhTrang };
      aiFormStateRef.current.aiSnapshot = snapshot;
      setAiSnapshot(snapshot);
    }
    const appliedFields: AiApplicableField[] = [];
    const skippedFields: AiApplicableField[] = [];
    const nextMarkers = new Set(current.aiSuggestedFields);

    const suggestedName = draft.suggested.itemName || draft.suggested.title;
    if (suggestedName) {
      if (
        options.overwriteExisting ||
        !current.ten.trim() ||
        current.aiSuggestedFields.has('itemName')
      ) {
        setTen(suggestedName);
        appliedFields.push('itemName');
        nextMarkers.add('itemName');
      } else {
        skippedFields.push('itemName');
      }
    }

    if (draft.suggested.condition) {
      if (
        options.overwriteExisting ||
        !current.tinhTrang.trim() ||
        current.aiSuggestedFields.has('condition')
      ) {
        setTinhTrang(draft.suggested.condition);
        appliedFields.push('condition');
        nextMarkers.add('condition');
      } else {
        skippedFields.push('condition');
      }
    }

    aiFormStateRef.current.aiSuggestedFields = nextMarkers;
    setAiSuggestedFields(nextMarkers);
    return { appliedFields, skippedFields };
  };

  const handleUndoAiApply = () => {
    const snapshot = aiFormStateRef.current.aiSnapshot;
    if (!snapshot) return;
    setTen(snapshot.ten);
    setTinhTrang(snapshot.tinhTrang);
    aiFormStateRef.current.aiSuggestedFields = new Set();
    aiFormStateRef.current.aiSnapshot = null;
    setAiSuggestedFields(new Set());
    setAiSnapshot(null);
  };

  const handleSubmit = async () => {
    if (uploadingImage) return;
    if (isBlocked) {
      reportError(
        t('Đồ vật này đang nằm trong tin đăng hoặc không ở trạng thái khả dụng, không thể chỉnh sửa.'),
      );
      return;
    }

    if (!ten.trim()) {
      reportError(t('Vui lòng nhập tên đồ vật.'));
      return;
    }

    if (!tinhTrang.trim()) {
      reportError(t('Vui lòng nhập mô tả tình trạng đồ vật.'));
      return;
    }

    if (hinhAnh.length < 1) {
      reportError(t('Vui lòng chọn ít nhất 1 ảnh thực tế.'));
      return;
    }

    if (hinhAnh.length > MAX_LISTING_IMAGES) {
      reportError(t('Chỉ được phép tối đa 5 ảnh thực tế.'));
      return;
    }

    setError('');
    setBusy(true);

    try {
      if (mode === 'create') {
        await addItem({
          ten: ten.trim(),
          tinhTrang: tinhTrang.trim(),
          hinhAnh,
        });
      } else {
        if (!itemId) throw new Error(t('Không tìm thấy mã đồ vật cần sửa.'));
        await updateItem(itemId, {
          ten: ten.trim(),
          tinhTrang: tinhTrang.trim(),
          hinhAnh,
          version: existingItem?.version,
        });
      }
      leavingRef.current = true;
      navigation.goBack();
    } catch (err: unknown) {
      reportError(sanitizeFormError(err, t('Có lỗi xảy ra khi lưu đồ vật.')));
    } finally {
      setBusy(false);
    }
  };

  const isDisabled = busy || uploadingImage || aiBusy || isBlocked;
  const canAddMoreImages = !isDisabled && hinhAnh.length < MAX_LISTING_IMAGES;

  const measureWindowTopOffset = useCallback(() => {
    const shell = shellRef.current;
    if (!shell || typeof shell.measureInWindow !== 'function') return;
    try {
      shell.measureInWindow((_x: number, y: number) => {
        if (typeof y !== 'number' || !Number.isFinite(y) || y < 0) return;
        setWindowTopOffset((previous) => (Math.abs(previous - y) < 0.5 ? previous : y));
      });
    } catch {
      // Ignore native measurement errors on unmounted or transitional views.
    }
  }, []);

  /* F-21: Android chỉ cuộn "vừa đủ lọt" ô nhập, không trừ thanh nút nằm dưới khung
     cuộn nên đáy ô nhập bị che. Đo trực tiếp ô đang focus và đáy khung cuộn. */
  const realignFocusedInput = useCallback((animated: boolean) => {
    const focusedInput = TextInput.State?.currentlyFocusedInput?.();
    const scroller = scrollViewRef.current;
    if (
      !focusedInput ||
      !scroller ||
      typeof scroller.measureInWindow !== 'function' ||
      typeof focusedInput.measureInWindow !== 'function'
    ) {
      return;
    }
    try {
      scroller.measureInWindow((_sx: number, sy: number, _sw: number, sh: number) => {
        if (!Number.isFinite(sy) || !Number.isFinite(sh)) return;
        const viewportBottom = sy + sh;
        focusedInput.measureInWindow((_fx: number, fy: number, _fw: number, fh: number) => {
          if (!Number.isFinite(fy) || !Number.isFinite(fh)) return;
          const deficit = fy + fh + primitive.space[3] - viewportBottom;
          if (deficit <= 0) return;
          scroller.scrollTo({ y: scrollOffsetRef.current + deficit, animated });
        });
      });
    } catch {
      // Ignore native measurement errors when keyboard/input transitions rapidly.
    }
  }, []);

  const clearRealignTimers = useCallback(() => {
    if (realignFrameRef.current !== null) {
      cancelAnimationFrame(realignFrameRef.current);
      realignFrameRef.current = null;
    }
    if (realignShortRef.current !== null) {
      clearTimeout(realignShortRef.current);
      realignShortRef.current = null;
    }
    if (realignLongRef.current !== null) {
      clearTimeout(realignLongRef.current);
      realignLongRef.current = null;
    }
  }, []);

  /* Android co giãn cửa sổ sau khi bàn phím đã hiện → đo lại vài nhịp. */
  const scheduleRealign = useCallback(() => {
    clearRealignTimers();
    realignFrameRef.current = requestAnimationFrame(() => realignFocusedInput(false));
    realignShortRef.current = setTimeout(() => realignFocusedInput(false), 120);
    realignLongRef.current = setTimeout(() => realignFocusedInput(false), 360);
  }, [clearRealignTimers, realignFocusedInput]);

  const handleInputFocus = useCallback(() => {
    clearRealignTimers();
    requestAnimationFrame(() => realignFocusedInput(true));
  }, [clearRealignTimers, realignFocusedInput]);

  useEffect(() => () => clearRealignTimers(), [clearRealignTimers]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSubscription = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      measureWindowTopOffset();
      scheduleRealign();
    });
    const hideSubscription = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [measureWindowTopOffset, scheduleRealign]);

  // Chặn Back/Hủy khi form đã dirty, dùng chung một flow xác nhận (lỗi #9).
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event) => {
      /* F-14: `RESET` là luồng cưỡng bức (hết phiên / khóa tài khoản) — chặn lại sẽ
         treo dialog "Bỏ thay đổi?" giữa lúc đang bị đưa về Login. */
      if (event.data.action.type === 'RESET') return;
      if (leavingRef.current || !isDirty || busy) return;
      event.preventDefault();
      Alert.alert(
        t('Bỏ thay đổi?'),
        t('Bạn đã nhập thông tin cho đồ vật này. Thoát bây giờ sẽ mất các thay đổi chưa lưu.'),
        [
          { text: t('Ở lại'), style: 'cancel' },
          {
            text: t('Thoát'),
            style: 'destructive',
            onPress: () => {
              leavingRef.current = true;
              clearError();
              navigation.dispatch(event.data.action);
            },
          },
        ],
      );
    });
    return unsubscribe;
  }, [navigation, isDirty, busy, clearError]);

  return (
    <View ref={shellRef} testID="inventory-form-shell" style={styles.screen} onLayout={measureWindowTopOffset}>
      <KeyboardAvoidingView
        style={styles.screen}
        /* Lỗi #2: trước đây `enabled={Platform.OS === 'ios'}` làm KAV vô hiệu trên
           Android. Máy chạy edge-to-edge nên `adjustResize` không còn co cửa sổ
           (đã kiểm chứng bằng `dumpsys window`), vì vậy KAV phải bật cho cả Android
           và dùng `height` theo khuyến nghị của React Native. */
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        /* F-21: offset đo từ cửa sổ thay vì hardcode 88 — đổi header/máy vẫn đúng. */
        keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : windowTopOffset}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={(event) => {
            scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
          }}
        >
        <View style={styles.leadStrip}>
          <Text style={styles.leadText}>
            {mode === 'edit'
              ? t('Cập nhật tình trạng hoặc hình ảnh thực tế của đồ vật.')
              : t('Lưu đồ vật vào kho cá nhân với mô tả và ảnh thực tế trước khi đăng bán.')}
          </Text>
          {error ? <InlineBanner tone="danger" message={error} /> : null}
          {!isBlocked ? (
            <AiPhotoAssistantCard
              contextMode="INVENTORY"
              images={hinhAnh}
              disabled={busy || uploadingImage}
              onAddUploadedImages={appendUniqueImages}
              onReplaceImageAt={handleReplaceImageAt}
              onApplyDraft={handleApplyAiDraft}
              onUndoAiApply={handleUndoAiApply}
              canUndo={Boolean(aiSnapshot)}
              onBusyChange={setAiBusy}
            />
          ) : null}
        </View>

        {/* Section 1: Item Details */}
        <View style={styles.section}>
          <SectionHeading title={t('Thông tin đồ vật')} />

          <Field
            label={t('Tên đồ vật')}
            testID="input-item-name"
            placeholder={t('VD: Bàn học gấp gọn, Nồi cơm điện...')}
            value={ten}
            onChangeText={(value) => {
              clearAiFieldMarker('itemName');
              setTen(value);
            }}
            editable={!isDisabled}
            required
            hint={t('Tên ngắn gọn, rõ ràng của món đồ.')}
            onFocus={handleInputFocus}
          />

          <View style={styles.fieldGroup}>
            <Text style={[ui.label, isDisabled && styles.labelDisabled]}>
              {t('Mô tả tình trạng')}
              <Text style={styles.requiredMark}> *</Text>
            </Text>
            <ConditionInput
              value={tinhTrang}
              onChangeText={(value) => {
                clearAiFieldMarker('condition');
                setTinhTrang(value);
              }}
              editable={!isDisabled}
              onFocus={handleInputFocus}
            />
            <Text style={styles.hintText}>
              {t('Nêu rõ tình trạng hao mòn, khuyết điểm (nếu có) để tạo sự minh bạch.')}
            </Text>
          </View>
        </View>

        <HairlineDivider />

        {/* Section 2: Real Photos */}
        <View style={styles.section}>
          <View style={styles.imageHeaderRow}>
            <View style={styles.imageHeadingGroup}>
              <Text style={styles.imageHeading}>{t('Ảnh thực tế (')}{hinhAnh.length}/5)</Text>
              <Text style={styles.requiredMark}>*</Text>
            </View>
            <Text style={styles.imageSubHint}>{t('Từ 1 đến 5 ảnh')}</Text>
          </View>

          {hinhAnh.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.thumbnailList}
            >
              {hinhAnh.map((imgUri, idx) => (
                <View
                  key={`${imgUri}-${idx}`}
                  style={styles.thumbWrapper}
                  testID={`image-thumb-wrapper-${idx}`}
                >
                  <InventoryThumb imgUri={imgUri} index={idx} token={token} />
                  {!isDisabled ? (
                    <Pressable
                      testID={`remove-image-${idx}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('Xóa ảnh {0}', idx + 1)}
                      onPress={() => handleRemoveImage(idx)}
                      hitSlop={6}
                      style={({ pressed }) => [styles.removeBtn, pressed && styles.pressed]}
                    >
                      <Icon name="x" size={12} color={semantic.color.textInverse} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </ScrollView>
          ) : (
            <View style={styles.emptyPhotoBox}>
              <Icon name="image" size={20} color={semantic.color.textSecondary} />
              <Text style={styles.emptyPhotoText}>
                {t('Chưa có ảnh nào được thêm. Vui lòng thêm ít nhất 1 ảnh.')}
              </Text>
            </View>
          )}

          {uploadingImage ? (
            <View style={styles.uploadingRow} testID="inventory-image-uploading">
              <ActivityIndicator color={semantic.color.accent} size="small" />
              <Text style={styles.uploadingText}>{t('Đang tải ảnh lên máy chủ…')}</Text>
            </View>
          ) : null}

          {!isBlocked ? (
            <>
              <View style={styles.quickActionBar}>
                <Pressable
                  testID="inventory-pick-library-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('Chọn ảnh từ thư viện')}
                  accessibilityState={{ disabled: !canAddMoreImages, busy: uploadingImage }}
                  disabled={!canAddMoreImages}
                  onPress={() => void handlePickFromLibrary()}
                  style={({ pressed }) => [
                    styles.quickActionBtn,
                    !canAddMoreImages && styles.disabledControl,
                    pressed && canAddMoreImages && styles.pressed,
                  ]}
                >
                  <Icon name="image" size={15} color={semantic.color.textPrimary} />
                  <Text style={styles.quickActionText}>{t('Thư viện')}</Text>
                </Pressable>

                <Pressable
                  testID="inventory-take-photo-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('Chụp ảnh mới')}
                  accessibilityState={{ disabled: !canAddMoreImages, busy: uploadingImage }}
                  disabled={!canAddMoreImages}
                  onPress={() => void handleTakePhoto()}
                  style={({ pressed }) => [
                    styles.quickActionBtn,
                    !canAddMoreImages && styles.disabledControl,
                    pressed && canAddMoreImages && styles.pressed,
                  ]}
                >
                  <Icon name="camera" size={15} color={semantic.color.textPrimary} />
                  <Text style={styles.quickActionText}>{t('Chụp ảnh')}</Text>
                </Pressable>
              </View>

              <View style={styles.addImageRow}>
                <ImageUrlInput
                  value={newImageUrl}
                  onChangeText={setNewImageUrl}
                  editable={canAddMoreImages}
                  onFocus={handleInputFocus}
                />
                <Action
                  variant="secondary"
                  compact
                  icon="plus"
                  title={t('Thêm')}
                  testID="add-image-url-button"
                  disabled={!canAddMoreImages || !newImageUrl.trim()}
                  onPress={() => handleAddImage()}
                />
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>

      {/* Flush Bottom Actions — F-21: bàn phím mở thì thanh điều hướng hệ thống nằm
          sau bàn phím nên bỏ phần đệm `insets.bottom`. */}
      <View
        style={[
          styles.footerBar,
          {
            paddingBottom: keyboardVisible
              ? primitive.space[3]
              : Math.max(insets?.bottom ?? 0, primitive.space[3]),
          },
        ]}
      >
        <Action
          title={mode === 'edit' ? t('Cập nhật đồ vật') : t('Lưu đồ vật vào kho')}
          testID="submit-inventory-form"
          disabled={isDisabled}
          busy={busy}
          onPress={() => void handleSubmit()}
        />
        <Action
          variant="ghost"
          compact
          title={t('Hủy')}
          testID="cancel-inventory-form"
          disabled={busy}
          onPress={requestClose}
        />
      </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
  },
  scrollContent: {
    paddingBottom: primitive.space[8],
  },
  leadStrip: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[4],
    gap: primitive.space[3],
  },
  leadText: {
    ...semantic.type.caption,
  },
  section: {
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[5],
    gap: primitive.space[4],
  },
  fieldGroup: {
    gap: primitive.space[1.5],
  },
  labelDisabled: {
    opacity: primitive.opacity.disabled,
  },
  textArea: {
    minHeight: 100,
    textAlignVertical: 'top',
  },
  inputFocused: {
    borderColor: component.input.focusBorder,
    borderWidth: 1.5,
  },
  inputDisabled: {
    backgroundColor: component.input.disabledBg,
    borderColor: semantic.color.borderHairline,
    color: semantic.color.textSecondary,
  },
  hintText: {
    ...semantic.type.micro,
  },
  imageHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  imageHeadingGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: primitive.space[1],
  },
  imageHeading: {
    ...semantic.type.sectionTitle,
  },
  imageSubHint: {
    ...semantic.type.micro,
  },
  thumbnailList: {
    flexDirection: 'row',
    gap: primitive.space[2.5],
    paddingVertical: primitive.space[1],
  },
  thumbWrapper: {
    position: 'relative',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: primitive.radius.md,
    overflow: 'hidden',
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbError: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: primitive.space[1],
    /* F-23: chừa chỗ cho nút `×` (22dp) + lề để nhãn lỗi không bị chồng khi bật cỡ chữ lớn. */
    paddingTop: primitive.space[4],
    backgroundColor: semantic.color.bgSubtle,
  },
  thumbErrorText: {
    ...semantic.type.micro,
    textAlign: 'center',
  },
  thumbRetryText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.medium,
  },
  requiredMark: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.bold,
  },
  removeBtn: {
    position: 'absolute',
    top: primitive.space[1],
    right: primitive.space[1],
    backgroundColor: semantic.color.overlayDark,
    width: 22,
    height: 22,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },  emptyPhotoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    paddingHorizontal: primitive.space[4],
    paddingVertical: primitive.space[3],
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
  },
  emptyPhotoText: {
    ...semantic.type.caption,
    flex: 1,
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
  quickActionText: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  disabledControl: {
    opacity: primitive.opacity.disabled,
  },
  addImageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  imageInput: {
    flex: 1,
    minHeight: 44,
    paddingVertical: primitive.space[2],
  },
  footerBar: {
    backgroundColor: semantic.color.bgSurface,
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    gap: primitive.space[1.5],
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
