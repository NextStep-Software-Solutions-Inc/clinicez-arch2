import React from 'react';
import { notFound } from 'next/navigation';
import { joinApiUrl, type EhrOptionDescriptor } from '@shared/safe';
import { getPortalApiUrl, MissingEnvironmentVariableError } from '@/utils/domain';
import VerifyClient, { DocumentVerificationData } from './VerifyClient';
import RxVerifyClient, { RxVerificationData } from './RxVerifyClient';

interface DynamicVerifyPageProps {
  params: Promise<{ kind: string; token: string }>;
  searchParams?: Promise<{
    sig?: string;
    SIG?: string;
    [key: string]: string | undefined;
  }>;
}

const VALID_KINDS = new Set([
  'med-cert', 'medical-certificate', 'medcert',
  'rx', 'prescription',
  'referral', 'ref',
  'lab-order', 'lab', 'lab-report', 'laboratory',
  'receipt', 'billing-receipt', 'invoice',
]);

function formatKindLabel(kind: string): string {
  switch (kind) {
    case 'med-cert':
    case 'medical-certificate':
    case 'medcert':
      return 'Medical Certificate';
    case 'rx':
    case 'prescription':
      return 'Electronic Prescription';
    case 'referral':
    case 'ref':
      return 'Clinical Referral Letter';
    case 'lab-order':
    case 'lab':
    case 'lab-report':
    case 'laboratory':
      return 'Laboratory Report';
    case 'receipt':
    case 'billing-receipt':
    case 'invoice':
      return 'Official Billing Receipt';
    default:
      return 'Clinical Document';
  }
}

export async function generateMetadata({ params }: DynamicVerifyPageProps) {
  const { kind: rawKind, token: rawToken } = await params;
  const kind = (rawKind || '').trim().toLowerCase();
  const token = (rawToken || '').trim();

  if (!VALID_KINDS.has(kind)) {
    return {
      title: 'Invalid Document Type - Clinic EZ',
      description: 'The requested document type is unrecognized.',
    };
  }

  if (kind === 'rx' || kind === 'prescription') {
    return {
      title: `Verify Prescription (${token}) - Clinic EZ`,
      description: `Official electronic prescription verification on Clinic EZ for reference ${token}.`,
    };
  }

  return {
    title: `Verify ${formatKindLabel(kind)} (${token}) - Clinic EZ`,
    description: `Verify the authenticity of this Clinic EZ ${formatKindLabel(kind).toLowerCase()}.`,
  };
}

export default async function DynamicVerifyPage({ params, searchParams }: DynamicVerifyPageProps) {
  const { kind: rawKind, token: rawToken } = await params;

  if (!rawKind || !rawToken) {
    notFound();
  }

  const kind = rawKind.trim().toLowerCase();
  const token = rawToken.trim();

  if (!VALID_KINDS.has(kind)) {
    notFound();
  }

  const sp = searchParams ? await searchParams : {};
  const rawSig = sp.sig || (sp as Record<string, string | undefined>).SIG;
  const sig = rawSig ? rawSig.trim().replace(/^SEC-SHA256-/i, '') : undefined;

  // Branch 1: kind === 'rx' or 'prescription' delegates to RxVerifyClient (Pharmacist Verification & Dispense Flow)
  if (kind === 'rx' || kind === 'prescription') {
    let initialDrugstoreOptions: EhrOptionDescriptor[] = [];
    try {
      const portalApiUrl = getPortalApiUrl();
      const optResponse = await fetch(
        joinApiUrl(portalApiUrl, '/public/options/common_drugstore'),
        { next: { revalidate: 3600 } }
      );
      if (optResponse.ok) {
        const optPayload = await optResponse.json().catch(() => null);
        const candidates = Array.isArray(optPayload)
          ? optPayload
          : Array.isArray(optPayload?.options)
            ? optPayload.options
            : Array.isArray(optPayload?.data?.options)
              ? optPayload.data.options
              : Array.isArray(optPayload?.data)
                ? optPayload.data
                : [];
        initialDrugstoreOptions = candidates.filter(
          (item: any) => item && typeof item.code === 'string' && typeof item.label === 'string'
        );
      }
    } catch (err: unknown) {
      if (err instanceof MissingEnvironmentVariableError) {
        console.error('[DynamicVerifyPage] Configuration error:', err.message);
      }
      initialDrugstoreOptions = [];
    }

    let rxData: RxVerificationData;

    try {
      const portalApiUrl = getPortalApiUrl();
      const response = await fetch(
        joinApiUrl(portalApiUrl, `/public/rx-verify/${encodeURIComponent(token)}`),
        { cache: 'no-store' }
      );

      if (response.ok) {
        const payload = await response.json();
        rxData = payload.data || payload;
      } else {
        const errorJson = await response.json().catch(() => null);
        const errMsg = errorJson?.message || `API returned ${response.status}`;
        throw new Error(errMsg);
      }
    } catch (err: any) {
      if (err instanceof MissingEnvironmentVariableError) {
        console.error('[DynamicVerifyPage] Configuration error:', err.message);
      }
      const errorMsg =
        err?.message && !err.message.startsWith('API returned')
          ? err.message
          : 'Unable to verify prescription reference against the Clinic EZ registry.';

      rxData = {
        prescriptionNumber: token,
        issuedAt: new Date().toISOString(),
        clinicName: 'Not Found in Registry',
        clinicAddress: '—',
        clinicContact: '—',
        doctorName: '—',
        doctorPrcLicense: '—',
        doctorPtr: null,
        doctorS2License: null,
        doctorSpecialization: null,
        patientName: '—',
        patientAge: 0,
        patientGender: '—',
        patientAllergies: null,
        clinicalDiagnosis: null,
        items: [],
        dispenseStatus: 'Unverified',
        isValid: false,
        isAlreadyDispensed: false,
        hasDangerousDrug: false,
        itemCount: 0,
        syncStatus: 'Unknown',
        isOfflinePending: false,
        errorMessage: errorMsg,
      };
    }

    return (
      <RxVerifyClient
        token={token}
        initialData={rxData}
        initialDrugstoreOptions={initialDrugstoreOptions}
      />
    );
  }

  // Branch 2: All other document kinds delegate to VerifyClient (Zero-PHI Authenticity Result)
  let verificationData: DocumentVerificationData;

  try {
    const portalApiUrl = getPortalApiUrl();
    const query = sig ? `?sig=${encodeURIComponent(sig)}` : '';
    const targetUrl = joinApiUrl(
      portalApiUrl,
      `/public/documents/verify/${encodeURIComponent(kind)}/${encodeURIComponent(token)}${query}`
    );
    const response = await fetch(targetUrl, {
      cache: 'no-store',
    });

    if (response.ok) {
      const payload = await response.json();
      verificationData = payload.data || payload;
    } else if (response.status === 409) {
      verificationData = {
        isVerified: false,
        requiresSignatureSeal: true,
        statusCode: 409,
        documentType: formatKindLabel(kind),
        documentNumber: token,
        facilityName: 'Multiple Clinics Registered',
        facilityAddress: '—',
        patientMaskedName: '—',
        doctorName: '—',
        doctorPrcLicense: '—',
        issueDate: '—',
        status: 'Verification Code Required',
        securityDigest: token,
        verificationMessage:
          'This document number is shared across more than one clinic. Please enter the verification code printed on your official document to complete verification.',
        notes: null,
      };
    } else {
      const errorJson = await response.json().catch(() => null);
      const errMsg = errorJson?.message || `API returned ${response.status}`;
      throw new Error(errMsg);
    }
  } catch (err: any) {
    if (err instanceof MissingEnvironmentVariableError) {
      console.error('[DynamicVerifyPage] Configuration error:', err.message);
    }
    const errorMsg =
      err?.message && !err.message.startsWith('API returned')
        ? err.message
        : 'We could not verify this document in the Clinic EZ registry. Please double-check the reference number on the printed document or contact the issuing clinic.';

    verificationData = {
      isVerified: false,
      documentType: formatKindLabel(kind),
      documentNumber: token,
      facilityName: 'Not Found',
      facilityAddress: '—',
      patientMaskedName: '—',
      doctorName: '—',
      doctorPrcLicense: '—',
      issueDate: '—',
      status: 'Not Found',
      securityDigest: token,
      verificationMessage: errorMsg,
      notes: null,
    };
  }

  return <VerifyClient token={token} kind={kind} data={verificationData} initialSig={sig} />;
}
