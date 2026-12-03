/**
 * Γρήγορο στήσιμο του self-service: 2 ταμεία μπαρ + 1 ταμείο πάρκου (μόνο εισιτήρια), με έναν κωδικό (PIN) το καθένα.
 * Ιδεοδύναμο: ό,τι υπάρχει ήδη (κατηγορία, είδη, ταμεία, κωδικοί) δεν αλλάζει και δεν διπλασιάζεται.
 */
import { randomInt } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { emit } from "@/server/events";
import { audit } from "@/server/audit";
import { upsertEmployee } from "./staff";
import { listRegisters, upsertRegister } from "./registers";

/** Εισιτήρια πάρκου με σταθερή τιμή. Τιμές ΕΝΔΕΙΚΤΙΚΕΣ: αλλάζουν στο Μενού. Το «2 ώρες» τυπώνει «έως ΗΗ:ΜΜ». */
export const PARK_TICKETS: [string, number][] = [
  ["Είσοδος παιδιού · 2 ώρες", 700],
  ["Είσοδος παιδιού · όλη μέρα", 1200],
  ["Είσοδος βρέφους (έως 2 ετών) · 2 ώρες", 300],
  ["Επιπλέον ώρα παιδιού · 1 ώρα", 300],
];

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("el").trim();
const WEAK = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "0123", "1212"]);

export type TillCodesResult = { created: { name: string; registerName: string; pin: string }[]; existing: string[]; ticketsCategory: string; newTickets: number };

export async function setupTillCodes(byEmployeeId: number): Promise<TillCodesResult> {
  const db = await getDb();
  // 1. Κατηγορία «Εισιτήρια» (σήμανση εισιτηρίου) και τα είδη της.
  const cats = await db.query.categories.findMany();
  let ticketCat = cats.find((c) => plain(c.name) === "εισιτηρια");
  if (!ticketCat) {
    const sort = cats.reduce((m, c) => Math.max(m, c.sort), 0) + 1;
    [ticketCat] = await db.insert(schema.categories).values({ name: "Εισιτήρια", color: "#16a34a", sort, ticket: true, printStationId: null }).returning();
  } else if (!ticketCat.ticket || !ticketCat.active) {
    await db.update(schema.categories).set({ ticket: true, active: true }).where(eq(schema.categories.id, ticketCat.id));
  }
  const vats = await db.query.vatRates.findMany({ where: eq(schema.vatRates.active, true), orderBy: [asc(schema.vatRates.id)] });
  // Ψυχαγωγία/είσοδος: 24% ως προεπιλογή — ο λογιστής επιβεβαιώνει.
  const vat = vats.find((v) => Number(v.ratePct) === 24) ?? vats[0];
  if (!vat) throw new Error("Δεν υπάρχει συντελεστής ΦΠΑ (Ρυθμίσεις → ΦΠΑ)");
  const have = await db.query.products.findMany({ where: and(eq(schema.products.categoryId, ticketCat.id), eq(schema.products.active, true)) });
  const missing = PARK_TICKETS.filter(([name]) => !have.some((p) => plain(p.name) === plain(name)));
  if (missing.length) {
    await db.insert(schema.products).values(missing.map(([name, priceCents], i) => ({ categoryId: ticketCat!.id, name, priceCents, vatRateId: vat.id, sort: have.length + i + 1 })));
  }

  // 2. Ταμεία: δύο του μπαρ (όσα δεν έχουν περιορισμό κατηγοριών) και το «Πάρκο» (μόνο εισιτήρια).
  let registers = await listRegisters();
  let park = registers.find((r) => /παρκ/.test(plain(r.name)));
  if (!park) {
    await upsertRegister({ name: "Πάρκο", active: true, categoryIds: [ticketCat.id] }, byEmployeeId);
  } else if (!park.categoryIds?.includes(ticketCat.id)) {
    await upsertRegister({ id: park.id, name: park.name, active: true, categoryIds: [...(park.categoryIds ?? []), ticketCat.id] }, byEmployeeId);
  }
  registers = await listRegisters();
  park = registers.find((r) => /παρκ/.test(plain(r.name)))!;
  let bars = registers.filter((r) => r.id !== park!.id && !r.categoryIds);
  for (let n = bars.length + 1; bars.length < 2; n++) {
    const name = `Ταμείο ${n}`;
    if (registers.some((r) => plain(r.name) === plain(name))) continue;
    await upsertRegister({ name, active: true }, byEmployeeId);
    registers = await listRegisters();
    bars = registers.filter((r) => r.id !== park!.id && !r.categoryIds);
  }

  // 3. Ένας κωδικός ανά ταμείο (ρόλος «Ταμίας», δεμένος στο ταμείο). Όσα ταμεία έχουν ήδη κωδικό μένουν ως έχουν.
  const wanted = [
    { name: "Ταμείο μπαρ 1", register: bars[0] },
    { name: "Ταμείο μπαρ 2", register: bars[1] },
    { name: "Ταμείο πάρκου", register: park },
  ];
  const staff = await db.query.employees.findMany({ where: isNull(schema.employees.deletedAt) });
  const result: TillCodesResult = { created: [], existing: [], ticketsCategory: ticketCat.name, newTickets: missing.length };
  for (const w of wanted) {
    const already = staff.find((e) => e.registerId === w.register.id && e.active);
    if (already) {
      result.existing.push(`${already.name} → ${w.register.name}`);
      continue;
    }
    let pin = "";
    for (let tries = 0; tries < 30; tries++) {
      const candidate = String(randomInt(0, 10000)).padStart(4, "0");
      if (WEAK.has(candidate)) continue;
      try {
        await upsertEmployee({ name: w.name, role: "cashier", pin: candidate, active: true, registerId: w.register.id });
        pin = candidate;
        break;
      } catch (e) {
        if (!(e instanceof Error && /PIN/.test(e.message))) throw e;
      }
    }
    if (!pin) throw new Error("Δεν βρέθηκε ελεύθερο PIN· δοκίμασε ξανά.");
    result.created.push({ name: w.name, registerName: w.register.name, pin });
  }
  await audit(db, byEmployeeId, "setup_till_codes", "settings", null, { created: result.created.map((c) => `${c.name} → ${c.registerName}`), existing: result.existing });
  emit({ type: "catalog.changed" });
  return result;
}
