import React from 'react';
import { Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack';
import BackButton from '../../components/ui/BackButton';
import IconButton from '../../components/ui/IconButton';
import { useAppTheme } from '../../contexts/ThemeContext';

function NativeHeaderBackButton({ canGoBack }: { canGoBack?: boolean }) {
  const navigation = useNavigation<any>();
  const { spacing, sizes } = useAppTheme();

  if (!canGoBack) {
    return null;
  }

  return (
    <BackButton
      hitSize={sizes.controlSm + spacing.xs}
      onPress={() => {
        if (navigation.canGoBack()) {
          navigation.goBack();
        }
      }}
      style={
        Platform.OS === 'android'
          ? { marginRight: spacing.md }
          : Platform.OS === 'web'
            ? { marginLeft: spacing.md, marginRight: spacing.sm }
            : undefined
      }
    />
  );
}

/**
 * Circular outline Settings gear header button for My Profile native stack header.
 */
export function NativeHeaderSettingsButton() {
  const navigation = useNavigation<any>();
  const { spacing, sizes } = useAppTheme();

  return (
    <IconButton
      icon="settings"
      tone="outline"
      color="text"
      size={sizes.iconMd}
      hitSize={sizes.controlSm + spacing.xs}
      accessibilityLabel="Settings"
      tooltipPlacement="bottom"
      onPress={() => navigation.navigate('Main', { screen: 'SettingsScreen' })}
      style={Platform.OS === 'android' ? { marginLeft: spacing.sm } : undefined}
    />
  );
}

/**
 * Shared native-stack header options so iOS, Android, and Auth Web stack headers
 * use the exact same circular outline chevron-left BackButton as custom screen headers.
 */
export const unifiedNativeStackHeaderOptions: NativeStackNavigationOptions = {
  headerBackVisible: false,
  headerBackTitle: '',
  headerLeftBackgroundVisible: false,
  headerShadowVisible: false,
  headerLeft: ({ canGoBack }) => <NativeHeaderBackButton canGoBack={canGoBack} />,
};
