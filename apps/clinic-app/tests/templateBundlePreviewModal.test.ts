// token-guard:ignore-file
import { describe, expect, test, mock, beforeEach } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

let capturedPressables: Array<{ testID?: string; ariaLabel?: string; title?: string; onPress?: () => void }> = [];

const createMockComponent = (name: string) => {
  const Comp = ({
    children,
    testID,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    title,
    subtitle,
    visible,
    disabled,
    onPress,
  }: any) => {
    if (name === 'Modal' && visible === false) return null;
    if (name === 'Pressable' && typeof onPress === 'function') {
      capturedPressables.push({
        testID,
        ariaLabel: accessibilityLabel,
        title,
        onPress,
      });
    }
    return React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(accessibilityState?.disabled || disabled ? { 'data-disabled': 'true' } : {}),
        ...(title ? { 'data-title': title } : {}),
        ...(subtitle ? { 'data-subtitle': subtitle } : {}),
        onClick: onPress,
      },
      title,
      subtitle,
      children
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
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
  RefreshControl: createMockComponent('RefreshControl'),
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Alert: { alert: () => {} },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) {
        this.val = val;
      }
      interpolate() {
        return this;
      }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
}));

mock.module('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  Line: 'Line',
  Polyline: 'Polyline',
  Polygon: 'Polygon',
  G: ({ children }: any) => children,
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  Text: ({ children }: any) => children,
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));
mock.module('@expo-google-fonts/geist', () => ({
  useFonts: () => [true],
}));
mock.module('@expo-google-fonts/geist-mono', () => ({
  useFonts: () => [true],
}));

let lastApiCall: { method: string; url: string; data?: any } | null = null;
let mockApiResponse: any = null;
let mockApiError: any = null;

mock.module('../services/apiClient', () => ({
  clinicApiClient: {
    get: async (url: string) => {
      lastApiCall = { method: 'GET', url };
      if (mockApiError) return [null, mockApiError];
      return [mockApiResponse, null];
    },
    post: async (url: string, data?: any) => {
      lastApiCall = { method: 'POST', url, data };
      if (mockApiError) return [null, mockApiError];
      return [mockApiResponse, null];
    },
    put: async (url: string, data?: any) => {
      lastApiCall = { method: 'PUT', url, data };
      if (mockApiError) return [null, mockApiError];
      return [mockApiResponse, null];
    },
    delete: async (url: string) => {
      lastApiCall = { method: 'DELETE', url };
      if (mockApiError) return [null, mockApiError];
      return [mockApiResponse ?? true, null];
    },
  },
  clinicApiUrl: (p: string) => `http://localhost:5000/api/v1${p}`,
  clinicApiV1Url: (p: string) => `http://localhost:5000/api/v1${p}`,
}));

const {
  clinicService,
  resolveBackendTemplateKey,
} = await import('../services/clinicService');
import type { CustomFieldTemplateDto } from '../services/clinicService';
const {
  formatRuleBadgeLabel,
  parseConditionalOptions,
  parseCustomFieldOptions,
  parseVisibilityRule,
  sortCustomFieldsByDisplayOrder,
} = await import('../components/settings/custom-fields/fieldModalValidation');
const {
  default: QuestionSetTemplatesCard,
  TEMPLATE_BUNDLES,
} = await import('../components/settings/custom-fields/QuestionSetTemplatesCard');
const {
  default: TemplateBundlePreviewModal,
} = await import('../components/settings/custom-fields/TemplateBundlePreviewModal');
const { default: CustomFieldsTab } = await import('../components/settings/CustomFieldsTab');

function findReactElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<any>) => boolean
): React.ReactElement<any>[] {
  const results: React.ReactElement<any>[] = [];
  const visit = (current: any) => {
    if (!current) return;
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    if (React.isValidElement<any>(current)) {
      if (predicate(current)) {
        results.push(current);
      }
      if (current.props) {
        visit(current.props.children);
        visit(current.props.footer);
        visit(current.props.headerExtra);
      }
    }
  };
  visit(node);
  return results;
}

const UNIVERSITY_TEMPLATE: CustomFieldTemplateDto = {
  key: 'university_ustp',
  name: 'University / School Clinic',
  description:
    'Standard higher education health services template with affiliation branching and cascading College/Program dropdowns.',
  entityType: 'Patient',
  fieldCount: 4,
  fields: [
    // Intentionally unsorted to verify displayOrder sorting
    {
      fieldKey: 'program',
      label: 'Degree / Academic Program',
      dataType: 'Select',
      category: 'Student',
      isRequired: true,
      displayOrder: 4,
      optionsJson: '[]',
      placeholder: 'Select academic program',
      visibilityRuleJson: JSON.stringify({
        source: 'custom_field',
        field: 'affiliation',
        operator: 'equals',
        value: 'Student',
      }),
      conditionalOptionsJson: JSON.stringify({
        parentField: 'college',
        mapping: {
          'College of Engineering': ['BS Civil Engineering', 'BS Electrical Engineering'],
          'College of Computing': ['BS Information Technology', 'BS Computer Science'],
        },
        defaultOptions: ['Undecided'],
      }),
    },
    {
      fieldKey: 'affiliation',
      label: 'Affiliation',
      dataType: 'Select',
      category: 'Institutional',
      isRequired: true,
      displayOrder: 1,
      optionsJson: JSON.stringify(['Student', 'Employee/Faculty', 'Dependent', 'Guest']),
      placeholder: 'Select institutional affiliation',
      visibilityRuleJson: null,
      conditionalOptionsJson: null,
    },
    {
      fieldKey: 'student_id',
      label: 'Student ID / LRN',
      dataType: 'Text',
      category: 'Student',
      isRequired: true,
      displayOrder: 2,
      optionsJson: null,
      placeholder: 'e.g. 2026-00412',
      visibilityRuleJson: JSON.stringify({
        source: 'custom_field',
        field: 'affiliation',
        operator: 'equals',
        value: 'Student',
      }),
      conditionalOptionsJson: null,
    },
    {
      fieldKey: 'last_exam_date',
      label: 'Last Campus Health Exam',
      dataType: 'Date',
      category: 'Clinical',
      isRequired: false,
      displayOrder: 3,
      optionsJson: null,
      placeholder:
        'Provide the date of your most recent university medical clearance or physical examination completed within the last twelve months',
      visibilityRuleJson: null,
      conditionalOptionsJson: null,
      boundaryMode: 'pastOrToday',
    },
  ],
};

const DEMOGRAPHICS_TEMPLATE: CustomFieldTemplateDto = {
  key: 'general_demographics',
  name: 'General Clinical Demographics',
  description: 'Extended clinical intake demographics covering faith affiliation and spouse contact.',
  entityType: 'Patient',
  fieldCount: 2,
  fields: [
    {
      fieldKey: 'has_allergies_flag',
      label: 'Has Known Drug Allergies',
      dataType: 'Boolean',
      category: 'Demographics',
      isRequired: false,
      displayOrder: 1,
      optionsJson: null,
      placeholder: null,
      visibilityRuleJson: null,
      conditionalOptionsJson: null,
    },
    {
      fieldKey: 'spouse_information',
      label: 'Spouse Full Name & Contact',
      dataType: 'Text',
      category: 'Demographics',
      isRequired: false,
      displayOrder: 2,
      optionsJson: null,
      placeholder: 'e.g. Juan Dela Cruz (0917-555-1234)',
      visibilityRuleJson: JSON.stringify({
        source: 'static',
        field: 'civilStatus',
        operator: 'equals',
        value: 'Married',
      }),
      conditionalOptionsJson: null,
    },
  ],
};

describe('Issue #319: Template key normalization & service contract', () => {
  beforeEach(() => {
    lastApiCall = null;
    mockApiResponse = null;
    mockApiError = null;
  });

  test('resolveBackendTemplateKey normalizes all UI and backend aliases', () => {
    expect(resolveBackendTemplateKey('intake')).toBe('patient_intake_contacts');
    expect(resolveBackendTemplateKey('contacts')).toBe('patient_intake_contacts');
    expect(resolveBackendTemplateKey('address_emergency')).toBe('patient_intake_contacts');
    expect(resolveBackendTemplateKey('patient_intake_contacts')).toBe('patient_intake_contacts');

    expect(resolveBackendTemplateKey('university')).toBe('university_ustp');
    expect(resolveBackendTemplateKey('USTP')).toBe('university_ustp');
    expect(resolveBackendTemplateKey('school_clinic')).toBe('university_ustp');
    expect(resolveBackendTemplateKey('university_ustp')).toBe('university_ustp');

    expect(resolveBackendTemplateKey('workplace')).toBe('workplace_corporate');
    expect(resolveBackendTemplateKey('corporate')).toBe('workplace_corporate');
    expect(resolveBackendTemplateKey('workplace_corporate')).toBe('workplace_corporate');

    expect(resolveBackendTemplateKey('demographics')).toBe('general_demographics');
    expect(resolveBackendTemplateKey('general')).toBe('general_demographics');
    expect(resolveBackendTemplateKey('general_demographics')).toBe('general_demographics');

    expect(resolveBackendTemplateKey('address')).toBe('patient_intake_address');
    expect(resolveBackendTemplateKey('emergency')).toBe('patient_intake_emergency');
    expect(resolveBackendTemplateKey('custom_bundle')).toBe('custom_bundle');
  });

  test('getCustomFieldTemplates fetches typed CustomFieldTemplateDto list', async () => {
    mockApiResponse = [UNIVERSITY_TEMPLATE, DEMOGRAPHICS_TEMPLATE];
    const [templates, err] = await clinicService.getCustomFieldTemplates('ClinicPatient');

    expect(err).toBeNull();
    expect(lastApiCall).toEqual({
      method: 'GET',
      url: '/custom-fields/templates?entityType=ClinicPatient',
    });
    expect(templates).toHaveLength(2);
    expect(templates?.[0].key).toBe('university_ustp');
    expect(templates?.[0].fields[0].fieldKey).toBe('program');
  });
});

describe('Issue #319: Shared custom field JSON parsing & sorting helpers', () => {
  test('parseCustomFieldOptions handles valid, empty, and malformed JSON safely', () => {
    expect(parseCustomFieldOptions('["A", " B ", "", 42]')).toEqual(['A', 'B', '42']);
    expect(parseCustomFieldOptions('[]')).toEqual([]);
    expect(parseCustomFieldOptions(null)).toEqual([]);
    expect(parseCustomFieldOptions('{not-json')).toEqual([]);
    expect(parseCustomFieldOptions('{"a": 1}')).toEqual([]);
  });

  test('parseVisibilityRule handles standard, static, legacy, and malformed payloads', () => {
    expect(
      parseVisibilityRule('{"source":"static","field":"civilStatus","operator":"equals","value":"Married"}')
    ).toEqual({
      source: 'static',
      field: 'civilStatus',
      operator: 'equals',
      value: 'Married',
    });

    expect(
      parseVisibilityRule('{"parentFieldKey":"affiliation","operator":"not_empty"}')
    ).toEqual({
      source: 'custom_field',
      field: 'affiliation',
      operator: 'not_empty',
      value: undefined,
    });

    expect(parseVisibilityRule('{corrupt')).toBeNull();
    expect(parseVisibilityRule('{}')).toBeNull();
    expect(parseVisibilityRule(null)).toBeNull();
  });

  test('parseConditionalOptions handles mapping, defaultOptions, legacy keys, and malformed JSON', () => {
    expect(
      parseConditionalOptions(
        '{"parentField":"college","mapping":{"Eng":["CE","EE"]},"defaultOptions":["Other"]}'
      )
    ).toEqual({
      parentField: 'college',
      mapping: { Eng: ['CE', 'EE'] },
      defaultOptions: ['Other'],
    });

    expect(
      parseConditionalOptions('{"parentFieldKey":"dept","optionsMap":{"IT":"Dev"}}')
    ).toEqual({
      parentField: 'dept',
      mapping: { IT: ['Dev'] },
      defaultOptions: [],
    });

    expect(parseConditionalOptions('{corrupt')).toBeNull();
    expect(parseConditionalOptions('{}')).toBeNull();
  });

  test('sortCustomFieldsByDisplayOrder sorts ascending without mutating source array', () => {
    const sorted = sortCustomFieldsByDisplayOrder(UNIVERSITY_TEMPLATE.fields);
    expect(sorted.map((f) => f.fieldKey)).toEqual([
      'affiliation',
      'student_id',
      'last_exam_date',
      'program',
    ]);
    // Original array remains untouched
    expect(UNIVERSITY_TEMPLATE.fields[0].fieldKey).toBe('program');
  });

  test('formatRuleBadgeLabel works directly on CustomFieldTemplateFieldDto arrays', () => {
    const boolRule = {
      source: 'custom_field' as const,
      field: 'has_allergies_flag',
      operator: 'equals' as const,
      value: 'true',
    };
    expect(formatRuleBadgeLabel(boolRule, DEMOGRAPHICS_TEMPLATE.fields)).toBe(
      "If has_allergies_flag is 'Yes'"
    );

    const staticRule = parseVisibilityRule(DEMOGRAPHICS_TEMPLATE.fields[1].visibilityRuleJson)!;
    expect(formatRuleBadgeLabel(staticRule, DEMOGRAPHICS_TEMPLATE.fields)).toBe(
      "If civilStatus is 'Married'"
    );
  });
});

describe('Issue #319: QuestionSetTemplatesCard Preview & Install Actions', () => {
  test('renders Preview and Add Question Set buttons for every bundle with dynamic counts', () => {
    const previewed: string[] = [];
    const installed: string[] = [];

    const markup = renderToStaticMarkup(
      React.createElement(QuestionSetTemplatesCard, {
        expanded: true,
        onToggleExpanded: () => {},
        installingBundle: null,
        onInstallBundle: (key) => installed.push(key),
        onPreviewBundle: (bundle) => previewed.push(bundle.key),
        templatesByKey: {
          university_ustp: UNIVERSITY_TEMPLATE,
          general_demographics: {
            ...DEMOGRAPHICS_TEMPLATE,
            fieldCount: 1,
          },
        },
      })
    );

    for (const bundle of TEMPLATE_BUNDLES) {
      expect(markup).toContain(bundle.title.replace(/&/g, '&amp;'));
      expect(markup).toContain(`data-testid="preview-question-set-${bundle.key}"`);
      expect(markup).toContain(`data-testid="install-question-set-${bundle.key}"`);
    }

    // Dynamic backend fieldCount overrides static fallback badge and synchronizes subtitle prefix
    expect(markup).toContain('4 Questions · Student or employee ID');
    expect(markup).toContain('1 Question · Religion');
    // Unloaded bundles still show preset fallback counts
    expect(markup).toContain('13 Questions');
    expect(markup).toContain('Preview');
    expect(markup).toContain('Add Question Set');
  });

  test('clicking Preview and Add Question Set triggers callbacks with exact bundle metadata', () => {
    const previewCalls: string[] = [];
    const installCalls: string[] = [];

    const tree = QuestionSetTemplatesCard({
      expanded: true,
      onToggleExpanded: () => {},
      installingBundle: null,
      onInstallBundle: (key) => installCalls.push(key),
      onPreviewBundle: (bundle) => previewCalls.push(bundle.key),
    });

    const previewBtn = findReactElements(
      tree,
      (el) => el.props?.testID === 'preview-question-set-university'
    )[0];
    expect(previewBtn).toBeDefined();
    previewBtn.props.onPress();
    expect(previewCalls).toEqual(['university']);

    const installBtn = findReactElements(
      tree,
      (el) => el.props?.testID === 'install-question-set-university'
    )[0];
    expect(installBtn).toBeDefined();
    installBtn.props.onPress();
    expect(installCalls).toEqual(['university']);
  });
});

describe('Issue #319: TemplateBundlePreviewModal 4-State & Rich Field Metadata Rendering', () => {
  const universityBundle = TEMPLATE_BUNDLES.find((b) => b.key === 'university')!;

  beforeEach(() => {
    capturedPressables = [];
  });

  test('renders nothing when visible is false', () => {
    const markup = renderToStaticMarkup(
      React.createElement(TemplateBundlePreviewModal, {
        visible: false,
        bundle: universityBundle,
        template: UNIVERSITY_TEMPLATE,
        loading: false,
        loadError: null,
        onRetry: () => {},
        existingFieldKeys: new Set(),
        isInstalling: false,
        onInstall: () => {},
        onClose: () => {},
      })
    );
    expect(markup).toBe('');
  });

  test('renders SkeletonList during Loading state', () => {
    const markup = renderToStaticMarkup(
      React.createElement(TemplateBundlePreviewModal, {
        visible: true,
        bundle: universityBundle,
        template: null,
        loading: true,
        loadError: null,
        onRetry: () => {},
        existingFieldKeys: new Set(),
        isInstalling: false,
        onInstall: () => {},
        onClose: () => {},
      })
    );

    expect(markup).toContain('template-preview-loading');
    expect(markup).toContain('Loading');
    expect(markup).toContain('University / School Clinic');
    expect(markup).toContain('Add Question Set');
  });

  test('renders ErrorState with retry action when template fetch fails', () => {
    let retryCount = 0;
    const props = {
      visible: true,
      bundle: universityBundle,
      template: null,
      loading: false,
      loadError: 'Unable to reach clinic server',
      onRetry: () => {
        retryCount += 1;
      },
      existingFieldKeys: new Set<string>(),
      isInstalling: false,
      onInstall: () => {},
      onClose: () => {},
    };

    const markup = renderToStaticMarkup(React.createElement(TemplateBundlePreviewModal, props));
    expect(markup).toContain('Could not load question set preview');
    expect(markup).toContain('Unable to reach clinic server');
    expect(markup).toContain('Retry');

    const retryPressable = capturedPressables.find((p) => p.ariaLabel === 'Retry');
    expect(retryPressable).toBeDefined();
    retryPressable?.onPress?.();
    expect(retryCount).toBe(1);
  });

  test('renders EmptyState when template has zero fields', () => {
    const markup = renderToStaticMarkup(
      React.createElement(TemplateBundlePreviewModal, {
        visible: true,
        bundle: universityBundle,
        template: { ...UNIVERSITY_TEMPLATE, fieldCount: 0, fields: [] },
        loading: false,
        loadError: null,
        onRetry: () => {},
        existingFieldKeys: new Set(),
        isInstalling: false,
        onInstall: () => {},
        onClose: () => {},
      })
    );

    expect(markup).toContain('No questions in this set');
  });

  test('renders Active state with labels, types, categories, required flags, options, visibility rules, cascading branches, date boundaries, and already-added indicators', () => {
    const markup = renderToStaticMarkup(
      React.createElement(TemplateBundlePreviewModal, {
        visible: true,
        bundle: universityBundle,
        template: UNIVERSITY_TEMPLATE,
        loading: false,
        loadError: null,
        onRetry: () => {},
        existingFieldKeys: new Set(['student_id']),
        isInstalling: false,
        onInstall: () => {},
        onClose: () => {},
      })
    );

    // Header summary badges
    expect(markup).toContain('4 Questions');
    expect(markup).toContain('3 Required');
    expect(markup).toContain('1 Already Added');

    // Idempotency banner for already-installed fields
    expect(markup).toContain('1 of 4 questions are already in your active list');

    // Ordered rendering: affiliation comes before student_id, last_exam_date, and program
    expect(markup.indexOf('template-preview-field-affiliation')).toBeLessThan(
      markup.indexOf('template-preview-field-student_id')
    );
    expect(markup.indexOf('template-preview-field-student_id')).toBeLessThan(
      markup.indexOf('template-preview-field-last_exam_date')
    );
    expect(markup.indexOf('template-preview-field-last_exam_date')).toBeLessThan(
      markup.indexOf('template-preview-field-program')
    );

    // Field labels, types, categories, required/optional flags
    expect(markup).toContain('Affiliation');
    expect(markup).toContain('Dropdown');
    expect(markup).toContain('Institutional');
    expect(markup).toContain('Student ID / LRN');
    expect(markup).toContain('Text');
    expect(markup).toContain('Student');
    expect(markup).toContain('Required');
    expect(markup).toContain('Optional');
    expect(markup).toContain('Already Added');

    // Flat selectable choices
    expect(markup).toContain('Choices (4)');
    expect(markup).toContain('Employee/Faculty');
    expect(markup).toContain('Dependent');

    // Visibility rules
    expect(markup).toContain('If affiliation is &#x27;Student&#x27;');

    // Cascading conditional options & default fallback
    expect(markup).toContain('Depends on college');
    expect(markup).toContain('Choices filtered by college');
    expect(markup).toContain('College of Engineering:');
    expect(markup).toContain('BS Civil Engineering, BS Electrical Engineering');
    expect(markup).toContain('BS Information Technology, BS Computer Science');
    expect(markup).toContain('Default:');
    expect(markup).toContain('Undecided');

    // Date boundary & long help text expanded guidance
    expect(markup).toContain('Past or Today');
    expect(markup).toContain('Expanded Guidance');
    expect(markup).toContain('Field ID: student_id');
    expect(markup).toContain('e.g. 2026-00412');
  });

  test('footer Add Question Set triggers onInstall and locks controls while installing', () => {
    const installedKeys: string[] = [];
    const baseProps = {
      visible: true,
      bundle: universityBundle,
      template: UNIVERSITY_TEMPLATE,
      loading: false,
      loadError: null,
      onRetry: () => {},
      existingFieldKeys: new Set<string>(),
      isInstalling: false,
      onInstall: (key: string) => {
        installedKeys.push(key);
      },
      onClose: () => {},
    };

    renderToStaticMarkup(React.createElement(TemplateBundlePreviewModal, baseProps));
    const installButton = capturedPressables.find((p) => p.ariaLabel === 'Add Question Set');
    expect(installButton).toBeDefined();
    installButton?.onPress?.();
    expect(installedKeys).toEqual(['university']);

    const installingMarkup = renderToStaticMarkup(
      React.createElement(TemplateBundlePreviewModal, {
        ...baseProps,
        isInstalling: true,
      })
    );
    expect(installingMarkup).toContain('Adding...');
  });

  test('CustomFieldsTab mounts cleanly with Ready-Made Question Sets preview wired', () => {
    const markup = renderToStaticMarkup(
      React.createElement(CustomFieldsTab, {
        fields: [],
        setFields: () => {},
        fieldsLoadError: null,
        showSkeletons: false,
        onRefreshFields: async () => {},
      })
    );

    expect(markup).toContain('Ready-Made Question Sets');
    expect(markup).toContain('Browse Question Sets');
  });
});
