"use client";
import { useRef } from "react";
import { InfoBox, Section, useActionRunner } from "@/components/admin/common";
import { removeIrisQrAction, uploadIrisQrAction } from "./actions";

/** Το QR IRIS της επιχείρησης (από την τράπεζα): εμφανίζεται στην οθόνη του ταμείου όταν ο πελάτης πληρώνει με IRIS. */
export function IrisSection({ assetId }: { assetId: number | null }) {
  const { run, pending, toastElement } = useActionRunner();
  const input = useRef<HTMLInputElement>(null);
  const upload = (file: File) => {
    const fd = new FormData();
    fd.set("file", file);
    run(() => uploadIrisQrAction(fd), { success: "Το QR IRIS αποθηκεύτηκε" });
  };
  return (
    <Section title="Πληρωμές IRIS">
      {toastElement}
      <div className="space-y-3 text-sm">
        <p className="text-ink-2">
          Στο ταμείο υπάρχει τρόπος πληρωμής <strong>IRIS</strong>. Ανέβασε εδώ την εικόνα του QR IRIS που σου δίνει η τράπεζα (ή το e-banking) ώστε να εμφανίζεται μεγάλη στην
          οθόνη του ταμείου και να τη σκανάρει ο πελάτης. Αν το POS της τράπεζας δείχνει δικό του QR IRIS, δεν χρειάζεται εικόνα.
        </p>
        {assetId && (
          // eslint-disable-next-line @next/next/no-img-element -- εικόνα από τη βάση (/api/assets)
          <img src={`/api/assets/${assetId}`} alt="QR IRIS" className="w-40 h-40 object-contain rounded-xl border border-line bg-white p-1" data-testid="iris-qr-preview" />
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.target.value = "";
          }}
          data-testid="iris-qr-file"
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => input.current?.click()}>
            {assetId ? "Αλλαγή εικόνας QR" : "Ανέβασμα εικόνας QR"}
          </button>
          {assetId && (
            <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={() => run(() => removeIrisQrAction(), { success: "Η εικόνα αφαιρέθηκε" })}>
              Αφαίρεση
            </button>
          )}
        </div>
        <InfoBox>Η πληρωμή IRIS καταγράφεται χωριστά στη βάρδια και στα Ταμεία ημέρας· στην απόδειξη myDATA δηλώνεται ως «IRIS».</InfoBox>
      </div>
    </Section>
  );
}
