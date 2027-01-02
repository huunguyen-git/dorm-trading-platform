import { locale, translate, useTranslation } from '../i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, api } from '../api/client';
import { pageSize, seniorApi, type Audit, type Page } from './types';
import './gov.css';

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : translate('Không thể kết nối. Vui lòng thử lại.');
}
export function isConflict(error: unknown) { return error instanceof ApiError && error.status === 409; }
export function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale());
}
export function listPath(resource: string, page: number, filters: Record<string, string> = {}) {
  const query = new URLSearchParams({ page: String(page), size: String(pageSize) });
  Object.entries(filters).forEach(([name, value]) => { if (value.trim()) query.set(name, value.trim()); });
  return `${seniorApi}/${resource}?${query}`;
}

// Every result belongs to its exact request, including reloads. Aborting and checking
// the signal protects searches even when an older response settles after a new one.
export function usePage<T>(path: string, revision: number = 0) {
  const [retry, setRetry] = useState(0);
  const key = `${path}:${revision}:${retry}`;
  const [state, setState] = useState<{ key: string; data?: Page<T>; error?: string }>({ key: '' });
  useEffect(() => {
    const controller = new AbortController();
    setState({ key });
    void api<Page<T>>(path, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ key, data }); },
      (error: unknown) => { if (!controller.signal.aborted) setState({ key, error: errorMessage(error) }); },
    );
    return () => controller.abort();
  }, [path, key]);
  const current = state.key === key ? state : undefined;
  return { data: current?.data, error: current?.error, loading: !current?.data && !current?.error, reload: () => setRetry((value) => value + 1) };
}

export function Pagination({ page, data, loading, onPage, label }: {
  page: number; data?: Page<unknown>; loading: boolean; onPage: (page: number) => void; label: string;
}) {
  const t = useTranslation();
  const total = data?.total;
  const pages = total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize));
  const message = data ? t('{0} kết quả · Trang {1}/{2}', total, page + 1, Math.max(page + 1, pages ?? 1))
    : loading ? t('Đang tải phân trang…') : t('Không có dữ liệu phân trang.');
  return <nav className="gov-pagination" aria-label={label}>
    <span>{message}</span>
    <div className="gov-actions">
      <button type="button" className="button" disabled={loading || page === 0} onClick={() => onPage(page - 1)}>{t('Trước')}</button>
      <button type="button" className="button" disabled={loading || !data || (page + 1) * pageSize >= data.total} onClick={() => onPage(page + 1)}>{t('Sau')}</button>
    </div>
  </nav>;
}

export function LoadState({ loading, error, empty, emptyText, reload }: {
  loading: boolean; error?: string; empty: boolean; emptyText: string; reload: () => void;
}) {
  const t = useTranslation();
  if (error) return <div className="notice notice-error" role="alert"><p>{t('Không tải được dữ liệu:')} {error}</p><button type="button" className="button" onClick={reload}>{t('Thử tải lại')}</button></div>;
  if (loading) return <p className="gov-empty" role="status">{t('Đang tải dữ liệu…')}</p>;
  if (empty) return <p className="gov-empty" role="status">{emptyText}</p>;
  return null;
}

export function Dialog({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const t = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="gov-dialog" aria-labelledby="gov-dialog-title" aria-busy={busy}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="gov-dialog-heading"><h2 id="gov-dialog-title">{title}</h2><button type="button" className="button" disabled={busy} onClick={onClose} aria-label={t('Đóng hộp thoại')}>{t('Đóng')}</button></header>
    {children}
  </dialog>;
}

const labels: Record<string, string> = {
  get name() { return translate('Họ tên / tên mức'); }, get studentId() { return translate('MSSV'); }, email: 'Email', get accountStatus() { return translate('Trạng thái tài khoản'); },
  get appointedAt() { return translate('Ngày bổ nhiệm'); }, get points() { return translate('Điểm trừ'); }, get description() { return translate('Mô tả'); }, get status() { return translate('Trạng thái'); },
  get version() { return translate('Phiên bản'); }, get userId() { return translate('Mã người dùng'); }, get assignmentId() { return translate('Mã lượt bổ nhiệm'); }, get id() { return translate('Mã đối tượng'); },
  get isModerator() { return translate('Là kiểm duyệt viên'); }, get emailVerified() { return translate('Đã xác minh email'); }, get profileApproved() { return translate('Đã duyệt hồ sơ'); },
};
const values: Record<string, string> = {
  get DANG_DUNG() { return translate('Đang sử dụng'); }, get NGUNG_SU_DUNG() { return translate('Ngừng sử dụng'); }, get HOAT_DONG() { return translate('Hoạt động'); },
  get CHO_KICH_HOAT() { return translate('Chờ kích hoạt'); }, get BI_KHOA() { return translate('Bị khóa'); }, get VO_HIEU_HOA() { return translate('Vô hiệu hóa'); },
  get APPOINT_MODERATOR() { return translate('Bổ nhiệm kiểm duyệt viên'); }, get REVOKE_MODERATOR() { return translate('Thu hồi vai trò'); },
  get CREATE_PENALTY() { return translate('Thêm mức phạt'); }, get UPDATE_PENALTY() { return translate('Sửa mức phạt'); }, get DEACTIVATE_PENALTY() { return translate('Ngừng sử dụng mức phạt'); },
};
export function readable(value: unknown, translateStatus = true): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? translate('Có') : translate('Không');
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  return translateStatus && Object.prototype.hasOwnProperty.call(values, text) ? values[text] : text;
}
function Snapshot({ title, value }: { title: string; value: Audit['before'] }) {
  const t = useTranslation();
  return <section className="gov-snapshot"><h4>{title}</h4>{value ? <dl>{Object.entries(value).map(([key, entry]) => <div key={key}><dt>{labels[key] ?? key}</dt><dd>{key.endsWith('At') && typeof entry === 'string' ? dateTime(entry) : readable(entry, key === 'status' || key === 'accountStatus')}</dd></div>)}</dl> : <p>{t('Không có dữ liệu')}</p>}</section>;
}
export function AuditHistory({ resourceType, revision }: { resourceType: Audit['resourceType']; revision: number }) {
  const t = useTranslation();
  const [page, setPage] = useState(0);
  const previousRevision = useRef(revision);
  useEffect(() => {
    if (previousRevision.current !== revision) {
      previousRevision.current = revision;
      setPage(0);
    }
  }, [revision]);
  const history = usePage<Audit>(listPath('audit', page, { resourceType }), revision);
  return <section className="gov-card gov-history" aria-labelledby={`history-${resourceType}`}>
    <header className="gov-section-heading"><div><p className="eyebrow">{t('TRUY VẾT THAY ĐỔI')}</p><h2 id={`history-${resourceType}`}>{t('Lịch sử')} {resourceType === 'MODERATOR' ? t('vai trò kiểm duyệt viên') : t('thang phạt')}</h2><p className="gov-muted">{t('Chỉ đọc · Mới nhất trước · Ghi nhận người thực hiện và giá trị trước / sau.')}</p></div><button type="button" className="button" onClick={history.reload} disabled={history.loading}>{t('Tải lại lịch sử')}</button></header>
    <LoadState {...history} empty={history.data?.items.length === 0} emptyText={t('Chưa có thay đổi được ghi nhận.')} />
    {history.data && <ol className="gov-audit-list">{history.data.items.map((entry) => <li key={entry.id}>
      <div className="gov-audit-heading"><strong>{readable(entry.action)}</strong><time dateTime={entry.happenedAt}>{dateTime(entry.happenedAt)}</time></div>
      <p className="gov-muted">{t('Người thực hiện:')} <strong>{entry.actorName || entry.actorId}</strong></p>
      <details><summary>{t('Xem giá trị trước / sau')}</summary><div className="gov-snapshots"><Snapshot title={t('Trước thay đổi')} value={entry.before} /><Snapshot title={t('Sau thay đổi')} value={entry.after} /></div></details>
    </li>)}</ol>}
    <Pagination page={page} data={history.data} loading={history.loading} onPage={setPage} label={t('Phân trang lịch sử')} />
  </section>;
}
