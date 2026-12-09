import React from 'react';
import { Alert, RefreshControl, ScrollView } from 'react-native';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { RestrictedAccountError } from '../api/client';
import { useSession, type AccountRestriction } from '../auth/session';
import * as inventoryApi from '../inventory/api';
import type { InventoryItem } from '../inventory/types';
import * as imagePicker from '../media/imagePicker';
import { useDiscovery } from './discoveryStore';
import * as sellerApi from './sellerApi';
import { useSellerListings } from './sellerStore';
import type {
  CategoryTreeNode,
  ListingCategory,
  ListingDetail,
  ListingQuota,
  ListingSummary,
  LocationZone,
} from './types';
import CreateListingScreen from '../screens/CreateListingScreen';
import EditListingScreen from '../screens/EditListingScreen';
import MyListingsScreen from '../screens/MyListingsScreen';
import InventoryPickerSection, {
  type InventoryPickerMode,
} from '../components/InventoryPickerSection';

jest.setTimeout(15000);

const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockGoBack = jest.fn();
const mockCanGoBack = jest.fn(() => true);
const mockDispatch = jest.fn();
const mockSetParams = jest.fn();
const focusListeners = new Set<() => void>();
/** Listener `beforeRemove` đăng ký bởi màn hình, dùng để mô phỏng bấm back (lỗi #3). */
const beforeRemoveListeners = new Set<(event: { preventDefault: () => void; data: { action: unknown } }) => void>();
const mockAddListener = jest.fn((event: string, cb: () => void) => {
  if (event === 'focus') {
    focusListeners.add(cb);
  }
  if (event === 'beforeRemove') {
    beforeRemoveListeners.add(
      cb as unknown as (event: { preventDefault: () => void; data: { action: unknown } }) => void,
    );
    return () => {
      beforeRemoveListeners.delete(
        cb as unknown as (event: { preventDefault: () => void; data: { action: unknown } }) => void,
      );
    };
  }
  return () => {
    focusListeners.delete(cb);
  };
});
let mockThrowOnUseNavigation = false;
const mockRouteParams: Record<string, unknown> = {};

function emitFocusEvent() {
  act(() => {
    for (const listener of Array.from(focusListeners)) {
      listener();
    }
  });
}

/**
 * Mô phỏng người dùng bấm back. Trả về `prevented` để khẳng định màn hình đã chặn
 * việc rời đi hay chưa (lỗi #3).
 */
function emitBeforeRemoveEvent(actionType: string = 'GO_BACK') {
  let prevented = false;
  const event = {
    preventDefault: () => {
      prevented = true;
    },
    data: { action: { type: actionType, payload: undefined } },
  };
  act(() => {
    for (const listener of Array.from(beforeRemoveListeners)) {
      listener(event);
    }
  });
  return { prevented, event };
}

/**
 * Bắn sự kiện `layout` lên phần tử host thứ `nth` (tính từ node đang xét đi lên)
 * có gắn `onLayout` — dùng để mô phỏng toạ độ cuộn của form (lỗi #15).
 */
function fireLayoutOnAncestor(testID: string, y: number, nth = 0) {
  let node = screen.getByTestId(testID).parent;
  let found = 0;
  while (node) {
    // Chỉ xét host element (`View` thật) — bỏ qua node composite để đếm không lệch.
    if (typeof node.type === 'string' && typeof node.props?.onLayout === 'function') {
      if (found === nth) {
        fireEvent(node, 'layout', { nativeEvent: { layout: { y } } });
        return;
      }
      found += 1;
    }
    node = node.parent;
  }
  throw new Error(`Không tìm thấy View onLayout thứ ${nth} bọc ${testID}`);
}

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => {
      if (mockThrowOnUseNavigation) {
        throw new Error('Couldn\'t find a navigation object.');
      }
      return {
        navigate: mockNavigate,
        replace: mockReplace,
        goBack: mockGoBack,
        canGoBack: mockCanGoBack,
        addListener: mockAddListener,
        dispatch: mockDispatch,
        setParams: mockSetParams,
      };
    },
    useRoute: () => ({
      params: mockRouteParams,
    }),
    useFocusEffect: (cb: () => void | (() => void)) => {
      const reactLib = require('react');
      reactLib.useEffect(() => cb(), [cb]);
    },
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
jest.mock('./sellerApi', () => {
  const actual = jest.requireActual<typeof import('./sellerApi')>('./sellerApi');
  return {
    ...actual,
    fetchListingQuota: jest.fn(),
    fetchMyListings: jest.fn(),
    fetchSellerListingDetail: jest.fn(),
    fetchReferenceData: jest.fn(),
    createListing: jest.fn(),
    updateListing: jest.fn(),
    publishListing: jest.fn(),
    withdrawListing: jest.fn(),
    renewListing: jest.fn(),
    deleteListing: jest.fn(),
  };
});

const mockedInventoryApi = jest.mocked(inventoryApi);
const mockedImagePicker = jest.mocked(imagePicker);
const mockedSellerApi = jest.mocked(sellerApi);

const sampleQuota: ListingQuota = {
  reputationScore: 105,
  activeCount: 1,
  limit: 5,
  remaining: 4,
  canPublish: true,
  highTierThreshold: 120,
  standardLimit: 5,
  highTierLimit: 10,
};

const sampleCategories: ListingCategory[] = [
  { id: 'GIAO_TRINH', name: 'Giáo trình', parentId: null, description: null },
  { id: 'GT_DAI_CUONG', name: 'Giáo trình Đại cương', parentId: 'GIAO_TRINH', description: null },
  { id: 'DO_GIA_DUNG', name: 'Đồ gia dụng', parentId: null, description: null },
];

const sampleCategoryTree: CategoryTreeNode[] = [
  {
    id: 'GIAO_TRINH',
    name: 'Giáo trình',
    parentId: null,
    description: null,
    children: [
      {
        id: 'GT_DAI_CUONG',
        name: 'Giáo trình Đại cương',
        parentId: 'GIAO_TRINH',
        description: null,
        children: [],
      },
    ],
  },
  {
    id: 'DO_GIA_DUNG',
    name: 'Đồ gia dụng',
    parentId: null,
    description: null,
    children: [],
  },
];

const sampleLocations: LocationZone[] = [
  { code: 'KTX_KHU_A', name: 'KTX Khu A', group: 'KTX', latitude: 10.8782, longitude: 106.8063 },
  { code: 'UIT', name: 'Trường ĐH CNTT (UIT)', group: 'TRUONG', latitude: 10.87, longitude: 106.8031 },
];

const sampleInventory: InventoryItem[] = [
  {
    id: 'item-1',
    ten: 'Giáo trình Nhập môn CNPM',
    tinhTrang: 'Mới 95%, không ghi chú',
    hinhAnh: ['https://example.com/item1.jpg'],
    trangThai: 'KHA_DUNG',
    linkedListingCount: 0,
    canEdit: true,
    canDelete: true,
    version: 1,
  },
  {
    id: 'item-2',
    ten: 'Đèn bàn học chống cận',
    tinhTrang: 'Hoạt động tốt, đủ cáp',
    hinhAnh: ['https://example.com/item2.jpg'],
    trangThai: 'KHA_DUNG',
    linkedListingCount: 1,
    canEdit: false,
    canDelete: false,
    version: 1,
  },
  {
    id: 'item-3',
    ten: 'Nồi cơm điện mini',
    tinhTrang: 'Đang giữ chỗ giao dịch',
    hinhAnh: ['https://example.com/item3.jpg'],
    trangThai: 'DANG_GIU',
    linkedListingCount: 1,
    canEdit: false,
    canDelete: false,
    version: 2,
  },
  {
    id: 'item-4',
    ten: 'Quạt để bàn',
    tinhTrang: 'Đã bàn giao',
    hinhAnh: [],
    trangThai: 'DA_CHUYEN_GIAO',
    linkedListingCount: 1,
    canEdit: false,
    canDelete: false,
    version: 3,
  },
];

function makeListingSummary(overrides: Partial<ListingSummary> = {}): ListingSummary {
  return {
    id: 'tin-1',
    title: 'Giáo trình SE100 bản mới',
    description: 'Sách còn rất mới, không viết vẽ.',
    condition: 'Mới 95%',
    priceVnd: 120000,
    listingType: 'BAN_LE',
    isCombo: false,
    isFree: false,
    status: 'CONG_KHAI',
    categoryId: 'GT_DAI_CUONG',
    categoryName: 'Giáo trình Đại cương',
    courseCode: 'SE100',
    courseName: 'Nhập môn CNPM',
    author: 'Nguyễn Văn A',
    locationCode: 'KTX_KHU_A',
    locationName: 'KTX Khu A',
    locationText: 'Sảnh tòa A1',
    latitude: 10.8782,
    longitude: 106.8063,
    distanceKm: null,
    thumbnailUrl: 'https://example.com/p1.jpg',
    images: ['https://example.com/p1.jpg'],
    itemCount: 1,
    seller: {
      id: 'u-1',
      displayName: 'Nguyễn An',
      reputationScore: 105,
      averageRating: 4.9,
      reviewCount: 6,
    },
    hasUnavailableItems: false,
    publishedAt: '2026-11-01T00:00:00Z',
    expiresAt: '2026-12-01T00:00:00Z',
    renewalReminderDue: false,
    renewalCount: 0,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    version: 2,
    ...overrides,
  };
}

function makeListingDetail(overrides: Partial<ListingDetail> = {}): ListingDetail {
  const base = makeListingSummary(overrides);
  return {
    ...base,
    category: {
      id: base.categoryId ?? 'GT_DAI_CUONG',
      name: base.categoryName ?? 'Giáo trình Đại cương',
      parentId: 'GIAO_TRINH',
      description: null,
    },
    items: [
      {
        id: 'item-1',
        name: 'Giáo trình Nhập môn CNPM',
        condition: 'Mới 95%, không ghi chú',
        status: 'KHA_DUNG',
        images: ['https://example.com/item1.jpg'],
      },
    ],
    viewer: {
      isOwner: true,
      canEdit: base.status !== 'GIU_CHO' && base.status !== 'KET_THUC' && base.status !== 'AN',
      canWithdraw: base.status === 'CONG_KHAI' || base.status === 'CHO_DUYET',
      canDelete: base.status !== 'GIU_CHO' && base.status !== 'KET_THUC' && base.status !== 'AN',
      canPublish: base.status === 'NHAP' || base.status === 'DA_RUT',
      canRenew: base.status === 'CONG_KHAI' || base.status === 'HET_HAN',
      canMakeOffer: false,
      canReserve: false,
      canMessage: false,
    },
    pendingRequestCount: 0,
    closedAt: null,
    hiddenReason: null,
    ...overrides,
  };
}

function setActiveMemberSession() {
  useSession.setState({
    token: 'member-token',
    user: {
      id: 'u-1',
      name: 'Nguyễn An',
      email: 'an@gm.uit.edu.vn',
      studentId: '22520001',
      role: 'member',
      roles: ['MEMBER'],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'HOAT_DONG',
    },
    loading: false,
    restriction: null,
    restrictionDismissed: false,
  });
}

function setLockedSession() {
  const restriction: AccountRestriction = {
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_TAM_THOI',
    reason: 'Vi phạm quy định giao dịch',
    lockedUntil: '2026-12-10T10:00:00Z',
    appealable: true,
    reputationScore: 40,
    message: 'Tài khoản của bạn đang bị khóa tạm thời.',
  };
  useSession.setState({
    token: 'locked-token',
    user: {
      id: 'u-locked',
      name: 'Trần B',
      email: 'locked@gm.uit.edu.vn',
      studentId: '22520999',
      role: 'member',
      roles: [],
      emailVerified: true,
      profileApproved: true,
      accountStatus: 'BI_KHOA',
      restriction,
    },
    loading: false,
    restriction,
    restrictionDismissed: false,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockThrowOnUseNavigation = false;
  focusListeners.clear();
  beforeRemoveListeners.clear();
  mockNavigate.mockReset();
  mockReplace.mockReset();
  mockGoBack.mockReset();
  mockCanGoBack.mockReset();
  mockCanGoBack.mockReturnValue(true);
  mockDispatch.mockReset();
  mockedInventoryApi.fetchInventoryItems.mockReset();
  mockedImagePicker.pickImagesFromLibrary.mockReset();
  mockedImagePicker.takePhotoWithCamera.mockReset();
  mockedImagePicker.uploadListingImages.mockReset();
  mockedSellerApi.fetchListingQuota.mockReset();
  mockedSellerApi.fetchMyListings.mockReset();
  mockedSellerApi.fetchSellerListingDetail.mockReset();
  mockedSellerApi.fetchReferenceData.mockReset();
  mockedSellerApi.createListing.mockReset();
  mockedSellerApi.updateListing.mockReset();
  mockedSellerApi.publishListing.mockReset();
  mockedSellerApi.withdrawListing.mockReset();
  mockedSellerApi.renewListing.mockReset();
  mockedSellerApi.deleteListing.mockReset();
  for (const key of Object.keys(mockRouteParams)) {
    delete mockRouteParams[key];
  }

  setActiveMemberSession();
  useSellerListings.getState().reset();
  useDiscovery.getState().reset();

  mockedInventoryApi.fetchInventoryItems.mockResolvedValue([...sampleInventory]);
  mockedSellerApi.fetchListingQuota.mockResolvedValue({ ...sampleQuota });
  mockedSellerApi.fetchReferenceData.mockResolvedValue({
    categories: [...sampleCategories],
    categoryTree: [...sampleCategoryTree],
    locations: [...sampleLocations],
  });
});

describe('Seller Store: Session Isolation & RestrictedAccountError', () => {
  test('resets seller store on logout and user switch', () => {
    useSellerListings.setState({
      myListings: [makeListingSummary()],
      quota: sampleQuota,
      categories: sampleCategories,
      locations: sampleLocations,
      error: 'Old error',
    });

    useSession.setState({ token: null, user: null });
    expect(useSellerListings.getState().myListings).toEqual([]);
    expect(useSellerListings.getState().quota).toBeNull();
    expect(useSellerListings.getState().categories).toEqual([]);
    expect(useSellerListings.getState().error).toBeNull();

    useSellerListings.setState({ myListings: [makeListingSummary()], quota: sampleQuota });
    useSession.setState({
      token: 'token-u2',
      user: {
        id: 'u-2',
        name: 'Người dùng 2',
        email: 'u2@gm.uit.edu.vn',
        studentId: '22520002',
        role: 'member',
        roles: ['MEMBER'],
        emailVerified: true,
        profileApproved: true,
        accountStatus: 'HOAT_DONG',
      },
    });
    expect(useSellerListings.getState().myListings).toEqual([]);
    expect(useSellerListings.getState().quota).toBeNull();
  });

  test('handles RestrictedAccountError without duplicating store error', async () => {
    const restriction: AccountRestriction = {
      accountStatus: 'BI_KHOA',
      lockType: 'KHOA_TAM_THOI',
      reason: 'Bị khóa',
      lockedUntil: null,
      appealable: true,
      reputationScore: 45,
      message: 'Tài khoản bị hạn chế.',
    };
    mockedSellerApi.fetchMyListings.mockRejectedValueOnce(
      new RestrictedAccountError(restriction.message, restriction),
    );

    await expect(useSellerListings.getState().loadMyListings()).rejects.toThrow(
      RestrictedAccountError,
    );
    expect(useSellerListings.getState().error).toBeNull();
    expect(useSession.getState().restriction?.reason).toBe('Bị khóa');
  });

  test('marks discovery store stale after create, update, publish, withdraw, renew, and remove', async () => {
    const baseDetail = makeListingDetail({ id: 'tin-sync-1', status: 'CONG_KHAI', version: 1 });
    const mutationRes = { listing: baseDetail, quota: sampleQuota };
    mockedSellerApi.createListing.mockResolvedValueOnce(mutationRes);
    mockedSellerApi.updateListing.mockResolvedValueOnce(mutationRes);
    mockedSellerApi.publishListing.mockResolvedValueOnce(mutationRes);
    mockedSellerApi.withdrawListing.mockResolvedValueOnce(mutationRes);
    mockedSellerApi.renewListing.mockResolvedValueOnce(mutationRes);
    mockedSellerApi.deleteListing.mockResolvedValueOnce(undefined);

    expect(useDiscovery.getState().stale).toBe(false);
    expect(useDiscovery.getState().staleVersion).toBe(0);

    await useSellerListings.getState().create({
      action: 'PUBLISH',
      title: 'Test',
      description: 'Desc',
      priceVnd: 10000,
      categoryId: 'DO_GIA_DUNG',
      images: ['https://example.com/1.jpg'],
      itemIds: ['item-1'],
    });
    expect(useDiscovery.getState().stale).toBe(true);
    expect(useDiscovery.getState().staleVersion).toBe(1);

    await useSellerListings.getState().update('tin-sync-1', {
      action: 'KEEP',
      title: 'Updated',
      description: 'Desc',
      priceVnd: 20000,
      categoryId: 'DO_GIA_DUNG',
      images: ['https://example.com/1.jpg'],
      itemIds: ['item-1'],
      version: 1,
    });
    expect(useDiscovery.getState().staleVersion).toBe(2);

    await useSellerListings.getState().publish('tin-sync-1', 2);
    expect(useDiscovery.getState().staleVersion).toBe(3);

    await useSellerListings.getState().withdraw('tin-sync-1', 3);
    expect(useDiscovery.getState().staleVersion).toBe(4);

    await useSellerListings.getState().renew('tin-sync-1', 4);
    expect(useDiscovery.getState().staleVersion).toBe(5);

    await useSellerListings.getState().remove('tin-sync-1', 5);
    expect(useDiscovery.getState().staleVersion).toBe(6);
    expect(useDiscovery.getState().stale).toBe(true);
  });
});

describe('UC-10: CreateListingScreen', () => {
  test('creates & publishes single textbook listing with photo upload from library and auto-filled zone coordinates', async () => {
    mockedImagePicker.pickImagesFromLibrary.mockResolvedValueOnce([
      {
        uri: 'file:///se100-cover.jpg',
        fileName: 'se100-cover.jpg',
        mimeType: 'image/jpeg',
        fileSize: 45000,
      },
    ]);
    mockedImagePicker.uploadListingImages.mockResolvedValueOnce([
      {
        id: 'media-1',
        url: 'https://cdn.dorm.vn/media/media-1.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 45000,
      },
    ]);
    mockedSellerApi.createListing.mockResolvedValueOnce({
      listing: makeListingDetail({ id: 'tin-created-1' }),
      quota: { ...sampleQuota, activeCount: 2, remaining: 3 },
    });

    render(<CreateListingScreen />);

    // Wait for inventory, quota, and reference data
    expect(await screen.findByText('Đang mở/giữ chỗ: 1 / 5 tin')).toBeTruthy();
    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();

    // Lỗi #6: đồ vật không chọn được không còn hiện trong danh sách chọn.
    expect(screen.queryByTestId('inventory-picker-item-item-3')).toBeNull();
    expect(screen.queryByTestId('inventory-picker-item-item-4')).toBeNull();
    expect(screen.queryByText(/Đang được giữ chỗ trong một giao dịch khác/)).toBeNull();

    // Select item-1
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    expect(screen.getByText('Đã chọn 1 món · Tin đơn')).toBeTruthy();

    // Select child textbook category -> auto-highlights textbook fields
    fireEvent.press(screen.getByTestId('category-chip-GT_DAI_CUONG'));
    expect(screen.getByTestId('textbook-recommended-badge')).toBeTruthy();
    expect(screen.getByTestId('selected-category-path').props.children).toBe(
      'Giáo trình › Giáo trình Đại cương',
    );

    // Fill textbook & listing fields
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Giáo trình SE100 bản mới');
    fireEvent.changeText(screen.getByTestId('listing-course-code-input'), 'se100');
    fireEvent.changeText(screen.getByTestId('listing-course-name-input'), 'Nhập môn CNPM');
    fireEvent.changeText(screen.getByTestId('listing-author-input'), 'Nguyễn Văn A');
    fireEvent.changeText(screen.getByTestId('listing-condition-input'), 'Mới 95%, không ghi chú');
    fireEvent.changeText(screen.getByTestId('listing-price-input'), '120000');
    fireEvent.press(screen.getByTestId('location-chip-KTX_KHU_A'));
    expect(screen.getByText('Khu vực đã chọn: KTX Khu A')).toBeTruthy();
    expect(screen.queryByText(/10\.8782/)).toBeNull();
    expect(screen.queryByText(/FR-05/)).toBeNull();
    expect(screen.queryByText('DORM TRADING')).toBeNull();
    fireEvent.changeText(screen.getByTestId('listing-location-text-input'), 'Sảnh tòa A1');
    fireEvent.changeText(
      screen.getByTestId('listing-description-input'),
      'Sách học kỳ vừa rồi, giao trực tiếp tại KTX Khu A.',
    );

    // Pick & upload photo from library
    fireEvent.press(screen.getByTestId('listing-pick-library-btn'));
    expect(await screen.findByText('1/5 ảnh thực tế')).toBeTruthy();
    expect(screen.getByTestId('listing-image-cover-badge')).toBeTruthy();

    // Publish listing
    fireEvent.press(screen.getByTestId('submit-publish-listing'));

    await waitFor(() => {
      expect(mockedSellerApi.createListing).toHaveBeenCalledWith({
        action: 'PUBLISH',
        title: 'Giáo trình SE100 bản mới',
        description: 'Sách học kỳ vừa rồi, giao trực tiếp tại KTX Khu A.',
        condition: 'Mới 95%, không ghi chú',
        priceVnd: 120000,
        categoryId: 'GT_DAI_CUONG',
        locationCode: 'KTX_KHU_A',
        locationText: 'Sảnh tòa A1',
        latitude: 10.8782,
        longitude: 106.8063,
        courseCode: 'SE100',
        courseName: 'Nhập môn CNPM',
        author: 'Nguyễn Văn A',
        images: ['https://cdn.dorm.vn/media/media-1.jpg'],
        itemIds: ['item-1'],
      });
      expect(mockReplace).toHaveBeenCalledWith(
        'MyListings',
        expect.objectContaining({ flash: expect.stringContaining('Đã đăng tin thành công') }),
      );
    });
  });

  test('supports combo (2+ items), free 0đ toggle, camera photo, URL photo, and reorder', async () => {
    mockedImagePicker.takePhotoWithCamera.mockResolvedValueOnce({
      uri: 'file:///cam-1.jpg',
      fileName: 'cam-1.jpg',
      mimeType: 'image/jpeg',
      fileSize: 22000,
    });
    mockedImagePicker.uploadListingImages.mockResolvedValueOnce([
      {
        id: 'media-cam',
        url: 'https://cdn.dorm.vn/media/cam-1.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 22000,
      },
    ]);
    mockedSellerApi.createListing.mockResolvedValueOnce({
      listing: makeListingDetail({ id: 'tin-combo', isCombo: true, isFree: true, priceVnd: 0 }),
      quota: { ...sampleQuota, activeCount: 2, remaining: 3 },
    });

    render(<CreateListingScreen />);
    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();

    // Switch to combo mode and select 2 items
    fireEvent.press(screen.getByTestId('listing-mode-combo'));
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-2'));
    expect(screen.getByText('Đã chọn 2 món · Combo')).toBeTruthy();

    // Toggle free 0đ
    fireEvent.press(screen.getByTestId('listing-free-toggle'));
    expect(screen.getByTestId('free-price-banner')).toBeTruthy();
    expect(screen.getByTestId('listing-price-input').props.value).toBe('0');

    // Fill required fields
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Combo sách + đèn học tặng bạn');
    fireEvent.press(screen.getByTestId('category-chip-DO_GIA_DUNG'));
    fireEvent.changeText(screen.getByTestId('listing-condition-input'), 'Đều hoạt động tốt');
    fireEvent.press(screen.getByTestId('location-chip-UIT'));
    fireEvent.changeText(screen.getByTestId('listing-description-input'), 'Tặng trọn bộ cho tân sinh viên.');

    // Take photo with camera
    fireEvent.press(screen.getByTestId('listing-take-photo-btn'));
    expect(await screen.findByText('1/5 ảnh thực tế')).toBeTruthy();

    // Add second photo via leading + Thêm ảnh ActionSheet -> link input, then move it left to become cover
    fireEvent.press(screen.getByTestId('add-photo-tile'));
    expect(screen.getByTestId('pick-gallery-btn')).toBeTruthy();
    expect(screen.getByTestId('take-photo-btn')).toBeTruthy();
    fireEvent.press(screen.getByTestId('toggle-url-input-btn'));
    fireEvent.changeText(
      screen.getByTestId('listing-image-url-input'),
      'https://cdn.dorm.vn/media/url-2.png',
    );
    fireEvent.press(screen.getByTestId('listing-add-url-btn'));
    expect(screen.getByText('2/5 ảnh thực tế')).toBeTruthy();

    fireEvent.press(screen.getByTestId('listing-image-move-left-1'));

    fireEvent.press(screen.getByTestId('submit-publish-listing'));

    await waitFor(() => {
      expect(mockedSellerApi.createListing).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PUBLISH',
          priceVnd: 0,
          itemIds: ['item-1', 'item-2'],
          images: [
            'https://cdn.dorm.vn/media/url-2.png',
            'https://cdn.dorm.vn/media/cam-1.jpg',
          ],
        }),
      );
    });
  });

  test('saves draft with partial fields and handles quota exhausted (5/5) fallback to draft', async () => {
    mockedSellerApi.fetchListingQuota.mockResolvedValueOnce({
      ...sampleQuota,
      activeCount: 5,
      remaining: 0,
      canPublish: false,
    });
    mockedSellerApi.createListing.mockResolvedValueOnce({
      listing: makeListingDetail({ id: 'tin-draft-1', status: 'NHAP' }),
      quota: { ...sampleQuota, activeCount: 5, remaining: 0, canPublish: false },
    });

    render(<CreateListingScreen />);

    expect(await screen.findByTestId('quota-exhausted-banner')).toBeTruthy();
    expect(screen.getByTestId('submit-publish-listing').props.accessibilityState.disabled).toBe(
      true,
    );

    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Bản nháp bàn học gấp');
    fireEvent.press(screen.getByTestId('submit-draft-listing'));

    await waitFor(() => {
      expect(mockedSellerApi.createListing).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DRAFT',
          title: 'Bản nháp bàn học gấp',
          images: [],
        }),
      );
      expect(mockReplace).toHaveBeenCalledWith(
        'MyListings',
        expect.objectContaining({ flash: expect.stringContaining('Đã lưu tin nháp thành công') }),
      );
    });
  });

  test('offers one-tap draft fallback when server returns 409 QUOTA_EXCEEDED on publish', async () => {
    const quotaErr = Object.assign(new Error('Đã vượt hạn mức 5/5 tin công khai.'), {
      status: 409,
      code: 'QUOTA_EXCEEDED',
    });
    mockedSellerApi.createListing
      .mockRejectedValueOnce(quotaErr)
      .mockResolvedValueOnce({
        listing: makeListingDetail({ id: 'tin-fallback-draft', status: 'NHAP' }),
        quota: { ...sampleQuota, activeCount: 5, remaining: 0, canPublish: false },
      });

    render(<CreateListingScreen />);
    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();

    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Tin đụng hạn mức');
    fireEvent.press(screen.getByTestId('category-chip-DO_GIA_DUNG'));
    fireEvent.changeText(screen.getByTestId('listing-condition-input'), 'Còn tốt');
    fireEvent.changeText(screen.getByTestId('listing-price-input'), '50000');
    fireEvent.press(screen.getByTestId('location-chip-KTX_KHU_A'));
    fireEvent.changeText(screen.getByTestId('listing-description-input'), 'Mô tả đầy đủ');
    fireEvent.press(screen.getByTestId('listing-toggle-url-input'));
    fireEvent.changeText(
      screen.getByTestId('listing-image-url-input'),
      'https://example.com/photo.jpg',
    );
    fireEvent.press(screen.getByTestId('listing-add-url-btn'));

    fireEvent.press(screen.getByTestId('submit-publish-listing'));

    expect(await screen.findByTestId('quota-conflict-banner')).toBeTruthy();
    // Preserves form values
    expect(screen.getByTestId('listing-title-input').props.value).toBe('Tin đụng hạn mức');

    fireEvent.press(screen.getByTestId('fallback-save-draft-button'));
    await waitFor(() => {
      expect(mockedSellerApi.createListing).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          action: 'DRAFT',
          title: 'Tin đụng hạn mức',
          priceVnd: 50000,
        }),
      );
    });
  });

  test('shows validation errors, image upload errors, preselectedItemId, and empty inventory CTA', async () => {
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce([]);
    mockedImagePicker.pickImagesFromLibrary.mockRejectedValueOnce(
      new Error('Ứng dụng chưa có quyền truy cập thư viện ảnh.'),
    );

    render(<CreateListingScreen />);

    expect(await screen.findByTestId('inventory-picker-empty')).toBeTruthy();
    fireEvent.press(screen.getByTestId('go-to-inventory-cta'));
    expect(mockNavigate).toHaveBeenCalledWith('InventoryForm', { mode: 'create' });

    fireEvent.press(screen.getByTestId('listing-pick-library-btn'));
    expect(await screen.findByText('Ứng dụng chưa có quyền truy cập thư viện ảnh.')).toBeTruthy();

    fireEvent.press(screen.getByTestId('submit-publish-listing'));
    expect(
      await screen.findByText('Vui lòng chọn ít nhất 1 đồ vật khả dụng từ Kho đồ cá nhân.'),
    ).toBeTruthy();
    expect(screen.getByText('Vui lòng nhập tiêu đề tin đăng.')).toBeTruthy();
    expect(screen.getByText('Vui lòng chọn danh mục phù hợp.')).toBeTruthy();
    expect(screen.getByText('Vui lòng thêm ít nhất 1 ảnh thực tế để công khai tin.')).toBeTruthy();
  });

  test('auto-selects preselectedItemId route param and blocks restricted accounts', async () => {
    mockRouteParams.preselectedItemId = 'item-2';
    const { unmount } = render(<CreateListingScreen />);

    await waitFor(() => {
      expect(
        screen.getByTestId('inventory-picker-item-item-2').props.accessibilityState.checked,
      ).toBe(true);
    });
    unmount();

    setLockedSession();
    render(<CreateListingScreen />);
    expect(await screen.findByTestId('restricted-account-notice')).toBeTruthy();
    expect(screen.queryByTestId('listing-title-input')).toBeNull();
  });

  test('refreshes empty InventoryPickerSection automatically on focus and via manual refresh button', async () => {
    mockedInventoryApi.fetchInventoryItems
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([sampleInventory[0]]);

    const { unmount } = render(<CreateListingScreen />);
    expect(await screen.findByTestId('inventory-picker-empty')).toBeTruthy();
    expect(screen.getByTestId('inventory-picker-refresh-empty')).toBeTruthy();

    // Returning from InventoryForm triggers focus listener and loads newly added item
    emitFocusEvent();
    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();
    unmount();

    // Manual "Tải lại kho đồ" button inside empty-inventory box also reloads items
    mockedInventoryApi.fetchInventoryItems
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([sampleInventory[1]]);

    render(<CreateListingScreen />);
    expect(await screen.findByTestId('inventory-picker-empty')).toBeTruthy();
    fireEvent.press(screen.getByTestId('inventory-picker-refresh-empty'));
    expect(await screen.findByTestId('inventory-picker-item-item-2')).toBeTruthy();
  });

  test('renders standalone InventoryPickerSection cleanly outside a NavigationContainer', async () => {
    mockThrowOnUseNavigation = true;
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce([sampleInventory[0]]);

    render(
      <InventoryPickerSection
        selectedItemIds={[]}
        onChangeSelectedItemIds={jest.fn()}
        mode="single"
        onChangeMode={jest.fn()}
        onNavigateToInventoryCreate={jest.fn()}
      />,
    );

    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();
  });

  test('tìm không dấu vẫn khớp tên có dấu (lỗi #5)', async () => {
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce([
      { ...sampleInventory[0], id: 'gia-up-bat', ten: 'Giá úp bát inox' },
      { ...sampleInventory[1], id: 'den-ban', ten: 'Đèn bàn học LED' },
    ]);

    render(
      <InventoryPickerSection
        selectedItemIds={[]}
        onChangeSelectedItemIds={jest.fn()}
        mode="single"
        onChangeMode={jest.fn()}
        onNavigateToInventoryCreate={jest.fn()}
      />,
    );

    const searchInput = await screen.findByTestId('inventory-picker-search');
    // Gõ "Gia" (không dấu) phải khớp "Giá úp bát inox".
    fireEvent.changeText(searchInput, 'Gia');

    expect(screen.getByTestId('inventory-picker-item-gia-up-bat')).toBeTruthy();
    expect(screen.queryByTestId('inventory-picker-item-den-ban')).toBeNull();

    // Gõ "den" (không dấu) phải khớp "Đèn bàn học LED".
    fireEvent.changeText(searchInput, 'den');
    expect(screen.getByTestId('inventory-picker-item-den-ban')).toBeTruthy();
    expect(screen.queryByTestId('inventory-picker-item-gia-up-bat')).toBeNull();
  });

  test('ẩn đồ vật không chọn được khi tạo tin mới (lỗi #6)', async () => {
    render(
      <InventoryPickerSection
        selectedItemIds={[]}
        onChangeSelectedItemIds={jest.fn()}
        mode="single"
        onChangeMode={jest.fn()}
        onNavigateToInventoryCreate={jest.fn()}
      />,
    );

    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();
    expect(screen.queryByTestId('inventory-picker-item-item-3')).toBeNull();
    expect(screen.queryByTestId('inventory-picker-item-item-4')).toBeNull();
  });

  test('chỉ dựng một trang món khả dụng và mở dần bằng "Xem thêm" (lỗi #25)', async () => {
    const manyItems: InventoryItem[] = Array.from({ length: 13 }, (_, index) => ({
      ...sampleInventory[0],
      id: `bulk-${index + 1}`,
      ten: `Đồ thử tải ${String(index + 1).padStart(2, '0')}`,
      hinhAnh: [],
    }));
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce(manyItems);

    render(
      <InventoryPickerSection
        selectedItemIds={[]}
        onChangeSelectedItemIds={jest.fn()}
        mode="single"
        onChangeMode={jest.fn()}
        onNavigateToInventoryCreate={jest.fn()}
      />,
    );

    expect(await screen.findByTestId('inventory-picker-item-bulk-1')).toBeTruthy();
    // Trang đầu đúng 6 dòng, phần còn lại chưa mount.
    expect(screen.getByTestId('inventory-picker-item-bulk-6')).toBeTruthy();
    expect(screen.queryByTestId('inventory-picker-item-bulk-7')).toBeNull();
    expect(screen.queryByTestId('inventory-picker-item-bulk-13')).toBeNull();
    expect(screen.getByTestId('inventory-picker-visible-count').props.children).toBe(
      'Đang hiện 6/13',
    );

    fireEvent.press(screen.getByTestId('inventory-picker-show-more'));
    expect(screen.getByTestId('inventory-picker-item-bulk-12')).toBeTruthy();
    expect(screen.queryByTestId('inventory-picker-item-bulk-13')).toBeNull();
    expect(screen.getByTestId('inventory-picker-visible-count').props.children).toBe(
      'Đang hiện 12/13',
    );

    fireEvent.press(screen.getByTestId('inventory-picker-show-more'));
    expect(screen.getByTestId('inventory-picker-item-bulk-13')).toBeTruthy();
    // Hết phần chưa hiển thị thì nút biến mất, chỉ còn dòng đếm.
    expect(screen.queryByTestId('inventory-picker-show-more')).toBeNull();
    expect(screen.getByTestId('inventory-picker-visible-count').props.children).toBe(
      'Đang hiện 13/13',
    );
  });

  test('đổi từ khóa tìm kiếm đưa danh sách về trang đầu (lỗi #25)', async () => {
    const manyItems: InventoryItem[] = Array.from({ length: 9 }, (_, index) => ({
      ...sampleInventory[0],
      id: `bulk-${index + 1}`,
      ten: index === 8 ? 'Quạt treo tường' : `Đồ thử tải ${String(index + 1).padStart(2, '0')}`,
      hinhAnh: [],
    }));
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce(manyItems);

    render(
      <InventoryPickerSection
        selectedItemIds={[]}
        onChangeSelectedItemIds={jest.fn()}
        mode="single"
        onChangeMode={jest.fn()}
        onNavigateToInventoryCreate={jest.fn()}
      />,
    );

    await screen.findByTestId('inventory-picker-item-bulk-1');
    fireEvent.press(screen.getByTestId('inventory-picker-show-more'));
    expect(screen.getByTestId('inventory-picker-item-bulk-9')).toBeTruthy();

    // "thu tai" khớp cả "thử tải" -> còn 8 món, phải quay về trang đầu 6 dòng
    // thay vì giữ nguyên trạng thái đã mở rộng của danh sách trước đó.
    fireEvent.changeText(screen.getByTestId('inventory-picker-search'), 'thu tai');
    expect(screen.getByTestId('inventory-picker-visible-count').props.children).toBe(
      'Đang hiện 6/8',
    );
    expect(screen.getByTestId('inventory-picker-show-more')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('inventory-picker-search'), 'quat treo');
    expect(screen.getByTestId('inventory-picker-item-bulk-9')).toBeTruthy();
    expect(screen.queryByTestId('inventory-picker-show-more')).toBeNull();
    expect(screen.queryByTestId('inventory-picker-visible-count')).toBeNull();
  });
});

describe('UC-17: EditListingScreen', () => {
  test('loads listing detail, shows pendingRequestCount notice, syncs items, and saves with optimistic version', async () => {
    mockRouteParams.id = 'tin-edit-1';
    mockedSellerApi.fetchSellerListingDetail.mockResolvedValueOnce(
      makeListingDetail({
        id: 'tin-edit-1',
        version: 3,
        pendingRequestCount: 2,
      }),
    );
    mockedSellerApi.updateListing.mockResolvedValueOnce({
      listing: makeListingDetail({ id: 'tin-edit-1', version: 4, title: 'Tiêu đề đã sửa' }),
      quota: sampleQuota,
    });

    render(<EditListingScreen />);

    expect(await screen.findByTestId('pending-requests-notice')).toBeTruthy();
    expect(screen.getByText('Đang có 2 yêu cầu mua chờ xử lý')).toBeTruthy();
    expect(
      screen.getByText(
        'Tin đang có 2 yêu cầu mua chờ xử lý. Nội dung cập nhật sẽ được hiển thị cho người mua.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/P2-04/)).toBeNull();
    expect(screen.queryByText(/Phiên bản #/)).toBeNull();
    expect(await screen.findByTestId('inventory-picker-item-item-2')).toBeTruthy();

    // Expand to combo with item-2 and update title
    fireEvent.press(screen.getByTestId('listing-mode-combo'));
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-2'));
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Tiêu đề đã sửa');
    fireEvent.press(screen.getByTestId('submit-save-listing'));

    await waitFor(() => {
      expect(mockedSellerApi.updateListing).toHaveBeenCalledWith(
        'tin-edit-1',
        expect.objectContaining({
          action: 'KEEP',
          title: 'Tiêu đề đã sửa',
          itemIds: ['item-1', 'item-2'],
          version: 3,
        }),
      );
      // F-18: lưu thành công phải mang `flash` về MyListings để màn hình đích xác nhận.
      expect(mockNavigate).toHaveBeenCalledWith(
        'MyListings',
        expect.objectContaining({ flash: expect.stringContaining('Đã lưu thay đổi') }),
      );
    });
  });

  test('handles 409 VERSION_CONFLICT with reload CTA and supports publishing NHAP draft', async () => {
    mockRouteParams.id = 'tin-conflict';
    mockedSellerApi.fetchSellerListingDetail
      .mockResolvedValueOnce(makeListingDetail({ id: 'tin-conflict', status: 'NHAP', version: 1 }))
      .mockResolvedValueOnce(
        makeListingDetail({
          id: 'tin-conflict',
          status: 'NHAP',
          version: 2,
          title: 'Phiên bản mới nhất từ máy chủ',
        }),
      );

    const conflictErr = Object.assign(new Error('Phiên bản tin đăng đã thay đổi.'), {
      status: 409,
      code: 'VERSION_CONFLICT',
    });
    mockedSellerApi.updateListing
      .mockRejectedValueOnce(conflictErr)
      .mockResolvedValueOnce({
        listing: makeListingDetail({ id: 'tin-conflict', status: 'CONG_KHAI', version: 3 }),
        quota: { ...sampleQuota, activeCount: 2, remaining: 3 },
      });

    render(<EditListingScreen />);
    expect(await screen.findByTestId('submit-publish-draft-listing')).toBeTruthy();
    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();

    fireEvent.press(screen.getByTestId('submit-save-listing'));
    expect(await screen.findByTestId('version-conflict-banner')).toBeTruthy();

    // Reload latest version from server
    fireEvent.press(screen.getByTestId('reload-conflict-button'));
    expect(
      await screen.findByDisplayValue('Phiên bản mới nhất từ máy chủ'),
    ).toBeTruthy();

    // Publish draft immediately using refreshed version 2
    fireEvent.press(screen.getByTestId('submit-publish-draft-listing'));
    await waitFor(() => {
      expect(mockedSellerApi.updateListing).toHaveBeenLastCalledWith(
        'tin-conflict',
        expect.objectContaining({
          action: 'PUBLISH',
          version: 2,
        }),
      );
    });
  });

  test('blocks editing with read-only banner when listing is GIU_CHO', async () => {
    mockRouteParams.id = 'tin-reserved';
    mockedSellerApi.fetchSellerListingDetail.mockResolvedValueOnce(
      makeListingDetail({ id: 'tin-reserved', status: 'GIU_CHO' }),
    );

    render(<EditListingScreen />);

    expect(await screen.findByTestId('listing-readonly-banner')).toBeTruthy();
    expect(screen.getByText(/đang được giữ chỗ trong một giao dịch/)).toBeTruthy();
    expect(screen.getByTestId('listing-title-input').props.editable).toBe(false);
    expect(screen.getByTestId('submit-save-listing').props.accessibilityState.disabled).toBe(true);
  });

  test('allows unchecking an already-selected unavailable item to resolve ITEM_STATUS_CONFLICT', async () => {
    mockRouteParams.id = 'tin-combo-conflict';
    mockedSellerApi.fetchSellerListingDetail.mockResolvedValueOnce(
      makeListingDetail({
        id: 'tin-combo-conflict',
        status: 'CONG_KHAI',
        isCombo: true,
        itemCount: 2,
        version: 4,
        items: [
          {
            id: 'item-1',
            name: 'Giáo trình Nhập môn CNPM',
            condition: 'Mới 95%',
            status: 'KHA_DUNG',
            images: ['https://example.com/item1.jpg'],
          },
          {
            id: 'item-3',
            name: 'Nồi cơm điện mini',
            condition: 'Đang giữ chỗ giao dịch',
            status: 'DANG_GIU',
            images: ['https://example.com/item3.jpg'],
          },
        ],
      }),
    );
    mockedSellerApi.updateListing.mockResolvedValueOnce({
      listing: makeListingDetail({ id: 'tin-combo-conflict', version: 5, isCombo: false, itemCount: 1 }),
      quota: sampleQuota,
    });

    render(<EditListingScreen />);

    const conflictedItem = await screen.findByTestId('inventory-picker-item-item-3');
    expect(conflictedItem.props.accessibilityState.checked).toBe(true);
    expect(conflictedItem.props.accessibilityState.disabled).toBe(false);
    expect(screen.getByText('Đồ vật không còn khả dụng — chạm để bỏ chọn')).toBeTruthy();

    // Uncheck the unavailable item; vì lỗi #6, dòng này biến mất khỏi danh sách
    // (không còn chọn được nên không hiển thị nữa) → kiểm tra bằng việc nó không còn.
    fireEvent.press(conflictedItem);
    await waitFor(() => {
      expect(screen.queryByTestId('inventory-picker-item-item-3')).toBeNull();
    });

    // Switch back to single mode and save cleanly without item-3
    fireEvent.press(screen.getByTestId('listing-mode-single'));
    fireEvent.press(screen.getByTestId('submit-save-listing'));

    await waitFor(() => {
      expect(mockedSellerApi.updateListing).toHaveBeenCalledWith(
        'tin-combo-conflict',
        expect.objectContaining({
          action: 'KEEP',
          itemIds: ['item-1'],
          version: 4,
        }),
      );
    });
  });

  test('shows tailored quota note without "Lưu nháp" promise when editing DA_RUT or HET_HAN with exhausted quota', async () => {
    const fullQuota: ListingQuota = {
      ...sampleQuota,
      activeCount: 5,
      remaining: 0,
      canPublish: false,
    };
    mockRouteParams.id = 'tin-withdrawn';
    mockedSellerApi.fetchListingQuota.mockResolvedValueOnce(fullQuota);
    mockedSellerApi.fetchSellerListingDetail.mockResolvedValueOnce(
      makeListingDetail({ id: 'tin-withdrawn', status: 'DA_RUT', version: 2 }),
    );

    const { unmount } = render(<EditListingScreen />);
    expect(await screen.findByTestId('quota-exhausted-note')).toBeTruthy();
    expect(screen.queryByTestId('quota-exhausted-banner')).toBeNull();
    expect(screen.queryByText(/Lưu nháp/)).toBeNull();
    expect(screen.getByTestId('submit-save-listing').props.accessibilityState.disabled).toBe(false);
    unmount();

    mockRouteParams.id = 'tin-expired';
    mockedSellerApi.fetchListingQuota.mockResolvedValueOnce(fullQuota);
    mockedSellerApi.fetchSellerListingDetail.mockResolvedValueOnce(
      makeListingDetail({ id: 'tin-expired', status: 'HET_HAN', version: 3 }),
    );

    render(<EditListingScreen />);
    expect(await screen.findByTestId('quota-exhausted-note')).toBeTruthy();
    expect(screen.queryByTestId('quota-exhausted-banner')).toBeNull();
    expect(screen.queryByText(/Lưu nháp/)).toBeNull();
  });
});

describe('UC-18 & FR-13: MyListingsScreen', () => {
  const pubListing = makeListingSummary({
    id: 'tin-pub',
    title: 'Giáo trình Giải tích 1',
    status: 'CONG_KHAI',
    version: 2,
  });
  const expiringListing = makeListingSummary({
    id: 'tin-expiring',
    title: 'Đèn bàn LED sắp hết hạn',
    status: 'CONG_KHAI',
    renewalReminderDue: true,
    expiresAt: '2026-11-28T00:00:00Z',
    version: 4,
  });
  const draftListing = makeListingSummary({
    id: 'tin-draft',
    title: 'Combo đồ gia dụng nháp',
    status: 'NHAP',
    isCombo: true,
    isFree: true,
    priceVnd: 0,
    itemCount: 2,
    version: 1,
  });
  const reservedListing = makeListingSummary({
    id: 'tin-reserved',
    title: 'Bàn học đang giữ chỗ',
    status: 'GIU_CHO',
    version: 5,
  });

  test('renders quota summary, filters by status, shows GIU_CHO lock badge, and renews FR-13 reminder', async () => {
    mockedSellerApi.fetchMyListings
      .mockResolvedValueOnce({
        items: [pubListing, expiringListing, draftListing, reservedListing],
        page: 0,
        size: 20,
        totalElements: 4,
        totalPages: 1,
        quota: { ...sampleQuota, activeCount: 3, remaining: 2 },
      })
      .mockResolvedValueOnce({
        items: [draftListing],
        page: 0,
        size: 20,
        totalElements: 1,
        totalPages: 1,
        quota: { ...sampleQuota, activeCount: 3, remaining: 2 },
      });

    mockedSellerApi.renewListing.mockResolvedValueOnce({
      listing: makeListingDetail({
        ...expiringListing,
        renewalReminderDue: false,
        renewalCount: 1,
        version: 5,
      }),
      quota: { ...sampleQuota, activeCount: 3, remaining: 2 },
    });

    render(<MyListingsScreen />);

    expect(await screen.findByText('Đang mở/giữ chỗ: 3 / 5 tin')).toBeTruthy();
    expect(screen.getByTestId('locked-badge-tin-reserved')).toBeTruthy();
    expect(screen.queryByTestId('my-listing-edit-tin-reserved')).toBeNull();
    expect(screen.queryByTestId('my-listing-withdraw-tin-reserved')).toBeNull();
    expect(screen.queryByTestId('my-listing-delete-tin-reserved')).toBeNull();

    // Renewal reminder banner & renew CTA (jargon-free)
    expect(screen.getByTestId('renewal-banner-tin-expiring')).toBeTruthy();
    expect(screen.queryByText(/FR-13/)).toBeNull();
    expect(screen.queryByText('DORM TRADING')).toBeNull();
    fireEvent.press(screen.getByTestId('renew-banner-btn-tin-expiring'));

    await waitFor(() => {
      expect(mockedSellerApi.renewListing).toHaveBeenCalledWith('tin-expiring', 4);
      expect(
        screen.getByText('Đã gia hạn tin "Đèn bàn LED sắp hết hạn" thêm 30 ngày.'),
      ).toBeTruthy();
    });

    // Status filter pill
    fireEvent.press(screen.getByTestId('filter-status-NHAP'));
    await waitFor(() => {
      expect(mockedSellerApi.fetchMyListings).toHaveBeenLastCalledWith({
        status: 'NHAP',
        page: 0,
        size: 20,
      });
    });
  });

  test('confirms withdraw (releasing item & quota) and handles delete + 409 LISTING_HAS_TRANSACTIONS', async () => {
    mockedSellerApi.fetchMyListings.mockResolvedValueOnce({
      items: [pubListing, draftListing],
      page: 0,
      size: 20,
      totalElements: 2,
      totalPages: 1,
      quota: { ...sampleQuota, activeCount: 1, remaining: 4 },
    });

    mockedSellerApi.withdrawListing.mockResolvedValueOnce({
      listing: makeListingDetail({ ...pubListing, status: 'DA_RUT', version: 3 }),
      quota: { ...sampleQuota, activeCount: 0, remaining: 5 },
    });
    mockedSellerApi.deleteListing
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        Object.assign(
          new Error(
            'Tin đăng đã phát sinh lịch sử giao dịch nên không thể xóa vĩnh viễn. Vui lòng dùng chức năng "Rút tin".',
          ),
          { status: 409, code: 'LISTING_HAS_TRANSACTIONS' },
        ),
      );

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      const destructive = buttons?.find((b) => b.style === 'destructive');
      destructive?.onPress?.();
    });

    try {
      render(<MyListingsScreen />);
      expect(await screen.findByTestId('my-listing-card-tin-pub')).toBeTruthy();

      // 1. Delete draft cleanly via overflow ActionSheet
      fireEvent.press(screen.getByTestId('my-listing-more-tin-draft'));
      fireEvent.press(screen.getByTestId('my-listing-delete-tin-draft'));
      expect(alertSpy).toHaveBeenCalledWith(
        'Xác nhận xóa tin',
        expect.stringContaining('Combo đồ gia dụng nháp'),
        expect.any(Array),
      );
      await waitFor(() => {
        expect(mockedSellerApi.deleteListing).toHaveBeenCalledWith('tin-draft', 1);
      });

      // 2. Delete public listing with historical transactions -> 409 LISTING_HAS_TRANSACTIONS
      fireEvent.press(screen.getByTestId('my-listing-more-tin-pub'));
      fireEvent.press(screen.getByTestId('my-listing-delete-tin-pub'));
      expect(
        await screen.findByText(/lịch sử giao dịch.*Rút tin/i),
      ).toBeTruthy();

      // 3. Withdraw public listing instead via overflow ActionSheet -> releases item link & restores quota
      fireEvent.press(screen.getByTestId('my-listing-more-tin-pub'));
      fireEvent.press(screen.getByTestId('my-listing-withdraw-tin-pub'));
      expect(alertSpy).toHaveBeenCalledWith(
        'Xác nhận rút tin',
        expect.stringContaining('giải phóng liên kết'),
        expect.any(Array),
      );
      await waitFor(() => {
        expect(mockedSellerApi.withdrawListing).toHaveBeenCalledWith('tin-pub', 2);
        expect(screen.getByText('Đang mở/giữ chỗ: 0 / 5 tin')).toBeTruthy();
      });
    } finally {
      alertSpy.mockRestore();
    }
  });

  test('publishes draft listing and gates BI_KHOA restricted accounts cleanly', async () => {
    mockedSellerApi.fetchMyListings.mockResolvedValueOnce({
      items: [draftListing],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      quota: sampleQuota,
    });
    mockedSellerApi.publishListing.mockResolvedValueOnce({
      listing: makeListingDetail({ ...draftListing, status: 'CONG_KHAI', version: 2 }),
      quota: { ...sampleQuota, activeCount: 2, remaining: 3 },
    });

    const { unmount } = render(<MyListingsScreen />);
    const publishBtn = await screen.findByTestId('my-listing-publish-tin-draft');
    fireEvent.press(publishBtn);

    await waitFor(() => {
      expect(mockedSellerApi.publishListing).toHaveBeenCalledWith('tin-draft', 1);
      expect(screen.getByText('Đã công khai tin "Combo đồ gia dụng nháp".')).toBeTruthy();
    });
    unmount();

    // Restricted account gating
    mockedSellerApi.fetchMyListings.mockClear();
    setLockedSession();
    render(<MyListingsScreen />);

    expect(await screen.findByTestId('restricted-account-notice')).toBeTruthy();
    expect(mockedSellerApi.fetchMyListings).not.toHaveBeenCalled();
  });

  test('F-16/F-17/F-20: flash từ màn hình trước hiện Toast và không lặp lại sau khi xoá param', async () => {
    mockedSellerApi.fetchMyListings.mockResolvedValue({
      items: [pubListing],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      quota: sampleQuota,
    });

    mockRouteParams.flash = 'Đã lưu thay đổi tin đăng thành công!';
    const { rerender } = render(<MyListingsScreen />);

    expect(await screen.findByTestId('my-listings-toast')).toBeTruthy();
    expect(screen.getByText('Đã lưu thay đổi tin đăng thành công!')).toBeTruthy();
    // F-20: dùng Toast nổi, không phải banner tĩnh đẩy danh sách xuống.
    expect(screen.queryByTestId('my-listings-inline-success')).toBeNull();
    // Xoá param để lần focus sau không hiện lại.
    expect(mockSetParams).toHaveBeenCalledWith({ flash: undefined });

    // F-16: param đã bị xoá thì chuỗi cũ phải được quên → cùng nội dung vẫn hiện lại được.
    mockRouteParams.flash = undefined;
    rerender(<MyListingsScreen />);
    fireEvent.press(screen.getByTestId('my-listings-toast-dismiss'));

    mockRouteParams.flash = 'Đã lưu thay đổi tin đăng thành công!';
    rerender(<MyListingsScreen />);
    expect(await screen.findByText('Đã lưu thay đổi tin đăng thành công!')).toBeTruthy();

    mockRouteParams.flash = undefined;
  });

  test('displays accurate link label in edit mode for items belonging to current listing', async () => {
    const sharedInventory: InventoryItem[] = [
      {
        ...sampleInventory[0],
        id: 'item-only-this',
        ten: 'Quạt mini để bàn',
        linkedListingCount: 1,
      },
      {
        ...sampleInventory[1],
        id: 'item-shared-more',
        ten: 'Đèn bàn chống cận',
        linkedListingCount: 2,
      },
    ];
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce(sharedInventory);

    render(
      <InventoryPickerSection
        selectedItemIds={['item-only-this', 'item-shared-more']}
        onChangeSelectedItemIds={() => {}}
        mode="combo"
        onChangeMode={() => {}}
        currentListingItemIds={['item-only-this', 'item-shared-more']}
        onNavigateToInventoryCreate={() => {}}
      />,
    );

    expect(await screen.findByText('Đang gắn tin này')).toBeTruthy();
    expect(screen.getByText('Đang gắn tin này và 1 tin khác')).toBeTruthy();
  });

  test('does not subtract current listing from linkedListingCount when editing withdrawn or expired listing', async () => {
    const withdrawnInventory: InventoryItem[] = [
      {
        ...sampleInventory[0],
        id: 'item-in-withdrawn-only',
        ten: 'Quạt mini chỉ ở tin đã rút',
        linkedListingCount: 0,
      },
      {
        ...sampleInventory[1],
        id: 'item-in-withdrawn-and-active',
        ten: 'Giá đỡ laptop còn gắn 1 tin công khai',
        linkedListingCount: 1,
      },
    ];
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce(withdrawnInventory);

    render(
      <InventoryPickerSection
        selectedItemIds={['item-in-withdrawn-only', 'item-in-withdrawn-and-active']}
        onChangeSelectedItemIds={() => {}}
        mode="combo"
        onChangeMode={() => {}}
        currentListingItemIds={['item-in-withdrawn-only', 'item-in-withdrawn-and-active']}
        currentListingCountsTowardLinked={false}
        onNavigateToInventoryCreate={() => {}}
      />,
    );

    expect(await screen.findByText('Đang gắn tin này')).toBeTruthy();
    expect(screen.getByText('Đang gắn tin này và 1 tin khác')).toBeTruthy();
  });

  test('CreateListingScreen refreshes quota when backend returns 409 QUOTA_EXCEEDED', async () => {
    setActiveMemberSession();
    const quota4of5: ListingQuota = {
      reputationScore: 100,
      activeCount: 4,
      limit: 5,
      remaining: 1,
      canPublish: true,
      highTierThreshold: 120,
      standardLimit: 5,
      highTierLimit: 10,
    };
    const quota5of5: ListingQuota = {
      ...quota4of5,
      activeCount: 5,
      remaining: 0,
      canPublish: false,
    };
    mockedSellerApi.fetchListingQuota
      .mockResolvedValueOnce(quota4of5)
      .mockResolvedValueOnce(quota5of5);
    mockedSellerApi.fetchReferenceData.mockResolvedValueOnce({
      categories: [...sampleCategories],
      categoryTree: [...sampleCategoryTree],
      locations: [...sampleLocations],
    });
    mockedInventoryApi.fetchInventoryItems.mockResolvedValueOnce([sampleInventory[0]]);

    const quotaErr = Object.assign(
      new Error('Bạn đã đạt hạn mức tin đăng đang mở (5/5). Hãy rút tin cũ hoặc lưu bản nháp.'),
      { status: 409, code: 'QUOTA_EXCEEDED' },
    );
    mockedSellerApi.createListing.mockRejectedValueOnce(quotaErr);

    render(<CreateListingScreen />);
    await screen.findByTestId('inventory-picker-item-item-1');

    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    fireEvent.press(screen.getByTestId('listing-toggle-url-input'));
    fireEvent.changeText(screen.getByTestId('listing-image-url-input'), 'https://example.com/q.jpg');
    fireEvent.press(screen.getByTestId('listing-add-url-btn'));
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Tin chạm mốc 5/5');
    fireEvent.changeText(screen.getByTestId('listing-condition-input'), 'Mới 95%');
    fireEvent.changeText(screen.getByTestId('listing-price-input'), '80000');
    fireEvent.press(screen.getByTestId('category-chip-DO_GIA_DUNG'));
    fireEvent.changeText(screen.getByTestId('listing-description-input'), 'Mô tả đầy đủ');
    fireEvent.press(screen.getByTestId('location-chip-KTX_KHU_A'));
    fireEvent.press(screen.getByTestId('submit-publish-listing'));

    expect(await screen.findByTestId('quota-conflict-banner')).toBeTruthy();
    await waitFor(() => {
      expect(mockedSellerApi.fetchListingQuota).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('5 / 5 tin')).toBeTruthy();
  });

  test('vuốt để làm mới tải lại hạn mức + danh mục/khu vực + kho đồ mà không mất dữ liệu form (lỗi #22)', async () => {
    mockedSellerApi.fetchListingQuota
      .mockResolvedValueOnce({ ...sampleQuota })
      .mockResolvedValueOnce({ ...sampleQuota, activeCount: 3, remaining: 2 });
    mockedSellerApi.fetchReferenceData
      .mockResolvedValueOnce({
        categories: [...sampleCategories],
        categoryTree: [...sampleCategoryTree],
        locations: [...sampleLocations],
      })
      .mockResolvedValueOnce({
        categories: [...sampleCategories],
        categoryTree: [...sampleCategoryTree],
        locations: [...sampleLocations],
      });
    mockedInventoryApi.fetchInventoryItems
      .mockResolvedValue([...sampleInventory])
      .mockResolvedValueOnce([...sampleInventory])
      .mockResolvedValueOnce([...sampleInventory]);

    render(<CreateListingScreen />);
    expect(await screen.findByText('Đang mở/giữ chỗ: 1 / 5 tin')).toBeTruthy();
    expect(await screen.findByTestId('inventory-picker-item-item-1')).toBeTruthy();

    // Người dùng đang nhập dở form.
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Tiêu đề đang nhập dở');

    expect(mockedInventoryApi.fetchInventoryItems).toHaveBeenCalledTimes(1);
    expect(mockedSellerApi.fetchReferenceData).toHaveBeenCalledTimes(1);

    // Lỗi #22: làm mới bằng cách VUỐT XUỐNG ở đỉnh form, không phải bấm nút.
    const refreshControl = screen.UNSAFE_getByType(RefreshControl);
    await act(async () => {
      await refreshControl.props.onRefresh();
    });

    expect(await screen.findByText('Đang mở/giữ chỗ: 3 / 5 tin')).toBeTruthy();
    await waitFor(() => {
      expect(mockedSellerApi.fetchListingQuota).toHaveBeenCalledTimes(2);
      expect(mockedInventoryApi.fetchInventoryItems).toHaveBeenCalledTimes(2);
      expect(mockedSellerApi.fetchReferenceData).toHaveBeenCalledTimes(2);
    });
    // Bắt buộc bỏ qua cache danh mục/khu vực, nếu không vuốt chỉ là danh nghĩa.
    expect(mockedSellerApi.fetchReferenceData).toHaveBeenLastCalledWith({ force: true });
    // Sau khi tải xong, vòng xoay phải tắt.
    expect(refreshControl.props.refreshing).toBe(false);
    // Không còn nút "Làm mới" nào trong form.
    expect(screen.queryByTestId('refresh-form-data')).toBeNull();

    // Dữ liệu đã nhập vẫn nguyên vẹn vì form không remount.
    expect(screen.getByTestId('listing-title-input').props.value).toBe('Tiêu đề đang nhập dở');
    expect(screen.getByText('Đã chọn 1 món · Tin đơn')).toBeTruthy();
  });

  test('FR-13: MyListingsScreen exposes both Gia hạn and Công khai lại for HET_HAN listing', async () => {
    const expiredListing = makeListingSummary({
      id: 'tin-expired-1',
      title: 'Quạt đứng Senko đã hết hạn',
      status: 'HET_HAN',
      version: 3,
    });
    mockedSellerApi.fetchMyListings.mockResolvedValueOnce({
      items: [expiredListing],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      quota: sampleQuota,
    });
    mockedSellerApi.publishListing.mockResolvedValueOnce({
      listing: makeListingDetail({ ...expiredListing, status: 'CONG_KHAI', version: 4 }),
      quota: { ...sampleQuota, activeCount: 2, remaining: 3 },
    });

    render(<MyListingsScreen />);
    expect(await screen.findByTestId('my-listing-renew-tin-expired-1')).toBeTruthy();

    fireEvent.press(screen.getByTestId('my-listing-more-tin-expired-1'));
    expect(screen.getByTestId('action-sheet-renew-tin-expired-1')).toBeTruthy();
    const republishOption = screen.getByTestId('action-sheet-publish-tin-expired-1');
    fireEvent.press(republishOption);

    await waitFor(() => {
      expect(mockedSellerApi.publishListing).toHaveBeenCalledWith('tin-expired-1', 3);
      expect(
        screen.getByText('Đã công khai tin "Quạt đứng Senko đã hết hạn".'),
      ).toBeTruthy();
    });
  });

  test('CreateListingScreen quick condition and price preset chips fill inputs cleanly', async () => {
    render(<CreateListingScreen />);
    expect(await screen.findByTestId('form-readiness-strip')).toBeTruthy();

    // Lỗi #8: ô Giá bán chỉ có dòng helper khi thật sự có chữ, nếu không thì
    // hàng chip 30k/50k bị đẩy cách ô nhập ~39dp nhìn rất rời.
    expect(screen.queryByTestId('listing-price-input-message')).toBeNull();

    fireEvent.press(screen.getByTestId('condition-preset-Mới 95%'));
    expect(screen.getByTestId('listing-condition-input').props.value).toBe('Mới 95%');

    fireEvent.press(screen.getByTestId('price-preset-100000'));
    expect(screen.getByTestId('listing-price-input').props.value).toBe('100000');

    // Nhập giá > 0 -> helper "Hiển thị: ..." xuất hiện, khối helper vẫn hoạt động.
    expect(screen.getByTestId('listing-price-input-message')).toBeTruthy();
  });

  test('chặn thoát màn đăng tin khi còn thay đổi chưa lưu (lỗi #3)', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    render(<CreateListingScreen />);
    await screen.findByTestId('form-readiness-strip');

    // Form còn sạch: bấm back phải đi luôn, không hỏi.
    const cleanAttempt = emitBeforeRemoveEvent();
    expect(cleanAttempt.prevented).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();

    // Nhập tiêu đề -> form dirty.
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Tủ lạnh cũ');

    const dirtyAttempt = emitBeforeRemoveEvent();
    expect(dirtyAttempt.prevented).toBe(true);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toBe('Bỏ thay đổi?');

    // Chọn "Thoát" -> cho rời đi và chỉ dispatch đúng một lần.
    const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    const exitButton = buttons.find((b) => b.text === 'Thoát');
    expect(exitButton).toBeTruthy();
    act(() => {
      exitButton?.onPress?.();
    });
    expect(mockDispatch).toHaveBeenCalledTimes(1);

    alertSpy.mockRestore();
  });

  test('F-14: không chặn điều hướng cưỡng bức RESET (hết phiên / khoá tài khoản)', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    render(<CreateListingScreen />);
    await screen.findByTestId('form-readiness-strip');

    // Form dirty thì GO_BACK vẫn bị hỏi...
    fireEvent.changeText(screen.getByTestId('listing-title-input'), 'Tủ lạnh cũ');
    expect(emitBeforeRemoveEvent('GO_BACK').prevented).toBe(true);
    expect(alertSpy).toHaveBeenCalledTimes(1);

    // ...nhưng RESET (hệ thống đẩy về Login) phải đi thẳng, không hỏi lại.
    const resetAttempt = emitBeforeRemoveEvent('RESET');
    expect(resetAttempt.prevented).toBe(false);
    expect(alertSpy).toHaveBeenCalledTimes(1);

    alertSpy.mockRestore();
  });

  test('F-09: ô giá chỉ nhận chữ số, `00` hiểu là tặng miễn phí và vẫn sửa tiếp được', async () => {
    render(<CreateListingScreen />);
    await screen.findByTestId('form-readiness-strip');

    const priceInput = () => screen.getByTestId('listing-price-input');

    // Chữ/ký tự lạ bị loại, số 0 vô nghĩa ở đầu bị bỏ.
    fireEvent.changeText(priceInput(), '1a2b0000đ');
    expect(priceInput().props.value).toBe('120000');
    expect(priceInput().props.editable).toBe(true);
    expect(screen.queryByTestId('free-price-banner')).toBeNull();

    // `00` = 0đ -> bật chế độ tặng miễn phí.
    fireEvent.changeText(priceInput(), '00');
    expect(screen.getByTestId('free-price-banner')).toBeTruthy();
    expect(priceInput().props.value).toBe('0');

    // F-09: trước đây ô bị khoá `editable={false}` khi isFree -> không Backspace được.
    expect(priceInput().props.editable).toBe(true);

    // Gõ giá trị khác 0 -> tự bỏ chế độ tặng.
    fireEvent.changeText(priceInput(), '50000');
    expect(screen.queryByTestId('free-price-banner')).toBeNull();
    expect(priceInput().props.value).toBe('50000');
  });

  test('F-28/F-19: đổi sang danh mục không phải giáo trình thì xoá dữ liệu giáo trình vừa nhập', async () => {
    render(<CreateListingScreen />);
    await screen.findByTestId('inventory-picker-item-item-1');

    // Chọn danh mục giáo trình -> panel tự mở.
    fireEvent.press(screen.getByTestId('category-chip-GT_DAI_CUONG'));
    expect(screen.getByTestId('textbook-fields-section')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('listing-course-code-input'), 'SE100');
    fireEvent.changeText(screen.getByTestId('listing-course-name-input'), 'Nhập môn CNPM');
    fireEvent.changeText(screen.getByTestId('listing-author-input'), 'Nguyễn Văn A');
    expect(screen.getByTestId('listing-course-code-input').props.value).toBe('SE100');

    // Đổi sang danh mục khác -> panel thu gọn và dữ liệu không còn bị gửi ngầm.
    fireEvent.press(screen.getByTestId('category-chip-DO_GIA_DUNG'));
    expect(screen.queryByTestId('textbook-fields-section')).toBeNull();

    // Mở lại panel bằng link "Thêm thông tin giáo trình" -> các ô đã được xoá trắng.
    fireEvent.press(screen.getByTestId('add-textbook-link'));
    expect(screen.getByTestId('listing-course-code-input').props.value).toBe('');
    expect(screen.getByTestId('listing-course-name-input').props.value).toBe('');
    expect(screen.getByTestId('listing-author-input').props.value).toBe('');
  });

  test('sellerStore loadMyListings ignores stale out-of-order responses when rapidly switching tabs', async () => {
    let resolveTabA!: (val: {
      items: ListingSummary[];
      page: number;
      size: number;
      totalElements: number;
      totalPages: number;
      quota: ListingQuota;
    }) => void;
    let resolveTabB!: (val: {
      items: ListingSummary[];
      page: number;
      size: number;
      totalElements: number;
      totalPages: number;
      quota: ListingQuota;
    }) => void;

    mockedSellerApi.fetchMyListings
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTabA = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTabB = resolve;
          }),
      );

    const pA = useSellerListings.getState().loadMyListings({ status: 'CONG_KHAI' });
    const pB = useSellerListings.getState().loadMyListings({ status: 'NHAP' });

    // Tab B resolves first, then stale Tab A resolves later
    resolveTabB({
      items: [draftListing],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      quota: sampleQuota,
    });
    await pB;

    resolveTabA({
      items: [pubListing],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      quota: sampleQuota,
    });
    await pA;

    expect(useSellerListings.getState().myListings).toHaveLength(1);
    expect(useSellerListings.getState().myListings[0].id).toBe('tin-draft');
    expect(useSellerListings.getState().statusFilter).toBe('NHAP');
  });

  test('MyListingsScreen switches KPI label when filtered and disables HET_HAN renew at 5/5 quota while keeping CONG_KHAI renewal enabled', async () => {
    const expiredListing = makeListingSummary({
      id: 'tin-expired-quota',
      title: 'Bàn gấp hết hạn khi đủ hạn mức',
      status: 'HET_HAN',
      version: 2,
    });
    const fullQuota: ListingQuota = {
      ...sampleQuota,
      activeCount: 5,
      remaining: 0,
      canPublish: false,
    };

    mockedSellerApi.fetchMyListings
      .mockResolvedValueOnce({
        items: [expiringListing, expiredListing],
        page: 0,
        size: 20,
        totalElements: 2,
        totalPages: 1,
        quota: fullQuota,
      })
      .mockResolvedValueOnce({
        items: [],
        page: 0,
        size: 20,
        totalElements: 0,
        totalPages: 0,
        quota: fullQuota,
      });

    render(<MyListingsScreen />);

    // Unfiltered ALL tab shows "Tổng tin"
    expect(await screen.findByText('Tổng tin')).toBeTruthy();

    // Active CONG_KHAI listing nearing expiry can still be renewed at 5/5 (does not consume new slot)
    expect(
      screen.getByTestId('renew-banner-btn-tin-expiring').props.accessibilityState?.disabled,
    ).not.toBe(true);

    // Expired HET_HAN listing cannot be renewed when quota is 5/5 (would reopen a new active slot)
    expect(
      screen.getByTestId('my-listing-renew-tin-expired-quota').props.accessibilityState.disabled,
    ).toBe(true);
    fireEvent.press(screen.getByTestId('my-listing-more-tin-expired-quota'));
    expect(
      screen.getByTestId('action-sheet-renew-tin-expired-quota').props.accessibilityState.disabled,
    ).toBe(true);
    expect(
      screen.getByTestId('action-sheet-publish-tin-expired-quota').props.accessibilityState.disabled,
    ).toBe(true);
    fireEvent.press(screen.getByTestId('my-listing-action-sheet-cancel'));

    // Switching to NHAP filter changes middle KPI label to "Trong mục này"
    fireEvent.press(screen.getByTestId('filter-status-NHAP'));
    expect(await screen.findByText('Trong mục này')).toBeTruthy();
  });

  test('CreateListingScreen combo readiness step requires 2 items before counting Đồ vật as done', async () => {
    render(<CreateListingScreen />);
    await screen.findByTestId('inventory-picker-item-item-1');

    // Switch to combo mode
    fireEvent.press(screen.getByTestId('listing-mode-combo'));
    expect(screen.getByText('0/4 mục')).toBeTruthy();

    // Selecting 1 item in combo mode must NOT mark Đồ vật complete
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    expect(screen.getByText('0/4 mục')).toBeTruthy();

    // Selecting 2nd item completes the Đồ vật step
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-2'));
    expect(screen.getByText('1/4 mục')).toBeTruthy();
  });
});

describe('Hồi quy: cuộn tới ô lỗi đầu tiên, tự chuyển Combo, tab Đã kết thúc', () => {
  test('lỗi #15: cuộn tới đúng ô lỗi đầu tiên thay vì luôn nhảy về đầu trang', async () => {
    const scrollSpy = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    try {
      render(<CreateListingScreen />);
      // Chọn sẵn 1 món để `itemIds` không còn là lỗi đầu tiên → tiêu đề đứng đầu.
      fireEvent.press(await screen.findByTestId('inventory-picker-item-item-1'));
      expect(screen.getByTestId('inventory-selection-summary')).toHaveTextContent(
        /Đã chọn 1 món/,
      );

      // Mô phỏng toạ độ đo được: section "Thông tin chi tiết" ở y=900, tiêu đề ở y=40.
      fireLayoutOnAncestor('listing-title-input', 900, 1); // section details
      fireLayoutOnAncestor('listing-title-input', 40, 0); // wrapper tiêu đề

      scrollSpy.mockClear();
      fireEvent.press(screen.getByTestId('submit-publish-listing'));

      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalledWith({ y: 900 + 40 - 12, animated: true });
      });
    } finally {
      scrollSpy.mockRestore();
    }
  });

  test('lỗi #15: chưa đo được layout thì lùi về cuộn đầu trang', async () => {
    const scrollSpy = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    try {
      render(<CreateListingScreen />);
      fireEvent.press(await screen.findByTestId('inventory-picker-item-item-1'));

      scrollSpy.mockClear();
      fireEvent.press(screen.getByTestId('submit-publish-listing'));

      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalledWith({ y: 0, animated: true });
      });
    } finally {
      scrollSpy.mockRestore();
    }
  });

  test('lỗi #13: chọn món thứ hai khi đang ở Tin đơn thì tự chuyển sang Combo và giữ cả hai', async () => {
    function Harness() {
      const [ids, setIds] = React.useState<string[]>([]);
      const [mode, setMode] = React.useState<InventoryPickerMode>('single');
      return (
        <InventoryPickerSection
          selectedItemIds={ids}
          onChangeSelectedItemIds={setIds}
          mode={mode}
          onChangeMode={setMode}
          onNavigateToInventoryCreate={jest.fn()}
        />
      );
    }

    render(<Harness />);
    await screen.findByTestId('inventory-picker-item-item-1');

    fireEvent.press(screen.getByTestId('inventory-picker-item-item-1'));
    expect(screen.getByTestId('inventory-selection-summary')).toHaveTextContent(
      'Đã chọn 1 món · Tin đơn',
    );

    // Bấm món thứ hai: không được thay thế món đầu, mà chuyển sang Combo.
    fireEvent.press(screen.getByTestId('inventory-picker-item-item-2'));
    expect(screen.getByTestId('inventory-selection-summary')).toHaveTextContent(
      'Đã chọn 2 món · Combo',
    );
    expect(screen.getByTestId('listing-mode-combo').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('inventory-picker-item-item-1').props.accessibilityState.checked).toBe(
      true,
    );
    expect(screen.getByTestId('inventory-picker-item-item-2').props.accessibilityState.checked).toBe(
      true,
    );
  });

  test('lỗi #24: tab "Đã kết thúc" gọi API với KET_THUC và không cảnh báo đồ vật không khả dụng', async () => {
    const finished = makeListingSummary({
      id: 'tin-done',
      title: 'Tủ lạnh đã bán',
      status: 'KET_THUC',
      hasUnavailableItems: true,
    });
    mockedSellerApi.fetchMyListings.mockResolvedValue({
      items: [finished],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      quota: sampleQuota,
    });

    render(<MyListingsScreen />);
    await screen.findByTestId('my-listing-card-tin-done');

    fireEvent.press(screen.getByTestId('filter-status-KET_THUC'));

    await waitFor(() => {
      expect(mockedSellerApi.fetchMyListings).toHaveBeenLastCalledWith({
        status: 'KET_THUC',
        page: 0,
        size: 20,
      });
    });

    expect(screen.getByTestId('my-listing-status-tin-done')).toHaveTextContent('Đã kết thúc');
    // Tin đã kết thúc thì cảnh báo "đồ vật đang được giữ ở tin khác" là vô nghĩa.
    expect(screen.queryByTestId('unavailable-items-tin-done')).toBeNull();
  });
});
