/**
 * Παραγγελία πελάτη από QR (take away / παραλαβή από το ταμείο).
 * Ο πελάτης βλέπει το μενού, παραγγέλνει, παίρνει κωδικό παραλαβής και σελίδα κατάστασης.
 * Η πληρωμή γίνεται στο ταμείο κατά την παραλαβή (Φάση 1).
 */
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { emit } from "@/server/events";
import { getMenu } from "./catalog";
import { openSession, sendRound, type CartLine } from "./ordering";
import { getSessionDetail, lineTotalCents } from "./billing";
import { athensDayStart, todayAthens } from "./reports";
import { getSettings } from "./settings";

export const QR_EMPLOYEE_NAME = "Πελάτης QR";
const MAX_LINES = 30;
const MAX_QTY = 20;

/** Ο «υπάλληλος συστήματος» στον οποίο χρεώνονται οι παραγγελίες QR. Ανενεργός, δεν μπορεί να συνδεθεί. */
export async function getQrEmployeeId(): Promise<number> {
  const db = await getDb();
  const existing = await db.query.employees.findFirst({ where: eq(schema.employees.name, QR_EMPLOYEE_NAME) });
  if (existing) return existing.id;
  const [row] = await db
    .insert(schema.employees)
    .values({ name: QR_EMPLOYEE_NAME, role: "waiter", pinHash: `system:${randomBytes(16).toString("hex")}`, active: false })
    .returning();
  return row.id;
}

/** Μενού για τη δημόσια σελίδα: μόνο διαθέσιμα είδη, χωρίς κατηγορίες που έμειναν άδειες. */
export async function getPublicMenu() {
  const menu = await getMenu();
  return menu
    // Χωρίς τα συστατικά των συνταγών (εσωτερικά ονόματα, συσκευασίες).
    .map((c) => ({ ...c, products: c.products.filter((p) => p.available).map((p) => ({ ...p, ingredients: [] as string[] })) }))
    .filter((c) => c.products.length > 0);
}

async function nextPickupCode(): Promise<string> {
  const db = await getDb();
  const start = athensDayStart(todayAthens());
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.tableSessions)
    .where(and(eq(schema.tableSessions.source, "qr"), gte(schema.tableSessions.openedAt, start)));
  return String((n ?? 0) + 1).padStart(3, "0");
}

export type QrOrderInput = {
  /** Το τραπέζι του QR (από το ?t= του συνδέσμου). null/χωρίς = παραγγελία για πακέτο. */
  tableId?: number | null;
  customerName: string;
  customerPhone?: string | null;
  notes?: string | null;
  lines: CartLine[];
};

export async function placeQrOrder(input: QrOrderInput) {
  const name = (input.customerName ?? "").trim();
  if (name.length < 2 || name.length > 40) throw new Error("Δώσε το όνομά σου (2–40 χαρακτήρες)");
  const phone = (input.customerPhone ?? "").replace(/\s+/g, "").trim();
  if (phone && !/^\+?\d{10,14}$/.test(phone)) throw new Error("Μη έγκυρο τηλέφωνο");
  const lines = (input.lines ?? []).filter((l) => l.qty > 0);
  if (!lines.length) throw new Error("Το καλάθι είναι άδειο");
  if (lines.length > MAX_LINES) throw new Error("Πάρα πολλά είδη σε μία παραγγελία");
  if (lines.some((l) => l.qty > MAX_QTY)) throw new Error(`Έως ${MAX_QTY} τεμάχια ανά είδος`);

  const db = await getDb();
  const [table, settings] = await Promise.all([input.tableId ? getQrTable(input.tableId) : Promise.resolve(null), getSettings()]);
  if (!settings.qrOrdering) throw new Error("Οι παραγγελίες από το κινητό δεν είναι διαθέσιμες. Παράγγειλε στο ταμείο.");
  if (input.tableId && !table) throw new Error("Το τραπέζι του QR δεν βρέθηκε. Σκάναρε ξανά το QR του τραπεζιού.");
  const employeeId = await getQrEmployeeId();
  const code = await nextPickupCode();
  const token = randomBytes(18).toString("base64url");
  // Κάθε παραγγελία QR είναι δικός της λογαριασμός (ακόμη κι από το ίδιο τραπέζι): άλλος πελάτης, άλλη πληρωμή.
  // Με τραπέζι τα ροφήματα τυπώνονται στο μπαρ του χώρου του και η παραγγελία πάει στο ταμείο που έχει αναλάβει τον χώρο.
  const session = table
    ? (
        await db
          .insert(schema.tableSessions)
          .values({ tableId: table.id, orderType: "dine_in", label: `#${code} ${name}`, openedBy: employeeId })
          .returning()
      )[0]
    : await openSession({ orderType: "takeaway", label: `#${code} ${name}` }, employeeId);
  await db
    .update(schema.tableSessions)
    .set({ source: "qr", publicToken: token, pickupCode: code, customerName: name, customerPhone: phone || null })
    .where(eq(schema.tableSessions.id, session.id));
  try {
    await sendRound(
      session.id,
      lines.map((l) => ({ productId: l.productId, qty: Math.min(MAX_QTY, Math.round(l.qty)), modifierIds: l.modifierIds ?? [], notes: l.notes?.slice(0, 120) ?? null, course: 1 })),
      employeeId,
      input.notes?.trim().slice(0, 200) || null,
      // «Τύπωμα μετά την πληρωμή»: η κουζίνα τη βλέπει μόλις εξοφληθεί στο ταμείο.
      { hold: settings.qrPrintAfterPayment },
    );
  } catch (e) {
    // Άκυρη παραγγελία: ακυρώνουμε τη συνεδρία που ανοίξαμε για να μη μείνει ορφανή.
    await db.update(schema.tableSessions).set({ status: "cancelled", closedAt: new Date() }).where(eq(schema.tableSessions.id, session.id));
    emit({ type: "floor.changed" });
    throw e;
  }
  return { sessionId: session.id, token, code };
}

/** Το τραπέζι ενός QR, μόνο αν είναι ενεργό και ο χώρος του ενεργός. */
export async function getQrTable(tableId: number) {
  if (!Number.isInteger(tableId) || tableId <= 0) return null;
  const db = await getDb();
  const t = await db.query.tables.findFirst({ where: eq(schema.tables.id, tableId), with: { area: true } });
  if (!t || !t.active || !t.area?.active) return null;
  return { id: t.id, name: t.name, areaId: t.areaId, areaName: t.area.name };
}

export type PublicOrderStatus = "received" | "preparing" | "ready" | "picked_up" | "done" | "cancelled";

export type PublicOrder = {
  code: string;
  customerName: string;
  status: PublicOrderStatus;
  createdAt: string;
  readyAt: string | null;
  items: { name: string; qty: number; modifiers: string[]; notes: string | null; status: string; lineTotalCents: number }[];
  totalCents: number;
  paid: boolean;
  /** Ο βομβητής που πήρε ο πελάτης όταν πλήρωσε στο ταμείο (null πριν την πληρωμή). */
  buzzerNo: number | null;
  /** Η κουζίνα ξεκινά μόλις πληρωθεί στο ταμείο (κρατημένη παραγγελία, ακόμη απλήρωτη). */
  waitingPayment: boolean;
  venueName?: string;
};

/** Μετά από τόσες ώρες μια πληρωμένη παραγγελία θεωρείται ολοκληρωμένη ακόμη κι αν κανείς δεν πάτησε «Έτοιμο»/«Παραδόθηκε». */
const STALE_DONE_MS = 3 * 60 * 60 * 1000;
/** Πίνακας παραλαβών: μια έτοιμη παραγγελία μένει τόσο· μια παραγγελία που δεν έγινε ποτέ «έτοιμη» φεύγει μετά από STALE_PREPARING_MS. */
const READY_VISIBLE_MS = 20 * 60 * 1000;
const STALE_PREPARING_MS = 2 * 60 * 60 * 1000;

/**
 * Η κατάσταση που βλέπει ο πελάτης. Η ετοιμασία είναι ανεξάρτητη από την πληρωμή: στη ροή self-service
 * η παραγγελία πληρώνεται (κλείνει) ΠΡΙΝ ετοιμαστεί, άρα «κλειστή» δεν σημαίνει «παραδόθηκε».
 */
export function statusOf(s: { status: string; readyAt: Date | null; pickedUpAt: Date | null; closedAt?: Date | null; items: { status: string }[] }): PublicOrderStatus {
  if (s.status === "cancelled") return "cancelled";
  const closed = s.status === "closed";
  if (s.pickedUpAt) return closed ? "done" : "picked_up";
  const live = s.items.filter((i) => i.status !== "voided");
  if (closed && (!live.length || live.every((i) => i.status === "served"))) return "done";
  if (closed && s.closedAt && Date.now() - s.closedAt.getTime() > STALE_DONE_MS) return "done";
  if (live.length && live.every((i) => i.status === "ready" || i.status === "served")) return "ready";
  if (live.some((i) => i.status === "preparing" || i.status === "ready")) return "preparing";
  return "received";
}

/** Κατάσταση παραγγελίας για τον πελάτη (χωρίς εσωτερικά στοιχεία). */
export async function getPublicOrder(token: string): Promise<PublicOrder | null> {
  if (!token || token.length > 64) return null;
  const db = await getDb();
  const s = await db.query.tableSessions.findFirst({
    where: eq(schema.tableSessions.publicToken, token),
    with: { items: { orderBy: [asc(schema.orderItems.id)], with: { modifiers: true } }, payments: true, orders: { columns: { held: true } } },
  });
  if (!s) return null;
  const live = s.items.filter((i) => i.status !== "voided");
  const total = live.reduce((n, i) => n + lineTotalCents(i), 0) - s.discountCents;
  const paid = s.payments.reduce((n, p) => n + p.amountCents, 0);
  return {
    code: s.pickupCode ?? String(s.id),
    customerName: s.customerName ?? "",
    status: statusOf(s),
    createdAt: s.openedAt.toISOString(),
    readyAt: s.readyAt?.toISOString() ?? null,
    items: live.map((i) => ({
      name: i.nameSnapshot,
      qty: i.qty,
      modifiers: i.modifiers.map((m) => m.nameSnapshot),
      notes: i.notes,
      status: i.status,
      lineTotalCents: lineTotalCents(i),
    })),
    totalCents: Math.max(0, total),
    paid: paid >= total && total > 0,
    buzzerNo: s.buzzerNo,
    waitingPayment: s.status !== "closed" && s.status !== "cancelled" && s.orders.some((o) => o.held),
  };
}

export async function getSessionIdForToken(token: string): Promise<number | null> {
  const db = await getDb();
  const s = await db.query.tableSessions.findFirst({ where: eq(schema.tableSessions.publicToken, token), columns: { id: true } });
  return s?.id ?? null;
}

/**
 * Ο πίνακας παραλαβών (οθόνη/TV): παραγγελίες της ημέρας που δεν έχουν παραδοθεί —
 * παραγγελίες QR και πωλήσεις ταμείου με βομβητή, πληρωμένες ή όχι.
 * Οι έτοιμες μένουν 20 λεπτά· ό,τι δεν έγινε ποτέ «έτοιμο» φεύγει μετά από 2 ώρες.
 */
export async function listPickupBoard() {
  const db = await getDb();
  const start = athensDayStart(todayAthens());
  const rows = await db.query.tableSessions.findMany({
    where: and(
      gte(schema.tableSessions.openedAt, start),
      ne(schema.tableSessions.status, "cancelled"),
      isNull(schema.tableSessions.pickedUpAt),
      or(eq(schema.tableSessions.source, "qr"), isNotNull(schema.tableSessions.buzzerNo)),
    ),
    orderBy: [asc(schema.tableSessions.openedAt)],
    with: { items: true, orders: { columns: { held: true } } },
  });
  const now = Date.now();
  return rows
    // Κρατημένη απλήρωτη παραγγελία: δεν «ετοιμάζεται» ακόμη, άρα δεν μπαίνει στον πίνακα.
    .filter((s) => !(s.status !== "closed" && s.orders.some((o) => o.held)))
    .map((s) => ({
      sessionId: s.id,
      code: s.pickupCode ?? String(s.id),
      buzzerNo: s.buzzerNo,
      customerName: s.customerName ?? "",
      status: statusOf(s),
      paid: s.status === "closed",
      openedAt: s.openedAt.toISOString(),
      readyAt: s.readyAt?.toISOString() ?? null,
      itemCount: s.items.filter((i) => i.status !== "voided").reduce((n, i) => n + i.qty, 0),
    }))
    .filter((r) => r.status === "received" || r.status === "preparing" || r.status === "ready")
    .filter((r) =>
      r.status === "ready" ? now - new Date(r.readyAt ?? r.openedAt).getTime() <= READY_VISIBLE_MS : now - new Date(r.openedAt).getTime() <= STALE_PREPARING_MS,
    );
}

/** Έτοιμες παραγγελίες (QR / ταμείου) που περιμένουν τον πελάτη: για τη λωρίδα «προς παράδοση» σε κουζίνα/μπαρ και ταμείο. */
export async function listReadyForPickup() {
  const db = await getDb();
  const start = athensDayStart(todayAthens());
  const since = new Date(Date.now() - 45 * 60 * 1000);
  const rows = await db.query.tableSessions.findMany({
    where: and(
      gte(schema.tableSessions.openedAt, start),
      ne(schema.tableSessions.status, "cancelled"),
      isNull(schema.tableSessions.pickedUpAt),
      gte(schema.tableSessions.readyAt, since),
      inArray(schema.tableSessions.source, ["qr", "till"]),
    ),
    orderBy: [asc(schema.tableSessions.readyAt)],
  });
  return rows.map((s) => ({
    sessionId: s.id,
    buzzerNo: s.buzzerNo,
    code: s.pickupCode,
    customerName: s.customerName ?? "",
    name: s.buzzerNo ? `Βομβητής ${s.buzzerNo}` : s.pickupCode ? `#${s.pickupCode}` : s.customerName || s.label || `#${s.id}`,
    readyAt: s.readyAt!.toISOString(),
    paid: s.status === "closed",
  }));
}

/** Το ταμείο σημειώνει ότι ο πελάτης παρέλαβε (και σερβιρίστηκαν τα είδη). */
export async function markPickedUp(sessionId: number) {
  const db = await getDb();
  await db
    .update(schema.orderItems)
    .set({ status: "served", servedAt: new Date() })
    .where(and(eq(schema.orderItems.sessionId, sessionId), inArray(schema.orderItems.status, ["sent", "preparing", "ready"])));
  await db.update(schema.tableSessions).set({ pickedUpAt: new Date() }).where(eq(schema.tableSessions.id, sessionId));
  emit({ type: "session.changed", sessionId });
  emit({ type: "kds.changed" });
  emit({ type: "floor.changed" });
}

/** Πρόσφατες παραγγελίες QR για το back-office. */
export async function listRecentQrOrders(limit = 50) {
  const db = await getDb();
  const rows = await db.query.tableSessions.findMany({
    where: eq(schema.tableSessions.source, "qr"),
    orderBy: [desc(schema.tableSessions.id)],
    limit,
    with: { items: { with: { modifiers: true } }, payments: true },
  });
  return rows.map((s) => ({
    sessionId: s.id,
    code: s.pickupCode ?? String(s.id),
    customerName: s.customerName ?? "",
    customerPhone: s.customerPhone,
    status: statusOf(s),
    openedAt: s.openedAt,
    totalCents: s.items.filter((i) => i.status !== "voided").reduce((n, i) => n + lineTotalCents(i), 0) - s.discountCents,
  }));
}

export { getSessionDetail };
