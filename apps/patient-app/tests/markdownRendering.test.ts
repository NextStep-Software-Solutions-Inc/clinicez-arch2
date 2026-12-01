import { describe, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import * as realReact from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  isSafeMarkdownUrl,
  parseMarkdown,
  stripMarkdown,
  stripMarkdownSingleLine,
} from '@shared/safe';
import { darkTheme, lightTheme } from '../constants/theme';

const APP_ROOT = path.resolve(import.meta.dir, '..');

function readAppFile(relativePath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relativePath), 'utf8');
}

let activeTheme = lightTheme;

const makeStub = (name: string) => {
  const Comp = ({
    children,
    style,
    testID,
    accessibilityRole,
    onPress,
    horizontal: _horizontal,
    showsHorizontalScrollIndicator: _showsHorizontalScrollIndicator,
    ...rest
  }: any) => {
    const flatStyle = Array.isArray(style)
      ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
      : style ?? {};
    return realReact.createElement(
      'div',
      {
        'data-component': name,
        'data-testid': testID,
        'data-role': accessibilityRole,
        'data-has-press': typeof onPress === 'function' ? 'true' : undefined,
        'data-font-weight': flatStyle.fontWeight ? String(flatStyle.fontWeight) : undefined,
        'data-font-style': flatStyle.fontStyle ? String(flatStyle.fontStyle) : undefined,
        'data-text-decoration': flatStyle.textDecorationLine
          ? String(flatStyle.textDecorationLine)
          : undefined,
        'data-text-align': flatStyle.textAlign ? String(flatStyle.textAlign) : undefined,
        'data-color': flatStyle.color ? String(flatStyle.color) : undefined,
        ...rest,
      },
      children,
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default },
  StyleSheet: {
    create: <T>(s: T): T => s,
    flatten: (s: any) =>
      Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s ?? {},
    hairlineWidth: 1,
  },
  View: makeStub('View'),
  Text: makeStub('Text'),
  ScrollView: makeStub('ScrollView'),
  Pressable: makeStub('Pressable'),
  TouchableOpacity: makeStub('TouchableOpacity'),
  Linking: { openURL: async () => {} },
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (style: any) => style,
}));

mock.module('../components/ui/Icon', () => ({
  AppIcon: ({ name, size, color }: any) =>
    realReact.createElement('span', {
      'data-component': 'AppIcon',
      'data-icon': name,
      'data-size': size,
      'data-color': color,
    }),
  Icon: ({ name, size, color }: any) =>
    realReact.createElement('span', {
      'data-component': 'AppIcon',
      'data-icon': name,
      'data-size': size,
      'data-color': color,
    }),
  default: ({ name, size, color }: any) =>
    realReact.createElement('span', {
      'data-component': 'AppIcon',
      'data-icon': name,
      'data-size': size,
      'data-color': color,
    }),
}));

mock.module('../contexts/ThemeContext', () => ({
  useAppTheme: () => activeTheme,
}));

const { default: MarkdownText } = await import('../components/ui/MarkdownText');
const { default: ProfileReadOnlyField } = await import(
  '../components/profile/ProfileReadOnlyField'
);

describe('Patient App MarkdownText Renderer', () => {
  test('renders headings, inline formatting, safe links, lists, checklists, blockquotes, code blocks, hr, and tables', () => {
    activeTheme = lightTheme;
    const sample = [
      '# Discharge Summary',
      '## Follow-up Plan',
      '### Red Flags',
      '#### Lab Notes',
      '',
      'Take **Paracetamol** *500mg* ___every 6h___, ~~avoid aspirin~~, check `CBC_panel` and [DOH Guide](https://doh.gov.ph/guide).',
      'Malicious [xss](javascript:alert(1)) must be stripped to text.',
      '',
      '- Rest at home',
      '  - Drink plenty of water',
      '- [x] Baseline vitals checked',
      '- [ ] Return in 3 days',
      '',
      '1. Morning dose',
      '2. Evening dose',
      '',
      '> Return immediately for dyspnea.',
      '',
      '---',
      '',
      '```',
      'BP: 120/80 mmHg',
      '```',
      '',
      '| Test | Result | Ref |',
      '| :--- | :---: | ---: |',
      '| Hgb | **13.5** | 12-16 |',
    ].join('\n');

    const html = renderToStaticMarkup(
      realReact.createElement(MarkdownText, { testID: 'clinical-md' }, sample),
    );

    expect(html).toContain('data-testid="clinical-md"');
    expect(html).toContain('data-role="header"');
    expect(html).toContain('Discharge Summary');
    expect(html).toContain('Follow-up Plan');
    expect(html).toContain('Red Flags');
    expect(html).toContain('Lab Notes');
    expect(html).toContain('Paracetamol');
    expect(html).toContain('data-font-weight="700"');
    expect(html).toContain('data-font-style="italic"');
    expect(html).toContain('data-text-decoration="line-through"');
    expect(html).toContain('CBC_panel');
    expect(html).toContain('data-role="link"');
    expect(html).toContain('DOH Guide');
    // Unsafe javascript: protocol must NOT render a link role or execute script
    expect(html).toContain('Malicious xss must be stripped to text.');
    expect(html).not.toContain('javascript:');
    // Checklist renders check icon for checked task
    expect(html).toContain('data-icon="check"');
    expect(html).toContain('Baseline vitals checked');
    expect(html).toContain('Return in 3 days');
    // Ordered list numbers
    expect(html).toContain('1.');
    expect(html).toContain('2.');
    // Blockquote, code block, GFM table alignments
    expect(html).toContain('Return immediately for dyspnea.');
    expect(html).toContain('BP: 120/80 mmHg');
    expect(html).toContain('data-text-align="center"');
    expect(html).toContain('data-text-align="right"');
    expect(html).toContain('13.5');
    // Raw Markdown syntax delimiters should not leak
    expect(html).not.toContain('**Paracetamol**');
    expect(html).not.toContain('### Red Flags');
  });

  test('supports dark theme tokens and emptyText fallback cleanly', () => {
    activeTheme = darkTheme;
    const emptyHtml = renderToStaticMarkup(
      realReact.createElement(MarkdownText, { emptyText: 'No instructions recorded.' }, '   '),
    );
    expect(emptyHtml).toContain('No instructions recorded.');

    const nullHtml = renderToStaticMarkup(realReact.createElement(MarkdownText, null, null));
    expect(nullHtml).toBe('');

    const darkHtml = renderToStaticMarkup(
      realReact.createElement(MarkdownText, { color: 'textSecondary' }, '**Hydrate** daily'),
    );
    expect(darkHtml).toContain('Hydrate');
    expect(darkHtml).toContain(`data-color="${darkTheme.colors.textSecondary}"`);
    activeTheme = lightTheme;
  });

  test('ProfileReadOnlyField renders Markdown when markdown=true and em-dash when empty', () => {
    const mdHtml = renderToStaticMarkup(
      realReact.createElement(ProfileReadOnlyField, {
        label: 'Primary Diagnosis',
        value: '### Assessment\n- **Hypertension Stage 1**',
        markdown: true,
      }),
    );
    expect(mdHtml).toContain('Primary Diagnosis');
    expect(mdHtml).toContain('Assessment');
    expect(mdHtml).toContain('Hypertension Stage 1');
    expect(mdHtml).not.toContain('### Assessment');
    expect(mdHtml).not.toContain('**Hypertension Stage 1**');

    const emptyHtml = renderToStaticMarkup(
      realReact.createElement(ProfileReadOnlyField, {
        label: 'Home Instructions',
        value: '',
        markdown: true,
      }),
    );
    expect(emptyHtml).toContain('—');
  });

  test('MarkdownText avoids top-level Linking import and raw HTML execution', () => {
    const src = readAppFile('components/ui/MarkdownText.tsx');
    expect(src).toContain("from '@shared/safe'");
    expect(src).not.toMatch(/import\s*\{[^}]*\bLinking\b[^}]*\}\s*from\s*['"]react-native['"]/);
    expect(src).toContain("require('react-native')");
    expect(src).not.toContain('dangerouslySetInnerHTML');
  });
});

describe('Patient App Plain-Text Stripping & Screen Integration Contracts', () => {
  test('stripMarkdown and stripMarkdownSingleLine sanitize multi-line clinical diagnoses', () => {
    const md = '### **Acute Pharyngitis**\n- Mild *tonsillar* exudate\n- Follow up [portal](https://portal.clinicez.com)';
    expect(stripMarkdownSingleLine(md)).toBe(
      'Acute Pharyngitis · • Mild tonsillar exudate · • Follow up portal',
    );
    expect(stripMarkdown('**Hypertension**\nTake `5mg` daily')).toBe(
      'Hypertension\nTake 5mg daily',
    );
    expect(isSafeMarkdownUrl('https://portal.clinicez.com')).toBe(true);
    expect(isSafeMarkdownUrl('javascript:alert(1)')).toBe(false);
    expect(parseMarkdown(md).length).toBeGreaterThan(0);
  });

  test('all patient-facing clinical screens wire MarkdownText, markdown fields, and stripMarkdownSingleLine', () => {
    // 1. AfterVisitSummaryCard
    const avs = readAppFile('components/records/AfterVisitSummaryCard.tsx');
    expect(avs).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(avs).toContain('{consultation.primaryDiagnosis || \'Clinical consultation review\'}');
    expect(avs).toContain('{instructions}');
    expect(avs).toContain('{consultation.treatmentPlan}');
    expect((avs.match(/<MarkdownText/g) ?? []).length).toBeGreaterThanOrEqual(3);

    // 2. AppointmentDetail
    const appt = readAppFile('navigation/screens/appointments/AppointmentDetail.screen.tsx');
    expect(appt).toContain("import MarkdownText from '../../../components/ui/MarkdownText';");
    expect(appt).toContain('{detailText}');
    expect(appt).toContain('{item.clinicalAssessment}');
    expect(appt).toContain('{item.doctorPlan}');
    expect((appt.match(/<MarkdownText/g) ?? []).length).toBeGreaterThanOrEqual(3);

    // 3. Consultations
    const consults = readAppFile('navigation/screens/profile/Consultations.screen.tsx');
    expect(consults).toContain('value={item.primaryDiagnosis} markdown');
    expect(consults).toContain('value={item.homeInstructions ?? item.followUpInstructions} markdown');

    // 4. PrescriptionDetail
    const rxDetail = readAppFile('navigation/screens/documents/PrescriptionDetail.screen.tsx');
    expect(rxDetail).toContain("import { stripMarkdownSingleLine } from '@shared/safe';");
    expect(rxDetail).toContain('stripMarkdownSingleLine(item.remarks)');
    expect(rxDetail).toContain('value={prescription.diagnosis} markdown');
    expect(rxDetail).toContain('value={prescription.instructions} markdown');

    // 5. MedicalCertificateDetail
    const mcDetail = readAppFile('navigation/screens/documents/MedicalCertificateDetail.screen.tsx');
    expect(mcDetail).toContain('value={certificate.diagnosis} markdown');
    expect(mcDetail).toContain('value={certificate.remarks} markdown');

    // 6. Prescriptions
    const rxList = readAppFile('navigation/screens/profile/Prescriptions.screen.tsx');
    expect(rxList).toContain("import MarkdownText from '@ui/MarkdownText';");
    expect(rxList).toContain('value={item.specialInstructions} markdown');
    expect(rxList).toContain('{selectedRx.specialInstructions}');
    expect(rxList).toContain('<MarkdownText');

    // 7. LabResultDetail
    const labResult = readAppFile('navigation/screens/documents/LabResultDetail.screen.tsx');
    expect(labResult).toContain("import MarkdownText from '@ui/MarkdownText';");
    expect(labResult).toContain('{verification.detail}');
    expect(labResult).toContain('value={result.impression} markdown');

    // 8. LabRequestDetail
    const labReq = readAppFile('navigation/screens/documents/LabRequestDetail.screen.tsx');
    expect(labReq).toContain('value={request.reason} markdown');

    // 9. ImagingResults
    const imaging = readAppFile('navigation/screens/profile/ImagingResults.screen.tsx');
    expect(imaging).toContain('value={item.findings} markdown');
    expect(imaging).toContain('value={item.impression} markdown');
    expect(imaging).toContain('value={item.recommendation} markdown');

    // 10. discoveryService
    const discovery = readAppFile('services/discovery/discoveryService.ts');
    expect(discovery).toContain("import { stripMarkdownSingleLine } from '@shared/safe';");
    expect((discovery.match(/stripMarkdownSingleLine\(consultation\.primaryDiagnosis\)/g) ?? []).length).toBe(2);
  });
});
