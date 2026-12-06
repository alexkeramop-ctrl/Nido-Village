"use client";
import { ALLERGENS } from "@/lib/allergens";
import { useMemo, useState } from "react";
import { Badge, EmptyState, Field, Money } from "@/components/ui";
import { FormModal, PageHeader, Section, TableWrap, Toggle, formValues, useActionRunner } from "@/components/admin/common";
import { centsToInput } from "@/components/admin/format";
import { deleteCategoryAction, deleteProductAction, loadKitchenMenuAction, loadStarterMenuAction, saveCategoryAction, saveProductAction, setAvailabilityAction } from "./actions";

type Category = { id: number; name: string; sort: number; color: string; printStationId: number | null; stationName: string | null; active: boolean; ticket: boolean };
type Product = {
  id: number;
  name: string;
  categoryId: number;
  categoryName: string;
  priceCents: number;
  vatRateId: number;
  vatLabel: string;
  printStationId: number | null;
  stationName: string | null;
  sku: string | null;
  available: boolean;
  active: boolean;
  sort: number;
  groupIds: number[];
  groupNames: string[];
  description: string | null;
  allergens: string[];
  plasticPieces: number;
};
type Station = { id: number; name: string };
type VatRate = { id: number; name: string; ratePct: number };
type Group = { id: number; name: string; active: boolean };

type CatModal = { mode: "new" } | { mode: "edit"; cat: Category } | null;
type ProdModal = { mode: "new" } | { mode: "edit"; prod: Product } | null;

export function MenuManager({
  categories,
  products,
  stations,
  vatRates,
  groups,
}: {
  categories: Category[];
  products: Product[];
  stations: Station[];
  vatRates: VatRate[];
  groups: Group[];
}) {
  const { run, pending, toast, toastElement } = useActionRunner();
  const [catModal, setCatModal] = useState<CatModal>(null);
  const [prodModal, setProdModal] = useState<ProdModal>(null);
  const [catFilter, setCatFilter] = useState<number | null>(null);
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => (catFilter === null || p.categoryId === catFilter) && (!q || p.name.toLowerCase().includes(q) || (p.sku ?? "").toLowerCase().includes(q)));
  }, [products, catFilter, search]);

  const submitCategory = (fd: FormData) => {
    const v = formValues(fd);
    const id = catModal?.mode === "edit" ? catModal.cat.id : undefined;
    run(
      () =>
        saveCategoryAction({
          id,
          name: v.str("name"),
          sort: v.int("sort"),
          color: v.str("color") || "#0f766e",
          printStationId: v.intOrNull("printStationId"),
          active: v.bool("active"),
          ticket: v.bool("ticket"),
        }),
      { success: id ? "Η κατηγορία ενημερώθηκε" : "Η κατηγορία δημιουργήθηκε", onSuccess: () => setCatModal(null) },
    );
  };

  const submitProduct = (fd: FormData) => {
    const v = formValues(fd);
    const id = prodModal?.mode === "edit" ? prodModal.prod.id : undefined;
    run(
      () =>
        saveProductAction({
          id,
          name: v.str("name"),
          categoryId: v.int("categoryId"),
          price: v.str("price"),
          vatRateId: v.int("vatRateId"),
          printStationId: v.intOrNull("printStationId"),
          sku: v.strOrNull("sku"),
          available: v.bool("available"),
          active: v.bool("active"),
          sort: v.int("sort"),
          modifierGroupIds: v.ints("groupIds"),
          description: v.str("description"),
          allergens: fd.getAll("allergens").map(String),
          plasticPieces: v.int("plasticPieces"),
        }),
      { success: id ? "Το είδος ενημερώθηκε" : "Το είδος δημιουργήθηκε", onSuccess: () => setProdModal(null) },
    );
  };

  const toggleCategoryActive = (c: Category, active: boolean) =>
    run(() => saveCategoryAction({ id: c.id, name: c.name, sort: c.sort, color: c.color, printStationId: c.printStationId, active }), {
      success: active ? "Η κατηγορία ενεργοποιήθηκε" : "Η κατηγορία απενεργοποιήθηκε",
    });

  const removeCategory = (c: Category) => {
    if (!confirm(`Διαγραφή της κατηγορίας «${c.name}»; Επιτρέπεται μόνο αν δεν έχει είδη.`)) return;
    run(() => deleteCategoryAction(c.id), { success: `Η κατηγορία «${c.name}» διαγράφηκε` });
  };

  const removeProduct = (p: Product) => {
    if (!confirm(`Διαγραφή του είδους «${p.name}»; Αν έχει πωλήσεις, θα απενεργοποιηθεί αντί να διαγραφεί.`)) return;
    run(() => deleteProductAction(p.id), {
      onSuccess: (result) => toast(result === "archived" ? "Το είδος έχει πωλήσεις, οπότε απενεργοποιήθηκε" : "Το είδος διαγράφηκε"),
    });
  };

  const editingCat = catModal?.mode === "edit" ? catModal.cat : null;
  const editingProd = prodModal?.mode === "edit" ? prodModal.prod : null;

  return (
    <div className="space-y-4">
      {toastElement}
      <PageHeader
        title="Μενού"
        subtitle={`${categories.length} κατηγορίες · ${products.length} είδη`}
        actions={
          <>
            <button
              className="btn-secondary btn-sm"
              disabled={pending}
              title="Καφέδες, ροφήματα, αναψυκτικά, μπύρες, ποτά, cocktail με ενδεικτικές τιμές"
              onClick={() => {
                if (!window.confirm("Θα προστεθούν βασικά είδη μπαρ (καφέδες, αναψυκτικά, τσάι, μπύρες, ποτά, cocktail) με ΕΝΔΕΙΚΤΙΚΕΣ τιμές. Όσα υπάρχουν ήδη δεν αλλάζουν. Συνέχεια;")) return;
                run(() => loadStarterMenuAction(), { onSuccess: (r) => toast(r.products ? `Προστέθηκαν ${r.products} είδη. Έλεγξε τις τιμές!` : "Όλα τα βασικά είδη υπάρχουν ήδη.") });
              }}
            >
              Φόρτωση βασικού μενού
            </button>
            <button
              className="btn-secondary btn-sm"
              disabled={pending}
              data-testid="load-kitchen-menu"
              title="Πίτσες, burgers, mini burgers, hot dog, σαλάτες, brunch, σνακ & σάντουιτς, vegan με ενδεικτικές τιμές"
              onClick={() => {
                if (
                  !window.confirm(
                    "Θα προστεθούν είδη κουζίνας (πίτσες, burgers, mini burgers, hot dog, σαλάτες, brunch, σνακ & σάντουιτς, vegan) με ΕΝΔΕΙΚΤΙΚΕΣ τιμές και επιλογή «με πατάτες». Τυπώνονται στην κουζίνα. Όσα υπάρχουν ήδη δεν αλλάζουν. Συνέχεια;",
                  )
                )
                  return;
                run(() => loadKitchenMenuAction(), { onSuccess: (r) => toast(r.products ? `Προστέθηκαν ${r.products} είδη κουζίνας. Έλεγξε τις τιμές!` : "Όλα τα είδη κουζίνας υπάρχουν ήδη.") });
              }}
            >
              Φόρτωση μενού κουζίνας
            </button>
            <button className="btn-secondary btn-sm" onClick={() => setCatModal({ mode: "new" })}>
              + Νέα κατηγορία
            </button>
            <button className="btn-primary btn-sm" onClick={() => setProdModal({ mode: "new" })} disabled={!categories.length || !vatRates.length}>
              + Νέο είδος
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-[20rem_minmax(0,1fr)] gap-4 items-start">
        <Section title="Κατηγορίες" flush>
          {categories.length ? (
            <ul className="divide-y divide-line">
              {categories.map((c) => (
                <li key={c.id} className={`flex items-center gap-3 px-4 py-2.5 ${c.active ? "" : "opacity-60"}`}>
                  <span className="inline-block h-4 w-4 shrink-0 rounded-full border border-line" style={{ backgroundColor: c.color }} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{c.name}</div>
                    <div className="text-xs text-ink-3 truncate num">
                      σειρά {c.sort} · {c.stationName ?? "χωρίς εκτύπωση"}
                    </div>
                  </div>
                  <Toggle checked={c.active} onChange={(v) => toggleCategoryActive(c, v)} disabled={pending} title="Ενεργή" />
                  <button className="btn-ghost btn-sm px-2" onClick={() => setCatModal({ mode: "edit", cat: c })} aria-label={`Επεξεργασία ${c.name}`} title="Επεξεργασία">
                    ✎
                  </button>
                  <button className="btn-ghost btn-sm text-danger px-2" onClick={() => removeCategory(c)} disabled={pending} aria-label={`Διαγραφή ${c.name}`} title="Διαγραφή">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-4">
              <EmptyState title="Δεν υπάρχουν κατηγορίες" hint="Δημιούργησε την πρώτη κατηγορία για να προσθέσεις είδη." />
            </div>
          )}
        </Section>

        <Section title="Είδη" flush>
          <div className="p-3 border-b border-line space-y-2">
            <input className="input" placeholder="Αναζήτηση είδους ή SKU…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Αναζήτηση" />
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              <button className={`chip whitespace-nowrap ${catFilter === null ? "bg-brand text-on-brand" : "bg-surface-3 text-ink-2"}`} onClick={() => setCatFilter(null)}>
                Όλα ({products.length})
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  className={`chip whitespace-nowrap ${catFilter === c.id ? "bg-brand text-on-brand" : "bg-surface-3 text-ink-2"}`}
                  onClick={() => setCatFilter(catFilter === c.id ? null : c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          {filtered.length ? (
            <TableWrap>
              <thead>
                <tr>
                  <th>Όνομα</th>
                  <th>Κατηγορία</th>
                  <th className="text-right">Τιμή</th>
                  <th>ΦΠΑ</th>
                  <th className="hidden 2xl:table-cell">Σταθμός</th>
                  <th>Διαθέσιμο</th>
                  <th>Ενεργό</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} className={p.active ? "" : "opacity-60"}>
                    <td>
                      <div className="font-medium">{p.name}</div>
                      {(p.sku || p.groupNames.length > 0) && (
                        <div className="text-xs text-ink-3">
                          {p.sku && <span className="num">{p.sku}</span>}
                          {p.sku && p.groupNames.length > 0 && " · "}
                          {p.groupNames.join(", ")}
                        </div>
                      )}
                    </td>
                    <td className="text-ink-2">{p.categoryName}</td>
                    <td className="text-right whitespace-nowrap">
                      <Money cents={p.priceCents} />
                    </td>
                    <td className="num text-ink-2">{p.vatLabel}</td>
                    <td className="text-ink-2 hidden 2xl:table-cell">{p.stationName ?? <span className="text-ink-3">κατηγορίας</span>}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <Toggle
                          checked={p.available}
                          disabled={pending}
                          onChange={(v) => run(() => setAvailabilityAction(p.id, v), { success: v ? `${p.name}: Διαθέσιμο` : `${p.name}: Εξαντλήθηκε` })}
                          title="Εξαντλήθηκε / Διαθέσιμο"
                        />
                        {!p.available && <Badge tone="warn">Εξαντλήθηκε</Badge>}
                      </div>
                    </td>
                    <td>{p.active ? <Badge tone="ok">Ενεργό</Badge> : <Badge>Ανενεργό</Badge>}</td>
                    <td className="text-right whitespace-nowrap">
                      <button className="btn-ghost btn-sm" onClick={() => setProdModal({ mode: "edit", prod: p })} aria-label={`Επεξεργασία ${p.name}`} title="Επεξεργασία">
                        ✎
                      </button>
                      <button className="btn-ghost btn-sm text-danger" onClick={() => removeProduct(p)} disabled={pending} aria-label={`Διαγραφή ${p.name}`}>
                        Διαγραφή
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          ) : (
            <div className="p-4">
              <EmptyState title="Δεν βρέθηκαν είδη" hint={products.length ? "Δοκίμασε άλλο φίλτρο ή αναζήτηση." : "Πρόσθεσε το πρώτο είδος."} />
            </div>
          )}
        </Section>
      </div>

      <FormModal open={catModal !== null} onClose={() => setCatModal(null)} title={editingCat ? "Επεξεργασία κατηγορίας" : "Νέα κατηγορία"} onSubmit={submitCategory} pending={pending}>
        <Field label="Όνομα">
          <input name="name" className="input" required defaultValue={editingCat?.name ?? ""} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Σειρά">
            <input name="sort" type="number" className="input num" defaultValue={editingCat?.sort ?? categories.length + 1} />
          </Field>
          <Field label="Χρώμα">
            <input name="color" type="color" className="input h-11 p-1" defaultValue={editingCat?.color ?? "#0f766e"} />
          </Field>
        </div>
        <Field label="Σταθμός εκτύπωσης" hint="Πού τυπώνονται οι παραγγελίες αυτής της κατηγορίας.">
          <select name="printStationId" className="input" defaultValue={editingCat?.printStationId ?? ""}>
            <option value="">— Χωρίς εκτύπωση —</option>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Toggle name="active" defaultChecked={editingCat?.active ?? true} label="Ενεργή (εμφανίζεται στο ταμείο)" />
        <Toggle name="ticket" defaultChecked={editingCat?.ticket ?? false} label="Εισιτήρια εισόδου (τυπώνεται εισιτήριο με την ώρα εισόδου)" />
      </FormModal>

      <FormModal open={prodModal !== null} onClose={() => setProdModal(null)} title={editingProd ? "Επεξεργασία είδους" : "Νέο είδος"} onSubmit={submitProduct} pending={pending} wide>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <Field label="Όνομα">
              <input name="name" className="input" required defaultValue={editingProd?.name ?? ""} autoFocus />
            </Field>
          </div>
          <Field label="Κατηγορία">
            <select name="categoryId" className="input" required defaultValue={editingProd?.categoryId ?? catFilter ?? categories[0]?.id ?? ""}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Τιμή (€)" hint="Τελική τιμή με ΦΠΑ, π.χ. 12,50">
            <input name="price" className="input num" inputMode="decimal" required defaultValue={editingProd ? centsToInput(editingProd.priceCents) : ""} placeholder="0,00" />
          </Field>
          <Field label="ΦΠΑ">
            <select name="vatRateId" className="input" required defaultValue={editingProd?.vatRateId ?? vatRates[0]?.id ?? ""}>
              {vatRates.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.ratePct}%)
                </option>
              ))}
            </select>
          </Field>
          <Field label="Σταθμός εκτύπωσης">
            <select name="printStationId" className="input" defaultValue={editingProd?.printStationId ?? ""}>
              <option value="">Της κατηγορίας</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="SKU / κωδικός">
            <input name="sku" className="input" defaultValue={editingProd?.sku ?? ""} />
          </Field>
          <Field label="Σειρά">
            <input name="sort" type="number" className="input num" defaultValue={editingProd?.sort ?? 0} />
          </Field>
          <Field label="Πλαστικά μιας χρήσης (εισφορά)" hint="Ν. 4736/2020: 0,04 € + ΦΠΑ ανά τεμάχιο. Περιλαμβάνεται στην τιμή (ο πελάτης πληρώνει όσο γράφει το μενού) και γράφεται χωριστά στην απόδειξη. Το καπάκι που αποσπάται μετρά ως δεύτερο τεμάχιο.">
            <select name="plasticPieces" className="input" defaultValue={editingProd?.plasticPieces ?? 0} data-testid="plastic-pieces">
              <option value={0}>Όχι (γυάλινο/κεραμικό, κουτάκι, μπουκάλι)</option>
              <option value={1}>1 · πλαστικό ποτήρι (≈ 0,05 €)</option>
              <option value={2}>2 · ποτήρι + καπάκι (≈ 0,10 €)</option>
              <option value={3}>3 τεμάχια (≈ 0,15 €)</option>
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-6">
          <Toggle name="available" defaultChecked={editingProd?.available ?? true} label="Διαθέσιμο" />
          <Toggle name="active" defaultChecked={editingProd?.active ?? true} label="Ενεργό" />
        </div>
        <Field label="Περιγραφή (κουμπί Info στο ταμείο και στο QR μενού)" hint="π.χ. «Μοσχαρίσιο μπιφτέκι 190 γρ., cheddar, μπέικον, σάλτσα BBQ, σε ψωμάκι brioche»">
          <textarea name="description" className="input min-h-20" maxLength={500} defaultValue={editingProd?.description ?? ""} />
        </Field>
        <fieldset>
          <legend className="label">Αλλεργιογόνα (Καν. ΕΕ 1169/2011)</legend>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5" data-testid="product-allergens">
            {ALLERGENS.map((a) => (
              <label key={a.key} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                <input type="checkbox" name="allergens" value={a.key} defaultChecked={editingProd?.allergens.includes(a.key) ?? false} className="h-4 w-4 accent-brand" />
                <span aria-hidden>{a.icon}</span>
                <span>{a.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">Ομάδες επιλογών</legend>
          {groups.length ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {groups.map((g) => (
                <label key={g.id} className={`flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm ${g.active ? "" : "opacity-60"}`}>
                  <input type="checkbox" name="groupIds" value={g.id} defaultChecked={editingProd?.groupIds.includes(g.id) ?? false} className="h-4 w-4 accent-brand" />
                  <span>{g.name}</span>
                  {!g.active && <span className="text-xs text-ink-3">(ανενεργή)</span>}
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-ink-3">Δεν υπάρχουν ομάδες επιλογών. Δημιούργησε από τη σελίδα «Επιλογές».</p>
          )}
        </fieldset>
      </FormModal>
    </div>
  );
}
