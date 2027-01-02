import { translate, useTranslation } from '../i18n';
import { useContext, useRef, useState, type ComponentRef } from 'react';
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
import { RestrictedAccountError } from '../api/client';
import { UniPassLogo } from '../components/UniPassLogo';
import { login } from '../auth/login';
import { useSession } from '../auth/session';
import { Action, Field, Notice, PasswordField } from '../components/AuthUI';
import { RestrictedAccountNotice } from '../components/RestrictedAccountNotice';
import { Icon } from '../components/ui';
import { primitive, semantic } from '../theme';

function sanitizeAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('API ')) {
    return translate('Không thể kết nối máy chủ. Vui lòng thử lại.');
  }
  return trimmed;
}

export default function LoginScreen() {
  const t = useTranslation();
  const nav = useNavigation<Nav>();
  const insets = useContext(SafeAreaInsetsContext);
  const restriction = useSession((state) => state.restriction);
  const passwordRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!email.trim() || !password) {
      setError(t('Nhập email và mật khẩu để tiếp tục.'));
      return;
    }
    setBusy(true);
    setError('');
    useSession.getState().clearRestriction();
    try {
      await login(email.trim(), password);
      setPassword('');
      if (typeof nav.reset === 'function') {
        nav.reset({ index: 0, routes: [{ name: 'Listings' }] });
      } else {
        nav.replace('Listings');
      }
    } catch (e) {
      if (typeof RestrictedAccountError === 'function' && e instanceof RestrictedAccountError) {
        if (!useSession.getState().restriction) {
          useSession.setState({ restriction: e.restriction, restrictionDismissed: false });
        }
        setError('');
      } else {
        setError(sanitizeAuthError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const handleBack = () => {
    if (typeof nav.canGoBack === 'function' && nav.canGoBack()) {
      nav.goBack();
      return;
    }
    nav.navigate('Listings');
  };

  const topPad = (insets?.top ?? 0) + primitive.space[3];
  const bottomPad = Math.max(insets?.bottom ?? 0, primitive.space[8]);

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Expressive Branded Terracotta Hero */}
        <View style={[styles.hero, { paddingTop: topPad }]}>
          <View style={styles.heroOrbTop} pointerEvents="none" />
          <View style={styles.heroOrbBottom} pointerEvents="none" />

          <View style={styles.heroInner}>
            <View style={styles.heroTopRow}>
              <Pressable
                testID="login-back-btn"
                accessibilityRole="button"
                accessibilityLabel={t('Quay lại')}
                hitSlop={8}
                disabled={busy}
                onPress={handleBack}
                style={({ pressed }) => [styles.heroBackBtn, pressed && styles.pressed]}
              >
                <Icon name="chevron-left" size={20} color={semantic.color.textInverse} />
              </Pressable>
            </View>

            <View style={styles.brandLockup}>
              <UniPassLogo size={44} variant="icon" />
              <View style={styles.brandTitleWrap}>
                <View style={styles.brandTitleRow}>
                  <Text style={styles.brandName}>UniPass</Text>
                  <View style={styles.campusBadge}>
                    <Text style={styles.campusBadgeText}>{t('ĐHQG-HCM')}</Text>
                  </View>
                </View>
                <Text accessibilityRole="header" style={styles.heroTitle}>
                  {t('Chào mừng trở lại')}
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* Elevated Floating Auth Card (uses half-terracotta backdrop to avoid ScrollView top clipping on Android) */}
        <View style={styles.cardWrap}>
          <View style={styles.cardBackdropTop} pointerEvents="none" />
          <View style={styles.card}>
            <Field
              label="Email"
              testID="login-email"
              leadingIcon="mail"
              clearable
              placeholder=""
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              returnKeyType="next"
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={() => passwordRef.current?.focus()}
              editable={!busy}
            />

            <View style={styles.passwordSection}>
              <PasswordField
                label={t('Mật khẩu')}
                inputRef={passwordRef}
                testID="login-password"
                leadingIcon="lock"
                placeholder=""
                autoComplete="current-password"
                returnKeyType="done"
                value={password}
                onChangeText={setPassword}
                editable={!busy}
                onSubmitEditing={() => {
                  if (!busy) void submit();
                }}
              />
              <View style={styles.forgotRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Quên mật khẩu')}
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  hitSlop={6}
                  onPress={() => nav.navigate('AuthFlow', { mode: 'reset' })}
                  style={({ pressed }) => [styles.forgotBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.forgotText}>{t('Quên mật khẩu?')}</Text>
                </Pressable>
              </View>
            </View>

            {restriction ? <RestrictedAccountNotice /> : null}
            <Notice message={error} error />

            <Action
              title={busy ? t('Đang đăng nhập…') : t('Đăng nhập')}
              testID="login-submit"
              busy={busy}
              onPress={() => void submit()}
            />

            <View style={styles.orRow}>
              <View style={styles.orLine} />
              <Text style={styles.orText}>{t('hoặc')}</Text>
              <View style={styles.orLine} />
            </View>

            <Action
              title={t('Đăng ký')}
              variant="secondary"
              disabled={busy}
              onPress={() => nav.navigate('AuthFlow', { mode: 'register' })}
            />
          </View>
        </View>

        {/* Compact Single-Row Utility Footer */}
        <View style={styles.footerLinks}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Xác minh email')}
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            hitSlop={6}
            onPress={() => nav.navigate('AuthFlow', { mode: 'verify' })}
            style={({ pressed }) => [styles.footerLinkBtn, pressed && styles.pressed]}
          >
            <Text style={styles.footerLinkText}>{t('Xác minh email')}</Text>
          </Pressable>

          <Text style={styles.footerDot}>·</Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Xem mặt hàng')}
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            hitSlop={6}
            onPress={() => nav.navigate('Listings')}
            style={({ pressed }) => [styles.footerLinkBtn, pressed && styles.pressed]}
          >
            <Text style={styles.footerLinkText}>{t('Xem mặt hàng')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  scrollContent: {
    flexGrow: 1,
  },
  hero: {
    backgroundColor: semantic.color.accent,
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[5],
    overflow: 'hidden',
    position: 'relative',
  },
  heroInner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: primitive.space[4],
  },
  heroOrbTop: {
    position: 'absolute',
    top: -40,
    right: -30,
    width: 156,
    height: 156,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
  },
  heroOrbBottom: {
    position: 'absolute',
    bottom: -44,
    left: -26,
    width: 108,
    height: 108,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  heroBackBtn: {
    width: 38,
    height: 38,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
    borderWidth: 1,
    borderColor: semantic.color.inversePillBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLockup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  brandEmblem: {
    width: 52,
    height: 52,
    borderRadius: primitive.radius.xl,
    backgroundColor: semantic.color.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
    ...primitive.elevation.thumb,
  },
  brandTitleWrap: {
    flex: 1,
    gap: primitive.space[1],
  },
  brandTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    flexWrap: 'wrap',
  },
  brandName: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.sm,
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
  },
  campusBadge: {
    paddingHorizontal: primitive.space[2],
    paddingVertical: 2,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
    borderWidth: 1,
    borderColor: semantic.color.inversePillBorder,
  },
  campusBadgeText: {
    ...semantic.type.micro,
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
    letterSpacing: 0.4,
  },
  heroTitle: {
    ...semantic.type.screenTitle,
    color: semantic.color.textInverse,
  },
  cardWrap: {
    position: 'relative',
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[1],
  },
  cardBackdropTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 44,
    backgroundColor: semantic.color.accent,
  },
  card: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: primitive.space[5],
    paddingVertical: primitive.space[5],
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    ...primitive.elevation.floating,
    gap: primitive.space[4],
  },
  passwordSection: {
    gap: primitive.space[1.5],
  },
  forgotRow: {
    alignItems: 'flex-end',
  },
  forgotBtn: {
    paddingVertical: primitive.space[1],
    paddingHorizontal: primitive.space[1],
  },
  forgotText: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.accent,
  },
  orRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  orLine: {
    flex: 1,
    height: 1,
    backgroundColor: semantic.color.borderHairline,
  },
  orText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  footerLinks: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: primitive.space[2.5],
    paddingTop: primitive.space[5],
    paddingHorizontal: semantic.spacing.pageX,
  },
  footerLinkBtn: {
    paddingVertical: primitive.space[1.5],
    paddingHorizontal: primitive.space[1],
  },
  footerLinkText: {
    ...semantic.type.caption,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.medium,
  },
  footerDot: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
