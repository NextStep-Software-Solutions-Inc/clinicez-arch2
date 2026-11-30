import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as path from 'node:path';
import React, { act } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { drizzle } from 'drizzle-orm/sql-js';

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
      return { nodeType: 3, nodeName: '#text', nodeValue: text, ownerDocument: doc, parentNode: null };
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

type Listener = (...args: any[]) => void;
const deviceListeners = new Map<string, Set<Listener>>();
const mockDeviceEventEmitter = {
  addListener(event: string, listener: Listener) {
    if (!deviceListeners.has(event)) deviceListeners.set(event, new Set());
    deviceListeners.get(event)!.add(listener);
    return { remove() { deviceListeners.get(event)?.delete(listener); } };
  },
  emit(event: string, ...args: any[]) {
    for (const listener of Array.from(deviceListeners.get(event) ?? [])) {
      listener(...args);
    }
  },
};

const navListeners = new Map<string, Set<Listener>>();
const mockNavigation = {
  goBack: mock(() => {}),
  addListener(event: string, listener: Listener) {
    if (!navListeners.has(event)) navListeners.set(event, new Set());
    navListeners.get(event)!.add(listener);
    return () => { navListeners.get(event)?.delete(listener); };
  },
  emit(event: string, ...args: any[]) {
    for (const listener of Array.from(navListeners.get(event) ?? [])) {
      listener(...args);
    }
  },
};

const APP_ROOT = path.resolve(import.meta.dir, '..');
const TEST_PATIENT_ID = '11111111-1111-4111-8111-111111111111';

const capturedFields = new Map<string, any>();
const capturedToggles = new Map<string, any>();
const capturedSaveBars = new Map<string, any>();
const capturedModals = new Map<string, any>();
const capturedDialogs: Array<{ title: string; message?: string }> = [];

let nextSyncResult: any = { success: true, synced: 1, failed: 0, skipped: false };
let activeSqlJsDrizzle: any = null;

const dbProxy = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!activeSqlJsDrizzle) throw new Error('activeSqlJsDrizzle not initialized');
      return activeSqlJsDrizzle[prop];
    },
  },
);

function mockAliasAndPath(specifiers: string[], factory: () => any) {
  for (const spec of specifiers) {
    mock.module(spec, factory);
  }
}

mock.module('react-native', () => {
  const PassThrough = ({ children }: any) => React.createElement(React.Fragment, null, children ?? null);
  return {
    Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default },
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      flatten: <T,>(styles: T): T => styles,
      hairlineWidth: 1,
    },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
    DeviceEventEmitter: mockDeviceEventEmitter,
    TurboModuleRegistry: { get: () => null, getEnforcing: () => ({}) },
    Dimensions: { get: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }), addEventListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
    View: PassThrough,
    Text: PassThrough,
    ScrollView: PassThrough,
    KeyboardAvoidingView: PassThrough,
    Pressable: PassThrough,
    TouchableOpacity: PassThrough,
    TouchableHighlight: PassThrough,
    TextInput: () => null,
    ActivityIndicator: () => null,
    Modal: PassThrough,
  };
});

mock.module('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
}));

mock.module('@gorhom/bottom-sheet', () => ({
  BottomSheetModalProvider: ({ children }: any) => React.createElement(React.Fragment, null, children ?? null),
}));

mockAliasAndPath(['@db/index', '../db/index', path.resolve(APP_ROOT, 'db/index.ts')], () => ({
  db: dbProxy,
  originalDb: dbProxy,
  registerSyncTrigger: () => {},
  flushDatabaseSnapshot: async () => {},
  clearWebDatabaseSnapshot: async () => {},
  ensureDatabaseReady: async () => {},
}));

mockAliasAndPath(['hooks/usePatientId', path.resolve(APP_ROOT, 'hooks/usePatientId.ts')], () => ({
  usePatientId: () => TEST_PATIENT_ID,
}));

mockAliasAndPath(['contexts/AuthContext', path.resolve(APP_ROOT, 'contexts/AuthContext.tsx')], () => ({
  useAuth: () => ({ getToken: async () => 'mock-token', userId: 'clerk-user-1' }),
}));

mockAliasAndPath(['contexts/ThemeContext', path.resolve(APP_ROOT, 'contexts/ThemeContext.tsx')], () => ({
  useAppTheme: () => ({
    spacing: { xs: 4, sm: 8, md: 16, lg: 24 },
    colors: { border: '#ccc', surface: '#fff', text: '#000', primary: '#0D6963' },
    radii: { md: 8, lg: 12 },
    sizes: { iconSm: 16 },
  }),
}));

mockAliasAndPath(['hooks/useSafeHeaderHeight', path.resolve(APP_ROOT, 'hooks/useSafeHeaderHeight.ts')], () => ({
  useSafeHeaderHeight: () => 56,
}));

const OPTION_SETS: Record<string, Array<{ label: string; value: string }>> = {
  smoking_status: [
    { label: 'Never Smoked', value: 'Never Smoked' },
    { label: 'Former Smoker (Quit)', value: 'Former Smoker (Quit)' },
    { label: 'Current Smoker', value: 'Current Smoker' },
  ],
  alcohol_type: [
    { label: 'Beer', value: 'Beer' },
    { label: 'Wine', value: 'Wine' },
  ],
  physical_activity: [
    { label: 'Sedentary (<30 mins/week)', value: 'Sedentary (<30 mins/week)' },
    { label: 'Moderate Activity (≥150 mins/week)', value: 'Moderate Activity (≥150 mins/week)' },
  ],
  sleep_pattern: [
    { label: 'Restful / Adequate (7–9 hrs/night)', value: 'Restful / Adequate (7–9 hrs/night)' },
    { label: 'Disturbed / Difficulty Sleeping', value: 'Disturbed / Difficulty Sleeping' },
  ],
  corrective_lenses: [
    { label: 'None', value: 'None' },
    { label: 'Eyeglasses', value: 'Eyeglasses' },
    { label: 'Contact Lenses', value: 'Contact Lenses' },
    { label: 'Both', value: 'Both' },
  ],
  mental_health_event: [
    { label: 'None / No Significant Distress', value: 'None / No Significant Distress' },
    { label: 'Persistent Anxiety or Panic', value: 'Persistent Anxiety or Panic' },
  ],
  pregnancy_outcome: [{ label: 'Live Birth', value: 'Live Birth' }],
  delivery_type: [{ label: 'Normal Spontaneous Vaginal (NSD)', value: 'Normal Spontaneous Vaginal (NSD)' }],
  contraceptive_method: [{ label: 'Oral Contraceptive Pills (Combined / POP)', value: 'Oral Contraceptive Pills (Combined / POP)' }],
};

mockAliasAndPath(['hooks/useEhrOptions', path.resolve(APP_ROOT, 'hooks/useEhrOptions.ts')], () => ({
  useEhrOptions: (set: string) => ({
    options: [],
    selectOptions: OPTION_SETS[set] ?? [],
    loading: false,
  }),
}));

mockAliasAndPath(['@utils/dialog', path.resolve(APP_ROOT, 'utils/dialog.ts')], () => ({
  dialog: {
    alert: (title: string, message?: string) => {
      capturedDialogs.push({ title, message });
    },
    confirm: async () => true,
  },
}));

mockAliasAndPath(['services/api/syncService', path.resolve(APP_ROOT, 'services/api/syncService.ts')], () => ({
  flushAndSyncProfile: async () => {
    mockDeviceEventEmitter.emit('profile-synced', { patientId: TEST_PATIENT_ID, timestamp: Date.now() });
    return nextSyncResult;
  },
  deleteProfileListItem: async () => ({ success: true }),
}));

mockAliasAndPath(['services/api/patientApi', path.resolve(APP_ROOT, 'services/api/patientApi.ts')], () => ({
  deletePatientPregnancy: async () => {},
  deletePatientContraceptiveHistory: async () => {},
}));

const FragmentPassthrough = ({ children }: any) => React.createElement(React.Fragment, null, children ?? null);
mockAliasAndPath(['components/layout/Screen', path.resolve(APP_ROOT, 'components/layout/Screen.tsx')], () => ({
  default: FragmentPassthrough,
}));
mockAliasAndPath(['@ui/ThemedBottomSheetModal', path.resolve(APP_ROOT, 'components/ui/ThemedBottomSheetModal.tsx')], () => ({
  default: React.forwardRef(({ children }: any, _ref: any) => React.createElement(React.Fragment, null, children ?? null)),
}));
mockAliasAndPath(['@ui/ThemedBottomSheetScrollView', path.resolve(APP_ROOT, 'components/ui/ThemedBottomSheetScrollView.tsx')], () => ({
  default: FragmentPassthrough,
}));
mockAliasAndPath(['components/profile/ProfileSectionHeader', path.resolve(APP_ROOT, 'components/profile/ProfileSectionHeader.tsx')], () => ({ default: () => null }));
mockAliasAndPath(['components/profile/ProfileListItemCard', path.resolve(APP_ROOT, 'components/profile/ProfileListItemCard.tsx')], () => ({ default: () => null }));
mockAliasAndPath(['components/profile/ProfileAddButton', path.resolve(APP_ROOT, 'components/profile/ProfileAddButton.tsx')], () => ({ default: () => null }));
mockAliasAndPath(['components/profile/ProfileDatePicker', path.resolve(APP_ROOT, 'components/profile/ProfileDatePicker.tsx')], () => ({
  default: (props: any) => { capturedFields.set(props.label, props); return null; },
}));
mockAliasAndPath(['components/profile/ProfileToggle', path.resolve(APP_ROOT, 'components/profile/ProfileToggle.tsx')], () => ({
  default: (props: any) => { capturedToggles.set(props.label, props); return null; },
}));
mockAliasAndPath(['components/profile/ProfileSelectModal', path.resolve(APP_ROOT, 'components/profile/ProfileSelectModal.tsx')], () => ({
  default: (props: any) => { capturedModals.set(props.title, props); return null; },
}));
mockAliasAndPath(['components/profile/ProfileFormField', path.resolve(APP_ROOT, 'components/profile/ProfileFormField.tsx')], () => ({
  default: (props: any) => { capturedFields.set(props.label, props); return null; },
}));
mockAliasAndPath(['components/profile/ProfileSaveBar', path.resolve(APP_ROOT, 'components/profile/ProfileSaveBar.tsx')], () => ({
  default: (props: any) => { capturedSaveBars.set(props.label ?? 'Save Changes', props); return null; },
}));

const schema = await import('../db/schema/index');
const { patchSqlJsSession } = await import('../db/sqlJsPatch');
const { default: SocialHistoryScreen } = await import('../navigation/screens/profile/SocialHistory.screen');
const { default: ObstetricProfileScreen } = await import('../navigation/screens/profile/ObstetricProfile.screen');
const { default: DentalVisionScreen } = await import('../navigation/screens/profile/DentalVision.screen');
const { default: MentalHealthScreen } = await import('../navigation/screens/profile/MentalHealth.screen');

const SQL = await initSqlJs();

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

function mountComponent(element: React.ReactElement): { root: Root; unmount: () => Promise<void> } {
  const container = (globalThis as any).document.createElement('div');
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    root,
    unmount: async () => {
      await act(async () => {
        root.unmount();
        await flushMicrotasks();
      });
    },
  };
}

function buildSqlJsTestDb() {
  const raw = new SQL.Database();
  raw.run(`
    CREATE TABLE patients (
      id TEXT PRIMARY KEY,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE patient_social_history (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      tobacco_status TEXT,
      cigs_per_day INTEGER,
      pack_years REAL,
      quit_date TEXT,
      other_tobacco_products TEXT,
      alcohol_use_level TEXT,
      alcohol_type TEXT,
      alcohol_frequency_days_per_week INTEGER,
      alcohol_quantity_per_occasion INTEGER,
      substance_use INTEGER DEFAULT 0,
      substance_name TEXT,
      substance_route TEXT,
      substance_frequency TEXT,
      activity_level TEXT,
      exercise_type TEXT,
      exercise_frequency_days_per_week INTEGER,
      diet_pattern TEXT,
      food_restrictions TEXT,
      sleep_avg_hours REAL,
      sleep_quality TEXT,
      is_sexually_active INTEGER,
      water_intake TEXT,
      caffeine_use TEXT,
      daily_screen_time TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_obstetric_profile (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      age_at_menarche INTEGER,
      cycle_length INTEGER,
      cycle_duration INTEGER,
      regularity TEXT,
      dysmenorrhea_severity TEXT,
      menopausal_status TEXT,
      age_at_menopause INTEGER,
      pads_per_day INTEGER,
      age_at_onset_sexual_activity INTEGER,
      current_contraceptive_method TEXT,
      menstruation_applicable INTEGER DEFAULT 1,
      gravida INTEGER,
      para INTEGER,
      abortion INTEGER,
      living_children INTEGER,
      lmp TEXT,
      delivery_cnt INTEGER,
      delivery_type TEXT,
      full_term_deliveries INTEGER,
      premature_deliveries INTEGER,
      pregnancy_induced_hypertension INTEGER,
      on_family_planning INTEGER,
      pregnancy_applicable INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_pregnancies (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      year INTEGER,
      outcome TEXT,
      gestational_age_weeks INTEGER,
      delivery_type TEXT,
      birth_weight_kg REAL,
      complications TEXT,
      facility TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT,
      deleted_at INTEGER
    );
    CREATE TABLE patient_contraceptive_history (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      method TEXT NOT NULL,
      is_current INTEGER DEFAULT 0,
      date_started TEXT,
      reason_for_stopping TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT,
      deleted_at INTEGER
    );
    CREATE TABLE patient_dental_vision (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      dentist_name TEXT,
      dentist_clinic TEXT,
      orthodontic_device TEXT,
      eye_doctor_name TEXT,
      corrective_lenses TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
    CREATE TABLE patient_mental_health_profile (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL UNIQUE,
      has_prior_diagnosis INTEGER DEFAULT 0,
      provider_name TEXT,
      provider_specialty TEXT,
      provider_clinic TEXT,
      psychotherapy_status TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      server_id TEXT
    );
  `);
  const d = patchSqlJsSession(drizzle(raw, { schema }));
  activeSqlJsDrizzle = d;
  return { raw, db: d };
}

describe('Issue #304: Profile Health Forms persist on Web sql.js across post-save profile-synced and screen re-entry', () => {
  let rawSql: SqlJsDatabase;

  beforeEach(() => {
    deviceListeners.clear();
    navListeners.clear();
    capturedFields.clear();
    capturedToggles.clear();
    capturedSaveBars.clear();
    capturedModals.clear();
    capturedDialogs.length = 0;
    nextSyncResult = { success: true, synced: 1, failed: 0, skipped: false };
    rawSql = buildSqlJsTestDb().raw;
  });

  afterEach(() => {
    activeSqlJsDrizzle = null;
    rawSql.close();
  });

  test('SocialHistoryScreen saves and retains Diet Pattern, Average Sleep Hours, and Daily Water Intake behind Saved modal and on re-open', async () => {
    const mounted = mountComponent(React.createElement(SocialHistoryScreen));
    try {
      await act(async () => { await flushMicrotasks(); });

      await act(async () => {
        capturedFields.get('Diet Pattern').onChangeText('Vegetarian');
        capturedFields.get('Average Sleep Hours').onChangeText('7');
        capturedFields.get('Daily Water Intake').onChangeText('8');
        await flushMicrotasks();
      });

      await act(async () => {
        await capturedSaveBars.get('Save Changes').onSave();
        await flushMicrotasks();
      });

      expect(capturedDialogs[0]?.title).toBe('Saved');

      // Simulate delayed profile-synced firing right behind the non-blocking Saved modal
      await act(async () => {
        mockDeviceEventEmitter.emit('profile-synced', { patientId: TEST_PATIENT_ID });
        await flushMicrotasks();
      });

      expect(capturedFields.get('Diet Pattern')?.value).toBe('Vegetarian');
      expect(capturedFields.get('Average Sleep Hours')?.value).toBe('7');
      expect(capturedFields.get('Daily Water Intake')?.value).toBe('8');
    } finally {
      await mounted.unmount();
    }

    // Re-open SocialHistoryScreen and verify persisted values reload accurately
    capturedFields.clear();
    const remounted = mountComponent(React.createElement(SocialHistoryScreen));
    try {
      await act(async () => { await flushMicrotasks(); });
      expect(capturedFields.get('Diet Pattern')?.value).toBe('Vegetarian');
      expect(capturedFields.get('Average Sleep Hours')?.value).toBe('7');
      expect(capturedFields.get('Daily Water Intake')?.value).toBe('8');
    } finally {
      await remounted.unmount();
    }
  });

  test('ObstetricProfileScreen persists all fields across post-save profile-synced and re-open', async () => {
    const mounted = mountComponent(React.createElement(ObstetricProfileScreen));
    try {
      await act(async () => { await flushMicrotasks(); });

      await act(async () => {
        capturedFields.get('Age at Menarche').onChangeText('12');
        capturedFields.get('Cycle Length (days)').onChangeText('28');
        capturedFields.get('Menstrual Duration (days)').onChangeText('5');
        capturedFields.get('Dysmenorrhea').onChangeText('Severe');
        capturedFields.get('Gravida (G) — Total Pregnancies').onChangeText('2');
        await flushMicrotasks();
      });

      await act(async () => {
        await capturedSaveBars.get('Save Obstetric Profile').onSave();
        await flushMicrotasks();
      });

      expect(capturedDialogs[0]?.title).toBe('Saved');

      await act(async () => {
        mockDeviceEventEmitter.emit('profile-synced', { patientId: TEST_PATIENT_ID });
        await flushMicrotasks();
      });

      expect(capturedFields.get('Age at Menarche')?.value).toBe('12');
      expect(capturedFields.get('Cycle Length (days)')?.value).toBe('28');
      expect(capturedFields.get('Menstrual Duration (days)')?.value).toBe('5');
      expect(capturedFields.get('Dysmenorrhea')?.value).toBe('Severe');
      expect(capturedFields.get('Gravida (G) — Total Pregnancies')?.value).toBe('2');
    } finally {
      await mounted.unmount();
    }

    capturedFields.clear();
    const remounted = mountComponent(React.createElement(ObstetricProfileScreen));
    try {
      await act(async () => { await flushMicrotasks(); });
      expect(capturedFields.get('Age at Menarche')?.value).toBe('12');
      expect(capturedFields.get('Cycle Length (days)')?.value).toBe('28');
      expect(capturedFields.get('Menstrual Duration (days)')?.value).toBe('5');
      expect(capturedFields.get('Dysmenorrhea')?.value).toBe('Severe');
      expect(capturedFields.get('Gravida (G) — Total Pregnancies')?.value).toBe('2');
    } finally {
      await remounted.unmount();
    }
  });

  test('DentalVisionScreen persists fields and normalizes Eyeglasses label across save and re-open', async () => {
    const mounted = mountComponent(React.createElement(DentalVisionScreen));
    try {
      await act(async () => { await flushMicrotasks(); });

      await act(async () => {
        capturedFields.get('Dentist Name').onChangeText('Dr. Dela Cruz');
        capturedFields.get('Dental Clinic').onChangeText('Manila Dental');
        capturedFields.get('Eye Doctor / Ophthalmologist').onChangeText('Dr. Reyes');
        capturedModals.get('Corrective Lenses').onSelect('Eyeglasses');
        await flushMicrotasks();
      });

      await act(async () => {
        await capturedSaveBars.get('Save Changes').onSave();
        await flushMicrotasks();
      });

      expect(capturedDialogs[0]?.title).toBe('Saved');

      await act(async () => {
        mockDeviceEventEmitter.emit('profile-synced', { patientId: TEST_PATIENT_ID });
        await flushMicrotasks();
      });

      expect(capturedFields.get('Dentist Name')?.value).toBe('Dr. Dela Cruz');
      expect(capturedFields.get('Dental Clinic')?.value).toBe('Manila Dental');
      expect(capturedFields.get('Eye Doctor / Ophthalmologist')?.value).toBe('Dr. Reyes');
      expect(capturedFields.get('Corrective Lenses')?.value).toBe('Eyeglasses');
    } finally {
      await mounted.unmount();
    }

    capturedFields.clear();
    const remounted = mountComponent(React.createElement(DentalVisionScreen));
    try {
      await act(async () => { await flushMicrotasks(); });
      expect(capturedFields.get('Dentist Name')?.value).toBe('Dr. Dela Cruz');
      expect(capturedFields.get('Corrective Lenses')?.value).toBe('Eyeglasses');
    } finally {
      await remounted.unmount();
    }
  });

  test('MentalHealthScreen persists fields across post-save profile-synced and re-open, and surfaces Sync Warning when sync fails with failed=0', async () => {
    nextSyncResult = {
      success: false,
      synced: 0,
      failed: 0,
      skipped: true,
      reason: 'Session expired — sign in required to sync.',
    };

    const mounted = mountComponent(React.createElement(MentalHealthScreen));
    try {
      await act(async () => { await flushMicrotasks(); });

      await act(async () => {
        capturedToggles.get('Has Prior Mental Health Diagnosis').onValueChange(true);
        capturedFields.get('Provider Name').onChangeText('Dr. Santos');
        capturedFields.get('Specialty').onChangeText('Psychiatrist');
        capturedFields.get('Clinic / Hospital').onChangeText('Wellness Center');
        capturedModals.get('Psychotherapy Status').onSelect('Persistent Anxiety or Panic');
        await flushMicrotasks();
      });

      await act(async () => {
        await capturedSaveBars.get('Save Changes').onSave();
        await flushMicrotasks();
      });

      // Must surface Sync Warning (NOT silently display Saved)
      expect(capturedDialogs[0]?.title).toBe('Sync Warning');
      expect(capturedDialogs[0]?.message).toContain('Session expired');

      await act(async () => {
        mockDeviceEventEmitter.emit('profile-synced', { patientId: TEST_PATIENT_ID });
        await flushMicrotasks();
      });

      expect(capturedToggles.get('Has Prior Mental Health Diagnosis')?.value).toBe(true);
      expect(capturedFields.get('Provider Name')?.value).toBe('Dr. Santos');
      expect(capturedFields.get('Specialty')?.value).toBe('Psychiatrist');
      expect(capturedFields.get('Clinic / Hospital')?.value).toBe('Wellness Center');
      expect(capturedFields.get('Psychotherapy Status')?.value).toBe('Persistent Anxiety or Panic');
    } finally {
      await mounted.unmount();
    }

    capturedFields.clear();
    capturedToggles.clear();
    const remounted = mountComponent(React.createElement(MentalHealthScreen));
    try {
      await act(async () => { await flushMicrotasks(); });
      expect(capturedToggles.get('Has Prior Mental Health Diagnosis')?.value).toBe(true);
      expect(capturedFields.get('Provider Name')?.value).toBe('Dr. Santos');
      expect(capturedFields.get('Psychotherapy Status')?.value).toBe('Persistent Anxiety or Panic');
    } finally {
      await remounted.unmount();
    }
  });
});
