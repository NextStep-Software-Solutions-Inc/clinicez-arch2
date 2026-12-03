import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import AnimatedNumber from '../ui/AnimatedNumber';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Icon from '../ui/Icon';
import Switch from '../ui/Switch';
import { CollapsibleSection } from '../chart/chartMotion';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { theme } from '../../constants/theme';
import {
  DEFAULT_SOUND_VOLUME,
  SOUND_THEME_PRESETS,
  clampSoundVolume,
  type SoundTheme,
} from '../../utils/alertSounds';

export interface AlertChimesCardProps {
  soundTheme: SoundTheme;
  isAlertMuted: boolean;
  customAudioDataUri: string | null;
  customAudioFileName: string | null;
  audioUploadError: string | null;
  syncStatusBadge: React.ReactNode;
  soundVolume?: number;
  onChangeSoundVolume?: (volume: number) => void;
  customAudioSizeBytes?: number | null;
  onRemoveCustomAudio?: () => void;
  onToggleAlertMute: (muted: boolean) => void;
  onSelectSoundTheme: (themeId: SoundTheme) => void;
  onPreviewTone: (themeId: SoundTheme) => void;
  onSelectCustomAudio: () => void;
}

const VOLUME_QUICK_PRESETS = [
  { label: 'Quiet · 25%', value: 0.25 },
  { label: 'Balanced · 50%', value: 0.5 },
  { label: 'Standard · 80%', value: 0.8 },
  { label: 'Loud · 100%', value: 1.0 },
] as const;

function formatAudioFileSize(bytes?: number | null): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function getSoundGridTileStyle(columns: 1 | 2 | 3): ViewStyle {
  if (columns === 1) {
    return {
      width: '100%',
      flexGrow: 0,
      flexShrink: 0,
      minWidth: 0,
    };
  }
  if (Platform.OS === 'web') {
    const gapTotal = theme.spacing.sm * (columns - 1);
    return {
      width: `calc((100% - ${gapTotal}px) / ${columns})` as any,
      flexGrow: 0,
      flexShrink: 0,
      minWidth: 0,
    };
  }
  return {
    flexBasis: columns === 3 ? '31%' : '47%',
    flexGrow: 1,
    minWidth: 0,
  };
}

export default function AlertChimesCard({
  soundTheme,
  isAlertMuted,
  customAudioDataUri,
  customAudioFileName,
  audioUploadError,
  syncStatusBadge,
  soundVolume = DEFAULT_SOUND_VOLUME,
  onChangeSoundVolume,
  customAudioSizeBytes,
  onRemoveCustomAudio,
  onToggleAlertMute,
  onSelectSoundTheme,
  onPreviewTone,
  onSelectCustomAudio,
}: AlertChimesCardProps) {
  const { width } = useWindowDimensions();
  const isPhone = width < 640;
  const isDesktop = width >= 1024;
  const gridColumns: 1 | 2 | 3 = isDesktop ? 3 : isPhone ? 1 : 2;
  const tileWidthStyle = getSoundGridTileStyle(gridColumns);

  const isEffectivelyMuted = isAlertMuted || soundTheme === 'silent';
  const clampedVolume = clampSoundVolume(soundVolume);
  const volumePct = Math.round(clampedVolume * 100);
  const formattedCustomSize = formatAudioFileSize(customAudioSizeBytes);

  const sliderTrackRef = useRef<any>(null);
  const [draggingVolume, setDraggingVolume] = useState(false);

  const commitVolume = useCallback(
    (nextRaw: number) => {
      if (!onChangeSoundVolume) return;
      const snapped = Math.round(clampSoundVolume(nextRaw) * 20) / 20;
      onChangeSoundVolume(snapped);
    },
    [onChangeSoundVolume],
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || !draggingVolume || typeof window === 'undefined') {
      return;
    }

    const handleMove = (e: PointerEvent) => {
      const node = sliderTrackRef.current;
      if (!node || typeof node.getBoundingClientRect !== 'function') return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = (e.clientX - rect.left) / rect.width;
      commitVolume(ratio);
    };

    const handleUp = () => {
      setDraggingVolume(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [draggingVolume, commitVolume]);

  const handleSliderPointerDown = (e: any) => {
    if (!onChangeSoundVolume || isEffectivelyMuted || Platform.OS !== 'web') return;
    const node = sliderTrackRef.current;
    if (!node || typeof node.getBoundingClientRect !== 'function') return;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0) return;
    const clientX = e?.nativeEvent?.clientX ?? e?.clientX;
    if (typeof clientX !== 'number') return;
    setDraggingVolume(true);
    commitVolume((clientX - rect.left) / rect.width);
  };

  const handleSliderKeyDown = (e: any) => {
    if (!onChangeSoundVolume || isEffectivelyMuted) return;
    const key = e?.key;
    const step = e?.shiftKey ? 0.1 : 0.05;
    if (key === 'ArrowLeft' || key === 'ArrowDown') {
      e.preventDefault?.();
      commitVolume(clampedVolume - step);
    } else if (key === 'ArrowRight' || key === 'ArrowUp') {
      e.preventDefault?.();
      commitVolume(clampedVolume + step);
    }
  };

  const handleToggleMasterMute = (nextMuted: boolean) => {
    if (!nextMuted) {
      if (soundTheme === 'silent') {
        onSelectSoundTheme('gentleBell');
      }
      onToggleAlertMute(false);
      return;
    }
    onToggleAlertMute(true);
  };

  const handleSelectPreset = (presetId: SoundTheme) => {
    onSelectSoundTheme(presetId);
    if (presetId === 'silent') {
      if (!isAlertMuted) {
        onToggleAlertMute(true);
      }
    } else if (isAlertMuted) {
      onToggleAlertMute(false);
    }
  };

  const activePresetName =
    soundTheme === 'custom'
      ? 'Custom Sound'
      : SOUND_THEME_PRESETS.find((p) => p.id === soundTheme)?.name || '';

  return (
    <Card>
      <CardHeader
        icon="bell"
        title="Notification Sounds"
        subtitle="Choose alert sounds for patient queue calls and messages."
        rightAction={
          <View style={styles.headerRightActions}>
            {syncStatusBadge}
            <Button
              title="Test Sound"
              variant="outline"
              size="sm"
              icon="volume2"
              disabled={isEffectivelyMuted}
              testID="alert-chimes-test-sound"
              onPress={() => onPreviewTone(soundTheme)}
            />
          </View>
        }
      />
      <CardContent style={styles.cardSection}>
        {/* Master Mute Switch Row (reconciled with Mute / Silent preset) */}
        <View style={styles.audioToggleRow}>
          <View style={styles.audioToggleInfo}>
            <View style={styles.inlineHeaderWrap}>
              <Icon
                name={isEffectivelyMuted ? 'volumeX' : 'volume2'}
                size={theme.sizes.iconMd}
                color={isEffectivelyMuted ? theme.colors.emergency : theme.colors.primary}
              />
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Mute All Alert Sounds
              </ThemedText>
              {isEffectivelyMuted ? (
                <Badge
                  label="Sounds are muted"
                  variant="emergency"
                  size="xs"
                  icon="volumeX"
                />
              ) : null}
            </View>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Silence queue calls and message chimes on your workstation. Turning mute off restores your active chime.
            </ThemedText>
          </View>
          <Switch
            value={isEffectivelyMuted}
            onValueChange={handleToggleMasterMute}
            accessibilityLabel="Mute All Alert Sounds"
            testID="alert-chimes-mute-switch"
          />
        </View>

        {/* Alert Volume Control (shown when onChangeSoundVolume is provided and alerts are active) */}
        {onChangeSoundVolume && !isEffectivelyMuted ? (
          <View style={styles.volumeCard} testID="alert-volume-control">
            <View style={styles.volumeHeaderRow}>
              <View style={styles.volumeTitleCol}>
                <View style={styles.inlineHeaderWrap}>
                  <Icon name="volume2" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Alert Volume
                  </ThemedText>
                </View>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Dial loudness for quiet exam rooms or busy reception desks.
                </ThemedText>
              </View>
              <View style={styles.volumeValuePill}>
                <AnimatedNumber
                  value={`${volumePct}%`}
                  variant="smallBold"
                  color={theme.colors.primary}
                  testID="alert-volume-value"
                />
              </View>
            </View>

            <View style={styles.volumeSliderRow}>
              <Button
                variant="outline"
                size="xs"
                icon="minus"
                iconOnly
                accessibilityLabel="Decrease alert volume by 10%"
                testID="alert-volume-step-down"
                disabled={volumePct <= 0}
                onPress={() => commitVolume(clampedVolume - 0.1)}
              />

              <View
                ref={sliderTrackRef}
                {...(Platform.OS === 'web'
                  ? ({ onPointerDown: handleSliderPointerDown } as any)
                  : {})}
                style={styles.volumeTrackTouchArea}
              >
                <View style={styles.volumeTrackRail}>
                  <View
                    style={[
                      styles.volumeTrackFill,
                      { width: `${volumePct}%` as any },
                    ]}
                  />
                </View>
                <Pressable
                  testID="alert-volume-thumb"
                  accessibilityRole="adjustable"
                  accessibilityLabel={`Alert volume: ${volumePct}%`}
                  style={({ hovered }: any) => [
                    styles.volumeThumb,
                    { left: `${volumePct}%` as any },
                    (hovered || draggingVolume) && styles.volumeThumbActive,
                  ]}
                  {...(Platform.OS === 'web'
                    ? ({
                        role: 'slider',
                        tabIndex: 0,
                        'aria-valuemin': 0,
                        'aria-valuemax': 100,
                        'aria-valuenow': volumePct,
                        'aria-valuetext': `${volumePct}%`,
                        onKeyDown: handleSliderKeyDown,
                        onPointerDown: (e: any) => {
                          e.stopPropagation?.();
                          setDraggingVolume(true);
                        },
                      } as any)
                    : {})}
                />
              </View>

              <Button
                variant="outline"
                size="xs"
                icon="plus"
                iconOnly
                accessibilityLabel="Increase alert volume by 10%"
                testID="alert-volume-step-up"
                disabled={volumePct >= 100}
                onPress={() => commitVolume(clampedVolume + 0.1)}
              />
            </View>

            <View style={styles.volumePresetRow}>
              {VOLUME_QUICK_PRESETS.map((preset) => {
                const isActivePreset = Math.abs(clampedVolume - preset.value) < 0.025;
                return (
                  <Chip
                    key={preset.label}
                    label={preset.label}
                    selected={isActivePreset}
                    tone="primary"
                    size="xs"
                    accessibilityRole="radio"
                    testID={`alert-volume-preset-${Math.round(preset.value * 100)}`}
                    onPress={() => onChangeSoundVolume(preset.value)}
                  />
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Sound Options Grid (3-col desktop, 2-col tablet, 1-col phone) */}
        <View style={styles.subsection}>
          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionTitleGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                SOUND OPTIONS
              </ThemedText>
              <Badge label="Synced to Account" variant="outline" size="xs" icon="cloud" />
            </View>
            <View style={styles.sectionBadgeGroup}>
              {isEffectivelyMuted ? (
                <Badge label="Sounds are muted" variant="emergency" size="xs" icon="volumeX" />
              ) : activePresetName ? (
                <Badge label={activePresetName} variant="primary" size="xs" />
              ) : null}
            </View>
          </View>

          <View
            style={styles.tileGrid}
            accessibilityRole="radiogroup"
            accessibilityLabel="Notification sound options"
          >
            {SOUND_THEME_PRESETS.map((presetItem) => {
              const isPresetMuted = presetItem.id === 'silent';
              const isCustomTheme = presetItem.id === 'custom';
              const isSelected = isPresetMuted
                ? isEffectivelyMuted
                : !isEffectivelyMuted && soundTheme === presetItem.id;
              const showPlaySample =
                !isPresetMuted && (!isCustomTheme || Boolean(customAudioDataUri));

              return (
                <View
                  key={presetItem.id}
                  style={[
                    styles.compactTile,
                    tileWidthStyle,
                    isSelected && styles.compactTileActive,
                    isEffectivelyMuted && !isPresetMuted && styles.tileMuted,
                  ]}
                >
                  <Pressable
                    onPress={() => handleSelectPreset(presetItem.id)}
                    style={({ hovered }: any) => [
                      styles.tileSelectArea,
                      hovered && !isSelected && styles.tileSelectAreaHover,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected, selected: isSelected }}
                    accessibilityLabel={presetItem.name}
                    testID={`sound-theme-tile-${presetItem.id}`}
                  >
                    <View style={styles.tileTopRow}>
                      <View style={styles.inlineHeader}>
                        <Icon
                          name={
                            isPresetMuted
                              ? 'volumeX'
                              : isCustomTheme
                                ? 'upload'
                                : isSelected
                                  ? 'volume2'
                                  : 'bell'
                          }
                          size={theme.sizes.iconSm}
                          color={isSelected ? theme.colors.primary : theme.colors.textSecondary}
                        />
                        <ThemedText
                          variant="smallBold"
                          color={isSelected ? theme.colors.primary : theme.colors.text}
                          numberOfLines={1}
                          style={styles.tileNameText}
                        >
                          {presetItem.name}
                        </ThemedText>
                      </View>
                      {isSelected ? <Badge label="Selected" variant="primary" size="xs" /> : null}
                    </View>

                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {presetItem.description}
                    </ThemedText>
                  </Pressable>

                  {/* Sibling preview button outside radio Pressable — never changes selected preset */}
                  {showPlaySample ? (
                    <View style={styles.presetActionRow}>
                      <Button
                        title="Play Sample"
                        variant="ghost"
                        size="xs"
                        icon="play"
                        disabled={isEffectivelyMuted}
                        testID={`sound-theme-preview-${presetItem.id}`}
                        accessibilityLabel={`Play sample for ${presetItem.name}`}
                        onPress={(e: any) => {
                          e?.stopPropagation?.();
                          if (!isEffectivelyMuted) {
                            onPreviewTone(presetItem.id);
                          }
                        }}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>

        {/* Collapsible Custom Audio Upload (only expanded when Custom Audio File is active) */}
        <CollapsibleSection
          expanded={soundTheme === 'custom'}
          testID="custom-audio-collapsible"
        >
          <View style={styles.customAudioCard}>
            <View style={styles.customAudioHeader}>
              <Icon name="upload" size={theme.sizes.iconMd} color={theme.colors.primary} />
              <View style={styles.customAudioInfo}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Custom Sound File
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Upload an MP3, WAV, or OGG file up to 500 KB. Saved to your account automatically.
                </ThemedText>
              </View>
            </View>

            {customAudioFileName ? (
              <View style={styles.customAudioLoadedRow}>
                <View style={styles.selectedFilePill}>
                  <Icon name="volume2" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  <ThemedText
                    variant="captionBold"
                    color={theme.colors.text}
                    numberOfLines={1}
                    style={styles.selectedFileName}
                  >
                    {customAudioFileName}
                  </ThemedText>
                  {formattedCustomSize ? (
                    <Badge label={formattedCustomSize} variant="neutral" size="xs" />
                  ) : null}
                  <Badge label="Loaded" variant="success" size="xs" icon="check" />
                </View>
                <View style={styles.customAudioButtons}>
                  <Button
                    title="Preview"
                    variant="secondary"
                    size="sm"
                    icon="play"
                    disabled={isEffectivelyMuted}
                    testID="custom-audio-preview-button"
                    onPress={() => onPreviewTone('custom')}
                  />
                  <Button
                    title="Change File"
                    variant="outline"
                    size="sm"
                    icon="upload"
                    testID="custom-audio-change-button"
                    onPress={onSelectCustomAudio}
                  />
                  {onRemoveCustomAudio ? (
                    <Button
                      title="Remove"
                      variant="dangerGhost"
                      size="sm"
                      icon="trash"
                      testID="custom-audio-remove-button"
                      onPress={onRemoveCustomAudio}
                    />
                  ) : null}
                </View>
              </View>
            ) : (
              <View style={styles.customAudioUploadRow}>
                <Button
                  title="Upload Sound File (.mp3, .wav, .ogg)"
                  variant="secondary"
                  size="sm"
                  icon="upload"
                  testID="custom-audio-upload-button"
                  onPress={onSelectCustomAudio}
                />
              </View>
            )}

            {audioUploadError ? (
              <View style={styles.errorRow}>
                <Icon
                  name="alertCircle"
                  size={theme.sizes.iconSm}
                  color={theme.colors.emergency}
                />
                <ThemedText
                  variant="caption"
                  color={theme.colors.emergency}
                  style={styles.errorText}
                >
                  {audioUploadError}
                </ThemedText>
              </View>
            ) : null}
          </View>
        </CollapsibleSection>
      </CardContent>
    </Card>
  );
}

const VOLUME_THUMB_SIZE = 18;

const styles = StyleSheet.create({
  cardSection: {
    gap: theme.spacing.md,
  },
  subsection: {
    gap: theme.spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs + 2,
    minWidth: 0,
  },
  sectionBadgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    width: '100%',
  },
  compactTile: {
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    justifyContent: 'space-between',
    overflow: 'hidden',
    minWidth: 0,
  },
  compactTileActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
    ...theme.shadows.brandSubtle,
  },
  tileMuted: {
    opacity: 0.6,
  },
  tileSelectArea: {
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
    flexGrow: 1,
    minWidth: 0,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  tileSelectAreaHover: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  tileNameText: {
    flexShrink: 1,
  },
  inlineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  inlineHeaderWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  audioToggleRow: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  audioToggleInfo: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  volumeCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  volumeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  volumeTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  volumeValuePill: {
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minWidth: 54,
    alignItems: 'center',
  },
  volumeSliderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  volumeTrackTouchArea: {
    flex: 1,
    height: 30,
    justifyContent: 'center',
    position: 'relative',
    minWidth: 0,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          touchAction: 'none',
          userSelect: 'none',
        } as any)
      : {}),
  },
  volumeTrackRail: {
    width: '100%',
    height: 6,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surfaceHighlight,
    overflow: 'hidden',
    position: 'relative',
  },
  volumeTrackFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radii.full,
  },
  volumeThumb: {
    position: 'absolute',
    top: (30 - VOLUME_THUMB_SIZE) / 2,
    marginLeft: -VOLUME_THUMB_SIZE / 2,
    width: VOLUME_THUMB_SIZE,
    height: VOLUME_THUMB_SIZE,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: 2,
    borderColor: theme.colors.primary,
    ...theme.shadows.sm,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'grab',
          outlineStyle: 'none',
        } as any)
      : {}),
  },
  volumeThumbActive: {
    transform: [{ scale: 1.12 }],
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'grabbing',
        } as any)
      : {}),
  },
  volumePresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  presetActionRow: {
    paddingHorizontal: theme.spacing.md,
    paddingBottom: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  customAudioCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  customAudioHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  customAudioInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  customAudioLoadedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  selectedFilePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
  },
  selectedFileName: {
    flexShrink: 1,
    minWidth: 0,
  },
  customAudioButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  customAudioUploadRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  errorText: {
    flex: 1,
    minWidth: 0,
  },
});
