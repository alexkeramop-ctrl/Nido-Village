"use server";
import { revalidatePath } from "next/cache";
import { run } from "@/server/action";
import { requireRole } from "@/server/auth";
import { parseEuroToCents } from "@/server/money";
import { deleteModifierGroup, upsertModifier, upsertModifierGroup } from "@/server/services/catalog";

export async function saveGroupAction(input: { id?: number; name: string; minSelect: number; maxSelect: number; active: boolean }) {
  return run(async () => {
    await requireRole("manager", "admin");
    if (input.minSelect < 0 || input.maxSelect < 1) throw new Error("Μη έγκυρα όρια επιλογών");
    if (input.minSelect > input.maxSelect) throw new Error("Το ελάχιστο δεν μπορεί να υπερβαίνει το μέγιστο");
    await upsertModifierGroup(input);
    revalidatePath("/admin/modifiers");
    revalidatePath("/admin/menu");
  });
}

export async function saveModifierAction(input: { id?: number; groupId: number; name: string; priceDelta: string; sort: number; active: boolean }) {
  return run(async () => {
    await requireRole("manager", "admin");
    await upsertModifier({
      id: input.id,
      groupId: input.groupId,
      name: input.name,
      priceDeltaCents: input.priceDelta.trim() ? parseEuroToCents(input.priceDelta) : 0,
      sort: input.sort,
      active: input.active,
    });
    revalidatePath("/admin/modifiers");
  });
}

/** Διαγραφή ομάδας επιλογών μαζί με τις επιλογές της· αφαιρείται από τα είδη. */
export async function deleteGroupAction(id: number) {
  return run(async () => {
    await requireRole("manager", "admin");
    if (!Number.isInteger(id) || id <= 0) throw new Error("Μη έγκυρη ομάδα");
    await deleteModifierGroup(id);
    revalidatePath("/admin/modifiers");
    revalidatePath("/admin/menu");
  });
}

/** Ζάχαρη & γάλα σε όλους τους καφέδες και τα ροφήματα (με ένα πάτημα). */
export async function ensureDrinkOptionsAction() {
  return run(async () => {
    await requireRole("manager", "admin");
    const { ensureDrinkOptions } = await import("@/server/services/catalog");
    const r = await ensureDrinkOptions();
    revalidatePath("/admin/modifiers");
    revalidatePath("/admin/menu");
    revalidatePath("/cashier");
    return r;
  });
}

/** Μια ομάδα επιλογών σε όλα τα είδη κάποιων κατηγοριών (ή αφαίρεσή της). */
export async function setGroupCategoriesAction(groupId: number, changes: { categoryId: number; attach: boolean }[]) {
  return run(async () => {
    await requireRole("manager", "admin");
    if (!Number.isInteger(groupId) || groupId <= 0) throw new Error("Μη έγκυρη ομάδα");
    const clean = (Array.isArray(changes) ? changes : [])
      .filter((c) => Number.isInteger(c?.categoryId) && c.categoryId > 0)
      .map((c) => ({ categoryId: c.categoryId, attach: !!c.attach }))
      .slice(0, 100);
    const { setGroupForCategories } = await import("@/server/services/catalog");
    const n = await setGroupForCategories(groupId, clean);
    revalidatePath("/admin/modifiers");
    revalidatePath("/admin/menu");
    revalidatePath("/cashier");
    return n;
  });
}
