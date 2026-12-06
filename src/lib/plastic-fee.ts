/**
 * Εισφορά προστασίας περιβάλλοντος για πλαστικά μιας χρήσης (ποτήρια, καπάκια): άρθρο 4 ν. 4736/2020.
 *  - 0,04 € ανά τεμάχιο πλαστικού, ΠΛΕΟΝ ΦΠΑ 24% (≈ 0,05 € ανά ποτήρι). Το καπάκι που αποσπάται είναι δεύτερο τεμάχιο.
 *  - ΠΕΡΙΛΑΜΒΑΝΕΤΑΙ στην τιμή του μενού (την απορροφά το κατάστημα: ο πελάτης πληρώνει 2,80 όπως γράφει το μενού) και
 *    γράφεται στην απόδειξη σε ξεχωριστή, ευανάγνωστη γραμμή: «Freddo Espresso 2,75 + Εισφορά πλαστικών 0,05 = 2,80».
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

type GrossLine = FeeLine & {
  /** Σύνολο γραμμής ΜΕ ΦΠΑ (τιμή μενού × ποσότητα, με τις επιλογές). */
  grossCents: number;
};

/**
 * Η εισφορά ΜΕΣΑ στην τιμή: «κόβεται» από τις γραμμές των ειδών (αναλογικά, από όσα έχουν πλαστικό) και γράφεται χωριστά,
 * ώστε το σύνολο να μένει όσο λέει το μενού. Δεν γράφεται όταν το πληρωτέο δεν την καλύπτει (π.χ. δώρο κάρτας ή 100% έκπτωση):
 * τότε την πληρώνει όλη το κατάστημα και η απόδειξη μένει όπως είναι.
 * Επιστρέφει: την εισφορά (πάντα, για τις αναφορές), αν γράφεται, και το νέο σύνολο κάθε γραμμής (ίδια σειρά).
 */
export function absorbPlasticFee(lines: GrossLine[], discountCents: number): { fee: PlasticFee; onReceipt: boolean; goodsGross: number[] } {
  const fee = plasticFeeOf(lines);
  const live = lines.map((l) => l.status !== "voided" && l.qty > 0);
  const gross = lines.map((l, i) => (live[i] ? Math.max(0, Math.round(l.grossCents)) : 0));
  const subtotal = gross.reduce((n, g) => n + g, 0);
  const total = subtotal - Math.min(Math.max(0, Math.round(discountCents)), subtotal);
  const original = lines.map((l) => Math.round(l.grossCents));
  if (!fee.grossCents || fee.grossCents > total) return { fee, onReceipt: false, goodsGross: original };
  const weights = lines.map((l, i) => {
    if (!live[i] || gross[i] <= 0) return 0;
    const p = Math.max(0, Math.round(l.plasticPieces ?? 0));
    const perUnit = l.plasticFeeCents != null && l.plasticFeeCents > 0 ? l.plasticFeeCents : p * PLASTIC_FEE.netCentsPerPiece;
    return perUnit * l.qty;
  });
  const sumW = weights.reduce((n, w) => n + w, 0);
  const carve = lines.map(() => 0);
  let given = 0;
  if (sumW > 0)
    weights.forEach((w, i) => {
      if (!w) return;
      carve[i] = Math.min(gross[i], Math.floor((fee.grossCents * w) / sumW));
      given += carve[i];
    });
  // Υπόλοιπο λεπτών: πρώτα στα είδη με πλαστικό, μετά (π.χ. δώρο κάρτας με πλαστικό) σε όποιο είδος έχει αξία.
  let rest = fee.grossCents - given;
  for (const onlyPlastic of [true, false])
    for (let i = 0; rest > 0 && i < lines.length; i++) {
      if (onlyPlastic && !weights[i]) continue;
      const add = Math.min(gross[i] - carve[i], rest);
      carve[i] += add;
      rest -= add;
    }
  return { fee, onReceipt: true, goodsGross: original.map((g, i) => (live[i] ? g - carve[i] : g)) };
}
