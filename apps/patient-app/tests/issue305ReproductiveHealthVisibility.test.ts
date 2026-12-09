import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as path from 'node:path';
import React, { act } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';

// ── Unify React instance across patient-app and workspace root ────────────────
for (const reactPkg of [
  '../../../node_modules/react',
  '../../../packages/comms-sdk/node_modules/react',
]) {
  try {
    mock.module(require.resolve(reactPkg), () => ({ ...React, default: React }));
  } catch { /* not present */ }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-runtime`), () => ReactJsxRuntime);
  } catch { /* not present */ }
  try {
    mock.module(require.resolve(`${reactPkg}/jsx-dev-runtime`), () => ReactJsxDevRuntime);
  } catch { /* not present */ }
}
mock.module('react', () => ({ ...React, default: React }));
mock.module('react/jsx-runtime', () => ReactJsxRuntime);
mock.module('react/jsx-dev-runtime', () => ReactJsxDevRuntime);

const { createRoot } = await import('react-dom/client');
type Root = ReturnType<typeof createRoot>;

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

class FakeHTMLIFrameElement {}
class FakeHTMLElement {}

function createFakeDocument() {
  const createNode = (tagName: string) => {
    const node: any = {
      nodeType: 1,
      nodeName: tagName.toUpperCase(),
      tagName: tagName.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [] as any[],
      style: {},
      ownerDocument: null as any,
      parentNode: null as any,
      appendChild(child: any) {
        child.parentNode = node;
        node.childNodes.push(child);
        return child;
      },
      removeChild(child: any) {
        const idx = node.childNodes.indexOf(child);
        if (idx >= 0) node.childNodes.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      insertBefore(child: any, ref: any) {
        child.parentNode = node;
        const idx = ref ? node.childNodes.indexOf(ref) : -1;
        if (idx >= 0) node.childNodes.splice(idx, 0, child);
        else node.childNodes.push(child);
        return child;
      },
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
      removeAttribute() {},
    };
    return node;
  };

  const doc: any = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: null as any,
    activeElement: null,
    documentElement: null as any,
    body: null as any,
    createElement(tag: string) {
      const el = createNode(tag);
      el.ownerDocument = doc;
      return el;
    },
    createTextNode(text: string) {
      return {
        nodeType: 3,
        nodeName: '#text',
        nodeValue: text,
        ownerDocument: doc,
        parentNode: null,
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = doc.createElement('html');
  doc.body = doc.createElement('body');
  doc.defaultView = {
    document: doc,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    HTMLElement: FakeHTMLElement,
    Node: Object,
    addEventListener() {},
    removeEventListener() {},
  };
  return doc;
}

if (typeof (globalThis as any).HTMLIFrameElement === 'undefined') {
  (globalThis as any).HTMLIFrameElement = FakeHTMLIFrameElement;
}
if (typeof (globalThis as any).HTMLElement === 'undefined') {
  (globalThis as any).HTMLElement = FakeHTMLElement;
}
if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = createFakeDocument();
}
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = (globalThis as any).document.defaultView;
}

const APP_ROOT = path.resolve(import.meta.dir, '..');
const mockBoth = (specifiers: string[], factory: () => Record<string, unknown>) => {
  for (const spec of specifiers) {
    mock.module(spec, factory);
  }
};

// ── Event Emitter & Navigation State ──────────────────────────────────────────
type Listener = (...args: any[]) => void;
const deviceListeners = new Map<string, Set<Listener>>();
const mockDeviceEventEmitter = {
  addListener: (event: string, listener: Listener) => {
    if (!deviceListeners.has(event)) deviceListeners.set(event, new Set());
    deviceListeners.get(event)!.add(listener);
    return {
      remove: () => {
        deviceListeners.get(event)?.delete(listener);
      },
    };
  },
  emit: (event: string, ...args: any[]) => {
    for (const listener of deviceListeners.get(event) ?? []) {
      listener(...args);
    }
  },
};

const navListeners = new Map<string, Set<Listener>>();
const navigatedTo: Array<{ route: string; params?: any }> = [];
const mockNavigation = {
  navigate: (route: string, params?: any) => {
    navigatedTo.push({ route, params });
  },
  addListener: (event: string, listener: Listener) => {
    if (!navListeners.has(event)) navListeners.set(event, new Set());
    navListeners.get(event)!.add(listener);
    return () => {
      navListeners.get(event)?.delete(listener);
    };
  },
  emitFocus: () => {
    for (const listener of navListeners.get('focus') ?? []) {
      listener();
    }
  },
};

mock.module('react-native', () => ({
  Platform: { OS: 'ios', select: (obj: Record<string, unknown>) => obj?.ios ?? obj?.default },
  StyleSheet: {
    create: <T>(styles: T): T => styles,
    flatten: <T>(styles: T): T => styles,
    hairlineWidth: 1,
  },
  DeviceEventEmitter: mockDeviceEventEmitter,
  ScrollView: ({ children }: any) => React.createElement(React.Fragment, null, children),
  View: ({ children }: any) => React.createElement(React.Fragment, null, children),
  RefreshControl: () => null,
}));

mock.module('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
}));

mock.module('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => ({ isConnected: false, isInternetReachable: false }),
    addEventListener: () => () => {},
  },
  fetch: async () => ({ isConnected: false, isInternetReachable: false }),
}));

// ── Mock DB Tables & Controllable Patient Sex / Counts ────────────────────────
const makeTable = (name: string) => ({
  __table: name,
  id: `${name}.id`,
  patientId: `${name}.patientId`,
  deletedAt: `${name}.deletedAt`,
  sex: `${name}.sex`,
});

const schemaTables = {
  patients: makeTable('patients'),
  patientAddresses: makeTable('patient_addresses'),
  emergencyContacts: makeTable('emergency_contacts'),
  patientHealthcareProviders: makeTable('patient_healthcare_providers'),
  patientAllergies: makeTable('patient_allergies'),
  patientMedications: makeTable('patient_medications'),
  patientSurgicalHistory: makeTable('patient_surgical_history'),
  patientPastIllnesses: makeTable('patient_past_illnesses'),
  patientChronicConditions: makeTable('patient_chronic_conditions'),
  patientDisabilities: makeTable('patient_disabilities'),
  patientImmunizationsSelf: makeTable('patient_immunizations_self'),
  patientFamilyHistory: makeTable('patient_family_history'),
  patientTravelHistory: makeTable('patient_travel_history'),
  patientPregnancies: makeTable('patient_pregnancies'),
  vitalSigns: makeTable('vital_signs'),
  patientVitalTelemetry: makeTable('patient_vital_telemetry'),
  consultations: makeTable('consultations'),
  prescriptions: makeTable('prescriptions'),
  labResults: makeTable('lab_results'),
  inboxLabResults: makeTable('inbox_lab_results'),
  imagingResults: makeTable('imaging_results'),
  vaccinationsAdministered: makeTable('vaccinations_administered'),
  clinicalAssessments: makeTable('clinical_assessments'),
  patientPhysicalExamProfile: makeTable('patient_physical_exam_profile'),
  patientNcdQuestionnaire: makeTable('patient_ncd_questionnaire'),
};

mockBoth(
  ['@db/schema/index', path.resolve(APP_ROOT, 'db/schema/index.ts')],
  () => schemaTables,
);
mockBoth(
  ['@db/schema/patients', path.resolve(APP_ROOT, 'db/schema/patients.ts')],
  () => ({ patients: schemaTables.patients }),
);

mock.module('drizzle-orm', () => ({
  eq: (col: any, val: any) => ({ op: 'eq', col, val }),
  and: (...conds: any[]) => ({ op: 'and', conds }),
  isNull: (col: any) => ({ op: 'isNull', col }),
  count: () => 'COUNT(*)',
}));

let mockPatientSexRow: { sex: string | null } | null = null;
let mockPatientSexShouldThrow = false;
let mockPregnancyCount = 2;
let mockPatientId: string | null = 'patient-305';

const mockDb = {
  select: () => ({
    from: (table: any) => ({
      where: () => {
        if (table === schemaTables.patients) {
          return {
            limit: async () => {
              if (mockPatientSexShouldThrow) {
                throw new Error('Simulated SQLite read failure');
              }
              return mockPatientSexRow ? [mockPatientSexRow] : [];
            },
          };
        }
        const c = table === schemaTables.patientPregnancies ? mockPregnancyCount : 1;
        return Promise.resolve([{ c }]);
      },
    }),
  }),
};

mockBoth(
  ['@db/index', path.resolve(APP_ROOT, 'db/index.ts')],
  () => ({ db: mockDb, originalDb: mockDb }),
);

// ── Capture Rendered SettingsSection & SettingsRow Tree ───────────────────────
interface CapturedSection {
  title?: string;
  footer?: string;
  rows: Array<{ title: string; subtitle?: string; right?: any; onPress?: () => void }>;
}

const capturedSections: CapturedSection[] = [];
const sectionStack: CapturedSection[] = [];

mockBoth(
  ['@ui/SettingsItem', path.resolve(APP_ROOT, 'components/ui/SettingsItem.tsx')],
  () => ({
    SettingsSection: ({ title, footer, children }: any) => {
      const section: CapturedSection = { title, footer, rows: [] };
      capturedSections.push(section);
      sectionStack.push(section);
      const rendered = React.createElement(
        React.Fragment,
        null,
        children,
        React.createElement(() => {
          sectionStack.pop();
          return null;
        }),
      );
      return rendered;
    },
    SettingsRow: (props: any) => {
      const current = sectionStack[sectionStack.length - 1];
      if (current) {
        current.rows.push({
          title: props.title,
          subtitle: props.subtitle,
          right: props.right,
          onPress: props.onPress,
        });
      }
      return null;
    },
  }),
);

mockBoth(
  ['components/ProfileCard', path.resolve(APP_ROOT, 'components/ProfileCard.tsx')],
  () => ({ default: () => null }),
);

const mockTheme = {
  colors: {
    background: 'bg',
    primary: 'primary',
    purple: 'purple',
    success: 'success',
    warning: 'warning',
    emergency: 'emergency',
    info: 'info',
    urgent: 'urgent',
    textSecondary: 'textSecondary',
  },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, '2xl': 24, '4xl': 32 },
  sizes: { contentMaxWidth: 840 },
};

const mockGetToken = async () => 'token-305';
const mockStartReauth = () => {};
const mockShowOfflineAlert = () => {};
const mockInsets = { top: 0, bottom: 0 };
const mockBreakpoint = { isCompact: false };

mockBoth(
  ['contexts/ThemeContext', path.resolve(APP_ROOT, 'contexts/ThemeContext.tsx')],
  () => ({
    useAppTheme: () => mockTheme,
  }),
);

mockBoth(
  ['contexts/AuthContext', path.resolve(APP_ROOT, 'contexts/AuthContext.tsx')],
  () => ({
    useAuth: () => ({
      internalPatientId: mockPatientId,
      getToken: mockGetToken,
      isSessionExpired: false,
      startReauth: mockStartReauth,
    }),
  }),
);

mockBoth(
  ['contexts/OfflineAlertContext', path.resolve(APP_ROOT, 'contexts/OfflineAlertContext.tsx')],
  () => ({
    useOfflineAlert: () => ({ showOfflineAlert: mockShowOfflineAlert }),
  }),
);

mockBoth(
  ['hooks/useContentInsets', path.resolve(APP_ROOT, 'hooks/useContentInsets.ts')],
  () => ({
    useContentInsets: () => mockInsets,
  }),
);

mockBoth(
  ['hooks/useBreakpoint', path.resolve(APP_ROOT, 'hooks/useBreakpoint.ts')],
  () => ({
    useBreakpoint: () => mockBreakpoint,
  }),
);

mockBoth(
  ['services/api/syncService', path.resolve(APP_ROOT, 'services/api/syncService.ts')],
  () => ({
    syncFullProfile: async () => ({ success: false, synced: 0, failed: 0, skipped: true }),
  }),
);

mockBoth(
  ['@utils/dialog', path.resolve(APP_ROOT, 'utils/dialog.ts')],
  () => ({
    dialog: { alert: () => {} },
  }),
);

const {
  getReproductiveHealthVisibility,
  getReproductiveHealthFooter,
  UNSPECIFIED_SEX_REPRODUCTIVE_FOOTER,
} = await import('../utils/reproductiveHealthVisibility');
const { loadPatientSex } = await import('../services/profile/patientSex');
const { default: ProfileScreenNative } = await import('../navigation/screens/profile/Profile.screen');
const { default: ProfileScreenWeb } = await import('../navigation/screens/profile/Profile.screen.web');

function mountComponent(element: React.ReactElement) {
  const container = (globalThis as any).document.createElement('div');
  let root: Root | null = null;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return {
    rerender: (next: React.ReactElement) => {
      act(() => {
        root!.render(next);
      });
    },
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
    },
  };
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

function getLatestReproductiveSection(): CapturedSection | undefined {
  for (let i = capturedSections.length - 1; i >= 0; i--) {
    if (capturedSections[i].title === 'Reproductive Health') {
      return capturedSections[i];
    }
  }
  return undefined;
}

describe('Issue #305: Conditional Reproductive Health Sections Based on Patient Sex', () => {
  beforeEach(() => {
    capturedSections.length = 0;
    sectionStack.length = 0;
    navigatedTo.length = 0;
    deviceListeners.clear();
    navListeners.clear();
    mockPatientSexRow = null;
    mockPatientSexShouldThrow = false;
    mockPregnancyCount = 2;
    mockPatientId = 'patient-305';
  });

  afterEach(() => {
    deviceListeners.clear();
    navListeners.clear();
  });

  describe('Pure visibility rules (getReproductiveHealthVisibility & getReproductiveHealthFooter)', () => {
    test('Female values show Obstetric Profile only and hide Male Reproductive Health', () => {
      for (const value of ['Female', 'female', 'FEMALE', 'F', 'f', '  Female  ']) {
        expect(getReproductiveHealthVisibility(value)).toEqual({
          showObstetricProfile: true,
          showMaleReproductive: false,
          isSexUnspecified: false,
        });
        expect(getReproductiveHealthFooter(value, true)).toBeUndefined();
      }
    });

    test('Male values show Male Reproductive Health only and hide Obstetric Profile', () => {
      for (const value of ['Male', 'male', 'MALE', 'M', 'm', '  male  ']) {
        expect(getReproductiveHealthVisibility(value)).toEqual({
          showObstetricProfile: false,
          showMaleReproductive: true,
          isSexUnspecified: false,
        });
        expect(getReproductiveHealthFooter(value, true)).toBeUndefined();
      }
    });

    test('Unspecified sex (null, undefined, empty) falls back to showing both sections with guidance footer once loaded', () => {
      for (const value of [null, undefined, '', '   ']) {
        expect(getReproductiveHealthVisibility(value)).toEqual({
          showObstetricProfile: true,
          showMaleReproductive: true,
          isSexUnspecified: true,
        });
        expect(getReproductiveHealthFooter(value, false)).toBeUndefined();
        expect(getReproductiveHealthFooter(value, true)).toBe(UNSPECIFIED_SEX_REPRODUCTIVE_FOOTER);
      }
    });

    test('Other / Intersex / Unknown values fall back to showing both sections without unspecified-sex footer', () => {
      for (const value of ['Other', 'other', 'Intersex', 'Unknown', 'Non-Binary / Agender']) {
        expect(getReproductiveHealthVisibility(value)).toEqual({
          showObstetricProfile: true,
          showMaleReproductive: true,
          isSexUnspecified: false,
        });
        expect(getReproductiveHealthFooter(value, true)).toBeUndefined();
      }
    });
  });

  describe('SQLite reader (loadPatientSex)', () => {
    test('returns trimmed sex and loaded=true when present', async () => {
      mockPatientSexRow = { sex: '  Female  ' };
      expect(await loadPatientSex('patient-305')).toEqual({ sex: 'Female', loaded: true });
    });

    test('returns sex=null and loaded=true when patient row is missing or sex is blank', async () => {
      mockPatientSexRow = null;
      expect(await loadPatientSex('patient-305')).toEqual({ sex: null, loaded: true });

      mockPatientSexRow = { sex: '   ' };
      expect(await loadPatientSex('patient-305')).toEqual({ sex: null, loaded: true });
    });

    test('returns sex=null and loaded=false when patientId is empty or DB query fails', async () => {
      expect(await loadPatientSex('')).toEqual({ sex: null, loaded: false });

      mockPatientSexShouldThrow = true;
      const originalWarn = console.warn;
      console.warn = () => {};
      try {
        expect(await loadPatientSex('patient-305')).toEqual({ sex: null, loaded: false });
      } finally {
        console.warn = originalWarn;
      }
    });
  });

  for (const [label, ScreenComponent] of [
    ['Native Profile.screen.tsx', ProfileScreenNative],
    ['Web Profile.screen.web.tsx', ProfileScreenWeb],
  ] as const) {
    describe(`${label} conditional Reproductive Health rendering`, () => {
      test('Female patient only sees Obstetric Profile (and not Male Reproductive Health)', async () => {
        mockPatientSexRow = { sex: 'Female' };
        mockPregnancyCount = 3;

        const mounted = mountComponent(React.createElement(ScreenComponent));
        try {
          await act(async () => {
            await flushMicrotasks();
          });

          const section = getLatestReproductiveSection();
          expect(section).toBeDefined();
          expect(section!.rows.map((r) => r.title)).toEqual(['Obstetric Profile']);
          expect(section!.rows[0].right).toEqual({ type: 'value', label: '3 pregnancies' });
          expect(section!.footer).toBeUndefined();

          section!.rows[0].onPress?.();
          expect(navigatedTo).toEqual([
            { route: 'Main', params: { screen: 'ObstetricProfileScreen' } },
          ]);
        } finally {
          await mounted.unmount();
        }
      });

      test('Male patient only sees Male Reproductive Health (and not Obstetric Profile)', async () => {
        mockPatientSexRow = { sex: 'Male' };

        const mounted = mountComponent(React.createElement(ScreenComponent));
        try {
          await act(async () => {
            await flushMicrotasks();
          });

          const section = getLatestReproductiveSection();
          expect(section).toBeDefined();
          expect(section!.rows.map((r) => r.title)).toEqual(['Male Reproductive Health']);
          expect(section!.rows[0].right).toEqual({ type: 'chevron' });
          expect(section!.footer).toBeUndefined();

          section!.rows[0].onPress?.();
          expect(navigatedTo).toEqual([
            { route: 'Main', params: { screen: 'MaleReproductiveScreen' } },
          ]);
        } finally {
          await mounted.unmount();
        }
      });

      test('Patient with unspecified sex sees both sections and guidance footer as safe fallback', async () => {
        mockPatientSexRow = { sex: null };

        const mounted = mountComponent(React.createElement(ScreenComponent));
        try {
          await act(async () => {
            await flushMicrotasks();
          });

          const section = getLatestReproductiveSection();
          expect(section).toBeDefined();
          expect(section!.rows.map((r) => r.title)).toEqual([
            'Obstetric Profile',
            'Male Reproductive Health',
          ]);
          expect(section!.footer).toBe(UNSPECIFIED_SEX_REPRODUCTIVE_FOOTER);
        } finally {
          await mounted.unmount();
        }
      });

      test('Patient with sex=Other sees both sections without unspecified-sex footer', async () => {
        mockPatientSexRow = { sex: 'Other' };

        const mounted = mountComponent(React.createElement(ScreenComponent));
        try {
          await act(async () => {
            await flushMicrotasks();
          });

          const section = getLatestReproductiveSection();
          expect(section).toBeDefined();
          expect(section!.rows.map((r) => r.title)).toEqual([
            'Obstetric Profile',
            'Male Reproductive Health',
          ]);
          expect(section!.footer).toBeUndefined();
        } finally {
          await mounted.unmount();
        }
      });

      test('Updates Reproductive Health rows live when patient updates sex (profile-synced & focus)', async () => {
        mockPatientSexRow = { sex: null };

        const mounted = mountComponent(React.createElement(ScreenComponent));
        try {
          await act(async () => {
            await flushMicrotasks();
          });
          expect(getLatestReproductiveSection()!.rows.map((r) => r.title)).toEqual([
            'Obstetric Profile',
            'Male Reproductive Health',
          ]);

          // Simulate saving sex='Female' in PersonalDemographicsScreen -> profile-synced event
          mockPatientSexRow = { sex: 'Female' };
          await act(async () => {
            mockDeviceEventEmitter.emit('profile-synced');
            await flushMicrotasks();
          });
          expect(getLatestReproductiveSection()!.rows.map((r) => r.title)).toEqual([
            'Obstetric Profile',
          ]);

          // Simulate returning from PersonalDemographicsScreen after changing sex='Male' -> focus event
          mockPatientSexRow = { sex: 'Male' };
          await act(async () => {
            mockNavigation.emitFocus();
            await flushMicrotasks();
          });
          expect(getLatestReproductiveSection()!.rows.map((r) => r.title)).toEqual([
            'Male Reproductive Health',
          ]);
        } finally {
          await mounted.unmount();
        }
      });

      test('Safely falls back to showing both sections without error if patients query throws', async () => {
        mockPatientSexShouldThrow = true;
        const originalWarn = console.warn;
        console.warn = () => {};

        const mounted = mountComponent(React.createElement(ScreenComponent));
        try {
          await act(async () => {
            await flushMicrotasks();
          });

          const section = getLatestReproductiveSection();
          expect(section).toBeDefined();
          expect(section!.rows.map((r) => r.title)).toEqual([
            'Obstetric Profile',
            'Male Reproductive Health',
          ]);
          expect(section!.footer).toBeUndefined();
        } finally {
          console.warn = originalWarn;
          await mounted.unmount();
        }
      });
    });
  }
});
