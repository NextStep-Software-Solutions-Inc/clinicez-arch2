import { describe, expect, test } from 'bun:test';
import {
  parseNumericLabValue,
  parseLabReferenceRange,
  isFlagAbnormal,
  groupLabAnalyteTrends,
  buildNcdRiskTrajectory,
  summarizePatientNcdQuestionnaire,
  buildRosLongitudinalMatrix,
  deriveRosInsights,
  extractObGyneAntenatalSeries,
  hasDelayedMilestoneText,
  extractPediatricMilestonesHistory,
  extractAdolescentHeadsssHistory,
  extractPatientClinicalAssessmentSummaries,
} from './longitudinalTrends';

describe('longitudinalTrends — Lab Biomarkers & NCD Trajectory', () => {
  test('parseNumericLabValue & parseLabReferenceRange handle edge formats cleanly', () => {
    expect(parseNumericLabValue(null, '101 mg/dL')).toBe(101);
    expect(parseNumericLabValue(null, 'Positive')).toBeNull();
    expect(parseNumericLabValue(null, 'Negative')).toBeNull();
    expect(parseNumericLabValue(6.4, '6.4')).toBe(6.4);

    expect(parseLabReferenceRange('70 - 99')).toEqual({
      low: 70,
      high: 99,
      text: '70 - 99',
    });
    expect(parseLabReferenceRange('< 130')).toEqual({
      low: null,
      high: 130,
      text: '< 130',
    });
    expect(parseLabReferenceRange('>= 40')).toEqual({
      low: 40,
      high: null,
      text: '>= 40',
    });
  });

  test('groupLabAnalyteTrends normalizes Clinic orders (observations + observationsJson + malformed JSON) and Patient labResults', () => {
    const clinicTrends = groupLabAnalyteTrends({
      clinicLabOrders: [
        {
          id: 'ord-1',
          orderDate: '2026-09-01',
          observations: [
            {
              analyteCode: 'HBA1C',
              analyteName: 'HbA1c',
              valueText: '7.4',
              numericValue: 7.4,
              unit: '%',
              referenceRangeLow: 4.0,
              referenceRangeHigh: 5.6,
              abnormalFlag: 'High',
              isCriticalPanic: false,
            },
          ],
        },
        {
          id: 'ord-2',
          reportReleasedAt: '2026-11-01',
          observationsJson: JSON.stringify([
            {
              analyteCode: 'HBA1C',
              analyteName: 'HbA1c',
              valueText: '6.8',
              numericValue: 6.8,
              unit: '%',
              referenceRangeLow: 4.0,
              referenceRangeHigh: 5.6,
              abnormalFlag: 'High',
              isCriticalPanic: false,
            },
          ]),
        },
        {
          id: 'ord-malformed',
          orderDate: '2026-10-01',
          observationsJson: '{bad json',
        },
      ],
    });

    expect(clinicTrends.length).toBe(1);
    expect(clinicTrends[0].points.length).toBe(2);
    expect(clinicTrends[0].latestValue).toBe(6.8);
    expect(clinicTrends[0].previousValue).toBe(7.4);
    expect(clinicTrends[0].delta).toBe(-0.6);
    expect(clinicTrends[0].hasPlottableTrend).toBe(true);

    const patientTrends = groupLabAnalyteTrends(
      {
        patientLabResults: [
          {
            id: 'lr-1',
            testName: 'FBS',
            componentParameter: 'Glucose',
            resultValue: '112',
            unit: 'mg/dL',
            referenceRange: '70 - 99',
            flag: 'High',
            dateResulted: '2026-09-15',
          },
          {
            id: 'lr-2',
            testName: 'FBS',
            componentParameter: 'Glucose',
            resultValue: '96',
            unit: 'mg/dL',
            referenceRange: '70 - 99',
            flag: 'Normal',
            dateResulted: '2026-11-10',
          },
          {
            id: 'lr-qual',
            testName: 'Urinalysis',
            componentParameter: 'Ketones',
            resultValue: 'Negative',
            dateResulted: '2026-11-10',
          },
        ],
      },
      { minPoints: 2 }
    );

    expect(patientTrends.length).toBe(1);
    expect(patientTrends[0].analyteName).toBe('Glucose');
    expect(patientTrends[0].delta).toBe(-16);
    expect(patientTrends[0].referenceLow).toBe(70);
    expect(patientTrends[0].referenceHigh).toBe(99);
  });

  test('buildNcdRiskTrajectory & summarizePatientNcdQuestionnaire track transitions and modifiable factors', () => {
    const traj = buildNcdRiskTrajectory([
      {
        id: 'ncd-1',
        assessmentDate: '2026-06-01',
        riskBand: 'BandC',
        calculatedRiskScorePercent: 24.5,
        fastingBloodSugarMgDl: 132,
        totalCholesterolMgDl: 245,
        physicalActivityAtLeast150MinsWeekly: false,
        eatsProcessedFoodWeekly: true,
      },
      {
        id: 'ncd-deleted',
        assessmentDate: '2026-07-01',
        riskBand: 'BandE',
        isDeleted: true,
      },
      {
        id: 'ncd-2',
        assessmentDate: '2026-11-01',
        riskBand: 'BandB',
        calculatedRiskScorePercent: 14.0,
        fastingBloodSugarMgDl: 108,
        totalCholesterolMgDl: 192,
        physicalActivityAtLeast150MinsWeekly: true,
        eatsProcessedFoodWeekly: false,
      },
    ]);

    expect(traj.points.length).toBe(2);
    expect(traj.riskScoreDelta).toBe(-10.5);
    expect(traj.bandTransition).toBe('BandC → BandB');
    expect(
      traj.factorDeltas.find((d) => d.key === 'physicalActivity')?.status
    ).toBe('improved');

    const patSummary = summarizePatientNcdQuestionnaire({
      id: 'q-1',
      qid1Yn: 'N',
      qid13Yn: 'Y',
      qid17Abcde: 'B',
      qid19FbsMgdl: 98,
      qid20CholeVal: 185,
    });
    expect(patSummary?.riskBand).toBe('BandB');
    expect(patSummary?.highlights).toContain('Tobacco-free');
  });
});

describe('longitudinalTrends — Clinic-Only Specialty Extractors', () => {
  test('ROS longitudinal matrix & recurrence insights', () => {
    const consultations = [
      {
        id: 'c-3',
        encounterDate: '2026-11-10',
        reviewOfSystemsItems: [
          {
            system: 'Neurological',
            symptomName: 'Headache',
            isPertinentPositive: true,
          },
          {
            system: 'Respiratory',
            symptomName: 'Cough',
            isPertinentPositive: false,
            isNormal: true,
          },
        ],
      },
      {
        id: 'c-2',
        encounterDate: '2026-10-10',
        reviewOfSystemsItems: [
          {
            system: 'Neurological',
            symptomName: 'Headache',
            isPertinentPositive: true,
          },
          {
            system: 'Respiratory',
            symptomName: 'Cough',
            isPertinentPositive: true,
          },
        ],
      },
    ];

    const matrix = buildRosLongitudinalMatrix(consultations);
    expect(matrix.rows[0].symptomLabel).toBe('Headache');
    expect(matrix.rows[0].positiveCount).toBe(2);

    const insights = deriveRosInsights(consultations);
    expect(insights.some((i) => i.kind === 'recurring' && i.symptomLabel === 'Headache')).toBe(
      true
    );
    expect(insights.some((i) => i.kind === 'resolved' && i.symptomLabel === 'Cough')).toBe(
      true
    );
  });

  test('OB/GYN McDonald rule, Pediatric Milestones & Adolescent HEADSSS extractors', () => {
    const obSeries = extractObGyneAntenatalSeries([
      {
        id: 'c-ob-1',
        encounterDate: '2026-09-01',
        obGyneExam: {
          gestationalAgeWeeks: 24,
          fundicHeightCm: 24,
          fetalHeartToneBpm: 144,
          fetalPresentation: 'Cephalic',
        },
      },
      {
        id: 'c-ob-2',
        encounterDate: '2026-11-01',
        obGyneExam: {
          gestationalAgeWeeks: 32,
          fundicHeightCm: 28,
          fetalHeartToneBpm: 150,
          fetalPresentation: 'Cephalic',
        },
      },
    ]);

    expect(obSeries[0].expectedFundicHeightCm).toBe(24);
    expect(obSeries[0].isFundicHeightAbnormal).toBe(false);
    expect(obSeries[1].fundicHeightVarianceCm).toBe(-4);
    expect(obSeries[1].isFundicHeightAbnormal).toBe(true);

    const peds = extractPediatricMilestonesHistory([
      {
        id: 'c-peds',
        encounterDate: '2026-10-01',
        pediatricMilestones: [
          {
            milestoneVisitAge: '12 months',
            grossMotorStatus: 'Age-appropriate',
            languageStatus: 'Delayed speech',
            dangerSigns: ['No single words by 12m'],
          },
        ],
      },
    ]);
    expect(peds.length).toBe(1);
    expect(peds[0].hasDelayedDomain).toBe(true);
    expect(peds[0].dangerSigns).toEqual(['No single words by 12m']);

    const headsss = extractAdolescentHeadsssHistory([
      {
        id: 'c-adol',
        encounterDate: '2026-11-05',
        adolescentAssessment: {
          tannerStage: 4,
          depressionScreenPositive: true,
        },
        headsssAssessments: [
          {
            domain: 'Suicide',
            assessmentText: 'Positive mood screen',
            hasRedFlags: true,
            redFlags: ['PHQ-A elevated'],
          },
        ],
      },
    ]);
    expect(headsss.length).toBe(1);
    expect(headsss[0].totalRedFlags).toBe(2);
    expect(headsss[0].flaggedDomains).toEqual(['Suicide']);
  });
});

describe('longitudinalTrends — Patient Clinical Assessments & Strict >=2 Trend Gating', () => {
  test('emits clean structured cards for all types and omits mental health trend when <2 scored entries exist', () => {
    const singlePhq9 = extractPatientClinicalAssessmentSummaries([
      {
        id: 'a-1',
        assessmentType: 'PHQ9',
        date: '2026-10-01',
        assessedBy: 'Dr. Santos',
        scoresJson: JSON.stringify({ total: 4 }),
        findingsJson: JSON.stringify({
          recommendations: ['Maintain sleep routine'],
        }),
      },
      {
        id: 'a-2',
        assessmentType: 'OccupationalHealth',
        date: '2026-11-01',
        scoresJson: JSON.stringify({ fitnessForWork: 'Fit' }),
        findingsJson: JSON.stringify({ notes: 'Cleared for duty' }),
      },
      {
        id: 'a-bad',
        assessmentType: 'CervicalScreening',
        date: '2026-11-02',
        scoresJson: '{bad json',
        findingsJson: '{bad json',
      },
    ]);

    expect(singlePhq9.cards.length).toBe(3);
    expect(singlePhq9.cards.find((c) => c.id === 'a-1')?.headline).toBe(
      'Score 4/27 (Minimal)'
    );
    // CRITICAL: Only 1 PHQ9 entry -> NO trendSeries emitted!
    expect(singlePhq9.trendSeries.length).toBe(0);
  });

  test('emits mental health trendSeries strictly when >=2 scored entries exist (including hyphenated variants)', () => {
    const res = extractPatientClinicalAssessmentSummaries([
      {
        id: 'p-1',
        assessmentType: 'PHQ-9',
        date: '2026-09-01',
        scoresJson: JSON.stringify({ total: 11 }),
      },
      {
        id: 'p-2',
        assessmentType: 'PHQ9',
        date: '2026-11-01',
        scoresJson: JSON.stringify({ total: 6 }),
      },
      {
        id: 'g-1',
        assessmentType: 'GAD-7',
        date: '2026-11-01',
        scoresJson: JSON.stringify({ total: 8 }),
      },
      {
        id: 'c-1',
        assessmentType: 'C-SSRS',
        date: '2026-09-01',
        scoresJson: JSON.stringify({ score: 2 }),
      },
      {
        id: 'c-2',
        assessmentType: 'CSSRS',
        date: '2026-11-01',
        scoresJson: JSON.stringify({ score: 0 }),
      },
    ]);

    expect(res.trendSeries.length).toBe(2); // PHQ9 (2 pts) and CSSRS (2 pts), NOT GAD7 (1 pt)
    const phq = res.trendSeries.find((s) => s.assessmentType === 'PHQ9');
    expect(phq?.latestScore).toBe(6);
    expect(phq?.previousScore).toBe(11);
    expect(phq?.delta).toBe(-5);

    const cssrs = res.trendSeries.find((s) => s.assessmentType === 'CSSRS');
    expect(cssrs?.latestScore).toBe(0);
    expect(cssrs?.delta).toBe(-2);
  });

  test('Iteration 2 regression: parseNumericLabValue rejects range strings & HPF microscopy counts while preserving valid comparators/units', () => {
    expect(parseNumericLabValue(null, '70-99')).toBeNull();
    expect(parseNumericLabValue(null, '70 - 99')).toBeNull();
    expect(parseNumericLabValue(null, '3-5/hpf')).toBeNull();
    expect(parseNumericLabValue(null, '0-2/hpf')).toBeNull();
    expect(parseNumericLabValue(null, '10-15/lpf')).toBeNull();
    expect(parseNumericLabValue(null, '-3.0 - 3.0')).toBeNull();
    expect(parseNumericLabValue(null, '-5 - -1')).toBeNull();

    expect(parseNumericLabValue(null, '< 130')).toBe(130);
    expect(parseNumericLabValue(null, '> 40')).toBe(40);
    expect(parseNumericLabValue(null, '-3.5')).toBe(-3.5);
    expect(parseNumericLabValue(null, '5.8%')).toBe(5.8);
    expect(parseNumericLabValue(null, '140 mg/dL')).toBe(140);
    expect(parseNumericLabValue(null, '6.2 10^3/uL')).toBe(6.2);
  });

  test('Iteration 2 regression: NaN/Infinity guards in NCD trajectory, summary, and OB/GYN antenatal series', () => {
    const traj = buildNcdRiskTrajectory([
      {
        id: 'ncd-nan',
        assessmentDate: '2026-11-01',
        riskBand: 'BandB',
        calculatedRiskScorePercent: Number.NaN,
        fastingBloodSugarMgDl: Number.NaN,
        totalCholesterolMgDl: Number.POSITIVE_INFINITY,
      },
    ]);
    expect(traj.points[0].riskScorePercent).toBe(15);
    expect(traj.points[0].fastingBloodSugarMgDl).toBeNull();
    expect(traj.points[0].totalCholesterolMgDl).toBeNull();

    const patNcd = summarizePatientNcdQuestionnaire({
      id: 'q-nan',
      qid19FbsMgdl: Number.NaN,
      qid20CholeVal: Number.POSITIVE_INFINITY,
    });
    expect(patNcd?.fastingBloodSugarMgDl).toBeNull();
    expect(patNcd?.totalCholesterolMgDl).toBeNull();

    const obSeries = extractObGyneAntenatalSeries([
      {
        id: 'ob-nan',
        encounterDate: '2026-11-01',
        obGyneExam: {
          gestationalAgeWeeks: Number.NaN,
          fundicHeightCm: Number.POSITIVE_INFINITY,
          fetalHeartToneBpm: Number.NaN,
          gravidity: Number.NaN,
          parity: Number.NEGATIVE_INFINITY,
        },
      },
    ]);
    expect(obSeries[0].gestationalAgeWeeks).toBeNull();
    expect(obSeries[0].fundicHeightCm).toBeNull();
    expect(obSeries[0].expectedFundicHeightCm).toBeNull();
    expect(obSeries[0].fundicHeightVarianceCm).toBeNull();
    expect(obSeries[0].isFundicHeightAbnormal).toBe(false);
    expect(obSeries[0].fetalHeartToneBpm).toBeNull();
    expect(obSeries[0].isFetalHeartToneAbnormal).toBe(false);
    expect(obSeries[0].gravidity).toBeNull();
    expect(obSeries[0].parity).toBeNull();
  });

  test('Iteration 2 regression: prototype-chain assessmentType keys do not leak Object.prototype properties', () => {
    const res = extractPatientClinicalAssessmentSummaries([
      { id: 'p-1', assessmentType: 'toString', date: '2026-11-01' },
      { id: 'p-2', assessmentType: 'constructor', date: '2026-11-02' },
      { id: 'p-3', assessmentType: 'valueOf', date: '2026-11-03' },
      { id: 'p-4', assessmentType: 'hasOwnProperty', date: '2026-11-04' },
      { id: 'p-5', assessmentType: '__proto__', date: '2026-11-05' },
    ]);
    expect(res.cards.length).toBe(5);
    for (const card of res.cards) {
      expect(typeof card.typeLabel).toBe('string');
      expect(card.typeLabel.length).toBeGreaterThan(0);
      expect(card.categoryGroup).toBe('occupational_dental_vision');
      expect(card.headline).toBe(`${card.typeLabel} Completed`);
    }
  });

  test('Iteration 2 regression: groupLabAnalyteTrends unifies LOINC + non-LOINC orders sharing analyteCode/name without merging distinct LOINC codes', () => {
    const unified = groupLabAnalyteTrends({
      clinicLabOrders: [
        {
          id: 'o-1',
          orderDate: '2026-09-01',
          observations: [
            {
              analyteCode: 'HBA1C',
              analyteName: 'HbA1c',
              valueText: '7.5',
              numericValue: 7.5,
            },
          ],
        },
        {
          id: 'o-2',
          orderDate: '2026-11-01',
          observations: [
            {
              loincCode: '4548-4',
              analyteCode: 'HBA1C',
              analyteName: 'HbA1c',
              valueText: '6.9',
              numericValue: 6.9,
            },
          ],
        },
      ],
    });
    expect(unified.length).toBe(1);
    expect(unified[0].points.length).toBe(2);
    expect(unified[0].loincCode).toBe('4548-4');

    const distinctLoinc = groupLabAnalyteTrends({
      clinicLabOrders: [
        {
          id: 'o-fasting',
          orderDate: '2026-10-01',
          observations: [
            {
              loincCode: '1558-6',
              analyteCode: 'GLU',
              analyteName: 'Glucose',
              valueText: '98',
              numericValue: 98,
            },
          ],
        },
        {
          id: 'o-random',
          orderDate: '2026-11-01',
          observations: [
            {
              loincCode: '2345-7',
              analyteCode: 'GLU',
              analyteName: 'Glucose',
              valueText: '132',
              numericValue: 132,
            },
          ],
        },
      ],
    });
    expect(distinctLoinc.length).toBe(2);
  });

  test('Iteration 3 regression: parseNumericLabValue rejects unit-only powers & ratios/titers while parsing scientific units', () => {
    expect(parseNumericLabValue(null, '10^3/uL')).toBeNull();
    expect(parseNumericLabValue(null, '10^6/uL')).toBeNull();
    expect(parseNumericLabValue(null, '10^9/L')).toBeNull();
    expect(parseNumericLabValue(null, '120/80')).toBeNull();
    expect(parseNumericLabValue(null, '1/320')).toBeNull();
    expect(parseNumericLabValue(null, '1:160')).toBeNull();

    expect(parseNumericLabValue(null, '6.2 10^3/mm3')).toBe(6.2);
    expect(parseNumericLabValue(null, '6.2 x 10^3/uL')).toBe(6.2);
    expect(parseNumericLabValue(null, '5.0 x10^3/uL')).toBe(5.0);
    expect(parseNumericLabValue(null, '140 mg/dL')).toBe(140);
    expect(parseNumericLabValue(null, '> 40 mg/dL')).toBe(40);
  });

  test('Iteration 3 regression: groupLabAnalyteTrends isolates uncoded same-name patient result under 3-way ambiguity regardless of order', () => {
    const forward = groupLabAnalyteTrends({
      clinicLabOrders: [
        {
          id: 'o1',
          orderDate: '2026-10-01',
          observations: [
            {
              analyteCode: 'PROT_SERUM',
              analyteName: 'Protein',
              valueText: '7.0',
              loincCode: null,
            },
          ],
        },
        {
          id: 'o2',
          orderDate: '2026-10-15',
          observations: [
            {
              analyteCode: 'PROT_URINE',
              analyteName: 'Protein',
              valueText: '15',
              loincCode: '2888-6',
            },
          ],
        },
      ],
      patientLabResults: [
        {
          id: 'p1',
          testName: 'Protein',
          resultValue: '7.2',
          dateResulted: '2026-11-01',
        },
      ],
    });
    expect(forward.length).toBe(3);

    const reverse = groupLabAnalyteTrends({
      clinicLabOrders: [
        {
          id: 'o2',
          orderDate: '2026-10-15',
          observations: [
            {
              analyteCode: 'PROT_URINE',
              analyteName: 'Protein',
              valueText: '15',
              loincCode: '2888-6',
            },
          ],
        },
        {
          id: 'o1',
          orderDate: '2026-10-01',
          observations: [
            {
              analyteCode: 'PROT_SERUM',
              analyteName: 'Protein',
              valueText: '7.0',
              loincCode: null,
            },
          ],
        },
      ],
      patientLabResults: [
        {
          id: 'p1',
          testName: 'Protein',
          resultValue: '7.2',
          dateResulted: '2026-11-01',
        },
      ],
    });
    expect(reverse.length).toBe(3);
  });

  test('Iteration 3 regression: extractPediatricMilestonesHistory does not false-positive on Mastered/Cleared/No delay/No concerns', () => {
    const res = extractPediatricMilestonesHistory([
      {
        id: 'c-peds-ok',
        encounterDate: '2026-10-01T00:00:00Z',
        pediatricMilestones: [
          {
            grossMotorStatus: 'Mastered',
            fineMotorStatus: 'Cleared',
            languageStatus: 'No delay',
            cognitiveStatus: 'No concerns',
            socialEmotionalStatus: 'Age-appropriate',
          },
        ],
      },
      {
        id: 'c-peds-delayed',
        encounterDate: '2026-11-01T00:00:00Z',
        pediatricMilestones: [
          {
            grossMotorStatus: 'No delay',
            languageStatus: 'Delayed speech',
            cognitiveStatus: 'Red flag noted',
          },
        ],
      },
    ]);
    expect(res[0].hasDelayedDomain).toBe(false);
    expect(res[1].hasDelayedDomain).toBe(true);
  });

  test('Iteration 4 regression: groupLabAnalyteTrends is 100% permutation-invariant across all 6 orderings and edge cases', () => {
    const orderA = {
      id: 'ord-a',
      orderDate: '2026-10-01',
      observations: [
        {
          id: 'obs-a',
          analyteCode: 'PROT_SERUM',
          analyteName: 'Protein',
          valueText: '7.0',
          numericValue: 7.0,
          loincCode: null,
        },
      ],
    };
    const orderB = {
      id: 'ord-b',
      orderDate: '2026-10-15',
      observations: [
        {
          id: 'obs-b',
          analyteCode: 'PROT_URINE',
          analyteName: 'Protein',
          valueText: '15',
          numericValue: 15,
          loincCode: '2888-6',
        },
      ],
    };
    const orderC = {
      id: 'ord-c',
      orderDate: '2026-11-01',
      observations: [
        {
          id: 'obs-c',
          analyteCode: '',
          analyteName: 'Protein',
          valueText: '7.2',
          numericValue: 7.2,
          loincCode: null,
        },
      ],
    };

    const perms = [
      [orderA, orderB, orderC], // ABC
      [orderA, orderC, orderB], // ACB
      [orderB, orderA, orderC], // BAC
      [orderB, orderC, orderA], // BCA
      [orderC, orderA, orderB], // CAB
      [orderC, orderB, orderA], // CBA
    ];

    const baseline = groupLabAnalyteTrends({ clinicLabOrders: perms[0] });
    expect(baseline.length).toBe(3);
    const baselineJson = JSON.stringify(baseline);
    for (let i = 1; i < perms.length; i++) {
      const res = groupLabAnalyteTrends({ clinicLabOrders: perms[i] });
      expect(res.length).toBe(3);
      expect(JSON.stringify(res)).toBe(baselineJson);
    }

    // Same-code / different-LOINC (+ un-LOINCed coded + uncoded) across reverse orders
    const sameCodeDiffLoinc1 = {
      id: 'glu-1',
      orderDate: '2026-10-01',
      observations: [
        { id: 'g1', analyteCode: 'GLU', analyteName: 'Glucose', valueText: '95', loincCode: '1558-6' },
      ],
    };
    const sameCodeDiffLoinc2 = {
      id: 'glu-2',
      orderDate: '2026-10-10',
      observations: [
        { id: 'g2', analyteCode: 'GLU', analyteName: 'Glucose', valueText: '140', loincCode: '2345-7' },
      ],
    };
    const sameCodeNoLoinc = {
      id: 'glu-3',
      orderDate: '2026-10-20',
      observations: [
        { id: 'g3', analyteCode: 'GLU', analyteName: 'Glucose', valueText: '105', loincCode: null },
      ],
    };
    const uncodedGlu = {
      id: 'glu-4',
      orderDate: '2026-10-25',
      observations: [
        { id: 'g4', analyteCode: '', analyteName: 'Glucose', valueText: '110', loincCode: null },
      ],
    };

    const twoLoincFwd = groupLabAnalyteTrends({ clinicLabOrders: [sameCodeDiffLoinc1, sameCodeDiffLoinc2] });
    const twoLoincRev = groupLabAnalyteTrends({ clinicLabOrders: [sameCodeDiffLoinc2, sameCodeDiffLoinc1] });
    expect(twoLoincFwd.length).toBe(2);
    expect(JSON.stringify(twoLoincFwd)).toBe(JSON.stringify(twoLoincRev));

    const fourWayFwd = groupLabAnalyteTrends({
      clinicLabOrders: [sameCodeDiffLoinc1, sameCodeDiffLoinc2, sameCodeNoLoinc, uncodedGlu],
    });
    const fourWayRev = groupLabAnalyteTrends({
      clinicLabOrders: [uncodedGlu, sameCodeNoLoinc, sameCodeDiffLoinc2, sameCodeDiffLoinc1],
    });
    expect(fourWayFwd.length).toBe(4);
    expect(JSON.stringify(fourWayFwd)).toBe(JSON.stringify(fourWayRev));

    // Same-LOINC / different-name & different-code
    const a1c1 = {
      id: 'a1c-1',
      orderDate: '2026-10-01',
      observations: [
        { id: 'a1', analyteCode: 'HBA1C', analyteName: 'HbA1c', valueText: '6.5', loincCode: '4548-4' },
      ],
    };
    const a1c2 = {
      id: 'a1c-2',
      orderDate: '2026-11-01',
      observations: [
        { id: 'a2', analyteCode: 'A1C_DCCT', analyteName: 'Hemoglobin A1c', valueText: '6.2', loincCode: '4548-4' },
      ],
    };
    const sameLoincFwd = groupLabAnalyteTrends({ clinicLabOrders: [a1c1, a1c2] });
    const sameLoincRev = groupLabAnalyteTrends({ clinicLabOrders: [a1c2, a1c1] });
    expect(sameLoincFwd.length).toBe(1);
    expect(sameLoincFwd[0].points.length).toBe(2);
    expect(JSON.stringify(sameLoincFwd)).toBe(JSON.stringify(sameLoincRev));

    // Cross-name code-to-LOINC propagation across all 6 permutations
    const crossA = {
      id: 'x-a',
      orderDate: '2026-10-01',
      observations: [
        { id: 'xa', analyteCode: 'GLU_F', analyteName: 'Fasting Glucose', valueText: '92', loincCode: '1558-6' },
      ],
    };
    const crossB = {
      id: 'x-b',
      orderDate: '2026-10-15',
      observations: [
        { id: 'xb', analyteCode: 'GLU_F', analyteName: 'Glucose', valueText: '96', loincCode: null },
      ],
    };
    const crossC = {
      id: 'x-c',
      orderDate: '2026-11-01',
      observations: [
        { id: 'xc', analyteCode: '', analyteName: 'Glucose', valueText: '99', loincCode: null },
      ],
    };
    const crossPerms = [
      [crossA, crossB, crossC],
      [crossA, crossC, crossB],
      [crossB, crossA, crossC],
      [crossB, crossC, crossA],
      [crossC, crossA, crossB],
      [crossC, crossB, crossA],
    ];
    const crossBase = groupLabAnalyteTrends({ clinicLabOrders: crossPerms[0] });
    expect(crossBase.length).toBe(1);
    expect(crossBase[0].points.length).toBe(3);
    expect(crossBase[0].loincCode).toBe('1558-6');
    const crossBaseJson = JSON.stringify(crossBase);
    for (let i = 1; i < crossPerms.length; i++) {
      expect(JSON.stringify(groupLabAnalyteTrends({ clinicLabOrders: crossPerms[i] }))).toBe(
        crossBaseJson
      );
    }

    // Object.prototype key safety
    const protoOrders = groupLabAnalyteTrends({
      clinicLabOrders: [
        {
          id: 'proto-1',
          orderDate: '2026-11-01',
          observations: [
            { id: 'p-1', analyteCode: 'constructor', analyteName: 'toString', valueText: '1.1', loincCode: '__proto__' },
            { id: 'p-2', analyteCode: 'hasOwnProperty', analyteName: 'valueOf', valueText: '2.2', loincCode: null },
          ],
        },
      ],
      patientLabResults: [
        { id: 'p-3', testName: '__proto__', resultValue: '3.3', dateResulted: '2026-11-02' },
      ],
    });
    expect(protoOrders.length).toBe(3);
  });

  test('Iteration 4 regression: clause-aware pediatric milestone negation parser handles compound/multi-word negations and contrast clauses', () => {
    const negativePhrases = [
      'Mastered',
      'Cleared',
      'No gross motor delay',
      'No fine motor concerns',
      'No significant developmental delay',
      'No delays or concerns',
      'No red flags or concerns',
      'No clinical concerns',
      'Without any concerns',
      'No speech or language delay',
      'Denies any developmental concerns',
      'Concerns: absent',
      'No delays, concerns, or red flags',
      'red-flag-free',
      'red flag free',
      'Concerns - absent',
      'Delay - ruled out',
      'Red flags - none',
      'Concerns — absent',
      'Delay - not noted',
      'non-delayed',
      'nondelayed',
      'non-abnormal',
      'non-concerning',
    ];
    for (const phrase of negativePhrases) {
      expect(hasDelayedMilestoneText(phrase)).toBe(false);
      const [entry] = extractPediatricMilestonesHistory([
        {
          id: `neg-${phrase}`,
          encounterDate: '2026-11-01T00:00:00Z',
          pediatricMilestones: [{ grossMotorStatus: phrase }],
        },
      ]);
      expect(entry.hasDelayedDomain).toBe(false);
    }

    const positiveOrMixedPhrases = [
      'Delayed speech',
      'Red flag noted',
      'Fine motor concern',
      'Absent reflex',
      'Not age-appropriate',
      'non-age-appropriate',
      'non-at-par',
      'Not without red flags',
      'Cannot rule out delay',
      'No delay, however delayed speech noted',
      'No gross motor delay; fine motor concern present',
      'No concerns in speech, but motor delay noted',
      'No delay - fine motor concern',
      'No delay — fine motor concern',
    ];
    for (const phrase of positiveOrMixedPhrases) {
      expect(hasDelayedMilestoneText(phrase)).toBe(true);
      const [entry] = extractPediatricMilestonesHistory([
        {
          id: `pos-${phrase}`,
          encounterDate: '2026-11-01T00:00:00Z',
          pediatricMilestones: [{ languageStatus: phrase }],
        },
      ]);
      expect(entry.hasDelayedDomain).toBe(true);
    }
  });

  test('Iteration 4 regression: isFlagAbnormal respects word boundaries (Follow-up is not abnormal)', () => {
    expect(isFlagAbnormal('Follow-up')).toBe(false);
    expect(isFlagAbnormal('Normal')).toBe(false);
    expect(isFlagAbnormal('High')).toBe(true);
    expect(isFlagAbnormal('Low')).toBe(true);
    expect(isFlagAbnormal('H')).toBe(true);
    expect(isFlagAbnormal('L')).toBe(true);
    expect(isFlagAbnormal('Critical High')).toBe(true);
    expect(isFlagAbnormal('Abnormal')).toBe(true);

    const [series] = groupLabAnalyteTrends({
      patientLabResults: [
        {
          id: 'fu-1',
          testName: 'TSH',
          resultValue: '2.5',
          flag: 'Follow-up',
          dateResulted: '2026-11-01',
        },
      ],
    });
    expect(series.isLatestAbnormal).toBe(false);
  });
});
