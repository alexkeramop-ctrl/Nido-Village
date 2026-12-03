import { getSessionUser, hasRole } from "@/server/auth";
import { lookupAfm, searchInvoiceParties } from "@/server/services/invoice-parties";

export const dynamic = "force-dynamic";

/**
 * Ταμείο: πελάτες τιμολογίων. ?q= αναζήτηση (ΑΦΜ ή επωνυμία) · ?afm= στοιχεία από τον ΑΦΜ
 * (αποθηκευμένος πελάτης ή μητρώο μέσω Wrapp). GET για να μην περιμένει πίσω από μια πώληση.
 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user || !hasRole(user, "cashier", "manager")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const headers = { "Cache-Control": "no-store" };
  const afm = url.searchParams.get("afm");
  if (afm) return Response.json(await lookupAfm(afm), { headers });
  return Response.json(await searchInvoiceParties(url.searchParams.get("q") ?? ""), { headers });
}
