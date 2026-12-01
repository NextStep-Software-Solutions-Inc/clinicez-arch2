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
  getSafeFacilityLogoUrl,
  type DocumentVerificationData,
} from "../src/app/verify/[kind]/[token]/VerifyClient";

const baseVerifiedData: DocumentVerificationData = {
  isVerified: true,
  documentType: "Medical Certificate",
  documentNumber: "V1-MC-000042",
  facilityName: "St. Raphael Family Clinic",
  facilityAddress: "123 Rizal Ave, Cebu City",
  patientMaskedName: "Prescription Bearer",
  doctorName: "Dr. Maria Santos, MD",
  doctorPrcLicense: "PRC-1234567",
  issueDate: "2024-03-15 08:30 UTC",
  status: "VALID",
  securityDigest: "SEC-SHA256-4A5B6C7D8E9F1011",
  verificationMessage:
    "Official cryptographic attestation verified against the Clinic EZ control plane registry.",
  notes: null,
};

describe("Issue #316: VerifyClient clinic logo & Ez fallback rendering", () => {
  test("renders clinic logo img when facilityLogoUrl is a valid https URL", () => {
    const html = renderToString(
      React.createElement(VerifyClient, {
        token: "V1-MC-000042",
        kind: "med-cert",
        data: {
          ...baseVerifiedData,
          facilityLogoUrl: "https://cdn.straphael.ph/clinic-logo.png",
        },
      })
    );

    expect(html).toContain('data-testid="clinic-logo-container"');
    expect(html).toContain('src="https://cdn.straphael.ph/clinic-logo.png"');
    expect(html).toContain('alt="St. Raphael Family Clinic logo"');
    expect(html).toContain("St. Raphael Family Clinic");
    expect(html).not.toContain('data-testid="clinicez-fallback-badge"');
  });

  test("renders clinic logo img when facilityLogoUrl is a valid base64 data:image URI", () => {
    const dataUri =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const html = renderToString(
      React.createElement(VerifyClient, {
        token: "V1-MC-000042",
        kind: "med-cert",
        data: {
          ...baseVerifiedData,
          facilityLogoUrl: dataUri,
        },
      })
    );

    expect(html).toContain('data-testid="clinic-logo-container"');
    expect(html).toContain(`src="${dataUri}"`);
    expect(html).not.toContain('data-testid="clinicez-fallback-badge"');
  });

  test("falls back to Ez badge when facilityLogoUrl is null or empty", () => {
    for (const logo of [null, undefined, "", "   "]) {
      const html = renderToString(
        React.createElement(VerifyClient, {
          token: "V1-MC-000042",
          kind: "med-cert",
          data: {
            ...baseVerifiedData,
            facilityLogoUrl: logo,
          },
        })
      );

      expect(html).toContain('data-testid="clinicez-fallback-badge"');
      expect(html).toContain(">Ez<");
      expect(html).not.toContain('data-testid="clinic-logo-container"');
    }
  });

  test("falls back to Ez badge and rejects unsafe logo schemes", () => {
    const unsafeUrls = [
      "javascript:alert(1)",
      "http://insecure.clinic.ph/logo.png",
      "data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4=",
      "https://user:pass@cdn.clinic.ph/logo.png",
      "not-a-url",
    ];

    for (const unsafeUrl of unsafeUrls) {
      expect(getSafeFacilityLogoUrl(unsafeUrl)).toBeNull();
      const html = renderToString(
        React.createElement(VerifyClient, {
          token: "V1-MC-000042",
          kind: "med-cert",
          data: {
            ...baseVerifiedData,
            facilityLogoUrl: unsafeUrl,
          },
        })
      );

      expect(html).toContain('data-testid="clinicez-fallback-badge"');
      expect(html).not.toContain('data-testid="clinic-logo-container"');
    }
  });
});
