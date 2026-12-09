const WHOLE_INTEGER_REGEX = /^\d+$/;

export function validateMaxActiveBookings(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Enter a whole number between 1 and 20.';
  }
  if (!WHOLE_INTEGER_REGEX.test(trimmed)) {
    return 'Use whole numbers only (1–20 appointments).';
  }
  const limit = Number(trimmed);
  if (limit < 1 || limit > 20) {
    return 'Limit must be between 1 and 20 active bookings.';
  }
  return undefined;
}

export function validateMaxAdvanceBookingDays(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Enter a whole number between 1 and 365.';
  }
  if (!WHOLE_INTEGER_REGEX.test(trimmed)) {
    return 'Use whole numbers only (1–365 days).';
  }
  const days = Number(trimmed);
  if (days < 1 || days > 365) {
    return 'Advance booking window must be between 1 and 365 days.';
  }
  return undefined;
}
