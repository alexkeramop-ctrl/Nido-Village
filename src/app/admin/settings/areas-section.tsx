"use client";
import { useState } from "react";
import { Badge, Field } from "@/components/ui";
import { FormModal, Section, TableWrap, Toggle, formValues, useActionRunner } from "@/components/admin/common";
import { saveAreaAction } from "./actions";

type Area = { id: number; name: string; sort: number; active: boolean; barStationId: number | null };
type Bar = { id: number; name: string };
type Modal = { mode: "new" } | { mode: "edit"; area: Area } | null;

/** Χώροι του καταστήματος και το μπαρ του καθενός: εκεί τυπώνονται τα ροφήματα των ταμείων του χώρου. */
export function AreasSection({ areas, bars }: { areas: Area[]; bars: Bar[] }) {
  const { run, pending, toastElement } = useActionRunner();
  const [modal, setModal] = useState<Modal>(null);
  const editing = modal?.mode === "edit" ? modal.area : null;
  const barName = new Map(bars.map((b) => [b.id, b.name]));
  const submit = (fd: FormData) => {
    const v = formValues(fd);
    run(() => saveAreaAction({ id: editing?.id, name: v.str("name"), sort: v.int("sort", editing?.sort ?? areas.length + 1), active: editing ? v.bool("active") : true, barStationId: v.intOrNull("barStationId") }), {
      success: editing ? "Ο χώρος ενημερώθηκε" : "Ο χώρος δημιουργήθηκε",
      onSuccess: () => setModal(null),
    });
  };
  return (
    <Section
      title="Χώροι & μπαρ"
      actions={
        <button className="btn-secondary btn-sm" onClick={() => setModal({ mode: "new" })}>
          + Χώρος
        </button>
      }
      flush
    >
      {toastElement}
      <TableWrap>
        <thead>
          <tr>
            <th>Χώρος</th>
            <th>Μπαρ (ροφήματα)</th>
            <th>Κατάσταση</th>
            <th data-nosort></th>
          </tr>
        </thead>
        <tbody>
          {areas.map((a) => (
            <tr key={a.id} className={a.active ? "" : "opacity-60"}>
              <td className="font-medium">{a.name}</td>
              <td className="text-ink-2">{a.barStationId ? (barName.get(a.barStationId) ?? "—") : "Το μπαρ κάθε κατηγορίας"}</td>
              <td>{a.active ? <Badge tone="ok">Ενεργός</Badge> : <Badge>Ανενεργός</Badge>}</td>
              <td className="text-right">
                <button className="btn-ghost btn-sm" onClick={() => setModal({ mode: "edit", area: a })} aria-label={`Επεξεργασία ${a.name}`}>
                  Επεξεργασία
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      <p className="px-4 py-3 text-xs text-ink-3 border-t border-line">Κάθε ταμείο ανήκει σε έναν χώρο (Ρυθμίσεις → Ταμεία)· τα ροφήματα που πουλάει τυπώνονται στο μπαρ του χώρου.</p>
      <FormModal open={modal !== null} onClose={() => setModal(null)} title={editing ? `Επεξεργασία · ${editing.name}` : "Νέος χώρος"} onSubmit={submit} pending={pending}>
        <Field label="Όνομα">
          <input name="name" className="input" required maxLength={40} defaultValue={editing?.name ?? ""} autoFocus />
        </Field>
        <Field label="Μπαρ για τα ροφήματα">
          <select name="barStationId" className="input" defaultValue={editing?.barStationId ?? ""}>
            <option value="">— Το μπαρ κάθε κατηγορίας —</option>
            {bars.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Σειρά εμφάνισης">
          <input name="sort" className="input num" inputMode="numeric" defaultValue={editing?.sort ?? areas.length + 1} />
        </Field>
        {editing && <Toggle name="active" defaultChecked={editing.active} label="Ενεργός" />}
      </FormModal>
    </Section>
  );
}
