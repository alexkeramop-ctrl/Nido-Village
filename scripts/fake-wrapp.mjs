// Ψεύτικη Wrapp ΜΟΝΟ για δοκιμές e2e στον υπολογιστή: φορτώνεται πριν από τον server με
//   NODE_OPTIONS="--import ./scripts/fake-wrapp.mjs" FAKE_WRAPP=1 WRAPP_API_KEY=x WRAPP_EMAIL=x WRAPP_ENV=staging npm start
// και απαντά στα αιτήματα προς staging.wrapp.ai (σύνδεση, βιβλία, αναζήτηση ΑΦΜ, έκδοση παραστατικών).
// Χωρίς FAKE_WRAPP=1 δεν κάνει τίποτα. Τα σώματα των παραστατικών γράφονται στο FAKE_WRAPP_LOG (ένα JSON ανά γραμμή).
import fs from "node:fs";

if (process.env.FAKE_WRAPP === "1") {
  const real = globalThis.fetch;
  const log = process.env.FAKE_WRAPP_LOG;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const invoices = new Map();
  let num = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://staging.wrapp.ai/")) return real(input, init);
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    const method = init.method ?? "GET";
    if (path === "/login") return json({ data: { attributes: { jwt: "fake-jwt" } } });
    if (path === "/tenant_details") return json({ email: "demo@example.com", plan_name: "Plus", issue_invoice_status: true, billing: { status: "active" } });
    if (path === "/branches") return json([]);
    if (path === "/pos_devices") return json([]);
    if (path === "/billing_books")
      return json([
        { id: "bb-111", name: "Αποδείξεις", series: "ΑΛΠ", invoice_type_code: "11.1", number: 0 },
        { id: "bb-114", name: "Πιστωτικά", series: "ΠΛ", invoice_type_code: "11.4", number: 0 },
        { id: "bb-11", name: "Τιμολόγια πώλησης", series: "ΤΠ", invoice_type_code: "1.1", number: 0 },
      ]);
    if (path === "/vat_search") {
      if (u.searchParams.get("vat") === "094019245") return json({ vat_no: "094019245", name: "ΚΑΦΕ ΔΟΚΙΜΗ ΙΚΕ", city: "ΘΕΡΜΗ", address: "ΕΘΝΙΚΗΣ ΑΝΤΙΣΤΑΣΕΩΣ", postal_code: "57001", street_number: "5" });
      return json({ errors: [{ title: "Vat not found" }] }, 404);
    }
    if (path === "/invoices" && method === "POST") {
      const body = JSON.parse(String(init.body));
      if (log) fs.appendFileSync(log, JSON.stringify(body) + "\n");
      num++;
      const inv = { id: `w-${num}`, status: "issued", my_data_mark: `4000${num}`, my_data_uid: `UID${num}`, my_data_qr_url: `https://wrapp.ai/customer_portal/w-${num}`, series: body.invoice_type_code === "11.1" ? "ΑΛΠ" : "ΤΠ", num, external_id: body.external_id };
      invoices.set(String(body.external_id).toLowerCase(), inv);
      return json(inv, 201);
    }
    const m = path.match(/^\/invoices\/(.+)$/);
    if (m) {
      const found = invoices.get(decodeURIComponent(m[1]).toLowerCase());
      return found ? json(found) : json({ errors: [{ title: "Record not found" }] }, 404);
    }
    return json({ errors: [{ title: "Not found" }] }, 404);
  };
  console.log("[fake-wrapp] ενεργή (μόνο για δοκιμές)");
}
