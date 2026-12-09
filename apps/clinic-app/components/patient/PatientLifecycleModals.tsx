import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, Modal, ThemedText } from '@ui';
import { theme } from '@constants/theme';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import { notify } from '../../utils/feedback';
import {
  clinicService,
  isPatientCloudAccountLinked,
  type ClinicPatient,
  type DuplicateActiveQueueHandling,
} from '../../services/clinicService';
import { parsePotentialDuplicateMatches } from './patientLinkReviewHelpers';

const ARCHIVE_REASON_PRESETS = [
  'Duplicate chart (empty)',
  'Patient transferred / inactive',
  'Entered in error',
];

export const UNLINK_CLOUD_ACCOUNT_REASON_PRESETS = [
  'Duplicate chart linked to wrong patient account',
  'Linked chart created in error',
  'Patient requested account disconnect',
];

export interface ArchivePatientModalProps {
  visible: boolean;
  patient: ClinicPatient | null;
  onClose: () => void;
  onArchived: (updated: ClinicPatient) => void;
  onRequestUnlink?: (patient: ClinicPatient) => void;
}

export function ArchivePatientModal({
  visible,
  patient,
  onClose,
  onArchived,
  onRequestUnlink,
}: ArchivePatientModalProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isCloudLinked = isPatientCloudAccountLinked(patient);

  useEffect(() => {
    if (visible) {
      setReason('');
      setSubmitting(false);
    }
  }, [visible, patient?.id]);

  const handleConfirm = async () => {
    if (!patient || submitting) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      notify.error('Please enter a reason for archiving this chart.');
      return;
    }
    setSubmitting(true);
    const [updated, err] = await clinicService.archivePatient(patient.id, trimmed);
    setSubmitting(false);
    if (err || !updated) {
      notify.error(err?.message || 'Unable to archive patient chart.');
      return;
    }
    notify.success(`Archived chart ${patient.patientCode}.`);
    onArchived(updated);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      onClose={submitting ? undefined : onClose}
      title="Archive Patient Chart"
      subtitle={
        patient
          ? `${patient.fullName} (${patient.patientCode}) — Archived charts remain read-only for audit compliance.`
          : ''
      }
      maxWidth={540}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="ghost"
            size="md"
            disabled={submitting}
            onPress={onClose}
          />
          <Button
            title="Archive Chart"
            variant="danger"
            size="md"
            icon="archive"
            loading={submitting}
            disabled={submitting || !reason.trim() || isCloudLinked}
            onPress={() => void handleConfirm()}
          />
        </View>
      }
    >
      <View style={styles.stackGap}>
        {isCloudLinked && patient ? (
          <View style={styles.dangerNote}>
            <Icon name="unlink" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
            <View style={styles.flexText}>
              <ThemedText variant="captionBold" color={theme.colors.emergencyText}>
                Linked to ClinicEZ patient account{patient.clinicEzId ? ` (${patient.clinicEzId})` : ''}
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Unlink the patient account first before archiving this chart. All clinical records remain intact after unlinking.
              </ThemedText>
              {onRequestUnlink ? (
                <View style={styles.inlineActionWrap}>
                  <Button
                    title="Unlink Patient Account First"
                    variant="dangerOutline"
                    size="sm"
                    icon="unlink"
                    onPress={() => {
                      onClose();
                      onRequestUnlink(patient);
                    }}
                  />
                </View>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.infoNote}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.warningText} />
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flexText}>
              Archiving blocks active queue tickets, unsigned consultations, open/unpaid invoices, and actively linked ClinicEZ patient accounts.
            </ThemedText>
          </View>
        )}

        <View style={styles.presetRow}>
          {ARCHIVE_REASON_PRESETS.map((preset) => (
            <Pressable
              key={preset}
              onPress={() => setReason(preset)}
              style={[
                styles.presetChip,
                reason === preset && styles.presetChipActive,
              ]}
            >
              <ThemedText
                variant="caption"
                color={reason === preset ? theme.colors.primary : theme.colors.textSecondary}
              >
                {preset}
              </ThemedText>
            </Pressable>
          ))}
        </View>

        <Input
          label="Archive Reason"
          required
          value={reason}
          onChangeText={setReason}
          placeholder="Specify why this chart is being archived"
        />
      </View>
    </Modal>
  );
}

export interface MergeDuplicatePatientsModalProps {
  visible: boolean;
  survivor: ClinicPatient | null;
  activePatients: ClinicPatient[];
  onClose: () => void;
  onMerged: () => void;
}

export function MergeDuplicatePatientsModal({
  visible,
  survivor,
  activePatients,
  onClose,
  onMerged,
}: MergeDuplicatePatientsModalProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (visible) {
      setSearchTerm('');
      setSelectedSourceIds([]);
      setNotes('');
      setSubmitting(false);
    }
  }, [visible, survivor?.id]);

  const candidates = useMemo(() => {
    if (!survivor) return [];
    const term = searchTerm.trim().toLowerCase();
    return activePatients
      .filter((p) => p.id !== survivor.id && !p.isArchived)
      .filter((p) => {
        if (!term) return true;
        return (
          (p.fullName || '').toLowerCase().includes(term) ||
          (p.patientCode || '').toLowerCase().includes(term) ||
          (p.contactNumber || '').toLowerCase().includes(term) ||
          (p.philHealthNumber || '').toLowerCase().includes(term)
        );
      })
      .slice(0, 25);
  }, [survivor, activePatients, searchTerm]);

  const hasConflictingCloudAccounts = useMemo(() => {
    if (!survivor || selectedSourceIds.length === 0) return false;
    const distinctCloudIds = new Set<string>();
    const addCloudId = (p?: ClinicPatient | null) => {
      const id = p?.syncPatientId?.trim();
      if (id && id !== '00000000-0000-0000-0000-000000000000') {
        distinctCloudIds.add(id.toLowerCase());
      }
    };
    addCloudId(survivor);
    for (const id of selectedSourceIds) {
      const src = activePatients.find((p) => p.id === id);
      addCloudId(src);
    }
    return distinctCloudIds.size > 1;
  }, [survivor, selectedSourceIds, activePatients]);

  const toggleSource = (id: string) => {
    setSelectedSourceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleConfirm = async () => {
    if (!survivor || selectedSourceIds.length === 0 || submitting) return;
    setSubmitting(true);
    const [result, err] = await clinicService.mergePatients(
      survivor.id,
      selectedSourceIds,
      notes.trim() || undefined
    );
    setSubmitting(false);
    if (err || !result) {
      notify.error(err?.message || 'Unable to merge duplicate patient charts.');
      return;
    }
    notify.success(
      `Merged ${result.mergedSourcePatientIds.length} duplicate chart(s) into ${result.survivorPatientCode} (${result.repointedRecordCount} records moved).`
    );
    onMerged();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      onClose={submitting ? undefined : onClose}
      title="Merge Duplicate Charts into Survivor"
      subtitle={
        survivor
          ? `Surviving chart: ${survivor.fullName} (${survivor.patientCode})`
          : ''
      }
      maxWidth={640}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="ghost"
            size="md"
            disabled={submitting}
            onPress={onClose}
          />
          <Button
            title={`Merge ${selectedSourceIds.length || ''} Selected into ${survivor?.patientCode ?? 'Survivor'}`}
            variant="danger"
            size="md"
            loading={submitting}
            disabled={submitting || selectedSourceIds.length === 0 || hasConflictingCloudAccounts}
            onPress={() => void handleConfirm()}
          />
        </View>
      }
    >
      <View style={styles.stackGap}>
        <View style={styles.infoNote}>
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flexText}>
            All clinical encounters, queue history, vitals, attachments, and invoices from selected source chart(s) will transfer onto {survivor?.patientCode}, and source chart(s) will be permanently tombstoned as DuplicateMerged.
          </ThemedText>
        </View>

        {hasConflictingCloudAccounts ? (
          <View style={styles.dangerNote}>
            <Icon name="unlink" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
            <ThemedText variant="caption" color={theme.colors.emergencyText} style={styles.flexText}>
              Selected charts are linked to different ClinicEZ patient accounts. Unlink the patient account from one of the charts first, then retry the merge.
            </ThemedText>
          </View>
        ) : null}

        <Input
          label="Search duplicate chart to merge"
          value={searchTerm}
          onChangeText={setSearchTerm}
          placeholder="Search by name, patient code, phone, or PhilHealth PIN"
        />

        <ScrollView style={styles.candidateScroll}>
          <View style={styles.stackSm}>
            {candidates.length === 0 ? (
              <ThemedText variant="small" color={theme.colors.textMuted}>
                No matching active charts found in current directory view.
              </ThemedText>
            ) : (
              candidates.map((cand) => {
                const isChecked = selectedSourceIds.includes(cand.id);
                return (
                  <Pressable
                    key={cand.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isChecked }}
                    onPress={() => toggleSource(cand.id)}
                    style={[
                      styles.selectRow,
                      isChecked && styles.selectRowActive,
                    ]}
                  >
                    <Icon
                      name={isChecked ? 'checkCircle' : 'dot'}
                      size={theme.sizes.iconSm}
                      color={isChecked ? theme.colors.primary : theme.colors.textMuted}
                    />
                    <View style={styles.flexText}>
                      <View style={styles.matchHeader}>
                        <ThemedText variant="smallBold" color={theme.colors.text}>
                          {cand.fullName} ({cand.patientCode})
                        </ThemedText>
                        {isPatientCloudAccountLinked(cand) ? (
                          <Badge
                            label={cand.clinicEzId || 'Cloud Linked'}
                            variant="primary"
                            size="sm"
                            icon="link"
                          />
                        ) : null}
                      </View>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        DOB: {cand.dateOfBirth || 'N/A'} · Phone: {cand.contactNumber || 'N/A'}
                      </ThemedText>
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
        </ScrollView>

        <Input
          label="Merge Notes (Optional)"
          value={notes}
          onChangeText={setNotes}
          placeholder="e.g. Verified patient ID — duplicate walk-in profile"
        />
      </View>
    </Modal>
  );
}

export interface VerifyPendingPatientModalProps {
  visible: boolean;
  patient: ClinicPatient | null;
  onClose: () => void;
  onResolved: (updated: ClinicPatient) => void;
}

interface AttachQueueConflictState {
  existingId: string;
  code: string;
  queueNumber: string;
  status: string;
  message: string;
}

function parseAttachQueueConflict(
  err: any,
  existingId: string,
  code: string,
): AttachQueueConflictState | null {
  if (!err) return null;
  const msg = typeof err.message === 'string' ? err.message : '';
  const isQueueConflict =
    err.errorCode === 'active_queue_ticket_exists' ||
    (err.status === 409 && /already checked in as/i.test(msg));
  if (!isQueueConflict) return null;

  const match = msg.match(/is already checked in as\s+([^\s(]+)\s*\(([^)]+)\)/i);
  const queueNumber =
    err?.data?.queueNumber ||
    (match ? match[1] : null) ||
    'Active Ticket';
  const status =
    err?.data?.status ||
    (match ? match[2] : null) ||
    'Active';

  return {
    existingId,
    code,
    queueNumber,
    status,
    message: msg || `Chart ${code} already has an active ticket (${queueNumber} · ${status}) today.`,
  };
}

export function VerifyPendingPatientModal({
  visible,
  patient,
  onClose,
  onResolved,
}: VerifyPendingPatientModalProps) {
  const [declining, setDeclining] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [queueConflict, setQueueConflict] = useState<AttachQueueConflictState | null>(null);
  const { isBusy, runAction, busyMap } = useIsolatedActionState();
  const inFlightRef = useRef(false);

  const isApproving = isBusy('approveNew');
  const isDecliningSubmit = isBusy('confirmDecline');
  const isAnyBusy = Object.values(busyMap).some(Boolean);

  useEffect(() => {
    if (visible) {
      setDeclining(false);
      setDeclineReason('');
      setQueueConflict(null);
      inFlightRef.current = false;
    }
  }, [visible, patient?.id]);

  const matches = useMemo(
    () => parsePotentialDuplicateMatches(patient?.customFields),
    [patient?.customFields]
  );

  const handleVerifyNew = async () => {
    if (!patient || inFlightRef.current || isAnyBusy) return;
    inFlightRef.current = true;
    try {
      await runAction('approveNew', async () => {
        const [updated, err] = await clinicService.verifyPatient(patient.id, true);
        if (err || !updated) {
          notify.error(err?.message || 'Unable to verify patient chart.');
          return;
        }
        notify.success(`${updated.fullName} verified as an active chart.`);
        onResolved(updated);
        onClose();
      });
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleAttachToExisting = async (
    existingId: string,
    code: string,
    duplicateQueueHandling?: DuplicateActiveQueueHandling,
  ) => {
    if (!patient || inFlightRef.current || isAnyBusy) return;
    inFlightRef.current = true;
    const actionKey =
      duplicateQueueHandling === 'ConsolidateKeepExisting'
        ? `consolidate:${existingId}`
        : duplicateQueueHandling === 'AllowBoth'
          ? `allowBoth:${existingId}`
          : `attach:${existingId}`;

    try {
      await runAction(actionKey, async () => {
        const [updated, err] = duplicateQueueHandling
          ? await clinicService.verifyPatient(patient.id, true, undefined, existingId, duplicateQueueHandling)
          : await clinicService.verifyPatient(patient.id, true, undefined, existingId);
        if (err || !updated) {
          const parsedConflict = !duplicateQueueHandling
            ? parseAttachQueueConflict(err, existingId, code)
            : null;
          if (parsedConflict) {
            setQueueConflict(parsedConflict);
            return;
          }
          notify.error(err?.message || 'Unable to attach registration to existing chart.');
          return;
        }
        setQueueConflict(null);
        notify.success(`Attached pending visit and linked records onto existing chart ${code}.`);
        onResolved(updated);
        onClose();
      });
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleConfirmDecline = async () => {
    if (!patient || inFlightRef.current || isAnyBusy) return;
    const trimmed = declineReason.trim();
    if (!trimmed) {
      notify.error('Please provide a reason for declining verification.');
      return;
    }
    inFlightRef.current = true;
    try {
      await runAction('confirmDecline', async () => {
        const [updated, err] = await clinicService.verifyPatient(patient.id, false, trimmed);
        if (err || !updated) {
          notify.error(err?.message || 'Unable to decline patient verification.');
          return;
        }
        notify.success(`Verification declined for ${patient.fullName}.`);
        onResolved(updated);
        onClose();
      });
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <Modal
      visible={visible}
      onClose={isAnyBusy ? undefined : onClose}
      backdropDismissible={!isAnyBusy}
      title="Review Pending Patient Verification"
      subtitle={
        patient
          ? `${patient.fullName} (${patient.patientCode}) — Self-registered via reception QR/join intake`
          : ''
      }
      maxWidth={640}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="ghost"
            size="md"
            disabled={isAnyBusy}
            onPress={onClose}
            testID="verify-pending-cancel-btn"
          />
          {!declining ? (
            <>
              <Button
                title="Decline"
                variant="dangerOutline"
                size="md"
                disabled={isAnyBusy}
                onPress={() => setDeclining(true)}
                testID="verify-pending-decline-btn"
              />
              <Button
                title="Approve as New Chart"
                variant="primary"
                size="md"
                icon="patientVerified"
                loading={isApproving}
                disabled={isAnyBusy}
                onPress={() => void handleVerifyNew()}
                testID="verify-pending-approve-new-btn"
              />
            </>
          ) : (
            <Button
              title="Confirm Decline"
              variant="danger"
              size="md"
              loading={isDecliningSubmit}
              disabled={isAnyBusy || !declineReason.trim()}
              onPress={() => void handleConfirmDecline()}
              testID="verify-pending-confirm-decline-btn"
            />
          )}
        </View>
      }
    >
      <View style={styles.stackGap}>
        {matches.length > 0 ? (
          <View style={styles.stackSm}>
            <View style={styles.infoNote}>
              <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.warningText} />
              <ThemedText variant="captionBold" color={theme.colors.warningText} style={styles.flexText}>
                {matches.length} potential duplicate active chart(s) matched. You can attach this walk-in/QR registration directly onto an existing chart (moving queue ticket, documents &amp; patient account link without creating a duplicate) or verify it as a new chart.
              </ThemedText>
            </View>

            {queueConflict ? (
              <View style={styles.conflictBox} testID="verify-pending-queue-conflict-box">
                <View style={styles.conflictHeader}>
                  <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                  <View style={styles.flexText}>
                    <ThemedText variant="smallBold" color={theme.colors.warningText}>
                      Active Queue Ticket Already Exists ({queueConflict.queueNumber} · {queueConflict.status})
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {queueConflict.code} already holds an active ticket today. Choose whether to keep {queueConflict.queueNumber} and consolidate the pending reception ticket, or keep both active.
                    </ThemedText>
                  </View>
                </View>
                <View style={styles.conflictActions}>
                  <Button
                    title={`Keep ${queueConflict.queueNumber} & Merge`}
                    variant="primary"
                    size="sm"
                    loading={isBusy(`consolidate:${queueConflict.existingId}`)}
                    disabled={isAnyBusy}
                    onPress={() =>
                      void handleAttachToExisting(
                        queueConflict.existingId,
                        queueConflict.code,
                        'ConsolidateKeepExisting',
                      )
                    }
                    testID="verify-pending-consolidate-btn"
                  />
                  <Button
                    title="Keep Both Active Tickets"
                    variant="secondary"
                    size="sm"
                    loading={isBusy(`allowBoth:${queueConflict.existingId}`)}
                    disabled={isAnyBusy}
                    onPress={() =>
                      void handleAttachToExisting(
                        queueConflict.existingId,
                        queueConflict.code,
                        'AllowBoth',
                      )
                    }
                    testID="verify-pending-allow-both-btn"
                  />
                </View>
              </View>
            ) : null}

            {matches.map((m) => (
              <View key={m.patientId} style={styles.selectRow}>
                <View style={styles.flexText}>
                  <View style={styles.matchHeader}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {m.fullName} ({m.patientCode})
                    </ThemedText>
                    <Badge label={`${m.score}% match`} variant="warning" size="sm" />
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {m.matchedSignals.join(', ')} · {m.consultationCount} consult(s)
                    {m.dateOfBirth ? ` · DOB ${m.dateOfBirth}` : ''}
                  </ThemedText>
                </View>
                <Button
                  title="Attach Visit"
                  variant="secondary"
                  size="sm"
                  loading={isBusy(`attach:${m.patientId}`)}
                  disabled={isAnyBusy}
                  onPress={() => void handleAttachToExisting(m.patientId, m.patientCode)}
                  testID={`verify-pending-attach-btn-${m.patientId}`}
                />
              </View>
            ))}
          </View>
        ) : (
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            No conflicting duplicate charts were detected for this pending registration. Confirm the patient&apos;s identity document before approving.
          </ThemedText>
        )}

        {declining ? (
          <Input
            label="Decline Reason"
            required
            value={declineReason}
            onChangeText={setDeclineReason}
            placeholder="e.g. Unable to verify government ID at front desk"
          />
        ) : null}
      </View>
    </Modal>
  );
}

export interface UnlinkCloudAccountModalProps {
  visible: boolean;
  patient: ClinicPatient | null;
  onClose: () => void;
  onUnlinked: (updated: ClinicPatient) => void;
}

export function UnlinkCloudAccountModal({
  visible,
  patient,
  onClose,
  onUnlinked,
}: UnlinkCloudAccountModalProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (visible) {
      setReason('');
      setSubmitting(false);
    }
  }, [visible, patient?.id]);

  const handleConfirm = async () => {
    if (!patient || submitting) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      notify.error('Please enter a reason for unlinking this patient account.');
      return;
    }
    setSubmitting(true);
    const [updated, err] = await clinicService.unlinkPatientCloudAccount(patient.id, trimmed);
    setSubmitting(false);
    if (err || !updated) {
      notify.error(err?.message || 'Unable to unlink ClinicEZ patient account.');
      return;
    }
    notify.success(`Unlinked ClinicEZ patient account from chart ${patient.patientCode}.`);
    onUnlinked(updated);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      onClose={submitting ? undefined : onClose}
      title="Unlink ClinicEZ Patient Account"
      subtitle={
        patient
          ? `${patient.fullName} (${patient.patientCode})${patient.clinicEzId ? ` · ${patient.clinicEzId}` : ''}`
          : ''
      }
      maxWidth={560}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="ghost"
            size="md"
            disabled={submitting}
            onPress={onClose}
          />
          <Button
            title="Unlink Patient Account"
            variant="danger"
            size="md"
            icon="unlink"
            loading={submitting}
            disabled={submitting || !reason.trim()}
            onPress={() => void handleConfirm()}
          />
        </View>
      }
    >
      <View style={styles.stackGap}>
        <View style={styles.dangerNote}>
          <Icon name="unlink" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <View style={styles.flexText}>
            <ThemedText variant="captionBold" color={theme.colors.emergencyText}>
              Disconnects the ClinicEZ patient account while preserving this clinical chart
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Unlinking clears the ClinicEZ cloud link, revokes patient messaging eligibility for this clinic, and logs an audit entry. All clinical records stay intact so this chart can be archived or merged without conflict.
            </ThemedText>
          </View>
        </View>

        <View style={styles.presetRow}>
          {UNLINK_CLOUD_ACCOUNT_REASON_PRESETS.map((preset) => (
            <Pressable
              key={preset}
              onPress={() => setReason(preset)}
              style={[
                styles.presetChip,
                reason === preset && styles.presetChipActive,
              ]}
            >
              <ThemedText
                variant="caption"
                color={reason === preset ? theme.colors.primary : theme.colors.textSecondary}
              >
                {preset}
              </ThemedText>
            </Pressable>
          ))}
        </View>

        <Input
          label="Unlink Reason"
          required
          value={reason}
          onChangeText={setReason}
          placeholder="Specify why this ClinicEZ patient account is being unlinked"
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
  stackGap: {
    gap: theme.spacing.md,
  },
  stackSm: {
    gap: theme.spacing.xs,
  },
  flexText: {
    flex: 1,
    minWidth: 0,
  },
  infoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  dangerNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    backgroundColor: theme.colors.emergencySubtle,
  },
  inlineActionWrap: {
    marginTop: theme.spacing.xs,
    alignItems: 'flex-start',
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  presetChip: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  presetChipActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  candidateScroll: {
    maxHeight: 240,
  },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  selectRowActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  matchHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  conflictBox: {
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  conflictHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  conflictActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
