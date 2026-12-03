import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded, employeeByName, productByName } from "./helpers";
import { listRegisters, openRegisterShift, shiftSummary, upsertRegister } from "@/server/services/registers";
import { quickSale, tillSnapshot, type TillEmployee } from "@/server/services/till";
import { retryReceiptsAndPrint } from "@/server/services/billing";
import { saveWrappSettings } from "@/server/services/fiscal";
import { resetWrappSession } from "@/server/fiscal/wrapp";
import { ReceiptBuildError, allocateDiscount, buildWrappReceipt } from "@/server/fiscal/wrapp-receipt";

const base = { billingBookId: "bb111", externalId: "ext-1", classificationCategory: "category1_2" as const };

describe("απόδειξη 11.1 για τη Wrapp (υπολογισμός)", () => {
  it("καθαρή αξία και ΦΠΑ ανά γραμμή, σύνολα εγγράφου, μετρητά = 0", () => {
    const b = buildWrappReceipt({
      ...base,
      lines: [
        { name: "Freddo Espresso", qty: 2, grossCents: 700, vatRatePct: 13 },
        { name: "Μπύρα", qty: 1, grossCents: 450, vatRatePct: 24 },
      ],
      discountCents: 0,
      payments: [{ method: "cash", amountCents: 1150 }],
    });
    expect(b).toMatchObject({ invoice_type_code: "11.1", billing_book_id: "bb111", payment_method_type: 0, external_id: "ext-1", total_amount: 11.5, payable_total_amount: 11.5 });
    expect(b.invoice_lines[0]).toMatchObject({ quantity: 2, unit_price: 3.1, net_total_price: 6.19, vat_rate: 13, vat_total: 0.81, subtotal: 7, classification_category: "category1_2", classification_type: "E3_561_003" });
    expect(b.invoice_lines[1]).toMatchObject({ net_total_price: 3.63, vat_rate: 24, vat_total: 0.87, subtotal: 4.5 });
    expect(Math.round((b.net_total_amount + b.vat_total_amount) * 100)).toBe(1150);
    expect(b.net_total_amount).toBe(9.82);
    expect(b.vat_total_amount).toBe(1.68);
    expect(b).not.toHaveProperty("branch");
  });

  it("η έκπτωση μοιράζεται αναλογικά και το σύνολο είναι ακριβώς ό,τι πληρώθηκε", () => {
    const b = buildWrappReceipt({
      ...base,
      branchId: "br1",
      lines: [
        { name: "Burger", qty: 1, grossCents: 950, vatRatePct: 13 },
        { name: "Μπύρα", qty: 2, grossCents: 900, vatRatePct: 24 },
      ],
      discountCents: 185,
      payments: [{ method: "card", amountCents: 1665 }],
    });
    expect(b.branch).toBe("br1");
    expect(b.payment_method_type).toBe(3);
    expect(b.invoice_lines.map((l) => l.subtotal)).toEqual([8.55, 8.1]);
    expect(Math.round(b.total_amount * 100)).toBe(1665);
    for (const l of b.invoice_lines) expect(Math.round((l.net_total_price + l.vat_total) * 100)).toBe(Math.round(l.subtotal * 100));
  });

  it("IRIS = 7· μοιρασμένη πληρωμή, άγνωστος τρόπος, άκυρος ΦΠΑ και λάθος ποσό απορρίπτονται πριν σταλεί οτιδήποτε", () => {
    const one = [{ name: "Καφές", qty: 1, grossCents: 300, vatRatePct: 13 }];
    expect(buildWrappReceipt({ ...base, lines: one, discountCents: 0, payments: [{ method: "iris", amountCents: 300 }] }).payment_method_type).toBe(7);
    const bad = (payments: { method: string; amountCents: number }[], lines = one) => () => buildWrappReceipt({ ...base, lines, discountCents: 0, payments });
    expect(
      bad([
        { method: "cash", amountCents: 100 },
        { method: "card", amountCents: 200 },
      ]),
    ).toThrow(/Μοιρασμένη/);
    expect(bad([{ method: "other", amountCents: 300 }])).toThrow(ReceiptBuildError);
    expect(bad([{ method: "cash", amountCents: 250 }])).toThrow(/δεν ισούνται/);
    expect(bad([{ method: "cash", amountCents: 300 }], [{ name: "Χ", qty: 1, grossCents: 300, vatRatePct: 21 }])).toThrow(/ΦΠΑ 21%/);
    expect(() => buildWrappReceipt({ ...base, lines: one, discountCents: 300, payments: [] })).toThrow(ReceiptBuildError);
  });

  it("allocateDiscount: άθροισμα ακριβές, καμία γραμμή κάτω από το μηδέν", () => {
    for (const [gross, d] of [
      [[100, 200, 300], 1],
      [[999, 1, 1], 1000],
      [[0, 500, 0], 120],
      [[333, 333, 334], 1000],
      [[50, 50], 75],
    ] as [number[], number][]) {
      const s = allocateDiscount(gross, d);
      expect(s.reduce((n, x) => n + x, 0)).toBe(Math.min(d, gross.reduce((n, g) => n + g, 0)));
      s.forEach((x, i) => expect(x).toBeLessThanOrEqual(gross[i]));
      s.forEach((x) => expect(x).toBeGreaterThanOrEqual(0));
    }
  });
});

/* ------------------------- Ροή ταμείου με ψεύτικη Wrapp ------------------------- */

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
type Call = { method: string; path: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
/** Ο «server» της Wrapp: κρατά τις αποδείξεις ανά external_id όπως ο αληθινός (αρνείται διπλό). */
const invoices = new Map<string, Record<string, unknown>>();
let mode: "ok" | "network" | "lost-response" | "reject" = "ok";
let num = 0;

function installWrapp() {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method: init.method ?? "GET", path, body });
    if (path === "/login") return json({ data: { attributes: { jwt: "jwt-A" } } });
    if (path === "/invoices" && init.method === "POST") {
      if (mode === "network") throw new TypeError("fetch failed");
      if (mode === "reject") return json({ status: "myDATA Errors", errors: [{ code: "313", message: "Classification forbidden" }] }, 422);
      const ext = String(body!.external_id).toLowerCase();
      if (invoices.has(ext)) return json({ status: "Invoice Errors", errors: [{ title: "external_id is already used by another invoice", code: "external_id_taken" }] }, 422);
      const inv = { id: `w-${++num}`, my_data_mark: `4000${num}`, my_data_uid: `UID${num}`, my_data_qr_url: `https://wrapp.ai/customer_portal/w-${num}`, series: "ΑΛΠ", num, authentication_code: `AUTH${num}`, transmission_failure: null, external_id: body!.external_id, wrapp_invoice_url: `https://wrapp.ai/el/customer_portal/w-${num}` };
      invoices.set(ext, inv);
      if (mode === "lost-response") throw new TypeError("connection reset");
      return json(inv, 201);
    }
    const m = path.match(/^\/invoices\/(.+)$/);
    if (m && (init.method ?? "GET") === "GET") {
      const key = decodeURIComponent(m[1]).toLowerCase();
      const found = invoices.get(key) ?? [...invoices.values()].find((i) => String(i.id).toLowerCase() === key);
      return found ? json(found) : json({ errors: [{ title: "Record not found" }] }, 404);
    }
    return json({ errors: [{ title: "Not found" }] }, 404);
  }) as typeof fetch;
}

let cashier: TillEmployee;
let shift1: number;
let registerId: number;
let cola: { id: number; priceCents: number };
let burger: { id: number; priceCents: number };
let refSeq = 0;
const ref = () => `wrapp-sale-${++refSeq}-${Math.random().toString(36).slice(2, 10)}`;

async function sale(tender: { cashCents: number; cardCents: number; irisCents?: number }, lines = [{ productId: cola.id, qty: 1 }]) {
  return quickSale({ cashSessionId: shift1, clientRef: ref(), lines, tender }, cashier);
}
async function receiptOf(sessionId: number) {
  const db = await getDb();
  return db.query.fiscalDocuments.findFirst({
    where: and(eq(schema.fiscalDocuments.sessionId, sessionId), eq(schema.fiscalDocuments.kind, "receipt_11_1")),
  });
}
const posts = () => calls.filter((c) => c.path === "/invoices" && c.method === "POST");

beforeAll(async () => {
  vi.stubEnv("WRAPP_API_KEY", "test-key");
  vi.stubEnv("WRAPP_EMAIL", "demo@example.com");
  vi.stubEnv("WRAPP_ENV", "staging");
  installWrapp();
  const db = await seeded();
  const c = await employeeByName("Νίκος");
  cashier = { id: c.id, name: c.name, role: c.role };
  const [r1] = await listRegisters();
  registerId = r1.id;
  // Ο εκτυπωτής αποδείξεων του Ταμείου 1.
  const receiptStation = await db.query.printStations.findFirst({ where: eq(schema.printStations.kind, "receipt") });
  await upsertRegister({ id: r1.id, name: r1.name, receiptStationId: receiptStation!.id }, c.id);
  shift1 = (await openRegisterShift(r1.id, 5000, cashier.id)).id;
  cola = await productByName("Coca-Cola 330ml");
  burger = await productByName("Classic Burger");
  await saveWrappSettings({ enabled: true, receiptBookId: "bb111", creditBookId: "bb114", classificationCategory: "category1_2" });
});

afterAll(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
});

beforeEach(() => {
  calls = [];
  mode = "ok";
});

describe("αποδείξεις Wrapp από το ταμείο", () => {
  it("κάθε πώληση: απόδειξη 11.1 με ΜΑΡΚ/QR, σωστά ποσά, και εκτύπωση στον εκτυπωτή του ταμείου", async () => {
    const res = await sale({ cashCents: 1100, cardCents: 0 }, [
      { productId: cola.id, qty: 1 },
      { productId: burger.id, qty: 1 },
    ]);
    const r = await receiptOf(res.sessionId);
    expect(r).toMatchObject({ status: "issued", provider: "wrapp", series: "ΑΛΠ", mark: expect.stringMatching(/^4000/), registerId, attempts: 1 });
    expect(r!.qrUrl).toMatch(/customer_portal/);
    const body = posts()[0].body!;
    expect(body).toMatchObject({ invoice_type_code: "11.1", billing_book_id: "bb111", payment_method_type: 0, total_amount: 11 });
    expect(body.external_id).toBe(r!.externalId);
    expect((body.invoice_lines as unknown[]).length).toBe(2);
    const db = await getDb();
    const job = await db.query.printJobs.findFirst({ where: eq(schema.printJobs.kind, "receipt"), orderBy: (j, { desc }) => [desc(j.id)] });
    expect(JSON.stringify(job!.payload)).toContain(r!.mark!);
  });

  it("το JWT κρατιέται στη βάση: μετά από «κρύα εκκίνηση» δεν γίνεται νέα σύνδεση", async () => {
    resetWrappSession();
    await sale({ cashCents: cola.priceCents, cardCents: 0 });
    expect(calls.some((c) => c.path === "/login")).toBe(false);
  });

  it("IRIS: τύπος πληρωμής 7 και χωριστό σύνολο στη βάρδια", async () => {
    await sale({ cashCents: 0, cardCents: 0, irisCents: cola.priceCents });
    expect(posts()[0].body!.payment_method_type).toBe(7);
    const s = await shiftSummary(shift1);
    expect(s.byMethod.iris).toEqual({ totalCents: cola.priceCents, count: 1 });
  });

  it("με ενεργή Wrapp η μοιρασμένη πληρωμή απορρίπτεται ΠΡΙΝ γραφτεί η πώληση", async () => {
    await expect(sale({ cashCents: 100, cardCents: cola.priceCents - 100 })).rejects.toThrow(/ένας τρόπος πληρωμής/);
    expect(posts()).toHaveLength(0);
  });

  it("χάθηκε η απάντηση (η Wrapp την εξέδωσε): η επανάληψη τη βρίσκει με το ίδιο external_id, ΧΩΡΙΣ δεύτερη απόδειξη", async () => {
    mode = "lost-response";
    const res = await sale({ cashCents: cola.priceCents, cardCents: 0 });
    const failed = await receiptOf(res.sessionId);
    expect(failed!.status).toBe("failed");
    const snap = await tillSnapshot(registerId);
    expect(snap.fiscal).toMatchObject({ on: true, count: 1 });
    mode = "ok";
    calls = [];
    const r = await retryReceiptsAndPrint(10, 0);
    expect(r).toEqual({ tried: 1, issued: 1 });
    expect(posts()).toHaveLength(0); // βρέθηκε με GET, δεν ξαναστάλθηκε
    const fixed = await receiptOf(res.sessionId);
    expect(fixed).toMatchObject({ status: "issued", externalId: failed!.externalId });
    expect((await tillSnapshot(registerId)).fiscal.count).toBe(0);
  });

  it("χωρίς δίκτυο: ξαναστέλνεται με το ΙΔΙΟ external_id όταν επανέλθει", async () => {
    mode = "network";
    const res = await sale({ cashCents: cola.priceCents, cardCents: 0 });
    const failed = await receiptOf(res.sessionId);
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed!.error).toMatch(/σύνδεση/);
    mode = "ok";
    calls = [];
    await retryReceiptsAndPrint(10, 0);
    expect(posts()).toHaveLength(1);
    expect(posts()[0].body!.external_id).toBe(failed!.externalId);
    expect((await receiptOf(res.sessionId))!.status).toBe("issued");
  });

  it("απόρριψη από myDATA: φαίνεται το σφάλμα· μετά τη διόρθωση ξαναστέλνεται με ΝΕΟ external_id", async () => {
    mode = "reject";
    const res = await sale({ cashCents: cola.priceCents, cardCents: 0 });
    const failed = await receiptOf(res.sessionId);
    expect(failed!.status).toBe("failed");
    expect(failed!.error).toMatch(/myDATA.*313/);
    mode = "ok";
    calls = [];
    await retryReceiptsAndPrint(10, 0);
    const fixed = await receiptOf(res.sessionId);
    expect(fixed!.status).toBe("issued");
    expect(fixed!.externalId).not.toBe(failed!.externalId);
    expect(posts()).toHaveLength(1);
  });

  it("η ίδια πώληση δεν παίρνει ποτέ δεύτερη απόδειξη", async () => {
    const res = await sale({ cashCents: cola.priceCents, cardCents: 0 });
    const { issueReceiptForSession } = await import("@/server/services/billing");
    calls = [];
    await issueReceiptForSession(res.sessionId, cashier.id);
    expect(posts()).toHaveLength(0);
    const db = await getDb();
    const rows = await db.query.fiscalDocuments.findMany({ where: and(eq(schema.fiscalDocuments.sessionId, res.sessionId), eq(schema.fiscalDocuments.kind, "receipt_11_1")) });
    expect(rows).toHaveLength(1);
  });

  it("με απενεργοποιημένη έκδοση δεν καλείται η Wrapp και η μοιρασμένη πληρωμή επιτρέπεται", async () => {
    await saveWrappSettings({ enabled: false });
    try {
      await sale({ cashCents: 100, cardCents: cola.priceCents - 100 });
      expect(posts()).toHaveLength(0);
    } finally {
      await saveWrappSettings({ enabled: true });
    }
  });
});
