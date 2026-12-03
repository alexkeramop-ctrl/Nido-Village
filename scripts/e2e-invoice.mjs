// E2E: τιμολόγιο σε επιχείρηση από το ταμείο, με ψεύτικη Wrapp (scripts/fake-wrapp.mjs).
//  1. Διαχείριση → Ρυθμίσεις → Wrapp: έλεγχος σύνδεσης, βιβλίο 11.1 και βιβλίο τιμολογίων 1.1, ενεργοποίηση.
//  2. Ταμείο: πώληση → «Τιμολόγιο (με ΑΦΜ)» → ΑΦΜ 094019245 → στοιχεία από το μητρώο → email → Κάρτα → Ολοκλήρωση.
//  3. Η Wrapp πήρε τιμολόγιο 1.1 με αγοραστή/email· στη Διαχείριση φαίνεται «Τιμολόγιο 1.1 · ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ».
//  4. Δεύτερη πώληση χωρίς τιμολόγιο → απόδειξη 11.1 (η επιλογή δεν «κολλάει» από την προηγούμενη).
// Χρήση (ΚΑΘΑΡΗ βάση demo):
//   FAKE_WRAPP=1 FAKE_WRAPP_LOG=/tmp/wrapp.log WRAPP_API_KEY=x WRAPP_EMAIL=x WRAPP_ENV=staging \
//   NODE_OPTIONS="--import ./scripts/fake-wrapp.mjs" NEXT_DIST_DIR=.next-c PGLITE_DIR=$(mktemp -d) PORT=3103 npm start
//   BASE=http://localhost:3103 FAKE_WRAPP_LOG=/tmp/wrapp.log OUT=screenshots node scripts/e2e-invoice.mjs
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3103";
const OUT = process.env.OUT ?? "screenshots";
const LOG = process.env.FAKE_WRAPP_LOG;
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const fail = (m) => {
  errors.push(m);
  console.log(`  ✗ ${m}`);
};
const browser = await chromium.launch();

async function device() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "el-GR", timezoneId: "Europe/Athens" });
  ctx.setDefaultTimeout(15000);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => fail(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && fail(`console: ${m.text()}`));
  page.on("response", (r) => r.status() >= 500 && fail(`HTTP ${r.status()} ${new URL(r.url()).pathname}`));
  return page;
}
async function hydrated(page) {
  await page.waitForFunction(() => {
    const b = document.querySelector("button");
    return !b || Object.keys(b).some((k) => k.startsWith("__reactProps"));
  });
}
async function login(page, pin) {
  await page.goto(`${BASE}/login`);
  await hydrated(page);
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Είσοδος" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}
const posts = () => (LOG && fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const admin = await device();
const till = await device();
try {
  console.log("▶ Ρυθμίσεις Wrapp με βιβλίο τιμολογίων");
  await login(admin, "1234");
  await admin.goto(`${BASE}/admin/settings`);
  await hydrated(admin);
  await admin.getByTestId("wrapp-check").click();
  await admin.getByTestId("wrapp-result").waitFor();
  await admin.getByTestId("wrapp-book-111").selectOption("bb-111");
  await admin.getByTestId("wrapp-book-invoice").selectOption("bb-11");
  await admin.getByText("Έκδοση απόδειξης σε κάθε πληρωμή στο ταμείο").click();
  await admin.getByTestId("wrapp-save").click();
  await admin.getByText("Η έκδοση αποδείξεων ενεργοποιήθηκε").waitFor();
  await admin.screenshot({ path: `${OUT}/inv-1-settings.png`, fullPage: true });

  console.log("▶ Ταμείο: πώληση με τιμολόγιο");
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
  await hydrated(till);
  await cats.getByRole("button", { name: "Αναψυκτικά", exact: true }).click();
  await till.getByRole("region", { name: "Είδη" }).getByRole("button", { name: /^Coca-Cola 330ml, / }).click();
  const cart = till.getByRole("complementary", { name: "Καλάθι" });
  await cart.getByRole("button", { name: /^Πληρωμή / }).click();
  // Χωρίς Μοιρασμένη (Wrapp), με κουμπί τιμολογίου
  if (await cart.getByRole("button", { name: "Μοιρασμένη" }).count()) fail("με Wrapp εμφανίζεται «Μοιρασμένη»");
  await cart.getByTestId("invoice-toggle").click();
  const m = till.locator(".glass-modal").last();
  await m.getByTestId("inv-search").fill("094019246");
  await m.getByText("Μη έγκυρος ΑΦΜ").waitFor();
  await m.getByTestId("inv-search").fill("094019245");
  await m.getByTestId("inv-lookup").click();
  await m.getByTestId("inv-name").waitFor();
  if ((await m.getByTestId("inv-name").inputValue()) !== "ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ") fail("δεν ήρθε η επωνυμία από το μητρώο");
  if ((await m.getByTestId("inv-postalCode").inputValue()) !== "57001") fail("δεν ήρθε ο Τ.Κ. από το μητρώο");
  await m.getByTestId("inv-email").fill("logistirio@kafe-dokimi.gr");
  await till.screenshot({ path: `${OUT}/inv-2-buyer.png` });
  await m.getByTestId("inv-save").click();
  await cart.getByTestId("invoice-chosen").waitFor();
  const chosen = await cart.getByTestId("invoice-chosen").innerText();
  if (!/Τιμολόγιο Πώλησης/.test(chosen) || !chosen.includes("094019245")) fail(`λάθος επιλογή τιμολογίου: «${chosen}»`);
  await cart.getByRole("group", { name: "Τρόπος πληρωμής" }).getByRole("button", { name: "Κάρτα", exact: true }).click();
  await till.screenshot({ path: `${OUT}/inv-3-pay.png` });
  await cart.getByRole("button", { name: "Ολοκλήρωση" }).click();
  await cart.locator("[data-testid=last-sale]").waitFor();

  // Η έκδοση γίνεται στο παρασκήνιο: περιμένουμε την κλήση στη Wrapp.
  let inv = null;
  for (let i = 0; i < 40 && !inv; i++) {
    inv = posts().find((p) => p.invoice_type_code === "1.1") ?? null;
    if (!inv) await till.waitForTimeout(250);
  }
  if (!inv) fail("δεν στάλθηκε τιμολόγιο 1.1 στη Wrapp");
  else {
    const c = inv.counterpart ?? {};
    if (c.vat !== "094019245" || c.name !== "ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ" || c.postal_code !== "57001" || c.city !== "ΘΕΡΜΗ") fail(`λάθος αγοραστής: ${JSON.stringify(c)}`);
    if (JSON.stringify(inv.customer_emails) !== JSON.stringify(["logistirio@kafe-dokimi.gr"])) fail("δεν στάλθηκε email για το PDF");
    if (inv.payment_method_type !== 3) fail("ο τρόπος πληρωμής δεν είναι κάρτα (3)");
    if (inv.invoice_lines?.[0]?.classification_type !== "E3_561_001") fail("λάθος χαρακτηρισμός (θέλει E3_561_001)");
  }

  console.log("▶ Δεύτερη πώληση: απόδειξη 11.1");
  await cats.getByRole("button", { name: "Αναψυκτικά", exact: true }).click();
  await till.getByRole("region", { name: "Είδη" }).getByRole("button", { name: /^Coca-Cola 330ml, / }).click();
  await cart.getByRole("button", { name: /^Πληρωμή / }).click();
  if (await cart.getByTestId("invoice-chosen").count()) fail("η επιλογή τιμολογίου έμεινε από την προηγούμενη πώληση");
  await cart.getByRole("button", { name: "Ολοκλήρωση" }).click();
  let rec = null;
  for (let i = 0; i < 40 && !rec; i++) {
    rec = posts().find((p) => p.invoice_type_code === "11.1") ?? null;
    if (!rec) await till.waitForTimeout(250);
  }
  if (!rec) fail("δεν στάλθηκε απόδειξη 11.1");
  else if (rec.counterpart) fail("η απόδειξη 11.1 έχει αγοραστή");

  console.log("▶ Διαχείριση: λίστα παραστατικών");
  await admin.goto(`${BASE}/admin/settings`);
  await hydrated(admin);
  await admin.getByText("Τιμολόγιο 1.1 · ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ · ΑΦΜ 094019245").waitFor();
  await admin.screenshot({ path: `${OUT}/inv-4-admin.png`, fullPage: true });
} catch (e) {
  fail(`διακοπή: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  await till.screenshot({ path: `${OUT}/inv-error-till.png`, fullPage: true }).catch(() => {});
  await admin.screenshot({ path: `${OUT}/inv-error-admin.png`, fullPage: true }).catch(() => {});
}
await browser.close();
if (errors.length) {
  console.log(`\n${errors.length} πρόβλημα(τα):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log("INVOICE OK");
