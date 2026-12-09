// token-guard:ignore-file
import { describe, expect, it, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

(globalThis as any).__DEV__ = true;

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
  View: 'View',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Text: 'Text',
  ActivityIndicator: 'ActivityIndicator',
  Modal: 'Modal',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  FlatList: 'FlatList',
  SectionList: 'SectionList',
  Switch: 'Switch',
  TouchableOpacity: 'TouchableOpacity',
  TouchableHighlight: 'TouchableHighlight',
  RefreshControl: 'RefreshControl',
  Image: 'Image',
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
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
    View: 'Animated.View',
    Text: 'Animated.Text',
  },
  Alert: { alert: () => {} },
}));

mock.module('expo-crypto', () => ({
  randomUUID: () => 'test-uuid-392',
}));

mock.module('react-native-svg', () => ({
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  default: 'Svg',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

mock.module('../utils/useBreakpoint', () => ({
  useBreakpoint: () => ({ width: 1280, isCompact: false, isDesktop: true, isWorkstation: true }),
}));

const { PERMISSIONS } = await import('../constants/permissions');
const { PERMISSION_LABELS, groupPermissionsByDomain } = await import('../components/settings/RoleFormModal');
const { formatAuditAction } = await import('../utils/auditFormatters');
const { isPatientCloudAccountLinked } = await import('../services/clinicService');
const { buildPatientOverflowMenuItems } = await import('../components/patient/PatientDirectoryCard');

type ClinicPatient = import('../services/clinicService').ClinicPatient;

const makePatient = (overrides: Partial<ClinicPatient> = {}): ClinicPatient => ({
  id: 'pat-392',
  tenantId: 'tenant-392',
  clinicId: 'clinic-392',
  patientCode: 'PAT-2026-00392',
  clinicEzId: 'CE-TEST-3920',
  firstName: 'Maria',
  lastName: 'Santos',
  fullName: 'Santos, Maria',
  dateOfBirth: '1990-05-12',
  age: 36,
  sex: 'Female',
  contactNumber: '09171112233',
  syncPatientId: '11111111-1111-1111-1111-111111111111',
  createdAt: '2026-10-01T00:00:00Z',
  ...overrides,
});

describe('Issue 392 — Unlink ClinicEZ Patient Account and Display ClinicEZ ID on Chart', () => {
  it('defines elevated patients:unlink-cloud-account permission and role label under Patients & Medical Records', () => {
    expect(PERMISSIONS.patientsUnlinkCloudAccount).toBe('patients:unlink-cloud-account');
    expect(PERMISSION_LABELS['patients:unlink-cloud-account']).toBe('Unlink Patient Accounts');

    const grouped = groupPermissionsByDomain(['patients:read', 'patients:write', PERMISSIONS.patientsUnlinkCloudAccount]);
    const patientsGroup = grouped.find((g) => g.id === 'patient-records');
    expect(patientsGroup).toBeDefined();
    expect(patientsGroup!.permissions).toContain('patients:unlink-cloud-account');
  });

  it('formats patient.cloud_account.unlinked audit action clearly', () => {
    const formatted = formatAuditAction('patient.cloud_account.unlinked');
    expect(formatted.title).toBe('Unlinked Patient Account');
    expect(formatted.code).toBe('patient.cloud_account.unlinked');
  });

  it('detects cloud-linked patient charts cleanly via syncPatientId or clinicEzId', () => {
    expect(isPatientCloudAccountLinked(makePatient())).toBe(true);
    expect(isPatientCloudAccountLinked(makePatient({ clinicEzId: null }))).toBe(true);
    expect(isPatientCloudAccountLinked(makePatient({ syncPatientId: undefined }))).toBe(true);
    expect(
      isPatientCloudAccountLinked(
        makePatient({ syncPatientId: '00000000-0000-0000-0000-000000000000', clinicEzId: null })
      )
    ).toBe(false);
    expect(isPatientCloudAccountLinked(makePatient({ syncPatientId: undefined, clinicEzId: null }))).toBe(false);
  });

  it('shows destructive unlink menu item only for active linked charts when authorized handler is provided', () => {
    const linked = makePatient();
    const unlinked = makePatient({ syncPatientId: undefined, clinicEzId: null });
    const archived = makePatient({ isArchived: true });
    const noop = () => {};

    const linkedItems = buildPatientOverflowMenuItems(linked, { onUnlinkCloudAccount: noop });
    const unlinkItem = linkedItems.find((item) => item.id === 'unlink-cloud-account');
    expect(unlinkItem).toBeDefined();
    expect(unlinkItem?.label).toBe('Unlink patient account');
    expect(unlinkItem?.destructive).toBe(true);
    expect(unlinkItem?.icon).toBe('unlink');

    const unlinkedItems = buildPatientOverflowMenuItems(unlinked, { onUnlinkCloudAccount: noop });
    expect(unlinkedItems.some((item) => item.id === 'unlink-cloud-account')).toBe(false);

    const archivedItems = buildPatientOverflowMenuItems(archived, { onUnlinkCloudAccount: noop });
    expect(archivedItems.some((item) => item.id === 'unlink-cloud-account')).toBe(false);

    const unauthorizedItems = buildPatientOverflowMenuItems(linked, {});
    expect(unauthorizedItems.some((item) => item.id === 'unlink-cloud-account')).toBe(false);
  });

  it('wires clinicService, UnlinkCloudAccountModal, ClinicEZ ID chart display, and avoids Mobile Link wording', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const clinicServiceSrc = fs.readFileSync(path.join(appRoot, 'services/clinicService.ts'), 'utf8');
    const modalsSrc = fs.readFileSync(path.join(appRoot, 'components/patient/PatientLifecycleModals.tsx'), 'utf8');
    const screenSrc = fs.readFileSync(path.join(appRoot, 'navigation/screens/Patients.screen.tsx'), 'utf8');
    const cardSrc = fs.readFileSync(path.join(appRoot, 'components/patient/PatientDirectoryCard.tsx'), 'utf8');
    const spineSrc = fs.readFileSync(path.join(appRoot, 'components/chart/PatientSummarySpine.tsx'), 'utf8');
    const modalLayoutSrc = fs.readFileSync(path.join(appRoot, 'components/chart/layouts/CenteredModalChartLayout.tsx'), 'utf8');
    const drawerLayoutSrc = fs.readFileSync(path.join(appRoot, 'components/chart/layouts/SlideOverDrawerChartLayout.tsx'), 'utf8');
    const splitLayoutSrc = fs.readFileSync(path.join(appRoot, 'components/chart/layouts/SplitPaneChartLayout.tsx'), 'utf8');

    expect(clinicServiceSrc).toContain('/patients/${id}/unlink-cloud-account');
    expect(modalsSrc).toContain('UnlinkCloudAccountModal');
    expect(modalsSrc).toContain('onRequestUnlink');
    expect(screenSrc).toContain('PERMISSIONS.patientsUnlinkCloudAccount');
    expect(screenSrc).toContain('UnlinkCloudAccountModal');
    expect(screenSrc).toContain('onUnlinkCloudAccount');
    expect(screenSrc).toContain('onPressUnlinkCloudAccount');

    // Cloud Linked badge & ClinicEZ ID displayed across directory & all chart views with chain (link) icon
    const iconSrc = fs.readFileSync(path.join(appRoot, 'components/ui/Icon.tsx'), 'utf8');
    expect(iconSrc).toContain('link: Link,');
    expect(iconSrc).toContain('unlink: Unlink,');

    expect(cardSrc).toContain('Cloud Linked');
    expect(cardSrc).toContain('icon="link"');
    expect(modalsSrc).toContain('Cloud Linked');
    expect(modalsSrc).toContain('icon="link"');
    expect(spineSrc).toContain('ClinicEZ ID:');
    expect(spineSrc).toContain('Cloud Linked');
    expect(spineSrc).toContain('icon="link"');
    for (const layoutSrc of [modalLayoutSrc, drawerLayoutSrc, splitLayoutSrc]) {
      expect(layoutSrc).toContain('ClinicEZ ID:');
      expect(layoutSrc).toContain('icon="link"');
      expect(layoutSrc).toContain('icon="unlink"');
      expect(layoutSrc).toContain('accessibilityLabel="Linked to ClinicEZ Patient Account"');
    }

    // Avoid "Mobile Linked" / "mobile account" / "mobile link" terminology
    for (const src of [cardSrc, modalsSrc, spineSrc, modalLayoutSrc, drawerLayoutSrc, splitLayoutSrc]) {
      expect(src).not.toMatch(/mobile\s+link(ed)?/i);
      expect(src).not.toMatch(/mobile\s+account/i);
    }

    // Token compliance: no hardcoded hex color literals
    expect(modalsSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(cardSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
