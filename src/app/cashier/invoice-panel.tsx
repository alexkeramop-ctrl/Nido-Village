"use client";
import { useEffect, useState, type InputHTMLAttributes } from "react";
import { Modal } from "@/components/ui";
import { INVOICE_CASH_LIMIT_CENTS, normalizeAfm, validAfm } from "@/lib/afm";
import type { AfmLookup, InvoiceParty } from "@/server/services/invoice-parties";
import { saveInvoicePartyTillAction } from "./actions";

const TYPE_LABEL: Record<string, string> = { "1.1": "Τιμολόγιο Πώλησης", "2.1": "Τιμολόγιο Παροχής Υπηρεσιών" };
type Form = { vat: string; name: string; street: string; number: string; city: string; postalCode: string; email: string };
const empty = (vat = ""): Form => ({ vat, name: "", street: "", number: "", city: "", postalCode: "", email: "" });

/**
 * Στην πληρωμή: «Τιμολόγιο» αντί για απόδειξη. Η επιλογή γίνεται ΠΡΙΝ την ολοκλήρωση, γιατί τιμολόγιο δεν
 * αντικαθιστά απόδειξη που έχει ήδη εκδοθεί.
 */
export function InvoiceChoice({
  type,
  party,
  totalCents,
  disabled,
  onChange,
}: {
  /** Ο τύπος του βιβλίου τιμολογίων (Wrapp)· null = δεν βγαίνουν τιμολόγια. */
  type: string | null;
  party: InvoiceParty | null;
  totalCents: number;
  disabled?: boolean;
  onChange: (party: InvoiceParty | null) => void;
}) {
  const [open, setOpen] = useState<null | "pick" | "edit">(null);
  if (!type) return null;
  return (
    <>
      {party ? (
        <div className="rounded-xl border border-brand/40 bg-brand-soft/60 px-3 py-2 text-sm space-y-1" data-testid="invoice-chosen">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-brand-2">🧾 {TYPE_LABEL[type] ?? "Τιμολόγιο"}</span>
            <button type="button" className="ml-auto text-ink-3 px-1" onClick={() => onChange(null)} disabled={disabled} aria-label="Απόδειξη αντί για τιμολόγιο">
              ✕
            </button>
          </div>
          <button type="button" className="block text-left w-full" onClick={() => setOpen("edit")} disabled={disabled} title="Αλλαγή στοιχείων">
            <span className="font-medium">{party.name}</span> · ΑΦΜ <span className="num">{party.vat}</span>
            <span className="block text-xs text-ink-2">
              {party.street} {party.number}, {party.postalCode} {party.city}
              {party.email ? ` · PDF στο ${party.email}` : ""}
            </span>
          </button>
          {totalCents >= INVOICE_CASH_LIMIT_CENTS && <p className="text-xs font-medium text-warn">Από 500 € και πάνω: πληρωμή με κάρτα ή IRIS, όχι μετρητά (για να αναγνωριστεί ως έξοδο της επιχείρησης).</p>}
        </div>
      ) : (
        <button type="button" className="btn-secondary btn-sm w-full" onClick={() => setOpen("pick")} disabled={disabled} data-testid="invoice-toggle">
          🧾 Τιμολόγιο (με ΑΦΜ) αντί για απόδειξη
        </button>
      )}
      {open && (
        <InvoicePartyPicker
          initial={open === "edit" ? party : null}
          onClose={() => setOpen(null)}
          onPick={(p) => {
            onChange(p);
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function InvoicePartyPicker({ initial, onClose, onPick }: { initial: InvoiceParty | null; onClose: () => void; onPick: (p: InvoiceParty) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<InvoiceParty[]>([]);
  const [form, setForm] = useState<Form | null>(
    initial ? { vat: initial.vat, name: initial.name, street: initial.street, number: initial.number, city: initial.city, postalCode: initial.postalCode, email: initial.email ?? "" } : null,
  );
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const digits = normalizeAfm(q);
  const isAfm = /^\d{9}$/.test(digits);

  useEffect(() => {
    if (form) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/invoice-parties?q=${encodeURIComponent(q.trim())}`, { cache: "no-store", signal: ctl.signal });
        if (res.ok) setHits((await res.json()) as InvoiceParty[]);
      } catch {
        /* νέα αναζήτηση ή χωρίς σύνδεση */
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, form]);

  /** ΑΦΜ → αποθηκευμένος πελάτης (επιλέγεται αμέσως) ή στοιχεία από το μητρώο (για επιβεβαίωση). */
  const lookup = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(`/api/invoice-parties?afm=${digits}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const r = (await res.json()) as AfmLookup;
      if (r.source === "saved") return onPick(r.party);
      if (r.source === "registry") {
        setForm({ ...empty(r.data.vat), name: r.data.name, street: r.data.street, number: r.data.number, city: r.data.city, postalCode: r.data.postalCode });
        setNote("Τα στοιχεία ήρθαν από το μητρώο. Έλεγξέ τα με τον πελάτη και πρόσθεσε email αν θέλει το PDF.");
      } else {
        setForm(empty(digits));
        setNote(r.reason);
      }
    } catch {
      setError("Η αναζήτηση δεν έγινε (σύνδεση). Συμπλήρωσε τα στοιχεία με το χέρι.");
      setForm(empty(digits));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const r = await saveInvoicePartyTillAction({ ...form, email: form.email || null });
      if (!r.ok) setError(r.error);
      else onPick(r.data);
    } catch {
      setError("Δεν υπάρχει σύνδεση. Δοκίμασε ξανά.");
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof Form, placeholder: string, extra: Partial<InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <input className="input" placeholder={placeholder} value={form![k]} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} data-testid={`inv-${k}`} {...extra} />
  );
  const formAfmOk = form ? validAfm(form.vat) : false;

  return (
    <Modal open onClose={onClose} title={form ? (initial ? "Στοιχεία τιμολογίου" : "Πελάτης τιμολογίου") : "Τιμολόγιο σε επιχείρηση"}>
      {form ? (
        <div className="space-y-2.5 text-sm">
          {note && <p className="rounded-xl bg-surface-3 px-3 py-2 text-ink-2">{note}</p>}
          {field("vat", "ΑΦΜ (9 ψηφία)", { inputMode: "numeric", maxLength: 14, className: `input num ${form.vat && !formAfmOk ? "border-danger!" : ""}` })}
          {form.vat && !formAfmOk && <p className="text-xs text-danger">Ο ΑΦΜ δεν είναι έγκυρος (λάθος ψηφίο ελέγχου).</p>}
          {field("name", "Επωνυμία", { maxLength: 160 })}
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            {field("street", "Οδός", { maxLength: 120 })}
            {field("number", "Αριθ.", { maxLength: 20 })}
          </div>
          <div className="grid grid-cols-[6rem_1fr] gap-2">
            {field("postalCode", "Τ.Κ.", { inputMode: "numeric", maxLength: 6, className: "input num" })}
            {field("city", "Πόλη", { maxLength: 80 })}
          </div>
          {field("email", "Email για το PDF (προαιρετικό)", { inputMode: "email", maxLength: 120 })}
          {error && <p className="text-danger font-medium">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => (initial ? onClose() : setForm(null))} disabled={busy}>
              Πίσω
            </button>
            <button type="button" className="btn-primary" onClick={save} disabled={busy || !formAfmOk || form.name.trim().length < 2} data-testid="inv-save">
              {busy ? "Αποθήκευση…" : "Χρήση στο τιμολόγιο"}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 text-sm">
          <p className="text-ink-2">Τιμολόγιο βγαίνει μόνο αν το ζητήσει ο πελάτης πριν πληρώσει: μετά την απόδειξη δεν αλλάζει.</p>
          <input className="input" placeholder="ΑΦΜ ή επωνυμία" value={q} onChange={(e) => setQ(e.target.value)} autoFocus data-testid="inv-search" />
          {isAfm && (
            <div className="flex items-center gap-2">
              <span className={`text-xs ${validAfm(digits) ? "text-ok" : "text-danger"}`}>{validAfm(digits) ? "Έγκυρος ΑΦΜ" : "Μη έγκυρος ΑΦΜ (λάθος ψηφίο ελέγχου)"}</span>
              <button type="button" className="btn-primary btn-sm ml-auto" disabled={busy || !validAfm(digits)} onClick={lookup} data-testid="inv-lookup">
                {busy ? "Αναζήτηση…" : "Στοιχεία από ΑΦΜ"}
              </button>
            </div>
          )}
          <ul className="space-y-1 max-h-64 overflow-y-auto">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" className="w-full text-left rounded-xl border border-line bg-glass-2 px-3 py-2 hover:bg-surface-3" onClick={() => onPick(h)} disabled={busy}>
                  <span className="font-semibold">{h.name}</span> <span className="num text-ink-3">· {h.vat}</span>
                  <span className="block text-xs text-ink-3">
                    {h.street} {h.number}, {h.city}
                  </span>
                </button>
              </li>
            ))}
            {q.trim().length >= 2 && hits.length === 0 && !isAfm && <li className="text-ink-3 px-1">Δεν βρέθηκε αποθηκευμένος πελάτης.</li>}
          </ul>
          {error && <p className="text-danger font-medium">{error}</p>}
          <button type="button" className="btn-secondary w-full" onClick={() => setForm(empty(isAfm ? digits : ""))} data-testid="inv-new">
            + Νέος πελάτης τιμολογίου (με το χέρι)
          </button>
        </div>
      )}
    </Modal>
  );
}
