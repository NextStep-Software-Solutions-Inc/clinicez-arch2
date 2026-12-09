import { theme } from '../../constants/theme';
import type { AppointmentStatus } from '../../services/clinicService';
import type {
  CalendarViewMode,
  ClinicalUrgency,
  CalendarMonthCell,
  CalendarWeekDayColumn,
  CalendarTimeSlot,
  DoctorShiftOverlay,
  ExtendedAppointmentItem,
  SlotAvailabilityResult,
} from './types';

export function padZero(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateString(year: number, month: number, day: number): string {
  return `${year}-${padZero(month)}-${padZero(day)}`;
}

export function parseDateOnly(dateStr: string): { year: number; month: number; day: number } {
  const parts = dateStr.split('T')[0].split('-');
  return {
    year: parseInt(parts[0], 10),
    month: parseInt(parts[1], 10),
    day: parseInt(parts[2], 10),
  };
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12) return 0;
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  if ([4, 6, 9, 11].includes(month)) {
    return 30;
  }
  return 31;
}

export const PAST_APPOINTMENT_GRACE_MINUTES = 5;

export interface ManilaTimeParts {
  dateStr: string;
  timeStr: string;
  hour: number;
  minute: number;
}

/**
 * Returns Manila (UTC+8) date and time parts for a given Date instant.
 */
export function getManilaTimeParts(now: Date = new Date()): ManilaTimeParts {
  const safeNow = isNaN(now.getTime()) ? new Date() : now;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(safeNow);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    let hourStr = parts.find((p) => p.type === 'hour')?.value || '00';
    if (hourStr === '24') hourStr = '00';
    const minuteStr = parts.find((p) => p.type === 'minute')?.value || '00';
    if (year && month && day) {
      return {
        dateStr: `${year}-${month}-${day}`,
        timeStr: `${hourStr}:${minuteStr}`,
        hour: parseInt(hourStr, 10),
        minute: parseInt(minuteStr, 10),
      };
    }
  } catch {
    // Fallback below uses deterministic UTC+8 offset arithmetic
  }
  const utc8 = new Date(safeNow.getTime() + 8 * 60 * 60 * 1000);
  const hour = utc8.getUTCHours();
  const minute = utc8.getUTCMinutes();
  const dateStr = formatDateString(
    utc8.getUTCFullYear(),
    utc8.getUTCMonth() + 1,
    utc8.getUTCDate()
  );
  return {
    dateStr,
    timeStr: `${padZero(hour)}:${padZero(minute)}`,
    hour,
    minute,
  };
}

/**
 * Returns current Manila (UTC+8) date as YYYY-MM-DD.
 */
export function getManilaTodayStr(now: Date = new Date()): string {
  return getManilaTimeParts(now).dateStr;
}

export function toDateString(d: Date): string {
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  return formatDateString(year, month, day);
}

export interface AppointmentLocalDateTime {
  dateStr: string;      // "YYYY-MM-DD" in clinic local timezone (Asia/Manila)
  timeStr: string;      // "HH:MM" (24-hour) in clinic local timezone (Asia/Manila)
  formattedTime: string; // "h:mm A" (e.g. "4:00 PM") in clinic local timezone
}

/**
 * Parses an appointment scheduledAt timestamp into epoch milliseconds.
 * Naive ISO timestamps without 'Z' or an explicit UTC offset are normalized as Asia/Manila (+08:00).
 */
export function parseAppointmentTimestampMs(scheduledAt?: string | null): number {
  if (!scheduledAt) {
    return Number.NaN;
  }

  const trimmed = scheduledAt.trim();
  if (!trimmed) {
    return Number.NaN;
  }

  const normalized =
    trimmed.includes('T') &&
    !trimmed.endsWith('Z') &&
    !trimmed.endsWith('z') &&
    !/[+-]\d{2}:?\d{2}$/.test(trimmed)
      ? `${trimmed}+08:00`
      : trimmed;

  return new Date(normalized).getTime();
}

/**
 * Resolves UTC ISO or local scheduledAt timestamp into clinic local timezone (default Asia/Manila, UTC+8).
 */
export function getAppointmentLocalDateTime(
  scheduledAt: string,
  timeZoneId: string = 'Asia/Manila'
): AppointmentLocalDateTime {
  if (!scheduledAt) {
    return { dateStr: '', timeStr: '', formattedTime: '' };
  }

  const timestampMs = parseAppointmentTimestampMs(scheduledAt);
  if (!Number.isFinite(timestampMs)) {
    const [dPart = '', tPart = ''] = scheduledAt.split('T');
    const timeClean = tPart.slice(0, 5);
    return {
      dateStr: dPart,
      timeStr: timeClean,
      formattedTime: timeClean ? formatTime12(timeClean) : '',
    };
  }

  const d = new Date(timestampMs);

  if (timeZoneId === 'Asia/Manila') {
    const manilaMs = d.getTime() + 8 * 60 * 60 * 1000;
    const md = new Date(manilaMs);
    const dateStr = `${md.getUTCFullYear()}-${padZero(md.getUTCMonth() + 1)}-${padZero(md.getUTCDate())}`;
    const timeStr = `${padZero(md.getUTCHours())}:${padZero(md.getUTCMinutes())}`;
    const formattedTime = formatTime12(timeStr);
    return { dateStr, timeStr, formattedTime };
  }

  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZoneId,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(d);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    let hour = parts.find((p) => p.type === 'hour')?.value || '00';
    if (hour === '24') hour = '00';
    const minute = parts.find((p) => p.type === 'minute')?.value || '00';
    const dateStr = `${year}-${month}-${day}`;
    const timeStr = `${hour}:${minute}`;
    const formattedTime = formatTime12(timeStr);
    return { dateStr, timeStr, formattedTime };
  } catch {
    const manilaMs = d.getTime() + 8 * 60 * 60 * 1000;
    const md = new Date(manilaMs);
    const dateStr = `${md.getUTCFullYear()}-${padZero(md.getUTCMonth() + 1)}-${padZero(md.getUTCDate())}`;
    const timeStr = `${padZero(md.getUTCHours())}:${padZero(md.getUTCMinutes())}`;
    const formattedTime = formatTime12(timeStr);
    return { dateStr, timeStr, formattedTime };
  }
}

/**
 * Converts clinic local date (YYYY-MM-DD) and time (HH:MM) in Asia/Manila (UTC+8) into standard UTC ISO string.
 * Returns an empty string if dateStr or timeStr is missing or out of valid calendar/clock bounds.
 */
export function manilaDateTimeToUtcIso(dateStr: string, timeStr: string): string {
  if (!dateStr || !timeStr) return '';
  const trimmedDate = dateStr.trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDate);
  if (!dateMatch) return '';
  const year = parseInt(dateMatch[1], 10);
  const month = parseInt(dateMatch[2], 10);
  const day = parseInt(dateMatch[3], 10);
  const maxDay = getDaysInMonth(year, month);
  if (month < 1 || month > 12 || day < 1 || day > maxDay) {
    return '';
  }

  const parts = timeStr.trim().split(':');
  if (parts.length < 2 || parts.length > 3) return '';
  if (!/^\d{2}$/.test(parts[0].trim()) || !/^\d{2}$/.test(parts[1].trim())) {
    return '';
  }
  let secNum = 0;
  if (parts.length === 3) {
    if (!/^\d{2}$/.test(parts[2].trim())) {
      return '';
    }
    secNum = Number(parts[2].trim());
    if (!Number.isInteger(secNum) || secNum < 0 || secNum > 59) {
      return '';
    }
  }
  const hourNum = Number(parts[0].trim());
  const minNum = Number(parts[1].trim());
  if (
    !Number.isInteger(hourNum) ||
    !Number.isInteger(minNum) ||
    hourNum < 0 ||
    hourNum > 23 ||
    minNum < 0 ||
    minNum > 59
  ) {
    return '';
  }
  const hh = padZero(hourNum);
  const mm = padZero(minNum);
  const ss = padZero(secNum);
  const isoWithOffset = `${trimmedDate}T${hh}:${mm}:${ss}+08:00`;
  const parsed = new Date(isoWithOffset);
  if (isNaN(parsed.getTime())) {
    return '';
  }
  return parsed.toISOString();
}

/**
 * Checks whether a clinic-local (Asia/Manila) date + time is in the past beyond the grace buffer.
 * Uses strict `<` comparison against `now - graceMinutes` to match backend validation.
 */
export function isPastManilaDateTime(
  dateStr: string,
  timeStr: string,
  now: Date = new Date(),
  graceMinutes: number = PAST_APPOINTMENT_GRACE_MINUTES
): boolean {
  const utcIso = manilaDateTimeToUtcIso(dateStr, timeStr);
  if (!utcIso || isNaN(now.getTime())) {
    return false;
  }
  const scheduledMs = Date.parse(utcIso);
  const cutoffMs = now.getTime() - graceMinutes * 60_000;
  return scheduledMs < cutoffMs;
}

export interface FutureManilaScheduleValidationResult {
  isValid: boolean;
  isPast: boolean;
  utcIso?: string;
  errorMessage?: string;
}

/**
 * Validates that a Manila date (YYYY-MM-DD) and time (HH:MM) represent a valid calendar/clock value
 * and have not already passed beyond the 5-minute grace window.
 */
export function validateFutureManilaDateTime(
  dateStr: string,
  timeStr: string,
  options?: {
    now?: Date;
    graceMinutes?: number;
    mode?: 'create' | 'reschedule';
  }
): FutureManilaScheduleValidationResult {
  const trimmedDate = (dateStr || '').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDate);
  if (!dateMatch) {
    return {
      isValid: false,
      isPast: false,
      errorMessage: 'Enter a valid appointment date (YYYY-MM-DD).',
    };
  }
  const year = parseInt(dateMatch[1], 10);
  const month = parseInt(dateMatch[2], 10);
  const day = parseInt(dateMatch[3], 10);
  if (
    year < 1900 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > getDaysInMonth(year, month)
  ) {
    return {
      isValid: false,
      isPast: false,
      errorMessage: 'Enter a valid appointment date (YYYY-MM-DD).',
    };
  }

  const trimmedTime = (timeStr || '').trim();
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(trimmedTime);
  if (!timeMatch) {
    return {
      isValid: false,
      isPast: false,
      errorMessage: 'Enter a valid appointment time (HH:MM).',
    };
  }
  const hh = parseInt(timeMatch[1], 10);
  const mm = parseInt(timeMatch[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return {
      isValid: false,
      isPast: false,
      errorMessage: 'Enter a valid appointment time (HH:MM).',
    };
  }

  const utcIso = manilaDateTimeToUtcIso(trimmedDate, trimmedTime);
  if (!utcIso) {
    return {
      isValid: false,
      isPast: false,
      errorMessage: 'Enter a valid appointment time (HH:MM).',
    };
  }

  if (isPastManilaDateTime(trimmedDate, trimmedTime, options?.now, options?.graceMinutes)) {
    return {
      isValid: false,
      isPast: true,
      utcIso,
      errorMessage:
        options?.mode === 'reschedule'
          ? 'Cannot reschedule an appointment to a time that has already passed.'
          : 'Cannot schedule an appointment for a time that has already passed.',
    };
  }

  return {
    isValid: true,
    isPast: false,
    utcIso,
  };
}

/**
 * Extracts a human-readable validation message from backend HTTP 400 VALIDATION_ERROR responses
 * (supporting both ApiError instances and plain mocked error objects).
 */
export function extractAppointmentScheduleError(
  err: unknown,
  preferredFields: string[] = ['NewScheduledAt', 'ScheduledAt']
): string | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as {
    status?: number;
    errorCode?: string;
    message?: string;
    getFieldError?: (field: string) => string | undefined;
    errors?: Array<{ field?: string | null; code?: string; message?: string }>;
  };

  for (const field of preferredFields) {
    if (typeof candidate.getFieldError === 'function') {
      const fieldMsg = candidate.getFieldError(field);
      if (fieldMsg) return fieldMsg;
    }
    if (Array.isArray(candidate.errors)) {
      const normalizedTarget = field.toLowerCase();
      const match = candidate.errors.find((item) => {
        if (!item?.field) return false;
        const normalized = item.field.replace(/^\$\.?/, '').replace(/^\/+/, '').toLowerCase();
        return normalized === normalizedTarget;
      });
      if (match?.message) return match.message;
    }
  }

  if (Array.isArray(candidate.errors)) {
    const firstMsg = candidate.errors.find((item) => Boolean(item?.message))?.message;
    if (firstMsg) return firstMsg;
  }

  return candidate.message || null;
}

/**
 * Checks whether a local HH:MM time falls within a discrete slot [slotTimeStr, slotTimeStr + intervalMinutes).
 */
export function isTimeInSlotWindow(
  localTimeStr: string,
  slotTimeStr: string,
  intervalMinutes: number = 30
): boolean {
  if (!localTimeStr || !slotTimeStr) return false;
  if (localTimeStr === slotTimeStr) return true;
  const [lh, lm] = localTimeStr.split(':').map(Number);
  const [sh, sm] = slotTimeStr.split(':').map(Number);
  if (Number.isNaN(lh) || Number.isNaN(lm) || Number.isNaN(sh) || Number.isNaN(sm)) {
    return false;
  }
  const localTotal = lh * 60 + lm;
  const slotTotal = sh * 60 + sm;
  return localTotal >= slotTotal && localTotal < slotTotal + intervalMinutes;
}

/**
 * Generates 7-column Gregorian month grid adhering to Asia/Manila calendar rules.
 * Rows always form full 6 weeks (42 cells total) with leading/trailing days.
 */
export function generateMonthGrid(
  year: number,
  month: number,
  appointments: ExtendedAppointmentItem[] = [],
  todayStr: string = getManilaTodayStr()
): CalendarMonthCell[] {
  const daysInCurrentMonth = getDaysInMonth(year, month);
  const firstDayOfWeek = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sunday

  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const daysInPrevMonth = getDaysInMonth(prevYear, prevMonth);

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const cells: CalendarMonthCell[] = [];

  // 1. Leading days from preceding month
  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    const dateString = formatDateString(prevYear, prevMonth, day);
    const cellDate = new Date(prevYear, prevMonth - 1, day, 12, 0, 0);
    const cellAppts = appointments.filter(
      (a) => getAppointmentLocalDateTime(a.scheduledAt).dateStr === dateString
    );
    cells.push({
      date: cellDate,
      dateString,
      dayNumber: day,
      isCurrentMonth: false,
      isToday: dateString === todayStr,
      appointments: cellAppts,
    });
  }

  // 2. Days of current month
  for (let day = 1; day <= daysInCurrentMonth; day++) {
    const dateString = formatDateString(year, month, day);
    const cellDate = new Date(year, month - 1, day, 12, 0, 0);
    const cellAppts = appointments.filter(
      (a) => getAppointmentLocalDateTime(a.scheduledAt).dateStr === dateString
    );
    cells.push({
      date: cellDate,
      dateString,
      dayNumber: day,
      isCurrentMonth: true,
      isToday: dateString === todayStr,
      appointments: cellAppts,
    });
  }

  // 3. Trailing days to fill exactly 42 cells (uniform 6-week layout)
  const totalCellsNeeded = 42;
  let nextDay = 1;
  while (cells.length < totalCellsNeeded) {
    const dateString = formatDateString(nextYear, nextMonth, nextDay);
    const cellDate = new Date(nextYear, nextMonth - 1, nextDay, 12, 0, 0);
    const cellAppts = appointments.filter(
      (a) => getAppointmentLocalDateTime(a.scheduledAt).dateStr === dateString
    );
    cells.push({
      date: cellDate,
      dateString,
      dayNumber: nextDay,
      isCurrentMonth: false,
      isToday: dateString === todayStr,
      appointments: cellAppts,
    });
    nextDay++;
  }

  return cells;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Returns 7-day columns (Sunday to Saturday) for the week containing baseDate.
 */
export function getWeekDays(
  baseDate: Date,
  appointments: ExtendedAppointmentItem[] = [],
  todayStr: string = getManilaTodayStr()
): CalendarWeekDayColumn[] {
  const current = new Date(baseDate.getTime());
  const dayOfWeek = current.getDay(); // 0 = Sun
  const startOfWeek = new Date(current.getTime() - dayOfWeek * 86400000);

  const columns: CalendarWeekDayColumn[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(startOfWeek.getTime() + i * 86400000);
    const dateString = toDateString(d);
    const cellAppts = appointments.filter(
      (a) => getAppointmentLocalDateTime(a.scheduledAt).dateStr === dateString
    );
    columns.push({
      date: d,
      dateString,
      dayName: DAY_NAMES[d.getDay()],
      isToday: dateString === todayStr,
      appointments: cellAppts,
    });
  }
  return columns;
}

/**
 * Generates discrete 30-minute operational time slots between 07:00 and 19:00 (24 slots).
 */
export function generateDayTimeSlots(
  startHour: number = 7,
  endHour: number = 19,
  intervalMinutes: number = 30
): CalendarTimeSlot[] {
  const slots: CalendarTimeSlot[] = [];
  for (let h = startHour; h < endHour; h++) {
    for (let m = 0; m < 60; m += intervalMinutes) {
      slots.push({
        timeStr: `${padZero(h)}:${padZero(m)}`,
        hour: h,
        minute: m,
      });
    }
  }
  return slots;
}

/**
 * Resolves clinical urgency category from appointment fields.
 */
export function resolveAppointmentUrgency(
  appointment: Partial<ExtendedAppointmentItem>
): ClinicalUrgency {
  if (appointment.urgency) {
    return appointment.urgency;
  }
  const text = `${appointment.reason || ''} ${appointment.notes || ''} ${appointment.serviceType || ''}`.toLowerCase();
  if (
    text.includes('stat') ||
    text.includes('emergency') ||
    text.includes('critical') ||
    text.includes('anaphylaxis') ||
    text.includes('trauma')
  ) {
    return 'STAT';
  }
  if (
    text.includes('urgent') ||
    text.includes('acute') ||
    text.includes('chest') ||
    text.includes('pain') ||
    text.includes('fever') ||
    text.includes('bleeding')
  ) {
    return 'Urgent';
  }
  return 'Routine';
}

/**
 * Resolves semantic tokens for clinical urgency.
 */
export function resolveUrgencyTokens(urgency: ClinicalUrgency = 'Routine') {
  switch (urgency) {
    case 'STAT':
      return {
        badgeBg: theme.colors.emergencyBg,
        badgeText: theme.colors.emergencyText,
        borderColor: theme.colors.emergencyBorder,
        label: 'STAT Emergency',
      };
    case 'Urgent':
      return {
        badgeBg: theme.colors.urgentBg,
        badgeText: theme.colors.urgentText,
        borderColor: theme.colors.urgentBorder,
        label: 'Urgent',
      };
    case 'Routine':
    default:
      return {
        badgeBg: theme.colors.primaryLight,
        badgeText: theme.colors.primary,
        borderColor: theme.colors.primary,
        label: 'Routine',
      };
  }
}

/**
 * Resolves semantic tokens for appointment lifecycle status.
 */
export function resolveStatusTokens(status: AppointmentStatus) {
  switch (status) {
    case 'CheckedIn':
      return {
        badgeBg: theme.colors.successBg,
        badgeText: theme.colors.successText,
        borderColor: theme.colors.successBorder,
        label: 'Checked In',
        isStrikethrough: false,
      };
    case 'InConsultation':
      return {
        badgeBg: theme.colors.purpleBg,
        badgeText: theme.colors.purple,
        borderColor: theme.colors.purpleBorder,
        label: 'In Consultation',
        isStrikethrough: false,
      };
    case 'Completed':
      return {
        badgeBg: theme.colors.surfaceMuted,
        badgeText: theme.colors.textMuted,
        borderColor: theme.colors.border,
        label: 'Completed',
        isStrikethrough: false,
      };
    case 'Pending':
      return {
        badgeBg: theme.colors.warningBg,
        badgeText: theme.colors.warningText,
        borderColor: theme.colors.warningBorder,
        label: 'Pending',
        isStrikethrough: false,
      };
    case 'Cancelled':
      return {
        badgeBg: theme.colors.surfaceMuted,
        badgeText: theme.colors.textMuted,
        borderColor: theme.colors.emergencyBorder,
        label: 'Cancelled',
        isStrikethrough: true,
      };
    case 'NoShow':
      return {
        badgeBg: theme.colors.surfaceMuted,
        badgeText: theme.colors.textMuted,
        borderColor: theme.colors.border,
        label: 'No Show',
        isStrikethrough: true,
      };
    case 'Confirmed':
    default:
      return {
        badgeBg: theme.colors.primaryLight,
        badgeText: theme.colors.primary,
        borderColor: theme.colors.primary,
        label: 'Confirmed',
        isStrikethrough: false,
      };
  }
}

/**
 * Validates whether two time intervals overlap (GiST exclusion logic).
 */
export function isSlotCollision(
  start1: Date | string,
  durationMinutes1: number,
  start2: Date | string,
  durationMinutes2: number
): boolean {
  const s1 = new Date(start1).getTime();
  const e1 = s1 + durationMinutes1 * 60 * 1000;
  const s2 = new Date(start2).getTime();
  const e2 = s2 + durationMinutes2 * 60 * 1000;

  // Strict interval overlap: max(s1, s2) < min(e1, e2)
  return Math.max(s1, s2) < Math.min(e1, e2);
}

/**
 * Evaluates whether an appointment slot falls within a doctor's shift template,
 * during a shift break, or during approved leave.
 */
export function evaluateDoctorAvailabilityForSlot(
  slotDateStr: string,
  slotTimeStr: string,
  overlay: DoctorShiftOverlay
): SlotAvailabilityResult {
  if (overlay.leave) {
    return { isAvailable: false, status: 'Leave', reason: overlay.leave.reason };
  }
  if (!overlay.isOnDuty) {
    return { isAvailable: false, status: 'OffDuty', reason: 'Physician off duty' };
  }

  // Check working hours boundary
  if (slotTimeStr < overlay.shiftStart || slotTimeStr >= overlay.shiftEnd) {
    return { isAvailable: false, status: 'OffDuty', reason: 'Outside working hours' };
  }

  // Check shift breaks
  for (const b of overlay.breaks) {
    if (slotTimeStr >= b.start && slotTimeStr < b.end) {
      return { isAvailable: false, status: 'Break', reason: b.description };
    }
  }

  return { isAvailable: true, status: 'Available' };
}

/**
 * Formats HH:MM (24h) to 12h AM/PM format (e.g. 08:30 -> 8:30 AM).
 */
export function formatTime12(timeStr: string): string {
  if (!timeStr) return '';
  const parts = timeStr.split(':');
  if (parts.length < 2) return timeStr;
  const h = parseInt(parts[0], 10);
  const m = parts[1];
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${ampm}`;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const FULL_DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/**
 * Formats header title according to viewMode.
 */
export function formatDateTitle(viewMode: CalendarViewMode, currentDate: Date): string {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  if (viewMode === 'month' || viewMode === 'agenda') {
    return `${MONTH_NAMES[month]} ${year}`;
  }

  if (viewMode === 'day') {
    const dayName = FULL_DAY_NAMES[currentDate.getDay()];
    const shortMonth = SHORT_MONTH_NAMES[month];
    const dateNum = currentDate.getDate();
    return `${dayName}, ${shortMonth} ${dateNum}, ${year}`;
  }

  // Week view: Sunday to Saturday range
  const dayOfWeek = currentDate.getDay();
  const startOfWeek = new Date(currentDate.getTime() - dayOfWeek * 86400000);
  const endOfWeek = new Date(startOfWeek.getTime() + 6 * 86400000);

  const startMonthStr = SHORT_MONTH_NAMES[startOfWeek.getMonth()];
  const endMonthStr = SHORT_MONTH_NAMES[endOfWeek.getMonth()];
  const startDay = startOfWeek.getDate();
  const endDay = endOfWeek.getDate();
  const endYear = endOfWeek.getFullYear();

  if (startOfWeek.getMonth() === endOfWeek.getMonth()) {
    return `${startMonthStr} ${startDay} – ${endDay}, ${endYear}`;
  }
  return `${startMonthStr} ${startDay} – ${endMonthStr} ${endDay}, ${endYear}`;
}

/**
 * Formats an ISO calendar date string (YYYY-MM-DD) into a readable clinical label
 * (e.g. "2026-11-27" -> "Fri, Nov 27, 2026") using timezone-safe UTC math.
 */
export function formatHumanDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return dateStr;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > getDaysInMonth(year, month)) {
    return dateStr;
  }
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const dayName = DAY_NAMES[utcDate.getUTCDay()];
  const monthName = SHORT_MONTH_NAMES[month - 1];
  return `${dayName}, ${monthName} ${day}, ${year}`;
}

/**
 * Formats a clinic-local date string and 12h time string into a concise clinical display
 * (e.g. "Fri, Nov 27, 2026 · 6:30 PM").
 */
export function formatHumanDateTime(dateStr?: string | null, formattedTime?: string | null): string {
  const humanDate = formatHumanDate(dateStr);
  if (humanDate && formattedTime) {
    return `${humanDate} · ${formattedTime}`;
  }
  return humanDate || formattedTime || '';
}

/**
 * Returns true if the appointment's scheduledAt instant is already in the past,
 * regardless of appointment status (including CheckedIn).
 */
export function isAppointmentScheduledInPast(
  appointment: Pick<ExtendedAppointmentItem, 'scheduledAt'> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!appointment?.scheduledAt) return false;
  const scheduledMs = parseAppointmentTimestampMs(appointment.scheduledAt);
  return Number.isFinite(scheduledMs) && scheduledMs < now.getTime();
}

export function isAppointmentTerminal(status?: AppointmentStatus | string | null): boolean {
  return status === 'Completed' || status === 'NoShow' || status === 'Cancelled';
}

export function isAppointmentOverdue(
  appointment: Pick<ExtendedAppointmentItem, 'scheduledAt' | 'status' | 'isTimeSlotUnassigned'> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!appointment) return false;
  if (appointment.status !== 'Pending' && appointment.status !== 'Confirmed') {
    return false;
  }
  if (appointment.isTimeSlotUnassigned) {
    const scheduledLocal = getAppointmentLocalDateTime(appointment.scheduledAt);
    const todayLocal = getAppointmentLocalDateTime(now.toISOString());
    return (
      Boolean(scheduledLocal.dateStr) &&
      Boolean(todayLocal.dateStr) &&
      scheduledLocal.dateStr < todayLocal.dateStr
    );
  }
  const scheduledMs = parseAppointmentTimestampMs(appointment.scheduledAt);
  return Number.isFinite(scheduledMs) && scheduledMs < now.getTime();
}

export function isAppointmentPastDateOverdue(
  appointment: Pick<ExtendedAppointmentItem, 'scheduledAt' | 'status'> | null | undefined,
  timeZoneId: string = 'Asia/Manila',
  now: Date = new Date()
): boolean {
  if (!isAppointmentOverdue(appointment, now) || !appointment) return false;
  const scheduledLocal = getAppointmentLocalDateTime(appointment.scheduledAt, timeZoneId);
  const todayLocal = getAppointmentLocalDateTime(now.toISOString(), timeZoneId);
  return (
    Boolean(scheduledLocal.dateStr) &&
    Boolean(todayLocal.dateStr) &&
    scheduledLocal.dateStr < todayLocal.dateStr
  );
}

export function formatOverdueElapsed(scheduledAt: string, now: Date = new Date()): string {
  const scheduledMs = parseAppointmentTimestampMs(scheduledAt);
  if (!Number.isFinite(scheduledMs)) return 'Overdue';
  const diffMs = now.getTime() - scheduledMs;
  if (diffMs < 60_000) return 'Just past scheduled time';
  const totalMins = Math.floor(diffMs / 60_000);
  if (totalMins < 60) {
    return `${totalMins} ${totalMins === 1 ? 'min' : 'mins'} overdue`;
  }
  const totalHours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (totalHours < 24) {
    return remMins > 0 ? `${totalHours}h ${remMins}m overdue` : `${totalHours}h overdue`;
  }
  const totalDays = Math.floor(totalHours / 24);
  return `${totalDays} ${totalDays === 1 ? 'day' : 'days'} overdue`;
}

export function getNextAvailableSlotForToday(now: Date = new Date()): { date: string; time: string } {
  const safeNow = Number.isNaN(now.getTime()) ? new Date() : now;
  const todayStr = getManilaTodayStr(safeNow);
  const slotStepMs = 30 * 60_000;
  const nextHalfHourMs = Math.ceil((safeNow.getTime() + 15 * 60_000) / slotStepMs) * slotStepMs;
  const parts = getManilaTimeParts(new Date(nextHalfHourMs));
  if (parts.dateStr !== todayStr) {
    return { date: parts.dateStr, time: '09:00' };
  }
  return { date: parts.dateStr, time: parts.timeStr };
}

export interface AgendaFetchWindow {
  /** YYYY-MM prefix of the selected agenda month. */
  monthPrefix: string;
  /** First calendar day of the selected month (YYYY-MM-01). */
  monthStart: string;
  /** Last calendar day of the selected month (YYYY-MM-DD). */
  monthEnd: string;
  /** UTC-padded startDate (monthStart - 1 day) for API querying across UTC+8 boundaries. */
  startDate: string;
  /** UTC-padded endDate (monthEnd + 1 day) for symmetric timezone boundary safety. */
  endDate: string;
}

function normalizeDateOnlyOrToday(dateStr: string): string {
  const trimmed = (dateStr || '').trim().split('T')[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const { year, month, day } = parseDateOnly(trimmed);
    if (month >= 1 && month <= 12 && day >= 1 && day <= getDaysInMonth(year, month)) {
      return trimmed;
    }
  }
  return getManilaTodayStr();
}

/**
 * Computes the API fetch range for Agenda view scoped to the selected date's month,
 * padded by ±1 day so UTC-bounded backend queries never drop Asia/Manila (UTC+8) edge slots.
 */
export function getAgendaFetchWindow(currentDateStr: string): AgendaFetchWindow {
  const safeDate = normalizeDateOnlyOrToday(currentDateStr);
  const { year, month } = parseDateOnly(safeDate);
  const lastDay = getDaysInMonth(year, month);
  const monthPrefix = `${year}-${padZero(month)}`;
  const monthStart = formatDateString(year, month, 1);
  const monthEnd = formatDateString(year, month, lastDay);

  // Day 0 of month is the last day of the preceding month; day 1 of next month is monthEnd + 1
  const prevDayUtc = new Date(Date.UTC(year, month - 1, 0));
  const nextDayUtc = new Date(Date.UTC(year, month, 1));
  const startDate = formatDateString(
    prevDayUtc.getUTCFullYear(),
    prevDayUtc.getUTCMonth() + 1,
    prevDayUtc.getUTCDate()
  );
  const endDate = formatDateString(
    nextDayUtc.getUTCFullYear(),
    nextDayUtc.getUTCMonth() + 1,
    nextDayUtc.getUTCDate()
  );

  return {
    monthPrefix,
    monthStart,
    monthEnd,
    startDate,
    endDate,
  };
}

/**
 * Steps a calendar date forward or backward according to the active view mode.
 * - `month`: ±1 month, preserving day (clamped to target month length).
 * - `agenda`: ±1 month, landing on day 1 of the target month so the full month's agenda displays.
 * - `week`: ±7 days.
 * - `day`: ±1 day.
 */
export function stepCalendarDate(
  currentDateStr: string,
  viewMode: CalendarViewMode,
  direction: -1 | 1
): string {
  const safeDate = normalizeDateOnlyOrToday(currentDateStr);
  const { year, month, day } = parseDateOnly(safeDate);

  if (viewMode === 'month' || viewMode === 'agenda') {
    let targetMonth = month + direction;
    let targetYear = year;
    if (targetMonth < 1) {
      targetMonth = 12;
      targetYear -= 1;
    } else if (targetMonth > 12) {
      targetMonth = 1;
      targetYear += 1;
    }
    if (viewMode === 'agenda') {
      return formatDateString(targetYear, targetMonth, 1);
    }
    const maxDays = getDaysInMonth(targetYear, targetMonth);
    return formatDateString(targetYear, targetMonth, Math.min(day, maxDays));
  }

  const dayOffset = viewMode === 'week' ? direction * 7 : direction;
  const d = new Date(year, month - 1, day + dayOffset, 12, 0, 0);
  return toDateString(d);
}

export interface PartitionedAgendaAppointments {
  /** Appointments in the selected month on or after `currentDateStr`. */
  upcoming: ExtendedAppointmentItem[];
  /** Appointments in the selected month strictly before `currentDateStr`. */
  earlier: ExtendedAppointmentItem[];
}

/**
 * Scopes agenda appointments to the selected date's month in clinic local time (default Asia/Manila)
 * and partitions them into `upcoming` (>= currentDateStr) and `earlier` (< currentDateStr).
 * Excludes appointments from other months or prior years (and any ±1 day API query padding bleed).
 */
export function partitionAgendaAppointments(
  appointments: ExtendedAppointmentItem[],
  currentDateStr: string,
  timeZoneId: string = 'Asia/Manila'
): PartitionedAgendaAppointments {
  const safeDate = normalizeDateOnlyOrToday(currentDateStr);
  const monthPrefix = safeDate.slice(0, 7);
  const upcoming: ExtendedAppointmentItem[] = [];
  const earlier: ExtendedAppointmentItem[] = [];

  for (const appt of appointments) {
    const localDate = getAppointmentLocalDateTime(appt.scheduledAt, timeZoneId).dateStr;
    if (!localDate || !localDate.startsWith(monthPrefix)) {
      continue;
    }
    if (localDate >= safeDate) {
      upcoming.push(appt);
    } else {
      earlier.push(appt);
    }
  }

  return { upcoming, earlier };
}
