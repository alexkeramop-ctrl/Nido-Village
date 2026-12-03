"use client";
import { useState } from "react";
import { InfoBox, Section, useActionRunner } from "@/components/admin/common";
import type { TillCodesResult } from "@/server/services/setup";
import { setupTillCodesAction } from "./actions";

/** Ένα πάτημα: κωδικοί (PIN) για «Ταμείο μπαρ 1», «Ταμείο μπαρ 2» και «Ταμείο πάρκου» (μόνο εισιτήρια). */
export function TillCodesSection() {
  const { run, pending, toastElement } = useActionRunner();
  const [result, setResult] = useState<TillCodesResult | null>(null);
  return (
    <Section title="Κωδικοί ταμείων (μπαρ 1, μπαρ 2, πάρκο)">
      {toastElement}
      <div className="space-y-3 text-sm">
        <p className="text-ink-2">
          Φτιάχνει έναν κωδικό για κάθε ταμείο: με αυτόν ανοίγει <strong>κατευθείαν</strong> το ταμείο του, χωρίς επιλογή. Το <strong>Πάρκο</strong> πουλά μόνο
          «Εισιτήρια» (ενδεικτικές τιμές, αλλάζουν στο Μενού) και τυπώνει εισιτήριο με την ώρα εισόδου. Εσύ, με τον δικό σου κωδικό, βλέπεις τα πάντα.
        </p>
        <button type="button" className="btn-primary btn-sm" disabled={pending} onClick={() => run(() => setupTillCodesAction(), { onSuccess: setResult })} data-testid="setup-till-codes">
          {pending ? "Στήσιμο…" : "Στήσιμο κωδικών ταμείων"}
        </button>
        {result && (
          <div className="space-y-2" data-testid="till-codes-result">
            {result.created.length > 0 && (
              <div className="rounded-xl bg-ok-soft text-ok px-3 py-2">
                <div className="font-semibold mb-1">Νέοι κωδικοί (σημείωσέ τους· φαίνονται και στο Προσωπικό → «Εμφάνιση PIN»):</div>
                <ul className="space-y-0.5">
                  {result.created.map((c) => (
                    <li key={c.name}>
                      {c.name} → {c.registerName}: <span className="num font-black tracking-widest text-ink">{c.pin}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.existing.length > 0 && <p className="text-ink-2">Υπήρχαν ήδη: {result.existing.join(" · ")}</p>}
            <p className="text-ink-2">
              Κατηγορία «{result.ticketsCategory}»: {result.newTickets ? `${result.newTickets} νέα εισιτήρια` : "τα εισιτήρια υπήρχαν ήδη"}.
            </p>
          </div>
        )}
        <InfoBox tone="warn">
          Ένας κοινός κωδικός ανά ταμείο σημαίνει ότι οι εκπτώσεις και οι διαφορές μετρητών χρεώνονται στο ταμείο, όχι σε πρόσωπο. Οι εκπτώσεις γίνονται μόνο
          με κωδικό υπεύθυνου ή διαχειριστή.
        </InfoBox>
      </div>
    </Section>
  );
}
