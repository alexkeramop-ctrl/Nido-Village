// E2E: γέφυρα εκτύπωσης με ψεύτικο εκτυπωτή δικτύου.
//  1. Διαχείριση → Εκτυπωτές: νέο κλειδί γέφυρας, ο σταθμός «Κουζίνα» γίνεται «Γέφυρα» → 127.0.0.1:<θύρα ψεύτικου εκτυπωτή>.
//  2. Χωρίς γέφυρα: δοκιμαστική εκτύπωση μένει σε αναμονή και το ταμείο δείχνει «Δεν τυπώνει».
//  3. Ξεκινά το πραγματικό public/bridge/nido-print-bridge.mjs: η εκτύπωση φτάνει στον «εκτυπωτή» (ESC/POS) και γίνεται «Ολοκληρώθηκε».
//  4. Πώληση στο ταμείο (Classic Burger): το δελτίο κουζίνας τυπώνεται μέσω γέφυρας σε λίγα δευτερόλεπτα.
// Χρήση (ΚΑΘΑΡΗ βάση demo):  BASE=http://localhost:3103 OUT=screenshots node scripts/e2e-bridge.mjs
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3103";
const OUT = process.env.OUT ?? "screenshots";
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const fail = (m) => {
  errors.push(m);
  console.log(`  ✗ ${m}`);
};

// Ψεύτικος θερμικός εκτυπωτής: κρατά ό,τι του στέλνουν.
const received = [];
const printer = net.createServer((sock) => {
  const chunks = [];
  sock.on("data", (d) => chunks.push(d));
  sock.on("end", () => received.push(Buffer.concat(chunks)));
});
await new Promise((r) => printer.listen(0, "127.0.0.1", r));
const PORT = printer.address().port;
const waitFor = async (pred, ms, label) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  fail(label);
  return false;
};

const browser = await chromium.launch();
const page = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "el-GR", timezoneId: "Europe/Athens" });
  ctx.setDefaultTimeout(15000);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => fail(`pageerror: ${e.message}`));
  p.on("response", (r) => r.status() >= 500 && fail(`HTTP ${r.status()} ${new URL(r.url()).pathname}`));
  return p;
};
const hydrated = (p) => p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => Object.keys(b).some((k) => k.startsWith("__reactProps"))));
async function login(p, pin) {
  await p.goto(`${BASE}/login`);
  await hydrated(p);
  for (const d of pin) await p.getByRole("button", { name: d, exact: true }).click();
  await p.getByRole("button", { name: "Είσοδος" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

let agent = null;
const admin = await page();
const till = await page();
try {
  console.log("▶ Κλειδί γέφυρας και σταθμός «Κουζίνα» στη γέφυρα");
  await login(admin, "1234");
  await admin.goto(`${BASE}/admin/printers`);
  await hydrated(admin);
  await admin.getByTestId("bridge-new-key").click();
  const key = (await admin.getByTestId("bridge-key").innerText()).trim();
  if (!/^nidob_/.test(key)) fail("δεν εμφανίστηκε κλειδί γέφυρας");
  const row = admin.locator("tbody tr").filter({ has: admin.getByRole("cell", { name: "Κουζίνα", exact: true }) });
  await row.getByRole("button", { name: "Επεξεργασία" }).click();
  const m = admin.locator(".glass-modal").last();
  await m.locator('select[name="driver"]').selectOption("bridge");
  await m.locator('input[name="host"]').fill("127.0.0.1");
  await m.locator('input[name="port"]').fill(String(PORT));
  await m.getByRole("button", { name: "Αποθήκευση" }).click();
  await admin.getByText("Ο σταθμός ενημερώθηκε").waitFor();
  await admin.screenshot({ path: `${OUT}/bridge-1-admin.png`, fullPage: true });

  console.log("▶ Χωρίς γέφυρα: αναμονή και ειδοποίηση στο ταμείο");
  await row.getByRole("button", { name: "Δοκιμαστική εκτύπωση" }).click();
  await admin.waitForTimeout(1500);
  if (received.length) fail("τυπώθηκε χωρίς γέφυρα");
  await login(till, "2222");
  await till.goto(`${BASE}/cashier`);
  await hydrated(till);
  await till.getByRole("button", { name: /Ταμείο 1/ }).click();
  await till.getByText("Η βάρδια είναι κλειστή").waitFor();
  await hydrated(till);
  await till.getByPlaceholder("0,00").fill("50");
  await till.getByRole("button", { name: "Άνοιγμα βάρδιας · Ταμείο 1" }).click();
  const cats = till.getByRole("navigation", { name: "Κατηγορίες" });
  await cats.waitFor({ timeout: 20000 });
  await till.getByTestId("print-alert").waitFor({ timeout: 20000 }).catch(() => fail("το ταμείο δεν δείχνει ότι η γέφυρα δεν απαντά"));
  await till.screenshot({ path: `${OUT}/bridge-2-till-alert.png` });

  console.log("▶ Ξεκινά η γέφυρα");
  agent = spawn(process.execPath, ["public/bridge/nido-print-bridge.mjs"], { env: { ...process.env, NIDO_URL: BASE, NIDO_BRIDGE_KEY: key, NIDO_WAIT_S: "5" }, stdio: ["ignore", "pipe", "pipe"] });
  let agentLog = "";
  agent.stdout.on("data", (d) => (agentLog += d));
  agent.stderr.on("data", (d) => (agentLog += d));
  if (await waitFor(() => received.length >= 1, 20000, "η δοκιμαστική εκτύπωση δεν έφτασε στον εκτυπωτή μέσω γέφυρας")) {
    const b = received[0];
    if (b[0] !== 0x1b || b[1] !== 0x40) fail("ο εκτυπωτής δεν πήρε ESC/POS (ESC @)");
  }
  await admin.reload();
  await hydrated(admin);
  await admin.getByText("Συνδεδεμένη").first().waitFor({ timeout: 15000 }).catch(() => fail("η Διαχείριση δεν δείχνει τη γέφυρα συνδεδεμένη"));

  console.log("▶ Πώληση: δελτίο κουζίνας μέσω γέφυρας");
  const before = received.length;
  await cats.getByRole("button", { name: "Burger", exact: true }).click();
  await till.getByRole("region", { name: "Είδη" }).getByRole("button", { name: /^Classic Burger, / }).click();
  const mod = till.locator(".glass-modal").last();
  if (await mod.isVisible().catch(() => false)) await mod.getByRole("button", { name: /^Προσθήκη/ }).click();
  const cart = till.getByRole("complementary", { name: "Καλάθι" });
  await cart.getByRole("button", { name: /^Πληρωμή / }).click();
  await cart.getByRole("button", { name: "Ολοκλήρωση" }).click();
  const t0 = Date.now();
  if (await waitFor(() => received.length > before, 20000, "το δελτίο κουζίνας δεν τυπώθηκε μέσω γέφυρας")) {
    console.log(`  δελτίο κουζίνας σε ${((Date.now() - t0) / 1000).toFixed(1)}″`);
    if (!received.slice(before).some((b) => b.includes(Buffer.from("BURGER")) || b.length > 100)) fail("το δελτίο δεν μοιάζει με δελτίο κουζίνας");
  }
  await till.waitForTimeout(12000); // ανανέωση ταμείου (~10″)
  if (await till.getByTestId("print-alert").isVisible().catch(() => false)) fail("η ειδοποίηση εκτύπωσης έμεινε ενώ η γέφυρα δουλεύει");
  await till.screenshot({ path: `${OUT}/bridge-3-till-ok.png` });
  console.log(agentLog.trim().split("\n").slice(-4).map((l) => `  [γέφυρα] ${l}`).join("\n"));
} catch (e) {
  fail(`διακοπή: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  await till.screenshot({ path: `${OUT}/bridge-error-till.png`, fullPage: true }).catch(() => {});
  await admin.screenshot({ path: `${OUT}/bridge-error-admin.png`, fullPage: true }).catch(() => {});
}
agent?.kill();
printer.close();
await browser.close();
if (errors.length) {
  console.log(`\n${errors.length} πρόβλημα(τα):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log("BRIDGE OK");
