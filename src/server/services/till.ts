/**
 * Ταμείο self-service (χωρίς σερβιτόρους).
 *  - quickSale: παραγγελία + αποστολή σε κουζίνα/μπαρ + πληρωμή + κλείσιμο σε ΜΙΑ συναλλαγή της βάσης.
 *    Αν αποτύχει οτιδήποτε δεν μένει ούτε πληρωμένη-αλλά-άσταλτη ούτε σταλμένη-αλλά-απλήρωτη παραγγελία.
 *  - payOrderAtTill: πληρωμή παραγγελίας QR (ή παλιού ανοιχτού λογαριασμού) στο ταμείο, με βομβητή.
 *  - Κάθε πληρωμή χρεώνεται στη βάρδια του ταμείου όπου έγινε.
 */
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { DbLike } from "@/server/audit";
import { isWorker, runAfterResponse } from "@/server/cf";
import { emit } from "@/server/events";
import { isUniqueViolation } from "@/server/util";
import { planTender, type TenderInput } from "@/lib/tender";
import type { EmployeeRole, PaymentMethod } from "@/db/schema";
import { enqueueMany } from "@/server/printing/queue";
import { buzzerSlip, deliverySlip, entryTicket } from "@/server/printing/templates";
import { getSettings } from "./settings";
import { closeSessionTx, computeTotals, insertPaymentsTx, issueReceiptForSession, lineTotalCents, retryReceiptsAndPrint } from "./billing";
import { fiscalActive, getWrappSettings, invoicesActive, openReceiptAlerts } from "./fiscal";
import { getInvoiceParty, touchInvoiceParty, type InvoiceParty } from "./invoice-parties";
import { TILL_TYPE_LABEL, loadRoundContext, recordOrderSlip, resolveLines, sendRoundTx, type CartLine, type ResolvedLine } from "./ordering";
import { getLoyaltySettings, recordPurchaseTx, redeemRewardTx, rewardCategoryIds } from "./customers";
import { rewardLineIndex } from "@/lib/loyalty";
import { listReadyForPickup, statusOf } from "./public-order";
import { getOpenShift, listRegisters, shiftSummary, toShiftDto } from "./registers";
import { athensDayStart, todayAthens } from "./reports";

export type TillEmployee = { id: number; name: string; role: EmployeeRole };
export type SaleDiscount = { cents: number; reason: string };

export type QuickSaleInput = {
  /** Η ανοιχτή βάρδια του ταμείου όπου γίνεται η πώληση. */
  cashSessionId: number;
  /** Κλειδί της συσκευής για αυτή την πώληση: δεύτερη αποστολή με το ίδιο κλειδί επιστρέφει την πρώτη πώληση. */
  clientRef: string;
  buzzerNo?: number | null;
  customerName?: string | null;
  lines: CartLine[];
  notes?: string | null;
  discount?: SaleDiscount | null;
  tender: TenderInput;
  /** Το σύνολο που έβλεπε ο ταμίας. Αν διαφέρει από τις τρέχουσες τιμές, η πώληση απορρίπτεται με σαφές μήνυμα. */
  expectedTotalCents?: number | null;
  /** Ο πελάτης της κάρτας (σφραγίδα, ιστορικό, «συνηθισμένα»). */
  customerId?: number | null;
  /** Εξαργύρωση δώρου κάρτας: το ακριβότερο επιλέξιμο τεμάχιο γίνεται δωρεάν (−Ν σφραγίδες). */
  redeemReward?: boolean;
  /** Τιμολόγιο αντί για απόδειξη: ο αγοραστής (επιχείρηση με ΑΦΜ). */
  invoicePartyId?: number | null;
};

export type LoyaltyResult = { customerName: string; stamped: boolean; stamps: number; stampsForReward: number; rewardRedeemed: boolean };

export type SaleResult = {
  sessionId: number;
  /** Πώς λέγεται η παραγγελία σε κουζίνα/πελάτη: «Βομβητής 12», όνομα ή #αριθμός. */
  displayNo: string;
  buzzerNo: number | null;
  totalCents: number;
  changeCents: number;
  payments: { method: PaymentMethod; amountCents: number }[];
  /** true όταν το ίδιο clientRef είχε ήδη καταχωρηθεί (δεν έγινε δεύτερη πώληση). */
  duplicate: boolean;
  loyalty?: LoyaltyResult | null;
};

export const CLIENT_REF_CONSTRAINT = "table_sessions_clientRef_unique";

export function canDiscount(role: EmployeeRole): boolean {
  return role === "manager" || role === "admin";
}

function normalizeBuzzer(v: number | null | undefined): number | null {
  if (v === null || v === undefined || (v as unknown) === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new Error("Ο βομβητής πρέπει να είναι αριθμός από 1 έως 999");
  return n;
}

function displayNoOf(s: { id: number; buzzerNo: number | null; pickupCode?: string | null; customerName: string | null; label?: string | null }): string {
  if (s.buzzerNo) return `Βομβητής ${s.buzzerNo}`;
  if (s.pickupCode) return `#${s.pickupCode}${s.customerName ? ` ${s.customerName}` : ""}`;
  return s.customerName || s.label || `#${s.id}`;
}

/** Το μπαρ του χώρου του ταμείου (εκεί τυπώνονται τα ροφήματα των πωλήσεών του). null = το μπαρ του είδους/κατηγορίας. */
/** Τα στοιχεία του ταμείου που αφορούν μια πώληση: μπαρ του χώρου, τι πουλά, εκτυπωτής αποδείξεων. */
async function registerInfoTx(tx: DbLike, registerId: number | null) {
  if (!registerId) return { bar: null, name: "Ταμείο", categoryIds: null as number[] | null, receiptStationId: null as number | null };
  const [r] = await tx
    .select({ bar: schema.areas.barStationId, name: schema.registers.name, categoryIds: schema.registers.categoryIds, receiptStationId: schema.registers.receiptStationId })
    .from(schema.registers)
    .leftJoin(schema.areas, eq(schema.areas.id, schema.registers.areaId))
    .where(eq(schema.registers.id, registerId));
  return { bar: r?.bar ?? null, name: r?.name ?? "Ταμείο", categoryIds: r?.categoryIds?.length ? r.categoryIds : null, receiptStationId: r?.receiptStationId ?? null };
}

/** Το ταμείο πουλά μόνο τις κατηγορίες του (π.χ. το «Πάρκο» μόνο εισιτήρια). */
function assertRegisterSells(info: { name: string; categoryIds: number[] | null }, products: { name: string; categoryId: number }[]) {
  if (!info.categoryIds) return;
  const bad = products.find((p) => !info.categoryIds!.includes(p.categoryId));
  if (bad) throw new Error(`Το «${info.name}» δεν πουλά «${bad.name}».`);
}

async function lockOpenShiftTx(tx: DbLike, cashSessionId: number) {
  const [shift] = await tx
    .select({ id: schema.cashSessions.id, registerId: schema.cashSessions.registerId })
    .from(schema.cashSessions)
    .where(and(eq(schema.cashSessions.id, cashSessionId), isNull(schema.cashSessions.closedAt)))
    .for("share");
  if (!shift) throw new Error("Η βάρδια του ταμείου έχει κλείσει. Άνοιξε βάρδια για να συνεχίσεις.");
  return shift;
}

/**
 * Ο βομβητής δίνεται σε νέα παραγγελία. Αν τον «κρατά» άλλη σημερινή παραγγελία που δεν έχει παραδοθεί:
 *  - έτοιμη: ο βομβητής γύρισε στο ταμείο, άρα παραδόθηκε· τη σημειώνουμε ως παραδομένη·
 *  - ακόμη ετοιμάζεται: σφάλμα (δύο πελάτες με τον ίδιο βομβητή).
 */
async function claimBuzzerTx(tx: DbLike, buzzerNo: number, exceptSessionId: number | null, now: Date) {
  const holders = await tx.query.tableSessions.findMany({
    where: and(
      eq(schema.tableSessions.buzzerNo, buzzerNo),
      gte(schema.tableSessions.openedAt, athensDayStart(todayAthens())),
      ne(schema.tableSessions.status, "cancelled"),
      isNull(schema.tableSessions.pickedUpAt),
      exceptSessionId ? ne(schema.tableSessions.id, exceptSessionId) : undefined,
    ),
    with: { items: { columns: { status: true } } },
  });
  for (const h of holders) {
    const live = h.items.filter((i) => i.status !== "voided");
    if (live.some((i) => i.status === "sent" || i.status === "preparing")) {
      throw new Error(`Ο βομβητής ${buzzerNo} είναι ακόμη σε χρήση (η παραγγελία του ετοιμάζεται). Δώσε άλλον.`);
    }
    await tx
      .update(schema.orderItems)
      .set({ status: "served", servedAt: now })
      .where(and(eq(schema.orderItems.sessionId, h.id), eq(schema.orderItems.status, "ready")));
    await tx.update(schema.tableSessions).set({ pickedUpAt: now }).where(eq(schema.tableSessions.id, h.id));
  }
}

async function saleByClientRef(db: DbLike, clientRef: string): Promise<SaleResult | null> {
  const s = await db.query.tableSessions.findFirst({ where: eq(schema.tableSessions.clientRef, clientRef), with: { payments: true } });
  if (!s) return null;
  return {
    sessionId: s.id,
    displayNo: displayNoOf(s),
    buzzerNo: s.buzzerNo,
    totalCents: s.payments.reduce((n, p) => n + p.amountCents, 0),
    changeCents: s.payments.reduce((n, p) => n + p.changeCents, 0),
    payments: s.payments.map((p) => ({ method: p.method, amountCents: p.amountCents })),
    duplicate: true,
  };
}

/** Με αποδείξεις Wrapp: ένας τρόπος πληρωμής ανά απόδειξη (η Wrapp δεν δέχεται μοιρασμένη πληρωμή). */
async function assertSingleMethodIfFiscal(db: DbLike, payments: { method: string }[]) {
  if (new Set(payments.map((p) => p.method)).size > 1 && (await fiscalActive(db)))
    throw new Error("Με τις αποδείξεις myDATA (Wrapp) γίνεται ένας τρόπος πληρωμής ανά απόδειξη: πληρώστε όλο το ποσό με μετρητά, κάρτα ή IRIS.");
}

/** Ο αγοραστής για τιμολόγιο: μόνο με ενεργή Wrapp και βιβλίο τιμολογίων (αλλιώς θα έβγαινε απόδειξη, που δεν αλλάζει μετά). */
async function invoicePartyFor(db: DbLike, id: number | null | undefined): Promise<InvoiceParty | null> {
  if (id == null) return null;
  if (!(await invoicesActive(db))) {
    const s = await getWrappSettings(db);
    throw new Error(
      s.enabled
        ? "Δεν έχει οριστεί βιβλίο τιμολογίων στη Wrapp (Διαχείριση → Ρυθμίσεις → Wrapp). Χωρίς αυτό βγαίνει μόνο απόδειξη."
        : "Τα τιμολόγια βγαίνουν μόνο με ενεργή σύνδεση Wrapp (Διαχείριση → Ρυθμίσεις → Wrapp).",
    );
  }
  const party = await getInvoiceParty(Number(id));
  if (!party) throw new Error("Δεν βρέθηκε ο πελάτης του τιμολογίου. Διάλεξέ τον ξανά.");
  return party;
}

/** Εργασίες μετά το commit (φορολογικά). Με defer τρέχουν μετά την απάντηση ώστε το ταμείο να μην περιμένει. */
function afterCommit(task: () => Promise<void>, defer: boolean): Promise<void> {
  const safe = () => task().catch((e) => console.error("[nido] μετά την πώληση:", e));
  if (!defer) return safe();
  if (isWorker) runAfterResponse(safe);
  else void safe();
  return Promise.resolve();
}

/**
 * Γρήγορη πώληση: μία επιβεβαίωση = συνεδρία + παραγγελία + δελτία κουζίνας/μπαρ + αποθήκη + πληρωμή(ές) + κλείσιμο.
 * Η συνεδρία γράφεται εξαρχής «κλειστή» (πληρωμένη)· η ετοιμασία παρακολουθείται από την κατάσταση των ειδών.
 */
export async function quickSale(input: QuickSaleInput, employee: TillEmployee, opts: { deferFiscal?: boolean } = {}): Promise<SaleResult> {
  const db = await getDb();
  const clientRef = String(input.clientRef ?? "").trim();
  if (clientRef.length < 8 || clientRef.length > 64) throw new Error("Μη έγκυρο αναγνωριστικό πώλησης");
  const buzzerNo = normalizeBuzzer(input.buzzerNo);
  const customerName = input.customerName?.trim().slice(0, 40) || null;
  const notes = input.notes?.trim().slice(0, 200) || null;
  const lines = (input.lines ?? []).filter((l) => l.qty > 0);
  if (!lines.length) throw new Error("Το καλάθι είναι άδειο");

  const round = await loadRoundContext(db, lines);
  let resolved = resolveLines(lines, round.products);
  const customer = input.customerId ? await loadCustomer(db, input.customerId) : null;
  let rewardRedeemed = false;
  if (input.redeemReward) {
    if (!customer) throw new Error("Διάλεξε πρώτα τον πελάτη της κάρτας");
    if ((input.discount?.cents ?? 0) > 0) throw new Error("Το δώρο της κάρτας δεν συνδυάζεται με έκπτωση");
    resolved = await applyRewardToLines(db, resolved);
    rewardRedeemed = true;
  }
  const wanted = Math.max(0, Math.round(input.discount?.cents ?? 0));
  const reason = input.discount?.reason?.trim().slice(0, 120) ?? "";
  if (wanted > 0) {
    if (!canDiscount(employee.role)) throw new Error("Έκπτωση μπορεί να κάνει μόνο υπεύθυνος ή διαχειριστής");
    if (!reason) throw new Error("Απαιτείται αιτιολογία έκπτωσης");
  }
  // Ίδιος υπολογισμός με λογαριασμούς και αναφορές (ΦΠΑ ανά συντελεστή, αναλογική έκπτωση).
  const totals = computeTotals(
    resolved.map(({ line, product, mods }) => ({ qty: line.qty, unitPriceCents: product.priceCents, status: "sent", vatRatePct: product.vatRate.ratePct, modifiers: mods, plasticPieces: product.plasticPieces })),
    wanted,
    [],
  );
  // Άλλαξαν τιμές στο μενού όσο ήταν ανοιχτό το ταμείο: σαφές μήνυμα αντί για «τα ποσά δεν συμφωνούν».
  // (Αν η πώληση έχει ήδη καταχωρηθεί με αυτό το κλειδί, επιστρέφεται εκείνη.)
  if (input.expectedTotalCents != null && Math.round(input.expectedTotalCents) !== totals.totalCents) {
    const already = await saleByClientRef(db, clientRef);
    if (already) return already;
    throw new Error(
      `Άλλαξαν οι τιμές στο μενού: το σωστό σύνολο είναι ${(totals.totalCents / 100).toFixed(2).replace(".", ",")} €. Το ταμείο ενημερώθηκε· έλεγξε το καλάθι και ξαναπάτησε «Ολοκλήρωση».`,
    );
  }
  const plan = planTender(totals.totalCents, input.tender);
  await assertSingleMethodIfFiscal(db, plan.payments);
  const party = await invoicePartyFor(db, input.invoicePartyId);
  const now = new Date();

  let loyalty: LoyaltyResult | null = null;
  let done: { sessionId: number; orderId: number; tableName: string; fiscalLines: Awaited<ReturnType<typeof sendRoundTx>>["fiscalLines"] } | { duplicate: SaleResult };
  try {
    done = await db.transaction(async (tx) => {
      const existing = await saleByClientRef(tx, clientRef);
      if (existing) return { duplicate: existing };
      const shift = await lockOpenShiftTx(tx, input.cashSessionId);
      const reg = await registerInfoTx(tx, shift.registerId);
      assertRegisterSells(reg, resolved.map((r) => r.product));
      const areaBarStationId = reg.bar;
      if (buzzerNo) await claimBuzzerTx(tx, buzzerNo, null, now);
      const [session] = await tx
        .insert(schema.tableSessions)
        .values({
          tableId: null,
          orderType: "takeaway",
          source: "till",
          label: customerName ?? customer?.name ?? null,
          customerName: customerName ?? customer?.name ?? null,
          customerPhone: customer?.phone ?? null,
          customerId: customer?.id ?? null,
          invoicePartyId: party?.id ?? null,
          buzzerNo,
          clientRef,
          status: "closed",
          openedBy: employee.id,
          openedAt: now,
          closedBy: employee.id,
          closedAt: now,
          discountCents: totals.discountCents,
          discountReason: totals.discountCents ? reason : null,
          discountBy: totals.discountCents ? employee.id : null,
        })
        .returning({ id: schema.tableSessions.id });
      const tableName = customerName ?? `#${session.id}`;
      const r = await sendRoundTx(tx, {
        sessionId: session.id,
        roundNo: 1,
        tableName,
        orderType: "takeaway",
        label: customerName,
        // Ροφήματα στο μπαρ του χώρου του ταμείου, φαγητά στην κουζίνα.
        areaBarStationId,
        buzzerNo,
        customerName,
        typeLabel: TILL_TYPE_LABEL,
        employee,
        resolved,
        notes,
        stations: round.stations,
        now,
      });
      await insertPaymentsTx(tx, { sessionId: session.id, cashSessionId: shift.id, payments: plan.payments, employeeId: employee.id, now });
      if (customer) {
        if (rewardRedeemed) await redeemRewardTx(tx, { customerId: customer.id, sessionId: session.id, employeeId: employee.id, now });
        const r = await recordPurchaseTx(tx, { customerId: customer.id, sessionId: session.id, paidCents: totals.totalCents, employeeId: employee.id, now });
        loyalty = { customerName: customer.name, ...r, rewardRedeemed };
      }
      // Εισιτήρια εισόδου (π.χ. πάρκο): ένα εισιτήριο με την ώρα εισόδου, στον εκτυπωτή αποδείξεων του ταμείου.
      const tickets = resolved.filter((r) => r.product.category.ticket);
      if (tickets.length) {
        const station =
          round.stations.find((st) => st.id === reg.receiptStationId && st.kind === "receipt") ?? round.stations.filter((st) => st.kind === "receipt").sort((a, b) => a.sort - b.sort)[0];
        if (station) {
          const venueName = (await getSettings(tx)).venueName;
          await enqueueMany(tx, [
            { station, kind: "entry_ticket", doc: entryTicket({ venueName, registerName: reg.name, saleNo: session.id, time: now, lines: tickets.map((r) => ({ qty: r.line.qty, name: r.product.name })) }) },
          ]);
        }
      }
      await tx.insert(schema.auditLog).values([
        {
          employeeId: employee.id,
          action: "quick_sale",
          entity: "table_session",
          entityId: session.id,
          details: { cashSessionId: shift.id, registerId: shift.registerId, totalCents: totals.totalCents, buzzerNo, items: resolved.length, ...(party ? { invoiceTo: party.vat } : {}) },
        },
        ...(totals.discountCents
          ? [{ employeeId: employee.id, action: "discount", entity: "table_session", entityId: session.id, details: { discountCents: totals.discountCents, reason } }]
          : []),
      ]);
      return { sessionId: session.id, orderId: r.order.id, tableName, fiscalLines: r.fiscalLines };
    });
  } catch (e) {
    // Δύο ταυτόχρονες αποστολές με το ίδιο κλειδί: η δεύτερη σκοντάφτει στον μοναδικό δείκτη και επιστρέφει την πρώτη.
    if (isUniqueViolation(e, CLIENT_REF_CONSTRAINT)) {
      const existing = await saleByClientRef(db, clientRef);
      if (existing) return existing;
    }
    throw e;
  }
  if ("duplicate" in done) return done.duplicate;

  const { sessionId, orderId, tableName, fiscalLines } = done;
  await afterCommit(async () => {
    if (party) await touchInvoiceParty(party.id);
    await recordOrderSlip({ sessionId, orderId, tableName, employeeName: employee.name, lines: fiscalLines, issuedAt: now });
    await issueReceiptForSession(sessionId, employee.id);
    await retryReceiptsAndPrint(2);
  }, !!opts.deferFiscal);
  emit({ type: "print.changed" });
  emit({ type: "kds.changed" });
  emit({ type: "stock.changed" });
  emit({ type: "session.changed", sessionId });
  return {
    sessionId,
    displayNo: buzzerNo ? `Βομβητής ${buzzerNo}` : tableName,
    buzzerNo,
    totalCents: totals.totalCents,
    changeCents: plan.changeCents,
    payments: plan.payments.map((p) => ({ method: p.method, amountCents: p.amountCents })),
    duplicate: false,
    loyalty,
  };
}

/** Ο πελάτης της κάρτας για πώληση (πρέπει να έχει κινητό: με αυτό βρίσκεται). */
async function loadCustomer(db: DbLike, id: number) {
  const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, id) });
  if (!c || !c.phone) throw new Error("Ο πελάτης δεν βρέθηκε");
  return c;
}

/**
 * Δώρο κάρτας: ΕΝΑ τεμάχιο (το ακριβότερο επιλέξιμο, έως τη μέγιστη αξία) γίνεται γραμμή με τιμή 0 «(δώρο)».
 * Έτσι ο ΦΠΑ των υπόλοιπων γραμμών μένει σωστός και η κουζίνα/αποθήκη βλέπουν κανονικά το είδος.
 * Ίδιος κανόνας με το ταμείο (src/lib/loyalty.ts).
 */
async function applyRewardToLines(db: DbLike, resolved: ResolvedLine[]): Promise<ResolvedLine[]> {
  const s = await getLoyaltySettings(db);
  const eligible = await rewardCategoryIds(db, s);
  const idx = rewardLineIndex(
    resolved.map((r) => ({ unitGrossCents: r.product.priceCents + r.mods.reduce((n, m) => n + m.priceDeltaCents, 0), categoryId: r.product.categoryId, qty: r.line.qty })),
    s,
    eligible,
  );
  if (idx === null) throw new Error(`Δεν υπάρχει στο καλάθι είδος για δώρο (έως ${(s.rewardMaxCents / 100).toFixed(2).replace(".", ",")} €, από τις κατηγορίες του δώρου).`);
  const r = resolved[idx];
  const free: ResolvedLine = {
    line: { ...r.line, qty: 1 },
    product: { ...r.product, priceCents: 0, name: `${r.product.name} (δώρο)` },
    mods: r.mods.map((m) => ({ ...m, priceDeltaCents: 0 })),
  };
  const out = [...resolved];
  if (r.line.qty > 1) out.splice(idx, 1, { ...r, line: { ...r.line, qty: r.line.qty - 1 } }, free);
  else out.splice(idx, 1, free);
  return out;
}

export type DeliveryInput = {
  cashSessionId: number;
  clientRef: string;
  customerId: number;
  /** Η διεύθυνση παράδοσης (αποθηκεύεται και στην καρτέλα του πελάτη). */
  address: string;
  lines: CartLine[];
  notes?: string | null;
  expectedTotalCents?: number | null;
};

/**
 * Delivery με τηλέφωνο: η παραγγελία πάει ΤΩΡΑ στην κουζίνα/μπαρ και τυπώνεται δελτίο για τον διανομέα (διεύθυνση,
 * τηλέφωνο, ποσό). Πληρώνεται κατά την παράδοση από τα «Προς πληρωμή» του ταμείου· τότε εκδίδεται η απόδειξη και
 * μπαίνει η σφραγίδα.
 */
export async function deliveryOrder(input: DeliveryInput, employee: TillEmployee): Promise<{ sessionId: number; totalCents: number; duplicate: boolean }> {
  const db = await getDb();
  const clientRef = String(input.clientRef ?? "").trim();
  if (clientRef.length < 8 || clientRef.length > 64) throw new Error("Μη έγκυρο αναγνωριστικό πώλησης");
  const address = String(input.address ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (address.length < 5) throw new Error("Γράψε τη διεύθυνση παράδοσης");
  const lines = (input.lines ?? []).filter((l) => l.qty > 0);
  if (!lines.length) throw new Error("Το καλάθι είναι άδειο");
  const customer = await loadCustomer(db, input.customerId);
  const round = await loadRoundContext(db, lines);
  const resolved = resolveLines(lines, round.products);
  const totals = computeTotals(
    resolved.map(({ line, product, mods }) => ({ qty: line.qty, unitPriceCents: product.priceCents, status: "sent", vatRatePct: product.vatRate.ratePct, modifiers: mods, plasticPieces: product.plasticPieces })),
    0,
    [],
  );
  if (input.expectedTotalCents != null && Math.round(input.expectedTotalCents) !== totals.totalCents) {
    throw new Error(`Άλλαξαν οι τιμές στο μενού: το σωστό σύνολο είναι ${(totals.totalCents / 100).toFixed(2).replace(".", ",")} €. Έλεγξε το καλάθι.`);
  }
  const notes = input.notes?.trim().slice(0, 200) || null;
  const now = new Date();
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.query.tableSessions.findFirst({ where: eq(schema.tableSessions.clientRef, clientRef) });
      if (existing) return { sessionId: existing.id, totalCents: totals.totalCents, duplicate: true };
      const shift = await lockOpenShiftTx(tx, input.cashSessionId);
      const reg = await registerInfoTx(tx, shift.registerId);
      assertRegisterSells(reg, resolved.map((r) => r.product));
      const label = `${customer.name} · ${address}`.slice(0, 80);
      const [session] = await tx
        .insert(schema.tableSessions)
        .values({
          tableId: null,
          orderType: "delivery",
          source: "till",
          label,
          customerName: customer.name,
          customerPhone: customer.phone,
          customerId: customer.id,
          deliveryAddress: address,
          clientRef,
          status: "open",
          openedBy: employee.id,
          openedAt: now,
        })
        .returning({ id: schema.tableSessions.id });
      await sendRoundTx(tx, {
        sessionId: session.id,
        roundNo: 1,
        tableName: customer.name,
        orderType: "delivery",
        label,
        areaBarStationId: reg.bar,
        buzzerNo: null,
        customerName: customer.name,
        typeLabel: "DELIVERY",
        employee,
        resolved,
        notes,
        stations: round.stations,
        now,
      });
      const station =
        round.stations.find((st) => st.id === reg.receiptStationId && st.kind === "receipt") ?? round.stations.filter((st) => st.kind === "receipt").sort((a, b) => a.sort - b.sort)[0];
      if (station) {
        const venueName = (await getSettings(tx)).venueName;
        await enqueueMany(tx, [
          {
            station,
            kind: "bill",
            doc: deliverySlip({
              venueName,
              orderNo: session.id,
              time: now,
              name: customer.name,
              phone: customer.phone!,
              address,
              notes,
              lines: resolved.map((r) => ({ qty: r.line.qty, name: r.product.name, modifiers: r.mods.map((m) => m.name), lineTotalCents: (r.product.priceCents + r.mods.reduce((n, m) => n + m.priceDeltaCents, 0)) * r.line.qty })),
              totalCents: totals.totalCents,
            }),
          },
        ]);
      }
      if (customer.address !== address) await tx.update(schema.customers).set({ address, updatedAt: now }).where(eq(schema.customers.id, customer.id));
      await tx.insert(schema.auditLog).values({ employeeId: employee.id, action: "delivery_order", entity: "table_session", entityId: session.id, details: { customerId: customer.id, totalCents: totals.totalCents } });
      return { sessionId: session.id, totalCents: totals.totalCents, duplicate: false };
    });
  } finally {
    emit({ type: "print.changed" });
    emit({ type: "kds.changed" });
    emit({ type: "stock.changed" });
  }
}

export type PayOrderInput = {
  sessionId: number;
  cashSessionId: number;
  buzzerNo?: number | null;
  /** Αν δοθεί, αντικαθιστά την έκπτωση του λογαριασμού (μόνο υπεύθυνος/διαχειριστής). */
  discount?: SaleDiscount | null;
  /** Τα μέρη πρέπει να αθροίζουν ακριβώς στο υπόλοιπο του λογαριασμού. */
  tender: TenderInput;
  /** Τιμολόγιο αντί για απόδειξη: ο αγοραστής (επιχείρηση με ΑΦΜ). */
  invoicePartyId?: number | null;
};

/**
 * Πληρωμή ανοιχτής παραγγελίας στο ταμείο (παραγγελία QR ή παλιός λογαριασμός): εξοφλεί ΟΛΟ το υπόλοιπο,
 * δίνει βομβητή, χρεώνει τη βάρδια του ταμείου και κλείνει τον λογαριασμό. Η ετοιμασία συνεχίζεται κανονικά.
 */
export async function payOrderAtTill(input: PayOrderInput, employee: TillEmployee, opts: { deferFiscal?: boolean } = {}): Promise<SaleResult> {
  const db = await getDb();
  const buzzerNo = normalizeBuzzer(input.buzzerNo);
  const party = await invoicePartyFor(db, input.invoicePartyId);
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const shift = await lockOpenShiftTx(tx, input.cashSessionId);
    // Κλείδωμα του λογαριασμού: δύο ταμεία δεν εισπράττουν ταυτόχρονα την ίδια παραγγελία.
    const [locked] = await tx
      .select({ id: schema.tableSessions.id, status: schema.tableSessions.status })
      .from(schema.tableSessions)
      .where(eq(schema.tableSessions.id, input.sessionId))
      .for("update");
    if (!locked) throw new Error("Η παραγγελία δεν βρέθηκε");
    if (locked.status === "closed") throw new Error("Η παραγγελία έχει ήδη πληρωθεί");
    if (locked.status === "cancelled") throw new Error("Η παραγγελία έχει ακυρωθεί");
    const s = (await tx.query.tableSessions.findFirst({
      where: eq(schema.tableSessions.id, input.sessionId),
      with: { table: true, items: { with: { modifiers: true, printStation: true } }, payments: true },
    }))!;
    const live = s.items.filter((i) => i.status !== "voided");
    if (!live.length) throw new Error("Δεν υπάρχουν είδη προς πληρωμή");

    let discountCents = s.discountCents;
    let discountReason = s.discountReason;
    let discountChanged = false;
    if (input.discount) {
      const wanted = Math.max(0, Math.round(input.discount.cents ?? 0));
      const reason = input.discount.reason?.trim().slice(0, 120) ?? "";
      if (wanted !== s.discountCents) {
        if (!canDiscount(employee.role)) throw new Error("Έκπτωση μπορεί να κάνει μόνο υπεύθυνος ή διαχειριστής");
        if (wanted > 0 && !reason) throw new Error("Απαιτείται αιτιολογία έκπτωσης");
        discountCents = wanted;
        discountReason = wanted ? reason : null;
        discountChanged = true;
      }
    }
    const totals = computeTotals(s.items, discountCents, s.payments);
    if (totals.dueCents < 0) throw new Error("Οι πληρωμές υπερβαίνουν το σύνολο");
    const plan = planTender(totals.dueCents, input.tender);
    await assertSingleMethodIfFiscal(tx, plan.payments);

    const newBuzzer = buzzerNo !== null && buzzerNo !== s.buzzerNo;
    if (newBuzzer) await claimBuzzerTx(tx, buzzerNo, s.id, now);
    if (newBuzzer || discountChanged || party) {
      await tx
        .update(schema.tableSessions)
        .set({
          ...(party ? { invoicePartyId: party.id } : {}),
          ...(newBuzzer ? { buzzerNo } : {}),
          ...(discountChanged ? { discountCents: totals.discountCents, discountReason: totals.discountCents ? discountReason : null, discountBy: totals.discountCents ? employee.id : null } : {}),
        })
        .where(eq(schema.tableSessions.id, s.id));
    }
    await insertPaymentsTx(tx, { sessionId: s.id, cashSessionId: shift.id, payments: plan.payments, employeeId: employee.id, now });
    // Οι κρατημένες παραγγελίες QR τυπώνονται τώρα, ολόκληρες και με τον βομβητή.
    const released = await closeSessionTx(tx, s.id, employee.id, now);
    const releasedOrders = new Set(released.orderIds);
    if (discountChanged) {
      await tx.insert(schema.auditLog).values({ employeeId: employee.id, action: "discount", entity: "table_session", entityId: s.id, details: { discountCents: totals.discountCents, reason: discountReason } });
    }

    // Η κουζίνα/μπαρ έχει ήδη τυπωμένο δελτίο χωρίς βομβητή: μικρό δελτίο «ΒΟΜΒΗΤΗΣ 12 για #003» σε όσους σταθμούς ετοιμάζουν ακόμη.
    // (Όχι για όσα μόλις απελευθερώθηκαν: το δικό τους δελτίο έχει ήδη τον βομβητή.)
    let slips = released.jobs;
    const name = s.table ? s.table.name : s.label ?? `#${s.id}`;
    if (newBuzzer) {
      const stations = new Map<number, { id: number; name: string; columns: number }>();
      for (const i of live) {
        if ((i.status === "sent" || i.status === "preparing") && i.printStation?.enabled && !releasedOrders.has(i.orderId)) stations.set(i.printStation.id, i.printStation);
      }
      const jobs = await enqueueMany(
        tx,
        [...stations.values()].map((station) => ({ station, kind: "kitchen_ticket" as const, doc: buzzerSlip({ stationName: station.name, buzzerNo, orderName: name, time: now }) })),
      );
      slips += jobs.length;
    }
    const finalBuzzer = newBuzzer ? buzzerNo : s.buzzerNo;
    // Κάρτα πελάτη (π.χ. delivery με τηλέφωνο): σφραγίδα με την πληρωμή.
    let loyalty: LoyaltyResult | null = null;
    if (s.customerId) {
      const r = await recordPurchaseTx(tx, { customerId: s.customerId, sessionId: s.id, paidCents: totals.totalCents, employeeId: employee.id, now });
      loyalty = { customerName: s.customerName ?? "", ...r, rewardRedeemed: false };
    }
    return {
      slips,
      sale: {
        sessionId: s.id,
        displayNo: finalBuzzer ? `Βομβητής ${finalBuzzer}` : name,
        buzzerNo: finalBuzzer,
        totalCents: totals.dueCents,
        changeCents: plan.changeCents,
        payments: plan.payments.map((p) => ({ method: p.method, amountCents: p.amountCents })),
        duplicate: false,
        loyalty,
      } satisfies SaleResult,
    };
  });

  await afterCommit(async () => {
    if (party) await touchInvoiceParty(party.id);
    await issueReceiptForSession(input.sessionId, employee.id);
    await retryReceiptsAndPrint(2);
  }, !!opts.deferFiscal);
  if (result.slips) emit({ type: "print.changed" });
  emit({ type: "session.changed", sessionId: input.sessionId });
  emit({ type: "floor.changed" });
  emit({ type: "kds.changed" });
  return result.sale;
}

/* ------------------------------ Λίστες ταμείου ------------------------------ */

export type PendingOrder = {
  sessionId: number;
  /** true: παραγγελία πελάτη από QR (πρώτες στη λίστα). */
  qr: boolean;
  name: string;
  code: string | null;
  customerName: string | null;
  openedAt: string;
  ready: boolean;
  /** Έχει ήδη μερική πληρωμή (παλιά ροή). */
  partial: boolean;
  itemCount: number;
  lines: { qty: number; name: string; modifiers: string[]; notes: string | null; lineTotalCents: number }[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paidCents: number;
  dueCents: number;
  /** Ο χώρος του τραπεζιού για παραγγελίες QR από τραπέζι (null = πακέτο / χωρίς τραπέζι). */
  areaName: string | null;
  /** Κρατημένη: η κουζίνα/μπαρ τη βλέπει μόλις πληρωθεί εδώ. */
  held: boolean;
  /** Delivery με τηλέφωνο: πού και σε ποιον (πληρώνεται κατά την παράδοση). */
  delivery: { phone: string | null; address: string } | null;
  /** Κανένα ανοιχτό ταμείο δεν έχει αναλάβει τον χώρο της: φαίνεται σε όλα για να μη χαθεί. */
  unassigned: boolean;
};

export type QrShift = { cashSessionId: number; qrAreaIds: number[] | null; qrTakeaway: boolean };

/**
 * Ποια ανοιχτά ταμεία βλέπουν μια παραγγελία QR. Τραπέζι σε χώρο Α: όσα δέχονται τον Α (null = όλους).
 * Χωρίς τραπέζι: όσα δέχονται πακέτο. Αν δεν τη δέχεται κανένα ανοιχτό ταμείο, τη βλέπουν όλα (unassigned).
 */
export function qrRouting(areaId: number | null, shifts: QrShift[]): { cashSessionIds: number[]; unassigned: boolean } {
  const claim = shifts.filter((sh) => (areaId === null ? sh.qrTakeaway : sh.qrAreaIds === null || sh.qrAreaIds.includes(areaId)));
  if (claim.length) return { cashSessionIds: claim.map((c) => c.cashSessionId), unassigned: false };
  return { cashSessionIds: shifts.map((c) => c.cashSessionId), unassigned: true };
}

/**
 * «Προς πληρωμή»: ό,τι περιμένει είσπραξη στο ταμείο. Πρώτα οι παραγγελίες QR, μετά τυχόν παλιοί ανοιχτοί λογαριασμοί.
 * Με registerId: οι παραγγελίες QR φιλτράρονται με τους χώρους που δέχεται η ανοιχτή βάρδια αυτού του ταμείου.
 */
export async function listPendingForTill(registerId?: number): Promise<PendingOrder[]> {
  const db = await getDb();
  const [rows, open] = await Promise.all([
    db.query.tableSessions.findMany({
      where: inArray(schema.tableSessions.status, ["open", "billed"]),
      orderBy: [asc(schema.tableSessions.openedAt)],
      with: {
        table: { with: { area: true } },
        items: { orderBy: [asc(schema.orderItems.id)], with: { modifiers: true } },
        payments: true,
        orders: { columns: { held: true } },
      },
    }),
    db
      .select({ id: schema.cashSessions.id, registerId: schema.cashSessions.registerId, qrAreaIds: schema.cashSessions.qrAreaIds, qrTakeaway: schema.cashSessions.qrTakeaway })
      .from(schema.cashSessions)
      .where(isNull(schema.cashSessions.closedAt)),
  ]);
  const shifts: QrShift[] = open.map((o) => ({ cashSessionId: o.id, qrAreaIds: o.qrAreaIds ?? null, qrTakeaway: o.qrTakeaway }));
  const mine = registerId ? open.find((o) => o.registerId === registerId)?.id ?? null : null;
  const visible = rows
    .map((s) => ({ s, route: s.source === "qr" ? qrRouting(s.table?.areaId ?? null, shifts) : null }))
    .filter(({ route }) => mine === null || route === null || route.cashSessionIds.includes(mine));
  const out = visible.map(({ s, route }): PendingOrder => {
    const totals = computeTotals(s.items, s.discountCents, s.payments);
    const live = s.items.filter((i) => i.status !== "voided");
    const status = statusOf(s);
    return {
      sessionId: s.id,
      qr: s.source === "qr",
      // QR από τραπέζι: «#004 Μαρία · Π3» ώστε να φαίνεται και ο πελάτης και το τραπέζι.
      name: s.source === "qr" ? [s.label ?? `#${s.id}`, s.table?.name].filter(Boolean).join(" · ") : s.table ? s.table.name : s.label ?? `#${s.id}`,
      code: s.pickupCode,
      customerName: s.customerName,
      openedAt: s.openedAt.toISOString(),
      ready: status === "ready" || status === "picked_up",
      partial: s.payments.length > 0,
      itemCount: live.reduce((n, i) => n + i.qty, 0),
      lines: live.map((i) => ({ qty: i.qty, name: i.nameSnapshot, modifiers: i.modifiers.map((m) => m.nameSnapshot), notes: i.notes, lineTotalCents: lineTotalCents(i) })),
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      totalCents: totals.totalCents,
      paidCents: totals.paidCents,
      dueCents: totals.dueCents,
      areaName: s.table?.area?.name ?? null,
      held: s.orders.some((o) => o.held),
      delivery: s.orderType === "delivery" && s.deliveryAddress ? { phone: s.customerPhone, address: s.deliveryAddress } : null,
      unassigned: route?.unassigned ?? false,
    };
  });
  return out.filter((o) => o.itemCount > 0 && o.dueCents > 0).sort((a, b) => Number(b.qr) - Number(a.qr) || a.openedAt.localeCompare(b.openedAt));
}

/** Τα πιο πουλημένα είδη των τελευταίων ημερών (για την καρτέλα «Συχνά»). Επιστρέφει id ειδών, πρώτο το πιο συχνό. */
export async function topProducts(limit = 12, days = 30): Promise<number[]> {
  const db = await getDb();
  const since = new Date(Date.now() - days * 86400000);
  const total = sql<number>`sum(${schema.orderItems.qty})::int`;
  const rows = await db
    .select({ productId: schema.orderItems.productId, qty: total })
    .from(schema.orderItems)
    .where(and(ne(schema.orderItems.status, "voided"), gte(schema.orderItems.sentAt, since)))
    .groupBy(schema.orderItems.productId)
    .orderBy(desc(total), asc(schema.orderItems.productId))
    .limit(limit);
  return rows.map((r) => r.productId);
}

/** Ό,τι ανανεώνει το ταμείο στο παρασκήνιο, χωρίς να ξαναφορτώνει τη σελίδα (και τον κατάλογο). */
/** FNV-1a 32-bit: μικρό, σταθερό αποτύπωμα κειμένου (όχι για ασφάλεια). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Αποτύπωμα του καταλόγου (τιμές, ονόματα, ενεργά είδη, επιλογές, κατηγορίες). Αλλάζει όταν αλλάξει οτιδήποτε από αυτά.
 * Στο Cloudflare δεν υπάρχουν ζωντανά μηνύματα (μόνο έλεγχος ανά 15″): με αυτό το ταμείο καταλαβαίνει ότι πρέπει να
 * ξαναφορτώσει το μενού, αντί να πουλά με παλιές τιμές.
 */
export async function catalogVersion(db: DbLike): Promise<string> {
  const p = schema.products;
  const m = schema.modifiers;
  const g = schema.modifierGroups;
  const pg = schema.productModifierGroups;
  const c = schema.categories;
  const [products, modifiers, groups, links, categories] = await Promise.all([
    db.select({ id: p.id, n: p.name, pr: p.priceCents, a: p.active, c: p.categoryId, v: p.vatRateId, s: p.sort }).from(p).orderBy(asc(p.id)),
    db.select({ id: m.id, n: m.name, d: m.priceDeltaCents, a: m.active, g: m.groupId, s: m.sort }).from(m).orderBy(asc(m.id)),
    db.select({ id: g.id, n: g.name, mn: g.minSelect, mx: g.maxSelect, a: g.active }).from(g).orderBy(asc(g.id)),
    db.select({ p: pg.productId, g: pg.groupId, s: pg.sort }).from(pg).orderBy(asc(pg.productId), asc(pg.groupId)),
    db.select({ id: c.id, n: c.name, a: c.active, s: c.sort, col: c.color }).from(c).orderBy(asc(c.id)),
  ]);
  return fnv1a(JSON.stringify([products, modifiers, groups, links, categories]));
}

export async function tillSnapshot(registerId: number) {
  const db = await getDb();
  const [pending, ready, shift, off, registers, version, fiscalOn] = await Promise.all([
    listPendingForTill(registerId),
    listReadyForPickup(),
    getOpenShift(registerId),
    db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.active, true), eq(schema.products.available, false))),
    listRegisters(),
    catalogVersion(db),
    fiscalActive(db),
  ]);
  // Αποδείξεις myDATA που δεν εκδόθηκαν από αυτό το ταμείο: φαίνονται στον ταμία με κουμπί επανάληψης.
  const fiscal = fiscalOn
    ? { on: true, invoices: await invoicesActive(db), ...(await openReceiptAlerts(registerId)) }
    : { on: false, invoices: null, count: 0, lastError: null };
  // Τι δέχονται από QR τα ΑΛΛΑ ανοιχτά ταμεία: για να φαίνεται ποιος χώρος μένει χωρίς ταμείο.
  const qrOthers = registers
    .filter((r) => r.id !== registerId && r.openShift)
    .map((r) => ({ registerName: r.name, qrAreaIds: r.openShift!.qrAreaIds, qrTakeaway: r.openShift!.qrTakeaway }));
  const { bridgeAlerts } = await import("@/server/printing/bridge");
  const br = await bridgeAlerts();
  // Γέφυρα εκτύπωσης που δεν απαντά (ή εκτυπώσεις που κόλλησαν): το ταμείο πρέπει να το ξέρει, αλλιώς χάνονται δελτία.
  const printing = { stuck: br.used && (!br.online || br.waiting > 0), online: br.online, waiting: br.waiting };
  // Υγιεινή: υπενθύμιση μέτρησης ψυγείων (ποτέ αυτόματη συμπλήρωση).
  const { hygieneReminder } = await import("./hygiene");
  const hygiene = await hygieneReminder();
  return { pending, ready, shift: shift ? toShiftDto(await shiftSummary(shift.id)) : null, unavailableIds: off.map((p) => p.id), qrOthers, catalogVersion: version, fiscal, printing, hygiene };
}

export type TillSnapshot = Awaited<ReturnType<typeof tillSnapshot>>;
