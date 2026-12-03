"use client";
import { useState } from "react";
import { Badge, EmptyState, Field } from "@/components/ui";
import { FormModal, InfoBox, PageHeader, Section, TableWrap, Toggle, formValues, useActionRunner } from "@/components/admin/common";
import { fmtDateOnly } from "@/components/admin/format";
import { deleteEmployeeAction, revealPinAction, saveEmployeeAction } from "./actions";

type Employee = { id: number; name: string; role: string; active: boolean; hasPin: boolean; createdAt: string; registerId: number | null };
type Register = { id: number; name: string };
type Role = { value: string; label: string };
type EmpModal = { mode: "new" } | { mode: "edit"; emp: Employee } | null;

export function StaffManager({ employees, roles, currentUserId, registers }: { employees: Employee[]; roles: Role[]; currentUserId: number; registers: Register[] }) {
  const registerName = (id: number | null) => (id ? (registers.find((r) => r.id === id)?.name ?? "—") : null);
  const { run, pending, toastElement } = useActionRunner();
  const [modal, setModal] = useState<EmpModal>(null);
  const [shownPins, setShownPins] = useState<Record<number, string>>({});
  const [showPinInput, setShowPinInput] = useState(false);
  const roleLabel = (r: string) => roles.find((x) => x.value === r)?.label ?? r;

  const reveal = (e: Employee) => {
    if (shownPins[e.id]) {
      setShownPins((m) => {
        const c = { ...m };
        delete c[e.id];
        return c;
      });
      return;
    }
    run(() => revealPinAction(e.id), {
      onSuccess: (pin) => {
        setShownPins((m) => ({ ...m, [e.id]: pin as string }));
        setTimeout(() => setShownPins((m) => {
          const c = { ...m };
          delete c[e.id];
          return c;
        }), 20000);
      },
    });
  };

  const remove = (e: Employee) => {
    if (!confirm(`Διαγραφή του υπαλλήλου «${e.name}»; Αν έχει ιστορικό πωλήσεων, θα αποκρυφτεί και θα ακυρωθεί το PIN του.`)) return;
    run(() => deleteEmployeeAction(e.id), { success: "Ο υπάλληλος διαγράφηκε" });
  };

  const submit = (fd: FormData) => {
    const v = formValues(fd);
    const id = modal?.mode === "edit" ? modal.emp.id : undefined;
    const isSelf = id === currentUserId;
    run(() => saveEmployeeAction({ id, name: v.str("name"), role: v.str("role"), pin: v.str("pin"), active: isSelf ? true : v.bool("active"), registerId: v.intOrNull("registerId") }), {
      success: id ? "Ο υπάλληλος ενημερώθηκε" : "Ο υπάλληλος δημιουργήθηκε",
      onSuccess: () => setModal(null),
    });
  };

  const editing = modal?.mode === "edit" ? modal.emp : null;
  const isSelf = editing?.id === currentUserId;

  return (
    <div className="space-y-4">
      {toastElement}
      <PageHeader
        title="Προσωπικό"
        subtitle="Υπάλληλοι, ρόλοι και PIN σύνδεσης."
        actions={
          <button className="btn-primary btn-sm" onClick={() => setModal({ mode: "new" })}>
            + Νέος υπάλληλος
          </button>
        }
      />
      <InfoBox>
        Η σύνδεση γίνεται μόνο με PIN, οπότε κάθε PIN πρέπει να είναι μοναδικό: αν δύο υπάλληλοι έχουν το ίδιο PIN, θα συνδέεται πάντα ο πρώτος. Κράτα τα PIN
        των διαχειριστών ξεχωριστά και άλλαξέ τα όταν κάποιος αποχωρεί.
      </InfoBox>

      <Section flush>
        {employees.length ? (
          <TableWrap>
            <thead>
              <tr>
                <th>Όνομα</th>
                <th>Ρόλος</th>
                <th>Κατάσταση</th>
                <th>PIN</th>
                <th>Από</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id} className={e.active ? "" : "opacity-60"}>
                  <td className="font-medium">
                    {e.name}
                    {e.id === currentUserId && <span className="text-xs text-ink-3"> (εσύ)</span>}
                  </td>
                  <td>
                    <Badge tone={e.role === "admin" ? "brand" : "neutral"}>{roleLabel(e.role)}</Badge>
                    {e.registerId && <span className="ml-1.5 text-xs text-ink-2">→ {registerName(e.registerId)}</span>}
                  </td>
                  <td>{e.active ? <Badge tone="ok">Ενεργός</Badge> : <Badge>Ανενεργός</Badge>}</td>
                  <td>
                    {shownPins[e.id] ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="num font-bold tracking-widest">{shownPins[e.id]}</span>
                        <button className="btn-ghost btn-sm" onClick={() => reveal(e)}>
                          Απόκρυψη
                        </button>
                      </span>
                    ) : (
                      <button className="btn-secondary btn-sm" onClick={() => reveal(e)} disabled={pending || !e.hasPin} title={e.hasPin ? "" : "Δεν υπάρχει αποθηκευμένο PIN· όρισε νέο από την επεξεργασία"}>
                        Εμφάνιση PIN
                      </button>
                    )}
                  </td>
                  <td className="num text-ink-3">{fmtDateOnly(e.createdAt)}</td>
                  <td className="text-right whitespace-nowrap">
                    <button className="btn-ghost btn-sm" onClick={() => setModal({ mode: "edit", emp: e })}>
                      Επεξεργασία
                    </button>
                    {e.id !== currentUserId && (
                      <button className="btn-ghost btn-sm text-danger" onClick={() => remove(e)} disabled={pending}>
                        Διαγραφή
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : (
          <div className="p-4">
            <EmptyState title="Δεν υπάρχουν υπάλληλοι" />
          </div>
        )}
      </Section>

      <FormModal open={modal !== null} onClose={() => setModal(null)} title={editing ? "Επεξεργασία υπαλλήλου" : "Νέος υπάλληλος"} onSubmit={submit} pending={pending}>
        <Field label="Όνομα">
          <input name="name" className="input" required defaultValue={editing?.name ?? ""} autoFocus />
        </Field>
        <Field label="Ρόλος">
          <select name="role" className="input" defaultValue={editing?.role ?? "waiter"}>
            {roles.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Κωδικός ταμείου (μόνο για Ταμία)" hint="Με αυτό το PIN ανοίγει κατευθείαν αυτό το ταμείο, χωρίς επιλογή ή αλλαγή ταμείου.">
          <select name="registerId" className="input" defaultValue={editing?.registerId ?? ""}>
            <option value="">— Κανένα (διαλέγει ταμείο) —</option>
            {registers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={editing ? "Νέο PIN" : "PIN"} hint={editing ? "4–8 ψηφία. Άφησέ το κενό για να μείνει το τρέχον." : "4–8 ψηφία, μοναδικό ανά υπάλληλο."}>
          <div className="flex gap-2">
            <input
              name="pin"
              type={showPinInput ? "text" : "password"}
              className="input num"
              inputMode="numeric"
              pattern="[0-9]{4,8}"
              autoComplete="new-password"
              required={!editing}
              placeholder={editing ? "••••" : ""}
            />
            <button type="button" className="btn-secondary btn-sm whitespace-nowrap" onClick={() => setShowPinInput((v) => !v)}>
              {showPinInput ? "Απόκρυψη" : "Εμφάνιση"}
            </button>
          </div>
        </Field>
        <Toggle name="active" defaultChecked={editing?.active ?? true} label="Ενεργός (μπορεί να συνδεθεί)" disabled={isSelf} />
        {isSelf && <p className="text-xs text-ink-3">Δεν μπορείς να απενεργοποιήσεις τον εαυτό σου.</p>}
      </FormModal>
    </div>
  );
}
