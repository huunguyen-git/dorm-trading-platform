import { useTranslation } from '../../i18n';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { primitive, semantic } from '../../theme';

export interface NotificationBadgeProps {
  count?: number;
  dot?: boolean;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function NotificationBadge({
  count = 0,
  dot = false,
  size = 'md',
  style,
  testID,
}: NotificationBadgeProps) {
  const t = useTranslation();
  if (dot) {
    return (
      <View
        testID={testID}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.dot, size === 'sm' && styles.dotSm, style]}
      />
    );
  }

  if (!count || count <= 0) {
    return null;
  }

  const label = count > 99 ? '99+' : String(Math.floor(count));
  const isSm = size === 'sm';

  return (
    <View
      testID={testID}
      accessibilityLabel={t('{0} thông báo chưa đọc', label)}
      style={[
        styles.pill,
        isSm ? styles.pillSm : styles.pillMd,
        label.length > 1 && (isSm ? styles.pillWideSm : styles.pillWideMd),
        style,
      ]}
    >
      <Text
        allowFontScaling={false}
        style={[styles.text, isSm ? styles.textSm : styles.textMd]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    width: 9,
    height: 9,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.badgeRed,
    borderWidth: 1.5,
    borderColor: semantic.color.badgeRedBorder,
  },
  dotSm: {
    width: 7,
    height: 7,
  },
  pill: {
    backgroundColor: semantic.color.badgeRed,
    borderRadius: primitive.radius.full,
    borderWidth: 1.5,
    borderColor: semantic.color.badgeRedBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillMd: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
  },
  pillSm: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3.5,
  },
  pillWideMd: {
    paddingHorizontal: 5,
  },
  pillWideSm: {
    paddingHorizontal: 4.5,
  },
  text: {
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.bold,
    textAlign: 'center',
    includeFontPadding: false,
  },
  textMd: {
    fontSize: 10,
    lineHeight: 12,
  },
  textSm: {
    fontSize: 9,
    lineHeight: 11,
  },
});
