import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { format } from 'date-fns';
import { eq } from 'drizzle-orm';
import DetailScreenScaffold from '../../components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from '../../components/discovery/DetailUiParts';
import ThemedText from '../../components/ui/ThemedText';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { type IconName } from '../../components/ui/Icon';
import { editorialType } from '../../constants/editorialTypography';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { markAsRead, markAsReadWithSync } from '../../services/notifications/notificationService';
import {
  resolveAppointmentIdFromPayload,
  resolveConversationIdFromPayload,
} from '../../services/notifications/notificationRouting';
import { inferNotificationCategoryFromType } from '../../services/notifications/wireMapping';
import { useNotificationContext } from '../../contexts/NotificationContext';
import type { getNotifications } from '../../services/notifications/notificationService';
import { notifications, type NotificationType } from '../../db/schema/notifications';
import { db } from '../../db/index';
import { documentRouteForKind } from '../../services/documents/presentation';

type NotificationRow = Awaited<ReturnType<typeof getNotifications>>[number];

// ─── Category metadata ────────────────────────────────────────────────────────

interface CategoryMeta {
  color: 'primary' | 'warning' | 'success' | 'purple' | 'textSecondary';
  bg: 'primaryLight' | 'warningBg' | 'successBg' | 'purpleBg' | 'surfaceSubtle';
  icon: IconName;
  label: string;
}

const CATEGORY_META: Record<string, CategoryMeta> = {
  appointments: { color: 'primary', bg: 'primaryLight', icon: 'calendar', label: 'Appointment' },
  reminders: { color: 'warning', bg: 'warningBg', icon: 'clock', label: 'Reminder' },
  clinic: { color: 'success', bg: 'successBg', icon: 'hospital', label: 'Clinic' },
  messages: { color: 'purple', bg: 'purpleBg', icon: 'chat', label: 'Message' },
  system: { color: 'textSecondary', bg: 'surfaceSubtle', icon: 'info', label: 'System' },
};

// ─── Deep-link action config ───────────────────────────────────────────────────

interface DeepLinkAction {
  label: string;
  icon: IconName;
  variant: 'primary' | 'secondary' | 'outline';
  navigate: (nav: any) => void;
}

function getDeepLinkAction(notification: NotificationRow): DeepLinkAction | null {
  const type = notification.type as NotificationType;
  let extraData: Record<string, unknown> = {};
  try {
    if (notification.data) extraData = JSON.parse(notification.data);
  } catch {
    extraData = {};
  }

  const sid = notification.sourceId;

  const documentRoute = documentRouteForKind(extraData.kind);
  if (documentRoute && typeof extraData.documentId === 'string') {
    const id = extraData.documentId;
    return {
      label: documentRoute.label,
      icon: documentRoute.icon,
      variant: 'primary',
      navigate: (nav) => {
        nav.navigate('Main', { screen: documentRoute.screen, params: { id } });
      },
    };
  }

  switch (type) {
    case 'appointment_reminder': {
      const appointmentId = resolveAppointmentIdFromPayload(sid, extraData);
      return {
        label: 'View Appointment',
        icon: 'calendar',
        variant: 'primary',
        navigate: (nav) => {
          if (appointmentId) {
            nav.navigate('Main', {
              screen: 'AppointmentDetailScreen',
              params: { appointmentId, id: appointmentId },
            });
          } else {
            nav.navigate('Main', {
              screen: 'BottomTabs',
              params: { screen: 'AppointmentsScreen' },
            });
          }
        },
      };
    }

    case 'medication_reminder':
      return {
        label: 'View Prescriptions',
        icon: 'pill',
        variant: 'primary',
        navigate: (nav) => {
          nav.navigate('Main', { screen: 'PrescriptionsScreen' });
        },
      };

    case 'lab_result':
      return {
        label: 'View Lab Results',
        icon: 'lab',
        variant: 'primary',
        navigate: (nav) => {
          nav.navigate('Main', { screen: 'LabResultsScreen' });
        },
      };

    case 'clinic_announcement': {
      const clinicId =
        typeof extraData?.clinicId === 'string' && extraData.clinicId.trim()
          ? extraData.clinicId.trim()
          : sid;
      if (!clinicId) return null;
      return {
        label: 'View Clinic',
        icon: 'hospital',
        variant: 'primary',
        navigate: (nav) => {
          nav.navigate('Main', {
            screen: 'ClinicDetailsScreen',
            params: { clinicId },
          });
        },
      };
    }

    case 'new_message': {
      const conversationId = resolveConversationIdFromPayload(sid, extraData);
      return {
        label: conversationId ? 'Open Conversation' : 'Go to Messages',
        icon: 'chat',
        variant: 'primary',
        navigate: (nav) => {
          if (conversationId) {
            nav.navigate('Main', {
              screen: 'ConversationThreadScreen',
              params: {
                conversationId,
                title:
                  typeof extraData?.facilityName === 'string'
                    ? extraData.facilityName
                    : 'Care Team',
                scope: typeof extraData?.scope === 'string' ? extraData.scope : 'Clinic',
              },
            });
          } else {
            nav.navigate('Main', {
              screen: 'BottomTabs',
              params: { screen: 'MessagesScreen' },
            });
          }
        },
      };
    }

    case 'system': {
      const route = extraData?.route as string | undefined;
      if (route === 'SettingsScreen') {
        return {
          label: 'Go to Settings',
          icon: 'settings',
          variant: 'outline',
          navigate: (nav) => {
            nav.navigate('Main', { screen: 'SettingsScreen' });
          },
        };
      }
      return null;
    }
    default:
      return null;
  }
}

// ─── Screen ────────────────────────────────────────────────────────────────────

export default function NotificationDetailScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const { colors, spacing } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const { getToken, internalPatientId: patientId } = useAuth();
  const { refreshNotifications } = useNotificationContext();
  const markedReadIdsRef = useRef<Set<string>>(new Set());

  const rawParams = (route.params ?? {}) as any;
  const initialNotification = rawParams?.notification as NotificationRow | undefined;
  const notifId = rawParams?.id ?? initialNotification?.id;

  const [notification, setNotification] = useState<NotificationRow | null>(
    initialNotification ?? null,
  );
  const [isLoading, setIsLoading] = useState(!initialNotification && Boolean(notifId));

  useEffect(() => {
    if (notification) {
      setIsLoading(false);
      return;
    }
    if (!notifId) {
      setIsLoading(false);
      return;
    }
    let active = true;
    setIsLoading(true);
    db.select()
      .from(notifications)
      .where(eq(notifications.id, String(notifId)))
      .limit(1)
      .then((rows) => {
        if (active && rows[0]) {
          setNotification(rows[0] as any);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [notifId, notification]);

  const effectiveCategory = notification
    ? notification.category && notification.category !== 'system'
      ? notification.category
      : inferNotificationCategoryFromType(notification.type)
    : 'system';
  const meta = CATEGORY_META[effectiveCategory] ?? CATEGORY_META.system;
  const deepLink = useMemo(
    () => (notification ? getDeepLinkAction(notification) : null),
    [notification],
  );

  const createdAt =
    notification?.createdAt instanceof Date
      ? notification.createdAt
      : new Date((notification?.createdAt as any) || Date.now());

  // Mark as read on open
  useEffect(() => {
    if (!notification || notification.isRead || markedReadIdsRef.current.has(notification.id)) {
      return;
    }
    markedReadIdsRef.current.add(notification.id);
    setNotification((prev) =>
      prev && prev.id === notification.id ? { ...prev, isRead: true } : prev,
    );
    const task = patientId
      ? markAsReadWithSync(getToken, patientId, notification.id)
      : markAsRead(notification.id);
    void task.then(() => refreshNotifications());
  }, [getToken, notification, patientId, refreshNotifications]);

  const handleDeepLink = () => {
    if (!deepLink) return;
    if (Platform.OS === 'web') {
      deepLink.navigate(navigation);
      return;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
      setTimeout(() => deepLink.navigate(navigation), 160);
    } else {
      deepLink.navigate(navigation);
    }
  };

  const footerNode = deepLink ? (
    <View style={styles.footerActions}>
      <Button
        label={deepLink.label}
        variant={deepLink.variant}
        size="lg"
        shape="pill"
        fullWidth={isCompact}
        onPress={handleDeepLink}
        style={!isCompact ? styles.footerPrimaryBtn : undefined}
      />
    </View>
  ) : undefined;

  return (
    <DetailScreenScaffold
      headerTitle="Notification"
      headerSubtitle={meta.label}
      alwaysShowHeaderTitle={false}
      maxWidth={null}
      footer={footerNode}
      onBackPress={() => {
        if (navigation.canGoBack()) {
          navigation.goBack();
        } else {
          navigation.navigate('Main', { screen: 'NotificationScreen' });
        }
      }}
    >
      {isLoading ? (
        <View style={{ gap: spacing.md }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : !notification ? (
        <EmptyState
          centered
          icon="notifications"
          title="Notification not found"
          message="The notification you requested could not be located."
          actionLabel="Back to Notifications"
          onActionPress={() => {
            if (navigation.canGoBack()) {
              navigation.goBack();
            } else {
              navigation.navigate('Main', { screen: 'NotificationScreen' });
            }
          }}
        />
      ) : (
        <View style={{ gap: spacing['2xl'] }}>
          {/* Hero Summary */}
          <View style={styles.heroHeader}>
            <Badge
              label={meta.label.toUpperCase()}
              tone={
                meta.color === 'primary'
                  ? 'primary'
                  : meta.color === 'warning'
                    ? 'warning'
                    : meta.color === 'success'
                      ? 'success'
                      : meta.color === 'purple'
                        ? 'purple'
                        : 'neutral'
              }
              size="md"
            />

            <DetailHeroTitle style={editorialType.hero}>{notification.title}</DetailHeroTitle>

            <ThemedText variant="small" color="textMuted" style={editorialType.subtitle}>
              {format(createdAt, "MMMM d, yyyy 'at' h:mm a")}
            </ThemedText>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.borderLight }]} />

          {/* Open-canvas editorial message body */}
          <ThemedText variant="bodyLarge" color="text" style={[editorialType.body, styles.bodyText]}>
            {notification.body}
          </ThemedText>
        </View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  heroHeader: {
    gap: 10,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  bodyText: {
    lineHeight: 26,
  },
  footerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    width: '100%',
  },
  footerPrimaryBtn: {
    minWidth: 200,
  },
});
