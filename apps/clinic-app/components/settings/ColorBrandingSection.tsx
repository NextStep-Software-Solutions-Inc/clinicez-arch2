import React, { useState, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { Skeleton, SkeletonList } from '../ui/Skeleton';
import {
  theme,
  getActiveThemeState,
  subscribeActiveTheme,
  type ThemeColorScheme,
} from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useClinic } from '../../context/ClinicContext';
import {
  deriveBrandPalette,
  DEFAULT_CLINIC_BRAND_COLOR,
  isColorBrandingDirty,
} from '../../constants/color';
import { Alert, notify } from '../../utils/feedback';
import BrandColorControls, { validateBrandHexInput } from './branding/BrandColorControls';
import BrandColorLivePreview from './branding/BrandColorLivePreview';

export { BrandColorControls, BrandColorLivePreview, validateBrandHexInput };

export interface ColorBrandingSectionProps {
  onSaved?: (newColor: string | null) => void;
  showSkeletons?: boolean;
}

export default function ColorBrandingSection({
  onSaved,
  showSkeletons = false,
}: ColorBrandingSectionProps) {
  const { isDesktop } = useBreakpoint();
  const {
    primaryColorHex,
    workspaceAccentColorHex,
    workspaceProfile,
    isColorOverridden,
    setPrimaryColorHex,
    loading,
  } = useClinic();
  const isLoading = Boolean(showSkeletons || loading);

  const initialColor = (primaryColorHex || DEFAULT_CLINIC_BRAND_COLOR).toUpperCase();
  const [savedBaselineColor, setSavedBaselineColor] = useState(initialColor);
  const [selectedColor, setSelectedColor] = useState(initialColor);
  const [customHexInput, setCustomHexInput] = useState(initialColor);
  const [saving, setSaving] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [activeScheme, setActiveScheme] = useState<ThemeColorScheme>(() => getActiveThemeState().scheme);
  const [userBrandColorHex, setUserBrandColorHex] = useState<string | null>(
    () => getActiveThemeState().userBrandColorHex
  );

  useEffect(
    () =>
      subscribeActiveTheme(() => {
        const next = getActiveThemeState();
        setActiveScheme(next.scheme);
        setUserBrandColorHex(next.userBrandColorHex);
      }),
    []
  );

  useEffect(() => {
    if (primaryColorHex) {
      const normalized = primaryColorHex.toUpperCase();
      setSavedBaselineColor(normalized);
      setSelectedColor(normalized);
      setCustomHexInput(normalized);
      setValidationError(null);
    }
  }, [primaryColorHex]);

  const handleSelectPreset = (hex: string) => {
    const normalized = hex.toUpperCase();
    setSelectedColor(normalized);
    setCustomHexInput(normalized);
    setValidationError(null);
  };

  const handleCustomHexChange = (text: string) => {
    const result = validateBrandHexInput(text, false);
    setCustomHexInput(result.cleaned);
    setValidationError(result.error);
    if (result.validHex) setSelectedColor(result.validHex);
  };

  const handleCustomHexBlur = () => {
    const result = validateBrandHexInput(customHexInput, true);
    setValidationError(result.error);
    if (result.validHex) {
      setSelectedColor(result.validHex);
      setCustomHexInput(result.validHex);
    }
  };

  const handleSaveOverride = async () => {
    const check = validateBrandHexInput(customHexInput, true);
    if (!check.validHex) {
      setValidationError(check.error);
      return;
    }
    setSaving(true);
    try {
      const success = await setPrimaryColorHex(check.validHex);
      if (success) {
        setSavedBaselineColor(check.validHex);
        setSelectedColor(check.validHex);
        setCustomHexInput(check.validHex);
        setValidationError(null);
        notify.success('Clinic brand color saved.');
        onSaved?.(check.validHex);
      } else {
        Alert.alert('Saved on this device', 'Brand color updated locally, but could not reach the server.');
      }
    } catch (err: any) {
      Alert.alert('Save error', err?.message || 'Failed to save brand color.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevertToWorkspace = async () => {
    const targetColor = (workspaceAccentColorHex || DEFAULT_CLINIC_BRAND_COLOR).toUpperCase();
    setReverting(true);
    try {
      const success = await setPrimaryColorHex(null);
      if (success) {
        setSavedBaselineColor(targetColor);
        setSelectedColor(targetColor);
        setCustomHexInput(targetColor);
        setValidationError(null);
        notify.success('Reset to default brand color.');
        onSaved?.(null);
      } else {
        Alert.alert('Notice', 'Unable to save reset to server.');
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to reset brand color.');
    } finally {
      setReverting(false);
    }
  };

  const previewPalette = deriveBrandPalette(selectedColor, activeScheme);
  const workspaceDisplayName = (workspaceProfile?.displayName || '').trim();
  const isDirty = isColorBrandingDirty({
    selectedColor,
    customHexInput,
    savedPrimaryColorHex: savedBaselineColor,
  });

  return (
    <Card style={styles.card} testID="color-branding-section">
      <CardHeader
        icon="palette"
        title="Clinic Brand Color"
        subtitle="Main accent color for buttons, active menus, alerts, and status badges across this clinic."
        rightAction={
          isLoading ? (
            <Skeleton width={120} height={theme.spacing.xl} radius={theme.radii.full} />
          ) : isColorOverridden ? (
            <View style={styles.statusActionsRow}>
              <Badge
                label="Custom color active"
                variant="primary"
                size="sm"
              />
              <Button
                title="Reset to Default"
                variant="secondary"
                icon="undo"
                size="sm"
                onPress={handleRevertToWorkspace}
                loading={reverting}
                disabled={saving || reverting}
              />
            </View>
          ) : undefined
        }
      />

      <CardContent>
        {isLoading ? (
          <SkeletonList rows={3} />
        ) : (
          <View style={styles.content}>
            {workspaceDisplayName && !isColorOverridden ? (
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                {`Matching ${workspaceDisplayName}'s default brand color (${selectedColor}).`}
              </ThemedText>
            ) : null}

            {userBrandColorHex ? (
              <View style={styles.personalOverrideNote}>
                <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.infoText} />
                <ThemedText variant="caption" color={theme.colors.infoText} style={styles.flexText}>
                  {'Note: You also have a personal accent color active in My Profile -> Display & Sound, which overrides this clinic color on your screen.'}
                </ThemedText>
              </View>
            ) : null}

            <View style={[styles.splitContent, isDesktop && styles.splitContentDesktop]}>
              <BrandColorControls
                selectedColor={selectedColor}
                customHexInput={customHexInput}
                validationError={validationError}
                isDirty={isDirty}
                saving={saving}
                onSelectPreset={handleSelectPreset}
                onCustomHexChange={handleCustomHexChange}
                onCustomHexBlur={handleCustomHexBlur}
                onSave={handleSaveOverride}
              />
              <BrandColorLivePreview
                selectedColor={selectedColor}
                previewPalette={previewPalette}
                isDesktop={isDesktop}
              />
            </View>
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', minWidth: 0, alignSelf: 'stretch' },
  content: { gap: theme.spacing.md },
  statusActionsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: theme.spacing.sm },
  personalOverrideNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.infoBorder,
    backgroundColor: theme.colors.infoBg,
  },
  flexText: { flex: 1 },
  splitContent: { flexDirection: 'column', gap: theme.spacing.lg },
  splitContentDesktop: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.xl },
});
