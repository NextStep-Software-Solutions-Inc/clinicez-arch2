import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { DigitalPassCard } from "../src/components/join/DigitalPassCard";
import { resolveClaimIdentityCollision } from "../src/components/join/ProgressiveClaimCard";
import {
  findExistingFacilityRegistration,
  type PatientClinicMembershipSummary,
} from "../src/lib/join";
import type { DigitalRegistrationPass } from "../src/components/join/types";

describe("Issue #399: Join Pass, Minor Self-Claim & Re-Registration Guard", () => {
  test("JoinClient.tsx contains zero hardcoded Q-105 or PAT-...-00042 pass fallbacks", () => {
    const joinClientSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/components/join/JoinClient.tsx"),
      "utf-8"
    );

    expect(joinClientSrc).not.toContain('"Q-105"');
    expect(joinClientSrc).not.toContain("'Q-105'");
    expect(joinClientSrc).not.toContain("00042");
  });

  test("DigitalPassCard renders Pending Assignment when queueToken and patientCode are unassigned, then real values once assigned", () => {
    const pendingPass: DigitalRegistrationPass = {
      trackingId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registrationPassId: "PASS-AAAAAAAA",
      queueToken: null,
      patientCode: null,
      assignmentStatus: "pending",
      fullName: "Rizal, Anna",
      facilityName: "Main Clinic",
      facilitySlug: "main-clinic",
      tenantSlug: "tenant-a",
      estimatedWaitMinutes: null,
      issuedAt: "2026-12-09T04:00:00.000Z",
      qrDataString: JSON.stringify({
        trackingId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        passRef: "PASS-AAAAAAAA",
        status: "pending",
      }),
    };

    const pendingHtml = renderToString(
      <DigitalPassCard pass={pendingPass} onReset={() => {}} onRefreshStatus={() => {}} />
    );
    expect(pendingHtml).toContain("Pending Assignment");
    expect(pendingHtml).toContain('data-testid="queue-token-pending"');
    expect(pendingHtml).toContain('data-testid="patient-code-pending"');
    expect(pendingHtml).toContain("PASS-AAAAAAAA");
    expect(pendingHtml).toContain("Refresh Queue Token");
    expect(pendingHtml).not.toContain("Q-105");
    expect(pendingHtml).not.toContain("00042");

    const assignedPass: DigitalRegistrationPass = {
      ...pendingPass,
      queueToken: "Q-004",
      patientCode: "PAT-2026-01129",
      assignmentStatus: "assigned",
      estimatedWaitMinutes: 15,
      qrDataString: JSON.stringify({
        code: "PAT-2026-01129",
        queue: "Q-004",
      }),
    };

    const assignedHtml = renderToString(
      <DigitalPassCard pass={assignedPass} onReset={() => {}} />
    );
    expect(assignedHtml).toContain("Q-004");
    expect(assignedHtml).toContain("PAT-2026-01129");
    expect(assignedHtml).not.toContain("Pending Assignment");
  });

  test("resolveClaimIdentityCollision allows signed-in minor (MM or DD) matching own name to claim as self, while protecting dependent & privacy cases", () => {
    const refDate = new Date("2026-12-09T00:00:00Z");

    // 1. Signed-in minor claiming their own DD pass -> "ok" (not forced to "dependent")
    const minorSelfDD = resolveClaimIdentityCollision(
      { firstName: "Anna", lastName: "Rizal", primaryEmailAddress: { emailAddress: "anna@example.ph" } },
      true,
      { firstName: "Anna", lastName: "Rizal", dateOfBirth: "2010-05-01", memberType: "DD", email: "anna@example.ph" },
      refDate
    );
    expect(minorSelfDD).toBe("ok");

    // 2. Signed-in minor claiming their own MM pass with alternate email -> "alternate_email"
    const minorSelfAltEmail = resolveClaimIdentityCollision(
      { firstName: "Anna", lastName: "Rizal", primaryEmailAddress: { emailAddress: "anna@example.ph" } },
      true,
      { firstName: "Anna", lastName: "Rizal", dateOfBirth: "2010-05-01", memberType: "MM", email: "anna.school@edu.ph" },
      refDate
    );
    expect(minorSelfAltEmail).toBe("alternate_email");

    // 3. Parent claiming minor child (MM or DD) with different first name -> "dependent"
    const parentClaimingChild = resolveClaimIdentityCollision(
      { firstName: "Juan", lastName: "Rizal", primaryEmailAddress: { emailAddress: "juan@example.ph" } },
      true,
      { firstName: "Baby", lastName: "Rizal", dateOfBirth: "2020-05-01", memberType: "MM", email: "juan@example.ph" },
      refDate
    );
    expect(parentClaimingChild).toBe("dependent");

    // 4. Adult claiming unrelated adult -> "privacy_block"
    const adultStranger = resolveClaimIdentityCollision(
      { firstName: "Emilio", lastName: "Aguinaldo", primaryEmailAddress: { emailAddress: "emilio@gov.ph" } },
      true,
      { firstName: "Andres", lastName: "Bonifacio", dateOfBirth: "1990-11-30", memberType: "MM", email: "andres@example.ph" },
      refDate
    );
    expect(adultStranger).toBe("privacy_block");
  });

  test("findExistingFacilityRegistration blocks duplicate self or registered dependent re-registration while allowing unregistered dependents", () => {
    const targetClinicId = "11111111-1111-4111-8111-111111111111";
    const memberships: PatientClinicMembershipSummary[] = [
      {
        clinicId: targetClinicId,
        clinicSlug: "main-clinic",
        clinicName: "Main Clinic",
        status: "Active",
        isSelf: true,
        patientId: "pat-self",
        patientFirstName: "Anna",
        patientLastName: "Rizal",
        patientDateOfBirth: "2010-05-01",
        clinicEzId: "CE-X0DF-HAEG",
      },
      {
        clinicId: "22222222-2222-4222-8222-222222222222",
        clinicSlug: "other-clinic",
        clinicName: "Other Clinic",
        status: "Cancelled",
        isSelf: true,
        patientId: "pat-self",
        patientFirstName: "Anna",
        patientLastName: "Rizal",
        patientDateOfBirth: "2010-05-01",
        clinicEzId: "CE-X0DF-HAEG",
      },
    ];

    // Matching self at target facility -> blocked
    const selfAttempt = findExistingFacilityRegistration(
      memberships,
      { facilityId: targetClinicId, facilitySlug: "main-clinic" },
      { firstName: "anna", lastName: "RIZAL", dateOfBirth: "2010-05-01" }
    );
    expect(selfAttempt.selfMembership).not.toBeNull();
    expect(selfAttempt.matchingCandidateMembership).not.toBeNull();

    // Parent already registered, registering a different child -> allowed
    const childAttempt = findExistingFacilityRegistration(
      memberships,
      { facilityId: targetClinicId, facilitySlug: "main-clinic" },
      { firstName: "Baby", lastName: "Rizal", dateOfBirth: "2022-01-01" }
    );
    expect(childAttempt.selfMembership).not.toBeNull();
    expect(childAttempt.matchingCandidateMembership).toBeNull();

    // Cancelled membership at other-clinic -> allowed
    const cancelledClinicAttempt = findExistingFacilityRegistration(
      memberships,
      { facilitySlug: "other-clinic" },
      { firstName: "Anna", lastName: "Rizal", dateOfBirth: "2010-05-01" }
    );
    expect(cancelledClinicAttempt.selfMembership).toBeNull();
    expect(cancelledClinicAttempt.matchingCandidateMembership).toBeNull();
  });
});
