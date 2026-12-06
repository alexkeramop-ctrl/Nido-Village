/**
 * Αποδείξεις μέσω Wrapp (ΥΠΑΗΕΣ): τι εκδίδεται, πότε, και τι γίνεται όταν κάτι αποτύχει.
 *
 * Ροή για κάθε εξοφλημένη πώληση (όταν είναι ενεργή η Wrapp στις Ρυθμίσεις):
 *  1. Γράφεται ΠΡΩΤΑ μια εγγραφή fiscal_documents «pending_provider» με δικό μας μοναδικό external_id και το σώμα της
 *     απόδειξης. Έτσι τίποτα δεν χάνεται, ακόμη κι αν πέσει το δίκτυο ή ο server στη μέση.
 *  2. Καλείται η Wrapp. Αν απαντήσει: «issued» (ΜΑΡΚ/UID/QR) ή «pending_provider» (ξαναρωτάμε με το id της).
 *  3. Αν αποτύχει: «failed» με το μήνυμα. Η επανάληψη (αυτόματα μετά από επόμενη πώληση ή με κουμπί):
 *     - αν δεν ξέρουμε αν εκδόθηκε (δίκτυο/5xx): ρωτάμε πρώτα με το ίδιο external_id και ξαναστέλνουμε με το ΙΔΙΟ
 *       → η Wrapp αρνείται διπλό external_id, άρα ΠΟΤΕ δύο αποδείξεις για μία πώληση·
 *     - αν απορρίφθηκε (λάθος στοιχεία, myDATA): νέο external_id στην επόμενη προσπάθεια, αφού διορθωθεί η αιτία.
 */
import { plasticFeeOf, type PlasticFee } from "@/lib/plastic-fee";
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { DbLike } from "@/server/audit";
import { decryptPin, encryptPin } from "@/server/pin";
import { WrappError, setWrappJwtStore, wrappConfig, wrappFindInvoice, wrappIssueInvoice, type WrappInvoice } from "@/server/fiscal/wrapp";
import {
  CLASSIFICATION_CATEGORIES,
  INVOICE_TYPES,
  ReceiptBuildError,
  buildWrappReceipt,
  type ClassificationCategory,
  type InvoiceType,
  type ReceiptLineIn,
  type WrappInvoiceBody,
} from "@/server/fiscal/wrapp-receipt";
import type { InvoiceParty } from "./invoice-parties";

export type WrappSettings = {
  /** Έκδοση αποδείξεων από το ταμείο μέσω Wrapp. */
  enabled: boolean;
  /** Βιβλίο «Απόδειξη Λιανικής Πώλησης» (11.1). */
  receiptBookId: string | null;
  /** Βιβλίο «Πιστωτικό Στοιχείο Λιανικής» (11.4), για επιστροφές. */
  creditBookId: string | null;
  branchId: string | null;
  /** Χαρακτηρισμός εσόδων (ο λογιστής επιβεβαιώνει): 1_1 εμπορεύματα, 1_2 προϊόντα (παρασκευή), 1_3 υπηρεσίες. */
  classificationCategory: ClassificationCategory;
  /** Βιβλίο τιμολογίων σε επιχειρήσεις: «Τιμολόγιο Πώλησης» (1.1) ή «Παροχής Υπηρεσιών» (2.1), όπως το όρισε ο λογιστής στη Wrapp. */
  invoiceBookId: string | null;
  /** Ο τύπος του βιβλίου τιμολογίων (από τη Wrapp). */
  invoiceType: InvoiceType | null;
};

export const DEFAULT_WRAPP_SETTINGS: WrappSettings = {
  enabled: false,
  receiptBookId: null,
  creditBookId: null,
  branchId: null,
  classificationCategory: "category1_2",
  invoiceBookId: null,
  invoiceType: null,
};

const KEY = "wrapp";
const JWT_KEY = "wrapp_jwt";

export async function getWrappSettings(db?: DbLike): Promise<WrappSettings> {
  const d = db ?? (await getDb());
  const row = await d.query.settings.findFirst({ where: eq(schema.settings.key, KEY) });
  return { ...DEFAULT_WRAPP_SETTINGS, ...((row?.value as Partial<WrappSettings>) ?? {}) };
}

export async function saveWrappSettings(patch: Partial<WrappSettings>): Promise<WrappSettings> {
  const db = await getDb();
  const value = { ...(await getWrappSettings(db)), ...patch };
  if (!CLASSIFICATION_CATEGORIES.includes(value.classificationCategory)) throw new Error("Μη έγκυρος χαρακτηρισμός εσόδων");
  if (value.enabled && !value.receiptBookId) throw new Error("Διάλεξε βιβλίο «Απόδειξη Λιανικής Πώλησης» (11.1) πριν ενεργοποιήσεις την έκδοση.");
  if (value.enabled && !wrappConfig()) throw new Error("Δεν έχουν οριστεί τα στοιχεία της Wrapp στο Cloudflare (WRAPP_API_KEY, WRAPP_EMAIL).");
  if (!value.invoiceBookId) value.invoiceType = null;
  else if (!value.invoiceType || !(value.invoiceType in INVOICE_TYPES)) throw new Error("Το βιβλίο τιμολογίων πρέπει να είναι «Τιμολόγιο Πώλησης» (1.1) ή «Τιμολόγιο Παροχής Υπηρεσιών» (2.1).");
  await db
    .insert(schema.settings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
  return value;
}

/** Εκδίδονται αποδείξεις μέσω Wrapp από το ταμείο; */
export async function fiscalActive(db?: DbLike): Promise<boolean> {
  if (!wrappConfig()) return false;
  const s = await getWrappSettings(db);
  return s.enabled && !!s.receiptBookId;
}

/** Βγαίνουν τιμολόγια από το ταμείο; (Wrapp ενεργή + βιβλίο τιμολογίων) */
export async function invoicesActive(db?: DbLike): Promise<InvoiceType | null> {
  if (!(await fiscalActive(db))) return null;
  const s = await getWrappSettings(db);
  return s.invoiceBookId && s.invoiceType ? s.invoiceType : null;
}

/* ----------------------------- JWT στη βάση ----------------------------- */

// Το JWT της Wrapp ισχύει 24 ώρες· κρατιέται κρυπτογραφημένο ώστε να μη γίνεται νέα σύνδεση σε κάθε κρύα εκκίνηση.
setWrappJwtStore({
  async load(forKey) {
    const db = await getDb();
    const row = await db.query.settings.findFirst({ where: eq(schema.settings.key, JWT_KEY) });
    const v = row?.value as { forKey?: string; token?: string; until?: number } | undefined;
    if (!v || v.forKey !== forKey || !v.token || !v.until) return null;
    const jwt = decryptPin(v.token);
    return jwt ? { jwt, until: v.until } : null;
  },
  async save(forKey, jwt, until) {
    const db = await getDb();
    const value = { forKey, token: encryptPin(jwt), until };
    await db
      .insert(schema.settings)
      .values({ key: JWT_KEY, value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
  },
});

/* ----------------------------- Έκδοση ----------------------------- */

export type ReceiptSource = {
  sessionId: number;
  registerId: number | null;
  lines: ReceiptLineIn[];
  discountCents: number;
  payments: { method: string; amountCents: number }[];
  /** Τιμολόγιο σε επιχείρηση αντί για απόδειξη. */
  party?: InvoiceParty | null;
  /** Εισφορά πλαστικών του λογαριασμού (ν. 4736/2020). */
  plasticFee?: PlasticFee | null;
};

type FiscalRow = typeof schema.fiscalDocuments.$inferSelect;
type Payload = { request?: WrappInvoiceBody; response?: WrappInvoice; uncertain?: boolean; warning?: string | null };

const newExternalId = (sessionId: number) => `nido-${sessionId}-${randomBytes(5).toString("hex")}`;
const DOC_KINDS = ["receipt_11_1", "invoice"] as const;

/** Το σώμα για τη Wrapp με τις τρέχουσες ρυθμίσεις: απόδειξη 11.1 ή, με αγοραστή, τιμολόγιο 1.1/2.1. */
function buildFor(src: ReceiptSource, settings: WrappSettings, externalId: string): WrappInvoiceBody {
  const p = src.party ?? null;
  if (p && (!settings.invoiceBookId || !settings.invoiceType)) throw new ReceiptBuildError("Δεν έχει οριστεί βιβλίο τιμολογίων (Ρυθμίσεις → Wrapp).");
  if (!p && !settings.receiptBookId) throw new ReceiptBuildError("Δεν έχει οριστεί βιβλίο αποδείξεων 11.1 (Ρυθμίσεις → Wrapp).");
  return buildWrappReceipt({
    lines: src.lines,
    discountCents: src.discountCents,
    payments: src.payments,
    billingBookId: p ? settings.invoiceBookId! : settings.receiptBookId!,
    branchId: settings.branchId,
    externalId,
    classificationCategory: settings.classificationCategory,
    plasticFee: src.plasticFee ?? null,
    invoice: p
      ? {
          type: settings.invoiceType!,
          counterpart: { name: p.name, country_code: p.countryCode || "GR", vat: p.vat, city: p.city, street: p.street, number: p.number, postal_code: p.postalCode, ...(p.email ? { email: p.email } : {}) },
          emails: p.email ? [p.email] : [],
        }
      : null,
  });
}

/**
 * Η απόδειξη μιας εξοφλημένης πώλησης. Ιδεοδύναμη: αν υπάρχει ήδη εγγραφή για τη συνεδρία, δεν φτιάχνεται δεύτερη
 * (αν δεν έχει εκδοθεί, γίνεται νέα προσπάθεια).
 */
export async function issueWrappReceipt(src: ReceiptSource): Promise<FiscalRow> {
  const db = await getDb();
  const existing = await db.query.fiscalDocuments.findFirst({
    where: and(eq(schema.fiscalDocuments.sessionId, src.sessionId), inArray(schema.fiscalDocuments.kind, [...DOC_KINDS]), eq(schema.fiscalDocuments.provider, "wrapp")),
  });
  if (existing) return existing.status === "issued" ? existing : retryReceipt(existing.id);
  const settings = await getWrappSettings(db);
  const externalId = newExternalId(src.sessionId);
  let request: WrappInvoiceBody | null = null;
  let buildError: string | null = null;
  try {
    request = buildFor(src, settings, externalId);
  } catch (e) {
    if (!(e instanceof ReceiptBuildError)) throw e;
    buildError = e.message;
  }
  const [row] = await db
    .insert(schema.fiscalDocuments)
    .values({
      sessionId: src.sessionId,
      kind: src.party ? "invoice" : "receipt_11_1",
      provider: "wrapp",
      status: buildError ? "failed" : "pending_provider",
      error: buildError,
      externalId,
      registerId: src.registerId,
      payload: { request: request ?? undefined } satisfies Payload,
    })
    .returning();
  if (!request) return row;
  return attempt(row, request, false);
}

async function update(id: number, set: Partial<typeof schema.fiscalDocuments.$inferInsert>): Promise<FiscalRow> {
  const db = await getDb();
  const [row] = await db
    .update(schema.fiscalDocuments)
    .set({ ...set, attempts: sql`${schema.fiscalDocuments.attempts} + 1` })
    .where(eq(schema.fiscalDocuments.id, id))
    .returning();
  return row;
}

function issuedFields(inv: WrappInvoice, request: WrappInvoiceBody) {
  return {
    status: inv.pending ? ("pending_provider" as const) : ("issued" as const),
    providerRef: inv.id,
    series: inv.series,
    number: inv.num !== null ? String(inv.num) : null,
    mark: inv.mark,
    uid: inv.uid,
    qrUrl: inv.qrUrl,
    error: null,
    issuedAt: inv.pending ? null : new Date(),
    payload: { request, response: inv, warning: inv.billingWarning } satisfies Payload,
  };
}

/** Μία προσπάθεια έκδοσης με το συγκεκριμένο σώμα. checkFirst: ρωτά πρώτα αν υπάρχει ήδη με αυτό το external_id. */
async function attempt(row: FiscalRow, request: WrappInvoiceBody, checkFirst: boolean): Promise<FiscalRow> {
  const cfg = wrappConfig();
  if (!cfg) return update(row.id, { status: "failed", error: "Δεν έχουν οριστεί τα στοιχεία της Wrapp (WRAPP_API_KEY, WRAPP_EMAIL)." });
  try {
    let inv: WrappInvoice | null = checkFirst ? await wrappFindInvoice(cfg, request.external_id) : null;
    if (!inv) {
      try {
        inv = await wrappIssueInvoice(cfg, request);
      } catch (e) {
        // Υπάρχει ήδη (π.χ. η προηγούμενη κλήση έφτασε αλλά χάθηκε η απάντηση): το διαβάζουμε.
        if (e instanceof WrappError && e.code === "external_id_taken") inv = await wrappFindInvoice(cfg, request.external_id);
        else throw e;
      }
    }
    if (!inv) return update(row.id, { status: "failed", error: "Η Wrapp δεν βρήκε την απόδειξη. Δοκίμασε ξανά.", payload: { request, uncertain: false } });
    return update(row.id, { ...issuedFields(inv, request), externalId: request.external_id });
  } catch (e) {
    const uncertain = e instanceof WrappError ? e.uncertain : true;
    const message = e instanceof Error ? e.message : "Άγνωστο σφάλμα";
    return update(row.id, { status: "failed", error: message, externalId: request.external_id, payload: { request, uncertain } satisfies Payload });
  }
}

/** Νέα προσπάθεια για απόδειξη που δεν εκδόθηκε (ή περιμένει). */
export async function retryReceipt(id: number): Promise<FiscalRow> {
  const db = await getDb();
  const row = await db.query.fiscalDocuments.findFirst({ where: eq(schema.fiscalDocuments.id, id) });
  if (!row) throw new Error("Η απόδειξη δεν βρέθηκε");
  if (row.provider !== "wrapp" || row.status === "issued" || row.status === "not_required") return row;
  const cfg = wrappConfig();
  if (!cfg) return update(row.id, { error: "Δεν έχουν οριστεί τα στοιχεία της Wrapp (WRAPP_API_KEY, WRAPP_EMAIL)." });
  const payload = (row.payload ?? {}) as Payload;
  // Περιμένει (myDATA/POS): ρωτάμε την κατάσταση με το id της Wrapp.
  if (row.status === "pending_provider" && row.providerRef && payload.request) {
    try {
      const inv = await wrappFindInvoice(cfg, row.providerRef);
      if (!inv) return update(row.id, { status: "failed", error: "Η Wrapp δεν βρήκε την απόδειξη." });
      return update(row.id, issuedFields(inv, payload.request));
    } catch (e) {
      return update(row.id, { error: e instanceof Error ? e.message : "Άγνωστο σφάλμα" });
    }
  }
  if (!payload.request) {
    // Δεν φτιάχτηκε σώμα (π.χ. έλειπε βιβλίο): το ξαναφτιάχνουμε από την αρχή.
    await db.delete(schema.fiscalDocuments).where(eq(schema.fiscalDocuments.id, row.id));
    const src = await receiptSourceOf(row.sessionId!);
    return issueWrappReceipt(src);
  }
  // Τιμολόγιο που απορρίφθηκε με βεβαιότητα: ξαναφτιάχνεται από την πώληση με τα τρέχοντα στοιχεία αγοραστή/βιβλίου.
  if (!payload.uncertain && row.kind === "invoice") {
    try {
      const request = buildFor(await receiptSourceOf(row.sessionId!), await getWrappSettings(db), newExternalId(row.sessionId ?? 0));
      return attempt(row, request, false);
    } catch (e) {
      if (e instanceof ReceiptBuildError) return update(row.id, { status: "failed", error: e.message });
      throw e;
    }
  }
  // Απορρίφθηκε με βεβαιότητα: νέο external_id (το παλιό μπορεί να το κρατά η Wrapp ως απορριφθέν) και τρέχοντα βιβλία.
  if (!payload.uncertain) {
    const settings = await getWrappSettings(db);
    const request = { ...payload.request, external_id: newExternalId(row.sessionId ?? 0) };
    if (settings.receiptBookId) request.billing_book_id = settings.receiptBookId;
    if (settings.branchId) request.branch = settings.branchId;
    else delete request.branch;
    // Η γραμμή της εισφοράς πλαστικών κρατά τον δικό της (πληροφοριακό) χαρακτηρισμό.
    request.invoice_lines = request.invoice_lines.map((l) => (l.rec_type ? l : { ...l, classification_category: settings.classificationCategory }));
    return attempt(row, request, false);
  }
  return attempt(row, payload.request, true);
}

/** Οι γραμμές μιας πληρωμένης συνεδρίας για την απόδειξη (ίδιος υπολογισμός με το ταμείο). */
export async function receiptSourceOf(sessionId: number): Promise<ReceiptSource> {
  const db = await getDb();
  const s = await db.query.tableSessions.findFirst({
    where: eq(schema.tableSessions.id, sessionId),
    with: { items: { with: { modifiers: true } }, payments: { with: { cashSession: true } }, invoiceParty: true },
  });
  if (!s) throw new Error("Η πώληση δεν βρέθηκε");
  const ip = s.invoiceParty;
  const live = s.items.filter((i) => i.status !== "voided").sort((a, b) => a.id - b.id);
  return {
    sessionId,
    registerId: s.payments.find((p) => p.cashSession?.registerId)?.cashSession?.registerId ?? null,
    discountCents: s.discountCents,
    payments: s.payments.map((p) => ({ method: p.method, amountCents: p.amountCents })),
    party: ip ? { id: ip.id, vat: ip.vat, countryCode: ip.countryCode, name: ip.name, street: ip.street, number: ip.number, city: ip.city, postalCode: ip.postalCode, email: ip.email } : null,
    lines: live.map((i) => ({
      name: i.modifiers.length ? `${i.nameSnapshot} (${i.modifiers.map((m) => m.nameSnapshot).join(", ")})` : i.nameSnapshot,
      qty: i.qty,
      grossCents: (i.unitPriceCents + i.modifiers.reduce((n, m) => n + m.priceDeltaCents, 0)) * i.qty,
      vatRatePct: Number(i.vatRatePct),
    })),
    plasticFee: plasticFeeOf(live),
  };
}

/** Αποδείξεις που δεν εκδόθηκαν ακόμη (για επανάληψη στο παρασκήνιο). Οι πολύ πρόσφατες αφήνονται στην αρχική τους προσπάθεια. */
export async function retryOpenReceipts(limit = 3, olderThanMs = 30_000): Promise<FiscalRow[]> {
  if (!wrappConfig()) return [];
  const db = await getDb();
  const rows = await db
    .select({ id: schema.fiscalDocuments.id })
    .from(schema.fiscalDocuments)
    .where(
      and(
        eq(schema.fiscalDocuments.provider, "wrapp"),
        inArray(schema.fiscalDocuments.status, ["failed", "pending_provider"]),
        lt(schema.fiscalDocuments.createdAt, new Date(Date.now() - olderThanMs)),
        lt(schema.fiscalDocuments.attempts, 30),
      ),
    )
    .orderBy(schema.fiscalDocuments.id)
    .limit(limit);
  const out: FiscalRow[] = [];
  for (const r of rows) out.push(await retryReceipt(r.id));
  return out;
}

export type ReceiptDto = {
  id: number;
  sessionId: number | null;
  status: string;
  series: string | null;
  number: string | null;
  mark: string | null;
  totalCents: number | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  registerName: string | null;
  /** «11.1», «1.1» ή «2.1». */
  docType: string;
  /** Τιμολόγιο: ο αγοραστής. */
  buyer: string | null;
};

/** Οι πιο πρόσφατες αποδείξεις Wrapp (για τη Διαχείριση). */
export async function listRecentReceipts(limit = 30): Promise<ReceiptDto[]> {
  const db = await getDb();
  const rows = await db.query.fiscalDocuments.findMany({
    where: and(eq(schema.fiscalDocuments.provider, "wrapp"), inArray(schema.fiscalDocuments.kind, [...DOC_KINDS])),
    orderBy: [desc(schema.fiscalDocuments.id)],
    limit,
    with: { register: true },
  });
  return rows.map((r) => {
    const req = (r.payload as Payload | null)?.request;
    return {
      id: r.id,
      sessionId: r.sessionId,
      status: r.status,
      series: r.series,
      number: r.number,
      mark: r.mark,
      totalCents: req ? Math.round(req.total_amount * 100) : null,
      error: r.error,
      attempts: r.attempts,
      createdAt: r.createdAt.toISOString(),
      registerName: r.register?.name ?? null,
      docType: req?.invoice_type_code ?? (r.kind === "invoice" ? "τιμολόγιο" : "11.1"),
      buyer: req?.counterpart ? `${req.counterpart.name} · ΑΦΜ ${req.counterpart.vat}` : null,
    };
  });
}

/** Πόσες αποδείξεις ενός ταμείου δεν έχουν εκδοθεί (τελευταίες 48 ώρες) και το τελευταίο σφάλμα. */
export async function openReceiptAlerts(registerId: number | null): Promise<{ count: number; lastError: string | null }> {
  const db = await getDb();
  const since = new Date(Date.now() - 48 * 3600_000);
  const rows = await db
    .select({ id: schema.fiscalDocuments.id, error: schema.fiscalDocuments.error, registerId: schema.fiscalDocuments.registerId })
    .from(schema.fiscalDocuments)
    .where(
      and(
        eq(schema.fiscalDocuments.provider, "wrapp"),
        sql`${schema.fiscalDocuments.createdAt} > ${since}`,
        // Όσες είναι ακόμη «στον δρόμο» (μόλις έγινε η πώληση) δεν είναι πρόβλημα: μόνο αποτυχημένες ή κολλημένες > 1′.
        or(eq(schema.fiscalDocuments.status, "failed"), and(eq(schema.fiscalDocuments.status, "pending_provider"), lt(schema.fiscalDocuments.createdAt, new Date(Date.now() - 60_000)))),
      ),
    )
    .orderBy(desc(schema.fiscalDocuments.id));
  const mine = registerId === null ? rows : rows.filter((r) => r.registerId === registerId || r.registerId === null);
  return { count: mine.length, lastError: mine.find((r) => r.error)?.error ?? null };
}

/**
 * Δοκιμαστική απόδειξη 1,00 € + εισφορά ενός πλαστικού ποτηριού 0,05 € (μόνο στο δοκιμαστικό περιβάλλον): ελέγχει όλη
 * τη διαδρομή χωρίς πώληση, μαζί με τη γραμμή τέλους της εισφοράς πλαστικών.
 */
const TEST_FEE = plasticFeeOf([{ qty: 1, plasticPieces: 1 }]);
export async function issueTestReceipt(): Promise<WrappInvoice> {
  const cfg = wrappConfig();
  if (!cfg) throw new Error("Δεν έχουν οριστεί τα στοιχεία της Wrapp (WRAPP_API_KEY, WRAPP_EMAIL).");
  if (cfg.env !== "staging") throw new Error("Η δοκιμαστική απόδειξη γίνεται μόνο στο δοκιμαστικό περιβάλλον (WRAPP_ENV=staging).");
  const settings = await getWrappSettings();
  if (!settings.receiptBookId) throw new Error("Διάλεξε πρώτα βιβλίο «Απόδειξη Λιανικής Πώλησης» (11.1) και πάτα Αποθήκευση.");
  const body = buildWrappReceipt({
    lines: [{ name: "Δοκιμή σύνδεσης Nido", qty: 1, grossCents: 100, vatRatePct: 13 }],
    discountCents: 0,
    plasticFee: TEST_FEE,
    payments: [{ method: "cash", amountCents: 100 + TEST_FEE.grossCents }],
    billingBookId: settings.receiptBookId,
    branchId: settings.branchId,
    externalId: `nido-test-${randomBytes(5).toString("hex")}`,
    classificationCategory: settings.classificationCategory,
  });
  return wrappIssueInvoice(cfg, body);
}
