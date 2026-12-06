"use client";
import { useState } from "react";
import { Badge } from "@/components/ui";
import { Section, useActionRunner } from "@/components/admin/common";
import { fmtDateTime } from "@/components/admin/format";
import { createBridgeKeyAction } from "./actions";

export type BridgeInfo = { online: boolean; lastSeenAt: string | null; agent: { version: string; host: string } | null; keyCreatedAt: string | null; waiting: number; used: boolean };

/** Αρχείο .bat για Windows: κατεβάζει πάντα την τελευταία γέφυρα και την ξανανοίγει αν κλείσει. */
function windowsBat(baseUrl: string, key: string) {
  return [
    "@echo off",
    "title Nido - Gefyra ektyposis",
    'cd /d "%~dp0"',
    "where node >nul 2>nul || (echo Xreiazetai to Node.js: https://nodejs.org ^(LTS^) & pause & exit /b 1)",
    `set NIDO_URL=${baseUrl}`,
    `set NIDO_BRIDGE_KEY=${key}`,
    ":loop",
    `powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing '%NIDO_URL%/bridge/nido-print-bridge.mjs' -OutFile 'nido-print-bridge.mjs' } catch { }"`,
    "node nido-print-bridge.mjs",
    "echo Ksanaxekinaei se 5 deuterolepta...",
    "timeout /t 5 >nul",
    "goto loop",
    "",
  ].join("\r\n");
}

function linuxSteps(baseUrl: string, key: string) {
  return `# Raspberry Pi / Linux (μία φορά):
sudo apt-get install -y nodejs
sudo mkdir -p /opt/nido && sudo curl -fsSL ${baseUrl}/bridge/nido-print-bridge.mjs -o /opt/nido/nido-print-bridge.mjs
sudo tee /etc/systemd/system/nido-bridge.service >/dev/null <<'UNIT'
[Unit]
Description=Nido print bridge
After=network-online.target
Wants=network-online.target
[Service]
Environment=NIDO_URL=${baseUrl}
Environment=NIDO_BRIDGE_KEY=${key}
ExecStart=/usr/bin/node /opt/nido/nido-print-bridge.mjs
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl enable --now nido-bridge`;
}

export function BridgeSection({ info, baseUrl, isAdmin }: { info: BridgeInfo; baseUrl: string; isAdmin: boolean }) {
  const { run, pending, toastElement } = useActionRunner();
  const [key, setKey] = useState<string | null>(null);
  const download = () => {
    if (!key) return;
    const url = URL.createObjectURL(new Blob([windowsBat(baseUrl, key)], { type: "application/octet-stream" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "nido-gefyra.bat" });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Section
      title={
        <span className="flex items-center gap-2">
          Γέφυρα εκτύπωσης
          {info.online ? <Badge tone="ok">Συνδεδεμένη</Badge> : <Badge tone={info.keyCreatedAt ? "danger" : "neutral"}>{info.keyCreatedAt ? "Εκτός σύνδεσης" : "Δεν έχει στηθεί"}</Badge>}
        </span>
      }
    >
      {toastElement}
      <div className="space-y-3 text-sm" data-testid="bridge-section">
        <p className="text-ink-2">
          Το online ταμείο δεν «βλέπει» τους εκτυπωτές του μαγαζιού. Η γέφυρα είναι ένα μικρό πρόγραμμα σε έναν υπολογιστή ή Raspberry Pi που μένει ανοιχτός στο ίδιο
          δίκτυο: παίρνει τις εκτυπώσεις και τις στέλνει στους εκτυπωτές. Μετά, σε κάθε σταθμό διάλεξε driver «Γέφυρα» και γράψε την IP του εκτυπωτή.
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-ink-2">
          <span>Τελευταία επικοινωνία: {info.lastSeenAt ? fmtDateTime(info.lastSeenAt) : "—"}</span>
          {info.agent && (
            <span>
              Υπολογιστής: {info.agent.host} · v{info.agent.version}
            </span>
          )}
          {info.used && <span className={info.waiting ? "text-danger font-semibold" : ""}>Σε αναμονή: {info.waiting}</span>}
        </div>
        {!info.online && info.used && <p className="rounded-xl bg-danger-soft text-danger px-3 py-2 font-medium">Οι εκτυπώσεις μένουν σε αναμονή μέχρι να ξανασυνδεθεί η γέφυρα. Έλεγξε ότι ο υπολογιστής είναι ανοιχτός και έχει internet.</p>}
        {isAdmin && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={pending}
            onClick={() => {
              if (info.keyCreatedAt && !window.confirm("Νέο κλειδί: η γέφυρα που τρέχει τώρα θα σταματήσει μέχρι να βάλεις το νέο. Συνέχεια;")) return;
              run(() => createBridgeKeyAction(), { onSuccess: setKey });
            }}
            data-testid="bridge-new-key"
          >
            {info.keyCreatedAt ? "Νέο κλειδί (αντικαθιστά το παλιό)" : "Στήσιμο γέφυρας: νέο κλειδί"}
          </button>
        )}
        {key && (
          <div className="space-y-2 rounded-xl border border-brand/40 bg-brand-soft/50 p-3">
            <p className="font-semibold">Το κλειδί φαίνεται μόνο τώρα. Κράτησέ το μυστικό.</p>
            <code className="block break-all rounded-lg bg-glass-2 px-2 py-1.5 text-xs" data-testid="bridge-key">
              {key}
            </code>
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                <strong>Windows:</strong> εγκατάσταση{" "}
                <a className="underline" href="https://nodejs.org" target="_blank" rel="noreferrer">
                  Node.js (LTS)
                </a>{" "}
                μία φορά, μετά{" "}
                <button type="button" className="underline font-semibold" onClick={download}>
                  κατέβασε το nido-gefyra.bat
                </button>{" "}
                και άνοιξέ το (διπλό κλικ). Για να ξεκινά μόνο του: βάλε συντόμευση στον φάκελο Startup (Win+R → shell:startup).
              </li>
              <li>
                <strong>Raspberry Pi / Linux:</strong>
                <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-glass-2 p-2 text-[11px] leading-4">{linuxSteps(baseUrl, key)}</pre>
              </li>
              <li>Ρύθμισε κάθε εκτυπωτή με driver «Γέφυρα» και την IP του (π.χ. 192.168.1.50, θύρα 9100) και πάτα «Δοκιμή».</li>
            </ol>
          </div>
        )}
      </div>
    </Section>
  );
}
