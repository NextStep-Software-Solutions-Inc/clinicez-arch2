import React, { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { useAuth } from '../../../contexts/AuthContext';
import { SettingsRow, SettingsSection } from '@ui/SettingsItem';
import Button from '@ui/Button';
import ThemedText from '@ui/ThemedText';
import { editorialType } from '../../../constants/editorialTypography';
import { useNotificationContext } from '../../../contexts/NotificationContext';
import { usePatientId } from '../../../hooks/usePatientId';
import {
  NOTIFICATION_CATEGORIES,
  getPreferences,
  setPreferenceWithSync,
  syncPreferencesFromBackend,
  type NotificationPreference,
} from '../../../services/notifications/notificationPreferencesService';
import {
  clearAllNotificationsWithSync,
  saveNotification,
  scheduleLocalNotification,
  seedMockNotifications,
} from '../../../services/notifications/notificationService';
import type { NotificationCategory } from '@db/schema/notifications';
import { dialog } from '@utils/dialog';

// ─── Permission Banner ─────────────────────────────────────────────────────────

function PermissionStatusCard({
  status,
  onEnablePress,
  onOpenSettings,
}: {
  status: 'granted' | 'denied' | 'undetermined';
  onEnablePress: () => void;
  onOpenSettings: () => void;
}) {
  const { colors, spacing, radii } = useAppTheme();

  if (status === 'granted') {
    return (
      <View
        style={{
          backgroundColor: colors.successBg,
          borderRadius: radii.xl,
          padding: spacing.lg,
          marginBottom: spacing['2xl'],
          gap: spacing.xxs,
        }}
      >
        <ThemedText variant="bodyMedium" color="successText" style={editorialType.rowTitle}>
          Push Notifications Active
        </ThemedText>
        <ThemedText variant="small" color="successText" style={editorialType.subtitle}>
          This device is registered to receive real-time care team, lab, and appointment alerts.
        </ThemedText>
      </View>
    );
  }

  const isDenied = status === 'denied';
  return (
    <View
      style={{
        backgroundColor: isDenied ? colors.emergencyBg : colors.primaryLight,
        borderRadius: radii.xl,
        padding: spacing.lg,
        marginBottom: spacing['2xl'],
        gap: spacing.md,
      }}
    >
      <View style={{ gap: spacing.xxs }}>
        <ThemedText variant="bodyMedium" color={isDenied ? 'emergencyText' : 'primaryText'} style={editorialType.rowTitle}>
          {isDenied ? 'Push Notifications Disabled' : 'Enable Push Notifications'}
        </ThemedText>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {isDenied
            ? 'OS notification permission is currently turned off. Open system settings to re-enable alerts.'
            : 'Allow notifications for upcoming appointment reminders, lab updates, and care messages.'}
        </ThemedText>
      </View>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button
          label={isDenied ? 'Open System Settings' : 'Enable Notifications'}
          variant={isDenied ? 'danger' : 'primary'}
          size="sm"
          shape="pill"
          onPress={isDenied ? onOpenSettings : onEnablePress}
        />
      </View>
    </View>
  );
}

// ─── Screen ────────────────────────────────────────────────────────────────────

export default function NotificationsSettingsScreen() {
  const { colors } = useAppTheme();
  const layout = useScreenLayout();
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { permissionStatus, requestPermissions, refreshNotifications } =
    useNotificationContext();

  const [prefs, setPrefs] = useState<NotificationPreference[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadPrefs = useCallback(async () => {
    try {
      const localRows = await getPreferences(patientId);
      setPrefs(localRows);
    } finally {
      setIsLoading(false);
    }
    try {
      await syncPreferencesFromBackend(getToken, patientId);
      const syncedRows = await getPreferences(patientId);
      setPrefs(syncedRows);
    } catch {
      // Offline-tolerant; local SQLite prefs remain active
    }
  }, [getToken, patientId]);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const handlePushToggle = async (category: NotificationCategory, value: boolean) => {
    const current = prefs.find((p) => p.category === category);
    const inApp = current?.inAppEnabled ?? true;
    setPrefs((prev) =>
      prev.map((p) => (p.category === category ? { ...p, pushEnabled: value } : p)),
    );
    await setPreferenceWithSync(getToken, patientId, category, value, inApp);
  };

  const handleInAppToggle = async (category: NotificationCategory, value: boolean) => {
    const current = prefs.find((p) => p.category === category);
    const push = current?.pushEnabled ?? true;
    setPrefs((prev) =>
      prev.map((p) => (p.category === category ? { ...p, inAppEnabled: value } : p)),
    );
    await setPreferenceWithSync(getToken, patientId, category, push, value);
  };

  const handleOpenSystemSettings = async () => {
    await Linking.openSettings();
  };

  const handleClearAll = () => {
    dialog.alert(
      'Clear All Notifications',
      'This will permanently remove all notifications from the feed. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            await clearAllNotificationsWithSync(getToken, patientId);
            refreshNotifications();
          },
        },
      ],
    );
  };

  const handleSendTestNotification = async () => {
    if (permissionStatus === 'undetermined') {
      await requestPermissions();
    }
    const title = 'Test Notification';
    const body = 'Push and in-app notifications are working on this device.';
    if (patientId) {
      await saveNotification(patientId, {
        type: 'system',
        category: 'system',
        title,
        body,
      });
      refreshNotifications();
    }
    await scheduleLocalNotification(title, body, { type: 'system', category: 'system' });
  };

  const getPref = (category: NotificationCategory): NotificationPreference => {
    return (
      prefs.find((p) => p.category === category) ?? {
        id: '',
        patientId,
        category,
        pushEnabled: true,
        inAppEnabled: true,
        updatedAt: new Date(),
      }
    );
  };

  const normalizedStatus =
    permissionStatus === 'granted'
      ? 'granted'
      : permissionStatus === 'denied'
        ? 'denied'
        : 'undetermined';

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[
        styles.container,
        {
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: layout.pageTopPadding,
          paddingBottom: layout.pageBottomPadding,
          maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.form),
          alignSelf: 'center',
          width: '100%',
        },
      ]}
    >
      <PermissionStatusCard
        status={normalizedStatus}
        onEnablePress={() => void requestPermissions()}
        onOpenSettings={() => void handleOpenSystemSettings()}
      />

      {/* Push Notifications */}
      <SettingsSection
        title="Push Notifications"
        footer="Delivered to this device even when Clinic EZ is in the background."
        bodyStyle={{ backgroundColor: colors.transparent, borderColor: colors.transparent }}
      >
        {NOTIFICATION_CATEGORIES.map((cat) => {
          const pref = getPref(cat.id);
          const disabled = normalizedStatus === 'denied';
          return (
            <SettingsRow
              key={cat.id}
              title={cat.label}
              subtitle={cat.description}
              right={{
                type: 'switch',
                value: pref.pushEnabled && !disabled,
                onValueChange: (v) => void handlePushToggle(cat.id, v),
                disabled: isLoading || disabled,
              }}
              disabled={isLoading || disabled}
            />
          );
        })}
      </SettingsSection>

      {/* In-App Notifications */}
      <SettingsSection
        title="In-App Notifications"
        footer="Control live toast banners and alerts shown inside your notification inbox."
        bodyStyle={{ backgroundColor: colors.transparent, borderColor: colors.transparent }}
      >
        {NOTIFICATION_CATEGORIES.map((cat) => {
          const pref = getPref(cat.id);
          return (
            <SettingsRow
              key={cat.id}
              title={cat.label}
              subtitle={cat.description}
              right={{
                type: 'switch',
                value: pref.inAppEnabled,
                onValueChange: (v) => void handleInAppToggle(cat.id, v),
                disabled: isLoading,
              }}
              disabled={isLoading}
            />
          );
        })}
      </SettingsSection>

      {/* Advanced */}
      <SettingsSection
        title="Feed & Diagnostics"
        bodyStyle={{ backgroundColor: colors.transparent, borderColor: colors.transparent }}
      >
        <SettingsRow
          title="Send Test Notification"
          subtitle="Verify local notification delivery and live in-app banner"
          right={{ type: 'none' }}
          onPress={() => void handleSendTestNotification()}
        />
        <SettingsRow
          title="Clear All Notifications"
          subtitle="Remove all notifications from your feed"
          right={{ type: 'none' }}
          onPress={handleClearAll}
          destructive
        />
        {__DEV__ && (
          <SettingsRow
            title="Seed Mock Notifications"
            subtitle="Inserts 13 realistic mock notifications across all categories"
            right={{ type: 'none' }}
            onPress={async () => {
              await seedMockNotifications(patientId);
              refreshNotifications();
            }}
          />
        )}
      </SettingsSection>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {},
});
