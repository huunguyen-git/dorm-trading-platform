import { useTranslation } from '../i18n';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ApiError } from '../api/client';
import { adminProfiles, formatTime, kindLabel, type PendingProfile } from '../profiles/api';

const PAGE_SIZE = 20;
type PageResult =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'success'; items: PendingProfile[]; hasNext: boolean };

export default function PendingProfilesPage() {
  const t = useTranslation();
  const flash = (useLocation().state as { done?: string } | null)?.done ?? '';
  const [request, setRequest] = useState({ offset: 0 });
  const [result, setResult] = useState<PageResult>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    void adminProfiles.pending(request.offset, PAGE_SIZE + 1).then((items) => {
      if (active) {
        setResult({ status: 'success', items: items.slice(0, PAGE_SIZE), hasNext: items.length > PAGE_SIZE });
      }
    }).catch((cause: Error) => {
      if (active) {
        const message = cause instanceof ApiError && cause.status === 403
          ? t('Tài khoản không có quyền duyệt hồ sơ.')
          : cause.message;
        setResult({ status: 'error', message });
      }
    });
    return () => { active = false; };
  }, [request]);

  const load = (offset: number) => {
    setResult({ status: 'loading' });
    setRequest({ offset });
  };
  const { offset } = request;
  const loading = result.status === 'loading';

  return <section className="page-content">
    <header className="page-heading"><h1>{t('Hồ sơ chờ duyệt')}</h1></header>
    <div className="toolbar"><button className="button" disabled={loading} onClick={() => load(offset)}>{t('Làm mới')}</button></div>
    {flash && <p className="notice notice-success" role="status">{flash}</p>}
    {result.status === 'error' && <p className="notice notice-error" role="alert">{result.message}</p>}
    {loading && <p role="status">{t('Đang tải…')}</p>}
    {result.status === 'success' && (result.items.length === 0
      ? <p className="notice" role="status">{offset === 0 ? t('Không có hồ sơ nào đang chờ duyệt.') : t('Trang này đã hết hồ sơ.')}</p>
      : <ul className="profile-list">
        {result.items.map((item) => <li key={item.id}>
          <Link className="profile-row" to={`/profiles/${item.id}`}>
            <span className="profile-row-main"><strong>{item.name}</strong><span className="profile-row-meta">{t('MSSV')} {item.studentId} · {item.email}</span></span>
            <span className="profile-row-side"><span className="status-badge">{kindLabel(item.kind)}</span><time dateTime={item.submittedAt}>{formatTime(item.submittedAt)}</time></span>
          </Link>
        </li>)}
      </ul>)}
    <div className="pager">
      <button className="button" disabled={loading || offset === 0} onClick={() => load(offset - PAGE_SIZE)}>{t('Trang trước')}</button>
      <button className="button" disabled={result.status !== 'success' || !result.hasNext} onClick={() => load(offset + PAGE_SIZE)}>{t('Trang sau')}</button>
    </div>
  </section>;
}
