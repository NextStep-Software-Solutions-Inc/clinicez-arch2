import { DeviceEventEmitter, Platform } from 'react-native';
import type { NotificationCategory, NotificationType } from '../../db/schema/notifications';
import { documentRouteForKind } from '../documents/presentation';

export const IN_APP_BANNER_EVENT = 'clinicez-in-app-banner';
export const NEW_REMOTE_NOTIFICATIONS_EVENT = 'clinicez-new-remote-notifications';

export interface InAppBannerPayload {
  id?: string;
  title: string;
  body: string;
  category?: NotificationCategory;
  type?: NotificationType;
  sourceId?: string | null;
  data?: Record<string, unknown> | null;
}

export function emitInAppNotificationBanner(banner: InAppBannerPayload): void {
  if (typeof DeviceEventEmitter?.emit === 'function') {
    DeviceEventEmitter.emit(IN_APP_BANNER_EVENT, banner);
  }
}

export function isUuidLike(value: string | null | undefined): boolean {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}

/**
 * Resolves an appointment UUID from either explicit payload `appointmentId` or composite
 * `sourceId` values emitted by backend interop handlers (`appointment:<uuid>:<kind>`).
 */
export function resolveAppointmentIdFromPayload(
  sourceId: string | null | undefined,
  extraData: Record<string, unknown> | null | undefined,
): string | undefined {
  const fromData = extraData?.appointmentId;
  if (typeof fromData === 'string' && fromData.trim().length > 0) {
    return fromData.trim();
  }
  if (!sourceId || !sourceId.trim()) return undefined;
  const trimmed = sourceId.trim();
  if (trimmed.startsWith('appointment:')) {
    const parts = trimmed.split(':');
    if (parts[1] && parts[1].trim().length > 0) {
      return parts[1].trim();
    }
  }
  return trimmed;
}

export function resolveConversationIdFromPayload(
  sourceId: string | null | undefined,
  extraData: Record<string, unknown> | null | undefined,
): string | undefined {
  const fromData = extraData?.conversationId;
  if (typeof fromData === 'string' && fromData.trim().length > 0) {
    return fromData.trim();
  }
  if (!sourceId || !sourceId.trim()) return undefined;
  const trimmed = sourceId.trim();
  if (trimmed.startsWith('conversation:') || trimmed.startsWith('comms:')) {
    const parts = trimmed.split(':');
    if (parts[1] && parts[1].trim().length > 0) {
      return parts[1].trim();
    }
  }
  return isUuidLike(trimmed) ? trimmed : undefined;
}

export interface NotificationNavTarget {
  screen: string;
  params?: Record<string, unknown>;
}

/**
 * Resolves the target screen inside `Main` for push notification taps, SW notification clicks,
 * and floating in-app toast presses. Handles both rich payload fields and compact zero-PHI `action`
 * tokens emitted by Firebase/Expo push delivery.
 */
export function resolveNotificationNavTarget(
  data: Record<string, unknown> | null | undefined,
  row?: {
    id?: string;
    type?: string | null;
    category?: string | null;
    sourceId?: string | null;
  },
): NotificationNavTarget {
  const payload = data ?? {};
  const route = typeof payload.route === 'string' ? payload.route : '';
  const action = typeof payload.action === 'string' ? payload.action.toLowerCase().trim() : '';
  const sourceId =
    typeof payload.sourceId === 'string'
      ? payload.sourceId
      : (row?.sourceId ?? (typeof payload.id === 'string' ? payload.id : ''));
  const category =
    typeof payload.category === 'string' ? payload.category : (row?.category ?? '');
  const type = typeof payload.type === 'string' ? payload.type : (row?.type ?? '');

  if (route === 'SettingsScreen') {
    return { screen: 'SettingsScreen' };
  }

  const documentRoute = documentRouteForKind(payload.kind);
  if (documentRoute && typeof payload.documentId === 'string' && payload.documentId.trim().length > 0) {
    return { screen: documentRoute.screen, params: { id: payload.documentId.trim() } };
  }

  if (
    route === 'AppointmentDetailScreen' ||
    type === 'appointment_reminder' ||
    action === 'appointment' ||
    Boolean(payload.appointmentId)
  ) {
    const appointmentId = resolveAppointmentIdFromPayload(sourceId, payload);
    if (appointmentId && isUuidLike(appointmentId)) {
      return {
        screen: 'AppointmentDetailScreen',
        params: { appointmentId, id: appointmentId },
      };
    }
    return {
      screen: 'BottomTabs',
      params: { screen: 'AppointmentsScreen' },
    };
  }

  if (
    route === 'ConversationThreadScreen' ||
    type === 'new_message' ||
    action === 'messages' ||
    category === 'messages' ||
    Boolean(payload.conversationId)
  ) {
    const conversationId = resolveConversationIdFromPayload(sourceId, payload);
    if (conversationId) {
      return {
        screen: 'ConversationThreadScreen',
        params: {
          conversationId,
          title: typeof payload.facilityName === 'string' ? payload.facilityName : 'Care Team',
          scope: typeof payload.scope === 'string' ? payload.scope : 'Clinic',
        },
      };
    }
    return {
      screen: 'BottomTabs',
      params: { screen: 'MessagesScreen' },
    };
  }

  if (route === 'PrescriptionDetailScreen' || payload.prescriptionId || category === 'prescription') {
    const id = String(payload.prescriptionId ?? payload.documentId ?? sourceId ?? '');
    if (id) return { screen: 'PrescriptionDetailScreen', params: { id } };
    return { screen: 'DocumentsScreen', params: { initialTab: 'prescriptions' } };
  }

  if (route === 'LabResultDetailScreen' || payload.labResultId || category === 'lab_result' || type === 'lab_result') {
    const id = String(payload.labResultId ?? payload.documentId ?? sourceId ?? '');
    if (id) return { screen: 'LabResultDetailScreen', params: { id } };
    return { screen: 'DocumentsScreen', params: { initialTab: 'lab_results' } };
  }

  if (route === 'LabRequestDetailScreen' || payload.labRequestId || category === 'lab_request') {
    const id = String(payload.labRequestId ?? payload.documentId ?? sourceId ?? '');
    if (id) return { screen: 'LabRequestDetailScreen', params: { id } };
    return { screen: 'DocumentsScreen', params: { initialTab: 'lab_requests' } };
  }

  if (route === 'MedicalCertificateDetailScreen' || payload.certificateId || category === 'certificate') {
    const id = String(payload.certificateId ?? payload.documentId ?? sourceId ?? '');
    if (id) return { screen: 'MedicalCertificateDetailScreen', params: { id } };
    return { screen: 'DocumentsScreen', params: { initialTab: 'certificates' } };
  }

  if (route === 'ReferralLetterDetailScreen' || payload.referralId || category === 'referral' || category === 'referral_letter' || type === 'referral' || type === 'referral_letter') {
    const id = String(payload.referralId ?? payload.documentId ?? sourceId ?? '');
    if (id) return { screen: 'ReferralLetterDetailScreen', params: { id } };
    return { screen: 'DocumentsScreen', params: { initialTab: 'referrals' } };
  }

  if (action === 'records') {
    return {
      screen: 'BottomTabs',
      params: { screen: 'FilesScreen' },
    };
  }

  if (action === 'queue') {
    return {
      screen: 'BottomTabs',
      params: { screen: 'AppointmentsScreen' },
    };
  }

  if (row?.id || isUuidLike(sourceId)) {
    return {
      screen: 'NotificationDetailScreen',
      params: { id: row?.id ?? sourceId },
    };
  }

  if (action === 'sync_ready') {
    return {
      screen: 'BottomTabs',
      params: { screen: 'HomeScreen' },
    };
  }

  return { screen: 'NotificationScreen' };
}

/**
 * Navigates lazily through `navigationRef` without importing `navigation/Navigation` at module
 * load time (preserving unit-test isolation in SSR and notification guard suites).
 */
export function navigateFromNotificationData(
  data: Record<string, unknown> | null | undefined,
  row?: {
    id?: string;
    type?: string | null;
    category?: string | null;
    sourceId?: string | null;
  },
): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { navigationRef } = require('../../navigation/Navigation') as {
      navigationRef: {
        isReady: () => boolean;
        navigate: (routeName: string, params?: Record<string, unknown>) => void;
      };
    };

    if (!navigationRef?.isReady?.()) {
      return false;
    }

    const target = resolveNotificationNavTarget(data, row);
    navigationRef.navigate('Main', {
      screen: target.screen,
      params: target.params,
    });
    return true;
  } catch {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const target = resolveNotificationNavTarget(data, row);
      if (target.screen === 'NotificationScreen') {
        window.location.assign('/notifications');
        return true;
      }
    }
    return false;
  }
}
