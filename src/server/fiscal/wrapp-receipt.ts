/**
 * Απόδειξη λιανικής (11.1) για τη Wrapp: από τις γραμμές του λογαριασμού (τιμές ΜΕ ΦΠΑ, σε λεπτά) στο σώμα του
 * POST /api/v1/invoices. Καθαρή συνάρτηση: χωρίς βάση και δίκτυο, για να ελέγχεται με tests.
 *
 * Κανόνες της Wrapp/myDATA που τηρούνται εδώ:
 *  - Οι τιμές γραμμής είναι ΚΑΘΑΡΕΣ (unit_price, net_total_price)· ο ΦΠΑ στέλνεται χωριστά (vat_total), subtotal = καθαρό + ΦΠΑ.
 *  - Τα σύνολα δεν υπολογίζονται από τη Wrapp: στέλνουμε net_total_amount, vat_total_amount, total_amount, payable_total_amount.
 *  - Ένας τρόπος πληρωμής ανά παραστατικό (payment_method_type: 0 μετρητά, 3 κάρτα, 7 IRIS).
 *  - Η έκπτωση του λογαριασμού μοιράζεται αναλογικά στις γραμμές (όπως και στην ανάλυση ΦΠΑ της εκτύπωσης).
 *  - Η εισφορά πλαστικών (ν. 4736/2020) ΠΕΡΙΛΑΜΒΑΝΕΤΑΙ στην τιμή: αφαιρείται από τις γραμμές των ειδών και μπαίνει ως
 *    ξεχωριστή «Γραμμή Τέλους με ΦΠΑ» (rec_type 2, κατηγορία τελών 16): το ποσό στην καθαρή αξία της γραμμής, ΦΠΑ 24%.
 *    Το σύνολο δεν αλλάζει. Δεν στέλνεται ξανά ως fees_amount (θα μετρούσε διπλά).
 */
import { absorbPlasticFee, PLASTIC_FEE } from "@/lib/plastic-fee";

/** Συντελεστές ΦΠΑ που δέχεται η Wrapp (ο 0 θέλει και κωδικό εξαίρεσης, που δεν χρησιμοποιούμε). */
const ALLOWED_VAT = new Set([24, 13, 6, 17, 9, 4, 3]);

export const CLASSIFICATION_CATEGORIES = ["category1_1", "category1_2", "category1_3"] as const;
export type ClassificationCategory = (typeof CLASSIFICATION_CATEGORIES)[number];

export type ReceiptLineIn = {
  name: string;
  qty: number;
  /** Σύνολο γραμμής ΜΕ ΦΠΑ, πριν από την έκπτωση του λογαριασμού (με τις επιλογές). */
  grossCents: number;
  vatRatePct: number;
  /** Εισφορά πλαστικών: τεμάχια και καθαρή εισφορά ανά τεμάχιο είδους (στιγμιότυπο της πώλησης). */
  plasticPieces?: number | null;
  plasticFeeCents?: number | null;
};

export type WrappMethod = "cash" | "card" | "iris";
export const WRAPP_PAYMENT_TYPE: Record<WrappMethod, number> = { cash: 0, card: 3, iris: 7 };

/** Τύποι παραστατικών που εκδίδει το ταμείο: απόδειξη λιανικής ή τιμολόγιο σε επιχείρηση (Πώλησης / Παροχής Υπηρεσιών). */
export type WrappDocType = "11.1" | "1.1" | "2.1";
export type InvoiceType = Exclude<WrappDocType, "11.1">;
export const INVOICE_TYPES: Record<InvoiceType, string> = { "1.1": "Τιμολόγιο Πώλησης", "2.1": "Τιμολόγιο Παροχής Υπηρεσιών" };

/** Ο αγοραστής σε τιμολόγιο (B2B): όλα υποχρεωτικά για τη Wrapp εκτός από το email. */
export type WrappCounterpart = { name: string; country_code: string; vat: string; city: string; street: string; number: string; postal_code: string; email?: string };

export type ReceiptBuildInput = {
  lines: ReceiptLineIn[];
  discountCents: number;
  /** Οι πληρωμές του λογαριασμού: πρέπει να είναι όλες με τον ίδιο τρόπο. */
  payments: { method: string; amountCents: number }[];
  billingBookId: string;
  branchId?: string | null;
  externalId: string;
  classificationCategory: ClassificationCategory;
  notes?: string | null;
  /** Τιμολόγιο αντί για απόδειξη: τύπος, αγοραστής και email για το PDF. */
  invoice?: { type: InvoiceType; counterpart: WrappCounterpart; emails?: string[] } | null;
};

export class ReceiptBuildError extends Error {}

const eur = (cents: number) => Math.round(cents) / 100;

export type WrappInvoiceLine = {
  line_number: number;
  name: string;
  quantity: number;
  quantity_type: number;
  unit_price: number;
  net_total_price: number;
  vat_rate: number;
  vat_total: number;
  subtotal: number;
  classification_category: string;
  classification_type: string;
  /** Γραμμή τέλους (2 = «Τέλη» / Γραμμή Τέλους με ΦΠΑ). */
  rec_type?: number;
  /** Κατηγορία τελών myDATA (16: εισφορά πλαστικών ν. 4736/2020). */
  fees_category?: number;
};

export type WrappInvoiceBody = {
  invoice_type_code: WrappDocType;
  billing_book_id: string;
  branch?: string;
  payment_method_type: number;
  net_total_amount: number;
  vat_total_amount: number;
  total_amount: number;
  payable_total_amount: number;
  external_id: string;
  notes?: string;
  counterpart?: WrappCounterpart;
  customer_emails?: string[];
  email_locale?: "el" | "en";
  invoice_lines: WrappInvoiceLine[];
};

/** Ο ενιαίος τρόπος πληρωμής του λογαριασμού, ή σφάλμα (μοιρασμένη / άγνωστη πληρωμή). */
export function receiptMethod(payments: { method: string; amountCents: number }[]): WrappMethod {
  const methods = new Set(payments.filter((p) => p.amountCents > 0).map((p) => p.method));
  if (methods.size === 0) throw new ReceiptBuildError("Δεν υπάρχει πληρωμή για την απόδειξη.");
  if (methods.size > 1) throw new ReceiptBuildError("Μοιρασμένη πληρωμή: η Wrapp δέχεται έναν τρόπο πληρωμής ανά απόδειξη.");
  const [m] = methods;
  if (m === "cash" || m === "card" || m === "iris") return m;
  throw new ReceiptBuildError(`Ο τρόπος πληρωμής «${m}» δεν έχει αντιστοιχία στο myDATA.`);
}

/** Μοιράζει την έκπτωση αναλογικά στις γραμμές· η τελευταία γραμμή παίρνει το υπόλοιπο ώστε το άθροισμα να είναι ακριβές. */
export function allocateDiscount(grossCents: number[], discountCents: number): number[] {
  const total = grossCents.reduce((n, g) => n + g, 0);
  const discount = Math.min(Math.max(0, Math.round(discountCents)), total);
  if (!discount || !total) return grossCents.map(() => 0);
  const shares: number[] = [];
  let given = 0;
  // Η τελευταία γραμμή με αξία κλείνει το υπόλοιπο.
  const lastIdx = grossCents.reduce((last, g, i) => (g > 0 ? i : last), -1);
  grossCents.forEach((g, i) => {
    let share = i === lastIdx ? discount - given : Math.floor((discount * g) / total);
    share = Math.min(share, g);
    given += share;
    shares.push(share);
  });
  // Αν η τελευταία γραμμή δεν χωρούσε όλο το υπόλοιπο, το μοιράζουμε στις προηγούμενες.
  let rest = discount - given;
  for (let i = 0; rest > 0 && i < grossCents.length; i++) {
    const room = grossCents[i] - shares[i];
    const add = Math.min(room, rest);
    shares[i] += add;
    rest -= add;
  }
  return shares;
}

/** Το σώμα της απόδειξης 11.1 (ή του τιμολογίου 1.1 / 2.1 με αγοραστή) για τη Wrapp. */
export function buildWrappReceipt(input: ReceiptBuildInput): WrappInvoiceBody {
  const method = receiptMethod(input.payments);
  const inv = input.invoice ?? null;
  if (inv) {
    if (!(inv.type in INVOICE_TYPES)) throw new ReceiptBuildError("Μη έγκυρος τύπος τιμολογίου.");
    const c = inv.counterpart;
    const missing = (["name", "vat", "street", "number", "city", "postal_code"] as const).filter((k) => !String(c?.[k] ?? "").trim());
    if (missing.length) throw new ReceiptBuildError("Λείπουν στοιχεία του αγοραστή για το τιμολόγιο (επωνυμία, ΑΦΜ, διεύθυνση, Τ.Κ., πόλη).");
  }
  // Τιμολόγιο σε επιχείρηση: E3_561_001 (χονδρικές - επιτηδευματίες)· το 2.1 θέλει κατηγορία 1_3 (υπηρεσίες).
  const category = inv?.type === "2.1" ? "category1_3" : input.classificationCategory;
  const classificationType = inv ? "E3_561_001" : "E3_561_003";
  const live = input.lines.filter((l) => l.qty > 0);
  // Η εισφορά πλαστικών βγαίνει από τις γραμμές των ειδών (το σύνολο μένει ίδιο) και γράφεται χωριστά.
  const absorbed = absorbPlasticFee(live, input.discountCents);
  const goods = live.map((l, i) => ({ ...l, grossCents: absorbed.goodsGross[i] }));
  const shares = allocateDiscount(
    goods.map((l) => l.grossCents),
    input.discountCents,
  );
  const lines: WrappInvoiceLine[] = [];
  let net = 0;
  let vat = 0;
  goods.forEach((l, i) => {
    const gross = l.grossCents - shares[i];
    if (gross <= 0) return; // δωρεάν γραμμή (π.χ. όλη έκπτωση): δεν μπαίνει στο παραστατικό
    const rate = Math.round(l.vatRatePct);
    if (!ALLOWED_VAT.has(rate)) throw new ReceiptBuildError(`Ο ΦΠΑ ${l.vatRatePct}% του «${l.name}» δεν γίνεται δεκτός από το myDATA.`);
    const lineNet = Math.round(gross / (1 + rate / 100));
    const lineVat = gross - lineNet;
    net += lineNet;
    vat += lineVat;
    lines.push({
      line_number: lines.length + 1,
      name: l.name.slice(0, 200),
      quantity: l.qty,
      quantity_type: 1, // τεμάχια
      unit_price: eur(lineNet / l.qty),
      net_total_price: eur(lineNet),
      vat_rate: rate,
      vat_total: eur(lineVat),
      subtotal: eur(gross),
      classification_category: category,
      classification_type: classificationType, // 003: λιανικές σε ιδιώτες · 001: σε επιτηδευματίες (τιμολόγιο)
    });
  });
  if (!lines.length) throw new ReceiptBuildError(inv ? "Το τιμολόγιο δεν έχει είδη με αξία." : "Η απόδειξη δεν έχει είδη με αξία.");
  const fee = absorbed.fee;
  if (absorbed.onReceipt && fee.netCents > 0) {
    net += fee.netCents;
    vat += fee.vatCents;
    lines.push({
      line_number: lines.length + 1,
      name: PLASTIC_FEE.label,
      quantity: fee.pieces,
      quantity_type: 1,
      unit_price: eur(fee.netCents / fee.pieces),
      net_total_price: eur(fee.netCents),
      vat_rate: PLASTIC_FEE.vatPct,
      vat_total: eur(fee.vatCents),
      subtotal: eur(fee.netCents + fee.vatCents),
      // Δεν είναι έσοδο του καταστήματος (αποδίδεται στο Δημόσιο): πληροφοριακός χαρακτηρισμός χωρίς κωδικό Ε3.
      classification_category: "category1_95",
      classification_type: "_",
      rec_type: PLASTIC_FEE.mydataRecType,
      fees_category: PLASTIC_FEE.mydataFeeCategory,
    });
  }
  const totalCents = net + vat;
  const paidCents = input.payments.reduce((n, p) => n + p.amountCents, 0);
  if (paidCents !== totalCents) throw new ReceiptBuildError(`Οι πληρωμές (${eur(paidCents)} €) δεν ισούνται με το σύνολο της απόδειξης (${eur(totalCents)} €).`);
  const emails = (inv?.emails ?? []).map((e) => e.trim()).filter(Boolean).slice(0, 3);
  return {
    invoice_type_code: inv ? inv.type : "11.1",
    billing_book_id: input.billingBookId,
    ...(input.branchId ? { branch: input.branchId } : {}),
    payment_method_type: WRAPP_PAYMENT_TYPE[method],
    net_total_amount: eur(net),
    vat_total_amount: eur(vat),
    total_amount: eur(totalCents),
    payable_total_amount: eur(totalCents),
    external_id: input.externalId,
    ...(input.notes ? { notes: input.notes.slice(0, 200) } : {}),
    ...(inv ? { counterpart: { ...inv.counterpart, country_code: inv.counterpart.country_code || "GR" } } : {}),
    ...(emails.length ? { customer_emails: emails, email_locale: "el" as const } : {}),
    invoice_lines: lines,
  };
}
