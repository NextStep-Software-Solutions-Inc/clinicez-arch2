import { eq } from 'drizzle-orm';
import { db } from '@db/index';
import { patients } from '@db/schema/patients';

export interface PatientSexLookupResult {
  sex: string | null;
  loaded: boolean;
}

/**
 * Reads the patient's recorded `sex` from local SQLite without throwing.
 * When `patientId` is missing or a storage read fails, returns `loaded: false`
 * and `sex: null` so callers safely fall back to showing all reproductive
 * health sections without displaying a false "unset sex" prompt.
 */
export async function loadPatientSex(patientId: string): Promise<PatientSexLookupResult> {
  if (!patientId) {
    return { sex: null, loaded: false };
  }

  try {
    const rows = await db
      .select({ sex: patients.sex })
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    const rawSex = rows[0]?.sex;
    return {
      sex: typeof rawSex === 'string' && rawSex.trim().length > 0 ? rawSex.trim() : null,
      loaded: true,
    };
  } catch (err) {
    console.warn('[loadPatientSex] Failed to read patient sex from local DB:', err);
    return { sex: null, loaded: false };
  }
}
