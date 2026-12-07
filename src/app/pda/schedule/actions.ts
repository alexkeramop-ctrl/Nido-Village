"use server";
import { revalidatePath } from "next/cache";
import { run } from "@/server/action";
import { requireRole } from "@/server/auth";
import { copyWeek, deleteShift, upsertShift, type ShiftInput } from "@/server/services/schedule";

const refresh = () => revalidatePath("/pda/schedule");

/** Βάρδια: μόνο υπεύθυνος/διαχειριστής (το προσωπικό βλέπει). */
export async function saveShiftAction(input: ShiftInput) {
  return run(async () => {
    const user = await requireRole("manager");
    const s = await upsertShift({ ...input, id: Number.isInteger(input?.id) ? input.id : undefined }, user.id);
    refresh();
    return s;
  });
}

export async function deleteShiftAction(id: number) {
  return run(async () => {
    const user = await requireRole("manager");
    await deleteShift(Number(id), user.id);
    refresh();
  });
}

/** Οι βάρδιες της προηγούμενης εβδομάδας στην επιλεγμένη (χωρίς να σβήνει ή να διπλασιάζει). */
export async function copyWeekAction(fromMonday: string, toMonday: string) {
  return run(async () => {
    const user = await requireRole("manager");
    const r = await copyWeek(String(fromMonday), String(toMonday), user.id);
    refresh();
    return r;
  });
}
