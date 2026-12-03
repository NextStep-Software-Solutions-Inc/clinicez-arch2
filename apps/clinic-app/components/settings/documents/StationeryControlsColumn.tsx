import React from 'react';
import { View, StyleSheet, Pressable, Image } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Input from '../../ui/Input';
import Icon from '../../ui/Icon';
import { Card, CardHeader } from '../../ui/Card';
import SegmentedControl from '../../ui/SegmentedControl';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';
import { BRAND_COLOR_PRESETS, DEFAULT_CLINIC_BRAND_COLOR } from '../../../constants/color';
import {
  PENDING_VERIFICATION_BUTTON_LABEL,
  REGULATED_LTO_REVERIFICATION_NOTICE,
  RESUBMIT_VERIFICATION_BUTTON_LABEL,
} from '../../../utils/directoryVerification';
import { PendingVerificationNote, ReverificationNoticeBanner } from '../common';
import type { SettingsTabKey } from '../types';
import {
  PAPER_SIZE_OPTIONS,
  type StationeryFormValues,
} from './documentStudioConfig';

export interface StationeryControlsColumnProps {
  isDesktop: boolean;
  form: StationeryFormValues;
  onChangeField: <K extends keyof StationeryFormValues>(key: K, value: StationeryFormValues[K]) => void;
  onHeaderBlur: () => void;
  headerError: string | null;
  onPickLogo?: () => void;
  onUploadLogo?: () => void;
  onRemoveLogo?: () => void;
  customHexInput: string;
  accentColorError: string | null;
  onSelectPreset: (color: string) => void;
  onCustomHexChange: (text: string) => void;
  onCustomHexBlur: () => void;
  isDirty: boolean;
  saving: boolean;
  hasValidationErrors: boolean;
  hasVerifiedLtoEdit: boolean;
  isPendingFacility: boolean;
  onSaveSettings: () => void;
  onNavigateTab?: (tab: SettingsTabKey) => void;
}

/**
 * Pure stateless form column for Print Templates Studio.
 * Intentionally hook-free so parent hook-harness tests can traverse its inputs and Save CTA.
 */
export default function StationeryControlsColumn({
  isDesktop,
  form,
  onChangeField,
  onHeaderBlur,
  headerError,
  customHexInput,
  accentColorError,
  onSelectPreset,
  onCustomHexChange,
  onCustomHexBlur,
  isDirty,
  saving,
  hasValidationErrors,
  hasVerifiedLtoEdit,
  isPendingFacility,
  onSaveSettings,
  onNavigateTab,
}: StationeryControlsColumnProps) {
  const syncedAddress = form.letterheadAddress.trim();
  const syncedContact = form.letterheadContact.trim();
  const syncedDohLto = form.dohLicenseToOperate.trim();
  const syncedPhilHealth = form.accreditationNumber.trim();

  return (
    <View
      style={[styles.leftColumn, isDesktop && styles.desktopColumn]}
      testID="document-stationery-controls"
    >
      {/* Group 1: Document Header & Tagline */}
      <Card style={styles.sectionCard}>
        <CardHeader
          icon="file"
          title="Document Header & Tagline"
          subtitle="Clinic title, tagline, and footer text printed on clinical forms"
        />
        <View style={styles.formFields}>
          <Input
            label="Facility Header"
            required
            value={form.letterheadHeader}
            onChangeText={(v) => onChangeField('letterheadHeader', v)}
            onBlur={onHeaderBlur}
            error={headerError || undefined}
            placeholder="e.g. ST. JUDE FAMILY MEDICAL CLINIC"
            testID="input-facility-header"
          />
          <Input
            label="Sub-Header / Tagline"
            value={form.letterheadSubHeader}
            onChangeText={(v) => onChangeField('letterheadSubHeader', v)}
            placeholder="e.g. Accredited Ambulatory Healthcare Facility"
            testID="input-facility-subheader"
          />
        </View>

        {/* Strict Single-Source-of-Truth Synced Clinic Details */}
        <View style={styles.syncedBox} testID="stationery-synced-details">
          <View style={styles.syncedHeader}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.subGroupTitle}>
              Synced Clinic Details
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Managed in their primary settings sections and synced automatically to printed forms.
            </ThemedText>
          </View>

          <View style={styles.syncedRow}>
            <View style={styles.syncedInfoCol}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Address
              </ThemedText>
              <ThemedText
                variant="caption"
                color={syncedAddress ? theme.colors.text : theme.colors.textMuted}
              >
                {syncedAddress || 'Not configured yet'}
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.syncedSubLabel}>
                Contact
              </ThemedText>
              <ThemedText
                variant="caption"
                color={syncedContact ? theme.colors.text : theme.colors.textMuted}
              >
                {syncedContact || 'Not configured yet'}
              </ThemedText>
            </View>
            <Button
              title="Edit in Clinic Info"
              variant="ghost"
              size="xs"
              icon="arrowUpRight"
              onPress={() => onNavigateTab?.('general')}
              testID="btn-jump-clinic-info"
            />
          </View>

          <View style={styles.syncedDivider} />

          <View style={styles.syncedRow}>
            <View style={styles.syncedInfoCol}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                DOH LTO
              </ThemedText>
              <ThemedText
                variant="caption"
                color={syncedDohLto ? theme.colors.text : theme.colors.textMuted}
              >
                {syncedDohLto || 'Not configured yet'}
              </ThemedText>
            </View>
            <Button
              title="Manage in Setup Checklist"
              variant="ghost"
              size="xs"
              icon="arrowUpRight"
              onPress={() => onNavigateTab?.('readiness')}
              testID="btn-jump-setup-checklist"
            />
          </View>

          <View style={styles.syncedDivider} />

          <View style={styles.syncedRow}>
            <View style={styles.syncedInfoCol}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                PhilHealth No.
              </ThemedText>
              <ThemedText
                variant="caption"
                color={syncedPhilHealth ? theme.colors.text : theme.colors.textMuted}
              >
                {syncedPhilHealth || 'Not configured yet'}
              </ThemedText>
            </View>
            <Button
              title="Manage in PhilHealth"
              variant="ghost"
              size="xs"
              icon="arrowUpRight"
              onPress={() => onNavigateTab?.('philhealth')}
              testID="btn-jump-philhealth"
            />
          </View>

          <View style={styles.syncedDivider} />

          <View style={styles.syncedRow}>
            <View style={styles.syncedLogoGroup}>
              {form.primaryLogoUrl ? (
                <Image
                  source={{ uri: form.primaryLogoUrl }}
                  style={styles.syncedLogoThumbnail}
                  resizeMode="contain"
                />
              ) : (
                <View style={styles.syncedLogoPlaceholder}>
                  <Icon name="clinic" size={theme.sizes.iconSm} color={theme.colors.primary} />
                </View>
              )}
              <View style={styles.syncedInfoCol}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Logo
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {form.primaryLogoUrl ? 'Custom clinic logo active' : 'Default clinic icon'}
                </ThemedText>
              </View>
            </View>
            <Button
              title="Change in Logo & Colors"
              variant="ghost"
              size="xs"
              icon="arrowUpRight"
              onPress={() => onNavigateTab?.('branding')}
              testID="btn-jump-logo-colors"
            />
          </View>
        </View>
      </Card>

      {/* Group 2: Accent & Styling */}
      <Card style={styles.sectionCard}>
        <CardHeader
          icon="palette"
          title="Accent & Styling"
          subtitle="Document header accent color and default paper size"
        />

        <View style={styles.subGroup}>
          <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.subGroupTitle}>
            Document Accent Color
          </ThemedText>
          <View style={styles.presetsRow}>
            {BRAND_COLOR_PRESETS.map((preset) => {
              const isSelected =
                form.letterheadAccentColorHex.toUpperCase() === preset.color.toUpperCase();
              return (
                <Pressable
                  key={preset.color}
                  onPress={() => onSelectPreset(preset.color)}
                  style={[
                    styles.colorSwatch,
                    { backgroundColor: preset.color },
                    isSelected && styles.colorSwatchActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={preset.label}
                >
                  {isSelected ? (
                    <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.textInverted} />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <Input
            label="Custom Color Code"
            value={customHexInput}
            onChangeText={onCustomHexChange}
            onBlur={onCustomHexBlur}
            placeholder={DEFAULT_CLINIC_BRAND_COLOR}
            leftIcon="palette"
            maxLength={7}
            autoCapitalize="characters"
            autoCorrect={false}
            error={accentColorError || undefined}
            helperText={`6-digit color code (e.g. ${DEFAULT_CLINIC_BRAND_COLOR})`}
            testID="input-accent-hex"
          />
        </View>

        <View style={styles.groupDivider} />

        <View style={styles.subGroup}>
          <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.subGroupTitle}>
            Paper Size
          </ThemedText>
          <SegmentedControl
            options={PAPER_SIZE_OPTIONS}
            value={form.paperSize}
            onChange={(nextSize) => onChangeField('paperSize', nextSize)}
          />
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Most clinics print on Letter (8.5 × 11 in) or A4 paper.
          </ThemedText>
        </View>
      </Card>

      {/* Group 3: Footer & Signatures */}
      <Card style={styles.sectionCard}>
        <CardHeader
          icon="shield"
          title="Footer & Signatures"
          subtitle="Bottom legal disclaimer and default approver printed on clinic reports"
        />
        <View style={styles.formFields}>
          <Input
            label="Footer Disclaimer"
            value={form.letterheadFooter}
            onChangeText={(v) => onChangeField('letterheadFooter', v)}
            multiline
            numberOfLines={3}
            placeholder="Valid Philippine Clinical Document. Digitally certified via Clinic EZ..."
            helperText="Printed at the bottom of certificates, prescriptions, and reports."
            testID="input-statutory-footer"
          />
          <Input
            label="Default Approver Name"
            value={form.defaultApproverName}
            onChangeText={(v) => onChangeField('defaultApproverName', v)}
            placeholder="e.g. Dr. Maria Santos, MD"
            helperText="Printed under 'Approved By' on clinic summary and statutory reports."
            testID="input-default-approver-name"
          />
          <Input
            label="Default Approver Title"
            value={form.defaultApproverTitle}
            onChangeText={(v) => onChangeField('defaultApproverTitle', v)}
            placeholder="e.g. Medical Director / Clinic Administrator"
            testID="input-default-approver-title"
          />
        </View>
      </Card>

      {/* Save Action Bar */}
      {isDirty || saving ? (
        <View style={styles.saveActionBar}>
          {hasVerifiedLtoEdit ? (
            <ReverificationNoticeBanner
              message={REGULATED_LTO_REVERIFICATION_NOTICE}
              testID="docs-lto-reverification-notice"
            />
          ) : isPendingFacility ? (
            <PendingVerificationNote />
          ) : null}
          <Button
            title={
              saving
                ? 'Saving Changes...'
                : hasVerifiedLtoEdit
                ? RESUBMIT_VERIFICATION_BUTTON_LABEL
                : isPendingFacility
                ? PENDING_VERIFICATION_BUTTON_LABEL
                : 'Save Changes'
            }
            icon="save"
            variant="primary"
            loading={saving}
            disabled={saving || hasValidationErrors}
            onPress={onSaveSettings}
            testID="btn-save-settings"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  leftColumn: { width: '100%', minWidth: 0, gap: theme.spacing.lg },
  desktopColumn: { flex: 1 },
  sectionCard: {
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
    borderColor: theme.colors.borderLight,
  },
  formFields: { gap: theme.spacing.sm },
  subGroup: { gap: theme.spacing.sm },
  subGroupTitle: { textTransform: 'uppercase', letterSpacing: 0.5 },
  groupDivider: { height: theme.sizes.borderWidth, backgroundColor: theme.colors.borderLight, width: '100%' },
  syncedBox: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.sm,
  },
  syncedHeader: {
    gap: theme.spacing.xs / 2,
  },
  syncedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  syncedInfoCol: {
    flex: 1,
    minWidth: 160,
    gap: 2,
  },
  syncedSubLabel: {
    marginTop: theme.spacing.xs,
  },
  syncedDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
    width: '100%',
  },
  syncedLogoGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 160,
  },
  syncedLogoThumbnail: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    flexShrink: 0,
  },
  syncedLogoPlaceholder: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  presetsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
  colorSwatch: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...(webTransition(['transform', 'border-color', 'box-shadow']) as any),
  },
  colorSwatchActive: { borderColor: theme.colors.text, borderWidth: 2, ...theme.shadows.sm },
  saveActionBar: { marginTop: theme.spacing.xs, marginBottom: theme.spacing.lg, gap: theme.spacing.xs },
});
