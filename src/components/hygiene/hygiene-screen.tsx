import Link from "next/link";
import type { ReactNode } from "react";
import type { SessionUser } from "@/server/auth";
import { hasRole } from "@/server/auth";
import { listDocs, listLogs, listTasks, listUnits, missingDocKinds, todayBoard } from "@/server/services/hygiene";
import { addDays, todayAthens } from "@/server/services/reports";
import { LOG_KINDS, type LogKind } from "@/lib/hygiene";
import { TodayBoard } from "./today-board";
import { ArchiveView } from "./archive-view";
import { DocsView } from "./docs-view";
import { SetupView } from "./setup-view";
import { HygieneGuide } from "./guide";

type Tab = "today" | "log" | "docs" | "setup" | "guide";
type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const LIMIT = 3000;

/** Καρτέλα «Υγιεινή»: Σήμερα · Αρχείο · Φάκελος · Ρυθμίσεις (υπεύθυνος) · Οδηγίες. Κοινή για προσωπικό και διαχείριση. */
export async function HygieneScreen({ user, sp, base }: { user: SessionUser; sp: Params; base: string }) {
  const canManage = hasRole(user, "manager", "admin");
  const tabs: { key: Tab; label: string }[] = [
    { key: "today", label: "Σήμερα" },
    { key: "log", label: "Αρχείο" },
    { key: "docs", label: "Φάκελος" },
    ...(canManage ? [{ key: "setup" as Tab, label: "Ρυθμίσεις" }] : []),
    { key: "guide", label: "Οδηγίες" },
  ];
  const t = one(sp.t);
  const tab: Tab = tabs.some((x) => x.key === t) ? (t as Tab) : "today";
  const today = todayAthens();

  let body: ReactNode;
  if (tab === "today") {
    body = <TodayBoard board={await todayBoard(today)} base={base} canManage={canManage} />;
  } else if (tab === "log") {
    let from = one(sp.from) ?? "";
    let to = one(sp.to) ?? "";
    if (!ISO.test(to) || to > today) to = today;
    if (!ISO.test(from) || from > to) from = addDays(to, -6);
    const k = one(sp.k);
    const kind = k && k in LOG_KINDS ? (k as LogKind) : null;
    const rows = await listLogs({ from, to, kind }, LIMIT);
    body = <ArchiveView rows={rows} from={from} to={to} kind={kind} base={base} canVoid={canManage} truncated={rows.length >= LIMIT} />;
  } else if (tab === "docs") {
    const docs = await listDocs(today, canManage);
    body = <DocsView docs={canManage ? docs : docs.filter((d) => d.active)} missing={missingDocKinds(docs)} canEdit={canManage} />;
  } else if (tab === "setup") {
    const [units, tasks] = await Promise.all([listUnits(true), listTasks(true)]);
    body = <SetupView units={units} tasks={tasks} />;
  } else {
    body = <HygieneGuide />;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <h1 className="text-xl font-bold tracking-tight">🧼 Υγιεινή &amp; HACCP</h1>
        <nav aria-label="Υγιεινή" className="flex gap-1 overflow-x-auto">
          {tabs.map((x) => (
            <Link
              key={x.key}
              href={x.key === "today" ? base : `${base}?t=${x.key}`}
              aria-current={x.key === tab ? "page" : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap ${x.key === tab ? "nav-active" : "bg-white/60 border border-white/80 text-ink-2 hover:bg-white backdrop-blur-md"}`}
              data-testid={`hyg-tab-${x.key}`}
            >
              {x.label}
            </Link>
          ))}
        </nav>
      </div>
      {body}
    </div>
  );
}
