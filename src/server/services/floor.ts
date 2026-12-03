/**
 * Χώροι του καταστήματος (π.χ. «Κεντρικό», «Παιδική»). Κάθε χώρος έχει το μπαρ του: εκεί τυπώνονται τα ροφήματα
 * των ταμείων που τον εξυπηρετούν. Η κάτοψη με τα τραπέζια αφαιρέθηκε (self-service, χωρίς σερβιτόρους).
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { emit } from "@/server/events";

export async function listAreas(includeInactive = false) {
  const db = await getDb();
  const rows = await db.query.areas.findMany({
    orderBy: [asc(schema.areas.sort), asc(schema.areas.id)],
    with: { tables: { orderBy: [asc(schema.tables.sort), asc(schema.tables.name)] } },
  });
  return includeInactive ? rows : rows.filter((a) => a.active).map((a) => ({ ...a, tables: a.tables.filter((t) => t.active) }));
}

export async function upsertArea(input: { id?: number; name: string; sort?: number; active?: boolean; barStationId?: number | null }) {
  const db = await getDb();
  const values: Partial<typeof schema.areas.$inferInsert> & { name: string } = { name: input.name.trim().slice(0, 40), sort: input.sort ?? 0, active: input.active ?? true };
  if (input.barStationId !== undefined) values.barStationId = input.barStationId;
  if (!values.name) throw new Error("Απαιτείται όνομα χώρου");
  if (values.barStationId) {
    const st = await db.query.printStations.findFirst({ where: eq(schema.printStations.id, values.barStationId) });
    if (!st || st.kind !== "bar") throw new Error("Ο εκτυπωτής δεν είναι εκτυπωτής μπαρ");
  }
  const [row] = input.id
    ? await db.update(schema.areas).set(values).where(eq(schema.areas.id, input.id)).returning()
    : await db.insert(schema.areas).values(values).returning();
  emit({ type: "floor.changed" });
  return row;
}

/** Ο ανοιχτός λογαριασμός ενός τραπεζιού από το προσωπικό (παλιά δεδομένα· οι παραγγελίες QR πελατών μένουν χωριστές). */
export async function findOpenSessionForTable(tableId: number) {
  const db = await getDb();
  return db.query.tableSessions.findFirst({
    where: and(
      eq(schema.tableSessions.tableId, tableId),
      inArray(schema.tableSessions.status, ["open", "billed"]),
      ne(schema.tableSessions.source, "qr"),
    ),
  });
}
