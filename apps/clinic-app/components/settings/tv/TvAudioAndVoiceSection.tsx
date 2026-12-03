import React from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Icon from '../../ui/Icon';
import Switch from '../../ui/Switch';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';
import {
  TV_SOUND_THEMES,
  playAlertChime,
  type TvSoundTheme,
} from '../../../utils/audioChime';

const PLAIN_SOUND_DESCRIPTIONS: Record<TvSoundTheme, string> = {
  classicChime: 'Warm two-tone clinic chime',
  doorbell: 'Friendly two-note welcome chime',
  marimba: 'Soft three-note wooden chime',
  bell: 'Soft bell chime for reception desks',
  elevator: 'Gentle rising chime tone',
  silent: 'Visual highlight only, no chime sound',
};

export interface TvAudioAndVoiceSectionProps {
  soundTheme: string;
  voiceEnabled: boolean;
  onSelectTheme: (themeId: string) => void;
  onToggleVoice: (enabled: boolean) => void;
  onTestAnnouncement: () => void;
}

export default function TvAudioAndVoiceSection({
  soundTheme,
  voiceEnabled,
  onSelectTheme,
  onToggleVoice,
  onTestAnnouncement,
}: TvAudioAndVoiceSectionProps) {
  return (
    <View style={styles.sectionGroup} testID="tv-audio-voice-section">
      <ThemedText variant="smallBold" color={theme.colors.text}>
        Audio &amp; Voice Announcements
      </ThemedText>

      {/* Queue Calling Chime */}
      <View style={styles.subCard}>
        <View style={styles.headerRow}>
          <View style={styles.iconWrapSound}>
            <Icon name="volume2" size={theme.sizes.iconSm} color={theme.colors.primary} />
          </View>
          <View style={styles.headerInfo}>
            <ThemedText variant="bodyBold" color={theme.colors.text}>
              Queue Calling Sound Chime
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.subtitle}>
              Choose the chime that plays on the waiting room TV whenever a patient ticket is called.
            </ThemedText>
          </View>
        </View>

        <View style={styles.themeGrid}>
          {TV_SOUND_THEMES.map((t) => {
            const isSelected = soundTheme === t.id;
            const isSilent = t.id === 'silent';
            const plainDesc = PLAIN_SOUND_DESCRIPTIONS[t.id] ?? t.description;
            return (
              <Pressable
                key={t.id}
                style={[styles.themeOptionCard, isSelected && styles.themeOptionCardSelected]}
                onPress={() => onSelectTheme(t.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={t.name}
              >
                <View style={styles.themeOptionHeader}>
                  <ThemedText
                    variant="captionBold"
                    color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                    truncate
                  >
                    {t.name}
                  </ThemedText>
                  {isSelected ? (
                    <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  ) : null}
                </View>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  {plainDesc}
                </ThemedText>
                {!isSilent ? (
                  <View style={styles.themePreviewRow}>
                    <Button
                      title="Preview Tone"
                      variant="ghost"
                      size="xs"
                      icon="volume2"
                      onPress={() => playAlertChime(t.id)}
                    />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Spoken Voice Announcement */}
      <View style={styles.subCard}>
        <View style={styles.toggleRow}>
          <View style={styles.toggleInfo}>
            <View style={styles.titleWithIcon}>
              <Icon name="volume2" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Spoken Voice Announcement
              </ThemedText>
            </View>
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
              Reads ticket numbers and destination rooms aloud in English over the waiting room TV audio (e.g. &quot;Now serving ticket P-102. Please proceed to Room 1.&quot;).
            </ThemedText>
          </View>
          <Switch
            value={voiceEnabled}
            onValueChange={onToggleVoice}
            accessibilityLabel="Toggle Spoken Voice Announcement"
          />
        </View>

        {voiceEnabled ? (
          <View style={styles.voiceActionsRow}>
            <Button
              title="Test Voice Announcement"
              variant="secondary"
              size="sm"
              icon="volume2"
              onPress={onTestAnnouncement}
            />
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Plays a sample spoken voice announcement for ticket P-102.
            </ThemedText>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionGroup: {
    gap: theme.spacing.md,
  },
  subCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  iconWrapSound: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerInfo: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  subtitle: {
    lineHeight: theme.spacing.md,
  },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  themeOptionCard: {
    flex: 1,
    minWidth: 200,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xs,
    ...(webTransition(['background-color', 'border-color']) as any),
  },
  themeOptionCardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  themeOptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  themePreviewRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    marginTop: 2,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  toggleInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  titleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  toggleSubtitle: {
    lineHeight: theme.spacing.lg,
  },
  voiceActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
});
