import React from 'react';
import { joinApiUrl } from '@shared/safe';
import { getPortalApiUrl, MissingEnvironmentVariableError } from '@/utils/domain';
import VerifyClient, { DocumentVerificationData } from './[kind]/[token]/VerifyClient';
import VerifyLookupClient from './VerifyLookupClient';

interface VerifyIndexPageProps {
  searchParams?: Promise<{
    ref?: string;
    sig?: string;
    SIG?: string;
    [key: string]: string | undefined;
  }>;
}

export async function generateMetadata({ searchParams }: VerifyIndexPageProps) {
  const sp = searchParams ? await searchParams : {};
  const rawRef = sp.ref;
  const ref = rawRef?.trim();

  if (ref) {
    return {
      title: `Verify Document (${ref}) - Clinic EZ`,
      description: `Verify the authenticity of Clinic EZ healthcare document reference ${ref}.`,
    };
  }

  return {
    title: 'Document Verification Portal - Clinic EZ',
    description:
      'Verify the authenticity of Medical Certificates, Clinical Referral Letters, Electronic Prescriptions, and Laboratory Reports issued through Clinic EZ.',
  };
}

export default async function VerifyIndexPage({ searchParams }: VerifyIndexPageProps) {
  const sp = searchParams ? await searchParams : {};
  const rawRef = sp.ref;
  const ref = rawRef?.trim();

  const rawSig = sp.sig || (sp as Record<string, string | undefined>).SIG;
  const sig = rawSig ? rawSig.trim().replace(/^SEC-SHA256-/i, '') : undefined;

  // When ref query parameter is present: render zero-PHI lookup result
  if (ref) {
    let verificationData: DocumentVerificationData;

    try {
      const portalApiUrl = getPortalApiUrl();
      const query = sig ? `?sig=${encodeURIComponent(sig)}` : '';
      const targetUrl = joinApiUrl(
        portalApiUrl,
        `/public/documents/verify/${encodeURIComponent(ref)}${query}`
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
          documentType: 'Clinical Document',
          documentNumber: ref,
          facilityName: 'Multiple Facilities Registered',
          facilityAddress: '—',
          patientMaskedName: '—',
          doctorName: '—',
          doctorPrcLicense: '—',
          issueDate: '—',
          status: 'Verification Code Required',
          securityDigest: ref,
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
        console.error('[VerifyIndexPage] Configuration error:', err.message);
      }
      const errorMsg =
        err?.message && !err.message.startsWith('API returned')
          ? err.message
          : 'We could not verify this document in the Clinic EZ registry. Please double-check the reference number on the printed document or contact the issuing clinic.';

      verificationData = {
        isVerified: false,
        documentType: 'Clinical Document',
        documentNumber: ref,
        facilityName: 'Not Found',
        facilityAddress: '—',
        patientMaskedName: '—',
        doctorName: '—',
        doctorPrcLicense: '—',
        issueDate: '—',
        status: 'Not Found',
        securityDigest: ref,
        verificationMessage: errorMsg,
        notes: null,
      };
    }

    return <VerifyClient token={ref} data={verificationData} initialSig={sig} />;
  }

  // When ref query parameter is absent: render the manual lookup form
  return <VerifyLookupClient />;
}
