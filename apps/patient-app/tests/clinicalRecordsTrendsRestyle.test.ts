import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP_ROOT = join(import.meta.dir, '..');
const read = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const TARGET_FILES = [
  'navigation/screens/profile/VitalSigns.screen.tsx',
  'navigation/screens/profile/LabResults.screen.tsx',
  'navigation/screens/profile/PhysicalExam.screen.tsx',
  'navigation/screens/profile/ClinicalAssessments.screen.tsx',
  'navigation/screens/profile/NcdQuestionnaire.screen.tsx',
  'components/vitals/PatientVitalsOverview.tsx',
  'components/vitals/PatientVitalsTrendChart.tsx',
  'components/vitals/PatientVitalsTableCompare.tsx',
  'components/vitals/PatientVitalsTimeline.tsx',
  'components/clinical/PatientLabTrendsView.tsx',
  'components/clinical/PatientAssessmentMiniTrend.tsx',
];

describe('Clinical Records & Trends editorial restyle invariants', () => {
  test('all 5 screens register for single-header rendering on Web and Native', () => {
    const webFrame = read('components/layout/WebAppFrame.web.tsx');
    const mainStack = read('navigation/navigators/MainStack.tsx');

    for (const screenName of [
      'VitalSignsScreen',
      'LabResultsScreen',
      'PhysicalExamScreen',
      'ClinicalAssessmentsScreen',
      'NcdQuestionnaireScreen',
    ]) {
      expect(webFrame.includes(`'${screenName}'`)).toBe(true);
      const match = mainStack.match(new RegExp(`${screenName}: createNativeStackScreen\\([\\s\\S]*?\\}\\),`));
      expect(match?.[0]).toContain('headerShown: false');
    }
  });

  test('all 5 screens use lighter editorialType and responsive desktop layouts', () => {
    const analyticsScreens = [
      'navigation/screens/profile/VitalSigns.screen.tsx',
      'navigation/screens/profile/LabResults.screen.tsx',
      'navigation/screens/profile/PhysicalExam.screen.tsx',
      'navigation/screens/profile/ClinicalAssessments.screen.tsx',
    ];

    for (const file of analyticsScreens) {
      const src = read(file);
      expect(src.includes('DetailScreenScaffold')).toBe(true);
      expect(src.includes('editorialType')).toBe(true);
      expect(src.includes('isDesktop')).toBe(true);
    }

    const ncdSrc = read('navigation/screens/profile/NcdQuestionnaire.screen.tsx');
    expect(ncdSrc.includes('CollapsibleHeader')).toBe(true);
    expect(ncdSrc.includes('ProfileSaveBar')).toBe(true);
    expect(ncdSrc.includes('editorialType')).toBe(true);
    expect(ncdSrc.includes('isDesktop')).toBe(true);
  });

  test('all restyled screens and child components avoid heavy 700/800 weights and invalid chevronRight icon', () => {
    for (const file of TARGET_FILES) {
      const src = read(file);
      expect(src).not.toMatch(/fontWeight:\s*['"](?:600|700|800)['"]/);
      expect(src).not.toContain('name="chevronRight"');
    }
  });

  test('VitalSigns spans Log Vitals footer button across native mobile and compact web', () => {
    const src = read('navigation/screens/profile/VitalSigns.screen.tsx');
    expect(src).toContain("const spanFooterButton = Platform.OS !== 'web' || isCompact");
    expect(src).toContain('fullWidth={spanFooterButton}');
    expect(src).toContain('style={spanFooterButton ? styles.footerBtnFull : undefined}');
    expect(src).toMatch(/footerBtnFull:\s*\{[\s\S]*?width:\s*'100%'/);
  });
});
