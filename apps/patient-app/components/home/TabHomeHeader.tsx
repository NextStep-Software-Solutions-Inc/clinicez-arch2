import React, { memo, useCallback, useEffect, useState } from 'react';
import * as RN from 'react-native';
import { Platform, type Animated as AnimatedType } from 'react-native';
import { useNavigation } from '@react-navigation/native';

const Animated = (RN as unknown as { Animated?: typeof AnimatedType }).Animated;
const DeviceEventEmitter = (RN as unknown as { DeviceEventEmitter?: typeof RN.DeviceEventEmitter })
  .DeviceEventEmitter;
import { and, eq, isNull } from 'drizzle-orm';
import type HomeHeaderType from './HomeHeader';
import { useAuth } from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { useResolvedAvatarUri } from '../../hooks/useResolvedAvatarUri';
import { resolveProfileAvatar } from '../../services/profile/clerkProfileSync';
import { readScopedWebAvatarCache } from '../../services/profile/avatarCache';
import { db } from '../../db/index';
import { patients } from '../../db/schema/patients';
import { notifications as notificationsTable } from '../../db/schema/notifications';

export interface TabHomeHeaderProps {
  scrollY: AnimatedType.Value;
  title: string;
  subtitle: string;
  unreadCount?: number;
  showBackButton?: boolean;
  onBackPress?: () => void;
}

/**
 * Shared seamless collapsible top bar for root bottom-tab screens (Records & Messages)
 * mirroring AppointmentsScreen / HomeScreen.
 *
 * - Hides automatically on >= 768px Web workstation viewports where `WebSidebar` owns chrome.
 * - Resolves patient name, avatar, and unread notification badge defensively inside effects
 *   so isolated SSR/unit tests run without extra providers.
 */
function TabHomeHeaderComponent({
  scrollY,
  title,
  subtitle,
  unreadCount: unreadCountProp,
  showBackButton = false,
  onBackPress,
}: TabHomeHeaderProps) {
  const layout = useScreenLayout();
  const { isWorkstation } = layout;
  const navigation = useNavigation<any>();
  const { internalPatientId: patientId, getToken } = useAuth();

  const [fullName, setFullName] = useState('Patient');
  const [rawAvatarUrl, setRawAvatarUrl] = useState<string | null>(null);
  const [localUnreadCount, setLocalUnreadCount] = useState(0);

  const loadPatientAndBadge = useCallback(async () => {
    if (!patientId) {
      setFullName('Patient');
      setRawAvatarUrl(null);
      setLocalUnreadCount(0);
      return;
    }

    const webCachedAvatar = Platform.OS === 'web' ? readScopedWebAvatarCache(patientId) : null;

    try {
      const [pRows, nRows] = await Promise.all([
        db
          .select()
          .from(patients)
          .where(eq(patients.id, patientId))
          .limit(1)
          .catch(() => []),
        db
          .select()
          .from(notificationsTable)
          .where(
            and(
              eq(notificationsTable.patientId, patientId),
              eq(notificationsTable.isRead, false),
              isNull(notificationsTable.deletedAt),
            ),
          )
          .catch(() => []),
      ]);

      const p = pRows[0];
      if (p) {
        const name = [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
        if (name) setFullName(name);
      }
      setRawAvatarUrl(resolveProfileAvatar(p?.avatarUrl, webCachedAvatar, null));
      setLocalUnreadCount(Array.isArray(nRows) ? nRows.length : 0);
    } catch {
      setRawAvatarUrl(resolveProfileAvatar(null, webCachedAvatar, null));
    }
  }, [patientId]);

  useEffect(() => {
    void loadPatientAndBadge();
    if (typeof DeviceEventEmitter?.addListener !== 'function') return;

    const subProfile = DeviceEventEmitter.addListener('profile-synced', () => {
      void loadPatientAndBadge();
    });
    const subNotif = DeviceEventEmitter.addListener('notifications-changed', () => {
      void loadPatientAndBadge();
    });
    return () => {
      subProfile.remove();
      subNotif.remove();
    };
  }, [loadPatientAndBadge]);

  const avatarUrl = useResolvedAvatarUri(rawAvatarUrl, getToken);

  const navigateToMainRoute = useCallback(
    (screenName: string, params?: Record<string, unknown>) => {
      const parent = navigation.getParent?.();
      const grandParent = parent?.getParent?.();
      if (grandParent) {
        grandParent.navigate(screenName, params);
        return;
      }
      if (parent) {
        parent.navigate(screenName, params);
        return;
      }
      navigation.navigate('Main', { screen: screenName, params });
    },
    [navigation],
  );

  const navigateToHome = useCallback(() => {
    const parent = navigation.getParent?.();
    if (parent) {
      parent.navigate('HomeScreen');
      return;
    }
    navigation.navigate('Main', { screen: 'BottomTabs', params: { screen: 'HomeScreen' } });
  }, [navigation]);

  const hasNativeAnimated = Boolean(
    (Animated as unknown as { View?: unknown } | undefined)?.View &&
      (Animated as unknown as { Value?: unknown } | undefined)?.Value,
  );
  if (!hasNativeAnimated || (Platform.OS === 'web' && isWorkstation)) {
    return null;
  }

  // Lazy-require HomeHeader only when React Native Animated is available so minimal SSR test mocks stay isolated.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const HomeHeader = require('./HomeHeader').default as typeof HomeHeaderType;

  const effectiveUnread = Math.max(unreadCountProp ?? 0, localUnreadCount);

  return (
    <HomeHeader
      scrollY={scrollY}
      title={title}
      subtitle={subtitle}
      fullName={fullName}
      avatarUrl={avatarUrl}
      unreadCount={effectiveUnread}
      showBrand={!showBackButton}
      showBackButton={showBackButton}
      onBackPress={onBackPress}
      alwaysShowTitle={false}
      maxContentWidth={isWorkstation ? SCREEN_MAX_WIDTH.content : undefined}
      horizontalPadding={layout.horizontalPadding}
      onBrandPress={navigateToHome}
      onNotificationsPress={() => navigateToMainRoute('NotificationScreen')}
      onAvatarPress={() => navigateToMainRoute('ProfileScreen')}
    />
  );
}

export const TabHomeHeader = memo(TabHomeHeaderComponent);
export default TabHomeHeader;
