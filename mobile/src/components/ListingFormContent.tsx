import { systemText, translate, useTranslation } from '../i18n';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  formatReputationSummary,
  formatVnd,
  type CategoryTreeNode,
  type CreateListingPayload,
  type ListingCategory,
  type ListingQuota,
  type ListingStatus,
  type LocationZone,
  type LocationZoneGroup,
  type UpdateListingPayload,
} from '../listings/types';
import type { InventoryItem } from '../inventory/types';
import { createInventoryItem } from '../inventory/api';
import { toPersistableMediaUrl } from '../api/client';
import { useSession } from '../auth/session';
import { extractApiError, isRestrictedError } from '../listings/sellerApi';
import type {
  AiApplicableField,
  AiApplyResult,
  AiListingDraftResponse,
} from '../ai/types';
import {
  fetchCurrentLocation,
  findNearestZone,
  reverseGeocodeWithGoogleMaps,
} from '../location/locationService';
import AiPhotoAssistantCard from './AiPhotoAssistantCard';
import InventoryPickerSection, { type InventoryPickerMode } from './InventoryPickerSection';
import ListingImageManager from './ListingImageManager';
import { GoogleMapCard } from './GoogleMapCard';
import {
  FormField,
  HairlineDivider,
  Icon,
  InlineBanner,
  QuotaMeter,
  SectionHeading,
  StatusIndicator,
  SwitchRow,
} from './ui';
import { component, primitive, semantic } from '../theme';

export interface ListingFormInitialValues {
  title?: string;
  description?: string;
  condition?: string;
  priceVnd?: number;
  categoryId?: string;
  locationCode?: string;
  locationText?: string;
  latitude?: number | null;
  longitude?: number | null;
  courseCode?: string;
  courseName?: string;
  author?: string;
  images?: string[];
  itemIds?: string[];
}

export interface ListingFormConflictState {
  type: 'VERSION_CONFLICT' | 'QUOTA_EXCEEDED';
  message: string;
}

export interface ListingFormContentProps {
  mode: 'create' | 'edit';
  listingStatus?: ListingStatus;
  listingVersion?: number;
  pendingRequestCount?: number;
  initialValues?: ListingFormInitialValues;
  preselectedItemId?: string;
  quota: ListingQuota | null;
  categories: ListingCategory[];
  categoryTree: CategoryTreeNode[];
  locations: LocationZone[];
  loadingReferences?: boolean;
  submitting?: boolean;
  readOnly?: boolean;
  readOnlyMessage?: string;
  submitError?: string;
  conflictState?: ListingFormConflictState | null;
  headerSlot?: ReactNode;
  onReloadConflict?: () => void;
  /** Làm mới hạn mức + danh mục/khu vực tại chỗ mà không mất dữ liệu form (lỗi #22). */
  onRefreshData?: () => Promise<void> | void;
  onNavigateToInventoryCreate: () => void;
  onCancel: () => void;
  onSubmitCreate?: (payload: CreateListingPayload) => Promise<void>;
  onSubmitEdit?: (payload: UpdateListingPayload) => Promise<void>;
  /** Báo cho màn hình cha biết form đã có thay đổi chưa lưu (lỗi #3). */
  onDirtyChange?: (dirty: boolean) => void;
}

type FieldErrors = Partial<
  Record<
    'itemIds' | 'title' | 'categoryId' | 'condition' | 'priceVnd' | 'location' | 'description' | 'images',
    string
  >
>;

const ZONE_GROUP_LABELS: Record<LocationZoneGroup, string> = {
  get KTX() { return translate('Ký túc xá ĐHQG-HCM'); },
  get TRUONG() { return translate('Trường thành viên'); },
  get LAN_CAN() { return translate('Khu vực lân cận'); },
};

const ZONE_GROUP_ORDER: LocationZoneGroup[] = ['KTX', 'TRUONG', 'LAN_CAN'];

/* F-13: hằng mảng ổn định tham chiếu — `initialValues?.itemIds ?? []` tạo mảng mới
   mỗi render và làm `useEffect` theo dõi dirty chạy lại vô ích. */
const EMPTY_ITEM_IDS: string[] = [];

/** Thứ tự cuộn tới ô lỗi đầu tiên theo bố cục form (lỗi #15). */
const FIELD_ERROR_ORDER: (keyof FieldErrors)[] = [
  'itemIds',
  'title',
  'condition',
  'priceVnd',
  'categoryId',
  'description',
  'images',
  'location',
];

const FIELD_ERROR_SECTION: Record<keyof FieldErrors, string> = {
  itemIds: 'items',
  images: 'images',
  title: 'details',
  condition: 'details',
  priceVnd: 'details',
  categoryId: 'details',
  description: 'details',
  location: 'location',
};

// Mirrors backend InventoryService linked_count statuses (includes AN to protect moderation evidence)
const COUNTED_LINKED_LISTING_STATUSES: ReadonlySet<ListingStatus> = new Set([
  'NHAP',
  'CHO_DUYET',
  'CONG_KHAI',
  'GIU_CHO',
  'AN',
]);

function isTextbookCategory(categoryId: string, categories: ListingCategory[]): boolean {
  if (!categoryId) return false;
  if (categoryId === 'GIAO_TRINH' || categoryId.startsWith('GT_')) return true;
  const byId = new Map(categories.map((cat) => [cat.id, cat]));
  let current = byId.get(categoryId);
  let depth = 0;
  while (current && depth < 10) {
    if (current.id === 'GIAO_TRINH' || current.id.startsWith('GT_')) return true;
    const lowered = current.name.toLowerCase();
    if (lowered.includes('giáo trình') || lowered.includes('sách')) return true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
    depth += 1;
  }
  return false;
}

function getCategoryBreadcrumb(categoryId: string, categories: ListingCategory[]): string {
  if (!categoryId) return '';
  const byId = new Map(categories.map((cat) => [cat.id, cat]));
  const parts: string[] = [];
  let current = byId.get(categoryId);
  let depth = 0;
  while (current && depth < 10) {
    parts.unshift(systemText(current.name));
    current = current.parentId ? byId.get(current.parentId) : undefined;
    depth += 1;
  }
  return parts.join(' › ');
}

function parsePriceInput(raw: string): number {
  const digitsOnly = raw.replace(/[.,\s]/g, '');
  if (!digitsOnly) return Number.NaN;
  if (!/^-?\d+$/.test(digitsOnly)) return Number.NaN;
  return Number(digitsOnly);
}

export default function ListingFormContent({
  mode,
  listingStatus,
  listingVersion = 0,
  pendingRequestCount = 0,
  initialValues,
  preselectedItemId,
  quota,
  categories,
  categoryTree,
  locations,
  loadingReferences = false,
  submitting = false,
  readOnly = false,
  readOnlyMessage,
  submitError,
  conflictState,
  headerSlot,
  onReloadConflict,
  onRefreshData,
  onNavigateToInventoryCreate,
  onCancel,
  onSubmitCreate,
  onSubmitEdit,
  onDirtyChange,
}: ListingFormContentProps) {
  const t = useTranslation();
  const insets = useContext(SafeAreaInsetsContext);

  /* Lỗi #2: `KeyboardAvoidingView` tính `frame.y` tương đối trong khung cha nên
     luôn bằng 0, bỏ sót phần header nằm phía trên khung này. Vì vậy nó trừ thiếu
     đúng bằng chiều cao header, làm thanh nút bị bàn phím che. Đo vị trí thật của
     khung trong cửa sổ (dp, do hệ thống trả về) rồi truyền vào
     `keyboardVerticalOffset` — không hardcode pixel, đổi máy/đổi header vẫn đúng. */
  const shellRef = useRef<ComponentRef<typeof View> | null>(null);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [windowTopOffset, setWindowTopOffset] = useState(0);
  /* Lỗi #2 (phần 2): khi bàn phím mở, thanh điều hướng hệ thống nằm SAU bàn phím
     nên phần đệm `insets.bottom` của thanh nút trở thành khoảng trống chết. Theo
     dõi trạng thái bàn phím để bỏ phần đệm đó — không hardcode số đo. */
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  /* Vị trí cuộn hiện tại, để cộng thêm đúng phần còn thiếu khi ô nhập bị thanh
     nút che. */
  const scrollOffsetRef = useRef(0);
  /* Khối field đang focus (nhãn + ô nhập + dòng lỗi/trợ giúp). Đo riêng ô nhập sẽ
     bỏ sót dòng lỗi nằm dưới nó — lỗi vẫn bị thanh nút che. */
  const focusedFieldRef = useRef<ComponentRef<typeof View> | null>(null);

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

  /* Lỗi #2 (phần 3): Android chỉ cuộn "vừa đủ lọt" ô nhập vào khung cuộn, không
     trừ phần thanh nút nằm dưới khung đó, nên đáy ô nhập luôn bị thanh nút che.
     Đo trực tiếp ô đang focus và đáy khung cuộn (dp do hệ thống trả về), rồi
     cuộn thêm đúng phần còn thiếu — không dùng pixel cố định nên đổi máy, đổi
     kích thước chữ hay đổi header vẫn đúng. */
  const realignFocusedInput = useCallback((animated: boolean) => {
    /* F-11: không còn ô nào đang focus thì `focusedFieldRef` là dữ liệu cũ — bỏ qua
       để `onLayout` (đổi preset, hiện banner, gõ chip) không kéo khung cuộn vô cớ. */
    const focusedInput = TextInput.State?.currentlyFocusedInput?.();
    if (!focusedInput) return;
    const focused = focusedFieldRef.current ?? focusedInput;
    const scroller = scrollViewRef.current;
    if (
      !focused ||
      !scroller ||
      typeof scroller.measureInWindow !== 'function' ||
      typeof focused.measureInWindow !== 'function'
    ) {
      return;
    }
    try {
      scroller.measureInWindow((_sx: number, sy: number, _sw: number, sh: number) => {
        if (!Number.isFinite(sy) || !Number.isFinite(sh)) return;
        const viewportBottom = sy + sh;
        focused.measureInWindow((_fx: number, fy: number, _fw: number, fh: number) => {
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

  /* F-10: giữ handle để huỷ nhịp đo cũ — gọi lại liên tiếp không chồng timer. */
  const realignFrameRef = useRef<number | null>(null);
  const realignShortRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realignLongRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  const handleFieldFocus = useCallback(
    (_event: unknown, fieldNode?: ComponentRef<typeof View> | null) => {
      focusedFieldRef.current = fieldNode ?? null;
      clearRealignTimers();
      requestAnimationFrame(() => realignFocusedInput(true));
    },
    [realignFocusedInput, clearRealignTimers],
  );

  /* Android co giãn cửa sổ sau khi bàn phím đã hiện, nên đo ngay có thể vẫn ra
     chiều cao cũ. Đo lại vài nhịp để chắc chắn rơi vào layout cuối cùng: nhịp
     muộn nhất phải sau khi cửa sổ co xong (lần mở bàn phím đầu tiên thường chậm
     hơn do IME vừa khởi động). `realignFocusedInput` tự bỏ qua khi đã đủ chỗ nên
     đo thừa không gây cuộn thêm. */
  const scheduleRealign = useCallback(() => {
    clearRealignTimers();
    realignFrameRef.current = requestAnimationFrame(() => realignFocusedInput(false));
    realignShortRef.current = setTimeout(() => realignFocusedInput(false), 120);
    realignLongRef.current = setTimeout(() => realignFocusedInput(false), 360);
  }, [clearRealignTimers, realignFocusedInput]);

  /* F-10: huỷ timer/rAF còn treo khi gọi lại liên tiếp hoặc unmount. */
  useEffect(() => () => clearRealignTimers(), [clearRealignTimers]);

  /* Header là native nên chiều cao có thể đổi (banner, đổi kiểu header). Đo lại mỗi
     lần bàn phím hiện để offset không bị cũ. */
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSubscription = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      measureWindowTopOffset();
      /* Chờ khung co lại theo bàn phím xong rồi mới cuộn, nếu không sẽ cuộn theo
         chiều cao cũ và ô nhập vẫn dính sát thanh nút. */
      scheduleRealign();
    });
    const hideSubscription = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
      /* F-11: bàn phím đóng thì không còn ô nào cần canh. */
      focusedFieldRef.current = null;
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [measureWindowTopOffset, scheduleRealign]);
  const initialItemIds = initialValues?.itemIds ?? EMPTY_ITEM_IDS;
  const initialPrice = initialValues?.priceVnd;
  const initialIsFree =
    mode === 'edit'
      ? initialPrice === 0
      : typeof initialPrice === 'number' && initialPrice === 0;

  const [selectedItemIds, setSelectedItemIds] = useState<string[]>(initialItemIds);
  const [pickerMode, setPickerMode] = useState<InventoryPickerMode>(
    initialItemIds.length >= 2 ? 'combo' : 'single',
  );
  const [title, setTitle] = useState(initialValues?.title ?? '');
  const [categoryId, setCategoryId] = useState(initialValues?.categoryId ?? '');
  const [courseCode, setCourseCode] = useState(initialValues?.courseCode ?? '');
  const [courseName, setCourseName] = useState(initialValues?.courseName ?? '');
  const [author, setAuthor] = useState(initialValues?.author ?? '');
  const [condition, setCondition] = useState(initialValues?.condition ?? '');
  const [isFree, setIsFree] = useState<boolean>(initialIsFree);
  const [priceInput, setPriceInput] = useState(
    initialPrice !== undefined && initialPrice !== null ? String(initialPrice) : '',
  );
  const [locationCode, setLocationCode] = useState(initialValues?.locationCode ?? '');
  const [locationText, setLocationText] = useState(initialValues?.locationText ?? '');
  const [latitude, setLatitude] = useState<number | null>(initialValues?.latitude ?? null);
  const [longitude, setLongitude] = useState<number | null>(initialValues?.longitude ?? null);
  const [description, setDescription] = useState(initialValues?.description ?? '');
  const [images, setImages] = useState<string[]>(initialValues?.images ?? []);
  const [inventoryAutoImages, setInventoryAutoImages] = useState<string[]>([]);
  const imagesManuallyEditedRef = useRef(false);
  const initialAutoImagesRef = useRef<string[]>(initialValues?.images ?? []);
  const [locatingLocation, setLocatingLocation] = useState(false);
  const [locationGeoError, setLocationGeoError] = useState('');
  const [imageUploading, setImageUploading] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [quickCreatingInventory, setQuickCreatingInventory] = useState(false);
  const [aiSuggestedFields, setAiSuggestedFields] = useState<Set<AiApplicableField>>(new Set());
  const [aiSnapshot, setAiSnapshot] = useState<{
    title: string;
    categoryId: string;
    courseCode: string;
    courseName: string;
    author: string;
    condition: string;
    description: string;
    priceInput: string;
    isFree: boolean;
  } | null>(null);
  const [activeSubmitAction, setActiveSubmitAction] = useState<'PUBLISH' | 'DRAFT' | 'KEEP' | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formBannerError, setFormBannerError] = useState('');

  useEffect(() => {
    if (!submitting) {
      setActiveSubmitAction(null);
    }
  }, [submitting]);

  /**
   * Lỗi #3: báo cho màn hình cha biết form đã "bẩn" để chặn thoát mà mất dữ liệu.
   * So sánh trực tiếp với giá trị ban đầu thay vì bật cờ trong từng onChange.
   */
  useEffect(() => {
    if (!onDirtyChange) return;
    /* F-12: vào form từ Kho đồ (`preselectedItemId`) thì món được chọn sẵn chính là
       trạng thái ban đầu — không được coi là đã sửa. */
    const baseItemIds =
      initialItemIds.length > 0
        ? initialItemIds.join('|')
        : (preselectedItemId ?? '');
    const baseImages = initialAutoImagesRef.current.join('|');
    const basePrice =
      initialPrice !== undefined && initialPrice !== null ? String(initialPrice) : '';
    const isDirty =
      selectedItemIds.join('|') !== baseItemIds ||
      images.join('|') !== baseImages ||
      title !== (initialValues?.title ?? '') ||
      categoryId !== (initialValues?.categoryId ?? '') ||
      courseCode !== (initialValues?.courseCode ?? '') ||
      courseName !== (initialValues?.courseName ?? '') ||
      author !== (initialValues?.author ?? '') ||
      condition !== (initialValues?.condition ?? '') ||
      priceInput !== basePrice ||
      locationCode !== (initialValues?.locationCode ?? '') ||
      locationText !== (initialValues?.locationText ?? '') ||
      description !== (initialValues?.description ?? '');
    onDirtyChange(isDirty);
  }, [
    onDirtyChange,
    initialItemIds,
    preselectedItemId,
    initialValues,
    initialPrice,
    selectedItemIds,
    images,
    title,
    categoryId,
    courseCode,
    courseName,
    author,
    condition,
    priceInput,
    locationCode,
    locationText,
    description,
  ]);

  useEffect(() => {
    if (submitError || conflictState) {
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    }
  }, [submitError, conflictState]);

  const hasInitialTextbookData = Boolean(
    initialValues?.courseCode || initialValues?.courseName || initialValues?.author,
  );
  const isTextbookSelected = useMemo(
    () => isTextbookCategory(categoryId, categories),
    [categoryId, categories],
  );
  const [textbookExpanded, setTextbookExpanded] = useState<boolean>(
    hasInitialTextbookData || isTextbookSelected,
  );

  /* F-28: giáo trình chỉ có nghĩa với danh mục giáo trình. Đổi sang danh mục khác mà
     vẫn giữ `courseCode`/`courseName`/`author` thì panel đã thu gọn nhưng dữ liệu vẫn
     được gửi ngầm lên backend — người dùng không thấy để sửa. Xoá phần người dùng
     nhập trong phiên này; dữ liệu có sẵn từ tin cũ giữ nguyên để không mất dữ liệu. */
  const initialTextbookRef = useRef({
    courseCode: initialValues?.courseCode ?? '',
    courseName: initialValues?.courseName ?? '',
    author: initialValues?.author ?? '',
  });

  useEffect(() => {
    // Mở khi chọn danh mục giáo trình, tự thu gọn khi đổi sang danh mục khác (lỗi #19).
    if (isTextbookSelected) {
      setTextbookExpanded(true);
      return;
    }
    if (!hasInitialTextbookData) {
      setTextbookExpanded(false);
    }
    const initialTextbook = initialTextbookRef.current;
    if (courseCode !== initialTextbook.courseCode) setCourseCode(initialTextbook.courseCode);
    if (courseName !== initialTextbook.courseName) setCourseName(initialTextbook.courseName);
    if (author !== initialTextbook.author) setAuthor(initialTextbook.author);
  }, [isTextbookSelected, hasInitialTextbookData, courseCode, courseName, author]);

  const effectiveTree = useMemo<CategoryTreeNode[]>(() => {
    if (categoryTree.length > 0) return categoryTree;
    return categories.map((cat) => ({ ...cat, children: [] }));
  }, [categoryTree, categories]);

  const groupedLocations = useMemo(() => {
    const groups = new Map<LocationZoneGroup, LocationZone[]>();
    ZONE_GROUP_ORDER.forEach((group) => groups.set(group, []));
    locations.forEach((zone) => {
      const bucket = groups.get(zone.group) ?? [];
      bucket.push(zone);
      groups.set(zone.group, bucket);
    });
    return ZONE_GROUP_ORDER.map((group) => ({
      group,
      label: ZONE_GROUP_LABELS[group],
      items: groups.get(group) ?? [],
    })).filter((section) => section.items.length > 0);
  }, [locations]);

  const selectedZone = useMemo(
    () => locations.find((zone) => zone.code === locationCode) ?? null,
    [locations, locationCode],
  );

  const selectedCategoryPath = useMemo(
    () => getCategoryBreadcrumb(categoryId, categories),
    [categoryId, categories],
  );

  const parsedPricePreview = isFree ? 0 : parsePriceInput(priceInput);
  const quotaExhausted = Boolean(quota && (quota.remaining <= 0 || !quota.canPublish));
  const publishDisabledByQuota =
    quotaExhausted && (mode === 'create' || listingStatus === 'NHAP');
  const inactiveEditQuotaExhausted =
    quotaExhausted && mode === 'edit' && (listingStatus === 'DA_RUT' || listingStatus === 'HET_HAN');
  const formDisabled = readOnly || submitting;
  /* Bàn phím đã che thanh điều hướng, giữ lại `insets.bottom` chỉ tạo khoảng trống
     chết dưới hai nút (đo được ~45dp). Khi bàn phím mở chỉ cần lề theo thang khoảng
     cách của theme. */
  const bottomPad = keyboardVisible
    ? primitive.space[3]
    : Math.max(insets?.bottom ?? 0, primitive.space[3]);

  const sectionOffsetsRef = useRef<Record<string, number>>({});
  const fieldOffsetsRef = useRef<Record<string, number>>({});
  /* F-08: vài ô nằm trong `subGroup` chứ không phải con trực tiếp của section, nên
     `layout.y` của chúng lệch đúng bằng offset của `subGroup`. Ghi riêng phần cộng
     dồn này để không phụ thuộc thứ tự bắn `onLayout` của cha và con. */
  const fieldParentOffsetsRef = useRef<Record<string, number>>({});

  const recordSectionOffset = (key: string) => (event: LayoutChangeEvent) => {
    sectionOffsetsRef.current[key] = event.nativeEvent.layout.y;
  };

  const recordFieldOffset = (key: keyof FieldErrors) => (event: LayoutChangeEvent) => {
    fieldOffsetsRef.current[key] = event.nativeEvent.layout.y;
  };

  const recordFieldParentOffset = (key: keyof FieldErrors) => (event: LayoutChangeEvent) => {
    fieldParentOffsetsRef.current[key] = event.nativeEvent.layout.y;
  };

  /** Cuộn tới ô lỗi đầu tiên thay vì luôn nhảy về đầu trang (lỗi #15). */
  const scrollToFirstError = (errors: FieldErrors) => {
    const firstKey = FIELD_ERROR_ORDER.find((key) => Boolean(errors[key]));
    if (!firstKey) {
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const sectionY = sectionOffsetsRef.current[FIELD_ERROR_SECTION[firstKey]];
    if (sectionY === undefined) {
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const fieldY =
      (fieldOffsetsRef.current[firstKey] ?? 0) +
      (fieldParentOffsetsRef.current[firstKey] ?? 0);
    scrollViewRef.current?.scrollTo({ y: Math.max(0, sectionY + fieldY - 12), animated: true });
  };

  const clearFieldError = (key: keyof FieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setFormBannerError('');
  };

  const [refreshing, setRefreshing] = useState(false);
  /* Lỗi #22 (sửa lại lần 2): người dùng muốn VUỐT ĐỂ LÀM MỚI, không phải bấm
     nút. Vuốt xuống ở đỉnh form tải lại TOÀN BỘ dữ liệu tham chiếu — hạn mức,
     danh mục/khu vực và cả kho đồ. Form không remount nên mọi thứ đã nhập vẫn
     còn; `inventoryRefreshKey` là tín hiệu để `InventoryPickerSection` tự tải
     lại danh sách đồ của chính nó. */
  const [inventoryRefreshKey, setInventoryRefreshKey] = useState(0);

  const handleRefreshData = async () => {
    if (!onRefreshData || refreshing) return;
    setRefreshing(true);
    setInventoryRefreshKey((prev) => prev + 1);
    try {
      await onRefreshData();
    } catch {
      // Lỗi tải lại đã được xử lý ở store; giữ nguyên form đang nhập.
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleFree = (nextValue: boolean) => {
    if (formDisabled) return;
    clearFieldError('priceVnd');
    clearAiFieldMarker('priceVnd');
    setIsFree(nextValue);
    if (nextValue) {
      setPriceInput('0');
    } else if (priceInput === '0') {
      setPriceInput('');
    }
  };

  const handleSelectZone = (zone: LocationZone) => {
    if (formDisabled) return;
    clearFieldError('location');
    setLocationGeoError('');
    if (locationCode === zone.code) {
      setLocationCode('');
      setLatitude(null);
      setLongitude(null);
      return;
    }
    setLocationCode(zone.code);
    setLatitude(zone.latitude);
    setLongitude(zone.longitude);
  };

  const handleSelectedInventoryItemsChange = useCallback(
    (selectedItems: InventoryItem[]) => {
      const merged: string[] = [];
      const seen = new Set<string>();
      for (const item of selectedItems) {
        for (const rawImg of item.images ?? []) {
          const trimmed = rawImg?.trim();
          if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            merged.push(trimmed);
            if (merged.length >= 5) break;
          }
        }
        if (merged.length >= 5) break;
      }
      setInventoryAutoImages(merged);
      if (
        mode === 'create' &&
        !imagesManuallyEditedRef.current &&
        (initialValues?.images?.length ?? 0) === 0
      ) {
        initialAutoImagesRef.current = merged;
        setImages(merged);
        if (merged.length > 0) {
          clearFieldError('images');
        }
      }
    },
    [initialValues?.images?.length, mode],
  );

  const handleUseCurrentLocation = async () => {
    if (formDisabled || locatingLocation) return;
    clearFieldError('location');
    setLocationGeoError('');
    setLocatingLocation(true);
    try {
      const result = await fetchCurrentLocation(locations);
      setLatitude(result.latitude);
      setLongitude(result.longitude);
      if (result.nearestZone) {
        setLocationCode(result.nearestZone.code);
      }
      if (!locationText.trim() && result.addressLabel) {
        setLocationText(result.addressLabel);
      }
    } catch (err) {
      setLocationGeoError(
        err instanceof Error ? err.message : t('Không thể định vị vị trí hiện tại.'),
      );
    } finally {
      setLocatingLocation(false);
    }
  };

  const handlePickMapCoordinates = async (coords: { latitude: number; longitude: number }) => {
    if (formDisabled) return;
    clearFieldError('location');
    setLocationGeoError('');
    setLatitude(coords.latitude);
    setLongitude(coords.longitude);
    const { zone } = findNearestZone(coords.latitude, coords.longitude, locations);
    if (zone) {
      setLocationCode(zone.code);
    }
    const label = await reverseGeocodeWithGoogleMaps(coords.latitude, coords.longitude);
    if (label) {
      setLocationText(label);
    }
  };

  const aiFormStateRef = useRef({
    title,
    categoryId,
    courseCode,
    courseName,
    author,
    condition,
    description,
    priceInput,
    isFree,
    aiSuggestedFields,
    aiSnapshot,
    categories,
  });
  aiFormStateRef.current = {
    title,
    categoryId,
    courseCode,
    courseName,
    author,
    condition,
    description,
    priceInput,
    isFree,
    aiSuggestedFields,
    aiSnapshot,
    categories,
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

  const handleAddAiUploadedImages = (uploadedUrls: string[]) => {
    imagesManuallyEditedRef.current = true;
    clearFieldError('images');
    setImages((prev) => {
      const next = [...prev];
      const existingCanonical = new Set(next.map(toPersistableMediaUrl));
      for (const rawUrl of uploadedUrls) {
        const cleaned = rawUrl.trim();
        if (!cleaned || next.length >= 5) continue;
        const canonical = toPersistableMediaUrl(cleaned);
        if (!existingCanonical.has(canonical)) {
          existingCanonical.add(canonical);
          next.push(cleaned);
        }
      }
      return next;
    });
  };

  const handleReplaceAiImageAt = (index: number, newUrl: string) => {
    imagesManuallyEditedRef.current = true;
    clearFieldError('images');
    setImages((prev) => prev.map((img, idx) => (idx === index ? newUrl : img)));
  };

  const handleApplyAiDraft = (
    draft: AiListingDraftResponse,
    options: { overwriteExisting: boolean },
  ): AiApplyResult => {
    const current = aiFormStateRef.current;
    if (!current.aiSnapshot) {
      const snapshot = {
        title: current.title,
        categoryId: current.categoryId,
        courseCode: current.courseCode,
        courseName: current.courseName,
        author: current.author,
        condition: current.condition,
        description: current.description,
        priceInput: current.priceInput,
        isFree: current.isFree,
      };
      aiFormStateRef.current.aiSnapshot = snapshot;
      setAiSnapshot(snapshot);
    }

    const appliedFields: AiApplicableField[] = [];
    const skippedFields: AiApplicableField[] = [];
    const nextSuggestedMarkers = new Set(current.aiSuggestedFields);

    const canWrite = (field: AiApplicableField, currentValue: string): boolean =>
      options.overwriteExisting || !currentValue.trim() || current.aiSuggestedFields.has(field);

    const validCategoryIds = new Set(current.categories.map((cat) => cat.id));
    const suggestedCategoryId =
      draft.suggested.categoryId &&
      (validCategoryIds.size === 0 || validCategoryIds.has(draft.suggested.categoryId))
        ? draft.suggested.categoryId
        : null;

    if (draft.suggested.title) {
      if (canWrite('title', current.title)) {
        clearFieldError('title');
        setTitle(draft.suggested.title);
        appliedFields.push('title');
        nextSuggestedMarkers.add('title');
      } else {
        skippedFields.push('title');
      }
    }

    if (draft.suggested.condition) {
      if (canWrite('condition', current.condition)) {
        clearFieldError('condition');
        setCondition(draft.suggested.condition);
        appliedFields.push('condition');
        nextSuggestedMarkers.add('condition');
      } else {
        skippedFields.push('condition');
      }
    }

    if (draft.suggested.description) {
      if (canWrite('description', current.description)) {
        clearFieldError('description');
        setDescription(draft.suggested.description);
        appliedFields.push('description');
        nextSuggestedMarkers.add('description');
      } else {
        skippedFields.push('description');
      }
    }

    let resolvedCategoryAfterApply = current.categoryId;
    if (suggestedCategoryId) {
      if (canWrite('categoryId', current.categoryId)) {
        clearFieldError('categoryId');
        setCategoryId(suggestedCategoryId);
        resolvedCategoryAfterApply = suggestedCategoryId;
        appliedFields.push('categoryId');
        nextSuggestedMarkers.add('categoryId');
      } else {
        skippedFields.push('categoryId');
      }
    }

    // Chỉ điền các trường giáo trình khi danh mục thực tế sau áp dụng là danh mục giáo trình
    // để khớp quy tắc F-28 (không bị useEffect xóa lại sau khi báo đã điền).
    const effectiveTextbook = isTextbookCategory(resolvedCategoryAfterApply, current.categories);
    if (effectiveTextbook) {
      setTextbookExpanded(true);
      if (draft.suggested.courseCode) {
        if (canWrite('courseCode', current.courseCode)) {
          setCourseCode(draft.suggested.courseCode.toUpperCase());
          appliedFields.push('courseCode');
          nextSuggestedMarkers.add('courseCode');
        } else {
          skippedFields.push('courseCode');
        }
      }
      if (draft.suggested.courseName) {
        if (canWrite('courseName', current.courseName)) {
          setCourseName(draft.suggested.courseName);
          appliedFields.push('courseName');
          nextSuggestedMarkers.add('courseName');
        } else {
          skippedFields.push('courseName');
        }
      }
      if (draft.suggested.author) {
        if (canWrite('author', current.author)) {
          setAuthor(draft.suggested.author);
          appliedFields.push('author');
          nextSuggestedMarkers.add('author');
        } else {
          skippedFields.push('author');
        }
      }
    }

    aiFormStateRef.current.aiSuggestedFields = nextSuggestedMarkers;
    setAiSuggestedFields(nextSuggestedMarkers);
    return { appliedFields, skippedFields };
  };

  const handleApplyAiPrice = (priceVnd: number) => {
    if (!Number.isFinite(priceVnd) || priceVnd <= 0) return;
    const current = aiFormStateRef.current;
    if (!current.aiSnapshot) {
      const snapshot = {
        title: current.title,
        categoryId: current.categoryId,
        courseCode: current.courseCode,
        courseName: current.courseName,
        author: current.author,
        condition: current.condition,
        description: current.description,
        priceInput: current.priceInput,
        isFree: current.isFree,
      };
      aiFormStateRef.current.aiSnapshot = snapshot;
      setAiSnapshot(snapshot);
    }
    clearFieldError('priceVnd');
    setIsFree(false);
    setPriceInput(String(Math.round(priceVnd)));
    const nextMarkers = new Set(current.aiSuggestedFields).add('priceVnd');
    aiFormStateRef.current.aiSuggestedFields = nextMarkers;
    setAiSuggestedFields(nextMarkers);
  };

  const handleUndoAiApply = () => {
    const snapshot = aiFormStateRef.current.aiSnapshot;
    if (!snapshot) return;
    setTitle(snapshot.title);
    setCategoryId(snapshot.categoryId);
    setCourseCode(snapshot.courseCode);
    setCourseName(snapshot.courseName);
    setAuthor(snapshot.author);
    setCondition(snapshot.condition);
    setDescription(snapshot.description);
    setPriceInput(snapshot.priceInput);
    setIsFree(snapshot.isFree);
    aiFormStateRef.current.aiSuggestedFields = new Set();
    aiFormStateRef.current.aiSnapshot = null;
    setAiSuggestedFields(new Set());
    setAiSnapshot(null);
  };

  const handleQuickCreateAndLinkInventory = async (draft: AiListingDraftResponse) => {
    if (formDisabled || quickCreatingInventory || images.length === 0) return;
    setQuickCreatingInventory(true);
    setFormBannerError('');
    try {
      const current = aiFormStateRef.current;
      const titleManuallyEdited =
        Boolean(current.title.trim()) && !current.aiSuggestedFields.has('title');
      const conditionManuallyEdited =
        Boolean(current.condition.trim()) && !current.aiSuggestedFields.has('condition');
      const itemName = (
        (titleManuallyEdited ? current.title.trim() : '') ||
        draft.suggested.itemName ||
        current.title.trim() ||
        draft.suggested.title ||
        'Đồ dùng sinh viên'
      )
        .trim()
        .slice(0, 255);
      const itemCondition = (
        (conditionManuallyEdited ? current.condition.trim() : '') ||
        draft.suggested.condition ||
        current.condition.trim() ||
        'Đồ dùng đã qua sử dụng, còn dùng tốt.'
      )
        .trim()
        .slice(0, 2000);

      const created = await createInventoryItem({
        ten: itemName,
        tinhTrang: itemCondition,
        hinhAnh: images.slice(0, 5),
      });
      clearFieldError('itemIds');
      setSelectedItemIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setInventoryRefreshKey((prev) => prev + 1);
    } catch (err) {
      if (isRestrictedError(err)) {
        if (!useSession.getState().restriction) {
          useSession.setState({ restriction: err.restriction, restrictionDismissed: false });
        }
        setFormBannerError('');
      } else {
        const parsed = extractApiError(
          err,
          'Không thể tạo nhanh đồ vật vào kho. Bạn có thể tạo thủ công tại Kho đồ.',
        );
        setFormBannerError(parsed.message);
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      }
    } finally {
      setQuickCreatingInventory(false);
    }
  };

  const validateAndBuildPayload = (targetAction: 'PUBLISH' | 'DRAFT' | 'KEEP') => {
    const errors: FieldErrors = {};
    const strict = targetAction === 'PUBLISH' || (mode === 'edit' && listingStatus !== 'NHAP');
    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const trimmedCondition = condition.trim();
    const trimmedLocationText = locationText.trim();

    if (!trimmedTitle) {
      errors.title = strict
        ? t('Vui lòng nhập tiêu đề tin đăng.')
        : t('Vui lòng nhập ít nhất tiêu đề để lưu bản nháp.');
    } else if (trimmedTitle.length > 255) {
      errors.title = t('Tiêu đề không được vượt quá 255 ký tự.');
    }

    let resolvedPrice = 0;
    if (isFree) {
      resolvedPrice = 0;
    } else if (priceInput.trim() === '') {
      if (strict) {
        errors.priceVnd = t('Vui lòng nhập giá bán (VNĐ) hoặc bật Tặng miễn phí (0đ).');
      } else {
        resolvedPrice = 0;
      }
    } else {
      const parsed = parsePriceInput(priceInput);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        errors.priceVnd = t('Giá bán phải là số nguyên hợp lệ (VNĐ).');
      } else if (parsed < 0) {
        errors.priceVnd = t('Giá bán không được nhỏ hơn 0đ.');
      } else {
        resolvedPrice = parsed;
      }
    }

    if (images.length > 5) {
      errors.images = t('Chỉ được đính kèm tối đa 5 ảnh thực tế.');
    }

    if (strict) {
      if (selectedItemIds.length === 0) {
        errors.itemIds = t('Vui lòng chọn ít nhất 1 đồ vật khả dụng từ Kho đồ cá nhân.');
      } else if (pickerMode === 'combo' && selectedItemIds.length < 2) {
        errors.itemIds = t('Tin combo cần chọn ít nhất 2 đồ vật. Hãy chọn thêm hoặc chuyển sang Tin đơn.');
      }

      if (!categoryId) {
        errors.categoryId = t('Vui lòng chọn danh mục phù hợp.');
      }

      if (!trimmedCondition) {
        errors.condition = t('Vui lòng nhập mô tả tình trạng đồ vật.');
      }

      if (!locationCode && !trimmedLocationText) {
        errors.location = t('Vui lòng chọn khu vực ĐHQG-HCM hoặc nhập điểm hẹn chi tiết.');
      }

      if (!trimmedDescription) {
        errors.description = t('Vui lòng nhập mô tả chi tiết cho tin đăng.');
      }

      if (images.length < 1) {
        errors.images = t('Vui lòng thêm ít nhất 1 ảnh thực tế để công khai tin.');
      }
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormBannerError(
        targetAction === 'PUBLISH'
          ? t('Vui lòng kiểm tra và hoàn thiện các trường còn thiếu trước khi công khai tin.')
          : targetAction === 'KEEP'
            ? t('Vui lòng kiểm tra và hoàn thiện các trường còn thiếu trước khi lưu thay đổi.')
            : t('Vui lòng kiểm tra lại thông tin chưa hợp lệ trước khi lưu nháp.'),
      );
      scrollToFirstError(errors);
      return null;
    }

    setFormBannerError('');
    return {
      title: trimmedTitle,
      description: trimmedDescription,
      condition: trimmedCondition || null,
      priceVnd: resolvedPrice,
      categoryId,
      locationCode: locationCode || null,
      locationText: trimmedLocationText || null,
      latitude: latitude ?? selectedZone?.latitude ?? null,
      longitude: longitude ?? selectedZone?.longitude ?? null,
      courseCode: courseCode.trim() ? courseCode.trim().toUpperCase() : null,
      courseName: courseName.trim() || null,
      author: author.trim() || null,
      images: [...images],
      itemIds: [...selectedItemIds],
    };
  };

  const handleSubmit = async (targetAction: 'PUBLISH' | 'DRAFT' | 'KEEP') => {
    if (formDisabled || imageUploading) return;
    const base = validateAndBuildPayload(targetAction);
    if (!base) return;

    setActiveSubmitAction(targetAction);
    try {
      if (mode === 'create' && onSubmitCreate) {
        await onSubmitCreate({
          ...base,
          action: targetAction === 'DRAFT' ? 'DRAFT' : 'PUBLISH',
        });
      } else if (mode === 'edit' && onSubmitEdit) {
        await onSubmitEdit({
          ...base,
          action: targetAction === 'PUBLISH' ? 'PUBLISH' : 'KEEP',
          version: listingVersion,
        });
      }
    } finally {
      setActiveSubmitAction(null);
    }
  };

  const reputationSummary = quota ? formatReputationSummary(quota.reputationScore) : null;

  const quotaWarningMessage = quota
    ? publishDisabledByQuota
      ? t('Bạn đã dùng hết hạn mức {0}/{1} tin đang mở/giữ chỗ. Bạn vẫn có thể chọn Lưu nháp (không tính vào hạn mức) hoặc rút bớt tin cũ để công khai tin mới.', quota.activeCount, quota.limit)
      : inactiveEditQuotaExhausted
        ? t('Bạn đã dùng hết hạn mức {0}/{1} tin đang mở/giữ chỗ. Bạn vẫn có thể lưu thay đổi cho tin này, nhưng cần rút bớt tin cũ trước khi công khai lại hoặc gia hạn.', quota.activeCount, quota.limit)
        : quotaExhausted
          ? t('Bạn đã đạt hạn mức {0}/{1} tin đang mở/giữ chỗ. Bạn vẫn có thể lưu thay đổi cho tin này.', quota.activeCount, quota.limit)
          : undefined
    : undefined;

  const quotaWarningTestID = publishDisabledByQuota
    ? 'quota-exhausted-banner'
    : inactiveEditQuotaExhausted
      ? 'quota-exhausted-note'
      : undefined;

  const hasAlertBanners = Boolean(
    (readOnly && readOnlyMessage) ||
      (mode === 'edit' && pendingRequestCount > 0 && !readOnly) ||
      conflictState ||
      submitError ||
      formBannerError,
  );

  const canPublishNow =
    !formDisabled && !imageUploading && !aiBusy && !quickCreatingInventory && !publishDisabledByQuota;
  const canSaveDraftOrKeep = !formDisabled && !imageUploading && !aiBusy && !quickCreatingInventory;

  /**
   * Lỗi #4: thứ tự bước trong "Mức độ hoàn thiện tin" phải khớp thứ tự các mục
   * trên form (Đồ vật → Thông tin → Ảnh → Giá & Vị trí).
   */
  const readinessSteps = [
    {
      key: 'items',
      label: t('Đồ vật'),
      done: pickerMode === 'combo' ? selectedItemIds.length >= 2 : selectedItemIds.length > 0,
    },
    {
      key: 'details',
      label: t('Thông tin'),
      done: Boolean(
        title.trim() && condition.trim() && description.trim() && categoryId.trim(),
      ),
    },
    { key: 'photos', label: t('Ảnh'), done: images.length > 0 },
    {
      key: 'pricing',
      label: t('Giá & Vị trí'),
      done: Boolean(
        (isFree || (Number.isFinite(parsedPricePreview) && parsedPricePreview > 0)) &&
          (locationCode || locationText.trim()),
      ),
    },
  ];
  const readyCount = readinessSteps.filter((s) => s.done).length;
  const readyPercent = Math.round((readyCount / readinessSteps.length) * 100);

  const conditionPresets = [t('Mới 99%'), t('Mới 95%'), t('Mới 90%'), t('Dùng tốt')];
  const pricePresets = [
    { label: '30k', value: '30000' },
    { label: '50k', value: '50000' },
    { label: '100k', value: '100000' },
    { label: '200k', value: '200000' },
    { label: '500k', value: '500000' },
  ];

  return (
    <View style={styles.shell} ref={shellRef} onLayout={measureWindowTopOffset}>
    <KeyboardAvoidingView
      style={styles.shell}
      /* Lỗi #2: Android từng nhận `behavior=undefined` nên không né bàn phím, khiến
         bàn phím che thanh nút và cắt đáy ô "Điểm hẹn chi tiết". Máy chạy
         edge-to-edge nên `adjustResize` không co cửa sổ nữa — phải né thủ công
         (`height` theo khuyến nghị RN), với offset đo được thay vì 0. */
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : windowTopOffset}
    >
      <ScrollView
        ref={scrollViewRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        /* Lỗi #22: vuốt xuống ở đỉnh form để làm mới hạn mức + danh mục/khu vực
           + kho đồ. Không remount form nên dữ liệu đang nhập được giữ nguyên. */
        refreshControl={
          onRefreshData ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefreshData}
              colors={[semantic.color.accent]}
              tintColor={semantic.color.accent}
              progressBackgroundColor={semantic.color.bgSubtle}
            />
          ) : undefined
        }
        onScroll={(event) => {
          scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
        }}
        /* Khung cuộn co lại khi bàn phím mở; đo lại ngay tại lúc layout đổi để
           không phụ thuộc thứ tự sự kiện bàn phím. Chỉ cần có field đang focus —
           đọc `keyboardVisible` ở đây sẽ ra giá trị cũ ở nhịp co lại đầu tiên. */
        onLayout={() => {
          if (focusedFieldRef.current || TextInput.State.currentlyFocusedInput()) {
            scheduleRealign();
          }
        }}
      >
        {headerSlot ? <View style={styles.headerSlotWrap}>{headerSlot}</View> : null}

        {hasAlertBanners ? (
          <View style={styles.alertsStack}>
            {readOnly && readOnlyMessage ? (
              <InlineBanner
                tone="warning"
                icon="lock"
                testID="listing-readonly-banner"
                title={t('Chế độ chỉ xem')}
                message={readOnlyMessage}
              />
            ) : null}

            {mode === 'edit' && pendingRequestCount > 0 && !readOnly ? (
              <InlineBanner
                tone="neutral"
                testID="pending-requests-notice"
                title={t('Đang có {0} yêu cầu mua chờ xử lý', pendingRequestCount)}
                message={t('Tin đang có {0} yêu cầu mua chờ xử lý. Nội dung cập nhật sẽ được hiển thị cho người mua.', pendingRequestCount)}
              />
            ) : null}

            {conflictState?.type === 'VERSION_CONFLICT' ? (
              <InlineBanner
                tone="danger"
                testID="version-conflict-banner"
                title={t('Dữ liệu tin đã thay đổi')}
                message={conflictState.message}
                actionLabel={onReloadConflict ? t('Tải lại tin mới nhất') : undefined}
                actionTestID="reload-conflict-button"
                onActionPress={onReloadConflict}
              />
            ) : null}

            {conflictState?.type === 'QUOTA_EXCEEDED' ? (
              <InlineBanner
                tone="warning"
                testID="quota-conflict-banner"
                title={t('Đã vượt hạn mức đăng tin')}
                message={conflictState.message}
                actionLabel={mode === 'create' ? t('Lưu nháp thay thế') : t('Giữ ở bản nháp')}
                actionTestID="fallback-save-draft-button"
                onActionPress={() => {
                  if (!submitting) {
                    void handleSubmit(mode === 'create' ? 'DRAFT' : 'KEEP');
                  }
                }}
              />
            ) : null}

            {submitError ? <InlineBanner tone="danger" message={submitError} /> : null}
            {formBannerError ? <InlineBanner tone="danger" message={formBannerError} /> : null}
          </View>
        ) : null}

        {/* Section 1: Quota Strip (Lucian #299 QuotaMeter) */}
        {quota ? (
          <>
            <View style={styles.quotaSection} testID="listing-quota-card">
              <QuotaMeter
                activeCount={quota.activeCount}
                limit={quota.limit}
                reputationScore={quota.reputationScore}
                highTierThreshold={quota.highTierThreshold}
                standardLimit={quota.standardLimit}
                highTierLimit={quota.highTierLimit}
                label={t('Hạn mức tin đang mở')}
                warningMessage={quotaWarningMessage}
                warningTestID={quotaWarningTestID}
                showUnlockCue={false}
                style={styles.quotaMeterFlush}
              />
              <View style={styles.quotaMetaRow}>
                <Text style={styles.quotaActiveCount} testID="quota-active-count">
                  {t('Đang mở/giữ chỗ:')} {quota.activeCount} / {quota.limit} tin
                </Text>
                {reputationSummary ? (
                  <Text style={styles.quotaReputationText} testID="quota-reputation-badge">
                    {reputationSummary.scoreText} · {reputationSummary.tierLabel}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.quotaRuleCaption}>
                {t('Dưới')} {quota.highTierThreshold} {t('điểm: tối đa')} {quota.standardLimit} {t('tin · Từ')}{' '}
                {quota.highTierThreshold} {t('điểm: tối đa')} {quota.highTierLimit} {t('tin đang mở.')}
              </Text>
            </View>
            <HairlineDivider />
          </>
        ) : null}

        {/* Readiness Checklist Strip */}
        {!readOnly ? (
          <>
            <View style={styles.readinessStrip} testID="form-readiness-strip">
              <View style={styles.readinessHeader}>
                <Text style={styles.readinessTitle}>{t('Mức độ hoàn thiện tin')}</Text>
                <Text
                  style={[
                    styles.readinessCount,
                    readyCount === readinessSteps.length && styles.readinessCountDone,
                  ]}
                >
                  {readyCount === readinessSteps.length
                    ? t('Sẵn sàng công khai')
                    : t('{0}/{1} mục', readyCount, readinessSteps.length)}
                </Text>
              </View>
              <View style={styles.readinessTrack}>
                <View
                  style={[
                    styles.readinessFill,
                    { width: `${readyPercent}%` },
                    readyCount === readinessSteps.length && styles.readinessFillDone,
                  ]}
                />
              </View>
              <View style={styles.readinessRow}>
                {readinessSteps.map((step) => (
                  <View
                    key={step.key}
                    style={[styles.readinessPill, step.done && styles.readinessPillDone]}
                  >
                    <Icon
                      name={step.done ? 'check-circle' : 'circle'}
                      size={12}
                      color={step.done ? semantic.color.freeFg : semantic.color.textSecondary}
                    />
                    <Text
                      style={[
                        styles.readinessPillText,
                        step.done && styles.readinessPillTextDone,
                      ]}
                      numberOfLines={1}
                    >
                      {step.label}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
            <HairlineDivider />

            {/* AI Photo-to-Listing Studio Assistant */}
            <View style={styles.aiSection}>
              <AiPhotoAssistantCard
                contextMode="LISTING"
                images={images}
                disabled={formDisabled || imageUploading}
                onAddUploadedImages={handleAddAiUploadedImages}
                onReplaceImageAt={handleReplaceAiImageAt}
                onApplyDraft={handleApplyAiDraft}
                onApplySuggestedPrice={handleApplyAiPrice}
                onUndoAiApply={handleUndoAiApply}
                canUndo={Boolean(aiSnapshot)}
                onBusyChange={setAiBusy}
                needsInventoryLink={mode === 'create' && selectedItemIds.length === 0 && images.length > 0}
                quickCreatingInventory={quickCreatingInventory}
                onQuickCreateAndLinkInventory={handleQuickCreateAndLinkInventory}
              />
            </View>
            <HairlineDivider />
          </>
        ) : null}

        {/* Section 2: Inventory Items (chọn món trước, ảnh sau — lỗi #10) */}
        <View style={styles.section} onLayout={recordSectionOffset('items')}>
          <InventoryPickerSection
            selectedItemIds={selectedItemIds}
            onChangeSelectedItemIds={(ids) => {
              clearFieldError('itemIds');
              setSelectedItemIds(ids);
            }}
            mode={pickerMode}
            onChangeMode={(nextMode) => {
              clearFieldError('itemIds');
              setPickerMode(nextMode);
            }}
            disabled={formDisabled}
            error={fieldErrors.itemIds}
            preselectedItemId={preselectedItemId}
            currentListingItemIds={mode === 'edit' ? initialValues?.itemIds : undefined}
            currentListingCountsTowardLinked={
              mode === 'edit'
                ? !listingStatus || COUNTED_LINKED_LISTING_STATUSES.has(listingStatus)
                : undefined
            }
            onNavigateToInventoryCreate={onNavigateToInventoryCreate}
            onSelectedItemsChange={handleSelectedInventoryItemsChange}
            refreshKey={inventoryRefreshKey}
          />
        </View>

        <HairlineDivider />

        {/* Section 4: Core Details */}
        <View style={styles.section} onLayout={recordSectionOffset('details')}>
          <SectionHeading title={t('Thông tin chi tiết')} />

          <View onLayout={recordFieldOffset('title')}>
            <FormField
              label={t('Tiêu đề')}
              required
              onFocus={handleFieldFocus}
              testID="listing-title-input"
              placeholder={t('VD: Giáo trình Nhập môn CNPM SE100 hoặc Combo bàn + đèn học')}
              value={title}
              onChangeText={(value) => {
                clearFieldError('title');
                clearAiFieldMarker('title');
                setTitle(value);
              }}
              maxLength={255}
              showCounter
              editable={!formDisabled}
              helperText={t('Tiêu đề ngắn gọn, nêu rõ tên món đồ hoặc combo (tối đa 255 ký tự).')}
              error={fieldErrors.title}
            />
          </View>

          <View style={styles.subGroup} onLayout={recordFieldOffset('condition')}>
            <FormField
              label={t('Tình trạng')}
              required
              onFocus={handleFieldFocus}
              testID="listing-condition-input"
              placeholder={t('VD: Mới 95%, không ghi chú, còn đủ phụ kiện')}
              value={condition}
              onChangeText={(value) => {
                clearFieldError('condition');
                clearAiFieldMarker('condition');
                setCondition(value);
              }}
              editable={!formDisabled}
              error={fieldErrors.condition}
            />
            {!formDisabled ? (
              <View style={styles.presetRow} testID="condition-presets-row">
                {conditionPresets.map((preset) => {
                  const active = condition.trim() === preset;
                  return (
                    <Pressable
                      key={preset}
                      testID={`condition-preset-${preset}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        clearFieldError('condition');
                        clearAiFieldMarker('condition');
                        setCondition(preset);
                      }}
                      style={({ pressed }) => [
                        styles.presetChip,
                        active && styles.presetChipActive,
                        pressed && styles.pressedState,
                      ]}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          active && styles.presetChipTextActive,
                        ]}
                      >
                        {preset}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>

          {/* Price & Free Giveaway */}
          <View style={styles.subGroup} onLayout={recordFieldParentOffset('priceVnd')}>
            <SwitchRow
              testID="listing-free-toggle"
              label={t('Tặng miễn phí (0đ)')}
              description={t('Chia sẻ miễn phí cho sinh viên trong khu vực')}
              value={isFree}
              onValueChange={handleToggleFree}
              disabled={formDisabled}
            />

            <View onLayout={recordFieldOffset('priceVnd')}>
              <FormField
                label={t('Giá bán')}
                required={!isFree}
                suffix={t('đ')}
                onFocus={handleFieldFocus}
                testID="listing-price-input"
                accessibilityLabel={t('Giá bán')}
                placeholder={isFree ? '0' : t('VD: 120000')}
                keyboardType="numeric"
                value={isFree ? '0' : priceInput}
                onChangeText={(value) => {
                  clearFieldError('priceVnd');
                  clearAiFieldMarker('priceVnd');
                  // Chỉ nhận ký tự số, tránh gõ chữ lọt vào ô (lỗi #16).
                  // F-09: bỏ số 0 vô nghĩa ở đầu để `00`, `007` vẫn đọc ra đúng giá trị.
                  const digitsOnly = value
                    .replace(/[^\d]/g, '')
                    .replace(/^0+(?=\d)/, '');
                  setPriceInput(digitsOnly);
                  /* F-09: `0` (kể cả `00`) là tặng miễn phí; gõ giá trị khác 0 hoặc
                     xoá hết thì tự bỏ chế độ tặng để còn sửa tiếp được. */
                  setIsFree(digitsOnly === '0');
                }}
                editable={!formDisabled}
                helperText={
                  !isFree && Number.isFinite(parsedPricePreview) && parsedPricePreview > 0
                    ? t('Hiển thị: {0}', formatVnd(parsedPricePreview))
                    : undefined
                }
                error={fieldErrors.priceVnd}
              />
            </View>

            {!isFree && !formDisabled ? (
              <View style={styles.presetRow} testID="price-presets-row">
                {pricePresets.map((preset) => {
                  const active = priceInput.replace(/[^\d]/g, '') === preset.value;
                  return (
                    <Pressable
                      key={preset.value}
                      testID={`price-preset-${preset.value}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        clearFieldError('priceVnd');
                        clearAiFieldMarker('priceVnd');
                        setPriceInput(preset.value);
                      }}
                      style={({ pressed }) => [
                        styles.presetChip,
                        active && styles.presetChipActive,
                        pressed && styles.pressedState,
                      ]}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          active && styles.presetChipTextActive,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {isFree ? (
              <InlineBanner
                tone="success"
                icon="gift"
                testID="free-price-banner"
                message={
                  selectedItemIds.length >= 2 || pickerMode === 'combo'
                    ? t('Combo cho tặng miễn phí (0đ) · Người nhận không cần đề nghị giá.')
                    : t('Cho tặng miễn phí (0đ) · Người nhận không cần đề nghị giá.')
                }
              />
            ) : null}
          </View>

          {/* Category Selector */}
          <View
            style={styles.subGroup}
            testID="listing-category-picker"
            onLayout={recordFieldOffset('categoryId')}
          >
            <View style={styles.fieldHeaderRow}>
              <View style={styles.fieldLabelWrap}>
                <Text style={styles.fieldLabel}>{t('Danh mục')}</Text>
                <Text style={styles.requiredMark}>*</Text>
              </View>
              {selectedCategoryPath ? (
                <Text style={styles.selectedPathText} testID="selected-category-path">
                  {selectedCategoryPath}
                </Text>
              ) : null}
            </View>

            {loadingReferences && effectiveTree.length === 0 ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator color={semantic.color.accent} size="small" />
                <Text style={styles.caption}>{t('Đang tải danh mục...')}</Text>
              </View>
            ) : (
              <View style={styles.categoryTreeWrap}>
                {effectiveTree.map((parent) => {
                  const parentSelected = categoryId === parent.id;
                  return (
                    <View key={parent.id} style={styles.categoryGroup}>
                      <Pressable
                        testID={`category-chip-${parent.id}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: parentSelected, disabled: formDisabled }}
                        disabled={formDisabled}
                        onPress={() => {
                          clearFieldError('categoryId');
                          clearAiFieldMarker('categoryId');
                          setCategoryId(parent.id);
                        }}
                        style={({ pressed }) => [
                          styles.chip,
                          parentSelected && styles.chipSelected,
                          formDisabled && styles.disabledState,
                          pressed && !formDisabled && styles.pressedState,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            parentSelected && styles.chipTextSelected,
                          ]}
                        >
                          {systemText(parent.name)}
                        </Text>
                      </Pressable>

                      {parent.children.length > 0 ? (
                        <View style={styles.childCategoryRow}>
                          {parent.children.map((child) => {
                            const childSelected = categoryId === child.id;
                            return (
                              <Pressable
                                key={child.id}
                                testID={`category-chip-${child.id}`}
                                accessibilityRole="button"
                                accessibilityState={{
                                  selected: childSelected,
                                  disabled: formDisabled,
                                }}
                                disabled={formDisabled}
                                onPress={() => {
                                  clearFieldError('categoryId');
                                  clearAiFieldMarker('categoryId');
                                  setCategoryId(child.id);
                                }}
                                style={({ pressed }) => [
                                  styles.childChip,
                                  childSelected && styles.chipSelected,
                                  formDisabled && styles.disabledState,
                                  pressed && !formDisabled && styles.pressedState,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.childChipText,
                                    childSelected && styles.chipTextSelected,
                                  ]}
                                >
                                  {systemText(child.name)}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}

            {fieldErrors.categoryId ? (
              <Text style={styles.inlineError}>{fieldErrors.categoryId}</Text>
            ) : null}
          </View>

          {/* Textbook Metadata — chỉ là link phụ khi danh mục không phải giáo trình (lỗi #19) */}
          {isTextbookSelected || hasInitialTextbookData || textbookExpanded ? (
          <View
            style={[
              styles.textbookPanel,
              isTextbookSelected && styles.textbookPanelAccent,
            ]}
            testID="textbook-fields-section"
          >
            <Pressable
              testID="toggle-textbook-section"
              accessibilityRole="button"
              accessibilityState={{ expanded: textbookExpanded }}
              onPress={() => setTextbookExpanded((prev) => !prev)}
              style={styles.textbookHeader}
            >
              <View style={styles.textbookHeaderLeft}>
                <Icon
                  name="book-open"
                  size={16}
                  color={isTextbookSelected ? semantic.color.accent : semantic.color.textSecondary}
                />
                <Text style={styles.textbookTitle}>{t('Thông tin giáo trình')}</Text>
                {isTextbookSelected ? (
                  <StatusIndicator
                    testID="textbook-recommended-badge"
                    label={t('Khuyên nhập')}
                    tone="accent"
                    variant="soft"
                  />
                ) : null}
              </View>

              <View style={styles.textbookToggleRight}>
                <Text style={styles.toggleLabel}>
                  {textbookExpanded ? t('Thu gọn') : t('Mở rộng')}
                </Text>
                <Icon
                  name={textbookExpanded ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={semantic.color.textSecondary}
                />
              </View>
            </Pressable>

            {textbookExpanded ? (
              <View style={styles.textbookFields}>
                <Text style={styles.caption}>
                  {t('Giúp sinh viên cùng trường tìm nhanh giáo trình theo mã môn học.')}
                </Text>
                <FormField
                  label={t('Mã môn học')}
                  onFocus={handleFieldFocus}
                  testID="listing-course-code-input"
                  placeholder={t('VD: SE100, IT001, MA006')}
                  autoCapitalize="characters"
                  value={courseCode}
                  onChangeText={(value) => {
                    clearAiFieldMarker('courseCode');
                    setCourseCode(value);
                  }}
                  editable={!formDisabled}
                />
                <FormField
                  label={t('Tên môn học')}
                  onFocus={handleFieldFocus}
                  testID="listing-course-name-input"
                  placeholder={t('VD: Phương pháp phát triển phần mềm hướng đối tượng')}
                  value={courseName}
                  onChangeText={(value) => {
                    clearAiFieldMarker('courseName');
                    setCourseName(value);
                  }}
                  editable={!formDisabled}
                />
                <FormField
                  label={t('Tác giả')}
                  onFocus={handleFieldFocus}
                  testID="listing-author-input"
                  placeholder={t('VD: Nguyễn Văn A, Ian Sommerville')}
                  value={author}
                  onChangeText={(value) => {
                    clearAiFieldMarker('author');
                    setAuthor(value);
                  }}
                  editable={!formDisabled}
                />
              </View>
            ) : null}
          </View>
          ) : (
            <Pressable
              testID="add-textbook-link"
              accessibilityRole="button"
              accessibilityState={{ disabled: formDisabled }}
              disabled={formDisabled}
              onPress={() => setTextbookExpanded(true)}
              style={[styles.textbookLink, formDisabled && styles.disabledState]}
            >
              <Icon name="book-open" size={16} color={semantic.color.textSecondary} />
              <Text style={styles.textbookLinkText}>{t('Thêm thông tin giáo trình (không bắt buộc)')}</Text>
            </Pressable>
          )}

          {/* Description */}
          <View onLayout={recordFieldOffset('description')}>
            <FormField
              label={t('Mô tả chi tiết')}
              required
              multiline
              numberOfLines={4}
              onFocus={handleFieldFocus}
              testID="listing-description-input"
              accessibilityLabel={t('Mô tả chi tiết')}
              placeholder={t('Mô tả rõ tình trạng, phụ kiện kèm theo, thời gian thuận tiện bàn giao...')}
              value={description}
              onChangeText={(value) => {
                clearFieldError('description');
                clearAiFieldMarker('description');
                setDescription(value);
              }}
              editable={!formDisabled}
              error={fieldErrors.description}
            />
          </View>
        </View>

        <HairlineDivider />

        {/* Section 5: Real Photos (sau khi đã chọn đồ vật & thông tin — lỗi #10) */}
        <View style={styles.section} onLayout={recordSectionOffset('images')}>
          <ListingImageManager
            images={images}
            onChange={(nextImages) => {
              imagesManuallyEditedRef.current = true;
              clearFieldError('images');
              setImages(nextImages);
            }}
            disabled={formDisabled}
            error={fieldErrors.images}
            onUploadingChange={setImageUploading}
            inventoryDefaultImages={inventoryAutoImages}
            usingInventoryDefaults={
              inventoryAutoImages.length > 0 &&
              images.length > 0 &&
              images.join('|') === inventoryAutoImages.join('|')
            }
            onRestoreInventoryImages={() => {
              imagesManuallyEditedRef.current = false;
              clearFieldError('images');
              setImages(inventoryAutoImages);
            }}
          />
        </View>

        <HairlineDivider />

        {/* Section 6: Meeting Location */}
        <View
          style={styles.section}
          testID="listing-location-picker"
          onLayout={recordSectionOffset('location')}
        >
          <SectionHeading
            title={t('Khu vực giao nhận')}
            subtitle={t('Chọn khu vực, dùng vị trí hiện tại hoặc ghim trực tiếp trên Google Maps.')}
          />

          <View style={styles.geoActionRow}>
            <Pressable
              testID="listing-form-use-current-location"
              accessibilityRole="button"
              accessibilityLabel={t('Lấy vị trí hiện tại trên bản đồ')}
              disabled={formDisabled || locatingLocation}
              onPress={() => void handleUseCurrentLocation()}
              style={({ pressed }) => [
                styles.geoActionBtn,
                (formDisabled || locatingLocation) && styles.disabledState,
                pressed && !formDisabled && styles.pressedState,
              ]}
            >
              {locatingLocation ? (
                <ActivityIndicator size="small" color={semantic.color.accent} />
              ) : (
                <Icon name="crosshair" size={15} color={semantic.color.accent} />
              )}
              <Text style={styles.geoActionText}>
                {locatingLocation ? t('Đang lấy vị trí…') : t('Lấy vị trí hiện tại (GPS)')}
              </Text>
            </Pressable>
          </View>

          {locationGeoError ? (
            <InlineBanner tone="danger" message={locationGeoError} />
          ) : null}

          <GoogleMapCard
            mode="picker"
            testID="listing-form-google-map"
            zones={locations}
            selectedZoneCode={locationCode || null}
            latitude={latitude ?? selectedZone?.latitude}
            longitude={longitude ?? selectedZone?.longitude}
            currentLocation={
              latitude !== null && longitude !== null ? { latitude, longitude } : null
            }
            markerLabel={locationText.trim() || systemText(selectedZone?.name) || t('Điểm giao nhận')}
            locating={locatingLocation}
            onPressCurrentLocation={() => void handleUseCurrentLocation()}
            onSelectZone={handleSelectZone}
            onSelectCoordinates={(coords) => void handlePickMapCoordinates(coords)}
            height={176}
          />

          {loadingReferences && groupedLocations.length === 0 ? (
            <View style={styles.inlineLoading}>
              <ActivityIndicator color={semantic.color.accent} size="small" />
              <Text style={styles.caption}>{t('Đang tải khu vực...')}</Text>
            </View>
          ) : (
            <View style={styles.zoneGroupsWrap}>
              {groupedLocations.map((group) => (
                <View key={group.group} style={styles.zoneGroup}>
                  <Text style={styles.zoneGroupTitle}>{group.label}</Text>
                  <View style={styles.zoneChipsRow}>
                    {group.items.map((zone) => {
                      const selected = locationCode === zone.code;
                      return (
                        <Pressable
                          key={zone.code}
                          testID={`location-chip-${zone.code}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected, disabled: formDisabled }}
                          disabled={formDisabled}
                          onPress={() => handleSelectZone(zone)}
                          style={({ pressed }) => [
                            styles.chip,
                            selected && styles.chipSelected,
                            formDisabled && styles.disabledState,
                            pressed && !formDisabled && styles.pressedState,
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              selected && styles.chipTextSelected,
                            ]}
                          >
                            {systemText(zone.name)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          )}

          {selectedZone ? (
            <View style={styles.selectedZoneRow}>
              <Icon name="map-pin" size={14} color={semantic.color.accent} />
              <Text style={styles.selectedZoneText} testID="selected-zone-summary">
                {t('Khu vực đã chọn:')} {systemText(selectedZone.name)}
              </Text>
            </View>
          ) : null}

          <FormField
            label={t('Điểm hẹn chi tiết')}
            testID="listing-location-text-input"
            placeholder={t('VD: Sảnh tòa A1 KTX Khu A, Cổng chính UIT...')}
            value={locationText}
            onChangeText={(value) => {
              clearFieldError('location');
              setLocationText(value);
            }}
            editable={!formDisabled}
            error={fieldErrors.location}
            onFocus={handleFieldFocus}
          />
        </View>
      </ScrollView>

      {/* Sticky Bottom Action Bar */}
      <View style={[styles.stickyBar, { paddingBottom: bottomPad }]}>
        {mode === 'create' ? (
          <>
            <Pressable
              testID="submit-draft-listing"
              accessibilityRole="button"
              accessibilityLabel={t('Lưu nháp')}
              accessibilityState={{
                disabled: !canSaveDraftOrKeep,
                busy: submitting && activeSubmitAction === 'DRAFT',
              }}
              disabled={!canSaveDraftOrKeep}
              onPress={() => void handleSubmit('DRAFT')}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.stickySecondary,
                !canSaveDraftOrKeep && styles.disabledState,
                pressed && canSaveDraftOrKeep && styles.pressedState,
              ]}
            >
              {submitting && activeSubmitAction === 'DRAFT' ? (
                <ActivityIndicator color={semantic.color.textPrimary} size="small" />
              ) : null}
              <Text style={styles.secondaryBtnText}>{t('Lưu nháp')}</Text>
            </Pressable>

            <Pressable
              testID="submit-publish-listing"
              accessibilityRole="button"
              accessibilityLabel={t('Công khai tin')}
              accessibilityState={{
                disabled: !canPublishNow,
                busy: submitting && activeSubmitAction !== 'DRAFT',
              }}
              disabled={!canPublishNow}
              onPress={() => void handleSubmit('PUBLISH')}
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.stickyPrimary,
                !canPublishNow && styles.disabledState,
                pressed && canPublishNow && styles.primaryBtnPressed,
              ]}
            >
              {submitting && activeSubmitAction !== 'DRAFT' ? (
                <ActivityIndicator color={component.button.primaryFg} size="small" />
              ) : null}
              <Text style={styles.primaryBtnText}>{t('Công khai tin')}</Text>
            </Pressable>
          </>
        ) : listingStatus === 'NHAP' ? (
          <>
            <Pressable
              testID="submit-save-listing"
              accessibilityRole="button"
              accessibilityLabel={t('Lưu thay đổi')}
              accessibilityState={{
                disabled: !canSaveDraftOrKeep,
                busy: submitting && activeSubmitAction === 'KEEP',
              }}
              disabled={!canSaveDraftOrKeep}
              onPress={() => void handleSubmit('KEEP')}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.stickySecondary,
                !canSaveDraftOrKeep && styles.disabledState,
                pressed && canSaveDraftOrKeep && styles.pressedState,
              ]}
            >
              {submitting && activeSubmitAction === 'KEEP' ? (
                <ActivityIndicator color={semantic.color.textPrimary} size="small" />
              ) : null}
              <Text style={styles.secondaryBtnText}>{t('Lưu thay đổi')}</Text>
            </Pressable>

            <Pressable
              testID="submit-publish-draft-listing"
              accessibilityRole="button"
              accessibilityLabel={t('Công khai tin ngay')}
              accessibilityState={{
                disabled: !canPublishNow,
                busy: submitting && activeSubmitAction !== 'KEEP',
              }}
              disabled={!canPublishNow}
              onPress={() => void handleSubmit('PUBLISH')}
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.stickyPrimary,
                !canPublishNow && styles.disabledState,
                pressed && canPublishNow && styles.primaryBtnPressed,
              ]}
            >
              {submitting && activeSubmitAction !== 'KEEP' ? (
                <ActivityIndicator color={component.button.primaryFg} size="small" />
              ) : null}
              <Text style={styles.primaryBtnText}>{t('Công khai tin ngay')}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              testID="cancel-listing-form"
              accessibilityRole="button"
              accessibilityLabel={t('Hủy')}
              accessibilityState={{ disabled: submitting }}
              disabled={submitting}
              onPress={onCancel}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.stickyCancel,
                submitting && styles.disabledState,
                pressed && !submitting && styles.pressedState,
              ]}
            >
              <Text style={styles.secondaryBtnText}>{t('Hủy')}</Text>
            </Pressable>

            <Pressable
              testID="submit-save-listing"
              accessibilityRole="button"
              accessibilityLabel={t('Lưu thay đổi')}
              accessibilityState={{ disabled: !canSaveDraftOrKeep, busy: submitting }}
              disabled={!canSaveDraftOrKeep}
              onPress={() => void handleSubmit('KEEP')}
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.stickyPrimary,
                !canSaveDraftOrKeep && styles.disabledState,
                pressed && canSaveDraftOrKeep && styles.primaryBtnPressed,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color={component.button.primaryFg} size="small" />
              ) : null}
              <Text style={styles.primaryBtnText}>{t('Lưu thay đổi')}</Text>
            </Pressable>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
  },
  scroll: {
    flex: 1,
    backgroundColor: semantic.color.bgSurface,
  },
  scrollContent: {
    paddingBottom: primitive.space[8],
  },
  headerSlotWrap: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
  },
  alertsStack: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    gap: primitive.space[2.5],
  },
  quotaSection: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[4],
    gap: primitive.space[1.5],
  },
  quotaMeterFlush: {
    paddingVertical: 0,
  },
  quotaMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[2],
    marginTop: primitive.space[1],
  },
  quotaActiveCount: {
    ...semantic.type.micro,
    fontVariant: ['tabular-nums'],
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  quotaReputationText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  quotaRuleCaption: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  readinessStrip: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[3],
    backgroundColor: semantic.color.bgWarmTint,
    gap: primitive.space[2],
  },
  readinessHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  readinessTitle: {
    ...semantic.type.micro,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  readinessCount: {
    ...semantic.type.micro,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  readinessCountDone: {
    color: semantic.color.freeFg,
  },
  readinessTrack: {
    height: 4,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.borderHairline,
    overflow: 'hidden',
  },
  readinessFill: {
    height: '100%',
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accent,
  },
  readinessFillDone: {
    backgroundColor: semantic.color.freeFg,
  },
  readinessRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  readinessPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: primitive.space[2],
    paddingVertical: 4,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  readinessPillDone: {
    backgroundColor: semantic.color.freeBg,
    borderColor: semantic.color.freeBg,
  },
  readinessPillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textSecondary,
  },
  readinessPillTextDone: {
    color: semantic.color.freeFg,
    fontWeight: primitive.fontWeight.semibold,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[1.5],
  },
  presetChip: {
    /* Lỗi #8: chip phải đủ cao để bấm trúng (trước đây chỉ ~26dp). */
    minHeight: component.chip.height,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSubtle,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  presetChipActive: {
    backgroundColor: semantic.color.accentSoft,
    borderColor: semantic.color.accent,
  },
  presetChipText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  presetChipTextActive: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  section: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[5],
    gap: primitive.space[4],
  },
  aiSection: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[4],
    backgroundColor: semantic.color.bgSurface,
  },
  subGroup: {
    gap: primitive.space[2.5],
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  fieldLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
  },
  fieldLabel: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
  },
  requiredMark: {
    ...semantic.type.label,
    color: semantic.color.accent,
  },
  selectedPathText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  caption: {
    ...semantic.type.caption,
  },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingVertical: primitive.space[2],
  },
  categoryTreeWrap: {
    gap: primitive.space[2.5],
  },
  categoryGroup: {
    gap: primitive.space[2],
  },
  childCategoryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
    paddingLeft: primitive.space[3],
  },
  chip: {
    alignSelf: 'flex-start',
    minHeight: component.chip.height,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1.5],
    borderRadius: component.chip.radius,
    borderWidth: 1,
    borderColor: component.chip.border,
    backgroundColor: semantic.color.bgSubtle,
    justifyContent: 'center',
  },
  childChip: {
    minHeight: component.chip.height,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1.5],
    borderRadius: component.chip.radius,
    borderWidth: 1,
    borderColor: component.chip.border,
    backgroundColor: semantic.color.bgSurface,
    justifyContent: 'center',
  },
  chipSelected: {
    backgroundColor: component.chip.activeBg,
    borderColor: component.chip.activeBorder,
  },
  chipText: {
    ...semantic.type.label,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textPrimary,
  },
  childChipText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
  },
  chipTextSelected: {
    color: component.chip.activeFg,
    fontWeight: primitive.fontWeight.semibold,
  },
  textbookPanel: {
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.bgSubtle,
    padding: primitive.space[4],
    gap: primitive.space[3],
  },
  textbookPanelAccent: {
    backgroundColor: semantic.color.accentSoft,
  },
  textbookHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  textbookHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: primitive.space[2],
    flex: 1,
  },
  textbookTitle: {
    ...semantic.type.label,
    color: semantic.color.textPrimary,
  },
  textbookToggleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
  },
  toggleLabel: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  textbookFields: {
    gap: primitive.space[3],
  },
  textbookLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    minHeight: 44,
    paddingHorizontal: primitive.space[1],
  },
  textbookLinkText: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
  },
  zoneGroupsWrap: {
    gap: primitive.space[3],
  },
  zoneGroup: {
    gap: primitive.space[2],
  },
  zoneGroupTitle: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  zoneChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  selectedZoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  geoActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  geoActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    minHeight: component.button.minHeightSm,
    paddingHorizontal: primitive.space[3],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  geoActionText: {
    ...semantic.type.label,
    color: semantic.color.accent,
  },
  selectedZoneText: {
    ...semantic.type.label,
    color: semantic.color.accent,
  },
  inlineError: {
    ...semantic.type.micro,
    color: semantic.color.danger,
  },
  stickyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2.5],
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    borderTopWidth: 1,
    borderTopColor: semantic.color.borderHairline,
  },
  stickySecondary: {
    flex: 1,
  },
  stickyCancel: {
    minWidth: 96,
  },
  stickyPrimary: {
    flex: 1.4,
  },
  primaryBtn: {
    minHeight: component.button.minHeight,
    paddingHorizontal: component.button.paddingX,
    borderRadius: component.button.radius,
    backgroundColor: component.button.primaryBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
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
    minHeight: component.button.minHeight,
    paddingHorizontal: component.button.paddingX,
    borderRadius: component.button.radius,
    backgroundColor: semantic.color.bgTrack,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2],
  },
  secondaryBtnText: {
    fontSize: primitive.fontSize.base,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textPrimary,
  },
  disabledState: {
    opacity: primitive.opacity.disabled,
  },
  pressedState: {
    opacity: primitive.opacity.pressed,
  },
});
