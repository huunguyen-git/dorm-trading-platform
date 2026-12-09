import React from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

export type UniPassLogoProps = {
  /** Icon width and height in dp (wordmark scales proportionally). */
  size?: number;
  /** 'icon' renders only the emblem; 'full' renders emblem + "UniPass" wordmark. */
  variant?: 'icon' | 'full';
  /** Wordmark text color. Defaults to dark ink (#222A27). */
  textColor?: string;
  /** Optional small subtitle below the wordmark. */
  subtitle?: string;
  /** Color for the optional subtitle. */
  subtitleColor?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

const logoMark = require('../../assets/logo-mark.png');

/**
 * Reusable UniPass brand logo component for mobile.
 * Scales icon and wordmark proportionally from `size`.
 */
export function UniPassLogo({
  size = 32,
  variant = 'full',
  textColor = '#222A27',
  subtitle,
  subtitleColor = '#6B716D',
  style,
  testID,
}: UniPassLogoProps) {
  const fontSize = Math.max(13, Math.round(size * 0.56));
  const gap = Math.max(6, Math.round(size * 0.25));

  return (
    <View style={[styles.row, { gap }, style]} testID={testID}>
      <Image
        source={logoMark}
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.22) }}
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />
      {variant === 'full' ? (
        <View style={styles.textWrap}>
          <Text
            style={[
              styles.wordmark,
              { fontSize, lineHeight: Math.round(fontSize * 1.15), color: textColor },
            ]}
          >
            UniPass
          </Text>
          {subtitle ? (
            <Text style={[styles.subtitle, { color: subtitleColor }]}>{subtitle}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  textWrap: {
    justifyContent: 'center',
  },
  wordmark: {
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginTop: 2,
  },
});
