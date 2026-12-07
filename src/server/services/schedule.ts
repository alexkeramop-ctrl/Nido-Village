/**
 * Πρόγραμμα προσωπικού: βάρδιες ανά εβδομάδα. Ο υπεύθυνος/διαχειριστής γράφει, όλοι βλέπουν.
 * Εσωτερικό πρόγραμμα: το επίσημο ωράριο δηλώνεται στο ΕΡΓΑΝΗ ΙΙ (ψηφιακή κάρτα εργασίας).
 */
import { and, asc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audit } from "@/server/audit";
import { ISO_DAY, MAX_SHIFT_MINUTES, mondayOf, normalizeTime, overlaps, plusDays, shiftMinutes } from "@/lib/schedule";

export type Shift = { id: number; employeeId: number; day: string; startTime: string; endTime: string; position: string | null; note: string | null; minutes: number };
export type ScheduleEmployee = { id: number; name: string; role: string };

const dto = (r: typeof schema.workShifts.$inferSelect): Shift => ({
  id: r.id,
  employeeId: r.employeeId,
  day: r.day,
  startTime: r.startTime,
  endTime: r.endTime,
  position: r.position,
  note: r.note,
  minutes: shiftMinutes(r.startTime, r.endTime),
});

/** Άτομα του προγράμματος: ενεργοί υπάλληλοι (όχι οι κοινοί κωδικοί ταμείων και οι λογαριασμοί συστήματος). */
export async function scheduleEmployees(): Promise<ScheduleEmployee[]> {
  const db = await getDb();
  const rows = await db.query.employees.findMany({
    where: and(eq(schema.employees.active, true), isNull(schema.employees.deletedAt), isNull(schema.employees.registerId)),
    orderBy: [asc(schema.employees.name)],
    columns: { id: true, name: true, role: true, pinHash: true },
  });
  return rows.filter((e) => !e.pinHash.startsWith("system:")).map((e) => ({ id: e.id, name: e.name, role: e.role }));
}

/** Οι βάρδιες μιας εβδομάδας (Δευτέρα–Κυριακή). */
export async function weekSchedule(anyDay: string): Promise<{ monday: string; employees: ScheduleEmployee[]; shifts: Shift[] }> {
  if (!ISO_DAY.test(anyDay)) throw new Error("Μη έγκυρη ημερομηνία");
  const monday = mondayOf(anyDay);
  const db = await getDb();
  const [employees, rows] = await Promise.all([
    scheduleEmployees(),
    db.query.workShifts.findMany({
      where: and(gte(schema.workShifts.day, monday), lte(schema.workShifts.day, plusDays(monday, 6))),
      orderBy: [asc(schema.workShifts.day), asc(schema.workShifts.startTime)],
    }),
  ]);
  // Όποιος έχει βάρδια αλλά δεν είναι πια ενεργός, φαίνεται κι αυτός (το πρόγραμμα δεν «χάνει» ώρες).
  const missing = [...new Set(rows.map((r) => r.employeeId))].filter((id) => !employees.some((e) => e.id === id));
  const extra = missing.length ? await db.query.employees.findMany({ where: inArray(schema.employees.id, missing), columns: { id: true, name: true, role: true } }) : [];
  return { monday, employees: [...employees, ...extra.map((e) => ({ id: e.id, name: e.name, role: e.role }))], shifts: rows.map(dto) };
}

/** Οι επόμενες βάρδιες ενός ατόμου (για το «Οι βάρδιες μου»). */
export async function upcomingShifts(employeeId: number, from: string, days = 14): Promise<Shift[]> {
  const db = await getDb();
  const rows = await db.query.workShifts.findMany({
    where: and(eq(schema.workShifts.employeeId, employeeId), gte(schema.workShifts.day, from), lte(schema.workShifts.day, plusDays(from, days - 1))),
    orderBy: [asc(schema.workShifts.day), asc(schema.workShifts.startTime)],
  });
  return rows.map(dto);
}

export type ShiftInput = { id?: number; employeeId: number; day: string; startTime: string; endTime: string; position?: string | null; note?: string | null };

const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max) || null;

/** Νέα ή αλλαγή βάρδιας. Ελέγχει ώρες, διάρκεια και επικάλυψη με άλλη βάρδια του ίδιου ατόμου. */
export async function upsertShift(input: ShiftInput, by: number): Promise<Shift> {
  const db = await getDb();
  const day = String(input.day ?? "");
  if (!ISO_DAY.test(day)) throw new Error("Μη έγκυρη ημερομηνία");
  const startTime = normalizeTime(input.startTime);
  const endTime = normalizeTime(input.endTime);
  if (!startTime || !endTime) throw new Error("Γράψε ώρες σε μορφή ΩΩ:ΛΛ (π.χ. 09:00)");
  if (startTime === endTime) throw new Error("Η έναρξη και η λήξη είναι ίδιες");
  const minutes = shiftMinutes(startTime, endTime);
  if (minutes > MAX_SHIFT_MINUTES) throw new Error(`Η βάρδια είναι ${Math.round(minutes / 60)} ώρες: έλεγξε τις ώρες (έως ${MAX_SHIFT_MINUTES / 60})`);
  const emp = await db.query.employees.findFirst({ where: eq(schema.employees.id, Number(input.employeeId)), columns: { id: true, name: true, active: true, deletedAt: true } });
  if (!emp || emp.deletedAt) throw new Error("Ο υπάλληλος δεν βρέθηκε");
  const values = { employeeId: emp.id, day, startTime, endTime, position: clean(input.position, 40), note: clean(input.note, 200) };
  // Επικάλυψη: βάρδιες του ίδιου ατόμου από την προηγούμενη ως την επόμενη ημέρα (λόγω νυχτερινών).
  const near = await db.query.workShifts.findMany({
    where: and(
      eq(schema.workShifts.employeeId, emp.id),
      gte(schema.workShifts.day, plusDays(day, -1)),
      lte(schema.workShifts.day, plusDays(day, 1)),
      input.id ? ne(schema.workShifts.id, input.id) : undefined,
    ),
  });
  const clash = near.find((s) => overlaps(s, values));
  if (clash) throw new Error(`Ο/Η ${emp.name} έχει ήδη βάρδια ${clash.startTime}–${clash.endTime} (${clash.day.split("-").reverse().join("/")}) που πέφτει πάνω σε αυτή`);
  const [row] = input.id
    ? await db
        .update(schema.workShifts)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(schema.workShifts.id, input.id))
        .returning()
    : await db
        .insert(schema.workShifts)
        .values({ ...values, createdBy: by })
        .returning();
  if (!row) throw new Error("Η βάρδια δεν βρέθηκε");
  await audit(db, by, input.id ? "shift.update" : "shift.create", "work_shift", row.id, { employee: emp.name, day, startTime, endTime, position: values.position });
  return dto(row);
}

export async function deleteShift(id: number, by: number): Promise<void> {
  const db = await getDb();
  const [row] = await db.delete(schema.workShifts).where(eq(schema.workShifts.id, id)).returning();
  if (!row) throw new Error("Η βάρδια δεν βρέθηκε");
  await audit(db, by, "shift.delete", "work_shift", id, { employeeId: row.employeeId, day: row.day, startTime: row.startTime, endTime: row.endTime });
}

/**
 * Αντιγραφή εβδομάδας: οι βάρδιες της προηγούμενης εβδομάδας στην ίδια ημέρα της επιλεγμένης. Ό,τι υπάρχει ήδη μένει·
 * βάρδια που θα έπεφτε πάνω σε υπάρχουσα (ή είναι ίδια) παραλείπεται. Άτομα που δεν είναι πια ενεργά δεν αντιγράφονται.
 */
export async function copyWeek(fromMonday: string, toMonday: string, by: number): Promise<{ copied: number; skipped: number }> {
  if (!ISO_DAY.test(fromMonday) || !ISO_DAY.test(toMonday)) throw new Error("Μη έγκυρη εβδομάδα");
  const from = mondayOf(fromMonday);
  const to = mondayOf(toMonday);
  if (from === to) throw new Error("Διάλεξε άλλη εβδομάδα");
  const db = await getDb();
  const active = new Set((await scheduleEmployees()).map((e) => e.id));
  const [src, existing] = await Promise.all([
    db.query.workShifts.findMany({ where: and(gte(schema.workShifts.day, from), lte(schema.workShifts.day, plusDays(from, 6))) }),
    db.query.workShifts.findMany({ where: and(gte(schema.workShifts.day, plusDays(to, -1)), lte(schema.workShifts.day, plusDays(to, 7))) }),
  ]);
  const shift = (day: string) => plusDays(to, Math.round((Date.parse(day) - Date.parse(from)) / 86400000));
  const plan: (typeof schema.workShifts.$inferInsert)[] = [];
  let skipped = 0;
  for (const s of src) {
    const next = { employeeId: s.employeeId, day: shift(s.day), startTime: s.startTime, endTime: s.endTime, position: s.position, note: s.note, createdBy: by };
    const taken = [...existing, ...plan].filter((x) => x.employeeId === s.employeeId);
    if (!active.has(s.employeeId) || taken.some((x) => overlaps(x as { day: string; startTime: string; endTime: string }, next))) {
      skipped++;
      continue;
    }
    plan.push(next);
  }
  if (plan.length) await db.insert(schema.workShifts).values(plan);
  await audit(db, by, "shift.copy_week", "work_shift", null, { from, to, copied: plan.length, skipped });
  return { copied: plan.length, skipped };
}
