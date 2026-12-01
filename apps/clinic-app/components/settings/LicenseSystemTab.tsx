import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  type BadgeVariant,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
} from '../ui';
import { theme } from '../../constants/theme';
import { FacilityLicenseStatus } from '../../services/clinicService';
import { InfoRow } from './common';

const LICENSE_STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  Active: { label: 'Active', variant: 'success' },
  ActivationRequired: { label: 'Activation required', variant: 'warning' },
  Expired: { label: 'Expired', variant: 'emergency' },
  Tampered: { label: 'Verification failed', variant: 'emergency' },
};

interface LicenseSystemTabProps {
  license: FacilityLicenseStatus | null;
  clinicName: string;
  activeStaffCount: number;
  maxStaffSeats: number | null;
  onOpenActivationModal: () => void;
  onRefreshLicense: () => Promise<void>;
}

export default function LicenseSystemTab({
  license,
  clinicName,
  activeStaffCount,
  maxStaffSeats,
  onOpenActivationModal,
}: LicenseSystemTabProps) {
  const licenseStatus = license
    ? LICENSE_STATUS[license.status] ?? { label: license.status, variant: 'neutral' as BadgeVariant }
    : null;
  const planTierLabel = license
    ? `${
        license.planTier
          ? `${license.planTier.charAt(0).toUpperCase()}${license.planTier.slice(1).toLowerCase()}`
          : 'Clinic'
      } Plan`
    : '';
  const consolidatedStatusLabel = licenseStatus
    ? `${planTierLabel} · ${licenseStatus.label}`
    : planTierLabel;
  const consolidatedStatusVariant: BadgeVariant = licenseStatus?.variant ?? 'primary';

  return (
    <View style={styles.container}>
      {/* Active Subscription */}
      <Card testID="license-system-tab">
        <CardHeader
          icon="fileBadge"
          title="Active Subscription"
          subtitle="Active subscription tier, staff seat limits, and license status"
          rightAction={
            <Button
              title="Update License Key"
              icon="key"
              variant="secondary"
              size="sm"
              onPress={onOpenActivationModal}
            />
          }
        />
        <CardContent>
          {license ? (
            <View style={styles.licenseDetails}>
              <View style={styles.badgeRow}>
                <Badge
                  label={consolidatedStatusLabel}
                  variant={consolidatedStatusVariant}
                  size="md"
                />
                {license.limits?.isOfflineCapable ? (
                  <Badge label="Offline Ready" variant="neutral" size="md" />
                ) : null}
              </View>

              <View style={styles.rows}>
                <InfoRow
                  label="Licensed Clinic"
                  value={license.clinicName || clinicName || 'Not configured'}
                />
                <InfoRow
                  label="Staff Seat Allocation"
                  value={
                    maxStaffSeats != null
                      ? `${activeStaffCount} of ${maxStaffSeats} seats used`
                      : `${activeStaffCount} active staff`
                  }
                  valueColor={
                    maxStaffSeats != null && activeStaffCount >= maxStaffSeats
                      ? theme.colors.emergencyText
                      : theme.colors.primary
                  }
                />
                {license.limits?.maxDailyEncounters != null ? (
                  <InfoRow
                    label="Daily Patient Consultations"
                    value={
                      license.limits.maxDailyEncounters >= 2147483647
                        ? 'Unlimited'
                        : `${license.limits.maxDailyEncounters} visits/day`
                    }
                  />
                ) : null}
                <InfoRow
                  label="Offline Access Window"
                  value={
                    license.limits?.isOfflineCapable
                      ? 'Up to 72 hours without internet'
                      : 'Requires active internet connection'
                  }
                  valueColor={license.limits?.isOfflineCapable ? theme.colors.successText : undefined}
                />
                {license.expiresAtUtc ? (
                  <InfoRow
                    label="License Expiration"
                    value={new Date(license.expiresAtUtc).toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}
                  />
                ) : (
                  <InfoRow label="License Validity" value="Perpetual" />
                )}
              </View>
            </View>
          ) : (
            <EmptyState
              icon="key"
              title="No Clinic License Active"
              description="Enter your clinic license key to activate clinical features and seat limits."
              actionTitle="Enter License Key"
              onAction={onOpenActivationModal}
            />
          )}
        </CardContent>
      </Card>

      {/* System Reliability & Security */}
      <Card>
        <CardHeader
          icon="shieldCheck"
          title="System Reliability & Security"
          subtitle="Built-in safeguards protecting clinic operations and patient records"
        />
        <CardContent>
          <View style={styles.rows}>
            <InfoRow
              label="Offline Support"
              value="Continues working during brief outages and syncs automatically"
            />
            <InfoRow
              label="Encrypted Backup"
              value="Protected clinic database with local workstation caching"
            />
            <InfoRow
              label="Verified Sign-In"
              value="Signed clinic licenses and encrypted staff sign-in protection"
            />
            <InfoRow
              label="Clinical Standards"
              value="PhilHealth YAKAP and electronic prescription ready"
            />
          </View>
        </CardContent>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  licenseDetails: {
    gap: theme.spacing.md,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.sm,
  },
  rows: {
    gap: theme.spacing.xs,
  },
});
