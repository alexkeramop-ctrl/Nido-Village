/**
 * Γέφυρα εκτύπωσης: το online σύστημα (Cloudflare) δεν βλέπει τους εκτυπωτές στο δίκτυο του μαγαζιού.
 * Ένα μικρό πρόγραμμα στο μαγαζί (public/bridge/nido-print-bridge.mjs) ρωτά εδώ για εκτυπώσεις, τις στέλνει
 * στους εκτυπωτές (TCP 9100, ESC/POS) και επιβεβαιώνει. Οι εκτυπωτές της γέφυρας έχουν driver «bridge».
 *
 * - Κλειδί: τυχαίο, φαίνεται μία φορά στη Διαχείριση· στη βάση μένει μόνο το hash του.
 * - Παράδοση: η εργασία «κλειδώνεται» για 60″ (lease). Αν δεν έρθει επιβεβαίωση, ξαναδίνεται (καλύτερα διπλό
 *   δελτίο κουζίνας παρά χαμένο).
 * - Επιβεβαίωση: ok → «done»· σφάλμα → νέα προσπάθεια με αναμονή, μέχρι MAX_ATTEMPTS.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { emit } from "@/server/events";
import { buildEscpos } from "./escpos";
import type { TicketDoc } from "./ticket";

const KEY = "print_bridge";
const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 6;
/** Θεωρείται συνδεδεμένη αν επικοινώνησε τα τελευταία 90″ (κάνει αίτημα κάθε ~20″). */
const ONLINE_MS = 90_000;

export type BridgeState = {
  keyHash: string | null;
  keyCreatedAt: string | null;
  lastSeenAt: string | null;
  agent: { version: string; host: string } | null;
};

const EMPTY: BridgeState = { keyHash: null, keyCreatedAt: null, lastSeenAt: null, agent: null };
const hash = (key: string) => createHash("sha256").update(key).digest("hex");

export async function getBridgeState(): Promise<BridgeState> {
  const db = await getDb();
  const row = await db.query.settings.findFirst({ where: eq(schema.settings.key, KEY) });
  return { ...EMPTY, ...((row?.value as Partial<BridgeState>) ?? {}) };
}

async function saveState(patch: Partial<BridgeState>) {
  const db = await getDb();
  const value = { ...(await getBridgeState()), ...patch };
  await db
    .insert(schema.settings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
}

/** Νέο κλειδί (το παλιό παύει να ισχύει). Επιστρέφεται ΜΟΝΟ τώρα: δεν αποθηκεύεται σε αναγνώσιμη μορφή. */
export async function createBridgeKey(): Promise<string> {
  const key = `nidob_${randomBytes(24).toString("base64url")}`;
  await saveState({ keyHash: hash(key), keyCreatedAt: new Date().toISOString(), lastSeenAt: null, agent: null });
  return key;
}

export async function verifyBridgeKey(key: string | null | undefined): Promise<boolean> {
  if (!key || key.length < 20 || key.length > 200) return false;
  const { keyHash } = await getBridgeState();
  if (!keyHash) return false;
  const a = Buffer.from(hash(key), "hex");
  const b = Buffer.from(keyHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function bridgeOnline(now = Date.now()): Promise<boolean> {
  const { lastSeenAt } = await getBridgeState();
  return !!lastSeenAt && now - Date.parse(lastSeenAt) < ONLINE_MS;
}

export type BridgeJob = { id: number; stationId: number; stationName: string; host: string; port: number; kind: string; bytes: string };
export type BridgeResult = { id: number; ok: boolean; error?: string | null };

/** Παίρνει (κλειδώνει) έως `limit` εργασίες εκτυπωτών γέφυρας. Ασφαλές με ταυτόχρονες κλήσεις (SKIP LOCKED). */
export async function claimBridgeJobs(limit = 10, now = new Date()): Promise<BridgeJob[]> {
  const db = await getDb();
  const lease = new Date(now.getTime() + LEASE_MS);
  const res = (await db.execute(sql`
    update print_jobs set status = 'printing', next_attempt_at = ${lease}
    where id in (
      select j.id from print_jobs j join print_stations s on s.id = j.station_id
      where s.driver = 'bridge' and s.enabled = true
        and ((j.status = 'queued' and (j.next_attempt_at is null or j.next_attempt_at <= ${now}))
          or (j.status = 'printing' and j.next_attempt_at < ${now}))
      order by j.id
      limit ${limit}
      for update of j skip locked
    )
    returning id`)) as unknown as { rows: { id: number }[] };
  const ids = res.rows.map((r) => Number(r.id));
  if (!ids.length) return [];
  const jobs = await db.query.printJobs.findMany({ where: inArray(schema.printJobs.id, ids), with: { station: true }, orderBy: (j, { asc }) => [asc(j.id)] });
  return jobs.map((j) => ({
    id: j.id,
    stationId: j.stationId,
    stationName: j.station.name,
    host: j.station.host ?? "",
    port: j.station.port,
    kind: j.kind,
    bytes: buildEscpos(j.payload as TicketDoc, { codepage: j.station.codepage, columns: j.station.columns, cutter: j.station.cutter, drawerKick: j.station.drawerKick }).toString("base64"),
  }));
}

/** Αποτελέσματα από τη γέφυρα: τυπώθηκε / απέτυχε (με νέα προσπάθεια αργότερα). */
export async function ackBridgeJobs(results: BridgeResult[]): Promise<void> {
  if (!results.length) return;
  const db = await getDb();
  const ids = results.map((r) => r.id).filter((n) => Number.isInteger(n) && n > 0);
  const jobs = await db.query.printJobs.findMany({ where: and(inArray(schema.printJobs.id, ids), eq(schema.printJobs.status, "printing")) });
  const byId = new Map(jobs.map((j) => [j.id, j]));
  for (const r of results) {
    const job = byId.get(r.id);
    if (!job) continue; // ήδη ολοκληρωμένη ή ακυρωμένη
    const attempts = job.attempts + 1;
    if (r.ok) {
      await db.update(schema.printJobs).set({ status: "done", printedAt: new Date(), attempts, lastError: null, nextAttemptAt: null }).where(eq(schema.printJobs.id, job.id));
      await db.update(schema.printStations).set({ lastOkAt: new Date(), lastError: null }).where(eq(schema.printStations.id, job.stationId));
      emit({ type: "printer.status", stationId: job.stationId, ok: true });
    } else {
      const message = String(r.error ?? "Σφάλμα εκτύπωσης").slice(0, 300);
      const failed = attempts >= MAX_ATTEMPTS;
      await db
        .update(schema.printJobs)
        .set({ status: failed ? "failed" : "queued", attempts, lastError: message, nextAttemptAt: failed ? null : new Date(Date.now() + Math.min(60_000, 3000 * attempts)) })
        .where(eq(schema.printJobs.id, job.id));
      await db.update(schema.printStations).set({ lastError: message }).where(eq(schema.printStations.id, job.stationId));
      emit({ type: "printer.status", stationId: job.stationId, ok: false });
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ένας κύκλος της γέφυρας: καταγράφει ότι είναι ζωντανή, δέχεται αποτελέσματα και περιμένει (long-poll) έως
 * `waitMs` για νέες εκτυπώσεις. Λίγα αιτήματα (~3 το λεπτό) αλλά εκτύπωση σε ~1″.
 */
export async function bridgePoll(input: { results?: BridgeResult[]; agent?: { version?: string; host?: string } }, waitMs = 20_000): Promise<BridgeJob[]> {
  const agent = { version: String(input.agent?.version ?? "?").slice(0, 20), host: String(input.agent?.host ?? "?").slice(0, 60) };
  await saveState({ lastSeenAt: new Date().toISOString(), agent });
  await ackBridgeJobs(Array.isArray(input.results) ? input.results.slice(0, 50) : []);
  const until = Date.now() + Math.max(0, Math.min(waitMs, 25_000));
  for (;;) {
    const jobs = await claimBridgeJobs();
    if (jobs.length || Date.now() >= until) return jobs;
    await sleep(1000);
  }
}

/** Για το ταμείο και τη Διαχείριση: εκτυπώσεις γέφυρας που περιμένουν και αν η γέφυρα απαντά. */
export async function bridgeAlerts(now = Date.now()): Promise<{ used: boolean; online: boolean; waiting: number; lastSeenAt: string | null }> {
  const db = await getDb();
  const stations = await db.select({ id: schema.printStations.id }).from(schema.printStations).where(and(eq(schema.printStations.driver, "bridge"), eq(schema.printStations.enabled, true)));
  if (!stations.length) return { used: false, online: false, waiting: 0, lastSeenAt: null };
  const state = await getBridgeState();
  const online = !!state.lastSeenAt && now - Date.parse(state.lastSeenAt) < ONLINE_MS;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.printJobs)
    .where(
      and(
        inArray(
          schema.printJobs.stationId,
          stations.map((s) => s.id),
        ),
        or(eq(schema.printJobs.status, "queued"), eq(schema.printJobs.status, "printing")),
        lt(schema.printJobs.createdAt, new Date(now - 20_000)),
      ),
    );
  return { used: true, online, waiting: n, lastSeenAt: state.lastSeenAt };
}
