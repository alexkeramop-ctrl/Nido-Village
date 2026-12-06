"use client";
import { useState } from "react";
import { Badge } from "@/components/ui";
import { InfoBox, Section, TableWrap, Toggle, useActionRunner } from "@/components/admin/common";
import { fmtDateTime } from "@/components/admin/format";
import { formatEuro } from "@/server/money";
import type { WrappCheck, WrappInvoice } from "@/server/fiscal/wrapp";
import type { ReceiptDto, WrappSettings } from "@/server/services/fiscal";
import { checkWrappAction, retryReceiptsAction, saveWrappSettingsAction, testWrappReceiptAction } from "./actions";

const TYPE_LABEL: Record<string, string> = {
  "11.1": "Απόδειξη λιανικής",
  "11.2": "Απόδειξη παροχής υπηρεσιών",
  "11.4": "Πιστωτικό λιανικής",
  "8.6": "Δελτίο παραγγελίας εστίασης",
  "1.1": "Τιμολόγιο πώλησης",
  "2.1": "Τιμολόγιο παροχής υπηρεσιών",
  "5.2": "Πιστωτικό τιμολόγιο",
};

const CATEGORY_LABEL: Record<WrappSettings["classificationCategory"], string> = {
  category1_1: "1.1 Πώληση εμπορευμάτων",
  category1_2: "1.2 Πώληση προϊόντων (παρασκευή)",
  category1_3: "1.3 Παροχή υπηρεσιών",
};

const STATUS: Record<string, { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  issued: { label: "Εκδόθηκε", tone: "ok" },
  pending_provider: { label: "Σε αναμονή", tone: "warn" },
  failed: { label: "Δεν εκδόθηκε", tone: "danger" },
  not_required: { label: "Δεν χρειάζεται", tone: "neutral" },
};

type Status = { configured: boolean; hasKey: boolean; hasUser: boolean; env: "staging" | "production" };

/** Αποδείξεις myDATA μέσω Wrapp: έλεγχος σύνδεσης, βιβλία, ενεργοποίηση έκδοσης από το ταμείο, δοκιμή και τελευταίες αποδείξεις. */
export function WrappSection({ status, settings, receipts }: { status: Status; settings: WrappSettings; receipts: ReceiptDto[] }) {
  const { run, pending, toastElement } = useActionRunner();
  const [check, setCheck] = useState<WrappCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<WrappSettings>(settings);
  const [test, setTest] = useState<WrappInvoice | null>(null);

  const runCheck = () => {
    setError(null);
    run(() => checkWrappAction(), {
      onSuccess: (r) => {
        setCheck(r);
        // Προτάσεις: το πρώτο βιβλίο κάθε τύπου και το μοναδικό υποκατάστημα, όπου δεν έχει διαλεχτεί ήδη κάτι έγκυρο.
        const has = (id: string | null, code: string) => !!id && r.billingBooks.some((b) => b.id === id && b.invoiceTypeCode === code);
        setForm((f) => ({
          ...f,
          receiptBookId: has(f.receiptBookId, "11.1") ? f.receiptBookId : (r.billingBooks.find((b) => b.invoiceTypeCode === "11.1")?.id ?? null),
          creditBookId: has(f.creditBookId, "11.4") ? f.creditBookId : (r.billingBooks.find((b) => b.invoiceTypeCode === "11.4")?.id ?? null),
          // Τιμολόγια: μένει το επιλεγμένο αν υπάρχει ακόμη· δεν προτείνεται αυτόματα (1.1 ή 2.1 το αποφασίζει ο λογιστής).
          ...(f.invoiceBookId && !r.billingBooks.some((b) => b.id === f.invoiceBookId && (b.invoiceTypeCode === "1.1" || b.invoiceTypeCode === "2.1")) ? { invoiceBookId: null, invoiceType: null } : {}),
          branchId: f.branchId && r.branches.some((b) => b.id === f.branchId) ? f.branchId : r.branches.length === 1 ? r.branches[0].id : null,
        }));
      },
      onError: (e) => {
        setCheck(null);
        setError(e);
      },
    });
  };
  const save = () => run(() => saveWrappSettingsAction(form), { success: form.enabled ? "Η έκδοση αποδείξεων ενεργοποιήθηκε" : "Οι ρυθμίσεις αποθηκεύτηκαν", onSuccess: setForm });
  const books = (code: string) => check?.billingBooks.filter((b) => b.invoiceTypeCode === code) ?? [];
  const failed = receipts.filter((r) => r.status === "failed" || r.status === "pending_provider").length;

  return (
    <Section title="Αποδείξεις myDATA (Wrapp)">
      {toastElement}
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={status.configured ? "ok" : "neutral"}>{status.configured ? "Συνδεδεμένο" : "Δεν έχει ρυθμιστεί"}</Badge>
          <Badge tone={status.env === "production" ? "danger" : "warn"}>{status.env === "production" ? "ΠΡΑΓΜΑΤΙΚΕΣ αποδείξεις" : "Δοκιμαστικό (staging)"}</Badge>
          <Badge tone={settings.enabled ? "ok" : "neutral"}>{settings.enabled ? "Έκδοση από το ταμείο: ΝΑΙ" : "Έκδοση από το ταμείο: όχι"}</Badge>
        </div>
        {!status.configured && (
          <InfoBox>
            Cloudflare → Workers &amp; Pages → nido-pda-app → Settings → Variables and Secrets: <code>WRAPP_API_KEY</code> (Secret), <code>WRAPP_EMAIL</code> (Secret) και{" "}
            <code>WRAPP_ENV</code> = <code>staging</code>.
          </InfoBox>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={runCheck} disabled={pending || !status.configured} data-testid="wrapp-check">
            {pending ? "Περιμένετε…" : "1. Έλεγχος σύνδεσης"}
          </button>
          {status.env === "staging" && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={pending || !status.configured || !settings.receiptBookId}
              title={settings.receiptBookId ? "Εκδίδει 1,00 € στο δοκιμαστικό περιβάλλον (μέσα: εισφορά ενός πλαστικού ποτηριού 0,05 €)" : "Αποθήκευσε πρώτα βιβλίο 11.1"}
              onClick={() => run(() => testWrappReceiptAction(), { success: "Η δοκιμαστική απόδειξη εκδόθηκε", onSuccess: setTest })}
              data-testid="wrapp-test"
            >
              Δοκιμαστική απόδειξη 1,00 €
            </button>
          )}
        </div>

        {error && (
          <p className="rounded-xl bg-danger-soft text-danger px-3 py-2 font-medium" role="alert">
            {error}
          </p>
        )}
        {test && (
          <p className="rounded-xl bg-ok-soft text-ok px-3 py-2 font-medium" data-testid="wrapp-test-result">
            ✓ Δοκιμή: {test.series} {test.num ?? ""} · ΜΑΡΚ {test.mark ?? (test.pending ? "σε αναμονή" : "—")}
            {test.url && (
              <>
                {" · "}
                <a href={test.url} target="_blank" rel="noreferrer" className="underline">
                  προβολή στη Wrapp
                </a>
              </>
            )}
          </p>
        )}

        {check && (
          <div className="space-y-3" data-testid="wrapp-result">
            <p className="rounded-xl bg-ok-soft text-ok px-3 py-2 font-medium">
              ✓ Η σύνδεση πέτυχε ({check.env === "production" ? "πραγματικό" : "δοκιμαστικό"} περιβάλλον)
              {check.tenant.planName ? ` · πακέτο ${check.tenant.planName}` : ""}
              {check.tenant.readyToIssue ? " · έτοιμο για έκδοση" : ""}
            </p>
            {check.missing.length > 0 && (
              <ul className="rounded-xl bg-warn-soft text-warn px-3 py-2 list-disc pl-6 space-y-0.5">
                {check.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            )}
            {check.billingBooks.length > 0 && (
              <TableWrap>
                <thead>
                  <tr>
                    <th>Σειρά</th>
                    <th>Βιβλίο</th>
                    <th>Τύπος</th>
                    <th className="text-right">Επόμενος αρ.</th>
                  </tr>
                </thead>
                <tbody>
                  {check.billingBooks.map((b) => (
                    <tr key={b.id}>
                      <td className="font-medium">{b.series}</td>
                      <td>{b.name}</td>
                      <td>
                        {b.invoiceTypeCode} {TYPE_LABEL[b.invoiceTypeCode] ? `· ${TYPE_LABEL[b.invoiceTypeCode]}` : ""}
                      </td>
                      <td className="text-right num">{b.nextNumber ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
            <p className="text-ink-2">POS καρτών στη Wrapp: {check.posDevices.length ? check.posDevices.map((p) => p.name).join(", ") : "κανένα ακόμη"}</p>
          </div>
        )}

        <div className="rounded-xl border border-line p-3 space-y-3">
          <div className="font-semibold">2. Ρυθμίσεις έκδοσης</div>
          {!check && <p className="text-ink-3">Πάτα «Έλεγχος σύνδεσης» για να φορτωθούν τα βιβλία και τα υποκαταστήματα του λογαριασμού.</p>}
          <label className="block">
            <span className="label">Βιβλίο αποδείξεων (11.1)</span>
            <select className="input" value={form.receiptBookId ?? ""} onChange={(e) => setForm({ ...form, receiptBookId: e.target.value || null })} disabled={!check} data-testid="wrapp-book-111">
              <option value="">{form.receiptBookId && !check ? "Αποθηκευμένο (πάτα Έλεγχο για αλλαγή)" : "— Διάλεξε —"}</option>
              {books("11.1").map((b) => (
                <option key={b.id} value={b.id}>
                  {b.series} · {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Βιβλίο πιστωτικών (11.4) για επιστροφές</span>
            <select className="input" value={form.creditBookId ?? ""} onChange={(e) => setForm({ ...form, creditBookId: e.target.value || null })} disabled={!check}>
              <option value="">{form.creditBookId && !check ? "Αποθηκευμένο" : "— Κανένα ακόμη —"}</option>
              {books("11.4").map((b) => (
                <option key={b.id} value={b.id}>
                  {b.series} · {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Βιβλίο τιμολογίων σε επιχειρήσεις (1.1 Πώλησης ή 2.1 Παροχής Υπηρεσιών)</span>
            <select
              className="input"
              value={form.invoiceBookId ?? ""}
              onChange={(e) => {
                const b = check?.billingBooks.find((x) => x.id === e.target.value);
                setForm({ ...form, invoiceBookId: b?.id ?? null, invoiceType: b ? (b.invoiceTypeCode as "1.1" | "2.1") : null });
              }}
              disabled={!check}
              data-testid="wrapp-book-invoice"
            >
              <option value="">{form.invoiceBookId && !check ? `Αποθηκευμένο (${form.invoiceType})` : "— Χωρίς τιμολόγια —"}</option>
              {[...books("1.1"), ...books("2.1")].map((b) => (
                <option key={b.id} value={b.id}>
                  {b.invoiceTypeCode} · {b.series} · {b.name}
                </option>
              ))}
            </select>
            <span className="text-xs text-ink-3">
              Με βιβλίο τιμολογίων, το ταμείο δείχνει «Τιμολόγιο (με ΑΦΜ)» στην πληρωμή. Ποιο από τα δύο εκδίδει η εστίαση σε επιχειρήσεις το αποφασίζει ο λογιστής· αν λείπει, φτιάξ&apos; το στη Wrapp.
            </span>
          </label>
          {(check?.branches.length ?? 0) > 0 && (
            <label className="block">
              <span className="label">Υποκατάστημα</span>
              <select className="input" value={form.branchId ?? ""} onChange={(e) => setForm({ ...form, branchId: e.target.value || null })}>
                <option value="">— Έδρα —</option>
                {check!.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            <span className="label">Χαρακτηρισμός εσόδων (το επιβεβαιώνει ο λογιστής)</span>
            <select className="input" value={form.classificationCategory} onChange={(e) => setForm({ ...form, classificationCategory: e.target.value as WrappSettings["classificationCategory"] })}>
              {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v} · E3_561_003 (τιμολόγια: E3_561_001)
                </option>
              ))}
            </select>
          </label>
          <Toggle
            label="Έκδοση απόδειξης σε κάθε πληρωμή στο ταμείο"
            checked={form.enabled}
            onChange={(v) => setForm({ ...form, enabled: v })}
            disabled={!status.configured || (!form.receiptBookId && !form.enabled)}
          />
          {form.enabled && (
            <p className="text-xs text-ink-2">
              Με ενεργή έκδοση: ένας τρόπος πληρωμής ανά απόδειξη (χωρίς «Μοιρασμένη»). Η απόδειξη με ΜΑΡΚ και QR τυπώνεται στον εκτυπωτή αποδείξεων του ταμείου.
              {status.env === "production" ? " ΠΡΟΣΟΧΗ: πραγματικές αποδείξεις στο myDATA." : " Περιβάλλον δοκιμών: οι αποδείξεις δεν έχουν φορολογική ισχύ."}
            </p>
          )}
          <button type="button" className="btn-primary btn-sm" onClick={save} disabled={pending || !status.configured} data-testid="wrapp-save">
            Αποθήκευση
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">Τελευταίες αποδείξεις και τιμολόγια</span>
            {failed > 0 && (
              <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => run(() => retryReceiptsAction(), { onSuccess: (r) => setError(r.tried ? null : "Τίποτα για επανάληψη") })}>
                Επανάληψη ({failed})
              </button>
            )}
          </div>
          {receipts.length === 0 ? (
            <p className="text-ink-3">Καμία ακόμη.</p>
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <th>Ώρα</th>
                  <th>Ταμείο</th>
                  <th>Αρ.</th>
                  <th className="text-right">Ποσό</th>
                  <th>Κατάσταση</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((r) => (
                  <tr key={r.id}>
                    <td className="num whitespace-nowrap">{fmtDateTime(r.createdAt)}</td>
                    <td>{r.registerName ?? "—"}</td>
                    <td className="num">
                      {r.series || r.number ? `${r.series ?? ""} ${r.number ?? ""}`.trim() : "—"}
                      {r.buyer && <div className="text-xs text-ink-2 whitespace-normal">Τιμολόγιο {r.docType} · {r.buyer}</div>}
                    </td>
                    <td className="text-right num">{r.totalCents !== null ? formatEuro(r.totalCents) : "—"}</td>
                    <td>
                      <Badge tone={STATUS[r.status]?.tone ?? "neutral"}>{STATUS[r.status]?.label ?? r.status}</Badge>
                      {r.error && r.status !== "issued" && <div className="text-xs text-danger mt-0.5 max-w-80 whitespace-normal">{r.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </div>
      </div>
    </Section>
  );
}
