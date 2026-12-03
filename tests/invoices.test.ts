import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded, employeeByName, productByName } from "./helpers";
import { normalizeAfm, validAfm } from "@/lib/afm";
import { ReceiptBuildError, buildWrappReceipt } from "@/server/fiscal/wrapp-receipt";
import { listRegisters, openRegisterShift, upsertRegister } from "@/server/services/registers";
import { quickSale, tillSnapshot, type TillEmployee } from "@/server/services/till";
import { saveWrappSettings } from "@/server/services/fiscal";
import { lookupAfm, searchInvoiceParties, upsertInvoiceParty } from "@/server/services/invoice-parties";

describe("ΑΦΜ", () => {
  it("ψηφίο ελέγχου, πρόθεμα EL, κενά", () => {
    expect(validAfm("123456783")).toBe(true);
    expect(validAfm("094019245")).toBe(true);
    expect(validAfm("EL 094 019 245")).toBe(true);
    expect(normalizeAfm("EL094019245")).toBe("094019245");
    expect(validAfm("123456789")).toBe(false);
    expect(validAfm("12345678")).toBe(false);
    expect(validAfm("000000000")).toBe(false);
    expect(validAfm("")).toBe(false);
  });
});

const counterpart = { name: "ΠΕΛΑΤΗΣ Α.Ε.", country_code: "GR", vat: "123456783", city: "ΘΕΣΣΑΛΟΝΙΚΗ", street: "ΤΣΙΜΙΣΚΗ", number: "10", postal_code: "54624" };
const one = [{ name: "Freddo Espresso", qty: 2, grossCents: 700, vatRatePct: 13 }];
const base = { billingBookId: "bb11", externalId: "ext-inv", classificationCategory: "category1_2" as const, lines: one, discountCents: 0, payments: [{ method: "card", amountCents: 700 }] };

describe("τιμολόγιο για τη Wrapp (υπολογισμός)", () => {
  it("1.1: αγοραστής, E3_561_001, κατηγορία από τις ρυθμίσεις, email για το PDF", () => {
    const b = buildWrappReceipt({ ...base, invoice: { type: "1.1", counterpart, emails: ["logistirio@pelatis.gr"] } });
    expect(b).toMatchObject({ invoice_type_code: "1.1", billing_book_id: "bb11", payment_method_type: 3, total_amount: 7, counterpart, customer_emails: ["logistirio@pelatis.gr"], email_locale: "el" });
    expect(b.invoice_lines[0]).toMatchObject({ classification_category: "category1_2", classification_type: "E3_561_001" });
  });
  it("2.1: κατηγορία 1_3 (υπηρεσίες)· χωρίς email δεν στέλνεται τίποτα", () => {
    const b = buildWrappReceipt({ ...base, invoice: { type: "2.1", counterpart } });
    expect(b.invoice_type_code).toBe("2.1");
    expect(b.invoice_lines[0]).toMatchObject({ classification_category: "category1_3", classification_type: "E3_561_001" });
    expect(b).not.toHaveProperty("customer_emails");
  });
  it("χωρίς πλήρη στοιχεία αγοραστή δεν φτιάχνεται τιμολόγιο· η απόδειξη μένει 11.1 / E3_561_003", () => {
    expect(() => buildWrappReceipt({ ...base, invoice: { type: "1.1", counterpart: { ...counterpart, street: "" } } })).toThrow(ReceiptBuildError);
    const r = buildWrappReceipt(base);
    expect(r.invoice_type_code).toBe("11.1");
    expect(r).not.toHaveProperty("counterpart");
    expect(r.invoice_lines[0].classification_type).toBe("E3_561_003");
  });
});

/* ------------------------- Ταμείο με ψεύτικη Wrapp ------------------------- */

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let posts: Record<string, unknown>[] = [];
let num = 0;

function installWrapp() {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    if (path === "/login") return json({ data: { attributes: { jwt: "jwt-I" } } });
    if (path === "/vat_search") {
      const vat = u.searchParams.get("vat");
      if (u.searchParams.get("country_code") !== "EL") return json({ errors: [{ title: "Bad country" }] }, 422);
      if (vat === "094019245") return json({ vat_no: "094019245", name: "ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ", city: "ΘΕΡΜΗ", address: "ΕΘΝΙΚΗΣ ΑΝΤΙΣΤΑΣΕΩΣ", postal_code: "57001", street_number: "5" });
      return json({ errors: [{ title: "Vat not found" }] }, 404);
    }
    if (path === "/invoices" && init.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push(body);
      num++;
      return json({ id: `w-${num}`, my_data_mark: `5000${num}`, my_data_uid: `UID${num}`, my_data_qr_url: `https://wrapp.ai/customer_portal/w-${num}`, series: body.invoice_type_code === "11.1" ? "ΑΛΠ" : "ΤΠ", num, external_id: body.external_id }, 201);
    }
    return json({ errors: [{ title: "Not found" }] }, 404);
  }) as typeof fetch;
}

let cashier: TillEmployee;
let shift: number;
let registerId: number;
let cola: { id: number; priceCents: number };
let partyId: number;
let n = 0;
const ref = () => `inv-sale-${++n}-${Math.random().toString(36).slice(2, 10)}`;
const sale = (invoicePartyId: number | null) =>
  quickSale({ cashSessionId: shift, clientRef: ref(), lines: [{ productId: cola.id, qty: 2 }], tender: { cashCents: 0, cardCents: cola.priceCents * 2 }, invoicePartyId }, cashier);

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
  const receiptStation = await db.query.printStations.findFirst({ where: eq(schema.printStations.kind, "receipt") });
  await upsertRegister({ id: r1.id, name: r1.name, receiptStationId: receiptStation!.id }, c.id);
  shift = (await openRegisterShift(r1.id, 5000, cashier.id)).id;
  cola = await productByName("Coca-Cola 330ml");
  await saveWrappSettings({ enabled: true, receiptBookId: "bb111", classificationCategory: "category1_2", invoiceBookId: null, invoiceType: null });
});

afterAll(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
});

beforeEach(() => {
  posts = [];
});

describe("πελάτες τιμολογίων", () => {
  it("έλεγχοι στοιχείων· ίδιος ΑΦΜ = ενημέρωση του ίδιου πελάτη", async () => {
    const bad = { vat: "123456783", name: "ΠΕΛΑΤΗΣ Α.Ε.", street: "Τσιμισκή", number: "10", city: "Θεσσαλονίκη", postalCode: "546 24" };
    await expect(upsertInvoiceParty({ ...bad, vat: "123456789" }, cashier.id)).rejects.toThrow(/ΑΦΜ/);
    await expect(upsertInvoiceParty({ ...bad, postalCode: "5462" }, cashier.id)).rejects.toThrow(/Τ\.Κ\./);
    await expect(upsertInvoiceParty({ ...bad, email: "όχι-email" }, cashier.id)).rejects.toThrow(/email/);
    const a = await upsertInvoiceParty(bad, cashier.id);
    expect(a.postalCode).toBe("54624");
    const b = await upsertInvoiceParty({ ...bad, vat: "EL 123456783", email: "Logistirio@Pelatis.gr" }, cashier.id);
    expect(b.id).toBe(a.id);
    expect(b.email).toBe("logistirio@pelatis.gr");
    partyId = a.id;
    expect((await searchInvoiceParties("1234")).map((p) => p.id)).toContain(a.id);
    expect((await searchInvoiceParties("πελατης")).length + (await searchInvoiceParties("ΠΕΛΑΤΗΣ")).length).toBeGreaterThan(0);
  });

  it("ΑΦΜ → αποθηκευμένος, μητρώο (Wrapp), ή «δεν βρέθηκε»", async () => {
    expect(await lookupAfm("123456783")).toMatchObject({ source: "saved", party: { id: partyId } });
    expect(await lookupAfm("094019245")).toEqual({
      source: "registry",
      data: { vat: "094019245", name: "ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ", street: "ΕΘΝΙΚΗΣ ΑΝΤΙΣΤΑΣΕΩΣ", number: "5", city: "ΘΕΡΜΗ", postalCode: "57001", email: null },
    });
    expect(await lookupAfm("111111111")).toMatchObject({ source: "none" });
    expect(await lookupAfm("123456789")).toMatchObject({ source: "none", reason: expect.stringMatching(/έγκυρος/) });
  });
});

describe("τιμολόγιο από το ταμείο", () => {
  it("χωρίς βιβλίο τιμολογίων: η πώληση με τιμολόγιο απορρίπτεται (δεν βγαίνει απόδειξη κατά λάθος)", async () => {
    expect((await tillSnapshot(registerId)).fiscal.invoices).toBeNull();
    await expect(sale(partyId)).rejects.toThrow(/βιβλίο τιμολογίων/);
    expect(posts).toHaveLength(0);
  });

  it("με βιβλίο 1.1: τιμολόγιο με αγοραστή και email, τυπώνεται «ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ» με ΑΦΜ", async () => {
    await saveWrappSettings({ invoiceBookId: "bb11", invoiceType: "1.1" });
    const snap = await tillSnapshot(registerId);
    expect(snap.fiscal.invoices).toBe("1.1");
    const res = await sale(partyId);
    const db = await getDb();
    const doc = await db.query.fiscalDocuments.findFirst({ where: and(eq(schema.fiscalDocuments.sessionId, res.sessionId), eq(schema.fiscalDocuments.provider, "wrapp")) });
    expect(doc).toMatchObject({ kind: "invoice", status: "issued", series: "ΤΠ" });
    expect(posts[0]).toMatchObject({
      invoice_type_code: "1.1",
      billing_book_id: "bb11",
      payment_method_type: 3,
      counterpart: { vat: "123456783", name: "ΠΕΛΑΤΗΣ Α.Ε.", postal_code: "54624", country_code: "GR", email: "logistirio@pelatis.gr" },
      customer_emails: ["logistirio@pelatis.gr"],
    });
    const job = await db.query.printJobs.findFirst({ where: eq(schema.printJobs.kind, "receipt"), orderBy: [desc(schema.printJobs.id)] });
    const printed = JSON.stringify(job!.payload);
    expect(printed).toContain("ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ");
    expect(printed).toContain("123456783");
    const session = await db.query.tableSessions.findFirst({ where: eq(schema.tableSessions.id, res.sessionId) });
    expect(session!.invoicePartyId).toBe(partyId);
  });

  it("χωρίς τιμολόγιο η ίδια πώληση βγάζει απόδειξη 11.1 χωρίς αγοραστή", async () => {
    const res = await sale(null);
    const db = await getDb();
    const doc = await db.query.fiscalDocuments.findFirst({ where: and(eq(schema.fiscalDocuments.sessionId, res.sessionId), eq(schema.fiscalDocuments.kind, "receipt_11_1")) });
    expect(doc?.status).toBe("issued");
    expect(posts[0].invoice_type_code).toBe("11.1");
    expect(posts[0]).not.toHaveProperty("counterpart");
  });

  it("βιβλίο τιμολογίων χωρίς τύπο 1.1/2.1 δεν αποθηκεύεται", async () => {
    await expect(saveWrappSettings({ invoiceBookId: "bb99", invoiceType: "11.1" as never })).rejects.toThrow(/1\.1/);
  });
});
