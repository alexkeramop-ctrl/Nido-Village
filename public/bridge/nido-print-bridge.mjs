#!/usr/bin/env node
// Nido Village – Γέφυρα εκτύπωσης (τρέχει σε έναν υπολογιστή/Raspberry Pi στο μαγαζί, πάντα ανοιχτό).
// Παίρνει τις εκτυπώσεις από το online ταμείο και τις στέλνει στους θερμικούς εκτυπωτές του δικτύου (θύρα 9100).
// Χρειάζεται μόνο Node.js 18+ (χωρίς άλλα πακέτα).
//
//   NIDO_BRIDGE_KEY=nidob_... node nido-print-bridge.mjs
//   (προαιρετικά NIDO_URL=https://pos.nidovillage.gr)
//
// Το κλειδί βγαίνει από: Διαχείριση → Εκτυπωτές → Γέφυρα εκτύπωσης → «Νέο κλειδί».
import net from "node:net";
import os from "node:os";

const VERSION = "1.0.0";
const URL_BASE = (process.env.NIDO_URL || "https://pos.nidovillage.gr").replace(/\/+$/, "");
const KEY = (process.env.NIDO_BRIDGE_KEY || process.argv[2] || "").trim();
const PRINT_TIMEOUT_MS = Number(process.env.NIDO_PRINT_TIMEOUT_MS || 10000);
const WAIT_S = Number(process.env.NIDO_WAIT_S || 20);

const log = (...a) => console.log(new Date().toLocaleTimeString("el-GR", { hour12: false }), ...a);

if (!KEY) {
  console.error("Λείπει το κλειδί: NIDO_BRIDGE_KEY=nidob_... node nido-print-bridge.mjs");
  process.exit(1);
}

/** Στέλνει τα bytes ESC/POS στον εκτυπωτή (TCP, συνήθως θύρα 9100). */
function sendTcp(host, port, bytes) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(PRINT_TIMEOUT_MS, () => finish(new Error(`Ο εκτυπωτής ${host}:${port} δεν απάντησε`)));
    socket.once("error", (e) => finish(new Error(`${host}:${port}: ${e.code || e.message}`)));
    socket.connect(port, host, () => socket.write(bytes, (e) => (e ? finish(e) : socket.end(() => finish()))));
  });
}

let results = [];
let backoff = 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

log(`Γέφυρα εκτύπωσης Nido v${VERSION} → ${URL_BASE}`);
for (;;) {
  let res;
  try {
    res = await fetch(`${URL_BASE}/api/print-bridge/poll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ agent: { version: VERSION, host: os.hostname() }, results, wait: WAIT_S }),
      signal: AbortSignal.timeout((WAIT_S + 30) * 1000),
    });
  } catch (e) {
    log(`Δεν υπάρχει σύνδεση με ${URL_BASE} (${e.cause?.code || e.message}). Νέα προσπάθεια σε ${backoff / 1000}″.`);
    await sleep(backoff);
    backoff = Math.min(backoff * 2, 30000);
    continue;
  }
  if (res.status === 401) {
    log("Λάθος ή ανενεργό κλειδί γέφυρας. Βγάλε νέο από τη Διαχείριση → Εκτυπωτές. Νέα προσπάθεια σε 60″.");
    await sleep(60000);
    continue;
  }
  if (!res.ok) {
    log(`Ο server απάντησε ${res.status}. Νέα προσπάθεια σε ${backoff / 1000}″.`);
    await sleep(backoff);
    backoff = Math.min(backoff * 2, 30000);
    continue;
  }
  backoff = 2000;
  results = []; // παραδόθηκαν μαζί με αυτό το αίτημα
  const { jobs = [] } = await res.json().catch(() => ({}));
  for (const job of jobs) {
    try {
      await sendTcp(job.host, job.port, Buffer.from(job.bytes, "base64"));
      results.push({ id: job.id, ok: true });
      log(`✓ #${job.id} ${job.stationName} (${job.host})`);
    } catch (e) {
      results.push({ id: job.id, ok: false, error: e.message });
      log(`✗ #${job.id} ${job.stationName}: ${e.message}`);
    }
  }
}
