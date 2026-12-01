// token-guard:ignore-file
import { describe, expect, test, mock } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

// Mock React Native modules for Bun environment
const createMockComponent = (name: string) => {
  const Comp = ({ children, accessibilityLabel, accessibilityRole, placeholder, onPress, testID, style }: any) => {
    const resolvedStyle = typeof style === 'function' ? style({ pressed: false, hovered: false }) : style;
    return React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(resolvedStyle ? { 'data-style': JSON.stringify(resolvedStyle) } : {}),
      },
      placeholder,
      children
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
  View: createMockComponent('View'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  TextInput: createMockComponent('TextInput'),
  Text: createMockComponent('Text'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: createMockComponent('Modal'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  Switch: createMockComponent('Switch'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  TouchableHighlight: createMockComponent('TouchableHighlight'),
  Image: createMockComponent('Image'),
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  NativeEventEmitter: class {
    addListener() { return { remove: () => {} }; }
    removeAllListeners() {}
  },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) { this.val = val; }
      interpolate() { return this; }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Alert: { alert: () => {} },
}));

mock.module('expo-document-picker', () => ({
  getDocumentAsync: () => Promise.resolve({ canceled: true, assets: null }),
}));

mock.module('react-native-svg', () => ({
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  Line: 'Line',
  default: 'Svg',
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  Polyline: 'Polyline',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const { default: FacilityReadinessTab } = await import('../components/settings/FacilityReadinessTab');
const { syncActiveTheme, subscribeActiveTheme, theme } = await import('../constants/theme');
const { DEFAULT_CLINIC_BRAND_COLOR } = await import('../constants/color');

const mockActiveLicense = {
  status: 'Active' as const,
  isTampered: false,
  expiresAtUtc: '2099-12-31T23:59:59Z',
  limits: { maxStaff: 10 },
  featureFlags: {},
  signatureValid: true,
};

const mockStaff = [
  {
    id: 's1',
    name: 'Dr. Jane Smith',
    role: 'Doctor',
    isActive: true,
    prcLicenseNumber: 'PRC-123456',
    email: 'jane@example.com',
  },
  {
    id: 's2',
    name: 'John Frontdesk',
    role: 'Receptionist',
    isActive: true,
    email: 'john@example.com',
  },
];

const mockServices = [
  {
    id: 'srv-1',
    name: 'General Consultation',
    code: 'CONS-01',
    price: 500,
    isActive: true,
  },
];

const mockRoles = [
  { id: 'r1', name: 'Doctor' },
  { id: 'r2', name: 'Receptionist' },
];

describe('FacilityReadinessTab — Milestone 2 Directory Readiness & Governance', () => {
  test('1. Blocks readiness when Operating Hours are not configured', () => {
    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: '',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markup).toContain('Operating Hours');
    expect(markup).toContain('Weekly operating hours and clinic schedule must be configured before admitting patients and publishing.');
    expect(markup).toContain('Set Operating Hours');
    // Overall facility readiness must indicate Setup Needed
    expect(markup).toContain('Facility Setup Required');
    expect(markup).toContain('6/7 Required');
  });

  test('2. Satisfies readiness when Operating Hours and DOH LTO are configured', () => {
    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markup).toContain('Operating Hours');
    expect(markup).toContain('Mon-Sat 8:00 AM - 5:00 PM');
    expect(markup).toContain('Edit Hours');
    expect(markup).toContain('Facility Ready');
    expect(markup).toContain('Ready to Open');
  });

  test('3. Renders Workspace Eligibility Pending warning banner when isWorkspaceEligible is false', () => {
    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: false,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markup).toContain('Workspace Eligibility Pending');
    expect(markup).toContain('Your organization workspace administrator has not yet enabled public patient directory discovery for this facility branch');
    expect(markup).toContain('To resolve: Contact your workspace administrator to enable &quot;Patient App Discovery&quot; in Portal Branches → Facility Settings.');
  });

  test('4. Does not render Workspace Eligibility Pending warning banner when isWorkspaceEligible is true', () => {
    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markup).not.toContain('Workspace Eligibility Pending');
  });

  test('5. Renders Online Presence & Patient Directory verification states (Unverified, PendingReview, Rejected, Verified)', () => {
    // State A: Verified, Published, and Accepting Bookings
    const markupA = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        ltoEvidenceObjectKey: 'tenants/t/clinics/c/lto.pdf',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Verified',
        isDirectoryPublished: true,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupA).toContain('Online Presence &amp; Patient Directory');
    expect(markupA).toContain('Verified');
    expect(markupA).toContain('Publish to Directory');
    expect(markupA).toContain('Published');
    expect(markupA).toContain('Pause Online Appointment Booking');
    expect(markupA).toContain('Booking Active');

    // State B: Verified and Published but Capacity Paused
    const markupB = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Verified',
        isDirectoryPublished: true,
        isOnlineBookingPaused: true,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupB).toContain('Published');
    expect(markupB).toContain('Booking Paused');
    expect(markupB).toContain('Online appointment booking is currently paused');

    // State C: Verified but Unlisted
    const markupC = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Verified',
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupC).toContain('Unlisted');

    // State D: Unverified -> Submit for Verification
    const markupD = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Unverified',
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupD).toContain('Not Listed');
    expect(markupD).toContain('Submit for Verification');

    // State E: PendingReview -> Pending Review badge + Withdraw Submission
    const markupE = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'PendingReview',
        isDirectoryPublished: true,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupE).toContain('Pending Review');
    expect(markupE).toContain('Withdraw Submission');
    expect(markupE).not.toContain('Publish to Directory');

    // State F: Rejected -> Action Required + rejection reason + Submit for Verification
    const markupF = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Rejected',
        verificationRejectionReason: 'DOH LTO scan is expired.',
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupF).toContain('Action Required');
    expect(markupF).toContain('DOH LTO scan is expired.');
    expect(markupF).toContain('Submit for Verification');
  });

  test('9. Enforces DOH LTO number or LTO proof document in readiness checklist', () => {
    const markupMissing = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        letterheadDohLto: '',
        ltoEvidenceObjectKey: null,
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Unverified',
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupMissing).toContain('DOH License to Operate (LTO)');
    expect(markupMissing).toContain('6/7 Required');
    expect(markupMissing).toContain('Upload LTO Proof');

    const markupWithProofOnly = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        letterheadDohLto: '',
        ltoEvidenceObjectKey: 'tenants/t/clinics/c/verification/lto/doc.pdf',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        platformVerificationStatus: 'Unverified',
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupWithProofOnly).toContain('Ready to Open');
    expect(markupWithProofOnly).toContain('LTO Proof Uploaded');
    expect(markupWithProofOnly).toContain('Replace LTO Proof');
  });

  test('6. Disables directory publishing switch when workspace is not eligible or readiness incomplete', () => {
    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        operatingHours: '', // incomplete
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: false, // ineligible
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markup).toContain('Publishing locked: Requires workspace administrator approval in Portal.');
  });

  test('7. Renders skeleton loading state when showSkeletons is true', () => {
    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: null,
        clinicName: '',
        letterheadAddress: '',
        letterheadContact: '',
        accreditationNumber: '',
        operatingHours: '',
        staff: [],
        services: [],
        roles: [],
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        showSkeletons: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    // Should render skeletons and not the main check list cards
    expect(markup).not.toContain('Operating Hours');
  });

  test('8. Displays pending credentials message when accreditation is present but not configured', () => {
    const markupPending = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        isPhilHealthConfigured: false,
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupPending).toContain('Accreditation number PHIC-1234 entered, but PhilHealth credentials are still pending configuration.');

    const markupConfigured = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        isPhilHealthConfigured: true,
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isDirectoryPublished: false,
        isOnlineBookingPaused: false,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      })
    );

    expect(markupConfigured).toContain('Accreditation number PHIC-1234 configured for YAKAP primary care benefits.');
  });

  test('9. Ready hero card reacts dynamically to Clinic Brand Color and Personal Accent Color overrides with brandSubtle shadow', () => {
    let notifiedCount = 0;
    const unsubscribe = subscribeActiveTheme(() => {
      notifiedCount += 1;
    });

    try {
      const violetResolved = syncActiveTheme({
        brandColorHex: '#7C3AED',
        userBrandColorHex: null,
        scheme: 'light',
      });
      expect(notifiedCount).toBeGreaterThanOrEqual(1);

      const markupViolet = renderToStaticMarkup(
        React.createElement(FacilityReadinessTab, {
          license: mockActiveLicense as any,
          clinicName: 'St. Jude Health Hub',
          letterheadAddress: '123 Rizal Ave, Manila',
          letterheadContact: '0917-000-0000',
          accreditationNumber: 'PHIC-1234',
          letterheadDohLto: 'DOH-LTO-04A-2026-0089',
          operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
          staff: mockStaff as any,
          services: mockServices as any,
          roles: mockRoles as any,
          isDirectoryPublished: false,
          isOnlineBookingPaused: false,
          isWorkspaceEligible: true,
          onNavigateTab: () => {},
          onOpenAddStaff: () => {},
          onOpenAddService: () => {},
          onOpenLicenseModal: () => {},
        })
      );

      expect(markupViolet).toContain('Facility Ready for Operations');
      expect(markupViolet).toContain('Ready to Open');
      expect(markupViolet).toContain('data-testid="readiness-checklist-card"');
      expect(markupViolet).toContain('data-testid="readiness-directory-publishing"');

      const heroSliceViolet = markupViolet.split('data-testid="readiness-checklist-card"')[0].replace(/&quot;/g, '"');
      // Hero card reflects Violet brand tokens + brandSubtle translucent rgba shadow (never hardcoded successBg)
      expect(heroSliceViolet).toContain(
        `"backgroundColor":"${violetResolved.primarySubtle}","borderColor":"${violetResolved.primaryBorder}"`
      );
      expect(heroSliceViolet).toContain(`"shadowColor":"${violetResolved.primaryShadowSubtle}"`);
      expect(heroSliceViolet).toContain(violetResolved.primaryDark);
      expect(heroSliceViolet).toContain(violetResolved.primary);
      expect(heroSliceViolet).not.toContain(violetResolved.successBg);

      // Personal user accent override (#E11D48 Rose) updates hero card dynamically without remounting module
      const roseResolved = syncActiveTheme({ userBrandColorHex: '#E11D48' });
      const markupRose = renderToStaticMarkup(
        React.createElement(FacilityReadinessTab, {
          license: mockActiveLicense as any,
          clinicName: 'St. Jude Health Hub',
          letterheadAddress: '123 Rizal Ave, Manila',
          letterheadContact: '0917-000-0000',
          accreditationNumber: 'PHIC-1234',
          letterheadDohLto: 'DOH-LTO-04A-2026-0089',
          operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
          staff: mockStaff as any,
          services: mockServices as any,
          roles: mockRoles as any,
          isDirectoryPublished: false,
          isOnlineBookingPaused: false,
          isWorkspaceEligible: true,
          onNavigateTab: () => {},
          onOpenAddStaff: () => {},
          onOpenAddService: () => {},
          onOpenLicenseModal: () => {},
        })
      );

      const heroSliceRose = markupRose.split('data-testid="readiness-checklist-card"')[0].replace(/&quot;/g, '"');
      expect(heroSliceRose).toContain(roseResolved.primarySubtle);
      expect(heroSliceRose).toContain(`"shadowColor":"${roseResolved.primaryShadowSubtle}"`);
      expect(heroSliceRose).toContain(roseResolved.primary);
    } finally {
      unsubscribe();
      syncActiveTheme({
        brandColorHex: DEFAULT_CLINIC_BRAND_COLOR,
        userBrandColorHex: null,
        scheme: 'light',
      });
    }
  });

  test('10. Not-Ready hero card uses neutral surfaceSubtle tint + amber warningBorder/warning badge without clashing with Rose brand color', () => {
    try {
      const roseResolved = syncActiveTheme({
        brandColorHex: '#E11D48',
        userBrandColorHex: null,
        scheme: 'light',
      });

      const markupIncomplete = renderToStaticMarkup(
        React.createElement(FacilityReadinessTab, {
          license: mockActiveLicense as any,
          clinicName: 'St. Jude Health Hub',
          letterheadAddress: '123 Rizal Ave, Manila',
          letterheadContact: '0917-000-0000',
          accreditationNumber: 'PHIC-1234',
          letterheadDohLto: 'DOH-LTO-04A-2026-0089',
          operatingHours: '', // Mandatory item missing -> 6/7 Required
          staff: mockStaff as any,
          services: mockServices as any,
          roles: mockRoles as any,
          isDirectoryPublished: false,
          isOnlineBookingPaused: false,
          isWorkspaceEligible: true,
          onNavigateTab: () => {},
          onOpenAddStaff: () => {},
          onOpenAddService: () => {},
          onOpenLicenseModal: () => {},
        })
      );

      expect(markupIncomplete).toContain('Facility Setup Required');
      expect(markupIncomplete).toContain('6/7 Required');

      const heroSliceIncomplete = markupIncomplete.split('data-testid="readiness-checklist-card"')[0].replace(/&quot;/g, '"');
      // Neutral tint + amber warning border + sm shadow on hero card (no clash with Rose primarySubtle/emergencyBg)
      expect(heroSliceIncomplete).toContain(
        `"backgroundColor":"${theme.colors.surfaceSubtle}","borderColor":"${theme.colors.warningBorder}"`
      );
      expect(heroSliceIncomplete).toContain(`"shadowColor":"${roseResolved.shadowSmColor}"`);
      expect(heroSliceIncomplete).toContain(theme.colors.warningBg);
      expect(heroSliceIncomplete).toContain(theme.colors.warningText);
      expect(heroSliceIncomplete).not.toContain(roseResolved.primarySubtle);
      expect(heroSliceIncomplete).not.toContain(roseResolved.emergencyBg);
      // Progress bar fill still follows active brand primary
      expect(heroSliceIncomplete).toContain(`"backgroundColor":"${roseResolved.primary}"`);
    } finally {
      syncActiveTheme({
        brandColorHex: DEFAULT_CLINIC_BRAND_COLOR,
        userBrandColorHex: null,
        scheme: 'light',
      });
    }
  });

  test('11. Aligns DOH LTO Number, Expiry Date, and Save/Resubmit button vertically (Issue #277)', () => {
    const extractFlatStyle = (markup: string, testId: string): Record<string, any> => {
      const escaped = testId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`data-testid="${escaped}"[^>]*data-style="([^"]+)"`);
      const match = regex.exec(markup);
      expect(match).not.toBeNull();
      const parsed = JSON.parse(match![1].replace(/&quot;/g, '"'));
      if (Array.isArray(parsed)) {
        return Object.assign({}, ...parsed.flat(Infinity).filter(Boolean));
      }
      return parsed;
    };

    const expectedLabelOffset = theme.typography.captionBold.lineHeight + 2 + theme.spacing.xs;

    const states = [
      {
        platformVerificationStatus: 'Unverified' as const,
        expectedLabel: 'Save LTO',
      },
      {
        platformVerificationStatus: 'PendingReview' as const,
        expectedLabel: 'Save &amp; Update Submission',
      },
      {
        platformVerificationStatus: 'Verified' as const,
        stagedLtoObjectKey: 'tenants/t/clinics/c/verification/lto/staged.pdf',
        expectedLabel: 'Save LTO &amp; Resubmit for Verification',
      },
    ];

    for (const state of states) {
      const markup = renderToStaticMarkup(
        React.createElement(FacilityReadinessTab, {
          license: mockActiveLicense as any,
          clinicName: 'St. Jude Health Hub',
          letterheadAddress: '123 Rizal Ave, Manila',
          letterheadContact: '0917-000-0000',
          accreditationNumber: 'PHIC-1234',
          letterheadDohLto: 'DOH-LTO-04A-2026-0089',
          ltoEvidenceObjectKey: 'tenants/t/clinics/c/verification/lto/original.pdf',
          operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
          staff: mockStaff as any,
          services: mockServices as any,
          roles: mockRoles as any,
          platformVerificationStatus: state.platformVerificationStatus,
          stagedLtoObjectKey: state.stagedLtoObjectKey ?? null,
          isWorkspaceEligible: true,
          onSaveDohLto: async () => true,
          onNavigateTab: () => {},
          onOpenAddStaff: () => {},
          onOpenAddService: () => {},
          onOpenLicenseModal: () => {},
        })
      );

      expect(markup).toContain(state.expectedLabel);

      const rowStyle = extractFlatStyle(markup, 'readiness-lto-input-row');
      expect(rowStyle.alignItems).toBe('flex-start');

      const btnWrapStyle = extractFlatStyle(markup, 'readiness-lto-save-btn-wrap');
      expect(btnWrapStyle.paddingTop).toBe(expectedLabelOffset);
      expect(btnWrapStyle.paddingBottom).toBeUndefined();

      const btnStyle = extractFlatStyle(markup, 'btn-save-doh-lto');
      expect(btnStyle.minHeight).toBe(theme.sizes.controlMd);
    }
  });

  test('12. Uses plain clinical copy and surfaces expired DOH LTO warning banner + inline LTO format validation', async () => {
    const { validateDohLtoNumber, isLtoExpiryPast } = await import(
      '../components/settings/FacilityReadinessTab'
    );

    expect(validateDohLtoNumber('')).toBeNull();
    expect(validateDohLtoNumber('DOH-LTO-04A-2026-0089')).toBeNull();
    expect(validateDohLtoNumber('AB')).toContain('at least 4 characters');
    expect(validateDohLtoNumber('DOH-ONLY-LETTERS')).toContain('at least one digit');
    expect(validateDohLtoNumber('DOH$INVALID!')).toContain('only include letters');

    expect(isLtoExpiryPast('2020-01-15')).toBe(true);
    expect(isLtoExpiryPast('2099-12-31')).toBe(false);

    const markup = renderToStaticMarkup(
      React.createElement(FacilityReadinessTab, {
        license: mockActiveLicense as any,
        clinicName: 'St. Jude Health Hub',
        letterheadAddress: '123 Rizal Ave, Manila',
        letterheadContact: '0917-000-0000',
        accreditationNumber: 'PHIC-1234',
        letterheadDohLto: 'DOH-LTO-04A-2026-0089',
        dohLtoExpiryDate: '2020-01-15',
        operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
        staff: mockStaff as any,
        services: mockServices as any,
        roles: mockRoles as any,
        isWorkspaceEligible: true,
        onNavigateTab: () => {},
        onOpenAddStaff: () => {},
        onOpenAddService: () => {},
        onOpenLicenseModal: () => {},
      }),
    );

    expect(markup).toContain('Clinic license is active');
    expect(markup).toContain('Facility Opening Checklist');
    expect(markup).toContain('Verification &amp; Directory Status');
    expect(markup).not.toContain('Cryptographic license is active');
    expect(markup).not.toContain('Pre-Flight Checklist');
    expect(markup).toContain('data-testid="readiness-lto-expired-warning"');
    expect(markup).toContain('DOH LTO expiry date has passed.');
  });
});
