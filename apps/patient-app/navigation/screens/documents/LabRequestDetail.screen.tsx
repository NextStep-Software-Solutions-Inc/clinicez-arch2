import { StyleSheet, View } from 'react-native';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { desc, eq } from 'drizzle-orm';
import { format } from 'date-fns';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import { ListRow } from '@ui/Primitives';
import { editorialType } from 'constants/editorialTypography';
import { useBreakpoint } from 'hooks/useBreakpoint';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import { db } from '@db/index';
import { inboxLabRequests, type InboxLabRequest } from '@db/schema/inboxLabRequests';
import { inboxLabResults, type InboxLabResult } from '@db/schema/inboxLabResults';
import Timeline from 'components/documents/Timeline';
import QrCodeView from 'components/sharing/QrCodeView';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { useDocumentsPull, useLocalQuery } from 'hooks/useDocuments';
import { parseLabRequestItems } from 'services/sync/documentMappers';
import {
  canUploadLabResult,
  formatAmount,
  labStageChip,
  labTimeline,
  paymentChip,
  provenanceBadge,
  showLabClaimQr,
} from 'services/documents/presentation';

type Props = StaticScreenProps<{ id: string }>;

interface LabRequestView {
  request: InboxLabRequest | null;
  results: InboxLabResult[];
}

const EMPTY_VIEW: LabRequestView = { request: null, results: [] };
const DATE_FORMAT = 'MMM d, yyyy h:mm a';

export default function LabRequestDetailScreen({ route }: Props) {
  const { id } = route.params;
  const patientId = usePatientId();
  const navigation = useNavigation<any>();
  const { colors, spacing, radii } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const { refreshing, refresh } = useDocumentsPull();

  const { data, loaded } = useLocalQuery<LabRequestView>(
    async () => {
      const [request] = await db
        .select()
        .from(inboxLabRequests)
        .where(eq(inboxLabRequests.id, id))
        .limit(1);
      if (!request || request.patientId !== patientId) return EMPTY_VIEW;
      const results = await db
        .select()
        .from(inboxLabResults)
        .where(eq(inboxLabResults.requisitionId, request.requisitionId))
        .orderBy(desc(inboxLabResults.resultedAt));
      return { request, results };
    },
    EMPTY_VIEW,
    [id, patientId],
  );

  const { request, results } = data;

  if (!loaded) {
    return (
      <DetailScreenScaffold headerTitle="Lab Request" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <SkeletonCard />
        <SkeletonCard />
      </DetailScreenScaffold>
    );
  }

  if (!request) {
    return (
      <DetailScreenScaffold headerTitle="Lab Request" alwaysShowHeaderTitle maxWidth={isDesktop ? 1040 : 760}>
        <EmptyState
          centered
          icon="lab"
          title="Lab request not found"
          message="It may have been removed. Pull down on your inbox or records to refresh."
        />
      </DetailScreenScaffold>
    );
  }

  const stage = labStageChip(request.stage);
  const payment = paymentChip(request.paymentStatus);
  const amount = formatAmount(request.quotedAmount, request.currency);
  const items = parseLabRequestItems(request.itemsJson);
  const allowUpload = canUploadLabResult(request.stage);

  const footerNode = allowUpload ? (
    <View style={styles.footerActions}>
      <Button
        label="Upload result"
        variant="primary"
        shape="pill"
        fullWidth={isCompact}
        onPress={() =>
          navigation.navigate('Main', { screen: 'UploadLabResultScreen', params: { id: request.id } })
        }
        style={!isCompact ? styles.footerPrimaryBtn : undefined}
      />
    </View>
  ) : undefined;

  const progressSection = (
    <MotionCardEnter index={0}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.md,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Progress</ThemedText>
        <Timeline steps={labTimeline(request.stage, request.paymentRequired)} />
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
        <ThemedText variant="h3" style={editorialType.sectionTitle}>Details</ThemedText>
        <View style={{ gap: spacing.xs }}>
          <ProfileReadOnlyField label="Laboratory" value={request.laboratoryName} />
          <ProfileReadOnlyField label="Quoted amount" value={amount} />
          <ProfileReadOnlyField label="Accession number" value={request.accessionNumber} />
          <ProfileReadOnlyField label="Reason" value={request.reason} markdown />
        </View>
      </View>
    </MotionCardEnter>
  );

  const testsSection = (
    <MotionCardEnter index={2}>
      <View
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          paddingTop: spacing.xl,
          gap: spacing.sm,
        }}
      >
        <ThemedText variant="h3" style={editorialType.sectionTitle}>{`Requested tests (${items.length})`}</ThemedText>
        {items.length === 0 ? (
          <ThemedText variant="small" color="textMuted" style={editorialType.subtitle}>
            No tests listed.
          </ThemedText>
        ) : (
          <View>
            {items.map((item, index) => (
              <ListRow
                key={`${item.code}-${index}`}
                title={item.name}
                subtitle={item.category}
                divider={index < items.length - 1}
                style={{ paddingHorizontal: 0 }}
              />
            ))}
          </View>
        )}
      </View>
    </MotionCardEnter>
  );

  const claimQrSection =
    showLabClaimQr(request.stage, request.claimToken) && request.claimToken ? (
      <MotionCardEnter index={3}>
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingTop: spacing.xl,
            gap: spacing.md,
          }}
        >
          <View style={{ gap: spacing.xxs }}>
            <ThemedText variant="h3" style={editorialType.sectionTitle}>Show this at the lab</ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              The lab scans this code to claim your request. It stays valid until completed.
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
            <QrCodeView value={request.claimToken} accessibilityLabel="Lab request claim QR code" />
          </View>
        </View>
      </MotionCardEnter>
    ) : null;

  const linkedResultsSection =
    results.length > 0 ? (
      <MotionCardEnter index={4}>
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.borderLight,
            paddingTop: spacing.xl,
            gap: spacing.sm,
          }}
        >
          <ThemedText variant="h3" style={editorialType.sectionTitle}>{`Results (${results.length})`}</ThemedText>
          <View>
            {results.map((result, index) => (
              <ListRow
                key={result.id}
                title={result.title}
                subtitle={`${provenanceBadge(result.source).label} · ${format(result.resultedAt, DATE_FORMAT)}`}
                chevron
                divider={index < results.length - 1}
                style={{ paddingHorizontal: 0 }}
                onPress={() =>
                  navigation.navigate('Main', { screen: 'LabResultDetailScreen', params: { id: result.id } })
                }
              />
            ))}
          </View>
        </View>
      </MotionCardEnter>
    ) : null;

  return (
    <DetailScreenScaffold
      headerTitle={request.title}
      headerSubtitle={request.orderingFacilityName ?? 'Accredited Facility'}
      maxWidth={isDesktop ? 1040 : 760}
      footer={footerNode}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Badge label={stage.label} tone={stage.tone} size="sm" />
          <Badge label={payment.label} tone={payment.tone} size="sm" />
          {request.urgency ? <Badge label={request.urgency} tone="warning" size="sm" /> : null}
        </View>
        <DetailHeroTitle style={editorialType.hero}>{request.title}</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {`${request.orderingFacilityName ?? 'Unknown facility'} · Issued ${format(request.issuedAt, DATE_FORMAT)}`}
        </ThemedText>
      </View>

      {isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={[styles.desktopPrimaryCol, { gap: spacing['2xl'] }]}>
            {progressSection}
            {testsSection}
            {linkedResultsSection}
          </View>
          <View style={[styles.desktopSideCol, { gap: spacing['2xl'] }]}>
            {detailsSection}
            {claimQrSection}
          </View>
        </View>
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {progressSection}
          {detailsSection}
          {testsSection}
          {claimQrSection}
          {linkedResultsSection}
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopPrimaryCol: { flex: 7, minWidth: 0 },
  desktopSideCol: { flex: 5, minWidth: 280 },
  footerActions: { flexDirection: 'row', justifyContent: 'flex-end', width: '100%' },
  footerPrimaryBtn: { minWidth: 190 },
});
