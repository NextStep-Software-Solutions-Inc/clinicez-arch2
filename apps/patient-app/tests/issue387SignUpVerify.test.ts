import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isEmailVerificationPending,
  isUsernameMissing,
  shouldPromptUsernameForSignUp,
  resolvePostEmailVerifyAction,
  resolvePostUsernameUpdateAction,
  prepareSignUpEmailVerificationIfNeeded,
} from '../utils/signUpVerifyHelpers';

const APP_ROOT = join(import.meta.dir, '..');
const readApp = (rel: string): string => readFileSync(join(APP_ROOT, rel), 'utf8');

describe('Issue #387 — Patient Portal Email Sign-Up Verification & Missing Username Flow', () => {
  describe('shouldPromptUsernameForSignUp', () => {
    test('returns false for email + username sign-up where email_address is unverified (repro case)', () => {
      expect(
        shouldPromptUsernameForSignUp({
          status: 'missing_requirements',
          missingFields: [],
          unverifiedFields: ['email_address'],
          username: 'christyfaith',
          emailAddress: 'christyfaith@example.com',
        }),
      ).toBe(false);
    });

    test('returns true for Google SSO sign-up where username is genuinely missing and email is verified', () => {
      expect(
        shouldPromptUsernameForSignUp({
          status: 'missing_requirements',
          missingFields: ['username'],
          unverifiedFields: [],
          username: null,
          emailAddress: 'maria@gmail.com',
        }),
      ).toBe(true);
    });

    test('supports legacy user_name missing field key when email is verified', () => {
      expect(
        shouldPromptUsernameForSignUp({
          status: 'missing_requirements',
          missingFields: ['user_name'],
          unverifiedFields: [],
        }),
      ).toBe(true);
    });

    test('prioritizes email verification when both email_address is unverified and username is missing', () => {
      expect(
        shouldPromptUsernameForSignUp({
          status: 'missing_requirements',
          missingFields: ['username'],
          unverifiedFields: ['email_address'],
        }),
      ).toBe(false);
    });

    test('returns false for non-missing_requirements, complete, abandoned, or nullish states', () => {
      expect(shouldPromptUsernameForSignUp(null)).toBe(false);
      expect(shouldPromptUsernameForSignUp(undefined)).toBe(false);
      expect(
        shouldPromptUsernameForSignUp({
          status: 'complete',
          missingFields: ['username'],
          unverifiedFields: [],
        }),
      ).toBe(false);
      expect(
        shouldPromptUsernameForSignUp({
          status: 'abandoned',
          missingFields: ['username'],
          unverifiedFields: [],
        }),
      ).toBe(false);
      expect(
        shouldPromptUsernameForSignUp({
          status: 'missing_requirements',
          missingFields: ['first_name'],
          unverifiedFields: [],
        }),
      ).toBe(false);
    });
  });

  describe('isEmailVerificationPending & isUsernameMissing', () => {
    test('correctly classifies pending email verification and missing username fields', () => {
      expect(
        isEmailVerificationPending({
          status: 'missing_requirements',
          unverifiedFields: ['email_address'],
        }),
      ).toBe(true);
      expect(
        isEmailVerificationPending({
          status: 'missing_requirements',
          unverifiedFields: [],
        }),
      ).toBe(false);
      expect(
        isEmailVerificationPending({
          status: 'complete',
          unverifiedFields: ['email_address'],
        }),
      ).toBe(false);

      expect(isUsernameMissing({ missingFields: ['username'] })).toBe(true);
      expect(isUsernameMissing({ missingFields: ['user_name'] })).toBe(true);
      expect(isUsernameMissing({ missingFields: [] })).toBe(false);
      expect(isUsernameMissing(null)).toBe(false);
    });
  });

  describe('resolvePostEmailVerifyAction', () => {
    test('returns finalize when sign-up becomes complete after email verification', () => {
      expect(
        resolvePostEmailVerifyAction({
          status: 'complete',
          missingFields: [],
          unverifiedFields: [],
        }),
      ).toEqual({ type: 'finalize' });
    });

    test('returns prompt-username when email is verified but username is still missing', () => {
      expect(
        resolvePostEmailVerifyAction({
          status: 'missing_requirements',
          missingFields: ['username'],
          unverifiedFields: [],
        }),
      ).toEqual({ type: 'prompt-username' });
    });

    test('returns human-readable error without leaking raw status enum when still unverified or missing other fields', () => {
      const stillUnverified = resolvePostEmailVerifyAction({
        status: 'missing_requirements',
        missingFields: [],
        unverifiedFields: ['email_address'],
      });
      expect(stillUnverified.type).toBe('error');
      if (stillUnverified.type === 'error') {
        expect(stillUnverified.message).not.toContain('missing_requirements');
      }

      const otherMissing = resolvePostEmailVerifyAction({
        status: 'missing_requirements',
        missingFields: ['phone_number'],
        unverifiedFields: [],
      });
      expect(otherMissing.type).toBe('error');
      if (otherMissing.type === 'error') {
        expect(otherMissing.message).not.toContain('missing_requirements');
      }

      const expired = resolvePostEmailVerifyAction(null);
      expect(expired.type).toBe('error');
    });
  });

  describe('resolvePostUsernameUpdateAction', () => {
    test('returns finalize when sign-up completes after setting username (Google SSO)', () => {
      expect(
        resolvePostUsernameUpdateAction({
          status: 'complete',
          missingFields: [],
          unverifiedFields: [],
        }),
      ).toEqual({ type: 'finalize' });
    });

    test('transitions to verify-email when email_address is still unverified after setting username', () => {
      expect(
        resolvePostUsernameUpdateAction({
          status: 'missing_requirements',
          missingFields: [],
          unverifiedFields: ['email_address'],
        }),
      ).toEqual({ type: 'verify-email' });
    });

    test('returns actionable error when username remains missing or other requirements remain', () => {
      const stillMissingUsername = resolvePostUsernameUpdateAction({
        status: 'missing_requirements',
        missingFields: ['username'],
        unverifiedFields: [],
      });
      expect(stillMissingUsername.type).toBe('error');
      if (stillMissingUsername.type === 'error') {
        expect(stillMissingUsername.message).not.toContain('missing_requirements');
      }

      const otherMissing = resolvePostUsernameUpdateAction({
        status: 'missing_requirements',
        missingFields: ['legal_accepted'],
        unverifiedFields: [],
      });
      expect(otherMissing.type).toBe('error');
      if (otherMissing.type === 'error') {
        expect(otherMissing.message).not.toContain('missing_requirements');
      }

      const abandoned = resolvePostUsernameUpdateAction({ status: 'abandoned' });
      expect(abandoned.type).toBe('error');

      const missingSession = resolvePostUsernameUpdateAction(undefined);
      expect(missingSession.type).toBe('error');
    });
  });

  describe('prepareSignUpEmailVerificationIfNeeded', () => {
    test('is a no-op when email_address is not in unverifiedFields (e.g., Google SSO missing username)', async () => {
      let called = 0;
      const result = await prepareSignUpEmailVerificationIfNeeded({
        status: 'missing_requirements',
        missingFields: ['username'],
        unverifiedFields: [],
        verifications: {
          sendEmailCode: async () => {
            called += 1;
            return { error: null };
          },
        },
      });
      expect(result).toEqual({ sent: false, error: null });
      expect(called).toBe(0);
    });

    test('calls verifications.sendEmailCode on Future API signUp when email_address is unverified', async () => {
      let called = 0;
      const result = await prepareSignUpEmailVerificationIfNeeded({
        status: 'missing_requirements',
        unverifiedFields: ['email_address'],
        verifications: {
          sendEmailCode: async () => {
            called += 1;
            return { error: null };
          },
        },
      });
      expect(result).toEqual({ sent: true, error: null });
      expect(called).toBe(1);
    });

    test('surfaces error returned by verifications.sendEmailCode', async () => {
      const result = await prepareSignUpEmailVerificationIfNeeded({
        status: 'missing_requirements',
        unverifiedFields: ['email_address'],
        verifications: {
          sendEmailCode: async () => ({ error: { message: 'Rate limited' } }),
        },
      });
      expect(result).toEqual({ sent: false, error: { message: 'Rate limited' } });
    });

    test('falls back to legacy prepareEmailAddressVerification for useSSO signUp resource', async () => {
      let receivedStrategy: string | null = null;
      const result = await prepareSignUpEmailVerificationIfNeeded({
        status: 'missing_requirements',
        unverifiedFields: ['email_address'],
        prepareEmailAddressVerification: async ({ strategy }) => {
          receivedStrategy = strategy;
        },
      });
      expect(result).toEqual({ sent: true, error: null });
      expect(receivedStrategy).toBe('email_code');
    });

    test('catches thrown Clerk errors cleanly without crashing', async () => {
      const result = await prepareSignUpEmailVerificationIfNeeded({
        status: 'missing_requirements',
        unverifiedFields: ['email_address'],
        prepareEmailAddressVerification: async () => {
          throw { errors: [{ longMessage: 'Too many verification attempts.' }] };
        },
      });
      expect(result).toEqual({
        sent: false,
        error: { message: 'Too many verification attempts.' },
      });
    });
  });

  describe('Screen Integration Invariants (Web & Mobile)', () => {
    test('Verify screens gate Choose Username on shouldPromptUsernameForSignUp and resolve both post-verify and post-username actions', () => {
      for (const relPath of [
        'navigation/screens/Verify.screen.tsx',
        'navigation/screens/Verify.screen.web.tsx',
      ]) {
        const source = readApp(relPath);
        expect(source.includes('shouldPromptUsernameForSignUp(signUp)')).toBe(true);
        expect(source.includes('resolvePostEmailVerifyAction(signUp)')).toBe(true);
        expect(source.includes('resolvePostUsernameUpdateAction(signUp)')).toBe(true);
        expect(source.includes("postAction.type === 'verify-email'")).toBe(true);
        expect(source.includes("postAction.type === 'prompt-username'")).toBe(true);
        expect(source.includes('if (finalizeError)')).toBe(true);
        expect(source.includes('onSubmitEditing={handleSetUsername}')).toBe(true);
      }
    });

    test('Signup & Login screens prepare email verification if SSO signUp has unverified email and Signup handles immediate complete status', () => {
      for (const relPath of [
        'navigation/screens/Signup.screen.tsx',
        'navigation/screens/Signup.screen.web.tsx',
      ]) {
        const source = readApp(relPath);
        expect(source.includes("signUp.status === 'complete'")).toBe(true);
        expect(source.includes('isEmailVerificationPending(signUp)')).toBe(true);
        expect(source.includes('prepareSignUpEmailVerificationIfNeeded(ssoSignUp)')).toBe(true);
      }

      for (const relPath of [
        'navigation/screens/Login.screen.tsx',
        'navigation/screens/Login.screen.web.tsx',
      ]) {
        const source = readApp(relPath);
        expect(source.includes('prepareSignUpEmailVerificationIfNeeded(ssoSignUp)')).toBe(true);
      }
    });
  });
});
