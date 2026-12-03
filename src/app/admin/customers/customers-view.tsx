"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Field, Money, Stat } from "@/components/ui";
import { FormModal, InfoBox, PageHeader, Section, TableWrap, Toggle, formValues, useActionRunner } from "@/components/admin/common";
import { centsToInput, fmtDateOnly } from "@/components/admin/format";
import { parseEuroToCents } from "@/server/money";
import type { LoyaltySettings } from "@/lib/loyalty";
import { adjustStampsAction, eraseCustomerAction, saveCustomerAction, saveLoyaltyAction } from "./actions";

export type CustomerRow = {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  kids: { name: string; birthday: string }[];
  marketingConsent: boolean;
  consentAt: string | null;
  stamps: number;
  rewardsRedeemed: number;
  visits: number;
  totalCents: number;
  lastVisitAt: string | null;
};

const ddmm = (mmdd: string) => (/^\d{2}-\d{2}$/.test(mmdd) ? `${mmdd.slice(3)}/${mmdd.slice(0, 2)}` : mmdd);
const toMmdd = (v: string) => {
  const m = v.trim().match(/^(\d{1,2})[/.-](\d{1,2})$/);
  return m ? `${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
};

/** Πελάτες, κάρτα σφραγίδων και ρυθμίσεις δώρου. */
export function CustomersView({
  customers,
  q,
  loyalty,
  categories,
  isAdmin,
}: {
  customers: CustomerRow[];
  q: string;
  loyalty: LoyaltySettings;
  categories: { id: number; name: string; auto: boolean }[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [searching, startSearch] = useTransition();
  const { run, pending, toastElement } = useActionRunner();
  const [edit, setEdit] = useState<CustomerRow | "new" | null>(null);
  const [stampsFor, setStampsFor] = useState<CustomerRow | null>(null);
  const [query, setQuery] = useState(q);
  const editing = edit && edit !== "new" ? edit : null;
  const consented = customers.filter((c) => c.marketingConsent).length;

  const submit = (fd: FormData) => {
    const v = formValues(fd);
    const kids = [0, 1, 2]
      .map((i) => ({ name: v.str(`kid${i}`), birthday: toMmdd(v.str(`kidday${i}`)) }))
      .filter((k) => k.name && k.birthday);
    run(
      () =>
        saveCustomerAction({
          id: editing?.id,
          name: v.str("name"),
          phone: v.str("phone"),
          email: v.strOrNull("email"),
          address: v.str("address"),
          notes: v.str("notes"),
          kids,
          marketingConsent: v.bool("consent"),
        }),
      { success: editing ? "Ο πελάτης ενημερώθηκε" : "Ο πελάτης δημιουργήθηκε", onSuccess: () => setEdit(null) },
    );
  };

  return (
    <div className="space-y-4">
      {toastElement}
      <PageHeader
        title="Πελάτες & κάρτα σφραγίδων"
        subtitle="Οι πελάτες που δηλώνονται στο ταμείο (και στο delivery): επισκέψεις, σφραγίδες, γενέθλια παιδιών, συναίνεση για προσφορές."
        actions={
          <>
            {isAdmin && (
              <a href="/api/customers/export" className="btn-secondary btn-sm" data-testid="customers-export">
                Εξαγωγή CSV (μόνο με συναίνεση)
              </a>
            )}
            <button className="btn-primary btn-sm" onClick={() => setEdit("new")}>
              + Πελάτης
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Πελάτες" value={customers.length} sub={q ? "στην αναζήτηση" : undefined} />
        <Stat label="Με συναίνεση για προσφορές" value={consented} tone={consented ? "ok" : undefined} />
        <Stat label="Δώρα που δόθηκαν" value={customers.reduce((n, c) => n + c.rewardsRedeemed, 0)} />
        <Stat label="Κοντά σε δώρο" value={customers.filter((c) => c.stamps >= loyalty.stampsForReward - 1).length} sub={`≥ ${loyalty.stampsForReward - 1} σφραγίδες`} />
      </div>

      <Section title="Πελάτες" flush>
        <form
          className="flex gap-2 p-3 border-b border-line"
          onSubmit={(e) => {
            e.preventDefault();
            startSearch(() => router.push(query.trim() ? `/admin/customers?q=${encodeURIComponent(query.trim())}` : "/admin/customers"));
          }}
        >
          <input className="input" placeholder="Όνομα ή κινητό" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn-secondary" disabled={searching}>
            Αναζήτηση
          </button>
        </form>
        {customers.length ? (
          <TableWrap>
            <thead>
              <tr>
                <th>Πελάτης</th>
                <th>Κινητό</th>
                <th className="text-right">Επισκέψεις</th>
                <th className="text-right">Σύνολο</th>
                <th className="text-right">Σφραγίδες</th>
                <th>Τελευταία</th>
                <th>Προσφορές</th>
                <th data-nosort></th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="font-medium">{c.name}</div>
                    {c.kids.length > 0 && <div className="text-xs text-ink-3">🎂 {c.kids.map((k) => `${k.name} ${ddmm(k.birthday)}`).join(" · ")}</div>}
                  </td>
                  <td className="num">{c.phone}</td>
                  <td className="text-right num">{c.visits}</td>
                  <td className="text-right">
                    <Money cents={c.totalCents} />
                  </td>
                  <td className="text-right num">
                    {c.stamps}/{loyalty.stampsForReward}
                  </td>
                  <td className="num text-ink-2">{c.lastVisitAt ? fmtDateOnly(c.lastVisitAt) : "—"}</td>
                  <td>{c.marketingConsent ? <Badge tone="ok">Ναι</Badge> : <Badge>Όχι</Badge>}</td>
                  <td className="text-right whitespace-nowrap">
                    <button className="btn-ghost btn-sm" onClick={() => setStampsFor(c)}>
                      Σφραγίδες
                    </button>
                    <button className="btn-ghost btn-sm" onClick={() => setEdit(c)}>
                      Επεξεργασία
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : (
          <p className="p-4 text-sm text-ink-3">{q ? "Δεν βρέθηκε πελάτης." : "Δεν υπάρχουν ακόμη πελάτες. Δηλώνονται από το ταμείο («👤 Πελάτης») ή από εδώ."}</p>
        )}
      </Section>

      {isAdmin && <LoyaltySettingsSection loyalty={loyalty} categories={categories} />}

      <InfoBox>
        GDPR: κρατάμε μόνο όνομα, κινητό και (προαιρετικά) email, διεύθυνση delivery και μικρό όνομα/ημέρα γενεθλίων παιδιού. Προσφορές στέλνουμε <strong>μόνο</strong> σε όσους έχουν
        «Ναι». Αν κάποιος ζητήσει διαγραφή, πάτα «Διαγραφή (GDPR)» στην επεξεργασία του: σβήνονται τα στοιχεία του και οι πωλήσεις μένουν ανώνυμες.
      </InfoBox>

      <FormModal open={edit !== null} onClose={() => setEdit(null)} title={editing ? `Πελάτης · ${editing.name}` : "Νέος πελάτης"} onSubmit={submit} pending={pending} wide>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Όνομα">
            <input name="name" className="input" required maxLength={60} defaultValue={editing?.name ?? ""} autoFocus />
          </Field>
          <Field label="Κινητό">
            <input name="phone" className="input num" required inputMode="tel" maxLength={16} defaultValue={editing?.phone ?? ""} />
          </Field>
          <Field label="Email (προαιρετικό)">
            <input name="email" className="input" inputMode="email" maxLength={120} defaultValue={editing?.email ?? ""} />
          </Field>
          <Field label="Διεύθυνση delivery (προαιρετικό)">
            <input name="address" className="input" maxLength={200} defaultValue={editing?.address ?? ""} />
          </Field>
        </div>
        <fieldset>
          <legend className="label">Παιδιά: μικρό όνομα και γενέθλια (ηη/μμ, χωρίς έτος)</legend>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="contents">
                <input name={`kid${i}`} className="input" placeholder={`Παιδί ${i + 1}`} maxLength={30} defaultValue={editing?.kids[i]?.name ?? ""} />
                <input name={`kidday${i}`} className="input num" placeholder="ηη/μμ" maxLength={5} defaultValue={editing?.kids[i] ? ddmm(editing.kids[i].birthday) : ""} />
              </div>
            ))}
          </div>
        </fieldset>
        <Field label="Σημειώσεις (π.χ. αλλεργία παιδιού)">
          <input name="notes" className="input" maxLength={300} defaultValue={editing?.notes ?? ""} />
        </Field>
        <Toggle name="consent" defaultChecked={editing?.marketingConsent ?? false} label="Συναίνεση για ενημερώσεις και προσφορές (SMS/email)" />
        {editing?.consentAt && <p className="text-xs text-ink-3">Συναίνεση από {fmtDateOnly(editing.consentAt)}.</p>}
        {editing && isAdmin && (
          <button
            type="button"
            className="btn-ghost btn-sm text-danger!"
            onClick={() => {
              if (!confirm(`Διαγραφή των στοιχείων του «${editing.name}»; Δεν αναιρείται.`)) return;
              run(() => eraseCustomerAction(editing.id), { success: "Τα στοιχεία διαγράφηκαν", onSuccess: () => setEdit(null) });
            }}
          >
            Διαγραφή (GDPR)
          </button>
        )}
      </FormModal>

      <FormModal
        open={stampsFor !== null}
        onClose={() => setStampsFor(null)}
        title={stampsFor ? `Σφραγίδες · ${stampsFor.name} (${stampsFor.stamps})` : ""}
        onSubmit={(fd) => {
          const v = formValues(fd);
          if (!stampsFor) return;
          run(() => adjustStampsAction(stampsFor.id, v.int("delta"), v.str("note")), { success: "Οι σφραγίδες ενημερώθηκαν", onSuccess: () => setStampsFor(null) });
        }}
        pending={pending}
      >
        <Field label="Αλλαγή (π.χ. 1 ή -1)">
          <input name="delta" type="number" className="input num" required min={-50} max={50} defaultValue={1} />
        </Field>
        <Field label="Αιτιολογία">
          <input name="note" className="input" required maxLength={120} placeholder="π.χ. ξεχάστηκε η κάρτα" />
        </Field>
      </FormModal>
    </div>
  );
}

function LoyaltySettingsSection({ loyalty, categories }: { loyalty: LoyaltySettings; categories: { id: number; name: string; auto: boolean }[] }) {
  const { run, pending, toastElement } = useActionRunner();
  const auto = !loyalty.rewardCategoryIds?.length;
  return (
    <Section title="Κάρτα σφραγίδων: κανόνες">
      {toastElement}
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const v = formValues(fd);
          run(
            () =>
              saveLoyaltyAction({
                enabled: v.bool("enabled"),
                stampsForReward: v.int("stampsForReward", 10),
                minSpendCents: parseEuroToCents(v.str("minSpend") || "0"),
                rewardMaxCents: parseEuroToCents(v.str("rewardMax") || "0"),
                rewardLabel: v.str("rewardLabel"),
                rewardCategoryIds: v.bool("auto") ? null : v.ints("cats"),
              }),
            { success: "Οι κανόνες αποθηκεύτηκαν" },
          );
        }}
      >
        <Toggle name="enabled" defaultChecked={loyalty.enabled} label="Ενεργή κάρτα σφραγίδων" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Σφραγίδες για δώρο">
            <input name="stampsForReward" type="number" min={2} max={50} className="input num" defaultValue={loyalty.stampsForReward} />
          </Field>
          <Field label="Ελάχιστη αγορά για σφραγίδα (€)">
            <input name="minSpend" className="input num" inputMode="decimal" defaultValue={centsToInput(loyalty.minSpendCents)} />
          </Field>
          <Field label="Μέγιστη αξία δώρου (€)">
            <input name="rewardMax" className="input num" inputMode="decimal" defaultValue={centsToInput(loyalty.rewardMaxCents)} />
          </Field>
        </div>
        <Field label="Τι λέμε στον πελάτη">
          <input name="rewardLabel" className="input" maxLength={140} defaultValue={loyalty.rewardLabel} />
        </Field>
        <fieldset className="space-y-1.5">
          <legend className="label">Από ποιες κατηγορίες είναι το δώρο</legend>
          <Toggle name="auto" defaultChecked={auto} label="Αυτόματα: καφέδες/ροφήματα και εισιτήρια" />
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
            {categories.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" name="cats" value={c.id} defaultChecked={auto ? c.auto : (loyalty.rewardCategoryIds ?? []).includes(c.id)} className="size-4" />
                {c.name}
              </label>
            ))}
          </div>
          <p className="text-xs text-ink-3">Μία σφραγίδα ανά ημέρα αγοράς. Δώρο = ένα τεμάχιο (το ακριβότερο επιλέξιμο στο καλάθι) έως τη μέγιστη αξία.</p>
        </fieldset>
        <button className="btn-primary btn-sm" disabled={pending}>
          Αποθήκευση κανόνων
        </button>
      </form>
    </Section>
  );
}
