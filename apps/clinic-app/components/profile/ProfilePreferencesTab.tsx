import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useOptionalTour } from '@clinicez/guided-tour';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import { Card, CardContent } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '@utils/feedback';
import { useOptionalClinicTour } from '../tour';
import type { TextScalePreset } from '../../context/TextScaleContext';
import type { ThemeMode } from '../../context/ThemeModeContext';
import type { UiDensity } from '../../context/UiDensityContext';
import type { SoundTheme } from '../../utils/alertSounds';
import DisplayErgonomicsCard, { SyncStatusBadge } from './DisplayErgonomicsCard';
import AlertChimesCard from './AlertChimesCard';
import type { PersonalChartLayoutMode, PreferencesSyncState } from './types';

export interface ProfilePreferencesTabProps {
  density: UiDensity;
  scale: number;
  textPreset: TextScalePreset;
  personalChartLayout: PersonalChartLayoutMode;
  themeMode?: ThemeMode;
  isDark?: boolean;
  userBrandColorHex?: string | null;
  clinicPrimaryColorHex?: string | null;
  soundTheme: SoundTheme;
  isAlertMuted: boolean;
  soundVolume?: number;
  customAudioDataUri: string | null;
  customAudioFileName: string | null;
  customAudioSizeBytes?: number | null;
  audioUploadError: string | null;
  syncState: PreferencesSyncState;
  syncErrorMessage?: string | null;
  showSkeletons?: boolean;
  onSelectThemeMode?: (mode: ThemeMode) => void;
  onSelectUserBrandColor?: (colorHex: string | null, label?: string) => void;
  onSelectDensity: (density: UiDensity, label: string) => void;
  onSelectTextPreset: (preset: TextScalePreset, label: string) => void;
  onStepScaleDown: () => void;
  onStepScaleUp: () => void;
  onSelectChartLayout: (layout: PersonalChartLayoutMode) => void;
  onToggleAlertMute: (muted: boolean) => void;
  onChangeSoundVolume?: (volume: number) => void;
  onSelectSoundTheme: (themeId: SoundTheme) => void;
  onPreviewTone: (themeId: SoundTheme) => void;
  onSelectCustomAudio: () => void;
  onRemoveCustomAudio?: () => void;
  onRetrySync: () => void;
}

function useOptionalNav(): any {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useNavigation<any>();
  } catch {
    return null;
  }
}

export default function ProfilePreferencesTab({
  density,
  scale,
  textPreset,
  personalChartLayout,
  themeMode,
  isDark,
  userBrandColorHex,
  clinicPrimaryColorHex,
  soundTheme,
  isAlertMuted,
  soundVolume,
  customAudioDataUri,
  customAudioFileName,
  customAudioSizeBytes,
  audioUploadError,
  syncState,
  syncErrorMessage,
  showSkeletons = false,
  onSelectThemeMode,
  onSelectUserBrandColor,
  onSelectDensity,
  onSelectTextPreset,
  onStepScaleDown,
  onStepScaleUp,
  onSelectChartLayout,
  onToggleAlertMute,
  onChangeSoundVolume,
  onSelectSoundTheme,
  onPreviewTone,
  onSelectCustomAudio,
  onRemoveCustomAudio,
  onRetrySync,
}: ProfilePreferencesTabProps) {
  const tour = useOptionalTour();
  const clinicTour = useOptionalClinicTour();
  const navigation = useOptionalNav();

  if (showSkeletons) {
    return (
      <View style={styles.tabContainer}>
        <Card>
          <CardContent>
            <SkeletonList rows={4} />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <SkeletonList rows={3} />
          </CardContent>
        </Card>
      </View>
    );
  }

  const statusBadge = <SyncStatusBadge syncState={syncState} onRetrySync={onRetrySync} />;

  return (
    <View style={styles.tabContainer}>
      {syncState === 'error' ? (
        <View style={styles.errorBanner}>
          <View style={styles.errorTextRow}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
              {syncErrorMessage ||
                'Could not save your preferences online. Your changes still work on this device.'}
            </ThemedText>
          </View>
          <Button
            title="Try Again"
            variant="outline"
            size="sm"
            icon="refresh"
            onPress={onRetrySync}
          />
        </View>
      ) : null}

      <DisplayErgonomicsCard
        density={density}
        scale={scale}
        textPreset={textPreset}
        personalChartLayout={personalChartLayout}
        themeMode={themeMode}
        isDark={isDark}
        userBrandColorHex={userBrandColorHex}
        clinicPrimaryColorHex={clinicPrimaryColorHex}
        syncStatusBadge={statusBadge}
        syncState={syncState}
        onRetrySync={onRetrySync}
        onSelectThemeMode={onSelectThemeMode}
        onSelectUserBrandColor={onSelectUserBrandColor}
        onSelectDensity={onSelectDensity}
        onSelectTextPreset={onSelectTextPreset}
        onStepScaleDown={onStepScaleDown}
        onStepScaleUp={onStepScaleUp}
        onSelectChartLayout={onSelectChartLayout}
      />

      <AlertChimesCard
        soundTheme={soundTheme}
        isAlertMuted={isAlertMuted}
        soundVolume={soundVolume}
        customAudioDataUri={customAudioDataUri}
        customAudioFileName={customAudioFileName}
        customAudioSizeBytes={customAudioSizeBytes}
        audioUploadError={audioUploadError}
        syncStatusBadge={statusBadge}
        onToggleAlertMute={onToggleAlertMute}
        onChangeSoundVolume={onChangeSoundVolume}
        onSelectSoundTheme={onSelectSoundTheme}
        onPreviewTone={onPreviewTone}
        onSelectCustomAudio={onSelectCustomAudio}
        onRemoveCustomAudio={onRemoveCustomAudio}
      />

      {tour ? (
        <Card>
          <CardContent style={styles.tourCardContent}>
            <View style={styles.tourCopy}>
              <ThemedText variant="h3">Guided Tours & Walkthroughs</ThemedText>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Replay the Workstation Quick Tour or reset first-time tips and setup checklists.
              </ThemedText>
            </View>
            <View style={styles.tourActions}>
              <Button
                title="Replay Quick Tour"
                variant="secondary"
                size="sm"
                icon="play"
                onPress={() => {
                  navigation?.navigate?.('Dashboard', { tab: 'QUEUE' });
                  setTimeout(() => {
                    tour.startTour('clinic-welcome', { force: true });
                  }, 150);
                }}
              />
              {tour.availableTours.some((t) => t.id === 'clinic-full-workflow') ? (
                <Button
                  title="Full Workflow Tour"
                  variant="secondary"
                  size="sm"
                  icon="bookOpen"
                  onPress={() => {
                    navigation?.navigate?.('Dashboard', { tab: 'QUEUE' });
                    setTimeout(() => {
                      tour.startTour('clinic-full-workflow', { force: true });
                    }, 150);
                  }}
                />
              ) : null}
              <Button
                title="Reset Tour Tips"
                variant="ghost"
                size="sm"
                icon="rotateCcw"
                onPress={() => {
                  void tour.resetAllTours();
                  clinicTour?.restoreChecklist();
                  notify.success('All guided tours and tips have been reset.');
                }}
              />
            </View>
          </CardContent>
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tabContainer: {
    width: '100%',
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  errorTextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  flex1: {
    flex: 1,
    minWidth: 0,
  },
  tourCardContent: {
    gap: theme.spacing.md,
  },
  tourCopy: {
    gap: theme.spacing.xs,
  },
  tourActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
});
