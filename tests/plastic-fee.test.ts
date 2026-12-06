import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded, employeeByName, productByName } from "./helpers";
import { absorbPlasticFee, plasticFeeOf, normalizePlasticPieces } from "@/lib/plastic-fee";
import { computeTotals, getSessionDetail } from "@/server/services/billing";
import { buildWrappReceipt } from "@/server/fiscal/wrapp-receipt";
import { receiptSourceOf } from "@/server/services/fiscal";
import { listRegisters, openRegisterShift } from "@/server/services/registers";
import { quickSale, type TillEmployee } from "@/server/services/till";
import { receiptTicket } from "@/server/printing/templates";
import { renderText } from "@/server/printing/ticket";
import { applyCoffeePrices2026, applyPlasticToAllDrinks, applyPlasticToDrinks, getMenu, isDrinksCategory, upsertProduct } from "@/server/services/catalog";

const item = (unitPriceCents: number, qty: number, vatRatePct: number, plasticPieces = 0) => ({ qty, unitPriceCents, status: "sent", vatRatePct, modifiers: [], plasticPieces });

describe("εισφορά πλαστικών: υπολογισμός", () => {
  it("0,04 € ανά τεμάχιο + ΦΠΑ 24% στο σύνολο, στρογγυλοποίηση στο λεπτό", () => {
    expect(plasticFeeOf([{ qty: 1, plasticPieces: 1 }])).toEqual({ pieces: 1, netCents: 4, vatCents: 1, grossCents: 5 });
    expect(plasticFeeOf([{ qty: 3, plasticPieces: 1 }])).toEqual({ pieces: 3, netCents: 12, vatCents: 3, grossCents: 15 });
    // Από το καθαρό, όχι 0,05 × τεμάχια: 13 ποτήρια = 0,52 + 0,12 = 0,64 (όχι 0,65).
    expect(plasticFeeOf([{ qty: 13, plasticPieces: 1 }])).toEqual({ pieces: 13, netCents: 52, vatCents: 12, grossCents: 64 });
    expect(plasticFeeOf([{ qty: 25, plasticPieces: 1 }])).toEqual({ pieces: 25, netCents: 100, vatCents: 24, grossCents: 124 });
    // Ποτήρι + καπάκι = 2 τεμάχια.
    expect(plasticFeeOf([{ qty: 2, plasticPieces: 2 }])).toMatchObject({ pieces: 4, netCents: 16, grossCents: 20 });
  });

  it("αγνοεί ακυρωμένα και είδη χωρίς πλαστικό· προτιμά το στιγμιότυπο της πώλησης", () => {
    expect(plasticFeeOf([{ qty: 2, plasticPieces: 1, status: "voided" }, { qty: 5, plasticPieces: 0 }])).toEqual({ pieces: 0, netCents: 0, vatCents: 0, grossCents: 0 });
    // Παλιός λογαριασμός με άλλη εισφορά ανά τεμάχιο: μετρά ό,τι γράφτηκε τότε.
    expect(plasticFeeOf([{ qty: 2, plasticPieces: 1, plasticFeeCents: 5 }])).toMatchObject({ netCents: 10, vatCents: 2, grossCents: 12 });
    expect([normalizePlasticPieces("2"), normalizePlasticPieces(-1), normalizePlasticPieces(9), normalizePlasticPieces("x")]).toEqual([2, 0, 3, 0]);
  });

  it("μέσα στην τιμή: το πληρωτέο δεν αλλάζει, η εισφορά βγαίνει από τα είδη με ΦΠΑ 24%", () => {
    // 2 καφέδες 2,80 + κοκτέιλ 24% 9,00 · έκπτωση 1,00 · 2 ποτήρια.
    const t = computeTotals([item(280, 2, 13, 1), item(900, 1, 24)], 100, []);
    expect(t.subtotalCents).toBe(1460);
    expect(t.discountCents).toBe(100);
    expect(t.totalCents).toBe(1360); // όσο λέει το μενού, μείον την έκπτωση
    expect(t.plasticFee).toEqual({ pieces: 2, netCents: 8, vatCents: 2, grossCents: 10 });
    expect(t.plasticFeeOnReceipt).toBe(true);
    expect(t.lineGoodsCents).toEqual([550, 900]);
    expect(t.goodsSubtotalCents).toBe(1450);
    expect(t.vat.reduce((n, v) => n + v.grossCents, 0)).toBe(t.totalCents);
    for (const v of t.vat) expect(v.netCents + v.vatCents).toBe(v.grossCents);
    // Ένας καφές 2,80: είδος 2,75 (ΦΠΑ 13%) + εισφορά 0,05 (0,04 + 0,01 ΦΠΑ 24%) = 2,80.
    const only = computeTotals([item(280, 1, 13, 1)], 0, []);
    expect(only.totalCents).toBe(280);
    expect(only.lineGoodsCents).toEqual([275]);
    expect(only.vat).toEqual([
      { ratePct: 13, grossCents: 275, vatCents: 32, netCents: 243 },
      { ratePct: 24, grossCents: 5, vatCents: 1, netCents: 4 },
    ]);
  });

  it("δώρο κάρτας με πλαστικό: η εισφορά του βγαίνει από τα άλλα είδη· σκέτο δώρο ή 100% έκπτωση: δεν γράφεται", () => {
    const mixed = absorbPlasticFee(
      [
        { qty: 2, grossCents: 560, plasticPieces: 1 },
        { qty: 1, grossCents: 300, plasticPieces: 0 },
        { qty: 1, grossCents: 0, plasticPieces: 1 },
      ],
      0,
    );
    expect(mixed.fee).toEqual({ pieces: 3, netCents: 12, vatCents: 3, grossCents: 15 });
    expect(mixed.onReceipt).toBe(true);
    expect(mixed.goodsGross).toEqual([545, 300, 0]);
    const gift = computeTotals([item(0, 1, 13, 1)], 0, []);
    expect([gift.totalCents, gift.plasticFeeOnReceipt, gift.plasticFee.pieces, gift.vat.map((v) => v.ratePct)]).toEqual([0, false, 1, [13]]);
    const comp = computeTotals([item(280, 1, 13, 1)], 280, []);
    expect([comp.totalCents, comp.plasticFeeOnReceipt, comp.lineGoodsCents]).toEqual([0, false, [280]]);
  });
});

describe("εισφορά πλαστικών: απόδειξη Wrapp", () => {
  const base = { billingBookId: "book", externalId: "ext-1", classificationCategory: "category1_1" as const };

  it("ξεχωριστή «Γραμμή Τέλους με ΦΠΑ» (rec_type 2, κατηγορία τελών 16) μέσα στο ίδιο σύνολο", () => {
    const body = buildWrappReceipt({
      ...base,
      lines: [{ name: "Freddo Espresso", qty: 2, grossCents: 560, vatRatePct: 13, plasticPieces: 1, plasticFeeCents: 4 }],
      discountCents: 60,
      payments: [{ method: "cash", amountCents: 500 }],
    });
    expect(body.invoice_lines).toHaveLength(2);
    const [coffee, line] = body.invoice_lines;
    expect(coffee.subtotal).toBe(4.9); // 5,60 − 0,10 εισφορά − 0,60 έκπτωση
    expect(line).toMatchObject({
      name: "Εισφορά προστασίας περιβάλλοντος πλαστικών (ν.4736/2020)",
      quantity: 2,
      unit_price: 0.04,
      net_total_price: 0.08,
      vat_rate: 24,
      vat_total: 0.02,
      subtotal: 0.1,
      rec_type: 2,
      fees_category: 16,
      classification_category: "category1_95",
      classification_type: "_",
    });
    expect(body.total_amount).toBe(5);
    expect(body.payable_total_amount).toBe(5);
    expect(Math.round((body.net_total_amount + body.vat_total_amount) * 100)).toBe(500);
    expect(body).not.toHaveProperty("fees_amount"); // το ποσό είναι ήδη στην καθαρή αξία της γραμμής
  });

  it("οι πληρωμές ισούνται με την τιμή του μενού (η εισφορά δεν προστίθεται)", () => {
    expect(() =>
      buildWrappReceipt({
        ...base,
        lines: [{ name: "Freddo Espresso", qty: 1, grossCents: 280, vatRatePct: 13, plasticPieces: 1 }],
        discountCents: 0,
        payments: [{ method: "cash", amountCents: 285 }],
      }),
    ).toThrow(/δεν ισούνται/);
  });
});

describe("εισφορά πλαστικών: πώληση στο ταμείο", () => {
  let cashier: TillEmployee;
  let shift: number;
  let freddo: Awaited<ReturnType<typeof productByName>>;
  let cola: { id: number };
  let n = 0;
  const ref = () => `plastic-${++n}-${Math.random().toString(36).slice(2, 10)}`;

  beforeAll(async () => {
    await seeded();
    const c = await employeeByName("Νίκος");
    cashier = { id: c.id, name: c.name, role: c.role };
    const [r1] = await listRegisters();
    shift = (await openRegisterShift(r1.id, 5000, cashier.id)).id;
    freddo = await productByName("Freddo Espresso");
    cola = await productByName("Coca-Cola 330ml");
    await upsertProduct({ id: freddo.id, categoryId: freddo.categoryId, name: freddo.name, priceCents: 300, vatRateId: freddo.vatRateId, plasticPieces: 1 });
  });

  it("το μενού δίνει τα τεμάχια στο ταμείο· ο πελάτης πληρώνει την τιμή του μενού, η εισφορά είναι μέσα", async () => {
    const menu = await getMenu();
    const p = menu.flatMap((c) => c.products).find((x) => x.id === freddo.id)!;
    expect(p.plasticPieces).toBe(1);
    // 2 freddo (3,00) + 1 cola (2,50) = 8,50 (μέσα: εισφορά 2 ποτηριών 0,10)
    const lines = [
      { productId: freddo.id, qty: 2, modifierIds: [] },
      { productId: cola.id, qty: 1 },
    ];
    await expect(quickSale({ cashSessionId: shift, clientRef: ref(), lines, tender: { cashCents: 860, cardCents: 0 }, expectedTotalCents: 860 }, cashier)).rejects.toThrow(/8,50/);
    const res = await quickSale({ cashSessionId: shift, clientRef: ref(), lines, tender: { cashCents: 850, cardCents: 0 }, expectedTotalCents: 850 }, cashier);
    expect(res.totalCents).toBe(850);

    const d = (await getSessionDetail(res.sessionId))!;
    const fi = d.items.find((i) => i.productId === freddo.id)!;
    expect([fi.plasticPieces, fi.plasticFeeCents]).toEqual([1, 4]);
    expect(d.items.find((i) => i.productId === cola.id)!.plasticPieces).toBe(0);
    expect(d.totals.plasticFee).toEqual({ pieces: 2, netCents: 8, vatCents: 2, grossCents: 10 });
    expect(d.totals.plasticFeeOnReceipt).toBe(true);
    expect(d.totals.dueCents).toBe(0);

    // Η απόδειξη της Wrapp παίρνει τα τεμάχια από την πώληση και βγάζει το ίδιο σύνολο.
    const src = await receiptSourceOf(res.sessionId);
    expect(src.lines.find((l) => l.name.startsWith("Freddo"))).toMatchObject({ plasticPieces: 1, plasticFeeCents: 4 });
    const body = buildWrappReceipt({ ...src, billingBookId: "b", externalId: "x", classificationCategory: "category1_1" });
    expect(body.total_amount).toBe(8.5);
    expect(body.invoice_lines.at(-1)).toMatchObject({ rec_type: 2, fees_category: 16, quantity: 2, subtotal: 0.1 });

    // Τυπωμένη απόδειξη: διακριτή γραμμή εισφοράς.
    const doc = receiptTicket({
      venueName: "Nido Village",
      venue: { vatNumber: "123456789", address: "Θέρμη", phone: "2310", taxOffice: "Θέρμης" },
      tableName: "Βομβητής 1",
      waiter: "Νίκος",
      time: new Date(),
      covers: 0,
      lines: d.items.map((i, k) => ({ qty: i.qty, name: i.nameSnapshot, modifiers: [], lineTotalCents: d.totals.lineGoodsCents[k] })),
      subtotalCents: d.totals.goodsSubtotalCents,
      discountCents: 0,
      plasticFee: d.totals.plasticFee,
      totalCents: d.totals.totalCents,
      vat: d.totals.vat,
      sessionId: d.id,
      fiscal: { providerName: "Wrapp" },
      payments: [{ method: "cash", amountCents: 850 }],
    });
    const text = renderText(doc, 42);
    expect(text).toContain("Εισφορά πλαστικών (2 τεμ.)");
    expect(text).toContain("ν.4736/2020: 2 x 0,04 € + ΦΠΑ 24%");
    expect(text).toMatch(/2 x Freddo Espresso\s+5,90 €/);
    expect(text).toMatch(/Υποσύνολο\s+8,40 €/);
  });

  it("αλλαγή στο μενού δεν αλλάζει παλιούς λογαριασμούς (στιγμιότυπο)", async () => {
    const res = await quickSale({ cashSessionId: shift, clientRef: ref(), lines: [{ productId: freddo.id, qty: 1 }], tender: { cashCents: 300, cardCents: 0 }, expectedTotalCents: 300 }, cashier);
    await upsertProduct({ id: freddo.id, categoryId: freddo.categoryId, name: freddo.name, priceCents: 300, vatRateId: freddo.vatRateId, plasticPieces: 2 });
    const t = (await getSessionDetail(res.sessionId))!.totals;
    expect([t.totalCents, t.plasticFee.pieces, t.lineGoodsCents]).toEqual([300, 1, [295]]);
    await upsertProduct({ id: freddo.id, categoryId: freddo.categoryId, name: freddo.name, priceCents: 300, vatRateId: freddo.vatRateId, plasticPieces: 1 });
  });
});

describe("αλλαγές μίας φοράς για το live", () => {
  it("τιμές καφέδων Δεκ. 2026, με εγγραφή στο ιστορικό", async () => {
    await seeded();
    const r = await applyCoffeePrices2026();
    const price = async (name: string) => (await productByName(name)).priceCents;
    expect(await price("Espresso")).toBe(230);
    expect(await price("Espresso διπλός")).toBe(280);
    expect(await price("Freddo Espresso")).toBe(280);
    expect(await price("Cappuccino")).toBe(280);
    expect(await price("Freddo Cappuccino")).toBe(330);
    expect(await price("Ελληνικός")).toBe(200);
    expect(await price("Φραπέ")).toBe(280);
    expect(await price("Latte")).toBe(280);
    expect(await price("Coca-Cola 330ml")).toBe(250); // όχι καφές: ίδια τιμή
    expect(r.changed.length).toBeGreaterThan(0);
    const db = await getDb();
    const logs = await db.query.auditLog.findMany({ where: eq(schema.auditLog.action, "price_change") });
    expect(logs.length).toBe(r.changed.length);
    expect((await applyCoffeePrices2026()).changed).toEqual([]);
  });

  it("ένα πλαστικό ποτήρι σε καφέδες και ροφήματα, όχι σε αναψυκτικά/φαγητά", async () => {
    const r = await applyPlasticToDrinks();
    const pieces = async (name: string) => (await productByName(name)).plasticPieces;
    expect(await pieces("Cappuccino")).toBe(1);
    expect(await pieces("Ζεστή σοκολάτα")).toBe(1);
    expect(await pieces("Coca-Cola 330ml")).toBe(0);
    expect(await pieces("Classic Burger")).toBe(0);
    expect(r.products).toContain("Ελληνικός");
    // Ό,τι ρύθμισε ο υπεύθυνος δεν αλλάζει.
    const db = await getDb();
    expect((await db.query.products.findMany({ where: and(eq(schema.products.name, "Freddo Espresso")) }))[0].plasticPieces).toBe(1);
    expect((await applyPlasticToDrinks()).products).toEqual([]);
  });

  it("μετά: ένα πλαστικό ποτήρι σε ΟΛΑ τα ποτά (αναψυκτικά, νερά, μπύρες, ποτά, smoothies), όχι σε φαγητά/παγωτά", async () => {
    for (const n of ["Καφέδες", "Ροφήματα", "Αναψυκτικά & Τσάι", "Αναψυκτικά", "Μπύρες", "Ποτά", "Cocktail", "Smoothies", "Χυμοί", "Κρασιά"]) expect([n, isDrinksCategory(n)]).toEqual([n, true]);
    for (const n of ["Πίτσες", "Πίτσα", "Burgers", "Brunch", "Παγωτά", "Σαλάτες", "Club Sandwich", "Hot dog"]) expect([n, isDrinksCategory(n)]).toEqual([n, false]);
    const r = await applyPlasticToAllDrinks();
    const pieces = async (name: string) => (await productByName(name)).plasticPieces;
    for (const n of ["Coca-Cola 330ml", "Νερό 500ml", "Φράουλα & Μπανάνα", "Βότκα (ποτό)", "Gin Tonic"]) expect([n, await pieces(n)]).toEqual([n, 1]);
    for (const n of ["Classic Burger", "Μαργαρίτα", "Παγωτό 1 μπάλα"]) expect([n, await pieces(n)]).toEqual([n, 0]);
    expect(r.products).not.toContain("Cappuccino"); // είχε ήδη ρύθμιση
    expect((await applyPlasticToAllDrinks()).products).toEqual([]);
  });
});
