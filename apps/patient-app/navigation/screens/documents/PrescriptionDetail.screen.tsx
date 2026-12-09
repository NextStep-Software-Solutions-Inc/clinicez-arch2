import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { eq } from 'drizzle-orm';
import { format } from 'date-fns';
import * as Clipboard from 'expo-clipboard';
import { stripMarkdownSingleLine } from '@shared/safe';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import { ListRow } from '@ui/Primitives';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import { db } from '@db/index';
import { inboxPrescriptions, type InboxPrescription } from '@db/schema/inboxPrescriptions';
import QrCodeView from 'components/sharing/QrCodeView';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import { useBreakpoint } from 'hooks/useBreakpoint';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { useDocumentsPull, useLocalQuery, useSyncIfMissing } from 'hooks/useDocuments';
import { parsePrescriptionItems } from 'services/sync/documentMappers';
import {
  canDispenseElsewhere,
  formatAmount,
  prescriptionStageChip,
  shouldShowPrescriptionPharmacyFields,
  showPrescriptionClaimQr,
} from 'services/documents/presentation';
import {
  buildClinicDocumentFilename,
  buildClinicDocumentPdfUrl,
} from 'services/documents/documentPdfService';
import DocumentPdfPreviewModal, {
  useDocumentPdfActions,
} from 'components/documents/DocumentPdfPreviewModal';
import type { PrescriptionItemDto } from 'services/api/documentsApi';

type Props = StaticScreenProps<{ id: string }>;

const DATE_FORMAT = 'MMM d, yyyy h:mm a';

function itemSubtitle(item: PrescriptionItemDto): string {
  const parts = [`${item.dosage} ${item.form}`.trim(), item.sig];
  const duration = item.durationDays ? `${item.durationDays} days` : null;
  const remarks = item.remarks ? stripMarkdownSingleLine(item.remarks) : null;
  return [...parts, `Qty ${item.quantity}`, duration, remarks].filter(Boolean).join(' · ');
}

export default function PrescriptionDetailScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const navigation = useNavigation<any>();
  const { colors, spacing, radii } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const { refreshing, refresh } = useDocumentsPull();
  const [copiedLink, setCopiedLink] = useState(false);

  const { data: prescription, loaded } = useLocalQuery<InboxPrescription | null>(
    async () => {
      const [row] = await db.select().from(inboxPrescriptions).where(eq(inboxPrescriptions.id, id)).limit(1);
      return row && row.patientId === patientId ? row : null;
    },
    null,
    [id, patientId],
  );

  const pdfUrl = prescription && patientId
    ? buildClinicDocumentPdfUrl(patientId, 'prescriptions', prescription.id)
    : null;
  const pdfFileName = buildClinicDocumentFilename('prescriptions', prescription?.prescriptionNumber ?? id);
  const pdfActions = useDocumentPdfActions(pdfUrl, pdfFileName, getToken);
  const resolving = useSyncIfMissing(loaded, prescription !== null, id);

  if (!loaded || resolving) {
    return (
      <DetailScreenScaffold headerTitle="Prescription" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <SkeletonCard />
        <SkeletonCard />
      </DetailScreenScaffold>
    );
  }

  if (!prescription) {
    return (
      <DetailScreenScaffold headerTitle="Prescription" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <EmptyState
          centered
          icon="pill"
          title="Prescription not found"
          message="It may have been removed. Pull down on your inbox or records to refresh."
        />
      </DetailScreenScaffold>
    );
  }

  const stage = prescriptionStageChip(prescription.stage);
  const items = parsePrescriptionItems(prescription.itemsJson);
  const amount = formatAmount(prescription.quotedAmount, null);
  const pharmacy = prescription.externalPharmacyName ?? prescription.pharmacyName;
  const { verificationUrl } = prescription;
  const allowExternalDispense = canDispenseElsewhere(prescription.stage);
  const downstreamVisibility = shouldShowPrescriptionPharmacyFields(prescription.stage, {
    pharmacy,
    amount,
    receiptNumber: prescription.receiptNumber,
    dispensedAt: prescription.dispensedAt,
  });

  const handleCopyLink = async () => {
    if (!verificationUrl) return;
    await Clipboard.setStringAsync(verificationUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const footerNode =
    allowExternalDispense || verificationUrl ? (
      <View style={[styles.footerActions, { gap: spacing.sm }]}>
        {verificationUrl ? (
          <Button
            label={copiedLink ? 'Copied' : 'Copy verification link'}
            variant="outline"
            shape="pill"
            onPress={() => void handleCopyLink()}
            style={!isCompact ? styles.footerSecondaryBtn : styles.flex}
          />
        ) : null}
        {allowExternalDispense ? (
          <Button
            label="Dispensed elsewhere"
            variant="primary"
            shape="pill"
            fullWidth={isCompact && !verificationUrl}
            onPress={() =>
              navigation.navigate('Main', { screen: 'ExternalDispenseScreen', params: { id: prescription.id } })
            }
            style={!isCompact ? styles.footerPrimaryBtn : styles.flex}
          />
        ) : verificationUrl ? (
          <Button
            label="Open verification"
            variant="primary"
            shape="pill"
            onPress={() => void Linking.openURL(verificationUrl)}
            style={!isCompact ? styles.footerPrimaryBtn : styles.flex}
          />
        ) : null}
      </View>
    ) : undefined;

  const medicinesSection = (
    <MotionCardEnter index={0}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.sm,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>{`Medicines (${items.length})`}</ThemedText>
        {items.length === 0 ? (
          <ThemedText variant="small" color="textMuted" style={editorialType.subtitle}>
            No medicines listed.
          </ThemedText>
        ) : (
          <View>
            {items.map((item, index) => (
              <ListRow
                key={`${item.genericName}-${index}`}
                title={item.brandName ? `${item.genericName} (${item.brandName})` : item.genericName}
                subtitle={itemSubtitle(item)}
                divider={index < items.length - 1}
                style={{ paddingHorizontal: 0 }}
              />
            ))}
          </View>
        )}
      </View>
    </MotionCardEnter>
  );

  const detailsSection = (
    <MotionCardEnter index={1}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Prescription Details</ThemedText>
        <View style={{ gap: spacing.xs }}>
          <ProfileReadOnlyField label="Facility" value={prescription.orderingFacilityName} emptyText="Not specified" />
          <ProfileReadOnlyField label="Prescriber" value={prescription.prescriberName} emptyText="Not specified" />
          <ProfileReadOnlyField label="Prescriber PRC licence" value={prescription.prescriberPrcLicense} emptyText="Not specified" />
          <ProfileReadOnlyField label="Diagnosis" value={prescription.diagnosis} markdown emptyText="Not specified" />
          <ProfileReadOnlyField label="Instructions" value={prescription.instructions} markdown emptyText="Not specified" />
          {downstreamVisibility.showPharmacy ? (
            <ProfileReadOnlyField label="Pharmacy" value={pharmacy} emptyText="Not specified" />
          ) : null}
          {downstreamVisibility.showQuotedAmount ? (
            <ProfileReadOnlyField label="Quoted amount" value={amount} />
          ) : null}
          {downstreamVisibility.showReceiptNumber ? (
            <ProfileReadOnlyField label="Receipt number" value={prescription.receiptNumber} />
          ) : null}
          {downstreamVisibility.showDispensedAt ? (
            <ProfileReadOnlyField
              label="Dispensed"
              value={prescription.dispensedAt ? format(prescription.dispensedAt, DATE_FORMAT) : null}
            />
          ) : null}
        </View>
      </View>
    </MotionCardEnter>
  );

  const claimQrSection =
    showPrescriptionClaimQr(prescription.stage, prescription.claimToken) && prescription.claimToken ? (
      <MotionCardEnter index={2}>
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingTop: spacing.xl,
            gap: spacing.md,
          }}
        >
          <View style={{ gap: spacing.xxs }}>
            <ThemedText variant="h3" style={editorialType.sectionTitle}>Show this at the pharmacy</ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              The pharmacy scans this code to claim your prescription.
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
            <QrCodeView value={prescription.claimToken} accessibilityLabel="Prescription claim QR code" />
          </View>
        </View>
      </MotionCardEnter>
    ) : null;

  const verificationSection = verificationUrl ? (
    <MotionCardEnter index={3}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.sm,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Verification</ThemedText>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Anyone can use the verification link to confirm the prescription is genuine.
        </ThemedText>
        {allowExternalDispense ? (
          <View style={{ alignSelf: 'flex-start', marginTop: spacing.xs }}>
            <Button
              label="Open verification page"
              variant="outline"
              size="sm"
              shape="pill"
              onPress={() => void Linking.openURL(verificationUrl)}
            />
          </View>
        ) : null}
      </View>
    </MotionCardEnter>
  ) : null;

  return (
    <>
    <DetailScreenScaffold
      headerTitle={`Prescription ${prescription.prescriptionNumber}`}
      headerSubtitle={prescription.prescriberName}
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Badge label={stage.label} tone={stage.tone} size="sm" />
        </View>
        <DetailHeroTitle style={editorialType.hero}>{`Prescription ${prescription.prescriptionNumber}`}</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {`${prescription.prescriberName} · Issued ${format(prescription.issuedAt, DATE_FORMAT)}`}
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

      {isDesktop && (claimQrSection || verificationSection) ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={[styles.desktopPrimaryCol, { gap: spacing['2xl'] }]}>
            {medicinesSection}
            {detailsSection}
          </View>
          <View style={[styles.desktopSideCol, { gap: spacing['2xl'] }]}>
            {claimQrSection}
            {verificationSection}
          </View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {medicinesSection}
          {detailsSection}
          {claimQrSection}
          {verificationSection}
        </View>
      )}
    </DetailScreenScaffold>

      <DocumentPdfPreviewModal
        visible={pdfActions.previewVisible}
        title={`Prescription ${prescription.prescriptionNumber}`}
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
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', width: '100%' },
  footerPrimaryBtn: { minWidth: 190 },
  footerSecondaryBtn: { minWidth: 170 },
  pdfActionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
