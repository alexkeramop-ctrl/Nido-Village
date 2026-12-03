/**
 * Κάρτα σφραγίδων: καθαρές συναρτήσεις, κοινές σε ταμείο (browser) και server, ώστε το δώρο και το σύνολο που βλέπει
 * ο ταμίας να είναι ακριβώς αυτά που γράφονται.
 *  - Μία σφραγίδα ανά ημέρα αγοράς (με ελάχιστο ποσό), όχι ανά απόδειξη: δεν «σπάει» κανείς την παραγγελία για σφραγίδες.
 *  - Κάθε Ν σφραγίδες = ένα δώρο: ΕΝΑ τεμάχιο από τις επιλεγμένες κατηγορίες, αξίας έως Χ €, γίνεται δωρεάν.
 */
export type LoyaltySettings = {
  enabled: boolean;
  /** Σφραγίδες για ένα δώρο (π.χ. 10). */
  stampsForReward: number;
  /** Ελάχιστο ποσό απόδειξης για σφραγίδα. */
  minSpendCents: number;
  /** Μέγιστη αξία του δώρου (ένα τεμάχιο με τις επιλογές του). */
  rewardMaxCents: number;
  /** Κατηγορίες από τις οποίες διαλέγεται το δώρο. null = αυτόματα: καφέδες/ροφήματα και εισιτήρια. */
  rewardCategoryIds: number[] | null;
  /** Τι λέμε στον πελάτη. */
  rewardLabel: string;
};

export const DEFAULT_LOYALTY: LoyaltySettings = {
  enabled: true,
  stampsForReward: 10,
  minSpendCents: 300,
  rewardMaxCents: 700,
  rewardCategoryIds: null,
  rewardLabel: "Κάθε 10 επισκέψεις: ένας καφές/ρόφημα ή ένα παιδικό εισιτήριο δώρο",
};

export type RewardLine = { unitGrossCents: number; categoryId: number; qty: number };

/** Το τεμάχιο που γίνεται δώρο: το ακριβότερο επιλέξιμο (≤ μέγιστης αξίας). null = κανένα στο καλάθι. */
export function rewardLineIndex(lines: RewardLine[], s: Pick<LoyaltySettings, "rewardMaxCents">, eligibleCategoryIds: number[]): number | null {
  let best: number | null = null;
  lines.forEach((l, i) => {
    if (l.qty < 1 || l.unitGrossCents <= 0 || l.unitGrossCents > s.rewardMaxCents) return;
    if (!eligibleCategoryIds.includes(l.categoryId)) return;
    if (best === null || l.unitGrossCents > lines[best].unitGrossCents) best = i;
  });
  return best;
}

/** Κερδίζει σφραγίδα η πληρωμή; (η «μία ανά ημέρα» ελέγχεται στη βάση) */
export const earnsStamp = (paidCents: number, s: Pick<LoyaltySettings, "enabled" | "minSpendCents">) => s.enabled && paidCents >= s.minSpendCents;

/** Κινητό σε 10 ψηφία (69…, 2…) από ό,τι γράψει ο ταμίας: κενά, παύλες, +30/0030. null αν δεν είναι έγκυρο. */
export function normalizePhone(raw: string | null | undefined): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0030")) d = d.slice(4);
  else if (d.length === 12 && d.startsWith("30")) d = d.slice(2);
  return /^[26]\d{9}$/.test(d) ? d : null;
}

/** Πόσες μέρες μέχρι τα επόμενα γενέθλια ("MM-DD"), από μια ημερομηνία Αθήνας "YYYY-MM-DD". */
export function daysUntilBirthday(mmdd: string, todayIso: string): number | null {
  const m = /^(\d{2})-(\d{2})$/.exec(mmdd);
  if (!m) return null;
  const [y, tm, td] = todayIso.split("-").map(Number);
  const today = Date.UTC(y, tm - 1, td);
  const month = Number(m[1]) - 1;
  const day = Number(m[2]);
  if (month > 11 || day < 1 || day > 31) return null;
  for (const year of [y, y + 1]) {
    let d = Date.UTC(year, month, day);
    // 29/2 σε μη δίσεκτο έτος: γιορτάζεται στις 28/2.
    if (new Date(d).getUTCMonth() !== month) d = Date.UTC(year, month + 1, 0);
    if (d >= today) return Math.round((d - today) / 86400000);
  }
  return null;
}
