import {
  evaluateBloodGlucose,
  evaluateBloodPressure,
  evaluateBmi,
  evaluateHeartRate,
  evaluateOxygenSat,
  evaluatePainScore,
  evaluateRespiratoryRate,
  evaluateTemperature,
  type NormalizedPhysicalExam,
  type NormalizedVitalReading,
  type PhysicalExamInsight,
  type VitalClinicalInsight,
  type VitalUrgencyLevel,
} from '@shared/safe';
import { theme } from '../constants/theme';
import { formatClinicDate, formatClinicDateTime } from '../services/clinicService';
import type { PrintLetterhead } from './receiptHtml';

export type VitalsFlowsheetPdfMode = 'vitals_flowsheet' | 'comprehensive_summary';

export interface VitalsFlowsheetPdfData {
  mode: VitalsFlowsheetPdfMode;
  patientName: string;
  patientCode?: string | null;
  patientAge?: string | number | null;
  patientSex?: string | null;
  ageYears?: number;
  printedAt?: string;
  timeRangeLabel?: string;
  includePeriProcedural?: boolean;
  readings: ReadonlyArray<NormalizedVitalReading>;
  insights?: ReadonlyArray<VitalClinicalInsight>;
  physicalExams?: ReadonlyArray<NormalizedPhysicalExam>;
  physicalExamInsights?: ReadonlyArray<PhysicalExamInsight>;
  attendingClinicianName?: string | null;
}

function escapeHtml(value?: string | number | null): string {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function urgencyClass(level?: VitalUrgencyLevel | 'info'): string {
  switch (level) {
    case 'emergency':
      return 'cell-emergency';
    case 'urgent':
      return 'cell-urgent';
    case 'warning':
      return 'cell-warning';
    case 'routine':
      return 'cell-routine';
    default:
      return '';
  }
}

function badgeClass(level?: VitalUrgencyLevel | 'info'): string {
  switch (level) {
    case 'emergency':
      return 'badge-emergency';
    case 'urgent':
      return 'badge-urgent';
    case 'warning':
      return 'badge-warning';
    case 'routine':
      return 'badge-routine';
    default:
      return 'badge-info';
  }
}

function formatVisionSummary(r: NormalizedVitalReading): string {
  const parts: string[] = [];
  if (r.visualAcuityRight || r.visualAcuityLeft || r.visionBothEyes) {
    parts.push(
      `Uncorr OD:${r.visualAcuityRight || '—'} OS:${r.visualAcuityLeft || '—'}${
        r.visionBothEyes ? ` OU:${r.visionBothEyes}` : ''
      }`
    );
  }
  if (r.visionCorrectedRight || r.visionCorrectedLeft || r.visionCorrectedBoth) {
    parts.push(
      `Corr OD:${r.visionCorrectedRight || '—'} OS:${r.visionCorrectedLeft || '—'}${
        r.visionCorrectedBoth ? ` OU:${r.visionCorrectedBoth}` : ''
      }`
    );
  }
  if (r.nearVisionRight || r.nearVisionLeft || r.nearVisionBoth) {
    parts.push(
      `Near OD:${r.nearVisionRight || '—'} OS:${r.nearVisionLeft || '—'}${
        r.nearVisionBoth ? ` OU:${r.nearVisionBoth}` : ''
      }`
    );
  }
  return parts.join(' | ') || '—';
}

export function buildVitalsFlowsheetPdfHtml(
  data: VitalsFlowsheetPdfData,
  letterhead?: PrintLetterhead
): string {
  const clinicName = letterhead?.header || 'CLINIC EZ HEALTHCARE';
  const subHeader = letterhead?.subHeader || 'Clinical Vitals & Longitudinal Examination Record';
  const address = letterhead?.address || '';
  const contact = letterhead?.contact || '';
  const tin = letterhead?.tin || '';
  const accreditation = letterhead?.accreditationNumber || '';
  const dohLto = letterhead?.dohLto || '';
  const printedAt = data.printedAt || formatClinicDateTime(new Date());
  const isComprehensive = data.mode === 'comprehensive_summary';
  const docTitle = isComprehensive
    ? 'COMPREHENSIVE VITALS & PHYSICAL EXAM SUMMARY'
    : 'CLINICAL VITALS FLOWSHEET';

  const readings = data.readings ?? [];
  const insights = data.insights ?? [];
  const exams = data.physicalExams ?? [];
  const examInsights = data.physicalExamInsights ?? [];

  const insightsHtml =
    insights.length > 0
      ? `
        <div class="section-block">
          <div class="section-title">Automated Clinical Insights</div>
          <div class="insights-grid">
            ${insights
              .map(
                (ins) => `
              <div class="insight-card ${urgencyClass(ins.severity)}">
                <div class="insight-head">
                  <span class="badge ${badgeClass(ins.severity)}">${escapeHtml(ins.severity.toUpperCase())}</span>
                  <strong>${escapeHtml(ins.title)}</strong>
                </div>
                <div class="insight-desc">${escapeHtml(ins.description)}</div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `
      : '';

  const vitalsRowsHtml =
    readings.length > 0
      ? readings
          .map((r) => {
            const bpEval = evaluateBloodPressure(r.systolicBp, r.diastolicBp);
            const hrEval = evaluateHeartRate(r.heartRateBpm);
            const rrEval = evaluateRespiratoryRate(r.respiratoryRateBreathsPerMin, data.ageYears);
            const tempEval = evaluateTemperature(r.temperatureCelsius);
            const spo2Eval = evaluateOxygenSat(r.oxygenSaturationPercent);
            const bmiEval = evaluateBmi(r.bmi, {
              isPediatric: data.ageYears !== undefined && data.ageYears < 18,
            });
            const gluEval = evaluateBloodGlucose(
              r.bloodGlucoseMgDl,
              r.bloodGlucoseContext ?? 'random'
            );
            const painEval = evaluatePainScore(r.painScore);

            const bpText =
              r.systolicBp != null && r.diastolicBp != null
                ? `${r.systolicBp}/${r.diastolicBp}`
                : '—';
            const mapPpText =
              r.meanArterialPressure != null || r.pulsePressure != null
                ? `MAP ${r.meanArterialPressure ?? '—'} / PP ${r.pulsePressure ?? '—'}`
                : '—';
            const sourceBadge = r.isPeriProcedural
              ? `<span class="badge badge-warning">${escapeHtml(r.sourceLabel)}</span>`
              : `<span class="badge badge-routine">${escapeHtml(r.sourceLabel)}</span>`;
            const visionText = formatVisionSummary(r);

            return `
              <tr>
                <td class="nowrap">
                  <div class="bold">${escapeHtml(formatClinicDateTime(r.recordedAt))}</div>
                  <div class="sub-line">${sourceBadge}</div>
                  ${r.procedureName ? `<div class="sub-line">${escapeHtml(r.procedureName)}</div>` : ''}
                </td>
                <td class="${bpEval.isAbnormal ? urgencyClass(bpEval.level) : ''}">
                  <div class="bold">${escapeHtml(bpText)}</div>
                  ${bpEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(bpEval.label)}</div>` : ''}
                  <div class="sub-line">${escapeHtml(mapPpText)}</div>
                </td>
                <td class="${hrEval.isAbnormal ? urgencyClass(hrEval.level) : ''}">
                  <div class="bold">${r.heartRateBpm != null ? `${r.heartRateBpm} bpm` : '—'}</div>
                  ${hrEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(hrEval.label)}</div>` : ''}
                </td>
                <td class="${rrEval.isAbnormal ? urgencyClass(rrEval.level) : ''}">
                  <div class="bold">${r.respiratoryRateBreathsPerMin != null ? `${r.respiratoryRateBreathsPerMin} cpm` : '—'}</div>
                  ${rrEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(rrEval.label)}</div>` : ''}
                </td>
                <td class="${spo2Eval.isAbnormal ? urgencyClass(spo2Eval.level) : ''}">
                  <div class="bold">${r.oxygenSaturationPercent != null ? `${r.oxygenSaturationPercent}%` : '—'}</div>
                  ${spo2Eval.isAbnormal ? `<div class="flag-tag">${escapeHtml(spo2Eval.label)}</div>` : ''}
                </td>
                <td class="${tempEval.isAbnormal ? urgencyClass(tempEval.level) : ''}">
                  <div class="bold">${r.temperatureCelsius != null ? `${r.temperatureCelsius.toFixed(1)} °C` : '—'}</div>
                  ${tempEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(tempEval.label)}</div>` : ''}
                </td>
                <td class="${gluEval.isAbnormal ? urgencyClass(gluEval.level) : ''}">
                  <div class="bold">${r.bloodGlucoseMgDl != null ? `${r.bloodGlucoseMgDl} mg/dL` : '—'}</div>
                  ${gluEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(gluEval.label)}</div>` : ''}
                </td>
                <td class="${bmiEval.isAbnormal ? urgencyClass(bmiEval.level) : ''}">
                  <div>${r.weightKg != null ? `${r.weightKg} kg` : '—'}${r.heightCm != null ? ` / ${r.heightCm} cm` : ''}</div>
                  <div class="sub-line">${r.bmi != null ? `BMI ${r.bmi}` : '—'}</div>
                  ${bmiEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(bmiEval.label)}</div>` : ''}
                </td>
                <td class="${painEval.isAbnormal ? urgencyClass(painEval.level) : ''}">
                  <div>${r.painScore != null ? `${r.painScore}/10` : '—'}</div>
                  ${painEval.isAbnormal ? `<div class="flag-tag">${escapeHtml(painEval.label)}</div>` : ''}
                </td>
                <td class="small-cell">${escapeHtml(visionText)}</td>
                <td class="small-cell">
                  ${r.recordedBy ? `<div class="bold">${escapeHtml(r.recordedBy)}</div>` : ''}
                  ${r.chiefComplaint ? `<div>CC: ${escapeHtml(r.chiefComplaint)}</div>` : ''}
                  ${r.notes ? `<div class="sub-line">${escapeHtml(r.notes)}</div>` : ''}
                </td>
              </tr>
            `;
          })
          .join('')
      : `
        <tr>
          <td colspan="11" class="empty-cell">No vital sign readings recorded in the selected filter window.</td>
        </tr>
      `;

  const peSectionHtml = isComprehensive
    ? `
      <div class="section-block page-break-before">
        <div class="section-title">Physical Examination Longitudinal Summary</div>
        ${
          examInsights.length > 0
            ? `
          <div class="insights-grid" style="margin-bottom: ${theme.spacing.md}px;">
            ${examInsights
              .map(
                (ins) => `
              <div class="insight-card ${
                ins.kind === 'persistent' || ins.kind === 'new'
                  ? 'cell-warning'
                  : 'cell-routine'
              }">
                <div class="insight-head">
                  <span class="badge ${
                    ins.kind === 'persistent' || ins.kind === 'new'
                      ? 'badge-warning'
                      : 'badge-routine'
                  }">${escapeHtml(ins.kind.toUpperCase())}</span>
                  <strong>${escapeHtml(ins.title)}</strong>
                </div>
                <div class="insight-desc">${escapeHtml(ins.description)}</div>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }
        <table class="data-table">
          <thead>
            <tr>
              <th style="width: 110px;">Exam Date</th>
              <th style="width: 130px;">Examiner / Source</th>
              <th style="width: 130px;">General Survey</th>
              <th style="width: 75px;">Abnormal</th>
              <th>Organ-System Findings</th>
            </tr>
          </thead>
          <tbody>
            ${
              exams.length > 0
                ? exams
                    .map((ex) => {
                      const systemsText = Object.values(ex.systems)
                        .filter((s): s is NonNullable<typeof s> => Boolean(s && s.isRecorded))
                        .map(
                          (s) =>
                            `<span class="sys-pill ${
                              s.isNormal ? 'sys-normal' : 'sys-abnormal'
                            }"><strong>${escapeHtml(s.label)}:</strong> ${escapeHtml(s.summary)}</span>`
                        )
                        .join(' ');
                      return `
                        <tr>
                          <td class="nowrap bold">${escapeHtml(formatClinicDate(ex.examDate))}</td>
                          <td>
                            <div>${escapeHtml(ex.examinerName || 'Clinician')}</div>
                            <div class="sub-line">${escapeHtml(ex.source.replace(/_/g, ' '))}</div>
                          </td>
                          <td>
                            <span class="badge ${
                              ex.generalSurvey.isNormal ? 'badge-routine' : 'badge-warning'
                            }">${escapeHtml(ex.generalSurvey.label)}</span>
                            ${
                              ex.generalSurveyRemarks
                                ? `<div class="sub-line">${escapeHtml(ex.generalSurveyRemarks)}</div>`
                                : ''
                            }
                          </td>
                          <td class="text-center bold">${ex.abnormalCount}</td>
                          <td>${systemsText || 'No organ systems documented'}</td>
                        </tr>
                      `;
                    })
                    .join('')
                : `<tr><td colspan="5" class="empty-cell">No physical examination records documented.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `
    : '';

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(docTitle)} - ${escapeHtml(data.patientName)}</title>
        <style>
          @page {
            size: A4 landscape;
            margin: 10mm;
          }
          * { box-sizing: border-box; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            color: ${theme.colors.text};
            background: ${theme.colors.surface};
            margin: 0;
            padding: ${theme.spacing.md}px;
            font-size: ${theme.fontSizes.xs}px;
            line-height: 1.35;
          }
          .doc-shell {
            width: 100%;
            margin: 0 auto;
          }
          .letterhead {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            border-bottom: 2px solid ${theme.colors.primary};
            padding-bottom: ${theme.spacing.sm}px;
            margin-bottom: ${theme.spacing.md}px;
          }
          .clinic-title {
            font-size: ${theme.fontSizes.lg}px;
            font-weight: 800;
            color: ${theme.colors.primaryDark};
            margin: 0;
          }
          .clinic-sub {
            font-size: ${theme.fontSizes.xs}px;
            color: ${theme.colors.textSecondary};
          }
          .clinic-meta {
            font-size: ${theme.fontSizes.xs}px;
            color: ${theme.colors.textMuted};
          }
          .doc-badge {
            text-align: right;
          }
          .doc-title {
            font-size: ${theme.fontSizes.md}px;
            font-weight: 800;
            color: ${theme.colors.primary};
          }
          .meta-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: ${theme.spacing.sm}px;
            background: ${theme.colors.surfaceSubtle};
            border: 1px solid ${theme.colors.border};
            border-radius: ${theme.radii.sm}px;
            padding: ${theme.spacing.sm}px ${theme.spacing.md}px;
            margin-bottom: ${theme.spacing.md}px;
          }
          .meta-label {
            font-size: ${theme.fontSizes.xs}px;
            color: ${theme.colors.textSecondary};
            display: block;
          }
          .meta-value {
            font-weight: 700;
            color: ${theme.colors.text};
          }
          .section-block {
            margin-bottom: ${theme.spacing.md}px;
          }
          .section-title {
            font-size: ${theme.fontSizes.sm}px;
            font-weight: 700;
            color: ${theme.colors.primaryDark};
            text-transform: uppercase;
            letter-spacing: 0.4px;
            margin-bottom: ${theme.spacing.xs}px;
          }
          .insights-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: ${theme.spacing.sm}px;
          }
          .insight-card {
            border: 1px solid ${theme.colors.border};
            border-radius: ${theme.radii.sm}px;
            padding: ${theme.spacing.xs}px ${theme.spacing.sm}px;
            background: ${theme.colors.surface};
          }
          .insight-head {
            display: flex;
            align-items: center;
            gap: ${theme.spacing.xs}px;
            margin-bottom: 2px;
          }
          .insight-desc {
            color: ${theme.colors.textSecondary};
          }
          table.data-table {
            width: 100%;
            border-collapse: collapse;
          }
          table.data-table th {
            background: ${theme.colors.primarySubtle};
            color: ${theme.colors.primaryDark};
            font-weight: 700;
            text-align: left;
            padding: ${theme.spacing.xs}px ${theme.spacing.sm}px;
            border: 1px solid ${theme.colors.primaryBorder};
            font-size: ${theme.fontSizes.xs}px;
          }
          table.data-table td {
            padding: ${theme.spacing.xs}px ${theme.spacing.sm}px;
            border: 1px solid ${theme.colors.border};
            vertical-align: top;
          }
          .nowrap { white-space: nowrap; }
          .bold { font-weight: 700; }
          .text-center { text-align: center; }
          .sub-line {
            color: ${theme.colors.textMuted};
            margin-top: 2px;
          }
          .small-cell {
            max-width: 180px;
            word-break: break-word;
          }
          .flag-tag {
            font-weight: 700;
            margin-top: 2px;
          }
          .cell-emergency {
            background: ${theme.colors.emergencyBg};
            color: ${theme.colors.emergencyText};
          }
          .cell-urgent {
            background: ${theme.colors.urgentBg};
            color: ${theme.colors.urgentText};
          }
          .cell-warning {
            background: ${theme.colors.warningBg};
            color: ${theme.colors.warningText};
          }
          .cell-routine {
            background: ${theme.colors.surface};
          }
          .badge {
            display: inline-block;
            padding: 1px 6px;
            border-radius: ${theme.radii.xs}px;
            font-weight: 700;
            border: 1px solid ${theme.colors.border};
          }
          .badge-emergency {
            background: ${theme.colors.emergencyBg};
            color: ${theme.colors.emergencyText};
            border-color: ${theme.colors.emergencyBorder};
          }
          .badge-urgent {
            background: ${theme.colors.urgentBg};
            color: ${theme.colors.urgentText};
            border-color: ${theme.colors.urgentBorder};
          }
          .badge-warning {
            background: ${theme.colors.warningBg};
            color: ${theme.colors.warningText};
            border-color: ${theme.colors.warningBorder};
          }
          .badge-routine {
            background: ${theme.colors.routineBg};
            color: ${theme.colors.routineText};
            border-color: ${theme.colors.routineBorder};
          }
          .badge-info {
            background: ${theme.colors.infoBg};
            color: ${theme.colors.infoText};
            border-color: ${theme.colors.infoBorder};
          }
          .sys-pill {
            display: inline-block;
            margin: 2px 4px 2px 0;
            padding: 2px 6px;
            border-radius: ${theme.radii.xs}px;
            border: 1px solid ${theme.colors.border};
          }
          .sys-normal {
            background: ${theme.colors.surfaceMuted};
            color: ${theme.colors.text};
          }
          .sys-abnormal {
            background: ${theme.colors.warningBg};
            color: ${theme.colors.warningText};
            border-color: ${theme.colors.warningBorder};
          }
          .empty-cell {
            text-align: center;
            color: ${theme.colors.textMuted};
            padding: ${theme.spacing.lg}px;
          }
          .signatures {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: ${theme.spacing.xl}px;
            margin-top: ${theme.spacing.lg}px;
          }
          .sign-col { text-align: center; }
          .sign-line {
            width: 70%;
            margin: ${theme.spacing['2xl']}px auto ${theme.spacing.xs}px auto;
            border-top: 1px solid ${theme.colors.text};
          }
          .compliance-footer {
            margin-top: ${theme.spacing.md}px;
            padding-top: ${theme.spacing.xs}px;
            border-top: 1px solid ${theme.colors.border};
            text-align: center;
            color: ${theme.colors.textMuted};
          }
          .page-break-before {
            page-break-before: always;
          }
        </style>
      </head>
      <body>
        <div class="doc-shell">
          <div class="letterhead">
            <div>
              <h1 class="clinic-title">${escapeHtml(clinicName)}</h1>
              <div class="clinic-sub">${escapeHtml(subHeader)}</div>
              ${address ? `<div class="clinic-meta">${escapeHtml(address)}</div>` : ''}
              ${contact ? `<div class="clinic-meta">${escapeHtml(contact)}</div>` : ''}
              ${tin ? `<div class="clinic-meta">TIN: ${escapeHtml(tin)}</div>` : ''}
              ${accreditation ? `<div class="clinic-meta">PhilHealth Accreditation: ${escapeHtml(accreditation)}</div>` : ''}
              ${dohLto ? `<div class="clinic-meta">DOH LTO: ${escapeHtml(dohLto)}</div>` : ''}
            </div>
            <div class="doc-badge">
              <div class="doc-title">${escapeHtml(docTitle)}</div>
              <div class="clinic-meta">Generated: ${escapeHtml(printedAt)}</div>
              ${data.timeRangeLabel ? `<div class="clinic-meta">Window: ${escapeHtml(data.timeRangeLabel)}</div>` : ''}
              <div class="clinic-meta">Peri-Procedural in Stats: ${data.includePeriProcedural ? 'Included' : 'Excluded (Baseline Only)'}</div>
            </div>
          </div>

          <div class="meta-grid">
            <div>
              <span class="meta-label">Patient Name</span>
              <span class="meta-value">${escapeHtml(data.patientName)}</span>
            </div>
            <div>
              <span class="meta-label">Patient Code</span>
              <span class="meta-value">${escapeHtml(data.patientCode || '—')}</span>
            </div>
            <div>
              <span class="meta-label">Age / Sex</span>
              <span class="meta-value">${escapeHtml(data.patientAge != null ? String(data.patientAge) : '—')} / ${escapeHtml(data.patientSex || '—')}</span>
            </div>
            <div>
              <span class="meta-label">Total Readings</span>
              <span class="meta-value">${readings.length}${isComprehensive ? ` (${exams.length} PE)` : ''}</span>
            </div>
          </div>

          ${insightsHtml}

          <div class="section-block">
            <div class="section-title">Chronological Vitals Flowsheet</div>
            <table class="data-table">
              <thead>
                <tr>
                  <th>Date &amp; Source</th>
                  <th>BP (mmHg) / MAP &amp; PP</th>
                  <th>HR</th>
                  <th>RR</th>
                  <th>SpO2</th>
                  <th>Temp</th>
                  <th>Glucose</th>
                  <th>Wt / Ht / BMI</th>
                  <th>Pain</th>
                  <th>Visual Acuity</th>
                  <th>Attribution &amp; Notes</th>
                </tr>
              </thead>
              <tbody>
                ${vitalsRowsHtml}
              </tbody>
            </table>
          </div>

          ${peSectionHtml}

          <div class="signatures">
            <div class="sign-col">
              <div class="sign-line"></div>
              <div class="bold">${escapeHtml(data.attendingClinicianName || 'Attending Physician / Clinician')}</div>
              <div class="clinic-meta">Clinician Review Signature</div>
            </div>
            <div class="sign-col">
              <div class="sign-line"></div>
              <div class="bold">Medical Records / Nursing Verification</div>
              <div class="clinic-meta">Chart Filing &amp; Referral Copy</div>
            </div>
          </div>

          <div class="compliance-footer">
            <div>CONFIDENTIAL CLINICAL RECORD — GENERATED BY CLINIC EZ EHR</div>
            ${letterhead?.footer ? `<div>${escapeHtml(letterhead.footer)}</div>` : ''}
          </div>
        </div>
      </body>
    </html>
  `;
}
