import { useTranslation } from '../i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import {
  getAdminUserDetail,
  getAdminUserModerationLogs,
  getAdminUserReputationHistory,
  getAdminUserTransactions,
  listAdminUsers,
  updateAdminUserIdentity,
  type AccountStatus,
  type AdminUserDetail,
  type AdminUserSearchParams,
  type AdminUserSummary,
  type ModerationLogsPage,
  type PaginatedResponse,
  type ReputationHistoryPage,
  type StudentStatus,
  type UserTransactionsPage,
} from './userAdminApi';
import {
  formatAccountStatusLabel,
  formatDateTime,
  formatModerationActionType,
  formatReputationChangeType,
  formatStudentStatus,
  formatSystemRole,
  formatTransactionRole,
  formatTransactionStatus,
  formatVnd,
  getAccountStatusBadge,
  isPreviewableImageSrc,
  isValidStudentCardRef,
} from './userFormatters';
import UserRestrictionPanel from './UserRestrictionPanel';

const PAGE_SIZE = 20;

type DetailTab = 'identity' | 'transactions' | 'reputation' | 'logs';

interface FilterFormState {
  q: string;
  accountStatus: AccountStatus | '';
  studentStatus: StudentStatus | '';
  emailVerified: '' | 'true' | 'false';
  profileApproved: '' | 'true' | 'false';
  role: string;
  minReputation: string;
  maxReputation: string;
}

interface IdentityFormState {
  fullName: string;
  studentId: string;
  phone: string;
  university: string;
  campus: string;
  major: string;
  cohort: string;
  studentStatus: StudentStatus;
  studentCardFront: string;
  studentCardBack: string;
  reason: string;
}

const initialFilterState: FilterFormState = {
  q: '',
  accountStatus: '',
  studentStatus: '',
  emailVerified: '',
  profileApproved: '',
  role: '',
  minReputation: '',
  maxReputation: '',
};

function toSearchParams(filters: FilterFormState, page: number): AdminUserSearchParams {
  return {
    q: filters.q,
    accountStatus: filters.accountStatus,
    studentStatus: filters.studentStatus,
    emailVerified: filters.emailVerified === '' ? '' : filters.emailVerified === 'true',
    profileApproved: filters.profileApproved === '' ? '' : filters.profileApproved === 'true',
    role: filters.role,
    minReputation: filters.minReputation.trim() === '' ? '' : Number(filters.minReputation),
    maxReputation: filters.maxReputation.trim() === '' ? '' : Number(filters.maxReputation),
    page,
    size: PAGE_SIZE,
  };
}

function toIdentityForm(detail: AdminUserDetail): IdentityFormState {
  return {
    fullName: detail.fullName ?? '',
    studentId: detail.studentId ?? '',
    phone: detail.phone ?? '',
    university: detail.university ?? '',
    campus: detail.campus ?? '',
    major: detail.major ?? '',
    cohort: detail.cohort ?? '',
    studentStatus: detail.studentStatus,
    studentCardFront: detail.studentCardFront ?? '',
    studentCardBack: detail.studentCardBack ?? '',
    reason: '',
  };
}

function mergeSummaryFromDetail(summary: AdminUserSummary, detail: AdminUserDetail): AdminUserSummary {
  return {
    ...summary,
    fullName: detail.fullName,
    email: detail.email,
    studentId: detail.studentId,
    phone: detail.phone,
    studentStatus: detail.studentStatus,
    accountStatus: detail.accountStatus,
    restrictionType: detail.restrictionType,
    lockedUntil: detail.lockedUntil,
    emailVerified: detail.emailVerified,
    profileApproved: detail.profileApproved,
    reputationScore: detail.reputationScore,
    systemRoles: detail.systemRoles,
  };
}

function StudentCardDisplay({
  label,
  src,
  hasCard,
}: {
  label: string;
  src: string | null | undefined;
  hasCard: boolean;
}) {
  const t = useTranslation();
  return (
    <div className="student-card-box">
      <strong>{label}</strong>
      {isPreviewableImageSrc(src) ? (
        <img src={src} alt={label} className="student-card-preview" />
      ) : hasCard ? (
        <span>{t('Đã có ảnh thẻ')}</span>
      ) : (
        <span className="cell-sub">{t('Chưa có ảnh thẻ')}</span>
      )}
    </div>
  );
}

export default function UsersManagementPage() {
  const t = useTranslation();
  const { user: currentUser } = useAuth();

  const [draftFilters, setDraftFilters] = useState<FilterFormState>(initialFilterState);
  const [appliedFilters, setAppliedFilters] = useState<FilterFormState>(initialFilterState);
  const [filterError, setFilterError] = useState('');
  const [page, setPage] = useState(0);

  const [usersData, setUsersData] = useState<PaginatedResponse<AdminUserSummary> | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('identity');
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const [isEditingIdentity, setIsEditingIdentity] = useState(false);
  const [identityForm, setIdentityForm] = useState<IdentityFormState>({
    fullName: '',
    studentId: '',
    phone: '',
    university: '',
    campus: '',
    major: '',
    cohort: '',
    studentStatus: 'DANG_HOC',
    studentCardFront: '',
    studentCardBack: '',
    reason: '',
  });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const [editSuccess, setEditSuccess] = useState('');

  const [txPage, setTxPage] = useState(0);
  const [txData, setTxData] = useState<UserTransactionsPage | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState('');

  const [repPage, setRepPage] = useState(0);
  const [repData, setRepData] = useState<ReputationHistoryPage | null>(null);
  const [repLoading, setRepLoading] = useState(false);
  const [repError, setRepError] = useState('');

  const [logPage, setLogPage] = useState(0);
  const [logsData, setLogsData] = useState<ModerationLogsPage | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState('');
  const [logsRefreshKey, setLogsRefreshKey] = useState(0);

  const loadUsers = useCallback(async (filters: FilterFormState, targetPage: number) => {
    setListLoading(true);
    setListError('');
    try {
      const result = await listAdminUsers(toSearchParams(filters, targetPage));
      setUsersData(result);
    } catch (cause) {
      setListError((cause as Error).message || t('Không thể tải danh sách người dùng.'));
    } finally {
      setListLoading(false);
    }
  }, [t]);

  const syncUserDetailIntoState = useCallback((loaded: AdminUserDetail) => {
    setDetail(loaded);
    setIdentityForm(toIdentityForm(loaded));
    setUsersData((prev) =>
      prev?.items
        ? {
            ...prev,
            items: prev.items.map((item) => (item.id === loaded.id ? mergeSummaryFromDetail(item, loaded) : item)),
          }
        : prev,
    );
  }, []);

  useEffect(() => {
    let active = true;
    setListLoading(true);
    setListError('');
    void listAdminUsers(toSearchParams(appliedFilters, page))
      .then((result) => {
        if (active) setUsersData(result);
      })
      .catch((cause: Error) => {
        if (active) setListError(cause.message || t('Không thể tải danh sách người dùng.'));
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [appliedFilters, page]);

  useEffect(() => {
    if (!selectedUserId) {
      setDetail(null);
      setDetailError('');
      setIsEditingIdentity(false);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError('');
    setIsEditingIdentity(false);
    setEditError('');
    setEditSuccess('');
    void getAdminUserDetail(selectedUserId)
      .then((loaded) => {
        if (!active) return;
        setDetail(loaded);
        setIdentityForm(toIdentityForm(loaded));
      })
      .catch((cause: Error) => {
        if (!active) return;
        setDetail(null);
        if (cause instanceof ApiError && cause.status === 404) {
          setDetailError(t('Không tìm thấy người dùng hoặc hồ sơ không tồn tại.'));
        } else {
          setDetailError(cause.message || t('Không thể tải hồ sơ người dùng.'));
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedUserId]);

  useEffect(() => {
    if (!selectedUserId || activeTab !== 'transactions') return;
    let active = true;
    setTxLoading(true);
    setTxError('');
    void getAdminUserTransactions(selectedUserId, txPage, PAGE_SIZE)
      .then((result) => {
        if (active) setTxData(result);
      })
      .catch((cause: Error) => {
        if (active) setTxError(cause.message || t('Không thể tải lịch sử giao dịch.'));
      })
      .finally(() => {
        if (active) setTxLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedUserId, activeTab, txPage]);

  useEffect(() => {
    if (!selectedUserId || activeTab !== 'reputation') return;
    let active = true;
    setRepLoading(true);
    setRepError('');
    void getAdminUserReputationHistory(selectedUserId, repPage, PAGE_SIZE)
      .then((result) => {
        if (active) setRepData(result);
      })
      .catch((cause: Error) => {
        if (active) setRepError(cause.message || t('Không thể tải lịch sử điểm uy tín.'));
      })
      .finally(() => {
        if (active) setRepLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedUserId, activeTab, repPage]);

  useEffect(() => {
    if (!selectedUserId || activeTab !== 'logs') return;
    let active = true;
    setLogsLoading(true);
    setLogsError('');
    void getAdminUserModerationLogs(selectedUserId, logPage, PAGE_SIZE)
      .then((result) => {
        if (active) setLogsData(result);
      })
      .catch((cause: Error) => {
        if (active) setLogsError(cause.message || t('Không thể tải vết kiểm duyệt.'));
      })
      .finally(() => {
        if (active) setLogsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedUserId, activeTab, logPage, logsRefreshKey]);

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    setFilterError('');
    const minStr = draftFilters.minReputation.trim();
    const maxStr = draftFilters.maxReputation.trim();
    if (minStr !== '' && Number(minStr) < 0) {
      setFilterError(t('Điểm uy tín tối thiểu không được nhỏ hơn 0.'));
      return;
    }
    if (maxStr !== '' && Number(maxStr) < 0) {
      setFilterError(t('Điểm uy tín tối đa không được nhỏ hơn 0.'));
      return;
    }
    if (minStr !== '' && maxStr !== '' && Number(minStr) > Number(maxStr)) {
      setFilterError(t('Điểm uy tín tối thiểu không được lớn hơn điểm tối đa.'));
      return;
    }
    if (page === 0 && JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) {
      void loadUsers(draftFilters, 0);
      return;
    }
    setPage(0);
    setAppliedFilters({ ...draftFilters });
  }

  function handleResetFilters() {
    setFilterError('');
    setDraftFilters(initialFilterState);
    if (page === 0 && JSON.stringify(appliedFilters) === JSON.stringify(initialFilterState)) {
      void loadUsers(initialFilterState, 0);
      return;
    }
    setPage(0);
    setAppliedFilters(initialFilterState);
  }

  function handleSelectUser(userId: string) {
    setActiveTab('identity');
    setIsEditingIdentity(false);
    setEditError('');
    setEditSuccess('');
    setTxPage(0);
    setRepPage(0);
    setLogPage(0);
    setTxData(null);
    setRepData(null);
    setLogsData(null);
    if (selectedUserId === userId) {
      setDetailLoading(true);
      setDetailError('');
      void getAdminUserDetail(userId)
        .then((loaded) => {
          setDetail(loaded);
          setIdentityForm(toIdentityForm(loaded));
        })
        .catch((cause: Error) => {
          setDetail(null);
          setDetailError(
            cause instanceof ApiError && cause.status === 404
              ? t('Không tìm thấy người dùng hoặc hồ sơ không tồn tại.')
              : cause.message,
          );
        })
        .finally(() => setDetailLoading(false));
      return;
    }
    setSelectedUserId(userId);
  }

  function handleOpenIdentityEdit() {
    if (!detail) return;
    setEditError('');
    setEditSuccess('');
    setIdentityForm(toIdentityForm(detail));
    setIsEditingIdentity(true);
  }

  function handleCancelIdentityEdit() {
    if (detail) {
      setIdentityForm(toIdentityForm(detail));
    }
    setEditError('');
    setIsEditingIdentity(false);
  }

  async function handleIdentitySubmit(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setEditError('');
    setEditSuccess('');

    const fullName = identityForm.fullName.trim();
    const studentId = identityForm.studentId.trim();
    const phone = identityForm.phone.trim();
    const university = identityForm.university.trim();
    const campus = identityForm.campus.trim();
    const major = identityForm.major.trim();
    const cohort = identityForm.cohort.trim();
    const studentCardFront = identityForm.studentCardFront.trim();
    const studentCardBack = identityForm.studentCardBack.trim();
    const reason = identityForm.reason.trim();

    if (!fullName) {
      setEditError(t('Vui lòng nhập họ và tên.'));
      return;
    }
    if (fullName.length > 150) {
      setEditError(t('Họ và tên không được vượt quá 150 ký tự.'));
      return;
    }
    if (!/^[A-Za-z0-9_-]{4,20}$/.test(studentId)) {
      setEditError(t('MSSV cần từ 4 đến 20 ký tự chữ, số, gạch ngang hoặc gạch dưới.'));
      return;
    }
    if (phone && !/^[0-9+() -]{8,20}$/.test(phone)) {
      setEditError(t('Số điện thoại không hợp lệ (cần từ 8 đến 20 ký tự số).'));
      return;
    }
    if (studentCardFront && !isValidStudentCardRef(studentCardFront)) {
      setEditError(
        t('Ảnh thẻ sinh viên mặt trước không đáp ứng quy chuẩn (chỉ chấp nhận ảnh JPEG, PNG, WebP hợp lệ qua https://..., /uploads/..., /student-cards/... hoặc data:image/...).'),
      );
      return;
    }
    if (studentCardBack && !isValidStudentCardRef(studentCardBack)) {
      setEditError(
        t('Ảnh thẻ sinh viên mặt sau không đáp ứng quy chuẩn (chỉ chấp nhận ảnh JPEG, PNG, WebP hợp lệ qua https://..., /uploads/..., /student-cards/... hoặc data:image/...).'),
      );
      return;
    }
    if (reason.length > 500) {
      setEditError(t('Ghi chú lý do cập nhật không được vượt quá 500 ký tự.'));
      return;
    }

    const previousVersion = detail.version;
    setEditBusy(true);
    try {
      const updated = await updateAdminUserIdentity(detail.id, {
        fullName,
        studentId,
        phone: phone || null,
        university: university || null,
        campus: campus || null,
        major: major || null,
        cohort: cohort || null,
        studentStatus: identityForm.studentStatus,
        studentCardFront: studentCardFront || null,
        studentCardBack: studentCardBack || null,
        ...(reason ? { reason } : {}),
        expectedVersion: detail.version,
      });
      syncUserDetailIntoState(updated);
      setIsEditingIdentity(false);
      setLogsData(null);
      setLogsRefreshKey((value) => value + 1);
      setEditSuccess(t('Đã cập nhật thông tin định danh người dùng.'));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        if (cause.code === 'STUDENT_ID_CONFLICT') {
          setEditError(cause.message || t('Mã số sinh viên đã tồn tại ở tài khoản khác.'));
        } else {
          try {
            const fresh = await getAdminUserDetail(detail.id);
            if (fresh && typeof fresh.id === 'string') {
              syncUserDetailIntoState(fresh);
              if (fresh.version !== previousVersion || fresh.accountStatus === 'VO_HIEU_HOA') {
                setIsEditingIdentity(false);
              }
            }
          } catch {
            // Keep original conflict error visible even if background reload fails
          }
          setEditError(t('{0} Đã tải lại trạng thái tài khoản mới nhất.', cause.message));
        }
      } else {
        setEditError((cause as Error).message || t('Không thể cập nhật thông tin định danh.'));
      }
    } finally {
      setEditBusy(false);
    }
  }

  async function refreshUserAndLogs(targetUserId: string) {
    setLogPage(0);
    const [freshList, freshDetail, freshLogs] = await Promise.allSettled([
      listAdminUsers(toSearchParams(appliedFilters, page)),
      getAdminUserDetail(targetUserId),
      getAdminUserModerationLogs(targetUserId, 0, PAGE_SIZE),
    ]);
    if (freshList.status === 'fulfilled' && Array.isArray(freshList.value?.items)) {
      setUsersData(freshList.value);
    }
    if (freshDetail.status === 'fulfilled' && freshDetail.value?.id) {
      setDetail(freshDetail.value);
      setIdentityForm(toIdentityForm(freshDetail.value));
      if (freshDetail.value.accountStatus === 'VO_HIEU_HOA') {
        setIsEditingIdentity(false);
      }
    }
    if (freshLogs.status === 'fulfilled' && Array.isArray(freshLogs.value?.items)) {
      setLogsData(freshLogs.value);
    } else {
      setLogsData(null);
      setLogsRefreshKey((value) => value + 1);
    }
  }

  async function handleRestrictionChanged(updated: AdminUserDetail) {
    syncUserDetailIntoState(updated);
    await refreshUserAndLogs(updated.id);
  }

  const isTargetDeactivated = detail?.accountStatus === 'VO_HIEU_HOA';
  const cannotEditSeniorAdmin = Boolean(
    currentUser?.role === 'moderator' && (detail?.systemRoles ?? []).includes('SENIOR_ADMIN'),
  );
  const editGuardReason = isTargetDeactivated
    ? t('Tài khoản đã bị xóa/vô hiệu hóa, không thể chỉnh sửa hồ sơ.')
    : cannotEditSeniorAdmin
      ? t('Kiểm duyệt viên không được chỉnh sửa hồ sơ định danh của Quản trị viên cấp cao.')
      : '';

  return (
    <section className="page-content users-page">
      <header className="page-heading">
        <p className="eyebrow">{t('QUẢN LÝ CỘNG ĐỒNG')}</p>
        <h1>{t('Quản lý người dùng')}</h1>
        <p>{t('Tra cứu hồ sơ thành viên, cập nhật thông tin định danh và theo dõi lịch sử hoạt động.')}</p>
      </header>

      <section className="users-card" aria-label={t('Bộ lọc người dùng')}>
        <form onSubmit={handleSearchSubmit} noValidate>
          <div className="filter-grid">
            <label className="filter-field filter-field-wide" htmlFor="filter-q">
              {t('Từ khóa tìm kiếm')}
              <input
                id="filter-q"
                type="search"
                placeholder={t('Họ tên, email, MSSV hoặc SĐT')}
                value={draftFilters.q}
                onChange={(e) => setDraftFilters({ ...draftFilters, q: e.target.value })}
              />
            </label>

            <label className="filter-field" htmlFor="filter-account-status">
              {t('Trạng thái tài khoản')}
              <select
                id="filter-account-status"
                value={draftFilters.accountStatus}
                onChange={(e) =>
                  setDraftFilters({ ...draftFilters, accountStatus: e.target.value as AccountStatus | '' })
                }
              >
                <option value="">{t('Tất cả trạng thái')}</option>
                <option value="CHO_KICH_HOAT">{t('Chờ kích hoạt')}</option>
                <option value="HOAT_DONG">{t('Đang hoạt động')}</option>
                <option value="BI_KHOA">{t('Đang bị khóa')}</option>
                <option value="VO_HIEU_HOA">{t('Vô hiệu hóa')}</option>
              </select>
            </label>

            <label className="filter-field" htmlFor="filter-student-status">
              {t('Tình trạng học tập')}
              <select
                id="filter-student-status"
                value={draftFilters.studentStatus}
                onChange={(e) =>
                  setDraftFilters({ ...draftFilters, studentStatus: e.target.value as StudentStatus | '' })
                }
              >
                <option value="">{t('Tất cả học tập')}</option>
                <option value="DANG_HOC">{t('Đang học')}</option>
                <option value="DA_TOT_NGHIEP">{t('Đã tốt nghiệp')}</option>
              </select>
            </label>

            <label className="filter-field" htmlFor="filter-email-verified">
              {t('Xác minh email')}
              <select
                id="filter-email-verified"
                value={draftFilters.emailVerified}
                onChange={(e) =>
                  setDraftFilters({ ...draftFilters, emailVerified: e.target.value as '' | 'true' | 'false' })
                }
              >
                <option value="">{t('Tất cả')}</option>
                <option value="true">{t('Đã xác minh')}</option>
                <option value="false">{t('Chưa xác minh')}</option>
              </select>
            </label>

            <label className="filter-field" htmlFor="filter-profile-approved">
              {t('Duyệt hồ sơ')}
              <select
                id="filter-profile-approved"
                value={draftFilters.profileApproved}
                onChange={(e) =>
                  setDraftFilters({ ...draftFilters, profileApproved: e.target.value as '' | 'true' | 'false' })
                }
              >
                <option value="">{t('Tất cả')}</option>
                <option value="true">{t('Đã duyệt')}</option>
                <option value="false">{t('Chờ duyệt')}</option>
              </select>
            </label>

            <label className="filter-field" htmlFor="filter-role">
              {t('Vai trò hệ thống')}
              <select
                id="filter-role"
                value={draftFilters.role}
                onChange={(e) => setDraftFilters({ ...draftFilters, role: e.target.value })}
              >
                <option value="">{t('Tất cả vai trò')}</option>
                <option value="MEMBER">{t('Thành viên')}</option>
                <option value="MODERATOR">{t('Kiểm duyệt viên')}</option>
                <option value="SENIOR_ADMIN">{t('Quản trị viên cấp cao')}</option>
              </select>
            </label>

            <label className="filter-field" htmlFor="filter-min-reputation">
              {t('Điểm uy tín tối thiểu')}
              <input
                id="filter-min-reputation"
                type="number"
                min={0}
                placeholder={t('Từ (VD: 30)')}
                value={draftFilters.minReputation}
                onChange={(e) => setDraftFilters({ ...draftFilters, minReputation: e.target.value })}
              />
            </label>

            <label className="filter-field" htmlFor="filter-max-reputation">
              {t('Điểm uy tín tối đa')}
              <input
                id="filter-max-reputation"
                type="number"
                min={0}
                placeholder={t('Đến (VD: 100)')}
                value={draftFilters.maxReputation}
                onChange={(e) => setDraftFilters({ ...draftFilters, maxReputation: e.target.value })}
              />
            </label>
          </div>

          {filterError && (
            <p className="notice notice-error" role="alert" style={{ marginTop: 16 }}>
              {filterError}
            </p>
          )}

          <div className="filter-actions" style={{ marginTop: 16 }}>
            <button className="button button-primary button-compact" type="submit" disabled={listLoading}>
              {t('Tìm kiếm')}
            </button>
            <button className="button button-compact" type="button" disabled={listLoading} onClick={handleResetFilters}>
              {t('Đặt lại bộ lọc')}
            </button>
          </div>
        </form>
      </section>

      <section className="users-card" aria-label={t('Danh sách người dùng')}>
        <h2>{t('Danh sách tài khoản')}</h2>

        {listError ? (
          <p className="notice notice-error" role="alert">
            {listError}
          </p>
        ) : listLoading ? (
          <p className="notice" role="status">
            {t('Đang tải danh sách người dùng…')}
          </p>
        ) : !usersData?.items || usersData.items.length === 0 ? (
          <p className="notice" role="status">
            {t('Không tìm thấy người dùng phù hợp với bộ lọc hiện tại.')}
          </p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>{t('Họ tên')}</th>
                    <th>Email</th>
                    <th>{t('MSSV')}</th>
                    <th>{t('Học tập')}</th>
                    <th>{t('Điểm uy tín')}</th>
                    <th>{t('Trạng thái tài khoản')}</th>
                    <th>{t('Vai trò')}</th>
                    <th>{t('Thao tác')}</th>
                  </tr>
                </thead>
                <tbody>
                  {usersData.items.map((item) => {
                    const statusBadge = getAccountStatusBadge(item.accountStatus, item.restrictionType);
                    const isSelected = item.id === selectedUserId;
                    return (
                      <tr key={item.id} className={isSelected ? 'row-selected' : undefined}>
                        <td>
                          <span className="cell-primary">{item.fullName}</span>
                          {item.phone && <span className="cell-sub">{item.phone}</span>}
                        </td>
                        <td>
                          <span>{item.email}</span>
                          <span className="cell-sub">
                            {item.emailVerified ? t('Email đã xác minh') : t('Chưa xác minh email')} ·{' '}
                            {item.profileApproved ? t('Đã duyệt hồ sơ') : t('Chờ duyệt hồ sơ')}
                          </span>
                        </td>
                        <td className="num-cell">{item.studentId}</td>
                        <td>{formatStudentStatus(item.studentStatus)}</td>
                        <td className="num-cell">{item.reputationScore}</td>
                        <td>
                          <span className={statusBadge.className}>{statusBadge.label}</span>
                          {item.accountStatus === 'BI_KHOA' && item.lockedUntil && (
                            <span className="cell-sub">{t('Đến')} {formatDateTime(item.lockedUntil)}</span>
                          )}
                        </td>
                        <td>
                          <div className="badge-group">
                            {(item.systemRoles ?? []).length > 0 ? (
                              (item.systemRoles ?? []).map((role) => (
                                <span key={role} className="status-badge status-badge-role">
                                  {formatSystemRole(role)}
                                </span>
                              ))
                            ) : (
                              <span className="cell-sub">{t('Chưa kích hoạt')}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="button button-compact"
                            onClick={() => handleSelectUser(item.id)}
                          >
                            {t('Chi tiết')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="pagination-bar">
              <span>
                {t('Trang')} {usersData.page + 1} / {Math.max(1, usersData.totalPages)} {t('· Tổng')} {usersData.totalElements} {t('người dùng')}
              </span>
              <div className="pagination-actions">
                <button
                  type="button"
                  className="button button-compact"
                  disabled={usersData.page <= 0 || listLoading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  {t('Trang trước')}
                </button>
                <button
                  type="button"
                  className="button button-compact"
                  disabled={usersData.page + 1 >= usersData.totalPages || listLoading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('Trang sau')}
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {selectedUserId && (
        <section className="users-card" aria-label={t('Chi tiết người dùng')}>
          {detailLoading ? (
            <p className="notice" role="status">
              {t('Đang tải chi tiết người dùng…')}
            </p>
          ) : detailError ? (
            <div style={{ display: 'grid', gap: 12 }}>
              <p className="notice notice-error" role="alert">
                {detailError}
              </p>
              <div>
                <button type="button" className="button button-compact" onClick={() => setSelectedUserId(null)}>
                  {t('Đóng chi tiết')}
                </button>
              </div>
            </div>
          ) : detail ? (
            <>
              <header className="detail-header">
                <div className="detail-title">
                  <p className="eyebrow" style={{ marginBottom: 0 }}>
                    {t('HỒ SƠ THÀNH VIÊN ·')} {detail.studentId}
                  </p>
                  <h2>{detail.fullName}</h2>
                  <div className="badge-group">
                    <span className={getAccountStatusBadge(detail.accountStatus, detail.restrictionType).className}>
                      {getAccountStatusBadge(detail.accountStatus, detail.restrictionType).label}
                    </span>
                    <span className="status-badge">{formatStudentStatus(detail.studentStatus)}</span>
                    <span className="status-badge">{t('Điểm uy tín:')} {detail.reputationScore}</span>
                    {(detail.systemRoles ?? []).map((role) => (
                      <span key={role} className="status-badge status-badge-role">
                        {formatSystemRole(role)}
                      </span>
                    ))}
                  </div>
                </div>
                <button type="button" className="button button-compact" onClick={() => setSelectedUserId(null)}>
                  {t('Đóng chi tiết')}
                </button>
              </header>

              <div className="tab-list" role="tablist" aria-label={t('Các mục chi tiết người dùng')}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'identity'}
                  className="tab-button"
                  onClick={() => setActiveTab('identity')}
                >
                  {t('Hồ sơ định danh')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'transactions'}
                  className="tab-button"
                  onClick={() => setActiveTab('transactions')}
                >
                  {t('Lịch sử giao dịch')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'reputation'}
                  className="tab-button"
                  onClick={() => setActiveTab('reputation')}
                >
                  {t('Biến động điểm uy tín')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'logs'}
                  className="tab-button"
                  onClick={() => setActiveTab('logs')}
                >
                  {t('Vết kiểm duyệt')}
                </button>
              </div>

              {activeTab === 'identity' && (
                <div role="tabpanel" aria-label={t('Hồ sơ định danh')} className="detail-columns">
                  <section className="meta-card" aria-label={t('Thông tin định danh và thẻ sinh viên')}>
                    <h3>{t('Thông tin tài khoản & thẻ sinh viên')}</h3>

                    <div className="student-card-grid">
                      <StudentCardDisplay
                        label={t('Thẻ sinh viên mặt trước')}
                        src={detail.studentCardFront}
                        hasCard={detail.hasStudentCardFront}
                      />
                      <StudentCardDisplay
                        label={t('Thẻ sinh viên mặt sau')}
                        src={detail.studentCardBack}
                        hasCard={detail.hasStudentCardBack}
                      />
                    </div>

                    <dl className="meta-list">
                      <div>
                        <dt>User ID</dt>
                        <dd>{detail.id}</dd>
                      </div>
                      <div>
                        <dt>{t('Email đăng nhập')}</dt>
                        <dd>{detail.email}</dd>
                      </div>
                      <div>
                        <dt>{t('Xác minh email')}</dt>
                        <dd>{detail.emailVerified ? t('Đã xác minh OTP') : t('Chưa xác minh')}</dd>
                      </div>
                      <div>
                        <dt>{t('Duyệt hồ sơ kích hoạt')}</dt>
                        <dd>{detail.profileApproved ? t('Đã duyệt kích hoạt') : t('Chờ duyệt')}</dd>
                      </div>
                      <div>
                        <dt>{t('Điểm uy tín hiện tại')}</dt>
                        <dd>{detail.reputationScore}</dd>
                      </div>
                      <div>
                        <dt>{t('Ngày tạo hồ sơ')}</dt>
                        <dd>{formatDateTime(detail.createdAt)}</dd>
                      </div>
                      <div>
                        <dt>{t('Cập nhật gần nhất')}</dt>
                        <dd>{formatDateTime(detail.updatedAt)}</dd>
                      </div>
                    </dl>
                  </section>

                  <section className="account-card" aria-label={t('Hồ sơ học tập và cập nhật định danh')}>
                    <p className="eyebrow">{t('THÔNG TIN ĐỊNH DANH & HỌC TẬP')}</p>

                    {!isEditingIdentity ? (
                      <div style={{ display: 'grid', gap: 16 }}>
                        <h3>{t('Chi tiết hồ sơ hiện tại')}</h3>

                        {editSuccess && (
                          <p className="notice notice-success" role="status">
                            {editSuccess}
                          </p>
                        )}
                        {editError && (
                          <p className="notice notice-error" role="alert">
                            {editError}
                          </p>
                        )}
                        {editGuardReason && (
                          <p className="notice notice-error" role="note">
                            {editGuardReason}
                          </p>
                        )}

                        <dl className="meta-list">
                          <div>
                            <dt>{t('Họ và tên')}</dt>
                            <dd>{detail.fullName}</dd>
                          </div>
                          <div>
                            <dt>{t('Mã số sinh viên (MSSV)')}</dt>
                            <dd>{detail.studentId}</dd>
                          </div>
                          <div>
                            <dt>{t('Số điện thoại')}</dt>
                            <dd>{detail.phone || '—'}</dd>
                          </div>
                          <div>
                            <dt>{t('Tình trạng học tập')}</dt>
                            <dd>{formatStudentStatus(detail.studentStatus)}</dd>
                          </div>
                          <div>
                            <dt>{t('Trường đại học')}</dt>
                            <dd>{detail.university || '—'}</dd>
                          </div>
                          <div>
                            <dt>{t('Cơ sở học tập')}</dt>
                            <dd>{detail.campus || '—'}</dd>
                          </div>
                          <div>
                            <dt>{t('Ngành học')}</dt>
                            <dd>{detail.major || '—'}</dd>
                          </div>
                          <div>
                            <dt>{t('Khóa tuyển sinh')}</dt>
                            <dd>{detail.cohort || '—'}</dd>
                          </div>
                        </dl>

                        <div className="form-actions-inline">
                          <button
                            type="button"
                            className="button button-primary"
                            disabled={Boolean(editGuardReason)}
                            onClick={handleOpenIdentityEdit}
                          >
                            {t('Sửa hồ sơ')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gap: 16 }}>
                        <h3>{t('Chỉnh sửa thông tin định danh')}</h3>
                        <p className="form-help">{t('Chuyển trạng thái Đã tốt nghiệp không khóa tài khoản.')}</p>

                        <form className="admin-form" onSubmit={(e) => void handleIdentitySubmit(e)} noValidate>
                          <div className="admin-form-grid">
                            <label htmlFor="identity-full-name">
                              {t('Họ và tên *')}
                              <input
                                id="identity-full-name"
                                type="text"
                                value={identityForm.fullName}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, fullName: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-student-id">
                              {t('Mã số sinh viên (MSSV) *')}
                              <input
                                id="identity-student-id"
                                type="text"
                                value={identityForm.studentId}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, studentId: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-phone">
                              {t('Số điện thoại')}
                              <input
                                id="identity-phone"
                                type="tel"
                                value={identityForm.phone}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, phone: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-student-status">
                              {t('Tình trạng học tập *')}
                              <select
                                id="identity-student-status"
                                value={identityForm.studentStatus}
                                disabled={editBusy}
                                onChange={(e) =>
                                  setIdentityForm({ ...identityForm, studentStatus: e.target.value as StudentStatus })
                                }
                              >
                                <option value="DANG_HOC">{t('Đang học')}</option>
                                <option value="DA_TOT_NGHIEP">{t('Đã tốt nghiệp')}</option>
                              </select>
                            </label>

                            <label htmlFor="identity-university">
                              {t('Trường đại học')}
                              <input
                                id="identity-university"
                                type="text"
                                value={identityForm.university}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, university: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-campus">
                              {t('Cơ sở học tập')}
                              <input
                                id="identity-campus"
                                type="text"
                                value={identityForm.campus}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, campus: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-major">
                              {t('Ngành học')}
                              <input
                                id="identity-major"
                                type="text"
                                value={identityForm.major}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, major: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-cohort">
                              {t('Khóa tuyển sinh')}
                              <input
                                id="identity-cohort"
                                type="text"
                                value={identityForm.cohort}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, cohort: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-card-front">
                              {t('Ảnh thẻ sinh viên mặt trước')}
                              <input
                                id="identity-card-front"
                                type="text"
                                placeholder={t('https://... hoặc /uploads/...')}
                                value={identityForm.studentCardFront}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, studentCardFront: e.target.value })}
                              />
                            </label>

                            <label htmlFor="identity-card-back">
                              {t('Ảnh thẻ sinh viên mặt sau')}
                              <input
                                id="identity-card-back"
                                type="text"
                                placeholder={t('https://... hoặc /uploads/...')}
                                value={identityForm.studentCardBack}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, studentCardBack: e.target.value })}
                              />
                            </label>

                            <label className="field-full" htmlFor="identity-reason">
                              {t('Ghi chú lý do cập nhật (tùy chọn)')}
                              <textarea
                                id="identity-reason"
                                placeholder={t('Ghi rõ căn cứ đối chiếu thẻ sinh viên hoặc yêu cầu cập nhật (nếu có)...')}
                                value={identityForm.reason}
                                disabled={editBusy}
                                onChange={(e) => setIdentityForm({ ...identityForm, reason: e.target.value })}
                              />
                            </label>
                          </div>

                          {editError && (
                            <p className="notice notice-error" role="alert">
                              {editError}
                            </p>
                          )}

                          <div className="form-actions-inline">
                            <button type="submit" className="button button-primary" disabled={editBusy}>
                              {editBusy ? t('Đang lưu thay đổi…') : t('Xác nhận lưu')}
                            </button>
                            <button
                              type="button"
                              className="button"
                              disabled={editBusy}
                              onClick={handleCancelIdentityEdit}
                            >
                              {t('Hủy')}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {activeTab === 'transactions' && (
                <div role="tabpanel" aria-label={t('Lịch sử giao dịch')} style={{ display: 'grid', gap: 16 }}>
                  <p className="form-help">
                    {t('Vai trò Người mua / Người bán được ghi nhận theo từng giao dịch, độc lập với quyền hệ thống.')}
                  </p>
                  {txError ? (
                    <p className="notice notice-error" role="alert">
                      {txError}
                    </p>
                  ) : txLoading ? (
                    <p className="notice" role="status">
                      {t('Đang tải lịch sử giao dịch…')}
                    </p>
                  ) : !txData?.items || txData.items.length === 0 ? (
                    <p className="notice" role="status">
                      {t('Người dùng chưa có giao dịch nào.')}
                    </p>
                  ) : (
                    <>
                      <div className="table-wrap">
                        <table className="admin-table">
                          <thead>
                            <tr>
                              <th>{t('Vai trò')}</th>
                              <th>{t('Tin đăng')}</th>
                              <th>{t('Đối tác')}</th>
                              <th>{t('Giá thỏa thuận')}</th>
                              <th>{t('Trạng thái')}</th>
                              <th>{t('Thời điểm')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {txData.items.map((tx) => (
                              <tr key={tx.transactionId}>
                                <td>
                                  <span className="status-badge status-badge-role">
                                    {formatTransactionRole(tx.transactionRole)}
                                  </span>
                                </td>
                                <td>
                                  <span className="cell-primary">{tx.listingTitle}</span>
                                  <span className="cell-sub">{t('Mã tin:')} {tx.listingId}</span>
                                </td>
                                <td>
                                  <span className="cell-primary">{tx.counterpartyName}</span>
                                  <span className="cell-sub">{t('MSSV:')} {tx.counterpartyStudentId}</span>
                                </td>
                                <td className="num-cell">{formatVnd(tx.agreedPrice)}</td>
                                <td>
                                  <span className="status-badge">{formatTransactionStatus(tx.status)}</span>
                                </td>
                                <td>{formatDateTime(tx.completedAt ?? tx.scheduledAt ?? tx.createdAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="pagination-bar">
                        <span>
                          {t('Trang')} {txData.page + 1} / {Math.max(1, txData.totalPages)} {t('· Tổng')} {txData.totalElements} {t('giao dịch')}
                        </span>
                        <div className="pagination-actions">
                          <button
                            type="button"
                            className="button button-compact"
                            disabled={txData.page <= 0 || txLoading}
                            onClick={() => setTxPage((p) => Math.max(0, p - 1))}
                          >
                            {t('Trang trước')}
                          </button>
                          <button
                            type="button"
                            className="button button-compact"
                            disabled={txData.page + 1 >= txData.totalPages || txLoading}
                            onClick={() => setTxPage((p) => p + 1)}
                          >
                            {t('Trang sau')}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {activeTab === 'reputation' && (
                <div role="tabpanel" aria-label={t('Biến động điểm uy tín')} style={{ display: 'grid', gap: 16 }}>
                  <div className="meta-card">
                    <p className="eyebrow">{t('TỔNG QUAN ĐIỂM UY TÍN')}</p>
                    <h3>{t('Điểm hiện tại:')} {repData ? repData.currentScore : detail.reputationScore}</h3>
                    <div className="threshold-grid">
                      <div className="threshold-item">
                        <strong>{t('Điểm > 50 (Khởi tạo: 100)')}</strong>
                        {t('Tài khoản hoạt động bình thường theo quy định cộng đồng.')}
                      </div>
                      <div className="threshold-item">
                        <strong>{t('30 < điểm ≤ 50')}</strong>
                        {t('Khóa tạm thời 14 ngày; hết hạn mở lại và giữ nguyên điểm cũ.')}
                      </div>
                      <div className="threshold-item">
                        <strong>{t('Điểm ≤ 30 (gồm đúng 30)')}</strong>
                        {t('Khóa vĩnh viễn có quyền khiếu nại tới Kiểm duyệt viên.')}
                      </div>
                    </div>
                  </div>

                  {repError ? (
                    <p className="notice notice-error" role="alert">
                      {repError}
                    </p>
                  ) : repLoading ? (
                    <p className="notice" role="status">
                      {t('Đang tải sổ cái điểm uy tín…')}
                    </p>
                  ) : !repData?.items || repData.items.length === 0 ? (
                    <p className="notice" role="status">
                      {t('Chưa có biến động điểm uy tín nào được ghi nhận.')}
                    </p>
                  ) : (
                    <>
                      <div className="table-wrap">
                        <table className="admin-table">
                          <thead>
                            <tr>
                              <th>{t('Loại biến động')}</th>
                              <th>{t('Trước → Sau')}</th>
                              <th>{t('Thay đổi')}</th>
                              <th>{t('Lý do')}</th>
                              <th>{t('Nguồn tham chiếu')}</th>
                              <th>{t('Thời điểm')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {repData.items.map((entry) => (
                              <tr key={entry.id}>
                                <td>
                                  <span className="cell-primary">{formatReputationChangeType(entry.changeType)}</span>
                                  <span className="cell-sub">{entry.changeType}</span>
                                </td>
                                <td className="num-cell">
                                  {entry.scoreBefore} → {entry.scoreAfter}
                                </td>
                                <td className="num-cell">
                                  <span className={entry.delta >= 0 ? 'delta-positive' : 'delta-negative'}>
                                    {entry.delta > 0 ? `+${entry.delta}` : String(entry.delta)}
                                  </span>
                                </td>
                                <td>{entry.reason}</td>
                                <td>
                                  <span className="cell-primary">{entry.referenceSource}</span>
                                  {entry.referenceId && <span className="cell-sub">{t('Mã:')} {entry.referenceId}</span>}
                                  {entry.actorName && <span className="cell-sub">{t('Thực hiện:')} {entry.actorName}</span>}
                                </td>
                                <td>{formatDateTime(entry.createdAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="pagination-bar">
                        <span>
                          {t('Trang')} {repData.page + 1} / {Math.max(1, repData.totalPages)} {t('· Tổng')} {repData.totalElements}{' '}
                          {t('bản ghi')}
                        </span>
                        <div className="pagination-actions">
                          <button
                            type="button"
                            className="button button-compact"
                            disabled={repData.page <= 0 || repLoading}
                            onClick={() => setRepPage((p) => Math.max(0, p - 1))}
                          >
                            {t('Trang trước')}
                          </button>
                          <button
                            type="button"
                            className="button button-compact"
                            disabled={repData.page + 1 >= repData.totalPages || repLoading}
                            onClick={() => setRepPage((p) => p + 1)}
                          >
                            {t('Trang sau')}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {activeTab === 'logs' && (
                <div role="tabpanel" aria-label={t('Vết kiểm duyệt')} style={{ display: 'grid', gap: 16 }}>
                  {logsError ? (
                    <p className="notice notice-error" role="alert">
                      {logsError}
                    </p>
                  ) : logsLoading ? (
                    <p className="notice" role="status">
                      {t('Đang tải nhật ký kiểm duyệt…')}
                    </p>
                  ) : !logsData?.items || logsData.items.length === 0 ? (
                    <p className="notice" role="status">
                      {t('Chưa có nhật ký kiểm duyệt nào cho tài khoản này.')}
                    </p>
                  ) : (
                    <>
                      <div className="table-wrap">
                        <table className="admin-table">
                          <thead>
                            <tr>
                              <th>{t('Hành động')}</th>
                              <th>{t('Người thực hiện')}</th>
                              <th>{t('Lý do')}</th>
                              <th>{t('Trạng thái')}</th>
                              <th>{t('Hạn khóa')}</th>
                              <th>{t('Khiếu nại')}</th>
                              <th>{t('Thời điểm')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {logsData.items.map((log) => (
                              <tr key={log.id}>
                                <td>
                                  <span className="cell-primary">{formatModerationActionType(log.actionType)}</span>
                                  <span className="cell-sub">{log.actionType}</span>
                                </td>
                                <td>{log.actorName ?? t('Hệ thống')}</td>
                                <td>{log.reason}</td>
                                <td>
                                  <span>
                                    {formatAccountStatusLabel(log.previousStatus)} →{' '}
                                    {formatAccountStatusLabel(log.newStatus)}
                                  </span>
                                  {log.lockType && (
                                    <span className="cell-sub">
                                      {log.lockType === 'KHOA_VINH_VIEN'
                                        ? t('Hình thức: Khóa vĩnh viễn')
                                        : log.lockType === 'KHOA_TAM_THOI'
                                          ? t('Hình thức: Khóa tạm thời')
                                          : log.lockType}
                                    </span>
                                  )}
                                </td>
                                <td>{formatDateTime(log.lockedUntil)}</td>
                                <td>
                                  {log.appealable ? (
                                    <span className="status-badge status-badge-pending">{t('Có quyền khiếu nại')}</span>
                                  ) : (
                                    t('Không')
                                  )}
                                </td>
                                <td>{formatDateTime(log.createdAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="pagination-bar">
                        <span>
                          {t('Trang')} {logsData.page + 1} / {Math.max(1, logsData.totalPages)} {t('· Tổng')} {logsData.totalElements}{' '}
                          {t('nhật ký')}
                        </span>
                        <div className="pagination-actions">
                          <button
                            type="button"
                            className="button button-compact"
                            disabled={logsData.page <= 0 || logsLoading}
                            onClick={() => setLogPage((p) => Math.max(0, p - 1))}
                          >
                            {t('Trang trước')}
                          </button>
                          <button
                            type="button"
                            className="button button-compact"
                            disabled={logsData.page + 1 >= logsData.totalPages || logsLoading}
                            onClick={() => setLogPage((p) => p + 1)}
                          >
                            {t('Trang sau')}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {currentUser && (
                <UserRestrictionPanel
                  currentUser={currentUser}
                  detail={detail}
                  onRestrictionChanged={handleRestrictionChanged}
                  onConflictReload={refreshUserAndLogs}
                />
              )}
            </>
          ) : null}
        </section>
      )}
    </section>
  );
}
