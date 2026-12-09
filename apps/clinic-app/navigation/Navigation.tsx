import React from 'react';
import { ColorValue, StyleSheet, View } from 'react-native';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import {
  createStaticNavigation,
  DarkTheme,
  DefaultTheme,
  useNavigation,
  type StaticParamList,
  type Theme as ReactNavigationTheme,
} from '@react-navigation/native';
import Icon, { IconName } from '../components/ui/Icon';
import { applyFontFamily } from '../constants/fonts';
import { getActiveThemeState, theme } from '../constants/theme';
import { useBreakpoint } from '../utils/useBreakpoint';
import MobileBottomTabBar from '../components/layout/MobileBottomTabBar';
import DashboardScreen from './screens/Dashboard.screen';
import PatientsScreen from './screens/Patients.screen';
import ConsultationsScreen from './screens/Consultations.screen';
import AppointmentsScreen from './screens/Appointments.screen';
import BillingScreen from './screens/Billing.screen';
import ToolsScreen from './screens/Tools.screen';
import SettingsScreen from './screens/Settings.screen';
import ProfileScreen from './screens/Profile.screen';
import ResultReviewScreen from './screens/ResultReview.screen';
import ShareImportScreen from './screens/ShareImport.screen';
import AuditScreen from './screens/Audit.screen';
import { parseBooleanRouteParam } from '../components/consultation';
import ClinicChatDrawerHost from '../components/comms/ClinicChatDrawerHost';
import ClinicNotificationCenterModal from '../components/notifications/ClinicNotificationCenterModal';
import TeleconsultWaitingRoomModal from '../components/teleconsult/TeleconsultWaitingRoomModal';
import { ClinicNotificationsProvider } from '../context/ClinicNotificationsContext';
import { useClinicNotifications } from '../hooks/useClinicNotifications';
import { getLinkingPrefixes } from '../utils/appSchemes';
import { ClinicTourProvider } from '../components/tour';

/**
 * Bottom tab bar for phones only. Workstation widths use the sidebar instead.
 * Implemented as a custom `tabBar` so it reacts to window resizes (a `screenOptions`
 * callback only runs on navigation and cannot subscribe to dimensions).
 */
function ResponsiveTabBar(props: BottomTabBarProps) {
  const { isWorkstation } = useBreakpoint();
  if (isWorkstation) return null;
  return <MobileBottomTabBar {...props} />;
}

const tabIcon = (name: IconName) => ({ color }: { focused: boolean; color: ColorValue; size: number }) => (
  <Icon name={name} size={theme.sizes.iconMd} color={typeof color === 'string' ? color : theme.colors.textMuted} />
);

const navStyles = StyleSheet.create({
  navigatorRoot: {
    flex: 1,
  },
});

function ClinicNotificationDrawerHost() {
  const {
    notifications,
    unreadCount,
    loading,
    refreshing,
    error,
    isDrawerOpen,
    closeDrawer,
    markAsRead,
    markAllAsRead,
    refresh,
  } = useClinicNotifications();

  return (
    <ClinicNotificationCenterModal
      visible={isDrawerOpen}
      onClose={closeDrawer}
      notifications={notifications}
      unreadCount={unreadCount}
      loading={loading}
      refreshing={refreshing}
      error={error}
      onMarkRead={markAsRead}
      onMarkAllRead={markAllAsRead}
      onRefresh={refresh}
    />
  );
}

function NavigatorOverlays({ children }: { children: React.ReactNode }) {
  const navigation = useNavigation<any>();
  const handleNavigateToChart = React.useCallback(
    (patientId?: string, patientName?: string) => {
      navigation?.navigate?.('Consultations', {
        patientId,
        patientName,
      });
    },
    [navigation],
  );

  return (
    <ClinicTourProvider>
      <View style={navStyles.navigatorRoot}>
        {children}
        <ClinicChatDrawerHost />
        <ClinicNotificationDrawerHost />
        <TeleconsultWaitingRoomModal onNavigateToChart={handleNavigateToChart} />
      </View>
    </ClinicTourProvider>
  );
}

const Tab = createBottomTabNavigator({
  implementation: 'custom',
  tabBar: (props: BottomTabBarProps) => <ResponsiveTabBar {...props} />,
  layout: ({ children }: { children: React.ReactNode }) => (
    <ClinicNotificationsProvider>
      <NavigatorOverlays>{children}</NavigatorOverlays>
    </ClinicNotificationsProvider>
  ),
  screenOptions: {
    headerShown: false,
    tabBarActiveTintColor: theme.colors.primary,
    tabBarInactiveTintColor: theme.colors.textMuted,
    tabBarStyle: {
      backgroundColor: theme.colors.surface,
      borderTopColor: theme.colors.border,
    },
    tabBarLabelStyle: applyFontFamily({
      fontSize: theme.fontSizes.xs,
      fontWeight: '600',
    }),
  },
  screens: {
    Dashboard: {
      screen: DashboardScreen,
      linking: {
        path: 'dashboard',
        alias: [''],
        parse: {
          tab: String,
          report: String,
          status: String,
          queueStatus: String,
          preset: String,
          acuity: String,
          visitType: String,
          repPreset: String,
          repStart: String,
          repEnd: String,
          eodDate: String,
        },
      },
      options: {
        title: 'Dashboard',
        tabBarIcon: tabIcon('dashboard'),
      },
    },
    Patients: {
      screen: PatientsScreen,
      linking: {
        path: 'patients',
        parse: {
          filter: String,
          view: String,
          chartTab: String,
          openRegister: parseBooleanRouteParam,
        },
      },
      options: {
        title: 'Patients',
        tabBarIcon: tabIcon('patients'),
      },
    },
    Consultations: {
      screen: ConsultationsScreen,
      linking: {
        path: 'consultations',
        parse: {
          chartTab: String,
          queueView: String,
          station: String,
          consultationId: String,
          forceSeparateVisit: parseBooleanRouteParam,
        },
      },
      options: {
        title: 'Consultations',
        tabBarLabel: 'Consults',
        tabBarIcon: tabIcon('consultations'),
      },
    },
    Appointments: {
      screen: AppointmentsScreen,
      linking: {
        path: 'appointments',
        parse: {
          view: String,
          status: String,
          doctorId: String,
          date: String,
        },
      },
      options: {
        title: 'Appointments',
        tabBarLabel: 'Appts',
        tabBarIcon: tabIcon('appointments'),
      },
    },
    Billing: {
      screen: BillingScreen,
      linking: {
        path: 'billing',
        parse: {
          mode: String,
        },
      },
      options: {
        title: 'Billing',
        tabBarLabel: 'Billing',
        tabBarIcon: tabIcon('billing'),
      },
    },
    ResultReview: {
      screen: ResultReviewScreen,
      linking: {
        path: 'result-review',
        parse: {
          state: String,
          scope: String,
          orderId: String,
          patientId: String,
        },
      },
      options: {
        title: 'Result review',
        tabBarLabel: 'Results',
        tabBarIcon: tabIcon('lab'),
      },
    },
    ShareImport: {
      screen: ShareImportScreen,
      linking: 'scan-patient',
      options: {
        title: 'Import Patient',
        tabBarLabel: 'Import',
        tabBarIcon: tabIcon('scan'),
      },
    },
    Tools: {
      screen: ToolsScreen,
      linking: {
        path: 'tools',
        alias: ['yakap'],
        parse: {
          tab: String,
          tool: String,
        },
      },
      options: {
        title: 'Tools',
        tabBarLabel: 'Tools',
        tabBarIcon: tabIcon('tools'),
      },
    },
    Settings: {
      screen: SettingsScreen,
      linking: {
        path: 'settings',
        parse: {
          tab: String,
        },
      },
      options: {
        title: 'Settings',
        tabBarIcon: tabIcon('settings'),
      },
    },
    Audit: {
      screen: AuditScreen,
      linking: 'audit',
      options: {
        title: 'Audit Log',
        tabBarIcon: tabIcon('scroll'),
      },
    },
    Profile: {
      screen: ProfileScreen,
      linking: {
        path: 'profile',
        parse: {
          tab: String,
        },
      },
      options: {
        title: 'My Profile',
        tabBarIcon: tabIcon('staff'),
      },
    },
  },
});

export type RootTabParamList = StaticParamList<typeof Tab>;

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootTabParamList {}
  }
}

export const linkingOptions = {
  enabled: 'auto' as const,
  prefixes: [
    ...getLinkingPrefixes(),
    ...(typeof window !== 'undefined' && window.location?.origin
      ? [`${window.location.origin}/`, window.location.origin]
      : []),
    '/',
  ],
};

/** Builds a reactive React Navigation theme aligned with the active Light/Dark scheme and brand palette. */
export function buildNavigationTheme(
  isDark: boolean = false,
  resolvedColors?: Partial<Record<string, string>>,
): ReactNavigationTheme {
  const baseTheme = isDark ? DarkTheme : DefaultTheme;
  const fallbackColors = getActiveThemeState().resolvedColors;
  const source = resolvedColors ?? fallbackColors;

  return {
    ...baseTheme,
    dark: isDark,
    colors: {
      ...baseTheme.colors,
      primary: source.primary ?? fallbackColors.primary,
      background: source.background ?? fallbackColors.background,
      card: source.surface ?? fallbackColors.surface,
      text: source.text ?? fallbackColors.text,
      border: source.border ?? fallbackColors.border,
      notification: source.emergency ?? fallbackColors.emergency,
    },
  };
}

/** Navigation container theme so React Navigation chrome matches the Clinic EZ tokens. */
export const navigationTheme: ReactNavigationTheme = buildNavigationTheme(false);

export const Navigation = createStaticNavigation(Tab);
