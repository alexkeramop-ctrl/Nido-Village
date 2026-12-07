/**
 * Πρόγραμμα προσωπικού: καθαρές συναρτήσεις (ώρες, διάρκεια, επικαλύψεις, εβδομάδα). Ασφαλείς για client.
 * Οι βάρδιες που τελειώνουν μετά τα μεσάνυχτα γράφονται στην ημέρα έναρξης (π.χ. Σάββατο 18:00–02:00).
 */

/** Συνηθισμένες θέσεις (προτάσεις· ο υπεύθυνος γράφει και ό,τι άλλο θέλει). */
export const POSITIONS = ["Ταμείο 1", "Ταμείο 2", "Μπαρ 1", "Μπαρ 2", "Κουζίνα", "Σέρβις", "Πάρκο", "Καθαριότητα", "Υπεύθυνος"] as const;

/** Έτοιμες βάρδιες για ένα πάτημα. */
export const SHIFT_PRESETS: { label: string; start: string; end: string }[] = [
  { label: "Πρωί", start: "09:00", end: "17:00" },
  { label: "Μεσημέρι", start: "12:00", end: "20:00" },
  { label: "Απόγευμα", start: "17:00", end: "01:00" },
  { label: "Ολοήμερο", start: "10:00", end: "22:00" },
];

/** Μέγιστη διάρκεια βάρδιας που δεχόμαστε (προστασία από λάθη πληκτρολόγησης). */
export const MAX_SHIFT_MINUTES = 16 * 60;

const TIME = /^([01]?\d|2[0-3])[:.]?([0-5]\d)$/;

/** «9:00», «0900», «9.30» → «09:00»· null αν δεν είναι ώρα. */
export function normalizeTime(v: unknown): string | null {
  const m = String(v ?? "").trim().match(TIME);
  if (!m) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/** Διάρκεια σε λεπτά· λήξη ≤ έναρξη = την επόμενη ημέρα. */
export function shiftMinutes(start: string, end: string): number {
  const s = minutesOf(start);
  const e = minutesOf(end);
  return e > s ? e - s : e + 24 * 60 - s;
}

/** Το διάστημα της βάρδιας σε λεπτά από την αρχή της ημέρας έναρξης (για επικαλύψεις). */
function span(day: string, start: string, end: string): [number, number] {
  const base = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 60000;
  const s = base + minutesOf(start);
  return [s, s + shiftMinutes(start, end)];
}

/** Επικαλύπτονται δύο βάρδιες (ίδιου ατόμου); Ακουμπούν μόνο (17:00–17:00) δεν μετρά. */
export function overlaps(a: { day: string; startTime: string; endTime: string }, b: { day: string; startTime: string; endTime: string }): boolean {
  const [as, ae] = span(a.day, a.startTime, a.endTime);
  const [bs, be] = span(b.day, b.startTime, b.endTime);
  return as < be && bs < ae;
}

/** «7ω», «7ω 30′». */
export function fmtHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}ω ${m}′` : `${h}ω`;
}

/** Δευτέρα της εβδομάδας μιας ημέρας (YYYY-MM-DD). */
export function mondayOf(isoDate: string): string {
  const d = new Date(isoDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function plusDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, i) => plusDays(monday, i));

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
