import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded } from "./helpers";
import { ensureDrinkOptions, groupCoverage, isDrinkCategory, setGroupForCategories } from "@/server/services/catalog";

async function coffeeProducts() {
  const db = await getDb();
  const cat = await db.query.categories.findFirst({ where: eq(schema.categories.name, "Καφέδες") });
  return db.query.products.findMany({ where: and(eq(schema.products.categoryId, cat!.id), eq(schema.products.active, true)), with: { modifierGroups: { with: { group: true } } } });
}

beforeAll(async () => {
  await seeded();
});

describe("ζάχαρη & γάλα στα ροφήματα", () => {
  it("αναγνωρίζει κατηγορίες ροφημάτων με ή χωρίς τόνους, όχι αναψυκτικά/ποτά", () => {
    for (const n of ["Καφέδες", "ΚΑΦΕΔΕΣ", "Ροφήματα", "ροφηματα", "Ζεστά ροφήματα", "Τσάι & αφεψήματα"]) expect(isDrinkCategory(n)).toBe(true);
    for (const n of ["Αναψυκτικά", "Μπύρες", "Ποτά", "Cocktail", "Πίτσες"]) expect(isDrinkCategory(n)).toBe(false);
  });

  it("ένα πάτημα: ζάχαρη ΚΑΙ γάλα σε ΚΑΘΕ καφέ, χωρίς διπλές ομάδες· ξανά = καμία αλλαγή", async () => {
    const db = await getDb();
    const before = await db.query.modifierGroups.findMany();
    const r = await ensureDrinkOptions();
    expect(r.createdGroups).toEqual([]); // το demo έχει ήδη «Ζάχαρη» και «Γάλα»: δεν φτιάχνονται δεύτερες
    expect(r.categories).toEqual(["Καφέδες"]);
    expect((await db.query.modifierGroups.findMany()).length).toBe(before.length);
    for (const p of await coffeeProducts()) {
      const names = p.modifierGroups.map((g) => g.group.name);
      expect(names).toContain("Ζάχαρη");
      expect(names).toContain("Γάλα");
      expect(new Set(names).size).toBe(names.length);
    }
    expect((await ensureDrinkOptions()).linked).toBe(0);
  });

  it("σε άδεια βάση φτιάχνει τις ομάδες με τις συνηθισμένες επιλογές", async () => {
    const db = await getDb();
    const old = await db.query.modifierGroups.findMany({ where: inArray(schema.modifierGroups.name, ["Ζάχαρη", "Γάλα"]) });
    await db.update(schema.modifierGroups).set({ active: false, name: "παλιά" }).where(inArray(schema.modifierGroups.id, old.map((g) => g.id)));
    const r = await ensureDrinkOptions();
    expect(r.createdGroups).toEqual(["Ζάχαρη", "Γάλα"]);
    const milk = await db.query.modifierGroups.findFirst({ where: and(eq(schema.modifierGroups.name, "Γάλα"), eq(schema.modifierGroups.active, true)), with: { modifiers: true } });
    expect(milk!.modifiers.map((m) => m.name)).toContain("Γάλα βρώμης");
  });

  it("αφαίρεση από κατηγορία και κάλυψη ανά κατηγορία", async () => {
    const db = await getDb();
    const cat = await db.query.categories.findFirst({ where: eq(schema.categories.name, "Καφέδες") });
    const sugar = await db.query.modifierGroups.findFirst({ where: and(eq(schema.modifierGroups.name, "Ζάχαρη"), eq(schema.modifierGroups.active, true)) });
    const total = (await coffeeProducts()).length;
    let cov = await groupCoverage();
    expect(cov.links.find((l) => l.groupId === sugar!.id && l.categoryId === cat!.id)?.count).toBe(total);
    expect(await setGroupForCategories(sugar!.id, [{ categoryId: cat!.id, attach: false }])).toBe(total);
    cov = await groupCoverage();
    expect(cov.links.find((l) => l.groupId === sugar!.id && l.categoryId === cat!.id)).toBeUndefined();
    expect(cov.categories.find((c) => c.id === cat!.id)?.products).toBe(total);
  });
});
