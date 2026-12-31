import { useTranslation } from './src/i18n';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
  type Metrics,
} from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';
import { useSession } from './src/auth/session';
import { usePreferences } from './src/preferences/store';
import { restoreLanguage } from './src/i18n/language';
import { Icon } from './src/components/ui';
import { primitive, semantic } from './src/theme';

const FALLBACK_SAFE_AREA_METRICS: Metrics = {
  frame: { x: 0, y: 0, width: 0, height: 0 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

export default function App() {
  const t = useTranslation();
  const restore = useSession((state) => state.restore);
  const loading = useSession((state) => state.loading);
  useEffect(() => {
    void restoreLanguage();
    void usePreferences.getState().hydrate();
    void restore();
  }, [restore]);
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics ?? FALLBACK_SAFE_AREA_METRICS}>
      {loading ? (
        <SafeAreaView style={styles.splash}>
          <View style={styles.brandBadge}>
            <Icon name="shopping-bag" size={26} color={semantic.color.textInverse} />
          </View>
          <Text style={styles.brandName}>{t('UniPass · ĐHQG-HCM')}</Text>
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={semantic.color.accent} />
            <Text style={styles.loadingText}>{t('Đang khôi phục phiên…')}</Text>
          </View>
        </SafeAreaView>
      ) : (
        <AppNavigator />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: semantic.color.bgPage,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: semantic.spacing.pageX,
    gap: primitive.space[3],
  },
  brandBadge: {
    width: 56,
    height: 56,
    borderRadius: primitive.radius.xl,
    backgroundColor: semantic.color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...primitive.elevation.floating,
  },
  brandName: {
    ...semantic.type.sectionTitle,
    color: semantic.color.textPrimary,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
    marginTop: primitive.space[1],
  },
  loadingText: {
    ...semantic.type.caption,
  },
});
