import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { StaticScreenProps } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { eq } from 'drizzle-orm';
import { format } from 'date-fns';
import { Image } from 'expo-image';
import ThemedText from '@ui/ThemedText';
import MarkdownText from '@ui/MarkdownText';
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
import { inboxLabResults, type InboxLabResult } from '@db/schema/inboxLabResults';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { useDocumentsPull, useLocalQuery, useSyncIfMissing } from 'hooks/useDocuments';
import { parseObservations } from 'services/sync/documentMappers';
import {
  fileKindFromUrl,
  isAbnormalFlag,
  provenanceBadge,
  verificationBadge,
} from 'services/documents/presentation';
import {
  buildClinicDocumentFilename,
  buildClinicDocumentPdfUrl,
  prepareAuthenticatedDocumentPreview,
  resolveAuthenticatedDocumentUrl,
} from 'services/documents/documentPdfService';
import DocumentPdfPreviewModal, {
  useDocumentPdfActions,
} from 'components/documents/DocumentPdfPreviewModal';
import type { LabObservationDto } from 'services/api/documentsApi';

type Props = StaticScreenProps<{ id: string }>;

const DATE_FORMAT = 'MMM d, yyyy h:mm a';
const IMAGE_ASPECT_RATIO = 3 / 4;

function groupByPanel(observations: LabObservationDto[]): { panel: string; rows: LabObservationDto[] }[] {
  const groups = new Map<string, LabObservationDto[]>();
  for (const observation of observations) {
    const rows = groups.get(observation.panel) ?? [];
    rows.push(observation);
    groups.set(observation.panel, rows);
  }
  return [...groups].map(([panel, rows]) => ({ panel, rows }));
}

export default function LabResultDetailScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const { refreshing, refresh } = useDocumentsPull();
  const [imagePreviewUri, setImagePreviewUri] = useState<string | null>(null);

  const { data: result, loaded } = useLocalQuery<InboxLabResult | null>(
    async () => {
      const [row] = await db.select().from(inboxLabResults).where(eq(inboxLabResults.id, id)).limit(1);
      return row && row.patientId === patientId ? row : null;
    },
    null,
    [id, patientId],
  );

  const rawFileUrl = result?.fileUrl ?? null;
  const fileKind = rawFileUrl ? fileKindFromUrl(rawFileUrl) : 'pdf';
  const authenticatedFileUrl = rawFileUrl
    ? resolveAuthenticatedDocumentUrl(rawFileUrl)
    : result && patientId
      ? buildClinicDocumentPdfUrl(patientId, 'lab-results', result.id)
      : null;
  const downloadFileName = buildClinicDocumentFilename(
    'lab-results',
    result?.title ?? id,
    fileKind === 'image' ? 'jpg' : 'pdf',
  );
  const pdfActions = useDocumentPdfActions(authenticatedFileUrl, downloadFileName, getToken);
  const resolving = useSyncIfMissing(loaded, result !== null, id);

  useEffect(() => {
    if (!rawFileUrl || fileKind !== 'image' || !authenticatedFileUrl) {
      setImagePreviewUri(null);
      return;
    }

    let cancelled = false;
    let revokeFn: (() => void) | undefined;

    prepareAuthenticatedDocumentPreview({
      url: authenticatedFileUrl,
      fileName: downloadFileName,
      getToken,
    })
      .then((prepared) => {
        if (cancelled) {
          prepared.revoke?.();
          return;
        }
        revokeFn = prepared.revoke;
        setImagePreviewUri(prepared.uri);
      })
      .catch(() => {
        if (!cancelled) setImagePreviewUri(null);
      });

    return () => {
      cancelled = true;
      revokeFn?.();
    };
  }, [authenticatedFileUrl, downloadFileName, fileKind, getToken, rawFileUrl]);

  if (!loaded || resolving) {
    return (
      <DetailScreenScaffold headerTitle="Lab Result" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <SkeletonCard />
        <SkeletonCard />
      </DetailScreenScaffold>
    );
  }

  if (!result) {
    return (
      <DetailScreenScaffold headerTitle="Lab Result" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <EmptyState
          centered
          icon="lab"
          title="Result not found"
          message="It may have been removed. Pull down on your inbox or records to refresh."
        />
      </DetailScreenScaffold>
    );
  }

  const provenance = provenanceBadge(result.source);
  const verification = verificationBadge(result.verification, result.remarks);
  const groups = groupByPanel(parseObservations(result.observationsJson));

  const footerNode = authenticatedFileUrl ? (
    <View style={[styles.footerActions, { gap: spacing.sm }]}>
      <Button
        label={fileKind === 'image' ? 'View file' : 'View PDF'}
        icon="eye"
        variant="outline"
        shape="pill"
        loading={pdfActions.isLoadingPreview}
        onPress={() => void pdfActions.handleViewPdf()}
        style={!isCompact ? styles.footerSecondaryBtn : styles.flex}
      />
      <Button
        label={fileKind === 'image' ? 'Download file' : 'Download PDF'}
        icon="download"
        variant="primary"
        shape="pill"
        loading={pdfActions.isDownloading}
        onPress={() => void pdfActions.handleDownloadPdf()}
        style={!isCompact ? styles.footerPrimaryBtn : styles.flex}
      />
    </View>
  ) : undefined;

  const impressionSection = result.impression ? (
    <MotionCardEnter index={0}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Clinical Impression</ThemedText>
        <ProfileReadOnlyField label="Impression" value={result.impression} markdown />
      </View>
    </MotionCardEnter>
  ) : null;

  const observationsSection =
    groups.length > 0 ? (
      <MotionCardEnter index={1}>
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingTop: spacing.xl,
            gap: spacing.lg,
          }}
        >
          <ThemedText variant="h3" style={editorialType.sectionTitle}>Results</ThemedText>
          <View style={{ gap: spacing.xl }}>
            {groups.map((group) => (
              <View key={group.panel}>
                <ThemedText variant="smallMedium" color="textSecondary" style={{ marginBottom: spacing.xs }}>
                  {group.panel}
                </ThemedText>
                <View style={[styles.tableRow, { paddingBottom: spacing.xs, gap: spacing.sm }]}>
                  <ThemedText variant="captionMedium" color="textMuted" style={[editorialType.eyebrow, styles.nameCol]}>
                    Test
                  </ThemedText>
                  <ThemedText variant="captionMedium" color="textMuted" style={[editorialType.eyebrow, styles.valueCol]}>
                    Value
                  </ThemedText>
                  <ThemedText variant="captionMedium" color="textMuted" style={[editorialType.eyebrow, styles.rangeCol]}>
                    Reference
                  </ThemedText>
                </View>
                {group.rows.map((row, index) => {
                  const abnormal = isAbnormalFlag(row.flag);
                  return (
                    <View
                      key={`${row.name}-${index}`}
                      style={[
                        styles.tableRow,
                        {
                          paddingVertical: spacing.sm,
                          gap: spacing.sm,
                          borderTopWidth: sizes.borderWidth,
                          borderTopColor: colors.borderLight,
                        },
                      ]}
                    >
                      <ThemedText variant="body" style={styles.nameCol}>
                        {row.name}
                      </ThemedText>
                      <ThemedText
                        variant={abnormal ? 'bodyMedium' : 'body'}
                        color={abnormal ? 'emergency' : 'text'}
                        style={styles.valueCol}
                      >
                        {`${row.value} ${row.unit}`.trim()}
                        {abnormal ? ` (${row.flag})` : ''}
                      </ThemedText>
                      <ThemedText variant="small" color="textMuted" style={styles.rangeCol}>
                        {row.referenceRange || '—'}
                      </ThemedText>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </MotionCardEnter>
    ) : null;

  const attachedPreviewSection =
    rawFileUrl && fileKind === 'image' && imagePreviewUri ? (
      <MotionCardEnter index={2}>
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingTop: spacing.xl,
            gap: spacing.md,
          }}
        >
          <ThemedText variant="h3" style={editorialType.sectionTitle}>Attached file</ThemedText>
          <Image
            source={{ uri: imagePreviewUri }}
            contentFit="contain"
            accessibilityLabel={`${result.title} attachment`}
            style={{
              width: '100%',
              aspectRatio: IMAGE_ASPECT_RATIO,
              borderRadius: radii.lg,
              backgroundColor: colors.surfaceSubtle,
            }}
          />
        </View>
      </MotionCardEnter>
    ) : null;

  const hasRightCol = Boolean(impressionSection || attachedPreviewSection);

  return (
    <>
    <DetailScreenScaffold
      headerTitle={result.title}
      headerSubtitle={result.laboratoryName}
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Badge label={provenance.label} tone={provenance.tone} size="sm" />
          <Badge label={verification.label} tone={verification.tone} size="sm" />
          {result.isCritical ? <Badge label="Critical" tone="danger" icon="alert" size="sm" /> : null}
        </View>
        <DetailHeroTitle style={editorialType.hero}>{result.title}</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {`${result.laboratoryName} · ${format(result.resultedAt, DATE_FORMAT)}`}
        </ThemedText>
        {verification.detail ? (
          <MarkdownText size="small" compact color="textSecondary">
            {verification.detail}
          </MarkdownText>
        ) : null}
        {result.reviewedByName ? (
          <ThemedText variant="caption" color="textMuted">
            {`Reviewed by ${result.reviewedByName}${result.reviewedAt ? ` · ${format(result.reviewedAt, DATE_FORMAT)}` : ''}`}
          </ThemedText>
        ) : null}
      </View>

      {isDesktop && observationsSection && hasRightCol ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={[styles.desktopPrimaryCol, { gap: spacing['2xl'] }]}>
            {observationsSection}
          </View>
          <View style={[styles.desktopSideCol, { gap: spacing['2xl'] }]}>
            {impressionSection}
            {attachedPreviewSection}
          </View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {impressionSection}
          {observationsSection}
          {attachedPreviewSection}
        </View>
      )}
    </DetailScreenScaffold>

      <DocumentPdfPreviewModal
        visible={pdfActions.previewVisible}
        title={result.title}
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
  tableRow: { flexDirection: 'row', alignItems: 'flex-start' },
  nameCol: { flex: 3, minWidth: 0 },
  valueCol: { flex: 2, minWidth: 0 },
  rangeCol: { flex: 2, minWidth: 0 },
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopPrimaryCol: { flex: 7, minWidth: 0 },
  desktopSideCol: { flex: 5, minWidth: 280 },
  flex: { flex: 1, minWidth: 0 },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', width: '100%' },
  footerPrimaryBtn: { minWidth: 180 },
  footerSecondaryBtn: { minWidth: 160 },
});
