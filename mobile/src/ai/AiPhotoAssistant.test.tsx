import React from 'react';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as apiClient from '../api/client';
import { ApiError, RestrictedAccountError } from '../api/client';
import { useSession } from '../auth/session';
import * as inventoryApi from '../inventory/api';
import * as imagePicker from '../media/imagePicker';
import * as sellerApi from '../listings/sellerApi';
import { useSellerListings } from '../listings/sellerStore';
import type {
  CategoryTreeNode,
  ListingCategory,
  ListingDetail,
  ListingQuota,
  LocationZone,
} from '../listings/types';
import * as aiApi from './api';
import { extractAnalyzableMediaUrls, isAnalyzableMediaUrl } from './api';
import { normalizeAiListingDraft, type AiListingDraftResponse } from './types';
import AiPhotoAssistantCard from '../components/AiPhotoAssistantCard';
import ListingImageManager from '../components/ListingImageManager';
import CreateListingScreen from '../screens/CreateListingScreen';
import EditListingScreen from '../screens/EditListingScreen';
import InventoryFormScreen from '../screens/InventoryFormScreen';

jest.setTimeout(15000);

const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockGoBack = jest.fn();
const mockAddListener = jest.fn(() => () => {});
const mockDispatch = jest.fn();
const mockRouteParams: Record<string, unknown> = {};

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({
      navigate: mockNavigate,
      replace: mockReplace,
      goBack: mockGoBack,
      addListener: mockAddListener,
      dispatch: mockDispatch,
    }),
    useRoute: () => ({
      params: mockRouteParams,
    }),
  };
});

jest.mock('../inventory/api');
jest.mock('../media/imagePicker', () => {
  const actual = jest.requireActual<typeof import('../media/imagePicker')>('../media/imagePicker');
  return {
    ...actual,
    pickImagesFromLibrary: jest.fn(),
    takePhotoWithCamera: jest.fn(),
    uploadListingImages: jest.fn(),
  };
});
jest.mock('../listings/sellerApi', () => {
  const actual = jest.requireActual<typeof import('../listings/sellerApi')>('../listings/sellerApi');
  return {
    ...actual,
    fetchListingQuota: jest.fn(),
    fetchReferenceData: jest.fn(),
    fetchSellerListingDetail: jest.fn(),
    createListing: jest.fn(),
  };
});
jest.mock('./api', () => {
  const actual = jest.requireActual<typeof import('./api')>('./api');
  return {
    ...actual,
    generateAiListingDraft: jest.fn(),
  };
});

const SAMPLE_CATEGORIES: ListingCategory[] = [
  { id: 'GIAO_TRINH', name: 'Giáo trình & Sách học tập', parentId: null, description: null },
  { id: 'GT_CNTT', name: 'Giáo trình CNTT / Phần mềm', parentId: 'GIAO_TRINH', description: null },
  { id: 'THIET_BI_DIEN', name: 'Thiết bị điện & Đèn quạt', parentId: null, description: null },
];

const SAMPLE_TREE: CategoryTreeNode[] = [
  {
    ...SAMPLE_CATEGORIES[0],
    children: [{ ...SAMPLE_CATEGORIES[1], children: [] }],
  },
  { ...SAMPLE_CATEGORIES[2], children: [] },
];

const SAMPLE_LOCATIONS: LocationZone[] = [
  { code: 'UIT', name: 'Trường ĐH CNTT (UIT)', group: 'TRUONG', latitude: 10.87, longitude: 106.8031 },
];

const SAMPLE_QUOTA: ListingQuota = {
  reputationScore: 100,
  activeCount: 1,
  limit: 5,
  remaining: 4,
  canPublish: true,
  highTierThreshold: 120,
  standardLimit: 5,
  highTierLimit: 10,
};

const MEDIA_1 = '/api/v1/media/11111111-1111-4111-8111-111111111111';
const MEDIA_2 = '/api/v1/media/22222222-2222-4222-8222-222222222222';
const MEDIA_3 = '/api/v1/media/33333333-3333-4333-8333-333333333333';

const TEXTBOOK_DRAFT: AiListingDraftResponse = {
  draftId: 'draft-1',
  cached: false,
  modelUsed: 'oc/muse-ember-1.1-free',
  latencyMs: 3200,
  detectedItemSummary: 'Giáo trình Software Engineering (10th Edition) - Ian Sommerville',
  overallConfidence: 'HIGH',
  isTextbook: true,
  suggested: {
    itemName: 'Giáo trình Software Engineering (10th Ed)',
    title: 'Giáo trình Software Engineering 10th Edition - SE100',
    categoryId: 'GT_CNTT',
    categoryName: 'Giáo trình CNTT / Phần mềm',
    condition: 'Mới khoảng 88%, gáy sách hơi sờn nhẹ ở góc dưới, bìa sạch (Ảnh #1).',
    description:
      'Giáo trình học môn Phương pháp phát triển phần mềm hướng đối tượng (SE100). Bìa còn đẹp, phù hợp sinh viên UIT.',
    courseCode: 'SE100',
    courseName: 'Phương pháp phát triển phần mềm hướng đối tượng',
    author: 'Ian Sommerville',
    edition: '10th Edition',
    suggestedPriceVnd: 95000,
    priceHintNote: 'Giá tham khảo cho sinh viên — bạn tự điều chỉnh theo thực tế.',
  },
  fieldMeta: {
    title: { confidence: 'HIGH', evidencePhotos: [0], source: 'VISION', note: 'Đọc từ bìa sách' },
    courseCode: { confidence: 'HIGH', evidencePhotos: [0], source: 'ISBN_CATALOG', note: 'Khớp ISBN' },
  },
  barcodes: [
    {
      rawValue: '9780133943030',
      format: 'EAN_13',
      isbn13: '9780133943030',
      photoIndex: 0,
      source: 'ZXING_BARCODE',
      bookTitle: 'Software Engineering (10th Edition)',
      authors: ['Ian Sommerville'],
      publisher: 'Pearson',
      publishYear: '2015',
      matchedCourseCode: 'SE100',
      matchedCourseName: 'Phương pháp phát triển phần mềm hướng đối tượng',
    },
  ],
  defects: [
    {
      severity: 'MINOR',
      area: 'Gáy sách',
      description: 'Gáy sách hơi sờn nhẹ ở mép dưới',
      photoIndex: 0,
    },
  ],
  photoQuality: [
    {
      photoIndex: 0,
      mediaUrl: MEDIA_1,
      status: 'GOOD',
      sharpnessScore: 245.2,
      brightnessScore: 142.0,
      width: 1200,
      height: 1600,
      issues: [],
      guidance: null,
    },
  ],
  missingAngles: [
    {
      code: 'BOOK_TOC',
      label: 'Trang mục lục & trang bên trong',
      reason: 'Giúp người mua thấy sách có ghi chú bút bi hay highlight không.',
      priority: 'RECOMMENDED',
      retakePhotoIndex: null,
    },
  ],
};

describe('AI Photo-to-Listing Auto-Fill (AI-01)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockRouteParams).forEach((k) => delete mockRouteParams[k]);

    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8082/api/v1';

    useSession.setState({
      token: 'valid-member-token',
      user: {
        id: 'user-1',
        name: 'Nguyễn Văn A',
        email: 'sv@gm.uit.edu.vn',
        studentId: '22520001',
        role: 'member',
        roles: ['MEMBER'],
        accountStatus: 'HOAT_DONG',
        emailVerified: true,
        profileApproved: true,
      },
      restriction: null,
      restrictionDismissed: false,
      loading: false,
    });

    useSellerListings.setState({
      quota: SAMPLE_QUOTA,
      categories: SAMPLE_CATEGORIES,
      categoryTree: SAMPLE_TREE,
      locations: SAMPLE_LOCATIONS,
      loadingReferences: false,
      submitting: false,
      error: '',
    });

    jest.mocked(sellerApi.fetchListingQuota).mockResolvedValue(SAMPLE_QUOTA);
    jest.mocked(sellerApi.fetchReferenceData).mockResolvedValue({
      categories: SAMPLE_CATEGORIES,
      categoryTree: SAMPLE_TREE,
      locations: SAMPLE_LOCATIONS,
    });
    jest.mocked(inventoryApi.fetchInventoryItems).mockResolvedValue([]);
  });

  test('validates internal media URLs and defensively normalizes AI draft payload', () => {
    expect(isAnalyzableMediaUrl(MEDIA_1)).toBe(true);
    expect(isAnalyzableMediaUrl(`http://localhost:8082${MEDIA_1}`)).toBe(true);
    expect(isAnalyzableMediaUrl('https://evil.attacker.example/photo.jpg')).toBe(false);
    expect(extractAnalyzableMediaUrls([MEDIA_1, 'https://evil.example/a.jpg', MEDIA_1])).toEqual([
      MEDIA_1,
    ]);

    const normalized = normalizeAiListingDraft({
      draftId: 'd-1',
      cached: false,
      modelUsed: 'oc/mimo-v2.6-flash-free',
      latencyMs: 2100,
      overallConfidence: 'INVALID_VAL',
      isTextbook: false,
      suggested: { title: '  Quạt bàn Senko  ', suggestedPriceVnd: 120000 },
      defects: [{ severity: 'MAJOR', area: 'Lồng quạt', description: 'Móp nhẹ vành trước', photoIndex: 0 }],
    });

    expect(normalized.overallConfidence).toBe('MEDIUM');
    expect(normalized.suggested.title).toBe('Quạt bàn Senko');
    expect(normalized.suggested.suggestedPriceVnd).toBe(120000);
    expect(normalized.defects).toHaveLength(1);
    expect(normalized.defects[0].severity).toBe('MAJOR');
  });

  test('CreateListing: captures photo, auto-fills textbook + ISBN + defects + missing angles, supports guided retake, price apply, quick inventory bridge, and undo', async () => {
    jest
      .mocked(imagePicker.takePhotoWithCamera)
      .mockResolvedValueOnce({ uri: 'file:///book_back.jpg', mimeType: 'image/jpeg', fileName: 'book.jpg' })
      .mockResolvedValueOnce({ uri: 'file:///book_toc.jpg', mimeType: 'image/jpeg', fileName: 'toc.jpg' });

    jest
      .mocked(imagePicker.uploadListingImages)
      .mockResolvedValueOnce([{ id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 }])
      .mockResolvedValueOnce([{ id: '2222', url: MEDIA_2, contentType: 'image/jpeg', sizeBytes: 14000 }]);

    const updatedDraftAfterAngle: AiListingDraftResponse = {
      ...TEXTBOOK_DRAFT,
      draftId: 'draft-2',
      suggested: {
        ...TEXTBOOK_DRAFT.suggested,
        condition: 'Mới 90%, gáy sờn nhẹ, các trang bên trong sạch không viết vẽ (Ảnh #1, #2).',
      },
      missingAngles: [],
    };

    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockResolvedValueOnce(TEXTBOOK_DRAFT)
      .mockResolvedValueOnce(updatedDraftAfterAngle);

    jest.mocked(inventoryApi.createInventoryItem).mockResolvedValue({
      id: 'inv-auto-1',
      ten: 'Giáo trình Software Engineering (10th Ed)',
      tinhTrang: updatedDraftAfterAngle.suggested.condition ?? '',
      hinhAnh: [MEDIA_1, MEDIA_2],
      trangThai: 'KHA_DUNG',
      version: 0,
      linkedListingCount: 0,
      canEdit: true,
      canDelete: true,
    });

    render(<CreateListingScreen />);

    // 1. Tap primary camera AI button
    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });

    // 2. Verify all form inputs were auto-filled cleanly including textbook metadata
    expect(screen.getByTestId('listing-title-input').props.value).toBe(TEXTBOOK_DRAFT.suggested.title);
    expect(screen.getByTestId('listing-condition-input').props.value).toBe(TEXTBOOK_DRAFT.suggested.condition);
    expect(screen.getByTestId('listing-description-input').props.value).toBe(TEXTBOOK_DRAFT.suggested.description);
    expect(screen.getByTestId('listing-course-code-input').props.value).toBe('SE100');
    expect(screen.getByTestId('listing-course-name-input').props.value).toBe(
      'Phương pháp phát triển phần mềm hướng đối tượng',
    );
    expect(screen.getByTestId('listing-author-input').props.value).toBe('Ian Sommerville');

    // 3. Verify ISBN barcode card, defects section, and missing-angle coach are shown
    expect(screen.getByTestId('ai-barcode-section')).toBeTruthy();
    expect(screen.getByText(/ISBN 9780133943030/)).toBeTruthy();
    expect(screen.getByTestId('ai-defects-section')).toBeTruthy();
    expect(screen.getByText(/Gáy sách hơi sờn nhẹ/)).toBeTruthy();
    expect(screen.getByTestId('ai-missing-angle-BOOK_TOC')).toBeTruthy();

    // 4. Tap "Chụp thêm góc này" directly on missing angle card -> incremental re-analysis with 2 photos
    fireEvent.press(screen.getByTestId('ai-angle-camera-BOOK_TOC'));

    await waitFor(() => {
      expect(aiApi.generateAiListingDraft).toHaveBeenCalledTimes(2);
    });
    expect(aiApi.generateAiListingDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mediaUrls: [MEDIA_1, MEDIA_2],
        contextMode: 'LISTING',
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByTestId('listing-condition-input').props.value).toContain(
      'các trang bên trong sạch không viết vẽ',
    );
    expect(screen.queryByTestId('ai-missing-angles-section')).toBeNull();

    // 5. Apply optional reference price with 1 tap
    fireEvent.press(screen.getByTestId('ai-apply-price-btn'));
    expect(screen.getByTestId('listing-price-input').props.value).toBe('95000');

    // 6. Use 1-tap Inventory Bridge to create & link physical item in Kho đồ (UC-09 -> UC-10)
    expect(screen.getByTestId('ai-inventory-bridge')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ai-quick-create-inventory-btn'));

    await waitFor(() => {
      expect(inventoryApi.createInventoryItem).toHaveBeenCalledWith(
        expect.objectContaining({
          ten: 'Giáo trình Software Engineering (10th Ed)',
          hinhAnh: [MEDIA_1, MEDIA_2],
        }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-inventory-bridge')).toBeNull();
    });

    // 7. Seller can freely edit or Undo all AI suggestions back to original state
    fireEvent.press(screen.getByTestId('ai-undo-btn'));
    expect(screen.getByTestId('listing-title-input').props.value).toBe('');
    expect(screen.getByTestId('listing-price-input').props.value).toBe('');
  });

  test('preserves manually typed title on AI auto-fill unless seller intentionally clicks overwrite', async () => {
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///book.jpg',
      mimeType: 'image/jpeg',
      fileName: 'book.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);
    jest.mocked(aiApi.generateAiListingDraft).mockResolvedValueOnce(TEXTBOOK_DRAFT);

    render(<CreateListingScreen />);

    // Seller manually types custom title first
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Sách SE100 của mình (tiêu đề tự gõ)');

    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });

    // Manual title is preserved; empty condition & description ARE filled
    expect(screen.getByTestId('listing-title-input').props.value).toBe(
      'Sách SE100 của mình (tiêu đề tự gõ)',
    );
    expect(screen.getByTestId('listing-condition-input').props.value).toBe(TEXTBOOK_DRAFT.suggested.condition);

    // Clicking "Điền đè" intentionally applies AI's title
    fireEvent.press(screen.getByTestId('ai-overwrite-all-btn'));
    expect(screen.getByTestId('listing-title-input').props.value).toBe(TEXTBOOK_DRAFT.suggested.title);
  });

  test('InventoryFormScreen: captures photo and auto-fills item name & honest condition', async () => {
    mockRouteParams.mode = 'create';
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///fan.jpg',
      mimeType: 'image/jpeg',
      fileName: 'fan.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);
    jest.mocked(aiApi.generateAiListingDraft).mockResolvedValueOnce({
      ...TEXTBOOK_DRAFT,
      isTextbook: false,
      barcodes: [],
      suggested: {
        ...TEXTBOOK_DRAFT.suggested,
        itemName: 'Quạt đứng công nghiệp Dayton 3 cánh',
        title: 'Quạt đứng công nghiệp Dayton 3 cánh màu đen',
        categoryId: 'THIET_BI_DIEN',
        condition: 'Ngoại hình khoảng 90%, chân đế có vài vết trầy nhẹ (Ảnh #1).',
        courseCode: null,
        courseName: null,
        author: null,
      },
    });

    render(<InventoryFormScreen />);

    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });

    expect(aiApi.generateAiListingDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaUrls: [MEDIA_1],
        contextMode: 'INVENTORY',
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByTestId('input-item-name').props.value).toBe(
      'Quạt đứng công nghiệp Dayton 3 cánh',
    );
    expect(screen.getByTestId('input-item-condition').props.value).toBe(
      'Ngoại hình khoảng 90%, chân đế có vài vết trầy nhẹ (Ảnh #1).',
    );
  });

  test('preserves manual edits (condition preset, category chip, textbook fields) across missing-angle capture, Thử lại, and quick inventory creation', async () => {
    jest
      .mocked(imagePicker.takePhotoWithCamera)
      .mockResolvedValueOnce({ uri: 'file:///book1.jpg', mimeType: 'image/jpeg', fileName: 'book1.jpg' })
      .mockResolvedValueOnce({ uri: 'file:///book2.jpg', mimeType: 'image/jpeg', fileName: 'book2.jpg' });

    jest
      .mocked(imagePicker.uploadListingImages)
      .mockResolvedValueOnce([{ id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 }])
      .mockResolvedValueOnce([{ id: '2222', url: MEDIA_2, contentType: 'image/jpeg', sizeBytes: 13000 }]);

    const updatedDraft: AiListingDraftResponse = {
      ...TEXTBOOK_DRAFT,
      draftId: 'draft-updated',
      suggested: {
        ...TEXTBOOK_DRAFT.suggested,
        title: 'AI tiêu đề mới không được ghi đè',
        condition: 'AI tình trạng mới không được ghi đè',
        courseCode: 'IT001',
        author: 'Tác giả mới từ AI',
      },
      missingAngles: [],
    };

    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockResolvedValueOnce(TEXTBOOK_DRAFT)
      .mockResolvedValueOnce(updatedDraft)
      .mockResolvedValueOnce(updatedDraft);

    jest.mocked(inventoryApi.createInventoryItem).mockResolvedValueOnce({
      id: 'inv-edited-1',
      ten: 'Sách SE104 đã tự sửa',
      tinhTrang: 'Mới 95%',
      hinhAnh: [MEDIA_1, MEDIA_2],
      trangThai: 'KHA_DUNG',
      version: 0,
      linkedListingCount: 0,
      canEdit: true,
      canDelete: true,
    });

    render(<CreateListingScreen />);

    // 1. Initial AI fill
    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });

    // 2. Seller manually edits title, picks condition preset chip, edits courseCode & author
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Sách SE104 đã tự sửa');
    fireEvent.press(screen.getByTestId('condition-preset-Mới 95%'));
    fireEvent.changeText(screen.getByTestId('listing-course-code-input'), 'SE104');
    fireEvent.changeText(screen.getByTestId('listing-author-input'), 'Tác giả tự nhập');

    // 3. Seller captures missing angle -> MUST preserve all manual edits (overwriteExisting=false)
    fireEvent.press(screen.getByTestId('ai-angle-camera-BOOK_TOC'));
    await waitFor(() => {
      expect(aiApi.generateAiListingDraft).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByTestId('listing-title-input').props.value).toBe('Sách SE104 đã tự sửa');
    expect(screen.getByTestId('listing-condition-input').props.value).toBe('Mới 95%');
    expect(screen.getByTestId('listing-course-code-input').props.value).toBe('SE104');
    expect(screen.getByTestId('listing-author-input').props.value).toBe('Tác giả tự nhập');
    expect(screen.getByTestId('ai-overwrite-all-btn')).toBeTruthy();

    // 4. Seller taps "Thử lại" (forceRefresh=true) -> STILL preserves manual edits
    fireEvent.press(screen.getByTestId('ai-reanalyze-btn'));
    await waitFor(() => {
      expect(aiApi.generateAiListingDraft).toHaveBeenCalledTimes(3);
    });
    expect(screen.getByTestId('listing-title-input').props.value).toBe('Sách SE104 đã tự sửa');
    expect(screen.getByTestId('listing-condition-input').props.value).toBe('Mới 95%');
    expect(screen.getByTestId('listing-course-code-input').props.value).toBe('SE104');

    // 5. Quick create inventory prioritizes seller's manually edited title & condition
    fireEvent.press(screen.getByTestId('ai-quick-create-inventory-btn'));
    await waitFor(() => {
      expect(inventoryApi.createInventoryItem).toHaveBeenCalledWith(
        expect.objectContaining({
          ten: 'Sách SE104 đã tự sửa',
          tinhTrang: 'Mới 95%',
        }),
      );
    });
  });

  test('does not report textbook fields as applied when seller already locked a non-textbook category', async () => {
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///item.jpg',
      mimeType: 'image/jpeg',
      fileName: 'item.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);
    jest.mocked(aiApi.generateAiListingDraft).mockResolvedValueOnce(TEXTBOOK_DRAFT);

    render(<CreateListingScreen />);

    // Seller chooses non-textbook category before running AI
    fireEvent.press(screen.getByTestId('category-chip-THIET_BI_DIEN'));

    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });

    // Only title, condition, description (3 fields) applied; category skipped and textbook fields NOT falsely applied
    expect(screen.getByTestId('ai-applied-status').props.children).toBe('Đã điền 3 mục');
    expect(screen.queryByTestId('listing-course-code-input')).toBeNull();
  });

  test('InventoryFormScreen preserves manually edited name and condition on Thử lại', async () => {
    mockRouteParams.mode = 'create';
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///fan.jpg',
      mimeType: 'image/jpeg',
      fileName: 'fan.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);
    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockResolvedValueOnce({
        ...TEXTBOOK_DRAFT,
        isTextbook: false,
        barcodes: [],
        suggested: {
          ...TEXTBOOK_DRAFT.suggested,
          itemName: 'Quạt đứng AI 1',
          condition: 'Tình trạng AI 1',
        },
      })
      .mockResolvedValueOnce({
        ...TEXTBOOK_DRAFT,
        isTextbook: false,
        barcodes: [],
        suggested: {
          ...TEXTBOOK_DRAFT.suggested,
          itemName: 'Quạt đứng AI 2',
          condition: 'Tình trạng AI 2',
        },
      });

    render(<InventoryFormScreen />);

    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });

    // Seller manually edits both fields -> clears AI markers
    fireEvent.changeText(screen.getByTestId('input-item-name'), 'Quạt Senko của tôi');
    fireEvent.changeText(screen.getByTestId('input-item-condition'), 'Dùng êm, hơi xước đế');

    // Tapping "Thử lại" preserves manual edits
    fireEvent.press(screen.getByTestId('ai-reanalyze-btn'));
    await waitFor(() => {
      expect(aiApi.generateAiListingDraft).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByTestId('input-item-name').props.value).toBe('Quạt Senko của tôi');
    expect(screen.getByTestId('input-item-condition').props.value).toBe('Dùng êm, hơi xước đế');
    expect(screen.getByTestId('ai-overwrite-all-btn')).toBeTruthy();
  });

  test('retakePhotoIndex tracks target photo by mediaUrl even after images are reordered or removed', async () => {
    const blurryDraft: AiListingDraftResponse = {
      ...TEXTBOOK_DRAFT,
      photoQuality: [
        {
          photoIndex: 0,
          mediaUrl: MEDIA_1,
          status: 'POOR',
          sharpnessScore: 18,
          brightnessScore: 130,
          width: 800,
          height: 600,
          issues: ['BLURRY'],
          guidance: 'Ảnh #1 bị mờ',
        },
        {
          photoIndex: 1,
          mediaUrl: MEDIA_2,
          status: 'GOOD',
          sharpnessScore: 220,
          brightnessScore: 130,
          width: 800,
          height: 600,
          issues: [],
          guidance: null,
        },
      ],
      missingAngles: [
        {
          code: 'RETAKE_QUALITY_1',
          label: 'Chụp lại ảnh #1 rõ nét hơn',
          reason: 'Ảnh hiện tại hơi mờ.',
          priority: 'REQUIRED',
          retakePhotoIndex: 0,
        },
      ],
    };

    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockResolvedValueOnce(blurryDraft)
      .mockResolvedValueOnce({ ...blurryDraft, missingAngles: [] });

    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///sharp_retake.jpg',
      mimeType: 'image/jpeg',
      fileName: 'sharp_retake.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '3333', url: MEDIA_3, contentType: 'image/jpeg', sizeBytes: 15000 },
    ]);

    const onAddUploadedImages = jest.fn();
    const onReplaceImageAt = jest.fn();
    const onApplyDraft = jest.fn(() => ({ appliedFields: [], skippedFields: [] }));

    const { rerender } = render(
      <AiPhotoAssistantCard
        contextMode="LISTING"
        images={[MEDIA_1, MEDIA_2]}
        onAddUploadedImages={onAddUploadedImages}
        onReplaceImageAt={onReplaceImageAt}
        onApplyDraft={onApplyDraft}
      />,
    );

    fireEvent.press(screen.getByTestId('ai-analyze-existing-btn'));
    await waitFor(() => {
      expect(screen.getByText('Chụp lại #1')).toBeTruthy();
    });

    // User reorders photos so blurry MEDIA_1 moves from index 0 to index 1
    rerender(
      <AiPhotoAssistantCard
        contextMode="LISTING"
        images={[MEDIA_2, MEDIA_1]}
        onAddUploadedImages={onAddUploadedImages}
        onReplaceImageAt={onReplaceImageAt}
        onApplyDraft={onApplyDraft}
      />,
    );

    expect(screen.getByText('Chụp lại #2')).toBeTruthy();

    // Tapping retake replaces live index 1 (MEDIA_1), NEVER index 0 (MEDIA_2)
    fireEvent.press(screen.getByTestId('ai-angle-camera-RETAKE_QUALITY_1'));
    await waitFor(() => {
      expect(onReplaceImageAt).toHaveBeenCalledWith(1, MEDIA_3);
    });
    expect(aiApi.generateAiListingDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ mediaUrls: [MEDIA_2, MEDIA_3] }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  test('preserves concurrent typing while AI request is in-flight and aborts cleanly on unmount', async () => {
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValue({
      uri: 'file:///book.jpg',
      mimeType: 'image/jpeg',
      fileName: 'book.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValue([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);

    let resolveFirst!: (draft: AiListingDraftResponse) => void;
    let capturedSignal: AbortSignal | undefined;
    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockImplementationOnce(
        () =>
          new Promise<AiListingDraftResponse>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        (_payload, options) =>
          new Promise<AiListingDraftResponse>(() => {
            capturedSignal = options?.signal;
          }),
      );

    const { unmount } = render(<CreateListingScreen />);

    // 1. Start AI request (stays in-flight)
    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-analysis-progress')).toBeTruthy();
    });

    // 2. While AI is running, seller manually types a custom title
    fireEvent.changeText(
      screen.getByTestId('listing-title-input'),
      'Tiêu đề gõ trong lúc AI đang phân tích',
    );

    // 3. AI resolves -> MUST preserve concurrent typing & fill empty fields
    await act(async () => {
      resolveFirst(TEXTBOOK_DRAFT);
    });
    await waitFor(() => {
      expect(screen.getByTestId('ai-draft-result-deck')).toBeTruthy();
    });
    expect(screen.getByTestId('listing-title-input').props.value).toBe(
      'Tiêu đề gõ trong lúc AI đang phân tích',
    );
    expect(screen.getByTestId('listing-condition-input').props.value).toBe(
      TEXTBOOK_DRAFT.suggested.condition,
    );

    // 4. Start second in-flight request, then unmount -> AbortSignal must fire immediately
    fireEvent.press(screen.getByTestId('ai-reanalyze-btn'));
    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  test('handles 503 AI_SERVICE_UNAVAILABLE, 429 RATE_LIMITED, and 403 RestrictedAccountError cleanly', async () => {
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValue({
      uri: 'file:///item.jpg',
      mimeType: 'image/jpeg',
      fileName: 'item.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValue([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);

    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockRejectedValueOnce(new ApiError(503, 'Dịch vụ AI tạm bận.', 'AI_SERVICE_UNAVAILABLE'))
      .mockRejectedValueOnce(new ApiError(429, 'Quá nhiều lượt phân tích.', 'RATE_LIMITED'))
      .mockRejectedValueOnce(
        new RestrictedAccountError('Tài khoản đang bị khóa', {
          message: 'Tài khoản đang bị khóa',
          accountStatus: 'BI_KHOA',
          lockType: 'KHOA_TAM_THOI',
          reason: 'Vi phạm',
          lockedUntil: null,
          appealable: true,
          reputationScore: 40,
        }),
      );

    render(<CreateListingScreen />);

    // 1. 503 AI_SERVICE_UNAVAILABLE
    fireEvent.press(screen.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-assistant-error')).toBeTruthy();
    });
    expect(screen.getByText('Dịch vụ AI tạm bận.')).toBeTruthy();

    // 2. 429 RATE_LIMITED (analyze existing uploaded photo)
    fireEvent.press(screen.getByTestId('ai-analyze-existing-btn'));
    await waitFor(() => {
      expect(screen.getByText('Quá nhiều lượt phân tích.')).toBeTruthy();
    });

    // 3. 403 RestrictedAccountError propagates to session restriction state
    fireEvent.press(screen.getByTestId('ai-analyze-existing-btn'));
    await waitFor(() => {
      expect(useSession.getState().restriction?.accountStatus).toBe('BI_KHOA');
    });
    expect(screen.queryByTestId('ai-assistant-error')).toBeNull();
  });

  test('MediaImage + ListingImageManager shows Thử lại retry button on broken internal media and recovers on retry', async () => {
    const fetchMediaSpy = jest
      .spyOn(apiClient, 'fetchAuthorizedMediaDataUri')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('data:image/jpeg;base64,AAAA');

    const onChange = jest.fn();
    try {
      render(<ListingImageManager images={[MEDIA_1]} onChange={onChange} />);

      // Initial internal media load fails -> F-02 retry tile appears without removing image from form
      await waitFor(() => {
        expect(screen.getByTestId('listing-image-retry-0')).toBeTruthy();
      });
      expect(screen.getByText('Không tải được ảnh')).toBeTruthy();
      expect(onChange).not.toHaveBeenCalled();

      // Tapping Thử lại re-fetches authorized media and renders the image cleanly
      fireEvent.press(screen.getByTestId('listing-image-retry-0'));
      await waitFor(() => {
        expect(screen.queryByTestId('listing-image-retry-0')).toBeNull();
      });
      expect(fetchMediaSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText('Ảnh tin đăng 1')).toBeTruthy();
    } finally {
      fetchMediaSpy.mockRestore();
    }
  });

  test('deleting photo targeted by retakePhotoIndex falls back to adding a new photo instead of replacing wrong slot', async () => {
    const blurryDraft: AiListingDraftResponse = {
      ...TEXTBOOK_DRAFT,
      photoQuality: [
        {
          photoIndex: 0,
          mediaUrl: MEDIA_1,
          status: 'POOR',
          sharpnessScore: 15,
          brightnessScore: 130,
          width: 800,
          height: 600,
          issues: ['BLURRY'],
          guidance: 'Ảnh #1 bị mờ',
        },
        {
          photoIndex: 1,
          mediaUrl: MEDIA_2,
          status: 'GOOD',
          sharpnessScore: 220,
          brightnessScore: 130,
          width: 800,
          height: 600,
          issues: [],
          guidance: null,
        },
      ],
      missingAngles: [
        {
          code: 'RETAKE_QUALITY_1',
          label: 'Chụp lại Ảnh #1 rõ nét hơn',
          reason: 'Ảnh bị mờ.',
          priority: 'REQUIRED',
          retakePhotoIndex: 0,
        },
      ],
    };

    jest
      .mocked(aiApi.generateAiListingDraft)
      .mockResolvedValueOnce(blurryDraft)
      .mockResolvedValueOnce({ ...blurryDraft, missingAngles: [] });

    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///new_angle.jpg',
      mimeType: 'image/jpeg',
      fileName: 'new_angle.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '3333', url: MEDIA_3, contentType: 'image/jpeg', sizeBytes: 15000 },
    ]);

    const onAddUploadedImages = jest.fn();
    const onReplaceImageAt = jest.fn();
    const onApplyDraft = jest.fn(() => ({ appliedFields: [], skippedFields: [] }));

    const { rerender } = render(
      <AiPhotoAssistantCard
        contextMode="LISTING"
        images={[MEDIA_1, MEDIA_2]}
        onAddUploadedImages={onAddUploadedImages}
        onReplaceImageAt={onReplaceImageAt}
        onApplyDraft={onApplyDraft}
      />,
    );

    fireEvent.press(screen.getByTestId('ai-analyze-existing-btn'));
    await waitFor(() => {
      expect(screen.getByText('Chụp lại #1')).toBeTruthy();
    });

    // User deletes MEDIA_1 (the blurry photo) -> only MEDIA_2 remains
    rerender(
      <AiPhotoAssistantCard
        contextMode="LISTING"
        images={[MEDIA_2]}
        onAddUploadedImages={onAddUploadedImages}
        onReplaceImageAt={onReplaceImageAt}
        onApplyDraft={onApplyDraft}
      />,
    );

    expect(screen.queryByText('Chụp lại #1')).toBeNull();
    expect(screen.getByText('Chụp')).toBeTruthy();

    fireEvent.press(screen.getByTestId('ai-angle-camera-RETAKE_QUALITY_1'));
    await waitFor(() => {
      expect(onAddUploadedImages).toHaveBeenCalledWith([MEDIA_3]);
    });
    expect(onReplaceImageAt).not.toHaveBeenCalled();
  });

  test('unmounting AiPhotoAssistantCard while busy notifies onBusyChange(false)', async () => {
    jest.mocked(aiApi.generateAiListingDraft).mockImplementationOnce(
      () => new Promise<AiListingDraftResponse>(() => {}),
    );
    const onBusyChange = jest.fn();

    const { unmount } = render(
      <AiPhotoAssistantCard
        contextMode="LISTING"
        images={[MEDIA_1]}
        onAddUploadedImages={jest.fn()}
        onApplyDraft={jest.fn(() => ({ appliedFields: [], skippedFields: [] }))}
        onBusyChange={onBusyChange}
      />,
    );

    fireEvent.press(screen.getByTestId('ai-analyze-existing-btn'));
    await waitFor(() => {
      expect(onBusyChange).toHaveBeenCalledWith(true);
    });

    unmount();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  test('EditListingScreen enables AiPhotoAssistantCard for NHAP drafts and hides it for read-only KET_THUC listings', async () => {
    const baseDetail: ListingDetail = {
      id: 'listing-edit-1',
      title: 'Bản nháp sách',
      description: '',
      condition: null,
      priceVnd: 0,
      listingType: 'CHO_TANG',
      isCombo: false,
      isFree: true,
      status: 'NHAP',
      categoryId: null,
      categoryName: null,
      courseCode: null,
      courseName: null,
      author: null,
      locationCode: 'UIT',
      locationName: 'Trường ĐH CNTT (UIT)',
      locationText: null,
      latitude: 10.87,
      longitude: 106.8031,
      distanceKm: null,
      thumbnailUrl: MEDIA_1,
      images: [MEDIA_1],
      itemCount: 0,
      seller: {
        id: 'user-1',
        displayName: 'Nguyễn Văn A',
        reputationScore: 100,
        averageRating: null,
        reviewCount: 0,
      },
      hasUnavailableItems: false,
      publishedAt: null,
      expiresAt: null,
      renewalReminderDue: false,
      renewalCount: 0,
      createdAt: '2026-12-20T00:00:00Z',
      updatedAt: '2026-12-20T00:00:00Z',
      version: 1,
      category: null,
      items: [],
      viewer: {
        isOwner: true,
        canEdit: true,
        canWithdraw: false,
        canDelete: true,
        canPublish: true,
        canRenew: false,
        canMakeOffer: false,
        canReserve: false,
        canMessage: false,
      },
      pendingRequestCount: 0,
      closedAt: null,
      hiddenReason: null,
    };

    mockRouteParams.id = 'listing-edit-1';
    jest.mocked(sellerApi.fetchSellerListingDetail).mockResolvedValueOnce(baseDetail);
    jest.mocked(aiApi.generateAiListingDraft).mockResolvedValueOnce(TEXTBOOK_DRAFT);

    const draftView = render(<EditListingScreen />);
    await waitFor(() => {
      expect(draftView.getByTestId('ai-photo-assistant-card')).toBeTruthy();
    });

    fireEvent.press(draftView.getByTestId('ai-analyze-existing-btn'));
    await waitFor(() => {
      expect(draftView.getByTestId('listing-condition-input').props.value).toBe(
        TEXTBOOK_DRAFT.suggested.condition,
      );
    });
    // Existing manual draft title is preserved
    expect(draftView.getByTestId('listing-title-input').props.value).toBe('Bản nháp sách');
    draftView.unmount();

    // Read-only completed listing hides AiPhotoAssistantCard
    jest.mocked(sellerApi.fetchSellerListingDetail).mockResolvedValueOnce({
      ...baseDetail,
      status: 'KET_THUC',
      viewer: { ...baseDetail.viewer, canEdit: false },
    });

    const readOnlyView = render(<EditListingScreen />);
    await waitFor(() => {
      expect(readOnlyView.getByTestId('listing-readonly-banner')).toBeTruthy();
    });
    expect(readOnlyView.queryByTestId('ai-photo-assistant-card')).toBeNull();
    readOnlyView.unmount();
  });

  test('quick create inventory error surfaces banner cleanly and InventoryThumb retries broken internal media', async () => {
    // Part A: createInventoryItem failure shows normalized form error banner
    jest.mocked(imagePicker.takePhotoWithCamera).mockResolvedValueOnce({
      uri: 'file:///book.jpg',
      mimeType: 'image/jpeg',
      fileName: 'book.jpg',
    });
    jest.mocked(imagePicker.uploadListingImages).mockResolvedValueOnce([
      { id: '1111', url: MEDIA_1, contentType: 'image/jpeg', sizeBytes: 12000 },
    ]);
    jest.mocked(aiApi.generateAiListingDraft).mockResolvedValueOnce(TEXTBOOK_DRAFT);
    jest
      .mocked(inventoryApi.createInventoryItem)
      .mockRejectedValueOnce(new ApiError(500, 'Kho đồ đang quá tải, vui lòng thử lại sau.', 'SERVER_ERROR'));

    const createView = render(<CreateListingScreen />);
    fireEvent.press(createView.getByTestId('ai-capture-camera-btn'));
    await waitFor(() => {
      expect(createView.getByTestId('ai-quick-create-inventory-btn')).toBeTruthy();
    });

    fireEvent.press(createView.getByTestId('ai-quick-create-inventory-btn'));
    await waitFor(() => {
      expect(createView.getByText('Kho đồ đang quá tải, vui lòng thử lại sau.')).toBeTruthy();
    });
    createView.unmount();

    // Part B: InventoryFormScreen InventoryThumb uses MediaImage and recovers via Thử lại on internal media error
    const fetchMediaSpy = jest
      .spyOn(apiClient, 'fetchAuthorizedMediaDataUri')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('data:image/jpeg;base64,BBBB');

    try {
      mockRouteParams.mode = 'edit';
      mockRouteParams.id = 'inv-media-1';
      mockRouteParams.item = {
        id: 'inv-media-1',
        ten: 'Quạt bàn Senko',
        tinhTrang: 'Mới 90%',
        hinhAnh: [MEDIA_1],
        trangThai: 'KHA_DUNG',
        version: 1,
        linkedListingCount: 0,
        canEdit: true,
        canDelete: true,
      };

      const invView = render(<InventoryFormScreen />);
      await waitFor(() => {
        expect(invView.getByTestId('image-thumb-error-0')).toBeTruthy();
      });

      fireEvent.press(invView.getByTestId('image-thumb-error-0'));
      await waitFor(() => {
        expect(invView.queryByTestId('image-thumb-error-0')).toBeNull();
      });
      expect(fetchMediaSpy).toHaveBeenCalledTimes(2);
      expect(invView.getByTestId('image-thumb-0')).toBeTruthy();
      invView.unmount();
    } finally {
      fetchMediaSpy.mockRestore();
    }
  });
});
