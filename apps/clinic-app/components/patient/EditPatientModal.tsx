import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { ThemedText, Input, Button, Chip, Icon, ValidatedDateInput, validateDateString, BloodTypeSelect, Modal, PsgcAddressSelector, Select, type SelectOption } from '../ui';
import { theme } from '../../constants/theme';
import { clinicService, type ClinicPatient, type RegisterPatientPayload, type ClinicCustomFieldDefinition, type PatientAddressDto, type PatientGuardianDto, type DuplicateMatch } from '../../services/clinicService';
import { DynamicCustomFieldsRenderer, validateCustomFields } from '../custom-fields';
import { notify, Alert } from '../../utils/feedback';
import { isSeniorFromDob } from '../../utils/age';
import { useSingleFlight } from '../../hooks/useSingleFlight';
import {
  PHILHEALTH_SEX_LABELS,
  filterPhilHealthSexLabels,
  parsePhilHealthSexInput,
} from '../../utils/philhealthSex';
import {
  mergePatientCustomFields,
  hasPreviousValue,
} from './patientCustomFieldsMerger';
import type { CreateAllergyRequest } from './StructuredAllergyIntakeModal';
import {
  type MedicalHistoryItem,
  formatMedicalHistoriesSummary,
  parseChronicConditionsStringToStructured,
} from './StructuredMedicalHistoryModal';
import GuardianSection, {
  createEmptyGuardianDraft,
  isMinorFromDob,
  normalizeGuardianPayload,
  validateGuardianDraft,
} from './GuardianSection';
import DebouncedDuplicateChecker from './DebouncedDuplicateChecker';
import DuplicatePatientWarningModal from './DuplicatePatientWarningModal';

export { parseChronicConditionsStringToStructured };

export const VERIFICATION_STATUS_OPTIONS = [
  {
    value: 'Verified',
    label: 'Verified',
  },
  {
    value: 'PendingVerification',
    label: 'Pending Verification',
  },
  {
    value: 'Unverified',
    label: 'Unverified',
  },
] as const;

export const LEGACY_PRIMARY_ADDRESS_FIELD_KEYS = new Set([
  'primary_address_line',
  'primary_barangay',
  'primary_city',
  'primary_province',
  'primary_postal_code',
  'secondary_city_province',
]);

export const BASELINE_PATIENT_CUSTOM_FIELDS: ClinicCustomFieldDefinition[] = [
  {
    id: 'default-secondary-address-line',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'secondary_address_line',
    label: 'Secondary Street Address',
    dataType: 'Text',
    category: 'Address',
    isRequired: false,
    displayOrder: 1,
    placeholder: 'Dormitory, Boarding House, Work, or Provincial Street',
    isActive: true,
  },
  {
    id: 'default-secondary-barangay',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'secondary_barangay',
    label: 'Secondary Barangay',
    dataType: 'Text',
    category: 'Address',
    isRequired: false,
    displayOrder: 2,
    placeholder: 'Barangay',
    isActive: true,
  },
  {
    id: 'default-secondary-city',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'secondary_city',
    label: 'Secondary City / Municipality',
    dataType: 'Text',
    category: 'Address',
    isRequired: false,
    displayOrder: 3,
    placeholder: 'City / Municipality',
    isActive: true,
  },
  {
    id: 'default-secondary-province',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'secondary_province',
    label: 'Secondary Province',
    dataType: 'Text',
    category: 'Address',
    isRequired: false,
    displayOrder: 4,
    placeholder: 'Province',
    isActive: true,
  },
  {
    id: 'default-emergency-contact-name',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'emergency_contact_name',
    label: 'Contact Person Name',
    dataType: 'Text',
    category: 'Emergency Contacts',
    isRequired: false,
    displayOrder: 10,
    placeholder: 'Full Name',
    isActive: true,
  },
  {
    id: 'default-emergency-contact-phone',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'emergency_contact_phone',
    label: 'Contact Person Phone',
    dataType: 'Text',
    category: 'Emergency Contacts',
    isRequired: false,
    displayOrder: 11,
    placeholder: '0918-123-4567',
    isActive: true,
  },
  {
    id: 'default-emergency-contact-relationship',
    tenantId: '',
    clinicId: '',
    entityType: 'ClinicPatient',
    fieldKey: 'emergency_contact_relationship',
    label: 'Relationship to Patient',
    dataType: 'Select',
    category: 'Emergency Contacts',
    isRequired: false,
    displayOrder: 12,
    placeholder: 'Select relationship',
    optionsJson: JSON.stringify([
      'Parent',
      'Spouse',
      'Child',
      'Sibling',
      'Guardian',
      'Relative',
      'Friend',
      'Workplace Colleague',
      'Other',
    ]),
    isActive: true,
  },
];

export function parseAllergiesStringToStructured(raw?: string | null): CreateAllergyRequest[] {
  if (!raw || !raw.trim()) return [];
  const trimmed = raw.trim();
  if (/^(none|nkda|no known allergies|none known)$/i.test(trimmed)) return [];

  // Try JSON array format first
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => ({
            category: (['Medication', 'Food', 'Environmental', 'Biologic', 'Other'].includes(item.category)
              ? item.category
              : 'Other') as CreateAllergyRequest['category'],
            allergen: String(item.allergen || item.name || '').trim(),
            allergenDrugCode: item.allergenDrugCode ? String(item.allergenDrugCode) : null,
            severity: (['Mild', 'Moderate', 'Severe', 'LifeThreatening'].includes(item.severity)
              ? item.severity
              : 'Moderate') as CreateAllergyRequest['severity'],
            reactionManifestation: item.reactionManifestation ? String(item.reactionManifestation) : null,
            isAnaphylactic: Boolean(item.isAnaphylactic),
            onsetDate: item.onsetDate ? String(item.onsetDate) : null,
            notes: item.notes ? String(item.notes) : null,
          }))
          .filter((a) => a.allergen.length > 0);
      }
    } catch {
      // Fall through to text parsing
    }
  }

  // Parse comma-separated summary: "Penicillin (Medication - STAT), Peanuts (Food)" or "Penicillin, Peanuts"
  const segments = trimmed.split(/,\s*(?![^()]*\))/);
  const result: CreateAllergyRequest[] = [];

  for (const seg of segments) {
    const s = seg.trim();
    if (!s) continue;

    const match = s.match(/^(.+?)\s*\((.+?)\)$/);
    if (match) {
      const allergen = match[1].trim();
      const meta = match[2].trim();
      const isAnaphylactic = /stat|anaphylax|life-?threatening/i.test(meta);
      let severity: CreateAllergyRequest['severity'] = isAnaphylactic ? 'LifeThreatening' : 'Moderate';
      if (/mild/i.test(meta)) severity = 'Mild';
      else if (/moderate/i.test(meta)) severity = 'Moderate';
      else if (/severe/i.test(meta) && !/life-?threatening/i.test(meta)) severity = 'Severe';
      else if (/life-?threatening/i.test(meta)) severity = 'LifeThreatening';

      let category: CreateAllergyRequest['category'] = 'Other';
      if (/medication|drug|rx/i.test(meta)) category = 'Medication';
      else if (/food/i.test(meta)) category = 'Food';
      else if (/environmental|airborne|contact/i.test(meta)) category = 'Environmental';
      else if (/biologic|vaccine|blood/i.test(meta)) category = 'Biologic';
      else if (/penicillin|amoxicillin|aspirin|ibuprofen|antibiotic|paracetamol|sulfa/i.test(allergen)) category = 'Medication';
      else if (/peanut|egg|milk|seafood|shellfish|wheat|soy|fish/i.test(allergen)) category = 'Food';
      else if (/latex|pollen|dust|mold/i.test(allergen)) category = 'Environmental';

      result.push({
        category,
        allergen,
        severity,
        isAnaphylactic,
      });
    } else {
      const isAnaphylactic = /anaphylax|severe/i.test(s);
      let category: CreateAllergyRequest['category'] = 'Other';
      if (/penicillin|amoxicillin|aspirin|ibuprofen|antibiotic|paracetamol|sulfa/i.test(s)) category = 'Medication';
      else if (/peanut|egg|milk|seafood|shellfish|wheat|soy|fish/i.test(s)) category = 'Food';
      else if (/latex|pollen|dust|mold/i.test(s)) category = 'Environmental';

      result.push({
        category,
        allergen: s,
        severity: isAnaphylactic ? 'LifeThreatening' : 'Moderate',
        isAnaphylactic,
      });
    }
  }

  return result;
}

export function sanitizePlaceholderContactNumber(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || /^(n\/?a|none|null|unknown|-+|—+)$/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

export interface EditPatientModalProps {
  patient: ClinicPatient | null;
  visible: boolean;
  onClose: () => void;
  onSaved: (updatedPatient: ClinicPatient) => void;
  onSelectExistingPatient?: (patientId: string) => void;
}

function extractInitialGuardianFromPatient(patient?: ClinicPatient | null): PatientGuardianDto | null {
  const existingGuardian =
    patient?.guardians && patient.guardians.length > 0
      ? patient.guardians.find((g) => g.isPrimaryGuardian) || patient.guardians[0]
      : null;
  if (!existingGuardian) return null;
  return {
    id: existingGuardian.id,
    firstName: existingGuardian.firstName || '',
    lastName: existingGuardian.lastName || '',
    middleName: existingGuardian.middleName || '',
    suffix: existingGuardian.suffix || '',
    birthDate: existingGuardian.birthDate || '',
    sex: existingGuardian.sex || '',
    contactNumber: existingGuardian.contactNumber || '',
    relationshipCode: existingGuardian.relationshipCode || '',
    relationshipOtherSpecify: existingGuardian.relationshipOtherSpecify || '',
    philHealthPin: existingGuardian.philHealthPin || '',
    isPrimaryGuardian: existingGuardian.isPrimaryGuardian ?? true,
    isEmergencyContact: existingGuardian.isEmergencyContact ?? true,
  };
}

export function EditPatientModal({
  patient,
  visible,
  onClose,
  onSaved,
  onSelectExistingPatient,
}: EditPatientModalProps) {
  const { width } = useWindowDimensions();
  const isCompact = width < 640;
  const saveFlight = useSingleFlight();
  const userEditedRef = useRef(false);
  const [concurrencyConflictMessage, setConcurrencyConflictMessage] = useState<string | null>(null);
  const [duplicateWarningVisible, setDuplicateWarningVisible] = useState(false);
  const [detectedDuplicates, setDetectedDuplicates] = useState<DuplicateMatch[]>([]);
  const [firstName, setFirstName] = useState(patient?.firstName || '');
  const [middleName, setMiddleName] = useState(patient?.middleName || '');
  const [lastName, setLastName] = useState(patient?.lastName || '');
  const [suffix, setSuffix] = useState(patient?.suffix || '');
  const [dateOfBirth, setDateOfBirth] = useState(patient?.dateOfBirth || '');
  const [sex, setSex] = useState<string>('Male');
  const [genderIdentity, setGenderIdentity] = useState<string>('');
  const [civilStatus, setCivilStatus] = useState<string>('Single');
  const [verificationStatus, setVerificationStatus] = useState<string>(
    patient?.verificationStatus || 'Verified'
  );
  const [sexOptions, setSexOptions] = useState<string[]>([...PHILHEALTH_SEX_LABELS]);
  const [genderIdentityOptions, setGenderIdentityOptions] = useState<SelectOption[]>([]);
  const [civilStatusOptions, setCivilStatusOptions] = useState<string[]>([]);
  const [emergencyRelationshipOptions, setEmergencyRelationshipOptions] = useState<string[]>([]);

  useEffect(() => {
    let isMounted = true;
    clinicService.getOptionSet('sex').then((opts) => {
      if (isMounted && opts && opts.length > 0) {
        setSexOptions(filterPhilHealthSexLabels(opts));
      }
    });
    clinicService.getOptionSet('gender_identity').then((opts) => {
      if (isMounted && opts && opts.length > 0) {
        setGenderIdentityOptions(
          opts.map((o) => ({
            value: o.code,
            label: o.label,
            requiresCustom: Boolean(o.requiresSpecifyText),
          }))
        );
      }
    });
    clinicService.getOptionSet('civil_status').then((opts) => {
      if (isMounted && opts && opts.length > 0) {
        setCivilStatusOptions(opts.map((o) => o.label));
      }
    });
    clinicService.getOptionSet('guardian_relationship').then((opts) => {
      if (isMounted && opts && opts.length > 0) {
        setEmergencyRelationshipOptions(opts.map((o) => o.label));
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);
  const [contactNumber, setContactNumber] = useState('');
  const [email, setEmail] = useState('');
  const [seniorCitizenId, setSeniorCitizenId] = useState(patient?.seniorCitizenId || '');
  const [pwdId, setPwdId] = useState(patient?.pwdId || '');
  const [bloodType, setBloodType] = useState('');
  const [structuredAllergies, setStructuredAllergies] = useState<CreateAllergyRequest[]>([]);
  const [structuredMedicalHistories, setStructuredMedicalHistories] = useState<MedicalHistoryItem[]>([]);
  const [alerts, setAlerts] = useState('');

  // Institutional classification
  const [classification, setClassification] = useState<'General' | 'Student' | 'Employee'>('General');
  const [studentId, setStudentId] = useState('');
  const [college, setCollege] = useState('');
  const [program, setProgram] = useState('');
  const [yearLevel, setYearLevel] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [department, setDepartment] = useState('');

  // Dynamic Custom Metadata state
  const [tenantCustomFields, setTenantCustomFields] = useState<ClinicCustomFieldDefinition[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, any>>({});
  const [customFieldErrors, setCustomFieldErrors] = useState<Record<string, string>>({});
  // Address state (PSGC 10-digit cascading address)
  const [permanentAddress, setPermanentAddress] = useState<PatientAddressDto>({
    addressType: 'Permanent',
    isSameAsPermanent: false,
    streetAddress: '',
  });
  const [guardian, setGuardian] = useState<PatientGuardianDto | null>(() =>
    extractInitialGuardianFromPatient(patient)
  );
  const [guardianErrors, setGuardianErrors] = useState<Record<string, string>>({});
  const [isGuardianPinValid, setIsGuardianPinValid] = useState<boolean | null>(null);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const clearGuardianError = (field: string) => {
    setGuardianErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const isSenior = useMemo(
    () => isSeniorFromDob(dateOfBirth) || Boolean(seniorCitizenId?.trim()),
    [dateOfBirth, seniorCitizenId]
  );

  const effectiveCustomFields = useMemo(() => {
    const activeTenantFields = tenantCustomFields.filter(
      (f) => !LEGACY_PRIMARY_ADDRESS_FIELD_KEYS.has(f.fieldKey)
    );
    const existingKeys = new Set(activeTenantFields.map((f) => f.fieldKey));

    const hasAnyAddressData = BASELINE_PATIENT_CUSTOM_FIELDS.some(
      (bf) => bf.category === 'Address' && hasPreviousValue(patient, bf.fieldKey)
    );
    const hasAnyEmergencyData = BASELINE_PATIENT_CUSTOM_FIELDS.some(
      (bf) => bf.category === 'Emergency Contacts' && hasPreviousValue(patient, bf.fieldKey)
    );

    const missingBaseline = BASELINE_PATIENT_CUSTOM_FIELDS.map((bf) => {
      if (bf.fieldKey === 'emergency_contact_relationship' && emergencyRelationshipOptions.length > 0) {
        return { ...bf, options: emergencyRelationshipOptions };
      }
      return bf;
    }).filter((bf) => {
      if (existingKeys.has(bf.fieldKey)) return false;
      if (bf.category === 'Address') return hasAnyAddressData;
      if (bf.category === 'Emergency Contacts') return hasAnyEmergencyData;
      return hasPreviousValue(patient, bf.fieldKey);
    });
    return [...activeTenantFields, ...missingBaseline].sort(
      (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)
    );
  }, [tenantCustomFields, emergencyRelationshipOptions, patient]);

  const addressFields = useMemo(() => {
    return effectiveCustomFields.filter((f) => f.category === 'Address');
  }, [effectiveCustomFields]);

  const emergencyFields = useMemo(() => {
    return effectiveCustomFields.filter((f) => f.category === 'Emergency Contacts');
  }, [effectiveCustomFields]);

  const otherCustomFields = useMemo(() => {
    return effectiveCustomFields.filter(
      (f) => f.category !== 'Address' && f.category !== 'Emergency Contacts'
    );
  }, [effectiveCustomFields]);

  const renderedCustomFields = useMemo(() => {
    return [...addressFields, ...emergencyFields, ...otherCustomFields];
  }, [addressFields, emergencyFields, otherCustomFields]);

  const handleCustomFieldChange = (key: string, val: any) => {
    userEditedRef.current = true;
    setCustomFieldValues((prev) => ({ ...prev, [key]: val }));
    setCustomFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const staticValues = useMemo(
    () => ({ sex, civilStatus, dateOfBirth }),
    [sex, civilStatus, dateOfBirth]
  );

  const [saving, setSaving] = useState(false);
  const [hydratingPatient, setHydratingPatient] = useState(false);
  const [hydratedPatient, setHydratedPatient] = useState<ClinicPatient | null>(null);
  const [hasFullClinicalContext, setHasFullClinicalContext] = useState(false);

  const applyPatientToForm = (source: ClinicPatient) => {
    const isFullRecord =
      Array.isArray(source.pastMedicalHistories) ||
      Array.isArray(source.structuredAllergies) ||
      (source.allergies !== undefined && source.allergies !== null) ||
      (source.chronicConditions !== undefined && source.chronicConditions !== null);

    setHasFullClinicalContext(isFullRecord);
    setFirstName(source.firstName || '');
    setMiddleName(source.middleName || '');
    setLastName(source.lastName || '');
    setSuffix(source.suffix || '');
    setDateOfBirth(source.dateOfBirth || '');
    setSex(source.sex || 'Male');
    setGenderIdentity(source.genderIdentity || '');
    setCivilStatus(source.civilStatus || 'Single');
    setVerificationStatus(source.verificationStatus || 'Verified');
    setContactNumber(sanitizePlaceholderContactNumber(source.contactNumber));
    setEmail(source.email || '');
    setSeniorCitizenId(source.seniorCitizenId || '');
    setPwdId(source.pwdId || '');
    setBloodType(source.bloodType || '');

    const initialAllergies: CreateAllergyRequest[] = Array.isArray(source.structuredAllergies)
      ? source.structuredAllergies.map((item) => ({
          category: (['Medication', 'Food', 'Environmental', 'Biologic', 'Other'].includes(item.category)
            ? item.category
            : 'Other') as CreateAllergyRequest['category'],
          allergen: item.allergen,
          allergenDrugCode: item.allergenDrugCode ?? null,
          severity: (['Mild', 'Moderate', 'Severe', 'LifeThreatening'].includes(item.severity)
            ? item.severity
            : 'Moderate') as CreateAllergyRequest['severity'],
          reactionManifestation: item.reactionManifestation ?? null,
          isAnaphylactic: Boolean(item.isAnaphylactic),
          onsetDate: item.onsetDate ?? null,
          notes: item.notes ?? null,
        }))
      : parseAllergiesStringToStructured(source.allergies);
    setStructuredAllergies(initialAllergies);

    const initialConditions: MedicalHistoryItem[] = Array.isArray(source.pastMedicalHistories)
      ? (source.pastMedicalHistories as MedicalHistoryItem[])
      : parseChronicConditionsStringToStructured(source.chronicConditions);
    setStructuredMedicalHistories(initialConditions);

    const normalizedAlerts =
      !isFullRecord && source.alerts === 'Active Safety Alert'
        ? ''
        : source.alerts || '';
    setAlerts(normalizedAlerts);

    const cf = source.customFields || {};
    const existingPerm = (source.addresses && source.addresses.length > 0)
      ? source.addresses.find((a) => a.addressType === 'Permanent') || source.addresses[0]
      : null;
    setPermanentAddress({
      addressType: 'Permanent',
      isSameAsPermanent: false,
      regionPsgc: existingPerm?.regionPsgc ?? source.regionPsgc ?? null,
      provincePsgc: existingPerm?.provincePsgc ?? source.provincePsgc ?? null,
      cityMunicipalityPsgc: existingPerm?.cityMunicipalityPsgc ?? source.cityMunicipalityPsgc ?? null,
      barangayPsgc: existingPerm?.barangayPsgc ?? source.barangayPsgc ?? null,
      regionName: existingPerm?.regionName ?? null,
      provinceName: existingPerm?.provinceName ?? cf['primary_province'] ?? (source as any).province ?? null,
      cityMunicipalityName: existingPerm?.cityMunicipalityName ?? cf['primary_city'] ?? (source as any).city ?? null,
      barangayName: existingPerm?.barangayName ?? cf['primary_barangay'] ?? (source as any).barangay ?? null,
      streetAddress: existingPerm?.streetAddress ?? (source as any).addressLine ?? cf['primary_address_line'] ?? '',
      zipCode: existingPerm?.zipCode ?? source.zipCode ?? null,
    });
    setGuardian(extractInitialGuardianFromPatient(source));
    setGuardianErrors({});
    setIsGuardianPinValid(null);
    const rawAffiliation = cf['affiliation'] || (cf['classification'] === 'Student' ? 'Student' : cf['classification'] === 'Employee' ? 'Employee/Faculty' : cf['classification'] === 'General' ? 'Guest' : undefined);
    setCustomFieldValues({
      ...cf,
      ...(rawAffiliation ? { affiliation: rawAffiliation } : {}),
      emergency_contact_name: cf['emergency_contact_name'] ?? (source as any).emergencyContactName ?? '',
      emergency_contact_phone: cf['emergency_contact_phone'] ?? (source as any).emergencyContactPhone ?? '',
      emergency_contact_relationship: cf['emergency_contact_relationship'] ?? (source as any).emergencyContactRelationship ?? '',
    });
    setCustomFieldErrors({});
    setFieldErrors({});
    const cls = cf['classification'] || (cf['affiliation'] === 'Student' ? 'Student' : cf['affiliation'] === 'Employee/Faculty' ? 'Employee' : 'General');
    if (cls === 'Student') {
      setClassification('Student');
      setStudentId(cf['student_id'] || '');
      setCollege(cf['college'] || '');
      setProgram(cf['program'] || '');
      setYearLevel(cf['year_level'] || '');
      setEmployeeId('');
      setDepartment('');
    } else if (cls === 'Employee') {
      setClassification('Employee');
      setEmployeeId(cf['employee_id'] || '');
      setDepartment(cf['department'] || '');
      setStudentId('');
      setCollege('');
      setProgram('');
      setYearLevel('');
    } else {
      setClassification('General');
      setStudentId('');
      setCollege('');
      setProgram('');
      setYearLevel('');
      setEmployeeId('');
      setDepartment('');
    }
  };

  useEffect(() => {
    if (visible) {
      clinicService.getCustomFields('ClinicPatient').then(([fields]) => {
        if (fields && fields.length > 0) {
          setTenantCustomFields(fields);
        }
      });
    }
  }, [visible]);

  useEffect(() => {
    if (!patient) {
      setHydratedPatient(null);
      setHasFullClinicalContext(false);
      setConcurrencyConflictMessage(null);
      userEditedRef.current = false;
      return;
    }
    userEditedRef.current = false;
    setConcurrencyConflictMessage(null);
    setHydratedPatient(patient);
    applyPatientToForm(patient);
  }, [patient]);

  useEffect(() => {
    if (!visible || !patient?.id || typeof clinicService.getPatientById !== 'function') {
      return;
    }

    let cancelled = false;
    setHydratingPatient(true);
    clinicService.getPatientById(patient.id)
      .then(([fullPatient]) => {
        if (cancelled || !fullPatient) return;
        setHydratedPatient(fullPatient);
        // Never overwrite fields the user already started editing while hydration was in flight
        if (!userEditedRef.current) {
          applyPatientToForm(fullPatient);
        } else {
          setHasFullClinicalContext(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHydratingPatient(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [visible, patient?.id]);

  const handleReloadLatest = async () => {
    if (!patient?.id || typeof clinicService.getPatientById !== 'function') return;
    setHydratingPatient(true);
    const [fresh, err] = await clinicService.getPatientById(patient.id);
    setHydratingPatient(false);
    if (fresh) {
      userEditedRef.current = false;
      setConcurrencyConflictMessage(null);
      setHydratedPatient(fresh);
      applyPatientToForm(fresh);
      notify.success('Reloaded the latest patient record.');
    } else {
      notify.error(err?.message || 'Could not reload the latest patient details.');
    }
  };

  const handleSave = async (options?: { bypassDuplicateCheck?: boolean }) => {
    await saveFlight.run(async () => {
      await handleSaveCore(options);
    });
  };

  const handleSaveCore = async (options?: { bypassDuplicateCheck?: boolean }) => {
    if (!patient) return;

    const clientErrors: Record<string, string> = {};
    if (!firstName.trim()) clientErrors.firstName = 'First name is required.';
    if (!lastName.trim()) clientErrors.lastName = 'Last name is required.';
    if (!dateOfBirth.trim()) {
      clientErrors.dateOfBirth = 'Date of birth is required.';
    } else {
      const dobCheck = validateDateString(dateOfBirth, { boundaryMode: 'pastOrToday' });
      if (!dobCheck.isValid) {
        clientErrors.dateOfBirth =
          dobCheck.errorMessage || 'Enter a valid date of birth not in the future.';
      }
    }
    if (!contactNumber.trim()) {
      clientErrors.contactNumber = 'Contact phone is required.';
    } else {
      const phoneDigits = contactNumber.replace(/\D/g, '');
      if (phoneDigits.length < 7 || phoneDigits.length > 15) {
        clientErrors.contactNumber = 'Enter a valid phone number (7–15 digits).';
      }
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      clientErrors.email = 'Enter a valid email address (e.g. patient@example.com).';
    }
    if (!parsePhilHealthSexInput(sex)) {
      clientErrors.sex = 'Please select Male or Female.';
    }
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }
    setFieldErrors({});

    const guardianCheck = validateGuardianDraft(
      guardian,
      isMinorFromDob(dateOfBirth),
      isGuardianPinValid
    );
    if (!guardianCheck.isValid) {
      setGuardianErrors(guardianCheck.errors);
      Alert.alert('Check Guardian Details', guardianCheck.summary);
      return;
    }

    // Defensive validation for rendered demographic custom fields
    if (renderedCustomFields.length > 0) {
      const effectivePatient = hydratedPatient || patient;
      const initialCustomFields = effectivePatient?.customFields || {};
      const { isValid, errors } = validateCustomFields(
        renderedCustomFields,
        customFieldValues,
        staticValues,
        {
          isUpdate: true,
          initialValues: initialCustomFields,
        }
      );
      if (!isValid) {
        setCustomFieldErrors(errors);
        const errorMessages = Object.values(errors);
        const hasFormatOrBoundaryError = errorMessages.some((msg) => !msg.endsWith('is required.'));
        Alert.alert(
          hasFormatOrBoundaryError ? 'Check Additional Details' : 'Missing Required Details',
          errorMessages.join('\n')
        );
        return;
      }
    }

    // Pre-flight duplicate check on edits (prevents bypassing duplicate detection via post-registration edit)
    if (!options?.bypassDuplicateCheck && typeof clinicService.checkPatientDuplicates === 'function') {
      const [dupCheck] = await clinicService.checkPatientDuplicates({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        dateOfBirth: dateOfBirth.trim(),
        contactNumber: contactNumber.trim(),
        excludePatientId: patient.id,
      });

      const otherMatches = (dupCheck?.matches || []).filter((m) => m.patientId !== patient.id);
      if (dupCheck && dupCheck.hasDuplicates && otherMatches.length > 0) {
        setDetectedDuplicates(otherMatches);
        setDuplicateWarningVisible(true);
        return;
      }
    }

    const effectivePatient = hydratedPatient || patient;

    const mergedCustomFields = mergePatientCustomFields({
      patient: effectivePatient,
      effectiveCustomFields: renderedCustomFields,
      customFieldValues,
      staticValues,
      tenantCustomFieldsCount: tenantCustomFields.length,
      classification,
      studentId,
      college,
      program,
      yearLevel,
      employeeId,
      department,
      firstName,
      lastName,
      middleName,
      dateOfBirth,
    });

    const allergiesSummary = structuredAllergies.length > 0
      ? structuredAllergies.map((a) => a.allergen).join(', ')
      : undefined;

    const normalizedGuardian = normalizeGuardianPayload(guardian);
    const hasAddressInput = Boolean(permanentAddress.regionPsgc || permanentAddress.streetAddress?.trim());

    const payload: RegisterPatientPayload = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      middleName: middleName.trim() || undefined,
      suffix: suffix.trim() || undefined,
      dateOfBirth: dateOfBirth.trim(),
      sex,
      genderIdentity: genderIdentity.trim(),
      civilStatus,
      contactNumber: contactNumber.trim(),
      email: email.trim() || undefined,
      // Preserve PhilHealth PIN managed in Manage PhilHealth so editing demographics never clears it
      philHealthNumber: effectivePatient.philHealthNumber || undefined,
      seniorCitizenId: seniorCitizenId.trim() || undefined,
      pwdId: pwdId.trim() || undefined,
      bloodType: bloodType.trim() || undefined,
      allergies: hasFullClinicalContext ? (allergiesSummary ?? '') : allergiesSummary,
      structuredAllergies: hasFullClinicalContext
        ? structuredAllergies
        : structuredAllergies.length > 0
          ? structuredAllergies
          : undefined,
      chronicConditions: formatMedicalHistoriesSummary(structuredMedicalHistories) || undefined,
      alerts: hasFullClinicalContext ? alerts.trim() : alerts.trim() || undefined,
      customFields: Object.keys(mergedCustomFields).length > 0 ? mergedCustomFields : undefined,
      verificationStatus: verificationStatus || effectivePatient.verificationStatus || 'Verified',
      medicalHistories: hasFullClinicalContext
        ? structuredMedicalHistories
        : structuredMedicalHistories.length > 0
          ? structuredMedicalHistories
          : undefined,
      addresses: hasAddressInput
        ? [permanentAddress]
        : effectivePatient.addresses && effectivePatient.addresses.length > 0
          ? []
          : undefined,
      guardians: normalizedGuardian
        ? [normalizedGuardian]
        : effectivePatient.guardians && effectivePatient.guardians.length > 0
          ? []
          : undefined,
      regionPsgc: permanentAddress.regionPsgc || undefined,
      provincePsgc: permanentAddress.provincePsgc || undefined,
      cityMunicipalityPsgc: permanentAddress.cityMunicipalityPsgc || undefined,
      barangayPsgc: permanentAddress.barangayPsgc || undefined,
      zipCode: permanentAddress.zipCode || undefined,
      expectedUpdatedAt: effectivePatient.updatedAt ?? effectivePatient.createdAt ?? undefined,
    };

    setSaving(true);
    const [updated, err] = await clinicService.updatePatient(patient.id, payload);
    setSaving(false);

    if (updated) {
      setConcurrencyConflictMessage(null);
      notify.success(`${updated.fullName || firstName} updated successfully.`);
      setFieldErrors({});
      onSaved(updated);
      onClose();
    } else {
      if (err?.status === 409 && err?.errorCode === 'CONCURRENCY_CONFLICT') {
        const conflictMsg =
          err.message ||
          'This patient record was updated by another user. Reload the latest details before saving.';
        setConcurrencyConflictMessage(conflictMsg);
        notify.warning(conflictMsg);
        return;
      }
      const fieldErrorsMap: Record<string, string> = {};
      const newCustomFieldErrors: Record<string, string> = {};

      if (err) {
        if (typeof err.getFieldErrorsMap === 'function') {
          Object.assign(fieldErrorsMap, err.getFieldErrorsMap());
        }
        const fnErr = err.getFieldError?.('firstName');
        if (fnErr) fieldErrorsMap.firstName = fnErr;

        const lnErr = err.getFieldError?.('lastName');
        if (lnErr) fieldErrorsMap.lastName = lnErr;

        const mnErr = err.getFieldError?.('middleName');
        if (mnErr) fieldErrorsMap.middleName = mnErr;

        const dobErr = err.getFieldError?.('dateOfBirth') || err.getFieldError?.('dob');
        if (dobErr) fieldErrorsMap.dateOfBirth = dobErr;

        const phoneErr = err.getFieldError?.('contactNumber') || err.getFieldError?.('phone');
        if (phoneErr) fieldErrorsMap.contactNumber = phoneErr;

        const emailErr = err.getFieldError?.('email');
        if (emailErr) fieldErrorsMap.email = emailErr;

        // Map custom field errors from err.errors (supporting exact field keys and label fallbacks)
        if (Array.isArray(err.errors)) {
          for (const item of err.errors) {
            if (item.field) {
              const fieldName = item.field;
              const matchedCustom = renderedCustomFields.find(
                (f) => f.fieldKey.toLowerCase() === fieldName.toLowerCase()
              );
              if (matchedCustom) {
                newCustomFieldErrors[matchedCustom.fieldKey] = item.message;
              }
            } else if (item.message) {
              const matchedCustom = renderedCustomFields.find(
                (f) =>
                  item.message.toLowerCase().includes(f.label.toLowerCase()) ||
                  item.message.toLowerCase().includes(f.fieldKey.toLowerCase())
              );
              if (matchedCustom) {
                newCustomFieldErrors[matchedCustom.fieldKey] = item.message;
              }
            }
          }
        }

        for (const [k, v] of Object.entries(fieldErrorsMap)) {
          const matched = renderedCustomFields.find(
            (f) => f.fieldKey.toLowerCase() === k.toLowerCase()
          );
          if (matched) {
            newCustomFieldErrors[matched.fieldKey] = v;
          }
        }
      }
      setFieldErrors(fieldErrorsMap);
      if (Object.keys(newCustomFieldErrors).length > 0) {
        setCustomFieldErrors((prev) => ({ ...prev, ...newCustomFieldErrors }));
      }

      notify.error(err?.message || 'Failed to update patient details.', {
        traceId: err?.traceId,
      });
    }
  };

  const handleOpenMatchedPatient = (matchedPatientId: string) => {
    setDuplicateWarningVisible(false);
    setDetectedDuplicates([]);
    onClose();
    onSelectExistingPatient?.(matchedPatientId);
  };

  const handleSaveAnywayAfterDuplicate = async () => {
    setDuplicateWarningVisible(false);
    setDetectedDuplicates([]);
    await handleSave({ bypassDuplicateCheck: true });
  };

  const rowStyle = isCompact ? styles.formRowStacked : styles.formRow;

  return (
    <>
      <Modal
        visible={visible}
        onClose={saving ? undefined : onClose}
        title="Edit Patient"
        subtitle={patient ? `${patient.fullName} · ${patient.patientCode}` : 'Update patient details'}
        maxWidth={680}
        backdropDismissible={!saving}
        footer={
          <View style={styles.modalFooter}>
            <Button
              title="Cancel"
              variant="ghost"
              size="md"
              onPress={onClose}
              disabled={saving}
            />
            <Button
              title={saving ? 'Saving...' : 'Save Changes'}
              variant="primary"
              size="md"
              icon="save"
              loading={saving}
              onPress={() => {
                void handleSave();
              }}
              disabled={saving || (hydratingPatient && !hasFullClinicalContext)}
            />
          </View>
        }
      >
        <View style={styles.formContent}>
          {Object.keys(fieldErrors).length > 0 ? (
            <View
              style={styles.validationBanner}
              testID="edit-patient-validation-banner"
              role="alert"
            >
              <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
              <View style={styles.validationBannerText}>
                <ThemedText variant="smallBold" color={theme.colors.emergencyText}>
                  Please fix the highlighted fields before saving
                </ThemedText>
                {Object.values(fieldErrors).map((errMsg, idx) => (
                  <ThemedText key={`${idx}-${errMsg}`} variant="caption" color={theme.colors.emergencyText}>
                    • {errMsg}
                  </ThemedText>
                ))}
              </View>
            </View>
          ) : null}

          {concurrencyConflictMessage ? (
            <View style={styles.conflictBanner} testID="edit-patient-concurrency-banner">
              <View style={styles.conflictBannerText}>
                <ThemedText variant="smallBold" color={theme.colors.warningText}>
                  Record Updated Elsewhere
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.warningText}>
                  {concurrencyConflictMessage}
                </ThemedText>
              </View>
              <Button
                title="Reload Latest"
                variant="secondary"
                size="sm"
                icon="refresh"
                loading={hydratingPatient}
                onPress={() => {
                  void handleReloadLatest();
                }}
              />
            </View>
          ) : null}

          {/* Live Duplicate Check (excludes current patient) */}
          <DebouncedDuplicateChecker
            excludePatientId={patient?.id}
            firstName={firstName}
            lastName={lastName}
            dateOfBirth={dateOfBirth}
            contactNumber={contactNumber}
            onSelectExistingPatient={onSelectExistingPatient ? handleOpenMatchedPatient : undefined}
          />

          {/* Basic Information */}
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeader}>
            Basic Information
          </ThemedText>

          <View style={rowStyle}>
            <View style={styles.formCol}>
              <Input
                label="First Name"
                required
                placeholder="First Name"
                value={firstName}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setFirstName(val);
                  clearFieldError('firstName');
                }}
                error={fieldErrors.firstName}
              />
            </View>
            <View style={styles.formCol}>
              <Input
                label="Middle Name"
                placeholder="Middle Name"
                value={middleName}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setMiddleName(val);
                  clearFieldError('middleName');
                }}
                error={fieldErrors.middleName}
              />
            </View>
          </View>

          <View style={rowStyle}>
            <View style={styles.formCol}>
              <Input
                label="Last Name"
                required
                placeholder="Last Name"
                value={lastName}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setLastName(val);
                  clearFieldError('lastName');
                }}
                error={fieldErrors.lastName}
              />
            </View>
            <View style={styles.formCol}>
              <Input
                label="Suffix"
                placeholder="e.g. Jr., Sr., III"
                value={suffix}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setSuffix(val);
                  clearFieldError('suffix');
                }}
                error={fieldErrors.suffix}
              />
            </View>
          </View>

          <View style={rowStyle}>
            <View style={styles.formCol}>
              <ValidatedDateInput
                label="Date of Birth"
                required
                placeholder="YYYY-MM-DD"
                value={dateOfBirth}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setDateOfBirth(val);
                  clearFieldError('dateOfBirth');
                  clearFieldError('dob');
                }}
                boundaryMode="pastOrToday"
                error={fieldErrors.dateOfBirth || fieldErrors.dob}
              />
            </View>
            <View style={styles.formCol}>
              <BloodTypeSelect
                value={bloodType}
                onChange={(val) => {
                  userEditedRef.current = true;
                  setBloodType(val);
                }}
              />
            </View>
          </View>

          {/* Biological Sex & Gender Identity Side-by-Side */}
          <View style={rowStyle}>
            <View style={styles.formCol}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.inputLabel}>
                Sex<ThemedText variant="captionBold" color={theme.colors.emergency}> *</ThemedText>
              </ThemedText>
              <View style={styles.wrappingChipRow}>
                {sexOptions.map((item) => {
                  const isSelected = sex.toLowerCase() === item.toLowerCase();
                  return (
                    <Chip
                      key={item}
                      label={item}
                      selected={isSelected}
                      tone="primary"
                      size="md"
                      role="radio"
                      accessibilityRole="radio"
                      accessibilityLabel={`Sex: ${item}`}
                      onPress={() => {
                        userEditedRef.current = true;
                        setSex(item);
                        clearFieldError('sex');
                      }}
                    />
                  );
                })}
              </View>
              {fieldErrors.sex ? (
                <ThemedText
                  variant="caption"
                  color={theme.colors.emergency}
                  testID="edit-patient-sex-error"
                  role="alert"
                >
                  {fieldErrors.sex}
                </ThemedText>
              ) : null}
            </View>
            <View style={styles.formCol}>
              <Select
                label="Gender Identity"
                placeholder="Select gender identity"
                value={genderIdentity}
                options={genderIdentityOptions}
                onSelect={(val) => {
                  userEditedRef.current = true;
                  setGenderIdentity(val);
                }}
                allowClear
                allowCustom
                modalTitle="Select Gender Identity"
              />
            </View>
          </View>

          {/* Civil Status Selector */}
          <View style={styles.fieldGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.inputLabel}>
              Civil Status
            </ThemedText>
            <View style={styles.wrappingChipRow}>
              {civilStatusOptions.map((item) => {
                const normCurrent = civilStatus.toLowerCase();
                const normItem = item.toLowerCase();
                const isSelected =
                  normCurrent === normItem ||
                  ((normCurrent === 'cohabiting' || normCurrent === 'commonlaw') &&
                    normItem.startsWith('cohabiting')) ||
                  (normCurrent === 'other' && normItem === 'other civil status');
                return (
                  <Chip
                    key={item}
                    label={item}
                    selected={isSelected}
                    tone="primary"
                    size="md"
                    role="radio"
                    accessibilityRole="radio"
                    accessibilityLabel={`Civil Status: ${item}`}
                    onPress={() => {
                      userEditedRef.current = true;
                      setCivilStatus(item);
                    }}
                  />
                );
              })}
            </View>
          </View>

          {/* Verification Status Quick Chips */}
          <View style={styles.fieldGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.inputLabel}>
              Verification Status
            </ThemedText>
            <View style={styles.wrappingChipRow}>
              {VERIFICATION_STATUS_OPTIONS.map((opt) => {
                const isSelected = verificationStatus.toLowerCase() === opt.value.toLowerCase();
                return (
                  <Chip
                    key={opt.value}
                    label={opt.label}
                    selected={isSelected}
                    tone="primary"
                    size="md"
                    role="radio"
                    accessibilityRole="radio"
                    accessibilityLabel={`Verification Status: ${opt.label}`}
                    onPress={() => {
                      userEditedRef.current = true;
                      setVerificationStatus(opt.value);
                    }}
                  />
                );
              })}
            </View>
            {(hydratedPatient ?? patient)?.verifiedByStaffName || (hydratedPatient ?? patient)?.verifiedAt ? (
              <ThemedText variant="caption" color={theme.colors.textMuted} style={{ marginTop: theme.spacing.xs }}>
                {`Last verified${
                  (hydratedPatient ?? patient)?.verifiedByStaffName
                    ? ` by ${(hydratedPatient ?? patient)?.verifiedByStaffName}`
                    : ''
                }${
                  (hydratedPatient ?? patient)?.verifiedAt
                    ? ` on ${new Date((hydratedPatient ?? patient)!.verifiedAt!).toLocaleDateString()}`
                    : ''
                }`}
              </ThemedText>
            ) : null}
          </View>

          {/* Contact & Address Section */}
          <View style={styles.sectionDivider} />
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeader}>
            Contact & Address
          </ThemedText>

          <View style={rowStyle}>
            <View style={styles.formCol}>
              <Input
                label="Contact Phone"
                required
                placeholder="0917-123-4567"
                value={contactNumber}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setContactNumber(val);
                  clearFieldError('contactNumber');
                  clearFieldError('phone');
                }}
                error={fieldErrors.contactNumber || fieldErrors.phone}
              />
            </View>
            <View style={styles.formCol}>
              <Input
                label="Email Address"
                placeholder="patient@example.com"
                value={email}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setEmail(val);
                  clearFieldError('email');
                }}
                error={fieldErrors.email}
              />
            </View>
          </View>

          {/* Home Address */}
          <PsgcAddressSelector
            value={permanentAddress}
            onChange={(val) => {
              userEditedRef.current = true;
              setPermanentAddress(val);
            }}
          />

          {/* Secondary Address */}
          {addressFields.length > 0 && (
            <>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeader}>
                Secondary Address
              </ThemedText>
              <DynamicCustomFieldsRenderer
                fields={addressFields}
                values={customFieldValues}
                onChange={handleCustomFieldChange}
                errors={customFieldErrors}
                staticValues={staticValues}
              />
            </>
          )}

          {/* Guardian & Government IDs */}
          <View style={styles.sectionDivider} />
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeader}>
            Guardian & Government IDs
          </ThemedText>

          <GuardianSection
            guardian={guardian}
            onChange={(val) => {
              userEditedRef.current = true;
              setGuardian(val);
            }}
            patientDateOfBirth={dateOfBirth}
            errors={guardianErrors}
            onClearError={clearGuardianError}
            onPinValidityChange={setIsGuardianPinValid}
          />

          {/* Emergency Contact */}
          {emergencyFields.length > 0 && (
            <>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeader}>
                Emergency Contact
              </ThemedText>
              <DynamicCustomFieldsRenderer
                fields={emergencyFields}
                values={customFieldValues}
                onChange={handleCustomFieldChange}
                errors={customFieldErrors}
                staticValues={staticValues}
              />
            </>
          )}

          {/* Additional Custom Fields */}
          {otherCustomFields.length > 0 && (
            <>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.sectionHeader}>
                Additional Details
              </ThemedText>
              <DynamicCustomFieldsRenderer
                fields={otherCustomFields}
                values={customFieldValues}
                onChange={handleCustomFieldChange}
                errors={customFieldErrors}
                staticValues={staticValues}
              />
            </>
          )}

          <View style={rowStyle}>
            {isSenior && (
              <View style={styles.formCol}>
                <Input
                  label="Senior Citizen ID"
                  placeholder="e.g. SC-2026-00418"
                  value={seniorCitizenId}
                  onChangeText={(val) => {
                    userEditedRef.current = true;
                    setSeniorCitizenId(val);
                  }}
                />
              </View>
            )}
            <View style={styles.formCol}>
              <Input
                label="PWD ID"
                placeholder="e.g. PWD-2026-00821"
                value={pwdId}
                onChangeText={(val) => {
                  userEditedRef.current = true;
                  setPwdId(val);
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <DuplicatePatientWarningModal
        visible={duplicateWarningVisible}
        matches={detectedDuplicates}
        onUseExistingProfile={onSelectExistingPatient ? handleOpenMatchedPatient : undefined}
        onCreateNewProfileAnyway={() => {
          void handleSaveAnywayAfterDuplicate();
        }}
        onClose={() => {
          setDuplicateWarningVisible(false);
          setDetectedDuplicates([]);
        }}
        isRegistering={saving}
        title="Possible Duplicate Patient"
        subtitle="These updated details closely match another patient record. Review before saving to avoid duplicate records."
        proceedLabel="Save Changes Anyway"
      />
    </>
  );
}

export default EditPatientModal;

const styles = StyleSheet.create({
  formContent: {
    gap: theme.spacing.md,
  },
  sectionDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
    marginTop: theme.spacing.xs,
  },
  sectionHeader: {
    letterSpacing: 0.2,
  },
  fieldGroup: {
    gap: theme.spacing.xs,
  },
  wrappingChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  formRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  formRowStacked: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  formCol: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  inputLabel: {
    marginBottom: theme.spacing.xs,
  },
  modalFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
    width: '100%',
  },
  conflictBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
  },
  conflictBannerText: {
    flex: 1,
    minWidth: 200,
    gap: theme.spacing.xs,
  },
  validationBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.emergencyBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  validationBannerText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
});
