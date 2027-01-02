import { useTranslation } from '../i18n';
import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import PasswordForm from '../auth/PasswordForm';
import { UniPassLogo } from '../components/UniPassLogo';
import { useAuth } from '../auth/AuthProvider';
import LoginPage from '../auth/LoginPage';
import type { User } from '../auth/session';
import { rolePages } from '../config/rolePages';
import { setLanguage, useLanguage } from '../i18n/language';
import DisputeDetailPage from '../disputes/DisputeDetailPage';
import DisputesQueuePage from '../disputes/DisputesQueuePage';
import ModeratorsPage from '../gov/ModeratorsPage';
import PenaltiesPage from '../gov/PenaltiesPage';
import ReportsModerationPage from '../gov/ReportsModerationPage';
import StatisticsPage from '../gov/StatisticsPage';
import CategoriesPage from '../categories/CategoriesPage';
import ListingsPage from '../listings/ListingsPage';
import OperationsDashboard from '../pages/OperationsDashboard';
import PendingProfilesPage from '../profiles/PendingProfilesPage';
import ProfileDetailPage from '../profiles/ProfileDetailPage';
import ReviewModerationPage from '../reviews/ReviewModerationPage';
import TransactionsPage from '../transactions/TransactionsPage';
import UsersManagementPage from '../users/UsersManagementPage';
const PLACEHOLDER_ROUTES = new Set(['my-listings']);
function ProtectedPage({ user, permission, detail = false }: { user: User; permission: string; detail?: boolean }) {
  const allowed = rolePages[user.role].some((page) => page.path === permission);
  if (!allowed) return <Navigate to="/account" replace />;
  if (permission === 'overview' && user.role !== 'member') return <OperationsDashboard senior={user.role === 'admin'} />;
  if (permission === 'profiles') return detail ? <ProfileDetailPage /> : <PendingProfilesPage />;
  if (permission === 'disputes') return detail ? <DisputeDetailPage /> : <DisputesQueuePage />;
  if (permission === 'users') return <UsersManagementPage />;
  if (permission === 'reviews') return <ReviewModerationPage />;
  if (permission === 'moderators') return <ModeratorsPage />;
  if (permission === 'penalties') return <PenaltiesPage />;
  if (permission === 'reports') return <ReportsModerationPage />;
  if (permission === 'statistics') return <StatisticsPage />;
  if (permission === 'categories') return <CategoriesPage />;
  if (permission === 'listings') return <ListingsPage />;
  if (permission === 'transactions') return <TransactionsPage />;
  return null;
}
export default function AppLayout() {
  const t = useTranslation();
  const [change, setChange] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const { user, loading, logout } = useAuth();
  const language = useLanguage();
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  useEffect(() => { if (!user) { setChange(false); setError(''); } }, [user]);
  async function signOut() { setBusy(true); setError(''); try { await logout(); setChange(false); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  if (loading) return <main className="auth-page"><p className="notice" role="status">{t('Đang kiểm tra phiên…')}</p></main>;
  if (!user) return <LoginPage />;
  if (user.role !== 'admin' && user.role !== 'moderator') return <main className="auth-page"><section className="panel"><h1>{t('Không đủ quyền truy cập')}</h1><p role="alert">{user.accountStatus === 'BI_KHOA' ? t('Tài khoản đang bị khóa. Không có quyền truy cập quản trị.') : t('Tài khoản không có quyền quản trị.')}</p>{user.accountStatus !== 'BI_KHOA' && (change ? <PasswordForm change onClose={() => setChange(false)} /> : <button className="button" onClick={() => setChange(true)}>{t('Đổi mật khẩu')}</button>)}<button className="button" disabled={busy} onClick={() => void signOut()}>{t('Đăng xuất')}</button>{error && <p role="alert">{error}</p>}</section></main>;
  const pages = rolePages[user.role]; const roleName = user.role === 'admin' ? t('Quản trị viên cấp cao') : t('Kiểm duyệt viên');
  const account = <section className="page-content account-page">
    <header className="page-heading"><p className="eyebrow">{t('KHÔNG GIAN CỦA BẠN')}</p><h1>{t('Tài khoản & bảo mật')}</h1><p>{t('Kiểm tra thông tin đăng nhập và quản lý mật khẩu của bạn.')}</p></header>
    {change ? <PasswordForm change onClose={() => setChange(false)} /> : <div className="account-grid">
      <section className="account-card"><div className="account-identity"><span className="avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span><div><h2>{user.name}</h2><span className="status-badge">{roleName}</span></div></div>
        <dl className="account-details"><div><dt>{t('Email đăng nhập')}</dt><dd>{user.email}</dd></div><div><dt>{t('Xác minh email')}</dt><dd>{user.emailVerified ? t('Đã xác minh') : t('Chưa xác minh')}</dd></div><div><dt>{t('Hồ sơ')}</dt><dd>{user.profileApproved ? t('Đã được duyệt') : t('Đang chờ duyệt')}</dd></div></dl>
        <label className="account-language" htmlFor="account-language">
          {t('Ngôn ngữ')}
          <select id="account-language" value={language}
            onChange={(event) => setLanguage(event.target.value === 'en' ? 'en' : 'vi')}>
            <option value="vi" lang="vi">Tiếng Việt</option>
            <option value="en" lang="en">English</option>
          </select>
        </label>
      </section>
      <section className="account-card"><p className="eyebrow">{t('BẢO MẬT')}</p><h2>{t('Mật khẩu & phiên')}</h2><p>{t('Đổi mật khẩu sẽ đăng xuất tất cả thiết bị và yêu cầu đăng nhập lại.')}</p><button className="button button-primary" onClick={() => setChange(true)}>{t('Đổi mật khẩu')}</button><hr /><p>{t('Đăng xuất chỉ kết thúc phiên trên trình duyệt này.')}</p><button className="button" disabled={busy} onClick={() => void signOut()}>{t('Đăng xuất phiên này')}</button></section>
    </div>}
  </section>;
  return <div className="app-shell"><aside className="sidebar">
    <div className="brand"><UniPassLogo size={30} tone="light" subtitle={t('QUẢN TRỊ CỘNG ĐỒNG')} /></div>
    <nav aria-label={t('Điều hướng chính')}><NavLink to="/account">{t('Tài khoản & bảo mật')}</NavLink>{pages.filter((page) => !PLACEHOLDER_ROUTES.has(page.path)).map((page) => <NavLink key={page.path} to={`/${page.path}`}>{page.label}</NavLink>)}</nav>
    <footer><span>{user.name}</span><small>{roleName}</small><button className="button" disabled={busy} onClick={() => void signOut()}>{busy ? t('Đang đăng xuất…') : t('Đăng xuất')}</button></footer>
  </aside><main className="main-content">{error && <p className="notice notice-error" role="alert">{error}</p>}<Routes>
    <Route path="/" element={<Navigate to="/account" replace />} /><Route path="/account" element={account} />
    <Route path="/profiles" element={<ProtectedPage user={user} permission="profiles" />} />
    <Route path="/profiles/:id" element={<ProtectedPage user={user} permission="profiles" detail />} />
    <Route path="/disputes" element={<ProtectedPage user={user} permission="disputes" />} />
    <Route path="/disputes/:id" element={<ProtectedPage user={user} permission="disputes" detail />} />
    {pages.filter((page) => page.path !== 'profiles' && page.path !== 'disputes').map((page) => <Route key={page.path} path={`/${page.path}`} element={<ProtectedPage user={user} permission={page.path} />} />)}
    <Route path="*" element={<Navigate to="/account" replace />} />
  </Routes></main></div>;
}
