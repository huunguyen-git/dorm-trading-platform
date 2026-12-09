import { Pressable, StyleSheet, Text, View } from 'react-native';
import { component, primitive, semantic } from '../../theme';

export type OrderHubMode = 'reservations' | 'transactions';

export interface OrderModeSwitcherProps {
  active: OrderHubMode;
  reservationsCount?: number;
  transactionsCount?: number;
  onSelect: (mode: OrderHubMode) => void;
  testID?: string;
}

export function OrderModeSwitcher({
  active,
  reservationsCount = 0,
  transactionsCount = 0,
  onSelect,
  testID = 'order-mode-switcher',
}: OrderModeSwitcherProps) {
  const options: Array<{
    mode: OrderHubMode;
    label: string;
    count: number;
    testID: string;
  }> = [
    {
      mode: 'reservations',
      label: 'Giữ chỗ & lịch hẹn',
      count: reservationsCount,
      testID: 'orders-mode-reservations',
    },
    {
      mode: 'transactions',
      label: 'Giao dịch',
      count: transactionsCount,
      testID: 'orders-mode-transactions',
    },
  ];

  return (
    <View style={styles.track} testID={testID} accessibilityRole="tablist">
      {options.map((opt) => {
        const selected = active === opt.mode;
        return (
          <Pressable
            key={opt.mode}
            testID={opt.testID}
            accessibilityRole="tab"
            accessibilityLabel={
              opt.count > 0 ? `${opt.label}, ${opt.count} cần xử lý` : opt.label
            }
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) onSelect(opt.mode);
            }}
            style={({ pressed }) => [
              styles.segment,
              selected && styles.segmentActive,
              pressed && !selected && styles.pressed,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.label, selected && styles.labelActive]}
            >
              {opt.label}
            </Text>
            {opt.count > 0 ? (
              <View
                testID={`${opt.testID}-badge`}
                style={[styles.badge, selected && styles.badgeActive]}
              >
                <Text style={[styles.badgeText, selected && styles.badgeTextActive]}>
                  {opt.count > 99 ? '99+' : String(opt.count)}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: component.segmented.trackBg,
    borderRadius: component.segmented.trackRadius,
    borderWidth: 1,
    borderColor: component.segmented.trackBorder,
    padding: component.segmented.trackPad,
    gap: primitive.space[1],
  },
  segment: {
    flex: 1,
    minHeight: component.segmented.itemHeight,
    borderRadius: component.segmented.thumbRadius,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: primitive.space[2],
    gap: primitive.space[1.5],
  },
  segmentActive: {
    backgroundColor: component.segmented.thumbBg,
    ...primitive.elevation.thumb,
  },
  label: {
    ...semantic.type.label,
    fontSize: 13,
    color: semantic.color.textSecondary,
    flexShrink: 1,
  },
  labelActive: {
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.bold,
  },
  badge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeActive: {
    backgroundColor: semantic.color.accent,
  },
  badgeText: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: primitive.fontWeight.bold,
    fontVariant: ['tabular-nums'],
    color: semantic.color.accent,
  },
  badgeTextActive: {
    color: semantic.color.textInverse,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
