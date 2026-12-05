// token-guard:ignore-file
import { describe, expect, test, mock, beforeEach } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fs from 'fs';
import * as path from 'path';

(globalThis as any).__DEV__ = true;

const APP_ROOT = path.resolve(__dirname, '..');
const readAppFile = (relPath: string) => fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');

// Track feedback notifications
const toastCalls: { type: 'info' | 'success' | 'warning' | 'error'; message: string }[] = [];

// Track API POST calls
let lastPostUrl = '';
let lastPostPayload: any = null;
let mockPostResponse: any = null;
let mockPostError: any = null;

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
  View: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
  Pressable: ({ children, disabled, testID, accessibilityLabel, ...rest }: any) =>
    React.createElement(
      'button',
      {
        disabled,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-tooltip': rest['data-tooltip'],
      },
      typeof children === 'function' ? children({ pressed: false, hovered: false }) : children
    ),
  ScrollView: 'div',
  TextInput: 'input',
  Text: 'span',
  ActivityIndicator: 'span',
  Modal: ({ visible, children }: any) => (visible ? React.createElement('div', { 'data-modal': 'true' }, children) : null),
  KeyboardAvoidingView: 'div',
  FlatList: 'div',
  SectionList: 'div',
  Switch: 'input',
  TouchableOpacity: 'button',
  TouchableHighlight: 'button',
  Image: 'img',
  RefreshControl: 'div',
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
    View: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    Text: 'span',
  },
  Alert: { alert: () => {} },
}));

mock.module('expo-crypto', () => ({
  randomUUID: () => 'test-uuid-' + Math.random().toString(36).slice(2, 9),
}));

mock.module('react-native-svg', () => ({
  Svg: 'svg',
  Path: 'path',
  Circle: 'circle',
  Rect: 'rect',
  Line: 'line',
  Polyline: 'polyline',
  default: 'svg',
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

mock.module('../utils/feedback', () => ({
  Alert: { alert: () => {} },
  subscribeFeedback: () => () => {},
  getFeedbackState: () => ({ alerts: [], toasts: [] }),
  dismissAlert: () => {},
  dismissToast: () => {},
  dismissAllToasts: () => {},
  resetFeedbackState: () => {},
  notify: {
    info: (message: string) => toastCalls.push({ type: 'info', message }),
    success: (message: string) => toastCalls.push({ type: 'success', message }),
    warning: (message: string) => toastCalls.push({ type: 'warning', message }),
    error: (message: string) => toastCalls.push({ type: 'error', message }),
  },
}));

mock.module('../services/apiClient', () => ({
  clinicApiClient: {
    get: async () => [null, null],
    put: async () => [null, null],
    post: async (url: string, data?: any) => {
      lastPostUrl = url;
      lastPostPayload = data;
      if (mockPostError) return [null, mockPostError];
      return [mockPostResponse, null];
    },
  },
  clinicApiUrl: (p: string) => `http://localhost:5000/api/v1${p}`,
  clinicApiV1Url: (p: string) => `http://localhost:5000/api/v1${p}`,
}));

mock.module('../context/ClinicContext', () => ({
  useClinic: () => ({
    letterhead: { header: 'St. Jude Clinic', subHeader: '', address: 'Manila', contact: '02-8876-5432' },
    facilityName: 'St. Jude Clinic',
    accreditationNumber: 'H10001',
    dateFormat: 'MMM dd, yyyy',
    timeZoneId: 'Asia/Manila',
  }),
}));

mock.module('../context/StaffContext', () => ({
  useStaff: () => ({
    current: { id: 'doc-1', firstName: 'Elena', lastName: 'Cruz', role: 'Doctor', prcLicenseNumber: '0149281' },
    currentName: 'Dr. Elena Cruz',
    staff: [],
  }),
}));

mock.module('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'doc-1', role: 'Doctor', prcLicenseNumber: '0149281' } }),
  usePermission: () => true,
}));

mock.module('../context/UiDensityContext', () => ({
  useUiDensity: () => ({ multiplier: 1, density: 'comfortable' }),
}));

const { clinicService } = await import('../services/clinicService');
const {
  formatEmailQueuedMessage,
  announceEmailQueued,
  hasPatientEmailOnFile,
  NO_PATIENT_EMAIL_NOTICE,
  NO_PATIENT_EMAIL_TOOLTIP,
} = await import('../utils/documentEmailFeedback');
const { default: PrescriptionSlipModal } = await import('../components/PrescriptionSlipModal');
const { default: AdministrativeDocumentsTab } = await import('../components/chart/AdministrativeDocumentsTab');
const { default: DiagnosticLabTab } = await import('../components/chart/DiagnosticLabTab');
const { default: LabDocumentPreviewModal } = await import('../components/chart/LabDocumentPreviewModal');

describe('Issue #367 — Optional Send Copy via Email for Signed Encounter Documents', () => {
  beforeEach(() => {
    toastCalls.length = 0;
    lastPostUrl = '';
    lastPostPayload = null;
    mockPostError = null;
    mockPostResponse = {
      correlationId: '11111111-1111-1111-1111-111111111111',
      recipientEmail: 'patient@example.com',
      attachmentCount: 1,
      documents: [
        {
          documentType: 'Prescription',
          documentId: '22222222-2222-2222-2222-222222222222',
          referenceNumber: 'RX-20261204-0001',
          fileName: 'Prescription-RX-20261204-0001.pdf',
          sizeBytes: 12345,
        },
      ],
    };
  });

  describe('1. clinicService email endpoints', () => {
    test('calls all 5 signed document email POST endpoints with expected paths & payloads', async () => {
      await clinicService.emailConsultationDocuments('consult-1', { wet: false });
      expect(lastPostUrl).toBe('/consultations/consult-1/email-documents');
      expect(lastPostPayload).toEqual({ wet: false });

      await clinicService.emailPrescriptionSlip('consult-1', { wet: true });
      expect(lastPostUrl).toBe('/prescriptions/consult-1/email');
      expect(lastPostPayload).toEqual({ wet: true });

      await clinicService.emailMedicalCertificate('mc-1', { wet: false });
      expect(lastPostUrl).toBe('/documents/medical-certificates/mc-1/email');
      expect(lastPostPayload).toEqual({ wet: false });

      await clinicService.emailReferralLetter('ref-1');
      expect(lastPostUrl).toBe('/documents/referrals/ref-1/email');
      expect(lastPostPayload).toEqual({});

      await clinicService.emailLabOrderDocument('lab-1', { documentKind: 'Report' });
      expect(lastPostUrl).toBe('/lab-orders/lab-1/email');
      expect(lastPostPayload).toEqual({ documentKind: 'Report' });
    });
  });

  describe('2. Truthful immediate queued feedback (never claims sent before SMTP completes)', () => {
    test('formats exact queued copy for single and multi-document bundles', () => {
      expect(
        formatEmailQueuedMessage({
          correlationId: 'c-1',
          recipientEmail: 'maria@example.com',
          attachmentCount: 1,
          documents: [],
        })
      ).toBe('Email queued for sending to maria@example.com');

      expect(
        formatEmailQueuedMessage({
          correlationId: 'c-2',
          recipientEmail: 'maria@example.com',
          attachmentCount: 3,
          documents: [],
        })
      ).toBe('Email queued for sending to maria@example.com (3 documents)');
    });

    test('announceEmailQueued emits info toast, forwards PDEA warnings, and schedules fast notification check', () => {
      let fastCheckCalled = false;
      announceEmailQueued(
        {
          correlationId: 'c-3',
          recipientEmail: 'maria@example.com',
          attachmentCount: 2,
          documents: [],
          warnings: ['PDEA S2 wet signature required.'],
        },
        () => {
          fastCheckCalled = true;
        }
      );

      expect(fastCheckCalled).toBe(true);
      expect(toastCalls[0]).toEqual({
        type: 'info',
        message: 'Email queued for sending to maria@example.com (2 documents)',
      });
      expect(toastCalls[1]).toEqual({
        type: 'warning',
        message: 'PDEA S2 wet signature required.',
      });
      expect(toastCalls.some((c) => c.type === 'success')).toBe(false);
    });

    test('hasPatientEmailOnFile handles null, whitespace, and valid addresses', () => {
      expect(hasPatientEmailOnFile(null)).toBe(false);
      expect(hasPatientEmailOnFile(undefined)).toBe(false);
      expect(hasPatientEmailOnFile('   ')).toBe(false);
      expect(hasPatientEmailOnFile('maria@example.com')).toBe(true);
    });
  });

  describe('3. PrescriptionSlipModal — signed-only ghost email button & no-email guard', () => {
    const baseSlip: any = {
      consultationId: 'consult-1',
      prescriptionNumber: 'RX-20261204-0001',
      issuedAt: '2026-12-04T08:00:00Z',
      clinicName: 'St. Jude Clinic',
      clinicAddress: 'Manila',
      clinicContact: '02-8876-5432',
      doctorName: 'Dr. Elena Cruz',
      doctorPrcLicense: '0149281',
      patientId: 'pat-1',
      patientName: 'Maria Santos',
      patientAge: 34,
      patientGender: 'Female',
      items: [
        {
          itemId: 'i-1',
          genericName: 'Amoxicillin',
          dosage: '500mg',
          form: 'Capsule',
          sig: '1 cap TID',
          quantity: 21,
          refills: 0,
          isDangerousDrug: false,
        },
      ],
      publicVerificationToken: 'tok-1',
      publicVerificationUrl: 'https://portal.test/rx/tok-1',
      qrPayload: 'https://portal.test/rx/tok-1',
      dispenseStatus: 'Issued',
    };

    test('renders enabled Send Copy via Email button for signed prescription when patient email exists', () => {
      const html = renderToStaticMarkup(
        React.createElement(PrescriptionSlipModal, {
          visible: true,
          onClose: () => {},
          slip: { ...baseSlip, patientEmail: 'maria@example.com' },
        })
      );

      expect(html).toContain('data-testid="email-rx-slip-btn"');
      expect(html).toContain('Send Copy via Email');
      expect(html).not.toContain('data-testid="rx-slip-no-email-notice"');
    });

    test('disables Send Copy via Email and renders warning notice when patient has no email', () => {
      const html = renderToStaticMarkup(
        React.createElement(PrescriptionSlipModal, {
          visible: true,
          onClose: () => {},
          slip: { ...baseSlip, patientEmail: null },
          patientEmail: null,
        })
      );

      expect(html).toContain('data-testid="email-rx-slip-btn"');
      expect(html).toContain('disabled=""');
      expect(html).toContain('data-testid="rx-slip-no-email-notice"');
      expect(html).toContain(NO_PATIENT_EMAIL_NOTICE);
    });

    test('hides Send Copy via Email completely on unsigned draft prescriptions', () => {
      const html = renderToStaticMarkup(
        React.createElement(PrescriptionSlipModal, {
          visible: true,
          onClose: () => {},
          slip: { ...baseSlip, dispenseStatus: 'Draft', patientEmail: 'maria@example.com' },
        })
      );

      expect(html).not.toContain('data-testid="email-rx-slip-btn"');
      expect(html).not.toContain('Send Copy via Email');
    });
  });

  describe('4. AdministrativeDocumentsTab — signed-only inline + pre-download dialog actions', () => {
    const signedCert: any = {
      id: 'mc-signed',
      certificateNumber: 'MC-20261204-0001',
      issueDate: '2026-12-04',
      doctorName: 'Elena Cruz',
      prcLicenseNumber: '0149281',
      fitnessStatus: 'FitToWork',
      diagnosis: 'Resolved URTI',
      isSigned: true,
    };
    const draftCert: any = {
      ...signedCert,
      id: 'mc-draft',
      certificateNumber: 'MC-DRAFT-0001',
      isSigned: false,
    };
    const signedReferral: any = {
      id: 'ref-signed',
      referralNumber: 'REF-20261204-0001',
      referralDate: '2026-12-04',
      referringDoctorName: 'Elena Cruz',
      referredToFacility: 'Makati Med',
      referredDepartment: 'Cardiology',
      provisionalDiagnosis: 'Hypertension',
      reasonForReferral: 'Specialist evaluation',
      urgency: 'Routine',
      isSigned: true,
    };

    test('renders inline ghost Send Copy via Email buttons only on signed docs and omits on drafts', () => {
      const signedHtml = renderToStaticMarkup(
        React.createElement(AdministrativeDocumentsTab, {
          patient: { id: 'pat-1', email: 'maria@example.com' } as any,
          medicalCertificates: [signedCert],
          referralLetters: [signedReferral],
        })
      );
      expect(signedHtml).toContain('data-testid="email-med-cert-btn"');
      expect(signedHtml).toContain('data-testid="email-referral-btn"');
      expect(signedHtml).not.toContain('data-testid="admin-docs-no-email-notice"');

      const draftHtml = renderToStaticMarkup(
        React.createElement(AdministrativeDocumentsTab, {
          patient: { id: 'pat-1', email: 'maria@example.com' } as any,
          medicalCertificates: [draftCert],
          referralLetters: [],
        })
      );
      expect(draftHtml).not.toContain('data-testid="email-med-cert-btn"');
    });

    test('shows missing-email notice when patient lacks email on file', () => {
      const html = renderToStaticMarkup(
        React.createElement(AdministrativeDocumentsTab, {
          patient: { id: 'pat-1', email: null } as any,
          medicalCertificates: [signedCert],
          referralLetters: [],
        })
      );
      expect(html).toContain('data-testid="admin-docs-no-email-notice"');
      expect(html).toContain(NO_PATIENT_EMAIL_NOTICE);
    });
  });

  describe('5. DiagnosticLabTab & LabDocumentPreviewModal — signed-only actions & pre-download dialogs', () => {
    const completedOrder: any = {
      id: 'lab-completed',
      orderNumber: 'LAB-20261204-0001',
      orderDate: '2026-12-04T08:00:00Z',
      patientId: 'pat-1',
      patientName: 'Maria Santos',
      orderedByDoctorName: 'Elena Cruz',
      status: 'Completed',
      isSigned: true,
      items: [{ id: 'it-1', testName: 'Complete Blood Count (CBC)', category: 'Hematology' }],
    };
    const cancelledOrder: any = {
      ...completedOrder,
      id: 'lab-cancelled',
      orderNumber: 'LAB-CANCEL',
      status: 'Cancelled',
    };
    const draftOrder: any = {
      ...completedOrder,
      id: 'lab-draft',
      orderNumber: 'LAB-DRAFT',
      status: 'Draft',
      isSigned: false,
    };

    test('renders PDF report & Send Copy via Email on signed completed orders and hides on draft/cancelled orders', () => {
      const html = renderToStaticMarkup(
        React.createElement(DiagnosticLabTab, {
          patient: { id: 'pat-1', email: 'maria@example.com' } as any,
          labOrders: [completedOrder, cancelledOrder, draftOrder],
        })
      );

      expect(html).toContain('data-testid="view-lab-report-lab-completed"');
      expect(html).toContain('data-testid="email-lab-order-lab-completed"');
      expect(html).not.toContain('data-testid="email-lab-order-lab-cancelled"');
      expect(html).not.toContain('data-testid="email-lab-order-lab-draft"');
    });

    test('LabDocumentPreviewModal renders ghost Send Copy via Email beside download for both Report and Requisition', () => {
      const reportHtml = renderToStaticMarkup(
        React.createElement(LabDocumentPreviewModal, {
          visible: true,
          onClose: () => {},
          documentKind: 'Report',
          order: completedOrder,
          patientEmail: 'maria@example.com',
        })
      );
      expect(reportHtml).toContain('data-testid="email-lab-report-modal-btn"');
      expect(reportHtml).toContain('data-testid="download-lab-report-modal-btn"');

      const reqNoEmailHtml = renderToStaticMarkup(
        React.createElement(LabDocumentPreviewModal, {
          visible: true,
          onClose: () => {},
          documentKind: 'Requisition',
          order: completedOrder,
          patientEmail: null,
        })
      );
      expect(reqNoEmailHtml).toContain('data-testid="email-lab-slip-modal-btn"');
      expect(reqNoEmailHtml).toContain('data-testid="lab-doc-no-email-notice"');
      expect(reqNoEmailHtml).toContain(NO_PATIENT_EMAIL_NOTICE);
    });
  });

  describe('6. End-to-End UI Architecture, Design Tokens & Stateless Guards', () => {
    test('Consultations.screen.tsx includes signing dialog toggle, post-sign email card, preview email button, and strict post-sign dispatch', () => {
      const src = readAppFile('navigation/screens/Consultations.screen.tsx');
      expect(src).toContain('sign-dialog-email-docs-switch');
      expect(src).toContain('Email signed document copies to patient after sign-off');
      expect(src).toContain('post-encounter-email-docs-btn');
      expect(src).toContain('signed-card-email-docs-btn');
      expect(src).toContain('preview-modal-email-doc-btn');
      expect(src).toContain('clinicService.emailConsultationDocuments');
      expect(src).toContain('LabDocumentPreviewModal');
      expect(src).toContain('useIsolatedActionState');
    });

    test('Patients.screen.tsx includes ghost email button in Lab Order Slip modal and forwards patientEmail to PrescriptionSlipModal', () => {
      const src = readAppFile('navigation/screens/Patients.screen.tsx');
      expect(src).toContain('email-lab-slip-modal-btn');
      expect(src).toContain('patientEmail={selectedPatient?.email}');
      expect(src).toContain('useIsolatedActionState');
    });

    test('ClinicNotificationsContext.tsx surfaces unseen DocumentEmail callbacks as live toasts and exposes scheduleFastCheck', () => {
      const src = readAppFile('context/ClinicNotificationsContext.tsx');
      expect(src).toContain("n.sourceType === 'DocumentEmail'");
      expect(src).toContain('scheduleFastCheck');
      expect(src).toContain('notify.success');
      expect(src).toContain('notify.error');
    });

    test('zero hardcoded hex colors in new & updated Issue #367 UI components', () => {
      const files = [
        'components/PrescriptionSlipModal.tsx',
        'components/chart/AdministrativeDocumentsTab.tsx',
        'components/chart/LabDocumentPreviewModal.tsx',
        'utils/documentEmailFeedback.ts',
      ];
      const hexRegex = /#[0-9a-fA-F]{3,8}\b/g;
      for (const rel of files) {
        const content = readAppFile(rel);
        expect(content.match(hexRegex)).toBeNull();
      }
      expect(NO_PATIENT_EMAIL_TOOLTIP).toContain('No email address on file');
    });
  });
});
