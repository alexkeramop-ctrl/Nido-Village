import { beforeAll, describe, expect, it } from "vitest";
import { seeded, employeeByName } from "./helpers";
import { defaultExpiry, docStatus, parseTemp, taskDue, weekStart, withinLimits, TEMPLATE_TASKS, TEMPLATE_UNITS } from "@/lib/hygiene";
import {
  ensureHygieneInstalled,
  hygieneAlerts,
  hygieneReminder,
  listDocs,
  listLogs,
  listTasks,
  listUnits,
  loadTemplate,
  missingDocKinds,
  quickAddUnit,
  recordLog,
  todayBoard,
  undoOwnLog,
  unitAlert,
  upsertDoc,
  upsertUnit,
  voidLog,
} from "@/server/services/hygiene";
import { addDays, athensDayStart } from "@/server/services/reports";
import { todayAthens } from "@/server/services/reports";

describe("υγιεινή: κανόνες", () => {
  it("θερμοκρασία από πληκτρολόγιο: κόμμα, μείον, °C· σκουπίδια → null", () => {
    expect(parseTemp("4")).toBe(4);
    expect(parseTemp("3,5")).toBe(3.5);
    expect(parseTemp("-18")).toBe(-18);
    expect(parseTemp("−18,46")).toBe(-18.5);
    expect(parseTemp("4°C")).toBe(4);
    expect(parseTemp(" 75 ")).toBe(75);
    expect(parseTemp("abc")).toBeNull();
    expect(parseTemp("400")).toBeNull();
    expect(parseTemp("")).toBeNull();
  });
  it("όρια: πάνω/κάτω/χωρίς όριο", () => {
    expect(withinLimits(5, null, 5)).toBe(true);
    expect(withinLimits(5.1, null, 5)).toBe(false);
    expect(withinLimits(-15, null, -18)).toBe(false);
    expect(withinLimits(59, 60, null)).toBe(false);
    expect(withinLimits(99, null, null)).toBe(true);
  });
  it("πότε χρωστάμε καθαρισμό: ημέρα, εβδομάδα (από Δευτέρα), μήνας", () => {
    expect(weekStart("2026-12-03")).toBe("2026-11-30"); // Πέμπτη → Δευτέρα
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // Κυριακή
    expect(taskDue("daily", null, "2026-12-03")).toBe(true);
    expect(taskDue("daily", "2026-12-03", "2026-12-03")).toBe(false);
    expect(taskDue("daily", "2026-12-02", "2026-12-03")).toBe(true);
    expect(taskDue("weekly", "2026-11-30", "2026-12-03")).toBe(false);
    expect(taskDue("weekly", "2026-11-29", "2026-12-03")).toBe(true);
    expect(taskDue("monthly", "2026-12-01", "2026-12-31")).toBe(false);
    expect(taskDue("monthly", "2026-11-30", "2026-12-01")).toBe(true);
  });
  it("έγγραφα: λήξη 5 χρόνια για πιστοποιητικό υγείας, 29/2 → 28/2, ειδοποίηση 30 ημέρες πριν", () => {
    expect(defaultExpiry("health", "2024-03-15")).toBe("2029-03-15");
    expect(defaultExpiry("health", "2024-02-29")).toBe("2029-02-28");
    expect(defaultExpiry("license", "2024-03-15")).toBeNull();
    expect(docStatus(null, "2026-12-03")).toBe("none");
    expect(docStatus("2026-12-02", "2026-12-03")).toBe("expired");
    expect(docStatus("2027-01-02", "2026-12-03")).toBe("soon");
    expect(docStatus("2027-01-03", "2026-12-03")).toBe("ok");
  });
});

let staff: number;
let manager: number;

beforeAll(async () => {
  await seeded();
  staff = (await employeeByName("Νίκος")).id;
  manager = (await employeeByName("Ελένη")).id;
});

describe("υγιεινή: καταγραφές", () => {
  it("προεγκατάσταση: την πρώτη φορά μπαίνουν μόνα τους Ψυγείο 1, Ψυγείο 2, Καταψύκτης 1 και το πρόγραμμα· μία φορά", async () => {
    expect(await listUnits()).toHaveLength(0);
    const board = await todayBoard();
    expect(board.units.map((u) => u.name)).toEqual(["Ψυγείο 1", "Ψυγείο 2", "Καταψύκτης 1"]);
    expect(board.tasks).toHaveLength(TEMPLATE_TASKS.length);
    await ensureHygieneInstalled();
    expect(await loadTemplate(manager)).toEqual({ units: 0, tasks: 0 });
    expect((await listUnits()).length).toBe(TEMPLATE_UNITS.length);
  });

  it("νέο ψυγείο με ένα πάτημα: «Ψυγείο 3» με τα όρια του είδους", async () => {
    const id = await quickAddUnit("fridge", manager);
    const u = (await listUnits()).find((x) => x.id === id)!;
    expect(u).toMatchObject({ name: "Ψυγείο 3", kind: "fridge", minC: null, maxC: 5 });
    const id2 = await quickAddUnit("freezer", manager);
    expect((await listUnits()).find((x) => x.id === id2)!.name).toBe("Καταψύκτης 2");
  });

  it("εξοπλισμός: όρια έγκυρα", async () => {
    await expect(upsertUnit({ name: "Χ", kind: "fridge", minC: null, maxC: 5 }, manager)).rejects.toThrow(/όνομα/);
    await expect(upsertUnit({ name: "Ψυγείο Χ", kind: "fridge", minC: 6, maxC: 5 }, manager)).rejects.toThrow(/μικρότερη/);
    await expect(upsertUnit({ name: "Ψυγείο Χ", kind: "fridge", minC: null, maxC: null }, manager)).rejects.toThrow(/όριο/);
    await expect(upsertUnit({ name: "Ψυγείο Χ", kind: "fridge", minC: null, maxC: "abc" }, manager)).rejects.toThrow(/θερμοκρασία/);
  });

  it("ψυγείο: εντός ορίων περνά· εκτός θέλει διορθωτική ενέργεια· η σελίδα «Σήμερα» το δείχνει", async () => {
    const today = todayAthens();
    const fridge = (await listUnits()).find((u) => u.kind === "fridge")!;
    const freezer = (await listUnits()).find((u) => u.kind === "freezer")!;
    let board = await todayBoard(today);
    expect(board.units.find((u) => u.id === fridge.id)!.slots).toEqual({ morning: null, evening: null });

    const ok = await recordLog({ kind: "temp", unitId: fridge.id, valueC: "3,5", signedBy: "Μαρία" }, staff);
    expect(ok.ok).toBe(true);
    board = await todayBoard(today);
    const f = board.units.find((u) => u.id === fridge.id)!;
    expect(f.slots.morning ?? f.slots.evening).toMatchObject({ valueC: 3.5, by: "Μαρία" });
    expect(f.readings[0].by).toBe("Μαρία");

    await expect(recordLog({ kind: "temp", unitId: fridge.id, valueC: 9 }, staff)).rejects.toThrow(/διορθωτική/);
    const out = await recordLog({ kind: "temp", unitId: fridge.id, valueC: 9, note: "Ρύθμιση θερμοστάτη, ξαναμέτρηση σε 30′" }, staff);
    expect(out.ok).toBe(false);
    board = await todayBoard(today);
    expect(board.units.find((u) => u.id === fridge.id)!.alert).toBe("out");

    await recordLog({ kind: "temp", unitId: fridge.id, valueC: 4 }, staff);
    board = await todayBoard(today);
    expect(board.units.find((u) => u.id === fridge.id)!.alert).not.toBe("out");

    // Καταψύκτης: −15 είναι εκτός (όριο −18)
    await expect(recordLog({ kind: "temp", unitId: freezer.id, valueC: "-15" }, staff)).rejects.toThrow(/διορθωτική/);
    expect((await recordLog({ kind: "temp", unitId: freezer.id, valueC: "-19,5" }, staff)).ok).toBe(true);
    await expect(recordLog({ kind: "temp", unitId: freezer.id, valueC: "κρύο" }, staff)).rejects.toThrow(/°C/);
  });

  it("καθαρισμός: ημερήσια εργασία φεύγει από τις «χρωστούμενες» όταν γίνει", async () => {
    const today = todayAthens();
    const daily = (await listTasks()).find((t) => t.frequency === "daily")!;
    expect((await todayBoard(today)).tasks.find((t) => t.id === daily.id)!.due).toBe(true);
    await recordLog({ kind: "task", taskId: daily.id }, staff);
    expect((await todayBoard(today)).tasks.find((t) => t.id === daily.id)!.due).toBe(false);
  });

  it("μαγείρεμα, παραλαβή, λάδι, συμβάν: ο server κρίνει τα όρια", async () => {
    expect((await recordLog({ kind: "cook", stage: "cook", product: "Μπιφτέκι", valueC: 78 }, staff)).ok).toBe(true);
    await expect(recordLog({ kind: "cook", stage: "cook", product: "Μπιφτέκι", valueC: 65 }, staff)).rejects.toThrow(/διορθωτική/);
    await expect(recordLog({ kind: "cook", stage: "cook", product: "", valueC: 80 }, staff)).rejects.toThrow(/προϊόν/);
    expect((await recordLog({ kind: "cook", stage: "cool", product: "Σάλτσα", valueC: 8 }, staff)).ok).toBe(true);
    await expect(recordLog({ kind: "receiving", supplier: "Γαλακτοκομικά Α", product: "Γάλα", accepted: false }, staff)).rejects.toThrow(/διορθωτική/);
    expect((await recordLog({ kind: "receiving", supplier: "Γαλακτοκομικά Α", product: "Γάλα", valueC: 4, accepted: true, docNo: "ΔΑ 123" }, staff)).ok).toBe(true);
    await expect(recordLog({ kind: "oil", fryer: "Φριτέζα", action: "Έλεγχος", valueC: 190, sensoryOk: true }, staff)).rejects.toThrow(/διορθωτική/);
    expect((await recordLog({ kind: "oil", fryer: "Φριτέζα", action: "Αλλαγή λαδιού", sensoryOk: true }, staff)).ok).toBe(true);
    await expect(recordLog({ kind: "incident", note: "" }, staff)).rejects.toThrow(/διορθωτική/);
    expect((await recordLog({ kind: "pest", source: "company", activity: false, note: "Δελτίο 55" }, staff)).ok).toBe(true);
    const board = await todayBoard();
    expect(board.other.map((r) => r.kind)).toEqual(expect.arrayContaining(["cook", "receiving", "oil", "pest"]));
    expect(board.other.find((r) => r.kind === "receiving")!.subject).toContain("Δ.Α. ΔΑ 123");
  });

  it("ακύρωση λάθους: μένει στο αρχείο με αιτιολογία, δεν μετρά στα «Σήμερα»", async () => {
    const today = todayAthens();
    const unit = (await listUnits()).find((u) => u.name === "Ψυγείο 2")!;
    const r = await recordLog({ kind: "temp", unitId: unit.id, valueC: 4 }, staff);
    await expect(voidLog(r.id, "", manager)).rejects.toThrow(/γιατί/);
    await voidLog(r.id, "Λάθος ψυγείο", manager);
    await expect(voidLog(r.id, "ξανά", manager)).rejects.toThrow(/ήδη/);
    expect((await todayBoard(today)).units.find((u) => u.id === unit.id)!.readings).toHaveLength(0);
    const rows = await listLogs({ from: today, to: today, kind: "temp" });
    const v = rows.find((x) => x.id === r.id)!;
    expect(v.voided?.reason).toBe("Λάθος ψυγείο");
    expect(v.limits).toEqual({ minC: null, maxC: 5 });
    expect(rows.every((x) => x.kind === "temp")).toBe(true);
  });

  it("φάκελος: λήξη πιστοποιητικού αυτόματα· λείπουν τα υποχρεωτικά", async () => {
    await expect(upsertDoc({ kind: "health", issuedOn: "2024-03-15" }, manager)).rejects.toThrow(/εργαζομένου/);
    await expect(upsertDoc({ kind: "health", person: "Μαρία Π." }, manager)).rejects.toThrow(/έκδοσης/);
    const id = await upsertDoc({ kind: "health", person: "Μαρία Π.", issuedOn: "2024-03-15" }, manager);
    const docs = await listDocs("2026-12-03");
    const d = docs.find((x) => x.id === id)!;
    expect(d.expiresOn).toBe("2029-03-15");
    expect(d.status).toBe("ok");
    const missing = missingDocKinds(docs);
    expect(missing).not.toContain("health");
    expect(missing).toEqual(expect.arrayContaining(["pest", "water", "license"]));
    await expect(upsertDoc({ kind: "pest", issuedOn: "2026-01-10", expiresOn: "2025-01-10" }, manager)).rejects.toThrow(/μετά/);
    const alerts = await hygieneAlerts();
    expect(alerts.docs).toBeGreaterThan(0);
  });
});

describe("υγιεινή: πρωί/απόγευμα και υπενθυμίσεις (ποτέ αυτόματη τιμή)", () => {
  const today = "2026-12-03";
  const at = (h: number, m = 0) => new Date(athensDayStart(today).getTime() + (h * 60 + m) * 60_000).toISOString();
  it("πρωινή: υπενθύμιση από τις 10:00, εκπρόθεσμη από τις 12:00· απογευματινή από τις 18:00· εκτός ορίων πρώτα", () => {
    expect(unitAlert([], 9)).toBeNull();
    expect(unitAlert([], 10)).toBe("due");
    expect(unitAlert([], 12)).toBe("late");
    expect(unitAlert([{ at: at(9, 15), ok: true }], 13)).toBeNull();
    expect(unitAlert([{ at: at(12, 40), ok: true }], 13)).toBeNull(); // μετρήθηκε αργά: γράφτηκε με την πραγματική ώρα
    expect(unitAlert([{ at: at(9, 15), ok: true }], 18)).toBe("due");
    expect(unitAlert([{ at: at(9, 15), ok: true }, { at: at(18, 30), ok: true }], 21)).toBeNull();
    expect(unitAlert([{ at: at(9, 15), ok: false }], 9)).toBe("out");
    expect(unitAlert([{ at: at(15, 0), ok: true }], 16)).toBe("late"); // μόνο απογευματινή: η πρωινή λείπει
  });

  it("ταμείο: πόσα ψυγεία θέλουν μέτρηση (αύριο στις 13:00, χωρίς καμία = όλα εκπρόθεσμα)", async () => {
    const tomorrow1pm = new Date(athensDayStart(addDays(todayAthens(), 1)).getTime() + 13 * 3600_000);
    const r = await hygieneReminder(tomorrow1pm);
    expect(r).toEqual({ due: (await listUnits()).length, late: true, out: 0 });
    const tomorrow9am = new Date(athensDayStart(addDays(todayAthens(), 1)).getTime() + 9 * 3600_000);
    expect(await hygieneReminder(tomorrow9am)).toEqual({ due: 0, late: false, out: 0 });
  });

  it("αναίρεση λάθος πατήματος: μόνο ο ίδιος και μόνο 2 λεπτά", async () => {
    const unit = (await listUnits()).find((u) => u.name === "Ψυγείο 1")!;
    const a = await recordLog({ kind: "temp", unitId: unit.id, valueC: 3 }, staff);
    await expect(undoOwnLog(a.id, manager)).rejects.toThrow(/2 λεπτά/);
    await expect(undoOwnLog(a.id, staff, Date.now() + 3 * 60_000)).rejects.toThrow(/2 λεπτά/);
    await undoOwnLog(a.id, staff);
    const row = (await listLogs({ from: todayAthens(), to: todayAthens(), kind: "temp" })).find((x) => x.id === a.id)!;
    expect(row.voided?.reason).toMatch(/Αναίρεση/);
  });
});
