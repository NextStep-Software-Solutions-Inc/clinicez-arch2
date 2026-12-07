import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeScreenLayoutMetrics,
  OVERLAY_HEADER_OFFSET,
  SCREEN_MAX_WIDTH,
} from '../hooks/useScreenLayout';

const APP_ROOT = path.resolve(import.meta.dir, '..');

function readAppFile(relPath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');
}

describe('screenLayoutUniformity', () => {
  test('computeScreenLayoutMetrics produces consistent gutters and tiers across compact, tablet, desktop, and wide viewports', () => {
    const viewports = [
      { width: 375, expectedPad: 16, compact: true, workstation: false, tablet: false, desktop: false, wide: false },
      { width: 768, expectedPad: 20, compact: false, workstation: true, tablet: true, desktop: false, wide: false },
      { width: 1024, expectedPad: 24, compact: false, workstation: true, tablet: false, desktop: true, wide: false },
      { width: 1440, expectedPad: 24, compact: false, workstation: true, tablet: false, desktop: true, wide: true },
    ];

    for (const isWeb of [false, true]) {
      for (const vp of viewports) {
        const metrics = computeScreenLayoutMetrics({
          width: vp.width,
          isWeb,
          insets: { top: 44, bottom: 34, left: 0, right: 0 },
        });

        expect(metrics.isCompact).toBe(vp.compact);
        expect(metrics.isWorkstation).toBe(vp.workstation);
        expect(metrics.isTablet).toBe(vp.tablet);
        expect(metrics.isDesktop).toBe(vp.desktop);
        expect(metrics.isWide).toBe(vp.wide);

        expect(metrics.horizontalPadding).toBe(vp.expectedPad);
        expect(metrics.pageTopPadding).toBe(vp.expectedPad);
        expect(metrics.overlayHeaderTopPadding).toBe(44 + OVERLAY_HEADER_OFFSET + 8);
        expect(metrics.pageBottomPadding).toBeGreaterThanOrEqual(40);
        expect(metrics.pageBottomPadding).toBe(34 + 24);
        expect(metrics.stickyFooterBarPadding).toEqual({
          paddingHorizontal: vp.expectedPad,
          paddingTop: 12,
          paddingBottom: 34,
        });

        for (const tierWidth of Object.values(SCREEN_MAX_WIDTH)) {
          expect(metrics.getPaddedColumnMaxWidth(tierWidth) - metrics.horizontalPadding * 2).toBe(tierWidth);
        }
      }
    }
  });

  test('computeScreenLayoutMetrics respects zero bottom inset and scales tab bottom padding for online/offline across native and web', () => {
    const nativeCompact = computeScreenLayoutMetrics({
      width: 375,
      isWeb: false,
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    expect(nativeCompact.pageBottomPadding).toBe(40);
    expect(nativeCompact.stickyFooterBarPadding.paddingBottom).toBe(12);
    expect(nativeCompact.getTabBottomPadding(80, { isOnline: true })).toBe(80 + 24);
    expect(nativeCompact.getTabBottomPadding(80, { isOnline: false })).toBe(80 + 56 + 16);

    const webCompact = computeScreenLayoutMetrics({
      width: 375,
      isWeb: true,
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    expect(webCompact.getTabBottomPadding(0, { isOnline: true })).toBe(56 + 24);
    expect(webCompact.getTabBottomPadding(0, { isOnline: false })).toBe(56 + 24 + 40);

    const webWorkstation = computeScreenLayoutMetrics({
      width: 1280,
      isWeb: true,
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    expect(webWorkstation.getTabBottomPadding(0, { isOnline: true })).toBe(40);
    expect(webWorkstation.getTabBottomPadding(0, { isOnline: false })).toBe(80);
  });

  test('shared layout chrome components consume useScreenLayout', () => {
    const sharedFiles = [
      'components/layout/Screen.tsx',
      'components/layout/DetailScreenScaffold.tsx',
      'components/layout/WebPageHeader.web.tsx',
      'components/ui/CollapsibleHeader.tsx',
      'components/home/HomeHeader.tsx',
      'components/home/TabHomeHeader.tsx',
      'components/profile/ProfileSaveBar.tsx',
      'components/booking/BookingSeamlessHeader.tsx',
      'components/booking/BookingStickyFooter.tsx',
    ];

    for (const file of sharedFiles) {
      const src = readAppFile(file);
      expect(src).toContain('useScreenLayout');
    }
  });

  test('root tab and key pushed screens consume useScreenLayout', () => {
    const screenFiles = [
      'navigation/screens/Home.screen.tsx',
      'navigation/screens/Home.screen.web.tsx',
      'navigation/screens/Appointments.screen.tsx',
      'navigation/screens/Appointments.screen.web.tsx',
      'navigation/screens/records/Records.screen.tsx',
      'navigation/screens/messages/MessagesInbox.screen.tsx',
      'navigation/screens/profile/Profile.screen.tsx',
      'navigation/screens/profile/Profile.screen.web.tsx',
      'navigation/screens/files/Files.screen.tsx',
      'navigation/screens/files/Files.screen.web.tsx',
      'navigation/screens/ClinicDetails.screen.tsx',
      'navigation/screens/ClinicDetails.screen.web.tsx',
      'navigation/screens/OrganizationDetails.screen.tsx',
      'navigation/screens/OrganizationDetails.screen.web.tsx',
      'navigation/screens/appointments/ProviderProfile.screen.tsx',
      'navigation/screens/BookingDraft.screen.tsx',
      'navigation/screens/BookingDraft.screen.web.tsx',
      'navigation/screens/Notification.screen.tsx',
      'navigation/screens/Notification.screen.web.tsx',
      'navigation/screens/ExploreClinics.screen.tsx',
      'navigation/screens/ExploreClinics.screen.web.tsx',
      'navigation/screens/ExploreOrgs.screen.tsx',
      'navigation/screens/ExploreOrgs.screen.web.tsx',
      'navigation/screens/settings/Settings.screen.tsx',
      'navigation/screens/settings/Settings.screen.web.tsx',
    ];

    for (const file of screenFiles) {
      const src = readAppFile(file);
      expect(src).toContain('useScreenLayout');
    }
  });

  test('all 12 profile bottom-sheet list screens and 9 profile form screens use useScreenLayout without shorthand padding overrides', () => {
    const bottomSheetScreens = [
      'navigation/screens/profile/Addresses.screen.tsx',
      'navigation/screens/profile/Allergies.screen.tsx',
      'navigation/screens/profile/ChronicConditions.screen.tsx',
      'navigation/screens/profile/Disabilities.screen.tsx',
      'navigation/screens/profile/EmergencyContacts.screen.tsx',
      'navigation/screens/profile/FamilyHistory.screen.tsx',
      'navigation/screens/profile/HealthcareProviders.screen.tsx',
      'navigation/screens/profile/ImmunizationsSelf.screen.tsx',
      'navigation/screens/profile/Medications.screen.tsx',
      'navigation/screens/profile/PastIllnesses.screen.tsx',
      'navigation/screens/profile/SurgicalHistory.screen.tsx',
      'navigation/screens/profile/TravelHistory.screen.tsx',
    ];

    const formScreens = [
      'navigation/screens/profile/PersonalDemographics.screen.tsx',
      'navigation/screens/profile/ContactInfo.screen.tsx',
      'navigation/screens/profile/DentalVision.screen.tsx',
      'navigation/screens/profile/GovernmentIds.screen.tsx',
      'navigation/screens/profile/MaleReproductive.screen.tsx',
      'navigation/screens/profile/MentalHealth.screen.tsx',
      'navigation/screens/profile/ObstetricProfile.screen.tsx',
      'navigation/screens/profile/Occupation.screen.tsx',
      'navigation/screens/profile/SocialHistory.screen.tsx',
    ];

    for (const file of [...bottomSheetScreens, ...formScreens]) {
      const src = readAppFile(file);
      expect(src).toContain('useScreenLayout');
      expect(src).not.toContain('{ padding: spacing.md }');
    }
  });
});
