import { systemText, translate, useTranslation } from '../i18n';
import { useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { Nav } from '../navigation';
import { useSession } from '../auth/session';
import { Action, Field, Notice, PasswordField, Steps } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import {
  ActionSheet,
  BottomSheet,
  HairlineDivider,
  Icon,
  InlineBanner,
  OtpCodeInput,
  StatusIndicator,
  SwitchRow,
  UserAvatar,
  type ActionSheetOption,
} from '../components/ui';
import { profileApi } from '../profile/api';
import { useDiscovery } from '../listings/discoveryStore';
import { CAMPUS_ZONE_OPTIONS, getZoneLabel, usePreferences } from '../preferences/store';
import { setLanguage } from '../i18n/language';
import { languageNames, languages, useLanguage } from '../i18n/state';
import { triggerLightHaptic } from '../utils/haptics';
import { maskEmail } from '../utils/privacyMask';
import { primitive, semantic } from '../theme';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type Pending = { challengeId: string; expiresAt: number; resendAt: number };

const SAFETY_RULES = [
  'Ưu tiên gặp mặt và kiểm tra đồ trực tiếp tại khu vực đông người trong KTX hoặc sân trường.',
  'Kiểm tra kỹ tình trạng món đồ trước khi xác nhận đã nhận hàng trên ứng dụng.',
  'Giữ toàn bộ trao đổi và thỏa thuận giá trên mục Chat để có lịch sử đối soát khi cần.',
  'Không chuyển khoản đặt cọc trước qua kênh ngoài nếu chưa xác nhận giao dịch.',
];

function sanitizeSettingsError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('API ')) {
    return translate('Không thể kết nối máy chủ. Vui lòng thử lại.');
  }
  return trimmed;
}

export default function SettingsScreen() {
  const t = useTranslation();
  const nav = useNavigation<Nav>();
  const insets = useContext(SafeAreaInsetsContext);
  const user = useSession((state) => state.user);
  const maskSensitiveInfo = usePreferences((state) => state.maskSensitiveInfo);
  const hapticsEnabled = usePreferences((state) => state.hapticsEnabled);
  const defaultLocationCode = usePreferences((state) => state.defaultLocationCode);
  const setMaskSensitiveInfo = usePreferences((state) => state.setMaskSensitiveInfo);
  const setHapticsEnabled = usePreferences((state) => state.setHapticsEnabled);
  const setDefaultLocationCode = usePreferences((state) => state.setDefaultLocationCode);

  // Bổ sung phạm vi P1-05: tài khoản bị khóa/vô hiệu hóa không đổi email hay mật khẩu được.
  const readOnly = user?.accountStatus === 'BI_KHOA' || user?.accountStatus === 'VO_HIEU_HOA';

  const newEmailRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const [changeEmailOpen, setChangeEmailOpen] = useState(false);
  const language = useLanguage();
  const [languageSheetOpen, setLanguageSheetOpen] = useState(false);
  const [zoneSheetOpen, setZoneSheetOpen] = useState(false);
  const catalogZones = useDiscovery((state) => state.locations);
  const loadReferences = useDiscovery((state) => state.loadReferences);
  useEffect(() => {
    if (zoneSheetOpen) void loadReferences();
  }, [zoneSheetOpen, loadReferences]);
  const [safetySheetOpen, setSafetySheetOpen] = useState(false);
  const [currentPassword, setCurrent] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [challenge, setChallenge] = useState<Pending | null>(null);
  const [code, setCode] = useState('');
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [emailSheetMessage, setEmailSheetMessage] = useState('');
  const [error, setError] = useState('');
  const [emailSheetError, setEmailSheetError] = useState('');
  const [otpShakeKey, setOtpShakeKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const remaining = challenge ? Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000)) : 0;
  const wait = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
  const wantedEmail = newEmail.trim().toLowerCase();

  function openChangeEmail() {
    if (busy || readOnly) return;
    setEmailSheetError('');
    setEmailSheetMessage('');
    setChangeEmailOpen(true);
  }

  function closeChangeEmail() {
    if (busy) return;
    setChangeEmailOpen(false);
    setChallenge(null);
    setCode('');
    setCurrent('');
    setNewEmail('');
    setEmailSheetError('');
    setEmailSheetMessage('');
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      setError(sanitizeSettingsError(e));
    } finally {
      setBusy(false);
    }
  }

  async function runEmailAction(action: () => Promise<void>, isOtpVerify = false) {
    setBusy(true);
    setEmailSheetError('');
    setEmailSheetMessage('');
    try {
      await action();
    } catch (e) {
      setEmailSheetError(sanitizeSettingsError(e));
      if (isOtpVerify) {
        setOtpShakeKey((prev) => prev + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  async function runDelete() {
    setBusy(true);
    setDeleteError('');
    try {
      await deleteAccountFlow(nav)();
    } catch (e) {
      setDeleteError(sanitizeSettingsError(e));
    } finally {
      setBusy(false);
    }
  }

  function requestEmailOtp() {
    return runEmailAction(async () => {
      if (!currentPassword) {
        throw new Error(t('Nhập mật khẩu hiện tại.'));
      }
      if (!emailPattern.test(wantedEmail)) {
        throw new Error(t('Nhập email hợp lệ.'));
      }
      const started = await profileApi.changeEmail(currentPassword, wantedEmail);
      setChallenge({
        challengeId: started.challengeId,
        expiresAt: Date.now() + started.expiresIn * 1000,
        resendAt: Date.now() + started.resendAfter * 1000,
      });
      setNow(Date.now());
      setCode('');
      setEmailSheetMessage(systemText(started.message));
    });
  }

  function verifyEmailOtp() {
    return runEmailAction(async () => {
      if (!challenge) return;
      if (!/^[0-9]{6}$/.test(code)) throw new Error(t('Nhập đủ mã xác minh.'));
      if (!remaining) throw new Error(t('Mã đã hết hạn. Hãy gửi lại mã.'));
      await profileApi.verifyEmail(challenge.challengeId, code);
      useSession.setState({ user: user ? { ...user, email: wantedEmail, emailVerified: true } : user });
      setChallenge(null);
      setCode('');
      setNewEmail('');
      setCurrent('');
      setEmailSheetError('');
      setEmailSheetMessage('');
      setChangeEmailOpen(false);
      setMessage(t('Đã đổi email. Lần đăng nhập sau dùng email mới.'));
    }, true);
  }

  const handleBack = () => {
    if (typeof nav.canGoBack === 'function' && nav.canGoBack()) {
      nav.goBack();
      return;
    }
    nav.navigate('Profile');
  };

  const topPad = (insets?.top ?? 0) + primitive.space[3];
  const bottomPad = Math.max(insets?.bottom ?? 0, primitive.space[8]);
  const displayedEmail = user?.email
    ? (maskSensitiveInfo ? maskEmail(user.email) : user.email)
    : t('Chưa cập nhật');
  const zones = catalogZones.length > 0
    ? [{ code: null, label: t('Toàn ĐHQG-HCM') }, ...catalogZones.map((zone) => ({ code: zone.code, label: systemText(zone.name) }))]
    : CAMPUS_ZONE_OPTIONS;
  const currentZoneLabel = zones.find((zone) => zone.code === defaultLocationCode)?.label
    ?? (defaultLocationCode && catalogZones.length > 0 ? t('Khu vực đã lưu') : getZoneLabel(defaultLocationCode));

  const zoneOptions: ActionSheetOption[] = zones.map((zone) => {
    const selected = zone.code === defaultLocationCode;
    return {
      key: zone.code ?? 'ALL',
      testID: `settings-location-option-${zone.code ?? 'ALL'}`,
      label: zone.label,
      icon: selected ? 'check-circle' : 'map-pin',
      onPress: () => {
        setDefaultLocationCode(zone.code);
        triggerLightHaptic();
      },
    };
  });

  return (
    <View style={styles.screen}>
      {/* Clean Top Bar */}
      <View style={[styles.topBar, { paddingTop: topPad }]}>
        <Pressable
          testID="settings-back-btn"
          onPress={handleBack}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('Quay lại')}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <Icon name="chevron-left" size={22} color={semantic.color.textPrimary} />
        </Pressable>

        <Text accessibilityRole="header" style={styles.topTitle} numberOfLines={1}>
          {t('Cài đặt tài khoản')}
        </Text>

        <View style={styles.topBarSpacer} />
      </View>

      <HairlineDivider />

      <KeyboardAvoidingView
        style={styles.flexBody}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Account Identity Strip */}
          <View style={styles.identityBanner}>
            <UserAvatar
              size={46}
              uri={user?.avatarUrl}
              name={user?.name}
              email={user?.email}
            />
            <View style={styles.identityMeta}>
              <Text style={styles.identityName} numberOfLines={1}>
                {user?.name || t('Thành viên')}
              </Text>
              <Text testID="settings-header-email" style={styles.identityEmail} numberOfLines={1}>
                {displayedEmail}
              </Text>
            </View>
            <StatusIndicator
              variant="soft"
              tone={readOnly ? 'danger' : user?.emailVerified ? 'success' : 'warning'}
              label={readOnly ? t('Bị khóa') : user?.emailVerified ? t('Đã xác minh') : t('Chưa xác minh')}
            />
          </View>

          {readOnly ? (
            <View style={styles.bannerWrap}>
              <RestrictedAccountNotice />
              <Notice
                message={t('Tài khoản đang bị khóa nên không thể đổi email hay mật khẩu.')}
                error
              />
            </View>
          ) : null}

          {message || error ? (
            <View style={styles.bannerWrap}>
              {error ? (
                <InlineBanner tone="danger" message={error} />
              ) : (
                <InlineBanner tone="success" message={message} />
              )}
            </View>
          ) : null}

          {/* Group 1: Tài khoản & Bảo mật */}
          <View style={styles.groupBlock}>
            <Text style={styles.groupHeading}>{t('Tài khoản & Bảo mật')}</Text>
            <View style={styles.groupedRows}>
              <Pressable
                testID="settings-profile-row"
                accessibilityRole="button"
                accessibilityLabel={t('Hồ sơ cá nhân')}
                onPress={() => nav.navigate('Profile')}
                style={({ pressed }) => [
                  styles.settingRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="user" size={18} color={semantic.color.accent} />
                </View>
                <Text style={[styles.rowTitle, styles.rowTitleFlex]}>{t('Hồ sơ cá nhân')}</Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>

              <HairlineDivider insetLeft={54} />

              <Pressable
                testID="settings-change-email-row"
                accessibilityRole="button"
                accessibilityLabel={t('Đổi email đăng nhập')}
                accessibilityState={{ disabled: busy || readOnly }}
                disabled={busy || readOnly}
                onPress={openChangeEmail}
                style={({ pressed }) => [
                  styles.settingRow,
                  (busy || readOnly) && styles.rowDisabled,
                  pressed && !busy && !readOnly && styles.rowPressed,
                ]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="mail" size={18} color={semantic.color.accent} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>{t('Email đăng nhập')}</Text>
                </View>
                <Text style={styles.rowTrailingValue} numberOfLines={1}>
                  {displayedEmail}
                </Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>

              <HairlineDivider insetLeft={54} />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Đổi mật khẩu')}
                accessibilityState={{ disabled: busy || readOnly }}
                disabled={busy || readOnly}
                onPress={() => nav.navigate('AuthFlow', { mode: 'change' })}
                style={({ pressed }) => [
                  styles.settingRow,
                  (busy || readOnly) && styles.rowDisabled,
                  pressed && !busy && !readOnly && styles.rowPressed,
                ]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="lock" size={18} color={semantic.color.accent} />
                </View>
                <Text style={[styles.rowTitle, styles.rowTitleFlex]}>{t('Đổi mật khẩu')}</Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>
            </View>
          </View>

          {/* Group 2: Tùy chọn ứng dụng */}
          <View style={styles.groupBlock}>
            <Text style={styles.groupHeading}>{t('Tùy chọn ứng dụng')}</Text>
            <View style={styles.groupedRows}>
              <Pressable
                testID="settings-language-row"
                accessibilityRole="button"
                accessibilityLabel={t('Ngôn ngữ')}
                accessibilityValue={{ text: languageNames[language] }}
                onPress={() => setLanguageSheetOpen(true)}
                style={({ pressed }) => [styles.settingRow, pressed && styles.rowPressed]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="globe" size={18} color={semantic.color.accent} />
                </View>
                <Text style={[styles.rowTitle, styles.rowTitleFlex]}>{t('Ngôn ngữ')}</Text>
                <Text style={styles.rowTrailingValue}>{languageNames[language]}</Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>

              <HairlineDivider insetLeft={54} />

              <View style={styles.switchRowContainer}>
                <View style={styles.rowIcon}>
                  <Icon name="eye-off" size={18} color={semantic.color.accent} />
                </View>
                <SwitchRow
                  testID="settings-mask-pii-switch"
                  label={t('Ẩn thông tin nhạy cảm')}
                  value={maskSensitiveInfo}
                  onValueChange={(next) => {
                    setMaskSensitiveInfo(next);
                    triggerLightHaptic();
                  }}
                  style={styles.switchRowInner}
                />
              </View>

              <HairlineDivider insetLeft={54} />

              <View style={styles.switchRowContainer}>
                <View style={styles.rowIcon}>
                  <Icon name="bell" size={18} color={semantic.color.accent} />
                </View>
                <SwitchRow
                  testID="settings-haptics-switch"
                  label={t('Phản hồi rung')}
                  value={hapticsEnabled}
                  onValueChange={(next) => {
                    setHapticsEnabled(next);
                    if (next) triggerLightHaptic();
                  }}
                  style={styles.switchRowInner}
                />
              </View>

              <HairlineDivider insetLeft={54} />

              <Pressable
                testID="settings-location-row"
                accessibilityRole="button"
                accessibilityLabel={t('Khu vực mặc định')}
                onPress={() => setZoneSheetOpen(true)}
                style={({ pressed }) => [
                  styles.settingRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="map-pin" size={18} color={semantic.color.accent} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>{t('Khu vực mặc định')}</Text>
                </View>
                <Text
                  testID="settings-location-value"
                  style={styles.rowTrailingValue}
                  numberOfLines={1}
                >
                  {currentZoneLabel}
                </Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>
            </View>
          </View>

          {/* Group 3: Hỗ trợ & Tài khoản */}
          <View style={styles.groupBlock}>
            <Text style={styles.groupHeading}>{t('Hỗ trợ & Tài khoản')}</Text>
            <View style={styles.groupedRows}>
              <Pressable
                testID="settings-help-center"
                accessibilityRole="button"
                accessibilityLabel={t('Trung tâm trợ giúp')}
                onPress={() => nav.navigate('HelpCenter')}
                style={({ pressed }) => [
                  styles.settingRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="help-circle" size={18} color={semantic.color.accent} />
                </View>
                <Text style={[styles.rowTitle, styles.rowTitleFlex]}>{t('Trung tâm trợ giúp')}</Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>

              <HairlineDivider insetLeft={54} />

              <Pressable
                testID="settings-customer-care"
                accessibilityRole="button"
                accessibilityLabel={t('Hỗ trợ sinh viên')}
                onPress={() => nav.navigate('HelpCenter', { initialTab: 'support' })}
                style={({ pressed }) => [
                  styles.settingRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.rowIcon}>
                  <Icon name="headphones" size={18} color={semantic.color.accent} />
                </View>
                <Text style={[styles.rowTitle, styles.rowTitleFlex]}>{t('Hỗ trợ sinh viên')}</Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>

              <HairlineDivider insetLeft={54} />

              <Pressable
                testID="settings-safety-row"
                accessibilityRole="button"
                accessibilityLabel={t('Quy tắc giao dịch an toàn')}
                onPress={() => setSafetySheetOpen(true)}
                style={({ pressed }) => [
                  styles.settingRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={[styles.rowIcon, styles.rowIconSuccess]}>
                  <Icon name="shield" size={18} color={semantic.color.success} />
                </View>
                <Text style={[styles.rowTitle, styles.rowTitleFlex]}>{t('Quy tắc giao dịch an toàn')}</Text>
                <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
              </Pressable>

              {!readOnly ? (
                <>
                  <HairlineDivider insetLeft={54} />

                  <Pressable
                    testID="settings-delete"
                    accessibilityRole="button"
                    accessibilityLabel={t('Yêu cầu xóa tài khoản')}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => {
                      setError('');
                      setDeleteError('');
                      setConfirmDelete(true);
                    }}
                    style={({ pressed }) => [
                      styles.settingRow,
                      busy && styles.rowDisabled,
                      pressed && !busy && styles.rowPressed,
                    ]}
                  >
                    <View style={[styles.rowIcon, styles.rowIconDanger]}>
                      <Icon name="trash-2" size={18} color={semantic.color.danger} />
                    </View>
                    <Text style={[styles.rowTitle, styles.rowTitleFlex, styles.rowTitleDanger]}>
                      {t('Yêu cầu xóa tài khoản')}
                    </Text>
                    <Icon name="chevron-right" size={16} color={semantic.color.textSecondary} />
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>

          {/* Standalone Bottom Sign-Out Card */}
          <View style={styles.groupedRows}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Đăng xuất thiết bị này')}
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  await useSession.getState().logout();
                  if (typeof nav.reset === 'function') {
                    nav.reset({ index: 0, routes: [{ name: 'Listings' }] });
                  } else {
                    nav.replace('Listings');
                  }
                })
              }
              style={({ pressed }) => [
                styles.logoutCardRow,
                busy && styles.rowDisabled,
                pressed && !busy && styles.rowPressed,
              ]}
            >
              <Icon name="log-out" size={18} color={semantic.color.danger} />
              <Text numberOfLines={1} style={[styles.rowTitle, styles.rowTitleDanger, styles.logoutTitle]}>
                {t('Đăng xuất thiết bị này')}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {languageSheetOpen && (
        <ActionSheet
          visible
          testID="settings-language-sheet"
          title={t('Ngôn ngữ')}
          onClose={() => setLanguageSheetOpen(false)}
          options={languages.map((code) => ({
            key: code,
            testID: `settings-language-option-${code}`,
            label: languageNames[code],
            selected: code === language,
            icon: code === language ? 'check-circle' : 'circle',
            onPress: () => {
              void setLanguage(code);
              triggerLightHaptic();
            },
          }))}
        />
      )}

      {/* Default Campus Zone Picker */}
      {zoneSheetOpen ? (
        <ActionSheet
          testID="settings-location-sheet"
          visible={zoneSheetOpen}
          onClose={() => setZoneSheetOpen(false)}
          title={t('Khu vực mặc định')}
          options={zoneOptions}
        />
      ) : null}

      {/* Safe Trading Rules Sheet */}
      {safetySheetOpen ? (
        <BottomSheet
          visible={safetySheetOpen}
          onClose={() => setSafetySheetOpen(false)}
          title={t('Quy tắc giao dịch an toàn')}
          testID="settings-safety-sheet"
        >
          <View style={styles.sheetContent}>
            <View style={styles.consequenceCard}>
              {SAFETY_RULES.map((rule) => (
                <View key={rule} style={styles.ruleRow}>
                  <Icon name="check-circle" size={16} color={semantic.color.success} />
                  <Text style={styles.ruleText}>{systemText(rule)}</Text>
                </View>
              ))}
            </View>
            <Action
              title={t('Đã hiểu')}
              onPress={() => setSafetySheetOpen(false)}
            />
          </View>
        </BottomSheet>
      ) : null}

      {/* Change Email Step-by-Step BottomSheet */}
      {changeEmailOpen ? (
        <BottomSheet
          visible={changeEmailOpen}
          onClose={closeChangeEmail}
          title={t('Đổi email đăng nhập')}
          subtitle={
            challenge
              ? t('Nhập mã 6 chữ số đã gửi tới {0}.', wantedEmail)
              : undefined
          }
          testID="settings-change-email-sheet"
        >
          <View style={styles.sheetContent}>
            <Steps current={challenge ? 1 : 0} labels={[t('Xác thực'), t('Nhập OTP')]} />

            {challenge ? (
              <View style={styles.formStack}>
                <OtpCodeInput
                  testID="settings-otp"
                  accessibilityLabel={t('Mã xác minh')}
                  value={code}
                  onChange={(next) => {
                    setCode(next);
                    if (emailSheetError) setEmailSheetError('');
                  }}
                  status={emailSheetError ? 'error' : 'idle'}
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
                    secondary
                    compact
                    disabled={busy || wait > 0}
                    onPress={() => void requestEmailOtp()}
                  />
                </View>

                {emailSheetError ? (
                  <Notice message={emailSheetError} error />
                ) : (
                  <Notice message={emailSheetMessage} tone="success" />
                )}

                <View style={styles.buttonStack}>
                  <Action
                    title={t('Xác minh')}
                    testID="settings-verify"
                    busy={busy}
                    disabled={!remaining}
                    onPress={() => void verifyEmailOtp()}
                  />
                  <Action
                    title={t('Hủy')}
                    secondary
                    disabled={busy}
                    onPress={closeChangeEmail}
                  />
                </View>
              </View>
            ) : (
              <View style={styles.formStack}>
                <PasswordField
                  label={t('Mật khẩu hiện tại')}
                  testID="settings-password"
                  placeholder=""
                  autoComplete="current-password"
                  returnKeyType="next"
                  value={currentPassword}
                  onChangeText={setCurrent}
                  onSubmitEditing={() => newEmailRef.current?.focus()}
                  editable={!busy}
                />
                <Field
                  label={t('Email mới')}
                  inputRef={newEmailRef}
                  testID="settings-email"
                  placeholder=""
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  returnKeyType="done"
                  value={newEmail}
                  onChangeText={setNewEmail}
                  onSubmitEditing={() => {
                    if (!busy) void requestEmailOtp();
                  }}
                  editable={!busy}
                />
                {emailSheetError ? (
                  <Notice message={emailSheetError} error />
                ) : (
                  <Notice message={emailSheetMessage} tone="success" />
                )}
                <Action
                  title={t('Gửi mã xác minh')}
                  testID="settings-request"
                  busy={busy}
                  onPress={() => void requestEmailOtp()}
                />
                <Action
                  title={t('Hủy')}
                  secondary
                  disabled={busy}
                  onPress={closeChangeEmail}
                />
              </View>
            )}
          </View>
        </BottomSheet>
      ) : null}

      {/* Account Deletion 2-Step Confirmation Sheet */}
      {confirmDelete ? (
        <BottomSheet
          visible={confirmDelete}
          onClose={() => {
            if (!busy) {
              setConfirmDelete(false);
              setDeleteError('');
            }
          }}
          title={t('Xóa tài khoản vĩnh viễn?')}
          subtitle={t('Hành động này không thể hoàn tác sau khi xác nhận.')}
          testID="settings-delete-sheet"
        >
          <View style={styles.sheetContent}>
            <View style={styles.sheetWarnCircle}>
              <Icon name="alert-triangle" size={24} color={semantic.color.danger} />
            </View>

            <View style={styles.consequenceCard}>
              <Text style={styles.consequenceText}>
                {t('• Toàn bộ tin đăng đang hiển thị của bạn sẽ bị ẩn ngay lập tức.')}
              </Text>
              <Text style={styles.consequenceText}>
                {t('• Bạn sẽ bị đăng xuất khỏi mọi thiết bị và không thể đăng nhập lại.')}
              </Text>
              <Text style={styles.consequenceText}>
                {t('• Lịch sử giao dịch và email vẫn được hệ thống lưu giữ để đối soát.')}
              </Text>
            </View>

            <Notice message={deleteError} error />

            <View style={styles.buttonStack}>
              <Action
                title={t('Xác nhận xóa vĩnh viễn')}
                variant="destructive"
                icon="trash-2"
                testID="settings-delete-confirm"
                busy={busy}
                onPress={() => void runDelete()}
              />
              <Action
                title={t('Hủy')}
                secondary
                disabled={busy}
                onPress={() => {
                  setConfirmDelete(false);
                  setDeleteError('');
                }}
              />
            </View>
          </View>
        </BottomSheet>
      ) : null}
    </View>
  );
}

function deleteAccountFlow(nav: ReturnType<typeof useNavigation<Nav>>) {
  return async () => {
    await profileApi.deleteAccount();
    await useSession.getState().logout();
    if (typeof nav.reset === 'function') {
      nav.reset({ index: 0, routes: [{ name: 'Listings' }] });
    } else {
      nav.replace('Listings');
    }
  };
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    gap: primitive.space[2],
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: {
    ...semantic.type.sectionTitle,
    flex: 1,
    textAlign: 'center',
  },
  topBarSpacer: {
    width: 40,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
  flexBody: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[4],
    gap: primitive.space[5],
  },
  identityBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    padding: primitive.space[3],
    ...primitive.elevation.thumb,
  },
  identityMeta: {
    flex: 1,
    gap: 2,
  },
  identityName: {
    ...semantic.type.cardTitle,
  },
  identityEmail: {
    ...semantic.type.caption,
    fontSize: primitive.fontSize.xs,
  },
  bannerWrap: {
    gap: primitive.space[2.5],
  },
  groupBlock: {
    gap: primitive.space[2],
  },
  groupHeading: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.textSecondary,
    paddingHorizontal: primitive.space[1],
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  groupedRows: {
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    backgroundColor: semantic.color.bgSurface,
    overflow: 'hidden',
    ...primitive.elevation.thumb,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[3],
    gap: primitive.space[3],
    minHeight: 56,
  },
  switchRowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    gap: primitive.space[3],
    minHeight: 56,
  },
  switchRowInner: {
    flex: 1,
    paddingVertical: 0,
    minHeight: 40,
  },
  logoutCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: primitive.space[4],
    paddingVertical: primitive.space[3],
    gap: primitive.space[2],
    minHeight: 54,
  },
  rowPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  rowDisabled: {
    opacity: primitive.opacity.disabled,
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconSuccess: {
    backgroundColor: semantic.color.successSoft,
  },
  rowIconDanger: {
    backgroundColor: semantic.color.dangerSoft,
  },
  rowBody: {
    flex: 1,
  },
  rowTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.base,
    lineHeight: primitive.lineHeight.base,
  },
  rowTitleFlex: {
    flex: 1,
  },
  rowTitleDanger: {
    color: semantic.color.danger,
  },
  logoutTitle: {
    flexShrink: 0,
    paddingHorizontal: primitive.space[1],
  },
  rowTrailingValue: {
    ...semantic.type.caption,
    fontSize: primitive.fontSize.xs,
    maxWidth: 150,
    textAlign: 'right',
  },
  sheetContent: {
    gap: primitive.space[3],
  },
  formStack: {
    gap: primitive.space[3],
  },
  otpMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
    flexWrap: 'wrap',
  },
  timerPill: {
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
  buttonStack: {
    gap: primitive.space[2.5],
  },
  sheetWarnCircle: {
    width: 48,
    height: 48,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  consequenceCard: {
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    padding: primitive.space[3],
    gap: primitive.space[2.5],
  },
  consequenceText: {
    ...semantic.type.caption,
    lineHeight: 20,
    color: semantic.color.textPrimary,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2.5],
  },
  ruleText: {
    ...semantic.type.caption,
    lineHeight: 20,
    color: semantic.color.textPrimary,
    flex: 1,
  },
});
