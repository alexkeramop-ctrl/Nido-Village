import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { emit } from "@/server/events";
import { audit } from "@/server/audit";
import { cleanAllergens } from "@/lib/allergens";
import { normalizePlasticPieces } from "@/lib/plastic-fee";

export async function listVatRates() {
  const db = await getDb();
  return db.query.vatRates.findMany({ orderBy: [asc(schema.vatRates.id)] });
}

export async function upsertVatRate(input: { id?: number; name: string; ratePct: string; mydataCategory?: number | null; active?: boolean }) {
  const db = await getDb();
  const values = {
    name: input.name,
    ratePct: Number(input.ratePct.replace(",", ".")).toFixed(2),
    mydataCategory: input.mydataCategory ?? null,
    active: input.active ?? true,
  };
  const [row] = input.id
    ? await db.update(schema.vatRates).set(values).where(eq(schema.vatRates.id, input.id)).returning()
    : await db.insert(schema.vatRates).values(values).returning();
  emit({ type: "catalog.changed" });
  return row;
}

export async function listCategories(includeInactive = false) {
  const db = await getDb();
  const rows = await db.query.categories.findMany({
    orderBy: [asc(schema.categories.sort), asc(schema.categories.id)],
    with: { printStation: true },
  });
  return includeInactive ? rows : rows.filter((c) => c.active);
}

export async function upsertCategory(input: {
  id?: number;
  name: string;
  sort?: number;
  color?: string;
  printStationId?: number | null;
  active?: boolean;
  ticket?: boolean;
}) {
  const db = await getDb();
  const values = {
    name: input.name.trim(),
    sort: input.sort ?? 0,
    color: input.color ?? "#0f766e",
    printStationId: input.printStationId ?? null,
    active: input.active ?? true,
    ...(input.ticket !== undefined ? { ticket: input.ticket } : {}),
  };
  if (!values.name) throw new Error("Απαιτείται όνομα κατηγορίας");
  const [row] = input.id
    ? await db.update(schema.categories).set(values).where(eq(schema.categories.id, input.id)).returning()
    : await db.insert(schema.categories).values(values).returning();
  emit({ type: "catalog.changed" });
  return row;
}

export async function listProducts(includeInactive = false) {
  const db = await getDb();
  const rows = await db.query.products.findMany({
    orderBy: [asc(schema.products.sort), asc(schema.products.name)],
    with: {
      category: true,
      vatRate: true,
      printStation: true,
      modifierGroups: { with: { group: true } },
    },
  });
  return includeInactive ? rows : rows.filter((p) => p.active);
}

export async function getProduct(id: number) {
  const db = await getDb();
  return db.query.products.findFirst({
    where: eq(schema.products.id, id),
    with: { category: true, vatRate: true, modifierGroups: { with: { group: { with: { modifiers: true } } } } },
  });
}

export async function upsertProduct(input: {
  id?: number;
  categoryId: number;
  name: string;
  priceCents: number;
  vatRateId: number;
  printStationId?: number | null;
  sku?: string | null;
  available?: boolean;
  sort?: number;
  active?: boolean;
  modifierGroupIds?: number[];
  description?: string | null;
  allergens?: string[] | null;
  /** Πλαστικά μιας χρήσης ανά τεμάχιο (εισφορά ν. 4736/2020). */
  plasticPieces?: number;
}) {
  const db = await getDb();
  const values = {
    ...(input.plasticPieces !== undefined ? { plasticPieces: normalizePlasticPieces(input.plasticPieces) } : {}),
    ...(input.description !== undefined ? { description: input.description?.trim().slice(0, 500) || null } : {}),
    ...(input.allergens !== undefined ? { allergens: input.allergens ? cleanAllergens(input.allergens) : null } : {}),
    categoryId: input.categoryId,
    name: input.name.trim(),
    priceCents: Math.max(0, Math.round(input.priceCents)),
    vatRateId: input.vatRateId,
    printStationId: input.printStationId ?? null,
    sku: input.sku ?? null,
    available: input.available ?? true,
    sort: input.sort ?? 0,
    active: input.active ?? true,
  };
  if (!values.name) throw new Error("Απαιτείται όνομα είδους");
  const row = await db.transaction(async (tx) => {
    const [p] = input.id
      ? await tx.update(schema.products).set(values).where(eq(schema.products.id, input.id)).returning()
      : await tx.insert(schema.products).values(values).returning();
    if (input.modifierGroupIds) {
      await tx.delete(schema.productModifierGroups).where(eq(schema.productModifierGroups.productId, p.id));
      if (input.modifierGroupIds.length) {
        await tx
          .insert(schema.productModifierGroups)
          .values(input.modifierGroupIds.map((groupId, i) => ({ productId: p.id, groupId, sort: i })));
      }
    }
    return p;
  });
  emit({ type: "catalog.changed" });
  return row;
}

export async function setProductAvailability(id: number, available: boolean) {
  const db = await getDb();
  await db.update(schema.products).set({ available }).where(eq(schema.products.id, id));
  emit({ type: "catalog.changed" });
}

export async function listModifierGroups(includeInactive = false) {
  const db = await getDb();
  const rows = await db.query.modifierGroups.findMany({
    orderBy: [asc(schema.modifierGroups.name)],
    with: { modifiers: { orderBy: [asc(schema.modifiers.sort), asc(schema.modifiers.id)] } },
  });
  return includeInactive ? rows : rows.filter((g) => g.active);
}

export async function upsertModifierGroup(input: { id?: number; name: string; minSelect?: number; maxSelect?: number; active?: boolean }) {
  const db = await getDb();
  const values = {
    name: input.name.trim(),
    minSelect: input.minSelect ?? 0,
    maxSelect: input.maxSelect ?? 1,
    active: input.active ?? true,
  };
  if (!values.name) throw new Error("Απαιτείται όνομα ομάδας");
  const [row] = input.id
    ? await db.update(schema.modifierGroups).set(values).where(eq(schema.modifierGroups.id, input.id)).returning()
    : await db.insert(schema.modifierGroups).values(values).returning();
  emit({ type: "catalog.changed" });
  return row;
}

export async function upsertModifier(input: { id?: number; groupId: number; name: string; priceDeltaCents?: number; sort?: number; active?: boolean }) {
  const db = await getDb();
  const values = {
    groupId: input.groupId,
    name: input.name.trim(),
    priceDeltaCents: Math.round(input.priceDeltaCents ?? 0),
    sort: input.sort ?? 0,
    active: input.active ?? true,
  };
  if (!values.name) throw new Error("Απαιτείται όνομα επιλογής");
  const [row] = input.id
    ? await db.update(schema.modifiers).set(values).where(eq(schema.modifiers.id, input.id)).returning()
    : await db.insert(schema.modifiers).values(values).returning();
  emit({ type: "catalog.changed" });
  return row;
}

/** Το μενού όπως το βλέπει το PDA: μόνο ενεργά, με ομάδες επιλογών. */
export async function getMenu() {
  // Πρώτη φορά: ζάχαρη & γάλα στους καφέδες. Ποτέ δεν μπλοκάρει το μενού αν κάτι πάει στραβά.
  await ensureDrinkOptionsInstalled().catch((e) => console.error("drink options", e));
  const db = await getDb();
  // Συστατικά από τις συνταγές της Κοστολόγησης (για το Info του ταμείου· όχι στο δημόσιο μενού).
  const recipe = await db
    .select({ productId: schema.recipeLines.productId, name: schema.ingredients.name })
    .from(schema.recipeLines)
    .innerJoin(schema.ingredients, eq(schema.ingredients.id, schema.recipeLines.ingredientId))
    .orderBy(asc(schema.recipeLines.id));
  const ingredientsOf = new Map<number, string[]>();
  for (const r of recipe) {
    if (!r.productId) continue;
    const list = ingredientsOf.get(r.productId) ?? [];
    if (!list.includes(r.name)) list.push(r.name);
    ingredientsOf.set(r.productId, list);
  }
  const cats = await db.query.categories.findMany({
    where: eq(schema.categories.active, true),
    orderBy: [asc(schema.categories.sort), asc(schema.categories.id)],
    with: {
      products: {
        where: eq(schema.products.active, true),
        orderBy: [asc(schema.products.sort), asc(schema.products.name)],
        with: {
          vatRate: true,
          modifierGroups: {
            orderBy: [asc(schema.productModifierGroups.sort)],
            with: { group: { with: { modifiers: { orderBy: [asc(schema.modifiers.sort)] } } } },
          },
        },
      },
    },
  });
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    ticket: c.ticket,
    products: c.products.map((p) => ({
      id: p.id,
      name: p.name,
      priceCents: p.priceCents,
      available: p.available,
      vatRatePct: Number(p.vatRate.ratePct),
      description: p.description ?? null,
      allergens: cleanAllergens(p.allergens) as string[],
      ingredients: ingredientsOf.get(p.id) ?? [],
      /** Τεμάχια πλαστικού μιας χρήσης (εισφορά ν. 4736/2020). */
      plasticPieces: p.plasticPieces,
      modifierGroups: p.modifierGroups
        .filter((pg) => pg.group.active)
        .map((pg) => ({
          id: pg.group.id,
          name: pg.group.name,
          minSelect: pg.group.minSelect,
          maxSelect: pg.group.maxSelect,
          modifiers: pg.group.modifiers
            .filter((m) => m.active)
            .map((m) => ({ id: m.id, name: m.name, priceDeltaCents: m.priceDeltaCents })),
        })),
    })),
  }));
}

export type Menu = Awaited<ReturnType<typeof getMenu>>;

/** Φορτώνει προϊόντα με κατηγορία και ΦΠΑ για χρήση από την παραγγελιοληψία. */
export async function loadProductsForOrder(ids: number[]) {
  const db = await getDb();
  if (!ids.length) return [];
  return db.query.products.findMany({
    where: and(inArray(schema.products.id, ids), eq(schema.products.active, true)),
    with: { category: true, vatRate: true },
  });
}

/** Διαγραφή κατηγορίας: επιτρέπεται μόνο αν δεν έχει είδη (ενεργά ή ανενεργά). */
export async function deleteCategory(id: number) {
  const db = await getDb();
  const n = await db.select({ n: sql<number>`count(*)::int` }).from(schema.products).where(eq(schema.products.categoryId, id));
  if ((n[0]?.n ?? 0) > 0) throw new Error("Η κατηγορία έχει είδη. Διάγραψε ή μετακίνησε πρώτα τα είδη της.");
  await db.delete(schema.categories).where(eq(schema.categories.id, id));
  emit({ type: "catalog.changed" });
}

/**
 * Διαγραφή είδους. Αν έχει πουληθεί ποτέ, απλώς απενεργοποιείται (τα ιστορικά στοιχεία το χρειάζονται)·
 * αλλιώς διαγράφεται πλήρως μαζί με συνταγή και ομάδες επιλογών.
 */
export async function deleteProduct(id: number): Promise<"deleted" | "archived"> {
  const db = await getDb();
  const sold = await db.select({ n: sql<number>`count(*)::int` }).from(schema.orderItems).where(eq(schema.orderItems.productId, id));
  if ((sold[0]?.n ?? 0) > 0) {
    await db.update(schema.products).set({ active: false, available: false }).where(eq(schema.products.id, id));
    emit({ type: "catalog.changed" });
    return "archived";
  }
  await db.transaction(async (tx) => {
    await tx.delete(schema.recipeLines).where(eq(schema.recipeLines.productId, id));
    await tx.delete(schema.productModifierGroups).where(eq(schema.productModifierGroups.productId, id));
    await tx.delete(schema.products).where(eq(schema.products.id, id));
  });
  emit({ type: "catalog.changed" });
  return "deleted";
}

/** Διαγραφή ομάδας επιλογών (αφαιρείται από τα είδη· οι επιλογές που έχουν πουληθεί μένουν στο ιστορικό ως κείμενο). */
export async function deleteModifierGroup(id: number) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const mods = await tx.query.modifiers.findMany({ where: eq(schema.modifiers.groupId, id) });
    const ids = mods.map((m) => m.id);
    if (ids.length) {
      await tx.delete(schema.recipeLines).where(inArray(schema.recipeLines.modifierId, ids));
      await tx.update(schema.orderItemModifiers).set({ modifierId: null }).where(inArray(schema.orderItemModifiers.modifierId, ids));
      await tx.delete(schema.modifiers).where(inArray(schema.modifiers.id, ids));
    }
    await tx.delete(schema.productModifierGroups).where(eq(schema.productModifierGroups.groupId, id));
    await tx.delete(schema.modifierGroups).where(eq(schema.modifierGroups.id, id));
  });
  emit({ type: "catalog.changed" });
}

/* ----------------------- Επιλογές σε όλη μια κατηγορία ----------------------- */

/** Ομάδες επιλογών των ροφημάτων (τιμές ενδεικτικές· αλλάζουν στις Επιλογές ειδών). */
export const DRINK_GROUPS = {
  // Υποχρεωτική: στον freddo, τον φραπέ και τον ελληνικό η ζάχαρη μπαίνει την ώρα της παρασκευής.
  sugar: { name: "Ζάχαρη", minSelect: 1, maxSelect: 1, options: [["Σκέτος", 0], ["Μέτριος", 0], ["Γλυκός", 0], ["Με ζαχαρίνη", 0], ["Με στέβια", 0], ["Καστανή ζάχαρη", 0]] },
  // Για καφέδες που πίνονται και σκέτοι: χωρίς επιλογή = χωρίς γάλα.
  milk: { name: "Γάλα", minSelect: 0, maxSelect: 1, options: [["Με γάλα", 0], ["Με εβαπορέ", 0], ["Χωρίς λακτόζη", 30], ["Γάλα βρώμης", 40], ["Γάλα αμυγδάλου", 40]] },
  // Για ροφήματα που έχουν ήδη γάλα (cappuccino, latte, σοκολάτα): χωρίς επιλογή = κανονικό γάλα.
  milkType: { name: "Είδος γάλακτος", minSelect: 0, maxSelect: 1, options: [["Χωρίς λακτόζη", 30], ["Γάλα βρώμης", 40], ["Γάλα αμυγδάλου", 40]] },
} as const satisfies Record<string, { name: string; minSelect: number; maxSelect: number; options: readonly (readonly [string, number])[] }>;
type DrinkGroup = keyof typeof DRINK_GROUPS;

/** Χωρίς τόνους, πεζά: «Ροφήματα» → «ροφηματα». */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("el");
/** Κατηγορίες ροφημάτων: καφέδες και ροφήματα (όχι αναψυκτικά, μπύρες, ποτά). */
export const isDrinkCategory = (name: string) => /καφ|ροφημ|coffee|τσαι/.test(plain(name));

/** Συνδέει (ή αφαιρεί) μια ομάδα επιλογών με ΟΛΑ τα ενεργά είδη των κατηγοριών. Επιστρέφει πόσα είδη άλλαξαν. */
export async function setGroupForCategories(groupId: number, changes: { categoryId: number; attach: boolean }[]): Promise<number> {
  const db = await getDb();
  const group = await db.query.modifierGroups.findFirst({ where: eq(schema.modifierGroups.id, groupId) });
  if (!group) throw new Error("Η ομάδα δεν βρέθηκε");
  let changed = 0;
  await db.transaction(async (tx) => {
    for (const c of changes) {
      const products = await tx
        .select({ id: schema.products.id })
        .from(schema.products)
        .where(and(eq(schema.products.categoryId, c.categoryId), eq(schema.products.active, true)));
      const ids = products.map((p) => p.id);
      if (!ids.length) continue;
      const links = await tx.select().from(schema.productModifierGroups).where(inArray(schema.productModifierGroups.productId, ids));
      if (c.attach) {
        const missing = ids.filter((id) => !links.some((l) => l.productId === id && l.groupId === groupId));
        if (missing.length) {
          await tx.insert(schema.productModifierGroups).values(
            missing.map((productId) => ({ productId, groupId, sort: links.filter((l) => l.productId === productId).length })),
          );
          changed += missing.length;
        }
      } else {
        const having = ids.filter((id) => links.some((l) => l.productId === id && l.groupId === groupId));
        if (having.length) {
          await tx
            .delete(schema.productModifierGroups)
            .where(and(eq(schema.productModifierGroups.groupId, groupId), inArray(schema.productModifierGroups.productId, having)));
          changed += having.length;
        }
      }
    }
  });
  emit({ type: "catalog.changed" });
  return changed;
}

/** Για κάθε ομάδα: σε πόσα από τα ενεργά είδη κάθε κατηγορίας είναι συνδεδεμένη. */
export async function groupCoverage(): Promise<{ categories: { id: number; name: string; products: number }[]; links: { groupId: number; categoryId: number; count: number }[] }> {
  const db = await getDb();
  const cats = await db.query.categories.findMany({ where: eq(schema.categories.active, true), orderBy: [asc(schema.categories.sort), asc(schema.categories.id)] });
  const counts = await db
    .select({ categoryId: schema.products.categoryId, n: sql<number>`count(*)::int` })
    .from(schema.products)
    .where(eq(schema.products.active, true))
    .groupBy(schema.products.categoryId);
  const links = await db
    .select({ groupId: schema.productModifierGroups.groupId, categoryId: schema.products.categoryId, count: sql<number>`count(*)::int` })
    .from(schema.productModifierGroups)
    .innerJoin(schema.products, eq(schema.products.id, schema.productModifierGroups.productId))
    .where(eq(schema.products.active, true))
    .groupBy(schema.productModifierGroups.groupId, schema.products.categoryId);
  const n = new Map(counts.map((c) => [c.categoryId, c.n]));
  return { categories: cats.map((c) => ({ id: c.id, name: c.name, products: n.get(c.id) ?? 0 })), links };
}

/** Τι ρόφημα είναι, από το όνομα: σκέτος καφές, ελληνικός, καφές με γάλα, σοκολάτα. */
export type DrinkKind = "black" | "greek" | "milky" | "chocolate";
const word = (w: string) => `(?<!\\p{L})(?:${w})(?!\\p{L})`;
const NOT_COFFEE = new RegExp(word("martini|λικερ|liqueur|cocktail|κοκτειλ|affogato|αφογκατο|tonic|smoothie|milkshake|shake|ice tea|icetea|παγωτο|κρεπα|crepe|cake|κεικ|τουρτα|cookie|βαφλα|waffle|πιτσα|σαλατα"), "u");
const MILKY = new RegExp(word("cappuccino|capuccino|καπουτσινο|latte|λατε|flat white|macchiato|μακιατο|mocha|μοκα|cortado|κορταδο"), "u");
const GREEK = new RegExp(word("ελληνικος|τουρκικος|greek coffee"), "u");
const BLACK = new RegExp(word("espresso|εσπρεσο|freddo|φρεντο|φραπε|frappe|frappé|φιλτρου|filter|americano|αμερικανο|lungo|ristretto|doppio|nescafe|νεσκαφε|στιγμιαιος|καφες"), "u");
const CHOCOLATE = new RegExp(word("σοκολατα|chocolate"), "u");
const CHOCOLATE_DRINK = new RegExp(word("ζεστη|κρυα|hot|cold|ροφημα"), "u");

export function drinkKind(name: string): DrinkKind | null {
  const n = plain(name).replace(/\s+/g, " ").trim();
  if (NOT_COFFEE.test(n)) return null;
  if (MILKY.test(n)) return "milky";
  if (GREEK.test(n)) return "greek";
  if (BLACK.test(n)) return "black";
  if (CHOCOLATE.test(n) && (CHOCOLATE_DRINK.test(n) || n === "σοκολατα")) return "chocolate";
  return null;
}

/** Ποιες ομάδες παίρνει κάθε είδος ροφήματος. */
export const DRINK_KIND_GROUPS: Record<DrinkKind, DrinkGroup[]> = {
  black: ["sugar", "milk"],
  greek: ["sugar"],
  milky: ["sugar", "milkType"],
  chocolate: ["milkType"],
};
const TOPIC: Record<DrinkGroup, RegExp> = { sugar: /ζαχαρ|sugar/, milk: /γαλα|milk/, milkType: /γαλα|milk/ };

/**
 * «Ζάχαρη» και «Γάλα» στους καφέδες και τις σοκολάτες, ΑΝΑ ΕΙΔΟΣ (από το όνομα), όχι ανά κατηγορία: μια κατηγορία
 * «Αναψυκτικά & Τσάι» δεν φέρνει ζάχαρη στην Coca-Cola. Φτιάχνει τις ομάδες μόνο όταν χρειάζονται. Ό,τι υπάρχει ήδη
 * δεν αλλάζει, και είδος που έχει ήδη δική του ομάδα ζάχαρης/γάλακτος δεν παίρνει δεύτερη.
 */
export async function ensureDrinkOptions(): Promise<{ createdGroups: string[]; products: string[]; linked: number }> {
  const db = await getDb();
  const products = await db.query.products.findMany({
    where: eq(schema.products.active, true),
    orderBy: [asc(schema.products.sort), asc(schema.products.id)],
    with: { modifierGroups: { with: { group: true } } },
  });
  const groups = await db.query.modifierGroups.findMany({ where: eq(schema.modifierGroups.active, true), orderBy: [asc(schema.modifierGroups.id)] });
  const existing = new Map<DrinkGroup, number>();
  for (const key of Object.keys(DRINK_GROUPS) as DrinkGroup[]) {
    const g = groups.find((x) => plain(x.name) === plain(DRINK_GROUPS[key].name));
    if (g) existing.set(key, g.id);
  }
  const wanted: { productId: number; name: string; key: DrinkGroup; sort: number }[] = [];
  for (const p of products) {
    const kind = drinkKind(p.name);
    if (!kind) continue;
    const own = p.modifierGroups.filter((l) => l.group.active);
    let sort = p.modifierGroups.length;
    for (const key of DRINK_KIND_GROUPS[kind]) {
      const id = existing.get(key);
      if (id && p.modifierGroups.some((l) => l.groupId === id)) continue;
      if (own.some((l) => TOPIC[key].test(plain(l.group.name)))) continue;
      wanted.push({ productId: p.id, name: p.name, key, sort: sort++ });
    }
  }
  const createdGroups: string[] = [];
  for (const key of new Set(wanted.map((w) => w.key))) {
    if (existing.has(key)) continue;
    const def = DRINK_GROUPS[key];
    const [g] = await db.insert(schema.modifierGroups).values({ name: def.name, minSelect: def.minSelect, maxSelect: def.maxSelect }).returning();
    await db.insert(schema.modifiers).values(def.options.map(([name, delta], i) => ({ groupId: g.id, name, priceDeltaCents: delta, sort: i + 1 })));
    existing.set(key, g.id);
    createdGroups.push(def.name);
  }
  if (wanted.length) {
    await db
      .insert(schema.productModifierGroups)
      .values(wanted.map((w) => ({ productId: w.productId, groupId: existing.get(w.key)!, sort: w.sort })))
      .onConflictDoNothing();
    emit({ type: "catalog.changed" });
  }
  return { createdGroups, products: [...new Set(wanted.map((w) => w.name))], linked: wanted.length };
}

/* ------------------------- Μία φορά ανά εγκατάσταση ------------------------- */

/** Οι τιμές καφέδων του Δεκεμβρίου 2026 (ό,τι δεν αναφέρεται ρητά: 2,80 €). */
export const COFFEE_PRICES_2026_12: Record<string, number> = {
  Espresso: 230,
  "Espresso διπλός": 280,
  "Freddo Espresso": 280,
  Cappuccino: 280,
  "Cappuccino διπλός": 330,
  "Freddo Cappuccino": 330,
  Ελληνικός: 200,
  "Ελληνικός διπλός": 250,
  Φραπέ: 280,
  Φίλτρου: 280,
  Latte: 280,
  Americano: 280,
};

/** Κατηγορίες καφέδων/ροφημάτων (πρώτη ρύθμιση εισφοράς πλαστικών). */
const isCupCategory = (name: string) => /καφ|ροφημ|coffee/.test(plain(name));
/**
 * ΟΛΕΣ οι κατηγορίες ποτών (σερβίρονται όλα σε πλαστικό ποτήρι): καφέδες, ροφήματα, αναψυκτικά, χυμοί, νερά, μπύρες, ποτά,
 * κρασί, cocktail, smoothies. Όχι φαγητά/παγωτά.
 */
export const isDrinksCategory = (name: string) =>
  /καφ|ροφημ|αναψυκτ|τσαι|χυμ|νερ|μπυρ|κρασ|cocktail|κοκτειλ|smoothie|milkshake|drink|beverage|coffee|(^|[^\p{L}])ποτ(α|ο)($|[^\p{L}])/u.test(plain(name));

/** Τρέχει μια αλλαγή δεδομένων ΜΙΑ φορά: σημάδι στις ρυθμίσεις (insert-on-conflict, ώστε δύο συσκευές να μην την τρέξουν μαζί). */
async function once(key: string, fn: () => Promise<Record<string, unknown> | void>) {
  const db = await getDb();
  if (await db.query.settings.findFirst({ where: eq(schema.settings.key, key), columns: { key: true } })) return;
  const won = await db
    .insert(schema.settings)
    .values({ key, value: { at: new Date().toISOString() } })
    .onConflictDoNothing()
    .returning({ key: schema.settings.key });
  if (!won.length) return;
  const result = await fn();
  if (result) await db.update(schema.settings).set({ value: { at: new Date().toISOString(), ...result } }).where(eq(schema.settings.key, key));
}

/** Νέες τιμές στους καφέδες (ανά όνομα)· κάθε αλλαγή γράφεται στο Ιστορικό ενεργειών. */
export async function applyCoffeePrices2026(): Promise<{ changed: { name: string; from: number; to: number }[] }> {
  const db = await getDb();
  const wanted = new Map(Object.entries(COFFEE_PRICES_2026_12).map(([n, c]) => [plain(n), c]));
  const rows = await db.query.products.findMany({ where: eq(schema.products.active, true) });
  const changed: { name: string; from: number; to: number }[] = [];
  for (const p of rows) {
    const to = wanted.get(plain(p.name).replace(/\s+/g, " ").trim());
    if (to === undefined || to === p.priceCents) continue;
    await db.update(schema.products).set({ priceCents: to }).where(eq(schema.products.id, p.id));
    await audit(db, null, "price_change", "product", p.id, { name: p.name, fromCents: p.priceCents, toCents: to, reason: "Τιμές καφέδων Δεκ. 2026" });
    changed.push({ name: p.name, from: p.priceCents, to });
  }
  if (changed.length) emit({ type: "catalog.changed" });
  return { changed };
}

/** Ένα πλαστικό ποτήρι στους καφέδες και τα ροφήματα (όσα δεν έχουν ήδη ρύθμιση). */
export async function applyPlasticToDrinks(): Promise<{ products: string[] }> {
  const db = await getDb();
  const rows = await db.query.products.findMany({ where: eq(schema.products.active, true), with: { category: true } });
  const pick = rows.filter((p) => p.plasticPieces === 0 && (isCupCategory(p.category.name) || drinkKind(p.name) !== null));
  if (pick.length) {
    await db.update(schema.products).set({ plasticPieces: 1 }).where(inArray(schema.products.id, pick.map((p) => p.id)));
    await audit(db, null, "plastic_fee.setup", "product", null, { products: pick.map((p) => p.name), pieces: 1 });
    emit({ type: "catalog.changed" });
  }
  return { products: pick.map((p) => p.name) };
}

/** Ένα πλαστικό ποτήρι σε ΟΛΑ τα ποτά (όσα δεν έχουν ήδη ρύθμιση). */
export async function applyPlasticToAllDrinks(): Promise<{ products: string[] }> {
  const db = await getDb();
  const rows = await db.query.products.findMany({ where: eq(schema.products.active, true), with: { category: true } });
  const pick = rows.filter((p) => p.plasticPieces === 0 && (isDrinksCategory(p.category.name) || drinkKind(p.name) !== null));
  if (pick.length) {
    await db.update(schema.products).set({ plasticPieces: 1 }).where(inArray(schema.products.id, pick.map((p) => p.id)));
    await audit(db, null, "plastic_fee.setup", "product", null, { products: pick.map((p) => p.name), pieces: 1, scope: "all_drinks" });
    emit({ type: "catalog.changed" });
  }
  return { products: pick.map((p) => p.name) };
}

let catalogPrepared = false;
/**
 * Στο πρώτο άνοιγμα του μενού μετά από αναβάθμιση, μία φορά ανά εγκατάσταση:
 *  - ζάχαρη & γάλα στους καφέδες,
 *  - οι τιμές καφέδων του Δεκ. 2026,
 *  - ένα πλαστικό ποτήρι (εισφορά ν. 4736/2020, μέσα στην τιμή) σε όλα τα ποτά.
 * Ό,τι αλλάξει μετά ο υπεύθυνος στο Μενού δεν ξαναγράφεται.
 */
export async function ensureDrinkOptionsInstalled(): Promise<void> {
  if (catalogPrepared) return;
  await once("drink_options_installed", async () => {
    await ensureDrinkOptions();
  });
  await once("patch_coffee_prices_2026_12", async () => ({ changed: (await applyCoffeePrices2026()).changed.length }));
  await once("patch_plastic_drinks_v1", async () => ({ products: (await applyPlasticToDrinks()).products.length }));
  await once("patch_plastic_all_drinks_v2", async () => ({ products: (await applyPlasticToAllDrinks()).products.length }));
  catalogPrepared = true;
}
