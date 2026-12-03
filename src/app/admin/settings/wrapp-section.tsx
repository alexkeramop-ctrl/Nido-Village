"use client";
import { useState } from "react";
import { Badge } from "@/components/ui";
import { InfoBox, Section, TableWrap, useActionRunner } from "@/components/admin/common";
import type { WrappCheck } from "@/server/fiscal/wrapp";
import { checkWrappAction } from "./actions";

const TYPE_LABEL: Record<string, string> = {
  "11.1": "Απόδειξη λιανικής",
  "11.2": "Απόδειξη παροχής υπηρεσιών",
  "11.4": "Πιστωτικό λιανικής",
  "8.6": "Δελτίο παραγγελίας εστίασης",
  "1.1": "Τιμολόγιο πώλησης",
  "2.1": "Τιμολόγιο παροχής υπηρεσιών",
  "5.2": "Πιστωτικό τιμολόγιο",
};

/** Ηλεκτρονική τιμολόγηση μέσω Wrapp: τι είναι ρυθμισμένο και έλεγχος σύνδεσης (δεν εκδίδει τίποτα). */
export function WrappSection({ status }: { status: { configured: boolean; hasKey: boolean; hasUser: boolean; env: "staging" | "production" } }) {
  const { run, pending, toastElement } = useActionRunner();
  const [result, setResult] = useState<WrappCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = () => {
    setError(null);
    run(() => checkWrappAction(), { onSuccess: (r) => setResult(r), onError: (e) => (setResult(null), setError(e)) });
  };
  return (
    <Section title="Αποδείξεις myDATA (Wrapp)">
      {toastElement}
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={status.configured ? "ok" : "neutral"}>{status.configured ? "Ρυθμισμένο" : "Δεν έχει ρυθμιστεί"}</Badge>
          <Badge tone={status.env === "production" ? "danger" : "warn"}>{status.env === "production" ? "ΠΡΑΓΜΑΤΙΚΕΣ αποδείξεις" : "Δοκιμαστικό (staging)"}</Badge>
          <span className="text-ink-3">
            Κλειδί: {status.hasKey ? "✓" : "λείπει"} · Χρήστης: {status.hasUser ? "✓" : "λείπει"}
          </span>
        </div>
        <p className="text-ink-2">
          Η έκδοση αποδείξεων από το ταμείο <strong>δεν είναι ακόμη ενεργή</strong>. Εδώ ελέγχεται μόνο ότι η σύνδεση με τη Wrapp δουλεύει και τι έχει ρυθμιστεί στον λογαριασμό.
        </p>
        <button type="button" className="btn-primary btn-sm" onClick={check} disabled={pending || !status.configured} data-testid="wrapp-check">
          {pending ? "Έλεγχος…" : "Έλεγχος σύνδεσης Wrapp"}
        </button>
        {!status.configured && (
          <InfoBox>
            Cloudflare → Workers &amp; Pages → nido-pda-app → Settings → Variables and Secrets: <code>WRAPP_API_KEY</code> (Secret), <code>WRAPP_EMAIL</code> (Secret) και{" "}
            <code>WRAPP_ENV</code> = <code>staging</code>.
          </InfoBox>
        )}
        {error && <p className="rounded-xl bg-danger-soft text-danger px-3 py-2 font-medium" role="alert">{error}</p>}
        {result && (
          <div className="space-y-3" data-testid="wrapp-result">
            <p className="rounded-xl bg-ok-soft text-ok px-3 py-2 font-medium">
              ✓ Η σύνδεση πέτυχε ({result.env === "production" ? "πραγματικό" : "δοκιμαστικό"} περιβάλλον)
              {result.tenant.planName ? ` · πακέτο ${result.tenant.planName}` : ""}
              {result.tenant.readyToIssue ? " · έτοιμο για έκδοση" : ""}
            </p>
            {result.missing.length > 0 && (
              <ul className="rounded-xl bg-warn-soft text-warn px-3 py-2 list-disc pl-6 space-y-0.5">
                {result.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            )}
            <div>
              <div className="font-semibold mb-1">Βιβλία παραστατικών</div>
              {result.billingBooks.length ? (
                <TableWrap>
                  <thead>
                    <tr>
                      <th>Σειρά</th>
                      <th>Όνομα</th>
                      <th>Τύπος</th>
                      <th className="text-right">Επόμενος αρ.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.billingBooks.map((b) => (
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
              ) : (
                <p className="text-ink-3">Κανένα βιβλίο ακόμη.</p>
              )}
            </div>
            <p className="text-ink-2">
              Υποκαταστήματα: {result.branches.length ? result.branches.map((b) => b.name).join(", ") : "κανένα"} · POS καρτών:{" "}
              {result.posDevices.length ? result.posDevices.map((p) => p.name).join(", ") : "κανένα"}
            </p>
          </div>
        )}
      </div>
    </Section>
  );
}
