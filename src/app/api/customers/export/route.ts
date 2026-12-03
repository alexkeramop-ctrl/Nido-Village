import { getSessionUser, hasRole } from "@/server/auth";
import { customersCsv } from "@/server/services/customers";
import { audit } from "@/server/audit";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

/** CSV πελατών ΜΕ συναίνεση (για MailerLite κ.λπ.). Μόνο διαχειριστής· καταγράφεται στο ιστορικό. */
export async function GET() {
  const user = await getSessionUser();
  if (!user || !hasRole(user)) return new Response("unauthorized", { status: 401 });
  const csv = await customersCsv();
  await audit(await getDb(), user.id, "customers_export", "customer", null, { rows: Math.max(0, csv.split("\n").length - 1) });
  return new Response("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="nido-pelates-synainesi.csv"', "Cache-Control": "no-store" },
  });
}
