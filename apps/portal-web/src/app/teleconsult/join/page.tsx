import React from "react";
import type { Metadata } from "next";
import { currentUser } from "@clerk/nextjs/server";
import { TeleconsultGuestFlow } from "@/components/teleconsult/TeleconsultGuestFlow";
import { preflightInviteOnServer } from "@/components/teleconsult/serverPreflight";

export const metadata: Metadata = {
  title: "Join Video Visit | Clinic EZ",
  description: "Secure patient video teleconsultation check-in and waiting room.",
  robots: { index: false, follow: false },
};

async function resolveAuthenticatedUserName(): Promise<string | undefined> {
  try {
    const user = await currentUser();
    if (!user) return undefined;
    const full =
      user.fullName?.trim() ||
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
    return full || undefined;
  } catch {
    return undefined;
  }
}

export default async function TeleconsultJoinPage({
  searchParams,
}: {
  searchParams?: Promise<{ token?: string; inviteToken?: string }>;
}) {
  const params = (await searchParams) ?? {};
  const cleanToken = (params.token || params.inviteToken || "").trim();
  const [initialPreflight, authenticatedUserName] = await Promise.all([
    preflightInviteOnServer(cleanToken),
    resolveAuthenticatedUserName(),
  ]);

  return (
    <TeleconsultGuestFlow
      inviteToken={cleanToken}
      initialPreflight={initialPreflight}
      authenticatedUserName={authenticatedUserName}
      clinicName={
        initialPreflight.outcome === "valid" && initialPreflight.clinicName
          ? initialPreflight.clinicName
          : "ClinicEZ Healthcare"
      }
      clinicSupportPhone={
        initialPreflight.outcome === "valid" && initialPreflight.clinicSupportPhone
          ? initialPreflight.clinicSupportPhone
          : "(02) 8123-4567"
      }
    />
  );
}
