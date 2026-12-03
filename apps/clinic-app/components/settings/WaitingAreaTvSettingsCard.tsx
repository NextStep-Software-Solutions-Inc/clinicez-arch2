import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet, Linking } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';
import Switch from '../ui/Switch';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, ClinicSettingsRecord } from '../../services/clinicService';
import { getPortalBaseUrl } from '../../services/runtimeConfig';
import { useClinic } from '../../context/ClinicContext';
import { resolveTenantContext } from '@shared/safe';
import {
  buildCloudTvDisplayUrl,
  pickValidTvSlug,
  resolveLocalLanTvUrl,
} from '../../utils/queueDisplayRoute';
import { playAlertChime, playQueueCallAlert } from '../../utils/audioChime';
import TvDisplayUrlCards from './tv/TvDisplayUrlCards';
import TvPasscodeSection, { TV_PIN_REGEX } from './tv/TvPasscodeSection';
import TvAudioAndVoiceSection from './tv/TvAudioAndVoiceSection';

export interface WaitingAreaTvSettingsCardProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
}

export default function WaitingAreaTvSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
}: WaitingAreaTvSettingsCardProps) {
  const [maskNames, setMaskNames] = useState<boolean>(
    settings?.tvDisplayMaskPatientNames ?? true
  );
  const [showPhysicianName, setShowPhysicianName] = useState<boolean>(
    settings?.tvDisplayShowPhysicianName ?? true
  );
  const [copiedLan, setCopiedLan] = useState<boolean>(false);
  const [copiedCloud, setCopiedCloud] = useState<boolean>(false);
  const [savedPin, setSavedPin] = useState<string | null>(settings?.tvDisplayPin || null);
  const [pinInput, setPinInput] = useState<string>(settings?.tvDisplayPin || '');
  const [savingPin, setSavingPin] = useState<boolean>(false);
  const [soundTheme, setSoundTheme] = useState<string>(
    settings?.tvDisplaySoundTheme || 'classicChime'
  );
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(
    settings?.tvDisplayVoiceEnabled ?? false
  );

  useEffect(() => {
    if (!settings) return;
    setMaskNames(settings.tvDisplayMaskPatientNames ?? true);
    if (settings.tvDisplayShowPhysicianName !== undefined) {
      setShowPhysicianName(settings.tvDisplayShowPhysicianName);
    }
    if (settings.tvDisplayPin !== undefined) {
      setSavedPin(settings.tvDisplayPin || null);
      setPinInput(settings.tvDisplayPin || '');
    }
    if (settings.tvDisplaySoundTheme) {
      setSoundTheme(settings.tvDisplaySoundTheme);
    }
    if (settings.tvDisplayVoiceEnabled !== undefined) {
      setVoiceEnabled(settings.tvDisplayVoiceEnabled);
    }
  }, [settings]);

  const { license, workspaceProfile } = useClinic();
  const portalBase = useMemo(() => getPortalBaseUrl(), []);
  const ctx = useMemo(() => resolveTenantContext(), []);

  const localLanUrl = useMemo<string>(
    () => resolveLocalLanTvUrl({ portalBaseUrl: portalBase }),
    [portalBase]
  );

  const activePin = savedPin ?? settings?.tvDisplayPin ?? null;
  const isPinConfigured = Boolean(activePin && activePin.trim().length > 0);
  const isPinDirty = pinInput.trim() !== (activePin || '');

  const resolvedTenantSlug = pickValidTvSlug(
    settings?.tenantSlug,
    workspaceProfile?.tenantSlug,
    license?.tenantSlug
  );
  const resolvedFacilitySlug = pickValidTvSlug(
    settings?.facilitySlug,
    license?.facilitySlug
  );

  const publicCloudTvUrl = useMemo<string>(() => {
    const effectiveSettings = {
      ...(settings || {}),
      tenantSlug: resolvedTenantSlug,
      facilitySlug: resolvedFacilitySlug,
      tenantId: settings?.tenantId ?? null,
      tvDisplayPin: activePin,
    };
    return buildCloudTvDisplayUrl(portalBase, effectiveSettings, ctx, false);
  }, [portalBase, settings, resolvedTenantSlug, resolvedFacilitySlug, activePin, ctx]);

  const handleToggleMask = useCallback(
    async (val: boolean) => {
      setMaskNames(val);
      try {
        const [updated, err] = await clinicService.updateSettings({
          tvDisplayMaskPatientNames: val,
        });
        if (err || !updated) {
          setMaskNames(!val);
          notify.error(err?.message || 'Could not update TV display privacy setting.');
          return;
        }
        notify.success(
          val
            ? 'Patient name masking enabled for waiting area TV.'
            : 'Patient name masking disabled (patient names will be shown unmasked).'
        );
        onSettingsUpdated?.(updated);
      } catch {
        setMaskNames(!val);
        notify.error('Failed to save TV display setting.');
      }
    },
    [onSettingsUpdated]
  );

  const handleTogglePhysicianName = useCallback(
    async (val: boolean) => {
      setShowPhysicianName(val);
      try {
        const [updated, err] = await clinicService.updateSettings({
          tvDisplayShowPhysicianName: val,
        });
        if (err || !updated) {
          setShowPhysicianName(!val);
          notify.error(err?.message || 'Could not update TV clinician display setting.');
          return;
        }
        notify.success(
          val
            ? 'Clinician and staff names will be shown on waiting room TV screens.'
            : 'Clinician and staff names hidden on waiting room TV screens.'
        );
        onSettingsUpdated?.(updated);
      } catch {
        setShowPhysicianName(!val);
        notify.error('Failed to save TV clinician display setting.');
      }
    },
    [onSettingsUpdated]
  );

  const handleSavePin = useCallback(
    async (pinToSave: string | null) => {
      const trimmed = pinToSave ? pinToSave.trim() : null;
      if (trimmed !== null && !TV_PIN_REGEX.test(trimmed)) {
        notify.warning('TV passcode must be exactly 6 digits.');
        return;
      }

      setSavingPin(true);
      try {
        const [updated, err] = await clinicService.updateSettings({
          tvDisplayPin: trimmed,
          clearTvDisplayPin: !trimmed,
        });
        if (err) {
          notify.error(err.message || 'Could not save TV display passcode.');
          return;
        }
        const effectivePin =
          updated?.tvDisplayPin !== undefined ? updated.tvDisplayPin : trimmed;
        setSavedPin(effectivePin);
        setPinInput(effectivePin || '');
        notify.success(
          effectivePin
            ? `TV Display Passcode set to "${effectivePin}". Waiting area boards now require this PIN.`
            : 'TV Display Passcode cleared. Display board is now public without PIN.'
        );
        const resolvedSettings: ClinicSettingsRecord = {
          ...(settings || ({} as ClinicSettingsRecord)),
          ...(updated || {}),
          tvDisplayPin: effectivePin,
        };
        onSettingsUpdated?.(resolvedSettings);
      } catch {
        notify.error('Failed to update TV display passcode.');
      } finally {
        setSavingPin(false);
      }
    },
    [onSettingsUpdated, settings]
  );

  const handleGeneratePin = useCallback(() => {
    const randomPin = String(Math.floor(100000 + Math.random() * 900000));
    setPinInput(randomPin);
    void handleSavePin(randomPin);
  }, [handleSavePin]);

  const handleSelectTheme = useCallback(
    async (newTheme: string) => {
      setSoundTheme(newTheme);
      playAlertChime(newTheme);
      try {
        const [updated, err] = await clinicService.updateSettings({
          tvDisplaySoundTheme: newTheme,
        });
        if (err || !updated) {
          notify.error(err?.message || 'Could not update TV display sound chime.');
          return;
        }
        notify.success('Waiting area TV chime sound updated.');
        onSettingsUpdated?.(updated);
      } catch {
        notify.error('Failed to update TV display sound chime.');
      }
    },
    [onSettingsUpdated]
  );

  const handleToggleVoice = useCallback(
    async (enabled: boolean) => {
      setVoiceEnabled(enabled);
      if (enabled) {
        playQueueCallAlert({
          theme: soundTheme,
          voiceEnabled: true,
          ticketNumber: 'P-101',
          roomOrStation: 'Room 1',
        });
      }
      try {
        const [updated, err] = await clinicService.updateSettings({
          tvDisplayVoiceEnabled: enabled,
        });
        if (err || !updated) {
          setVoiceEnabled(!enabled);
          notify.error(err?.message || 'Could not update TV voice announcement setting.');
          return;
        }
        notify.success(
          enabled
            ? 'Spoken voice announcements enabled (English).'
            : 'Spoken voice announcements disabled.'
        );
        onSettingsUpdated?.(updated);
      } catch {
        setVoiceEnabled(!enabled);
        notify.error('Failed to save TV voice announcement setting.');
      }
    },
    [soundTheme, onSettingsUpdated]
  );

  const handleTestAnnouncement = useCallback(() => {
    playQueueCallAlert({
      theme: soundTheme,
      voiceEnabled: true,
      ticketNumber: 'P-102',
      roomOrStation: 'Room 2',
    });
    notify.info('Playing sample spoken voice announcement for ticket P-102...');
  }, [soundTheme]);

  const openUrl = useCallback((url: string) => {
    if (typeof window !== 'undefined' && window.open) {
      window.open(url, '_blank');
    } else {
      Linking.openURL(url).catch(() => {
        notify.error('Could not open TV display.');
      });
    }
  }, []);

  const copyToClipboard = useCallback(async (text: string, type: 'lan' | 'cloud') => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        if (type === 'lan') {
          setCopiedLan(true);
          setTimeout(() => setCopiedLan(false), 2500);
        } else {
          setCopiedCloud(true);
          setTimeout(() => setCopiedCloud(false), 2500);
        }
        notify.success('Display URL copied to clipboard!');
      } else {
        notify.info('Clipboard access unavailable. Please copy the URL manually.');
      }
    } catch {
      notify.error('Could not copy TV display URL to clipboard.');
    }
  }, []);

  return (
    <Card testID="waiting-area-tv-settings-card">
      <CardHeader
        icon="tv"
        title="Waiting Area TV Display"
        subtitle="Manage waiting room screens, passcode security, audio chimes, and patient privacy"
        rightAction={
          <Badge
            label={maskNames ? 'Privacy Masking On' : 'Full Names Visible'}
            variant={maskNames ? 'success' : 'warning'}
            size="sm"
          />
        }
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={4} />
        ) : (
          <View style={styles.container}>
            {/* Screen Privacy Controls */}
            <View style={styles.sectionBlock}>
              <View style={styles.toggleRow}>
                <View style={styles.toggleInfo}>
                  <View style={styles.titleWithIcon}>
                    <Icon name="shield" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Hide Patient Full Names on Screen
                    </ThemedText>
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Shows only first name and last initial (e.g. Cassandra A.) on waiting room screens.
                  </ThemedText>
                </View>
                <Switch
                  value={maskNames}
                  onValueChange={handleToggleMask}
                  accessibilityLabel="Toggle Patient Name Masking on TV Display"
                />
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleInfo}>
                  <View style={styles.titleWithIcon}>
                    <Icon name="staff" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Show Attending Physician / Staff Name
                    </ThemedText>
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Displays the clinician or staff name below the room or station on waiting room screens.
                  </ThemedText>
                </View>
                <Switch
                  value={showPhysicianName}
                  onValueChange={handleTogglePhysicianName}
                  accessibilityLabel="Toggle Physician Name Display on TV Screens"
                />
              </View>
            </View>

            {/* 1. Display Links */}
            <TvDisplayUrlCards
              publicCloudTvUrl={publicCloudTvUrl}
              localLanUrl={localLanUrl}
              isPinConfigured={isPinConfigured}
              copiedCloud={copiedCloud}
              copiedLan={copiedLan}
              onCopyCloud={() => publicCloudTvUrl && copyToClipboard(publicCloudTvUrl, 'cloud')}
              onCopyLan={() => copyToClipboard(localLanUrl, 'lan')}
              onOpenUrl={openUrl}
            />

            {/* 2. Passcode Security */}
            <TvPasscodeSection
              pinInput={pinInput}
              activePin={activePin}
              isPinConfigured={isPinConfigured}
              isPinDirty={isPinDirty}
              savingPin={savingPin}
              onChangePin={setPinInput}
              onSavePin={handleSavePin}
              onGeneratePin={handleGeneratePin}
            />

            {/* 3. Audio & Voice Announcements */}
            <TvAudioAndVoiceSection
              soundTheme={soundTheme}
              voiceEnabled={voiceEnabled}
              onSelectTheme={handleSelectTheme}
              onToggleVoice={handleToggleVoice}
              onTestAnnouncement={handleTestAnnouncement}
            />
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.xl,
  },
  sectionBlock: {
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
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
});
