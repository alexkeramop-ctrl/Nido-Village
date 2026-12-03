import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { readRegisterCookie } from "@/server/register-cookie";
import { listRegisters, type RegisterRow } from "./registers";

/** Το ταμείο του κωδικού ταμείου του υπαλλήλου (Προσωπικό → «Κωδικός ταμείου»), ή null. */
export async function boundRegisterId(employeeId: number): Promise<number | null> {
  const db = await getDb();
  const e = await db.query.employees.findFirst({ where: eq(schema.employees.id, employeeId), columns: { registerId: true } });
  return e?.registerId ?? null;
}

/**
 * Το ταμείο αυτής της συσκευής:
 *  - κωδικός ταμείου (π.χ. «Μπαρ 1»): ΠΑΝΤΑ το δικό του ταμείο, χωρίς επιλογή (locked)·
 *  - αλλιώς αυτό που διάλεξε η συσκευή (cookie) αν είναι ακόμη ενεργό· ή, αν υπάρχει μόνο ΕΝΑ ενεργό ταμείο, αυτό.
 */
export async function deviceRegister(employeeId?: number): Promise<{ registers: RegisterRow[]; register: RegisterRow | null; locked: boolean }> {
  const [registers, bound] = await Promise.all([listRegisters(), employeeId ? boundRegisterId(employeeId) : Promise.resolve(null)]);
  if (bound) return { registers, register: registers.find((r) => r.id === bound) ?? null, locked: true };
  const cookieId = await readRegisterCookie();
  const register = registers.find((r) => r.id === cookieId) ?? (registers.length === 1 ? registers[0] : null);
  return { registers, register, locked: false };
}

const NOT_YOURS = "Αυτός ο κωδικός ανοίγει μόνο το δικό του ταμείο.";

/** Ο κωδικός ταμείου δουλεύει μόνο στο ταμείο του (άνοιγμα/κλείσιμο βάρδιας, πωλήσεις). */
export async function assertRegisterAllowed(employeeId: number, registerId: number | null) {
  const bound = await boundRegisterId(employeeId);
  if (bound && bound !== registerId) throw new Error(NOT_YOURS);
}

/** Το ίδιο για μια βάρδια (από το id της). */
export async function assertShiftAllowed(employeeId: number, cashSessionId: number) {
  const bound = await boundRegisterId(employeeId);
  if (!bound) return;
  const db = await getDb();
  const cs = await db.query.cashSessions.findFirst({ where: eq(schema.cashSessions.id, cashSessionId), columns: { registerId: true } });
  if (!cs || cs.registerId !== bound) throw new Error(NOT_YOURS);
}
