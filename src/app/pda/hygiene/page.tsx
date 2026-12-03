import { requirePageUser } from "@/server/page-auth";
import { Shell } from "@/components/shell";
import { HygieneScreen } from "@/components/hygiene/hygiene-screen";

export const dynamic = "force-dynamic";

/** Υγιεινή για το προσωπικό (κουζίνα, μπαρ, ταμείο): θερμοκρασίες, καθαριότητα, παραλαβές, οδηγίες. */
export default async function PdaHygienePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser("kitchen", "waiter", "cashier", "manager", "admin");
  return (
    <Shell user={user} active="/pda/hygiene" title="Υγιεινή">
      <main className="flex-1 w-full max-w-6xl mx-auto p-3 sm:p-4">
        <HygieneScreen user={user} sp={await searchParams} base="/pda/hygiene" />
      </main>
    </Shell>
  );
}
