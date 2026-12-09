import React from 'react';
import { View, StyleSheet } from 'react-native';
import Modal from '../ui/Modal';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import { theme } from '../../constants/theme';
import { DuplicateMatch } from '../../services/clinicService';
import { splitMatchReasons } from './DebouncedDuplicateChecker';

export interface DuplicatePatientWarningModalProps {
  visible: boolean;
  matches: DuplicateMatch[];
  onUseExistingProfile?: (patientId: string) => void;
  onCreateNewProfileAnyway: () => void;
  onClose: () => void;
  isRegistering?: boolean;
  title?: string;
  subtitle?: string;
  proceedLabel?: string;
  testID?: string;
}

export default function DuplicatePatientWarningModal({
  visible,
  matches,
  onUseExistingProfile,
  onCreateNewProfileAnyway,
  onClose,
  isRegistering = false,
  title = 'Possible Duplicate Patient',
  subtitle = 'An existing patient closely matches these details. Verify whether this patient already has a record before saving.',
  proceedLabel = 'Create New Profile Anyway',
  testID = 'duplicate-patient-warning-modal',
}: DuplicatePatientWarningModalProps) {
  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      maxWidth={620}
      testID={testID}
      footer={
        <View style={styles.footer}>
          <Button
            title="Review / Edit Details"
            variant="ghost"
            size="md"
            onPress={onClose}
            disabled={isRegistering}
            testID="review-edit-details-btn"
          />
          <Button
            title={proceedLabel}
            variant="outline"
            size="md"
            onPress={onCreateNewProfileAnyway}
            loading={isRegistering}
            disabled={isRegistering}
            testID="create-new-profile-anyway-btn"
          />
        </View>
      }
    >
      <View style={styles.listContent}>
        {matches.map((item) => {
          const matchPercent =
            item.similarityScore != null
              ? Math.round(item.similarityScore * 100)
              : null;
          const reasons = splitMatchReasons(item.matchReason);

          return (
            <View
              key={item.patientId}
              style={styles.matchCard}
              testID={`duplicate-match-card-${item.patientId}`}
            >
              <View style={styles.matchCardHeader}>
                <View style={styles.nameRow}>
                  <ThemedText variant="bodyBold" color={theme.colors.text}>
                    {item.fullName}
                  </ThemedText>
                  <Badge
                    label={item.patientCode}
                    variant="neutral"
                    size="sm"
                  />
                  {matchPercent != null ? (
                    <Badge
                      label={`${matchPercent}% Match`}
                      variant="warning"
                      size="sm"
                    />
                  ) : null}
                  {item.activeQueueTicket ? (
                    <Badge
                      label={`In Queue: ${item.activeQueueTicket}`}
                      variant="info"
                      size="sm"
                      icon="ticket"
                      tooltip={
                        item.activeQueueStatus
                          ? `Active queue ticket ${item.activeQueueTicket} (${item.activeQueueStatus})`
                          : `Active queue ticket ${item.activeQueueTicket}`
                      }
                    />
                  ) : null}
                </View>
              </View>

              <View style={styles.demographicsRow}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  DOB: {item.dateOfBirth}
                  {item.contactNumber ? ` • Phone: ${item.contactNumber}` : ''}
                  {item.philHealthNumber ? ` • PIN: ${item.philHealthNumber}` : ''}
                </ThemedText>
              </View>

              <View style={styles.reasonRow}>
                {reasons.map((reason, idx) => (
                  <Badge
                    key={`${item.patientId}-reason-${idx}`}
                    label={reason}
                    variant="warning"
                    size="sm"
                    icon="alertCircle"
                  />
                ))}
              </View>

              {onUseExistingProfile ? (
                <View style={styles.matchCardActions}>
                  <Button
                    title="Use Existing Profile"
                    variant="primary"
                    size="sm"
                    icon="fileHeart"
                    onPress={() => onUseExistingProfile(item.patientId)}
                    testID={`use-existing-profile-${item.patientId}`}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  listContent: {
    gap: theme.spacing.md,
  },
  matchCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  matchCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  demographicsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reasonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  matchCardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: theme.spacing.xs,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
});
