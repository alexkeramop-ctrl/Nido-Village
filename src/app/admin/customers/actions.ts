"use server";
import { revalidatePath } from "next/cache";
import { run } from "@/server/action";
import { requireRole } from "@/server/auth";
import { adjustStamps, anonymizeCustomer, saveLoyaltySettings, upsertCustomer, type CustomerInput } from "@/server/services/customers";
import type { LoyaltySettings } from "@/lib/loyalty";

export async function saveCustomerAction(input: CustomerInput & { notes?: string | null }) {
  return run(async () => {
    const user = await requireRole("manager", "admin");
    await upsertCustomer(
      {
        id: Number.isInteger(input?.id) ? input.id : undefined,
        name: String(input?.name ?? ""),
        phone: String(input?.phone ?? ""),
        email: input?.email ? String(input.email) : null,
        address: String(input?.address ?? ""),
        notes: String(input?.notes ?? ""),
        kids: Array.isArray(input?.kids) ? input.kids : [],
        marketingConsent: input?.marketingConsent === true,
      },
      user.id,
    );
    revalidatePath("/admin/customers");
  });
}

export async function adjustStampsAction(customerId: number, delta: number, note: string) {
  return run(async () => {
    const user = await requireRole("manager", "admin");
    const n = await adjustStamps(Number(customerId), Math.round(Number(delta)), String(note ?? ""), user.id);
    revalidatePath("/admin/customers");
    return n;
  });
}

/** Διαγραφή κατά GDPR (ανωνυμοποίηση): μόνο διαχειριστής. */
export async function eraseCustomerAction(customerId: number) {
  return run(async () => {
    const user = await requireRole("admin");
    await anonymizeCustomer(Number(customerId), user.id);
    revalidatePath("/admin/customers");
  });
}

export async function saveLoyaltyAction(input: Partial<LoyaltySettings>) {
  return run(async () => {
    await requireRole("admin");
    const v = await saveLoyaltySettings({
      enabled: input?.enabled === true,
      stampsForReward: Math.round(Number(input?.stampsForReward)),
      minSpendCents: Math.round(Number(input?.minSpendCents)),
      rewardMaxCents: Math.round(Number(input?.rewardMaxCents)),
      rewardLabel: String(input?.rewardLabel ?? ""),
      rewardCategoryIds: Array.isArray(input?.rewardCategoryIds) ? input.rewardCategoryIds.map(Number) : null,
    });
    revalidatePath("/admin/customers");
    revalidatePath("/cashier");
    return v;
  });
}
