import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded } from "./helpers";
import { ackBridgeJobs, bridgeAlerts, bridgePoll, claimBridgeJobs, createBridgeKey, verifyBridgeKey } from "@/server/printing/bridge";
import { processQueueOnce } from "@/server/printing/queue";
import { printTestPage, upsertStation } from "@/server/services/printers";
import { POST } from "@/app/api/print-bridge/poll/route";

let stationId: number;
const status = async (id: number) => (await (await getDb()).query.printJobs.findFirst({ where: eq(schema.printJobs.id, id) }))!;

beforeAll(async () => {
  await seeded();
  stationId = (await upsertStation({ name: "Κουζίνα (γέφυρα)", kind: "kitchen", driver: "bridge", host: "192.168.1.50", port: 9100, codepage: "cp737", columns: 42, cutter: true, drawerKick: false, enabled: true, sort: 9 })).id;
});

describe("γέφυρα εκτύπωσης: κλειδί", () => {
  it("χωρίς κλειδί/λάθος κλειδί απορρίπτεται· νέο κλειδί ακυρώνει το παλιό", async () => {
    expect(await verifyBridgeKey("nidob_whatever_whatever_whatever")).toBe(false);
    const a = await createBridgeKey();
    expect(a).toMatch(/^nidob_/);
    expect(await verifyBridgeKey(a)).toBe(true);
    expect(await verifyBridgeKey(a + "x")).toBe(false);
    const b = await createBridgeKey();
    expect(await verifyBridgeKey(a)).toBe(false);
    expect(await verifyBridgeKey(b)).toBe(true);
    const res = await POST(new Request("http://x/api/print-bridge/poll", { method: "POST", headers: { authorization: `Bearer ${a}` }, body: "{}" }));
    expect(res.status).toBe(401);
    const ok = await POST(new Request("http://x/api/print-bridge/poll", { method: "POST", headers: { authorization: `Bearer ${b}` }, body: JSON.stringify({ wait: 0 }) }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ jobs: [] });
  });
});

describe("γέφυρα εκτύπωσης: εργασίες", () => {
  it("ο server δεν τις αγγίζει· η γέφυρα τις παίρνει σε ESC/POS, μία φορά, και τις επιβεβαιώνει", async () => {
    const job = await printTestPage(stationId);
    await processQueueOnce();
    expect((await status(job.id)).status).toBe("queued");
    const jobs = await bridgePoll({ agent: { version: "t", host: "pc" } }, 0);
    expect(jobs.map((j) => j.id)).toEqual([job.id]);
    expect(jobs[0]).toMatchObject({ host: "192.168.1.50", port: 9100, stationName: "Κουζίνα (γέφυρα)" });
    const bytes = Buffer.from(jobs[0].bytes, "base64");
    expect([...bytes.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect(await claimBridgeJobs()).toEqual([]); // κλειδωμένη για 60″
    expect((await bridgeAlerts()).online).toBe(true);
    await bridgePoll({ results: [{ id: job.id, ok: true }] }, 0);
    const done = await status(job.id);
    expect(done.status).toBe("done");
    expect(done.printedAt).not.toBeNull();
  });

  it("αποτυχία: ξαναμπαίνει στην ουρά με αναμονή· χωρίς επιβεβαίωση ξαναδίνεται μετά τα 60″", async () => {
    const a = await printTestPage(stationId);
    expect((await claimBridgeJobs()).map((j) => j.id)).toEqual([a.id]);
    await ackBridgeJobs([{ id: a.id, ok: false, error: "192.168.1.50:9100: ECONNREFUSED" }]);
    const failed = await status(a.id);
    expect(failed).toMatchObject({ status: "queued", attempts: 1, lastError: expect.stringMatching(/ECONNREFUSED/) });
    expect(await claimBridgeJobs()).toEqual([]); // περιμένει λίγα δευτερόλεπτα πριν ξαναδοκιμάσει
    expect((await claimBridgeJobs(10, new Date(Date.now() + 5000))).map((j) => j.id)).toEqual([a.id]);
    // Δεν ήρθε επιβεβαίωση (π.χ. έπεσε ο υπολογιστής): μετά το lease ξαναδίνεται.
    expect(await claimBridgeJobs(10, new Date(Date.now() + 30_000))).toEqual([]);
    expect((await claimBridgeJobs(10, new Date(Date.now() + 70_000))).map((j) => j.id)).toEqual([a.id]);
    await ackBridgeJobs([{ id: a.id, ok: true }]);
    expect((await status(a.id)).status).toBe("done");
  });

  it("ειδοποίηση: εκτυπώσεις που περιμένουν και γέφυρα εκτός σύνδεσης", async () => {
    const j = await printTestPage(stationId);
    const later = Date.now() + 5 * 60_000;
    expect(await bridgeAlerts(later)).toMatchObject({ used: true, online: false, waiting: 1 });
    await bridgePoll({}, 0);
    await ackBridgeJobs([{ id: j.id, ok: true }]);
    expect(await bridgeAlerts()).toMatchObject({ used: true, online: true, waiting: 0 });
  });
});
