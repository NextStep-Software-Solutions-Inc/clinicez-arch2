import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import type { StaticScreenProps } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { eq } from 'drizzle-orm';
import { format } from 'date-fns';
import * as Clipboard from 'expo-clipboard';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import { editorialType } from 'constants/editorialTypography';
import { useBreakpoint } from 'hooks/useBreakpoint';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import { db } from '@db/index';
import { inboxMedicalCertificates, type InboxMedicalCertificate } from '@db/schema/inboxMedicalCertificates';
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

function validity(from: Date | null, to: Date | null): string | null {
  if (from && to) return `${format(from, DATE_FORMAT)} to ${format(to, DATE_FORMAT)}`;
  if (from) return `From ${format(from, DATE_FORMAT)}`;
  if (to) return `Until ${format(to, DATE_FORMAT)}`;
  return null;
}

export default function MedicalCertificateDetailScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { colors, spacing, radii } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const { refreshing, refresh } = useDocumentsPull();
  const [copiedLink, setCopiedLink] = useState(false);

  const { data: certificate, loaded } = useLocalQuery<InboxMedicalCertificate | null>(
    async () => {
      const [row] = await db
        .select()
        .from(inboxMedicalCertificates)
        .where(eq(inboxMedicalCertificates.id, id))
        .limit(1);
      return row && row.patientId === patientId ? row : null;
    },
    null,
    [id, patientId],
  );

  const pdfUrl = certificate && patientId
    ? buildClinicDocumentPdfUrl(patientId, 'medical-certificates', certificate.id)
    : null;
  const pdfFileName = buildClinicDocumentFilename('medical-certificates', certificate?.certificateNumber ?? id);
  const pdfActions = useDocumentPdfActions(pdfUrl, pdfFileName, getToken);
  const resolving = useSyncIfMissing(loaded, certificate !== null, id);

  if (!loaded || resolving) {
    return (
      <DetailScreenScaffold headerTitle="Medical Certificate" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <SkeletonCard />
        <SkeletonCard />
      </DetailScreenScaffold>
    );
  }

  if (!certificate) {
    return (
      <DetailScreenScaffold headerTitle="Medical Certificate" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <EmptyState
          centered
          icon="document"
          title="Certificate not found"
          message="It may have been removed. Pull down on your inbox or records to refresh."
        />
      </DetailScreenScaffold>
    );
  }

  const { verificationUrl } = certificate;

  const handleCopyLink = async () => {
    if (!verificationUrl) return;
    await Clipboard.setStringAsync(verificationUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const footerNode = verificationUrl ? (
    <View style={[styles.footerActions, { gap: spacing.sm }]}>
      <Button
        label={copiedLink ? 'Copied' : 'Copy link'}
        variant="outline"
        shape="pill"
        onPress={() => void handleCopyLink()}
        style={!isCompact ? styles.footerSecondaryBtn : styles.flex}
      />
      <Button
        label="Open verification"
        variant="primary"
        shape="pill"
        onPress={() => void Linking.openURL(verificationUrl)}
        style={!isCompact ? styles.footerPrimaryBtn : styles.flex}
      />
    </View>
  ) : undefined;

  const detailsSection = (
    <MotionCardEnter index={0}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Details</ThemedText>
        <View style={{ gap: spacing.xs }}>
          <ProfileReadOnlyField label="Issued by" value={certificate.issuerName} emptyText="Not specified" />
          <ProfileReadOnlyField label="Doctor" value={certificate.doctorName} emptyText="Not specified" />
          <ProfileReadOnlyField label="Doctor PRC licence" value={certificate.doctorPrcLicense} emptyText="Not specified" />
          <ProfileReadOnlyField
            label="Valid"
            value={validity(certificate.validFrom, certificate.validTo) ?? `Issued ${format(certificate.issuedAt, DATE_FORMAT)}`}
          />
          <ProfileReadOnlyField label="Diagnosis" value={certificate.diagnosis} markdown emptyText="Not specified" />
          <ProfileReadOnlyField label="Remarks" value={certificate.remarks} markdown emptyText="Not specified" />
        </View>
      </View>
    </MotionCardEnter>
  );

  const verificationSection = verificationUrl ? (
    <MotionCardEnter index={1}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <View style={{ gap: spacing.xxs }}>
          <ThemedText variant="h3" style={editorialType.sectionTitle}>Verification</ThemedText>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            Employers and schools can scan this code or open the verification link to confirm it is genuine.
          </ThemedText>
        </View>
        <View
          style={{
            alignItems: 'center',
            backgroundColor: colors.card,
            borderRadius: radii.xl,
            padding: spacing.lg,
          }}
        >
          <QrCodeView value={verificationUrl} accessibilityLabel="Certificate verification QR code" />
        </View>
      </View>
    </MotionCardEnter>
  ) : null;

  return (
    <>
    <DetailScreenScaffold
      headerTitle={certificate.purpose}
      headerSubtitle={`Certificate ${certificate.certificateNumber}`}
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        {certificate.restDays ? (
          <View style={{ flexDirection: 'row' }}>
            <Badge
              label={`${certificate.restDays} rest ${certificate.restDays === 1 ? 'day' : 'days'}`}
              tone="info"
              size="sm"
            />
          </View>
        ) : null}
        <DetailHeroTitle style={editorialType.hero}>{certificate.purpose}</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {`Certificate ${certificate.certificateNumber} · Issued ${format(certificate.issuedAt, DATE_FORMAT)}`}
        </ThemedText>
        <View style={[styles.pdfActionsRow, { gap: spacing.sm, marginTop: spacing.xs }]}>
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

      {isDesktop && verificationSection ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopPrimaryCol}>{detailsSection}</View>
          <View style={styles.desktopSideCol}>{verificationSection}</View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {detailsSection}
          {verificationSection}
        </View>
      )}
    </DetailScreenScaffold>

      <DocumentPdfPreviewModal
        visible={pdfActions.previewVisible}
        title={`Certificate ${certificate.certificateNumber}`}
        preview={pdfActions.preview}
        isLoading={pdfActions.isLoadingPreview}
        error={pdfActions.previewError}
        isDownloading={pdfActions.isDownloading}
        onClose={pdfActions.handleClosePreview}
        onDownload={() => void pdfActions.handleDownloadPdf()}
        onRetry={() => void pdfActions.handleViewPdf()}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopPrimaryCol: { flex: 7, minWidth: 0 },
  desktopSideCol: { flex: 5, minWidth: 280 },
  footerActions: { flexDirection: 'row', justifyContent: 'flex-end', width: '100%' },
  footerPrimaryBtn: { minWidth: 180 },
  footerSecondaryBtn: { minWidth: 140 },
  pdfActionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
