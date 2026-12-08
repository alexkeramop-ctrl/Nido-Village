"use client";
import { useState } from "react";
import { InfoBox, Section, useActionRunner } from "@/components/admin/common";
import { Money, Modal } from "@/components/ui";
import { fmtDateTime } from "@/components/admin/format";
import type { TestSalesSummary, WipeResult } from "@/server/services/test-sales";
import { testSalesSummaryAction, wipeTestSalesAction } from "./actions";

const CONFIRM = "ΔΙΑΓΡΑΦΗ";
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Διαγραφή δοκιμαστικών πωλήσεων πριν από την κανονική λειτουργία (μόνο διαχειριστής). */
export function TestSalesSection({ summary }: { summary: TestSalesSummary }) {
  const { run, pending, toastElement } = useActionRunner();
  const [s, setS] = useState(summary);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<WipeResult | null>(null);

  const wipe = () =>
    run(() => wipeTestSalesAction(typed), {
      onSuccess: (r) => {
        setDone(r);
        setOpen(false);
        setTyped("");
        run(() => testSalesSummaryAction(), { onSuccess: setS });
      },
    });

  return (
    <Section title="Δοκιμαστικές πωλήσεις">
      {toastElement}
      <div className="space-y-3 text-sm" data-testid="test-sales">
        <p className="text-ink-2">
          Σβήνει <b className="text-ink">όλες</b> τις πωλήσεις του ταμείου μέχρι τώρα: πληρωμές, βάρδιες ταμείου, δοκιμαστικές αποδείξεις, κινήσεις αποθήκης
          από πωλήσεις (οι ποσότητες γυρίζουν όπως ήταν) και σφραγίδες πελατών από πωλήσεις. Μενού, πελάτες, προσωπικό, κρατήσεις και χειροκίνητα έσοδα–έξοδα
          μένουν.
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-ink-3">Πωλήσεις</dt>
          <dd className="num" data-testid="test-sales-count">{s.sessions}</dd>
          <dt className="text-ink-3">Εισπράξεις</dt>
          <dd className="num">
            <Money cents={s.paidCents} /> ({s.payments} πληρωμές)
          </dd>
          <dt className="text-ink-3">Βάρδιες ταμείου</dt>
          <dd className="num">
            {s.shifts}
            {s.openShifts ? ` (${s.openShifts} ανοιχτές)` : ""}
          </dd>
          <dt className="text-ink-3">Από – έως</dt>
          <dd className="num">{s.firstAt ? `${fmtDateTime(s.firstAt)} – ${fmtDateTime(s.lastAt)}` : "—"}</dd>
        </dl>
        {s.blocked ? (
          <InfoBox tone="warn">{s.blocked}</InfoBox>
        ) : (
          <>
            <InfoBox tone="danger">
              Μόνο για δοκιμές, πριν ξεκινήσουν οι πραγματικές πωλήσεις. Η διαγραφή δεν αναιρείται. Οι ανοιχτές βάρδιες κλείνουν: τα ταμεία θα ζητήσουν νέο
              άνοιγμα βάρδιας.
            </InfoBox>
            <button type="button" className="btn-danger btn-sm" disabled={pending || s.sessions + s.shifts === 0} onClick={() => setOpen(true)} data-testid="test-sales-open">
              Διαγραφή δοκιμαστικών πωλήσεων
            </button>
          </>
        )}
        {done && (
          <p className="rounded-xl bg-ok-soft text-ok px-3 py-2" role="status" data-testid="test-sales-done">
            Διαγράφηκαν {n(done.sessions, "πώληση", "πωλήσεις")} (<Money cents={done.paidCents} />), {n(done.shifts, "βάρδια", "βάρδιες")},{" "}
            {n(done.stockMovements, "κίνηση αποθήκης", "κινήσεις αποθήκης")} και {n(done.stamps, "σφραγίδα", "σφραγίδες")}. Γράφτηκε στο Ιστορικό.
          </p>
        )}
      </div>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="Διαγραφή δοκιμαστικών πωλήσεων">
          <div className="space-y-3 text-sm">
            <p>
              Θα σβηστούν <b>{n(s.sessions, "πώληση", "πωλήσεις")}</b> με εισπράξεις <Money cents={s.paidCents} className="font-semibold" /> και{" "}
              <b>{n(s.shifts, "βάρδια ταμείου", "βάρδιες ταμείου")}</b>.
              Δεν αναιρείται.
            </p>
            <label className="block">
              <span className="label">Γράψε «{CONFIRM}» για επιβεβαίωση</span>
              <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-testid="test-sales-confirm" />
            </label>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary flex-1" onClick={() => setOpen(false)}>
                Άκυρο
              </button>
              <button type="button" className="btn-danger flex-1" disabled={pending || typed.trim().toLocaleUpperCase("el") !== CONFIRM} onClick={wipe} data-testid="test-sales-wipe">
                {pending ? "Διαγραφή…" : "Διαγραφή"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Section>
  );
}
