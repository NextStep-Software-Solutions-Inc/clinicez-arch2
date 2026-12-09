import { type CustomFieldDefinition } from "@/lib/join";

export type { CustomFieldDefinition };

export interface PatientJoinAllergyItem {
  allergen: string;
  category: "Medication" | "Food" | "Environmental" | "Biologic" | "Other";
  severity: "Mild" | "Moderate" | "Severe" | "LifeThreatening";
  isAnaphylactic: boolean;
  allergenDrugCode?: string;
  reactionManifestation?: string;
  onsetDate?: string;
  notes?: string;
}

export interface PatientJoinAttachmentItem {
  id?: string;
  title?: string;
  fileName: string;
  fileType?: string;
  contentType?: string;
  storageKey?: string;
  storageUri?: string;
  category?: string;
  recordType?: string;
  fileSizeBytes: number;
  documentDate?: string;
  notes?: string;
}

export interface PatientJoinRequestedPayload {
  joinRequestId?: string;
  tenantSlug: string;
  facilitySlug: string;
  joinCode: string;

  // Demographics
  firstName: string;
  middleName?: string;
  lastName: string;
  suffix?: string;
  dateOfBirth: string; // YYYY-MM-DD
  sex: "Male" | "Female" | "Other";
  civilStatus?: string;
  contactNumber: string;
  email?: string;
  address?: string;

  // Structured Cascading 10-digit PSGC Address
  regionPsgc?: string;
  provincePsgc?: string;
  cityMunicipalityPsgc?: string;
  barangayPsgc?: string;
  regionName?: string;
  provinceName?: string;
  cityMunicipalityName?: string;
  barangayName?: string;
  streetAddress?: string;
  zipCode?: string;

  // Multi-address list
  addresses?: Array<{
    addressType: "Permanent" | "Current";
    isSameAsPermanent?: boolean;
    regionPsgc?: string;
    provincePsgc?: string;
    cityMunicipalityPsgc?: string;
    barangayPsgc?: string;
    regionName?: string;
    provinceName?: string;
    cityMunicipalityName?: string;
    barangayName?: string;
    streetAddress?: string;
    zipCode?: string;
  }>;

  // Statutory PhilHealth & Welfare Identifiers
  philHealthPin?: string;
  memberType?: "MM" | "DD";
  principalMemberPin?: string;
  principalRelationship?: "C" | "S" | "P" | "D";
  principalFullName?: string;
  principalDateOfBirth?: string;
  seniorCitizenId?: string;
  pwdId?: string;

  // Clinical Context
  reasonForVisit?: string;

  // Dynamic Custom Metadata
  customFields?: Record<string, any>;

  // Structured Clinical Lists & External Attachments
  allergies?: PatientJoinAllergyItem[];
  attachments?: PatientJoinAttachmentItem[];
}

export interface DigitalRegistrationPass {
  trackingId: string;
  registrationPassId: string;
  queueToken?: string | null;
  patientCode?: string | null;
  assignmentStatus?: "pending" | "assigned";
  fullName: string;
  facilityName: string;
  facilitySlug: string;
  tenantSlug: string;
  estimatedWaitMinutes?: number | null;
  issuedAt: string;
  qrDataString: string;
}

export interface SubmissionResponse {
  success: boolean;
  message?: string;
  trackingId?: string;
  data?: DigitalRegistrationPass;
}
