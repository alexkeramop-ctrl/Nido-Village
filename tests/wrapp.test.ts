import { afterEach, describe, expect, it } from "vitest";
import { resetWrappSession, wrappConfig, wrappConnectionCheck, wrappSetupStatus } from "@/server/fiscal/wrapp";

const ENV = { WRAPP_API_KEY: "test-key-123", WRAPP_EMAIL: "demo@example.com", WRAPP_ENV: "staging" };
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockWrapp(routes: Record<string, (init: RequestInit) => Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const path = new URL(url).pathname.replace("/api/v1", "");
    const h = routes[path];
    return h ? h(init) : json({ errors: [{ title: "Not found" }] }, 404);
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  resetWrappSession();
});

describe("Wrapp: ρυθμίσεις", () => {
  it("χωρίς ρητό production μένει στο δοκιμαστικό· χωρίς κλειδί ή χρήστη δεν είναι ρυθμισμένο", () => {
    expect(wrappConfig(ENV)).toMatchObject({ env: "staging", baseUrl: "https://staging.wrapp.ai/api/v1" });
    expect(wrappConfig({ ...ENV, WRAPP_ENV: "" })?.env).toBe("staging");
    expect(wrappConfig({ ...ENV, WRAPP_ENV: "Production" })?.baseUrl).toBe("https://wrapp.ai/api/v1");
    // Όπως το δείχνει η Wrapp («Περιβάλλον: staging.wrapp.ai») = δοκιμαστικό· πραγματικό μόνο ρητά.
    expect(wrappConfig({ ...ENV, WRAPP_ENV: "staging.wrapp.ai" })?.env).toBe("staging");
    expect(wrappConfig({ ...ENV, WRAPP_ENV: "https://staging.wrapp.ai/api/v1" })?.env).toBe("staging");
    expect(wrappConfig({ ...ENV, WRAPP_ENV: "wrapp.ai" })?.env).toBe("production");
    expect(wrappConfig({ ...ENV, WRAPP_ENV: "κάτι άλλο" })?.env).toBe("staging");
    expect(wrappConfig({ WRAPP_API_KEY: "x" })).toBeNull();
    expect(wrappConfig({ WRAPP_EMAIL: "a@b.c" })).toBeNull();
    expect(wrappSetupStatus({ WRAPP_API_KEY: "x" })).toEqual({ configured: false, hasKey: true, hasUser: false, env: "staging" });
  });
});

describe("Wrapp: έλεγχος σύνδεσης", () => {
  const ok = {
    "/login": () => json({ data: { type: "jwt", attributes: { jwt: "jwt-1" } } }),
    "/tenant_details": () => json({ email: "demo@example.com", plan_name: "Free", issue_invoice_status: false, billing: { status: "none" } }),
    "/branches": () => json([{ id: "b1", name: "Κεντρικό", code: "0" }]),
    "/billing_books": () => json([{ id: "bb1", name: "Αποδείξεις", series: "ΑΛΠ", invoice_type_code: "11.1", number: 4 }]),
    "/pos_devices": () => json([]),
  };

  it("συνδέεται με κλειδί+email και διαβάζει λογαριασμό, βιβλία και POS, χωρίς να εκδίδει τίποτα", async () => {
    const calls = mockWrapp(ok);
    const r = await wrappConnectionCheck(ENV);
    expect(r.env).toBe("staging");
    expect(r.billingBooks).toEqual([{ id: "bb1", name: "Αποδείξεις", series: "ΑΛΠ", invoiceTypeCode: "11.1", nextNumber: 5 }]);
    expect(r.tenant).toMatchObject({ planName: "Free", readyToIssue: false });
    expect(r.missing.join(" ")).toMatch(/έτοιμος για έκδοση/);
    expect(r.missing.join(" ")).toMatch(/11\.4/);
    expect(r.missing.join(" ")).toMatch(/POS/);
    expect(r.missing.join(" ")).not.toMatch(/11\.1/);

    const login = calls.find((c) => c.url.endsWith("/login"))!;
    expect(login.url).toBe("https://staging.wrapp.ai/api/v1/login");
    expect(JSON.parse(String(login.init.body))).toEqual({ api_key: "test-key-123", email: "demo@example.com" });
    for (const c of calls.filter((c) => !c.url.endsWith("/login"))) {
      expect((c.init.headers as Record<string, string>).Authorization).toBe("Bearer jwt-1");
      expect(c.init.method).toBe("GET");
    }
    // Καμία κλήση έκδοσης.
    expect(calls.some((c) => c.url.includes("/invoices"))).toBe(false);
  });

  it("ξανασυνδέεται μία φορά αν λήξει το κλειδί συνεδρίας", async () => {
    let n = 0;
    const calls = mockWrapp({
      ...ok,
      "/login": () => json({ data: { attributes: { jwt: `jwt-${++n}` } } }),
      "/tenant_details": (init) => ((init.headers as Record<string, string>).Authorization === "Bearer jwt-1" ? json({}, 401) : ok["/tenant_details"]()),
    });
    await wrappConnectionCheck(ENV);
    expect(calls.filter((c) => c.url.endsWith("/login"))).toHaveLength(2);
  });

  it("καθαρά μηνύματα για λάθος κλειδί, μπλοκάρισμα, λήξη συνδρομής, και ποτέ το κλειδί στο μήνυμα", async () => {
    mockWrapp({ "/login": () => json({ errors: [{ title: "Not valid user" }] }, 403) });
    const e1 = await wrappConnectionCheck(ENV).catch((e: Error) => e);
    expect((e1 as Error).message).toMatch(/δεν δέχτηκε το κλειδί/);
    expect((e1 as Error).message).not.toContain("test-key-123");

    resetWrappSession();
    mockWrapp({ "/login": () => json({ errors: [{ status: "429", code: "too_many_failed_logins", title: "Too many" }] }, 429) });
    await expect(wrappConnectionCheck(ENV)).rejects.toThrow(/15 λεπτά/);

    resetWrappSession();
    mockWrapp({ "/login": () => json({ errors: [{ status: "403", code: "subscription_inactive", title: "ended", pay_url: "https://x" }] }, 403) });
    await expect(wrappConnectionCheck(ENV)).rejects.toThrow(/συνδρομή/);

    await expect(wrappConnectionCheck({})).rejects.toThrow(/Δεν έχουν οριστεί/);
  });
});
