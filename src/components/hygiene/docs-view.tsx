"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui";
import { DateGR } from "@/components/admin/date-gr";
import { FormModal, Toggle, useActionRunner } from "@/components/admin/common";
import { fmtIsoDate } from "@/components/admin/format";
import { saveHygieneDocAction } from "@/app/pda/hygiene/actions";
import { DOC_KINDS, FOLDER_FILES, defaultExpiry, type DocKind, type DocStatus } from "@/lib/hygiene";
import type { HygieneDoc } from "@/server/services/hygiene";

const STATUS: Record<DocStatus, { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  expired: { label: "Έληξε", tone: "danger" },
  soon: { label: "Λήγει σύντομα", tone: "warn" },
  ok: { label: "Σε ισχύ", tone: "ok" },
  none: { label: "Χωρίς λήξη", tone: "neutral" },
};

/** Ημερομηνία που μπορεί να λείπει (π.χ. έγγραφο χωρίς λήξη). */
function OptDate({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <div className="space-y-1">
      <label className="flex items-center gap-2 label">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? new Date().toISOString().slice(0, 10) : "")} />
        {label}
      </label>
      {value && <DateGR value={value} onChange={onChange} compact />}
      {hint && <p className="text-xs text-ink-3">{hint}</p>}
    </div>
  );
}

type Draft = { id?: number; kind: DocKind; title: string; person: string; issuedOn: string; expiresOn: string; note: string; active: boolean };

/** Φάκελος υγειονομικού: τα 6 αρχεία της 47829/2017 με τα έγγραφα και τις λήξεις τους. */
export function DocsView({ docs, missing, canEdit }: { docs: HygieneDoc[]; missing: DocKind[]; canEdit: boolean }) {
  const router = useRouter();
  const { run, pending, toastElement } = useActionRunner();
  const [draft, setDraft] = useState<Draft | null>(null);
  const open = (kind: DocKind, d?: HygieneDoc) =>
    setDraft(
      d
        ? { id: d.id, kind: d.kind, title: d.title, person: d.person ?? "", issuedOn: d.issuedOn ?? "", expiresOn: d.expiresOn ?? "", note: d.note ?? "", active: d.active }
        : { kind, title: "", person: "", issuedOn: "", expiresOn: "", note: "", active: true },
    );
  const save = () => {
    if (!draft) return;
    run(() => saveHygieneDocAction({ ...draft, title: draft.title || null, person: draft.person || null, issuedOn: draft.issuedOn || null, expiresOn: draft.expiresOn || null, note: draft.note || null }), {
      success: "Αποθηκεύτηκε",
      onSuccess: () => {
        setDraft(null);
        router.refresh();
      },
    });
  };
  const groups = [...FOLDER_FILES.map((f) => ({ n: f.n, title: f.title, what: f.what })), { n: 0, title: "Άλλα (όχι του υγειονομικού)", what: "Π.χ. έλεγχος εξοπλισμού παιδότοπου." }];
  const kindsOf = (n: number) => (Object.keys(DOC_KINDS) as DocKind[]).filter((k) => DOC_KINDS[k].file === n);
  const meta = draft ? DOC_KINDS[draft.kind] : null;
  return (
    <div className="space-y-3">
      {toastElement}
      {missing.length > 0 && (
        <div className="rounded-xl bg-warn-soft text-warn px-3 py-2 text-sm">
          <strong>Λείπουν από τον φάκελο:</strong> {missing.map((k) => DOC_KINDS[k].label).join(" · ")}
        </div>
      )}
      <p className="text-sm text-ink-3">
        Εδώ καταγράφεις ποια έγγραφα έχεις και πότε λήγουν, για να σε ειδοποιεί το πρόγραμμα. Τα ίδια τα χαρτιά (πρωτότυπα ή αντίγραφα) πρέπει να είναι στον φυσικό φάκελο, στο κατάστημα.
      </p>
      {groups.map((g) => {
        const list = docs.filter((d) => DOC_KINDS[d.kind]?.file === g.n);
        return (
          <section key={g.n} className="card overflow-hidden">
            <div className="px-3 py-2 border-b border-line">
              <h2 className="font-semibold text-sm">{g.title}</h2>
              <p className="text-xs text-ink-3">{g.what}</p>
            </div>
            <ul className="divide-y divide-line">
              {list.map((d) => (
                <li key={d.id} className="px-3 py-2 flex flex-wrap items-center gap-2 text-sm" data-testid="hyg-doc">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {d.title}
                      {d.person && <span className="text-ink-2"> · {d.person}</span>}
                    </div>
                    <div className="text-xs text-ink-3">
                      {d.issuedOn && `Έκδοση ${fmtIsoDate(d.issuedOn)}`}
                      {d.issuedOn && d.expiresOn && " · "}
                      {d.expiresOn && `Λήξη ${fmtIsoDate(d.expiresOn)}`}
                      {d.note && ` · ${d.note}`}
                    </div>
                  </div>
                  <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                  {canEdit && (
                    <button type="button" className="btn-ghost btn-sm" onClick={() => open(d.kind, d)}>
                      Αλλαγή
                    </button>
                  )}
                </li>
              ))}
              {canEdit && (
                <li className="px-3 py-2 flex flex-wrap gap-1.5">
                  {kindsOf(g.n).map((k) => (
                    <button key={k} type="button" className={`chip border ${missing.includes(k) ? "border-warn text-warn bg-warn-soft" : "border-line bg-glass-2"}`} onClick={() => open(k)} data-testid={`hyg-doc-add-${k}`}>
                      + {DOC_KINDS[k].label}
                    </button>
                  ))}
                </li>
              )}
              {!canEdit && list.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">Δεν έχει καταχωρηθεί τίποτα.</li>}
            </ul>
          </section>
        );
      })}

      {draft && meta && (
        <FormModal open onClose={() => setDraft(null)} title={draft.id ? "Αλλαγή εγγράφου" : "Νέο έγγραφο"} onSubmit={save} pending={pending}>
          <label className="block space-y-1">
            <span className="label">Είδος</span>
            <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as DocKind })}>
              {(Object.keys(DOC_KINDS) as DocKind[]).map((k) => (
                <option key={k} value={k}>
                  {DOC_KINDS[k].label}
                </option>
              ))}
            </select>
            {meta.hint && <span className="text-xs text-ink-3">{meta.hint}</span>}
          </label>
          <label className="block space-y-1">
            <span className="label">Τίτλος (προαιρετικά)</span>
            <input className="input" placeholder={meta.label} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={120} />
          </label>
          <label className="block space-y-1">
            <span className="label">{meta.perPerson ? "Εργαζόμενος (υποχρεωτικό)" : "Εταιρεία / πρόσωπο (προαιρετικά)"}</span>
            <input className="input" value={draft.person} onChange={(e) => setDraft({ ...draft, person: e.target.value })} maxLength={60} data-testid="hyg-doc-person" />
          </label>
          <OptDate
            label="Ημερομηνία έκδοσης"
            value={draft.issuedOn}
            onChange={(v) => setDraft({ ...draft, issuedOn: v, expiresOn: !draft.expiresOn || draft.expiresOn === defaultExpiry(draft.kind, draft.issuedOn) ? (defaultExpiry(draft.kind, v) ?? draft.expiresOn) : draft.expiresOn })}
          />
          <OptDate label="Ημερομηνία λήξης" value={draft.expiresOn} onChange={(v) => setDraft({ ...draft, expiresOn: v })} hint={meta.years ? `Αν δεν βάλεις, υπολογίζεται ${meta.years === 1 ? "1 χρόνο" : `${meta.years} χρόνια`} από την έκδοση.` : undefined} />
          <label className="block space-y-1">
            <span className="label">Σημείωση</span>
            <input className="input" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} maxLength={400} />
          </label>
          {draft.id && <Toggle label="Ενεργό (σε ισχύ στον φάκελο)" checked={draft.active} onChange={(b) => setDraft({ ...draft, active: b })} />}
        </FormModal>
      )}
    </div>
  );
}
