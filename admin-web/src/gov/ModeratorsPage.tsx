import { locale, translate, useTranslation } from '../i18n';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { AuditHistory, Dialog, LoadState, Pagination, dateTime, errorMessage, isConflict, listPath, readable, usePage } from './shared';
import { seniorApi, type Candidate, type Moderator } from './types';

function candidateReason(candidate: Candidate) {
  if (candidate.isModerator) return translate('Đã là kiểm duyệt viên');
  if (candidate.accountStatus !== 'HOAT_DONG') return translate('Tài khoản {0}', readable(candidate.accountStatus).toLocaleLowerCase(locale()));
  if (!candidate.emailVerified) return translate('Chưa xác minh email');
  if (!candidate.profileApproved) return translate('Hồ sơ chưa được duyệt');
  return '';
}

function AppointDialog({ onClose, onSuccess }: { onClose: () => void; onSuccess: (message: string) => void }) {
  const t = useTranslation();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const candidates = usePage<Candidate>(listPath('moderator-candidates', page, { q: query }));
  function searchCandidates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setQuery(search.trim()); setPage(0); candidates.reload();
  }
  async function appoint() {
    if (!selected || busy || candidateReason(selected)) return;
    setBusy(true); setError(''); setConflict(false);
    try {
      await api<Moderator>(`${seniorApi}/moderators`, { method: 'POST', body: JSON.stringify({ userId: selected.userId }) });
      onSuccess(t('Đã bổ nhiệm {0} làm kiểm duyệt viên.', selected.name));
    } catch (cause) { setError(errorMessage(cause)); setConflict(isConflict(cause)); }
    finally { setBusy(false); }
  }
  return <Dialog title={selected ? t('Xác nhận bổ nhiệm') : t('Thêm kiểm duyệt viên')} busy={busy} onClose={onClose}>
    {error && <div className="notice notice-error" role="alert"><p>{error}</p>{conflict && <><p>{t('Thông tin hoặc quyền đã thay đổi. Tải lại danh sách và kiểm tra điều kiện trước khi chọn lại.')}</p><button type="button" className="button" disabled={busy} onClick={() => { candidates.reload(); setSelected(null); setError(''); setConflict(false); }}>{t('Tải lại ứng viên')}</button></>}</div>}
    {selected ? <>
      <p>{t('Bổ nhiệm')} <strong>{selected.name}</strong> {t('làm kiểm duyệt viên? Người này sẽ có quyền kiểm duyệt tin đăng và xử lý báo cáo.')}</p>
      <dl className="gov-identity"><div><dt>{t('MSSV')}</dt><dd>{selected.studentId}</dd></div><div><dt>Email</dt><dd>{selected.email}</dd></div></dl>
      <div className="gov-dialog-actions"><button type="button" className="button" disabled={busy} onClick={onClose}>{t('Hủy')}</button><button type="button" className="button" disabled={busy} onClick={() => { setSelected(null); setError(''); setConflict(false); }}>{t('Chọn người khác')}</button><button type="button" className="button button-primary" disabled={busy || conflict} onClick={() => void appoint()}>{busy ? t('Đang bổ nhiệm…') : t('Xác nhận bổ nhiệm')}</button></div>
    </> : <>
      <p className="gov-muted">{t('Chọn tài khoản đang hoạt động, đã xác minh email, có hồ sơ được duyệt và chưa là kiểm duyệt viên.')}</p>
      <form className="gov-toolbar" onSubmit={searchCandidates}><label className="gov-search" htmlFor="candidate-search">{t('Tìm người dùng')}<input id="candidate-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Họ tên, MSSV hoặc email')} autoFocus /></label><button className="button" type="submit">{t('Tìm kiếm')}</button></form>
      <LoadState {...candidates} empty={candidates.data?.items.length === 0} emptyText={t('Không tìm thấy người dùng. Thử họ tên, MSSV hoặc email khác.')} />
      {candidates.data && candidates.data.items.length > 0 && <div className="gov-table-wrap"><table className="gov-table"><caption className="gov-sr-only">{t('Kết quả tìm người dùng để bổ nhiệm')}</caption><thead><tr><th scope="col">{t('Người dùng')}</th><th scope="col">{t('MSSV / Email')}</th><th scope="col">{t('Điều kiện')}</th><th scope="col">{t('Thao tác')}</th></tr></thead><tbody>{candidates.data.items.map((candidate) => {
        const reason = candidateReason(candidate);
        return <tr key={candidate.userId}><td data-label={t('Người dùng')}><strong>{candidate.name}</strong></td><td data-label={t('MSSV / Email')}><span className="gov-cell-line">{candidate.studentId}</span>{candidate.email}</td><td data-label={t('Điều kiện')}><span className={`status-badge ${reason ? '' : 'gov-badge-active'}`}>{reason || t('Đủ điều kiện')}</span></td><td data-label={t('Thao tác')}><button type="button" className="button" disabled={!!reason} aria-label={t('Chọn {0}', candidate.name)} onClick={() => { setSelected(candidate); setError(''); setConflict(false); }}>{t('Chọn')}</button></td></tr>;
      })}</tbody></table></div>}
      <Pagination page={page} data={candidates.data} loading={candidates.loading} onPage={setPage} label={t('Phân trang ứng viên')} />
      <div className="gov-dialog-actions"><button type="button" className="button" onClick={onClose}>{t('Hủy')}</button></div>
    </>}
  </Dialog>;
}

export default function ModeratorsPage() {
  const t = useTranslation();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<Moderator | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [success, setSuccess] = useState('');
  const moderators = usePage<Moderator>(listPath('moderators', page, { q: query }), revision);
  function mutationSucceeded(message: string) {
    setSuccess(message); setAdding(false); setRevoking(null); setPage(0); setRevision((value) => value + 1);
  }
  async function revoke() {
    if (!revoking || busy) return;
    setBusy(true); setError(''); setConflict(false);
    try {
      const params = new URLSearchParams({ assignmentId: revoking.assignmentId });
      await api<void>(`${seniorApi}/moderators/${encodeURIComponent(revoking.userId)}?${params}`, { method: 'DELETE' });
      mutationSucceeded(t('Đã thu hồi vai trò kiểm duyệt viên của {0}. Báo cáo đang xử lý được trả về hàng chờ.', revoking.name));
    } catch (cause) { setError(errorMessage(cause)); setConflict(isConflict(cause)); }
    finally { setBusy(false); }
  }
  return <section className="page-content gov-page">
    <header className="page-heading gov-page-heading"><div><p className="eyebrow">{t('QUẢN TRỊ CỘNG ĐỒNG')}</p><h1>{t('Quản lý kiểm duyệt viên')}</h1><p>{t('Bổ nhiệm đúng người, quản lý vai trò và theo dõi mọi thay đổi.')}</p></div><button type="button" className="button button-primary" onClick={() => { setSuccess(''); setAdding(true); }}>{t('Thêm kiểm duyệt viên')}</button></header>
    {success && <p className="notice notice-success" role="status">{success}</p>}
    <section className="gov-card" aria-label={t('Danh sách kiểm duyệt viên')}>
      <form className="gov-toolbar" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); setPage(0); moderators.reload(); }}><label className="gov-search" htmlFor="moderator-search">{t('Tìm kiểm duyệt viên')}<input id="moderator-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Họ tên, MSSV hoặc email')} /></label><button className="button" type="submit">{t('Tìm kiếm')}</button><button className="button" type="button" disabled={moderators.loading} onClick={moderators.reload}>{t('Tải lại')}</button></form>
      <LoadState {...moderators} empty={moderators.data?.items.length === 0} emptyText={query ? t('Không có kiểm duyệt viên phù hợp. Hãy đổi từ khóa tìm kiếm.') : t('Chưa có kiểm duyệt viên. Chọn “Thêm kiểm duyệt viên” để bổ nhiệm.')} />
      {moderators.data && moderators.data.items.length > 0 && <div className="gov-table-wrap"><table className="gov-table"><caption className="gov-sr-only">{t('Danh sách kiểm duyệt viên hiện hành')}</caption><thead><tr><th scope="col">{t('Họ tên')}</th><th scope="col">{t('MSSV')}</th><th scope="col">Email</th><th scope="col">{t('Ngày bổ nhiệm')}</th><th scope="col">{t('Thao tác')}</th></tr></thead><tbody>{moderators.data.items.map((moderator) => <tr key={moderator.assignmentId}><td data-label={t('Họ tên')}><strong>{moderator.name}</strong><span className="gov-cell-line gov-muted">{readable(moderator.accountStatus)}</span></td><td data-label={t('MSSV')}>{moderator.studentId}</td><td data-label="Email">{moderator.email}</td><td data-label={t('Ngày bổ nhiệm')}><time dateTime={moderator.appointedAt}>{dateTime(moderator.appointedAt)}</time></td><td data-label={t('Thao tác')}><button type="button" className="button gov-button-danger" aria-label={t('Thu hồi vai trò của {0}', moderator.name)} onClick={() => { setRevoking(moderator); setError(''); setConflict(false); setSuccess(''); }}>{t('Thu hồi vai trò')}</button></td></tr>)}</tbody></table></div>}
      <Pagination page={page} data={moderators.data} loading={moderators.loading} onPage={setPage} label={t('Phân trang kiểm duyệt viên')} />
    </section>
    <AuditHistory resourceType="MODERATOR" revision={revision} />
    {adding && <AppointDialog onClose={() => setAdding(false)} onSuccess={mutationSucceeded} />}
    {revoking && <Dialog title={t('Xác nhận thu hồi vai trò')} busy={busy} onClose={() => setRevoking(null)}>
      <p>{t('Thu hồi vai trò kiểm duyệt viên của')} <strong>{revoking.name}</strong> ({revoking.studentId})?</p><p className="notice">{t('Các báo cáo người này đang xử lý sẽ được trả về trạng thái')} <strong>{t('Chờ xử lý')}</strong> {t('để phân công lại. Báo cáo đã có kết quả và lịch sử cũ được giữ nguyên.')}</p>
      {error && <div className="notice notice-error" role="alert"><p>{error}</p>{conflict && <><p>{t('Lượt bổ nhiệm có thể đã thay đổi. Hãy tải lại và kiểm tra trước khi thao tác tiếp.')}</p><button type="button" className="button" onClick={() => { setRevoking(null); moderators.reload(); }}>{t('Tải lại danh sách')}</button></>}</div>}
      <div className="gov-dialog-actions"><button type="button" className="button" disabled={busy} onClick={() => setRevoking(null)}>{t('Hủy')}</button><button type="button" className="button gov-button-danger" disabled={busy || conflict} onClick={() => void revoke()}>{busy ? t('Đang thu hồi…') : t('Xác nhận thu hồi')}</button></div>
    </Dialog>}
  </section>;
}
