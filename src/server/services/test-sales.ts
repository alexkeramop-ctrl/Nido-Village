/**
 * Διαγραφή ΔΟΚΙΜΑΣΤΙΚΩΝ πωλήσεων πριν από την κανονική λειτουργία: πωλήσεις, πληρωμές, βάρδιες ταμείου, (δοκιμαστικές)
 * αποδείξεις, κινήσεις αποθήκης των πωλήσεων (με επιστροφή των ποσοτήτων) και σφραγίδες πελατών από πωλήσεις.
 * ΔΕΝ αγγίζει: μενού, πελάτες, προσωπικό, κρατήσεις/εκδηλώσεις, χειροκίνητα έσοδα–έξοδα, παραλαβές αποθήκης, υγιεινή.
 *
 * Ασφάλεια: μόνο διαχειριστής, με πληκτρολόγηση «ΔΙΑΓΡΑΦΗ», και ΠΟΤΕ όταν η Wrapp είναι σε κανονική λειτουργία
 * (εκεί οι αποδείξεις είναι πραγματικές και οι πωλήσεις πρέπει να μένουν). Κάθε διαγραφή γράφεται στο Ιστορικό.
 */
import { isNotNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audit } from "@/server/audit";
import { emit } from "@/server/events";
import { wrappSetupStatus } from "@/server/fiscal/wrapp";

export const WIPE_CONFIRM = "ΔΙΑΓΡΑΦΗ";

export type TestSalesSummary = {
  sessions: number;
  payments: number;
  paidCents: number;
  shifts: number;
  openShifts: number;
  firstAt: string | null;
  lastAt: string | null;
  /** Γιατί δεν επιτρέπεται (null = επιτρέπεται). */
  blocked: string | null;
};

function blockedReason(): string | null {
  return wrappSetupStatus().env === "production"
    ? "Η Wrapp είναι σε κανονική λειτουργία: οι πωλήσεις έχουν πραγματικές αποδείξεις στο myDATA και δεν διαγράφονται."
    : null;
}

export async function testSalesSummary(): Promise<TestSalesSummary> {
  const db = await getDb();
  const [s] = await db
    .select({ n: sql<number>`count(*)::int`, first: sql<string | null>`min(${schema.tableSessions.openedAt})::text`, last: sql<string | null>`max(${schema.tableSessions.openedAt})::text` })
    .from(schema.tableSessions);
  const [p] = await db.select({ n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${schema.payments.amountCents}), 0)::int` }).from(schema.payments);
  const [c] = await db
    .select({ n: sql<number>`count(*)::int`, open: sql<number>`count(*) filter (where ${schema.cashSessions.closedAt} is null)::int` })
    .from(schema.cashSessions);
  return {
    sessions: s.n,
    payments: p.n,
    paidCents: p.cents,
    shifts: c.n,
    openShifts: c.open,
    firstAt: s.first ? new Date(s.first).toISOString() : null,
    lastAt: s.last ? new Date(s.last).toISOString() : null,
    blocked: blockedReason(),
  };
}

export type WipeResult = { sessions: number; payments: number; paidCents: number; shifts: number; stockMovements: number; stamps: number; fiscalDocs: number };

export async function wipeTestSales(by: number, confirm: string): Promise<WipeResult> {
  const blocked = blockedReason();
  if (blocked) throw new Error(blocked);
  if (String(confirm ?? "").trim().toLocaleUpperCase("el") !== WIPE_CONFIRM) throw new Error(`Γράψε «${WIPE_CONFIRM}» για επιβεβαίωση`);
  // Τι υπάρχει (για το Ιστορικό): πριν από τη συναλλαγή (μία σύνδεση στη βάση του καταστήματος).
  const before = await testSalesSummary();
  const db = await getDb();
  const result = await db.transaction(async (tx) => {
    // Αποθήκη: οι κινήσεις των πωλήσεων (πώληση/ακύρωση) σβήνονται και οι ποσότητες γυρίζουν όπως ήταν.
    const moves = await tx
      .select({ ingredientId: schema.stockMovements.ingredientId, delta: sql<string>`sum(${schema.stockMovements.qtyDelta})`, n: sql<number>`count(*)::int` })
      .from(schema.stockMovements)
      .where(sql`${schema.stockMovements.refType} = 'order_item'`)
      .groupBy(schema.stockMovements.ingredientId);
    for (const m of moves) {
      await tx.execute(sql`update ${schema.ingredients} set stock_qty = ${schema.ingredients.stockQty} - ${m.delta}::numeric where ${schema.ingredients.id} = ${m.ingredientId}`);
    }
    await tx.delete(schema.stockMovements).where(sql`${schema.stockMovements.refType} = 'order_item'`);

    // Κάρτα πελάτη: σβήνονται οι σφραγίδες από πωλήσεις· μένουν μόνο οι χειροκίνητες. Επισκέψεις/σύνολα μηδενίζονται.
    const stamps = await tx.delete(schema.loyaltyStamps).where(isNotNull(schema.loyaltyStamps.sessionId)).returning({ id: schema.loyaltyStamps.id });
    await tx.execute(sql`
      update ${schema.customers} c set
        stamps = greatest(0, coalesce((select sum(delta) from ${schema.loyaltyStamps} s where s.customer_id = c.id), 0)),
        rewards_redeemed = 0, visits = 0, total_cents = 0, last_visit_at = null, updated_at = now()`);

    const fiscal = await tx.delete(schema.fiscalDocuments).returning({ id: schema.fiscalDocuments.id });
    await tx.delete(schema.orderItemModifiers);
    await tx.delete(schema.orderItems);
    await tx.delete(schema.orders);
    await tx.delete(schema.payments);
    await tx.delete(schema.tableSessions);
    await tx.delete(schema.cashSessions);
    // Παλιά στιγμιότυπα για το dashboard συνεταίρων (ξαναϋπολογίζονται από τα σωστά δεδομένα).
    await tx.delete(schema.statsSnapshots);
    const r: WipeResult = {
      sessions: before.sessions,
      payments: before.payments,
      paidCents: before.paidCents,
      shifts: before.shifts,
      stockMovements: moves.reduce((n, m) => n + m.n, 0),
      stamps: stamps.length,
      fiscalDocs: fiscal.length,
    };
    await audit(tx, by, "test_sales.wipe", "table_session", null, { ...r, from: before.firstAt, to: before.lastAt });
    return r;
  });
  emit({ type: "floor.changed" });
  emit({ type: "catalog.changed" });
  return result;
}
