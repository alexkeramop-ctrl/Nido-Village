"use server";
import { revalidatePath } from "next/cache";
import { run } from "@/server/action";
import { requireRole } from "@/server/auth";
import { loadTemplate, quickAddUnit, recordLog, undoOwnLog, upsertDoc, upsertTask, upsertUnit, voidLog, type DocInput, type LogInput, type TaskInput, type UnitInput } from "@/server/services/hygiene";
import type { UnitKind } from "@/lib/hygiene";

function refresh() {
  revalidatePath("/pda/hygiene");
}

/** Καταγραφή από όλο το προσωπικό (κουζίνα, μπαρ, ταμείο). */
export async function recordHygieneAction(input: LogInput) {
  return run(async () => {
    const user = await requireRole("kitchen", "waiter", "cashier", "manager");
    const r = await recordLog(input, user.id);
    refresh();
    return r;
  });
}

export async function voidHygieneAction(id: number, reason: string) {
  return run(async () => {
    const user = await requireRole("manager");
    await voidLog(Number(id), String(reason ?? ""), user.id);
    refresh();
  });
}

export async function saveHygieneUnitAction(input: UnitInput) {
  return run(async () => {
    const user = await requireRole("manager");
    const id = await upsertUnit({ ...input, id: Number.isInteger(input?.id) ? input.id : undefined }, user.id);
    refresh();
    return id;
  });
}

export async function saveHygieneTaskAction(input: TaskInput) {
  return run(async () => {
    const user = await requireRole("manager");
    const id = await upsertTask({ ...input, id: Number.isInteger(input?.id) ? input.id : undefined }, user.id);
    refresh();
    return id;
  });
}

export async function loadHygieneTemplateAction() {
  return run(async () => {
    const user = await requireRole("manager");
    const r = await loadTemplate(user.id);
    refresh();
    return r;
  });
}

export async function saveHygieneDocAction(input: DocInput) {
  return run(async () => {
    const user = await requireRole("manager");
    const id = await upsertDoc({ ...input, id: Number.isInteger(input?.id) ? input.id : undefined }, user.id);
    refresh();
    return id;
  });
}

/** Αναίρεση λάθος πατήματος (μόνο ο ίδιος, στα πρώτα 2 λεπτά). */
export async function undoHygieneAction(id: number) {
  return run(async () => {
    const user = await requireRole("kitchen", "waiter", "cashier", "manager");
    await undoOwnLog(Number(id), user.id);
    refresh();
  });
}

/** Νέο ψυγείο/καταψύκτης/βιτρίνα με ένα πάτημα («Ψυγείο 3»). */
export async function quickAddUnitAction(kind: UnitKind) {
  return run(async () => {
    const user = await requireRole("manager");
    const id = await quickAddUnit(kind, user.id);
    refresh();
    return id;
  });
}
