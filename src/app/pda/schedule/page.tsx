import { requirePageUser } from "@/server/page-auth";
import { hasRole } from "@/server/auth";
import { Shell } from "@/components/shell";
import { ScheduleBoard } from "@/components/schedule/schedule-board";
import { upcomingShifts, weekSchedule } from "@/server/services/schedule";
import { ROLE_LABEL } from "@/server/services/staff";
import { todayAthens } from "@/server/services/reports";
import { ISO_DAY } from "@/lib/schedule";

export const dynamic = "force-dynamic";

/** Πρόγραμμα προσωπικού: ποιος δουλεύει, πότε και πού. Όλοι βλέπουν· ο υπεύθυνος/διαχειριστής το φτιάχνει. */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser("kitchen", "waiter", "cashier", "manager", "admin");
  const sp = await searchParams;
  const w = Array.isArray(sp.w) ? sp.w[0] : sp.w;
  const today = todayAthens();
  const [week, mine] = await Promise.all([weekSchedule(w && ISO_DAY.test(w) ? w : today), upcomingShifts(user.id, today, 14)]);
  return (
    <Shell user={user} active="/pda/schedule" title="Πρόγραμμα">
      <main className="flex-1 w-full max-w-7xl mx-auto p-3 sm:p-4">
        <ScheduleBoard
          monday={week.monday}
          today={today}
          employees={week.employees.map((e) => ({ id: e.id, name: e.name, role: ROLE_LABEL[e.role as keyof typeof ROLE_LABEL] ?? e.role }))}
          shifts={week.shifts}
          mine={mine}
          meId={user.id}
          canEdit={hasRole(user, "manager")}
        />
      </main>
    </Shell>
  );
}
