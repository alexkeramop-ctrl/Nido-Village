"use server";
import { revalidatePath } from "next/cache";
import { run } from "@/server/action";
import { requireRole } from "@/server/auth";
import { upsertVatRate } from "@/server/services/catalog";
import { saveSettings } from "@/server/services/settings";
import { upsertRegister } from "@/server/services/registers";

export async function saveSettingsAction(input: {
  venueName: string;
  vatNumber: string;
  taxOffice: string;
  address: string;
  phone: string;
  email: string;
  courses: number;
}) {
  return run(async () => {
    await requireRole("admin");
    if (!input.venueName.trim()) throw new Error("Απαιτείται επωνυμία");
    const email = String(input.email ?? "").trim().slice(0, 120);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error("Μη έγκυρο email");
    const courses = Math.min(5, Math.max(1, Math.round(input.courses)));
    await saveSettings({
      venueName: input.venueName.trim(),
      vatNumber: input.vatNumber.trim(),
      taxOffice: input.taxOffice.trim(),
      address: input.address.trim(),
      phone: input.phone.trim(),
      email,
      courses,
    });
    revalidatePath("/admin/settings");
    revalidatePath("/order");
  });
}

export async function saveRegisterAction(input: { id?: number; name: string; sort?: number; active: boolean; areaId?: number | null; receiptStationId?: number | null; categoryIds?: number[] }) {
  return run(async () => {
    const user = await requireRole("admin");
    const idOrNull = (v: number | null | undefined) => (v === undefined ? undefined : Number.isInteger(v) && Number(v) > 0 ? Number(v) : null);
    await upsertRegister(
      {
        id: input.id,
        name: String(input.name ?? ""),
        sort: Number.isFinite(input.sort) ? input.sort : undefined,
        active: !!input.active,
        areaId: idOrNull(input.areaId),
        receiptStationId: idOrNull(input.receiptStationId),
        categoryIds: Array.isArray(input.categoryIds) ? input.categoryIds.slice(0, 100).map(Number) : undefined,
      },
      user.id,
    );
    revalidatePath("/admin/settings");
    revalidatePath("/cashier");
  });
}

export async function saveVatRateAction(input: { id?: number; name: string; ratePct: string; mydataCategory: number | null; active: boolean }) {
  return run(async () => {
    await requireRole("admin");
    if (!input.name.trim()) throw new Error("Απαιτείται όνομα συντελεστή");
    const rate = Number(input.ratePct.replace(",", "."));
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error("Μη έγκυρος συντελεστής (0–100)");
    await upsertVatRate({ id: input.id, name: input.name.trim(), ratePct: String(rate), mydataCategory: input.mydataCategory, active: input.active });
    revalidatePath("/admin/settings");
    revalidatePath("/admin/menu");
  });
}

/** Έλεγχος σύνδεσης με τη Wrapp (πάροχος αποδείξεων myDATA). Μόνο ανάγνωση: δεν εκδίδει τίποτα. */
export async function checkWrappAction() {
  return run(async () => {
    await requireRole("admin");
    const { wrappConnectionCheck } = await import("@/server/fiscal/wrapp");
    return wrappConnectionCheck();
  });
}

/** Ρυθμίσεις έκδοσης αποδείξεων μέσω Wrapp (βιβλία, υποκατάστημα, χαρακτηρισμός, ενεργοποίηση). */
export async function saveWrappSettingsAction(input: {
  enabled: boolean;
  receiptBookId: string | null;
  creditBookId: string | null;
  branchId: string | null;
  classificationCategory: string;
  invoiceBookId?: string | null;
  invoiceType?: string | null;
}) {
  return run(async () => {
    const user = await requireRole("admin");
    const { saveWrappSettings } = await import("@/server/services/fiscal");
    const id = (v: unknown) => (typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : null);
    const saved = await saveWrappSettings({
      enabled: !!input.enabled,
      receiptBookId: id(input.receiptBookId),
      creditBookId: id(input.creditBookId),
      branchId: id(input.branchId),
      classificationCategory: input.classificationCategory as "category1_1" | "category1_2" | "category1_3",
      invoiceBookId: id(input.invoiceBookId),
      invoiceType: input.invoiceType === "1.1" || input.invoiceType === "2.1" ? input.invoiceType : null,
    });
    const { audit } = await import("@/server/audit");
    const { getDb } = await import("@/db");
    await audit(await getDb(), user.id, "wrapp_settings", "settings", null, saved);
    revalidatePath("/admin/settings");
    revalidatePath("/cashier");
    return saved;
  });
}

/** Δοκιμαστική απόδειξη 1,00 € στο δοκιμαστικό περιβάλλον της Wrapp. */
export async function testWrappReceiptAction() {
  return run(async () => {
    await requireRole("admin");
    const { issueTestReceipt } = await import("@/server/services/fiscal");
    return issueTestReceipt();
  });
}

/** Επανάληψη των αποδείξεων που δεν εκδόθηκαν (όσες εκδοθούν τυπώνονται). */
export async function retryReceiptsAction() {
  return run(async () => {
    await requireRole("admin");
    const { retryReceiptsAndPrint } = await import("@/server/services/billing");
    const r = await retryReceiptsAndPrint(20, 0);
    revalidatePath("/admin/settings");
    return r;
  });
}

/** Ανέβασμα της εικόνας QR IRIS (FormData: file). Έως 1MB, μόνο εικόνα. */
export async function uploadIrisQrAction(formData: FormData) {
  return run(async () => {
    await requireRole("admin");
    const file = formData.get("file") as File | null;
    if (!file || typeof file === "string" || !file.size) throw new Error("Επίλεξε μια εικόνα");
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Η εικόνα πρέπει να είναι PNG, JPG ή WEBP");
    if (file.size > 1024 * 1024) throw new Error("Η εικόνα πρέπει να είναι έως 1MB");
    const { saveAsset } = await import("@/server/services/assets");
    const asset = await saveAsset({ kind: "iris", mime: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
    await saveSettings({ irisQrAssetId: asset.id });
    revalidatePath("/admin/settings");
    revalidatePath("/cashier");
    return asset.id;
  });
}

export async function removeIrisQrAction() {
  return run(async () => {
    await requireRole("admin");
    await saveSettings({ irisQrAssetId: null });
    revalidatePath("/admin/settings");
    revalidatePath("/cashier");
  });
}

/** Χώρος του καταστήματος και το μπαρ του (για τα ροφήματα των ταμείων του χώρου). */
export async function saveAreaAction(input: { id?: number; name: string; sort?: number; active: boolean; barStationId: number | null }) {
  return run(async () => {
    await requireRole("admin");
    const { upsertArea } = await import("@/server/services/floor");
    const barStationId = Number.isInteger(input.barStationId) && Number(input.barStationId) > 0 ? Number(input.barStationId) : null;
    await upsertArea({ id: input.id, name: String(input.name ?? ""), sort: Number.isFinite(input.sort) ? input.sort : undefined, active: !!input.active, barStationId });
    revalidatePath("/admin/settings");
    revalidatePath("/cashier");
  });
}

/** Γρήγορο στήσιμο: κωδικοί για 2 ταμεία μπαρ + πάρκο, ταμείο «Πάρκο», κατηγορία «Εισιτήρια». Τα νέα PIN επιστρέφονται ΜΙΑ φορά. */
export async function setupTillCodesAction() {
  return run(async () => {
    const user = await requireRole("admin");
    const { setupTillCodes } = await import("@/server/services/setup");
    const r = await setupTillCodes(user.id);
    revalidatePath("/admin/settings");
    revalidatePath("/admin/staff");
    revalidatePath("/admin/menu");
    revalidatePath("/cashier");
    return r;
  });
}

/** Τι δοκιμαστικές πωλήσεις υπάρχουν (πριν από τη διαγραφή). */
export async function testSalesSummaryAction() {
  return run(async () => {
    await requireRole("admin");
    const { testSalesSummary } = await import("@/server/services/test-sales");
    return testSalesSummary();
  });
}

/** Διαγραφή ΟΛΩΝ των δοκιμαστικών πωλήσεων (μόνο διαχειριστής, μόνο χωρίς Wrapp σε κανονική λειτουργία). */
export async function wipeTestSalesAction(confirm: string) {
  return run(async () => {
    const me = await requireRole("admin");
    const { wipeTestSales } = await import("@/server/services/test-sales");
    const r = await wipeTestSales(me.id, String(confirm ?? ""));
    for (const p of ["/admin", "/admin/reports", "/admin/registers", "/admin/finance", "/admin/customers", "/admin/inventory", "/admin/settings", "/cashier"]) revalidatePath(p);
    return r;
  });
}
