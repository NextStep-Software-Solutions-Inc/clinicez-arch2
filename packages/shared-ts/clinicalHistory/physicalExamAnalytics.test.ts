import { describe, expect, test } from 'bun:test';
import {
  normalizePeSystemKey,
  decodeGeneralSurveyCode,
  decodePhilHealthPeCodes,
  normalizeClinicPhysicalExams,
  normalizePatientPhysicalExams,
  buildOrganSystemMatrix,
  comparePhysicalExams,
  derivePhysicalExamInsights,
} from './physicalExamAnalytics';

describe('physicalExamAnalytics — PhilHealth Decoder & System-Specific Normal Codes', () => {
  test('decodeGeneralSurveyCode handles active codes, string statuses, and fallbacks', () => {
    expect(decodeGeneralSurveyCode('1').isNormal).toBe(true);
    expect(decodeGeneralSurveyCode('2').isNormal).toBe(false);
    expect(decodeGeneralSurveyCode('Normal').isNormal).toBe(true);
    expect(decodeGeneralSurveyCode('Abnormal').isNormal).toBe(false);
    expect(decodeGeneralSurveyCode('77')).toEqual({
      code: '77',
      label: 'Survey Code 77',
      isNormal: false,
    });
  });

  test('decodePhilHealthPeCodes respects system-specific normal codes (not assuming 1)', () => {
    // HEENT normal is 11
    expect(decodePhilHealthPeCodes('heentId', '11')).toMatchObject({
      isNormal: true,
      labels: ['Essentially Normal'],
    });
    expect(decodePhilHealthPeCodes('heentId', '15').isNormal).toBe(false);

    // Chest normal is 6
    expect(decodePhilHealthPeCodes('chestId', '6')).toMatchObject({
      isNormal: true,
      labels: ['Essentially normal'],
    });
    expect(decodePhilHealthPeCodes('chestId', '4 5')).toMatchObject({
      isNormal: false,
      codes: ['4', '5'],
      labels: ['Crackles/rales', 'Wheezes'],
    });

    // Heart normal is 5
    expect(decodePhilHealthPeCodes('heartId', '5').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('heartId', '4').labels).toEqual(['Murmurs']);

    // Abdomen normal is 7
    expect(decodePhilHealthPeCodes('abdomenId', '7').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('abdomenId', '9').labels).toEqual([
      'Abdominal tenderness',
    ]);

    // Neuro normal is 6 or 3
    expect(decodePhilHealthPeCodes('neuroId', '6').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('neuroId', '3').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('neuroId', '4').isNormal).toBe(false);

    // Rectal normal/neutral is 1 or 0
    expect(decodePhilHealthPeCodes('rectalId', '1').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('rectalId', '0').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('rectalId', '4').labels).toEqual(['Hemorrhoids']);

    // Skin, GU, Musculoskeletal normal is 1
    expect(decodePhilHealthPeCodes('skinId', '1').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('guId', '1').isNormal).toBe(true);
    expect(decodePhilHealthPeCodes('musculoskeletalId', '1').isNormal).toBe(true);
  });

  test('decodePhilHealthPeCodes handles legacy inactive codes, multi-delimiters, and unknown code fallback', () => {
    // Legacy inactive HEENT '1' (Anicteric sclerae) & '5' (Hypertrophic tonsils)
    const legacyHeent = decodePhilHealthPeCodes('heent', '1, 5');
    expect(legacyHeent.codes).toEqual(['1', '5']);
    expect(legacyHeent.labels).toEqual(['Anicteric sclerae', 'Hypertrophic tonsils']);
    expect(legacyHeent.isNormal).toBe(false);

    // Legacy chest '9' (Enlarged axillary lymph nodes)
    const legacyChest = decodePhilHealthPeCodes('chest', '9');
    expect(legacyChest.isNormal).toBe(false);
    expect(legacyChest.items[0].isActive).toBe(false);

    // Unknown code fallback
    const unknown = decodePhilHealthPeCodes('skin', '1; 888');
    expect(unknown.isNormal).toBe(false);
    expect(unknown.items[1]).toMatchObject({
      code: '888',
      label: 'Finding Code 888',
      isNormal: false,
      isKnown: false,
    });
  });
});

describe('physicalExamAnalytics — Normalization, Dedup, Matrix & Insights', () => {
  test('normalizeClinicPhysicalExams deduplicates by consultationEncounterId and computes matrix/diff/insights', () => {
    const exams = normalizeClinicPhysicalExams(
      [
        {
          id: 'pe-latest',
          examDate: '2026-11-12',
          consultationEncounterId: 'cons-2',
          examinedByStaffName: 'Dr. Maria Santos',
          generalSurveyStatus: 'Normal',
          findings: [
            {
              system: 'Chest',
              isNormal: true,
              findingTitle: 'Clear breath sounds',
              philHealthFindingCode: '6',
            },
            {
              system: 'Heart',
              isNormal: false,
              findingTitle: 'Grade II systolic murmur',
              philHealthFindingCode: '4',
            },
            {
              system: 'Heent',
              isNormal: false,
              findingTitle: 'Cervical lymphadenopathy',
              philHealthFindingCode: '13',
            },
          ],
        },
        {
          id: 'pe-prev',
          examDate: '2026-10-10',
          consultationEncounterId: 'cons-1',
          examinedByStaffName: 'Dr. Maria Santos',
          generalSurveyStatus: 'Normal',
          findings: [
            {
              system: 'Chest',
              isNormal: false,
              findingTitle: 'Wheezes',
              philHealthFindingCode: '5',
            },
            {
              system: 'Heart',
              isNormal: false,
              findingTitle: 'Murmurs',
              philHealthFindingCode: '4',
            },
            {
              system: 'Heent',
              isNormal: true,
              findingTitle: 'Essentially Normal',
              philHealthFindingCode: '11',
            },
          ],
        },
      ],
      [
        // Duplicate consultation exam for cons-2 that must be deduplicated
        {
          id: 'cons-2',
          encounterDate: '2026-11-12',
          doctorName: 'Dr. Maria Santos',
          physicalExams: [
            {
              id: 'cpe-dup',
              findings: [
                {
                  system: 'Chest',
                  isNormal: true,
                  findingTitle: 'Clear breath sounds',
                },
              ],
            },
          ],
        },
      ]
    );

    expect(exams.length).toBe(2);
    expect(exams[0].id).toBe('pe-latest');

    const matrix = buildOrganSystemMatrix(exams);
    const chestRow = matrix.rows.find((r) => r.system === 'chest');
    const heartRow = matrix.rows.find((r) => r.system === 'heart');
    const heentRow = matrix.rows.find((r) => r.system === 'heent');

    expect(chestRow?.cells[0].changeMarker).toBe('Resolved');
    expect(heartRow?.cells[0].changeMarker).toBe('Persistent');
    expect(heentRow?.cells[0].changeMarker).toBe('New');

    const diff = comparePhysicalExams(exams[1], exams[0]);
    expect(diff.find((d) => d.system === 'chest')?.change).toBe('resolved');
    expect(diff.find((d) => d.system === 'heart')?.change).toBe('persistent_abnormal');
    expect(diff.find((d) => d.system === 'heent')?.change).toBe('new_abnormal');

    const insights = derivePhysicalExamInsights(exams);
    expect(insights.some((i) => i.kind === 'persistent' && i.system === 'heart')).toBe(
      true
    );
    expect(insights.some((i) => i.kind === 'resolved' && i.system === 'chest')).toBe(
      true
    );
    expect(insights.some((i) => i.kind === 'new' && i.system === 'heent')).toBe(true);
  });

  test('normalizePatientPhysicalExams decodes PhilHealth codes into human-readable patient cards', () => {
    const cards = normalizePatientPhysicalExams(
      [
        {
          id: 'ppe-1',
          clinicId: 'c-1',
          examDate: '2026-11-01',
          genSurveyId: '1',
          skinId: '1',
          heentId: '11',
          chestId: '6',
          heartId: '5',
          abdomenId: '7',
          neuroId: '6',
          guId: '1',
          rectalId: '0',
        },
      ],
      (id) => (id === 'c-1' ? 'City Health Clinic' : null)
    );

    expect(cards.length).toBe(1);
    expect(cards[0].clinicName).toBe('City Health Clinic');
    expect(cards[0].isAllNormal).toBe(true);
    expect(cards[0].systems.find((s) => s.system === 'chest')?.summary).toBe(
      'Essentially normal'
    );
    expect(cards[0].systems.find((s) => s.system === 'rectal')?.summary).toBe(
      'Not Applicable'
    );
  });

  test('Iteration 2 regression: prototype-chain keys do not leak Object.prototype properties', () => {
    for (const protoKey of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      const survey = decodeGeneralSurveyCode(protoKey);
      expect(survey).toEqual({
        code: protoKey,
        label: `Survey Code ${protoKey}`,
        isNormal: false,
      });

      const pe = decodePhilHealthPeCodes('skin', protoKey);
      expect(pe.isNormal).toBe(false);
      expect(pe.items).toEqual([
        {
          code: protoKey,
          label: `Finding Code ${protoKey}`,
          isNormal: false,
          isActive: true,
          isKnown: false,
        },
      ]);

      const sysLookup = decodePhilHealthPeCodes(protoKey, '1');
      expect(sysLookup.system).toBe('skin');
    }
  });

  test('Iteration 2 regression: ClinicalBreastExam maps to chest and GeneralSurveyStatus enums decode cleanly', () => {
    expect(normalizePeSystemKey('ClinicalBreastExam')).toBe('chest');
    expect(normalizePeSystemKey('breast')).toBe('chest');

    expect(decodeGeneralSurveyCode('0')).toMatchObject({ code: '1', isNormal: true });
    expect(decodeGeneralSurveyCode('Lethargic')).toEqual({
      code: '2',
      label: 'Lethargic',
      isNormal: false,
    });
    expect(decodeGeneralSurveyCode('Cachectic')).toEqual({
      code: '2',
      label: 'Cachectic',
      isNormal: false,
    });
    expect(decodeGeneralSurveyCode('ToxicLooking')).toEqual({
      code: '2',
      label: 'Toxic-looking',
      isNormal: false,
    });
    expect(decodeGeneralSurveyCode('Unconscious')).toEqual({
      code: '2',
      label: 'Unconscious',
      isNormal: false,
    });
    expect(decodeGeneralSurveyCode('Other')).toEqual({
      code: '99',
      label: 'Others',
      isNormal: false,
    });
  });

  test('Iteration 3 regression: derivePhysicalExamInsights flags abnormal generalSurvey and avoids overclaiming across 3+ exams', () => {
    // 1 exam with abnormal generalSurvey & normal organ system
    const singleAbnormalGs = normalizeClinicPhysicalExams([
      {
        id: 'pe1',
        examDate: '2026-11-01',
        generalSurveyId: '2',
        findings: [{ system: 'Chest', isNormal: true, findingTitle: 'Normal' }],
      },
    ]);
    const singleInsights = derivePhysicalExamInsights(singleAbnormalGs);
    expect(singleInsights.length).toBeGreaterThan(0);
    expect(singleInsights.some((i) => i.kind === 'normal')).toBe(false);
    expect(singleInsights[0].id).toBe('pe-new-generalSurvey');

    // 2 exams where latest has abnormal generalSurvey & normal organ system -> must NOT emit pe-all-normal
    const twoExams = normalizeClinicPhysicalExams([
      {
        id: 'pe1',
        examDate: '2026-10-01',
        generalSurveyId: '1',
        findings: [{ system: 'Chest', isNormal: true, findingTitle: 'Normal' }],
      },
      {
        id: 'pe2',
        examDate: '2026-11-01',
        generalSurveyId: '2',
        findings: [{ system: 'Chest', isNormal: true, findingTitle: 'Normal' }],
      },
    ]);
    const twoInsights = derivePhysicalExamInsights(twoExams);
    expect(twoInsights.some((i) => i.id === 'pe-all-normal')).toBe(false);
    expect(twoInsights.some((i) => i.id === 'pe-new-generalSurvey')).toBe(true);

    // 3 exams [Normal, Normal, Abnormal] must not claim consistent normal across all 3 visits
    const threeMixed = normalizeClinicPhysicalExams([
      {
        id: 'e1',
        examDate: '2026-09-01',
        generalSurveyId: '1',
        findings: [{ system: 'Chest', isNormal: false, findingTitle: 'Crackles' }],
      },
      {
        id: 'e2',
        examDate: '2026-10-01',
        generalSurveyId: '1',
        findings: [{ system: 'Chest', isNormal: true, findingTitle: 'Normal' }],
      },
      {
        id: 'e3',
        examDate: '2026-11-01',
        generalSurveyId: '1',
        findings: [{ system: 'Chest', isNormal: true, findingTitle: 'Normal' }],
      },
    ]);
    const mixedInsights = derivePhysicalExamInsights(threeMixed);
    expect(mixedInsights[0].description).not.toContain('Consistent normal findings across 3');
  });
});
