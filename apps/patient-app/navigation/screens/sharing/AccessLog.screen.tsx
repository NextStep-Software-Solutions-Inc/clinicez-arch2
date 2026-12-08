import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { format } from 'date-fns';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { AppIcon } from '@ui/Icon';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import ThemedText from '@ui/ThemedText';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { useClinicalEmpathyTheme } from 'constants/clinicalEmpathy';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { useAccessLog } from 'hooks/useSharing';
import { ApiError } from 'services/api/apiClient';
import { formatAccessActor } from 'services/sharing/presentation';

type Props = StaticScreenProps<{ grantId?: string } | undefined>;

const DATE_FORMAT = 'MMM d, yyyy h:mm a';

export default function AccessLogScreen({ route }: Props) {
  const grantId = route.params?.grantId;
  const patientId = usePatientId();
  const navigation = useNavigation<any>();
  const { colors, radii, sizes, spacing } = useAppTheme();
  const ce = useClinicalEmpathyTheme();
  const { isDesktop } = useScreenLayout();
  const { data, error, isLoading, isValidating, mutate } = useAccessLog(patientId, grantId);

  const items = data?.items ?? [];
  const totalCount = data?.totalCount ?? items.length;

  const summaryCard = (
    <View
      style={[
        styles.surfaceCard,
        ce.elevation.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.borderLight,
          borderWidth: sizes.borderWidth,
          borderRadius: radii.xl,
          padding: spacing.lg,
          gap: spacing.md,
        },
      ]}
    >
      <View style={[styles.summaryHeader, { gap: spacing.sm }]}>
        <View
          style={[
            styles.summaryIconBox,
            {
              backgroundColor: colors.primarySubtle,
              borderRadius: radii.full,
            },
          ]}
        >
          <AppIcon name="history" size={18} color="primaryText" />
        </View>
        <View style={styles.flex}>
          <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
            ACTIVITY SUMMARY
          </ThemedText>
          <ThemedText variant="h2" style={editorialType.metricValue}>
            {`${totalCount} ${totalCount === 1 ? 'event' : 'events'}`}
          </ThemedText>
        </View>
      </View>

      <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
        {grantId
          ? 'Filtered to the selected facility access grant.'
          : 'Includes all facilities and Health Pass scans, newest first.'}
      </ThemedText>

      <Button
        label={grantId ? 'Back to access list' : 'View who has access'}
        icon="shield"
        variant="outline"
        size="sm"
        shape="pill"
        onPress={() => navigation.navigate('Main', { screen: 'AccessGrantsScreen' })}
      />
    </View>
  );

  const timelineSection = (
    <View style={{ gap: spacing.sm }}>
      <View
        style={[
          styles.surfaceCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.borderLight,
            borderWidth: sizes.borderWidth,
            borderRadius: radii.xl,
          },
        ]}
      >
        {items.map((entry, index) => {
          const isLast = index === items.length - 1;
          return (
            <MotionCardEnter key={entry.id} index={index}>
              <View
                style={{
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.md,
                  gap: spacing.xs,
                  borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
                  borderBottomColor: colors.borderLight,
                }}
              >
                <View style={[styles.entryTop, { gap: spacing.sm }]}>
                  <ThemedText variant="bodyMedium" style={[styles.flex, editorialType.rowTitle]}>
                    {entry.facilityName ?? 'Unknown facility'}
                  </ThemedText>
                  <ThemedText variant="caption" color="textMuted">
                    {format(new Date(entry.at), DATE_FORMAT)}
                  </ThemedText>
                </View>

                <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                  {`${entry.action} · ${formatAccessActor(entry.actor)}`}
                </ThemedText>

                {entry.detail ? (
                  <ThemedText variant="small" color="textMuted" style={editorialType.subtitle}>
                    {entry.detail}
                  </ThemedText>
                ) : null}
              </View>
            </MotionCardEnter>
          );
        })}
      </View>

      {data && data.totalCount > items.length ? (
        <ThemedText variant="caption" color="textMuted">
          {`Showing the latest ${items.length} of ${data.totalCount} entries.`}
        </ThemedText>
      ) : null}
    </View>
  );

  return (
    <DetailScreenScaffold
      headerTitle="Access activity"
      headerSubtitle={grantId ? 'Selected grant activity' : 'Shared records audit trail'}
      maxWidth={isDesktop ? SCREEN_MAX_WIDTH.content : SCREEN_MAX_WIDTH.detail}
      onRefresh={() => void mutate()}
      refreshing={isValidating && !isLoading}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
          AUDIT TRAIL
        </ThemedText>
        <DetailHeroTitle style={editorialType.hero}>Access activity</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {grantId
            ? 'Everything this facility did with the access you granted.'
            : 'Every time a facility used access to your records, newest first.'}
        </ThemedText>
      </View>

      {isLoading ? (
        <View style={{ gap: spacing.md }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error && !data ? (
        <EmptyState
          centered
          icon="alert"
          title="Could not load activity"
          message={error instanceof ApiError ? error.firstMessage : 'Check your connection and pull down to retry.'}
          actionLabel="Retry"
          onActionPress={() => void mutate()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          centered
          icon="history"
          title="No activity yet"
          message="When a facility reads or imports your records, it is listed here."
        />
      ) : isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopSummaryCol}>{summaryCard}</View>
          <View style={styles.desktopTimelineCol}>{timelineSection}</View>
        </View>
      ) : (
        <View style={{ gap: spacing.lg }}>
          {summaryCard}
          {timelineSection}
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  desktopColumns: { flexDirection: 'row', alignItems: 'flex-start', width: '100%' },
  desktopSummaryCol: { flex: 4, minWidth: 260 },
  desktopTimelineCol: { flex: 8, minWidth: 0 },
  surfaceCard: { width: '100%', overflow: 'hidden' },
  summaryHeader: { flexDirection: 'row', alignItems: 'center' },
  summaryIconBox: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  entryTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' },
});
