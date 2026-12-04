import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import * as fs from "fs";
import * as path from "path";

/**
 * Issue #74 Test Suite: BFF Route Elimination & Direct API Audit
 *
 * Requirements Covered:
 * - R2: Delete 7 redundant Next.js BFF routes under apps/portal-web/src/app/api/v1/
 * - R2: Zero remaining BFF fetch calls in apps/portal-web/src/
 * - R2: Standardized direct URL resolution helpers (getPatientApiUrl, getPortalApiUrl)
 * - R2: Caller-scoped authentication headers (Clerk Bearer) passed to patient-api
 */

const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(WORKSPACE_ROOT, "src");

// 8 Target BFF routes to be completely deleted (including legacy public catch-all proxy)
const ELIMINATED_BFF_ROUTES = [
  "src/app/api/v1/admin/newsletter-subscribers/route.ts",
  "src/app/api/v1/public/contact/route.ts",
  "src/app/api/v1/public/newsletter/route.ts",
  "src/app/api/v1/public/join/route.ts",
  "src/app/api/v1/public/join/validate/[code]/route.ts",
  "src/app/api/v1/patients/me/route.ts",
  "src/app/api/v1/patients/claim-intake/route.ts",
  "src/app/api/v1/public/[...slug]/route.ts",
];

// Disallowed BFF route fetch patterns
const FORBIDDEN_BFF_CALL_PATTERNS = [
  "/api/v1/public/contact",
  "/api/v1/public/newsletter",
  "/api/v1/public/join",
  "/api/v1/public/settings",
  "/api/v1/patients/me",
  "/api/v1/patients/claim-intake",
];

function getAllSourceFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllSourceFiles(fullPath));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Issue #74: BFF Route Elimination & Direct API Audit", () => {
  describe("Tier 1: Feature Coverage (7 Target BFF Route File Absence)", () => {
    for (const routeRelPath of ELIMINATED_BFF_ROUTES) {
      test(`T1.1: File absence verification — ${routeRelPath} is permanently removed from disk`, () => {
        const fullPath = path.join(WORKSPACE_ROOT, routeRelPath);
        const exists = fs.existsSync(fullPath);
        expect(exists).toBe(
          false,
          `Redundant BFF route handler still exists on disk: ${routeRelPath}. All target BFF routes must be deleted.`
        );
      });
    }

    test("T1.3: apps/portal-web/src/app/api contains strictly 0 files on disk", () => {
      const apiDir = path.join(WORKSPACE_ROOT, "src", "app", "api");
      if (fs.existsSync(apiDir)) {
        const files = getAllSourceFiles(apiDir);
        expect(files.length).toBe(0);
      } else {
        expect(fs.existsSync(apiDir)).toBe(false);
      }
    });
  });

  describe("Tier 1 & Tier 2: Static Codebase Audit (Zero Remaining BFF Fetch Calls)", () => {
    test("T1.2: apps/portal-web/src/ contains zero direct fetch calls to deleted BFF endpoints", () => {
      const sourceFiles = getAllSourceFiles(SRC_DIR);
      expect(sourceFiles.length).toBeGreaterThan(0);

      const violations: { file: string; line: number; match: string }[] = [];

      for (const filePath of sourceFiles) {
        const content = fs.readFileSync(filePath, "utf-8");
        const lines = content.split("\n");

        lines.forEach((line, index) => {
          // Check for fetch calls or api client calls matching the forbidden BFF paths
          for (const pattern of FORBIDDEN_BFF_CALL_PATTERNS) {
            // Match fetch("/api/v1/...") or fetch('/api/v1/...') or `api/v1/...`
            const regex = new RegExp(`['"\`][^'"]*${pattern.replace(/\//g, "\\/")}['"\`]`);
            if (regex.test(line)) {
              // Ignore comments
              const trimmed = line.trim();
              if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

              violations.push({
                file: path.relative(WORKSPACE_ROOT, filePath),
                line: index + 1,
                match: line.trim(),
              });
            }
          }
        });
      }

      if (violations.length > 0) {
        const report = violations
          .map((v) => `  - ${v.file}:${v.line} -> ${v.match}`)
          .join("\n");
        expect(violations.length).toBe(
          0,
          `Found ${violations.length} forbidden Next.js BFF call(s) in src/:\n${report}\nAll components must call portal-api or patient-api directly.`
        );
      } else {
        expect(violations.length).toBe(0);
      }
    });

    test("T2.1 (Boundary): No sneaky template literal or concatenation BFF calls", () => {
      const sourceFiles = getAllSourceFiles(SRC_DIR);
      const suspiciousConcatenations: string[] = [];

      for (const filePath of sourceFiles) {
        const content = fs.readFileSync(filePath, "utf-8");
        // Look for expressions like "/api/v1/" + "patients/me" or similar evasions
        if (content.includes('"/api/v1/" +') || content.includes("'/api/v1/' +")) {
          suspiciousConcatenations.push(path.relative(WORKSPACE_ROOT, filePath));
        }
      }

      expect(suspiciousConcatenations).toEqual([]);
    });
  });

  describe("Tier 3: Standardized Direct URL Resolution Helpers (domain.ts — Strict No-Fallback Policy)", () => {
    const originalEnv = { ...process.env };
    const originalWindow = (globalThis as { window?: unknown }).window;

    beforeEach(() => {
      delete process.env.NEXT_PUBLIC_PATIENT_API_URL;
      delete process.env.NEXT_PUBLIC_PORTAL_API_URL;
      delete process.env.PORTAL_API_URL;
      delete process.env.NEXT_PUBLIC_API_URL;
      delete process.env.NEXT_PUBLIC_BASE_DOMAIN;
      delete (globalThis as { window?: unknown }).window;
    });

    afterEach(() => {
      process.env = { ...originalEnv };
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = originalWindow;
      }
    });

    test("T3.1: getPatientApiUrl uses explicit NEXT_PUBLIC_PATIENT_API_URL directly and normalizes trailing /api/v1", async () => {
      const { getPatientApiUrl } = await import("../src/utils/domain");

      process.env.NEXT_PUBLIC_PATIENT_API_URL = "https://patient.api.dev.clinicez.net";
      expect(getPatientApiUrl()).toBe("https://patient.api.dev.clinicez.net/api/v1");

      process.env.NEXT_PUBLIC_PATIENT_API_URL = "https://patient.api.dev.clinicez.net/api/v1/";
      expect(getPatientApiUrl()).toBe("https://patient.api.dev.clinicez.net/api/v1");

      process.env.NEXT_PUBLIC_PATIENT_API_URL = "  http://localhost:5154/api/v1  ";
      expect(getPatientApiUrl()).toBe("http://localhost:5154/api/v1");
    });

    test("T3.2: getPatientApiUrl fails explicitly without synthesizing patient-api.<baseDomain> when NEXT_PUBLIC_PATIENT_API_URL is unset", async () => {
      const {
        getPatientApiUrl,
        MissingEnvironmentVariableError,
        MISSING_PATIENT_API_URL_ERROR_MESSAGE,
      } = await import("../src/utils/domain");

      process.env.NEXT_PUBLIC_BASE_DOMAIN = "dev.clinicez.net";
      (globalThis as { window?: unknown }).window = {
        location: { hostname: "portal.dev.clinicez.net" },
      };

      expect(() => getPatientApiUrl()).toThrow(MissingEnvironmentVariableError);
      expect(() => getPatientApiUrl()).toThrow(MISSING_PATIENT_API_URL_ERROR_MESSAGE);
      expect(() => getPatientApiUrl()).toThrow(/NEXT_PUBLIC_PATIENT_API_URL/);
    });

    test("T3.3: getPatientApiUrl fails explicitly without localhost fallback when unset, empty, whitespace, or slashes-only", async () => {
      const { getPatientApiUrl, MissingEnvironmentVariableError } = await import("../src/utils/domain");

      for (const badValue of [undefined, "", "   ", "///"]) {
        if (badValue === undefined) {
          delete process.env.NEXT_PUBLIC_PATIENT_API_URL;
        } else {
          process.env.NEXT_PUBLIC_PATIENT_API_URL = badValue;
        }
        expect(() => getPatientApiUrl()).toThrow(MissingEnvironmentVariableError);
        expect(() => getPatientApiUrl()).toThrow(/NEXT_PUBLIC_PATIENT_API_URL/);
      }
    });

    test("T3.4: getPortalApiUrl uses explicit Portal API env vars and fails explicitly with zero fallback or synthesis when unset", async () => {
      const {
        getPortalApiUrl,
        MissingEnvironmentVariableError,
        MISSING_PORTAL_API_URL_ERROR_MESSAGE,
      } = await import("../src/utils/domain");

      process.env.NEXT_PUBLIC_PORTAL_API_URL = "https://portal.api.dev.clinicez.net";
      expect(getPortalApiUrl()).toBe("https://portal.api.dev.clinicez.net/api/v1");

      delete process.env.NEXT_PUBLIC_PORTAL_API_URL;
      process.env.PORTAL_API_URL = "https://portal.internal.clinicez.net/api/v1/";
      expect(getPortalApiUrl()).toBe("https://portal.internal.clinicez.net/api/v1");

      delete process.env.PORTAL_API_URL;
      process.env.NEXT_PUBLIC_API_URL = "https://portal.api.clinicez.net/api/v1/";
      expect(getPortalApiUrl()).toBe("https://portal.api.clinicez.net/api/v1");

      // Unset all explicit Portal API env vars — must throw even when BASE_DOMAIN and window.location are present
      delete process.env.NEXT_PUBLIC_API_URL;
      process.env.NEXT_PUBLIC_BASE_DOMAIN = "dev.clinicez.net";
      (globalThis as { window?: unknown }).window = {
        location: { hostname: "portal.dev.clinicez.net" },
      };

      expect(() => getPortalApiUrl()).toThrow(MissingEnvironmentVariableError);
      expect(() => getPortalApiUrl()).toThrow(MISSING_PORTAL_API_URL_ERROR_MESSAGE);

      // Whitespace-only must also throw
      process.env.NEXT_PUBLIC_PORTAL_API_URL = "   ";
      expect(() => getPortalApiUrl()).toThrow(MissingEnvironmentVariableError);
    });
  });

  describe("Tier 4: Real-World Scenario, Caller Auth Contract & Zero-Fabricated-Fetch Verification", () => {
    const originalEnv = { ...process.env };
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      delete process.env.NEXT_PUBLIC_PATIENT_API_URL;
      delete process.env.NEXT_PUBLIC_PORTAL_API_URL;
      delete process.env.PORTAL_API_URL;
      delete process.env.NEXT_PUBLIC_API_URL;
      delete process.env.NEXT_PUBLIC_BASE_DOMAIN;
    });

    afterEach(() => {
      process.env = { ...originalEnv };
      globalThis.fetch = originalFetch;
    });

    test("T4.1: ProgressiveClaimCard source uses getPatientApiUrl and passes Authorization Bearer", () => {
      const claimCardPath = path.join(SRC_DIR, "components", "join", "ProgressiveClaimCard.tsx");
      const content = fs.readFileSync(claimCardPath, "utf-8");

      expect(content).not.toContain('fetch("/api/v1/patients/claim-intake"');
      expect(content).toContain("getPatientApiUrl");
      expect(content).toMatch(/Authorization:\s*`Bearer\s+\${token}`/);
    });

    test("T4.2: JoinClient source uses getPatientApiUrl for /patients/me with Authorization Bearer", () => {
      const joinClientPath = path.join(SRC_DIR, "components", "join", "JoinClient.tsx");
      const content = fs.readFileSync(joinClientPath, "utf-8");

      expect(content).not.toContain('fetch("/api/v1/patients/me"');
      expect(content).toContain("getPatientApiUrl");
      expect(content).toMatch(/Authorization:\s*`Bearer\s+\${token}`/);
    });

    test("T4.3: JoinClient source uses getPortalApiUrl for /public/join without Next.js BFF", () => {
      const joinClientPath = path.join(SRC_DIR, "components", "join", "JoinClient.tsx");
      const content = fs.readFileSync(joinClientPath, "utf-8");

      expect(content).not.toContain('"/api/v1/public/join"');
      expect(content).toContain("getPortalApiUrl");
    });

    test("T4.4: ProgressiveClaimCard renders Required Action configuration error state for missing NEXT_PUBLIC_PATIENT_API_URL", async () => {
      const React = (await import("react")).default;
      const { renderToString } = await import("react-dom/server");
      const { ProgressiveClaimCard } = await import("../src/components/join/ProgressiveClaimCard");
      const { MISSING_PATIENT_API_URL_ERROR_MESSAGE } = await import("../src/utils/domain");

      const html = renderToString(
        React.createElement(ProgressiveClaimCard, {
          state: "error",
          errorMessage: MISSING_PATIENT_API_URL_ERROR_MESSAGE,
        })
      );

      expect(html).toContain('data-testid="claim-card-error"');
      expect(html).toContain('data-testid="claim-card-config-action"');
      expect(html).toContain("Required Action: Configuration Error");
      expect(html).toContain("NEXT_PUBLIC_PATIENT_API_URL");
    });

    test("T4.5: JoinClient & ProgressiveClaimCard resolve getPatientApiUrl before fetch (zero network requests when unset)", () => {
      const claimCardSrc = fs.readFileSync(
        path.join(SRC_DIR, "components", "join", "ProgressiveClaimCard.tsx"),
        "utf-8"
      );
      const joinClientSrc = fs.readFileSync(
        path.join(SRC_DIR, "components", "join", "JoinClient.tsx"),
        "utf-8"
      );

      // ProgressiveClaimCard resolves patientApiUrl before calling fetch
      expect(claimCardSrc.indexOf("patientApiUrl = getPatientApiUrl()")).toBeGreaterThan(-1);
      expect(claimCardSrc.indexOf("patientApiUrl = getPatientApiUrl()")).toBeLessThan(
        claimCardSrc.indexOf("fetch(`${patientApiUrl}/patients/claim-intake`")
      );

      // JoinClient resolves patientApiUrl before calling fetch and renders explicit alert banner
      expect(joinClientSrc.indexOf("patientApiUrl = getPatientApiUrl()")).toBeGreaterThan(-1);
      expect(joinClientSrc.indexOf("patientApiUrl = getPatientApiUrl()")).toBeLessThan(
        joinClientSrc.indexOf("fetch(`${patientApiUrl}/patients/me`")
      );
      expect(joinClientSrc).toContain('data-testid="patient-api-config-error"');
      expect(joinClientSrc).toContain("Required Action: Patient API Not Configured");
    });

    test("T4.6: Services (joinService, queueDisplayService, verifyGuestTeleconsult) fire ZERO fetch requests and return explicit error when Portal API env is unset", async () => {
      let fetchCalls = 0;
      globalThis.fetch = (async () => {
        fetchCalls++;
        return new Response("{}", { status: 200 });
      }) as unknown as typeof globalThis.fetch;

      const { joinService } = await import("../src/services/join.service");
      const { queueDisplayService } = await import("../src/services/queueDisplay.service");
      const { verifyGuestTeleconsult } = await import("../src/services/guestTeleconsult.service");

      const joinRes = await joinService.validateJoinCode("METRO123");
      expect(joinRes.success).toBe(false);
      expect(joinRes.errorCode).toBe("CONFIGURATION_ERROR");
      expect(joinRes.message).toContain("NEXT_PUBLIC_PORTAL_API_URL");

      const queueRes = await queueDisplayService.getDisplayData({
        tenantSlug: "acme",
        facilitySlug: "main",
      });
      expect(queueRes.success).toBe(false);
      expect(queueRes.message).toContain("NEXT_PUBLIC_PORTAL_API_URL");

      const teleconsultRes = await verifyGuestTeleconsult({
        inviteToken: "INV-123",
        dateOfBirth: "1990-01-01",
        otp: "123456",
      });
      expect(teleconsultRes.status).toBe(500);
      expect(teleconsultRes.body.errorCode).toBe("CONFIGURATION_ERROR");
      expect(teleconsultRes.body.message).toContain("NEXT_PUBLIC_PORTAL_API_URL");

      expect(fetchCalls).toBe(0);
    });
  });
});
