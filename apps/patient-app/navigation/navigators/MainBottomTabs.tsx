import { createBottomTabNavigator, createBottomTabScreen } from '@react-navigation/bottom-tabs';
import { MaterialSymbol } from '@react-navigation/native';
import { ColorValue, Platform } from 'react-native';
import { isLiquidGlassSupported } from '@callstack/liquid-glass';
import { AppIcon, type IconName } from '../../components/ui/Icon';

import HomeStack from './HomeStack';
import FilesStack from './FilesStack';
import AppointmentsStack from './AppointmentsStack';
import MessagesStack from './MessagesStack';

interface TabDefinition {
  title: string;
  screen: Parameters<typeof createBottomTabScreen>[0]['screen'];
  androidSymbol: 'home' | 'monitor_heart' | 'calendar_today' | 'chat_bubble';
  iosSymbol: 'house.fill' | 'heart.text.square.fill' | 'calendar' | 'bubble.left.fill';
  webIcon: IconName;
}

const TAB_DEFINITIONS = {
  HomeScreen: {
    title: 'Home',
    screen: HomeStack,
    androidSymbol: 'home',
    iosSymbol: 'house.fill',
    webIcon: 'home',
  },
  RecordsScreen: {
    title: 'Records',
    screen: FilesStack,
    androidSymbol: 'monitor_heart',
    iosSymbol: 'heart.text.square.fill',
    webIcon: 'heartPulse',
  },
  AppointmentsScreen: {
    title: 'Appointments',
    screen: AppointmentsStack,
    androidSymbol: 'calendar_today',
    iosSymbol: 'calendar',
    webIcon: 'calendar',
  },
  MessagesScreen: {
    title: 'Messages',
    screen: MessagesStack,
    androidSymbol: 'chat_bubble',
    iosSymbol: 'bubble.left.fill',
    webIcon: 'chat',
  },
} as const satisfies Record<string, TabDefinition>;

type TabScreenKey = keyof typeof TAB_DEFINITIONS;

let isMaterialSymbolSupported: boolean | null = null;
let isRoundedVariantSupported: boolean | null = null;

/**
 * Safely probes native Android host for MaterialSymbols fonts bundled in the APK assets.
 *
 * - If host APK has MaterialSymbolsRounded font bundled -> uses rounded variant.
 * - If host APK only has default Outlined font (e.g. existing installed APK before rebuild)
 *   -> gracefully falls back to default without throwing "No MaterialSymbols font found for variant: Rounded".
 * - If host APK has no MaterialSymbols fonts -> falls back to crisp Lucide icon.
 */
const checkAndroidSymbolSupport = (): { supported: boolean; rounded: boolean } => {
  if (Platform.OS !== 'android') return { supported: false, rounded: false };
  if (isMaterialSymbolSupported !== null && isRoundedVariantSupported !== null) {
    return {
      supported: isMaterialSymbolSupported,
      rounded: isRoundedVariantSupported,
    };
  }

  // 1. Probe if Rounded variant is available in host APK assets
  try {
    if (typeof MaterialSymbol?.getImageSource === 'function') {
      MaterialSymbol.getImageSource({
        name: 'home',
        variant: 'rounded',
        size: 24,
      });
      isRoundedVariantSupported = true;
      isMaterialSymbolSupported = true;
      return { supported: true, rounded: true };
    }
  } catch {
    isRoundedVariantSupported = false;
  }

  // 2. Probe if base (Outlined) variant is available in host APK assets
  try {
    if (typeof MaterialSymbol?.getImageSource === 'function') {
      MaterialSymbol.getImageSource({
        name: 'home',
        size: 24,
      });
      isMaterialSymbolSupported = true;
      return { supported: true, rounded: false };
    }
  } catch {
    isMaterialSymbolSupported = false;
  }

  isMaterialSymbolSupported = false;
  return { supported: false, rounded: false };
};

const resolveTabIcon = (tab: TabDefinition) => {
  if (Platform.OS === 'ios') {
    return {
      type: 'sfSymbol' as const,
      name: tab.iosSymbol,
    };
  }

  if (Platform.OS === 'android') {
    const { supported, rounded } = checkAndroidSymbolSupport();
    if (supported) {
      return {
        type: 'materialSymbol' as const,
        name: tab.androidSymbol,
        ...(rounded ? { variant: 'rounded' as const } : {}),
      };
    }
  }

  return ({ color, size }: { color: ColorValue; size: number }) => (
    <AppIcon name={tab.webIcon} color={color} size={size} />
  );
};

const HIDE_TAB_BAR_CHILD_ROUTES = new Set([
  'FileViewerScreen',
  'FilesUploadScreen',
  'ExternalOpenConsentScreen',
]);

const createScreen = (key: TabScreenKey) => {
  const tab = TAB_DEFINITIONS[key];
  return createBottomTabScreen({
    screen: tab.screen,
    options: ({ route }) => {
      const state = (route as any).state as { index?: number; routes?: Array<{ name: string }> } | undefined;
      const activeIdx = state?.index ?? (state?.routes ? state.routes.length - 1 : 0);
      const childRoute = state?.routes?.[activeIdx]?.name;
      const hideTabBar = Boolean(childRoute && HIDE_TAB_BAR_CHILD_ROUTES.has(childRoute));
      return {
        title: tab.title,
        tabBarIcon: resolveTabIcon(tab),
        tabBarStyle: hideTabBar ? { display: 'none' } : undefined,
      };
    },
  });
};

const MainBottomTabs = createBottomTabNavigator({
  // Native implementation delivers:
  // - Android: 100% native Material 3 BottomNavigationView with active pill indicator & ripple
  // - iOS: 100% native UITabBar with SF Symbols & Liquid Glass translucency
  // - Web: JavaScript tab bar with crisp Lucide icons
  screenOptions: ({ theme }) => ({
    animation: 'shift',
    tabBarActiveTintColor: theme.colors.primary,
    tabBarActiveIndicatorColor:
      typeof theme.colors.primary === 'string' ? `${theme.colors.primary}26` : undefined,
    tabBarStyle: {
      backgroundColor: isLiquidGlassSupported && Platform.OS === 'ios' ? 'transparent' : undefined,
    },
  }),
  screens: {
    HomeScreen: createScreen('HomeScreen'),
    RecordsScreen: createScreen('RecordsScreen'),
    AppointmentsScreen: createScreen('AppointmentsScreen'),
    MessagesScreen: createScreen('MessagesScreen'),
  },
});

export default MainBottomTabs;
