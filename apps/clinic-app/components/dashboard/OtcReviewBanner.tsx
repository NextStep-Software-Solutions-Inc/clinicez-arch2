import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Badge, Button, Card, CardContent, Icon, ThemedText } from '@ui';
import { theme } from '@constants/theme';

export interface OtcReviewBannerProps {
  pendingCount: number;
  flaggedCount: number;
  canReview: boolean;
  onOpenReviewModal: () => void;
  testID?: string;
}

export default function OtcReviewBanner({
  pendingCount,
  flaggedCount,
  canReview,
  onOpenReviewModal,
  testID = 'otc-review-banner',
}: OtcReviewBannerProps) {
  if (pendingCount <= 0 && flaggedCount <= 0) {
    return null;
  }

  return (
    <Card style={styles.card} testID={testID}>
      <CardContent style={styles.content}>
        <View style={styles.leadingGroup}>
          <View style={styles.iconPill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon name="pill" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          </View>

          <View style={styles.copyStack}>
            <View style={styles.headingRow}>
              <ThemedText variant="bodyBold" color={theme.colors.text} style={styles.headingText}>
                Nurse OTC &amp; Supply Dispensing
              </ThemedText>
              {pendingCount > 0 ? (
                <Badge
                  label={`${pendingCount} awaiting review`}
                  variant="warning"
                  size="sm"
                />
              ) : null}
              {flaggedCount > 0 ? (
                <Badge
                  label={`${flaggedCount} follow-up flagged`}
                  variant="emergency"
                  size="sm"
                />
              ) : null}
            </View>

            <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.subtitle}>
              Routine OTC medicines and supplies logged during nurse vitals checks.
            </ThemedText>
          </View>
        </View>

        <View style={styles.actionWrap}>
          <Button
            title={canReview ? 'Review Dispensed OTC' : 'View Pending OTC'}
            variant="secondary"
            size="sm"
            icon={canReview ? 'clipboardCheck' : 'eye'}
            onPress={onOpenReviewModal}
            testID="otc-review-banner-cta"
          />
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.surface,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  leadingGroup: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  iconPill: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  copyStack: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  headingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  headingText: {
    flexShrink: 1,
  },
  subtitle: {
    flexShrink: 1,
  },
  actionWrap: {
    flexShrink: 0,
    maxWidth: '100%',
  },
});
