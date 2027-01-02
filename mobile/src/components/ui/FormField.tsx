import { useTranslation } from '../../i18n';
// Lucian UX/UI Prompt #434 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#434
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputFocusEvent,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { component, primitive, semantic } from '../../theme';
import { Icon, type AppIconName } from './Icon';
import { useReduceMotion } from './LayoutPrimitives';

export interface FormFieldProps extends Omit<TextInputProps, 'style' | 'onFocus'> {
  label: string;
  helperText?: string;
  error?: string | null;
  valid?: boolean;
  required?: boolean;
  suffix?: string;
  leadingIcon?: AppIconName;
  passwordToggle?: boolean;
  /** Hiện bộ đếm `{length}/{maxLength}` ở góc phải dòng helper (lỗi #14). */
  showCounter?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  /**
   * Lỗi #2: dòng lỗi/trợ giúp nằm **dưới** ô nhập nên đo riêng ô nhập sẽ cuộn
   * thiếu đúng phần dòng đó. Truyền kèm node bao ngoài của cả field để khung
   * cuộn đo được trọn khối (nhãn + ô nhập + dòng lỗi).
   */
  onFocus?: (
    event: TextInputFocusEvent,
    fieldNode?: ComponentRef<typeof View> | null,
  ) => void;
}

export function FormField({
  label,
  helperText,
  error,
  valid = false,
  required = false,
  suffix,
  leadingIcon,
  passwordToggle = false,
  showCounter = false,
  editable = true,
  secureTextEntry = false,
  accessibilityLabel,
  onFocus,
  onBlur,
  containerStyle,
  inputStyle,
  multiline,
  testID,
  ...inputProps
}: FormFieldProps) {
  const t = useTranslation();
  const reduceMotion = useReduceMotion();
  const [focused, setFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const fieldNodeRef = useRef<ComponentRef<typeof View> | null>(null);
  const shakeX = useRef(new Animated.Value(0)).current;
  const statusScale = useRef(new Animated.Value(0.2)).current;
  const statusOpacity = useRef(new Animated.Value(0)).current;
  const prevErrorRef = useRef<string | null | undefined>(undefined);

  const isDisabled = editable === false;
  const hasError = Boolean(error && error.trim().length > 0);
  const showValid = !hasError && valid;
  const statusKind: 'error' | 'valid' | null = hasError ? 'error' : showValid ? 'valid' : null;

  useEffect(() => {
    const errorChanged = hasError && prevErrorRef.current !== error;
    prevErrorRef.current = error;

    if (!errorChanged || reduceMotion) {
      shakeX.setValue(0);
      return;
    }

    const easing = Easing.bezier(...primitive.easing.shake);
    const step = 75;
    const sequence = Animated.sequence([
      Animated.timing(shakeX, { toValue: -2, duration: step, easing, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 5, duration: step, easing, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: -7, duration: step, easing, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 5, duration: step, easing, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: -2, duration: step, easing, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 0, duration: step, easing, useNativeDriver: true }),
    ]);
    sequence.start();
    return () => {
      sequence.stop();
    };
  }, [error, hasError, reduceMotion, shakeX]);

  useEffect(() => {
    if (!statusKind) {
      statusScale.setValue(0.2);
      statusOpacity.setValue(0);
      return;
    }

    if (reduceMotion) {
      statusScale.setValue(1);
      statusOpacity.setValue(1);
      return;
    }

    statusScale.setValue(0.2);
    statusOpacity.setValue(0);
    const animation = Animated.parallel([
      Animated.timing(statusOpacity, {
        toValue: 1,
        duration: primitive.duration.fast,
        useNativeDriver: true,
      }),
      Animated.timing(statusScale, {
        toValue: 1,
        duration: primitive.duration.sheet,
        easing: Easing.bezier(...primitive.easing.springPop),
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => {
      animation.stop();
    };
  }, [reduceMotion, statusKind, statusOpacity, statusScale]);

  const borderColor = isDisabled
    ? semantic.color.borderHairline
    : hasError
      ? component.input.errorBorder
      : focused
        ? component.input.focusBorder
        : showValid
          ? component.input.validBorder
          : component.input.border;

  const haloColor = isDisabled
    ? 'transparent'
    : hasError
      ? component.input.errorHalo
      : focused
        ? component.input.focusHalo
        : showValid
          ? component.input.validHalo
          : 'transparent';

  const handleFocus = (event: TextInputFocusEvent) => {
    setFocused(true);
    onFocus?.(event, fieldNodeRef.current);
  };

  const handleBlur = (event: TextInputFocusEvent) => {
    setFocused(false);
    onBlur?.(event);
  };

  const effectiveSecure = passwordToggle ? !showPassword : secureTextEntry;
  const feedbackText = hasError ? error : helperText;
  const maxLengthValue = inputProps.maxLength;
  const currentLength = String(inputProps.value ?? '').length;
  const showLengthCounter = showCounter && typeof maxLengthValue === 'number' && maxLengthValue > 0;
  const nearLimit = showLengthCounter && maxLengthValue! - currentLength <= 20;

  return (
    <View style={[styles.container, containerStyle]} ref={fieldNodeRef}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, isDisabled && styles.labelDisabled]}>{label}</Text>
        {required ? <Text style={styles.requiredMark}>*</Text> : null}
      </View>

      <Animated.View
        style={[
          styles.halo,
          { backgroundColor: haloColor, transform: [{ translateX: shakeX }] },
        ]}
      >
        <View
          style={[
            styles.inputShell,
            multiline && styles.inputShellMultiline,
            {
              backgroundColor: isDisabled ? component.input.disabledBg : component.input.bg,
              borderColor,
              borderWidth: focused || hasError || showValid ? 1.5 : 1,
            },
          ]}
        >
          {leadingIcon ? (
            <View style={styles.leadingIcon}>
              <Icon
                name={leadingIcon}
                size={17}
                color={focused ? semantic.color.accent : semantic.color.textSecondary}
              />
            </View>
          ) : null}

          <TextInput
            {...inputProps}
            testID={testID}
            editable={editable}
            multiline={multiline}
            secureTextEntry={effectiveSecure}
            accessibilityLabel={accessibilityLabel ?? label}
            placeholderTextColor={semantic.color.textSecondary}
            onFocus={handleFocus}
            onBlur={handleBlur}
            style={[
              styles.input,
              multiline && styles.inputMultiline,
              isDisabled && styles.inputDisabled,
              inputStyle,
            ]}
          />

          {suffix ? <Text style={styles.suffix}>{suffix}</Text> : null}

          {passwordToggle ? (
            <Pressable
              testID={testID ? `${testID}-toggle-password` : undefined}
              onPress={() => setShowPassword((prev) => !prev)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={showPassword ? t('Ẩn mật khẩu') : t('Hiện mật khẩu')}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <Icon
                name={showPassword ? 'eye-off' : 'eye'}
                size={18}
                color={semantic.color.textSecondary}
              />
            </Pressable>
          ) : null}

          {statusKind ? (
            <Animated.View
              testID={testID ? `${testID}-status-icon` : undefined}
              style={[
                styles.statusCircle,
                {
                  backgroundColor:
                    statusKind === 'error'
                      ? semantic.color.dangerSoft
                      : semantic.color.successSoft,
                  opacity: statusOpacity,
                  transform: [{ scale: statusScale }],
                },
              ]}
            >
              <Icon
                name={statusKind === 'error' ? 'alert-circle' : 'check'}
                size={14}
                color={
                  statusKind === 'error' ? semantic.color.danger : semantic.color.success
                }
              />
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>

      {/* Lỗi #8: trước đây khối này luôn chiếm 20dp + padding kể cả khi không có
          helper/counter, nên ô nhập giá cách hàng chip ~39dp nhìn rất rời. Chỉ
          render khi thật sự có nội dung.

          F-31: vùng `accessibilityLiveRegion` vẫn mount thường trực (TalkBack bỏ sót
          lần hiện lỗi đầu tiên nếu node chỉ được tạo lúc có lỗi), nhưng co về 0dp khi
          rỗng để không tái phát lỗi #8. testID `-message` chỉ có khi thật sự có chữ. */}
      <View
        style={[styles.messageRow, !(feedbackText || showLengthCounter) && styles.messageRowIdle]}
        testID={feedbackText || showLengthCounter ? (testID ? `${testID}-message` : undefined) : undefined}
        accessibilityLiveRegion="polite"
      >
        {feedbackText ? (
          <Text
            style={[
              styles.messageText,
              hasError ? styles.errorText : styles.helperText,
            ]}
          >
            {feedbackText}
          </Text>
        ) : null}
        {showLengthCounter ? (
          <Text
            testID={testID ? `${testID}-counter` : undefined}
            style={[
              styles.counterText,
              nearLimit && !hasError && styles.counterWarning,
            ]}
          >
            {currentLength}/{maxLengthValue}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    marginBottom: primitive.space[1.5],
  },
  label: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
    flexShrink: 1,
  },
  labelDisabled: {
    opacity: primitive.opacity.disabled,
  },
  requiredMark: {
    ...semantic.type.label,
    // Dấu `*` phải luôn hiện rõ và không bị co mất khi nhãn dài (lỗi #21).
    fontSize: primitive.fontSize.md,
    lineHeight: primitive.lineHeight.md,
    fontWeight: primitive.fontWeight.bold,
    color: semantic.color.accent,
    flexShrink: 0,
  },
  halo: {
    borderRadius: component.input.radius + 3,
    padding: 2,
  },
  inputShell: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: component.input.minHeight,
    borderRadius: component.input.radius,
    paddingLeft: component.input.paddingLeft,
    paddingRight: component.input.paddingRight,
    gap: primitive.space[2],
  },
  inputShellMultiline: {
    alignItems: 'flex-start',
    paddingVertical: primitive.space[2.5],
  },
  leadingIcon: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  input: {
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
  inputMultiline: {
    height: undefined,
    minHeight: 84,
    lineHeight: primitive.lineHeight.base,
    paddingVertical: primitive.space[1.5],
    textAlignVertical: 'top',
  },
  inputDisabled: {
    color: semantic.color.textSecondary,
  },
  suffix: {
    ...semantic.type.label,
    color: semantic.color.textSecondary,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusCircle: {
    width: 24,
    height: 24,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messageRow: {
    minHeight: 20,
    paddingTop: primitive.space[1],
    paddingHorizontal: primitive.space[1],
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: primitive.space[2],
  },
  /* F-31: vùng live region rỗng phải co về 0dp để giữ nguyên kết quả của lỗi #8. */
  messageRowIdle: {
    minHeight: 0,
    paddingTop: 0,
  },
  messageText: {
    ...semantic.type.micro,
    flexShrink: 1,
  },
  counterText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
    fontVariant: ['tabular-nums'],
    /* F-30: chỉ có 1 node con khi không có helper/lỗi → `space-between` đẩy counter
       sang trái; ghim về mép phải. */
    marginLeft: 'auto',
  },
  counterWarning: {
    color: semantic.color.warning,
    fontWeight: primitive.fontWeight.medium,
  },
  helperText: {
    color: semantic.color.textSecondary,
  },
  errorText: {
    color: semantic.color.danger,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
