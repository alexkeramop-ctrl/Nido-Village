import { requirePageUser } from "@/server/page-auth";
import { listEmployees, ROLE_LABEL } from "@/server/services/staff";
import { listRegisters } from "@/server/services/registers";
import { StaffManager } from "./staff-manager";

export const dynamic = "force-dynamic";

export default async function StaffPage() {
  const user = await requirePageUser("admin");
  const [employees, registers] = await Promise.all([listEmployees(true), listRegisters()]);
  return (
    <StaffManager
      currentUserId={user.id}
      employees={employees.map((e) => ({ id: e.id, name: e.name, role: e.role, active: e.active, hasPin: e.hasPin, createdAt: e.createdAt.toISOString(), registerId: e.registerId }))}
      registers={registers.map((r) => ({ id: r.id, name: r.name }))}
      roles={Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label }))}
    />
  );
}
