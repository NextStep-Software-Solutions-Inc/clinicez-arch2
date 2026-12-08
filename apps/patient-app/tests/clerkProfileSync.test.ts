import { describe, expect, test, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  isMeaningfulProfileFirstName,
  resolveProfileAvatar,
  resolveProfileDisplayName,
  resolveProfileEmail,
  syncPatientProfileToClerk,
} from '../services/profile/clerkProfileSync';

describe('Clerk <-> Patient Profile unidirectional precedence', () => {
  test('syncPatientProfileToClerk overwrites mismatched Clerk profile with saved patient details', async () => {
    const update = mock(async (_params: { firstName?: string; lastName?: string }) => ({}));
    const changed = await syncPatientProfileToClerk(
      { firstName: 'ClerkOld', lastName: 'ClerkSurname', update },
      { firstName: 'Maria', lastName: 'Clara' },
    );

    expect(changed).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ firstName: 'Maria', lastName: 'Clara' });
  });

  test('syncPatientProfileToClerk skips redundant updates when Clerk already matches', async () => {
    const update = mock(async () => ({}));
    const changed = await syncPatientProfileToClerk(
      { firstName: 'Maria', lastName: 'Clara', update },
      { firstName: ' Maria ', lastName: ' Clara ' },
    );

    expect(changed).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  test('syncPatientProfileToClerk ignores blank, placeholder Patient, or email names', async () => {
    const update = mock(async () => ({}));
    expect(isMeaningfulProfileFirstName('')).toBe(false);
    expect(isMeaningfulProfileFirstName('Patient')).toBe(false);
    expect(isMeaningfulProfileFirstName('patient@example.com')).toBe(false);
    expect(isMeaningfulProfileFirstName('Maria')).toBe(true);

    expect(
      await syncPatientProfileToClerk({ firstName: 'Real', lastName: 'User', update }, { firstName: '', lastName: 'X' }),
    ).toBe(false);
    expect(
      await syncPatientProfileToClerk(
        { firstName: 'Real', lastName: 'User', update },
        { firstName: 'Patient', lastName: '' },
      ),
    ).toBe(false);
    expect(
      await syncPatientProfileToClerk(
        { firstName: 'Real', lastName: 'User', update },
        { firstName: 'user@example.com', lastName: '' },
      ),
    ).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  test('saved patient profile values strictly beat Clerk values for name, email, and avatar', () => {
    expect(
      resolveProfileDisplayName(
        { firstName: 'Maria', lastName: 'Clara' },
        { fullName: 'Clerk Name', firstName: 'Clerk', lastName: 'Name' },
        'clerk@example.com',
      ),
    ).toBe('Maria Clara');

    expect(resolveProfileEmail('maria.saved@example.com', 'clerk@example.com')).toBe(
      'maria.saved@example.com',
    );
    expect(resolveProfileEmail('', 'clerk@example.com')).toBe('clerk@example.com');

    expect(
      resolveProfileAvatar(
        'https://cdn.clinicez.com/patient-avatar.png',
        'file:///local.jpg',
        'https://img.clerk.com/clerk-avatar.png',
      ),
    ).toBe('https://cdn.clinicez.com/patient-avatar.png');
  });

  test('PersonalDemographics, ProfileCard, and WebSidebar do not overwrite saved records with Clerk fields', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const demoSrc = fs.readFileSync(
      path.join(appRoot, 'navigation/screens/profile/PersonalDemographics.screen.tsx'),
      'utf8',
    );
    const cardSrc = fs.readFileSync(path.join(appRoot, 'components/ProfileCard.tsx'), 'utf8');
    const cardWebSrc = fs.readFileSync(path.join(appRoot, 'components/ProfileCard.web.tsx'), 'utf8');
    const sidebarSrc = fs.readFileSync(path.join(appRoot, 'components/layout/WebSidebar.web.tsx'), 'utf8');

    expect(demoSrc).not.toContain('row.firstName || user?.firstName');
    expect(demoSrc).not.toContain('serverData.firstName || user?.firstName');
    expect(demoSrc).toContain('syncPatientProfileToClerk');
    expect(cardSrc).toContain('resolveProfileAvatar(patientRecord?.avatarUrl');
    expect(cardWebSrc).toContain('resolveProfileAvatar(patientRecord?.avatarUrl');
    expect(sidebarSrc).toContain('resolveProfileAvatar(patientRecord?.avatarUrl');
  });
});
