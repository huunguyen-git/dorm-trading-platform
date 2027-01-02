import { useTranslation } from '../i18n';
import { Fragment, useContext, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputFocusEvent,
  type TextInputProps,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { UniPassLogo } from './UniPassLogo';
import { component, primitive, semantic } from '../theme';
import { Icon, InlineBanner, type AppIconName, type InlineBannerTone } from './ui';

export type ActionVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

export const ui = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: semantic.spacing.pageX,
    gap: primitive.space[4],
  },
  card: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[5],
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    ...primitive.elevation.thumb,
    gap: primitive.space[4],
  },
  heading: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    paddingHorizontal: primitive.space[1],
    paddingTop: primitive.space[4],
    gap: primitive.space[1.5],
  },
  brandPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
    marginBottom: primitive.space[1],
  },
  brand: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
    letterSpacing: 0.4,
  },
  caption: {
    ...semantic.type.caption,
  },
  label: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
  },
  field: {
    flex: 1,
    height: component.input.minHeight - 4,
    fontSize: primitive.fontSize.base,
    color: semantic.color.textPrimary,
    paddingVertical: 0,
    paddingTop: 0,
    paddingBottom: 0,
    textAlignVertical: 'center',
    includeFontPadding: false,
  },
  fieldShell: {
    height: component.input.minHeight,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: component.input.border,
    borderRadius: component.input.radius,
    paddingLeft: component.input.paddingLeft,
    paddingRight: component.input.paddingRight,
    backgroundColor: component.input.bg,
  },
  fieldShellMultiline: {
    height: 'auto',
    minHeight: 88,
    justifyContent: 'flex-start',
    paddingVertical: primitive.space[2.5],
  },
  fieldMultiline: {
    height: undefined,
    minHeight: 72,
    lineHeight: primitive.lineHeight.base,
    textAlignVertical: 'top',
  },
  button: {
    minHeight: component.button.minHeight,
    borderRadius: component.button.radius,
    paddingHorizontal: component.button.paddingX,
    paddingVertical: primitive.space[3],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: component.button.primaryBg,
    flexDirection: 'row',
    gap: primitive.space[2],
  },
  notice: {
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[3],
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.bgSubtle,
    gap: primitive.space[1],
  },
  divider: {
    borderTopWidth: 1,
    borderColor: semantic.color.borderHairline,
    paddingTop: primitive.space[4],
    gap: primitive.space[3],
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2],
  },
  badge: {
    paddingHorizontal: primitive.space[2.5],
    paddingVertical: primitive.space[1],
    backgroundColor: semantic.color.bgTrack,
    borderRadius: primitive.radius.full,
    color: semantic.color.textPrimary,
    fontSize: primitive.fontSize.xs,
    fontWeight: primitive.fontWeight.medium,
    overflow: 'hidden',
  },
});
export function AuthScreen({
  title,
  subtitle,
  showBrand = false,
  children,
}: {
  title: string;
  subtitle?: string;
  showBrand?: boolean;
  children: ReactNode;
}) {
  const t = useTranslation();
  const insets = useContext(SafeAreaInsetsContext);
  const bottomPad = Math.max(insets?.bottom ?? 0, primitive.space[8]);

  return (
    <KeyboardAvoidingView
      style={ui.page}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
    >
      <ScrollView
        contentContainerStyle={[ui.content, { paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={ui.heading}>
          {showBrand ? (
            <View style={ui.brandPill}>
              <UniPassLogo size={16} variant="icon" />
              <Text style={ui.brand}>{t('UNIPASS · ĐHQG-HCM')}</Text>
            </View>
          ) : null}
          <Text accessibilityRole="header" style={styles.screenTitle}>
            {title}
          </Text>
          {subtitle ? <Text style={ui.caption}>{subtitle}</Text> : null}
        </View>
        <View style={ui.card}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Field({
  label,
  hint,
  leadingIcon,
  clearable = false,
  inputRef,
  style,
  onFocus,
  onBlur,
  accessibilityLabel,
  required = false,
  ...props
}: TextInputProps & {
  label: string;
  hint?: string;
  leadingIcon?: AppIconName;
  clearable?: boolean;
  inputRef?: RefObject<ComponentRef<typeof TextInput> | null>;
  required?: boolean;
}) {
  const t = useTranslation();
  const [focused, setFocused] = useState(false);
  const isDisabled = props.editable === false;
  const hasRowAccessories = !props.multiline && (Boolean(leadingIcon) || clearable);
  const showClear =
    clearable && !isDisabled && typeof props.value === 'string' && props.value.length > 0;

  const handleFocus = (e: TextInputFocusEvent) => {
    setFocused(true);
    onFocus?.(e);
  };

  const handleBlur = (e: TextInputFocusEvent) => {
    setFocused(false);
    onBlur?.(e);
  };

  return (
    <View style={styles.fieldGroup}>
      <Text style={[ui.label, isDisabled && styles.labelDisabled]}>
        {label}
        {required ? <Text style={styles.requiredMark}> *</Text> : null}
      </Text>
      <View
        style={[
          ui.fieldShell,
          hasRowAccessories && styles.fieldShellRow,
          props.multiline && ui.fieldShellMultiline,
          focused && !isDisabled && styles.fieldFocused,
          isDisabled && styles.fieldDisabledBox,
        ]}
      >
        {leadingIcon && !props.multiline ? (
          <Icon
            name={leadingIcon}
            size={17}
            color={focused && !isDisabled ? semantic.color.accent : semantic.color.textSecondary}
          />
        ) : null}
        <TextInput
          ref={inputRef}
          accessibilityLabel={accessibilityLabel ?? label}
          placeholderTextColor={semantic.color.textSecondary}
          onFocus={handleFocus}
          onBlur={handleBlur}
          style={[
            ui.field,
            props.multiline && ui.fieldMultiline,
            isDisabled && styles.inputTextDisabled,
            style,
          ]}
          {...props}
        />
        {showClear ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Xóa nội dung')}
            hitSlop={6}
            onPress={() => props.onChangeText?.('')}
            style={({ pressed }) => [styles.eyeButton, pressed && styles.pressed]}
          >
            <Icon name="x" size={16} color={semantic.color.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      {hint ? <Text style={styles.hintText}>{hint}</Text> : null}
    </View>
  );
}

export function PasswordField({
  label,
  leadingIcon,
  inputRef,
  onFocus,
  onBlur,
  accessibilityLabel,
  style,
  ...props
}: TextInputProps & {
  label: string;
  leadingIcon?: AppIconName;
  inputRef?: RefObject<ComponentRef<typeof TextInput> | null>;
}) {
  const t = useTranslation();
  const [show, setShow] = useState(false);
  const [focused, setFocused] = useState(false);
  const isDisabled = props.editable === false;

  const handleFocus = (e: TextInputFocusEvent) => {
    setFocused(true);
    onFocus?.(e);
  };

  const handleBlur = (e: TextInputFocusEvent) => {
    setFocused(false);
    onBlur?.(e);
  };

  return (
    <View style={styles.fieldGroup}>
      <Text style={[ui.label, isDisabled && styles.labelDisabled]}>{label}</Text>
      <View
        style={[
          styles.passwordShell,
          focused && !isDisabled && styles.fieldFocused,
          isDisabled && styles.fieldDisabledBox,
        ]}
      >
        {leadingIcon ? (
          <Icon
            name={leadingIcon}
            size={17}
            color={focused && !isDisabled ? semantic.color.accent : semantic.color.textSecondary}
          />
        ) : null}
        <TextInput
          ref={inputRef}
          accessibilityLabel={accessibilityLabel ?? label}
          placeholderTextColor={semantic.color.textSecondary}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          onFocus={handleFocus}
          onBlur={handleBlur}
          style={[styles.passwordInput, isDisabled && styles.inputTextDisabled, style]}
          {...props}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${show ? t('Ẩn') : t('Hiện')} ${label.toLowerCase()}`}
          accessibilityState={{ expanded: show }}
          onPress={() => setShow((prev) => !prev)}
          hitSlop={8}
          style={({ pressed }) => [styles.eyeButton, pressed && styles.pressed]}
        >
          <Icon
            name={show ? 'eye-off' : 'eye'}
            size={18}
            color={semantic.color.textSecondary}
          />
        </Pressable>
      </View>
    </View>
  );
}

export function Action({
  title,
  onPress,
  disabled = false,
  busy = false,
  secondary = false,
  variant,
  compact = false,
  icon,
  testID,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  secondary?: boolean;
  variant?: ActionVariant;
  compact?: boolean;
  icon?: AppIconName;
  testID?: string;
}) {
  const resolvedVariant: ActionVariant = variant ?? (secondary ? 'secondary' : 'primary');
  const isDisabled = disabled || busy;

  const fgColor =
    resolvedVariant === 'primary'
      ? component.button.primaryFg
      : resolvedVariant === 'secondary'
        ? component.button.secondaryFg
        : resolvedVariant === 'destructive'
          ? component.button.destructiveFg
          : component.button.ghostFg;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: isDisabled, busy }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        ui.button,
        compact && styles.buttonCompact,
        resolvedVariant === 'primary' && {
          backgroundColor: pressed
            ? component.button.primaryPressedBg
            : component.button.primaryBg,
          borderColor: pressed
            ? component.button.primaryPressedBg
            : component.button.primaryBg,
        },
        resolvedVariant === 'secondary' && {
          backgroundColor: pressed ? semantic.color.bgSubtle : component.button.secondaryBg,
          borderColor: component.button.secondaryBorder,
        },
        resolvedVariant === 'ghost' && {
          backgroundColor: pressed ? semantic.color.bgSubtle : 'transparent',
          borderColor: 'transparent',
          minHeight: compact ? component.button.minHeightSm : 42,
        },
        resolvedVariant === 'destructive' && {
          backgroundColor: component.button.destructiveSoftBg,
          borderColor: 'transparent',
        },
        isDisabled && styles.buttonDisabled,
        pressed && !isDisabled && resolvedVariant !== 'primary' && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={fgColor} />
      ) : icon ? (
        <Icon name={icon} size={compact ? 15 : 17} color={fgColor} />
      ) : null}
      <Text
        numberOfLines={1}
        style={[
          styles.buttonLabel,
          compact && styles.buttonLabelCompact,
          { color: fgColor },
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function Notice({
  message,
  error = false,
  tone,
}: {
  message: string;
  error?: boolean;
  tone?: InlineBannerTone;
}) {
  if (!message) return null;
  const resolvedTone: InlineBannerTone = tone ?? (error ? 'danger' : 'neutral');
  return <InlineBanner tone={resolvedTone} message={message} />;
}

export function Steps({ current, labels }: { current: number; labels: string[] }) {
  const t = useTranslation();
  return (
    <View
      accessibilityLabel={t('Bước {0}: {1}', current + 1, labels[current])}
      style={styles.stepsRow}
    >
      {labels.map((label, index) => {
        const isActive = index === current;
        const isDone = index < current;

        return (
          <Fragment key={label}>
            {index > 0 ? (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.stepConnector, isDone || isActive ? styles.stepConnectorActive : null]}
              />
            ) : null}
            <View style={styles.stepItem}>
              <View
                style={[
                  styles.stepDot,
                  isActive && styles.stepDotActive,
                  isDone && styles.stepDotDone,
                ]}
              >
                {isDone ? (
                  <Icon name="check" size={12} color={semantic.color.textInverse} />
                ) : (
                  <Text
                    style={[
                      styles.stepNum,
                      isActive && styles.stepNumActive,
                    ]}
                  >
                    {index + 1}
                  </Text>
                )}
              </View>
              <Text
                numberOfLines={1}
                style={[
                  styles.stepLabel,
                  isActive && styles.stepLabelActive,
                  isDone && styles.stepLabelDone,
                ]}
              >
                {label}
              </Text>
            </View>
          </Fragment>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  screenTitle: {
    ...semantic.type.screenTitle,
  },
  fieldGroup: {
    gap: primitive.space[1.5],
  },
  requiredMark: {
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.bold,
  },
  fieldShellRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  labelDisabled: {
    opacity: primitive.opacity.disabled,
  },
  fieldFocused: {
    borderColor: component.input.focusBorder,
    borderWidth: 1.5,
  },
  fieldDisabledBox: {
    backgroundColor: component.input.disabledBg,
    borderColor: semantic.color.borderHairline,
  },
  inputTextDisabled: {
    color: semantic.color.textSecondary,
  },
  hintText: {
    ...semantic.type.micro,
  },
  passwordShell: {
    flexDirection: 'row',
    alignItems: 'center',
    height: component.input.minHeight,
    borderRadius: component.input.radius,
    borderWidth: 1,
    borderColor: component.input.border,
    backgroundColor: component.input.bg,
    paddingLeft: component.input.paddingLeft,
    paddingRight: component.input.paddingRight,
    gap: primitive.space[2],
  },
  passwordInput: {
    flex: 1,
    height: component.input.minHeight - 4,
    fontSize: primitive.fontSize.base,
    color: semantic.color.textPrimary,
    paddingVertical: 0,
    paddingTop: 0,
    paddingBottom: 0,
    textAlignVertical: 'center',
    includeFontPadding: false,
  },
  eyeButton: {
    width: 34,
    height: 34,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonCompact: {
    minHeight: component.button.minHeightSm,
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    borderRadius: primitive.radius.md,
  },
  buttonDisabled: {
    opacity: primitive.opacity.disabled,
  },
  buttonLabel: {
    fontSize: primitive.fontSize.base,
    lineHeight: 20,
    fontWeight: primitive.fontWeight.semibold,
  },
  buttonLabelCompact: {
    fontSize: primitive.fontSize.sm,
    lineHeight: 18,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
  stepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    paddingBottom: primitive.space[1.5],
  },
  stepConnector: {
    flex: 1,
    height: 1.5,
    minWidth: 12,
    backgroundColor: semantic.color.borderHairline,
  },
  stepConnectorActive: {
    backgroundColor: semantic.color.accentBorder,
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
  },
  stepDot: {
    width: 22,
    height: 22,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotActive: {
    backgroundColor: semantic.color.accent,
  },
  stepDotDone: {
    backgroundColor: semantic.color.success,
  },
  stepNum: {
    fontSize: primitive.fontSize.xs,
    fontWeight: primitive.fontWeight.semibold,
    color: semantic.color.textSecondary,
  },
  stepNumActive: {
    color: semantic.color.textInverse,
  },
  stepLabel: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  stepLabelActive: {
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  stepLabelDone: {
    color: semantic.color.success,
  },
});
