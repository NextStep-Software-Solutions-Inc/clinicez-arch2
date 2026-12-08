import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../contexts/AuthContext';
import { SettingsRow, SettingsSection } from '@ui/SettingsItem';
import Button from '@ui/Button';
import ThemedText from '@ui/ThemedText';
import { editorialType } from '../../../constants/editorialTypography';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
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

export default function NotificationsSettingsScreenWeb() {
  const { colors, spacing, radii } = useAppTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { permissionStatus, requestPermissions, refreshNotifications } = useNotificationContext();

  const [prefs, setPrefs] = useState<NotificationPreference[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const browserSupported =
    typeof window !== 'undefined' && typeof (window as any).Notification !== 'undefined';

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

  const handleInAppToggle = async (category: NotificationCategory, value: boolean) => {
    const current = prefs.find((p) => p.category === category);
    const push = current?.pushEnabled ?? true;
    setPrefs((prev) =>
      prev.map((p) => (p.category === category ? { ...p, inAppEnabled: value } : p)),
    );
    await setPreferenceWithSync(getToken, patientId, category, push, value);
  };

  const handlePushToggle = async (category: NotificationCategory, value: boolean) => {
    if (value && permissionStatus === 'undetermined') {
      await requestPermissions();
    }
    const current = prefs.find((p) => p.category === category);
    const inApp = current?.inAppEnabled ?? true;
    setPrefs((prev) =>
      prev.map((p) => (p.category === category ? { ...p, pushEnabled: value } : p)),
    );
    await setPreferenceWithSync(getToken, patientId, category, value, inApp);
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

  const handleSendTestAlert = async () => {
    if (browserSupported && permissionStatus === 'undetermined') {
      await requestPermissions();
    }
    const title = 'Test Notification';
    const body = 'Live in-app banners and browser notifications are active in Clinic EZ.';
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

  const isDenied = permissionStatus === 'denied';
  const isGranted = permissionStatus === 'granted';

  const pushSection = (
    <SettingsSection
      title="Browser & Push Alerts"
      footer="Controls desktop/mobile push delivery synced across your signed-in devices."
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
              value: pref.pushEnabled && !isDenied,
              onValueChange: (v) => void handlePushToggle(cat.id, v),
              disabled: isLoading || isDenied,
            }}
            disabled={isLoading || isDenied}
          />
        );
      })}
    </SettingsSection>
  );

  const inAppSection = (
    <SettingsSection
      title="In-App Toast & Feed Categories"
      footer="Customize which types of health updates and floating toast alerts appear in your feed."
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
  );

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        {
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: layout.pageTopPadding,
          paddingBottom: layout.pageBottomPadding,
          maxWidth: isDesktop
            ? layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.content)
            : layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.form),
          alignSelf: 'center',
          width: '100%',
        },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* Browser & In-App Notification Status Strip (borderless tonal wash) */}
      <View
        style={{
          backgroundColor: isDenied
            ? colors.warningBg
            : isGranted
              ? colors.successBg
              : colors.primaryLight,
          borderRadius: radii.xl,
          padding: spacing.lg,
          marginBottom: spacing['2xl'],
          gap: spacing.md,
        }}
      >
        <ThemedText
          variant="bodyMedium"
          color={isDenied ? 'warningText' : isGranted ? 'successText' : 'primaryText'}
          style={editorialType.rowTitle}
        >
          {isDenied
            ? 'Browser Notifications Blocked'
            : isGranted
              ? 'In-App & Browser Notifications Active'
              : 'Enable Browser Notifications'}
        </ThemedText>
        <ThemedText variant="small" color="textSecondary" style={[editorialType.subtitle, { lineHeight: 20 }]}>
          {isDenied
            ? 'Live in-app banners remain active while Clinic EZ is open. To restore desktop or mobile browser alerts, allow notifications in your browser site settings.'
            : isGranted
              ? 'You will receive real-time floating alerts in Clinic EZ as well as browser notifications for important updates.'
              : 'Live in-app alerts are active. Allow browser notifications to get timely reminders even in another tab.'}
        </ThemedText>
        {browserSupported && permissionStatus === 'undetermined' ? (
          <View style={{ alignSelf: 'flex-start' }}>
            <Button
              label="Allow Browser Alerts"
              variant="primary"
              size="sm"
              shape="pill"
              onPress={() => void requestPermissions()}
            />
          </View>
        ) : null}
      </View>

      {isDesktop ? (
        <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
          <View style={styles.desktopCol}>{pushSection}</View>
          <View style={styles.desktopCol}>{inAppSection}</View>
        </View>
      ) : (
        <>
          {pushSection}
          {inAppSection}
        </>
      )}

      {/* Feed & Diagnostics */}
      <SettingsSection
        title="Feed Management"
        bodyStyle={{ backgroundColor: colors.transparent, borderColor: colors.transparent }}
      >
        <SettingsRow
          title="Send Test Notification"
          subtitle="Preview the live floating toast and test browser notification delivery"
          right={{ type: 'none' }}
          onPress={() => void handleSendTestAlert()}
        />
        <SettingsRow
          title="Clear All Notifications"
          subtitle="Remove all notifications from your in-app feed"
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
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  desktopCol: {
    flex: 1,
    minWidth: 0,
  },
});
