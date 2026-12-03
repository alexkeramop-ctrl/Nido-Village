import { beforeAll, describe, expect, it } from "vitest";
import { seeded, productByName } from "./helpers";
import { getMenu, upsertProduct } from "@/server/services/catalog";
import { getPublicMenu } from "@/server/services/public-order";
import { cleanAllergens } from "@/lib/allergens";

beforeAll(async () => {
  await seeded();
});

describe("Info είδους: περιγραφή, αλλεργιογόνα, συστατικά", () => {
  it("cleanAllergens: μόνο γνωστά, χωρίς διπλά, στη σειρά του κανονισμού", () => {
    expect(cleanAllergens(["milk", "gluten", "milk", "κάτι", 5])).toEqual(["gluten", "milk"]);
    expect(cleanAllergens(null)).toEqual([]);
  });

  it("αποθηκεύεται από το Μενού και φαίνεται στο ταμείο· στο δημόσιο μενού χωρίς τα συστατικά της συνταγής", async () => {
    const p = await productByName("Classic Burger");
    await upsertProduct({
      id: p.id,
      categoryId: p.categoryId,
      name: p.name,
      priceCents: p.priceCents,
      vatRateId: p.vatRateId,
      description: "  Μοσχαρίσιο μπιφτέκι σε ψωμάκι brioche  ",
      allergens: ["gluten", "milk", "eggs", "δεν-υπάρχει"],
    });
    const item = (await getMenu()).flatMap((c) => c.products).find((x) => x.id === p.id)!;
    expect(item.description).toBe("Μοσχαρίσιο μπιφτέκι σε ψωμάκι brioche");
    expect(item.allergens).toEqual(["gluten", "eggs", "milk"]);
    expect(item.ingredients.length).toBeGreaterThan(0); // το demo έχει συνταγή
    const pub = (await getPublicMenu()).flatMap((c) => c.products).find((x) => x.id === p.id)!;
    expect(pub.description).toBe(item.description);
    expect(pub.allergens).toEqual(item.allergens);
    expect(pub.ingredients).toEqual([]);
  });

  it("η αποθήκευση χωρίς τα πεδία (π.χ. αλλαγή τιμής) δεν σβήνει περιγραφή και αλλεργιογόνα", async () => {
    const p = await productByName("Classic Burger");
    await upsertProduct({ id: p.id, categoryId: p.categoryId, name: p.name, priceCents: p.priceCents + 50, vatRateId: p.vatRateId });
    const item = (await getMenu()).flatMap((c) => c.products).find((x) => x.id === p.id)!;
    expect(item.description).toMatch(/brioche/);
    expect(item.allergens).toContain("gluten");
  });
});
