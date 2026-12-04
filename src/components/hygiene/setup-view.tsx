"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui";
import { FormModal, Toggle, useActionRunner } from "@/components/admin/common";
import { loadHygieneTemplateAction, quickAddUnitAction, saveHygieneTaskAction, saveHygieneUnitAction } from "@/app/pda/hygiene/actions";
import { FREQUENCIES, TEMPLATE_TASKS, TEMPLATE_UNITS, UNIT_BASE_NAME, UNIT_KINDS, limitsText, type Frequency, type UnitKind } from "@/lib/hygiene";
import type { HygieneTask, HygieneUnit } from "@/server/services/hygiene";

type UnitDraft = { id?: number; name: string; kind: UnitKind; minC: string; maxC: string; active: boolean; sort: number };
type TaskDraft = { id?: number; name: string; area: string; frequency: Frequency; instructions: string; active: boolean; sort: number };
const str = (n: number | null) => (n == null ? "" : String(n).replace(".", ","));

/** Ρυθμίσεις υγιεινής (υπεύθυνος): ψυγεία με όρια και πρόγραμμα καθαρισμού. */
export function SetupView({ units, tasks }: { units: HygieneUnit[]; tasks: HygieneTask[] }) {
  const router = useRouter();
  const { run, pending, toastElement } = useActionRunner();
  const [unit, setUnit] = useState<UnitDraft | null>(null);
  const [task, setTask] = useState<TaskDraft | null>(null);
  const done = () => router.refresh();
  return (
    <div className="space-y-4">
      {toastElement}
      <div className="card p-3 flex flex-wrap items-center gap-3 text-sm">
        <div className="flex-1 min-w-60">
          <strong>Προεγκατεστημένα:</strong> {TEMPLATE_UNITS.map((u) => u.name).join(", ")} και πρόγραμμα καθαρισμού {TEMPLATE_TASKS.length} εργασιών (μπαίνουν μόνα τους την πρώτη φορά). Το κουμπί ξαναβάζει
          ό,τι λείπει, χωρίς διπλά. Πρόσθεσε εξοπλισμό με ένα πάτημα πιο κάτω και άλλαξε ονόματα (π.χ. «Ψυγείο 1» → «Ψυγείο μπαρ») όπου θέλεις.
        </div>
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={pending}
          onClick={() => run(() => loadHygieneTemplateAction(), { onSuccess: done, success: "Φορτώθηκε το πρότυπο" })}
          data-testid="hyg-template"
        >
          Φόρτωση προτύπου
        </button>
      </div>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line">
          <h2 className="font-semibold">🌡️ Ψυγεία, καταψύκτες, βιτρίνες</h2>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setUnit({ name: "", kind: "fridge", minC: "", maxC: "5", active: true, sort: units.length })}>
            + Με όνομα…
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 px-3 pt-2" aria-label="Προσθήκη με ένα πάτημα">
          {(["fridge", "freezer", "display", "icecream", "hot"] as UnitKind[]).map((k) => (
            <button
              key={k}
              type="button"
              className="btn-secondary btn-sm"
              disabled={pending}
              onClick={() => run(() => quickAddUnitAction(k), { success: `Προστέθηκε ${UNIT_BASE_NAME[k].toLocaleLowerCase("el")}`, onSuccess: done })}
              data-testid={`hyg-add-unit-${k}`}
            >
              {UNIT_KINDS[k].icon} + {UNIT_BASE_NAME[k]}
            </button>
          ))}
        </div>
        <ul className="divide-y divide-line">
          {units.map((u) => (
            <li key={u.id} className={`px-3 py-2 flex items-center gap-2 text-sm ${u.active ? "" : "opacity-60"}`}>
              <span aria-hidden>{UNIT_KINDS[u.kind].icon}</span>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{u.name}</div>
                <div className="text-xs text-ink-3">
                  {UNIT_KINDS[u.kind].label} · όριο {limitsText(u.minC, u.maxC)}
                </div>
              </div>
              {!u.active && <Badge>Ανενεργό</Badge>}
              <button type="button" className="btn-ghost btn-sm" onClick={() => setUnit({ id: u.id, name: u.name, kind: u.kind, minC: str(u.minC), maxC: str(u.maxC), active: u.active, sort: u.sort })}>
                Αλλαγή
              </button>
            </li>
          ))}
          {units.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">Κανένα ακόμη.</li>}
        </ul>
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line">
          <h2 className="font-semibold">🧽 Πρόγραμμα καθαρισμού</h2>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setTask({ name: "", area: "Κουζίνα", frequency: "daily", instructions: "", active: true, sort: tasks.length })}>
            + Νέα εργασία
          </button>
        </div>
        <ul className="divide-y divide-line">
          {tasks.map((t) => (
            <li key={t.id} className={`px-3 py-2 flex items-center gap-2 text-sm ${t.active ? "" : "opacity-60"}`}>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t.name}</div>
                <div className="text-xs text-ink-3">
                  {t.area} · {FREQUENCIES[t.frequency].label}
                  {t.instructions && ` · ${t.instructions}`}
                </div>
              </div>
              {!t.active && <Badge>Ανενεργή</Badge>}
              <button type="button" className="btn-ghost btn-sm" onClick={() => setTask({ id: t.id, name: t.name, area: t.area, frequency: t.frequency, instructions: t.instructions ?? "", active: t.active, sort: t.sort })}>
                Αλλαγή
              </button>
            </li>
          ))}
          {tasks.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">Καμία ακόμη.</li>}
        </ul>
      </section>

      {unit && (
        <FormModal
          open
          onClose={() => setUnit(null)}
          title={unit.id ? "Αλλαγή εξοπλισμού" : "Νέος εξοπλισμός"}
          pending={pending}
          onSubmit={() =>
            run(() => saveHygieneUnitAction({ ...unit, minC: unit.minC.trim() || null, maxC: unit.maxC.trim() || null }), {
              success: "Αποθηκεύτηκε",
              onSuccess: () => {
                setUnit(null);
                done();
              },
            })
          }
        >
          <label className="block space-y-1">
            <span className="label">Όνομα</span>
            <input className="input" value={unit.name} onChange={(e) => setUnit({ ...unit, name: e.target.value })} maxLength={60} placeholder="π.χ. Ψυγείο μπαρ 1" autoFocus />
          </label>
          <label className="block space-y-1">
            <span className="label">Είδος</span>
            <select
              className="input"
              value={unit.kind}
              onChange={(e) => {
                const k = e.target.value as UnitKind;
                setUnit({ ...unit, kind: k, minC: str(UNIT_KINDS[k].minC), maxC: str(UNIT_KINDS[k].maxC) });
              }}
            >
              {(Object.keys(UNIT_KINDS) as UnitKind[]).map((k) => (
                <option key={k} value={k}>
                  {UNIT_KINDS[k].label}
                </option>
              ))}
            </select>
            <span className="text-xs text-ink-3">{UNIT_KINDS[unit.kind].hint}</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="label">Ελάχιστη °C</span>
              <input className="input num" inputMode="text" value={unit.minC} onChange={(e) => setUnit({ ...unit, minC: e.target.value })} placeholder="—" />
            </label>
            <label className="block space-y-1">
              <span className="label">Μέγιστη °C</span>
              <input className="input num" inputMode="text" value={unit.maxC} onChange={(e) => setUnit({ ...unit, maxC: e.target.value })} placeholder="—" />
            </label>
          </div>
          {unit.id && <Toggle label="Ενεργό (εμφανίζεται για μέτρηση)" checked={unit.active} onChange={(b) => setUnit({ ...unit, active: b })} />}
        </FormModal>
      )}

      {task && (
        <FormModal
          open
          onClose={() => setTask(null)}
          title={task.id ? "Αλλαγή εργασίας" : "Νέα εργασία καθαρισμού"}
          pending={pending}
          onSubmit={() =>
            run(() => saveHygieneTaskAction(task), {
              success: "Αποθηκεύτηκε",
              onSuccess: () => {
                setTask(null);
                done();
              },
            })
          }
        >
          <label className="block space-y-1">
            <span className="label">Τι καθαρίζεται</span>
            <input className="input" value={task.name} onChange={(e) => setTask({ ...task, name: e.target.value })} maxLength={80} autoFocus />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="label">Χώρος</span>
              <input className="input" value={task.area} onChange={(e) => setTask({ ...task, area: e.target.value })} maxLength={40} list="hyg-areas" />
              <datalist id="hyg-areas">
                {["Κουζίνα", "Μπαρ", "Χώροι πελατών", "Παιδότοπος", "Αποθήκη", "Γενικά"].map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </label>
            <label className="block space-y-1">
              <span className="label">Συχνότητα</span>
              <select className="input" value={task.frequency} onChange={(e) => setTask({ ...task, frequency: e.target.value as Frequency })}>
                {(Object.keys(FREQUENCIES) as Frequency[]).map((f) => (
                  <option key={f} value={f}>
                    {FREQUENCIES[f].label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="label">Οδηγίες (πώς, με τι)</span>
            <textarea className="input min-h-20" value={task.instructions} onChange={(e) => setTask({ ...task, instructions: e.target.value })} maxLength={400} />
          </label>
          {task.id && <Toggle label="Ενεργή" checked={task.active} onChange={(b) => setTask({ ...task, active: b })} />}
        </FormModal>
      )}
    </div>
  );
}
