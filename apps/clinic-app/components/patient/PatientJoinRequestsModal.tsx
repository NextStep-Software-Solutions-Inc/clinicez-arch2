import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge, Button, EmptyState, Icon, Input, Modal, Skeleton, ThemedText } from '@ui';
import { theme } from '@constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, type PatientLinkRequestDto } from '../../services/clinicService';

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
  const [selectedCandidates, setSelectedCandidates] = useState<Record<string, string | null>>({});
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
    }
  }, [visible]);

  const handleApprove = async (req: PatientLinkRequestDto) => {
    if (!canManageRequests || processingId) return;
    setProcessingId(req.id);
    const targetPatientId = selectedCandidates[req.id] ?? null;
    const [res, err] = await clinicService.approvePatientLinkRequest(req.id, targetPatientId);
    setProcessingId(null);
    if (err || !res) {
      notify.error(err?.message || 'Unable to approve patient join request.');
      return;
    }
    notify.success(
      targetPatientId
        ? `${formatFullName(req)} linked to existing clinic chart.`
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
              const selectedTarget = selectedCandidates[req.id] ?? null;
              const candidates = req.candidates || [];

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
                        Matching Unlinked Clinic Charts (Optional)
                      </ThemedText>
                      <View style={styles.candidateList}>
                        <Pressable
                          accessibilityRole="radio"
                          accessibilityState={{ selected: selectedTarget === null }}
                          onPress={() =>
                            setSelectedCandidates((prev) => ({ ...prev, [req.id]: null }))
                          }
                          style={[
                            styles.candidateOption,
                            selectedTarget === null && styles.candidateOptionSelected,
                          ]}
                        >
                          <Icon
                            name={selectedTarget === null ? 'checkCircle' : 'dot'}
                            size={theme.sizes.iconSm}
                            color={selectedTarget === null ? theme.colors.primary : theme.colors.textMuted}
                          />
                          <ThemedText variant="small" color={theme.colors.text}>
                            Create new verified chart automatically
                          </ThemedText>
                        </Pressable>

                        {candidates.map((cand) => {
                          const isSelected = selectedTarget === cand.patientId;
                          return (
                            <Pressable
                              key={cand.patientId}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: isSelected }}
                              onPress={() =>
                                setSelectedCandidates((prev) => ({
                                  ...prev,
                                  [req.id]: cand.patientId,
                                }))
                              }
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
                                <ThemedText variant="smallBold" color={theme.colors.text}>
                                  {cand.fullName} ({cand.patientCode})
                                </ThemedText>
                                <ThemedText variant="caption" color={theme.colors.textMuted}>
                                  Match score {cand.score}%
                                  {cand.matchedSignals.length > 0
                                    ? ` · ${cand.matchedSignals.join(', ')}`
                                    : ''}
                                </ThemedText>
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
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
                        title={selectedTarget ? 'Approve & Link Chart' : 'Approve Request'}
                        variant="primary"
                        size="sm"
                        icon="patientVerified"
                        loading={isBusy}
                        disabled={Boolean(processingId)}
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
