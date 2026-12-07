import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded, employeeByName } from "./helpers";
import { fmtHours, mondayOf, normalizeTime, overlaps, shiftMinutes, weekDays } from "@/lib/schedule";
import { copyWeek, deleteShift, scheduleEmployees, upcomingShifts, upsertShift, weekSchedule } from "@/server/services/schedule";

describe("πρόγραμμα: ώρες", () => {
  it("ώρες, διάρκεια, βάρδιες μετά τα μεσάνυχτα", () => {
    expect([normalizeTime("9:00"), normalizeTime("0930"), normalizeTime("17.15"), normalizeTime("24:00"), normalizeTime("abc")]).toEqual(["09:00", "09:30", "17:15", null, null]);
    expect(shiftMinutes("09:00", "17:00")).toBe(480);
    expect(shiftMinutes("18:00", "02:00")).toBe(480); // ως τις 2 τα ξημερώματα
    expect(fmtHours(450)).toBe("7ω 30′");
    expect(fmtHours(480)).toBe("8ω");
  });

  it("επικαλύψεις (και με νυχτερινή βάρδια της προηγούμενης ημέρας)", () => {
    const a = { day: "2026-12-12", startTime: "18:00", endTime: "02:00" };
    expect(overlaps(a, { day: "2026-12-13", startTime: "01:00", endTime: "09:00" })).toBe(true);
    expect(overlaps(a, { day: "2026-12-13", startTime: "02:00", endTime: "10:00" })).toBe(false); // ακουμπούν μόνο
    expect(overlaps({ day: "2026-12-12", startTime: "09:00", endTime: "13:00" }, { day: "2026-12-12", startTime: "17:00", endTime: "21:00" })).toBe(false); // σπαστό
  });

  it("εβδομάδα Δευτέρα–Κυριακή", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(weekDays("2026-12-07")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  });
});

describe("πρόγραμμα: βάρδιες", () => {
  let manager: number;
  let nikos: number;
  let maria: number;

  beforeAll(async () => {
    await seeded();
    manager = (await employeeByName("Ελένη")).id;
    nikos = (await employeeByName("Νίκος")).id;
    maria = (await employeeByName("Μαρία")).id;
  });

  it("άτομα: ενεργοί υπάλληλοι, όχι οι κοινοί κωδικοί ταμείων", async () => {
    const db = await getDb();
    const [reg] = await db.query.registers.findMany({ limit: 1 });
    const [code] = await db.insert(schema.employees).values({ name: "Κωδικός Ταμείο 1", role: "cashier", pinHash: "x", registerId: reg.id }).returning();
    const names = (await scheduleEmployees()).map((e) => e.name);
    expect(names).toContain("Νίκος");
    expect(names).not.toContain(code.name);
  });

  it("νέα βάρδια, σύνολο, αλλαγή, επικάλυψη, λάθος ώρες", async () => {
    const s = await upsertShift({ employeeId: nikos, day: "2026-12-08", startTime: "9:00", endTime: "17:00", position: " Ταμείο 1 " }, manager);
    expect(s).toMatchObject({ day: "2026-12-08", startTime: "09:00", endTime: "17:00", position: "Ταμείο 1", minutes: 480 });
    // Σπαστό ωράριο την ίδια μέρα: επιτρέπεται.
    await upsertShift({ employeeId: nikos, day: "2026-12-08", startTime: "19:00", endTime: "23:00" }, manager);
    await expect(upsertShift({ employeeId: nikos, day: "2026-12-08", startTime: "16:00", endTime: "20:00" }, manager)).rejects.toThrow(/πέφτει πάνω/);
    await expect(upsertShift({ employeeId: nikos, day: "2026-12-09", startTime: "09:00", endTime: "09:00" }, manager)).rejects.toThrow(/ίδιες/);
    await expect(upsertShift({ employeeId: nikos, day: "2026-12-09", startTime: "06:00", endTime: "23:30" }, manager)).rejects.toThrow(/ώρες/);
    await expect(upsertShift({ employeeId: nikos, day: "9/12", startTime: "09:00", endTime: "10:00" }, manager)).rejects.toThrow(/ημερομηνία/);
    const changed = await upsertShift({ id: s.id, employeeId: nikos, day: "2026-12-08", startTime: "10:00", endTime: "17:00", position: "Μπαρ 1" }, manager);
    expect([changed.id, changed.minutes, changed.position]).toEqual([s.id, 420, "Μπαρ 1"]);

    const week = await weekSchedule("2026-12-10");
    expect(week.monday).toBe("2026-12-07");
    const mine = week.shifts.filter((x) => x.employeeId === nikos);
    expect(mine.reduce((n, x) => n + x.minutes, 0)).toBe(420 + 240);
    expect((await upcomingShifts(nikos, "2026-12-08", 7)).map((x) => x.startTime)).toEqual(["10:00", "19:00"]);

    const db = await getDb();
    const logs = await db.query.auditLog.findMany({ where: eq(schema.auditLog.entity, "work_shift") });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["shift.create", "shift.update"]));
  });

  it("αντιγραφή στην επόμενη εβδομάδα χωρίς διπλά· διαγραφή", async () => {
    await upsertShift({ employeeId: maria, day: "2026-12-13", startTime: "18:00", endTime: "02:00", position: "Μπαρ 2" }, manager);
    // Στην επόμενη εβδομάδα η Μαρία έχει ήδη κάτι την Κυριακή που πέφτει πάνω: παραλείπεται.
    await upsertShift({ employeeId: maria, day: "2026-12-20", startTime: "20:00", endTime: "23:00" }, manager);
    const r = await copyWeek("2026-12-07", "2026-12-14", manager);
    expect(r).toEqual({ copied: 2, skipped: 1 });
    const next = await weekSchedule("2026-12-14");
    expect(next.shifts.filter((x) => x.employeeId === nikos).map((x) => [x.day, x.startTime])).toEqual([
      ["2026-12-15", "10:00"],
      ["2026-12-15", "19:00"],
    ]);
    // Ξανά: όλα υπάρχουν ήδη.
    expect(await copyWeek("2026-12-07", "2026-12-14", manager)).toEqual({ copied: 0, skipped: 3 });

    const one = next.shifts[0];
    await deleteShift(one.id, manager);
    expect((await weekSchedule("2026-12-14")).shifts.some((x) => x.id === one.id)).toBe(false);
    await expect(deleteShift(one.id, manager)).rejects.toThrow(/δεν βρέθηκε/);
  });
});
