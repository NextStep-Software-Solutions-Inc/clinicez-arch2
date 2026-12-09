import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

let clerkSignedIn = true;
let clerkUserState: any = {
  id: "user_123",
  firstName: "Maria",
  lastName: "Santos",
  fullName: "Maria Santos",
  imageUrl: "",
  primaryEmailAddress: { emailAddress: "maria@example.ph" },
  primaryPhoneNumber: { phoneNumber: "09171234567" },
};
let signOutBehavior: ((cb?: any) => Promise<void>) | null = null;
const signOutCalls: unknown[][] = [];

mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    refresh: () => {},
  }),
  useSearchParams: () => new URLSearchParams("plan=growth&billing=monthly"),
  usePathname: () => "/tenants/register",
}));

mock.module("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    isSignedIn: clerkSignedIn,
    user: clerkSignedIn ? clerkUserState : null,
  }),
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: clerkSignedIn,
    userId: clerkSignedIn ? clerkUserState?.id ?? null : null,
    getToken: async () => (clerkSignedIn ? "mock-clerk-jwt" : null),
  }),
  useClerk: () => ({
    signOut: async (...args: unknown[]) => {
      signOutCalls.push(args);
      if (signOutBehavior) {
        await signOutBehavior(args[0]);
        return;
      }
      clerkSignedIn = false;
      if (typeof args[0] === "function") {
        await (args[0] as () => Promise<void> | void)();
      }
    },
  }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

mock.module("../src/components/ui/select", () => ({
  SelectField: ({ ariaLabel, value, options = [], disabled }: any) => (
    <div data-mock-select={ariaLabel} data-value={value} data-disabled={disabled ? "true" : undefined}>
      {options.map((o: any) => o.label).join(",")}
    </div>
  ),
}));

function makeNode(tag: string, nodeType = 1): any {
  const children: any[] = [];
  const listeners = new Map<string, Set<Function>>();
  const attrs: Record<string, any> = {};
  const node: any = {
    nodeType,
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    style: {},
    dataset: {},
    childNodes: children,
    children,
    parentNode: null,
    ownerDocument: null as any,
    textContent: "",
    innerHTML: "",
    appendChild(child: any) {
      child.parentNode = node;
      children.push(child);
      return child;
    },
    insertBefore(child: any, ref: any) {
      child.parentNode = node;
      const idx = children.indexOf(ref);
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child: any) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    setAttribute(k: string, v: any) {
      attrs[k] = String(v);
    },
    getAttribute(k: string) {
      return attrs[k] ?? null;
    },
    removeAttribute(k: string) {
      delete attrs[k];
    },
    addEventListener(type: string, fn: Function) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: Function) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent() {
      return true;
    },
    focus() {},
    blur() {},
    contains(other: any) {
      if (other === node) return true;
      return children.some((c) => c.contains?.(other));
    },
  };
  Object.defineProperty(node, "firstChild", { get: () => children[0] ?? null });
  Object.defineProperty(node, "lastChild", { get: () => children[children.length - 1] ?? null });
  if (tag.toUpperCase() === "SELECT") {
    Object.defineProperty(node, "options", { get: () => children });
    Object.defineProperty(node, "length", { get: () => children.length });
  }
  Object.defineProperty(node, "nextSibling", {
    get: () => {
      if (!node.parentNode) return null;
      const sibs = node.parentNode.childNodes;
      const idx = sibs.indexOf(node);
      return idx >= 0 ? (sibs[idx + 1] ?? null) : null;
    },
  });
  return node;
}

const fakeDoc: any = makeNode("#document", 9);
fakeDoc.createElement = (tag: string) => {
  const n = makeNode(tag, 1);
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.createElementNS = (_ns: string, tag: string) => {
  const n = makeNode(tag, 1);
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.createTextNode = (txt: string) => {
  const n = makeNode("#text", 3);
  n.nodeValue = txt;
  n.textContent = txt;
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.createComment = (txt: string) => {
  const n = makeNode("#comment", 8);
  n.nodeValue = txt;
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.body = makeNode("body", 1);
fakeDoc.body.ownerDocument = fakeDoc;
fakeDoc.documentElement = makeNode("html", 1);
fakeDoc.documentElement.ownerDocument = fakeDoc;
fakeDoc.head = makeNode("head", 1);
fakeDoc.head.ownerDocument = fakeDoc;
fakeDoc.activeElement = fakeDoc.body;

const fakeWindow: any = {
  document: fakeDoc,
  location: {
    href: "https://portal.clinicez.ph/join/nexstep/main?code=JOIN404",
    host: "portal.clinicez.ph",
    pathname: "/join/nexstep/main",
    search: "?code=JOIN404",
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  navigator: { userAgent: "Mozilla/5.0" },
  Node: function () {},
  Element: function () {},
  HTMLElement: function () {},
  HTMLIFrameElement: function () {},
  HTMLFormElement: function () {},
  HTMLSelectElement: function () {},
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  requestAnimationFrame: (cb: any) => setTimeout(cb, 0),
  cancelAnimationFrame: (id: any) => clearTimeout(id),
};
fakeDoc.defaultView = fakeWindow;

(globalThis as any).window = fakeWindow;
(globalThis as any).document = fakeDoc;
(globalThis as any).HTMLElement = fakeWindow.HTMLElement;
(globalThis as any).Element = fakeWindow.Element;
(globalThis as any).Node = fakeWindow.Node;
(globalThis as any).HTMLFormElement = fakeWindow.HTMLFormElement;
(globalThis as any).HTMLSelectElement = fakeWindow.HTMLSelectElement;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).navigator = fakeWindow.navigator;

const { default: JoinClient } = await import("../src/components/join/JoinClient");
const { TenantRegistrationClient } = await import(
  "../src/app/tenants/register/_components/TenantRegistrationClient"
);
const { tenantService } = await import("../src/services/tenant.service");

function findByTestId(node: any, testId: string): any {
  if (!node) return null;
  if (node.getAttribute?.("data-testid") === testId) return node;
  for (const child of node.childNodes ?? []) {
    const found = findByTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function collectText(node: any): string {
  if (!node) return "";
  if (node.nodeType === 3) return node.textContent || node.nodeValue || "";
  const childText = (node.childNodes ?? []).map(collectText).join("");
  return childText || node.textContent || "";
}

function collectInputValues(node: any): string[] {
  const vals: string[] = [];
  if (!node) return vals;
  const reactKey = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
  if (reactKey && node.tagName === "INPUT" && typeof node[reactKey]?.value === "string") {
    vals.push(node[reactKey].value);
  }
  for (const child of node.childNodes ?? []) {
    vals.push(...collectInputValues(child));
  }
  return vals;
}

function clickNode(node: any) {
  const reactKey = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
  const props = reactKey ? node[reactKey] : null;
  if (!props?.onClick) return false;
  props.onClick({ preventDefault: () => {}, stopPropagation: () => {} });
  return true;
}

describe("Issue #404 — Portal Web JoinClient & TenantRegistrationClient UX fixes", () => {
  const originalFetch = globalThis.fetch;
  const originalEnvPatient = process.env.NEXT_PUBLIC_PATIENT_API_URL;
  const originalEnvPortal = process.env.NEXT_PUBLIC_PORTAL_API_URL;
  const originalCreateTenant = tenantService.createTenant;
  const originalGetTenantByOwner = tenantService.getTenantByOwner;

  let container: any;
  let root: any;

  beforeEach(() => {
    clerkSignedIn = true;
    clerkUserState = {
      id: "user_123",
      firstName: "Maria",
      lastName: "Santos",
      fullName: "Maria Santos",
      imageUrl: "",
      primaryEmailAddress: { emailAddress: "maria@example.ph" },
      primaryPhoneNumber: { phoneNumber: "09171234567" },
    };
    signOutBehavior = null;
    signOutCalls.length = 0;

    process.env.NEXT_PUBLIC_PATIENT_API_URL = "https://patient-api.test";
    process.env.NEXT_PUBLIC_PORTAL_API_URL = "https://portal-api.test";

    container = fakeDoc.createElement("div");
    fakeDoc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    tenantService.createTenant = originalCreateTenant;
    tenantService.getTenantByOwner = originalGetTenantByOwner;
    if (originalEnvPatient === undefined) delete process.env.NEXT_PUBLIC_PATIENT_API_URL;
    else process.env.NEXT_PUBLIC_PATIENT_API_URL = originalEnvPatient;
    if (originalEnvPortal === undefined) delete process.env.NEXT_PUBLIC_PORTAL_API_URL;
    else process.env.NEXT_PUBLIC_PORTAL_API_URL = originalEnvPortal;

    await act(async () => {
      root.unmount();
    });
    fakeDoc.body.childNodes.length = 0;
  });

  test("JoinClient renders bullet separator (•) rather than literal &bull; in facility subtitle", () => {
    const html = renderToString(
      <JoinClient
        tenantSlug="nexstep"
        facilitySlug="main"
        tenantName="Nexstep Software Corp"
        facilityName="Main Clinic"
        facilityAddress="6 Mayor J R Borja Extension"
        initialJoinCode="JOIN404"
      />,
    );

    expect(html).toContain("Nexstep Software Corp");
    expect(html).toContain("• 6 Mayor J R Borja Extension");
    expect(html).not.toContain("&amp;bull;");
    expect(html).not.toContain("Nexstep Software Corp &bull;");
  });

  test("JoinClient renders Sign Out button when signed in, invokes signOut in-place without redirecting to '/', preserves joinCode, and resets autofill & memberships", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url.includes("/patients/me")) {
        return new Response(
          JSON.stringify({
            data: {
              firstName: "Maria",
              lastName: "Santos",
              dateOfBirth: "1992-04-10",
              contactNumber: "09171234567",
              email: "maria@example.ph",
              philHealthPin: "123456789018",
              clinicMemberships: [
                {
                  clinicId: "fac-1",
                  clinicSlug: "main",
                  clinicName: "Main Clinic",
                  status: "Active",
                  isSelf: true,
                  patientId: "pat-1",
                  patientFirstName: "Maria",
                  patientLastName: "Santos",
                  patientDateOfBirth: "1992-04-10",
                  clinicEzId: "CEZ-9901",
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    }) as any;

    const renderJoin = () => (
      <JoinClient
        tenantSlug="nexstep"
        facilitySlug="main"
        tenantName="Nexstep Software Corp"
        facilityName="Main Clinic"
        facilityId="fac-1"
        initialJoinCode="JOIN404"
      />
    );

    await act(async () => {
      root.render(renderJoin());
    });

    // Wait one microtask flush for /patients/me hydration
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(findByTestId(container, "autofill-banner-authenticated")).toBeTruthy();
    expect(findByTestId(container, "existing-membership-guard")).toBeTruthy();
    const signOutBtn = findByTestId(container, "join-sign-out-btn");
    expect(signOutBtn).toBeTruthy();
    expect(collectText(signOutBtn)).toContain("Sign Out");
    expect(collectInputValues(container)).toContain("Maria");
    expect(collectInputValues(container)).toContain("12-345678901-8");

    await act(async () => {
      clickNode(signOutBtn);
    });

    // Clerk signOut must be called with a callback function (NOT { redirectUrl: "/" }) so user stays on intake route
    expect(signOutCalls).toHaveLength(1);
    expect(typeof signOutCalls[0][0]).toBe("function");

    // Re-render reflecting Clerk signed-out state
    await act(async () => {
      root.render(renderJoin());
    });

    expect(findByTestId(container, "autofill-banner-unauthenticated")).toBeTruthy();
    expect(findByTestId(container, "autofill-banner-authenticated")).toBeNull();
    expect(findByTestId(container, "existing-membership-guard")).toBeNull();
    expect(collectText(container)).toContain("CODE: JOIN404");

    const postSignOutValues = collectInputValues(container);
    expect(postSignOutValues).not.toContain("Maria");
    expect(postSignOutValues).not.toContain("Santos");
    expect(postSignOutValues).not.toContain("maria@example.ph");
    expect(postSignOutValues).not.toContain("12-345678901-8");
  });

  test("TenantRegistrationClient renders Sign Out button when signed in and switches to unauthenticated flow in-place", async () => {
    await act(async () => {
      root.render(<TenantRegistrationClient />);
    });

    const signOutBtn = findByTestId(container, "tenant-register-sign-out-btn");
    expect(signOutBtn).toBeTruthy();
    expect(collectText(signOutBtn)).toContain("Sign Out");

    await act(async () => {
      clickNode(signOutBtn);
    });

    expect(signOutCalls).toHaveLength(1);
    expect(typeof signOutCalls[0][0]).toBe("function");

    await act(async () => {
      root.render(<TenantRegistrationClient />);
    });

    expect(findByTestId(container, "tenant-register-sign-out-btn")).toBeNull();
    expect(collectText(container)).toContain("Create Your Account");
    expect(collectInputValues(container)).not.toContain("Maria");
    expect(collectInputValues(container)).not.toContain("maria@example.ph");
  });

  test("TenantRegistrationClient existingWorkspace state exposes Switch Account / Sign Out button and resets cleanly", async () => {
    tenantService.createTenant = async () => {
      const err: any = new Error("Owner already has workspace");
      err.response = { data: { errors: [{ code: "owner_already_has_workspace" }] } };
      throw err;
    };
    tenantService.getTenantByOwner = async () =>
      ({ tenantSlug: "existing-clinic", name: "Existing Clinic" }) as any;

    await act(async () => {
      root.render(<TenantRegistrationClient />);
    });

    // Populate workplace name & slug via input onChange handlers
    const inputs: any[] = [];
    const walk = (n: any) => {
      if (!n) return;
      if (n.tagName === "INPUT") inputs.push(n);
      for (const c of n.childNodes ?? []) walk(c);
    };
    walk(container);
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    await act(async () => {
      const rk0 = Object.keys(inputs[0]).find((k) => k.startsWith("__reactProps$"))!;
      inputs[0][rk0].onChange({ target: { value: "New Clinic" } });
    });

    const form = (() => {
      let found: any = null;
      const findForm = (n: any) => {
        if (!n || found) return;
        if (n.tagName === "FORM") found = n;
        for (const c of n.childNodes ?? []) findForm(c);
      };
      findForm(container);
      return found;
    })();
    expect(form).toBeTruthy();

    await act(async () => {
      const rkForm = Object.keys(form).find((k) => k.startsWith("__reactProps$"))!;
      await form[rkForm].onSubmit({ preventDefault: () => {} });
    });

    const existingSignOutBtn = findByTestId(container, "tenant-register-existing-sign-out-btn");
    expect(existingSignOutBtn).toBeTruthy();
    expect(collectText(container)).toContain("You already own a workspace");

    await act(async () => {
      clickNode(existingSignOutBtn);
    });

    expect(signOutCalls).toHaveLength(1);
    expect(typeof signOutCalls[0][0]).toBe("function");

    await act(async () => {
      root.render(<TenantRegistrationClient />);
    });

    expect(findByTestId(container, "tenant-register-existing-sign-out-btn")).toBeNull();
    expect(collectText(container)).toContain("Create Your Account");
  });
});
