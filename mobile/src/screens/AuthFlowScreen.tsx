import { translate, useTranslation } from '../i18n';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { Nav, RootStack } from '../navigation';
import { api } from '../api/client';
import { useSession } from '../auth/session';
import { tokenStore } from '../auth/tokenStore';
import { Action, AuthScreen, Field, Notice, PasswordField, Steps, ui } from '../components/AuthUI';
import { Icon, OtpCodeInput } from '../components/ui';
import { primitive, semantic } from '../theme';

type Challenge = {
  challengeId: string;
  expiresIn: number;
  resendAfter: number;
  message: string;
};

function sanitizeAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('API ')) {
    return translate('Không thể kết nối máy chủ. Vui lòng thử lại.');
  }
  return trimmed;
}

export default function AuthFlowScreen() {
  const t = useTranslation();
  const nav = useNavigation<Nav>();
  const { mode } = useRoute<RouteProp<RootStack, 'AuthFlow'>>().params;
  const user = useSession((s) => s.user);

  const nameRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const studentIdRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const confirmRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  const [email, setEmail] = useState(user?.email ?? '');
  const [name, setName] = useState('');
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [currentPassword, setCurrent] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [registered, setRegistered] = useState(false);
  const [grant, setGrant] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [tick, setTick] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [otpShakeKey, setOtpShakeKey] = useState(0);

  const purpose = mode === 'reset' ? 'RESET' : 'REGISTER';

  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const wait = Math.max(0, Math.ceil((resendAt - tick) / 1000));
  const remaining = Math.max(0, Math.ceil((expiresAt - tick) / 1000));
  const passwordLen = [...password.normalize('NFC')].length;
  const lengthValid = passwordLen >= 8 && passwordLen <= 128;
  const matchValid = Boolean(password) && password === confirmation;

  const post = <T,>(path: string, body: object) =>
    api<T>(path, { method: 'POST', body: JSON.stringify(body) });

  function validatePassword() {
    if (passwordLen < 8 || passwordLen > 128) {
      throw new Error(t('Mật khẩu mới cần từ 8 đến 128 ký tự.'));
    }
    if (password !== confirmation) {
      throw new Error(t('Mật khẩu xác nhận chưa khớp.'));
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(sanitizeAuthError(e));
      if (challenge && !grant) {
        setOtpShakeKey((prev) => prev + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!/^[^\s@]+@[^\s@]+\.edu\.vn$/i.test(email.trim())) {
      throw new Error(t('Nhập email sinh viên thuộc miền .edu.vn.'));
    }
    if (mode === 'register' && !registered) {
      if (!name.trim() || !studentId.trim()) {
        throw new Error(t('Nhập họ tên và MSSV.'));
      }
      validatePassword();
    }
    const response =
      mode === 'register' && !registered
        ? await post<Challenge>('/auth/register', {
          name: name.trim(),
          studentId: studentId.trim(),
          email: email.trim(),
          password,
        })
        : await post<Challenge>('/auth/otp/resend', { email: email.trim(), purpose });

    if (mode === 'register') setRegistered(true);
    setChallenge(response);
    setCode('');
    setPassword('');
    setConfirmation('');
    const now = Date.now();
    setTick(now);
    setResendAt(now + response.resendAfter * 1000);
    setExpiresAt(now + response.expiresIn * 1000);
    setMessage(response.message);
  }

  async function submit() {
    if (mode === 'change' || grant) validatePassword();
    if (mode === 'change') {
      if (!currentPassword) throw new Error(t('Nhập mật khẩu hiện tại.'));
      await post<void>('/auth/password/change', { currentPassword, password });
      await tokenStore.clear();
      useSession.setState({
        token: null,
        user: null,
        loading: false,
        restriction: null,
        restrictionDismissed: false,
      });
      setMessage(t('Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.'));
    } else if (grant) {
      if (!remaining) throw new Error(t('Quyền đặt lại mật khẩu đã hết hạn. Hãy yêu cầu mã mới.'));
      await post('/auth/password/reset', { resetToken: grant, password });
      await tokenStore.clear();
      useSession.setState({
        token: null,
        user: null,
        loading: false,
        restriction: null,
        restrictionDismissed: false,
      });
      setMessage(t('Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.'));
    } else if (!challenge) {
      await send();
      return;
    } else {
      if (!/^[0-9]{6}$/.test(code)) throw new Error(t('Nhập đủ mã xác minh.'));
      if (!remaining) throw new Error(t('Mã đã hết hạn. Hãy gửi lại mã.'));
      const result = await post<{ resetToken: string | null }>('/auth/otp/verify', {
        challengeId: challenge.challengeId,
        email: email.trim(),
        purpose,
        code,
      });
      if (result.resetToken) {
        setGrant(result.resetToken);
        setCode('');
        setExpiresAt(Date.now() + 300000);
        setMessage(t('Đã xác minh. Bạn có thể đặt mật khẩu mới.'));
        return;
      }
      if (user) useSession.setState({ user: { ...user, emailVerified: true } });
      setMessage(t('Đã xác minh email. Bạn có thể xem mặt hàng và quản lý hồ sơ trong khi chờ duyệt.'));
    }
    setCurrent('');
    setPassword('');
    setConfirmation('');
    setGrant('');
    setCode('');
    setDone(true);
  }

  function restart() {
    setGrant('');
    setChallenge(null);
    setCode('');
    setPassword('');
    setConfirmation('');
    setMessage('');
    setError('');
  }

  const title =
    mode === 'register'
      ? t('Tạo tài khoản')
      : mode === 'change'
        ? t('Cập nhật mật khẩu')
        : mode === 'verify'
          ? t('Xác minh email')
          : t('Khôi phục tài khoản');

  const subtitle = done
    ? t('Thông tin tài khoản của bạn đã được cập nhật.')
    : mode === 'change'
      ? t('Đổi mật khẩu sẽ đăng xuất các phiên khác để bảo vệ tài khoản.')
      : t('Bảo vệ tài khoản để an tâm trao đổi cùng cộng đồng.');

  const returnToProfile = ((mode === 'change' && !done) || mode === 'verify') && Boolean(user);

  const back = () => {
    if (returnToProfile) {
      nav.replace('Profile');
      return;
    }
    if ((mode === 'change' || mode === 'reset') && typeof nav.reset === 'function') {
      nav.reset({ index: 1, routes: [{ name: 'Listings' }, { name: 'Login' }] });
      return;
    }
    nav.replace('Login');
  };

  const labels = mode === 'reset' ? ['Email', t('Xác minh'), t('Mật khẩu mới')] : [t('Thông tin'), t('Xác minh')];
  const stage = grant ? 2 : challenge ? 1 : 0;
  const showPasswordInputs = (mode === 'register' && !challenge) || mode === 'change' || Boolean(grant);

  return (
    <AuthScreen
      title={done ? t('Hoàn tất') : title}
      subtitle={subtitle}
    >
      {done ? (
        <View style={styles.doneGroup}>
          <View style={styles.doneBadge}>
            <Icon name="check-circle" size={28} color={semantic.color.success} />
          </View>
          <Notice message={message} tone="success" />
          <Action
            title={mode === 'verify' && user ? t('Về hồ sơ') : t('Đăng nhập')}
            onPress={back}
            testID="auth-success-continue"
          />
        </View>
      ) : (
        <>
          {mode !== 'change' ? <Steps current={stage} labels={labels} /> : null}

          {mode !== 'change' ? (
            <Field
              label="Email"
              testID="auth-email"
              placeholder=""
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              returnKeyType={mode === 'register' && !challenge ? 'next' : 'done'}
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={() => {
                if (mode === 'register' && !challenge) {
                  nameRef.current?.focus();
                } else if (!challenge && !busy) {
                  void run(submit);
                }
              }}
              editable={!challenge && !grant && !registered && !busy}
            />
          ) : null}

          {mode === 'register' && !challenge ? (
            <>
              <Field
                label={t('Họ tên')}
                inputRef={nameRef}
                placeholder={t('VD: Nguyễn Minh An')}
                maxLength={150}
                returnKeyType="next"
                value={name}
                onChangeText={setName}
                onSubmitEditing={() => studentIdRef.current?.focus()}
                editable={!busy}
              />
              <Field
                label={t('MSSV')}
                inputRef={studentIdRef}
                placeholder={t('VD: 22520001')}
                maxLength={20}
                returnKeyType="next"
                value={studentId}
                onChangeText={setStudentId}
                onSubmitEditing={() => passwordRef.current?.focus()}
                editable={!busy}
              />
            </>
          ) : null}

          {mode === 'change' ? (
            <PasswordField
              label={t('Mật khẩu hiện tại')}
              placeholder={t('Nhập mật khẩu hiện tại')}
              value={currentPassword}
              onChangeText={setCurrent}
              editable={!busy}
              autoComplete="current-password"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
          ) : null}

          {showPasswordInputs ? (
            <>
              <PasswordField
                label={t('Mật khẩu mới')}
                inputRef={passwordRef}
                placeholder={t('Tối thiểu 8 ký tự')}
                value={password}
                onChangeText={setPassword}
                editable={!busy}
                textContentType="newPassword"
                returnKeyType="next"
                onSubmitEditing={() => confirmRef.current?.focus()}
              />
              <PasswordField
                label={t('Xác nhận mật khẩu mới')}
                inputRef={confirmRef}
                placeholder={t('Nhập lại mật khẩu mới')}
                value={confirmation}
                onChangeText={setConfirmation}
                editable={!busy}
                textContentType="newPassword"
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!busy) void run(submit);
                }}
              />
              <View style={styles.ruleList}>
                <View style={styles.ruleRow}>
                  <Icon
                    name={lengthValid ? 'check-circle' : 'info'}
                    size={13}
                    color={lengthValid ? semantic.color.success : semantic.color.textSecondary}
                  />
                  <Text style={[styles.ruleText, lengthValid && styles.ruleTextValid]}>
                    {t('8–128 ký tự (có thể dùng cụm từ có khoảng trắng)')}
                  </Text>
                </View>
                <View style={styles.ruleRow}>
                  <Icon
                    name={matchValid ? 'check-circle' : 'info'}
                    size={13}
                    color={matchValid ? semantic.color.success : semantic.color.textSecondary}
                  />
                  <Text style={[styles.ruleText, matchValid && styles.ruleTextValid]}>
                    {t('Mật khẩu xác nhận khớp')}
                  </Text>
                </View>
              </View>
            </>
          ) : null}

          {challenge && !grant ? (
            <View style={styles.otpGroup}>
              <Text style={styles.otpPrompt}>
                {t('Nhập mã 6 chữ số đã gửi tới')} <Text style={styles.otpEmail}>{email.trim()}</Text>
              </Text>
              <OtpCodeInput
                testID="auth-otp"
                accessibilityLabel={t('Mã xác minh')}
                value={code}
                onChange={(next) => {
                  setCode(next);
                  if (error) setError('');
                }}
                status={error ? 'error' : 'idle'}
                errorShakeKey={otpShakeKey}
                disabled={busy}
              />
              <View style={styles.otpMetaRow}>
                <View style={styles.timerPill}>
                  <Icon
                    name="clock"
                    size={12}
                    color={remaining ? semantic.color.accent : semantic.color.danger}
                  />
                  <Text style={[styles.timerText, !remaining && styles.timerTextExpired]}>
                    {remaining
                      ? t('Hiệu lực {0}:{1}', Math.floor(remaining / 60), String(remaining % 60).padStart(2, '0'))
                      : t('Mã đã hết hạn')}
                  </Text>
                </View>
                <Action
                  title={wait ? t('Gửi lại sau {0}s', wait) : t('Gửi lại mã')}
                  variant="secondary"
                  compact
                  disabled={busy || wait > 0}
                  onPress={() => void run(send)}
                />
              </View>
            </View>
          ) : null}

          {Boolean(grant) ? (
            <View style={styles.timerPill}>
              <Icon
                name="clock"
                size={12}
                color={remaining ? semantic.color.accent : semantic.color.danger}
              />
              <Text style={[styles.timerText, !remaining && styles.timerTextExpired]}>
                {remaining
                  ? t('Đặt mật khẩu trong {0} phút còn lại.', Math.ceil(remaining / 60))
                  : t('Quyền đặt lại mật khẩu đã hết hạn.')}
              </Text>
            </View>
          ) : null}

          {error ? <Notice message={error} error /> : <Notice message={message} />}

          <View style={styles.actionsGroup}>
            <Action
              title={
                busy
                  ? t('Đang xử lý…')
                  : grant || mode === 'change'
                    ? t('Lưu mật khẩu')
                    : challenge
                      ? t('Xác minh')
                      : t('Tiếp tục')
              }
              testID="auth-submit"
              busy={busy}
              disabled={Boolean(challenge || grant) && !remaining}
              onPress={() => void run(submit)}
            />

            {mode === 'reset' && (challenge || grant) ? (
              <Action
                title={grant && !remaining ? t('Yêu cầu mã mới') : t('Dùng email khác')}
                variant="ghost"
                compact
                disabled={busy}
                onPress={restart}
              />
            ) : null}
          </View>

          <View style={ui.divider}>
            <Action
              title={returnToProfile ? t('Về hồ sơ') : t('Về đăng nhập')}
              variant="ghost"
              compact
              disabled={busy}
              onPress={back}
            />
          </View>
        </>
      )}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  doneGroup: {
    gap: primitive.space[4],
    alignItems: 'stretch',
  },
  doneBadge: {
    width: 56,
    height: 56,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.successSoft,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  ruleList: {
    gap: primitive.space[1.5],
    backgroundColor: semantic.color.bgSubtle,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2.5],
    borderRadius: primitive.radius.md,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  ruleText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    flex: 1,
  },
  ruleTextValid: {
    color: semantic.color.success,
    fontWeight: primitive.fontWeight.semibold,
  },
  otpGroup: {
    gap: primitive.space[3],
  },
  otpPrompt: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
  },
  otpEmail: {
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  otpMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
    flexWrap: 'wrap',
  },
  timerPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    backgroundColor: semantic.color.bgSubtle,
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.full,
  },
  timerText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  timerTextExpired: {
    color: semantic.color.danger,
  },
  actionsGroup: {
    gap: primitive.space[2],
  },
});
