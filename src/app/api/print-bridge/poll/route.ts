import { bridgePoll, verifyBridgeKey, type BridgeResult } from "@/server/printing/bridge";

export const dynamic = "force-dynamic";

/**
 * Γέφυρα εκτύπωσης (πρόγραμμα στο μαγαζί): POST με Authorization: Bearer <κλειδί>.
 * Σώμα: { agent: { version, host }, results: [{ id, ok, error }] } → { jobs: [...] } (περιμένει έως ~20″ για νέες).
 */
export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!(await verifyBridgeKey(key))) return Response.json({ error: "Λάθος ή ανενεργό κλειδί γέφυρας" }, { status: 401 });
  let body: { results?: BridgeResult[]; agent?: { version?: string; host?: string }; wait?: number } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    /* κενό σώμα = απλή ερώτηση */
  }
  const results = (Array.isArray(body.results) ? body.results : [])
    .map((r) => ({ id: Number(r?.id), ok: r?.ok === true, error: r?.error ? String(r.error) : null }))
    .filter((r) => Number.isInteger(r.id) && r.id > 0);
  const wait = Number.isFinite(body.wait) ? Math.max(0, Math.min(Number(body.wait), 25)) * 1000 : 20_000;
  const jobs = await bridgePoll({ results, agent: body.agent }, wait);
  return Response.json({ jobs }, { headers: { "Cache-Control": "no-store" } });
}
