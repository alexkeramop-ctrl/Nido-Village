"use client";
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui";
import type { CustomerCard } from "@/server/services/customers";
import { saveCustomerTillAction } from "./actions";

type Hit = { id: number; name: string; phone: string | null; stamps: number; visits: number };

/** Κάρτα πελάτη στο καλάθι: σφραγίδες, γενέθλια παιδιών, τα «συνηθισμένα» του με ένα πάτημα, δώρο. */
export function CustomerChip({
  card,
  favorites,
  redeem,
  onRedeem,
  onAddFavorite,
  onEdit,
  onClear,
}: {
  card: CustomerCard;
  favorites: { id: number; name: string }[];
  redeem: boolean;
  onRedeem: (on: boolean) => void;
  onAddFavorite: (productId: number) => void;
  onEdit: () => void;
  onClear: () => void;
}) {
  const left = Math.max(0, card.stampsForReward - card.stamps);
  return (
    <div className="rounded-xl border border-brand/30 bg-brand-soft/60 px-3 py-2 space-y-1.5 text-sm" data-testid="customer-chip">
      <div className="flex items-center gap-2">
        <button type="button" className="font-semibold text-brand-2 truncate text-left" onClick={onEdit} title="Στοιχεία πελάτη">
          👤 {card.name}
        </button>
        <span className="num text-xs text-ink-2 whitespace-nowrap" title={card.rewardLabel}>
          ⭐ {card.stamps}/{card.stampsForReward}
        </span>
        <button type="button" className="ml-auto text-ink-3 px-1" onClick={onClear} aria-label="Χωρίς πελάτη">
          ✕
        </button>
      </div>
      {card.birthdays.map((b) => (
        <div key={b.name} className="text-xs font-medium text-warn">
          🎂 Γενέθλια {b.name} {b.inDays === 0 ? "ΣΗΜΕΡΑ" : `σε ${b.inDays} ${b.inDays === 1 ? "μέρα" : "μέρες"}`}: πρότεινε πάρτι στο Nido!
        </div>
      ))}
      {card.rewardReady ? (
        <label className="flex items-center gap-2 font-semibold text-ok">
          <input type="checkbox" className="size-4" checked={redeem} onChange={(e) => onRedeem(e.target.checked)} data-testid="redeem-reward" />
          🎁 Δικαιούται δώρο ({card.rewardLabel})
        </label>
      ) : (
        <div className="text-xs text-ink-3">{left === 1 ? "Του λείπει 1 σφραγίδα για δώρο" : `Του λείπουν ${left} σφραγίδες για δώρο`}</div>
      )}
      {favorites.length > 0 && (
        <div className="flex flex-wrap gap-1" aria-label="Τα συνηθισμένα του">
          <span className="text-xs text-ink-3 self-center">Συνήθως:</span>
          {favorites.map((f) => (
            <button key={f.id} type="button" className="chip bg-glass-2 border border-line text-ink" onClick={() => onAddFavorite(f.id)}>
              + {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Αναζήτηση πελάτη (κινητό ή όνομα) ή νέος πελάτης. */
export function CustomerPicker({ initial, onClose, onPick }: { initial?: CustomerCard | null; onClose: () => void; onPick: (card: CustomerCard) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [form, setForm] = useState<null | { id?: number; name: string; phone: string; email: string; address: string; consent: boolean; kidName: string; kidDay: string }>(
    initial ? { id: initial.id, name: initial.name, phone: initial.phone ?? "", email: "", address: initial.address ?? "", consent: initial.marketingConsent, kidName: "", kidDay: "" } : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (form || q.trim().length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/customers?q=${encodeURIComponent(q.trim())}`, { cache: "no-store", signal: ctl.signal });
        if (res.ok) setHits((await res.json()) as Hit[]);
      } catch {
        /* νέα αναζήτηση ή χωρίς σύνδεση */
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, form]);

  const pick = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/customers?id=${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      onPick((await res.json()) as CustomerCard);
    } catch {
      setError("Δεν φορτώθηκε ο πελάτης. Δοκίμασε ξανά.");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!form) return;
    setBusy(true);
    setError(null);
    const day = form.kidDay.trim().match(/^(\d{1,2})[/.-](\d{1,2})$/);
    const kids = form.kidName.trim() && day ? [{ name: form.kidName.trim(), birthday: `${day[2].padStart(2, "0")}-${day[1].padStart(2, "0")}` }] : undefined;
    try {
      const r = await saveCustomerTillAction({ id: form.id, name: form.name, phone: form.phone, email: form.email || null, address: form.address, marketingConsent: form.consent, kids });
      if (!r.ok) setError(r.error);
      else onPick(r.data);
    } catch {
      setError("Δεν υπάρχει σύνδεση. Δοκίμασε ξανά.");
    } finally {
      setBusy(false);
    }
  };

  const digits = q.replace(/\D/g, "");
  return (
    <Modal open onClose={onClose} title={form ? (form.id ? "Στοιχεία πελάτη" : "Νέος πελάτης") : "Πελάτης (κάρτα σφραγίδων)"}>
      {form ? (
        <div className="space-y-2.5 text-sm">
          <input className="input" placeholder="Όνομα" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus maxLength={60} data-testid="cust-name" />
          <input className="input num" placeholder="Κινητό (π.χ. 6912345678)" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={16} data-testid="cust-phone" />
          <input className="input" placeholder="Διεύθυνση (για delivery, προαιρετικό)" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} maxLength={200} />
          {!form.id && (
            <>
              <input className="input" placeholder="Email (προαιρετικό)" inputMode="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={120} />
              <div className="grid grid-cols-[1fr_7rem] gap-2">
                <input className="input" placeholder="Παιδί (μικρό όνομα, προαιρ.)" value={form.kidName} onChange={(e) => setForm({ ...form, kidName: e.target.value })} maxLength={30} />
                <input className="input num" placeholder="Γεν. ηη/μμ" value={form.kidDay} onChange={(e) => setForm({ ...form, kidDay: e.target.value })} maxLength={5} />
              </div>
            </>
          )}
          <label className="flex items-start gap-2 rounded-xl bg-surface-3 px-3 py-2">
            <input type="checkbox" className="size-4 mt-0.5" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} data-testid="cust-consent" />
            <span>
              Ο πελάτης <strong>συμφωνεί</strong> να λαμβάνει ενημερώσεις και προσφορές από το Nido Village (SMS/email). Μπορεί να το ανακαλέσει όποτε θέλει.
            </span>
          </label>
          <p className="text-xs text-ink-3">Η κάρτα σφραγίδων δουλεύει και χωρίς συναίνεση· χωρίς αυτήν όμως δεν του στέλνουμε προσφορές.</p>
          {error && <p className="text-danger font-medium">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => (form.id ? onClose() : setForm(null))} disabled={busy}>
              Πίσω
            </button>
            <button type="button" className="btn-primary" onClick={save} disabled={busy || form.name.trim().length < 2 || form.phone.replace(/\D/g, "").length < 10} data-testid="cust-save">
              {busy ? "Αποθήκευση…" : "Αποθήκευση"}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 text-sm">
          <input className="input" placeholder="Κινητό ή όνομα" value={q} onChange={(e) => setQ(e.target.value)} autoFocus data-testid="cust-search" />
          <ul className="space-y-1 max-h-72 overflow-y-auto">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" className="w-full text-left rounded-xl border border-line bg-glass-2 px-3 py-2 hover:bg-surface-3 flex gap-2" onClick={() => pick(h.id)} disabled={busy}>
                  <span className="font-semibold flex-1 truncate">{h.name}</span>
                  <span className="num text-ink-3">{h.phone}</span>
                  <span className="num text-xs text-ink-2">⭐ {h.stamps}</span>
                </button>
              </li>
            ))}
            {q.trim().length >= 2 && hits.length === 0 && <li className="text-ink-3 px-1">Δεν βρέθηκε πελάτης.</li>}
          </ul>
          {error && <p className="text-danger font-medium">{error}</p>}
          <button
            type="button"
            className="btn-secondary w-full"
            onClick={() => setForm({ name: digits.length >= 3 ? "" : q.trim(), phone: digits.length >= 3 ? digits : "", email: "", address: "", consent: false, kidName: "", kidDay: "" })}
            data-testid="cust-new"
          >
            + Νέος πελάτης
          </button>
        </div>
      )}
    </Modal>
  );
}

/** Delivery με τηλέφωνο: διεύθυνση και σημείωση· η πληρωμή γίνεται κατά την παράδοση. */
export function DeliveryModal({
  card,
  totalText,
  pending,
  onClose,
  onSend,
}: {
  card: CustomerCard;
  totalText: string;
  pending: boolean;
  onClose: () => void;
  onSend: (address: string, notes: string) => void;
}) {
  const [address, setAddress] = useState(card.address ?? "");
  const [notes, setNotes] = useState("");
  return (
    <Modal open onClose={onClose} title={`Delivery · ${card.name}`}>
      <div className="space-y-2.5 text-sm">
        <p className="text-ink-2">
          Τηλ. <span className="num font-semibold">{card.phone}</span> · Σύνολο <strong>{totalText}</strong> (πληρωμή κατά την παράδοση)
        </p>
        <input className="input" placeholder="Διεύθυνση παράδοσης" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus maxLength={200} data-testid="delivery-address" />
        <input className="input" placeholder="Σημείωση (όροφος, κουδούνι…)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
        <p className="text-xs text-ink-3">Η παραγγελία πάει τώρα στην κουζίνα/μπαρ και τυπώνεται δελτίο για τον διανομέα. Πληρώνεται από τα «Προς πληρωμή» όταν επιστρέψει.</p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={pending}>
            Άκυρο
          </button>
          <button type="button" className="btn-primary" disabled={pending || address.trim().length < 5} onClick={() => onSend(address, notes)} data-testid="delivery-send">
            {pending ? "Αποστολή…" : "Αποστολή delivery"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
