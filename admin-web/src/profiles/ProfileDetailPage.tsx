import { useTranslation } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { adminProfiles, type Profile } from '../profiles/api';

const MIN_REASON = 3;
const MAX_REASON = 1000;

export default function ProfileDetailPage() {
  const t = useTranslation();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cardUrl, setCardUrl] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reasonError, setReasonError] = useState('');
  // Tách khỏi `error` vì `load()` xóa `error` mỗi lần chạy và sẽ nuốt mất thông báo xung đột.
  const [stale, setStale] = useState('');

  const [refresh, setRefresh] = useState(0);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      // Server trả 409 ở bước quyết định nếu người khác đã xử lý; chi tiết luôn đọc được để trang không kẹt.
      const fresh = await adminProfiles.detail(id);
      setProfile(fresh);
      setCardUrl(fresh.hasStudentCard ? await adminProfiles.cardUrl(id) : null);
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      setError(status === 404 ? t('Hồ sơ không tồn tại.') : (cause as Error).message);
    } finally { setLoading(false); }
  }, [t, id, refresh]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => { if (cardUrl) URL.revokeObjectURL(cardUrl); }, [cardUrl]);

  async function decide(action: 'approve' | 'reject') {
    if (!profile) return;
    setBusy(true); setError(''); setReasonError('');
    try {
      if (action === 'approve') await adminProfiles.approve(id, profile.version);
      else {
        const trimmed = reason.trim();
        if (trimmed.length < MIN_REASON || trimmed.length > MAX_REASON) { setReasonError(t('Lý do từ chối cần {0}–{1} ký tự.', MIN_REASON, MAX_REASON)); return; }
        await adminProfiles.reject(id, trimmed, profile.version);
      }
      // UC-02 §3.3: hệ thống chỉ xếp email vào hàng đợi, chưa chắc SMTP đã gửi xong.
      navigate('/profiles', { replace: true, state: { done: action === 'approve' ? t('Đã chấp thuận hồ sơ.') : t('Đã từ chối hồ sơ. Email thông báo đã được xếp hàng gửi.') } });
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      const code = cause instanceof ApiError ? cause.code : undefined;
      // 409 PROFILE_CHANGED: người dùng sửa hồ sơ sau khi trang này tải; PROFILE_ALREADY_HANDLED: đã có người quyết định.
      // 409 khác (vd STUDENT_ID_IN_USE) phải hiện lý do thật.
      if (status === 409 && (code === 'PROFILE_CHANGED' || code === 'PROFILE_ALREADY_HANDLED')) {
        setRejecting(false);
        setStale(code === 'PROFILE_CHANGED'
          ? t('Hồ sơ đã được người dùng cập nhật sau khi bạn mở trang. Thông tin vừa được làm mới, hãy xem lại trước khi quyết định.')
          : t('Hồ sơ đã được người khác xử lý. Thông tin vừa được làm mới.'));
        setRefresh((value) => value + 1);
      } else if (status === 400) setReasonError((cause as Error).message);
      else setError((cause as Error).message);
    } finally { setBusy(false); }
  }

  if (loading) return <section className="page-content"><p role="status">{t('Đang tải hồ sơ…')}</p></section>;
  if (!profile) return <section className="page-content">
    <p className="notice notice-error" role="alert">{error || t('Không tìm thấy hồ sơ.')}</p>
    <button className="button" onClick={() => navigate('/profiles')}>{t('Quay lại danh sách')}</button>
  </section>;

  const rows: [string, string | null][] = [
    [t('Họ tên'), profile.name], [t('MSSV'), profile.studentId], ['Email', profile.email], [t('Số điện thoại'), profile.phone],
    [t('Trường'), profile.school], [t('Cơ sở'), profile.campus], [t('Ngành học'), profile.major], [t('Niên khóa'), profile.cohort],
    // Tình trạng học tập nằm trong bản chờ duyệt nên kiểm duyệt viên phải thấy trước khi quyết định.
    [t('Tình trạng học tập'), profile.studyStatus === 'DA_TOT_NGHIEP' ? t('Đã tốt nghiệp') : profile.studyStatus === 'DANG_HOC' ? t('Đang học') : null],
  ];
  // Hồ sơ đã xử lý (duyệt hoặc từ chối) không quyết định lại được, server sẽ trả 409.
  const decidable = profile.profileStatus === 'CHO_DUYET';
  return <section className="page-content profile-detail">
    <header className="page-heading"><h1>{profile.name}</h1></header>
    {stale && <p className="notice notice-error" role="alert">{stale}</p>}
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    <div className="profile-detail-grid">
      <div className="account-card">
        <dl className="account-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || t('Chưa cập nhật')}</dd></div>)}</dl>
        <p className="form-help">{t('Điểm uy tín hiện tại')} {profile.reputation} {t('· Trạng thái')} {profile.profileStatus}</p>
        {profile.rejectReason && <p className="notice">{t('Lý do từ chối gần nhất:')} {profile.rejectReason}</p>}
      </div>
      <div className="account-card">
        <h2>{t('Ảnh thẻ sinh viên')}</h2>
        {cardUrl ? <a className="card-link" href={cardUrl} target="_blank" rel="noreferrer">
          <img className="card-image" src={cardUrl} alt={t('Ảnh thẻ của {0}', profile.name)} />
          <span className="form-help">{t('Mở ảnh ở kích thước đầy đủ')}</span>
        </a> : <p className="notice">{t('Người dùng chưa tải ảnh thẻ.')}</p>}
        {rejecting ? <div className="reject-box">
          <label htmlFor="reject-reason">{t('Lý do từ chối (')}{MIN_REASON}–{MAX_REASON} {t('ký tự)')}
            <textarea id="reject-reason" rows={4} maxLength={MAX_REASON} value={reason} disabled={busy}
              aria-invalid={!!reasonError} aria-describedby={reasonError ? 'reject-reason-error' : undefined}
              onChange={(e) => { setReason(e.target.value); setReasonError(''); }} />
          </label>
          {reasonError && <p className="error" id="reject-reason-error" role="alert">{reasonError}</p>}
          <div className="form-options">
            <button className="button button-primary" data-testid="confirm-reject" disabled={busy} onClick={() => void decide('reject')}>{busy ? t('Đang gửi…') : t('Xác nhận từ chối')}</button>
            <button className="button" type="button" disabled={busy} onClick={() => { setRejecting(false); setReasonError(''); }}>{t('Huỷ')}</button>
          </div>
        </div> : <>
          <button className="button button-primary" data-testid="approve" disabled={busy || !decidable} onClick={() => void decide('approve')}>{busy ? t('Đang xử lý…') : t('Chấp thuận')}</button>
          <button className="button" data-testid="reject" disabled={busy || !decidable} onClick={() => setRejecting(true)}>{t('Từ chối')}</button>
        </>}
        {!decidable && <p className="notice">{t('Hồ sơ này đã được xử lý nên không thể duyệt hay từ chối lại.')}</p>}
        <button className="button" disabled={busy} onClick={() => navigate('/profiles')}>{t('Quay lại')}</button>
      </div>
    </div>
  </section>;
}
