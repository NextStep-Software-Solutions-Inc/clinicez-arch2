import React, { useState, useMemo } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { theme } from '../../constants/theme';
import {
  ThemedText,
  Badge,
  Icon,
  EmptyState,
  Button,
  Modal,
  SegmentedControl,
  type SegmentedOption,
} from '../ui';
import Tabs, { type TabOption } from '../ui/Tabs';
import { SkeletonList } from '../ui/Skeleton';
import MarkdownText from '../ui/MarkdownText';
import { useClinic } from '../../context/ClinicContext';
import { useOptionalClinicNotificationsContext } from '../../context/ClinicNotificationsContext';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import {
  clinicService,
  formatClinicDate,
  type ClinicPatient,
  type MedicalCertificateRecord,
  type ReferralLetterRecord,
} from '../../services/clinicService';
import { openDocument } from '../../services/documentOpener';
import { notify } from '../../utils/feedback';
import {
  announceEmailQueued,
  hasPatientEmailOnFile,
  NO_PATIENT_EMAIL_NOTICE,
  NO_PATIENT_EMAIL_TOOLTIP,
} from '../../utils/documentEmailFeedback';
import IssueMedicalCertificateModal from '../patient/IssueMedicalCertificateModal';
import IssueReferralLetterModal from '../patient/IssueReferralLetterModal';

export interface AdministrativeDocumentsTabProps {
  patient?: ClinicPatient | null;
  patientId?: string;
  queueItemId?: string | null;
  medicalCertificates?: MedicalCertificateRecord[];
  referralLetters?: ReferralLetterRecord[];
  isLoading?: boolean;
  onRefreshChart?: () => void;
  onMedicalCertificateIssued?: (cert: MedicalCertificateRecord) => void;
  onReferralLetterIssued?: (letter: ReferralLetterRecord) => void;
}

export type DocumentFilterType = 'ALL' | 'CERTIFICATES' | 'REFERRALS';

const ADMIN_PRINT_OPTIONS: SegmentedOption<'esign' | 'wet'>[] = [
  { value: 'esign', label: 'E-Signed PDF' },
  { value: 'wet', label: 'Wet Signature (Pen)' },
];

type AdminPreviewTarget =
  | { kind: 'medcert'; doc: MedicalCertificateRecord }
  | { kind: 'referral'; doc: ReferralLetterRecord };

const FITNESS_STATUS_LABELS: Record<string, string> = {
  FitToWork: 'Fit to work',
  UnfitToWork: 'Unfit to work',
  FitToSchool: 'Fit to school',
  UnfitToSchool: 'Unfit to school',
  LightDuty: 'Light duty',
};

export function formatFitnessStatus(status?: string): string {
  if (!status) return 'Fit to work';
  if (FITNESS_STATUS_LABELS[status]) return FITNESS_STATUS_LABELS[status];
  return status
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim();
}

function formatDoctorName(name?: string): string {
  if (!name) return '';
  const trimmed = name.trim();
  return /^dr\.?\s/i.test(trimmed) ? trimmed : `Dr. ${trimmed}`;
}

export default function AdministrativeDocumentsTab({
  patient,
  patientId: _patientId,
  queueItemId,
  medicalCertificates = [],
  referralLetters = [],
  isLoading = false,
  onRefreshChart,
  onMedicalCertificateIssued,
  onReferralLetterIssued,
}: AdministrativeDocumentsTabProps) {
  const { dateFormat, timeZoneId } = useClinic();
  const notifications = useOptionalClinicNotificationsContext();
  const { isBusy, runAction } = useIsolatedActionState();
  const [filterType, setFilterType] = useState<DocumentFilterType>('ALL');
  const [issueModalVisible, setIssueModalVisible] = useState(false);
  const [referralModalVisible, setReferralModalVisible] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<AdminPreviewTarget | null>(null);
  const [previewPrintMode, setPreviewPrintMode] = useState<'esign' | 'wet'>('esign');

  const patientEmail = patient?.email ?? null;
  const hasEmail = hasPatientEmailOnFile(patientEmail);

  const handleMedicalCertificateSuccess = (cert: MedicalCertificateRecord) => {
    onMedicalCertificateIssued?.(cert);
    onRefreshChart?.();
  };

  const handleReferralLetterSuccess = (letter: ReferralLetterRecord) => {
    onReferralLetterIssued?.(letter);
    onRefreshChart?.();
  };

  const totalCerts = medicalCertificates.length;
  const totalReferrals = referralLetters.length;
  const totalDocuments = totalCerts + totalReferrals;

  const filteredCerts = useMemo(() => {
    if (filterType === 'REFERRALS') return [];
    return medicalCertificates;
  }, [filterType, medicalCertificates]);

  const filteredReferrals = useMemo(() => {
    if (filterType === 'CERTIFICATES') return [];
    return referralLetters;
  }, [filterType, referralLetters]);

  const handleOpenPdf = (url: string, busyKey: string) => {
    void runAction(busyKey, async () => {
      try {
        const opened = await openDocument(url);
        if (!opened) {
          notify.error('Could not open document PDF. Please check connection or popup blocker.');
        }
      } catch (err: any) {
        notify.error(err?.message || 'Could not open document PDF. Please check connection and try again.');
      }
    });
  };

  const handleOpenMedCertPreview = (cert: MedicalCertificateRecord) => {
    if (cert.isSigned === false) return;
    setPreviewPrintMode('esign');
    setPreviewTarget({ kind: 'medcert', doc: cert });
  };

  const handleOpenReferralPreview = (letter: ReferralLetterRecord) => {
    if (letter.isSigned === false) return;
    setPreviewPrintMode('esign');
    setPreviewTarget({ kind: 'referral', doc: letter });
  };

  const handleEmailMedCert = (cert: MedicalCertificateRecord, options?: { wet?: boolean }, keyPrefix = 'card') => {
    if (cert.isSigned === false || !hasEmail) return;
    void runAction(`${keyPrefix}-email-medcert-${cert.id}`, async () => {
      const [res, err] = await clinicService.emailMedicalCertificate(cert.id, options);
      if (err || !res) {
        notify.error(err?.message || 'Failed to queue medical certificate email.');
        return;
      }
      announceEmailQueued(res, notifications?.scheduleFastCheck);
    });
  };

  const handleEmailReferral = (letter: ReferralLetterRecord, options?: { wet?: boolean }, keyPrefix = 'card') => {
    if (letter.isSigned === false || !hasEmail) return;
    void runAction(`${keyPrefix}-email-referral-${letter.id}`, async () => {
      const [res, err] = await clinicService.emailReferralLetter(letter.id, options);
      if (err || !res) {
        notify.error(err?.message || 'Failed to queue referral letter email.');
        return;
      }
      announceEmailQueued(res, notifications?.scheduleFastCheck);
    });
  };

  const hasAnySignedDoc = useMemo(
    () =>
      medicalCertificates.some((c) => c.isSigned !== false) ||
      referralLetters.some((r) => r.isSigned !== false),
    [medicalCertificates, referralLetters],
  );

  const filterOptions = useMemo<TabOption<DocumentFilterType>[]>(
    () => [
      { value: 'ALL', label: `All (${totalDocuments})` },
      { value: 'CERTIFICATES', label: `Certificates (${totalCerts})` },
      { value: 'REFERRALS', label: `Referrals (${totalReferrals})` },
    ],
    [totalDocuments, totalCerts, totalReferrals],
  );

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <SkeletonList rows={3} />
      </View>
    );
  }

  const renderFilterChips = () => (
    <View style={styles.filterScrollWrap}>
      <Tabs<DocumentFilterType>
        variant="segmented"
        size="sm"
        options={filterOptions}
        value={filterType}
        onChange={setFilterType}
        accessibilityLabel="Administrative document filter"
      />
    </View>
  );

  const renderSections = () => {
    if (filterType === 'REFERRALS' && filteredReferrals.length === 0) {
      return (
        <View style={styles.tabEmptyContainer}>
          <EmptyState
            icon="fileOutput"
            title="No Referral Letters"
            description="No referral letters have been issued for this patient yet."
            actionTitle="Issue Referral Letter"
            onAction={() => setReferralModalVisible(true)}
            actionTestID="empty-filter-issue-referral-btn"
          />
        </View>
      );
    }

    if (filterType === 'CERTIFICATES' && filteredCerts.length === 0) {
      return (
        <View style={styles.tabEmptyContainer}>
          <EmptyState
            icon="fileBadge"
            title="No Medical Certificates"
            description="No medical certificates have been issued for this patient yet."
            actionTitle="Issue Medical Certificate"
            onAction={() => setIssueModalVisible(true)}
            actionTestID="empty-filter-issue-med-cert-btn"
          />
        </View>
      );
    }

    return (
      <>
        {/* MEDICAL CERTIFICATES SECTION */}
      {filteredCerts.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="fileBadge" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="h3" color={theme.colors.text}>
              Medical Certificates ({filteredCerts.length})
            </ThemedText>
          </View>

          {filteredCerts.map((cert) => {
            const isSignedCert = cert.isSigned !== false;
            const emailKey = `card-email-medcert-${cert.id}`;

            return (
              <View key={cert.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleCol}>
                    <View style={styles.titleWithBadge}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {cert.certificateNumber}
                      </ThemedText>
                      {!isSignedCert ? (
                        <>
                          <Badge label="Draft" variant="warning" size="sm" icon="clock" />
                          <Badge label="Pending encounter sign-off" variant="neutral" size="sm" />
                        </>
                      ) : null}
                    </View>
                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                      {!isSignedCert ? 'Drafted on ' : 'Issued on '}
                      {formatClinicDate(cert.issueDate, { dateFormat, timeZoneId, fallback: cert.issueDate })} • Attending: {formatDoctorName(cert.doctorName)}
                      {cert.prcLicenseNumber ? ` (PRC #${cert.prcLicenseNumber})` : ''}
                    </ThemedText>
                  </View>

                  <View style={styles.cardActions}>
                    {isSignedCert ? (
                      <Button
                        title="Send Copy via Email"
                        variant="ghost"
                        size="sm"
                        icon="mail"
                        testID="email-med-cert-btn"
                        loading={isBusy(emailKey)}
                        disabled={!hasEmail || isBusy(emailKey)}
                        tooltip={!hasEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                        onPress={() => handleEmailMedCert(cert)}
                      />
                    ) : null}
                    <Button
                      title={!isSignedCert ? 'Sign encounter to print' : 'Reprint / View PDF'}
                      variant={!isSignedCert ? 'outline' : 'primary'}
                      size="sm"
                      icon={!isSignedCert ? 'clock' : 'print'}
                      testID="reprint-med-cert-btn"
                      disabled={!isSignedCert}
                      onPress={() => handleOpenMedCertPreview(cert)}
                    />
                  </View>
                </View>

                {/* Details Grid */}
                <View style={styles.detailsBox}>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Fitness Status:
                    </ThemedText>
                    <Badge label={formatFitnessStatus(cert.fitnessStatus)} variant="info" size="sm" />
                    {cert.recommendedRestDays ? (
                      <ThemedText variant="caption" color={theme.colors.text} style={styles.detailValue}>
                        • {cert.recommendedRestDays} rest day(s) recommended
                      </ThemedText>
                    ) : null}
                  </View>

                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Diagnosis:
                    </ThemedText>
                    <MarkdownText compact style={styles.detailValue}>
                      {cert.diagnosis}
                    </MarkdownText>
                  </View>

                  {cert.clinicalFindings ? (
                    <View style={styles.detailRow}>
                      <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailLabel}>
                        Findings:
                      </ThemedText>
                      <MarkdownText size="small" compact color={theme.colors.textSecondary} style={styles.detailValue}>
                        {cert.clinicalFindings}
                      </MarkdownText>
                    </View>
                  ) : null}

                  {cert.remarks ? (
                    <View style={styles.detailRow}>
                      <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailLabel}>
                        Remarks:
                      </ThemedText>
                      <MarkdownText size="small" compact color={theme.colors.textSecondary} style={styles.detailValue}>
                        {cert.remarks}
                      </MarkdownText>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* REFERRAL LETTERS SECTION */}
      {filteredReferrals.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="fileOutput" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="h3" color={theme.colors.text}>
              Referral Letters ({filteredReferrals.length})
            </ThemedText>
          </View>

          {filteredReferrals.map((letter) => {
            const isSignedReferral = letter.isSigned !== false;
            const emailKey = `card-email-referral-${letter.id}`;

            return (
              <View key={letter.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleCol}>
                    <View style={styles.titleWithBadge}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {letter.referralNumber}
                      </ThemedText>
                      {!isSignedReferral ? (
                        <>
                          <Badge label="Draft" variant="warning" size="sm" icon="clock" />
                          <Badge label="Pending encounter sign-off" variant="neutral" size="sm" />
                        </>
                      ) : null}
                      <Badge
                        label={letter.urgency || 'Routine'}
                        variant={letter.urgency === 'Emergency' ? 'emergency' : letter.urgency === 'Urgent' ? 'warning' : 'neutral'}
                        size="sm"
                      />
                    </View>
                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                      {!isSignedReferral ? 'Drafted on ' : 'Referred on '}
                      {formatClinicDate(letter.referralDate, { dateFormat, timeZoneId, fallback: letter.referralDate })} • Referring: {formatDoctorName(letter.referringDoctorName)}
                    </ThemedText>
                  </View>

                  <View style={styles.cardActions}>
                    {isSignedReferral ? (
                      <Button
                        title="Send Copy via Email"
                        variant="ghost"
                        size="sm"
                        icon="mail"
                        testID="email-referral-btn"
                        loading={isBusy(emailKey)}
                        disabled={!hasEmail || isBusy(emailKey)}
                        tooltip={!hasEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                        onPress={() => handleEmailReferral(letter)}
                      />
                    ) : null}
                    <Button
                      title={!isSignedReferral ? 'Sign encounter to print' : 'Reprint / View PDF'}
                      variant={!isSignedReferral ? 'outline' : 'primary'}
                      size="sm"
                      icon={!isSignedReferral ? 'clock' : 'print'}
                      testID="reprint-referral-btn"
                      disabled={!isSignedReferral}
                      onPress={() => handleOpenReferralPreview(letter)}
                    />
                  </View>
                </View>

                {/* Details Grid */}
                <View style={styles.detailsBox}>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Destination:
                    </ThemedText>
                    <ThemedText variant="body" color={theme.colors.text} style={styles.detailValue}>
                      {letter.referredToFacility} ({letter.referredDepartment})
                      {letter.referredToDoctor ? ` • Attn: ${formatDoctorName(letter.referredToDoctor)}` : ''}
                    </ThemedText>
                  </View>

                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Provisional Dx:
                    </ThemedText>
                    <MarkdownText compact style={styles.detailValue}>
                      {letter.provisionalDiagnosis}
                    </MarkdownText>
                  </View>

                  <View style={styles.detailRow}>
                    <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailLabel}>
                      Reason:
                    </ThemedText>
                    <MarkdownText size="small" compact color={theme.colors.textSecondary} style={styles.detailValue}>
                      {letter.reasonForReferral}
                    </MarkdownText>
                  </View>

                  {letter.clinicalSummary ? (
                    <View style={styles.detailRow}>
                      <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.detailLabel}>
                        Summary:
                      </ThemedText>
                      <MarkdownText size="small" compact color={theme.colors.textSecondary} style={styles.detailValue}>
                        {letter.clinicalSummary}
                      </MarkdownText>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </>
    );
  };

  if (totalDocuments === 0) {
    return (
      <View style={styles.emptyContainer}>
        <EmptyState
          icon="fileBadge"
          title="No Issued Administrative Documents"
          description="Medical certificates and referral letters issued to this patient will appear here for viewing or reprinting."
          actionTitle="Issue Medical Certificate"
          onAction={() => setIssueModalVisible(true)}
          actionTestID="empty-global-issue-med-cert-btn"
          secondaryActionTitle="Issue Referral Letter"
          onSecondaryAction={() => setReferralModalVisible(true)}
          secondaryActionTestID="empty-global-issue-referral-btn"
        />
        <IssueMedicalCertificateModal
          visible={issueModalVisible}
          onClose={() => setIssueModalVisible(false)}
          patient={patient ?? null}
          queueItemId={queueItemId}
          onSuccess={handleMedicalCertificateSuccess}
        />
        <IssueReferralLetterModal
          visible={referralModalVisible}
          onClose={() => setReferralModalVisible(false)}
          patient={patient ?? null}
          queueItemId={queueItemId}
          onSuccess={handleReferralLetterSuccess}
        />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* HEADER SUMMARY STRIP */}
      <View style={styles.headerStrip}>
        <View style={styles.headerInfo}>
          <ThemedText variant="h3" color={theme.colors.text}>
            Administrative Certificate Vault
          </ThemedText>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            Issued medical certificates and referral letters available to view or reprint
          </ThemedText>
        </View>

        <View style={styles.actionButtonGroup}>
          <Button
            title="Issue Certificate"
            variant={filterType === 'REFERRALS' ? 'outline' : 'primary'}
            size="sm"
            icon="plus"
            onPress={() => setIssueModalVisible(true)}
            testID="open-issue-med-cert-btn"
          />
          <Button
            title={filterType === 'REFERRALS' ? 'Issue Referral Letter' : 'Issue Referral'}
            variant={filterType === 'REFERRALS' ? 'primary' : 'outline'}
            size="sm"
            icon="plus"
            onPress={() => setReferralModalVisible(true)}
            testID="open-issue-referral-btn"
          />
        </View>

        {/* Filter Pills */}
        {renderFilterChips()}
      </View>

      {hasAnySignedDoc && !hasEmail ? (
        <View style={styles.noEmailBanner} testID="admin-docs-no-email-notice">
          <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <ThemedText variant="caption" color={theme.colors.warningText} style={styles.detailValue}>
            {NO_PATIENT_EMAIL_NOTICE}
          </ThemedText>
        </View>
      ) : null}

      {renderSections()}

      {/* Pre-Download Administrative Document Preview Dialog */}
      <Modal
        visible={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        title={
          previewTarget?.kind === 'medcert'
            ? `Medical Certificate ${previewTarget.doc.certificateNumber}`
            : previewTarget?.kind === 'referral'
              ? `Referral Letter ${previewTarget.doc.referralNumber}`
              : 'Administrative Document'
        }
        subtitle={
          previewTarget?.kind === 'medcert'
            ? `Issued ${formatClinicDate(previewTarget.doc.issueDate, { dateFormat, timeZoneId, fallback: previewTarget.doc.issueDate })} • ${formatDoctorName(previewTarget.doc.doctorName)}`
            : previewTarget?.kind === 'referral'
              ? `Referred ${formatClinicDate(previewTarget.doc.referralDate, { dateFormat, timeZoneId, fallback: previewTarget.doc.referralDate })} • ${formatDoctorName(previewTarget.doc.referringDoctorName)}`
              : undefined
        }
        maxWidth={580}
        footer={
          previewTarget ? (
            <View style={styles.previewFooter}>
              <Button
                title="Send Copy via Email"
                variant="ghost"
                icon="mail"
                size="md"
                testID="preview-email-admin-doc-btn"
                loading={isBusy(
                  previewTarget.kind === 'medcert'
                    ? `preview-email-medcert-${previewTarget.doc.id}`
                    : `preview-email-referral-${previewTarget.doc.id}`,
                )}
                disabled={
                  !hasEmail ||
                  isBusy(
                    previewTarget.kind === 'medcert'
                      ? `preview-email-medcert-${previewTarget.doc.id}`
                      : `preview-email-referral-${previewTarget.doc.id}`,
                  )
                }
                tooltip={!hasEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                onPress={() => {
                  const opts = { wet: previewPrintMode === 'wet' };
                  if (previewTarget.kind === 'medcert') {
                    handleEmailMedCert(previewTarget.doc, opts, 'preview');
                  } else {
                    handleEmailReferral(previewTarget.doc, opts, 'preview');
                  }
                }}
              />
              <Button
                title={previewPrintMode === 'wet' ? 'Download / Print PDF (Wet)' : 'Download / Print PDF'}
                variant="primary"
                icon="print"
                size="md"
                testID="preview-download-admin-doc-btn"
                loading={isBusy(`preview-download-${previewTarget.doc.id}`)}
                disabled={isBusy(`preview-download-${previewTarget.doc.id}`)}
                onPress={() => {
                  const url =
                    previewTarget.kind === 'medcert'
                      ? clinicService.getMedicalCertificatePdfUrl(previewTarget.doc.id, {
                          wet: previewPrintMode === 'wet',
                        })
                      : clinicService.getReferralLetterPdfUrl(previewTarget.doc.id, {
                          wet: previewPrintMode === 'wet',
                        });
                  handleOpenPdf(url, `preview-download-${previewTarget.doc.id}`);
                }}
              />
              <Button title="Close" variant="outline" size="md" onPress={() => setPreviewTarget(null)} />
            </View>
          ) : undefined
        }
      >
        {previewTarget ? (
          <View style={styles.previewStack}>
            <View style={styles.previewModeCard}>
              <View style={styles.previewModeHeader}>
                <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                  Signature & Print Mode
                </ThemedText>
                <Badge
                  label={previewPrintMode === 'wet' ? 'Wet Signature (Pen)' : 'E-Signed PDF'}
                  variant={previewPrintMode === 'wet' ? 'neutral' : 'success'}
                  size="sm"
                />
              </View>
              <SegmentedControl
                options={ADMIN_PRINT_OPTIONS}
                value={previewPrintMode}
                onChange={setPreviewPrintMode}
              />
            </View>

            {!hasEmail ? (
              <View style={styles.noEmailBanner} testID="preview-admin-doc-no-email-notice">
                <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                <ThemedText variant="caption" color={theme.colors.warningText} style={styles.detailValue}>
                  {NO_PATIENT_EMAIL_NOTICE}
                </ThemedText>
              </View>
            ) : (
              <View style={styles.emailTargetRow}>
                <Icon name="mail" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailValue}>
                  Patient email on file:{' '}
                  <ThemedText variant="captionBold" color={theme.colors.text}>
                    {patientEmail}
                  </ThemedText>
                </ThemedText>
              </View>
            )}

            <View style={styles.detailsBox}>
              {previewTarget.kind === 'medcert' ? (
                <>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Fitness Status:
                    </ThemedText>
                    <Badge label={formatFitnessStatus(previewTarget.doc.fitnessStatus)} variant="info" size="sm" />
                  </View>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Diagnosis:
                    </ThemedText>
                    <MarkdownText compact style={styles.detailValue}>
                      {previewTarget.doc.diagnosis}
                    </MarkdownText>
                  </View>
                  {previewTarget.doc.recommendedRestDays ? (
                    <View style={styles.detailRow}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                        Rest Period:
                      </ThemedText>
                      <ThemedText variant="small" color={theme.colors.text} style={styles.detailValue}>
                        {previewTarget.doc.recommendedRestDays} rest day(s) recommended
                      </ThemedText>
                    </View>
                  ) : null}
                </>
              ) : (
                <>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Destination:
                    </ThemedText>
                    <ThemedText variant="body" color={theme.colors.text} style={styles.detailValue}>
                      {previewTarget.doc.referredToFacility} ({previewTarget.doc.referredDepartment})
                    </ThemedText>
                  </View>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Provisional Dx:
                    </ThemedText>
                    <MarkdownText compact style={styles.detailValue}>
                      {previewTarget.doc.provisionalDiagnosis}
                    </MarkdownText>
                  </View>
                  <View style={styles.detailRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.detailLabel}>
                      Reason:
                    </ThemedText>
                    <MarkdownText size="small" compact color={theme.colors.textSecondary} style={styles.detailValue}>
                      {previewTarget.doc.reasonForReferral}
                    </MarkdownText>
                  </View>
                </>
              )}
            </View>
          </View>
        ) : null}
      </Modal>

      <IssueMedicalCertificateModal
        visible={issueModalVisible}
        onClose={() => setIssueModalVisible(false)}
        patient={patient ?? null}
        queueItemId={queueItemId}
        onSuccess={handleMedicalCertificateSuccess}
      />
      <IssueReferralLetterModal
        visible={referralModalVisible}
        onClose={() => setReferralModalVisible(false)}
        patient={patient ?? null}
        queueItemId={queueItemId}
        onSuccess={handleReferralLetterSuccess}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: theme.spacing.lg,
    gap: theme.spacing.lg,
  },
  loadingContainer: {
    paddingVertical: theme.spacing.md,
  },
  emptyContainer: {
    paddingVertical: theme.spacing.md,
  },
  tabEmptyContainer: {
    paddingVertical: theme.spacing.md,
  },
  headerStrip: {
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.md,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  headerInfo: {
    flex: 1,
    minWidth: 200,
  },
  actionButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  filterScrollWrap: {
    flexDirection: 'row',
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  section: {
    gap: theme.spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.xs,
  },
  sectionTitle: {
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  cardTitleCol: {
    flex: 1,
    minWidth: 240,
    gap: theme.spacing.xs,
  },
  titleWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  detailsBox: {
    backgroundColor: theme.colors.surfaceHighlight,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  detailLabel: {
    fontWeight: '600',
    minWidth: 90,
  },
  detailValue: {
    flex: 1,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  noEmailBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
  },
  emailTargetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  previewFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  previewStack: {
    gap: theme.spacing.md,
  },
  previewModeCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  previewModeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
});
