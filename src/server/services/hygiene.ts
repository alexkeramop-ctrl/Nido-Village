/**
 * Υγιεινή (HACCP): εξοπλισμός με όρια, πρόγραμμα καθαρισμού, καταγραφές και έγγραφα του φακέλου ελέγχου.
 * Οι καταγραφές δεν σβήνονται: ένα λάθος ακυρώνεται με αιτιολογία από υπεύθυνο και μένει ορατό στο αρχείο.
 * Κανόνες/όρια: src/lib/hygiene.ts.
 */
import { and, asc, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audit } from "@/server/audit";
import {
  COOK_STAGES,
  DOC_KINDS,
  FREQUENCIES,
  LOG_KINDS,
  OIL_ACTIONS,
  OIL_MAX_C,
  READINGS_PER_DAY,
  SLOTS,
  UNIT_BASE_NAME,
  athensHour,
  slotOfHour,
  TEMPLATE_TASKS,
  TEMPLATE_UNITS,
  UNIT_KINDS,
  defaultExpiry,
  docStatus,
  parseTemp,
  periodStart,
  taskDue,
  withinLimits,
  type CookStage,
  type DocKind,
  type DocStatus,
  type Frequency,
  type LogKind,
  type UnitKind,
} from "@/lib/hygiene";
import { addDays, athensDayStart, todayAthens } from "./reports";

const numOrNull = (v: string | null | undefined) => (v == null ? null : Number(v));
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** 3.5 -> "3,5°C" */
const degC = (n: number) => `${String(n).replace(".", ",")}°C`;

/* ------------------------------ Εξοπλισμός ------------------------------ */

export type HygieneUnit = { id: number; name: string; kind: UnitKind; minC: number | null; maxC: number | null; active: boolean; sort: number };

export async function listUnits(includeInactive = false): Promise<HygieneUnit[]> {
  const db = await getDb();
  const rows = await db.query.hygieneUnits.findMany({
    where: includeInactive ? undefined : eq(schema.hygieneUnits.active, true),
    orderBy: [asc(schema.hygieneUnits.sort), asc(schema.hygieneUnits.id)],
  });
  return rows.map((u) => ({ id: u.id, name: u.name, kind: u.kind, minC: numOrNull(u.minC), maxC: numOrNull(u.maxC), active: u.active, sort: u.sort }));
}

export type UnitInput = { id?: number; name: string; kind: UnitKind; minC: number | string | null; maxC: number | string | null; active?: boolean; sort?: number };

export async function upsertUnit(input: UnitInput, by: number): Promise<number> {
  const db = await getDb();
  const name = text(input.name, 60);
  if (name.length < 2) throw new Error("Γράψε όνομα (π.χ. «Ψυγείο κουζίνας»)");
  if (!(input.kind in UNIT_KINDS)) throw new Error("Μη έγκυρο είδος εξοπλισμού");
  const minC = input.minC === "" || input.minC == null ? null : parseTemp(input.minC);
  const maxC = input.maxC === "" || input.maxC == null ? null : parseTemp(input.maxC);
  if ((input.minC !== "" && input.minC != null && minC == null) || (input.maxC !== "" && input.maxC != null && maxC == null)) throw new Error("Μη έγκυρη θερμοκρασία ορίου");
  if (minC == null && maxC == null) throw new Error("Βάλε τουλάχιστον ένα όριο (ελάχιστη ή μέγιστη θερμοκρασία)");
  if (minC != null && maxC != null && minC >= maxC) throw new Error("Η ελάχιστη θερμοκρασία πρέπει να είναι μικρότερη από τη μέγιστη");
  const values = {
    name,
    kind: input.kind,
    minC: minC == null ? null : String(minC),
    maxC: maxC == null ? null : String(maxC),
    active: input.active !== false,
    sort: Number.isInteger(input.sort) ? Number(input.sort) : 0,
  };
  if (input.id) {
    const [row] = await db.update(schema.hygieneUnits).set(values).where(eq(schema.hygieneUnits.id, input.id)).returning({ id: schema.hygieneUnits.id });
    if (!row) throw new Error("Δεν βρέθηκε ο εξοπλισμός");
    await audit(db, by, "hygiene.unit.update", "hygiene_unit", row.id, values);
    return row.id;
  }
  const [row] = await db.insert(schema.hygieneUnits).values(values).returning({ id: schema.hygieneUnits.id });
  await audit(db, by, "hygiene.unit.create", "hygiene_unit", row.id, values);
  return row.id;
}

/* --------------------------- Πρόγραμμα καθαρισμού --------------------------- */

export type HygieneTask = { id: number; name: string; area: string; frequency: Frequency; instructions: string | null; active: boolean; sort: number };

export async function listTasks(includeInactive = false): Promise<HygieneTask[]> {
  const db = await getDb();
  const rows = await db.query.hygieneTasks.findMany({
    where: includeInactive ? undefined : eq(schema.hygieneTasks.active, true),
    orderBy: [asc(schema.hygieneTasks.sort), asc(schema.hygieneTasks.id)],
  });
  return rows.map((t) => ({ id: t.id, name: t.name, area: t.area, frequency: t.frequency, instructions: t.instructions, active: t.active, sort: t.sort }));
}

export type TaskInput = { id?: number; name: string; area: string; frequency: Frequency; instructions?: string | null; active?: boolean; sort?: number };

export async function upsertTask(input: TaskInput, by: number): Promise<number> {
  const db = await getDb();
  const name = text(input.name, 80);
  if (name.length < 2) throw new Error("Γράψε τι καθαρίζεται");
  if (!(input.frequency in FREQUENCIES)) throw new Error("Μη έγκυρη συχνότητα");
  const values = {
    name,
    area: text(input.area, 40) || "Γενικά",
    frequency: input.frequency,
    instructions: text(input.instructions, 400) || null,
    active: input.active !== false,
    sort: Number.isInteger(input.sort) ? Number(input.sort) : 0,
  };
  if (input.id) {
    const [row] = await db.update(schema.hygieneTasks).set(values).where(eq(schema.hygieneTasks.id, input.id)).returning({ id: schema.hygieneTasks.id });
    if (!row) throw new Error("Δεν βρέθηκε η εργασία");
    await audit(db, by, "hygiene.task.update", "hygiene_task", row.id, values);
    return row.id;
  }
  const [row] = await db.insert(schema.hygieneTasks).values(values).returning({ id: schema.hygieneTasks.id });
  await audit(db, by, "hygiene.task.create", "hygiene_task", row.id, values);
  return row.id;
}

/** Φορτώνει τα πρότυπα (ψυγεία + πρόγραμμα καθαρισμού). Ό,τι υπάρχει ήδη με το ίδιο όνομα δεν ξαναμπαίνει. */
export async function loadTemplate(by: number | null): Promise<{ units: number; tasks: number }> {
  const db = await getDb();
  const [units, tasks] = await Promise.all([listUnits(true), listTasks(true)]);
  const haveU = new Set(units.map((u) => u.name.toLocaleLowerCase("el")));
  const haveT = new Set(tasks.map((t) => t.name.toLocaleLowerCase("el")));
  const newU = TEMPLATE_UNITS.filter((u) => !haveU.has(u.name.toLocaleLowerCase("el"))).map((u, i) => {
    const k = UNIT_KINDS[u.kind];
    return { name: u.name, kind: u.kind, minC: k.minC == null ? null : String(k.minC), maxC: k.maxC == null ? null : String(k.maxC), sort: units.length + i };
  });
  const newT = TEMPLATE_TASKS.filter((t) => !haveT.has(t.name.toLocaleLowerCase("el"))).map((t, i) => ({ ...t, instructions: t.instructions || null, sort: tasks.length + i }));
  if (newU.length) await db.insert(schema.hygieneUnits).values(newU);
  if (newT.length) await db.insert(schema.hygieneTasks).values(newT);
  await audit(db, by, "hygiene.template", "hygiene", null, { units: newU.length, tasks: newT.length });
  return { units: newU.length, tasks: newT.length };
}

/**
 * Προεγκατάσταση: την ΠΡΩΤΗ φορά (καμία ρύθμιση υγιεινής) μπαίνουν μόνα τους τα ψυγεία και το πρόγραμμα καθαρισμού.
 * Μία φορά για πάντα (σημάδι στις ρυθμίσεις), ώστε να μην ξαναμπούν αν ο υπεύθυνος τα απενεργοποιήσει.
 */
export async function ensureHygieneInstalled(): Promise<void> {
  const db = await getDb();
  const KEY = "hygiene_installed";
  if (await db.query.settings.findFirst({ where: eq(schema.settings.key, KEY), columns: { key: true } })) return;
  const won = await db
    .insert(schema.settings)
    .values({ key: KEY, value: { at: new Date().toISOString() } })
    .onConflictDoNothing()
    .returning({ key: schema.settings.key });
  if (!won.length) return; // άλλη συσκευή το έκανε ταυτόχρονα
  const [u, t] = await Promise.all([db.select({ n: sql<number>`count(*)::int` }).from(schema.hygieneUnits), db.select({ n: sql<number>`count(*)::int` }).from(schema.hygieneTasks)]);
  if (!u[0].n && !t[0].n) await loadTemplate(null);
}

/** Νέο ψυγείο/καταψύκτη/βιτρίνα με ένα πάτημα: «Ψυγείο 3» με τα όρια του είδους. */
export async function quickAddUnit(kind: UnitKind, by: number): Promise<number> {
  if (!(kind in UNIT_KINDS)) throw new Error("Μη έγκυρο είδος εξοπλισμού");
  const units = await listUnits(true);
  const base = UNIT_BASE_NAME[kind];
  const taken = new Set(units.map((u) => u.name.toLocaleLowerCase("el")));
  let n = 1;
  while (taken.has(`${base} ${n}`.toLocaleLowerCase("el"))) n++;
  const k = UNIT_KINDS[kind];
  return upsertUnit({ name: `${base} ${n}`, kind, minC: k.minC, maxC: k.maxC, sort: units.length }, by);
}

/* -------------------------------- Καταγραφές -------------------------------- */

export type LogInput =
  | { kind: "temp"; unitId: number; valueC: number | string; note?: string | null; signedBy?: string | null }
  | { kind: "cook"; stage: CookStage; product: string; valueC: number | string; note?: string | null; signedBy?: string | null }
  | { kind: "task"; taskId: number; note?: string | null; signedBy?: string | null }
  | { kind: "receiving"; supplier: string; product: string; valueC?: number | string | null; accepted: boolean; docNo?: string | null; note?: string | null; signedBy?: string | null }
  | { kind: "oil"; fryer: string; action: string; valueC?: number | string | null; sensoryOk: boolean; note?: string | null; signedBy?: string | null }
  | { kind: "pest"; source: "company" | "own"; activity: boolean; note?: string | null; signedBy?: string | null }
  | { kind: "incident"; note: string; signedBy?: string | null };

export type RecordResult = { id: number; ok: boolean; message: string };

function needValue(raw: number | string | null | undefined, what = "θερμοκρασία"): number {
  const v = parseTemp(raw);
  if (v == null) throw new Error(`Γράψε ${what} σε °C (π.χ. 4 ή -18,5)`);
  return v;
}

/**
 * Νέα καταγραφή. Το «εντός ορίων» το κρίνει ο server από τα όρια (όχι η οθόνη).
 * Όταν κάτι δεν είναι εντάξει, η διορθωτική ενέργεια (note) είναι υποχρεωτική: αυτό ζητά ο ελεγκτής να βλέπει.
 */
export async function recordLog(input: LogInput, employeeId: number): Promise<RecordResult> {
  const db = await getDb();
  if (!input || !(input.kind in LOG_KINDS)) throw new Error("Μη έγκυρο είδος καταγραφής");
  const note = text(input.note, 400) || null;
  const signedBy = text(input.signedBy, 40);
  const details: Record<string, string> = signedBy ? { signedBy } : {};
  let unitId: number | null = null;
  let taskId: number | null = null;
  let valueC: number | null = null;
  let ok = true;
  let message = "Καταγράφηκε";

  switch (input.kind) {
    case "temp": {
      const unit = await db.query.hygieneUnits.findFirst({ where: and(eq(schema.hygieneUnits.id, Number(input.unitId)), eq(schema.hygieneUnits.active, true)) });
      if (!unit) throw new Error("Δεν βρέθηκε το ψυγείο");
      unitId = unit.id;
      valueC = needValue(input.valueC);
      ok = withinLimits(valueC, numOrNull(unit.minC), numOrNull(unit.maxC));
      message = ok ? `${unit.name}: ${degC(valueC)} ✓` : `${unit.name}: ${degC(valueC)} εκτός ορίων`;
      break;
    }
    case "cook": {
      const stage = COOK_STAGES[input.stage];
      if (!stage) throw new Error("Μη έγκυρο στάδιο");
      const product = text(input.product, 60);
      if (product.length < 2) throw new Error("Γράψε ποιο προϊόν μετρήθηκε");
      valueC = needValue(input.valueC);
      ok = withinLimits(valueC, stage.minC, stage.maxC);
      Object.assign(details, { stage: input.stage, product });
      message = ok ? `${product}: ${degC(valueC)} ✓` : `${product}: ${degC(valueC)} εκτός ορίου (${stage.hint})`;
      break;
    }
    case "task": {
      const task = await db.query.hygieneTasks.findFirst({ where: and(eq(schema.hygieneTasks.id, Number(input.taskId)), eq(schema.hygieneTasks.active, true)) });
      if (!task) throw new Error("Δεν βρέθηκε η εργασία καθαρισμού");
      taskId = task.id;
      message = `✓ ${task.name}`;
      break;
    }
    case "receiving": {
      const supplier = text(input.supplier, 60);
      const product = text(input.product, 80);
      if (supplier.length < 2) throw new Error("Γράψε τον προμηθευτή");
      if (product.length < 2) throw new Error("Γράψε τι παραλήφθηκε");
      if (input.valueC != null && String(input.valueC).trim() !== "") valueC = needValue(input.valueC);
      ok = input.accepted === true;
      Object.assign(details, { supplier, product });
      const docNo = text(input.docNo, 40);
      if (docNo) details.docNo = docNo;
      message = ok ? `Παραλαβή ${supplier} ✓` : `Απόρριψη παραλαβής ${supplier}`;
      break;
    }
    case "oil": {
      const fryer = text(input.fryer, 40) || "Φριτέζα";
      const action = (OIL_ACTIONS as readonly string[]).includes(input.action) ? input.action : OIL_ACTIONS[0];
      if (input.valueC != null && String(input.valueC).trim() !== "") valueC = needValue(input.valueC);
      ok = input.sensoryOk === true && (valueC == null || valueC <= OIL_MAX_C);
      Object.assign(details, { fryer, action });
      message = ok ? `${fryer}: ${action} ✓` : `${fryer}: χρειάζεται ενέργεια`;
      break;
    }
    case "pest": {
      ok = input.activity !== true;
      details.source = input.source === "company" ? "company" : "own";
      message = ok ? "Καταγράφηκε έλεγχος" : "Καταγράφηκαν ίχνη: ειδοποίησε το συνεργείο";
      break;
    }
    case "incident": {
      ok = false;
      message = "Καταγράφηκε το συμβάν";
      break;
    }
  }
  if (!ok && (!note || note.length < 3)) throw new Error("Γράψε τη διορθωτική ενέργεια (τι έκανες γι' αυτό)");

  const [row] = await db
    .insert(schema.hygieneLogs)
    .values({ kind: input.kind, unitId, taskId, valueC: valueC == null ? null : String(valueC), ok, details: Object.keys(details).length ? details : null, note, employeeId })
    .returning({ id: schema.hygieneLogs.id });
  return { id: row.id, ok, message };
}

/** «Αναίρεση» λάθος πατήματος: μόνο η δική του καταγραφή και μόνο στα πρώτα 2 λεπτά (μένει ορατή ως ακυρωμένη). */
export async function undoOwnLog(id: number, employeeId: number, now = Date.now()): Promise<void> {
  const db = await getDb();
  const row = await db.query.hygieneLogs.findFirst({ where: eq(schema.hygieneLogs.id, id) });
  if (!row || row.voidedAt) throw new Error("Η καταγραφή δεν βρέθηκε ή έχει ήδη ακυρωθεί");
  if (row.employeeId !== employeeId || now - row.createdAt.getTime() > 120_000) throw new Error("Η αναίρεση γίνεται μόνο στα πρώτα 2 λεπτά. Ζήτα από τον υπεύθυνο να την ακυρώσει.");
  await voidLog(id, "Αναίρεση από τον ίδιο (λάθος πάτημα)", employeeId);
}

/** Ακύρωση λανθασμένης καταγραφής (μένει ορατή με διαγράμμιση και αιτιολογία). */
export async function voidLog(id: number, reason: string, by: number): Promise<void> {
  const db = await getDb();
  const why = text(reason, 200);
  if (why.length < 3) throw new Error("Γράψε γιατί ακυρώνεται");
  const [row] = await db
    .update(schema.hygieneLogs)
    .set({ voidedAt: new Date(), voidReason: why, voidedBy: by })
    .where(and(eq(schema.hygieneLogs.id, id), isNull(schema.hygieneLogs.voidedAt)))
    .returning({ id: schema.hygieneLogs.id });
  if (!row) throw new Error("Η καταγραφή δεν βρέθηκε ή έχει ήδη ακυρωθεί");
  await audit(db, by, "hygiene.log.void", "hygiene_log", id, { reason: why });
}

export type LogRow = {
  id: number;
  at: string;
  kind: LogKind;
  subject: string;
  valueC: number | null;
  limits: { minC: number | null; maxC: number | null } | null;
  ok: boolean;
  details: Record<string, string>;
  note: string | null;
  by: string;
  voided: { at: string; reason: string | null; by: string | null } | null;
};

function subjectOf(kind: LogKind, unit: string | null, task: string | null, d: Record<string, string>): string {
  switch (kind) {
    case "temp":
      return unit ?? "Ψυγείο";
    case "task":
      return task ?? "Καθαρισμός";
    case "cook":
      return `${d.product ?? ""} · ${COOK_STAGES[d.stage as CookStage]?.label ?? ""}`;
    case "receiving":
      return `${d.supplier ?? ""}: ${d.product ?? ""}${d.docNo ? ` (Δ.Α. ${d.docNo})` : ""}`;
    case "oil":
      return `${d.fryer ?? "Φριτέζα"} · ${d.action ?? ""}`;
    case "pest":
      return d.source === "company" ? "Επίσκεψη συνεργείου" : "Αυτοέλεγχος";
    default:
      return LOG_KINDS[kind].label;
  }
}

/** Καταγραφές σε διάστημα ημερών (Αθήνα), χρονολογικά, όπως ένα χάρτινο ημερολόγιο. */
export async function listLogs(range: { from: string; to: string; kind?: LogKind | null }, limit = 3000): Promise<LogRow[]> {
  const db = await getDb();
  if (!ISO_DATE.test(range.from) || !ISO_DATE.test(range.to)) throw new Error("Μη έγκυρες ημερομηνίες");
  const conds = [gte(schema.hygieneLogs.createdAt, athensDayStart(range.from)), lt(schema.hygieneLogs.createdAt, athensDayStart(addDays(range.to, 1)))];
  if (range.kind && range.kind in LOG_KINDS) conds.push(eq(schema.hygieneLogs.kind, range.kind));
  const rows = await db.query.hygieneLogs.findMany({
    where: and(...conds),
    orderBy: [asc(schema.hygieneLogs.createdAt), asc(schema.hygieneLogs.id)],
    limit,
    with: { unit: true, task: true, employee: { columns: { name: true } } },
  });
  const voiders = new Map<number, string>();
  const ids = [...new Set(rows.map((r) => r.voidedBy).filter((x): x is number => x != null))];
  if (ids.length) {
    const emps = await db.query.employees.findMany({ where: (e, { inArray }) => inArray(e.id, ids), columns: { id: true, name: true } });
    for (const e of emps) voiders.set(e.id, e.name);
  }
  return rows.map((r) => {
    const d = r.details ?? {};
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      kind: r.kind,
      subject: subjectOf(r.kind, r.unit?.name ?? null, r.task?.name ?? null, d),
      valueC: numOrNull(r.valueC),
      limits: r.unit ? { minC: numOrNull(r.unit.minC), maxC: numOrNull(r.unit.maxC) } : r.kind === "cook" ? { minC: COOK_STAGES[d.stage as CookStage]?.minC ?? null, maxC: COOK_STAGES[d.stage as CookStage]?.maxC ?? null } : r.kind === "oil" ? { minC: null, maxC: OIL_MAX_C } : null,
      ok: r.ok,
      details: d,
      note: r.note,
      by: d.signedBy && d.signedBy !== r.employee?.name ? `${d.signedBy} (${r.employee?.name ?? "–"})` : (r.employee?.name ?? "–"),
      voided: r.voidedAt ? { at: r.voidedAt.toISOString(), reason: r.voidReason, by: r.voidedBy ? (voiders.get(r.voidedBy) ?? null) : null } : null,
    };
  });
}

/* --------------------------------- Έγγραφα --------------------------------- */

export type HygieneDoc = { id: number; kind: DocKind; title: string; person: string | null; issuedOn: string | null; expiresOn: string | null; note: string | null; active: boolean; status: DocStatus };

export async function listDocs(today = todayAthens(), includeInactive = false): Promise<HygieneDoc[]> {
  const db = await getDb();
  const rows = await db.query.hygieneDocs.findMany({
    where: includeInactive ? undefined : eq(schema.hygieneDocs.active, true),
    orderBy: [asc(schema.hygieneDocs.kind), asc(schema.hygieneDocs.title), desc(schema.hygieneDocs.id)],
  });
  return rows.map((d) => ({ id: d.id, kind: d.kind, title: d.title, person: d.person, issuedOn: d.issuedOn, expiresOn: d.expiresOn, note: d.note, active: d.active, status: docStatus(d.expiresOn, today) }));
}

export type DocInput = { id?: number; kind: DocKind; title?: string | null; person?: string | null; issuedOn?: string | null; expiresOn?: string | null; note?: string | null; active?: boolean };

export async function upsertDoc(input: DocInput, by: number): Promise<number> {
  const db = await getDb();
  const meta = DOC_KINDS[input.kind];
  if (!meta) throw new Error("Μη έγκυρο είδος εγγράφου");
  const person = text(input.person, 60) || null;
  if (meta.perPerson && !person) throw new Error("Γράψε το όνομα του εργαζομένου");
  const issuedOn = text(input.issuedOn, 10) || null;
  let expiresOn = text(input.expiresOn, 10) || null;
  if (issuedOn && !ISO_DATE.test(issuedOn)) throw new Error("Μη έγκυρη ημερομηνία έκδοσης");
  if (expiresOn && !ISO_DATE.test(expiresOn)) throw new Error("Μη έγκυρη ημερομηνία λήξης");
  if (input.kind === "health" && !issuedOn && !expiresOn) throw new Error("Βάλε ημερομηνία έκδοσης: το πιστοποιητικό υγείας ισχύει 5 χρόνια από αυτήν");
  if (!expiresOn) expiresOn = defaultExpiry(input.kind, issuedOn);
  if (issuedOn && expiresOn && expiresOn <= issuedOn) throw new Error("Η λήξη πρέπει να είναι μετά την έκδοση");
  const values = { kind: input.kind, title: text(input.title, 120) || meta.label, person, issuedOn, expiresOn, note: text(input.note, 400) || null, active: input.active !== false };
  if (input.id) {
    const [row] = await db.update(schema.hygieneDocs).set(values).where(eq(schema.hygieneDocs.id, input.id)).returning({ id: schema.hygieneDocs.id });
    if (!row) throw new Error("Δεν βρέθηκε το έγγραφο");
    await audit(db, by, "hygiene.doc.update", "hygiene_doc", row.id, values);
    return row.id;
  }
  const [row] = await db.insert(schema.hygieneDocs).values(values).returning({ id: schema.hygieneDocs.id });
  await audit(db, by, "hygiene.doc.create", "hygiene_doc", row.id, values);
  return row.id;
}

/** Είδη εγγράφων που ο φάκελος πρέπει να έχει και δεν έχουν καταχωρηθεί. */
export function missingDocKinds(docs: HygieneDoc[]): DocKind[] {
  const have = new Set(docs.filter((d) => d.active).map((d) => d.kind));
  return (Object.keys(DOC_KINDS) as DocKind[]).filter((k) => DOC_KINDS[k].required === "yes" && !have.has(k));
}

/* ------------------------------ Η σημερινή μέρα ------------------------------ */

export type TodayBoard = {
  today: string;
  readingsPerDay: number;
  /** Ώρα Αθήνας τη στιγμή του υπολογισμού (για τις υπενθυμίσεις πρωί/απόγευμα). */
  hour: number;
  units: (HygieneUnit & {
    readings: Reading[];
    /** Η πρώτη μέτρηση κάθε βάρδιας (πρωί ως τις 14:00, απόγευμα μετά). */
    slots: { morning: Reading | null; evening: Reading | null };
    /** out = εκτός ορίων · late = η πρωινή δεν έγινε ως τις 12:00 · due = ώρα για μέτρηση */
    alert: "out" | "late" | "due" | null;
  })[];
  tasks: (HygieneTask & { due: boolean; lastAt: string | null })[];
  other: LogRow[];
  docAlerts: HygieneDoc[];
  missingDocs: DocKind[];
};

type Reading = { id: number; at: string; valueC: number; ok: boolean; note: string | null; by: string; employeeId: number };

/** Τι χρωστάμε σε ένα ψυγείο αυτή την ώρα (καμία συμπλήρωση: μόνο υπενθύμιση). */
export function unitAlert(readings: Pick<Reading, "at" | "ok">[], hour: number): "out" | "late" | "due" | null {
  const last = readings.at(-1);
  if (last && !last.ok) return "out";
  const has = (slot: "morning" | "evening") => readings.some((r) => slotOfHour(athensHour(new Date(r.at))) === slot);
  if (!has("morning") && hour >= SLOTS.morningDeadline) return "late";
  if (!has("morning") && hour >= SLOTS.morningRemindFrom) return "due";
  if (!has("evening") && hour >= SLOTS.eveningRemindFrom) return "due";
  return null;
}

export async function todayBoard(today = todayAthens(), now = new Date()): Promise<TodayBoard> {
  await ensureHygieneInstalled();
  const db = await getDb();
  // Παλιότερη ημέρα (αρχείο/tests): όλες οι βάρδιες έχουν περάσει.
  const hour = today === todayAthens(now) ? athensHour(now) : 23;
  const start = athensDayStart(today);
  const end = athensDayStart(addDays(today, 1));
  const earliest = [periodStart("weekly", today), periodStart("monthly", today)].sort()[0];
  const [units, tasks, todays, lastTasks, docs] = await Promise.all([
    listUnits(),
    listTasks(),
    db.query.hygieneLogs.findMany({
      where: and(gte(schema.hygieneLogs.createdAt, start), lt(schema.hygieneLogs.createdAt, end), isNull(schema.hygieneLogs.voidedAt)),
      orderBy: [asc(schema.hygieneLogs.createdAt)],
      with: { employee: { columns: { name: true } } },
    }),
    db
      .select({ taskId: schema.hygieneLogs.taskId, last: sql<Date>`max(${schema.hygieneLogs.createdAt})`.mapWith((v) => new Date(v as string)) })
      .from(schema.hygieneLogs)
      .where(and(eq(schema.hygieneLogs.kind, "task"), isNull(schema.hygieneLogs.voidedAt), gte(schema.hygieneLogs.createdAt, athensDayStart(earliest))))
      .groupBy(schema.hygieneLogs.taskId),
    listDocs(today),
  ]);
  const byName = (r: (typeof todays)[number]) => (r.details?.signedBy ? r.details.signedBy : (r.employee?.name ?? "–"));
  const lastByTask = new Map(lastTasks.filter((r) => r.taskId != null).map((r) => [r.taskId as number, r.last]));
  const otherIds = new Set(todays.filter((r) => r.kind !== "temp" && r.kind !== "task").map((r) => r.id));
  const other = otherIds.size ? (await listLogs({ from: today, to: today })).filter((r) => otherIds.has(r.id)) : [];
  return {
    today,
    hour,
    readingsPerDay: READINGS_PER_DAY,
    units: units.map((u) => {
      const readings: Reading[] = todays
        .filter((r) => r.kind === "temp" && r.unitId === u.id)
        .map((r) => ({ id: r.id, at: r.createdAt.toISOString(), valueC: Number(r.valueC), ok: r.ok, note: r.note, by: byName(r), employeeId: r.employeeId }));
      const first = (slot: "morning" | "evening") => readings.find((r) => slotOfHour(athensHour(new Date(r.at))) === slot) ?? null;
      return { ...u, readings, slots: { morning: first("morning"), evening: first("evening") }, alert: unitAlert(readings, hour) };
    }),
    tasks: tasks.map((t) => {
      const last = lastByTask.get(t.id) ?? null;
      return { ...t, lastAt: last?.toISOString() ?? null, due: taskDue(t.frequency, last ? todayAthens(last) : null, today) };
    }),
    other,
    docAlerts: docs.filter((d) => d.status === "expired" || d.status === "soon"),
    missingDocs: missingDocKinds(docs),
  };
}

/** Σύνοψη για ειδοποιήσεις (π.χ. αρχική διαχείρισης): ψυγεία χωρίς μέτρηση, εκτός ορίων, έγγραφα που λήγουν. */
export async function hygieneAlerts(today = todayAthens()) {
  const b = await todayBoard(today);
  return {
    missing: b.units.filter((u) => u.alert === "late" || u.alert === "due").length,
    out: b.units.filter((u) => u.alert === "out").length,
    tasksDue: b.tasks.filter((t) => t.due && t.frequency === "daily").length,
    docs: b.docAlerts.length + b.missingDocs.length,
  };
}

/** Υπενθύμιση για το ταμείο: πόσα ψυγεία θέλουν μέτρηση ΤΩΡΑ (ή είναι εκτός ορίων). Ελαφριά: 2 ερωτήματα. */
export async function hygieneReminder(now = new Date()): Promise<{ due: number; late: boolean; out: number }> {
  const db = await getDb();
  const today = todayAthens(now);
  const hour = athensHour(now);
  const [units, logs] = await Promise.all([
    db.select({ id: schema.hygieneUnits.id }).from(schema.hygieneUnits).where(eq(schema.hygieneUnits.active, true)),
    db
      .select({ unitId: schema.hygieneLogs.unitId, at: schema.hygieneLogs.createdAt, ok: schema.hygieneLogs.ok })
      .from(schema.hygieneLogs)
      .where(and(eq(schema.hygieneLogs.kind, "temp"), isNull(schema.hygieneLogs.voidedAt), gte(schema.hygieneLogs.createdAt, athensDayStart(today))))
      .orderBy(asc(schema.hygieneLogs.createdAt)),
  ]);
  let due = 0;
  let out = 0;
  let late = false;
  for (const u of units) {
    const a = unitAlert(
      logs.filter((l) => l.unitId === u.id).map((l) => ({ at: l.at.toISOString(), ok: l.ok })),
      hour,
    );
    if (a === "out") out++;
    if (a === "late" || a === "due") due++;
    if (a === "late") late = true;
  }
  return { due, late, out };
}
