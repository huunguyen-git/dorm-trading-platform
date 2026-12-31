import { systemText, translate, useTranslation } from '../i18n';
import { useContext, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { Nav, RootStack } from '../navigation';
import { useSession } from '../auth/session';
import {
  EmptyState,
  HairlineDivider,
  Icon,
  SegmentedControl,
  StatusIndicator,
  type AppIconName,
} from '../components/ui';
import {
  getHelpCategoryLabel,
  HELP_ARTICLES,
  HELP_CATEGORIES,
  searchHelpArticles,
  SUPPORT_SCENARIOS,
  type HelpCategoryId,
  type HelpRouteTarget,
} from '../help/helpContent';
import { triggerLightHaptic } from '../utils/haptics';
import { component, primitive, semantic } from '../theme';

type HelpTab = 'faq' | 'support';

const TAB_OPTIONS: { value: HelpTab; label: string }[] = [
  { value: 'faq', get label() { return translate('Câu hỏi thường gặp'); } },
  { value: 'support', get label() { return translate('Chăm sóc khách hàng'); } },
];

export interface HelpCenterScreenProps {
  initialTab?: HelpTab;
  initialCategory?: HelpCategoryId | 'all';
}

export default function HelpCenterScreen(props?: HelpCenterScreenProps) {
  const t = useTranslation();
  const nav = useNavigation<Nav>();
  const route = useRoute<RouteProp<RootStack, 'HelpCenter'>>();
  const insets = useContext(SafeAreaInsetsContext);
  const user = useSession((s) => s.user);
  const token = useSession((s) => s.token);

  const resolvedInitialTab: HelpTab =
    props?.initialTab ?? route?.params?.initialTab ?? 'faq';
  const resolvedInitialCategory: HelpCategoryId | 'all' =
    props?.initialCategory ?? route?.params?.initialCategory ?? 'all';

  const [tab, setTab] = useState<HelpTab>(resolvedInitialTab);
  const [category, setCategory] = useState<HelpCategoryId | 'all'>(resolvedInitialCategory);
  const [query, setQuery] = useState('');
  const [expandedArticleId, setExpandedArticleId] = useState<string | null>(
    HELP_ARTICLES[0]?.id ?? null,
  );
  const [expandedScenarioId, setExpandedScenarioId] = useState<string | null>(
    SUPPORT_SCENARIOS[0]?.id ?? null,
  );

  const filteredArticles = useMemo(
    () => searchHelpArticles(query, category),
    [t, query, category],
  );

  const isLocked =
    user?.accountStatus === 'BI_KHOA' || user?.accountStatus === 'VO_HIEU_HOA';
  const isActiveMember = Boolean(
    token && user?.roles.includes('MEMBER') && user.profileApproved && !isLocked,
  );

  const handleBack = () => {
    if (typeof nav.canGoBack === 'function' && nav.canGoBack()) {
      nav.goBack();
      return;
    }
    nav.navigate('Profile');
  };

  const navigateTarget = (target: HelpRouteTarget) => {
    if (target === 'VerifyEmail') {
      nav.navigate('AuthFlow', { mode: 'verify' });
      return;
    }
    if (target === 'Orders') {
      nav.navigate('Orders', { initialRole: 'ALL' });
      return;
    }
    if (target === 'Transactions') {
      nav.navigate('Transactions');
      return;
    }
    if (target === 'Profile') {
      nav.navigate(token ? 'Profile' : 'Login');
      return;
    }
    if (target === 'Settings') {
      nav.navigate(token ? 'Settings' : 'Login');
      return;
    }
    if (target === 'Conversations') {
      nav.navigate(token ? 'Conversations' : 'Login');
      return;
    }
    if (target === 'InventoryList') {
      nav.navigate(token ? 'InventoryList' : 'Login');
      return;
    }
    nav.navigate(token ? 'MyListings' : 'Login');
  };

  const topPad = (insets?.top ?? 0) + primitive.space[3];
  const bottomPad = Math.max(insets?.bottom ?? 0, primitive.space[8]);

  const statusTone = isLocked
    ? 'danger'
    : !token
      ? 'neutral'
      : isActiveMember
        ? 'success'
        : 'warning';
  const statusLabel = isLocked
    ? t('Tài khoản bị khóa')
    : !token
      ? t('Chế độ khách')
      : isActiveMember
        ? t('Đang hoạt động')
        : t('Đang chờ duyệt');

  return (
    <View style={styles.screen}>
      {/* Branded Terracotta Header + Integrated Search */}
      <View style={[styles.heroHeader, { paddingTop: topPad }]}>
        <View style={styles.heroOrbTop} pointerEvents="none" />

        <View style={styles.heroTopRow}>
          <Pressable
            testID="help-back-btn"
            accessibilityRole="button"
            accessibilityLabel={t('Quay lại')}
            hitSlop={8}
            onPress={handleBack}
            style={({ pressed }) => [styles.heroBackBtn, pressed && styles.pressed]}
          >
            <Icon name="chevron-left" size={20} color={semantic.color.textInverse} />
          </Pressable>

          <Text accessibilityRole="header" style={styles.heroTitle} numberOfLines={1}>
            {t('Trung tâm trợ giúp')}
          </Text>

          <View style={styles.heroSpacer} />
        </View>

        <View style={styles.searchBox}>
          <Icon name="search" size={17} color={semantic.color.textSecondary} />
          <TextInput
            testID="help-search-input"
            accessibilityLabel={t('Tìm kiếm câu hỏi trợ giúp')}
            placeholder={t('Tìm câu hỏi: điểm uy tín, giữ chỗ, OTP...')}
            placeholderTextColor={semantic.color.textSecondary}
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              if (tab !== 'faq') setTab('faq');
            }}
            returnKeyType="search"
            style={styles.searchInput}
          />
          {query.trim().length > 0 ? (
            <Pressable
              testID="help-search-clear"
              accessibilityRole="button"
              accessibilityLabel={t('Xóa từ khóa')}
              hitSlop={6}
              onPress={() => setQuery('')}
              style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}
            >
              <Icon name="x" size={16} color={semantic.color.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Top Mode Switcher */}
      <View style={styles.tabWrap}>
        <SegmentedControl
          options={TAB_OPTIONS}
          value={tab}
          onChange={(next) => {
            setTab(next);
            triggerLightHaptic();
          }}
        />
      </View>

      <HairlineDivider />

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {tab === 'faq' ? (
          <>
            {/* Topic Filter Chips */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              <Pressable
                testID="help-cat-all"
                accessibilityRole="button"
                accessibilityLabel={t('Tất cả chủ đề')}
                accessibilityState={{ selected: category === 'all' }}
                onPress={() => setCategory('all')}
                style={({ pressed }) => [
                  styles.chip,
                  category === 'all' && styles.chipActive,
                  pressed && styles.pressed,
                ]}
              >
                <Icon
                  name="grid"
                  size={13}
                  color={category === 'all' ? semantic.color.textInverse : semantic.color.textSecondary}
                />
                <Text style={[styles.chipText, category === 'all' && styles.chipTextActive]}>
                  {t('Tất cả')}
                </Text>
              </Pressable>

              {HELP_CATEGORIES.map((item) => {
                const selected = category === item.id;
                return (
                  <Pressable
                    key={item.id}
                    testID={`help-cat-${item.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected }}
                    onPress={() => setCategory(item.id)}
                    style={({ pressed }) => [
                      styles.chip,
                      selected && styles.chipActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Icon
                      name={item.icon}
                      size={13}
                      color={selected ? semantic.color.textInverse : semantic.color.textSecondary}
                    />
                    <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.resultMetaRow}>
              <Text testID="help-result-count" style={styles.resultMetaText}>
                {filteredArticles.length === 1 ? t('1 hướng dẫn') : t('{0} hướng dẫn', filteredArticles.length)}
              </Text>
              {query.trim() || category !== 'all' ? (
                <Pressable
                  onPress={() => {
                    setQuery('');
                    setCategory('all');
                  }}
                >
                  <Text style={styles.resetLink}>{t('Xem tất cả')}</Text>
                </Pressable>
              ) : null}
            </View>

            {filteredArticles.length === 0 ? (
              <EmptyState
                icon="search"
                title={t('Không tìm thấy câu hỏi phù hợp')}
                subtitle={t('Thử từ khóa khác hoặc chuyển sang mục Chăm sóc khách hàng để xem hướng dẫn xử lý sự cố.')}
                primaryActionLabel={t('Chăm sóc khách hàng')}
                onPrimaryAction={() => setTab('support')}
                secondaryActionLabel={t('Xóa tìm kiếm')}
                onSecondaryAction={() => {
                  setQuery('');
                  setCategory('all');
                }}
              />
            ) : (
              <View style={styles.accordionCard}>
                {filteredArticles.map((article, index) => {
                  const expanded = expandedArticleId === article.id;
                  return (
                    <View key={article.id}>
                      {index > 0 ? <HairlineDivider insetLeft={16} /> : null}
                      <Pressable
                        testID={`help-article-${article.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={article.question}
                        accessibilityState={{ expanded }}
                        onPress={() =>
                          setExpandedArticleId((prev) => (prev === article.id ? null : article.id))
                        }
                        style={({ pressed }) => [
                          styles.articleHeader,
                          pressed && styles.rowPressed,
                        ]}
                      >
                        <View style={styles.articleHeaderMain}>
                          <Text style={styles.articleCategoryBadge}>
                            {getHelpCategoryLabel(article.category)}
                          </Text>
                          <Text style={styles.articleQuestion}>{article.question}</Text>
                        </View>
                        <Icon
                          name={expanded ? 'chevron-up' : 'chevron-down'}
                          size={18}
                          color={semantic.color.textSecondary}
                        />
                      </Pressable>

                      {expanded ? (
                        <View style={styles.articleBody}>
                          <Text style={styles.articleAnswer}>{article.answer}</Text>
                          {article.actionLabel && article.actionTarget ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={article.actionLabel}
                              onPress={() => navigateTarget(article.actionTarget!)}
                              style={({ pressed }) => [styles.inlineCta, pressed && styles.pressed]}
                            >
                              <Text style={styles.inlineCtaText}>{article.actionLabel}</Text>
                              <Icon name="arrow-right" size={14} color={semantic.color.accent} />
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </>
        ) : (
          <>
            {/* Live Account Diagnostic Banner */}
            <View style={styles.diagnosticCard} testID="support-diagnostic-card">
              <View style={styles.diagnosticTop}>
                <View style={styles.diagnosticIcon}>
                  <Icon name="headphones" size={20} color={semantic.color.accent} />
                </View>
                <View style={styles.diagnosticMeta}>
                  <Text style={styles.diagnosticTitle}>{t('Hỗ trợ tài khoản UniPass')}</Text>
                  <Text style={styles.diagnosticSub}>
                    {user?.name || t('Khách xem công khai')}
                  </Text>
                </View>
                <StatusIndicator variant="soft" tone={statusTone} label={statusLabel} />
              </View>
            </View>

            {/* Quick Self-Service Grid */}
            <View style={styles.groupBlock}>
              <Text style={styles.groupHeading}>{t('Lối tắt xử lý nhanh')}</Text>
              <View style={styles.shortcutGrid}>
                {(
                  [
                    {
                      testID: 'support-shortcut-transactions',
                      icon: 'shopping-bag',
                      title: t('Giao dịch & Tranh chấp'),
                      target: 'Transactions',
                    },
                    {
                      testID: 'support-shortcut-orders',
                      icon: 'shopping-cart',
                      title: t('Giữ chỗ & Lịch hẹn'),
                      target: 'Orders',
                    },
                    {
                      testID: 'support-shortcut-chat',
                      icon: 'message-circle',
                      title: t('Hộp thư Chat'),
                      target: 'Conversations',
                    },
                    {
                      testID: 'support-shortcut-settings',
                      icon: 'settings',
                      title: t('Bảo mật tài khoản'),
                      target: 'Settings',
                    },
                  ] as { testID: string; icon: AppIconName; title: string; target: HelpRouteTarget }[]
                ).map((item) => (
                  <Pressable
                    key={item.testID}
                    testID={item.testID}
                    accessibilityRole="button"
                    accessibilityLabel={item.title}
                    onPress={() => navigateTarget(item.target)}
                    style={({ pressed }) => [styles.shortcutTile, pressed && styles.rowPressed]}
                  >
                    <View style={styles.shortcutIcon}>
                      <Icon name={item.icon} size={18} color={semantic.color.accent} />
                    </View>
                    <Text style={styles.shortcutTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {/* Step-by-Step Troubleshooting Scenarios */}
            <View style={styles.groupBlock}>
              <Text style={styles.groupHeading}>{t('Hướng dẫn xử lý theo tình huống')}</Text>
              <View style={styles.accordionCard}>
                {SUPPORT_SCENARIOS.map((scenario, index) => {
                  const expanded = expandedScenarioId === scenario.id;
                  return (
                    <View key={scenario.id}>
                      {index > 0 ? <HairlineDivider insetLeft={16} /> : null}
                      <Pressable
                        testID={`support-scenario-${scenario.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={scenario.title}
                        accessibilityState={{ expanded }}
                        onPress={() =>
                          setExpandedScenarioId((prev) =>
                            prev === scenario.id ? null : scenario.id,
                          )
                        }
                        style={({ pressed }) => [
                          styles.scenarioHeader,
                          pressed && styles.rowPressed,
                        ]}
                      >
                        <View style={styles.rowIcon}>
                          <Icon name={scenario.icon} size={17} color={semantic.color.accent} />
                        </View>
                        <Text style={styles.scenarioTitle}>{scenario.title}</Text>
                        <Icon
                          name={expanded ? 'chevron-up' : 'chevron-down'}
                          size={18}
                          color={semantic.color.textSecondary}
                        />
                      </Pressable>

                      {expanded ? (
                        <View style={styles.articleBody}>
                          <View style={styles.stepsList}>
                            {scenario.steps.map((step, stepIndex) => (
                              <View key={step} style={styles.stepItem}>
                                <View style={styles.stepNumCircle}>
                                  <Text style={styles.stepNumText}>{stepIndex + 1}</Text>
                                </View>
                                <Text style={styles.stepText}>{systemText(step)}</Text>
                              </View>
                            ))}
                          </View>

                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={scenario.actionLabel}
                            onPress={() => navigateTarget(scenario.actionTarget)}
                            style={({ pressed }) => [styles.inlineCta, pressed && styles.pressed]}
                          >
                            <Text style={styles.inlineCtaText}>{scenario.actionLabel}</Text>
                            <Icon name="arrow-right" size={14} color={semantic.color.accent} />
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Official Moderation Channel Info */}
            <View style={styles.moderationCard}>
              <View style={styles.moderationHeader}>
                <Icon name="shield" size={17} color={semantic.color.success} />
                <Text style={styles.moderationTitle}>{t('Kênh tiếp nhận kiểm duyệt UniPass · ĐHQG-HCM')}</Text>
              </View>
              <Text style={styles.moderationText}>
                {t('Kiểm duyệt viên tiếp nhận và xử lý trực tiếp trên hệ thống đối với: duyệt hồ sơ thẻ sinh viên, xét duyệt tin đăng, xử lý tranh chấp bàn giao quá 24 giờ, khiếu nại đánh giá 1–3 sao và báo cáo vi phạm kèm bằng chứng.')}
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.color.bgCanvas,
  },
  heroHeader: {
    backgroundColor: semantic.color.accent,
    paddingHorizontal: semantic.spacing.pageX,
    paddingBottom: primitive.space[4],
    gap: primitive.space[3],
    overflow: 'hidden',
    position: 'relative',
  },
  heroOrbTop: {
    position: 'absolute',
    top: -40,
    right: -28,
    width: 140,
    height: 140,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.inversePillBg,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: primitive.space[2],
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
  heroTitle: {
    ...semantic.type.screenTitle,
    color: semantic.color.textInverse,
    flex: 1,
    textAlign: 'center',
  },
  heroSpacer: {
    width: 38,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: component.input.minHeight,
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.lg,
    paddingHorizontal: primitive.space[3],
    gap: primitive.space[2],
    ...primitive.elevation.thumb,
  },
  searchInput: {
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
  clearBtn: {
    width: 28,
    height: 28,
    borderRadius: primitive.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabWrap: {
    backgroundColor: semantic.color.bgSurface,
    paddingHorizontal: semantic.spacing.pageX,
    paddingVertical: primitive.space[2.5],
  },
  scrollContent: {
    paddingHorizontal: semantic.spacing.pageX,
    paddingTop: primitive.space[3],
    gap: primitive.space[4],
  },
  chipsRow: {
    gap: primitive.space[2],
    paddingVertical: primitive.space[0],
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  chipActive: {
    backgroundColor: semantic.color.accent,
    borderColor: semantic.color.accent,
  },
  chipText: {
    ...semantic.type.micro,
    fontWeight: primitive.fontWeight.medium,
    color: semantic.color.textPrimary,
  },
  chipTextActive: {
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
  },
  resultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: primitive.space[1],
  },
  resultMetaText: {
    ...semantic.type.micro,
    color: semantic.color.textSecondary,
  },
  resetLink: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.accent,
  },
  accordionCard: {
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    overflow: 'hidden',
    ...primitive.elevation.thumb,
  },
  articleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: primitive.space[4],
    paddingVertical: primitive.space[3],
    gap: primitive.space[3],
  },
  articleHeaderMain: {
    flex: 1,
    gap: primitive.space[1],
  },
  articleCategoryBadge: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.semibold,
  },
  articleQuestion: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.base,
    lineHeight: primitive.lineHeight.base,
  },
  articleBody: {
    paddingHorizontal: primitive.space[4],
    paddingBottom: primitive.space[4],
    gap: primitive.space[2.5],
  },
  articleAnswer: {
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
    lineHeight: 21,
  },
  inlineCta: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[1.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    borderWidth: 1,
    borderColor: semantic.color.accentBorder,
  },
  inlineCtaText: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.xs,
    color: semantic.color.accent,
  },
  diagnosticCard: {
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    padding: primitive.space[3],
    ...primitive.elevation.thumb,
  },
  diagnosticTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[3],
  },
  diagnosticIcon: {
    width: 42,
    height: 42,
    borderRadius: primitive.radius.lg,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  diagnosticMeta: {
    flex: 1,
    gap: 2,
  },
  diagnosticTitle: {
    ...semantic.type.cardTitle,
  },
  diagnosticSub: {
    ...semantic.type.caption,
    fontSize: primitive.fontSize.xs,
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
  shortcutGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: primitive.space[2.5],
  },
  shortcutTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    padding: primitive.space[3],
    gap: primitive.space[2],
    ...primitive.elevation.thumb,
  },
  shortcutIcon: {
    width: 36,
    height: 36,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutTitle: {
    ...semantic.type.label,
    lineHeight: 19,
  },
  scenarioHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: primitive.space[4],
    paddingVertical: primitive.space[3],
    gap: primitive.space[3],
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: primitive.radius.md,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scenarioTitle: {
    ...semantic.type.label,
    fontSize: primitive.fontSize.base,
    flex: 1,
  },
  stepsList: {
    gap: primitive.space[2],
    backgroundColor: semantic.color.bgSubtle,
    borderRadius: primitive.radius.lg,
    padding: primitive.space[3],
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: primitive.space[2],
  },
  stepNumCircle: {
    width: 20,
    height: 20,
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumText: {
    ...semantic.type.micro,
    color: semantic.color.accent,
    fontWeight: primitive.fontWeight.bold,
  },
  stepText: {
    ...semantic.type.caption,
    color: semantic.color.textPrimary,
    lineHeight: 19,
    flex: 1,
  },
  moderationCard: {
    backgroundColor: semantic.color.bgSurface,
    borderRadius: primitive.radius.xl,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    padding: primitive.space[4],
    gap: primitive.space[2],
  },
  moderationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[2],
  },
  moderationTitle: {
    ...semantic.type.label,
    flex: 1,
  },
  moderationText: {
    ...semantic.type.caption,
    lineHeight: 20,
  },
  rowPressed: {
    backgroundColor: semantic.color.bgSubtle,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
