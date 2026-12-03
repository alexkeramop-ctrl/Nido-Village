import { allergenLabels } from "@/lib/allergens";
import { formatEuro } from "@/server/money";
import type { MenuProduct } from "./product-modal";

/** Πληροφορίες είδους: περιγραφή, αλλεργιογόνα, (για το προσωπικό) συστατικά συνταγής και επιλογές. */
export function ProductInfo({ product, staff = false }: { product: MenuProduct; staff?: boolean }) {
  const allergens = allergenLabels(product.allergens);
  return (
    <div className="space-y-3 text-sm" data-testid="product-info">
      {product.description ? <p className="text-ink leading-relaxed">{product.description}</p> : staff && <p className="text-ink-3">Δεν υπάρχει περιγραφή (Διαχείριση → Μενού).</p>}
      <div>
        <div className="font-semibold mb-1">Αλλεργιογόνα</div>
        {allergens.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {allergens.map((a) => (
              <li key={a.key} className="chip bg-warn-soft text-warn">
                <span aria-hidden>{a.icon}</span> {a.label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-2">{staff ? "Δεν έχουν δηλωθεί. Για αλλεργίες ρώτα την κουζίνα πριν από την παραγγελία." : "Για αλλεργίες ρωτήστε το προσωπικό."}</p>
        )}
      </div>
      {staff && product.ingredients.length > 0 && (
        <div>
          <div className="font-semibold mb-1">Συστατικά (από τη συνταγή)</div>
          <p className="text-ink-2">{product.ingredients.join(" · ")}</p>
        </div>
      )}
      {product.modifierGroups.length > 0 && (
        <div>
          <div className="font-semibold mb-1">Επιλογές</div>
          <ul className="space-y-0.5 text-ink-2">
            {product.modifierGroups.map((g) => (
              <li key={g.id}>
                <span className="font-medium text-ink">{g.name}:</span>{" "}
                {g.modifiers.map((m) => (m.priceDeltaCents ? `${m.name} (+${formatEuro(m.priceDeltaCents)})` : m.name)).join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
