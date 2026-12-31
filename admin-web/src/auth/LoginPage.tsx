import { useTranslation } from '../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import PasswordForm from './PasswordForm';
import AuthShell from './AuthShell';
import { consumePasswordChanged } from './session';
import { useAuth } from './AuthProvider';
export default function LoginPage() {
  const t = useTranslation();
  const navigate = useNavigate(); const { login } = useAuth();
  const [reset, setReset] = useState(false); const [show, setShow] = useState(false);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { if (consumePasswordChanged()) setNotice(t('Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.')); }, []);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setNotice('');
    if (!email.trim() || !password) { setError(t('Nhập email và mật khẩu để tiếp tục.')); return; }
    setBusy(true);
    try { await login(email.trim(), password); setPassword(''); navigate('/account', { replace: true }); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <AuthShell>{reset ? <PasswordForm onClose={() => setReset(false)} /> : <form className="panel auth-form" onSubmit={submit} aria-label={t('Đăng nhập quản trị')} aria-busy={busy}>
    <header className="form-heading"><p className="eyebrow">{t('CHÀO MỪNG TRỞ LẠI')}</p><h2>{t('Đăng nhập')}</h2><p>{t('Sử dụng tài khoản đã được cấp quyền quản trị.')}</p></header>
    <label htmlFor="login-email">Email<input id="login-email" data-testid="login-email" type="email" autoComplete="username" placeholder="ban@truong.edu.vn" required disabled={busy} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    <label htmlFor="login-password">{t('Mật khẩu')}<input id="login-password" data-testid="login-password" type={show ? 'text' : 'password'} autoComplete="current-password" placeholder={t('Nhập mật khẩu')} required disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
    <div className="form-options"><button className="text-button" type="button" aria-pressed={show} onClick={() => setShow(!show)}>{show ? t('Ẩn') : t('Hiện')} {t('mật khẩu')}</button><button className="text-button" type="button" disabled={busy} onClick={() => { setError(''); setNotice(''); setReset(true); }}>{t('Quên mật khẩu')}</button></div>
    {notice && <p className="notice notice-success" role="status">{notice}</p>}
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    <button className="button button-primary" data-testid="login-submit" disabled={busy}>{busy ? t('Đang đăng nhập…') : t('Đăng nhập')}</button>
    <p className="form-help">{t('Bạn là sinh viên? Đăng ký và khám phá mặt hàng trên ứng dụng UniPass.')}</p>
  </form>}</AuthShell>;
}
