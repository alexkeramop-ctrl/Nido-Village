/**
 * ΑΦΜ (ελληνικός αριθμός φορολογικού μητρώου): 9 ψηφία με ψηφίο ελέγχου.
 * Το τελευταίο ψηφίο = (Σ ψηφίο_i × 2^(8−i), i=0..7) mod 11 mod 10. Κοινό για ταμείο και server.
 */

/** "EL 094 019 245" / "094-019-245" -> "094019245" (μόνο ψηφία, χωρίς πρόθεμα EL/GR). */
export function normalizeAfm(raw: string | null | undefined): string {
  return String(raw ?? "")
    .trim()
    .replace(/^(EL|GR)/i, "")
    .replace(/\D/g, "");
}

export function validAfm(raw: string | null | undefined): boolean {
  const a = normalizeAfm(raw);
  if (!/^\d{9}$/.test(a) || a === "000000000") return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(a[i]) * 2 ** (8 - i);
  return (sum % 11) % 10 === Number(a[8]);
}

/** Ταχυδρομικός κώδικας: 5 ψηφία ("546 25" -> "54625"). */
export function normalizePostal(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/\D/g, "");
}

/** Πάνω από αυτό το ποσό, πληρωμή τιμολογίου με μετρητά δεν αναγνωρίζεται ως έξοδο στον αγοραστή (πληρωμή με κάρτα/τράπεζα). */
export const INVOICE_CASH_LIMIT_CENTS = 50000;
