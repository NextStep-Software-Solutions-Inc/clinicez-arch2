import { describe, test, expect, mock } from "bun:test";

mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    prefetch: () => {},
    back: () => {},
    forward: () => {},
  }),
}));

import React from "react";
import { renderToString } from "react-dom/server";
import VerifyClient, {
  type DocumentVerificationData,
} from "../src/app/verify/[kind]/[token]/VerifyClient";
import VerifyLookupClient from "../src/app/verify/VerifyLookupClient";
import RxVerifyClient, {
  type RxVerificationData,
} from "../src/app/verify/[kind]/[token]/RxVerifyClient";

const baseVerifiedData: DocumentVerificationData = {
  isVerified: true,
  documentType: "Medical Certificate",
  documentNumber: "EZC470QH5-V1-5",
  facilityName: "USTP CDO Medical Clinic",
  facilityAddress: "Claro M. Recto Ave, Cagayan de Oro",
  patientMaskedName: "Prescription Bearer",
  doctorName: "Dr. Maria Santos, MD",
  doctorPrcLicense: "PRC-1234567",
  issueDate: "2024-03-15 08:30 UTC",
  status: "VALID",
  securityDigest: "0e2af9d2a26b44556677889900aabbccddeeff00112233445566778899aabbcc",
  verificationMessage:
    "This document is authentic and matches the official Clinic EZ registry.",
  notes: null,
};

describe("Issue #316 follow-up: Verification Portal Clinic EZ branding & clean UI copy", () => {
  test("VerifyClient always renders official Clinic EZ mark and two-word Clinic EZ title (never clinic logo img)", () => {
    const html = renderToString(
      React.createElement(VerifyClient, {
        token: "EZC470QH5-V1-5",
        kind: "med-cert",
        data: baseVerifiedData,
      })
    );

    expect(html).toContain('data-testid="clinicez-brand-mark"');
    expect(html).toContain("Clinic EZ Document Verification");
    expect(html).not.toContain("ClinicEZ");
    expect(html).not.toContain("<img");
    expect(html).toContain("USTP CDO Medical Clinic");
    expect(html).toContain("Officially Verified");
    expect(html).toContain("Print Verification Record");
    expect(html).not.toContain("control plane");
    expect(html).not.toContain("cryptographic");
  });

  test("VerifyClient hides Print Verification Record and shows Document Not Found when unverified", () => {
    const html = renderToString(
      React.createElement(VerifyClient, {
        token: "UNKNOWN-001",
        kind: "med-cert",
        data: {
          ...baseVerifiedData,
          isVerified: false,
          documentNumber: "UNKNOWN-001",
          verificationMessage:
            "We could not verify this document in the Clinic EZ registry.",
        },
      })
    );

    expect(html).toContain('data-testid="clinicez-brand-mark"');
    expect(html).toContain("Document Not Found");
    expect(html).not.toContain("Print Verification Record");
    expect(html).not.toContain("ClinicEZ");
  });

  test("VerifyClient uses semantic destructive/warning classes for REVOKED and EXPIRED statuses", () => {
    const revokedHtml = renderToString(
      React.createElement(VerifyClient, {
        token: "MC-REV-1",
        kind: "med-cert",
        data: { ...baseVerifiedData, status: "REVOKED" },
      })
    );
    expect(revokedHtml).toContain("text-destructive bg-destructive/10");
    expect(revokedHtml).toContain("Status: Revoked");

    const expiredHtml = renderToString(
      React.createElement(VerifyClient, {
        token: "MC-EXP-1",
        kind: "med-cert",
        data: { ...baseVerifiedData, status: "EXPIRED" },
      })
    );
    expect(expiredHtml).toContain("text-warning bg-warning/10");
    expect(expiredHtml).toContain("Status: Expired");
  });

  test("VerifyLookupClient renders official Clinic EZ mark, two-word Clinic EZ label, and jargon-free copy", () => {
    const html = renderToString(React.createElement(VerifyLookupClient));

    expect(html).toContain('data-testid="clinicez-brand-mark"');
    expect(html).toContain("Clinic EZ");
    expect(html).toContain("Document Verification Portal");
    expect(html).toContain("Document Reference Number");
    expect(html).not.toContain("ClinicEZ");
    expect(html).not.toContain("SEC-SHA256");
    expect(html).not.toContain("disambiguating");
    expect(html).not.toContain("cryptographic");
  });

  test("RxVerifyClient renders official Clinic EZ mark and two-word Clinic EZ branding", () => {
    const rxData: RxVerificationData = {
      prescriptionNumber: "RX-20261004-0001",
      issuedAt: "2026-10-04T08:00:00Z",
      clinicName: "USTP CDO Medical Clinic",
      dispenseStatus: "Issued",
      isValid: true,
      isAlreadyDispensed: false,
      items: [],
    };
    const html = renderToString(
      React.createElement(RxVerifyClient, {
        token: "RX-20261004-0001",
        initialData: rxData,
      })
    );

    expect(html).toContain('data-testid="clinicez-brand-mark"');
    expect(html).toContain("Clinic EZ Prescription Verification");
    expect(html).toContain("powered by Clinic EZ");
    expect(html).not.toContain("ClinicEZ");
  });
});
