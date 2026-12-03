"use server";
import { upsertInvoiceParty, type InvoiceParty, type InvoicePartyInput } from "@/server/services/invoice-parties";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { requireRole } from "@/server/auth";
import { run, type ActionResult } from "@/server/action";
import { REGISTER_COOKIE } from "@/server/register-cookie";
import { assertRegisterAllowed, assertShiftAllowed, boundRegisterId } from "@/server/services/device-register";
import type { EmployeeRole } from "@/db/schema";
import type { TenderInput } from "@/lib/tender";
import type { CartLine } from "@/server/services/ordering";
import { markPickedUp } from "@/server/services/public-order";
import { closeRegisterShift, listRegisters, openRegisterShift, setShiftQr, toShiftDto, type ShiftDto, type ShiftQr } from "@/server/services/registers";
import { deliveryOrder, payOrderAtTill, quickSale, type DeliveryInput, type PayOrderInput, type QuickSaleInput, type SaleDiscount, type SaleResult } from "@/server/services/till";
import { customerCard, upsertCustomer, type CustomerCard, type CustomerInput } from "@/server/services/customers";

const ROLES: EmployeeRole[] = ["cashier", "manager", "admin"];
const MAX_LINES = 60;
const MAX_QTY = 99;

const posInt = (v: unknown): number => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};
const cents = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000_00) throw new Error("Μη έγκυρο ποσό");
  return n;
};

/* ------------------------------ Ταμείο & βάρδια ------------------------------ */

/** Η συσκευή «δένεται» με ένα ταμείο (cookie 1 έτους). null = αλλαγή ταμείου. Ξαναφορτώνει σκόπιμα τη σελίδα. */
export async function selectRegisterAction(registerId: number | null): Promise<ActionResult> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    if (await boundRegisterId(user.id)) throw new Error("Αυτός ο κωδικός ανοίγει μόνο το δικό του ταμείο.");
    const store = await cookies();
    if (registerId === null) {
      store.delete(REGISTER_COOKIE);
    } else {
      const id = posInt(registerId);
      const register = (await listRegisters()).find((r) => r.id === id);
      if (!register) throw new Error("Το ταμείο δεν βρέθηκε ή είναι απενεργοποιημένο");
      const proto = ((await headers()).get("x-forwarded-proto") ?? "").split(",")[0].trim();
      store.set(REGISTER_COOKIE, String(id), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 365 * 24 * 3600, secure: proto === "https" });
    }
    revalidatePath("/cashier");
    return undefined;
  });
}

/** Μόνο τα πεδία που περιμένουμε από τον browser. */
function cleanQrInput(qr: ShiftQr | null | undefined): ShiftQr | undefined {
  if (!qr) return undefined;
  return { areaIds: Array.isArray(qr.areaIds) ? qr.areaIds.slice(0, 50).map(Number) : [], takeaway: Boolean(qr.takeaway) };
}

export async function openShiftAction(registerId: number, openingFloatCents: number, qr?: ShiftQr | null): Promise<ActionResult<{ id: number }>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    await assertRegisterAllowed(user.id, posInt(registerId));
    const row = await openRegisterShift(posInt(registerId), cents(openingFloatCents), user.id, cleanQrInput(qr));
    revalidatePath("/cashier");
    return { id: row.id };
  });
}

/** Αλλαγή μέσα στη βάρδια: από ποιους χώρους δέχεται παραγγελίες QR αυτό το ταμείο. */
export async function setShiftQrAction(cashSessionId: number, qr: ShiftQr): Promise<ActionResult<ShiftQr>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    await assertShiftAllowed(user.id, posInt(cashSessionId));
    const clean = cleanQrInput(qr);
    if (!clean) throw new Error("Δεν επιλέχθηκε τίποτα");
    return setShiftQr(posInt(cashSessionId), clean, user.id);
  });
}

/**
 * Κλείσιμο ταμείου. Επιστρέφει την τελική σύνοψη για την οθόνη/εκτύπωση. Δεν ξαναφορτώνει τη σελίδα:
 * ο ταμίας βλέπει πρώτα το αποτέλεσμα (διαφορά) και η σελίδα ανανεώνεται όταν πατήσει «Τέλος».
 */
export async function closeShiftAction(cashSessionId: number, countedCashCents: number, notes?: string): Promise<ActionResult<ShiftDto>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    await assertShiftAllowed(user.id, posInt(cashSessionId));
    const summary = await closeRegisterShift(posInt(cashSessionId), cents(countedCashCents), user.id, notes ? String(notes).slice(0, 300) : null);
    return toShiftDto(summary);
  });
}

/* ------------------------------ Γρήγορη πώληση ------------------------------ */

function cleanLines(raw: unknown): CartLine[] {
  const lines = Array.isArray(raw) ? raw : [];
  if (lines.length > MAX_LINES) throw new Error("Πάρα πολλά είδη σε μία πώληση");
  return lines.map((l: Partial<CartLine> | null) => ({
    productId: posInt(l?.productId),
    qty: Math.min(MAX_QTY, Math.max(0, Math.round(Number(l?.qty) || 0))),
    modifierIds: Array.isArray(l?.modifierIds) ? l.modifierIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20) : [],
    notes: l?.notes ? String(l.notes).trim().slice(0, 120) : null,
    course: 1,
  }));
}

function cleanTender(t: Partial<TenderInput> | null | undefined): TenderInput {
  return {
    cashCents: cents(t?.cashCents ?? 0),
    cardCents: cents(t?.cardCents ?? 0),
    irisCents: cents(t?.irisCents ?? 0),
    tenderedCashCents: t?.tenderedCashCents === null || t?.tenderedCashCents === undefined ? null : cents(t.tenderedCashCents),
  };
}

function cleanDiscount(d: Partial<SaleDiscount> | null | undefined): SaleDiscount | null {
  if (!d) return null;
  return { cents: cents(d.cents ?? 0), reason: String(d.reason ?? "").trim().slice(0, 120) };
}

function cleanBuzzer(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new Error("Ο βομβητής πρέπει να είναι αριθμός από 1 έως 999");
  return n;
}

/**
 * Η πώληση του ταμείου: ΜΙΑ κλήση, μία συναλλαγή στη βάση.
 * Σκόπιμα ΧΩΡΙΣ revalidatePath / cookies / redirect: αλλιώς το Next ξαναφορτώνει όλη τη σελίδα (και τον κατάλογο)
 * μετά από κάθε πώληση και το ταμείο «κολλάει». Η οθόνη ενημερώνεται από το αποτέλεσμα.
 */
export async function quickSaleAction(input: QuickSaleInput): Promise<ActionResult<SaleResult>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    await assertShiftAllowed(user.id, posInt(input?.cashSessionId));
    return quickSale(
      {
        cashSessionId: posInt(input?.cashSessionId),
        clientRef: String(input?.clientRef ?? "").slice(0, 64),
        buzzerNo: cleanBuzzer(input?.buzzerNo),
        customerName: input?.customerName ? String(input.customerName).trim().slice(0, 40) : null,
        notes: input?.notes ? String(input.notes).trim().slice(0, 200) : null,
        lines: cleanLines(input?.lines),
        discount: cleanDiscount(input?.discount),
        tender: cleanTender(input?.tender),
        expectedTotalCents: Number.isInteger(input?.expectedTotalCents) && Number(input.expectedTotalCents) >= 0 ? Number(input.expectedTotalCents) : null,
        customerId: posInt(input?.customerId) || null,
        redeemReward: input?.redeemReward === true,
        invoicePartyId: posInt(input?.invoicePartyId) || null,
      },
      user,
      { deferFiscal: true },
    );
  });
}

/** Delivery με τηλέφωνο: στέλνεται τώρα στην κουζίνα, πληρώνεται κατά την παράδοση (από τα «Προς πληρωμή»). */
export async function deliveryOrderAction(input: DeliveryInput): Promise<ActionResult<{ sessionId: number; totalCents: number; duplicate: boolean }>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    await assertShiftAllowed(user.id, posInt(input?.cashSessionId));
    const r = await deliveryOrder(
      {
        cashSessionId: posInt(input?.cashSessionId),
        clientRef: String(input?.clientRef ?? "").slice(0, 64),
        customerId: posInt(input?.customerId),
        address: String(input?.address ?? ""),
        lines: cleanLines(input?.lines),
        notes: input?.notes ? String(input.notes).trim().slice(0, 200) : null,
        expectedTotalCents: Number.isInteger(input?.expectedTotalCents) && Number(input.expectedTotalCents) >= 0 ? Number(input.expectedTotalCents) : null,
      },
      user,
    );
    return r;
  });
}

/** Νέος πελάτης ή αλλαγή στοιχείων από το ταμείο. Επιστρέφει την καρτέλα του. */
export async function saveCustomerTillAction(input: CustomerInput): Promise<ActionResult<CustomerCard>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    const row = await upsertCustomer(
      {
        id: posInt(input?.id) || undefined,
        name: String(input?.name ?? ""),
        phone: String(input?.phone ?? ""),
        email: input?.email ? String(input.email) : null,
        address: input?.address === undefined ? undefined : String(input.address ?? ""),
        kids: Array.isArray(input?.kids) ? input.kids : undefined,
        marketingConsent: input?.marketingConsent === true,
      },
      user.id,
    );
    if (!row.phone) throw new Error("Για την κάρτα χρειάζεται κινητό");
    const card = await customerCard(row.id);
    if (!card) throw new Error("Ο πελάτης δεν βρέθηκε");
    return card;
  });
}

/** Πληρωμή παραγγελίας QR (ή παλιού ανοιχτού λογαριασμού) στο ταμείο, με βομβητή. Επίσης χωρίς ανανέωση σελίδας. */
export async function payOrderAtTillAction(input: PayOrderInput): Promise<ActionResult<SaleResult>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    await assertShiftAllowed(user.id, posInt(input?.cashSessionId));
    return payOrderAtTill(
      {
        sessionId: posInt(input?.sessionId),
        cashSessionId: posInt(input?.cashSessionId),
        buzzerNo: cleanBuzzer(input?.buzzerNo),
        discount: cleanDiscount(input?.discount),
        tender: cleanTender(input?.tender),
        invoicePartyId: posInt(input?.invoicePartyId) || null,
      },
      user,
      { deferFiscal: true },
    );
  });
}

/** Πελάτης τιμολογίου (επιχείρηση με ΑΦΜ): αποθήκευση από το ταμείο. */
export async function saveInvoicePartyTillAction(input: InvoicePartyInput): Promise<ActionResult<InvoiceParty>> {
  return run(async () => {
    const user = await requireRole(...ROLES);
    return upsertInvoiceParty(
      {
        vat: String(input?.vat ?? ""),
        name: String(input?.name ?? ""),
        street: String(input?.street ?? ""),
        number: String(input?.number ?? ""),
        city: String(input?.city ?? ""),
        postalCode: String(input?.postalCode ?? ""),
        email: input?.email ? String(input.email) : null,
      },
      user.id,
    );
  });
}

// Η ανανέωση στο παρασκήνιο (εκκρεμείς, σύνολα βάρδιας, εξαντλημένα) γίνεται με GET /api/till και όχι με action,
// γιατί το Next εκτελεί τα actions ένα-ένα και μια ανανέωση δεν πρέπει να καθυστερεί την επόμενη πώληση.

/** Ο πελάτης παρέλαβε (επέστρεψε τον βομβητή). Χωρίς ανανέωση σελίδας: το ταμείο ξαναρωτά μόνο του. */
export async function handedOverAction(sessionId: number): Promise<ActionResult> {
  return run(async () => {
    await requireRole(...ROLES);
    if (!posInt(sessionId)) throw new Error("Μη έγκυρη παραγγελία");
    await markPickedUp(sessionId);
    return undefined;
  });
}

/** Ο ταμίας ξαναστέλνει τις αποδείξεις που δεν εκδόθηκαν (π.χ. μετά από διακοπή ιντερνέτ). Όσες εκδοθούν τυπώνονται. */
export async function retryReceiptsTillAction(): Promise<ActionResult<{ tried: number; issued: number }>> {
  return run(async () => {
    await requireRole(...ROLES);
    const { retryReceiptsAndPrint } = await import("@/server/services/billing");
    return retryReceiptsAndPrint(10, 0);
  });
}
