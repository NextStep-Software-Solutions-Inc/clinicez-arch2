import type { PatientChart } from '../../services/clinicService';

export type OngoingMedicationSource = 'prescription' | 'home' | 'shared_rx';

export interface OngoingMedicationSummary {
  id: string;
  genericName: string;
  brandName?: string;
  dosage: string;
  form?: string;
  sig?: string;
  doctorName?: string;
  date?: string;
  philHealthDrugCode?: string;
  source: OngoingMedicationSource;
  sourceLabel?: string;
}

/**
 * Reconciles active medications across recent consultations, active patient-reported/home medications,
 * and shared external prescriptions into one deduplicated list for ExecutiveSummaryTab and PatientSummarySpine.
 */
export function collectOngoingMedications(chart?: PatientChart | null): OngoingMedicationSummary[] {
  const list: OngoingMedicationSummary[] = [];
  const seen = new Set<string>();

  const register = (item: OngoingMedicationSummary) => {
    const nameKey = item.genericName.trim().toLowerCase();
    const doseKey = item.dosage.trim().toLowerCase();
    const dedupeKey = `${nameKey}|${doseKey}`;
    if (!nameKey || seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    list.push(item);
  };

  const consultations = chart?.consultations || [];
  consultations.slice(0, 5).forEach((c) => {
    (c.prescriptions || []).forEach((rx) => {
      const genericName = (rx.genericName || '').trim();
      if (!genericName) return;
      register({
        id: rx.id || `${c.id}-${genericName}`,
        genericName,
        dosage: (rx.dosage || '').trim(),
        form: rx.form,
        sig: rx.sig,
        doctorName: c.doctorName,
        date: c.encounterDate,
        philHealthDrugCode: (rx as any)?.philHealthDrugCode,
        source: 'prescription',
      });
    });
  });

  (chart?.homeMedications || [])
    .filter((m) => m.isActive !== false)
    .forEach((med) => {
      const genericName = (med.genericDrugName || med.brandName || '').trim();
      if (!genericName) return;
      const sigParts = [med.frequency, med.route].map((p) => (p || '').trim()).filter(Boolean);
      const sig = sigParts.length > 0 ? sigParts.join(' • ') : (med.indication || undefined);
      const isPatientShare = (med.source || '').toLowerCase() === 'patientshare';
      register({
        id: med.id || `home-${genericName}`,
        genericName,
        brandName: med.brandName || undefined,
        dosage: (med.doseStrength || '').trim(),
        form: med.form || med.route || undefined,
        sig: sig || undefined,
        doctorName: med.prescribingPhysicianName || undefined,
        date: med.startDate || med.recordedAtUtc,
        source: 'home',
        sourceLabel: isPatientShare ? 'Patient-reported' : 'Home Med',
      });
    });

  (chart?.sharedPrescriptions || []).forEach((rx, rxIdx) => {
    (rx.lines || []).forEach((line, lineIdx) => {
      const genericName = (line.genericName || line.medicationName || '').trim();
      if (!genericName) return;
      const sigParts = [line.frequency, line.duration, line.instructions]
        .map((p) => (p || '').trim())
        .filter(Boolean);
      register({
        id: `shared-rx-${rx.prescriptionNumber || rxIdx}-${lineIdx}`,
        genericName,
        brandName: line.brandName || undefined,
        dosage: (line.dosage || '').trim(),
        sig: sigParts.length > 0 ? sigParts.join(' • ') : undefined,
        doctorName: rx.prescriberName || rx.orderingFacilityName || undefined,
        date: rx.issuedAtUtc || undefined,
        source: 'shared_rx',
        sourceLabel: rx.orderingFacilityName ? `External Rx • ${rx.orderingFacilityName}` : 'External Rx',
      });
    });
  });

  return list;
}

export function formatOngoingMedicationLabel(med: {
  genericName?: string | null;
  dosage?: string | null;
  sig?: string | null;
}): string {
  return [med.genericName, med.dosage, med.sig ? `(${med.sig})` : '']
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(' ');
}
