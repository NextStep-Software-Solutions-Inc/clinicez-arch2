import type { ThreadAttachment, ThreadMessage } from '@clinicez/comms-sdk/native-ui';
import { isRedundantCategorySubject, type RequestStatus } from '@clinicez/comms-sdk/core';
import type {
  PatientConversationDetailDto,
  PatientMessageDto,
} from './communicationsService';
import type { BadgeTone } from '../../components/ui/Badge';
import type { BookingRouteParams } from '../../components/booking/bookingUtils';

const GENERIC_STAFF_NAMES = new Set([
  'staff',
  'staff member',
  'clinic staff',
  'attending clinician',
  'facility',
  'clinician',
]);

const DECLINE_REASON_LABELS: Record<string, string> = {
  OUT_OF_SCOPE: 'Out of clinic scope',
  INSUFFICIENT_INFORMATION: 'Insufficient information provided',
  INELIGIBLE: 'Outside active care window',
  'DECLINE-02': 'Not eligible for messaging at this facility',
  EMERGENCY_REFERRED: 'Referred to emergency care',
  SPAM: 'Flagged as spam',
  DUPLICATE: 'Duplicate inquiry',
  CAP_EXCEEDED: 'Active inquiry limit reached',
  COOLDOWN_ACTIVE: '24-hour cooldown active after a recent declined inquiry',
  RATE_LIMIT_EXCEEDED: 'Hourly inquiry submission limit reached',
};

export function formatDeclineReasonCode(code?: string | null): string | null {
  const trimmed = code?.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  const label = DECLINE_REASON_LABELS[upper];
  return label ? `${label} (${upper})` : trimmed;
}

export function getPatientClosedBannerText(
  conversation?: Pick<
    PatientConversationDetailDto,
    'status' | 'triageDisposition' | 'declineReasonCode' | 'closedAtUtc'
  > | null,
): string {
  if (!conversation) {
    return 'This conversation is closed. Message history is read-only.';
  }

  if (conversation.status === 'Declined' || conversation.triageDisposition === 'Declined') {
    const formattedReason = formatDeclineReasonCode(conversation.declineReasonCode);
    return formattedReason
      ? `This inquiry was declined: ${formattedReason}. Message history is read-only.`
      : 'This inquiry was declined. Message history is read-only.';
  }

  switch (conversation.status) {
    case 'Answered':
      return 'This inquiry has been answered and closed. Message history is read-only.';
    case 'NeedsVisit':
      return 'This inquiry requires an in-person visit and is closed. Message history is read-only.';
    case 'Resolved':
      return 'This inquiry has been resolved and closed. Message history is read-only.';
    case 'Closed':
    default:
      return 'This conversation is closed and archived. Message history is read-only.';
  }
}

export function getPatientStatusBadgeTone(status?: RequestStatus | string | null): BadgeTone {
  switch (status) {
    case 'Routed':
      return 'success';
    case 'WithTriage':
    case 'NeedsVisit':
      return 'warning';
    case 'Declined':
      return 'danger';
    case 'Answered':
    case 'Resolved':
      return 'primary';
    case 'Closed':
      return 'neutral';
    default:
      return 'info';
  }
}

export function isTerminalSendError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }

  const candidate = err as {
    status?: number;
    message?: string;
    errors?: Array<{ code?: string; message?: string }>;
  };

  if (
    typeof candidate.status === 'number' &&
    (candidate.status === 400 ||
      candidate.status === 403 ||
      candidate.status === 404 ||
      candidate.status === 409 ||
      candidate.status === 422)
  ) {
    return true;
  }

  if (Array.isArray(candidate.errors)) {
    for (const item of candidate.errors) {
      const code = item?.code?.toUpperCase();
      if (code === 'VALIDATION_ERROR' || code === 'FORBIDDEN' || code === 'NOT_FOUND') {
        return true;
      }
      if (item?.message && /closed conversation|cannot send a message to a closed/i.test(item.message)) {
        return true;
      }
    }
  }

  if (
    typeof candidate.message === 'string' &&
    /closed conversation|cannot send a message to a closed/i.test(candidate.message)
  ) {
    return true;
  }

  return false;
}

export function extractSendErrorMessage(err: unknown, fallback: string): string {
  if (!err || typeof err !== 'object') {
    return fallback;
  }
  const candidate = err as { firstMessage?: string; message?: string };
  return candidate.firstMessage?.trim() || candidate.message?.trim() || fallback;
}

export function resolvePatientThreadSenderName(
  msg: Pick<PatientMessageDto, 'senderType' | 'senderName'>,
  facilityName?: string | null,
  patientNames: Array<string | null | undefined> = [],
): string {
  const isPatientSide = msg.senderType === 'Patient' || (msg.senderType as string) === 'Guardian';
  if (isPatientSide) {
    return msg.senderName?.trim() || 'Me';
  }

  const trimmed = msg.senderName?.trim() ?? '';
  const fallbackFacility = facilityName?.trim() || 'Clinic';

  if (!trimmed || GENERIC_STAFF_NAMES.has(trimmed.toLowerCase())) {
    return fallbackFacility;
  }

  const normalizedPatientNames = new Set(
    patientNames.map((n) => n?.trim().toLowerCase()).filter((n): n is string => Boolean(n)),
  );
  if (normalizedPatientNames.has(trimmed.toLowerCase())) {
    return fallbackFacility;
  }

  return trimmed;
}

const SENDER_HONORIFIC_RE = /^(dr\.?|mr\.?|mrs\.?|ms\.?|mx\.?|rn|md)\s+/i;

export function getThreadSenderInitials(name?: string | null): string {
  const cleaned = (name ?? '')
    .trim()
    .replace(SENDER_HONORIFIC_RE, '')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'CE';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function sortThreadMessages(list: ThreadMessage[]): ThreadMessage[] {
  return [...list].sort((a, b) => {
    const timeA = Date.parse(a.clientSentAtUtc);
    const timeB = Date.parse(b.clientSentAtUtc);
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
      return timeA - timeB;
    }
    if (a.seq !== b.seq) {
      return a.seq - b.seq;
    }
    return a.id.localeCompare(b.id);
  });
}

export function mapPatientMessageToThreadMessage(
  msg: PatientMessageDto,
  facilityName?: string | null,
  patientNames: Array<string | null | undefined> = [],
): ThreadMessage {
  const state: 'Sending' | 'Waiting' | 'Received' | 'NotReceived' =
    msg.deliveryState === 'Sending'
      ? 'Sending'
      : msg.deliveryState === 'Waiting'
        ? 'Waiting'
        : msg.deliveryState === 'Received'
          ? 'Received'
          : 'NotReceived';

  const attachments: ThreadAttachment[] = (msg.attachments ?? []).map((att) => ({
    attachmentId: att.id,
    fileKey: att.storageKey,
    fileName: att.fileName,
    contentType: att.contentType,
    sizeBytes: att.fileSizeBytes,
    isClean: att.scanStatus === 'Clean',
  }));

  return {
    id: msg.id,
    seq: msg.seq,
    conversationId: msg.conversationId,
    senderType: msg.senderType,
    senderId: msg.senderId ?? undefined,
    senderDisplayName: resolvePatientThreadSenderName(msg, facilityName, patientNames),
    contentText: msg.contentText,
    visibility: 'Public',
    state,
    clientSentAtUtc: msg.createdAtUtc,
    serverReceivedAtUtc: msg.receivedAtUtc,
    requiresAcknowledgement: msg.requiresAcknowledgement,
    isAcknowledged: msg.isAcknowledged,
    acknowledgedByName: msg.acknowledgedByName,
    acknowledgedAtUtc: msg.acknowledgedAtUtc,
    attachments,
  };
}

export function isNeedsVisitConversation(
  conversation?: Pick<PatientConversationDetailDto, 'status' | 'triageDisposition'> | null,
): boolean {
  return (
    conversation?.status === 'NeedsVisit' ||
    conversation?.triageDisposition === 'NeedsVisit'
  );
}

export function buildNeedsVisitBookingParams(
  conversation?: Pick<
    PatientConversationDetailDto,
    'homeFacilityId' | 'homeFacilityType' | 'subject' | 'category'
  > | null,
): BookingRouteParams {
  if (!conversation) return undefined;

  const facilityType = conversation.homeFacilityType?.trim();
  const isClinicFacility =
    !facilityType || facilityType.toLowerCase() === 'clinic';
  const rawFacilityId = conversation.homeFacilityId?.trim();
  const clinicId = isClinicFacility && rawFacilityId ? rawFacilityId : undefined;

  const rawSubject = conversation.subject?.trim();
  const reason =
    rawSubject &&
    !isRedundantCategorySubject(rawSubject, conversation.category)
      ? rawSubject
      : undefined;

  if (!clinicId && !reason) return undefined;
  return {
    ...(clinicId ? { clinicId } : {}),
    ...(reason ? { reason } : {}),
  };
}
