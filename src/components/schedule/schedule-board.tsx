"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "@/components/ui";
import { InfoBox, Time24, useActionRunner } from "@/components/admin/common";
import { POSITIONS, SHIFT_PRESETS, fmtHours, plusDays, shiftMinutes, weekDays } from "@/lib/schedule";
import type { Shift } from "@/server/services/schedule";
import { copyWeekAction, deleteShiftAction, saveShiftAction } from "@/app/pda/schedule/actions";

type Person = { id: number; name: string; role: string };
type Editing = { id?: number; employeeId: number; day: string; startTime: string; endTime: string; position: string; note: string };

const DOW = ["Δευ", "Τρί", "Τετ", "Πέμ", "Παρ", "Σάβ", "Κυρ"];
const MONTHS = ["Ιανουαρίου", "Φεβρουαρίου", "Μαρτίου", "Απριλίου", "Μαΐου", "Ιουνίου", "Ιουλίου", "Αυγούστου", "Σεπτεμβρίου", "Οκτωβρίου", "Νοεμβρίου", "Δεκεμβρίου"];
const dm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
const dowOf = (iso: string) => DOW[(new Date(iso + "T12:00:00Z").getUTCDay() + 6) % 7];

function weekLabel(monday: string): string {
  const sunday = plusDays(monday, 6);
  const [y1, m1, d1] = monday.split("-").map(Number);
  const [y2, m2, d2] = sunday.split("-").map(Number);
  if (m1 === m2) return `${d1}–${d2} ${MONTHS[m2 - 1]} ${y2}`;
  return `${d1} ${MONTHS[m1 - 1]}${y1 !== y2 ? ` ${y1}` : ""} – ${d2} ${MONTHS[m2 - 1]} ${y2}`;
}

/** Πρόγραμμα της εβδομάδας: γραμμές = άτομα, στήλες = ημέρες, σύνολο ωρών ανά άτομο και ανά ημέρα. */
export function ScheduleBoard({
  monday,
  today,
  employees,
  shifts,
  mine,
  meId,
  canEdit,
}: {
  monday: string;
  today: string;
  employees: Person[];
  shifts: Shift[];
  mine: Shift[];
  meId: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const { run, pending, toast, toastElement } = useActionRunner();
  const [editing, setEditing] = useState<Editing | null>(null);
  const days = weekDays(monday);
  const thisWeek = days.includes(today);
  const cell = (empId: number, day: string) => shifts.filter((s) => s.employeeId === empId && s.day === day);
  const personMinutes = (empId: number) => shifts.filter((s) => s.employeeId === empId).reduce((n, s) => n + s.minutes, 0);
  const dayShifts = (day: string) => shifts.filter((s) => s.day === day);
  const weekMinutes = shifts.reduce((n, s) => n + s.minutes, 0);
  const nameOf = (id: number) => employees.find((e) => e.id === id)?.name ?? "–";
  // Με ώρες πρώτα όσοι δουλεύουν την εβδομάδα, μετά οι υπόλοιποι.
  const rows = [...employees].sort((a, b) => Number(personMinutes(b.id) > 0) - Number(personMinutes(a.id) > 0) || a.name.localeCompare(b.name, "el"));

  const done = () => {
    setEditing(null);
    router.refresh();
  };
  const save = () => {
    if (!editing) return;
    run(() => saveShiftAction(editing), { success: editing.id ? "Η βάρδια άλλαξε" : "Η βάρδια μπήκε στο πρόγραμμα", onSuccess: done });
  };
  const remove = () => {
    if (!editing?.id) return;
    if (!confirm(`Διαγραφή βάρδιας ${nameOf(editing.employeeId)} ${dowOf(editing.day)} ${dm(editing.day)} ${editing.startTime}–${editing.endTime};`)) return;
    run(() => deleteShiftAction(editing.id!), { success: "Η βάρδια διαγράφηκε", onSuccess: done });
  };
  const alertCopied = (r: { copied: number; skipped: number }) =>
    toast(r.copied ? `Αντιγράφηκαν ${r.copied} βάρδιες${r.skipped ? ` · ${r.skipped} παραλείφθηκαν (υπήρχαν ήδη)` : ""}` : "Δεν υπήρχαν βάρδιες για αντιγραφή (ή υπάρχουν ήδη)");
  const copyPrev = () => {
    const prev = plusDays(monday, -7);
    if (!confirm(`Να αντιγραφούν οι βάρδιες της εβδομάδας ${weekLabel(prev)} σε αυτή; Ό,τι υπάρχει ήδη μένει όπως είναι.`)) return;
    run(() => copyWeekAction(prev, monday), {
      onSuccess: (r) => {
        router.refresh();
        alertCopied(r);
      },
    });
  };

  const newShift = (employeeId: number, day: string) => setEditing({ employeeId, day, startTime: "09:00", endTime: "17:00", position: "", note: "" });
  const edit = (s: Shift) => setEditing({ id: s.id, employeeId: s.employeeId, day: s.day, startTime: s.startTime, endTime: s.endTime, position: s.position ?? "", note: s.note ?? "" });

  return (
    <div className="space-y-3">
      {toastElement}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight">🗓️ Πρόγραμμα προσωπικού</h1>
          <p className="text-sm text-ink-2">
            {weekLabel(monday)} · <span className="num">{fmtHours(weekMinutes)}</span> συνολικά
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          <Link href={`/pda/schedule?w=${plusDays(monday, -7)}`} className="btn-secondary btn-sm" aria-label="Προηγούμενη εβδομάδα">
            ‹
          </Link>
          <Link href="/pda/schedule" className={`btn-sm btn ${thisWeek ? "nav-active" : "btn-secondary"}`}>
            Αυτή η εβδομάδα
          </Link>
          <Link href={`/pda/schedule?w=${plusDays(monday, 7)}`} className="btn-secondary btn-sm" aria-label="Επόμενη εβδομάδα">
            ›
          </Link>
          {canEdit && (
            <button type="button" className="btn-secondary btn-sm" onClick={copyPrev} disabled={pending} data-testid="copy-week">
              ⧉ Όπως την προηγούμενη
            </button>
          )}
          <button type="button" className="btn-secondary btn-sm" onClick={() => window.print()}>
            🖨 Εκτύπωση
          </button>
        </div>
      </div>

      {mine.length > 0 && (
        <section className="card p-3 print:hidden" aria-label="Οι βάρδιές μου" data-testid="my-shifts">
          <h2 className="text-sm font-semibold mb-1.5">Οι βάρδιές μου (επόμενες 2 εβδομάδες)</h2>
          <ul className="flex flex-wrap gap-1.5">
            {mine.map((s) => (
              <li key={s.id} className={`rounded-lg border px-2.5 py-1 text-sm ${s.day === today ? "border-brand/60 bg-brand-soft" : "border-edge bg-glass"}`}>
                <b>
                  {s.day === today ? "Σήμερα" : dowOf(s.day)} {dm(s.day)}
                </b>{" "}
                <span className="num">
                  {s.startTime}–{s.endTime}
                </span>
                {s.position && <span className="text-ink-2"> · {s.position}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="card overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[860px] table-fixed text-sm border-collapse" data-testid="schedule-grid">
          <thead>
            <tr className="border-b border-line">
              <th className="text-left px-3 py-2 font-semibold text-ink-2 w-40 sticky left-0 z-10 bg-[#111413] print:static print:bg-transparent">Άτομο</th>
              {days.map((d) => (
                <th key={d} className={`px-1.5 py-2 text-center font-semibold ${d === today ? "text-brand" : "text-ink-2"}`}>
                  <div>{dowOf(d)}</div>
                  <div className="text-xs font-normal num">{dm(d)}</div>
                </th>
              ))}
              <th className="px-2 py-2 text-right font-semibold text-ink-2 w-16">Ώρες</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className={`border-b border-line align-top ${e.id === meId ? "bg-brand-soft/40" : ""}`} data-testid={`row-${e.id}`}>
                <td className="px-3 py-2 sticky left-0 z-10 bg-[#111413] print:static print:bg-transparent">
                  <div className="font-semibold leading-tight">{e.name}</div>
                  <div className="text-xs text-ink-3">{e.role}</div>
                </td>
                {days.map((d) => (
                  <td key={d} className={`px-1 py-1.5 ${d === today ? "bg-glass" : ""}`}>
                    <div className="flex flex-col gap-1 min-h-9">
                      {cell(e.id, d).map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => edit(s)}
                          className="rounded-lg border border-brand/40 bg-brand-soft px-1.5 py-1 text-left leading-tight disabled:opacity-100 enabled:hover:border-brand"
                          title={s.note ?? undefined}
                        >
                          <span className="block font-semibold num text-[13px]">
                            {s.startTime}–{s.endTime}
                          </span>
                          {s.position && <span className="block text-[11px] text-ink-2 truncate">{s.position}</span>}
                        </button>
                      ))}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => newShift(e.id, d)}
                          className="rounded-lg border border-dashed border-edge text-ink-3 hover:text-ink hover:border-brand/50 text-xs py-1 print:hidden"
                          aria-label={`Νέα βάρδια: ${e.name}, ${dowOf(d)} ${dm(d)}`}
                        >
                          +
                        </button>
                      )}
                    </div>
                  </td>
                ))}
                <td className="px-2 py-2 text-right font-semibold num whitespace-nowrap">{personMinutes(e.id) ? fmtHours(personMinutes(e.id)) : <span className="text-ink-3">–</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="text-xs text-ink-2">
              <td className="px-3 py-2 font-semibold sticky left-0 z-10 bg-[#111413] print:static print:bg-transparent">Ανά ημέρα</td>
              {days.map((d) => {
                const ds = dayShifts(d);
                const people = new Set(ds.map((s) => s.employeeId)).size;
                return (
                  <td key={d} className="px-1.5 py-2 text-center num">
                    {people ? (
                      <>
                        <div className="font-semibold text-ink">{people === 1 ? "1 άτομο" : `${people} άτομα`}</div>
                        <div>{fmtHours(ds.reduce((n, s) => n + s.minutes, 0))}</div>
                      </>
                    ) : (
                      "–"
                    )}
                  </td>
                );
              })}
              <td className="px-2 py-2 text-right font-semibold num text-ink">{fmtHours(weekMinutes)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {employees.length === 0 && <p className="text-sm text-ink-2">Δεν υπάρχει ενεργό προσωπικό. Πρόσθεσε άτομα στη Διαχείριση → Προσωπικό.</p>}

      {canEdit && (
        <div className="print:hidden">
          <InfoBox>
            Αυτό είναι το εσωτερικό πρόγραμμα του καταστήματος. Το επίσημο ωράριο (και κάθε αλλαγή του) δηλώνεται στο ΕΡΓΑΝΗ ΙΙ πριν από την έναρξη της
            βάρδιας, λόγω ψηφιακής κάρτας εργασίας.
          </InfoBox>
        </div>
      )}

      {editing && (
        <Modal open onClose={() => setEditing(null)} title={editing.id ? "Αλλαγή βάρδιας" : "Νέα βάρδια"}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="label">Άτομο</span>
                <select className="input" value={editing.employeeId} onChange={(e) => setEditing({ ...editing, employeeId: Number(e.target.value) })} data-testid="shift-employee">
                  {employees.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Ημέρα</span>
                <select className="input" value={editing.day} onChange={(e) => setEditing({ ...editing, day: e.target.value })} data-testid="shift-day">
                  {days.map((d) => (
                    <option key={d} value={d}>
                      {dowOf(d)} {dm(d)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div>
              <span className="label">Γρήγορα</span>
              <div className="flex flex-wrap gap-1.5">
                {SHIFT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className={`btn-sm btn ${editing.startTime === p.start && editing.endTime === p.end ? "nav-active" : "btn-secondary"}`}
                    onClick={() => setEditing({ ...editing, startTime: p.start, endTime: p.end })}
                  >
                    {p.label} <span className="num text-xs opacity-80">{p.start}–{p.end}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="label">Από</span>
                <Time24 name="start" value={editing.startTime} step={15} onChange={(v) => setEditing({ ...editing, startTime: v })} />
              </div>
              <div>
                <span className="label">Έως</span>
                <Time24 name="end" value={editing.endTime} step={15} onChange={(v) => setEditing({ ...editing, endTime: v })} />
              </div>
            </div>
            <p className="text-sm text-ink-2" data-testid="shift-duration">
              Διάρκεια: <b className="text-ink num">{fmtHours(shiftMinutes(editing.startTime, editing.endTime))}</b>
              {editing.endTime <= editing.startTime && " (τελειώνει την επόμενη ημέρα)"}
            </p>
            <label className="block">
              <span className="label">Θέση</span>
              <input
                className="input"
                list="shift-positions"
                value={editing.position}
                onChange={(e) => setEditing({ ...editing, position: e.target.value })}
                placeholder="π.χ. Μπαρ 1, Κουζίνα, Ταμείο 2"
                maxLength={40}
                data-testid="shift-position"
              />
              <datalist id="shift-positions">
                {POSITIONS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </label>
            <label className="block">
              <span className="label">Σημείωση</span>
              <input className="input" value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} placeholder="προαιρετικό" maxLength={200} />
            </label>
            <div className="flex gap-2 pt-1">
              {editing.id && (
                <button type="button" className="btn-danger btn-sm" onClick={remove} disabled={pending}>
                  Διαγραφή
                </button>
              )}
              <button type="button" className="btn-primary flex-1" onClick={save} disabled={pending} data-testid="shift-save">
                {pending ? "…" : "Αποθήκευση"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
