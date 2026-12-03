"use client";
import { useState } from "react";
import { Badge, Field } from "@/components/ui";
import { FormModal, Section, TableWrap, Toggle, formValues, useActionRunner } from "@/components/admin/common";
import { saveRegisterAction } from "./actions";

type Register = { id: number; name: string; sort: number; active: boolean; openShift: boolean; areaId: number | null; areaName: string | null; receiptStationId: number | null; categoryIds: number[] | null };
type CategoryOption = { id: number; name: string };
type StationOption = { id: number; name: string };
type AreaOption = { id: number; name: string; barName: string | null };
type RegisterModal = { mode: "new" } | { mode: "edit"; register: Register } | null;

/** Τα ταμεία του καταστήματος («Ταμείο 1», «Ταμείο 2»…): προσθήκη, μετονομασία, σειρά, ενεργό/ανενεργό. */
export function RegistersTable({ registers, areas, receiptStations, categories }: { registers: Register[]; areas: AreaOption[]; receiptStations: StationOption[]; categories: CategoryOption[] }) {
  const sells = (r: Register) => (r.categoryIds ? r.categoryIds.map((id) => categories.find((c) => c.id === id)?.name ?? "?").join(", ") : "Όλο το μενού");
  const stationName = new Map(receiptStations.map((st) => [st.id, st.name]));
  const { run, pending, toastElement } = useActionRunner();
  const [modal, setModal] = useState<RegisterModal>(null);
  const editing = modal?.mode === "edit" ? modal.register : null;
  const submit = (fd: FormData) => {
    const v = formValues(fd);
    run(
      () =>
        saveRegisterAction({
          id: editing?.id,
          name: v.str("name"),
          sort: v.int("sort", editing?.sort ?? registers.length + 1),
          active: editing ? v.bool("active") : true,
          areaId: v.intOrNull("areaId"),
          receiptStationId: v.intOrNull("receiptStationId"),
          categoryIds: v.ints("categoryIds"),
        }),
      {
      success: editing ? "Το ταμείο ενημερώθηκε" : "Το ταμείο δημιουργήθηκε",
        onSuccess: () => setModal(null),
      },
    );
  };
  return (
    <Section
      title="Ταμεία"
      actions={
        <button className="btn-secondary btn-sm" onClick={() => setModal({ mode: "new" })}>
          + Ταμείο
        </button>
      }
      flush
    >
      {toastElement}
      <TableWrap>
        <thead>
          <tr>
            <th>Όνομα</th>
            <th>Χώρος</th>
            <th>Πουλά</th>
            <th>Αποδείξεις</th>
            <th className="text-right">Σειρά</th>
            <th>Κατάσταση</th>
            <th data-nosort></th>
          </tr>
        </thead>
        <tbody>
          {registers.map((r) => (
            <tr key={r.id} className={r.active ? "" : "opacity-60"}>
              <td className="font-medium">{r.name}</td>
              <td className="text-ink-2">{r.areaName ?? "—"}</td>
              <td className="text-ink-2 max-w-48 truncate" title={sells(r)}>
                {sells(r)}
              </td>
              <td className="text-ink-2">{r.receiptStationId ? (stationName.get(r.receiptStationId) ?? "—") : "Πρώτος εκτυπωτής"}</td>
              <td className="text-right num">{r.sort}</td>
              <td>
                <span className="flex flex-wrap gap-1.5">
                  {r.active ? <Badge tone="ok">Ενεργό</Badge> : <Badge>Ανενεργό</Badge>}
                  {r.openShift && <Badge tone="warn">Ανοιχτή βάρδια</Badge>}
                </span>
              </td>
              <td className="text-right">
                <button className="btn-ghost btn-sm" onClick={() => setModal({ mode: "edit", register: r })} aria-label={`Επεξεργασία ${r.name}`}>
                  Επεξεργασία
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      <p className="px-4 py-3 text-xs text-ink-3 border-t border-line">
        Κάθε ταμείο ανοίγει και κλείνει τη δική του βάρδια. Ο «Χώρος» του ταμείου ορίζει σε ποιο μπαρ τυπώνονται τα ροφήματα που πουλάει και ποια QR
        τραπέζια προτείνονται στο άνοιγμα βάρδιας. Ένα ταμείο με ανοιχτή βάρδια δεν απενεργοποιείται· τα ταμεία δεν διαγράφονται για να μένει το ιστορικό τους.
      </p>

      <FormModal open={modal !== null} onClose={() => setModal(null)} title={editing ? `Επεξεργασία · ${editing.name}` : "Νέο ταμείο"} onSubmit={submit} pending={pending}>
        <Field label="Όνομα">
          <input name="name" className="input" required maxLength={30} defaultValue={editing?.name ?? `Ταμείο ${registers.length + 1}`} autoFocus />
        </Field>
        <Field label="Χώρος (μπαρ για τα ροφήματα)">
          <select name="areaId" className="input" defaultValue={editing?.areaId ?? ""}>
            <option value="">— Χωρίς χώρο (κάθε είδος στο δικό του μπαρ) —</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.barName ? ` → ${a.barName}` : " (χωρίς δικό του μπαρ)"}
              </option>
            ))}
          </select>
        </Field>
        <fieldset>
          <legend className="label">Πουλά μόνο (κανένα τσεκ = όλο το μενού)</legend>
          <div className="grid grid-cols-2 gap-1 max-h-48 overflow-y-auto rounded-xl border border-line p-2" data-testid="register-categories">
            {categories.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="categoryIds" value={c.id} defaultChecked={editing?.categoryIds?.includes(c.id) ?? false} className="size-4" />
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Εκτυπωτής αποδείξεων">
          <select name="receiptStationId" className="input" defaultValue={editing?.receiptStationId ?? ""}>
            <option value="">— Ο πρώτος εκτυπωτής αποδείξεων —</option>
            {receiptStations.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Σειρά εμφάνισης">
          <input name="sort" className="input num" inputMode="numeric" defaultValue={editing?.sort ?? registers.length + 1} />
        </Field>
        {editing && (
          <div>
            <Toggle name="active" defaultChecked={editing.active} label="Ενεργό" disabled={editing.openShift && editing.active} />
            {editing.openShift && editing.active && <p className="text-xs text-warn mt-1">Έχει ανοιχτή βάρδια: κλείσε την πρώτα για να το απενεργοποιήσεις.</p>}
            {/* Το απενεργοποιημένο checkbox δεν στέλνεται στη φόρμα: κρατάμε την τιμή του. */}
            {editing.openShift && editing.active && <input type="hidden" name="active" value="on" />}
          </div>
        )}
      </FormModal>
    </Section>
  );
}
