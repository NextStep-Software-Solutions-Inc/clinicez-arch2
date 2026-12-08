import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppIcon } from '../ui/Icon';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import type { PatientHealthPassDto } from '../../services/api/homeApi';

export interface HealthPassCardProps {
  healthPass: PatientHealthPassDto;
  onViewCardPress: () => void;
  onBloodTypePress?: () => void;
}

function HealthPassCardComponent({
  healthPass,
  onViewCardPress,
  onBloodTypePress,
}: HealthPassCardProps) {
  const { colors, typography, radii, spacing, elevation } = useClinicalEmpathyTheme();

  return (
    <LinearGradient
      colors={[colors.primaryGradientStart, colors.primaryGradientEnd]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        styles.card,
        elevation.card,
        {
          borderRadius: radii.xl,
          padding: spacing.base,
          gap: spacing.sm,
        },
      ]}
    >
      <View style={[styles.topRow, { gap: spacing.sm }]}>
        <View
          style={[
            styles.waveBadge,
            {
              backgroundColor: colors.glassWaveBg,
              borderRadius: radii.md,
            },
          ]}
        >
          <AppIcon name="qrCode" size={18} color={colors.onPrimary} />
        </View>
        <View style={styles.brandStack}>
          <Text style={[typography.overline, { color: colors.healthPassMuted }]}>
            CLINIC EZ HEALTH PASS
          </Text>
        </View>
      </View>

      <View style={{ gap: spacing.sm }}>
        <Text
          numberOfLines={1}
          style={[typography.headlineMd, { color: colors.onPrimary }]}
        >
          {healthPass.fullName}
        </Text>

        <View style={[styles.pillsRow, { gap: spacing.sm }]}>
          <View
            style={[
              styles.idPill,
              {
                backgroundColor: colors.onPrimary,
                borderRadius: radii.full,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.xs,
              },
            ]}
          >
            <Text style={[typography.labelSm, { color: colors.primaryDeep }]}>
              {healthPass.clinicEzId}
            </Text>
          </View>

          <Pressable
            onPress={onBloodTypePress}
            disabled={!onBloodTypePress}
            accessibilityRole={onBloodTypePress ? 'button' : 'text'}
            accessibilityLabel={
              healthPass.bloodGroupDisplay
                ? `Blood Type: ${healthPass.bloodGroupDisplay}`
                : 'Add blood type in health profile'
            }
            style={({ pressed }) => [
              styles.bloodPill,
              {
                backgroundColor: colors.glassPillBg,
                borderColor: colors.glassPillBorder,
                borderRadius: radii.full,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.xs,
                gap: spacing.xs,
                opacity: onBloodTypePress && pressed ? 0.78 : 1,
              },
            ]}
          >
            <AppIcon name="droplet" size={12} color={colors.mintAvatarBg} />
            <Text style={[typography.labelSm, { color: colors.healthPassMuted }]}>
              Blood Type:{' '}
              <Text style={[typography.labelSm, { color: colors.mintAvatarBg }]}>
                {healthPass.bloodGroupDisplay ?? 'Not added'}
              </Text>
            </Text>
          </Pressable>
        </View>
      </View>

      <View
        style={[
          styles.bottomRow,
          {
            marginTop: spacing.xs,
            gap: spacing.sm,
          },
        ]}
      >
        <View style={[styles.terminalHint, { gap: spacing.xs }]}>
          <AppIcon name="shieldCheck" size={14} color={colors.healthPassMuted} />
          <Text
            numberOfLines={2}
            style={[typography.bodySm, styles.hintText, { color: colors.healthPassMuted }]}
          >
            Scan to share your records and skip clinic intake forms
          </Text>
        </View>

        <Pressable
          onPress={onViewCardPress}
          accessibilityRole="button"
          accessibilityLabel="Share Health Pass QR"
          style={({ pressed }) => [
            styles.viewCardBtn,
            {
              backgroundColor: colors.onPrimary,
              borderRadius: radii.full,
              paddingHorizontal: spacing.base,
              paddingVertical: spacing.sm,
              gap: spacing.xs,
              opacity: pressed ? 0.88 : 1,
            },
          ]}
        >
          <Text style={[typography.labelMd, { color: colors.primary }]}>Share QR</Text>
          <AppIcon name="forward" size={14} color={colors.primary} />
        </Pressable>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    overflow: 'hidden',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  waveBadge: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandStack: {
    justifyContent: 'center',
  },
  pillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  idPill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  bloodPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  terminalHint: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  hintText: {
    flex: 1,
  },
  viewCardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
  },
});

export const HealthPassCard = memo(HealthPassCardComponent);
export default HealthPassCard;
