import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useOptionalTour } from '@clinicez/guided-tour';
import { Badge, Button, Card, CardContent, Icon, ProgressBar, ThemedText } from '@ui';
import { PERMISSIONS } from '../../constants/permissions';
import { theme } from '../../constants/theme';
import { useAuth } from '../../context/AuthContext';
import { useClinic } from '../../context/ClinicContext';
import { useStaff } from '../../context/StaffContext';
import { useOptionalClinicTour } from './ClinicTourProvider';
import {
  evaluateClinicOnboardingChecklist,
  type ClinicChecklistStep,
} from './clinicTours';

function useOptionalNavigation(): any {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useNavigation<any>();
  } catch {
    return null;
  }
}

export default function ClinicOnboardingChecklistCard() {
  const { user, can } = useAuth();
  const { facilityName, letterhead, rooms } = useClinic();
  const { staff } = useStaff();
  const tour = useOptionalTour();
  const clinicTour = useOptionalClinicTour();
  const navigation = useOptionalNavigation();

  const isAdmin = user?.role === 'Admin' || can(PERMISSIONS.settingsManage);
  const welcomeTourCompleted = tour?.isTourCompleted('clinic-welcome') ?? false;

  const summary = useMemo(
    () =>
      evaluateClinicOnboardingChecklist({
        facilityName,
        hasAddress: Boolean(letterhead?.address?.trim()),
        roomsCount: rooms.length,
        staffCount: staff.length,
        welcomeTourCompleted,
      }),
    [facilityName, letterhead?.address, rooms.length, staff.length, welcomeTourCompleted],
  );

  if (!isAdmin || !clinicTour || clinicTour.isChecklistDismissed || summary.allComplete) {
    return null;
  }

  const handleStepAction = (step: ClinicChecklistStep) => {
    switch (step.id) {
      case 'readiness':
        navigation?.navigate?.('Settings', { tab: 'readiness' });
        break;
      case 'rooms':
        navigation?.navigate?.('Settings', { tab: 'clinical' });
        break;
      case 'staff':
        navigation?.navigate?.('Settings', { tab: 'staff' });
        break;
      case 'quick-tour':
        tour?.startTour('clinic-welcome', { force: true });
        break;
    }
  };

  return (
    <Card style={styles.card}>
      <CardContent style={styles.cardContent}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitleGroup}>
            <ThemedText variant="h3">Getting Started</ThemedText>
            <Badge
              label={`${summary.completedCount} of ${summary.totalCount} done`}
              variant="primary"
              size="xs"
            />
          </View>
          <Button
            icon="close"
            iconOnly
            size="xs"
            variant="ghost"
            accessibilityLabel="Dismiss getting started checklist"
            tooltip="Dismiss checklist (restore anytime from ? Help)"
            onPress={clinicTour.dismissChecklist}
          />
        </View>

        <ProgressBar
          progress={summary.progressPercent}
          variant="linear"
          color={theme.colors.primary}
        />

        <View style={styles.stepsList}>
          {summary.steps.map((step) => (
            <View
              key={step.id}
              style={styles.stepRow}
            >
              <View
                style={[
                  styles.stepIndicator,
                  step.done ? styles.stepIndicatorDone : styles.stepIndicatorPending,
                ]}
              >
                {step.done ? (
                  <Icon name="check" size={theme.sizes.iconSm - 2} color={theme.colors.onPrimary} />
                ) : (
                  <ThemedText variant="captionBold" color={theme.colors.primary}>
                    {step.stepNumber}
                  </ThemedText>
                )}
              </View>

              <View style={styles.stepCopy}>
                <ThemedText
                  variant="smallBold"
                  color={step.done ? theme.colors.textMuted : theme.colors.text}
                >
                  {step.title}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {step.subtitle}
                </ThemedText>
              </View>

              <Button
                title={step.actionLabel}
                variant={step.done ? 'ghost' : 'secondary'}
                size="xs"
                onPress={() => handleStepAction(step)}
              />
            </View>
          ))}
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    borderColor: theme.colors.primaryBorder,
  },
  cardContent: {
    gap: theme.spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  stepsList: {
    gap: theme.spacing.xs,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  stepIndicator: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIndicatorDone: {
    backgroundColor: theme.colors.success,
  },
  stepIndicatorPending: {
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
  },
  stepCopy: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
});
