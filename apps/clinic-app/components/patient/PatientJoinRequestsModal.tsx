import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge, Button, EmptyState, Icon, Input, Modal, Skeleton, ThemedText } from '@ui';
import { theme } from '@constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, type PatientLinkRequestDto } from '../../services/clinicService';
import {
  canSubmitLinkApproval,
  getArchivableEmptyDuplicateIds,
  getDefaultLinkSelection,
  hasMultipleHighConfidenceDuplicates,
  requiresCreateNewConfirmation,
  type LinkTargetSelection,
} from './patientLinkReviewHelpers';

export interface PatientJoinRequestsModalProps {
  visible: boolean;
  onClose: () => void;
  requests: PatientLinkRequestDto[];
  loading: boolean;
  canManageRequests?: boolean;
  onRefresh: () => void;
  onResolved: () => void;
}

function formatFullName(req: PatientLinkRequestDto): string {
  return [req.firstName, req.middleName, req.lastName, req.suffix]
    .map((p) => (p || '').trim())
    .filter(Boolean)
    .join(' ');
}

function formatShortDate(value?: string | null): string {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString();
}

export default function PatientJoinRequestsModal({
  visible,
  onClose,
  requests,
  loading,
  canManageRequests = true,
  onRefresh,
  onResolved,
}: PatientJoinRequestsModalProps) {
  const [selectedCandidates, setSelectedCandidates] = useState<Record<string, LinkTargetSelection>>({});
  const [confirmCreateNewByReq, setConfirmCreateNewByReq] = useState<Record<string, boolean>>({});
  const [archiveEmptyByReq, setArchiveEmptyByReq] = useState<Record<string, string[]>>({});
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setRejectingId(null);
      setRejectReason('');
      setRejectError(null);
      setProcessingId(null);
      setConfirmCreateNewByReq({});
      setArchiveEmptyByReq({});
    }
  }, [visible]);

  const handleApprove = async (req: PatientLinkRequestDto) => {
    if (!canManageRequests || processingId) return;
    const candidates = req.candidates || [];
    const selection = selectedCandidates[req.id] ?? getDefaultLinkSelection(candidates);
    const confirmed = Boolean(confirmCreateNewByReq[req.id]);
    if (!canSubmitLinkApproval(candidates, selection, confirmed)) {
      notify.error(
        selection === 'UNDECIDED'
          ? 'Please choose an existing chart or confirm creating a new chart.'
          : 'Please confirm before creating a new chart when high-confidence duplicates exist.'
      );
      return;
    }

    setProcessingId(req.id);
    const targetPatientId = selection === 'CREATE_NEW' || selection === 'UNDECIDED' ? null : selection;
    const selectedArchives = (archiveEmptyByReq[req.id] || []).filter((id) => id !== targetPatientId);
    const [res, err] = await clinicService.approvePatientLinkRequest(
      req.id,
      targetPatientId,
      selectedArchives
    );
    setProcessingId(null);
    if (err || !res) {
      notify.error(err?.message || 'Unable to approve patient join request.');
      return;
    }
    notify.success(
      targetPatientId
        ? selectedArchives.length > 0
          ? `${formatFullName(req)} linked and archived ${selectedArchives.length} empty duplicate chart(s).`
          : `${formatFullName(req)} linked to existing clinic chart.`
        : `${formatFullName(req)} approved with a verified clinic chart.`
    );
    onResolved();
  };

  const handleConfirmReject = async (req: PatientLinkRequestDto) => {
    if (!canManageRequests || processingId) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('Please provide a reason for declining this request.');
      return;
    }
    setProcessingId(req.id);
    setRejectError(null);
    const [res, err] = await clinicService.rejectPatientLinkRequest(req.id, trimmed);
    setProcessingId(null);
    if (err || !res) {
      notify.error(err?.message || 'Unable to decline patient join request.');
      return;
    }
    setRejectingId(null);
    setRejectReason('');
    notify.success(`Declined join request for ${formatFullName(req)}.`);
    onResolved();
  };

  return (
    <Modal
      visible={visible}
      onClose={processingId ? undefined : onClose}
      title="Clinic Join Requests"
      subtitle="Review Patient App membership and chart linkage requests"
      maxWidth={680}
      backdropDismissible={!processingId}
      headerActions={
        <Button
          title="Refresh"
          variant="ghost"
          size="sm"
          icon="refresh"
          disabled={loading || Boolean(processingId)}
          onPress={onRefresh}
        />
      }
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Close"
            variant="outline"
            size="md"
            disabled={Boolean(processingId)}
            onPress={onClose}
          />
        </View>
      }
    >
      <View style={styles.container}>
        {loading && requests.length === 0 ? (
          <View style={styles.listGap}>
            <Skeleton width="100%" height={120} radius={theme.radii.lg} />
            <Skeleton width="100%" height={120} radius={theme.radii.lg} />
          </View>
        ) : requests.length === 0 ? (
          <EmptyState
            icon="users"
            title="No Pending Join Requests"
            description="Patient membership and chart linkage requests submitted from the Patient App will appear here for staff approval."
          />
        ) : (
          <View style={styles.listGap}>
            {requests.map((req) => {
              const fullName = formatFullName(req) || 'Unnamed Patient';
              const isBusy = processingId === req.id;
              const isDeclining = rejectingId === req.id;
              const candidates = req.candidates || [];
              const selection = selectedCandidates[req.id] ?? getDefaultLinkSelection(candidates);
              const selectedTarget =
                selection === 'CREATE_NEW' || selection === 'UNDECIDED' ? null : selection;
              const hasMultiDuplicates = hasMultipleHighConfidenceDuplicates(candidates);
              const needsCreateConfirm = requiresCreateNewConfirmation(candidates, selection);
              const confirmedCreateNew = Boolean(confirmCreateNewByReq[req.id]);
              const archivableEmptyIds = getArchivableEmptyDuplicateIds(candidates, selection);
              const checkedArchiveIds = archiveEmptyByReq[req.id] || [];
              const canApprove = canSubmitLinkApproval(candidates, selection, confirmedCreateNew);

              return (
                <View key={req.id} testID={`join-request-card-${req.id}`} style={styles.requestCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.identityBlock}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {fullName}
                      </ThemedText>
                      <View style={styles.badgeRow}>
                        {req.clinicEzId ? (
                          <Badge label={req.clinicEzId} variant="primary" size="sm" />
                        ) : null}
                        <Badge label="Pending Review" variant="warning" size="sm" icon="clock" />
                      </View>
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Requested {formatShortDate(req.requestedAtUtc)}
                    </ThemedText>
                  </View>

                  <View style={styles.metaGrid}>
                    {req.dateOfBirth ? (
                      <ThemedText variant="small" color={theme.colors.textSecondary}>
                        DOB: {req.dateOfBirth}
                      </ThemedText>
                    ) : null}
                    {req.contactNumber ? (
                      <ThemedText variant="small" color={theme.colors.textSecondary}>
                        Phone: {req.contactNumber}
                      </ThemedText>
                    ) : null}
                    {req.verifiedEmail ? (
                      <ThemedText variant="small" color={theme.colors.textSecondary}>
                        Email: {req.verifiedEmail}
                      </ThemedText>
                    ) : null}
                  </View>

                  {candidates.length > 0 ? (
                    <View style={styles.candidatesSection}>
                      <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                        Matching Unlinked Clinic Charts — Choose Carefully Before Approving
                      </ThemedText>

                      {hasMultiDuplicates ? (
                        <View style={styles.warningBanner}>
                          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                          <ThemedText variant="captionBold" color={theme.colors.warningText} style={styles.bannerText}>
                            Multiple high-confidence duplicate charts found for this patient. Review consultation counts and last visit dates to select the primary chart, or merge duplicates in Patients directory after linking.
                          </ThemedText>
                        </View>
                      ) : null}

                      <View style={styles.candidateList}>
                        {candidates.map((cand) => {
                          const isSelected = selection === cand.patientId;
                          const consults = cand.consultationCount ?? 0;
                          const visitLabel = cand.lastVisitAt ? formatShortDate(cand.lastVisitAt) : 'No visits yet';
                          return (
                            <Pressable
                              key={cand.patientId}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: isSelected }}
                              onPress={() => {
                                setSelectedCandidates((prev) => ({
                                  ...prev,
                                  [req.id]: cand.patientId,
                                }));
                                setConfirmCreateNewByReq((prev) => ({ ...prev, [req.id]: false }));
                              }}
                              style={[
                                styles.candidateOption,
                                isSelected && styles.candidateOptionSelected,
                              ]}
                            >
                              <Icon
                                name={isSelected ? 'checkCircle' : 'dot'}
                                size={theme.sizes.iconSm}
                                color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                              />
                              <View style={styles.candidateMeta}>
                                <View style={styles.candidateTitleRow}>
                                  <ThemedText variant="smallBold" color={theme.colors.text}>
                                    {cand.fullName} ({cand.patientCode})
                                  </ThemedText>
                                  {cand.isEmptyDuplicate ? (
                                    <Badge label="Empty duplicate (0 records)" variant="warning" size="sm" />
                                  ) : (
                                    <Badge label={`${consults} consult${consults === 1 ? '' : 's'}`} variant="info" size="sm" />
                                  )}
                                </View>
                                <ThemedText variant="caption" color={theme.colors.textMuted}>
                                  Match {cand.score}%
                                  {cand.matchedSignals.length > 0
                                    ? ` · ${cand.matchedSignals.join(', ')}`
                                    : ''}
                                  {` · Last visit: ${visitLabel}`}
                                  {cand.createdAt ? ` · Created ${formatShortDate(cand.createdAt)}` : ''}
                                </ThemedText>
                              </View>
                            </Pressable>
                          );
                        })}

                        <Pressable
                          accessibilityRole="radio"
                          accessibilityState={{ selected: selection === 'CREATE_NEW' }}
                          onPress={() =>
                            setSelectedCandidates((prev) => ({ ...prev, [req.id]: 'CREATE_NEW' }))
                          }
                          style={[
                            styles.candidateOption,
                            selection === 'CREATE_NEW' && styles.candidateOptionSelected,
                          ]}
                        >
                          <Icon
                            name={selection === 'CREATE_NEW' ? 'checkCircle' : 'dot'}
                            size={theme.sizes.iconSm}
                            color={selection === 'CREATE_NEW' ? theme.colors.primary : theme.colors.textMuted}
                          />
                          <View style={styles.candidateMeta}>
                            <ThemedText variant="small" color={theme.colors.text}>
                              Create a separate new chart instead
                            </ThemedText>
                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                              Only choose this if none of the existing charts above belong to this person.
                            </ThemedText>
                          </View>
                        </Pressable>
                      </View>

                      {needsCreateConfirm ? (
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: confirmedCreateNew }}
                          onPress={() =>
                            setConfirmCreateNewByReq((prev) => ({
                              ...prev,
                              [req.id]: !confirmedCreateNew,
                            }))
                          }
                          style={styles.confirmBox}
                        >
                          <Icon
                            name={confirmedCreateNew ? 'checkCircle' : 'dot'}
                            size={theme.sizes.iconSm}
                            color={confirmedCreateNew ? theme.colors.warningText : theme.colors.textMuted}
                          />
                          <ThemedText variant="captionBold" color={theme.colors.warningText} style={styles.bannerText}>
                            I confirm none of the matching charts above belong to this patient and accept creating a new chart.
                          </ThemedText>
                        </Pressable>
                      ) : null}

                      {selectedTarget && archivableEmptyIds.length > 0 ? (
                        <View style={styles.archiveEmptyBox}>
                          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                            Clean Up Empty Unselected Duplicates (0 clinical/billing records)
                          </ThemedText>
                          {candidates
                            .filter((c) => archivableEmptyIds.includes(c.patientId))
                            .map((dup) => {
                              const isChecked = checkedArchiveIds.includes(dup.patientId);
                              return (
                                <Pressable
                                  key={dup.patientId}
                                  accessibilityRole="checkbox"
                                  accessibilityState={{ checked: isChecked }}
                                  onPress={() =>
                                    setArchiveEmptyByReq((prev) => {
                                      const cur = prev[req.id] || [];
                                      return {
                                        ...prev,
                                        [req.id]: isChecked
                                          ? cur.filter((id) => id !== dup.patientId)
                                          : [...cur, dup.patientId],
                                      };
                                    })
                                  }
                                  style={styles.archiveCheckRow}
                                >
                                  <Icon
                                    name={isChecked ? 'checkCircle' : 'dot'}
                                    size={theme.sizes.iconSm}
                                    color={isChecked ? theme.colors.primary : theme.colors.textMuted}
                                  />
                                  <ThemedText variant="caption" color={theme.colors.text}>
                                    Archive empty duplicate {dup.patientCode} ({dup.fullName})
                                  </ThemedText>
                                </Pressable>
                              );
                            })}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {isDeclining ? (
                    <View style={styles.declineBox}>
                      <Input
                        label="Decline Reason"
                        required
                        value={rejectReason}
                        onChangeText={(text) => {
                          setRejectReason(text);
                          if (rejectError) setRejectError(null);
                        }}
                        placeholder="e.g. Not found in active member roster"
                        error={rejectError ?? undefined}
                      />
                      <View style={styles.actionRow}>
                        <Button
                          title="Cancel"
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onPress={() => {
                            setRejectingId(null);
                            setRejectReason('');
                            setRejectError(null);
                          }}
                        />
                        <Button
                          title="Confirm Decline"
                          variant="danger"
                          size="sm"
                          loading={isBusy}
                          disabled={isBusy}
                          onPress={() => void handleConfirmReject(req)}
                        />
                      </View>
                    </View>
                  ) : canManageRequests ? (
                    <View style={styles.actionRow}>
                      <Button
                        title="Decline"
                        variant="dangerOutline"
                        size="sm"
                        icon="close"
                        disabled={Boolean(processingId)}
                        onPress={() => {
                          setRejectingId(req.id);
                          setRejectReason('');
                          setRejectError(null);
                        }}
                      />
                      <Button
                        title={
                          selectedTarget
                            ? 'Approve & Link Chart'
                            : selection === 'UNDECIDED'
                              ? 'Select Chart Above'
                              : 'Approve Request'
                        }
                        variant="primary"
                        size="sm"
                        icon="patientVerified"
                        loading={isBusy}
                        disabled={Boolean(processingId) || !canApprove}
                        onPress={() => void handleApprove(req)}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  listGap: {
    gap: theme.spacing.md,
  },
  requestCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  identityBlock: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  candidatesSection: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  candidateList: {
    gap: theme.spacing.xs,
  },
  candidateOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  candidateOptionSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  candidateMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  candidateTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  confirmBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  bannerText: {
    flex: 1,
    minWidth: 0,
  },
  archiveEmptyBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceSubtle,
    gap: theme.spacing.xs,
  },
  archiveCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: 2,
  },
  declineBox: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
  },
  footerRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
