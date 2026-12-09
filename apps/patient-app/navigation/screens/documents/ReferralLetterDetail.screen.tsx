import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import type { StaticScreenProps } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { eq } from 'drizzle-orm';
import { format } from 'date-fns';
import * as Clipboard from 'expo-clipboard';
import ThemedText from '@ui/ThemedText';
import Badge, { type BadgeTone } from '@ui/Badge';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import { editorialType } from 'constants/editorialTypography';
import { useBreakpoint } from 'hooks/useBreakpoint';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import { db } from '@db/index';
import { inboxReferralLetters, type InboxReferralLetter } from '@db/schema/inboxReferralLetters';
import QrCodeView from 'components/sharing/QrCodeView';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { useDocumentsPull, useLocalQuery, useSyncIfMissing } from 'hooks/useDocuments';
import {
  buildClinicDocumentFilename,
  buildClinicDocumentPdfUrl,
} from 'services/documents/documentPdfService';
import DocumentPdfPreviewModal, {
  useDocumentPdfActions,
} from 'components/documents/DocumentPdfPreviewModal';

type Props = StaticScreenProps<{ id: string }>;

const DATE_FORMAT = 'MMM d, yyyy';
const DATETIME_FORMAT = 'MMM d, yyyy h:mm a';

function urgencyTone(urgency: string): BadgeTone {
  const normalized = urgency.trim().toLowerCase();
  if (normalized === 'emergent') return 'danger';
  if (normalized === 'urgent') return 'warning';
  return 'info';
}

export default function ReferralLetterDetailScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { colors, spacing, radii } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const { refreshing, refresh } = useDocumentsPull();
  const [copiedUrl, setCopiedUrl] = useState(false);

  const { data: referral, loaded } = useLocalQuery<InboxReferralLetter | null>(
    async () => {
      const [row] = await db
        .select()
        .from(inboxReferralLetters)
        .where(eq(inboxReferralLetters.id, id))
        .limit(1);
      return row && row.patientId === patientId ? row : null;
    },
    null,
    [id, patientId],
  );

  const pdfUrl =
    referral && patientId
      ? buildClinicDocumentPdfUrl(patientId, 'referral-letters', referral.id)
      : null;
  const pdfFileName = buildClinicDocumentFilename('referral-letters', referral?.referralNumber);
  const pdfActions = useDocumentPdfActions(pdfUrl, pdfFileName, getToken);
  const resolving = useSyncIfMissing(loaded, referral !== null, id);

  if (loaded && !resolving && !referral) {
    return (
      <DetailScreenScaffold headerTitle="Referral letter" refreshing={refreshing} onRefresh={() => void refresh()}>
        <EmptyState
          icon="document"
          title="Referral letter not found"
          message="This referral letter is not in your synced inbox."
        />
      </DetailScreenScaffold>
    );
  }

  const verificationUrl = referral?.verificationUrl ?? null;

  const copyLink = async () => {
    if (!verificationUrl) return;
    await Clipboard.setStringAsync(verificationUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <DetailScreenScaffold
      headerTitle={referral ? `Referral ${referral.referralNumber}` : 'Referral letter'}
      headerSubtitle={referral?.issuerName}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      {!referral ? (
        <View style={{ marginTop: spacing.sm }}>
          <SkeletonCard />
        </View>
      ) : (
        <View style={{ gap: spacing.lg }}>
          <View style={[styles.hero, { gap: spacing.xs }]}>
            <View style={[styles.badgeRow, { gap: spacing.xs }]}>
              <Badge label={referral.urgency || 'Routine'} tone={urgencyTone(referral.urgency)} />
              <Badge label={referral.referredDepartment} tone="neutral" />
            </View>
            <DetailHeroTitle style={editorialType.hero}>
              {referral.referredToFacility}
            </DetailHeroTitle>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {`Referral ${referral.referralNumber} · Issued ${format(referral.issuedAt, DATETIME_FORMAT)}`}
            </ThemedText>
            <View style={[styles.pdfActions, { gap: spacing.sm, marginTop: spacing.xs }]}>
              <Button
                label="View PDF"
                icon="eye"
                variant="outline"
                size="sm"
                shape="pill"
                loading={pdfActions.isLoadingPreview}
                onPress={() => void pdfActions.handleViewPdf()}
              />
              <Button
                label="Download PDF"
                icon="download"
                variant="outline"
                size="sm"
                shape="pill"
                loading={pdfActions.isDownloading}
                onPress={() => void pdfActions.handleDownloadPdf()}
              />
            </View>
          </View>

          <MotionCardEnter index={0}>
            <View
              style={[
                styles.detailsGroup,
                {
                  borderRadius: radii.lg,
                  backgroundColor: colors.card,
                  padding: spacing.lg,
                  gap: spacing.xs,
                },
              ]}
            >
              <ThemedText variant="h3" style={[editorialType.sectionTitle, { marginBottom: spacing.xs }]}>
                Referral Details
              </ThemedText>
              <ProfileReadOnlyField label="Referring facility" value={referral.issuerName} />
              <ProfileReadOnlyField label="Referring clinician" value={referral.referringDoctorName} />
              <ProfileReadOnlyField
                label="PRC licence"
                value={referral.referringDoctorPrcLicense}
                emptyText="Not specified"
              />
              <ProfileReadOnlyField label="Referred to facility" value={referral.referredToFacility} />
              <ProfileReadOnlyField label="Department / specialty" value={referral.referredDepartment} />
              <ProfileReadOnlyField
                label="Referred to clinician"
                value={referral.referredToDoctor}
                emptyText="Any attending specialist"
              />
              <ProfileReadOnlyField
                label="Referral date"
                value={format(referral.referralDate, DATE_FORMAT)}
              />
            </View>
          </MotionCardEnter>

          <MotionCardEnter index={1}>
            <View
              style={[
                styles.detailsGroup,
                {
                  borderRadius: radii.lg,
                  backgroundColor: colors.card,
                  padding: spacing.lg,
                  gap: spacing.xs,
                },
              ]}
            >
              <ThemedText variant="h3" style={[editorialType.sectionTitle, { marginBottom: spacing.xs }]}>
                Clinical Information
              </ThemedText>
              <ProfileReadOnlyField label="Reason for referral" value={referral.reasonForReferral} markdown />
              <ProfileReadOnlyField label="Provisional diagnosis" value={referral.provisionalDiagnosis} markdown />
              <ProfileReadOnlyField label="Clinical summary" value={referral.clinicalSummary} markdown />
              <ProfileReadOnlyField
                label="Current medications"
                value={referral.currentMedications}
                emptyText="None recorded"
                markdown
              />
              <ProfileReadOnlyField
                label="Attached diagnostics"
                value={referral.attachedDiagnostics}
                emptyText="None attached"
                markdown
              />
            </View>
          </MotionCardEnter>

          {verificationUrl ? (
            <MotionCardEnter index={2}>
              <View
                style={[
                  styles.verifyCard,
                  {
                    borderRadius: radii.lg,
                    backgroundColor: colors.surfaceSubtle,
                    padding: spacing.lg,
                    gap: spacing.md,
                  },
                ]}
              >
                <ThemedText variant="h3" style={[styles.center, editorialType.sectionTitle]}>
                  Scan to verify referral
                </ThemedText>
                <ThemedText variant="small" color="textSecondary" style={[styles.center, editorialType.subtitle]}>
                  {`The receiving clinic can scan this code or open the link below to verify ${referral.referralNumber} is genuine.`}
                </ThemedText>
                <QrCodeView
                  value={verificationUrl}
                  size={isCompact ? 168 : 200}
                  accessibilityLabel={`Verification QR code for referral ${referral.referralNumber}`}
                />
                <View style={[styles.verifyActions, { gap: spacing.sm }]}>
                  <Button
                    label={copiedUrl ? 'Link copied' : 'Copy verification link'}
                    icon="copy"
                    variant="outline"
                    shape="pill"
                    onPress={copyLink}
                  />
                  <Button
                    label="Open verification page"
                    variant="ghost"
                    shape="pill"
                    onPress={() => void Linking.openURL(verificationUrl)}
                  />
                </View>
              </View>
            </MotionCardEnter>
          ) : null}
        </View>
      )}

      <DocumentPdfPreviewModal
        visible={pdfActions.previewVisible}
        title={referral ? `Referral ${referral.referralNumber}` : 'Referral letter'}
        preview={pdfActions.preview}
        isLoading={pdfActions.isLoadingPreview}
        error={pdfActions.previewError}
        isDownloading={pdfActions.isDownloading}
        onClose={pdfActions.handleClosePreview}
        onDownload={() => void pdfActions.handleDownloadPdf()}
        onRetry={() => void pdfActions.handleViewPdf()}
      />
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  hero: { marginTop: 4 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  pdfActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  detailsGroup: {},
  verifyCard: { alignItems: 'center' },
  center: { textAlign: 'center' },
  verifyActions: { alignSelf: 'stretch' },
});
