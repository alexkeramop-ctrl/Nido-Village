import Link from "next/link";
import type { ReactNode } from "react";
import type { SessionUser } from "@/server/auth";
import { logoutAction } from "@/app/login/actions";
import { Mark } from "@/components/brand";

const NAV: { href: string; label: string; roles: string[] }[] = [
  { href: "/cashier", label: "Ταμείο", roles: ["cashier", "manager", "admin"] },
  // Ημερολόγιο εκδηλώσεων για το προσωπικό (μόνο ανάγνωση). Υπεύθυνος και διαχειριστής το έχουν στη Διαχείριση.
  { href: "/pda/calendar", label: "Ημερολόγιο", roles: ["kitchen", "waiter", "cashier"] },
  // Υγιεινή (θερμοκρασίες, καθαριότητα): μία σελίδα για όλους· ο υπεύθυνος βλέπει και τις Ρυθμίσεις.
  { href: "/pda/hygiene", label: "Υγιεινή", roles: ["kitchen", "waiter", "cashier", "manager", "admin"] },
  // Πρόγραμμα προσωπικού (βάρδιες): όλοι βλέπουν· ο υπεύθυνος το φτιάχνει.
  { href: "/pda/schedule", label: "Πρόγραμμα", roles: ["kitchen", "waiter", "cashier", "manager", "admin"] },
  { href: "/admin", label: "Διαχείριση", roles: ["manager", "admin"] },
];

export function Shell({ user, children, active, dark = false, title, logoutInHeader = true }: { user: SessionUser; children: ReactNode; active: string; dark?: boolean; title?: string; logoutInHeader?: boolean }) {
  const links = NAV.filter((n) => n.roles.includes(user.role));
  return (
    <div className={`min-h-full flex-1 flex flex-col ${dark ? "bg-dark text-white" : ""}`}>
      <header className="sticky top-0 z-40 border-b border-[rgba(168,130,61,0.22)] bg-[rgba(9,12,11,0.82)] backdrop-blur-2xl backdrop-saturate-150 shadow-[0_8px_30px_rgba(0,0,0,0.35)] print:hidden">
        <div className="flex items-center gap-2 px-3 h-12">
          <Link href="/" className="mr-2 flex items-center" aria-label="Αρχική">
            <Mark height={30} tone="light" />
          </Link>
          {/* Στο κινητό ο τίτλος κρύβεται: το ενεργό κουμπί του μενού δείχνει ήδη πού βρίσκεσαι. */}
          {title && <span className={`hidden sm:inline font-semibold whitespace-nowrap ${dark ? "text-slate-200" : "text-ink"}`}>{title}</span>}
          <nav aria-label="Κύριο μενού" className={`ml-auto ${dark ? "flex gap-1 overflow-x-auto min-w-0" : "nav-pill"}`}>
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={`px-3.5 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition ${
                  active === l.href ? (dark ? "bg-dark-3 text-white" : "nav-active") : dark ? "text-slate-300 hover:bg-dark-3" : "text-ink-2 hover:bg-surface-3"
                }`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          {logoutInHeader ? (
            <form action={logoutAction} className="ml-1">
              <button className={`text-sm px-3 py-1.5 rounded-full whitespace-nowrap ${dark ? "text-slate-300 hover:bg-dark-3" : "text-ink-2 hover:bg-surface-3"}`} title={`Αποσύνδεση: ${user.name}`} aria-label={`Αποσύνδεση: ${user.name}`}>
                <span className="hidden sm:inline">{user.name} </span>↪
              </button>
            </form>
          ) : (
            <span className="ml-1 hidden sm:inline text-sm px-2 text-ink-3 whitespace-nowrap">{user.name}</span>
          )}
        </div>
      </header>
      <div className="flex-1 flex flex-col">{children}</div>
    </div>
  );
}
