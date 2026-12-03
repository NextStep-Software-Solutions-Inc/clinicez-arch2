import { describe, expect, mock, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    prefetch: () => {},
    refresh: () => {},
    back: () => {},
    forward: () => {},
  }),
  usePathname: () => "/verify/certificate/test-token",
  useSearchParams: () => new URLSearchParams(),
}));

mock.module("next/link", () => ({
  default: ({ href, children, ...rest }: any) =>
    React.createElement("a", { href: typeof href === "string" ? href : String(href), ...rest }, children),
}));

import MarkdownText from "../src/components/ui/MarkdownText";
import VerifyClient from "../src/app/verify/[kind]/[token]/VerifyClient";
import RxVerifyClient from "../src/app/verify/[kind]/[token]/RxVerifyClient";

const SRC_DIR = path.resolve(__dirname, "../src");

describe("Portal Web MarkdownText & Verification Plain-Text Stripping", () => {
  test("MarkdownText renders rich clinical Markdown cleanly with safe links and zero XSS", () => {
    const markdown = [
      "# Clinical Summary",
      "## Follow-up",
      "### Instructions",
      "#### Note",
      "",
      "Take **Amlodipine** *5mg* ___once daily___, ~~skip old dose~~, monitor `BP_systolic`.",
      "Reference: [DOH Guidelines](https://doh.gov.ph/guide) and [bad](javascript:alert(1)).",
      "Raw script: <script>alert('xss')</script>",
      "",
      "- Measure morning BP",
      "  - Record in logbook",
      "- [x] Baseline ECG done",
      "- [ ] Repeat lipid panel",
      "",
      "1. Morning tablet",
      "2. Evening rest",
      "",
      "> Return if BP exceeds 160/100.",
      "",
      "---",
      "",
      "```",
      "Target BP < 130/80",
      "```",
      "",
      "| Metric | Value | Goal |",
      "| :--- | :---: | ---: |",
      "| Systolic | **138** | <130 |",
    ].join("\n");

    const html = renderToStaticMarkup(<MarkdownText>{markdown}</MarkdownText>);

    expect(html).toContain("<h1");
    expect(html).toContain("Clinical Summary");
    expect(html).toContain("<h2");
    expect(html).toContain("<h3");
    expect(html).toContain("<h4");
    expect(html).toContain("<strong");
    expect(html).toContain("Amlodipine");
    expect(html).toContain("<em");
    expect(html).toContain("<del");
    expect(html).toContain("<code");
    expect(html).toContain("BP_systolic");
    // Safe external link with rel="noopener noreferrer"
    expect(html).toContain('href="https://doh.gov.ph/guide"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
    // Unsafe links and raw script tags neutralized
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;");
    // Lists, blockquote, hr, codeBlock, table
    expect(html).toContain("<ul");
    expect(html).toContain("<ol");
    expect(html).toContain("ml-4");
    expect(html).toContain("Baseline ECG done");
    expect(html).toContain("<blockquote");
    expect(html).toContain("<hr");
    expect(html).toContain("<pre");
    expect(html).toContain("<table");
    expect(html).toContain("text-center");
    expect(html).toContain("text-right");
  });

  test("MarkdownText handles empty content and emptyText fallback", () => {
    expect(renderToStaticMarkup(<MarkdownText>{""}</MarkdownText>)).toBe("");
    expect(renderToStaticMarkup(<MarkdownText emptyText="No clinical notes">{null}</MarkdownText>)).toContain(
      "No clinical notes",
    );
  });

  test("MarkdownText component contains zero dangerouslySetInnerHTML, zero raw hex, and zero forbidden palette classes", () => {
    const src = fs.readFileSync(path.join(SRC_DIR, "components/ui/MarkdownText.tsx"), "utf-8");
    expect(src).not.toContain("dangerouslySetInnerHTML");
    expect(src).toContain("isSafeMarkdownUrl");
    expect(src).toContain('rel="noopener noreferrer"');
    expect(src).not.toMatch(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/);
    expect(src).not.toMatch(/\b(?:emerald|amber|yellow)-(?:[1-9]00|50|950)(?:\/[0-9]+)?\b/);
  });

  test("VerifyClient renders data.notes with MarkdownText instead of raw Markdown", () => {
    const html = renderToStaticMarkup(
      <VerifyClient
        token="mc-token-123"
        kind="certificate"
        data={{
          isVerified: true,
          documentType: "Medical Certificate",
          documentNumber: "MC-2026-0001",
          facilityName: "ClinicEZ Care Center",
          facilityAddress: "Makati City",
          patientMaskedName: "J*** D***",
          doctorName: "Dr. Maria Cruz",
          doctorPrcLicense: "0123456",
          issueDate: "2026-12-01",
          status: "Issued",
          securityDigest: "SEC-SHA256-ABCDEF123456",
          verificationMessage: "Verified authentic.",
          notes: "### Fit to Work\n- Cleared after **3 days** rest\n- No restrictions",
        }}
      />,
    );

    expect(html).toContain("<h3");
    expect(html).toContain("Fit to Work");
    expect(html).toContain("<strong");
    expect(html).toContain("3 days");
    expect(html).not.toContain("### Fit to Work");
    expect(html).not.toContain("**3 days**");
  });

  test("RxVerifyClient strips raw Markdown from clinicalDiagnosis and item.remarks", () => {
    const html = renderToStaticMarkup(
      <RxVerifyClient
        token="rx-token-123"
        initialData={{
          prescriptionNumber: "RX-2026-0042",
          issuedAt: "2026-12-01T08:00:00Z",
          clinicName: "ClinicEZ Family Clinic",
          doctorName: "Dr. Jose Reyes",
          patientName: "Juan Dela Cruz",
          patientAge: 45,
          patientGender: "Male",
          clinicalDiagnosis: "### **Essential Hypertension**\n- Stage 1",
          dispenseStatus: "Pending",
          isValid: true,
          isAlreadyDispensed: false,
          items: [
            {
              itemId: "item-1",
              genericName: "Amlodipine",
              brandName: "Norvasc",
              dosage: "5mg",
              form: "Tablet",
              sig: "Take 1 tablet daily",
              quantity: 30,
              durationDays: 30,
              refills: 1,
              isDangerousDrug: false,
              remarks: "**Take after breakfast**\n- Avoid grapefruit",
            },
          ],
        }}
      />,
    );

    expect(html).toContain("Essential Hypertension · • Stage 1");
    expect(html).toContain("Note: Take after breakfast · • Avoid grapefruit");
    expect(html).not.toContain("### **Essential Hypertension**");
    expect(html).not.toContain("**Take after breakfast**");
  });

  test("RxUploadClient strips raw Markdown from item.remarks via stripMarkdownSingleLine", () => {
    const src = fs.readFileSync(
      path.join(SRC_DIR, "app/upload/rx/[token]/RxUploadClient.tsx"),
      "utf-8",
    );
    expect(src).toContain('import { stripMarkdownSingleLine } from "@shared/safe";');
    expect(src).toContain("stripMarkdownSingleLine(item.remarks)");
  });
});
