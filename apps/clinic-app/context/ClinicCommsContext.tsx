import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CommsProvider, useConversations, useTriageQueue } from '@clinicez/comms-sdk/react';
import type { CommsTicketResponse } from '@clinicez/comms-sdk/react';
import { isConversationClosed } from '@clinicez/comms-sdk/core';
import { clinicApiClient } from '../services/apiClient';
import { isCommsEnabled as isCommsConfigEnabled } from '../services/runtimeConfig';
import { registerActiveSessionBusyCheck } from '../services/sessionHooks';
import { useAuth } from './AuthContext';
import { useClinic } from './ClinicContext';
import { useStaff, formatStaffName } from './StaffContext';
import type { TeleconsultGuestInviteDto } from '../services/clinicService';

export interface TeleconsultSessionParams {
  callId: string;
  appointmentId?: string;
  patientId?: string;
  patientName: string;
  clinicianName: string;
  scheduledTime: string;
  paymentPolicy?: 'Prepaid' | 'Postpaid' | 'Exempt' | string;
  paymentStatus?: 'Unpaid' | 'Paid' | 'Exempt' | 'Overridden' | 'Pending' | string;
  isYakapExempt?: boolean;
  hasActiveYakapEnlistment?: boolean;
  recordingPolicy?: 'Disabled' | 'WorkspaceVaultOnly' | 'Both' | string;
  recordingConsentRequired?: boolean;
  activeRecordingSessionId?: string | null;
  initialInvite?: TeleconsultGuestInviteDto | null;
  patientHasDateOfBirth?: boolean | null;
}

export interface ClinicCommsContextValue {
  isChatDrawerOpen: boolean;
  toggleChatDrawer: () => void;
  openChatDrawer: () => void;
  closeChatDrawer: () => void;
  activeConversationId: string | undefined;
  setActiveConversationId: (id?: string) => void;
  teleconsultSession: TeleconsultSessionParams | null;
  openTeleconsultWaitingRoom: (params: TeleconsultSessionParams) => void;
  closeTeleconsultWaitingRoom: () => void;
  lastTeleconsultEndedAt: number;
  notifyTeleconsultEnded: () => void;
  isCommsEnabled: boolean;

  // Workstation Consultation Chart Docking (Milestone 5)
  isCallStageDocked: boolean;
  dockCallStage: () => void;
  maximizeCallStage: () => void;
  onOpenConsultationChart?: ((appointmentId?: string, patientId?: string) => void) | null;
  setOnOpenConsultationChart: (callback: ((appointmentId?: string, patientId?: string) => void) | null) => void;

  // Shared Header Badge Metrics (Single App-Wide Subscription Bridge)
  headerUnreadCount: number;
  headerTriagePendingCount: number;
  headerTriageUrgentCount: number;
  hasSharedBadgeMetrics: boolean;
}

const ClinicCommsContext = createContext<ClinicCommsContextValue>({
  isChatDrawerOpen: false,
  toggleChatDrawer: () => {},
  openChatDrawer: () => {},
  closeChatDrawer: () => {},
  activeConversationId: undefined,
  setActiveConversationId: () => {},
  teleconsultSession: null,
  openTeleconsultWaitingRoom: () => {},
  closeTeleconsultWaitingRoom: () => {},
  lastTeleconsultEndedAt: 0,
  notifyTeleconsultEnded: () => {},
  isCommsEnabled: true,
  isCallStageDocked: false,
  dockCallStage: () => {},
  maximizeCallStage: () => {},
  onOpenConsultationChart: null,
  setOnOpenConsultationChart: () => {},
  headerUnreadCount: 0,
  headerTriagePendingCount: 0,
  headerTriageUrgentCount: 0,
  hasSharedBadgeMetrics: false,
});

export const useClinicComms = () => useContext(ClinicCommsContext);

import { getCommsApiBaseUrl } from '../services/commsUrl';
export { getCommsApiBaseUrl };

const ACTIVE_TELECONSULT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const getActiveSessionStorageKey = (userId: string) =>
  `clinicez.teleconsult.activeSession.${userId}`;

function readPersistedTeleconsultSession(userId?: string): TeleconsultSessionParams | null {
  if (!userId || typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(getActiveSessionStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      params?: TeleconsultSessionParams;
      savedAtMs?: number;
    };
    if (
      !parsed?.params ||
      typeof parsed.savedAtMs !== 'number' ||
      Date.now() - parsed.savedAtMs >= ACTIVE_TELECONSULT_SESSION_TTL_MS
    ) {
      window.sessionStorage.removeItem(getActiveSessionStorageKey(userId));
      return null;
    }
    return parsed.params;
  } catch {
    return null;
  }
}

function writePersistedTeleconsultSession(
  userId: string | undefined,
  params: TeleconsultSessionParams | null,
): void {
  if (!userId || typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (params) {
      window.sessionStorage.setItem(
        getActiveSessionStorageKey(userId),
        JSON.stringify({ params, savedAtMs: Date.now() }),
      );
    } else {
      window.sessionStorage.removeItem(getActiveSessionStorageKey(userId));
    }
  } catch {
    // Ignore storage error
  }
}

interface SharedBadgeMetrics {
  headerUnreadCount: number;
  headerTriagePendingCount: number;
  headerTriageUrgentCount: number;
}

const ZERO_BADGE_METRICS: SharedBadgeMetrics = {
  headerUnreadCount: 0,
  headerTriagePendingCount: 0,
  headerTriageUrgentCount: 0,
};

function ClinicCommsBadgeBridge({
  facilityId,
  onMetricsChange,
}: {
  facilityId: string;
  onMetricsChange: (metrics: SharedBadgeMetrics) => void;
}) {
  const { conversations, unreadCount = 0 } = useConversations();
  const { pendingCount = 0, urgentCount = 0 } = useTriageQueue(facilityId);

  const headerUnreadCount = useMemo(() => {
    if (!Array.isArray(conversations) || conversations.length === 0) {
      return unreadCount ?? 0;
    }
    return conversations.reduce((sum, c) => {
      if (isConversationClosed(c)) return sum;
      if (c.scope === 'StaffContext' && c.contextType === 'TeleconsultCall') return sum;
      return sum + (c.unreadCount ?? 0);
    }, 0);
  }, [conversations, unreadCount]);

  useEffect(() => {
    onMetricsChange({
      headerUnreadCount,
      headerTriagePendingCount: pendingCount ?? 0,
      headerTriageUrgentCount: urgentCount ?? 0,
    });
  }, [headerUnreadCount, pendingCount, urgentCount, onMetricsChange]);

  return null;
}

export function ClinicCommsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { license } = useClinic();
  const { current, currentName } = useStaff();
  const userIdRef = useRef<string | undefined>(user?.id);
  userIdRef.current = user?.id;

  const [isChatDrawerOpen, setIsChatDrawerOpen] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | undefined>(undefined);
  const [teleconsultSession, setTeleconsultSession] = useState<TeleconsultSessionParams | null>(null);
  const [lastTeleconsultEndedAt, setLastTeleconsultEndedAt] = useState<number>(0);
  const [isCallStageDocked, setIsCallStageDocked] = useState(false);
  const [onOpenConsultationChart, setOnOpenConsultationChart] = useState<
    ((appointmentId?: string, patientId?: string) => void) | null
  >(null);
  const [badgeMetrics, setBadgeMetrics] = useState<SharedBadgeMetrics>(ZERO_BADGE_METRICS);
  const teleconsultSessionRef = useRef<TeleconsultSessionParams | null>(teleconsultSession);
  teleconsultSessionRef.current = teleconsultSession;

  const handleBadgeMetricsChange = useCallback((next: SharedBadgeMetrics) => {
    setBadgeMetrics((prev) =>
      prev.headerUnreadCount === next.headerUnreadCount &&
      prev.headerTriagePendingCount === next.headerTriagePendingCount &&
      prev.headerTriageUrgentCount === next.headerTriageUrgentCount
        ? prev
        : next,
    );
  }, []);

  // Defer workstation auto-lock while an active teleconsultation room/call is open.
  useEffect(() => {
    return registerActiveSessionBusyCheck(() => teleconsultSessionRef.current !== null);
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setIsCallStageDocked(false);
      setTeleconsultSession(null);
      return;
    }
    setTeleconsultSession((prev) => prev ?? readPersistedTeleconsultSession(user.id));
  }, [user?.id]);

  const toggleChatDrawer = useCallback(() => {
    setIsChatDrawerOpen((prev) => !prev);
  }, []);

  const openChatDrawer = useCallback(() => {
    setIsChatDrawerOpen(true);
  }, []);

  const closeChatDrawer = useCallback(() => {
    setIsChatDrawerOpen(false);
  }, []);

  const dockCallStage = useCallback(() => {
    setIsCallStageDocked(true);
  }, []);

  const maximizeCallStage = useCallback(() => {
    setIsCallStageDocked(false);
  }, []);

  const openTeleconsultWaitingRoom = useCallback((params: TeleconsultSessionParams) => {
    setIsCallStageDocked(false);
    setTeleconsultSession(params);
    writePersistedTeleconsultSession(userIdRef.current, params);
  }, []);

  const notifyTeleconsultEnded = useCallback(() => {
    setLastTeleconsultEndedAt((prev) => Math.max(Date.now(), prev + 1));
  }, []);

  const closeTeleconsultWaitingRoom = useCallback(() => {
    setIsCallStageDocked(false);
    setTeleconsultSession(null);
    writePersistedTeleconsultSession(userIdRef.current, null);
    notifyTeleconsultEnded();
  }, [notifyTeleconsultEnded]);

  const isAuthenticated = Boolean(user?.id && (license?.clinicId || user?.clinicId));

  const tenantId = user?.tenantId || '';
  const facilityId = license?.clinicId || user?.clinicId || '';
  const staffId = user?.id || '';
  const staffDisplayName = currentName || (current ? formatStaffName(current) : user?.name || 'Clinic Staff');

  const getCommsTicket = useCallback(async (): Promise<CommsTicketResponse> => {
    if (!user?.id) {
      throw new Error('User not authenticated; cannot acquire clinic communications ticket.');
    }
    const [data, err] = await clinicApiClient.post<{ ticket: string; expiresAtUtc: string }>('/comms/ticket');
    if (!err && data?.ticket) {
      return {
        ticket: data.ticket,
        expiresAtUtc: data.expiresAtUtc,
      };
    }

    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn(
        '[ClinicCommsContext] Server ticket endpoint failed or unconfigured, utilizing fallback development ticket:',
        err?.message,
      );

      // Fallback development ticket for local dev environments where facility messaging signing key is unconfigured
      const nowSec = Math.floor(Date.now() / 1000);
      const expiresAt = new Date(Date.now() + 300 * 1000);
      const payload = {
        sub: user.id,
        name: staffDisplayName,
        tenant_id: tenantId || 'nextstep',
        facility_id: facilityId || 'nextstep',
        permissions: user.permissions?.length ? user.permissions : ['messaging:read', 'messaging:write', 'messaging:triage'],
        iss: 'clinic-fallback',
        iat: nowSec,
        nbf: nowSec - 30,
        exp: Math.floor(expiresAt.getTime() / 1000),
        jti: `ticket-${Date.now()}`,
      };

      const b64Payload = typeof btoa === 'function'
        ? btoa(unescape(encodeURIComponent(JSON.stringify(payload)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
        : Buffer.from(JSON.stringify(payload)).toString('base64url');

      const devTicket = `${b64Payload}.dev-sig`;
      return {
        ticket: devTicket,
        expiresAtUtc: expiresAt.toISOString(),
      };
    }

    throw new Error(
      err?.message
        ? `Failed to acquire clinic communications ticket: ${err.message}`
        : 'Failed to acquire clinic communications ticket from server.',
    );
  }, [user?.id, user?.permissions, staffDisplayName, tenantId, facilityId]);

  let commsBaseUrl = '';
  try {
    commsBaseUrl = getCommsApiBaseUrl();
  } catch {
    commsBaseUrl = '';
  }

  const commsEnabled = isCommsConfigEnabled() && Boolean(commsBaseUrl);
  const shouldConnectComms = isAuthenticated && commsEnabled;

  useEffect(() => {
    if (!shouldConnectComms) {
      setBadgeMetrics(ZERO_BADGE_METRICS);
    }
  }, [shouldConnectComms]);

  const contextValue = useMemo<ClinicCommsContextValue>(
    () => ({
      isChatDrawerOpen,
      toggleChatDrawer,
      openChatDrawer,
      closeChatDrawer,
      activeConversationId,
      setActiveConversationId,
      teleconsultSession,
      openTeleconsultWaitingRoom,
      closeTeleconsultWaitingRoom,
      lastTeleconsultEndedAt,
      notifyTeleconsultEnded,
      isCommsEnabled: commsEnabled,
      isCallStageDocked,
      dockCallStage,
      maximizeCallStage,
      onOpenConsultationChart,
      setOnOpenConsultationChart,
      headerUnreadCount: badgeMetrics.headerUnreadCount,
      headerTriagePendingCount: badgeMetrics.headerTriagePendingCount,
      headerTriageUrgentCount: badgeMetrics.headerTriageUrgentCount,
      hasSharedBadgeMetrics: true,
    }),
    [
      isChatDrawerOpen,
      toggleChatDrawer,
      openChatDrawer,
      closeChatDrawer,
      activeConversationId,
      teleconsultSession,
      openTeleconsultWaitingRoom,
      closeTeleconsultWaitingRoom,
      lastTeleconsultEndedAt,
      notifyTeleconsultEnded,
      commsEnabled,
      isCallStageDocked,
      dockCallStage,
      maximizeCallStage,
      onOpenConsultationChart,
      setOnOpenConsultationChart,
      badgeMetrics.headerUnreadCount,
      badgeMetrics.headerTriagePendingCount,
      badgeMetrics.headerTriageUrgentCount,
    ],
  );

  return (
    <CommsProvider
      baseUrl={commsBaseUrl}
      getCommsTicket={getCommsTicket}
      tenantId={tenantId}
      facilityId={facilityId}
      staffId={staffId}
      staffDisplayName={staffDisplayName}
      options={{ autoConnect: shouldConnectComms }}
    >
      <ClinicCommsContext.Provider value={contextValue}>
        {shouldConnectComms ? (
          <ClinicCommsBadgeBridge
            facilityId={facilityId}
            onMetricsChange={handleBadgeMetricsChange}
          />
        ) : null}
        {children}
      </ClinicCommsContext.Provider>
    </CommsProvider>
  );
}
