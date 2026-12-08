import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import ClaimPage from "../src/app/claim/page";
import { parseClaimTokenPayload } from "../src/lib/claimToken";
import { buildClaimIntakeRequestBody } from "../src/components/join/ProgressiveClaimCard";

function toBase64Url(obj: Record<string, unknown>): string {
  const b64 = Buffer.from(JSON.stringify(obj), "utf-8").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("Issue #372: Progressive Claim Token Decoding & ClaimIntake Request Contract", () => {
  test("parseClaimTokenPayload decodes compact WirePayload keys and base64url unpadded segments", () => {
    const expUnix = Math.floor(Date.now() / 1000) + 172800;
    const iatUnix = Math.floor(Date.now() / 1000);
    const token = `${toBase64Url({
      v: 1,
      jti: "11111111-1111-4111-8111-111111111111",
      tslug: "metro-health",
      fslug: "bgc-branch",
      fid: "22222222-2222-4222-8222-222222222222",
      email: "maria.clara@example.ph",
      fn: "Maria",
      ln: "Clara",
      dob: "1994-03-15",
      mt: "DD",
      iat: iatUnix,
      exp: expUnix,
    })}.sig_placeholder_43_chars_aaaaaaaaaaaaaaaaa`;

    const parsed = parseClaimTokenPayload(token);
    expect(parsed).not.toBeNull();
    expect(parsed!.firstName).toBe("Maria");
    expect(parsed!.lastName).toBe("Clara");
    expect(parsed!.facilitySlug).toBe("bgc-branch");
    expect(parsed!.tenantSlug).toBe("metro-health");
    expect(parsed!.facilityId).toBe("22222222-2222-4222-8222-222222222222");
    expect(parsed!.joinRequestId).toBe("11111111-1111-4111-8111-111111111111");
    expect(parsed!.dateOfBirth).toBe("1994-03-15");
    expect(parsed!.memberType).toBe("DD");
    expect(parsed!.email).toBe("maria.clara@example.ph");
    expect(parsed!.issuedAtUnix).toBe(iatUnix);
    expect(parsed!.expiresAtUnix).toBe(expUnix);
  });

  test("/claim?token=... renders decoded patient name, facility, and expiry from compact WirePayload", async () => {
    const expUnix = Math.floor(Date.now() / 1000) + 86400;
    const expectedIso = new Date(expUnix * 1000).toISOString();
    const token = `${toBase64Url({
      v: 1,
      jti: "11111111-1111-4111-8111-111111111111",
      tslug: "metro-health",
      fslug: "bgc-branch",
      email: "maria.clara@example.ph",
      fn: "Maria",
      ln: "Clara",
      dob: "1994-03-15",
      mt: "MM",
      iat: Math.floor(Date.now() / 1000),
      exp: expUnix,
    })}.sig`;

    const jsx = await ClaimPage({ searchParams: Promise.resolve({ token }) });
    const html = renderToString(jsx);
    const normalizedHtml = html.replace(/<!--\s*-->/g, "");
    expect(normalizedHtml).toContain(`Token valid for ${expectedIso}`);
    expect(normalizedHtml).not.toContain("Token valid for 48h");
  });

  test("buildClaimIntakeRequestBody maps ClaimIntakeRequest fields including addresses, allergies, dependent, and alternate email confirmation", () => {
    const body = buildClaimIntakeRequestBody(
      "token.abc",
      {
        trackingId: "t1",
        registrationPassId: "p1",
        queueToken: "Q-001",
        patientCode: "PAT-1",
        fullName: "Clara, Maria",
        facilityName: "BGC Branch",
        facilitySlug: "bgc-branch",
        tenantSlug: "metro-health",
        estimatedWaitMinutes: 10,
        issuedAt: "2026-12-08T00:00:00Z",
        qrDataString: "{}",
        middleName: "Santos",
        suffix: "Jr",
        sex: "Female",
        civilStatus: "Single",
        contactNumber: "09171234567",
        philHealthPin: "12-345678901-2",
        memberType: "DD",
        principalMemberPin: "12-999888777-6",
        principalFullName: "Jose Santos",
        principalRelationship: "P",
        principalDateOfBirth: "1968-01-01",
        allergies: [
          {
            allergen: "Penicillin",
            category: "Medication",
            severity: "Severe",
            isAnaphylactic: true,
          },
        ],
        addresses: [
          {
            addressType: "Current",
            isSameAsPermanent: true,
            regionPsgc: "1300000000",
            provincePsgc: "1376000000",
            cityMunicipalityPsgc: "1376070000",
            barangayPsgc: "1376070001",
            regionName: "NCR",
            provinceName: "Metro Manila",
            cityMunicipalityName: "Taguig",
            barangayName: "Fort Bonifacio",
            streetAddress: "100 High St",
            zipCode: "1634",
          },
        ],
      },
      "dependent",
    );

    expect(body.claimToken).toBe("token.abc");
    expect(body.isDependent).toBe(true);
    expect(body.preferredRelationship).toBe("Dependent");
    expect(body.consentToShareInfo).toBe(true);
    expect(body.confirmAlternateEmailLink).toBe(false);
    expect(body.middleName).toBe("Santos");
    expect(body.philhealthCategory).toBe("DD");
    expect(body.principalMemberPin).toBe("12-999888777-6");
    expect(body.allergies).toHaveLength(1);
    expect(body.addresses).toEqual([
      {
        addressType: "Current",
        streetAddress: "100 High St",
        regionPsgc: "1300000000",
        provincePsgc: "1376000000",
        cityMunicipalityPsgc: "1376070000",
        barangayPsgc: "1376070001",
        regionName: "NCR",
        provinceName: "Metro Manila",
        cityMunicipalityName: "Taguig",
        barangayName: "Fort Bonifacio",
        postalCode: "1634",
        isSameAsPermanent: true,
        isPrimary: true,
      },
    ]);

    const altEmailBody = buildClaimIntakeRequestBody("token.abc", undefined, "alternate_email");
    expect(altEmailBody.isDependent).toBe(false);
    expect(altEmailBody.preferredRelationship).toBe("Self");
    expect(altEmailBody.confirmAlternateEmailLink).toBe(true);
  });
});
