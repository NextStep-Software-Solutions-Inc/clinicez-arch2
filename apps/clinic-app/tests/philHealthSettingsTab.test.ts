// token-guard:ignore-file
import { describe, expect, test, mock } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;
(globalThis as any).expo = {
  EventEmitter: class {
    addListener() { return { remove: () => {} }; }
    removeAllListeners() {}
    emit() {}
  },
};

mock.module('expo-document-picker', () => ({
  getDocumentAsync: () => Promise.resolve({ canceled: true, assets: null }),
}));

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

const { default: PhilHealthSettingsTab, validatePhilHealthOverrideForm } = await import('../components/settings/PhilHealthSettingsTab');
const {
  default: PhilHealthCatalogSection,
  PHILHEALTH_LIBRARY_LABELS,
  formatPhilHealthLibraryName,
} = await import('../components/settings/PhilHealthCatalogSection');
const { clinicService } = await import('../services/clinicService');

describe('PhilHealthSettingsTab — Milestone 2 Branch Inheritance & Credentials Gating', () => {
  test('1. Renders Accredited HCI and Active ONLY when isPhilHealthConfigured is true', () => {
    const markup = renderToStaticMarkup(
      React.createElement(PhilHealthSettingsTab, {
        accreditationNumber: 'P123456789',
        clinicName: 'St. Jude Health Hub',
        settings: {
          id: 's-1',
          tenantId: 't-1',
          clinicId: 'c-1',
          clinicName: 'St. Jude Health Hub',
          accreditationNumber: 'P123456789',
          operatingHours: '8:00 AM - 5:00 PM',
          defaultSlotDurationMinutes: 15,
          queuePrefix: 'Q',
          invoicePrefix: 'INV',
          defaultConsultationFee: 500,
          vatRate: 0.12,
          isPhilHealthConfigured: true,
          isPhilHealthOverridden: false,
        } as any,
      })
    );

    expect(markup).toContain('data-testid="philhealth-settings-tab"');
    expect(markup).toContain('data-testid="philhealth-accreditation-input"');
    expect(markup).toContain('data-value="P123456789"');
    expect(markup).toContain('Accredited HCI');
    expect(markup).toContain('Active');
    expect(markup).not.toContain('Credentials Pending');
    expect(markup).not.toContain('Accreditation Required');
    expect(markup).not.toContain('Physician Only');
    expect(markup).not.toContain('Nurse/Midwife Enabled');
  });

  test('2. Renders Credentials Pending when accreditationNumber is present but isPhilHealthConfigured is false', () => {
    const markup = renderToStaticMarkup(
      React.createElement(PhilHealthSettingsTab, {
        accreditationNumber: 'P123456789',
        clinicName: 'St. Jude Health Hub',
        settings: {
          id: 's-1',
          tenantId: 't-1',
          clinicId: 'c-1',
          clinicName: 'St. Jude Health Hub',
          accreditationNumber: 'P123456789',
          operatingHours: '8:00 AM - 5:00 PM',
          defaultSlotDurationMinutes: 15,
          queuePrefix: 'Q',
          invoicePrefix: 'INV',
          defaultConsultationFee: 500,
          vatRate: 0.12,
          isPhilHealthConfigured: false,
          isPhilHealthOverridden: false,
        } as any,
      })
    );

    expect(markup).toContain('Credentials Pending');
    expect(markup).not.toContain('Accredited HCI');
  });

  test('3. Renders Accreditation Required when accreditationNumber is empty and not configured', () => {
    const markup = renderToStaticMarkup(
      React.createElement(PhilHealthSettingsTab, {
        accreditationNumber: '',
        clinicName: 'St. Jude Health Hub',
        settings: {
          id: 's-1',
          tenantId: 't-1',
          clinicId: 'c-1',
          clinicName: 'St. Jude Health Hub',
          accreditationNumber: '',
          operatingHours: '8:00 AM - 5:00 PM',
          defaultSlotDurationMinutes: 15,
          queuePrefix: 'Q',
          invoicePrefix: 'INV',
          defaultConsultationFee: 500,
          vatRate: 0.12,
          isPhilHealthConfigured: false,
        } as any,
      })
    );

    expect(markup).toContain('Accreditation Required');
    expect(markup).toContain('Pending Accreditation');
  });

  test('4. Renders Inherited from Branch badge and branch baseline details when linked and not overridden', () => {
    const markup = renderToStaticMarkup(
      React.createElement(PhilHealthSettingsTab, {
        accreditationNumber: 'PH-BRANCH-001',
        clinicName: 'Branch Outpost',
        settings: {
          id: 's-1',
          tenantId: 't-1',
          clinicId: 'c-1',
          clinicName: 'Branch Outpost',
          accreditationNumber: 'PH-BRANCH-001',
          operatingHours: '8:00 AM - 5:00 PM',
          defaultSlotDurationMinutes: 15,
          queuePrefix: 'Q',
          invoicePrefix: 'INV',
          defaultConsultationFee: 500,
          vatRate: 0.12,
          isPhilHealthConfigured: true,
          isPhilHealthOverridden: false,
          branchId: 'branch-123',
          branchName: 'Metro Central HQ',
          branchPhilHealthAccreditationNumber: 'PH-BRANCH-001',
          branchPmccNumber: 'PMCC-999',
          branchSoftwareCertificateId: 'CERT-888',
          isBranchPhilHealthAccredited: true,
        } as any,
      })
    );

    expect(markup).toContain('Inherited from Branch');
    expect(markup).toContain('Metro Central HQ');
    expect(markup).toContain('Head Office / Branch Baseline');
    expect(markup).toContain('Using head office credentials automatically');
    expect(markup).not.toContain('Clinic Override');
    expect(markup).not.toContain('Revert to Branch Baseline');
  });

  test('5. Renders Clinic Override badge and Revert button when clinic has overridden credentials', () => {
    const markup = renderToStaticMarkup(
      React.createElement(PhilHealthSettingsTab, {
        accreditationNumber: 'CLINIC-OVERRIDE-ACC',
        clinicName: 'Branch Outpost',
        settings: {
          id: 's-1',
          tenantId: 't-1',
          clinicId: 'c-1',
          clinicName: 'Branch Outpost',
          accreditationNumber: 'CLINIC-OVERRIDE-ACC',
          operatingHours: '8:00 AM - 5:00 PM',
          defaultSlotDurationMinutes: 15,
          queuePrefix: 'Q',
          invoicePrefix: 'INV',
          defaultConsultationFee: 500,
          vatRate: 0.12,
          isPhilHealthConfigured: true,
          isPhilHealthOverridden: true,
          branchId: 'branch-123',
          branchName: 'Metro Central HQ',
          branchPhilHealthAccreditationNumber: 'PH-BRANCH-001',
          branchPmccNumber: 'PMCC-999',
          branchSoftwareCertificateId: 'CERT-888',
          isBranchPhilHealthAccredited: true,
        } as any,
      })
    );

    expect(markup).toContain('Clinic Override');
    expect(markup).toContain('Revert to Branch Baseline');
    expect(markup).toContain('Using clinic-specific credentials (overrides head office)');
    expect(markup).not.toContain('Inherited from Branch');
  });

  test('6. Displays Connection URL Required when neither clinic nor branch PhilHealthBaseUrl is set', () => {
    const markup = renderToStaticMarkup(
      React.createElement(PhilHealthSettingsTab, {
        accreditationNumber: 'P10038831',
        clinicName: 'Nextstep OPD',
        settings: {
          id: 's-6',
          tenantId: 't-6',
          clinicId: 'c-6',
          clinicName: 'Nextstep OPD',
          accreditationNumber: 'P10038831',
          philHealthBaseUrl: null,
          branchPhilHealthBaseUrl: null,
          isPhilHealthConfigured: true,
        } as any,
      })
    );

    expect(markup).toContain('PhilHealth Connection URL');
    expect(markup).toContain('Not configured');
    expect(markup).toContain('Connection URL Required');
  });

  test('7. Maps all 28 official PhilHealth lib_* library codes to human-readable clinical names', () => {
    expect(Object.keys(PHILHEALTH_LIBRARY_LABELS)).toHaveLength(28);
    expect(formatPhilHealthLibraryName('lib_abdomen')).toBe('Abdomen Exam Findings');
    expect(formatPhilHealthLibraryName('lib_chestxray_findings')).toBe('Chest X-Ray Findings');
    expect(formatPhilHealthLibraryName('lib_icd')).toBe('ICD-10 Diagnosis Codes');
    expect(formatPhilHealthLibraryName('lib_custom_future_codes')).toBe('Custom Future Codes');
  });

  test('8. Validates PhilHealth override modal fields inline including URL protocol checks', () => {
    const invalid = validatePhilHealthOverrideForm({
      accreditationNumber: '',
      facilityCode: '',
      certificateId: '',
      connectionUrl: 'ftp://invalid.example.com',
      hasBaselineUrl: false,
    });
    expect(invalid.isValid).toBe(false);
    expect(invalid.accreditationError).toBeTruthy();
    expect(invalid.facilityCodeError).toBeTruthy();
    expect(invalid.certificateIdError).toBeTruthy();
    expect(invalid.connectionUrlError).toContain('HTTP or HTTPS');

    const valid = validatePhilHealthOverrideForm({
      accreditationNumber: 'P123456789',
      facilityCode: '123456',
      certificateId: 'CERT-2026',
      connectionUrl: 'https://yakap.philhealth.gov.ph',
      hasBaselineUrl: false,
    });
    expect(valid.isValid).toBe(true);
  });

  test('9. PhilHealthCatalogSection renders philhealth-catalog-section anchor and PhilHealthSettingsTab exposes inline accreditation save', async () => {
    const prevAuth = (globalThis as any).__mockAuthContext;
    const origUpdateSettings = clinicService.updateSettings;
    const updateCalls: any[] = [];
    const updatedRecords: any[] = [];

    (globalThis as any).__mockAuthContext = {
      state: 'signedIn',
      user: { id: 'u1', role: 'Admin', permissions: ['*'] },
      permissions: ['*'],
      can: () => true,
    };

    clinicService.updateSettings = (async (payload: any) => {
      updateCalls.push(payload);
      return [{ id: 's-9', clinicId: 'c-9', tenantId: 't-9', clinicName: 'Clinic', ...payload } as any, null];
    }) as any;

    try {
      const catalogHtml = renderToStaticMarkup(React.createElement(PhilHealthCatalogSection));
      expect(catalogHtml).toContain('data-testid="philhealth-catalog-section"');
      expect(catalogHtml).toContain('PhilHealth Reference Catalog');

      // Exercise inline accreditation input -> Save Number -> clinicService.updateSettings({ accreditationNumber }) + onSettingsUpdated
      const stateSlots: any[] = [];
      let slotIdx = 0;
      const runRender = (props: any) => {
        slotIdx = 0;
        const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
        const prevH = internals?.H;
        if (internals) {
          internals.H = {
            useState: (init: any) => {
              const i = slotIdx++;
              if (stateSlots.length <= i) {
                stateSlots.push(typeof init === 'function' ? init() : init);
              }
              return [
                stateSlots[i],
                (next: any) => {
                  stateSlots[i] = typeof next === 'function' ? next(stateSlots[i]) : next;
                },
              ];
            },
            useEffect: () => {},
            useCallback: (fn: any) => fn,
            useMemo: (fn: any) => fn(),
            useRef: (init: any) => ({ current: init }),
          };
        }
        try {
          return PhilHealthSettingsTab(props);
        } finally {
          if (internals) internals.H = prevH;
        }
      };

      const findByTestId = (node: any, id: string): any => {
        if (!node || typeof node !== 'object') return null;
        if (Array.isArray(node)) {
          for (const child of node) {
            const hit = findByTestId(child, id);
            if (hit) return hit;
          }
          return null;
        }
        if (node.props?.testID === id) return node;
        return findByTestId(node.props?.children, id);
      };

      const props = {
        accreditationNumber: 'P100000001',
        clinicName: 'Clinic',
        settings: {
          id: 's-9',
          accreditationNumber: 'P100000001',
          isPhilHealthConfigured: false,
        } as any,
        onSettingsUpdated: (rec: any) => updatedRecords.push(rec),
      };

      const initialTree = runRender(props);
      const inputNode = findByTestId(initialTree, 'philhealth-accreditation-input');
      expect(inputNode).not.toBeNull();
      expect(findByTestId(initialTree, 'btn-save-philhealth-accreditation')).toBeNull();

      inputNode.props.onChangeText(' P999888777 ');
      const dirtyTree = runRender(props);
      const saveBtn = findByTestId(dirtyTree, 'btn-save-philhealth-accreditation');
      expect(saveBtn).not.toBeNull();

      await saveBtn.props.onPress();
      expect(updateCalls).toEqual([{ accreditationNumber: 'P999888777' }]);
      expect(updatedRecords).toHaveLength(1);
      expect(updatedRecords[0].accreditationNumber).toBe('P999888777');
    } finally {
      clinicService.updateSettings = origUpdateSettings;
      if (prevAuth !== undefined) {
        (globalThis as any).__mockAuthContext = prevAuth;
      } else {
        delete (globalThis as any).__mockAuthContext;
      }
    }
  });
});
