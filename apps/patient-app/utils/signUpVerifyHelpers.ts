export interface SignUpVerifyLike {
  status?: string | null;
  missingFields?: readonly string[] | null;
  unverifiedFields?: readonly string[] | null;
  username?: string | null;
  emailAddress?: string | null;
}

export interface SignUpFutureVerificationsLike {
  sendEmailCode?: () => Promise<{ error?: { message?: string } | null } | void>;
}

export interface SignUpEmailVerificationCapable extends SignUpVerifyLike {
  verifications?: SignUpFutureVerificationsLike | object | null;
  prepareEmailAddressVerification?: (params: { strategy: 'email_code' }) => Promise<unknown>;
}

export type PostEmailVerifyAction =
  | { type: 'finalize' }
  | { type: 'prompt-username' }
  | { type: 'error'; message: string };

export type PostUsernameUpdateAction =
  | { type: 'finalize' }
  | { type: 'verify-email' }
  | { type: 'error'; message: string };

export function isEmailVerificationPending(
  signUp: SignUpVerifyLike | null | undefined,
): boolean {
  if (!signUp || signUp.status !== 'missing_requirements') {
    return false;
  }
  const unverified = signUp.unverifiedFields ?? [];
  return unverified.includes('email_address');
}

export function isUsernameMissing(
  signUp: SignUpVerifyLike | null | undefined,
): boolean {
  const missing = signUp?.missingFields ?? [];
  return missing.includes('username') || missing.includes('user_name');
}

/**
 * Determines whether the Verify screen should prompt the user to choose a username.
 *
 * Clerk sets `signUp.status === 'missing_requirements'` both when fields are missing
 * (e.g., Google SSO sign-up without a username) AND when submitted fields are merely
 * unverified (e.g., email + username sign-up awaiting the 6-digit email OTP).
 *
 * Email verification always takes precedence over username collection.
 */
export function shouldPromptUsernameForSignUp(
  signUp: SignUpVerifyLike | null | undefined,
): boolean {
  if (!signUp || signUp.status !== 'missing_requirements') {
    return false;
  }
  if (isEmailVerificationPending(signUp)) {
    return false;
  }
  return isUsernameMissing(signUp);
}

/**
 * Resolves the next step immediately after `signUp.verifications.verifyEmailCode()` succeeds.
 */
export function resolvePostEmailVerifyAction(
  signUp: SignUpVerifyLike | null | undefined,
): PostEmailVerifyAction {
  if (!signUp) {
    return {
      type: 'error',
      message: 'Registration session expired. Please sign up again.',
    };
  }

  if (signUp.status === 'complete') {
    return { type: 'finalize' };
  }

  if (signUp.status === 'missing_requirements') {
    if (shouldPromptUsernameForSignUp(signUp)) {
      return { type: 'prompt-username' };
    }
    if (isEmailVerificationPending(signUp)) {
      return {
        type: 'error',
        message: 'Email verification is still pending. Please check your code and try again.',
      };
    }
    return {
      type: 'error',
      message: 'Additional registration details are still required. Please start sign-up again.',
    };
  }

  return {
    type: 'error',
    message: 'Verification could not be completed. Please try again.',
  };
}

/**
 * Resolves the next step immediately after `signUp.update({ username })` succeeds.
 */
export function resolvePostUsernameUpdateAction(
  signUp: SignUpVerifyLike | null | undefined,
): PostUsernameUpdateAction {
  if (!signUp) {
    return {
      type: 'error',
      message: 'Registration session expired. Please sign up again.',
    };
  }

  if (signUp.status === 'complete') {
    return { type: 'finalize' };
  }

  if (signUp.status === 'missing_requirements') {
    if (isEmailVerificationPending(signUp)) {
      return { type: 'verify-email' };
    }
    if (isUsernameMissing(signUp)) {
      return {
        type: 'error',
        message: 'Please choose a valid username to complete registration.',
      };
    }
    return {
      type: 'error',
      message: 'Additional registration details are still required. Please start sign-up again.',
    };
  }

  return {
    type: 'error',
    message: 'Registration could not be completed. Please try signing up again.',
  };
}

/**
 * Triggers email OTP delivery when a sign-up attempt has an unverified email address.
 * Supports both the modern `@clerk/expo` Future API (`verifications.sendEmailCode`)
 * and the legacy `SignUp` resource returned by `useSSO()` (`prepareEmailAddressVerification`).
 */
export async function prepareSignUpEmailVerificationIfNeeded(
  signUp: SignUpEmailVerificationCapable | null | undefined,
): Promise<{ sent: boolean; error: { message?: string } | null }> {
  if (!isEmailVerificationPending(signUp)) {
    return { sent: false, error: null };
  }

  try {
    const verifications = signUp?.verifications as SignUpFutureVerificationsLike | null | undefined;
    if (typeof verifications?.sendEmailCode === 'function') {
      const res = await verifications.sendEmailCode();
      const err = (res && 'error' in res ? res.error : null) ?? null;
      return { sent: !err, error: err };
    }

    if (typeof signUp?.prepareEmailAddressVerification === 'function') {
      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      return { sent: true, error: null };
    }

    return { sent: false, error: null };
  } catch (err: any) {
    const message =
      err?.errors?.[0]?.longMessage ||
      err?.errors?.[0]?.message ||
      err?.message ||
      'Failed to send verification code.';
    return { sent: false, error: { message } };
  }
}
