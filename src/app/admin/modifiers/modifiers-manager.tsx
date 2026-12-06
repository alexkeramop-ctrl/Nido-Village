"use client";
import { useState } from "react";
import { Modal } from "@/components/ui";
import { Badge, EmptyState, Field, Money } from "@/components/ui";
import { FormModal, PageHeader, Section, Toggle, formValues, useActionRunner } from "@/components/admin/common";
import { centsToInput } from "@/components/admin/format";
import { deleteGroupAction, ensureDrinkOptionsAction, saveGroupAction, saveModifierAction, setGroupCategoriesAction } from "./actions";

type Modifier = { id: number; groupId: number; name: string; priceDeltaCents: number; sort: number; active: boolean };
type Group = { id: number; name: string; minSelect: number; maxSelect: number; active: boolean; modifiers: Modifier[] };

type GroupModal = { mode: "new" } | { mode: "edit"; group: Group } | null;
type ModModal = { mode: "new"; groupId: number } | { mode: "edit"; mod: Modifier } | null;

type Category = { id: number; name: string; products: number };
type Link = { groupId: number; categoryId: number; count: number };

export function ModifiersManager({ groups, categories, links }: { groups: Group[]; categories: Category[]; links: Link[] }) {
  const { run, pending, toast, toastElement } = useActionRunner();
  const [groupModal, setGroupModal] = useState<GroupModal>(null);
  const [modModal, setModModal] = useState<ModModal>(null);
  const [catGroup, setCatGroup] = useState<Group | null>(null);
  const linked = (groupId: number, categoryId: number) => links.find((l) => l.groupId === groupId && l.categoryId === categoryId)?.count ?? 0;
  const where = (g: Group) =>
    categories
      .filter((c) => linked(g.id, c.id) > 0)
      .map((c) => `${c.name} ${linked(g.id, c.id)}/${c.products}`)
      .join(" · ");
  const drinkOptions = () =>
    run(() => ensureDrinkOptionsAction(), {
      onSuccess: (r) =>
        toast(
          r.products.length
            ? `Ζάχαρη & γάλα σε ${r.products.length} ${r.products.length === 1 ? "ρόφημα" : "ροφήματα"}: ${r.products.slice(0, 6).join(", ")}${r.products.length > 6 ? "…" : ""}`
            : "Όλοι οι καφέδες έχουν ήδη ζάχαρη & γάλα (ή δεν βρέθηκαν καφέδες στο μενού).",
        ),
    });

  const submitGroup = (fd: FormData) => {
    const v = formValues(fd);
    const id = groupModal?.mode === "edit" ? groupModal.group.id : undefined;
    run(() => saveGroupAction({ id, name: v.str("name"), minSelect: v.int("minSelect"), maxSelect: v.int("maxSelect", 1), active: v.bool("active") }), {
      success: id ? "Η ομάδα ενημερώθηκε" : "Η ομάδα δημιουργήθηκε",
      onSuccess: () => setGroupModal(null),
    });
  };

  const submitModifier = (fd: FormData) => {
    const v = formValues(fd);
    if (!modModal) return;
    const id = modModal.mode === "edit" ? modModal.mod.id : undefined;
    const groupId = modModal.mode === "edit" ? modModal.mod.groupId : modModal.groupId;
    run(() => saveModifierAction({ id, groupId, name: v.str("name"), priceDelta: v.str("priceDelta"), sort: v.int("sort"), active: v.bool("active") }), {
      success: id ? "Η επιλογή ενημερώθηκε" : "Η επιλογή προστέθηκε",
      onSuccess: () => setModModal(null),
    });
  };

  const removeGroup = (g: Group) => {
    if (!confirm(`Διαγραφή της ομάδας «${g.name}» μαζί με τις ${g.modifiers.length} επιλογές της; Θα αφαιρεθεί από όλα τα είδη.`)) return;
    run(() => deleteGroupAction(g.id), { success: `Η ομάδα «${g.name}» διαγράφηκε` });
  };

  const editingGroup = groupModal?.mode === "edit" ? groupModal.group : null;
  const editingMod = modModal?.mode === "edit" ? modModal.mod : null;
  const modGroupName = modModal ? groups.find((g) => g.id === (modModal.mode === "edit" ? modModal.mod.groupId : modModal.groupId))?.name : "";

  return (
    <div className="space-y-4">
      {toastElement}
      <PageHeader
        title="Επιλογές"
        subtitle="Ομάδες επιλογών (π.χ. Ψήσιμο, Extras) και οι επιλογές τους. Συνδέονται με είδη από το Μενού."
        actions={
          <>
            <button className="btn-secondary btn-sm" onClick={drinkOptions} disabled={pending} data-testid="drink-options">
              ☕ Ζάχαρη &amp; γάλα στα ροφήματα
            </button>
            <button className="btn-primary btn-sm" onClick={() => setGroupModal({ mode: "new" })}>
              + Νέα ομάδα
            </button>
          </>
        }
      />

      {groups.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          {groups.map((g) => (
            <Section
              key={g.id}
              title={
                <span className="inline-flex items-center gap-2">
                  {g.name}
                  {!g.active && <Badge>Ανενεργή</Badge>}
                  <span className="text-xs font-normal text-ink-3 num">
                    {g.minSelect}–{g.maxSelect} επιλογές
                  </span>
                </span>
              }
              actions={
                <>
                  <button className="btn-ghost btn-sm" onClick={() => setGroupModal({ mode: "edit", group: g })}>
                    Επεξεργασία
                  </button>
                  <button className="btn-ghost btn-sm" onClick={() => setCatGroup(g)} aria-label={`Κατηγορίες ${g.name}`}>
                    Κατηγορίες
                  </button>
                  <button className="btn-ghost btn-sm text-danger" onClick={() => removeGroup(g)} disabled={pending} aria-label={`Διαγραφή ${g.name}`}>
                    Διαγραφή
                  </button>
                  <button className="btn-secondary btn-sm" onClick={() => setModModal({ mode: "new", groupId: g.id })}>
                    + Επιλογή
                  </button>
                </>
              }
              flush
            >
              <p className="px-4 py-2 text-xs text-ink-2 border-b border-line" data-testid={`group-where-${g.id}`}>
                {where(g) ? `Σε: ${where(g)}` : "Δεν είναι σε κανένα είδος ακόμη: πάτα «Κατηγορίες» ή διάλεξέ την στο Μενού."}
              </p>
              {g.modifiers.length ? (
                <table className="table-grid">
                  <thead>
                    <tr>
                      <th>Σειρά</th>
                      <th>Όνομα</th>
                      <th className="text-right">Διαφορά τιμής</th>
                      <th>Ενεργή</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.modifiers.map((m) => (
                      <tr key={m.id} className={m.active ? "" : "opacity-60"}>
                        <td className="num text-ink-3">{m.sort}</td>
                        <td className="font-medium">{m.name}</td>
                        <td className="text-right">
                          {m.priceDeltaCents ? (
                            <Money cents={m.priceDeltaCents} className={m.priceDeltaCents > 0 ? "text-ok" : "text-danger"} />
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                        </td>
                        <td>{m.active ? <Badge tone="ok">Ναι</Badge> : <Badge>Όχι</Badge>}</td>
                        <td className="text-right">
                          <button className="btn-ghost btn-sm" onClick={() => setModModal({ mode: "edit", mod: m })}>
                            Επεξεργασία
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="p-4 text-sm text-ink-3">Η ομάδα δεν έχει επιλογές ακόμη.</div>
              )}
            </Section>
          ))}
        </div>
      ) : (
        <EmptyState title="Δεν υπάρχουν ομάδες επιλογών" hint="Δημιούργησε π.χ. «Ψήσιμο» με επιλογές Σενιάν / Μέτριο / Καλοψημένο." />
      )}

      {catGroup && (
        <CategoriesModal
          group={catGroup}
          categories={categories}
          linked={(c) => linked(catGroup.id, c)}
          pending={pending}
          onClose={() => setCatGroup(null)}
          onSave={(changes) =>
            run(() => setGroupCategoriesAction(catGroup.id, changes), {
              onSuccess: (n) => {
                toast(n ? `Ενημερώθηκαν ${n} είδη` : "Καμία αλλαγή");
                setCatGroup(null);
              },
            })
          }
        />
      )}

      <FormModal open={groupModal !== null} onClose={() => setGroupModal(null)} title={editingGroup ? "Επεξεργασία ομάδας" : "Νέα ομάδα επιλογών"} onSubmit={submitGroup} pending={pending}>
        <Field label="Όνομα">
          <input name="name" className="input" required defaultValue={editingGroup?.name ?? ""} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ελάχιστες επιλογές" hint="0 = προαιρετική">
            <input name="minSelect" type="number" min={0} className="input num" defaultValue={editingGroup?.minSelect ?? 0} />
          </Field>
          <Field label="Μέγιστες επιλογές">
            <input name="maxSelect" type="number" min={1} className="input num" defaultValue={editingGroup?.maxSelect ?? 1} />
          </Field>
        </div>
        <Toggle name="active" defaultChecked={editingGroup?.active ?? true} label="Ενεργή" />
      </FormModal>

      <FormModal open={modModal !== null} onClose={() => setModModal(null)} title={editingMod ? `Επεξεργασία επιλογής · ${modGroupName}` : `Νέα επιλογή · ${modGroupName}`} onSubmit={submitModifier} pending={pending}>
        <Field label="Όνομα">
          <input name="name" className="input" required defaultValue={editingMod?.name ?? ""} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Διαφορά τιμής (€)" hint="π.χ. 1,50 ή -0,50. Κενό = 0">
            <input name="priceDelta" className="input num" inputMode="decimal" defaultValue={editingMod && editingMod.priceDeltaCents ? centsToInput(editingMod.priceDeltaCents) : ""} placeholder="0,00" />
          </Field>
          <Field label="Σειρά">
            <input name="sort" type="number" className="input num" defaultValue={editingMod?.sort ?? 0} />
          </Field>
        </div>
        <Toggle name="active" defaultChecked={editingMod?.active ?? true} label="Ενεργή" />
      </FormModal>
    </div>
  );
}

/** Σε ποιες κατηγορίες ισχύει μια ομάδα: τσεκαρισμένη = σε όλα τα είδη της κατηγορίας. Η «μερική» μένει όπως είναι αν δεν την αγγίξεις. */
function CategoriesModal({
  group,
  categories,
  linked,
  pending,
  onClose,
  onSave,
}: {
  group: Group;
  categories: Category[];
  linked: (categoryId: number) => number;
  pending: boolean;
  onClose: () => void;
  onSave: (changes: { categoryId: number; attach: boolean }[]) => void;
}) {
  const [picked, setPicked] = useState<Map<number, boolean>>(new Map());
  const state = (c: Category) => (picked.has(c.id) ? (picked.get(c.id) ? "all" : "none") : linked(c.id) === 0 ? "none" : linked(c.id) >= c.products ? "all" : "some");
  return (
    <Modal open onClose={onClose} title={`«${group.name}» σε κατηγορίες`}>
      <div className="space-y-3">
        <p className="text-sm text-ink-2">Τσέκαρε για να μπει σε όλα τα είδη της κατηγορίας, ξετσέκαρε για να βγει. Εξαιρέσεις ανά είδος γίνονται από το Μενού.</p>
        <ul className="space-y-1 max-h-[55dvh] overflow-y-auto">
          {categories.map((c) => {
            const st = state(c);
            return (
              <li key={c.id}>
                <label className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-surface-3">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={st === "all"}
                    ref={(el) => {
                      if (el) el.indeterminate = st === "some";
                    }}
                    onChange={(e) => setPicked((m) => new Map(m).set(c.id, e.target.checked))}
                    disabled={!c.products}
                  />
                  <span className="flex-1">{c.name}</span>
                  <span className="text-xs text-ink-3 num">
                    {st === "some" ? `${linked(c.id)}/${c.products}` : `${c.products} είδη`}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Άκυρο
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={pending || picked.size === 0}
            onClick={() => onSave([...picked.entries()].map(([categoryId, attach]) => ({ categoryId, attach })))}
          >
            Αποθήκευση
          </button>
        </div>
      </div>
    </Modal>
  );
}
