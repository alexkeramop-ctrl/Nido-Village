/**
 * Εισφορά προστασίας περιβάλλοντος για πλαστικά μιας χρήσης (ποτήρια, καπάκια): άρθρο 4 ν. 4736/2020.
 *  - 0,04 € ανά τεμάχιο πλαστικού, ΠΛΕΟΝ ΦΠΑ 24% (≈ 0,05 € ανά ποτήρι). Το καπάκι που αποσπάται είναι δεύτερο τεμάχιο.
 *  - Γράφεται στην απόδειξη σε ξεχωριστή, ευανάγνωστη γραμμή· δεν παίρνει έκπτωση (είναι τέλος, όχι τιμή είδους).
 *  - myDATA: γραμμή «Τέλους με ΦΠΑ» (recType 2), κατηγορία τελών 16, το ποσό στην καθαρή αξία της γραμμής.
 *  - Αποδίδεται στο Δημόσιο ανά τρίμηνο με δήλωση (ΑΑΔΕ, απόφαση Α.1251/2021): οι αναφορές δείχνουν τεμάχια και ποσό.
 * Καθαρές συναρτήσεις: ίδιος υπολογισμός σε ταμείο (client), server, εκτύπωση και Wrapp.
 */
export const PLASTIC_FEE = {
  /** Καθαρό ποσό ανά τεμάχιο πλαστικού, σε λεπτά. */
  netCentsPerPiece: 4,
  vatPct: 24,
  /** myDATA: Κατηγορία Τελών 16 «Εισφορά προστασίας περιβάλλοντος πλαστικών προϊόντων 0,04 ανά τεμάχιο [άρθρο 4 ν. 4736/2020]». */
  mydataFeeCategory: 16,
  /** myDATA recType 2: «Γραμμή Τέλους με Φ.Π.Α.». */
  mydataRecType: 2,
  /** Όνομα γραμμής στην απόδειξη και στο myDATA. */
  label: "Εισφορά προστασίας περιβάλλοντος πλαστικών (ν.4736/2020)",
  short: "Εισφορά πλαστικών",
  /** Τεμάχια πλαστικού ανά είδος που επιτρέπονται στη ρύθμιση του μενού (0 = χωρίς πλαστικό). */
  maxPiecesPerItem: 3,
} as const;

export type PlasticFee = { pieces: number; netCents: number; vatCents: number; grossCents: number };
export const NO_PLASTIC_FEE: PlasticFee = { pieces: 0, netCents: 0, vatCents: 0, grossCents: 0 };

/** Τεμάχια πλαστικού ανά είδος από ελεύθερη τιμή (φόρμα μενού): ακέραιος 0..3. */
export function normalizePlasticPieces(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(PLASTIC_FEE.maxPiecesPerItem, Math.max(0, n)) : 0;
}

type FeeLine = {
  qty: number;
  status?: string;
  /** Τεμάχια πλαστικού ανά τεμάχιο είδους. */
  plasticPieces?: number | null;
  /** Στιγμιότυπο της πώλησης: καθαρή εισφορά ανά τεμάχιο είδους (αν λείπει: τεμάχια × 0,04). */
  plasticFeeCents?: number | null;
};

/** Η εισφορά ενός λογαριασμού: καθαρό = Σ ποσότητα × εισφορά είδους, ΦΠΑ 24% στο σύνολο (στρογγυλοποίηση στο λεπτό). */
export function plasticFeeOf(lines: FeeLine[]): PlasticFee {
  let pieces = 0;
  let net = 0;
  for (const l of lines) {
    if (l.status === "voided" || !(l.qty > 0)) continue;
    const p = Math.max(0, Math.round(l.plasticPieces ?? 0));
    const perUnit = l.plasticFeeCents != null && l.plasticFeeCents > 0 ? l.plasticFeeCents : p * PLASTIC_FEE.netCentsPerPiece;
    pieces += p * l.qty;
    net += perUnit * l.qty;
  }
  if (!net) return { ...NO_PLASTIC_FEE, pieces };
  const vat = Math.round((net * PLASTIC_FEE.vatPct) / 100);
  return { pieces, netCents: net, vatCents: vat, grossCents: net + vat };
}
