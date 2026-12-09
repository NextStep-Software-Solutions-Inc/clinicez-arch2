import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useOptionalTour } from '@clinicez/guided-tour';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { Card, CardContent } from '../ui/Card';
import { theme } from '../../constants/theme';
import { PERMISSIONS } from '../../constants/permissions';
import { useAuth } from '../../context/AuthContext';
import { notify } from '../../utils/feedback';
import { useOptionalClinicTour } from './ClinicTourProvider';

export default function ClinicTourHelpModal() {
  const clinicTour = useOptionalClinicTour();
  const tour = useOptionalTour();
  const { user, can } = useAuth();

  if (!clinicTour || !tour) return null;

  const isAdmin = user?.role === 'Admin' || can(PERMISSIONS.settingsManage);
  const { isHelpMenuOpen, closeHelpMenu, isChecklistDismissed, restoreChecklist } = clinicTour;

  const handleStartTour = (tourId: string) => {
    closeHelpMenu();
    setTimeout(() => {
      tour.startTour(tourId, { force: true });
    }, 120);
  };

  const handleResetAll = async () => {
    await tour.resetAllTours();
    if (isAdmin) {
      restoreChecklist();
    }
    notify.success('Tour progress reset. You can replay any walkthrough anytime.');
  };

  return (
    <Modal
      visible={isHelpMenuOpen}
      onClose={closeHelpMenu}
      title="Quick Tours & Walkthroughs"
      subtitle="Role-tailored interactive guides for your Clinic EZ workstation"
      maxWidth={540}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Reset Tour Progress"
            variant="ghost"
            size="sm"
            icon="rotateCcw"
            onPress={() => void handleResetAll()}
          />
          <Button title="Close" variant="secondary" size="sm" onPress={closeHelpMenu} />
        </View>
      }
    >
      <View style={styles.list}>
        {tour.availableTours.map((item) => {
          const completed = tour.isTourCompleted(item.id);
          return (
            <Card key={item.id} style={styles.tourCard}>
              <CardContent style={styles.tourCardRow}>
                <View style={styles.tourInfo}>
                  <View style={styles.titleRow}>
                    <Icon
                      name={completed ? 'checkCircle' : 'helpCircle'}
                      size={theme.sizes.iconSm}
                      color={completed ? theme.colors.success : theme.colors.primary}
                    />
                    <ThemedText variant="bodyBold" style={styles.flex1} truncate>
                      {item.title}
                    </ThemedText>
                    <Badge
                      label={completed ? 'Completed' : `${item.estimatedSeconds ?? 30}s`}
                      variant={completed ? 'success' : 'primary'}
                      size="xs"
                    />
                  </View>
                  {item.subtitle ? (
                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                      {item.subtitle}
                    </ThemedText>
                  ) : null}
                </View>

                <Button
                  title={completed ? 'Replay' : 'Start'}
                  variant={completed ? 'secondary' : 'primary'}
                  size="sm"
                  icon="play"
                  onPress={() => handleStartTour(item.id)}
                />
              </CardContent>
            </Card>
          );
        })}

        {isAdmin && isChecklistDismissed ? (
          <Card style={styles.checklistRestoreCard}>
            <CardContent style={styles.tourCardRow}>
              <View style={styles.tourInfo}>
                <ThemedText variant="smallBold">Clinic Getting Started Checklist</ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Show the setup checklist card again on your Dashboard.
                </ThemedText>
              </View>
              <Button
                title="Show Checklist"
                variant="secondary"
                size="sm"
                onPress={() => {
                  restoreChecklist();
                  closeHelpMenu();
                  notify.info('Getting Started checklist restored on Dashboard.');
                }}
              />
            </CardContent>
          </Card>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: theme.spacing.md,
  },
  tourCard: {
    borderColor: theme.colors.border,
  },
  checklistRestoreCard: {
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.primarySubtle,
  },
  tourCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  tourInfo: {
    flex: 1,
    minWidth: 200,
    gap: theme.spacing.xs,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  flex1: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
});
