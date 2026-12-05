import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '../ui/Icon';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import type { WelcomeChecklistDto, WelcomeStepKey } from '../../services/api/homeApi';

interface StepDefinition {
  key: WelcomeStepKey;
  stepNumber: number;
  title: string;
  subtitle: string;
}

const STEPS: readonly StepDefinition[] = [
  {
    key: 'health_profile',
    stepNumber: 1,
    title: 'Complete health profile',
    subtitle: 'Blood type, allergies & emergency contact',
  },
  {
    key: 'link_insurance',
    stepNumber: 2,
    title: 'Add PhilHealth or HMO',
    subtitle: 'Save your insurance details for visits',
  },
  {
    key: 'primary_clinic',
    stepNumber: 3,
    title: 'Choose a clinic',
    subtitle: 'Browse and connect with a clinic near you',
  },
];

function isStepComplete(key: WelcomeStepKey, checklist: WelcomeChecklistDto): boolean {
  switch (key) {
    case 'health_profile':
      return Boolean(checklist.hasHealthProfileData);
    case 'link_insurance':
      return Boolean(checklist.hasInsuranceLinked);
    case 'primary_clinic':
      return Boolean(checklist.hasPrimaryClinic);
  }
}

export interface WelcomeChecklistBannerProps {
  checklist: WelcomeChecklistDto;
  dismissed?: boolean;
  onStepPress: (stepKey: WelcomeStepKey) => void;
  onDismiss?: () => void;
}

function WelcomeChecklistBannerComponent({
  checklist,
  dismissed = false,
  onStepPress,
  onDismiss,
}: WelcomeChecklistBannerProps) {
  const { colors, typography, radii, spacing } = useClinicalEmpathyTheme();

  const completedCount = STEPS.filter((step) => isStepComplete(step.key, checklist)).length;
  if (dismissed || checklist.isHidden || completedCount >= STEPS.length) {
    return null;
  }

  const firstPendingIndex = STEPS.findIndex((step) => !isStepComplete(step.key, checklist));
  const activeStepNumber =
    firstPendingIndex >= 0 ? STEPS[firstPendingIndex].stepNumber : STEPS.length;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.surface,
          borderColor: colors.borderSubtle,
          borderRadius: radii.xl,
          padding: spacing.base,
          gap: spacing.xs,
        },
      ]}
    >
      <View style={[styles.headerRow, { gap: spacing.sm, marginBottom: spacing.xs }]}>
        <View style={[styles.headerLeft, { gap: spacing.sm }]}>
          <Text style={[typography.cardTitle, { color: colors.navyText }]}>Get Started</Text>
          <View
            style={[
              styles.stepBadge,
              {
                backgroundColor: colors.mintSoftBg,
                borderRadius: radii.full,
                paddingHorizontal: spacing.sm,
                paddingVertical: spacing.xxs,
              },
            ]}
          >
            <Text style={[typography.labelSm, { color: colors.primary }]}>
              {completedCount} of {STEPS.length} done
            </Text>
          </View>
        </View>

        {onDismiss ? (
          <Pressable
            onPress={onDismiss}
            accessibilityRole="button"
            accessibilityLabel="Dismiss getting started checklist"
            hitSlop={8}
            style={({ pressed }) => [
              styles.dismissBtn,
              { borderRadius: radii.full, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <AppIcon name="close" size={16} color={colors.mutedText} />
          </Pressable>
        ) : null}
      </View>

      <View>
        {STEPS.map((step, index) => {
          const isComplete = isStepComplete(step.key, checklist);
          const isCurrent = !isComplete && step.stepNumber === activeStepNumber;

          return (
            <View key={step.key}>
              {index > 0 ? (
                <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
              ) : null}
              <Pressable
                onPress={() => onStepPress(step.key)}
                accessibilityRole="button"
                accessibilityLabel={`${step.title}. ${step.subtitle}`}
                style={(state) => {
                  const hovered = Boolean((state as { hovered?: boolean }).hovered);
                  return [
                    styles.stepRow,
                    {
                      borderRadius: radii.md,
                      paddingHorizontal: spacing.xs,
                      paddingVertical: spacing.sm,
                      gap: spacing.md,
                      backgroundColor: hovered ? colors.surfaceLow : colors.surface,
                      opacity: state.pressed ? 0.8 : 1,
                    },
                  ];
                }}
              >
                <View
                  style={[
                    styles.numberCircle,
                    {
                      borderRadius: radii.full,
                      backgroundColor: isComplete ? colors.primary : colors.surface,
                      borderColor: isComplete || isCurrent ? colors.primary : colors.border,
                      borderWidth: isCurrent ? 1.5 : 1,
                    },
                  ]}
                >
                  {isComplete ? (
                    <AppIcon name="check" size={13} color={colors.onPrimary} />
                  ) : (
                    <Text
                      style={[
                        typography.labelSm,
                        { color: isCurrent ? colors.primary : colors.mutedText },
                      ]}
                    >
                      {step.stepNumber}
                    </Text>
                  )}
                </View>

                <View style={styles.stepCopy}>
                  <Text
                    numberOfLines={1}
                    style={[
                      typography.labelMd,
                      { color: isComplete ? colors.mutedText : colors.navyText },
                    ]}
                  >
                    {step.title}
                  </Text>
                  <Text numberOfLines={1} style={[typography.bodySm, { color: colors.mutedText }]}>
                    {step.subtitle}
                  </Text>
                </View>

                <AppIcon
                  name={isComplete ? 'checkCircle' : 'forward'}
                  size={16}
                  color={isComplete || isCurrent ? colors.primary : colors.subtleText}
                />
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  stepBadge: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 50,
  },
  numberCircle: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCopy: {
    flex: 1,
    minWidth: 0,
  },
});

export const WelcomeChecklistBanner = memo(WelcomeChecklistBannerComponent);
export default WelcomeChecklistBanner;
