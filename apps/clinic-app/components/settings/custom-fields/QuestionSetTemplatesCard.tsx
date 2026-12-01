import React from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CollapsibleSection,
  Icon,
  RotatingChevron,
  ThemedText,
} from '../../ui';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';
import {
  resolveBackendTemplateKey,
  type CustomFieldTemplateDto,
} from '../../../services/clinicService';

export interface TemplateBundlePreset {
  key: string;
  title: string;
  subtitle: string;
  badge: string;
  icon: 'graduation' | 'briefcase' | 'patients' | 'emergency';
}

export const TEMPLATE_BUNDLES: TemplateBundlePreset[] = [
  {
    key: 'intake',
    title: 'Emergency Contacts & Secondary Address',
    subtitle: '13 Questions · Secondary address plus primary and secondary emergency contacts',
    badge: '13 Questions',
    icon: 'emergency',
  },
  {
    key: 'university',
    title: 'University / School Clinic',
    subtitle: '8 Questions · Student or employee ID, college, and degree program choices',
    badge: '8 Questions',
    icon: 'graduation',
  },
  {
    key: 'workplace',
    title: 'Workplace / Corporate Health',
    subtitle: '4 Questions · Employment type, department, employee ID, and HMO provider',
    badge: '4 Questions',
    icon: 'briefcase',
  },
  {
    key: 'demographics',
    title: 'Additional Patient Details',
    subtitle: '3 Questions · Religion, mother’s maiden name, and spouse name when married',
    badge: '3 Questions',
    icon: 'patients',
  },
];

export interface QuestionSetTemplatesCardProps {
  expanded: boolean;
  onToggleExpanded: () => void;
  installingBundle: string | null;
  onInstallBundle: (templateKey: string) => void | Promise<unknown>;
  onPreviewBundle?: (bundle: TemplateBundlePreset) => void;
  templatesByKey?: Record<string, CustomFieldTemplateDto>;
}

export default function QuestionSetTemplatesCard({
  expanded,
  onToggleExpanded,
  installingBundle,
  onInstallBundle,
  onPreviewBundle,
  templatesByKey,
}: QuestionSetTemplatesCardProps) {
  return (
    <Card testID="question-set-templates-card" style={styles.collapsibleCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? 'Hide ready-made question sets' : 'Browse ready-made question sets'}
        accessibilityState={{ expanded }}
        onPress={onToggleExpanded}
        style={({ hovered }: any) => [
          styles.headerTrigger,
          hovered && styles.headerTriggerHover,
        ]}
      >
        <View style={styles.headerLeft}>
          <View style={styles.headerIconPill}>
            <Icon name="bookOpen" size={theme.sizes.iconSm} color={theme.colors.primary} />
          </View>
          <View style={styles.headerTextCol}>
            <ThemedText variant="h3">Ready-Made Question Sets</ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Add common registration questions for schools, workplaces, or general clinics in one click
            </ThemedText>
          </View>
        </View>
        <View style={styles.headerRight}>
          <ThemedText variant="smallBold" color={theme.colors.primary}>
            {expanded ? 'Hide' : 'Browse'}
          </ThemedText>
          <RotatingChevron rotated={expanded} color={theme.colors.primary} />
        </View>
      </Pressable>

      <CollapsibleSection expanded={expanded}>
        <CardContent style={styles.contentBorder}>
          <View style={styles.templatesGrid}>
            {TEMPLATE_BUNDLES.map((bundle) => {
              const isInstalling = installingBundle === bundle.key;
              const isAnyInstalling = installingBundle !== null;
              const backendKey = resolveBackendTemplateKey(bundle.key).toLowerCase();
              const resolvedTemplate = templatesByKey?.[backendKey];
              const dynamicCount = resolvedTemplate
                ? resolvedTemplate.fieldCount ?? resolvedTemplate.fields.length
                : null;
              const badgeLabel =
                dynamicCount !== null
                  ? `${dynamicCount} ${dynamicCount === 1 ? 'Question' : 'Questions'}`
                  : bundle.badge;
              const subtitleText =
                dynamicCount !== null
                  ? bundle.subtitle.replace(/^\d+\s+Questions?\s*·\s*/i, `${badgeLabel} · `)
                  : bundle.subtitle;

              return (
                <View key={bundle.key} style={styles.templateCard}>
                  <View style={styles.templateHeaderRow}>
                    <View style={styles.rowAlign}>
                      <Icon name={bundle.icon} size={theme.sizes.iconSm} color={theme.colors.primary} />
                      <ThemedText variant="bodyBold">{bundle.title}</ThemedText>
                    </View>
                    <Badge label={badgeLabel} variant="purple" size="sm" />
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {subtitleText}
                  </ThemedText>
                  <View style={styles.templateActionsRow}>
                    <Button
                      title="Preview"
                      variant="outline"
                      size="sm"
                      icon="eye"
                      accessibilityLabel={`Preview ${bundle.title}`}
                      testID={`preview-question-set-${bundle.key}`}
                      style={styles.cardActionBtn}
                      onPress={() => onPreviewBundle?.(bundle)}
                    />
                    <Button
                      title={isInstalling ? 'Adding...' : 'Add Question Set'}
                      variant="primary"
                      size="sm"
                      icon="plus"
                      loading={isInstalling}
                      disabled={isAnyInstalling}
                      testID={`install-question-set-${bundle.key}`}
                      style={styles.cardActionBtn}
                      onPress={() => {
                        void onInstallBundle(bundle.key);
                      }}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        </CardContent>
      </CollapsibleSection>
    </Card>
  );
}

const styles = StyleSheet.create({
  collapsibleCard: {
    padding: 0,
    gap: 0,
    overflow: 'hidden',
  },
  headerTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    minHeight: theme.sizes.touchTarget,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
    ...(webTransition(['background-color']) as any),
  },
  headerTriggerHover: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm + 2,
  },
  headerIconPill: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  contentBorder: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    padding: theme.spacing.lg,
  },
  templatesGrid: {
    gap: theme.spacing.md,
  },
  templateCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
    gap: theme.spacing.sm,
  },
  templateHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  rowAlign: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  templateActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  cardActionBtn: {
    flex: 1,
    minWidth: 140,
  },
});
