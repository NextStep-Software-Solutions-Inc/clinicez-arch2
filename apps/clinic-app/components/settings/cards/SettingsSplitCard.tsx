import React from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Badge, { type BadgeVariant } from '../../ui/Badge';
import Icon, { type IconName } from '../../ui/Icon';
import { Card, CardContent } from '../../ui/Card';
import ErrorState from '../../ui/ErrorState';
import { SkeletonList } from '../../ui/Skeleton';
import { theme } from '../../../constants/theme';

export interface SettingsSplitCardProps {
  icon: IconName;
  title: string;
  subtitle: string;
  badgeLabel?: string;
  badgeVariant?: BadgeVariant;
  showSkeletons?: boolean;
  skeletonRows?: number;
  errorTitle?: string;
  errorMessage?: string | null;
  onRetryError?: () => void;
  footer?: React.ReactNode;
  testID?: string;
  children: React.ReactNode;
}

/**
 * Lightweight Split Context + Form Grid Settings card archetype.
 * - Matches canonical `CardHeader` icon pill (`32x32`, `primarySubtle`, `iconSm`, top-aligned beside `h3` title).
 * - Desktop (>= 1024px): clean editorial 2-column split (left summary + right form).
 * - Tablet & Mobile (< 1024px): stacks header cleanly above full-width form controls.
 */
export default function SettingsSplitCard({
  icon,
  title,
  subtitle,
  badgeLabel,
  badgeVariant = 'neutral',
  showSkeletons = false,
  skeletonRows = 2,
  errorTitle = 'Could not load clinic settings',
  errorMessage = null,
  onRetryError,
  footer,
  testID,
  children,
}: SettingsSplitCardProps) {
  const { width } = useWindowDimensions();
  const isStacked = width < 1024;

  return (
    <Card style={styles.card} testID={testID}>
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={skeletonRows} />
        ) : errorMessage ? (
          <ErrorState
            compact
            title={errorTitle}
            message={errorMessage}
            onRetry={onRetryError}
          />
        ) : (
          <View style={[styles.splitRow, isStacked && styles.splitRowStacked]}>
            {/* Context Summary Column / Stacked Header */}
            <View style={[styles.contextCol, isStacked && styles.contextColStacked]}>
              <View style={styles.contextRow}>
                <View style={styles.iconPill}>
                  <Icon name={icon} size={theme.sizes.iconSm} color={theme.colors.primary} />
                </View>
                <View style={styles.contextTextCol}>
                  <View style={styles.titleBadgeRow}>
                    <ThemedText variant="h3" color={theme.colors.text} style={styles.titleText}>
                      {title}
                    </ThemedText>
                    {badgeLabel ? (
                      <Badge label={badgeLabel} variant={badgeVariant} size="sm" />
                    ) : null}
                  </View>
                  <ThemedText
                    variant="caption"
                    color={theme.colors.textMuted}
                    style={styles.subtitle}
                  >
                    {subtitle}
                  </ThemedText>
                </View>
              </View>
            </View>

            {/* Form Controls Column */}
            <View style={[styles.formCol, isStacked && styles.formColStacked]}>
              <View style={styles.formBody}>{children}</View>
              {footer ? <View style={styles.footerRow}>{footer}</View> : null}
            </View>
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    minWidth: 0,
    alignSelf: 'stretch',
    borderColor: theme.colors.borderLight,
  },
  splitRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    gap: theme.spacing.xl,
    alignItems: 'flex-start',
  },
  splitRowStacked: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  contextCol: {
    width: 268,
    flexShrink: 0,
  },
  contextColStacked: {
    width: '100%',
    paddingBottom: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm + 2,
  },
  iconPill: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  contextTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs + 2,
  },
  titleText: {
    flexShrink: 1,
  },
  subtitle: {
    lineHeight: 18,
  },
  formCol: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.md,
  },
  formColStacked: {
    width: '100%',
    flex: 0,
  },
  formBody: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.md,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
});
