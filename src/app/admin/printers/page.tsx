import { LiveRefresh } from "@/components/live";
import { requirePageUser } from "@/server/page-auth";
import { listPrintJobs, listStations, STATION_KIND_LABEL } from "@/server/services/printers";
import { headers } from "next/headers";
import { bridgeAlerts, bridgeOnline, getBridgeState } from "@/server/printing/bridge";
import { PrintersManager } from "./printers-manager";
import { BridgeSection } from "./bridge-section";

export const dynamic = "force-dynamic";

export default async function PrintersPage() {
  const user = await requirePageUser("manager", "admin");
  const [stations, jobs, bridge, alerts, online] = await Promise.all([listStations(), listPrintJobs({ limit: 50 }), getBridgeState(), bridgeAlerts(), bridgeOnline()]);
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000").split(",")[0].trim();
  const baseUrl = `${/nidovillage\.gr$/.test(host.split(":")[0]) ? "https" : (h.get("x-forwarded-proto") ?? "http").split(",")[0]}://${host}`;
  return (
    <>
      <LiveRefresh types={["print.changed", "printer.status"]} />
      <BridgeSection
        isAdmin={user.role === "admin"}
        baseUrl={baseUrl}
        info={{ online, lastSeenAt: bridge.lastSeenAt, agent: bridge.agent, keyCreatedAt: bridge.keyCreatedAt, waiting: alerts.waiting, used: alerts.used }}
      />
      <PrintersManager
        stations={stations.map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind,
          kindLabel: STATION_KIND_LABEL[s.kind],
          driver: s.driver,
          host: s.host,
          port: s.port,
          codepage: s.codepage,
          columns: s.columns,
          cutter: s.cutter,
          drawerKick: s.drawerKick,
          enabled: s.enabled,
          sort: s.sort,
          lastOkAt: s.lastOkAt?.toISOString() ?? null,
          lastError: s.lastError,
        }))}
        jobs={jobs.map((j) => ({
          id: j.id,
          stationName: j.station.name,
          kind: j.kind,
          status: j.status,
          attempts: j.attempts,
          lastError: j.lastError,
          createdAt: j.createdAt.toISOString(),
          printedAt: j.printedAt?.toISOString() ?? null,
          renderedText: j.renderedText,
        }))}
        kinds={Object.entries(STATION_KIND_LABEL).map(([value, label]) => ({ value, label }))}
      />
    </>
  );
}
