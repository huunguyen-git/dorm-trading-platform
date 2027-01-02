import { useTranslation } from '../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import type { User } from '../auth/session';
import {
  deleteAdminUser,
  getAdminUserDetail,
  lockAdminUser,
  unlockAdminUser,
  type AdminUserDetail,
  type LockRequestType,
} from './userAdminApi';
import { formatDateTime, getAccountStatusBadge } from './userFormatters';

export interface UserRestrictionPanelProps {
  currentUser: User;
  detail: AdminUserDetail;
  onRestrictionChanged: (updated: AdminUserDetail) => void | Promise<void>;
  onConflictReload?: (userId: string) => void | Promise<void>;
}

type RestrictionFlowState =
  | 'idle'
  | 'lock-input'
  | 'lock-confirm'
  | 'unlock-input'
  | 'unlock-confirm'
  | 'delete-input'
  | 'delete-confirm';

export default function UserRestrictionPanel({
  currentUser,
  detail,
  onRestrictionChanged,
  onConflictReload,
}: UserRestrictionPanelProps) {
  const t = useTranslation();
  const [flowState, setFlowState] = useState<RestrictionFlowState>('idle');
  const [lockType, setLockType] = useState<LockRequestType>('TEMPORARY');
  const [durationDays, setDurationDays] = useState('14');
  const [lockReason, setLockReason] = useState('');
  const [estimatedLockedUntil, setEstimatedLockedUntil] = useState<string | null>(null);

  const [unlockReason, setUnlockReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    setFlowState('idle');
    setLockType('TEMPORARY');
    setDurationDays('14');
    setLockReason('');
    setEstimatedLockedUntil(null);
    setUnlockReason('');
    setDeleteReason('');
    setErrorMessage('');
    setSuccessMessage('');
  }, [detail.id]);

  const isDeactivated = detail.accountStatus === 'VO_HIEU_HOA';
  const isSelf = currentUser.id === detail.id;
  const targetRoles = detail.systemRoles ?? [];
  const isModeratorTargetingPeerOrAdmin =
    !isSelf &&
    currentUser.role === 'moderator' &&
    (targetRoles.includes('MODERATOR') || targetRoles.includes('SENIOR_ADMIN'));

  const guardMessage = isSelf
    ? t('Không thể tự khóa/mở khóa/xóa tài khoản của chính mình. Thành viên tự xóa tài khoản trên ứng dụng di động.')
    : isModeratorTargetingPeerOrAdmin
      ? t('Kiểm duyệt viên không được khóa/mở khóa/xóa Kiểm duyệt viên khác hoặc Quản trị viên cấp cao.')
      : isDeactivated
        ? t('Tài khoản đã bị xóa/vô hiệu hóa, không thể khóa, mở khóa hoặc xóa thêm.')
        : '';

  const controlsDisabled = Boolean(guardMessage) || busy;
  const isLocked = detail.accountStatus === 'BI_KHOA';
  const statusBadge = getAccountStatusBadge(detail.accountStatus, detail.restrictionType);
  const restoredStatusLabel =
    detail.emailVerified && detail.profileApproved ? t('Hoạt động') : t('Chờ kích hoạt');

  async function triggerConflictReload() {
    try {
      if (onConflictReload) {
        await onConflictReload(detail.id);
      } else {
        const fresh = await getAdminUserDetail(detail.id);
        if (fresh && typeof fresh.id === 'string') {
          await onRestrictionChanged(fresh);
        }
      }
    } catch {
      // Preserve conflict error alert even if background reload encounters an error
    }
  }

  function openLockFlow() {
    setErrorMessage('');
    setSuccessMessage('');
    setLockType('TEMPORARY');
    setDurationDays('14');
    setLockReason('');
    setEstimatedLockedUntil(null);
    setFlowState('lock-input');
  }

  function openUnlockFlow() {
    setErrorMessage('');
    setSuccessMessage('');
    setUnlockReason('');
    setFlowState('unlock-input');
  }

  function cancelFlow() {
    setFlowState('idle');
    setLockType('TEMPORARY');
    setDurationDays('14');
    setLockReason('');
    setEstimatedLockedUntil(null);
    setUnlockReason('');
    setDeleteReason('');
    setErrorMessage('');
  }

  function openDeleteFlow() {
    setErrorMessage('');
    setSuccessMessage('');
    setDeleteReason('');
    setFlowState('delete-input');
  }

  function handleDeleteContinue(event: FormEvent) {
    event.preventDefault();
    if (guardMessage) return;
    setErrorMessage('');
    setSuccessMessage('');

    const trimmedReason = deleteReason.trim();
    if (!trimmedReason) {
      setErrorMessage(t('Vui lòng nhập lý do xóa tài khoản.'));
      return;
    }
    if (trimmedReason.length > 1000) {
      setErrorMessage(t('Lý do xóa tài khoản không được vượt quá 1000 ký tự.'));
      return;
    }

    setFlowState('delete-confirm');
  }

  async function handleDeleteConfirm() {
    if (guardMessage) return;
    setErrorMessage('');
    setSuccessMessage('');

    setBusy(true);
    try {
      const updated = await deleteAdminUser(detail.id, {
        reason: deleteReason.trim(),
        expectedVersion: detail.version,
      });
      setFlowState('idle');
      setDeleteReason('');
      setSuccessMessage(t('Đã xóa (vô hiệu hóa vĩnh viễn) tài khoản người dùng.'));
      await onRestrictionChanged(updated);
    } catch (cause) {
      setFlowState('idle');
      if (cause instanceof ApiError && cause.status === 409) {
        await triggerConflictReload();
        setErrorMessage(t('{0} Đã tự động tải lại thông tin tài khoản mới nhất.', cause.message));
      } else {
        setErrorMessage((cause as Error).message || t('Không thể xóa tài khoản.'));
      }
    } finally {
      setBusy(false);
    }
  }

  function handleLockContinue(event: FormEvent) {
    event.preventDefault();
    if (guardMessage) return;
    setErrorMessage('');
    setSuccessMessage('');

    const trimmedReason = lockReason.trim();
    if (lockType === 'TEMPORARY') {
      const num = Number(durationDays);
      if (durationDays.trim() === '' || !Number.isInteger(num) || num < 1 || num > 365) {
        setErrorMessage(t('Số ngày khóa tạm thời phải là số nguyên từ 1 đến 365 ngày.'));
        return;
      }
      setEstimatedLockedUntil(new Date(Date.now() + num * 24 * 60 * 60 * 1000).toISOString());
    } else {
      setEstimatedLockedUntil(null);
    }

    if (!trimmedReason) {
      setErrorMessage(t('Vui lòng nhập lý do khóa tài khoản.'));
      return;
    }
    if (trimmedReason.length > 1000) {
      setErrorMessage(t('Lý do khóa tài khoản không được vượt quá 1000 ký tự.'));
      return;
    }

    setFlowState('lock-confirm');
  }

  async function handleLockConfirm() {
    if (guardMessage) return;
    setErrorMessage('');
    setSuccessMessage('');

    const trimmedReason = lockReason.trim();
    const parsedDuration = lockType === 'TEMPORARY' ? Number(durationDays) : undefined;

    setBusy(true);
    try {
      const updated = await lockAdminUser(detail.id, {
        lockType,
        ...(lockType === 'TEMPORARY' ? { durationDays: parsedDuration } : { appealable: true }),
        reason: trimmedReason,
        expectedVersion: detail.version,
      });
      setFlowState('idle');
      setLockReason('');
      setEstimatedLockedUntil(null);
      setSuccessMessage(
        lockType === 'PERMANENT'
          ? t('Đã khóa vĩnh viễn tài khoản (bảo lưu quyền khiếu nại).')
          : t('Đã khóa tạm thời tài khoản trong {0} ngày.', parsedDuration),
      );
      await onRestrictionChanged(updated);
    } catch (cause) {
      setFlowState('idle');
      if (cause instanceof ApiError && cause.status === 409) {
        await triggerConflictReload();
        setErrorMessage(t('{0} Đã tự động tải lại thông tin tài khoản mới nhất.', cause.message));
      } else {
        setErrorMessage((cause as Error).message || t('Không thể khóa tài khoản.'));
      }
    } finally {
      setBusy(false);
    }
  }

  function handleUnlockContinue(event: FormEvent) {
    event.preventDefault();
    if (guardMessage) return;
    setErrorMessage('');
    setSuccessMessage('');

    const trimmedReason = unlockReason.trim();
    if (!trimmedReason) {
      setErrorMessage(t('Vui lòng nhập lý do mở khóa tài khoản.'));
      return;
    }
    if (trimmedReason.length > 1000) {
      setErrorMessage(t('Lý do mở khóa tài khoản không được vượt quá 1000 ký tự.'));
      return;
    }

    setFlowState('unlock-confirm');
  }

  async function handleUnlockConfirm() {
    if (guardMessage) return;
    setErrorMessage('');
    setSuccessMessage('');

    const trimmedReason = unlockReason.trim();
    setBusy(true);
    try {
      const updated = await unlockAdminUser(detail.id, {
        reason: trimmedReason,
        expectedVersion: detail.version,
      });
      setFlowState('idle');
      setUnlockReason('');
      setSuccessMessage(t('Đã mở khóa tài khoản thành công.'));
      await onRestrictionChanged(updated);
    } catch (cause) {
      setFlowState('idle');
      if (cause instanceof ApiError && cause.status === 409) {
        await triggerConflictReload();
        setErrorMessage(t('{0} Trạng thái đã thay đổi; đã tự động tải lại thông tin tài khoản.', cause.message));
      } else {
        setErrorMessage((cause as Error).message || t('Không thể mở khóa tài khoản.'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="restriction-section" aria-label={t('Kiểm soát hạn chế tài khoản')}>
      <div className="restriction-banner-header">
        <div>
          <p className="eyebrow" style={{ marginBottom: 6 }}>
            {t('QUẢN LÝ TRẠNG THÁI HẠN CHẾ')}
          </p>
          <h3 style={{ margin: 0 }}>{t('Khóa & mở khóa tài khoản')}</h3>
        </div>

        {flowState === 'idle' && (
          <div className="form-actions-inline">
            <button
              type="button"
              className="button button-danger button-compact"
              disabled={controlsDisabled}
              onClick={openLockFlow}
            >
              {t('Khóa tài khoản')}
            </button>
            {isLocked && (
              <button
                type="button"
                className="button button-primary button-compact"
                disabled={controlsDisabled}
                onClick={openUnlockFlow}
              >
                {t('Mở khóa tài khoản')}
              </button>
            )}
            <button
              type="button"
              className="button button-danger button-compact"
              disabled={controlsDisabled}
              onClick={openDeleteFlow}
            >
              {t('Xóa tài khoản')}
            </button>
          </div>
        )}
      </div>

      {isLocked && (
        <div className="restriction-banner" aria-label={t('Trạng thái hạn chế hiện tại')}>
          <div className="restriction-banner-header">
            <h3>{t('Quyết định khóa đang có hiệu lực')}</h3>
            <div className="badge-group">
              <span className={statusBadge.className}>{statusBadge.label}</span>
              {detail.appealable && (
                <span className="status-badge status-badge-appeal">{t('Có quyền khiếu nại')}</span>
              )}
            </div>
          </div>
          <dl className="meta-list">
            <div>
              <dt>{t('Hình thức hạn chế')}</dt>
              <dd>
                {detail.restrictionType === 'KHOA_VINH_VIEN'
                  ? t('Khóa vĩnh viễn (KHOA_VINH_VIEN)')
                  : detail.restrictionType === 'KHOA_TAM_THOI'
                    ? t('Khóa tạm thời (KHOA_TAM_THOI)')
                    : t('Đang bị khóa')}
              </dd>
            </div>
            <div>
              <dt>{t('Hiệu lực khóa đến')}</dt>
              <dd>
                {detail.lockedUntil ? formatDateTime(detail.lockedUntil) : t('Không có mốc tự mở khóa (khóa vĩnh viễn)')}
              </dd>
            </div>
            <div>
              <dt>{t('Điểm uy tín hiện tại')}</dt>
              <dd>{detail.reputationScore}</dd>
            </div>
            <div>
              <dt>{t('Lý do hạn chế')}</dt>
              <dd>{detail.restrictionReason || t('Chưa ghi nhận lý do')}</dd>
            </div>
          </dl>
        </div>
      )}

      {guardMessage && (
        <p className="notice notice-error" role="note">
          {guardMessage}
        </p>
      )}
      {successMessage && (
        <p className="notice notice-success" role="status">
          {successMessage}
        </p>
      )}
      {flowState === 'idle' && errorMessage && (
        <p className="notice notice-error" role="alert">
          {errorMessage}
        </p>
      )}

      {(flowState === 'lock-input' || flowState === 'lock-confirm') && (
        <section className="account-card" aria-label={t('Biểu mẫu khóa tài khoản')}>
          <p className="eyebrow">{t('ÁP DỤNG HẠN CHẾ')}</p>
          <h3>{t('Khóa tài khoản')}</h3>
          <p className="form-help" style={{ marginBottom: 16 }}>
            {t('Chọn hình thức khóa và nhập lý do cụ thể trước khi xác nhận áp dụng chế tài.')}
          </p>

          {flowState === 'lock-input' ? (
            <form className="admin-form" onSubmit={handleLockContinue} noValidate>
              <div className="radio-group" role="radiogroup" aria-label={t('Hình thức khóa tài khoản')}>
                <label className={`radio-option ${lockType === 'TEMPORARY' ? 'radio-option-active' : ''}`}>
                  <input
                    type="radio"
                    name="lock-type"
                    value="TEMPORARY"
                    checked={lockType === 'TEMPORARY'}
                    disabled={controlsDisabled}
                    onChange={() => setLockType('TEMPORARY')}
                  />
                  {t('Khóa tạm thời')}
                </label>
                <label className={`radio-option ${lockType === 'PERMANENT' ? 'radio-option-active' : ''}`}>
                  <input
                    type="radio"
                    name="lock-type"
                    value="PERMANENT"
                    checked={lockType === 'PERMANENT'}
                    disabled={controlsDisabled}
                    onChange={() => setLockType('PERMANENT')}
                  />
                  {t('Khóa vĩnh viễn')}
                </label>
              </div>

              {lockType === 'TEMPORARY' ? (
                <label htmlFor="lock-duration-days">
                  {t('Số ngày khóa tạm thời (1–365 ngày) *')}
                  <input
                    id="lock-duration-days"
                    type="number"
                    min={1}
                    max={365}
                    value={durationDays}
                    disabled={controlsDisabled}
                    onChange={(e) => setDurationDays(e.target.value)}
                  />
                </label>
              ) : (
                <p className="notice">
                  {t('Theo quy định, khóa vĩnh viễn không có mốc tự mở khóa và bảo lưu quyền gửi khiếu nại kèm bằng chứng của thành viên.')}
                </p>
              )}

              <label htmlFor="lock-reason">
                {t('Lý do khóa tài khoản *')}
                <textarea
                  id="lock-reason"
                  placeholder={t('Nêu rõ hành vi vi phạm và căn cứ xử lý...')}
                  value={lockReason}
                  disabled={controlsDisabled}
                  onChange={(e) => setLockReason(e.target.value)}
                />
              </label>

              {errorMessage && (
                <p className="notice notice-error" role="alert">
                  {errorMessage}
                </p>
              )}

              <div className="form-actions-inline">
                <button type="submit" className="button button-danger" disabled={controlsDisabled}>
                  {t('Tiếp tục')}
                </button>
                <button type="button" className="button" disabled={controlsDisabled} onClick={cancelFlow}>
                  {t('Hủy')}
                </button>
              </div>
            </form>
          ) : (
            <div className="admin-form" aria-label={t('Xác nhận quyết định khóa')}>
              <div className="confirm-summary">
                <h4>{t('Tóm tắt quyết định khóa tài khoản')}</h4>
                <dl className="meta-list">
                  <div>
                    <dt>{t('Trạng thái đích')}</dt>
                    <dd>
                      {lockType === 'PERMANENT'
                        ? t('Bị khóa — Khóa vĩnh viễn')
                        : t('Bị khóa — Khóa tạm thời ({0} ngày)', durationDays)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Mốc thời gian kết thúc khóa dự kiến')}</dt>
                    <dd>
                      {lockType === 'PERMANENT' ? (
                        <span>
                          {t('Không có mốc tự mở khóa ·')}{' '}
                          <span className="status-badge status-badge-appeal">{t('Có quyền khiếu nại')}</span>
                        </span>
                      ) : (
                        formatDateTime(estimatedLockedUntil)
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Lý do khóa')}</dt>
                    <dd>{lockReason.trim()}</dd>
                  </div>
                </dl>
              </div>

              {errorMessage && (
                <p className="notice notice-error" role="alert">
                  {errorMessage}
                </p>
              )}

              <div className="form-actions-inline">
                <button
                  type="button"
                  className="button button-danger"
                  disabled={controlsDisabled}
                  onClick={() => void handleLockConfirm()}
                >
                  {busy ? t('Đang khóa tài khoản…') : t('Xác nhận khóa')}
                </button>
                <button type="button" className="button" disabled={busy} onClick={cancelFlow}>
                  {t('Hủy')}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {(flowState === 'unlock-input' || flowState === 'unlock-confirm') && (
        <section className="account-card" aria-label={t('Biểu mẫu mở khóa tài khoản')}>
          <p className="eyebrow">{t('KHÔI PHỤC TRUY CẬP')}</p>
          <h3>{t('Mở khóa tài khoản')}</h3>
          <p className="form-help" style={{ marginBottom: 16 }}>
            {t('Kết thúc hiệu lực quyết định khóa hiện hành; điểm uy tín hiện tại (')}{detail.reputationScore}{t(') được giữ nguyên theo quy định.')}
          </p>

          {flowState === 'unlock-input' ? (
            <form className="admin-form" onSubmit={handleUnlockContinue} noValidate>
              <label htmlFor="unlock-reason">
                {t('Lý do mở khóa tài khoản *')}
                <textarea
                  id="unlock-reason"
                  placeholder={t('Ghi rõ kết quả xác minh khiếu nại hoặc căn cứ mở khóa...')}
                  value={unlockReason}
                  disabled={controlsDisabled}
                  onChange={(e) => setUnlockReason(e.target.value)}
                />
              </label>

              {errorMessage && (
                <p className="notice notice-error" role="alert">
                  {errorMessage}
                </p>
              )}

              <div className="form-actions-inline">
                <button type="submit" className="button button-primary" disabled={controlsDisabled}>
                  {t('Tiếp tục')}
                </button>
                <button type="button" className="button" disabled={controlsDisabled} onClick={cancelFlow}>
                  {t('Hủy')}
                </button>
              </div>
            </form>
          ) : (
            <div className="admin-form" aria-label={t('Xác nhận quyết định mở khóa')}>
              <div className="confirm-summary">
                <h4>{t('Xác nhận quyết định mở khóa tài khoản')}</h4>
                <dl className="meta-list">
                  <div>
                    <dt>{t('Trạng thái quyền sẽ khôi phục')}</dt>
                    <dd>{restoredStatusLabel}</dd>
                  </div>
                  <div>
                    <dt>{t('Điểm uy tín sau mở khóa')}</dt>
                    <dd>{detail.reputationScore} {t('(giữ nguyên)')}</dd>
                  </div>
                  <div>
                    <dt>{t('Lý do mở khóa')}</dt>
                    <dd>{unlockReason.trim()}</dd>
                  </div>
                </dl>
              </div>

              {errorMessage && (
                <p className="notice notice-error" role="alert">
                  {errorMessage}
                </p>
              )}

              <div className="form-actions-inline">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={controlsDisabled}
                  onClick={() => void handleUnlockConfirm()}
                >
                  {busy ? t('Đang mở khóa…') : t('Xác nhận mở khóa')}
                </button>
                <button type="button" className="button" disabled={busy} onClick={cancelFlow}>
                  {t('Hủy')}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {(flowState === 'delete-input' || flowState === 'delete-confirm') && (
        <section className="account-card" aria-label={t('Biểu mẫu xóa tài khoản')}>
          <p className="eyebrow">{t('XÓA TÀI KHOẢN')}</p>
          <h3>{t('Xóa tài khoản người dùng')}</h3>
          <p className="form-help" style={{ marginBottom: 16 }}>
            {t('Xóa là vô hiệu hóa vĩnh viễn: tài khoản không thể đăng nhập, mọi phiên bị kết thúc và các tin đang hiển thị bị ẩn. Lịch sử giao dịch và địa chỉ email được bảo lưu.')}
          </p>

          {flowState === 'delete-input' ? (
            <form className="admin-form" onSubmit={handleDeleteContinue} noValidate>
              <label htmlFor="delete-reason">
                {t('Lý do xóa tài khoản *')}
                <textarea
                  id="delete-reason"
                  placeholder={t('Ghi rõ căn cứ vô hiệu hóa tài khoản khỏi hệ thống...')}
                  maxLength={1000}
                  value={deleteReason}
                  disabled={controlsDisabled}
                  onChange={(e) => setDeleteReason(e.target.value)}
                />
              </label>

              {errorMessage && (
                <p className="notice notice-error" role="alert">
                  {errorMessage}
                </p>
              )}

              <div className="form-actions-inline">
                <button type="submit" className="button button-danger" disabled={controlsDisabled}>
                  {t('Tiếp tục')}
                </button>
                <button type="button" className="button" disabled={controlsDisabled} onClick={cancelFlow}>
                  {t('Hủy')}
                </button>
              </div>
            </form>
          ) : (
            <div className="admin-form" aria-label={t('Xác nhận quyết định xóa tài khoản')}>
              <div className="confirm-summary">
                <h4>{t('Xác nhận quyết định xóa tài khoản')}</h4>
                <dl className="meta-list">
                  <div>
                    <dt>{t('Trạng thái đích')}</dt>
                    <dd>{t('Vô hiệu hóa (VO_HIEU_HOA) — không thể khôi phục bằng mở khóa')}</dd>
                  </div>
                  <div>
                    <dt>{t('Hệ quả')}</dt>
                    <dd>{t('Ẩn toàn bộ tin đang hiển thị, kết thúc mọi phiên đăng nhập của người dùng, giữ lịch sử giao dịch.')}</dd>
                  </div>
                  <div>
                    <dt>{t('Lý do xóa')}</dt>
                    <dd>{deleteReason.trim()}</dd>
                  </div>
                </dl>
              </div>

              {errorMessage && (
                <p className="notice notice-error" role="alert">
                  {errorMessage}
                </p>
              )}

              <div className="form-actions-inline">
                <button
                  type="button"
                  className="button button-danger"
                  disabled={controlsDisabled}
                  onClick={() => void handleDeleteConfirm()}
                >
                  {busy ? t('Đang xóa tài khoản…') : t('Xác nhận xóa vĩnh viễn')}
                </button>
                <button type="button" className="button" disabled={busy} onClick={cancelFlow}>
                  {t('Hủy')}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
