import React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { Badge, Card, Icon, ProgressBar, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';

export interface ReadinessHeroCardProps {
  isFacilityReady: boolean;
  passedMandatory: number;
  totalMandatory: number;
  readinessPercent: number;
}

export default function ReadinessHeroCard({
  isFacilityReady,
  passedMandatory,
  totalMandatory,
  readinessPercent,
}: ReadinessHeroCardProps) {
  const heroStateStyle: ViewStyle = isFacilityReady
    ? {
        backgroundColor: theme.colors.primarySubtle,
        borderColor: theme.colors.primaryBorder,
        ...theme.shadows.brandSubtle,
      }
    : {
        backgroundColor: theme.colors.surfaceSubtle,
        borderColor: theme.colors.warningBorder,
        ...theme.shadows.sm,
      };

  return (
    <Card
      testID="facility-readiness-hero-card"
      style={[styles.heroCard, heroStateStyle]}
    >
      <View style={styles.heroContent}>
        <View style={styles.heroIconBadge}>
          <Icon
            name={isFacilityReady ? 'checkCircle' : 'alertCircle'}
            size={theme.sizes.iconLg}
            color={isFacilityReady ? theme.colors.primary : theme.colors.warningText}
          />
        </View>
        <View style={styles.heroText}>
          <View style={styles.heroHeaderRow}>
            {isFacilityReady ? (
              <ThemedText variant="title" color={theme.colors.primaryDark}>
                Facility Ready for Operations
              </ThemedText>
            ) : (
              <ThemedText variant="title">Facility Setup Required</ThemedText>
            )}
            {isFacilityReady ? (
              <Badge
                label="Ready to Open"
                variant="primary"
                size="md"
                icon="checkCircle"
              />
            ) : (
              <Badge
                label={`${passedMandatory}/${totalMandatory} Required`}
                variant="warning"
                size="md"
                icon="alertCircle"
              />
            )}
          </View>
          <ThemedText
            variant="body"
            color={theme.colors.textSecondary}
            style={styles.heroSubtext}
          >
            {isFacilityReady
              ? 'All mandatory clinical, staffing, and legal prerequisites are met. The clinic workstation is fully operational.'
              : 'Resolve the incomplete mandatory checks below before opening clinic doors and submitting for directory verification.'}
          </ThemedText>

          <View style={styles.progressBarWrapper}>
            <View style={styles.progressBarFlex}>
              <ProgressBar
                progress={readinessPercent}
                color={theme.colors.primary}
                trackColor={theme.colors.border}
                height={theme.spacing.sm}
                testID="facility-readiness-progress-fill"
              />
            </View>
            <ThemedText variant="captionBold" color={theme.colors.textMuted}>
              {readinessPercent}% Overall Readiness
            </ThemedText>
          </View>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    padding: theme.spacing.lg,
    borderRadius: theme.radii.lg,
  },
  heroContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.lg,
  },
  heroIconBadge: {
    paddingTop: theme.spacing.xs,
  },
  heroText: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  heroSubtext: {
    marginTop: theme.spacing.xs,
  },
  progressBarWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    marginTop: theme.spacing.md,
  },
  progressBarFlex: {
    flex: 1,
  },
});
