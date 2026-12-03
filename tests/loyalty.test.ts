import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded, employeeByName, productByName } from "./helpers";
import { daysUntilBirthday, normalizePhone, rewardLineIndex } from "@/lib/loyalty";
import { anonymizeCustomer, customerCard, customersCsv, saveLoyaltySettings, searchCustomers, upsertCustomer } from "@/server/services/customers";
import { listRegisters, openRegisterShift } from "@/server/services/registers";
import { deliveryOrder, listPendingForTill, payOrderAtTill, quickSale, type TillEmployee } from "@/server/services/till";
import { getSessionDetail } from "@/server/services/billing";

describe("κάρτα: κανόνες (κοινοί ταμείο/server)", () => {
  it("κινητό: κενά, παύλες, +30/0030 → 10 ψηφία· λάθη → null", () => {
    expect(normalizePhone("69 1234-5678")).toBe("6912345678");
    expect(normalizePhone("+30 691 234 5678")).toBe("6912345678");
    expect(normalizePhone("0030 2310 123456")).toBe("2310123456");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("5912345678")).toBeNull();
  });
  it("δώρο: το ακριβότερο επιλέξιμο τεμάχιο έως τη μέγιστη αξία", () => {
    const lines = [
      { unitGrossCents: 950, categoryId: 1, qty: 1 }, // burger (όχι επιλέξιμο)
      { unitGrossCents: 350, categoryId: 2, qty: 2 }, // freddo
      { unitGrossCents: 400, categoryId: 2, qty: 1 }, // cappuccino διπλός
      { unitGrossCents: 800, categoryId: 2, qty: 1 }, // ακριβότερο από το όριο
    ];
    expect(rewardLineIndex(lines, { rewardMaxCents: 700 }, [2])).toBe(2);
    expect(rewardLineIndex(lines, { rewardMaxCents: 700 }, [3])).toBeNull();
  });
  it("γενέθλια: μέρες μέχρι, με αλλαγή χρονιάς και 29/2 (→ 28/2 σε μη δίσεκτο)", () => {
    expect(daysUntilBirthday("12-10", "2026-12-03")).toBe(7);
    expect(daysUntilBirthday("12-03", "2026-12-03")).toBe(0);
    expect(daysUntilBirthday("01-02", "2026-12-30")).toBe(3);
    expect(daysUntilBirthday("02-29", "2026-12-03")).toBe(87); // μη δίσεκτο 2027: στις 28/2
    expect(daysUntilBirthday("13-01", "2026-12-03")).toBeNull();
  });
});

let cashier: TillEmployee;
let shift: number;
let coffee: { id: number; priceCents: number };
let burger: { id: number; priceCents: number };
let n = 0;
const ref = () => `loy-${++n}-${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  await seeded();
  const c = await employeeByName("Νίκος");
  cashier = { id: c.id, name: c.name, role: c.role };
  const [r1] = await listRegisters();
  shift = (await openRegisterShift(r1.id, 0, cashier.id)).id;
  coffee = await productByName("Freddo Espresso");
  burger = await productByName("Classic Burger");
  await saveLoyaltySettings({ enabled: true, stampsForReward: 10, minSpendCents: 300, rewardMaxCents: 700, rewardCategoryIds: null });
});

const card = async (id: number) => (await customerCard(id))!;
const sale = (customerId: number, lines: { productId: number; qty: number }[], total: number, extra: { redeemReward?: boolean; expectedTotalCents?: number } = {}) =>
  quickSale({ cashSessionId: shift, clientRef: ref(), lines, tender: { cashCents: total, cardCents: 0 }, customerId, ...extra }, cashier);

describe("πελάτες και σφραγίδες στο ταμείο", () => {
  it("νέος πελάτης: έλεγχοι στοιχείων, διπλό κινητό, συναίνεση με ημερομηνία· αναζήτηση χωρίς τόνους", async () => {
    await expect(upsertCustomer({ name: "Α", phone: "6900000001" }, cashier.id)).rejects.toThrow(/όνομα/);
    await expect(upsertCustomer({ name: "Μαρία", phone: "123" }, cashier.id)).rejects.toThrow(/τηλέφωνο/);
    const m = await upsertCustomer({ name: "Μαρία Παπαδοπούλου", phone: "691 111 1111", marketingConsent: true, kids: [{ name: "Νίκος", birthday: "12-10" }] }, cashier.id);
    expect(m.phone).toBe("6911111111");
    expect(m.consentAt).not.toBeNull();
    await expect(upsertCustomer({ name: "Άλλη", phone: "+306911111111" }, cashier.id)).rejects.toThrow(/ανήκει ήδη/);
    expect((await searchCustomers("παπαδοπουλου")).map((h) => h.id)).toEqual([m.id]);
    expect((await searchCustomers("111 11")).map((h) => h.id)).toEqual([m.id]);
    const off = await upsertCustomer({ id: m.id, name: m.name, phone: m.phone, marketingConsent: false }, cashier.id);
    expect(off.consentAt).toBeNull();
  });

  it("μία σφραγίδα ανά ημέρα αγοράς (με ελάχιστο ποσό)· επισκέψεις και τζίρος", async () => {
    const c = await upsertCustomer({ name: "Γιώργος", phone: "6922222222" }, cashier.id);
    const r1 = await sale(c.id, [{ productId: coffee.id, qty: 1 }], coffee.priceCents);
    expect(r1.loyalty).toMatchObject({ stamped: true, stamps: 1, stampsForReward: 10 });
    const r2 = await sale(c.id, [{ productId: coffee.id, qty: 2 }], coffee.priceCents * 2);
    expect(r2.loyalty).toMatchObject({ stamped: false, stamps: 1 });
    const db = await getDb();
    const row = await db.query.customers.findFirst({ where: eq(schema.customers.id, c.id) });
    expect(row).toMatchObject({ stamps: 1, visits: 1, totalCents: coffee.priceCents * 3 });
    const s = await getSessionDetail(r1.sessionId);
    expect(s!.customerId).toBe(c.id);
    expect(s!.label).toBe("Γιώργος");
  });

  it("κάτω από το ελάχιστο ποσό: χωρίς σφραγίδα", async () => {
    const water = await productByName("Νερό 500ml");
    const c = await upsertCustomer({ name: "Ελένη Κ", phone: "6933333333" }, cashier.id);
    const r = await sale(c.id, [{ productId: water.id, qty: 1 }], water.priceCents);
    expect(r.loyalty).toMatchObject({ stamped: false, stamps: 0 });
  });

  it("δώρο: ένας καφές δωρεάν (γραμμή «(δώρο)» με τιμή 0), −10 σφραγίδες, ο burger πληρώνεται", async () => {
    const c = await upsertCustomer({ name: "Κώστας", phone: "6944444444" }, cashier.id);
    const db = await getDb();
    await db.update(schema.customers).set({ stamps: 10 }).where(eq(schema.customers.id, c.id));
    expect((await card(c.id)).rewardReady).toBe(true);
    await expect(sale(c.id, [{ productId: coffee.id, qty: 1 }], 0, { redeemReward: true, expectedTotalCents: 0 })).resolves.toBeTruthy();
    // Νέος πελάτης με 10 σφραγίδες για το πλήρες σενάριο:
    const c2 = await upsertCustomer({ name: "Δήμητρα", phone: "6955555555" }, cashier.id);
    await db.update(schema.customers).set({ stamps: 10 }).where(eq(schema.customers.id, c2.id));
    const total = burger.priceCents + coffee.priceCents; // 2 καφέδες, ο ένας δώρο
    const r = await sale(
      c2.id,
      [
        { productId: burger.id, qty: 1 },
        { productId: coffee.id, qty: 2 },
      ],
      total,
      { redeemReward: true, expectedTotalCents: total },
    );
    expect(r.totalCents).toBe(total);
    expect(r.loyalty).toMatchObject({ rewardRedeemed: true, stamped: true, stamps: 1 });
    const s = (await getSessionDetail(r.sessionId))!;
    const free = s.items.find((i) => i.nameSnapshot.endsWith("(δώρο)"))!;
    expect(free).toMatchObject({ productId: coffee.id, qty: 1, unitPriceCents: 0 });
    expect(s.items.find((i) => i.productId === coffee.id && i.unitPriceCents > 0)!.qty).toBe(1);
    const log = await db.query.loyaltyStamps.findMany({ where: eq(schema.loyaltyStamps.customerId, c2.id) });
    expect(log.map((l) => [l.reason, l.delta]).sort()).toEqual([
      ["reward", -10],
      ["visit", 1],
    ]);
    expect((await db.query.customers.findFirst({ where: eq(schema.customers.id, c2.id) }))!.rewardsRedeemed).toBe(1);
  });

  it("δώρο χωρίς αρκετές σφραγίδες, ή μαζί με έκπτωση, ή χωρίς επιλέξιμο είδος: απορρίπτεται και δεν γράφεται τίποτα", async () => {
    const c = await upsertCustomer({ name: "Στέλιος", phone: "6966666666" }, cashier.id);
    await expect(sale(c.id, [{ productId: coffee.id, qty: 1 }], 0, { redeemReward: true })).rejects.toThrow(/δεν δικαιούται/);
    const db = await getDb();
    await db.update(schema.customers).set({ stamps: 12 }).where(eq(schema.customers.id, c.id));
    await expect(sale(c.id, [{ productId: burger.id, qty: 1 }], 0, { redeemReward: true })).rejects.toThrow(/Δεν υπάρχει στο καλάθι είδος για δώρο/);
    await expect(
      quickSale({ cashSessionId: shift, clientRef: ref(), lines: [{ productId: coffee.id, qty: 1 }], tender: { cashCents: 0, cardCents: 0 }, customerId: c.id, redeemReward: true, discount: { cents: 50, reason: "x" } }, cashier),
    ).rejects.toThrow(/δεν συνδυάζεται/);
    expect((await db.query.customers.findFirst({ where: eq(schema.customers.id, c.id) }))!.stamps).toBe(12);
    expect(await db.query.tableSessions.findFirst({ where: eq(schema.tableSessions.customerId, c.id) })).toBeUndefined();
  });

  it("καρτέλα: τα συνηθισμένα του και τα γενέθλια παιδιών του επόμενου μήνα", async () => {
    const c = await upsertCustomer({ name: "Άννα", phone: "6977777777", kids: [{ name: "Λένα", birthday: "01-01" }, { name: "Χ", birthday: "99-99" }] }, cashier.id);
    await sale(c.id, [{ productId: burger.id, qty: 1 }], burger.priceCents);
    const k = await card(c.id);
    expect(k.favoriteProductIds[0]).toBe(burger.id);
    expect(k.rewardCategoryIds.length).toBeGreaterThan(0);
    // Το παιδί με λάθος ημερομηνία δεν αποθηκεύεται.
    const db = await getDb();
    expect((await db.query.customers.findFirst({ where: eq(schema.customers.id, c.id) }))!.kids).toEqual([{ name: "Λένα", birthday: "01-01" }]);
  });
});

describe("delivery με τηλέφωνο", () => {
  it("πάει στην κουζίνα τώρα, τυπώνει δελτίο διανομέα, φαίνεται στα «Προς πληρωμή» και με την πληρωμή παίρνει σφραγίδα", async () => {
    const c = await upsertCustomer({ name: "Βασίλης", phone: "6988888888" }, cashier.id);
    await expect(deliveryOrder({ cashSessionId: shift, clientRef: ref(), customerId: c.id, address: "x", lines: [{ productId: burger.id, qty: 1 }] }, cashier)).rejects.toThrow(/διεύθυνση/);
    const clientRef = ref();
    const d = await deliveryOrder({ cashSessionId: shift, clientRef, customerId: c.id, address: "Αγίου Δημητρίου 10, Θέρμη", notes: "2ος όροφος", lines: [{ productId: burger.id, qty: 2 }] }, cashier);
    expect(d).toMatchObject({ totalCents: burger.priceCents * 2, duplicate: false });
    expect((await deliveryOrder({ cashSessionId: shift, clientRef, customerId: c.id, address: "Αγίου Δημητρίου 10, Θέρμη", lines: [{ productId: burger.id, qty: 2 }] }, cashier)).duplicate).toBe(true);
    const db = await getDb();
    const s = (await getSessionDetail(d.sessionId))!;
    expect(s).toMatchObject({ status: "open", orderType: "delivery", deliveryAddress: "Αγίου Δημητρίου 10, Θέρμη", customerPhone: "6988888888" });
    const slip = await db.query.printJobs.findFirst({ where: and(eq(schema.printJobs.kind, "bill")), orderBy: (j, { desc }) => [desc(j.id)] });
    expect(slip!.renderedText).toContain("DELIVERY");
    expect(slip!.renderedText).toContain("Αγίου Δημητρίου 10");
    expect(slip!.renderedText).toContain("6988888888");
    expect((await db.query.customers.findFirst({ where: eq(schema.customers.id, c.id) }))!.address).toBe("Αγίου Δημητρίου 10, Θέρμη");
    const pending = (await listPendingForTill()).find((o) => o.sessionId === d.sessionId)!;
    expect(pending.delivery).toEqual({ phone: "6988888888", address: "Αγίου Δημητρίου 10, Θέρμη" });
    const paid = await payOrderAtTill({ sessionId: d.sessionId, cashSessionId: shift, tender: { cashCents: pending.dueCents, cardCents: 0 } }, cashier);
    expect(paid.loyalty).toMatchObject({ stamped: true, stamps: 1 });
    expect((await getSessionDetail(d.sessionId))!.status).toBe("closed");
  });
});

describe("GDPR", () => {
  it("CSV μόνο με όσους έχουν συναίνεση· η διαγραφή σβήνει τα στοιχεία αλλά κρατά τις πωλήσεις", async () => {
    const yes = await upsertCustomer({ name: "Ναι Συναίνεση", phone: "6999999991", email: "yes@example.com", marketingConsent: true }, cashier.id);
    await upsertCustomer({ name: "Όχι Συναίνεση", phone: "6999999992", email: "no@example.com" }, cashier.id);
    const csv = await customersCsv();
    expect(csv).toContain("yes@example.com");
    expect(csv).not.toContain("no@example.com");
    expect(csv.split("\n")[0]).toBe("name,phone,email,visits,stamps,last_visit,consent_at,kids_birthdays");
    const r = await sale(yes.id, [{ productId: coffee.id, qty: 1 }], coffee.priceCents);
    await anonymizeCustomer(yes.id, cashier.id);
    const db = await getDb();
    const row = (await db.query.customers.findFirst({ where: eq(schema.customers.id, yes.id) }))!;
    expect(row).toMatchObject({ name: "Διαγραμμένος πελάτης", phone: null, email: null, marketingConsent: false });
    const s = (await getSessionDetail(r.sessionId))!;
    expect(s.status).toBe("closed");
    expect(s.customerPhone).toBeNull();
    expect(await customersCsv()).not.toContain("yes@example.com");
  });
});
