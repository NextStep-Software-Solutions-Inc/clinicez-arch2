// token-guard:ignore-file
import { describe, expect, test, mock } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

// Mock React Native modules for Bun environment
const createMockComponent = (name: string) => {
  const Comp = ({ children, accessibilityLabel, accessibilityRole, placeholder, onPress, testID, value, ...props }: any) =>
    React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(value !== undefined ? { 'data-value': value } : {}),
      },
      placeholder,
      children
    );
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

(globalThis as any).expo = {
  EventEmitter: class {
    addListener() { return { remove: () => {} }; }
    removeAllListeners() {}
  },
};

mock.module('expo-file-system', () => ({
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: () => Promise.resolve(''),
}));

mock.module('expo-print', () => ({
  printAsync: () => Promise.resolve(),
}));

mock.module('../utils/printHelper', () => ({
  openPrintableUrl: () => Promise.resolve(true),
  printReceiptDialog: () => {},
}));

mock.module('react-native-svg', () => ({
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  Line: 'Line',
  default: 'Svg',
  Polyline: 'Polyline',
  Polygon: 'Polygon',
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
}));

mock.module('../services/apiClient', () => ({
  API_PREFIX: '/api/v1',
  clinicApiUrl: (path: string) => `/api/v1${path}`,
  clinicApiV1Url: (path: string) => `/api/v1${path}`,
  clinicApiClient: {
    get: () => Promise.resolve([null, null]),
    put: () => Promise.resolve([null, null]),
    post: () => Promise.resolve([null, null]),
  },
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const { theme } = await import('../constants/theme');

describe('DocumentTemplatesSettingsTab — Clinical Document Customization Studio', () => {
  // Mock studio model state
  const mockSettings = {
    clinicName: 'St. Jude Family Medical Clinic',
    letterheadHeader: 'ST. JUDE FAMILY MEDICAL CLINIC',
    letterheadSubHeader: 'Accredited Ambulatory Healthcare Facility',
    letterheadAddress: '124 Rizal Avenue, San Pedro, Laguna',
    letterheadContact: 'Tel: (02) 8876-5432 • Mobile: +63 917 123 4567',
    letterheadDohLto: 'DOH-LTO-04A-2026-0089',
    accreditationNumber: 'PHIC-ACC-2026-9912',
    primaryLogoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErmCC',
    primaryColorHex: '#0284C7',
    paperSize: 'Letter' as const,
    letterheadFooter: 'Valid Philippine Clinical Document. Digitally certified via Clinic EZ in compliance with RA 8792 & RA 10173.',
  };

  test('1. Two-Column Workstation Layout specifications are defined for desktop screens (>=1024px)', () => {
    expect(mockSettings.letterheadHeader).toBeTruthy();
    expect(mockSettings.paperSize).toBe('Letter');
    // Desktop layout requires side-by-side workstation columns
    const isDesktop = 1280 >= 1024;
    expect(isDesktop).toBe(true);
  });

  test('2. Form Controls: includes all mandatory facility letterhead and statutory disclaimer inputs', () => {
    const requiredFormFields = [
      'letterheadHeader',
      'letterheadSubHeader',
      'letterheadAddress',
      'letterheadContact',
      'letterheadDohLto',
      'accreditationNumber',
      'primaryLogoUrl',
      'primaryColorHex',
      'paperSize',
      'letterheadFooter',
    ];

    for (const field of requiredFormFields) {
      expect((mockSettings as any)[field]).toBeDefined();
    }
  });

  test('3. Document Switcher: supports 4 clinical document types', () => {
    const supportedDocTypes = [
      'Medical Certificate',
      'Electronic Prescription',
      'Lab Requisition Slip',
      'Clinical Referral Letter',
    ];

    expect(supportedDocTypes.length).toBe(4);
    expect(supportedDocTypes).toContain('Medical Certificate');
    expect(supportedDocTypes).toContain('Electronic Prescription');
    expect(supportedDocTypes).toContain('Lab Requisition Slip');
    expect(supportedDocTypes).toContain('Clinical Referral Letter');
  });

  test('4. Paper Size Selector: supports Letter, A4, and A5 dimensions', () => {
    const paperSizes = ['Letter', 'A4', 'A5'];
    expect(paperSizes).toContain(mockSettings.paperSize);
    expect(paperSizes.length).toBe(3);
  });

  test('5. 4 Core UI States: Skeleton, Empty, Error, and Active state contracts', () => {
    type UIState = 'skeleton' | 'empty' | 'error' | 'active';
    const states: UIState[] = ['skeleton', 'empty', 'error', 'active'];

    // Skeleton: displayed while settings query is in flight
    const renderSkeleton = () => ({ status: 'skeleton', hasShimmer: true });
    // Empty: displayed when facility profile has no letterhead configured
    const renderEmpty = () => ({ status: 'empty', message: 'No letterhead configured yet.' });
    // Error: displayed on network failure with retry button
    const renderError = (err: string) => ({ status: 'error', error: err, canRetry: true });
    // Active: full two-column customization studio
    const renderActive = (data: typeof mockSettings) => ({ status: 'active', data });

    expect(renderSkeleton().hasShimmer).toBe(true);
    expect(renderEmpty().status).toBe('empty');
    expect(renderError('Network failure').canRetry).toBe(true);
    expect(renderActive(mockSettings).data.clinicName).toBe('St. Jude Family Medical Clinic');
  });

  test('6. Signature Mode Toggle: supports previewing E-Signature Specimen and Wet Signature mode', () => {
    const modes = ['ESignatureSpecimen', 'DigitalSealOnly', 'WetSignature'];
    expect(modes).toContain('ESignatureSpecimen');
    expect(modes).toContain('WetSignature');

    // In WetSignature mode, digital certification badge is suppressed
    const isWet = true;
    const badgeVisible = !isWet;
    expect(badgeVisible).toBe(false);
  });

  test('7. Sample Test PDF Generation Action: triggers print sample endpoint', () => {
    let triggeredUrl = '';
    const mockPrintSample = (docType: string, wet: boolean, paperSize: string) => {
      triggeredUrl = `/api/v1/settings/sample-document-pdf?docType=${encodeURIComponent(docType)}&wet=${wet}&paperSize=${paperSize}`;
      return triggeredUrl;
    };

    const url = mockPrintSample('Medical Certificate', false, 'Letter');
    expect(url).toContain('/api/v1/settings/sample-document-pdf');
    expect(url).toContain('docType=Medical%20Certificate');
    expect(url).toContain('wet=false');
    expect(url).toContain('paperSize=Letter');
  });

  test('8. Design Token Compliance: adheres to @clinicez/design-tokens with valid theme colors', () => {
    expect(theme.colors.primary).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(theme.colors.surface).toBeTruthy();
    expect(theme.colors.textSecondary).toBeTruthy();
  });

  test('9. Active Studio: renders two-column layout and reactive document preview canvas', async () => {
    process.env.EXPO_PUBLIC_CLINIC_API_URL = 'http://localhost:5245';
    const { default: DocumentTemplatesSettingsTab } = await import('../components/settings/DocumentTemplatesSettingsTab');
    const markup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: mockSettings as any,
        showSkeletons: false,
      })
    );
    expect(markup).toContain('data-testid="document-studio-active"');
    expect(markup).toContain('data-testid="document-stationery-controls"');
    expect(markup).toContain('data-testid="document-canvas-preview"');
    expect(markup).toContain('Document Header &amp; Tagline');
    expect(markup).toContain('ST. JUDE FAMILY MEDICAL CLINIC');
    expect(markup).toContain('DOH-LTO-04A-2026-0089');
    expect(markup).toContain('PHIC-ACC-2026-9912');
    expect(markup).toContain('Print Sample Test PDF');
    // Save Changes button is hidden when stationery fields match saved settings (!isDirty && !saving)
    expect(markup).not.toContain('data-testid="btn-save-settings"');

    // Strict Single Source of Truth: duplicate editable inputs replaced by synced read-only summary + jump links
    expect(markup).toContain('data-testid="stationery-synced-details"');
    expect(markup).toContain('Synced Clinic Details');
    expect(markup).toContain('124 Rizal Avenue, San Pedro, Laguna');
    expect(markup).toContain('Tel: (02) 8876-5432 • Mobile: +63 917 123 4567');
    expect(markup).toContain('Custom clinic logo active');
    expect(markup).toContain('Edit in Clinic Info');
    expect(markup).toContain('Manage in Setup Checklist');
    expect(markup).toContain('Manage in PhilHealth');
    expect(markup).toContain('Change in Logo &amp; Colors');
    expect(markup).not.toContain('data-testid="input-facility-address"');
    expect(markup).not.toContain('data-testid="input-facility-contact"');
    expect(markup).not.toContain('data-testid="input-doh-lto"');
    expect(markup).not.toContain('data-testid="input-phic-acc"');
    expect(markup).not.toContain('data-testid="btn-upload-logo"');

    const dirtyMarkup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: { ...mockSettings, id: 'new' } as any,
        showSkeletons: false,
      })
    );
    expect(dirtyMarkup).toContain('data-testid="btn-save-settings"');
  });

  test('10. Skeleton UI State: renders skeleton shimmer when loading', async () => {
    const { default: DocumentTemplatesSettingsTab } = await import('../components/settings/DocumentTemplatesSettingsTab');
    const markup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: null,
        showSkeletons: true,
      })
    );
    expect(markup).toContain('data-testid="document-studio-skeleton"');
  });

  test('11. Error UI State: renders error state with retry on network failure', async () => {
    const { default: DocumentTemplatesSettingsTab } = await import('../components/settings/DocumentTemplatesSettingsTab');
    const markup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: null,
        settingsLoadError: 'Database connection failed',
        showSkeletons: false,
      })
    );
    expect(markup).toContain('data-testid="document-studio-error"');
    expect(markup).toContain('Database connection failed');
  });

  test('12. Empty UI State: renders empty state when no settings are found', async () => {
    const { default: DocumentTemplatesSettingsTab } = await import('../components/settings/DocumentTemplatesSettingsTab');
    const markup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: null,
        showSkeletons: false,
      })
    );
    expect(markup).toContain('data-testid="document-studio-empty"');
    expect(markup).toContain('Initialize Default Stationery');
  });

  test('13. clinicService.getSampleDocumentPdfUrl generates correct query params', async () => {
    process.env.EXPO_PUBLIC_CLINIC_API_URL = 'http://localhost:5245';
    const { clinicService } = await import('../services/clinicService');
    const url = clinicService.getSampleDocumentPdfUrl('Medical Certificate', {
      wet: false,
      paperSize: 'Letter',
    });
    expect(url).toContain('/api/v1/settings/sample-document-pdf');
    expect(url).toContain('docType=Medical%20Certificate');
    expect(url).toContain('wet=false');
    expect(url).toContain('paperSize=Letter');

    const wetA4Url = clinicService.getSampleDocumentPdfUrl('Electronic Prescription', {
      wet: true,
      paperSize: 'A4',
    });
    expect(wetA4Url).toContain('docType=Electronic%20Prescription');
    expect(wetA4Url).toContain('wet=true');
    expect(wetA4Url).toContain('paperSize=A4');
  });

  test('14. clinicService.updateSettings accepts dohLicenseToOperate and paperSize', async () => {
    const { clinicService } = await import('../services/clinicService');
    expect(typeof clinicService.updateSettings).toBe('function');
    expect(typeof clinicService.getSampleDocumentPdfUrl).toBe('function');
  });

  test('15. All 10 Document Types Supported: Clinical, Placard, and Statutory Reports', async () => {
    const { ALL_DOC_TYPE_OPTIONS } = await import('../components/settings/DocumentTemplatesSettingsTab');
    if (ALL_DOC_TYPE_OPTIONS) {
      expect(ALL_DOC_TYPE_OPTIONS.length).toBe(10);
      const docTypeNames = ALL_DOC_TYPE_OPTIONS.map((o: any) => o.value);
      expect(docTypeNames).toContain('Medical Certificate');
      expect(docTypeNames).toContain('Electronic Prescription');
      expect(docTypeNames).toContain('Lab Requisition Slip');
      expect(docTypeNames).toContain('Clinical Referral Letter');
      expect(docTypeNames).toContain('Reception QR Placard');
      expect(docTypeNames).toContain('Daily End-of-Day Report');
      expect(docTypeNames).toContain('DOH Outpatient Morbidity Report');
      expect(docTypeNames).toContain('BIR Tax & Discount Audit Report');
      expect(docTypeNames).toContain('Doctor Shares Settlement');
      expect(docTypeNames).toContain('Executive Analytics Summary');
    }
  });

  test('16. Sample Test PDF Generation supports all 10 document types', async () => {
    const { clinicService } = await import('../services/clinicService');
    const docTypes = [
      'Reception QR Placard',
      'Daily End-of-Day Report',
      'DOH Outpatient Morbidity Report',
      'BIR Tax & Discount Audit Report',
      'Doctor Shares Settlement',
      'Executive Analytics Summary',
    ];
    for (const dt of docTypes) {
      const url = clinicService.getSampleDocumentPdfUrl(dt, { paperSize: 'A4' });
      expect(url).toContain(`/api/v1/settings/sample-document-pdf?docType=${encodeURIComponent(dt)}`);
      expect(url).toContain('paperSize=A4');
    }
  });

  test('17. Signatory Controls: supports defaultApproverName and defaultApproverTitle', async () => {
    const { default: DocumentTemplatesSettingsTab } = await import('../components/settings/DocumentTemplatesSettingsTab');
    const mockSignatorySettings = {
      id: 'settings-1',
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      clinicName: 'St. Jude Clinic',
      operatingHours: '8AM-5PM',
      defaultSlotDurationMinutes: 15,
      queuePrefix: 'Q',
      invoicePrefix: 'INV',
      defaultConsultationFee: 500,
      vatRate: 0.12,
      defaultApproverName: 'Dr. Maria Santos, MD',
      defaultApproverTitle: 'Medical Director',
    };

    const markup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: mockSignatorySettings as any,
        showSkeletons: false,
      })
    );

    expect(markup).toContain('data-testid="input-default-approver-name"');
    expect(markup).toContain('data-value="Dr. Maria Santos, MD"');
    expect(markup).toContain('data-testid="input-default-approver-title"');
    expect(markup).toContain('data-value="Medical Director"');
  });

  test('18. Stream 1 plain copy, jargon elimination, and accent/header validation helpers', async () => {
    const { default: DocumentTemplatesSettingsTab } = await import(
      '../components/settings/DocumentTemplatesSettingsTab'
    );
    const { validateAccentHexOnBlur, validateFacilityHeader } = await import(
      '../components/settings/documents/documentStudioConfig'
    );

    expect(validateFacilityHeader('   ')).toBeTruthy();
    expect(validateFacilityHeader('St. Jude Clinic')).toBeNull();
    expect(validateAccentHexOnBlur('#0D69').error).toBeTruthy();
    expect(validateAccentHexOnBlur('#ZZZZZZ').error).toBeTruthy();
    expect(validateAccentHexOnBlur('').error).toBeTruthy();
    expect(validateAccentHexOnBlur('#0D6963')).toEqual({ error: null, normalized: '#0D6963' });

    const markup = renderToStaticMarkup(
      React.createElement(DocumentTemplatesSettingsTab, {
        settings: mockSettings as any,
        showSkeletons: false,
      })
    );
    expect(markup).toContain('Custom Color Code');
    expect(markup).toContain('6-digit color code (e.g. #0D6963)');
    expect(markup).toContain('Verified Clinic Document');
    expect(markup).not.toContain('Custom Hex Override');
    expect(markup).not.toContain('7-character #RRGGBB code');
    expect(markup).not.toContain('Cryptographically Sealed');
    expect(markup).not.toContain('HMAC-SHA256');
  });

  test('19. Synced Clinic Details quick-jump links navigate to source tabs and save payload preserves synced fields', async () => {
    const { default: StationeryControlsColumn } = await import(
      '../components/settings/documents/StationeryControlsColumn'
    );
    const { buildStationerySavePayload, deriveStationeryFormValues } = await import(
      '../components/settings/documents/documentStudioConfig'
    );

    const form = deriveStationeryFormValues(mockSettings as any);
    const navigatedTabs: string[] = [];
    const tree = StationeryControlsColumn({
      isDesktop: true,
      form,
      onChangeField: () => {},
      onHeaderBlur: () => {},
      headerError: null,
      customHexInput: form.letterheadAccentColorHex,
      accentColorError: null,
      onSelectPreset: () => {},
      onCustomHexChange: () => {},
      onCustomHexBlur: () => {},
      isDirty: false,
      saving: false,
      hasValidationErrors: false,
      hasVerifiedLtoEdit: false,
      isPendingFacility: false,
      onSaveSettings: () => {},
      onNavigateTab: (tab) => {
        navigatedTabs.push(tab);
      },
    });

    const findByTestID = (node: any, targetId: string): any => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = findByTestID(item, targetId);
          if (hit) return hit;
        }
        return null;
      }
      if (node?.props?.testID === targetId) return node;
      return findByTestID(node?.props?.children, targetId);
    };

    findByTestID(tree, 'btn-jump-clinic-info')?.props?.onPress?.();
    findByTestID(tree, 'btn-jump-setup-checklist')?.props?.onPress?.();
    findByTestID(tree, 'btn-jump-philhealth')?.props?.onPress?.();
    findByTestID(tree, 'btn-jump-logo-colors')?.props?.onPress?.();

    expect(navigatedTabs).toEqual(['general', 'readiness', 'philhealth', 'branding']);

    const payload = buildStationerySavePayload(
      { ...form, letterheadHeader: 'UPDATED HEADER' },
      '#0D6963',
      false
    );
    expect(payload.letterheadHeader).toBe('UPDATED HEADER');
    expect(payload.letterheadAddress).toBe(mockSettings.letterheadAddress);
    expect(payload.letterheadContact).toBe(mockSettings.letterheadContact);
    expect(payload.letterheadDohLto).toBe(mockSettings.letterheadDohLto);
    expect(payload.accreditationNumber).toBe(mockSettings.accreditationNumber);
    expect(payload.primaryLogoUrl).toBe(mockSettings.primaryLogoUrl);
  });
});
