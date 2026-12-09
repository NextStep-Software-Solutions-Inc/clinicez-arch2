import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useUser } from '@clerk/expo';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { useAuth } from '../../../contexts/AuthContext';
import { TEXT_SCALE_LABELS, useAppearance } from '../../../contexts/AppearanceContext';
import { SettingsRow, SettingsSection } from '@ui/SettingsItem';
import PinModal from '@ui/PinModal';
import ProfileCard from '../../../components/ProfileCard';
import { dialog } from '@utils/dialog';
import { useOptionalPatientTour } from '../../../components/tour';

const THEME_LABELS: Record<string, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

export default function SettingsScreenWeb() {
  const navigation = useNavigation<any>();
  const { colors } = useAppTheme();
  const layout = useScreenLayout();
  const { user, isLoaded: isUserLoaded } = useUser();
  const { logout, hasPIN } = useAuth();
  const { themePreference, textScale } = useAppearance();
  const patientTour = useOptionalPatientTour();
  const [changePwdPinVisible, setChangePwdPinVisible] = useState(false);

  const isPasswordEnabled = isUserLoaded ? user?.passwordEnabled !== false : true;

  const handleLogout = () => {
    dialog.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await logout();
        },
      },
    ]);
  };

  const handleChangePasswordPress = () => {
    if (hasPIN) {
      setChangePwdPinVisible(true);
    } else {
      navigation.navigate('Main', { screen: 'ChangePasswordScreen' });
    }
  };

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: colors.background }]}
      contentContainerStyle={[
        styles.scrollContent,
        {
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: layout.pageTopPadding,
          paddingBottom: layout.pageBottomPadding,
        },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.container, { maxWidth: SCREEN_MAX_WIDTH.content }]}>
      <ProfileCard />

      {/* Account */}
      <SettingsSection title="Account">
        <SettingsRow
          title="My devices"
          subtitle="Manage where you're signed in"
          icon={{ android: 'devices', ios: 'iphone' }}
          iconColor={colors.primary}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'MyDevicesScreen' })}
        />
        <SettingsRow
          title="Sign Out"
          icon={{ android: 'logout', ios: 'rectangle.portrait.and.arrow.right' }}
          iconColor={colors.emergency}
          right={{ type: 'none' }}
          onPress={handleLogout}
          destructive
        />
      </SettingsSection>

      {/* Security */}
      <SettingsSection title="Security">
        <SettingsRow
          title="Security"
          subtitle={hasPIN ? 'PIN protection' : 'No PIN set'}
          icon={{ android: 'security', ios: 'lock.shield.fill' }}
          iconColor={colors.success}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'SecuritySettingsScreen' })}
        />
        {hasPIN && (
          <SettingsRow
            title="Change PIN"
            icon={{ android: 'password', ios: 'key.fill' }}
            iconColor={colors.purple}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'ChangePINScreen' })}
          />
        )}
        <SettingsRow
          title={isPasswordEnabled ? 'Change Password' : 'Set Password'}
          subtitle={isPasswordEnabled ? 'Update your account password' : 'Add a password to your account'}
          icon={{ android: 'manage_accounts', ios: 'lock.rotation' }}
          iconColor={colors.urgent}
          right={{ type: 'chevron' }}
          onPress={handleChangePasswordPress}
        />
        <SettingsRow
          title="Privacy & Communications"
          subtitle="Privacy blur & hidden messages"
          icon={{ android: 'visibility', ios: 'eye.fill' }}
          iconColor={colors.primary}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'PrivacySettingsScreen' })}
        />
      </SettingsSection>

      {/* Appearance */}
      <SettingsSection title="Appearance">
        <SettingsRow
          title="Theme"
          subtitle={THEME_LABELS[themePreference]}
          icon={{ android: 'palette', ios: 'paintpalette.fill' }}
          iconColor={colors.warning}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'AppearanceSettingsScreen' })}
        />
        <SettingsRow
          title="Text Size"
          subtitle={TEXT_SCALE_LABELS[textScale]}
          icon={{ android: 'text_fields', ios: 'textformat.size' }}
          iconColor={colors.primary}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'AppearanceSettingsScreen' })}
        />
      </SettingsSection>

      {/* Notifications */}
      <SettingsSection title="Notifications">
        <SettingsRow
          title="Notifications"
          subtitle="Browser & in-app alert preferences"
          icon={{ android: 'notifications', ios: 'bell.fill' }}
          iconColor={colors.primary}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'NotificationsSettingsScreen' })}
        />
      </SettingsSection>

      {/* Help & Guided Tour */}
      {patientTour && (
        <SettingsSection title="Help & Guided Tour">
          <SettingsRow
            title="Take a Quick Tour"
            subtitle="Full walkthrough of Home, Records, Appointments & Messages"
            icon={{ android: 'helpCircle', ios: 'questionmark.circle.fill' }}
            iconColor={colors.primary}
            right={{ type: 'chevron' }}
            onPress={() => patientTour.startHomeTour()}
          />
          <SettingsRow
            title="Records & Sharing Guide"
            subtitle="Preview health records & category filters"
            icon={{ android: 'folder', ios: 'folder.fill' }}
            iconColor={colors.success}
            right={{ type: 'chevron' }}
            onPress={() => patientTour.startTourById('patient-records-tour')}
          />
          <SettingsRow
            title="Appointments & Teleconsult Guide"
            subtitle="Preview clinic visits & video consultations"
            icon={{ android: 'calendar', ios: 'calendar' }}
            iconColor={colors.warning}
            right={{ type: 'chevron' }}
            onPress={() => patientTour.startTourById('patient-appointments-tour')}
          />
          <SettingsRow
            title="Reset Tour Tips"
            subtitle="Show first-time spotlight tips again"
            icon={{ android: 'rotateCcw', ios: 'arrow.counterclockwise' }}
            iconColor={colors.info}
            right={{ type: 'none' }}
            onPress={() => {
              void patientTour.resetAllPatientTours().then(() => {
                dialog.alert(
                  'Tour Tips Reset',
                  'First-time guided tour tips will appear again on your next visit to Home.',
                );
              });
            }}
          />
        </SettingsSection>
      )}

      {/* About */}
      <SettingsSection title="About">
        <SettingsRow
          title="About Clinic EZ"
          icon={{ android: 'info', ios: 'info.circle.fill' }}
          iconColor={colors.textMuted}
          right={{ type: 'chevron' }}
          onPress={() => navigation.navigate('Main', { screen: 'AboutSettingsScreen' })}
        />
      </SettingsSection>

      {/* Debug (dev only) */}
      {__DEV__ && (
        <SettingsSection title="Debug" footer="This section is only visible in development builds.">
          <SettingsRow
            title="Developer Tools"
            icon={{ android: 'code', ios: 'hammer.fill' }}
            iconColor={colors.purple}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'DebugSettingsScreen' })}
          />
        </SettingsSection>
      )}

      <PinModal
        visible={changePwdPinVisible}
        title="Confirm PIN"
        subtitle={
          isPasswordEnabled
            ? 'Enter your PIN before changing your password.'
            : 'Enter your PIN before setting your password.'
        }
        onSuccess={() => {
          setChangePwdPinVisible(false);
          navigation.navigate('Main', { screen: 'ChangePasswordScreen' });
        }}
        onDismiss={() => setChangePwdPinVisible(false)}
      />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    flexGrow: 1,
  },
  container: {
    width: '100%',
    alignSelf: 'center',
  },
});
