"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Modal, useToast } from "@/components/ui";
import { DateGR } from "@/components/admin/date-gr";
import { fmtDayShort, fmtIsoDate } from "@/components/admin/format";
import { voidHygieneAction } from "@/app/pda/hygiene/actions";
import { LOG_KINDS, limitsText, type LogKind } from "@/lib/hygiene";
import type { LogRow } from "@/server/services/hygiene";

const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const hhmm = (iso: string) => new Intl.DateTimeFormat("el-GR", { timeZone: "Europe/Athens", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const deg = (n: number) => `${n.toLocaleString("el-GR", { maximumFractionDigits: 1 })}°C`;

/** Αρχείο καταγραφών για τον ελεγκτή: φίλτρο ημερομηνιών/είδους, εκτύπωση, ακύρωση λάθους με αιτιολογία. */
export function ArchiveView({ rows, from, to, kind, base, canVoid, truncated }: { rows: LogRow[]; from: string; to: string; kind: LogKind | null; base: string; canVoid: boolean; truncated: boolean }) {
  const router = useRouter();
  const { toast, element } = useToast();
  const [f, setF] = useState({ from, to, kind: kind ?? "" });
  const [voiding, setVoiding] = useState<LogRow | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const days = [...new Set(rows.map((r) => dayOf(r.at)))];
  const problems = rows.filter((r) => !r.ok && !r.voided).length;
  const apply = () => {
    const q = new URLSearchParams({ t: "log", from: f.from <= f.to ? f.from : f.to, to: f.from <= f.to ? f.to : f.from });
    if (f.kind) q.set("k", f.kind);
    router.push(`${base}?${q}`);
  };
  const doVoid = () =>
    start(async () => {
      if (!voiding) return;
      const r = await voidHygieneAction(voiding.id, reason);
      if (!r.ok) return toast(r.error, "danger");
      toast("Η καταγραφή ακυρώθηκε");
      setVoiding(null);
      setReason("");
      router.refresh();
    });
  return (
    <div className="space-y-3">
      {element}
      <div className="card p-3 flex flex-wrap items-end gap-3 print:hidden">
        <div className="space-y-1">
          <div className="label">Από</div>
          <DateGR value={f.from} onChange={(v) => setF({ ...f, from: v })} compact />
        </div>
        <div className="space-y-1">
          <div className="label">Έως</div>
          <DateGR value={f.to} onChange={(v) => setF({ ...f, to: v })} compact />
        </div>
        <label className="space-y-1">
          <span className="label">Είδος</span>
          <select className="input py-1.5" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} data-testid="hyg-kind">
            <option value="">Όλα</option>
            {(Object.keys(LOG_KINDS) as LogKind[]).map((k) => (
              <option key={k} value={k}>
                {LOG_KINDS[k].label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-secondary btn-sm" onClick={apply}>
          Εμφάνιση
        </button>
        <button type="button" className="btn-primary btn-sm ml-auto" onClick={() => window.print()} data-testid="hyg-print">
          🖨️ Εκτύπωση
        </button>
      </div>

      <div className="hidden print:block">
        <h1 className="text-lg font-bold">Nido Village · Αρχείο υγιεινής{kind ? `: ${LOG_KINDS[kind].label}` : ""}</h1>
        <p className="text-sm">
          {fmtIsoDate(from)} έως {fmtIsoDate(to)} · {rows.length} καταγραφές
        </p>
      </div>

      <p className="text-sm text-ink-3 print:hidden">
        {rows.length} καταγραφές{problems ? ` · ${problems} με διορθωτική ενέργεια` : ""}. Οι καταγραφές δεν σβήνονται· ένα λάθος ακυρώνεται με αιτιολογία και μένει ορατό.
        {truncated && <strong className="text-warn"> Εμφανίζονται μόνο οι πρώτες 3.000: διάλεξε μικρότερο διάστημα.</strong>}
      </p>

      {rows.length === 0 ? (
        <div className="card p-4 text-sm text-ink-3">Δεν υπάρχουν καταγραφές σε αυτό το διάστημα.</div>
      ) : (
        days.map((d) => (
          <section key={d} className="card overflow-hidden break-inside-avoid-page">
            <h2 className="px-3 py-2 border-b border-line font-semibold text-sm bg-surface-3/60">{fmtDayShort(d)}/{d.slice(0, 4)}</h2>
            <div className="overflow-x-auto">
              <table className="table-grid text-sm">
                <thead>
                  <tr>
                    <th>Ώρα</th>
                    <th>Είδος</th>
                    <th>Τι</th>
                    <th>Τιμή</th>
                    <th>Όριο</th>
                    <th>Διορθωτική ενέργεια / σημείωση</th>
                    <th>Ποιος</th>
                    {canVoid && <th className="print:hidden" />}
                  </tr>
                </thead>
                <tbody>
                  {rows
                    .filter((r) => dayOf(r.at) === d)
                    .map((r) => (
                      <tr key={r.id} className={r.voided ? "opacity-60" : !r.ok ? "bg-danger-soft/50" : ""} data-testid="hyg-log-row">
                        <td className="num whitespace-nowrap">{hhmm(r.at)}</td>
                        <td className="whitespace-nowrap">
                          {LOG_KINDS[r.kind].icon} {LOG_KINDS[r.kind].label}
                        </td>
                        <td className={r.voided ? "line-through" : ""}>{r.subject}</td>
                        <td className={`num whitespace-nowrap ${r.voided ? "line-through" : ""} ${r.ok ? "" : "text-danger font-semibold"}`}>
                          {r.valueC != null ? deg(r.valueC) : r.kind === "task" ? "✓" : r.ok ? "Εντάξει" : "Πρόβλημα"}
                        </td>
                        <td className="whitespace-nowrap text-ink-3">{r.limits ? limitsText(r.limits.minC, r.limits.maxC) : ""}</td>
                        <td>
                          {r.note}
                          {r.voided && (
                            <span className="block text-xs text-danger">
                              Ακυρώθηκε: {r.voided.reason}
                              {r.voided.by ? ` (${r.voided.by})` : ""}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap">{r.by}</td>
                        {canVoid && (
                          <td className="print:hidden">
                            {!r.voided && (
                              <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => setVoiding(r)} title="Ακύρωση λάθους">
                                Ακύρωση
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
      <p className="hidden print:block text-xs pt-4">Υπογραφή υπευθύνου: ______________________</p>

      {voiding && (
        <Modal open onClose={() => setVoiding(null)} title="Ακύρωση καταγραφής">
          <div className="space-y-3 text-sm">
            <p>
              {LOG_KINDS[voiding.kind].label}: <strong>{voiding.subject}</strong>
              {voiding.valueC != null ? ` · ${deg(voiding.valueC)}` : ""} ({hhmm(voiding.at)})
            </p>
            <p className="text-ink-3">Η καταγραφή δεν σβήνεται: μένει στο αρχείο διαγραμμένη, με την αιτιολογία σου.</p>
            <input className="input" placeholder="Αιτιολογία (π.χ. λάθος ψυγείο, γράφτηκε 40 αντί 4)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setVoiding(null)} disabled={pending}>
                Πίσω
              </button>
              <button type="button" className="btn-danger" onClick={doVoid} disabled={pending || reason.trim().length < 3}>
                {pending ? "…" : "Ακύρωση καταγραφής"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
