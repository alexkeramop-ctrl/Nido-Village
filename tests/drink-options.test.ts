import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded } from "./helpers";
import { drinkKind, ensureDrinkOptions, ensureDrinkOptionsInstalled, groupCoverage, isDrinkCategory, setGroupForCategories } from "@/server/services/catalog";

async function productGroups(name: string) {
  const db = await getDb();
  const p = await db.query.products.findFirst({
    where: eq(schema.products.name, name),
    with: { modifierGroups: { with: { group: { with: { modifiers: true } } } } },
  });
  return p!.modifierGroups
    .filter((l) => l.group.active)
    .sort((a, b) => a.sort - b.sort)
    .map((l) => l.group);
}
const groupNames = async (name: string) => (await productGroups(name)).map((g) => g.name);

async function coffeeProducts() {
  const db = await getDb();
  const cat = await db.query.categories.findFirst({ where: eq(schema.categories.name, "Καφέδες") });
  return db.query.products.findMany({ where: and(eq(schema.products.categoryId, cat!.id), eq(schema.products.active, true)) });
}

/** Σαν το live: οι καφέδες χωρίς καμία επιλογή και χωρίς ομάδες «Ζάχαρη»/«Γάλα». */
async function stripDrinkOptions() {
  const db = await getDb();
  const old = await db.query.modifierGroups.findMany({ where: inArray(schema.modifierGroups.name, ["Ζάχαρη", "Γάλα", "Είδος γάλακτος"]) });
  if (!old.length) return;
  await db.delete(schema.productModifierGroups).where(inArray(schema.productModifierGroups.groupId, old.map((g) => g.id)));
  await db.update(schema.modifierGroups).set({ active: false, name: "παλιά" }).where(inArray(schema.modifierGroups.id, old.map((g) => g.id)));
}

beforeAll(async () => {
  await seeded();
});

describe("ζάχαρη & γάλα στα ροφήματα", () => {
  it("αναγνωρίζει κατηγορίες ροφημάτων με ή χωρίς τόνους (για την κάρτα πελάτη)", () => {
    for (const n of ["Καφέδες", "ΚΑΦΕΔΕΣ", "Ροφήματα", "ροφηματα", "Ζεστά ροφήματα", "Τσάι & αφεψήματα"]) expect(isDrinkCategory(n)).toBe(true);
    for (const n of ["Αναψυκτικά", "Μπύρες", "Ποτά", "Cocktail", "Πίτσες"]) expect(isDrinkCategory(n)).toBe(false);
  });

  it("καταλαβαίνει το ρόφημα από το όνομα (όχι από την κατηγορία)", () => {
    const cases: [string, ReturnType<typeof drinkKind>][] = [
      ["Freddo Espresso", "black"],
      ["Φρέντο εσπρέσο", "black"],
      ["Espresso διπλός", "black"],
      ["Φραπέ", "black"],
      ["Φίλτρου", "black"],
      ["Americano", "black"],
      ["Cappuccino", "milky"],
      ["Cappuccino διπλός", "milky"],
      ["Freddo Cappuccino", "milky"],
      ["Latte", "milky"],
      ["Ελληνικός", "greek"],
      ["Ελληνικός διπλός", "greek"],
      ["Σοκολάτα ζεστή", "chocolate"],
      ["Ζεστή σοκολάτα", "chocolate"],
      ["Σοκολάτα κρύα", "chocolate"],
      ["Ελληνική σαλάτα", null],
      ["Espresso Martini", null],
      ["Coca-Cola 330ml", null],
      ["Ice Tea ροδάκινο", null],
      ["Τσάι ζεστό", null],
      ["Χαμομήλι", null],
      ["Φρέσκος χυμός πορτοκάλι", null],
      ["Γάλα", null],
      ["Σοκολάτα & Μπανάνα", null],
      ["Πλατεία burger", null],
    ];
    for (const [name, kind] of cases) expect([name, drinkKind(name)]).toEqual([name, kind]);
  });

  it("στο demo (έχει ήδη ζάχαρη & γάλα): καμία αλλαγή, καμία δεύτερη ομάδα", async () => {
    const db = await getDb();
    const before = await db.query.modifierGroups.findMany();
    const r = await ensureDrinkOptions();
    expect(r).toEqual({ createdGroups: [], products: [], linked: 0 });
    expect((await db.query.modifierGroups.findMany()).length).toBe(before.length);
    expect(await groupNames("Freddo Espresso")).toEqual(["Ζάχαρη", "Γάλα"]);
  });

  it("σαν το live (καφέδες χωρίς επιλογές): ανά είδος, ποτέ σε αναψυκτικά/τσάι· ξανά = καμία αλλαγή", async () => {
    await stripDrinkOptions();
    expect(await groupNames("Freddo Espresso")).toEqual([]);
    const r = await ensureDrinkOptions();
    expect(r.createdGroups).toEqual(["Ζάχαρη", "Γάλα", "Είδος γάλακτος"]);
    expect(await groupNames("Freddo Espresso")).toEqual(["Ζάχαρη", "Γάλα"]);
    expect(await groupNames("Espresso")).toEqual(["Ζάχαρη", "Γάλα"]);
    expect(await groupNames("Φραπέ")).toEqual(["Ζάχαρη", "Γάλα"]);
    expect(await groupNames("Freddo Cappuccino")).toEqual(["Ζάχαρη", "Είδος γάλακτος"]);
    expect(await groupNames("Latte")).toEqual(["Ζάχαρη", "Είδος γάλακτος"]);
    expect(await groupNames("Ελληνικός")).toEqual(["Ζάχαρη"]);
    expect(await groupNames("Ζεστή σοκολάτα")).toEqual(["Είδος γάλακτος"]);
    for (const n of ["Coca-Cola 330ml", "Τσάι", "Νερό 500ml"]) expect(await groupNames(n)).toEqual([]);

    const [sugar, milk] = await productGroups("Freddo Espresso");
    expect([sugar.minSelect, sugar.maxSelect]).toEqual([1, 1]); // υποχρεωτική ζάχαρη
    expect(sugar.modifiers.map((m) => m.name)).toEqual(expect.arrayContaining(["Σκέτος", "Μέτριος", "Γλυκός"]));
    expect([milk.minSelect, milk.maxSelect]).toEqual([0, 1]); // χωρίς επιλογή = χωρίς γάλα
    expect(milk.modifiers.find((m) => m.name === "Γάλα βρώμης")?.priceDeltaCents).toBe(40);

    expect(await ensureDrinkOptions()).toEqual({ createdGroups: [], products: [], linked: 0 });
  });

  it("δεν βάζει δεύτερη ομάδα γάλακτος σε είδος που έχει ήδη δική του", async () => {
    const db = await getDb();
    const latte = await db.query.products.findFirst({ where: eq(schema.products.name, "Latte") });
    const typeGroup = (await productGroups("Latte")).find((g) => g.name === "Είδος γάλακτος")!;
    await db.delete(schema.productModifierGroups).where(and(eq(schema.productModifierGroups.productId, latte!.id), eq(schema.productModifierGroups.groupId, typeGroup.id)));
    const [own] = await db.insert(schema.modifierGroups).values({ name: "Γάλα latte" }).returning();
    await db.insert(schema.productModifierGroups).values({ productId: latte!.id, groupId: own.id, sort: 5 });
    expect((await ensureDrinkOptions()).linked).toBe(0);
    expect(await groupNames("Latte")).toEqual(["Ζάχαρη", "Γάλα latte"]);
  });

  it("αυτόματα μία φορά (στο πρώτο άνοιγμα του μενού) και όχι ξανά", async () => {
    const db = await getDb();
    await db.delete(schema.settings).where(eq(schema.settings.key, "drink_options_installed"));
    const frappe = await db.query.products.findFirst({ where: eq(schema.products.name, "Φραπέ") });
    await db.delete(schema.productModifierGroups).where(eq(schema.productModifierGroups.productId, frappe!.id));
    await ensureDrinkOptionsInstalled();
    expect(await groupNames("Φραπέ")).toEqual(["Ζάχαρη", "Γάλα"]);
    expect(await db.query.settings.findFirst({ where: eq(schema.settings.key, "drink_options_installed") })).toBeTruthy();
    // Ο υπεύθυνος τις αφαίρεσε: δεν ξαναμπαίνουν μόνες τους.
    await db.delete(schema.productModifierGroups).where(eq(schema.productModifierGroups.productId, frappe!.id));
    await ensureDrinkOptionsInstalled();
    expect(await groupNames("Φραπέ")).toEqual([]);
  });

  it("ομάδα σε όλη μια κατηγορία (ή αφαίρεση) και κάλυψη ανά κατηγορία", async () => {
    const db = await getDb();
    const cat = await db.query.categories.findFirst({ where: eq(schema.categories.name, "Καφέδες") });
    const sugar = await db.query.modifierGroups.findFirst({ where: and(eq(schema.modifierGroups.name, "Ζάχαρη"), eq(schema.modifierGroups.active, true)) });
    const total = (await coffeeProducts()).length;
    await setGroupForCategories(sugar!.id, [{ categoryId: cat!.id, attach: true }]);
    let cov = await groupCoverage();
    expect(cov.links.find((l) => l.groupId === sugar!.id && l.categoryId === cat!.id)?.count).toBe(total);
    expect(await setGroupForCategories(sugar!.id, [{ categoryId: cat!.id, attach: false }])).toBe(total);
    cov = await groupCoverage();
    expect(cov.links.find((l) => l.groupId === sugar!.id && l.categoryId === cat!.id)).toBeUndefined();
    expect(cov.categories.find((c) => c.id === cat!.id)?.products).toBe(total);
  });
});
