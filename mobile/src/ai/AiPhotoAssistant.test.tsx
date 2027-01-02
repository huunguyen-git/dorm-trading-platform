import React from 'react';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useSession } from '../auth/session';
import * as inventoryApi from '../inventory/api';
import * as imagePicker from '../media/imagePicker';
import * as sellerApi from '../listings/sellerApi';
import { useSellerListings } from '../listings/sellerStore';
import type { CategoryTreeNode, ListingCategory, ListingQuota, LocationZone } from '../listings/types';
import * as aiApi from './api';
import { extractAnalyzableMediaUrls, isAnalyzableMediaUrl } from './api';
import { normalizeAiListingDraft, type AiListingDraftResponse } from './types';
import CreateListingScreen from '../screens/CreateListingScreen';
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
    );
    expect(screen.getByTestId('input-item-name').props.value).toBe(
      'Quạt đứng công nghiệp Dayton 3 cánh',
    );
    expect(screen.getByTestId('input-item-condition').props.value).toBe(
      'Ngoại hình khoảng 90%, chân đế có vài vết trầy nhẹ (Ảnh #1).',
    );
  });
});
