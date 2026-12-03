/**
 * Πελάτες τιμολογίων (επιχειρήσεις με ΑΦΜ). Τα στοιχεία που ζητά το myDATA/Wrapp για τον αγοραστή:
 * επωνυμία, ΑΦΜ, οδός, αριθμός, Τ.Κ., πόλη (και προαιρετικά email για το PDF).
 * Αναζήτηση ΑΦΜ: πρώτα στη βάση μας, μετά στο μητρώο μέσω Wrapp (αν είναι ρυθμισμένη).
 */
import { desc, eq, ilike, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audit } from "@/server/audit";
import { normalizeAfm, normalizePostal, validAfm } from "@/lib/afm";
import { wrappConfig, wrappVatSearch } from "@/server/fiscal/wrapp";

export type InvoiceParty = {
  id: number;
  vat: string;
  countryCode: string;
  name: string;
  street: string;
  number: string;
  city: string;
  postalCode: string;
  email: string | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const t = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

function dto(r: typeof schema.invoiceParties.$inferSelect): InvoiceParty {
  return { id: r.id, vat: r.vat, countryCode: r.countryCode, name: r.name, street: r.street, number: r.number, city: r.city, postalCode: r.postalCode, email: r.email };
}

export async function getInvoiceParty(id: number): Promise<InvoiceParty | null> {
  const db = await getDb();
  const r = await db.query.invoiceParties.findFirst({ where: eq(schema.invoiceParties.id, id) });
  return r ? dto(r) : null;
}

/** Αναζήτηση με ΑΦΜ (αρχή) ή επωνυμία. Χωρίς κείμενο: οι πιο πρόσφατοι. */
export async function searchInvoiceParties(q: string, limit = 8): Promise<InvoiceParty[]> {
  const db = await getDb();
  const s = t(q, 60);
  const digits = normalizeAfm(s);
  const rows = await db.query.invoiceParties.findMany({
    where: !s ? undefined : digits.length >= 3 && /^\d+$/.test(digits) ? sql`${schema.invoiceParties.vat} like ${digits + "%"}` : ilike(schema.invoiceParties.name, `%${s}%`),
    orderBy: [desc(sql`coalesce(${schema.invoiceParties.lastUsedAt}, ${schema.invoiceParties.createdAt})`)],
    limit,
  });
  return rows.map(dto);
}

export type InvoicePartyInput = { id?: number; vat: string; name: string; street: string; number: string; city: string; postalCode: string; email?: string | null };

/** Νέος ή αλλαγή (ίδιος ΑΦΜ = ίδιος πελάτης: ενημερώνεται). */
export async function upsertInvoiceParty(input: InvoicePartyInput, by: number): Promise<InvoiceParty> {
  const db = await getDb();
  const vat = normalizeAfm(input.vat);
  if (!validAfm(vat)) throw new Error("Ο ΑΦΜ δεν είναι έγκυρος (9 ψηφία, λάθος ψηφίο ελέγχου). Έλεγξέ τον ξανά.");
  const values = {
    vat,
    countryCode: "GR",
    name: t(input.name, 160),
    street: t(input.street, 120),
    number: t(input.number, 20),
    city: t(input.city, 80),
    postalCode: normalizePostal(input.postalCode),
    email: t(input.email, 120).toLowerCase() || null,
    updatedAt: new Date(),
  };
  if (values.name.length < 2) throw new Error("Γράψε την επωνυμία της επιχείρησης");
  if (values.street.length < 2) throw new Error("Γράψε την οδό");
  if (!values.number) throw new Error("Γράψε τον αριθμό της διεύθυνσης (ή «0» αν δεν έχει)");
  if (values.city.length < 2) throw new Error("Γράψε την πόλη");
  if (!/^\d{5}$/.test(values.postalCode)) throw new Error("Ο Τ.Κ. πρέπει να έχει 5 ψηφία");
  if (values.email && !EMAIL.test(values.email)) throw new Error("Μη έγκυρο email");
  const [row] = await db
    .insert(schema.invoiceParties)
    .values(values)
    .onConflictDoUpdate({ target: [schema.invoiceParties.countryCode, schema.invoiceParties.vat], set: values })
    .returning();
  await audit(db, by, "invoice_party.save", "invoice_party", row.id, { vat, name: values.name });
  return dto(row);
}

export type AfmLookup = { source: "saved"; party: InvoiceParty } | { source: "registry"; data: Omit<InvoicePartyInput, "id"> } | { source: "none"; reason: string };

/** ΑΦΜ → στοιχεία: αποθηκευμένος πελάτης, ή μητρώο μέσω Wrapp (δεν αποθηκεύεται μέχρι να το επιβεβαιώσει ο ταμίας). */
export async function lookupAfm(raw: string): Promise<AfmLookup> {
  const vat = normalizeAfm(raw);
  if (!validAfm(vat)) return { source: "none", reason: "Ο ΑΦΜ δεν είναι έγκυρος (λάθος ψηφίο ελέγχου)." };
  const db = await getDb();
  const saved = await db.query.invoiceParties.findFirst({ where: eq(schema.invoiceParties.vat, vat) });
  if (saved) return { source: "saved", party: dto(saved) };
  const cfg = wrappConfig();
  if (!cfg) return { source: "none", reason: "Η αυτόματη αναζήτηση θέλει σύνδεση Wrapp: συμπλήρωσε τα στοιχεία με το χέρι." };
  try {
    const r = await wrappVatSearch(cfg, vat);
    if (!r) return { source: "none", reason: "Ο ΑΦΜ δεν βρέθηκε στο μητρώο. Έλεγξέ τον ή συμπλήρωσε τα στοιχεία με το χέρι." };
    return { source: "registry", data: { vat, name: r.name, street: r.street, number: r.number, city: r.city, postalCode: r.postalCode, email: null } };
  } catch (e) {
    return { source: "none", reason: `${e instanceof Error ? e.message : "Η αναζήτηση απέτυχε"}. Συμπλήρωσε τα στοιχεία με το χέρι.` };
  }
}

export async function touchInvoiceParty(id: number) {
  const db = await getDb();
  await db.update(schema.invoiceParties).set({ lastUsedAt: new Date() }).where(eq(schema.invoiceParties.id, id));
}
