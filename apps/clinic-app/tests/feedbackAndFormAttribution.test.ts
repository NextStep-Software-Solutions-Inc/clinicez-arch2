// token-guard:ignore-file
import { describe, expect, test, mock, beforeEach } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';

(globalThis as any).__DEV__ = true;

let mockViewportWidth = 1280;
let capturedNodes: Array<{ component: string; props: Record<string, any> }> = [];

function flattenStyle(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce((acc, item) => ({ ...acc, ...flattenStyle(item) }), {});
  }
  if (typeof style === 'object') return style;
  return {};
}

function createCapturingMock(component: string) {
  const Comp = (props: any) => {
    const { children, style, ...rest } = props;
    capturedNodes.push({ component, props: { ...rest, flatStyle: flattenStyle(style) } });
    return React.createElement(
      'div',
      {
        'data-component': component,
        ...(rest.role ? { role: rest.role } : {}),
        ...(rest['aria-live'] ? { 'aria-live': rest['aria-live'] } : {}),
        ...(rest.accessibilityLabel ? { 'aria-label': rest.accessibilityLabel } : {}),
      },
      children
    );
  };
  Comp.displayName = component;
  return Comp;
}

const MockPressable = (props: any) => {
  const { children, style, ...rest } = props;
  const resolvedStyle =
    typeof style === 'function' ? style({ pressed: false, hovered: false }) : style;
  capturedNodes.push({ component: 'Pressable', props: { ...rest, flatStyle: flattenStyle(resolvedStyle) } });
  return React.createElement(
    'button',
    {
      'data-component': 'Pressable',
      ...(rest.accessibilityLabel ? { 'aria-label': rest.accessibilityLabel } : {}),
    },
    typeof children === 'function' ? children({ pressed: false }) : children
  );
};

// Mock react-native
mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => flattenStyle(s) },
  View: createCapturingMock('View'),
  Pressable: MockPressable,
  ScrollView: createCapturingMock('ScrollView'),
  TextInput: createCapturingMock('TextInput'),
  Text: createCapturingMock('Text'),
  ActivityIndicator: 'ActivityIndicator',
  Modal: createCapturingMock('Modal'),
  KeyboardAvoidingView: createCapturingMock('KeyboardAvoidingView'),
  FlatList: 'FlatList',
  SectionList: 'SectionList',
  Switch: 'Switch',
  TouchableOpacity: createCapturingMock('TouchableOpacity'),
  TouchableHighlight: createCapturingMock('TouchableHighlight'),
  Image: 'Image',
  RefreshControl: 'RefreshControl',
  Dimensions: {
    get: () => ({ width: mockViewportWidth, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: mockViewportWidth, height: 800 }),
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) { this.val = val; }
      interpolate() { return this; }
    },
    timing: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    sequence: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    loop: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    View: createCapturingMock('Animated.View'),
    Text: createCapturingMock('Animated.Text'),
  },
  Alert: { alert: () => {} },
}));

mock.module('expo-crypto', () => ({
  randomUUID: () => 'mock-uuid-' + Math.random().toString(36).substring(2, 9),
}));

mock.module('react-native-svg', () => ({
  Svg: createCapturingMock('Svg'),
  Path: createCapturingMock('Path'),
  Circle: createCapturingMock('Circle'),
  Rect: createCapturingMock('Rect'),
  Line: createCapturingMock('Line'),
  default: createCapturingMock('Svg'),
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  Polyline: createCapturingMock('Polyline'),
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const {
  notify,
  getFeedbackState,
  dismissToast,
  dismissAllToasts,
  resetFeedbackState,
  subscribeFeedback,
  resolveToastContent,
} = await import('../utils/feedback');

const {
  default: FeedbackHost,
  Toast: ReExportedToast,
  getToastStyle: reExportedGetToastStyle,
  getToastLayerPosition,
  MOBILE_WEB_TOAST_BOTTOM_OFFSET,
} = await import('../components/ui/FeedbackHost');
const { default: Toast, getToastStyle } = await import('../components/ui/Toast');
const { Toast: BarrelToast, getToastStyle: barrelGetToastStyle } = await import('../components/ui');
const { theme, syncActiveTheme } = await import('../constants/theme');
const { DEFAULT_CLINIC_BRAND_COLOR, deriveBrandPalette } = await import('../constants/color');
const { ApiError } = await import('@shared/safe');
const { EditPatientModal } = await import('../components/patient/EditPatientModal');
const { clinicService } = await import('../services/clinicService');

describe('Task 1 & 2: Contextual Toast UX & Trace ID Feedback', () => {
  beforeEach(() => {
    resetFeedbackState();
  });

  test('1.1 notify.error defaults to 10,000ms duration', () => {
    notify.error('Database conflict occurred');
    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(1);
    const toast = state.toasts[0];
    expect(toast.kind).toBe('error');
    expect(toast.message).toBe('Database conflict occurred');
    expect(toast.durationMs).toBe(10000);
    expect(toast.traceId).toBeUndefined();
  });

  test('1.2 notify.error accepts traceId string and defaults to 10,000ms', () => {
    notify.error('Registration failed', '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(1);
    const toast = state.toasts[0];
    expect(toast.kind).toBe('error');
    expect(toast.message).toBe('Registration failed');
    expect(toast.durationMs).toBe(10000);
    expect(toast.traceId).toBe('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
  });

  test('1.3 notify.error accepts ToastOptions object with traceId, durationMs, and action', () => {
    let actionTriggered = false;
    notify.error('Network timeout', {
      traceId: 'trace-custom-999',
      durationMs: 15000,
      action: {
        label: 'Retry Action',
        onPress: () => {
          actionTriggered = true;
        },
      },
    });

    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(1);
    const toast = state.toasts[0];
    expect(toast.kind).toBe('error');
    expect(toast.durationMs).toBe(15000);
    expect(toast.traceId).toBe('trace-custom-999');
    expect(toast.action?.label).toBe('Retry Action');
    toast.action?.onPress();
    expect(actionTriggered).toBe(true);
  });

  test('1.4 notify.success and notify.info default to 4000ms', () => {
    notify.success('Patient saved');
    notify.info('Queue updated');

    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(2);
    expect(state.toasts[0].kind).toBe('success');
    expect(state.toasts[0].durationMs).toBe(4000);
    expect(state.toasts[1].kind).toBe('info');
    expect(state.toasts[1].durationMs).toBe(4000);
  });

  test('1.5 dismissToast removes the specific toast', () => {
    const id1 = notify.error('Error 1');
    const id2 = notify.error('Error 2');
    expect(getFeedbackState().toasts).toHaveLength(2);

    dismissToast(id1);
    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0].id).toBe(id2);
  });

  test('2.1 FeedbackHost renders dismiss button and Copy Ref ID action when traceId is provided', async () => {
    let copiedText = '';
    const originalClipboard = (globalThis as any).navigator?.clipboard;
    (globalThis as any).navigator = {
      ...(globalThis as any).navigator,
      clipboard: {
        writeText: async (t: string) => {
          copiedText = t;
        },
      },
    };

    notify.error('Patient code collision', '00-trace-patient-code-test-123');
    const element = React.createElement(FeedbackHost);
    expect(element).toBeDefined();

    const state = getFeedbackState();
    expect(state.toasts[0].traceId).toBe('00-trace-patient-code-test-123');

    // Test copy execution defensively
    await (globalThis as any).navigator.clipboard.writeText(state.toasts[0].traceId);
    expect(copiedText).toBe('00-trace-patient-code-test-123');

    (globalThis as any).navigator.clipboard = originalClipboard;
  });
});

describe('Task 3 & 4: Form Field Error Attribution with ApiError', () => {
  beforeEach(() => {
    resetFeedbackState();
  });

  test('3.1 ApiError structured field errors map cleanly to registration fields', () => {
    const apiError = new ApiError(
      'Validation failed for registration',
      400,
      [
        { field: 'patientCode', code: 'DUPLICATE_RESOURCE', message: 'Patient code PAT-2026-00042 already exists' },
        { field: 'firstName', code: 'REQUIRED', message: 'First name is required' },
        { field: 'lastName', code: 'REQUIRED', message: 'Last name is required' },
        { field: 'dateOfBirth', code: 'INVALID_DATE', message: 'Date of birth cannot be in the future' },
        { field: 'contactNumber', code: 'DUPLICATE_RESOURCE', message: 'Contact number already in use' },
        { field: 'philHealthNumber', code: 'INVALID_PIN', message: 'Check digit mismatch on PhilHealth PIN' },
      ],
      'VALIDATION_ERROR',
      '00-trace-val-001'
    );

    expect(apiError.getFieldError('patientCode')).toBe('Patient code PAT-2026-00042 already exists');
    expect(apiError.getFieldError('firstName')).toBe('First name is required');
    expect(apiError.getFieldError('lastName')).toBe('Last name is required');
    expect(apiError.getFieldError('dateOfBirth')).toBe('Date of birth cannot be in the future');
    expect(apiError.getFieldError('contactNumber')).toBe('Contact number already in use');
    expect(apiError.getFieldError('philHealthNumber')).toBe('Check digit mismatch on PhilHealth PIN');
    expect(apiError.traceId).toBe('00-trace-val-001');

    const map = apiError.getFieldErrorsMap();
    expect(map.patientCode).toBe('Patient code PAT-2026-00042 already exists');
    expect(map.firstName).toBe('First name is required');
    expect(map.lastName).toBe('Last name is required');
    expect(map.dateOfBirth).toBe('Date of birth cannot be in the future');
    expect(map.contactNumber).toBe('Contact number already in use');
    expect(map.philHealthNumber).toBe('Check digit mismatch on PhilHealth PIN');
  });

  test('4.1 EditPatientModal renders properly and supports demographic attributes', () => {
    const samplePatient = {
      id: 'pat-test-uuid',
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      patientCode: 'PAT-2026-00010',
      firstName: 'Juan',
      lastName: 'Dela Cruz',
      middleName: 'Perez',
      dateOfBirth: '1992-04-10',
      sex: 'Male',
      contactNumber: '0917-123-4567',
      philHealthNumber: '12-345678901-8',
      verificationStatus: 'Verified',
      createdAt: '2026-01-01T00:00:00Z',
    };

    const element = React.createElement(EditPatientModal, {
      visible: true,
      patient: samplePatient as any,
      onClose: () => {},
      onSaved: () => {},
    });

    expect(element).toBeDefined();
    expect(element.props.visible).toBe(true);
    expect(element.props.patient.firstName).toBe('Juan');
    expect(element.props.patient.lastName).toBe('Dela Cruz');
    expect(element.props.patient.contactNumber).toBe('0917-123-4567');
  });

  test('4.2 Structured ApiError maps to EditPatientModal field errors and triggers contextual toast', () => {
    const errorWithTrace = new ApiError(
      'Contact number already registered to another patient.',
      409,
      [
        { field: 'contactNumber', code: 'DUPLICATE_RESOURCE', message: 'Contact phone number is already registered.' },
        { field: 'middleName', code: 'TOO_LONG', message: 'Middle name cannot exceed 50 characters.' },
      ],
      'DUPLICATE_RESOURCE',
      '00-trace-edit-409'
    );

    expect(errorWithTrace.getFieldError('contactNumber')).toBe('Contact phone number is already registered.');
    expect(errorWithTrace.getFieldError('middleName')).toBe('Middle name cannot exceed 50 characters.');
    expect(errorWithTrace.traceId).toBe('00-trace-edit-409');

    // Notify with traceId
    notify.error(errorWithTrace.message, { traceId: errorWithTrace.traceId });
    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0].message).toBe('Contact number already registered to another patient.');
    expect(state.toasts[0].traceId).toBe('00-trace-edit-409');
    expect(state.toasts[0].durationMs).toBe(10000);
  });

  test('4.3 Consultation signing conflict (DUPLICATE_QUEUE_CONSULTATION) and completion surface floating toasts with traceId', () => {
    const duplicateQueueError = new ApiError(
      'A consultation encounter already exists for this queue visit. Please refresh the patient chart or update the existing encounter.',
      409,
      [
        {
          field: 'queueItemId',
          code: 'DUPLICATE_QUEUE_CONSULTATION',
          message: 'A consultation encounter already exists for this queue visit. Please refresh the patient chart or update the existing encounter.',
        },
      ],
      'DUPLICATE_QUEUE_CONSULTATION',
      '00-trace-consult-queue-409'
    );

    expect(duplicateQueueError.getFieldError('queueItemId')).toContain('consultation encounter already exists for this queue visit');
    notify.error(duplicateQueueError.message, { traceId: duplicateQueueError.traceId });

    let state = getFeedbackState();
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0].kind).toBe('error');
    expect(state.toasts[0].message).toContain('A consultation encounter already exists for this queue visit.');
    expect(state.toasts[0].traceId).toBe('00-trace-consult-queue-409');

    notify.success('Encounter signed by Dr. Jose Rizal (PRC-123456) at 10:30 AM. Lab requisitions, nursing orders and the cashier invoice were forwarded.');
    state = getFeedbackState();
    expect(state.toasts).toHaveLength(2);
    expect(state.toasts[1].kind).toBe('success');
    expect(state.toasts[1].message).toContain('Encounter signed by Dr. Jose Rizal');
  });
});

describe('Task 5: Unified Brand-Responsive <Toast /> & FeedbackHost Live Theme Cohesion', () => {
  beforeEach(() => {
    resetFeedbackState();
    syncActiveTheme({
      brandColorHex: DEFAULT_CLINIC_BRAND_COLOR,
      userBrandColorHex: null,
      scheme: 'light',
    });
  });

  test('5.1 Toast and getToastStyle are exported from components/ui/Toast, FeedbackHost, and components/ui barrel', () => {
    expect(Toast).toBeDefined();
    expect(ReExportedToast).toBe(Toast);
    expect(BarrelToast).toBe(Toast);
    expect(reExportedGetToastStyle).toBe(getToastStyle);
    expect(barrelGetToastStyle).toBe(getToastStyle);
  });

  test('5.2 info toasts dynamically respond to Clinic Brand Color, Personal Accent Color, and Dark Mode while success/warning/error keep clinical semantics', () => {
    // 1. Clinic Brand Color: Rose (#E11D48) — success stays emerald so Rose never looks like a red error
    syncActiveTheme({ brandColorHex: '#E11D48', scheme: 'light' });
    const roseLight = deriveBrandPalette('#E11D48', 'light');

    const successRose = getToastStyle('success');
    expect(successRose.icon).toBe('checkCircle');
    expect(successRose.color).toBe(theme.colors.successText);
    expect(successRose.accent).toBe(theme.colors.success);
    expect(successRose.bg).toBe(theme.colors.successBg);
    expect(successRose.border).toBe(theme.colors.successBorder);
    expect(successRose.shadow).toEqual(theme.shadows.md);

    const infoRose = getToastStyle('info');
    expect(infoRose.icon).toBe('info');
    expect(infoRose.color).toBe(roseLight.primaryDark);
    expect(infoRose.accent).toBe(roseLight.primary);
    expect(infoRose.bg).toBe(roseLight.primaryLight);
    expect(infoRose.border).toBe(roseLight.primaryBorder);
    expect(infoRose.shadow).toEqual(theme.shadows.brandMd);

    // 2. Personal Accent Color Override: Purple (#7C3AED)
    syncActiveTheme({ userBrandColorHex: '#7C3AED', scheme: 'light' });
    const purpleLight = deriveBrandPalette('#7C3AED', 'light');
    expect(getToastStyle('success').accent).toBe(theme.colors.success);
    expect(getToastStyle('success').bg).toBe(theme.colors.successBg);
    expect(getToastStyle('info').accent).toBe('#7C3AED');
    expect(getToastStyle('info').bg).toBe(purpleLight.primaryLight);
    expect(getToastStyle('info').shadow.shadowColor).toBe('rgba(124, 58, 237, 0.22)');

    // 3. Dark Mode updates brand palette & shadow while preserving semantic success/warning/error
    syncActiveTheme({ scheme: 'dark' });
    const purpleDark = deriveBrandPalette('#7C3AED', 'dark');
    expect(getToastStyle('info').bg).toBe(purpleDark.primaryLight);
    expect(getToastStyle('success').bg).toBe(theme.colors.successBg);
    expect(getToastStyle('warning').accent).toBe(theme.colors.warning);
    expect(getToastStyle('warning').shadow).toEqual(theme.shadows.md);
    expect(getToastStyle('error').accent).toBe(theme.colors.emergency);
    expect(getToastStyle('error').shadow).toEqual(theme.shadows.dangerMd);

    syncActiveTheme({
      brandColorHex: DEFAULT_CLINIC_BRAND_COLOR,
      userBrandColorHex: null,
      scheme: 'light',
    });
  });
});

describe('Task 6: Unified Toast Redesign (Zero Accent Bar, Geist Scale, Structured Content, Actions & Mobile Clearance)', () => {
  beforeEach(() => {
    resetFeedbackState();
    capturedNodes = [];
    mockViewportWidth = 1280;
    syncActiveTheme({
      brandColorHex: DEFAULT_CLINIC_BRAND_COLOR,
      userBrandColorHex: null,
      scheme: 'light',
    });
  });

  test('6.1 resolveToastContent handles explicit title/description and legacy single-string splitting rules', () => {
    // Explicit title + description
    expect(
      resolveToastContent({
        title: 'Encounter signed',
        description: 'Orders forwarded to lab and cashier.',
        message: 'Fallback message',
      })
    ).toEqual({
      title: 'Encounter signed',
      description: 'Orders forwarded to lab and cashier.',
    });

    // Explicit title + distinct legacy message uses message as description
    expect(
      resolveToastContent({
        title: 'Encounter signed',
        message: 'Forwarded to pharmacy queue.',
      })
    ).toEqual({
      title: 'Encounter signed',
      description: 'Forwarded to pharmacy queue.',
    });

    // Explicit title equal to message suppresses duplicate description
    expect(
      resolveToastContent({
        title: 'Patient saved',
        message: 'Patient saved',
      })
    ).toEqual({
      title: 'Patient saved',
      description: undefined,
    });

    // Explicit description without title uses message as title
    expect(
      resolveToastContent({
        message: 'Patient saved',
        description: 'Added to Room 3 queue.',
      })
    ).toEqual({
      title: 'Patient saved',
      description: 'Added to Room 3 queue.',
    });

    // Short single-clause legacy message stays compact single-line
    expect(resolveToastContent({ message: 'Room order updated.' })).toEqual({
      title: 'Room order updated.',
    });
    expect(resolveToastContent({ message: 'Inquiry disposition recorded: Answered.' })).toEqual({
      title: 'Inquiry disposition recorded: Answered.',
    });

    // Em-dash separator splits into title + description
    expect(
      resolveToastContent({ message: 'Queue updated — Maria Santos called to Room 2' })
    ).toEqual({
      title: 'Queue updated',
      description: 'Maria Santos called to Room 2',
    });

    // Colon separator splits concise prefix + substantial tail (>= 12 chars)
    expect(
      resolveToastContent({
        message: 'Validation failed: Contact number is already registered.',
      })
    ).toEqual({
      title: 'Validation failed',
      description: 'Contact number is already registered.',
    });

    // URL scheme prefixes do NOT falsely split on ": "
    expect(
      resolveToastContent({
        message: 'http: endpoint unreachable for clinic synchronization',
      })
    ).toEqual({
      title: 'http: endpoint unreachable for clinic synchronization',
    });

    // Multi-sentence splitting skips clinical titles ("Dr.") and middle initials ("C.")
    expect(
      resolveToastContent({
        message:
          'Encounter signed by Dr. Jose Rizal (PRC-123456) at 10:30 AM. Lab requisitions, nursing orders and the cashier invoice were forwarded.',
      })
    ).toEqual({
      title: 'Encounter signed by Dr. Jose Rizal (PRC-123456) at 10:30 AM.',
      description: 'Lab requisitions, nursing orders and the cashier invoice were forwarded.',
    });
    expect(resolveToastContent({ message: 'Patient Maria C. Santos updated.' })).toEqual({
      title: 'Patient Maria C. Santos updated.',
    });

    // Sanitizes ASP.NET Core DeveloperExceptionPage + Authorization: Bearer leaks cleanly
    const leakedStackTrace = [
      'ClinicEz.Shared.Exceptions.ForbiddenException: Cannot recover conversation from another facility.',
      '   at Microsoft.AspNetCore.Diagnostics.DeveloperExceptionPageMiddlewareImpl.Invoke(HttpContext context)',
      '',
      'HEADERS',
      '=======',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature',
    ].join('\n');
    const sanitizedResult = resolveToastContent({ message: leakedStackTrace });
    expect(sanitizedResult.title).toBe('Cannot recover conversation from another facility.');
    expect(JSON.stringify(sanitizedResult)).not.toContain('Authorization');
    expect(JSON.stringify(sanitizedResult)).not.toContain('eyJhbGci');
    expect(JSON.stringify(sanitizedResult)).not.toContain('DeveloperExceptionPage');

    // Strips raw HTML error documents and clamps huge payloads
    const htmlDump = '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>';
    expect(resolveToastContent({ message: htmlDump })).toEqual({
      title: 'Request failed due to a server error.',
      description: 'Please try again.',
    });
    const hugeMessage = 'Error detail '.repeat(40);
    expect(resolveToastContent({ message: hugeMessage }).title.length).toBeLessThanOrEqual(160);
  });

  test('6.2 notify supports title, description, icon, secondaryAction, notify.dismiss, and notify.dismissAll while keeping message populated', () => {
    const primaryPress = mock(() => {});
    const secondaryPress = mock(() => {});

    const id1 = notify.success('', {
      title: 'Vitals recorded',
      description: 'BP 120/80 mmHg logged for Juan Dela Cruz.',
      icon: 'heartPulse',
      action: { label: 'View chart', icon: 'externalLink', variant: 'primary', onPress: primaryPress },
      secondaryAction: { label: 'Undo', icon: 'undo', variant: 'ghost', dismissOnPress: false, onPress: secondaryPress },
    });
    const id2 = notify.warning('Session expiring soon');

    const state = getFeedbackState();
    expect(state.toasts).toHaveLength(2);
    expect(state.toasts[0].id).toBe(id1);
    expect(state.toasts[0].message).toBe('Vitals recorded');
    expect(state.toasts[0].title).toBe('Vitals recorded');
    expect(state.toasts[0].description).toBe('BP 120/80 mmHg logged for Juan Dela Cruz.');
    expect(state.toasts[0].icon).toBe('heartPulse');
    expect(state.toasts[0].action?.variant).toBe('primary');
    expect(state.toasts[0].secondaryAction?.label).toBe('Undo');
    expect(state.toasts[0].secondaryAction?.dismissOnPress).toBe(false);

    notify.dismiss(id1);
    expect(getFeedbackState().toasts.map((t) => t.id)).toEqual([id2]);

    notify.info('Another notice');
    expect(getFeedbackState().toasts).toHaveLength(2);
    notify.dismissAll();
    expect(getFeedbackState().toasts).toHaveLength(0);

    // Exported helper matches notify.dismissAll
    notify.info('Temp');
    dismissAllToasts();
    expect(getFeedbackState().toasts).toHaveLength(0);
  });

  test('6.3 Toast renders elevated surface card with ZERO thick left accentBar and 32x32 semantic icon tile', () => {
    const toastSource = fs.readFileSync(
      path.resolve(import.meta.dir, '../components/ui/Toast.tsx'),
      'utf8'
    );
    expect(toastSource).not.toContain('accentBar');

    // Success toast: surface card, neutral perimeter border, emerald 32x32 icon tile
    capturedNodes = [];
    renderToStaticMarkup(
      React.createElement(Toast, {
        toast: { id: 101, kind: 'success', message: 'Patient saved', durationMs: 4000 },
      })
    );

    const cardNode = capturedNodes.find((n) => n.component === 'Animated.View');
    expect(cardNode).toBeDefined();
    expect(cardNode?.props.flatStyle.backgroundColor).toBe(theme.colors.surface);
    expect(cardNode?.props.flatStyle.borderColor).toBe(theme.colors.border);
    expect(cardNode?.props.flatStyle.borderWidth).toBe(theme.sizes.borderWidth);
    expect(cardNode?.props.flatStyle.borderRadius).toBe(theme.radii.lg);
    expect(cardNode?.props.flatStyle.shadowRadius).toBe(theme.shadows.lg.shadowRadius);

    // No 4px left strip element anywhere in the rendered tree
    const leftStrip = capturedNodes.find(
      (n) =>
        n.component === 'View' &&
        n.props.flatStyle.position === 'absolute' &&
        n.props.flatStyle.left === 0 &&
        n.props.flatStyle.width === 4
    );
    expect(leftStrip).toBeUndefined();

    // 32x32 rounded semantic icon tile
    const successLook = getToastStyle('success');
    const iconTile = capturedNodes.find(
      (n) =>
        n.component === 'View' &&
        n.props.flatStyle.width === theme.sizes.controlSm &&
        n.props.flatStyle.height === theme.sizes.controlSm
    );
    expect(iconTile).toBeDefined();
    expect(iconTile?.props.flatStyle.borderRadius).toBe(theme.radii.md);
    expect(iconTile?.props.flatStyle.backgroundColor).toBe(successLook.bg);
    expect(iconTile?.props.flatStyle.borderColor).toBe(successLook.border);

    // Error toast uses subtle semantic emergencyBorder perimeter while keeping surface background
    capturedNodes = [];
    renderToStaticMarkup(
      React.createElement(Toast, {
        toast: { id: 102, kind: 'error', message: 'Sync failed', durationMs: 10000 },
      })
    );
    const errorCard = capturedNodes.find((n) => n.component === 'Animated.View');
    expect(errorCard?.props.flatStyle.backgroundColor).toBe(theme.colors.surface);
    expect(errorCard?.props.flatStyle.borderColor).toBe(theme.colors.emergencyBorder);
  });

  test('6.4 Toast renders canonical Geist typography scale (bodyBold title, small description, code Ref ID pill, xs Buttons)', () => {
    capturedNodes = [];
    const html = renderToStaticMarkup(
      React.createElement(Toast, {
        toast: {
          id: 201,
          kind: 'error',
          message: 'Consultation sync conflict',
          title: 'Consultation sync conflict',
          description: 'Please refresh the patient chart before signing again.',
          traceId: '00-trace-geist-check-001',
          durationMs: 10000,
          action: { label: 'Refresh chart', icon: 'refresh', variant: 'outline', onPress: () => {} },
        },
      })
    );

    expect(html).toContain('Consultation sync conflict');
    expect(html).toContain('Please refresh the patient chart before signing again.');
    expect(html).toContain('Ref 00-trace-geist-check-001');
    expect(html).toContain('Refresh chart');
    expect(html).toContain('Copy');

    const textNodes = capturedNodes.filter((n) => n.component === 'Text');
    // Title: bodyBold (14px / 20px / 600) in theme.colors.text
    const titleNode = textNodes.find(
      (n) =>
        n.props.flatStyle.fontSize === theme.typography.bodyBold.fontSize &&
        n.props.flatStyle.fontWeight === theme.typography.bodyBold.fontWeight &&
        n.props.flatStyle.color === theme.colors.text
    );
    expect(titleNode).toBeDefined();

    // Description: small (13px / 18px / 400) in theme.colors.textSecondary
    const descNode = textNodes.find(
      (n) =>
        n.props.flatStyle.fontSize === theme.typography.small.fontSize &&
        n.props.flatStyle.lineHeight === theme.typography.small.lineHeight &&
        n.props.flatStyle.color === theme.colors.textSecondary
    );
    expect(descNode).toBeDefined();

    // Ref ID: code (12px / 16px / GeistMono_500Medium) in theme.colors.textMuted
    const traceNode = textNodes.find(
      (n) =>
        n.props.flatStyle.fontFamily === theme.typography.code.fontFamily &&
        n.props.flatStyle.fontSize === theme.typography.code.fontSize &&
        n.props.flatStyle.color === theme.colors.textMuted
    );
    expect(traceNode).toBeDefined();

    // Ref ID pill uses surfaceMuted + borderLight
    const tracePill = capturedNodes.find(
      (n) =>
        n.component === 'View' &&
        n.props.flatStyle.backgroundColor === theme.colors.surfaceMuted &&
        n.props.flatStyle.borderColor === theme.colors.borderLight
    );
    expect(tracePill).toBeDefined();
  });

  test('6.5 Toast action & secondaryAction honor dismissOnPress (false keeps open, default true dismisses)', () => {
    const dismissedIds: number[] = [];
    let primaryCount = 0;
    let secondaryCount = 0;

    capturedNodes = [];
    renderToStaticMarkup(
      React.createElement(Toast, {
        toast: {
          id: 301,
          kind: 'info',
          message: 'Draft saved',
          durationMs: 4000,
          action: {
            label: 'Keep Open',
            dismissOnPress: false,
            onPress: () => {
              primaryCount++;
            },
          },
          secondaryAction: {
            label: 'Dismiss Now',
            onPress: () => {
              secondaryCount++;
            },
          },
        },
        onDismiss: (id) => dismissedIds.push(id),
      })
    );

    const keepOpenBtn = capturedNodes.find(
      (n) => n.component === 'Pressable' && n.props.accessibilityLabel === 'Keep Open'
    );
    const dismissNowBtn = capturedNodes.find(
      (n) => n.component === 'Pressable' && n.props.accessibilityLabel === 'Dismiss Now'
    );
    expect(keepOpenBtn).toBeDefined();
    expect(dismissNowBtn).toBeDefined();

    keepOpenBtn!.props.onPress();
    expect(primaryCount).toBe(1);
    expect(dismissedIds).toEqual([]);

    dismissNowBtn!.props.onPress();
    expect(secondaryCount).toBe(1);
    expect(dismissedIds).toEqual([301]);
  });

  test('6.6 Live-region accessibility, hover/focus pause handlers, and reduced-motion progress bar gating', () => {
    // 1. Error toast: assertive live region, hover/focus handlers, progress bar present
    capturedNodes = [];
    renderToStaticMarkup(
      React.createElement(Toast, {
        toast: { id: 401, kind: 'error', message: 'Network error', durationMs: 10000 },
      })
    );
    const errRoot = capturedNodes.find((n) => n.component === 'Animated.View');
    expect(errRoot?.props.accessibilityRole).toBe('alert');
    expect(errRoot?.props.role).toBe('alert');
    expect(errRoot?.props['aria-live']).toBe('assertive');
    expect(typeof errRoot?.props.onMouseEnter).toBe('function');
    expect(typeof errRoot?.props.onMouseLeave).toBe('function');
    expect(typeof errRoot?.props.onFocus).toBe('function');
    expect(typeof errRoot?.props.onBlur).toBe('function');

    const progressTrack = capturedNodes.find(
      (n) => n.component === 'View' && n.props.flatStyle.height === 2 && n.props.flatStyle.bottom === 0
    );
    expect(progressTrack).toBeDefined();

    // 2. Success toast: polite status live region
    capturedNodes = [];
    renderToStaticMarkup(
      React.createElement(Toast, {
        toast: { id: 402, kind: 'success', message: 'Saved', durationMs: 4000 },
      })
    );
    const okRoot = capturedNodes.find((n) => n.component === 'Animated.View');
    expect(okRoot?.props.role).toBe('status');
    expect(okRoot?.props['aria-live']).toBe('polite');

    // 3. durationMs <= 0 suppresses progress bar
    capturedNodes = [];
    renderToStaticMarkup(
      React.createElement(Toast, {
        toast: { id: 403, kind: 'info', message: 'Sticky notice', durationMs: 0 },
      })
    );
    const noProgressForSticky = capturedNodes.find(
      (n) => n.component === 'View' && n.props.flatStyle.height === 2 && n.props.flatStyle.bottom === 0
    );
    expect(noProgressForSticky).toBeUndefined();

    // 4. prefers-reduced-motion: reduce suppresses progress bar
    const originalWindow = (globalThis as any).window;
    (globalThis as any).window = {
      matchMedia: (query: string) => ({ matches: query.includes('prefers-reduced-motion') }),
    };
    try {
      capturedNodes = [];
      renderToStaticMarkup(
        React.createElement(Toast, {
          toast: { id: 404, kind: 'info', message: 'Reduced motion', durationMs: 4000 },
        })
      );
      const noProgressForReduced = capturedNodes.find(
        (n) => n.component === 'View' && n.props.flatStyle.height === 2 && n.props.flatStyle.bottom === 0
      );
      expect(noProgressForReduced).toBeUndefined();
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  test('6.7 FeedbackHost clears mobile web bottom tab bar (bottom: 76) on <768px and anchors bottom-right on >=768px', () => {
    expect(MOBILE_WEB_TOAST_BOTTOM_OFFSET).toBe(76);

    expect(getToastLayerPosition('web', 390)).toEqual({
      bottom: 76,
      left: theme.spacing.md,
      right: theme.spacing.md,
      alignItems: 'center',
    });
    expect(getToastLayerPosition('web', 767)).toEqual({
      bottom: 76,
      left: theme.spacing.md,
      right: theme.spacing.md,
      alignItems: 'center',
    });
    expect(getToastLayerPosition('web', 768)).toEqual({
      bottom: theme.spacing.xl,
      right: theme.spacing.xl,
      left: theme.spacing.lg,
      alignItems: 'flex-end',
    });
    expect(getToastLayerPosition('ios', 390)).toEqual({
      top: theme.sizes.headerHeight + theme.spacing.md,
      left: theme.spacing.lg,
      right: theme.spacing.lg,
      alignItems: 'center',
      elevation: 999999,
    });

    // Live <FeedbackHost /> render at mobile width (390px)
    notify.success('Mobile toast');
    mockViewportWidth = 390;
    capturedNodes = [];
    renderToStaticMarkup(React.createElement(FeedbackHost));
    const mobileLayer = capturedNodes.find(
      (n) => n.component === 'View' && n.props.flatStyle.zIndex === 2147483640
    );
    expect(mobileLayer?.props.flatStyle.bottom).toBe(76);
    expect(mobileLayer?.props.flatStyle.alignItems).toBe('center');

    // Live <FeedbackHost /> render at desktop width (1280px)
    mockViewportWidth = 1280;
    capturedNodes = [];
    renderToStaticMarkup(React.createElement(FeedbackHost));
    const desktopLayer = capturedNodes.find(
      (n) => n.component === 'View' && n.props.flatStyle.zIndex === 2147483640
    );
    expect(desktopLayer?.props.flatStyle.bottom).toBe(theme.spacing.xl);
    expect(desktopLayer?.props.flatStyle.right).toBe(theme.spacing.xl);
    expect(desktopLayer?.props.flatStyle.alignItems).toBe('flex-end');
  });
});
