import { useTranslation } from '../../i18n';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { resolveMediaUrl } from '../../api/client';
import { primitive, semantic } from '../../theme';
import { Icon } from './Icon';

export type UserAvatarTone = 'accent' | 'inverse' | 'subtle';

export interface UserAvatarProps {
  uri?: string | null;
  name?: string | null;
  email?: string | null;
  size?: number;
  tone?: UserAvatarTone;
  editable?: boolean;
  busy?: boolean;
  ring?: boolean;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function getUserInitials(name?: string | null, email?: string | null): string {
  const cleaned = (name ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .trim();
  if (cleaned) {
    const words = cleaned
      .split(/\s+/)
      .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
      .filter((token) => /^\p{L}/u.test(token));
    if (words.length >= 2) {
      const first = Array.from(words[0])[0] ?? '';
      const last = Array.from(words[words.length - 1])[0] ?? '';
      return `${first}${last}`.toUpperCase();
    }
    if (words.length === 1) {
      return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
    }
  }
  const mailPrefix = ((email ?? '').trim().split('@')[0] ?? '').replace(/[^\p{L}\p{N}]/gu, '');
  return mailPrefix ? Array.from(mailPrefix).slice(0, 2).join('').toUpperCase() : '';
}

export function UserAvatar({
  uri,
  name,
  email,
  size = 44,
  tone = 'accent',
  editable = false,
  busy = false,
  ring = false,
  onPress,
  testID,
  accessibilityLabel,
  style,
}: UserAvatarProps) {
  const t = useTranslation();
  const [imageFailed, setImageFailed] = useState(false);

  const resolvedUri = uri ? resolveMediaUrl(uri) : '';
  useEffect(() => {
    setImageFailed(false);
  }, [resolvedUri]);

  const showImage = Boolean(resolvedUri && !imageFailed);
  const initials = getUserInitials(name, email);

  const bgColor =
    tone === 'inverse'
      ? semantic.color.bgSurface
      : tone === 'subtle'
        ? semantic.color.bgTrack
        : semantic.color.accentSoft;
  const fgColor =
    tone === 'inverse'
      ? semantic.color.accent
      : tone === 'subtle'
        ? semantic.color.textPrimary
        : semantic.color.accent;

  const fontSize = Math.max(12, Math.round(size * 0.36));
  const badgeSize = Math.max(22, Math.round(size * 0.35));

  const circleContent = (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: bgColor,
        },
        ring && (tone === 'inverse' ? styles.ringInverse : styles.ringSurface),
      ]}
    >
      {showImage ? (
        <Image
          testID={testID ? `${testID}-image` : undefined}
          source={{ uri: resolvedUri }}
          style={styles.image}
          resizeMode="cover"
          onError={() => setImageFailed(true)}
          accessibilityLabel={accessibilityLabel ?? t('Ảnh đại diện của {0}', name || t('thành viên'))}
        />
      ) : initials ? (
        <Text
          style={[
            styles.initials,
            {
              color: fgColor,
              fontSize,
              lineHeight: Math.round(fontSize * 1.2),
            },
          ]}
        >
          {initials}
        </Text>
      ) : (
        <Icon name="user" size={Math.round(size * 0.44)} color={fgColor} />
      )}

      {busy ? (
        <View style={styles.busyOverlay}>
          <ActivityIndicator size="small" color={semantic.color.textInverse} />
        </View>
      ) : null}
    </View>
  );

  const rendered = (
    <View style={[styles.wrap, { width: size, height: size }, style]}>
      {circleContent}
      {editable ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.cameraBadge,
            {
              width: badgeSize,
              height: badgeSize,
              borderRadius: badgeSize / 2,
            },
          ]}
        >
          <Icon
            name="camera"
            size={Math.max(11, Math.round(badgeSize * 0.52))}
            color={semantic.color.accent}
          />
        </View>
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? t('Ảnh đại diện')}
        accessibilityState={{ busy }}
        disabled={busy}
        hitSlop={6}
        onPress={onPress}
        style={({ pressed }) => [pressed && styles.pressed]}
      >
        {rendered}
      </Pressable>
    );
  }

  return (
    <View testID={testID} style={style}>
      {rendered}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  circle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringInverse: {
    borderWidth: 2,
    borderColor: semantic.color.textInverse,
  },
  ringSurface: {
    borderWidth: 2,
    borderColor: semantic.color.bgSurface,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  initials: {
    fontWeight: primitive.fontWeight.bold,
  },
  busyOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: semantic.color.overlayDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1.5,
    borderColor: semantic.color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...primitive.elevation.thumb,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
