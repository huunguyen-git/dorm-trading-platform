import { useTranslation } from '../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { auth } from './session';
type Challenge = { challengeId: string; expiresIn: number; resendAfter: number; message: string };
export default function PasswordForm({ change = false, onClose }: { change?: boolean; onClose: () => void }) {
  const t = useTranslation();
  const [email, setEmail] = useState(''); const [code, setCode] = useState('');
  const [currentPassword, setCurrent] = useState(''); const [password, setPassword] = useState(''); const [confirmation, setConfirmation] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null); const [grant, setGrant] = useState('');
  const [resendAt, setResendAt] = useState(0); const [expiresAt, setExpiresAt] = useState(0); const [now, setNow] = useState(Date.now());
  const [show, setShow] = useState(false); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000)); const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const post = <T,>(path: string, body: object) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
  async function run(action: () => Promise<void>) { setBusy(true); setError(''); try { await action(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function send() {
    const response = await post<Challenge>('/auth/otp/resend', { email: email.trim(), purpose: 'RESET' });
    setChallenge(response); setNow(Date.now()); setResendAt(Date.now() + response.resendAfter * 1000); setExpiresAt(Date.now() + response.expiresIn * 1000); setCode(''); setMessage(response.message);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      if (change || grant) {
        const length = [...password.normalize('NFC')].length;
        if (length < 8 || length > 128) throw new Error(t('Mật khẩu mới cần từ 8 đến 128 ký tự.'));
        if (password !== confirmation) throw new Error(t('Mật khẩu xác nhận chưa khớp.'));
        if (grant && !remaining) throw new Error(t('Quyền đặt lại mật khẩu đã hết hạn. Hãy yêu cầu mã mới.'));
        if (change) { await auth.change(currentPassword, password); setMessage(t('Đã đổi mật khẩu. Hãy đăng nhập lại.')); }
        else { await post('/auth/password/reset', { resetToken: grant, password }); setMessage(t('Đã đặt lại mật khẩu. Hãy quay lại đăng nhập.')); }
        setPassword(''); setConfirmation(''); setCurrent(''); setGrant(''); setCode(''); setDone(true);
      } else if (challenge) {
        if (!remaining) throw new Error(t('Mã đã hết hạn. Hãy gửi lại mã.'));
        const result = await post<{ resetToken: string }>('/auth/otp/verify', { challengeId: challenge.challengeId, email: email.trim(), purpose: 'RESET', code });
        setGrant(result.resetToken); setExpiresAt(Date.now() + 300000); setMessage(t('Đã xác minh. Đặt mật khẩu mới trong 5 phút.'));
      } else await send();
    });
  }
  function restart() { setChallenge(null); setGrant(''); setCode(''); setPassword(''); setConfirmation(''); setMessage(''); setError(''); }
  const labels = ['Email', t('Xác minh'), t('Mật khẩu mới')]; const step = grant ? 2 : challenge ? 1 : 0;
  if (done) return <section className="panel auth-form success-panel" data-testid="password-success"><span className="success-mark" aria-hidden="true">✓</span><h2>{t('Hoàn tất')}</h2><p className="notice notice-success" role="status">{message}</p><button className="button button-primary" onClick={onClose}>{t('Về đăng nhập')}</button></section>;
  return <form className="panel auth-form" onSubmit={(e) => void submit(e)} aria-label={change ? t('Đổi mật khẩu') : t('Khôi phục tài khoản')} aria-busy={busy}>
    <header className="form-heading"><p className="eyebrow">{t('BẢO MẬT TÀI KHOẢN')}</p><h2>{change ? t('Đổi mật khẩu') : t('Quên mật khẩu')}</h2><p>{change ? t('Đổi mật khẩu sẽ đăng xuất tất cả thiết bị và yêu cầu đăng nhập lại.') : t('Xác minh email để lấy lại quyền truy cập tài khoản.')}</p></header>
    {!change && <ol className="form-steps" aria-label={t('Tiến trình khôi phục')}>{labels.map((label, i) => <li key={label} aria-current={step === i ? 'step' : undefined}><span>{i + 1}</span>{label}</li>)}</ol>}
    {!change && <label htmlFor="reset-email">Email<input id="reset-email" type="email" autoComplete="username" placeholder="ban@truong.edu.vn" required value={email} disabled={!!challenge || !!grant || busy} onChange={(e) => setEmail(e.target.value)} /></label>}
    {change && <label htmlFor="current-password">{t('Mật khẩu hiện tại')}<input id="current-password" type={show ? 'text' : 'password'} autoComplete="current-password" required disabled={busy} value={currentPassword} onChange={(e) => setCurrent(e.target.value)} /></label>}
    {(change || grant) && <>
      <label htmlFor="new-password">{t('Mật khẩu mới (8–128 ký tự)')}<input id="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" required disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <label htmlFor="confirm-password">{t('Xác nhận mật khẩu mới')}<input id="confirm-password" type={show ? 'text' : 'password'} autoComplete="new-password" required disabled={busy} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></label>
      <div className="form-options"><span className="form-help">{t('Có thể dùng cụm từ có khoảng trắng.')}</span><button className="text-button" type="button" aria-pressed={show} onClick={() => setShow(!show)}>{show ? t('Ẩn') : t('Hiện')} {t('mật khẩu')}</button></div>
    </>}
    {challenge && !grant && <>
      <label htmlFor="reset-otp">{t('Mã xác minh (hiệu lực 5 phút)')}<input className="otp-input" id="reset-otp" data-testid="reset-otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" required disabled={busy} maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))} /></label>
      <div className="form-options"><span className="form-help">{remaining ? t('Còn {0}:{1}', Math.floor(remaining / 60), String(remaining % 60).padStart(2, '0')) : t('Mã đã hết hạn.')}</span><button className="text-button" type="button" disabled={busy || wait > 0} onClick={() => void run(send)}>{wait ? t('Gửi lại sau {0}s', wait) : t('Gửi lại mã')}</button></div>
    </>}
    {!!grant && !remaining && <p className="notice notice-error" role="alert">{t('Quyền đặt lại mật khẩu đã hết hạn. Hãy yêu cầu mã mới.')}</p>}
    {message && <p className="notice" role="status">{message}</p>}{error && <p className="notice notice-error" role="alert">{error}</p>}
    <button className="button button-primary" data-testid="password-submit" disabled={busy || (!!(challenge || grant) && !remaining)}>{busy ? t('Đang xử lý…') : change || grant ? t('Lưu mật khẩu') : challenge ? t('Xác minh') : t('Gửi mã')}</button>
    {!change && (challenge || grant) && <button className="text-button" type="button" disabled={busy} onClick={restart}>{grant && !remaining ? t('Yêu cầu mã mới') : t('Dùng email khác')}</button>}
    <button className="button" type="button" disabled={busy} onClick={onClose}>{change ? t('Hủy') : t('Về đăng nhập')}</button>
  </form>;
}
