"use server";
import { revalidatePath } from "next/cache";
import { run } from "@/server/action";
import { requireRole } from "@/server/auth";
import { loadTemplate, recordLog, upsertDoc, upsertTask, upsertUnit, voidLog, type DocInput, type LogInput, type TaskInput, type UnitInput } from "@/server/services/hygiene";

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
