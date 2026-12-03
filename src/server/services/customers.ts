/**
 * Πελάτες και κάρτα σφραγίδων. Οι κανόνες (δώρο, σφραγίδα, τηλέφωνο) είναι στο src/lib/loyalty.ts, κοινοί με το ταμείο.
 * GDPR: κρατάμε τα ελάχιστα (όνομα, κινητό, προαιρετικά email/διεύθυνση, μικρό όνομα και ημέρα/μήνα γενεθλίων παιδιού).
 * Marketing μόνο με ρητή συναίνεση (marketingConsent + consentAt). Η «Διαγραφή» ανωνυμοποιεί, ώστε οι πωλήσεις να μένουν σωστές.
 */
import { and, desc, eq, gte, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { DbLike } from "@/server/audit";
import { audit } from "@/server/audit";
import { DEFAULT_LOYALTY, daysUntilBirthday, earnsStamp, normalizePhone, type LoyaltySettings } from "@/lib/loyalty";
import type { CustomerKid } from "@/db/schema";
import { athensDayStart, todayAthens } from "./reports";
import { isDrinkCategory } from "./catalog";

const KEY = "loyalty";
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("el");
const searchKeyOf = (name: string, phone: string | null) => `${plain(name)} ${phone ?? ""}`.trim();

/* ----------------------------- Ρυθμίσεις ----------------------------- */

export async function getLoyaltySettings(db?: DbLike): Promise<LoyaltySettings> {
  const d = db ?? (await getDb());
  const row = await d.query.settings.findFirst({ where: eq(schema.settings.key, KEY) });
  return { ...DEFAULT_LOYALTY, ...((row?.value as Partial<LoyaltySettings>) ?? {}) };
}

export async function saveLoyaltySettings(patch: Partial<LoyaltySettings>): Promise<LoyaltySettings> {
  const db = await getDb();
  const v = { ...(await getLoyaltySettings(db)), ...patch };
  if (!Number.isInteger(v.stampsForReward) || v.stampsForReward < 2 || v.stampsForReward > 50) throw new Error("Οι σφραγίδες για δώρο πρέπει να είναι από 2 έως 50");
  if (!Number.isInteger(v.minSpendCents) || v.minSpendCents < 0) throw new Error("Μη έγκυρο ελάχιστο ποσό");
  if (!Number.isInteger(v.rewardMaxCents) || v.rewardMaxCents <= 0) throw new Error("Μη έγκυρη μέγιστη αξία δώρου");
  v.rewardLabel = String(v.rewardLabel ?? "").trim().slice(0, 140) || DEFAULT_LOYALTY.rewardLabel;
  v.rewardCategoryIds = v.rewardCategoryIds && v.rewardCategoryIds.length ? [...new Set(v.rewardCategoryIds.map(Number).filter((n) => n > 0))] : null;
  await db
    .insert(schema.settings)
    .values({ key: KEY, value: v })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: v, updatedAt: new Date() } });
  return v;
}

/** Οι κατηγορίες του δώρου: οι επιλεγμένες, ή αυτόματα καφέδες/ροφήματα και εισιτήρια. */
export async function rewardCategoryIds(db: DbLike, s: LoyaltySettings): Promise<number[]> {
  if (s.rewardCategoryIds?.length) return s.rewardCategoryIds;
  const cats = await db.query.categories.findMany({ where: eq(schema.categories.active, true) });
  return cats.filter((c) => c.ticket || isDrinkCategory(c.name)).map((c) => c.id);
}

/* ----------------------------- Πελάτες ----------------------------- */

export type CustomerInput = {
  id?: number;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  kids?: CustomerKid[] | null;
  marketingConsent?: boolean;
};

function cleanKids(kids: CustomerKid[] | null | undefined): CustomerKid[] | null {
  const out = (Array.isArray(kids) ? kids : [])
    .map((k) => ({ name: String(k?.name ?? "").trim().slice(0, 30), birthday: String(k?.birthday ?? "").trim() }))
    .filter((k) => k.name && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(k.birthday))
    .slice(0, 6);
  return out.length ? out : null;
}

export async function upsertCustomer(input: CustomerInput, employeeId: number | null) {
  const db = await getDb();
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) throw new Error("Γράψε όνομα πελάτη (τουλάχιστον 2 γράμματα)");
  const rawPhone = String(input.phone ?? "").trim();
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) throw new Error("Μη έγκυρο τηλέφωνο: γράψε 10 ψηφία (π.χ. 6912345678)");
  const email = String(input.email ?? "").trim().slice(0, 120) || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error("Μη έγκυρο email");
  const current = input.id ? await db.query.customers.findFirst({ where: eq(schema.customers.id, input.id) }) : null;
  if (input.id && !current) throw new Error("Ο πελάτης δεν βρέθηκε");
  if (phone) {
    const other = await db.query.customers.findFirst({ where: eq(schema.customers.phone, phone) });
    if (other && other.id !== input.id) throw new Error(`Το τηλέφωνο ανήκει ήδη στον πελάτη «${other.name}»`);
  }
  const consent = input.marketingConsent ?? current?.marketingConsent ?? false;
  const values = {
    name,
    phone,
    email,
    address: input.address === undefined ? (current?.address ?? null) : String(input.address ?? "").trim().slice(0, 200) || null,
    notes: input.notes === undefined ? (current?.notes ?? null) : String(input.notes ?? "").trim().slice(0, 300) || null,
    kids: input.kids === undefined ? (current?.kids ?? null) : cleanKids(input.kids),
    marketingConsent: consent,
    // Η ημερομηνία συναίνεσης κρατιέται ως απόδειξη· μηδενίζεται αν ανακληθεί.
    consentAt: consent ? (current?.marketingConsent ? current.consentAt : new Date()) : null,
    searchKey: searchKeyOf(name, phone),
    updatedAt: new Date(),
  };
  const [row] = current
    ? await db.update(schema.customers).set(values).where(eq(schema.customers.id, current.id)).returning()
    : await db.insert(schema.customers).values(values).returning();
  if (current?.marketingConsent !== row.marketingConsent) await audit(db, employeeId, "customer_consent", "customer", row.id, { consent: row.marketingConsent });
  return row;
}

/** Αναζήτηση στο ταμείο: ψηφία = τηλέφωνο, αλλιώς όνομα (χωρίς τόνους). */
export async function searchCustomers(q: string, limit = 8) {
  const db = await getDb();
  const text = plain(String(q ?? "").trim()).slice(0, 40);
  if (text.length < 2) return [];
  const digits = text.replace(/\D/g, "");
  const where = digits.length >= 3 && digits.length === text.replace(/[\s+-]/g, "").length ? ilike(schema.customers.phone, `%${digits}%`) : ilike(schema.customers.searchKey, `%${text}%`);
  const rows = await db.query.customers.findMany({ where: and(where, isNotNull(schema.customers.phone)), orderBy: [desc(schema.customers.lastVisitAt)], limit });
  return rows.map((c) => ({ id: c.id, name: c.name, phone: c.phone, stamps: c.stamps, visits: c.visits }));
}

/** Η «καρτέλα» στο ταμείο: σφραγίδες, τα συνηθισμένα του (με ένα πάτημα), γενέθλια παιδιών, διεύθυνση delivery. */
export async function customerCard(id: number) {
  const db = await getDb();
  const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, id) });
  if (!c || !c.phone) return null;
  const s = await getLoyaltySettings(db);
  const since = new Date(Date.now() - 180 * 86400000);
  const fav = await db
    .select({ productId: schema.orderItems.productId, n: sql<number>`sum(${schema.orderItems.qty})::int` })
    .from(schema.orderItems)
    .innerJoin(schema.tableSessions, eq(schema.tableSessions.id, schema.orderItems.sessionId))
    .where(and(eq(schema.tableSessions.customerId, id), eq(schema.tableSessions.status, "closed"), gte(schema.tableSessions.openedAt, since), sql`${schema.orderItems.status} <> 'voided'`, sql`${schema.orderItems.unitPriceCents} > 0`))
    .groupBy(schema.orderItems.productId)
    .orderBy(desc(sql`sum(${schema.orderItems.qty})`))
    .limit(4);
  const today = todayAthens();
  const birthdays = (c.kids ?? [])
    .map((k) => ({ name: k.name, inDays: daysUntilBirthday(k.birthday, today) }))
    .filter((k): k is { name: string; inDays: number } => k.inDays !== null && k.inDays <= 30)
    .sort((a, b) => a.inDays - b.inDays);
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    address: c.address,
    notes: c.notes,
    stamps: c.stamps,
    stampsForReward: s.stampsForReward,
    rewardReady: s.enabled && c.stamps >= s.stampsForReward,
    rewardLabel: s.rewardLabel,
    rewardMaxCents: s.rewardMaxCents,
    rewardCategoryIds: await rewardCategoryIds(db, s),
    visits: c.visits,
    favoriteProductIds: fav.map((f) => f.productId).filter((x): x is number => typeof x === "number"),
    birthdays,
    marketingConsent: c.marketingConsent,
  };
}
export type CustomerCard = NonNullable<Awaited<ReturnType<typeof customerCard>>>;

/* ----------------------------- Σφραγίδες ----------------------------- */

/**
 * Μετά από πληρωμή (μέσα στη συναλλαγή της): ενημερώνει επισκέψεις/τζίρο και δίνει σφραγίδα αν η αγορά φτάνει το
 * ελάχιστο ΚΑΙ ο πελάτης δεν πήρε ήδη σφραγίδα σήμερα. Επιστρέφει αν δόθηκε σφραγίδα και το νέο σύνολο.
 */
export async function recordPurchaseTx(tx: DbLike, input: { customerId: number; sessionId: number; paidCents: number; employeeId: number; now: Date }) {
  const s = await getLoyaltySettings(tx);
  const [c] = await tx.select().from(schema.customers).where(eq(schema.customers.id, input.customerId)).for("update");
  if (!c) throw new Error("Ο πελάτης δεν βρέθηκε");
  const dayStart = athensDayStart(todayAthens(input.now));
  const firstToday = !c.lastVisitAt || c.lastVisitAt < dayStart;
  const [already] = await tx
    .select({ id: schema.loyaltyStamps.id })
    .from(schema.loyaltyStamps)
    .where(and(eq(schema.loyaltyStamps.customerId, c.id), eq(schema.loyaltyStamps.reason, "visit"), gte(schema.loyaltyStamps.createdAt, dayStart)))
    .limit(1);
  const stamp = earnsStamp(input.paidCents, s) && !already;
  if (stamp) {
    await tx.insert(schema.loyaltyStamps).values({ customerId: c.id, sessionId: input.sessionId, delta: 1, reason: "visit", employeeId: input.employeeId, createdAt: input.now });
  }
  const [row] = await tx
    .update(schema.customers)
    .set({
      stamps: c.stamps + (stamp ? 1 : 0),
      visits: c.visits + (firstToday ? 1 : 0),
      totalCents: c.totalCents + Math.max(0, input.paidCents),
      lastVisitAt: input.now,
      updatedAt: input.now,
    })
    .where(eq(schema.customers.id, c.id))
    .returning({ stamps: schema.customers.stamps });
  return { stamped: stamp, stamps: row.stamps, stampsForReward: s.stampsForReward };
}

/** Εξαργύρωση δώρου (μέσα στη συναλλαγή της πώλησης): −Ν σφραγίδες. Ρίχνει σφάλμα αν δεν φτάνουν. */
export async function redeemRewardTx(tx: DbLike, input: { customerId: number; sessionId: number; employeeId: number; now: Date }) {
  const s = await getLoyaltySettings(tx);
  if (!s.enabled) throw new Error("Η κάρτα πελάτη είναι απενεργοποιημένη");
  const [c] = await tx.select().from(schema.customers).where(eq(schema.customers.id, input.customerId)).for("update");
  if (!c) throw new Error("Ο πελάτης δεν βρέθηκε");
  if (c.stamps < s.stampsForReward) throw new Error(`Ο πελάτης έχει ${c.stamps} από ${s.stampsForReward} σφραγίδες: δεν δικαιούται ακόμη δώρο`);
  await tx.insert(schema.loyaltyStamps).values({ customerId: c.id, sessionId: input.sessionId, delta: -s.stampsForReward, reason: "reward", employeeId: input.employeeId, createdAt: input.now });
  await tx
    .update(schema.customers)
    .set({ stamps: c.stamps - s.stampsForReward, rewardsRedeemed: c.rewardsRedeemed + 1, updatedAt: input.now })
    .where(eq(schema.customers.id, c.id));
}

/** Χειροκίνητη διόρθωση σφραγίδων από τη Διαχείριση (με αιτιολογία). */
export async function adjustStamps(customerId: number, delta: number, note: string, employeeId: number) {
  const db = await getDb();
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 50) throw new Error("Μη έγκυρη διόρθωση");
  if (!note.trim()) throw new Error("Γράψε αιτιολογία");
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(schema.customers).where(eq(schema.customers.id, customerId)).for("update");
    if (!c) throw new Error("Ο πελάτης δεν βρέθηκε");
    const stamps = Math.max(0, c.stamps + delta);
    await tx.insert(schema.loyaltyStamps).values({ customerId, delta: stamps - c.stamps, reason: "manual", note: note.trim().slice(0, 120), employeeId });
    await tx.update(schema.customers).set({ stamps, updatedAt: new Date() }).where(eq(schema.customers.id, customerId));
    return stamps;
  });
}

/* ----------------------------- Διαχείριση ----------------------------- */

export async function listCustomers(q = "", limit = 200) {
  const db = await getDb();
  const text = plain(q.trim()).slice(0, 40);
  const rows = await db.query.customers.findMany({
    where: and(isNotNull(schema.customers.phone), text ? or(ilike(schema.customers.searchKey, `%${text}%`), ilike(schema.customers.phone, `%${text.replace(/\D/g, "") || text}%`)) : undefined),
    orderBy: [desc(schema.customers.lastVisitAt), desc(schema.customers.id)],
    limit,
  });
  return rows;
}

/** CSV για εργαλεία marketing (π.χ. MailerLite): ΜΟΝΟ πελάτες με συναίνεση. */
export async function customersCsv(): Promise<string> {
  const db = await getDb();
  const rows = await db.query.customers.findMany({ where: and(eq(schema.customers.marketingConsent, true), isNotNull(schema.customers.phone)), orderBy: [desc(schema.customers.id)] });
  const esc = (v: unknown) => {
    const t = String(v ?? "");
    return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = ["name", "phone", "email", "visits", "stamps", "last_visit", "consent_at", "kids_birthdays"];
  const lines = rows.map((c) =>
    [c.name, c.phone ? `+30${c.phone}` : "", c.email ?? "", c.visits, c.stamps, c.lastVisitAt?.toISOString().slice(0, 10) ?? "", c.consentAt?.toISOString() ?? "", (c.kids ?? []).map((k) => `${k.name} ${k.birthday}`).join(" | ")]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}

/** «Διαγραφή» κατά GDPR: σβήνει τα προσωπικά στοιχεία· οι πωλήσεις μένουν (ανώνυμες) για τα φορολογικά. */
export async function anonymizeCustomer(id: number, employeeId: number) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx
      .update(schema.customers)
      .set({ name: "Διαγραμμένος πελάτης", phone: null, email: null, address: null, notes: null, kids: null, marketingConsent: false, consentAt: null, searchKey: "", updatedAt: new Date() })
      .where(eq(schema.customers.id, id));
    await tx.update(schema.tableSessions).set({ customerName: null, customerPhone: null, deliveryAddress: null }).where(eq(schema.tableSessions.customerId, id));
    await audit(tx, employeeId, "customer_erase", "customer", id, {});
  });
}

/** Τα ονόματα των ειδών (για τα «συνηθισμένα» στη Διαχείριση). */
export async function productNames(ids: number[]) {
  if (!ids.length) return new Map<number, string>();
  const db = await getDb();
  const rows = await db.select({ id: schema.products.id, name: schema.products.name }).from(schema.products).where(inArray(schema.products.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}
