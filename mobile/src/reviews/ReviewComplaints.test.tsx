import React from 'react';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { api, apiMultipart, ApiError, RestrictedAccountError } from '../api/client';
import { useSession, type User } from '../auth/session';
import * as imagePicker from '../media/imagePicker';
import MyReviewsScreen from '../screens/MyReviewsScreen';
import ProfileScreen from '../screens/ProfileScreen';
import ReviewComplaintScreen from '../screens/ReviewComplaintScreen';
import type {
  ComplaintReason,
  ReviewComplaintCase,
  ReviewComplaintRouteParams,
  SupplementalRequestItem,
} from './types';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockAddListener = jest.fn(() => () => {});
let mockRouteParams: Record<string, unknown> = {};

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native') as Record<string, unknown>;
  return {
    ...actual,
    useNavigation: () => ({
      navigate: mockNavigate,
      goBack: mockGoBack,
      addListener: mockAddListener,
    }),
    useRoute: () => ({
      params: mockRouteParams,
    }),
  };
});

jest.mock('../api/client', () => {
  const actual = jest.requireActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    api: jest.fn(),
    apiMultipart: jest.fn(),
  };
});

jest.mock('../media/imagePicker', () => {
  const actual = jest.requireActual<typeof import('../media/imagePicker')>('../media/imagePicker');
  return {
    ...actual,
    pickImagesFromLibrary: jest.fn(),
    takePhotoWithCamera: jest.fn(),
  };
});

const mockedApi = api as unknown as jest.Mock<(path: string, init?: RequestInit) => Promise<unknown>>;
const mockedApiMultipart = jest.mocked(apiMultipart);
const mockedPick = imagePicker.pickImagesFromLibrary as unknown as jest.Mock<
  (remaining: number) => Promise<imagePicker.PickableImageAsset[]>
>;

const sellerUser: User = {
  id: 'seller-1',
  name: 'Trần Lan Anh',
  email: 'lananh@uit.edu.vn',
  studentId: '22520999',
  role: 'member',
  roles: ['MEMBER'],
  emailVerified: true,
  profileApproved: true,
  accountStatus: 'HOAT_DONG',
};

const lockedSeller: User = {
  ...sellerUser,
  roles: [],
  accountStatus: 'BI_KHOA',
  restriction: {
    accountStatus: 'BI_KHOA',
    lockType: 'KHOA_TAM_THOI',
    reason: 'Điểm uy tín giảm sau đánh giá.',
    lockedUntil: null,
    appealable: false,
    reputationScore: 50,
    message: 'Tài khoản đang bị khóa tạm thời.',
  },
};

const buyerRequest: SupplementalRequestItem = {
  id: 'sup-buyer',
  caseType: 'DANH_GIA',
  caseId: 'rev-buyer',
  recipientId: 'buyer-1',
  recipientRole: 'NGUOI_MUA',
  requestNote: 'Vui lòng bổ sung ảnh tình trạng bàn khi nhận.',
  responseNote: null,
  status: 'CHO_PHAN_HOI',
  createdAt: '2026-11-28T08:10:00Z',
  respondedAt: null,
};

const sampleReasons: ComplaintReason[] = [
  { code: 'SAI_SU_THAT', label: 'Nội dung đánh giá sai sự thật', description: 'Không đúng thực tế.' },
  { code: 'AC_Y_XUC_PHAM', label: 'Đánh giá ác ý / Ngôn từ xúc phạm', description: 'Công kích cá nhân.' },
];

const sampleReceivedReview: ReviewComplaintCase = {
  reviewId: 'rev-1',
  transactionId: 'tx-1',
  listingId: 'list-1',
  listingTitle: 'Bàn học gấp gọn KTX',
  buyerId: 'buyer-1',
  buyerName: 'Nguyễn Minh Quân',
  stars: 1,
  comment: 'Bàn bị gãy chân',
  status: 'CHAP_NHAN',
  version: 2,
  editLocked: false,
  appliedScoreDelta: -5,
  createdAt: '2026-11-26T08:00:00Z',
  publishedAt: '2026-11-26T08:00:00Z',
  complaintDeadline: '2026-12-03T08:00:00Z',
  daysRemainingToComplain: 5,
  canComplain: true,
  complaint: null,
  pendingSupplementalRequests: [],
};

function setComplaintParams(params: Omit<ReviewComplaintRouteParams, 'viewerId'>) {
  mockRouteParams = { viewerId: sellerUser.id, ...params };
}

describe('P3-05 Mobile: Khiếu nại Đánh giá (UC-33) & Xem kết quả kiểm duyệt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedApi.mockReset();
    mockedApiMultipart.mockReset();
    mockedPick.mockReset();
    useSession.setState({
      token: 'seller-jwt',
      user: sellerUser,
      loading: false,
      restriction: null,
      restrictionDismissed: false,
    });
    mockRouteParams = {};
  });

  test('UC-33: A locked verified seller can attach evidence and submit while restriction stays visible', async () => {
    useSession.setState({ user: lockedSeller, restriction: lockedSeller.restriction });
    setComplaintParams({
      reviewId: 'rev-1',
      reviewVersion: 2,
      listingTitle: 'Bàn học gấp gọn KTX',
      buyerName: 'Nguyễn Minh Quân',
      stars: 1,
      comment: 'Bàn bị gãy chân',
      daysRemaining: 5,
    });

    mockedApi
      .mockResolvedValueOnce({ items: sampleReasons })
      .mockResolvedValueOnce({ conversations: [] })
      .mockResolvedValueOnce({
        id: 'cmp-1',
        reviewId: 'rev-1',
        reviewVersion: 2,
        reasonCode: 'SAI_SU_THAT',
        reasonLabel: 'Nội dung đánh giá sai sự thật',
        description: 'Bàn còn nguyên vẹn lúc bàn giao.',
        status: 'CHO_XU_LY',
        conclusion: null,
        moderationRationale: null,
        imageEvidenceCount: 1,
        hasChatLog: false,
        supplementalStatus: null,
        createdAt: '2026-11-28T08:00:00Z',
        resolvedAt: null,
        withdrawnAt: null,
        idempotentReplay: false,
      });

    mockedApiMultipart.mockResolvedValueOnce({
      items: [{ id: 'ev-rev-1', originalFilename: 'handover.jpg', contentType: 'image/jpeg', sizeBytes: 15000 }],
    });

    mockedPick.mockResolvedValueOnce([
      { uri: 'file:///handover.jpg', fileName: 'handover.jpg', mimeType: 'image/jpeg', fileSize: 15000 },
    ]);

    render(<ReviewComplaintScreen />);
    await screen.findByTestId('complaint-reason-SAI_SU_THAT');
    expect(screen.getByTestId('restricted-account-notice')).toBeTruthy();

    // Empty submit shows both validation errors
    fireEvent.press(screen.getByTestId('complaint-submit-button'));
    expect(screen.getByTestId('complaint-reason-error')).toBeTruthy();
    expect(screen.getByTestId('complaint-content-error')).toBeTruthy();

    fireEvent.press(screen.getByTestId('complaint-reason-SAI_SU_THAT'));
    fireEvent.changeText(
      screen.getByTestId('complaint-description-input'),
      'Bàn còn nguyên vẹn lúc bàn giao.',
    );
    fireEvent.press(screen.getByTestId('complaint-pick-image-button'));
    await screen.findByTestId('complaint-evidence-0');
    expect(mockedApiMultipart).toHaveBeenCalledWith('/review-complaints/evidence', expect.any(Function));

    fireEvent.press(screen.getByTestId('complaint-submit-button'));
    await screen.findByTestId('complaint-success-view');

    const postCall = mockedApi.mock.calls.find(([p]) => p === '/review-complaints');
    const body = JSON.parse(String(postCall?.[1]?.body));
    expect(body.reviewId).toBe('rev-1');
    expect(body.expectedReviewVersion).toBe(2);
    expect(body.reasonCode).toBe('SAI_SU_THAT');
    expect(body.evidenceIds).toEqual(['ev-rev-1']);
    expect(useSession.getState().restriction).toEqual(lockedSeller.restriction);
    expect(useSession.getState().user?.roles).toEqual([]);
  });

  test('UC-33 §3.3: Retries with the same draft and clientRequestId after bearer rotation', async () => {
    setComplaintParams({
      reviewId: 'rev-1',
      reviewVersion: 2,
      listingTitle: 'Bàn học gấp gọn KTX',
      buyerName: 'Nguyễn Minh Quân',
      stars: 1,
      daysRemaining: 5,
    });

    mockedApi
      .mockResolvedValueOnce({ items: sampleReasons })
      .mockResolvedValueOnce({ conversations: [] })
      .mockRejectedValueOnce(new ApiError(503, 'Hệ thống bận.', 'MODERATION_UNAVAILABLE'))
      .mockResolvedValueOnce({
        id: 'cmp-retry',
        reviewId: 'rev-1',
        reviewVersion: 2,
        reasonCode: 'AC_Y_XUC_PHAM',
        reasonLabel: 'Đánh giá ác ý / Ngôn từ xúc phạm',
        description: 'Nội dung công kích.',
        status: 'CHO_XU_LY',
        conclusion: null,
        moderationRationale: null,
        imageEvidenceCount: 0,
        hasChatLog: false,
        supplementalStatus: null,
        createdAt: '2026-11-28T08:05:00Z',
        resolvedAt: null,
        withdrawnAt: null,
        idempotentReplay: false,
      });

    render(<ReviewComplaintScreen />);
    await screen.findByTestId('complaint-reason-AC_Y_XUC_PHAM');

    fireEvent.press(screen.getByTestId('complaint-reason-AC_Y_XUC_PHAM'));
    fireEvent.changeText(screen.getByTestId('complaint-description-input'), 'Nội dung công kích.');
    fireEvent.press(screen.getByTestId('complaint-submit-button'));

    await screen.findByTestId('complaint-submit-error');
    expect(screen.getByDisplayValue('Nội dung công kích.')).toBeTruthy();
    act(() => useSession.setState({ token: 'rotated-bearer' }));
    expect(screen.getByDisplayValue('Nội dung công kích.')).toBeTruthy();

    fireEvent.press(screen.getByTestId('complaint-submit-button'));
    await screen.findByTestId('complaint-success-view');

    const posts = mockedApi.mock.calls.filter(([p]) => p === '/review-complaints');
    expect(posts).toHaveLength(2);
    expect(JSON.parse(String(posts[0][1]?.body)).clientRequestId).toBe(
      JSON.parse(String(posts[1][1]?.body)).clientRequestId,
    );
  });

  test('MyReviewsScreen navigates to ReviewComplaint, withdraws pending complaint, and responds to supplemental request', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      const destructive = buttons?.find((b) => b.style === 'destructive');
      destructive?.onPress?.();
    });

    const reviewWithPendingComplaint: ReviewComplaintCase = {
      ...sampleReceivedReview,
      reviewId: 'rev-2',
      canComplain: false,
      complaint: {
        id: 'cmp-open',
        reviewId: 'rev-2',
        reviewVersion: 1,
        reasonCode: 'SAI_SU_THAT',
        reasonLabel: 'Nội dung đánh giá sai sự thật',
        description: 'Đã gửi ảnh.',
        status: 'CHO_XU_LY',
        conclusion: null,
        moderationRationale: null,
        imageEvidenceCount: 1,
        hasChatLog: false,
        supplementalStatus: 'CHO_BO_SUNG',
        createdAt: '2026-11-28T08:00:00Z',
        resolvedAt: null,
        withdrawnAt: null,
        idempotentReplay: false,
      },
      pendingSupplementalRequests: [
        {
          id: 'sup-1',
          caseType: 'KHIEU_NAI',
          caseId: 'cmp-open',
          recipientId: 'seller-1',
          recipientRole: 'NGUOI_BAN',
          requestNote: 'Vui lòng cung cấp thêm thông tin giờ hẹn.',
          responseNote: null,
          status: 'CHO_PHAN_HOI',
          createdAt: '2026-11-28T08:10:00Z',
          respondedAt: null,
        },
      ],
    };

    mockedApi
      .mockResolvedValueOnce({ items: [sampleReceivedReview, reviewWithPendingComplaint] })
      .mockResolvedValueOnce({ id: 'sup-1', status: 'DA_PHAN_HOI' })
      .mockResolvedValueOnce({
        items: [sampleReceivedReview, { ...reviewWithPendingComplaint, pendingSupplementalRequests: [] }],
      })
      .mockResolvedValueOnce({ id: 'cmp-open', status: 'DA_RUT' })
      .mockResolvedValueOnce({ items: [sampleReceivedReview] });

    render(<MyReviewsScreen />);
    await screen.findByTestId('complain-review-rev-1');

    // Open complaint form
    fireEvent.press(screen.getByTestId('complain-review-rev-1'));
    expect(mockNavigate).toHaveBeenCalledWith(
      'ReviewComplaint',
      expect.objectContaining({ reviewId: 'rev-1', reviewVersion: 2 }),
    );

    // Respond to supplemental request
    fireEvent.changeText(screen.getByTestId('supplemental-input-sup-1'), 'Gặp lúc 14h tại sảnh KTX A.');
    fireEvent.press(screen.getByTestId('supplemental-send-sup-1'));
    await waitFor(() => {
      expect(mockedApi).toHaveBeenCalledWith(
        '/review-complaints/supplemental/sup-1/respond',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    await waitFor(() => expect(screen.queryByTestId('supplemental-req-sup-1')).toBeNull());

    // Withdraw pending complaint
    fireEvent.press(screen.getByTestId('withdraw-complaint-cmp-open'));
    await waitFor(() => {
      expect(mockedApi).toHaveBeenCalledWith(
        '/review-complaints/cmp-open/withdraw',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    alertSpy.mockRestore();
  });

  test('a buyer can reply to an assigned CHO_XET request with an image alone and retry a failed send', async () => {
    useSession.setState({ user: { ...sellerUser, id: 'buyer-1' } });
    mockedApi
      .mockResolvedValueOnce({
        items: [{
          ...sampleReceivedReview,
          reviewId: 'rev-buyer',
          viewerRole: 'BUYER',
          status: 'CHO_XET',
          publishedAt: null,
          canComplain: false,
          pendingSupplementalRequests: [buyerRequest],
        } satisfies ReviewComplaintCase],
      })
      .mockRejectedValueOnce(new ApiError(503, 'Chưa thể ghi nhận phản hồi.', 'MODERATION_UNAVAILABLE'))
      .mockResolvedValueOnce({ ...buyerRequest, status: 'DA_PHAN_HOI' })
      .mockResolvedValueOnce({ items: [] });
    mockedPick.mockResolvedValueOnce([
      { uri: 'file:///received.png', fileName: 'received.png', mimeType: 'image/png', fileSize: 128 },
    ]);
    mockedApiMultipart.mockResolvedValueOnce({
      items: [{ id: 'uploaded-proof', originalFilename: 'received.png' }],
    });

    render(<MyReviewsScreen />);
    await screen.findByText('Chờ kiểm duyệt');
    expect(screen.getByText('Vui lòng bổ sung ảnh tình trạng bàn khi nhận.')).toBeTruthy();
    expect(screen.queryByTestId('complain-review-rev-buyer')).toBeNull();
    fireEvent.press(screen.getByTestId('supplemental-send-sup-buyer'));
    expect(screen.getByText('Vui lòng nhập phản hồi hoặc đính kèm ít nhất một ảnh bổ sung.')).toBeTruthy();

    fireEvent.press(screen.getByTestId('supplemental-pick-images-sup-buyer'));
    await screen.findByText('received.png');
    fireEvent.press(screen.getByTestId('supplemental-send-sup-buyer'));
    await screen.findByText('Chưa thể ghi nhận phản hồi.');
    expect(screen.getByText('received.png')).toBeTruthy();
    fireEvent.press(screen.getByTestId('supplemental-send-sup-buyer'));
    await screen.findByTestId('reviews-notice');
    expect(screen.queryByTestId('supplemental-req-sup-buyer')).toBeNull();
    const replies = mockedApi.mock.calls.filter(([path]) =>
      path === '/review-complaints/supplemental/sup-buyer/respond',
    );
    expect(replies.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { responseNote: '', evidenceIds: ['uploaded-proof'] },
      { responseNote: '', evidenceIds: ['uploaded-proof'] },
    ]);
  });

  test('a seller can view the assigned unpublished case without seeing its private review', async () => {
    mockedApi.mockResolvedValueOnce({
      items: [{
        ...sampleReceivedReview,
        viewerRole: 'SELLER',
        status: 'CHO_XET',
        pendingSupplementalRequests: [{
          ...buyerRequest,
          recipientRole: 'NGUOI_BAN',
          recipientId: 'seller-1',
        }],
      } satisfies ReviewComplaintCase],
    });
    render(<MyReviewsScreen />);
    await screen.findByTestId('supplemental-req-sup-buyer');
    expect(screen.getByText('Chờ kiểm duyệt')).toBeTruthy();
    expect(screen.queryByText('“Bàn bị gãy chân”')).toBeNull();
    expect(screen.queryByText('1/5 sao')).toBeNull();
    expect(screen.queryByTestId('complain-review-rev-1')).toBeNull();
  });

  test('a verified locked profile exposes the review flow even if profile loading fails', async () => {
    useSession.setState({ user: lockedSeller, restriction: lockedSeller.restriction });
    mockedApi.mockRejectedValue(new ApiError(503, 'Không thể tải hồ sơ.'));

    render(<ProfileScreen />);
    fireEvent.press(await screen.findByTestId('profile-locked-shortcut-reviews'));
    expect(mockNavigate).toHaveBeenCalledWith('MyReviews');
    expect(screen.getByTestId('restricted-account-notice')).toBeTruthy();
    expect(useSession.getState().restriction).toEqual(lockedSeller.restriction);
  });

  test('shows the server rejection for a locked review list instead of an empty-state message', async () => {
    const restriction = lockedSeller.restriction!;
    useSession.setState({ user: lockedSeller, restriction });
    mockedApi.mockRejectedValueOnce(
      new RestrictedAccountError('Không có hồ sơ đánh giá đủ điều kiện.', restriction),
    );

    render(<MyReviewsScreen />);
    await screen.findByText('Không có hồ sơ đánh giá đủ điều kiện.');
    expect(screen.queryByTestId('reviews-empty')).toBeNull();
  });

  test('does not open the complaint form for a locked unverified account', () => {
    useSession.setState({ user: { ...lockedSeller, emailVerified: false } });
    setComplaintParams({
      reviewId: 'rev-1',
      listingTitle: sampleReceivedReview.listingTitle,
      buyerName: sampleReceivedReview.buyerName,
      stars: sampleReceivedReview.stars,
      daysRemaining: 5,
    });
    render(<ReviewComplaintScreen />);
    expect(screen.getByText('Không thể mở khiếu nại')).toBeTruthy();
    expect(screen.queryByTestId('complaint-submit-button')).toBeNull();
    expect(mockedApi).not.toHaveBeenCalled();
  });
});
