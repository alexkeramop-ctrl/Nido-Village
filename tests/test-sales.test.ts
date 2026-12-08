import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/db";
import { seeded, employeeByName, productByName, ingredientByName } from "./helpers";
import { listRegisters, openRegisterShift } from "@/server/services/registers";
import { quickSale, type TillEmployee } from "@/server/services/till";
import { adjustStamps, upsertCustomer } from "@/server/services/customers";
import { testSalesSummary, wipeTestSales } from "@/server/services/test-sales";
import { num } from "@/server/money";

let admin: number;
let cashier: TillEmployee;

const count = async (table: PgTable) => {
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(table);
  return r.n;
};

beforeAll(async () => {
  await seeded();
  admin = (await employeeByName("Αλέξης")).id;
  const c = await employeeByName("Νίκος");
  cashier = { id: c.id, name: c.name, role: c.role };
});

describe("διαγραφή δοκιμαστικών πωλήσεων", () => {
  it("σβήνει πωλήσεις/πληρωμές/βάρδιες/αποδείξεις, επαναφέρει την αποθήκη και τις σφραγίδες, κρατά μενού και πελάτες", async () => {
    const db = await getDb();
    const burger = await productByName("Classic Burger");
    const beef = await ingredientByName("Μπιφτέκι μοσχαρίσιο 150g");
    const stockBefore = num((await ingredientByName("Μπιφτέκι μοσχαρίσιο 150g")).stockQty);
    const customer = await upsertCustomer({ name: "Πελάτης Δοκιμής", phone: "6900000001" }, admin);
    await adjustStamps(customer.id, 2, "Καλωσόρισμα", admin);

    const [reg] = await listRegisters();
    const shift = (await openRegisterShift(reg.id, 5000, cashier.id)).id;
    await quickSale(
      { cashSessionId: shift, clientRef: `wipe-${Date.now()}`, lines: [{ productId: burger.id, qty: 2 }], customerId: customer.id, tender: { cashCents: burger.priceCents * 2, cardCents: 0 } },
      cashier,
    );
    expect(num((await ingredientByName(beef.name)).stockQty)).toBeLessThan(stockBefore);
    const c1 = await db.query.customers.findFirst({ where: eq(schema.customers.id, customer.id) });
    expect([c1!.stamps, c1!.visits]).toEqual([3, 1]);

    const before = await testSalesSummary();
    expect(before.sessions).toBeGreaterThan(0);
    expect(before.paidCents).toBeGreaterThanOrEqual(burger.priceCents * 2);
    expect(before.openShifts).toBe(1);
    expect(before.blocked).toBeNull();

    await expect(wipeTestSales(admin, "ναι")).rejects.toThrow(/ΔΙΑΓΡΑΦΗ/);
    const r = await wipeTestSales(admin, " διαγραφή ");
    expect(r.sessions).toBe(before.sessions);
    expect(r.paidCents).toBe(before.paidCents);
    expect(r.shifts).toBe(before.shifts);

    for (const t of [schema.tableSessions, schema.orders, schema.orderItems, schema.payments, schema.cashSessions, schema.fiscalDocuments]) expect(await count(t)).toBe(0);
    const after = await testSalesSummary();
    expect([after.sessions, after.payments, after.shifts]).toEqual([0, 0, 0]);
    // Αποθήκη όπως πριν από την πώληση.
    expect(num((await ingredientByName(beef.name)).stockQty)).toBeCloseTo(stockBefore, 3);
    const moves = await db.select({ n: sql<number>`count(*)::int` }).from(schema.stockMovements).where(sql`${schema.stockMovements.refType} = 'order_item'`);
    expect(moves[0].n).toBe(0);
    // Πελάτης: μένει, με τις χειροκίνητες σφραγίδες μόνο.
    const c2 = await db.query.customers.findFirst({ where: eq(schema.customers.id, customer.id) });
    expect([c2!.name, c2!.stamps, c2!.visits, c2!.totalCents, c2!.lastVisitAt]).toEqual(["Πελάτης Δοκιμής", 2, 0, 0, null]);
    // Μενού ανέπαφο· Ιστορικό με τη διαγραφή.
    expect((await productByName("Classic Burger")).id).toBe(burger.id);
    const log = await db.query.auditLog.findFirst({ where: eq(schema.auditLog.action, "test_sales.wipe") });
    expect(log?.details).toMatchObject({ sessions: before.sessions, paidCents: before.paidCents });

    // Το ταμείο ξαναδουλεύει κανονικά (νέα βάρδια, νέα πώληση).
    const shift2 = (await openRegisterShift(reg.id, 0, cashier.id)).id;
    const sale = await quickSale({ cashSessionId: shift2, clientRef: `after-${Date.now()}`, lines: [{ productId: burger.id, qty: 1 }], tender: { cashCents: burger.priceCents, cardCents: 0 } }, cashier);
    expect(sale.totalCents).toBe(burger.priceCents);
  });

  it("ποτέ με τη Wrapp σε κανονική λειτουργία (πραγματικές αποδείξεις)", async () => {
    const prev = process.env.WRAPP_ENV;
    process.env.WRAPP_ENV = "production";
    try {
      expect((await testSalesSummary()).blocked).toMatch(/κανονική λειτουργία/);
      await expect(wipeTestSales(admin, "ΔΙΑΓΡΑΦΗ")).rejects.toThrow(/κανονική λειτουργία/);
      expect((await testSalesSummary()).sessions).toBeGreaterThan(0);
    } finally {
      if (prev === undefined) delete process.env.WRAPP_ENV;
      else process.env.WRAPP_ENV = prev;
    }
  });
});
