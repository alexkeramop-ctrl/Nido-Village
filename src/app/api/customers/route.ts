import { getSessionUser, hasRole } from "@/server/auth";
import { customerCard, searchCustomers } from "@/server/services/customers";

export const dynamic = "force-dynamic";

/**
 * Ταμείο: αναζήτηση πελάτη (?q=τηλέφωνο ή όνομα) ή η καρτέλα του (?id=). GET και όχι action, για να μην περιμένει
 * πίσω από μια πώληση (το Next εκτελεί τα actions ένα-ένα).
 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user || !hasRole(user, "cashier", "manager")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const headers = { "Cache-Control": "no-store" };
  const id = Number(url.searchParams.get("id"));
  if (Number.isInteger(id) && id > 0) {
    const card = await customerCard(id);
    return card ? Response.json(card, { headers }) : Response.json({ error: "not found" }, { status: 404, headers });
  }
  return Response.json(await searchCustomers(url.searchParams.get("q") ?? ""), { headers });
}
