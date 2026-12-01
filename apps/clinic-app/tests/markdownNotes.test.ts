import { describe, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyMarkdownFormat,
  hasMarkdownSyntax,
  isSafeMarkdownUrl,
  parseInlineMarkdown,
  parseMarkdown,
  stripMarkdown,
  stripMarkdownSingleLine,
} from '../utils/markdown';

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
}));

const { normalizeCensusDisplayField, resolveCensusIsolatedServiceRows } = await import(
  '../services/clinicService'
);

const APP_ROOT = path.resolve(import.meta.dir, '..');

function readAppFile(relativePath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relativePath), 'utf8');
}

describe('Markdown Parser & Sanitizer (utils/markdown.ts)', () => {
  test('parses headings levels 1 through 4 with nested inline formatting', () => {
    const md = [
      '# Chief Complaint',
      '## History of **Present** Illness',
      '### *Physical* Exam',
      '#### Follow-up `72h`',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toEqual({
      type: 'heading',
      level: 1,
      children: [{ type: 'text', text: 'Chief Complaint' }],
    });
    expect(blocks[1]).toEqual({
      type: 'heading',
      level: 2,
      children: [
        { type: 'text', text: 'History of ' },
        { type: 'bold', children: [{ type: 'text', text: 'Present' }] },
        { type: 'text', text: ' Illness' },
      ],
    });
    expect(blocks[2]?.type).toBe('heading');
    expect(blocks[3]?.type).toBe('heading');
  });

  test('parses bold, italic, bold-italic, strikethrough, inline code, and nested styles', () => {
    const nodes = parseInlineMarkdown(
      '**Fever** for *3 days*, ___urgent___, ~~amoxicillin~~, `CBC + Platelet`, and **bold with *italic* inside**.'
    );

    expect(nodes.some((n) => n.type === 'bold')).toBe(true);
    expect(nodes.some((n) => n.type === 'italic')).toBe(true);
    expect(nodes.some((n) => n.type === 'boldItalic')).toBe(true);
    expect(nodes.some((n) => n.type === 'strikethrough')).toBe(true);
    expect(nodes.some((n) => n.type === 'code' && n.text === 'CBC + Platelet')).toBe(true);
    const nestedBold = nodes.find(
      (n) => n.type === 'bold' && n.children.some((c) => c.type === 'italic')
    );
    expect(nestedBold).toBeDefined();
  });

  test('preserves clinical shorthand and medical expressions without accidental italics', () => {
    const samples = [
      'WBC_count elevated, bp_systolic_mmhg 140',
      'Superficial abrasion 2*3 cm over right forearm',
      'Give 5mg * 2 daily after meals',
      'Escaped \\*asterisk\\* stays literal',
    ];

    for (const sample of samples) {
      const nodes = parseInlineMarkdown(sample);
      expect(nodes.every((n) => n.type === 'text')).toBe(true);
    }
    expect(parseInlineMarkdown('Escaped \\*asterisk\\* stays literal')).toEqual([
      { type: 'text', text: 'Escaped *asterisk* stays literal' },
    ]);
  });

  test('validates safe URL schemes and neutralizes unsafe XSS link protocols', () => {
    expect(isSafeMarkdownUrl('https://doh.gov.ph/guidelines')).toBe(true);
    expect(isSafeMarkdownUrl('http://clinic.local/lab')).toBe(true);
    expect(isSafeMarkdownUrl('mailto:doctor@clinic.ph')).toBe(true);
    expect(isSafeMarkdownUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMarkdownUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeMarkdownUrl('vbscript:msgbox(1)')).toBe(false);

    const safeNodes = parseInlineMarkdown('See [DOH Guidelines](https://doh.gov.ph/guide).');
    expect(safeNodes).toEqual([
      { type: 'text', text: 'See ' },
      { type: 'link', label: 'DOH Guidelines', href: 'https://doh.gov.ph/guide' },
      { type: 'text', text: '.' },
    ]);

    const unsafeNodes = parseInlineMarkdown('Click [malicious](javascript:alert(1)) now');
    expect(unsafeNodes).toEqual([{ type: 'text', text: 'Click malicious now' }]);
  });

  test('parses unordered lists, nested items, ordered lists, and task checklists', () => {
    const md = [
      '- Fever x 3 days',
      '  - Peak temp **38.9C**',
      '- [x] Baseline vitals recorded',
      '- [ ] Repeat CBC after 48h',
      '',
      '1. Paracetamol 500mg q6h PRN',
      '2. Oral rehydration therapy',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.type).toBe('list');
    if (blocks[0]?.type === 'list') {
      expect(blocks[0].ordered).toBe(false);
      expect(blocks[0].items).toHaveLength(4);
      expect(blocks[0].items[0].indent).toBe(0);
      expect(blocks[0].items[1].indent).toBe(1);
      expect(blocks[0].items[2].checked).toBe(true);
      expect(blocks[0].items[3].checked).toBe(false);
    }

    expect(blocks[1]?.type).toBe('list');
    if (blocks[1]?.type === 'list') {
      expect(blocks[1].ordered).toBe(true);
      expect(blocks[1].start).toBe(1);
      expect(blocks[1].items).toHaveLength(2);
    }
  });

  test('parses blockquotes, horizontal rules, fenced code blocks, and GFM tables', () => {
    const md = [
      '> **Red flag warning:** Return immediately for dyspnea or chest pain.',
      '',
      '---',
      '',
      '| Test | Result | Reference |',
      '| :--- | :---: | ---: |',
      '| Hemoglobin | **13.5** | 12.0-16.0 |',
      '| Platelets | 210 | 150-450 |',
      '',
      '```',
      'BP Trend: 130/80 -> 122/78',
      '```',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual(['blockquote', 'hr', 'table', 'codeBlock']);

    const tableBlock = blocks[2];
    if (tableBlock?.type === 'table') {
      expect(tableBlock.alignments).toEqual(['left', 'center', 'right']);
      expect(tableBlock.headers).toHaveLength(3);
      expect(tableBlock.rows).toHaveLength(2);
    }
  });

  test('preserves single line breaks in clinical notes and normalizes legacy V1 <br> tags', () => {
    const v1Note = 'HEENT: Pink palpebral conjunctivae<br/>Lungs: Clear breath sounds\nHeart: Normal rate and rhythm';
    const blocks = parseMarkdown(v1Note);
    expect(blocks).toHaveLength(1);
    if (blocks[0]?.type === 'paragraph') {
      expect(blocks[0].lines).toHaveLength(3);
    }
    expect(stripMarkdown(v1Note)).toBe(
      'HEENT: Pink palpebral conjunctivae\nLungs: Clear breath sounds\nHeart: Normal rate and rhythm'
    );
  });

  test('hasMarkdownSyntax and stripMarkdown distinguish plain vs formatted notes', () => {
    expect(hasMarkdownSyntax('Patient reports mild headache since yesterday.')).toBe(false);
    expect(hasMarkdownSyntax('### Assessment\n- **Acute viral URI**')).toBe(true);
    expect(stripMarkdown('### Plan\n- **Hydrate** well\n- Return if *fever* persists')).toBe(
      'Plan\n\n• Hydrate well\n• Return if fever persists'
    );
  });

  test('stripMarkdownSingleLine collapses headings, emphasis, lists, rules, and breaks into clean single-line text', () => {
    expect(stripMarkdownSingleLine(null)).toBe('');
    expect(stripMarkdownSingleLine(undefined)).toBe('');
    expect(stripMarkdownSingleLine('   \n  ')).toBe('');
    expect(stripMarkdownSingleLine('---')).toBe('');

    const formattedAssessment = [
      '### Assessment',
      '- **Acute viral URI** with *mild pharyngitis*',
      '- Rule out ~~bacterial~~ `strep`',
      '',
      '---',
      '',
      'See [DOH Protocol](https://doh.gov.ph/uri)',
    ].join('\n');

    const single = stripMarkdownSingleLine(formattedAssessment);
    expect(single).not.toContain('###');
    expect(single).not.toContain('**');
    expect(single).not.toContain('*');
    expect(single).not.toContain('~~');
    expect(single).not.toContain('`');
    expect(single).not.toContain('\n');
    expect(single).not.toContain('---');
    expect(single).toContain('Assessment');
    expect(single).toContain('Acute viral URI with mild pharyngitis');
    expect(single).toContain('Rule out bacterial strep');
    expect(single).toContain('See DOH Protocol');

    // Preserves clinical shorthand, ICD-10 brackets, and plain diagnoses verbatim
    expect(stripMarkdownSingleLine('[J06.9] Acute URTI (Primary)')).toBe('[J06.9] Acute URTI (Primary)');
    expect(stripMarkdownSingleLine('WBC_count elevated, lesion 2*3 cm')).toBe('WBC_count elevated, lesion 2*3 cm');
    expect(stripMarkdownSingleLine('Line 1<br/>Line 2')).toBe('Line 1 · Line 2');
  });

  test('normalizeCensusDisplayField & resolveCensusIsolatedServiceRows strip Markdown syntax while preserving ICD brackets and empty sentinels', () => {
    expect(normalizeCensusDisplayField('[J06.9] Acute URTI')).toBe('[J06.9] Acute URTI');
    expect(normalizeCensusDisplayField('N/A - Non-doctor visit')).toBe('');
    expect(normalizeCensusDisplayField('—')).toBe('');
    expect(normalizeCensusDisplayField('---')).toBe('');
    expect(normalizeCensusDisplayField('**None**')).toBe('');
    expect(normalizeCensusDisplayField('### Impression\n- **Acute bronchitis** (mild)')).toBe(
      'Impression · • Acute bronchitis (mild)'
    );

    const rows = resolveCensusIsolatedServiceRows({
      id: 'q-md-1',
      queueNumber: 'Q-099',
      visitType: 'AcuteIllnessConsultation',
      acuity: 'Routine',
      checkInTime: '2026-12-01T08:00:00Z',
      triageTime: '2026-12-01T08:05:00Z',
      patientCode: 'PAT-099',
      patientName: 'Dela Cruz, Ana',
      age: 30,
      sex: 'Female',
      chiefComplaint: '**Productive cough** x 3 days',
      attendingNurse: 'Nurse Maria, RN',
      nurseAssessment: '- Afebrile\n- **Mild wheezing**',
      vitalsSnapshot: 'BP 118/76',
      attendingDoctor: 'Dr. Santos',
      doctorDiagnosis: '### Primary\n- **[J20.9] Acute Bronchitis**',
      clinicalAssessment: 'Start **Amoxicillin** 500mg TID',
      rosCategory: 'Respiratory',
      consultationFee: 500,
    });

    const triageRow = rows.find((r) => r.serviceName === 'Vitals & Triage');
    const doctorRow = rows.find((r) => r.serviceName === 'Doctor Consultation');
    expect(triageRow?.chiefComplaint).toBe('Productive cough x 3 days');
    expect(triageRow?.nurseAssessment).toBe('• Afebrile · • Mild wheezing');
    expect(doctorRow?.doctorDiagnosis).toBe('Primary · • [J20.9] Acute Bronchitis');
    expect(doctorRow?.clinicalAssessment).toBe('Start Amoxicillin 500mg TID');
  });
});

describe('Markdown Toolbar Formatting Engine (applyMarkdownFormat)', () => {
  test('wraps selected text and toggles off when already wrapped', () => {
    const wrapped = applyMarkdownFormat('Acute pharyngitis noted', { start: 0, end: 17 }, 'bold');
    expect(wrapped.value).toBe('**Acute pharyngitis** noted');
    expect(wrapped.selection).toEqual({ start: 2, end: 19 });

    const unwrapped = applyMarkdownFormat(wrapped.value, wrapped.selection, 'bold');
    expect(unwrapped.value).toBe('Acute pharyngitis noted');
    expect(unwrapped.selection).toEqual({ start: 0, end: 17 });
  });

  test('inserts placeholder and selects it when cursor has no selection', () => {
    const result = applyMarkdownFormat('Plan: ', { start: 6, end: 6 }, 'italic');
    expect(result.value).toBe('Plan: *italic text*');
    expect(result.selection).toEqual({ start: 7, end: 18 });
  });

  test('formats multi-line selections into bullet lists, switches to numbered lists, and toggles off', () => {
    const initial = 'Rest at home\nHydrate well\nMonitor temperature';
    const bullets = applyMarkdownFormat(initial, { start: 0, end: initial.length }, 'bulletList');
    expect(bullets.value).toBe('- Rest at home\n- Hydrate well\n- Monitor temperature');

    // Switching list type replaces `- ` with `1. ` cleanly instead of stacking `1. - `
    const ordered = applyMarkdownFormat(
      bullets.value,
      { start: 0, end: bullets.value.length },
      'orderedList'
    );
    expect(ordered.value).toBe('1. Rest at home\n2. Hydrate well\n3. Monitor temperature');

    // Re-clicking orderedList toggles numbers off cleanly
    const plain = applyMarkdownFormat(
      ordered.value,
      { start: 0, end: ordered.value.length },
      'orderedList'
    );
    expect(plain.value).toBe(initial);
  });

  test('supports heading, checklist, blockquote, code, and divider actions', () => {
    expect(applyMarkdownFormat('Assessment', { start: 0, end: 10 }, 'heading').value).toBe(
      '### Assessment'
    );
    expect(applyMarkdownFormat('Order CBC', { start: 9, end: 9 }, 'checklist').value).toBe(
      '- [ ] Order CBC'
    );
    expect(applyMarkdownFormat('Red flag note', { start: 0, end: 13 }, 'quote').value).toBe(
      '> Red flag note'
    );
    expect(applyMarkdownFormat('HbA1c', { start: 0, end: 5 }, 'code').value).toBe('`HbA1c`');
    expect(applyMarkdownFormat('Section 1', { start: 9, end: 9 }, 'divider').value).toBe(
      'Section 1\n\n---\n\n'
    );
  });
});

describe('Clinic App Markdown Integration Contracts', () => {
  test('Consultations screen upgrades SOAP & Home Instructions editors to MarkdownEditor', () => {
    const src = readAppFile('navigation/screens/Consultations.screen.tsx');
    expect(src).toContain('testID="consultation-subjective-editor"');
    expect(src).toContain('testID="consultation-objective-editor"');
    expect(src).toContain('testID="consultation-assessment-editor"');
    expect(src).toContain('testID="consultation-plan-editor"');
    expect(src).toContain('testID="consultation-home-instructions-editor"');
    expect(src).toContain('testID="consultation-referral-summary-editor"');
    expect(src).toContain('<MarkdownText');
  });

  test('EncountersTimelineTab renders SOAP, Home Instructions, and Health Screening notes via MarkdownText', () => {
    const src = readAppFile('components/chart/EncountersTimelineTab.tsx');
    expect(src).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(src).toContain('<MarkdownText emptyText="No subjective narrative documented.">');
    expect(src).toContain('<MarkdownText emptyText="No narrative assessment documented.">');
    expect(src).toContain('<MarkdownText emptyText="No management plan documented.">');
    expect(src).toContain('HOME INSTRUCTIONS');
    expect(src).toContain('<MarkdownText>{hs.clinicalImpression}</MarkdownText>');
    expect(src).toContain('<MarkdownText>{hs.preventiveCounselingNotes}</MarkdownText>');
    expect(src).toContain('<MarkdownText>{hs.nurseScreeningNotes}</MarkdownText>');
  });

  test('Adjacent clinical note surfaces support Markdown rendering and editing', () => {
    expect(readAppFile('components/consultation/NursePreAssessmentCard.tsx')).toContain('<MarkdownText');
    expect(readAppFile('components/chart/AdministrativeDocumentsTab.tsx')).toContain('<MarkdownText');
    expect(readAppFile('components/chart/NursingProceduresTab.tsx')).toContain('<MarkdownText');
    expect(readAppFile('components/chart/NursingProceduresTab.tsx')).toContain('<MarkdownEditor');
    expect(readAppFile('components/chart/ClinicalHistoryTab.tsx')).toContain('<MarkdownText');
    expect(readAppFile('components/consultation/VitalsFormFields.tsx')).toContain('<MarkdownEditor');
    expect(readAppFile('components/screening/HealthScreeningModal.tsx')).toContain('<MarkdownEditor');
    expect(readAppFile('components/screening/HealthScreeningModal.tsx')).toContain('<MarkdownText');
    expect(readAppFile('components/patient/IssueMedicalCertificateModal.tsx')).toContain('<MarkdownEditor');
    expect(readAppFile('components/patient/IssueReferralLetterModal.tsx')).toContain('<MarkdownEditor');
  });

  test('MarkdownEditor provides clickable formatting toolbar, canonical Write/Preview tabs, and signed read-only MarkdownText view', () => {
    const src = readAppFile('components/ui/MarkdownEditor.tsx');
    expect(src).toContain("value: 'write'");
    expect(src).toContain("value: 'preview'");
    expect(src).toContain('variant="segmented"');
    expect(src).toContain('applyMarkdownFormat');
    expect(src).toContain('<MarkdownText emptyText={emptyReadOnlyText}>{value}</MarkdownText>');
    expect(src).toContain('<MarkdownText emptyText={emptyPreviewText}>{value}</MarkdownText>');
  });

  test('Consultations screen strips Markdown in single-line pre-fills/handoffs and renders MedCert/Referral previews via MarkdownText', () => {
    const src = readAppFile('navigation/screens/Consultations.screen.tsx');
    expect(src).toContain("import { stripMarkdownSingleLine } from '../../utils/markdown';");
    expect(src).toContain('clinicalDiagnosis: stripMarkdownSingleLine(assessment) || undefined');
    expect(src).toContain('stripMarkdownSingleLine(assessment) ||');
    expect(src).toContain('clinicalDiagnosis: stripMarkdownSingleLine(assessment),');
    expect(src).toContain("const cleanNurseNotes = stripMarkdownSingleLine(proc.clinicalNotes) || 'Tolerated well';");
    expect(src).toContain("(Assessment: ${stripMarkdownSingleLine(assessment) || 'Evaluation'})");
    expect(src).toContain('Diagnosis: {stripMarkdownSingleLine(issuedMedCert.diagnosis)}');
    expect(src).toContain('{issuedMedCert.remarks}');
    expect(src).toContain('{issuedReferral.reasonForReferral}');
    expect(src).toContain('primaryDiagnosisText() && refDiagnosis === primaryDiagnosisText()');
  });

  test('Remaining clinical display surfaces, tables, and search filters harden Markdown rendering and stripping', () => {
    const otcModal = readAppFile('components/dashboard/OtcDispensingReviewModal.tsx');
    expect(otcModal).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(otcModal).toContain('{group.preAssessmentNotes}');
    expect(otcModal).toContain('{homeInstructionsText}');

    const otcCard = readAppFile('components/chart/PatientOtcDispensingCard.tsx');
    expect(otcCard).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(otcCard).toContain('{homeInstructionsText}');

    const dentalTab = readAppFile('components/chart/DentalChartTab.tsx');
    expect(dentalTab).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(dentalTab).toContain('emptyText="No remarks recorded."');
    expect(dentalTab).toContain('{proc.clinicalNotes}');

    const rxSlip = readAppFile('components/PrescriptionSlipModal.tsx');
    expect(rxSlip).toContain("import MarkdownText from './ui/MarkdownText';");
    expect(rxSlip).toContain('stripMarkdownSingleLine(slip.clinicalDiagnosis)');
    expect(rxSlip).toContain('{item.remarks}');

    const adminDocs = readAppFile('components/chart/AdministrativeDocumentsTab.tsx');
    expect(adminDocs).toContain('{cert.diagnosis}');
    expect(adminDocs).toContain('{letter.provisionalDiagnosis}');
    expect(adminDocs).toContain('<MarkdownText compact style={styles.detailValue}>');

    const labTab = readAppFile('components/chart/DiagnosticLabTab.tsx');
    expect(labTab).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(labTab).toContain('Diagnosis: {stripMarkdownSingleLine(order.clinicalDiagnosis)}');
    expect(labTab).toContain('{order.pathologistImpression}');

    const patientsScreen = readAppFile('navigation/screens/Patients.screen.tsx');
    expect(patientsScreen).toContain('Diagnosis: {stripMarkdownSingleLine(selectedSlip.clinicalDiagnosis)}');

    const medHistModal = readAppFile('components/patient/StructuredMedicalHistoryModal.tsx');
    expect(medHistModal).toContain("import MarkdownText from '../ui/MarkdownText';");
    expect(medHistModal).toContain('{item.clinicalNotes}');

    const timelineTab = readAppFile('components/chart/EncountersTimelineTab.tsx');
    expect(timelineTab).toContain('stripMarkdown(value).toLowerCase().includes(q)');
    expect(timelineTab).toContain('{stripMarkdownSingleLine(tooth.notes)}');

    const execSummary = readAppFile('components/chart/ExecutiveSummaryTab.tsx');
    expect(execSummary).toContain('{stripMarkdownSingleLine(remarks)}');

    const dashboardScreen = readAppFile('navigation/screens/Dashboard.screen.tsx');
    expect(dashboardScreen).toContain('stripMarkdownSingleLine(sub.doctorDiagnosis)');
    expect(dashboardScreen).toContain('stripMarkdownSingleLine(sub.clinicalAssessment)');
    expect(dashboardScreen).toContain('stripMarkdownSingleLine(item.doctorDiagnosis)');
    expect(dashboardScreen).toContain('stripMarkdownSingleLine(item.clinicalAssessment)');

    const healthScreening = readAppFile('components/screening/HealthScreeningModal.tsx');
    expect(healthScreening).toContain('stripMarkdownSingleLine(clinicalImpression)');
  });

  test('Editor parity gaps in Dashboard triage, VitalsFormFields, and IssueMedicalCertificateModal use MarkdownEditor', () => {
    expect(readAppFile('navigation/screens/Dashboard.screen.tsx')).toContain(
      'testID="dashboard-triage-preassessment-notes-editor"'
    );
    expect(readAppFile('components/consultation/VitalsFormFields.tsx')).toContain(
      'testID="vitals-home-care-instructions-editor"'
    );
    expect(readAppFile('components/patient/IssueMedicalCertificateModal.tsx')).toContain(
      'testID="issue-medcert-remarks-editor"'
    );
  });
});
