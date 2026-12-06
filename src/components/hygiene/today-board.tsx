"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Modal, useToast } from "@/components/ui";
import { recordHygieneAction, undoHygieneAction } from "@/app/pda/hygiene/actions";
import {
  COOK_STAGES,
  CORRECTIVE_ACTIONS,
  FREQUENCIES,
  LOG_KINDS,
  OIL_ACTIONS,
  OIL_MAX_C,
  QUICK_VALUES,
  SLOTS,
  SLOT_LABEL,
  UNIT_KINDS,
  limitsText,
  parseTemp,
  withinLimits,
  type CookStage,
  type Frequency,
  type LogKind,
} from "@/lib/hygiene";
import type { LogInput, TodayBoard as Board } from "@/server/services/hygiene";

const BY_KEY = "nido.hygiene.by";
const hhmm = (iso: string) => new Intl.DateTimeFormat("el-GR", { timeZone: "Europe/Athens", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const deg = (n: number) => `${n.toLocaleString("el-GR", { maximumFractionDigits: 1 })}°`;

/** Ποιος καταγράφει: με κοινό κωδικό ταμείου, το όνομα κάνει τις καταγραφές προσωπικές (το θυμάται η συσκευή). */
function useSignedBy(): [string, (v: string) => void] {
  const [by, setBy] = useState("");
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- ανάγνωση προτίμησης της συσκευής μετά το πρώτο render
      setBy(localStorage.getItem(BY_KEY) ?? "");
    } catch {
      /* χωρίς αποθήκευση */
    }
  }, []);
  const set = (v: string) => {
    setBy(v);
    try {
      localStorage.setItem(BY_KEY, v);
    } catch {
      /* χωρίς αποθήκευση */
    }
  };
  return [by, set];
}

/** Διορθωτική ενέργεια: έτοιμες επιλογές ή ελεύθερο κείμενο. Υποχρεωτική όταν κάτι είναι εκτός ορίων. */
function Corrective({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5 rounded-xl bg-danger-soft px-3 py-2">
      <div className="text-xs font-semibold text-danger">Εκτός ορίων: τι έκανες; (υποχρεωτικό)</div>
      <div className="flex flex-wrap gap-1">
        {CORRECTIVE_ACTIONS.map((a) => (
          <button key={a} type="button" className={`chip border ${value === a ? "bg-danger text-on-brand border-danger" : "bg-glass-2 border-line text-ink"}`} onClick={() => onChange(a)}>
            {a}
          </button>
        ))}
      </div>
      <input className="input" placeholder="ή γράψε άλλη ενέργεια" value={value} onChange={(e) => onChange(e.target.value)} maxLength={400} data-testid="hyg-corrective" />
    </div>
  );
}

function UnitCard({ unit, hour, signedBy, onSaved }: { unit: Board["units"][number]; hour: number; signedBy: string; onSaved: (msg: string, ok: boolean) => void }) {
  const meta = UNIT_KINDS[unit.kind];
  const [neg, setNeg] = useState(unit.maxC != null && unit.maxC < 0);
  const [raw, setRaw] = useState("");
  const [typing, setTyping] = useState(false);
  /** Τιμή εκτός ορίων που περιμένει διορθωτική ενέργεια (από γρήγορο κουμπί ή πληκτρολόγηση). */
  const [held, setHeld] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [undo, setUndo] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const typed = parseTemp(raw.trim() ? `${neg ? "-" : ""}${raw.trim().replace(/^[-−]/, "")}` : null);
  const value = held ?? typed;
  const out = value != null && !withinLimits(value, unit.minC, unit.maxC);
  const record = (v: number, withNote: string | null) =>
    start(async () => {
      const r = await recordHygieneAction({ kind: "temp", unitId: unit.id, valueC: v, note: withNote, signedBy });
      if (!r.ok) return onSaved(r.error, false);
      setRaw("");
      setNote("");
      setHeld(null);
      setTyping(false);
      setUndo(r.data.id);
      setTimeout(() => setUndo((u) => (u === r.data.id ? null : u)), 110_000);
      onSaved(r.data.message, r.data.ok);
    });
  /** Ένα πάτημα: εντός ορίων καταγράφεται αμέσως· εκτός ορίων ζητά τι έγινε. */
  const tap = (v: number) => {
    if (withinLimits(v, unit.minC, unit.maxC)) record(v, null);
    else {
      setHeld(v);
      setNote("");
    }
  };
  const undoLast = () =>
    start(async () => {
      if (!undo) return;
      const r = await undoHygieneAction(undo);
      setUndo(null);
      onSaved(r.ok ? "Η μέτρηση αναιρέθηκε" : r.error, r.ok);
    });
  const slot = (key: "morning" | "evening") => {
    const r = unit.slots[key];
    const missedMorning = key === "morning" && !r && hour >= SLOTS.morningDeadline;
    return (
      <div className={`rounded-lg px-2 py-1 text-xs ${r ? (r.ok ? "bg-ok-soft text-ok" : "bg-danger-soft text-danger") : missedMorning ? "bg-danger-soft text-danger" : "bg-surface-3 text-ink-3"}`} data-testid={`hyg-slot-${key}`}>
        <span className="font-semibold">{SLOT_LABEL[key]}:</span>{" "}
        {r ? (
          <span className="num" title={`${r.by}${r.note ? ` · ${r.note}` : ""}`}>
            {deg(r.valueC)} · {hhmm(r.at)}
          </span>
        ) : missedMorning ? (
          "δεν μετρήθηκε ως τις 12:00 · μέτρησε τώρα"
        ) : (
          "—"
        )}
      </div>
    );
  };
  const tone = unit.alert === "out" || unit.alert === "late" ? "border-danger bg-danger-soft/40" : unit.alert === "due" ? "border-warn/60" : "border-line";
  return (
    <div className={`card border ${tone} p-3 space-y-2`} data-testid="hyg-unit">
      <div className="flex items-start gap-2">
        <span aria-hidden className="text-xl leading-none">
          {meta.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold truncate">{unit.name}</div>
          <div className="text-xs text-ink-3">Όριο {limitsText(unit.minC, unit.maxC)}</div>
        </div>
        {undo && (
          <button type="button" className="btn-ghost btn-sm text-xs" onClick={undoLast} disabled={pending} data-testid="hyg-undo">
            ↶ Αναίρεση
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {slot("morning")}
        {slot("evening")}
      </div>
      {unit.alert === "out" && <div className="text-xs font-semibold text-danger">Η τελευταία μέτρηση ήταν εκτός ορίων: ξαναμέτρησε.</div>}
      {held == null && QUICK_VALUES[unit.kind].length > 0 && (
        <div className="space-y-1">
          <div className="text-xs text-ink-3">Πάτα ό,τι δείχνει το θερμόμετρο:</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Θερμοκρασία ${unit.name}`}>
            {QUICK_VALUES[unit.kind].map((v) => (
              <button
                key={v}
                type="button"
                disabled={pending}
                onClick={() => tap(v)}
                className={`btn-sm num min-w-12 font-bold border rounded-xl ${withinLimits(v, unit.minC, unit.maxC) ? "bg-glass-2 border-line text-ink hover:bg-ok-soft" : "bg-glass-2 border-danger/40 text-danger hover:bg-danger-soft"}`}
                data-testid="hyg-quick"
              >
                {deg(v)}
              </button>
            ))}
            <button type="button" className="btn-ghost btn-sm" onClick={() => setTyping(!typing)} disabled={pending}>
              Άλλη…
            </button>
          </div>
        </div>
      )}
      {(typing || QUICK_VALUES[unit.kind].length === 0) && held == null && (
        <div className="flex gap-1.5">
          <button type="button" className="btn-secondary btn-sm w-10 num text-base" onClick={() => setNeg(!neg)} aria-label={neg ? "Αρνητική θερμοκρασία (πάτα για θετική)" : "Θετική θερμοκρασία (πάτα για αρνητική)"} title="Πρόσημο">
            {neg ? "−" : "+"}
          </button>
          <input
            className="input num flex-1 min-w-0"
            inputMode="decimal"
            placeholder="°C"
            value={raw}
            onChange={(e) => {
              const v = e.target.value;
              if (/^\s*[-−]/.test(v)) setNeg(true);
              setRaw(v.replace(/^\s*[-−]/, ""));
            }}
            onKeyDown={(e) => e.key === "Enter" && !out && typed != null && record(typed, null)}
            aria-label={`Θερμοκρασία ${unit.name}`}
            data-testid="hyg-temp-input"
          />
          <button type="button" className="btn-primary btn-sm" disabled={pending || typed == null || (out && note.trim().length < 3)} onClick={() => typed != null && record(typed, out ? note : null)} data-testid="hyg-temp-save">
            {pending ? "…" : "Καταγραφή"}
          </button>
        </div>
      )}
      {raw.trim() && typed == null && <div className="text-xs text-danger">Γράψε αριθμό, π.χ. 4 ή 3,5</div>}
      {out && (
        <>
          <Corrective value={note} onChange={setNote} />
          {held != null && (
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost btn-sm" onClick={() => setHeld(null)} disabled={pending}>
                Πίσω
              </button>
              <button type="button" className="btn-primary btn-sm" disabled={pending || note.trim().length < 3} onClick={() => record(held, note)} data-testid="hyg-temp-save">
                {pending ? "…" : `Καταγραφή ${deg(held)}`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TaskRow({ task, signedBy, onSaved }: { task: Board["tasks"][number]; signedBy: string; onSaved: (msg: string, ok: boolean) => void }) {
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const done = () =>
    start(async () => {
      const r = await recordHygieneAction({ kind: "task", taskId: task.id, note: note || null, signedBy });
      if (!r.ok) return onSaved(r.error, false);
      setNote("");
      setOpen(false);
      onSaved(r.data.message, true);
    });
  return (
    <li className={`rounded-xl border px-3 py-2 ${task.due ? "border-line bg-glass-2" : "border-ok/30 bg-ok-soft/50"}`} data-testid="hyg-task">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className={`font-medium ${task.due ? "" : "text-ink-2"}`}>{task.name}</div>
          <div className="text-xs text-ink-3">
            {task.area}
            {task.lastAt && ` · τελευταία ${new Intl.DateTimeFormat("el-GR", { timeZone: "Europe/Athens", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(task.lastAt))}`}
          </div>
        </div>
        {task.instructions && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(!open)} aria-label="Οδηγίες" title="Οδηγίες">
            ⓘ
          </button>
        )}
        <button type="button" className={task.due ? "btn-primary btn-sm" : "btn-secondary btn-sm"} disabled={pending} onClick={done} data-testid="hyg-task-done">
          {pending ? "…" : task.due ? "✓ Έγινε" : "✓ Ξανά"}
        </button>
      </div>
      {open && (
        <div className="mt-2 space-y-1.5">
          <p className="text-sm text-ink-2">{task.instructions}</p>
          <input className="input" placeholder="Σημείωση (προαιρετικά)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} />
        </div>
      )}
    </li>
  );
}

type OtherKind = Exclude<LogKind, "temp" | "task">;

function OtherLogModal({ kind, signedBy, onClose, onSaved }: { kind: OtherKind; signedBy: string; onClose: () => void; onSaved: (msg: string, ok: boolean) => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ stage: "cook" as CookStage, product: "", value: "", supplier: "", docNo: "", accepted: true, fryer: "Φριτέζα", action: OIL_ACTIONS[0] as string, sensoryOk: true, source: "own" as "own" | "company", activity: false, note: "" });
  const v = parseTemp(f.value);
  const badTemp = f.value.trim() !== "" && v == null;
  const problem =
    kind === "incident" ||
    (kind === "cook" && v != null && !withinLimits(v, COOK_STAGES[f.stage].minC, COOK_STAGES[f.stage].maxC)) ||
    (kind === "receiving" && !f.accepted) ||
    (kind === "oil" && (!f.sensoryOk || (v != null && v > OIL_MAX_C))) ||
    (kind === "pest" && f.activity);
  const submit = () =>
    start(async () => {
      setError(null);
      let input: LogInput;
      if (kind === "cook") input = { kind, stage: f.stage, product: f.product, valueC: f.value, note: f.note, signedBy };
      else if (kind === "receiving") input = { kind, supplier: f.supplier, product: f.product, valueC: f.value || null, accepted: f.accepted, docNo: f.docNo, note: f.note, signedBy };
      else if (kind === "oil") input = { kind, fryer: f.fryer, action: f.action, valueC: f.value || null, sensoryOk: f.sensoryOk, note: f.note, signedBy };
      else if (kind === "pest") input = { kind, source: f.source, activity: f.activity, note: f.note, signedBy };
      else input = { kind: "incident", note: f.note, signedBy };
      const r = await recordHygieneAction(input);
      if (!r.ok) return setError(r.error);
      onSaved(r.data.message, r.data.ok);
      onClose();
    });
  const yesNo = (label: string, value: boolean, set: (b: boolean) => void, yes: string, no: string, testid?: string) => (
    <div className="space-y-1">
      <div className="label">{label}</div>
      <div className="grid grid-cols-2 gap-2" data-testid={testid}>
        <button type="button" className={value ? "btn-primary btn-sm" : "btn-secondary btn-sm"} onClick={() => set(true)}>
          {yes}
        </button>
        <button type="button" className={!value ? "btn-danger btn-sm" : "btn-secondary btn-sm"} onClick={() => set(false)}>
          {no}
        </button>
      </div>
    </div>
  );
  const tempInput = (label: string, hint: string) => (
    <label className="block space-y-1">
      <span className="label">{label}</span>
      <input className="input num" inputMode="text" placeholder="°C" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} data-testid="hyg-other-temp" />
      <span className={`text-xs ${badTemp ? "text-danger" : "text-ink-3"}`}>{badTemp ? "Γράψε αριθμό, π.χ. 76 ή -18" : hint}</span>
    </label>
  );
  return (
    <Modal open onClose={onClose} title={`${LOG_KINDS[kind].icon} ${LOG_KINDS[kind].label}`}>
      <div className="space-y-3 text-sm">
        {kind === "cook" && (
          <>
            <div className="flex flex-wrap gap-1">
              {(Object.keys(COOK_STAGES) as CookStage[]).map((s) => (
                <button key={s} type="button" className={`chip border ${f.stage === s ? "bg-brand text-on-brand border-brand" : "bg-glass-2 border-line"}`} onClick={() => setF({ ...f, stage: s })}>
                  {COOK_STAGES[s].label}
                </button>
              ))}
            </div>
            <input className="input" placeholder="Προϊόν (π.χ. μπιφτέκι, κοτόπουλο, σάλτσα)" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} maxLength={60} data-testid="hyg-product" />
            {tempInput("Θερμοκρασία με θερμόμετρο χειρός", COOK_STAGES[f.stage].hint)}
          </>
        )}
        {kind === "receiving" && (
          <>
            <input className="input" placeholder="Προμηθευτής" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} maxLength={60} data-testid="hyg-supplier" />
            <input className="input" placeholder="Τι παραλήφθηκε (π.χ. γαλακτοκομικά, κιμάς)" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} maxLength={80} data-testid="hyg-product" />
            <input className="input" placeholder="Αρ. δελτίου αποστολής / τιμολογίου (προαιρετικά)" value={f.docNo} onChange={(e) => setF({ ...f, docNo: e.target.value })} maxLength={40} />
            {tempInput("Θερμοκρασία κατά την παραλαβή (για ψυγείου/κατάψυξης)", "Ψυγείου ≤ 5°C, κατάψυξης ≤ −18°C")}
            <p className="text-xs text-ink-3">Ελέγχεις: λήξη, συσκευασία άθικτη, όψη/οσμή, θερμοκρασία μεταφοράς. Αν κάτι δεν είναι σωστό, το επιστρέφεις.</p>
            {yesNo("Απόφαση", f.accepted, (b) => setF({ ...f, accepted: b }), "Παραλήφθηκε", "Επιστράφηκε")}
          </>
        )}
        {kind === "oil" && (
          <>
            <input className="input" placeholder="Φριτέζα" value={f.fryer} onChange={(e) => setF({ ...f, fryer: e.target.value })} maxLength={40} />
            <div className="flex flex-wrap gap-1">
              {OIL_ACTIONS.map((a) => (
                <button key={a} type="button" className={`chip border ${f.action === a ? "bg-brand text-on-brand border-brand" : "bg-glass-2 border-line"}`} onClick={() => setF({ ...f, action: a })}>
                  {a}
                </button>
              ))}
            </div>
            {tempInput("Θερμοκρασία λαδιού (προαιρετικά)", `Όχι πάνω από ${OIL_MAX_C}°C`)}
            {yesNo("Χρώμα, οσμή, αφρός", f.sensoryOk, (b) => setF({ ...f, sensoryOk: b }), "Εντάξει", "Αλλοιωμένο")}
          </>
        )}
        {kind === "pest" && (
          <>
            {yesNo("Ποιος έλεγξε", f.source === "company", (b) => setF({ ...f, source: b ? "company" : "own" }), "Συνεργείο (επίσκεψη)", "Εμείς (αυτοέλεγχος)")}
            {yesNo("Βρέθηκαν ίχνη εντόμων/τρωκτικών;", !f.activity, (b) => setF({ ...f, activity: !b }), "Όχι", "Ναι")}
            {f.source === "company" && <p className="text-xs text-ink-3">Κράτα το δελτίο εργασίας του συνεργείου στο Αρχείο 4ο του φακέλου.</p>}
          </>
        )}
        {kind === "incident" && <p className="text-ink-2">Π.χ. παράπονο πελάτη για τρόφιμο, βλάβη ψυγείου, διακοπή ρεύματος/νερού, ασθένεια εργαζομένου. Γράψε τι έγινε και τι έκανες.</p>}
        <label className="block space-y-1">
          <span className="label">{problem ? "Τι έγινε και τι έκανες (υποχρεωτικό)" : "Σημείωση (προαιρετικά)"}</span>
          <textarea className="input min-h-20" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={400} data-testid="hyg-note" />
        </label>
        {error && <p className="text-danger font-medium">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={pending}>
            Άκυρο
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={pending || badTemp || (problem && f.note.trim().length < 3)} data-testid="hyg-other-save">
            {pending ? "Αποθήκευση…" : "Καταγραφή"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

const FREQ_ORDER: Frequency[] = ["daily", "weekly", "monthly"];

export function TodayBoard({ board, base, canManage }: { board: Board; base: string; canManage: boolean }) {
  const router = useRouter();
  const { toast, element } = useToast();
  const [signedBy, setSignedBy] = useSignedBy();
  const [other, setOther] = useState<OtherKind | null>(null);
  const onSaved = (msg: string, ok: boolean) => {
    toast(msg, ok ? "ok" : "danger");
    router.refresh();
  };
  const late = board.units.filter((u) => u.alert === "late").length;
  const missing = board.units.filter((u) => u.alert === "due").length;
  const out = board.units.filter((u) => u.alert === "out").length;
  const empty = board.units.length === 0 && board.tasks.length === 0;
  return (
    <div className="space-y-4">
      {element}
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <label htmlFor="hyg-by" className="text-sm font-medium">
          Ποιος καταγράφει:
        </label>
        <input id="hyg-by" className="input w-auto! flex-1 min-w-40" placeholder="Το όνομά σου" value={signedBy} onChange={(e) => setSignedBy(e.target.value)} maxLength={40} data-testid="hyg-by" />
        <span className="text-xs text-ink-3 basis-full">Ο κωδικός ταμείου είναι κοινός: γράψε το όνομά σου για να φαίνεται στο αρχείο ποιος μέτρησε.</span>
      </div>

      {(missing > 0 || late > 0 || out > 0 || board.docAlerts.length > 0 || board.missingDocs.length > 0) && (
        <div className="space-y-1.5" role="status">
          {out > 0 && <div className="rounded-xl bg-danger-soft text-danger px-3 py-2 text-sm font-semibold">🔴 {out === 1 ? "1 ψυγείο είναι" : `${out} ψυγεία είναι`} εκτός ορίων: ξαναμέτρησε μετά τη διορθωτική ενέργεια.</div>}
          {late > 0 && (
            <div className="rounded-xl bg-danger-soft text-danger px-3 py-2 text-sm font-semibold">
              🌡️ {late === 1 ? "1 ψυγείο δεν μετρήθηκε" : `${late} ψυγεία δεν μετρήθηκαν`} το πρωί ως τις 12:00. Μέτρησε τώρα: γράφεται με τη σημερινή ώρα (η καθυστέρηση φαίνεται στο αρχείο).
            </div>
          )}
          {missing > 0 && <div className="rounded-xl bg-warn-soft text-warn px-3 py-2 text-sm font-medium">🌡️ Ώρα για μέτρηση: {missing === 1 ? "1 ψυγείο" : `${missing} ψυγεία`}.</div>}
          {(board.docAlerts.length > 0 || board.missingDocs.length > 0) && (
            <Link href={`${base}?t=docs`} className="block rounded-xl bg-warn-soft text-warn px-3 py-2 text-sm font-medium underline-offset-2 hover:underline">
              📁 Φάκελος υγειονομικού:{" "}
              {[
                board.docAlerts.filter((d) => d.status === "expired").length ? `${board.docAlerts.filter((d) => d.status === "expired").length} έγγραφα έληξαν` : null,
                board.docAlerts.filter((d) => d.status === "soon").length ? `${board.docAlerts.filter((d) => d.status === "soon").length} λήγουν σύντομα` : null,
                board.missingDocs.length ? `λείπουν ${board.missingDocs.length === 1 ? "1 έγγραφο" : `${board.missingDocs.length} έγγραφα`}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}{" "}
              →
            </Link>
          )}
        </div>
      )}

      {empty ? (
        <div className="card p-4 text-sm space-y-2">
          <p className="font-semibold">Δεν έχουν οριστεί ακόμη ψυγεία και πρόγραμμα καθαρισμού.</p>
          {canManage ? (
            <Link href={`${base}?t=setup`} className="btn-primary btn-sm inline-flex">
              Ρύθμιση (με έτοιμο πρότυπο)
            </Link>
          ) : (
            <p className="text-ink-3">Ζήτα από τον υπεύθυνο να τα ορίσει στις Ρυθμίσεις.</p>
          )}
        </div>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="font-semibold">🌡️ Θερμοκρασίες ψυγείων <span className="text-xs font-normal text-ink-3">· πρωί και απόγευμα, με ένα πάτημα</span></h2>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {board.units.map((u) => (
                <UnitCard key={u.id} unit={u} hour={board.hour} signedBy={signedBy} onSaved={onSaved} />
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold">🧽 Πρόγραμμα καθαρισμού</h2>
            {FREQ_ORDER.map((fq) => {
              const list = board.tasks.filter((t) => t.frequency === fq).sort((a, b) => Number(b.due) - Number(a.due));
              if (!list.length) return null;
              const left = list.filter((t) => t.due).length;
              return (
                <div key={fq} className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-3">
                    {FREQUENCIES[fq].label} · {left ? `μένουν ${left} ${FREQUENCIES[fq].period}` : `όλα έγιναν ${FREQUENCIES[fq].period} ✓`}
                  </div>
                  <ul className="space-y-1.5">
                    {list.map((t) => (
                      <TaskRow key={t.id} task={t} signedBy={signedBy} onSaved={onSaved} />
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        </>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">➕ Άλλες καταγραφές</h2>
        <div className="flex flex-wrap gap-2">
          {(["cook", "receiving", "oil", "pest", "incident"] as OtherKind[]).map((k) => (
            <button key={k} type="button" className="btn-secondary btn-sm" onClick={() => setOther(k)} data-testid={`hyg-add-${k}`}>
              {LOG_KINDS[k].icon} {LOG_KINDS[k].label}
            </button>
          ))}
        </div>
        {board.other.length > 0 && (
          <ul className="space-y-1">
            {board.other.map((r) => (
              <li key={r.id} className={`rounded-xl px-3 py-2 text-sm ${r.ok ? "bg-surface-3" : "bg-danger-soft"}`}>
                <span className="num text-ink-3">{hhmm(r.at)}</span> {LOG_KINDS[r.kind].icon} <strong>{r.subject}</strong>
                {r.valueC != null && <span className="num"> · {deg(r.valueC)}</span>}
                {r.note && <span className="text-ink-2"> · {r.note}</span>}
                <span className="text-ink-3"> · {r.by}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {other && <OtherLogModal kind={other} signedBy={signedBy} onClose={() => setOther(null)} onSaved={onSaved} />}
    </div>
  );
}
