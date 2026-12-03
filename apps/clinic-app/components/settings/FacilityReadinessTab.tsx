import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Card, CardContent, CardHeader, Skeleton, SkeletonList, Switch, type SwitchProps } from '../ui';
import { theme } from '../../constants/theme';
import {
  buildReadinessChecks,
  isLtoExpiryPast,
  validateDohLtoNumber,
} from './readiness/buildReadinessChecks';
import {
  useFacilityReadinessState,
  type FacilityReadinessTabProps,
} from './readiness/useFacilityReadinessState';
import ReadinessHeroCard from './readiness/ReadinessHeroCard';
import ReadinessChecklistCard from './readiness/ReadinessChecklistCard';
import DohLtoVerificationSection from './readiness/DohLtoVerificationSection';
import DirectoryPublishingControls, {
  DirectoryGovernanceBanners,
} from './readiness/DirectoryPublishingControls';

export { buildReadinessChecks, isLtoExpiryPast, validateDohLtoNumber };
export type { FacilityReadinessTabProps };

export type ToggleSwitchProps = SwitchProps;

export function ToggleSwitch(props: ToggleSwitchProps) {
  return <Switch {...props} />;
}

export default function FacilityReadinessTab(props: FacilityReadinessTabProps) {
  const { showSkeletons = false } = props;
  const state = useFacilityReadinessState(props);

  if (showSkeletons) {
    return (
      <View style={styles.container}>
        <Card style={styles.heroSkeletonCard}>
          <Skeleton height={80} radius={theme.radii.lg} />
        </Card>
        <Card>
          <CardHeader title="Facility Opening Checklist" icon="clipboardCheck" />
          <CardContent>
            <SkeletonList rows={5} rowHeight={56} />
          </CardContent>
        </Card>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {ReadinessHeroCard(state.heroProps)}
      {ReadinessChecklistCard(state.checklistProps)}

      <Card testID="readiness-directory-publishing">
        <CardHeader
          title="Online Presence & Patient Directory"
          subtitle="Verify your DOH License to Operate and manage patient directory visibility."
          icon="globe"
          rightAction={
            <Badge
              label={state.verificationBadge.label}
              variant={state.verificationBadge.variant}
              size="sm"
              icon={state.verificationBadge.icon}
            />
          }
        />
        <CardContent>
          {DirectoryGovernanceBanners(state.bannersProps)}
          {DohLtoVerificationSection(state.ltoSectionProps)}
          {DirectoryPublishingControls(state.publishingControlsProps)}
        </CardContent>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  heroSkeletonCard: {
    padding: theme.spacing.lg,
    borderRadius: theme.radii.lg,
  },
});
