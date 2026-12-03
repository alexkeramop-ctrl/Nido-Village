import { requirePageUser } from "@/server/page-auth";
import { getLoyaltySettings, listCustomers } from "@/server/services/customers";
import { isDrinkCategory, listCategories } from "@/server/services/catalog";
import { CustomersView } from "./customers-view";

export const dynamic = "force-dynamic";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePageUser("manager", "admin");
  const q = String((await searchParams).q ?? "").slice(0, 40);
  const [rows, loyalty, categories] = await Promise.all([listCustomers(q), getLoyaltySettings(), listCategories()]);
  return (
    <CustomersView
      q={q}
      isAdmin={user.role === "admin"}
      loyalty={loyalty}
      categories={categories.map((c) => ({ id: c.id, name: c.name, auto: c.ticket || isDrinkCategory(c.name) }))}
      customers={rows.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        address: c.address,
        notes: c.notes,
        kids: c.kids ?? [],
        marketingConsent: c.marketingConsent,
        consentAt: c.consentAt?.toISOString() ?? null,
        stamps: c.stamps,
        rewardsRedeemed: c.rewardsRedeemed,
        visits: c.visits,
        totalCents: c.totalCents,
        lastVisitAt: c.lastVisitAt?.toISOString() ?? null,
      }))}
    />
  );
}
