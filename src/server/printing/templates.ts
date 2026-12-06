/**
 * Πρότυπα εισιτηρίων: κουζίνα, ακύρωση, λογαριασμός, απόδειξη (για όταν συνδεθεί πάροχος), δοκιμή.
 */
import { Ticket, type TicketDoc } from "./ticket";
import type { TicketImage } from "./logo";
import { formatEuro } from "@/server/money";
import { PLASTIC_FEE, type PlasticFee } from "@/lib/plastic-fee";

const ATHENS = "Europe/Athens";

export function fmtTime(d: Date): string {
  return d.toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ATHENS });
}
export function fmtDateTime(d: Date): string {
  return d.toLocaleString("el-GR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: ATHENS,
  });
}

export type KitchenItem = {
  qty: number;
  name: string;
  modifiers: string[];
  notes?: string | null;
  course: number;
};

export type KitchenTicketInput = {
  stationName: string;
  tableName: string;
  orderType: "dine_in" | "takeaway" | "delivery";
  label?: string | null;
  waiter: string;
  roundNo: number;
  time: Date;
  items: KitchenItem[];
  notes?: string | null;
  /** Αριθμός βομβητή του πελάτη: τυπώνεται με μεγάλα γράμματα στην κορυφή. */
  buzzerNo?: number | null;
  customerName?: string | null;
  /** Αντικαθιστά την ετικέτα του τύπου παραγγελίας (π.χ. «ΤΑΜΕΙΟ» για πώληση self-service). */
  typeLabel?: string | null;
};

const ORDER_TYPE_LABEL = { dine_in: "ΤΡΑΠΕΖΙ", takeaway: "ΠΑΚΕΤΟ", delivery: "DELIVERY" } as const;
export const BUZZER_LABEL = "ΒΟΜΒΗΤΗΣ";
const COURSE_LABEL: Record<number, string> = { 1: "1ο ΠΙΑΤΟ", 2: "2ο ΠΙΑΤΟ", 3: "3ο ΠΙΑΤΟ", 4: "ΕΠΙΔΟΡΠΙΟ" };

export function kitchenTicket(i: KitchenTicketInput): TicketDoc {
  const t = new Ticket();
  t.beep();
  t.text(i.stationName, { align: "center", bold: true });
  const head = `${i.typeLabel || ORDER_TYPE_LABEL[i.orderType]} ${i.tableName}`;
  if (i.buzzerNo) {
    t.title(`${BUZZER_LABEL} ${i.buzzerNo}`);
    t.center(head, true);
  } else t.title(head);
  if (i.label && i.label !== i.tableName) t.center(i.label, true);
  if (i.customerName && !(i.label ?? "").includes(i.customerName) && !i.tableName.includes(i.customerName)) t.center(i.customerName, true);
  t.row(`Γύρος ${i.roundNo}`, fmtTime(i.time));
  t.row(`Σερβ.: ${i.waiter}`, fmtDateTime(i.time).slice(0, 10));
  t.hr("=");
  const byCourse = new Map<number, KitchenItem[]>();
  for (const it of i.items) byCourse.set(it.course, [...(byCourse.get(it.course) ?? []), it]);
  const courses = [...byCourse.keys()].sort((a, b) => a - b);
  for (const c of courses) {
    if (courses.length > 1 || c !== 1) t.text(COURSE_LABEL[c] ?? `ΠΙΑΤΟ ${c}`, { bold: true, underline: true });
    for (const it of byCourse.get(c)!) {
      t.text(`${it.qty} x ${it.name}`, { bold: true, size: 2 });
      for (const m of it.modifiers) t.text(`   + ${m}`);
      if (it.notes) t.text(`   ** ${it.notes}`, { bold: true });
    }
    t.feed(1);
  }
  if (i.notes) {
    t.hr();
    t.text(`ΣΗΜ.: ${i.notes}`, { bold: true });
  }
  t.hr("=");
  t.cut();
  return t.doc();
}

export function voidTicket(i: {
  stationName: string;
  tableName: string;
  waiter: string;
  time: Date;
  item: KitchenItem;
  reason: string;
  buzzerNo?: number | null;
}): TicketDoc {
  const t = new Ticket();
  t.beep().beep();
  t.text(i.stationName, { align: "center", bold: true });
  t.title("*** ΑΚΥΡΩΣΗ ***");
  if (i.buzzerNo) t.title(`${BUZZER_LABEL} ${i.buzzerNo}`);
  t.title(i.tableName);
  t.row(`Σερβ.: ${i.waiter}`, fmtTime(i.time));
  t.hr("=");
  t.text(`${i.item.qty} x ${i.item.name}`, { bold: true, size: 2 });
  for (const m of i.item.modifiers) t.text(`   + ${m}`);
  t.text(`Αιτία: ${i.reason}`, { bold: true });
  t.hr("=");
  t.cut();
  return t.doc();
}

/** Μικρό δελτίο προς κουζίνα/μπαρ: μια παραγγελία που ήδη ετοιμάζεται πήρε βομβητή (π.χ. παραγγελία QR που πληρώθηκε στο ταμείο). */
export function buzzerSlip(i: { stationName: string; buzzerNo: number; orderName: string; time: Date }): TicketDoc {
  const t = new Ticket();
  t.beep();
  t.text(i.stationName, { align: "center", bold: true });
  t.title(`${BUZZER_LABEL} ${i.buzzerNo}`);
  t.center(`για την παραγγελία ${i.orderName}`, true);
  t.center(fmtTime(i.time));
  t.hr("=");
  t.cut();
  return t.doc();
}

/** Πόσες ώρες ισχύει ένα εισιτήριο, από το όνομά του («Παιδί 2 ώρες» → 2). null = χωρίς όριο. */
export function ticketHours(name: string): number | null {
  const m = name.match(/(\d+(?:[.,]\d+)?)\s*(?:ώρ|ωρ|h\b)/i);
  const h = m ? Number(m[1].replace(",", ".")) : NaN;
  return Number.isFinite(h) && h > 0 && h <= 24 ? h : null;
}

/** Εισιτήριο εισόδου (πάρκο): ώρα εισόδου και, για εισιτήρια με ώρες, ώρα λήξης. Ένα κομμάτι ανά πώληση. */
export function entryTicket(i: { venueName: string; registerName: string; saleNo: number; time: Date; lines: { qty: number; name: string }[] }): TicketDoc {
  const t = new Ticket();
  t.text(i.venueName, { align: "center", bold: true });
  t.title("ΕΙΣΙΤΗΡΙΟ");
  t.center(i.registerName);
  t.hr("=");
  for (const l of i.lines) {
    t.text(`${l.qty} x ${l.name}`, { bold: true, size: 2 });
    const h = ticketHours(l.name);
    if (h) t.text(`   έως ${fmtTime(new Date(i.time.getTime() + h * 3600_000))}`, { bold: true });
  }
  t.hr();
  t.row("Είσοδος", fmtDateTime(i.time), { bold: true });
  t.center(`Αρ. ${i.saleNo}`);
  t.cut();
  return t.doc();
}

/** Δελτίο delivery για τον διανομέα: πελάτης, τηλέφωνο, διεύθυνση, είδη και ποσό προς είσπραξη. */
export function deliverySlip(i: {
  venueName: string;
  orderNo: number;
  time: Date;
  name: string;
  phone: string;
  address: string;
  notes: string | null;
  lines: { qty: number; name: string; modifiers: string[]; lineTotalCents: number }[];
  totalCents: number;
}): TicketDoc {
  const t = new Ticket();
  t.beep();
  t.text(i.venueName, { align: "center", bold: true });
  t.title("DELIVERY");
  t.row(`Αρ. ${i.orderNo}`, fmtDateTime(i.time));
  t.hr("=");
  t.text(i.name, { bold: true, size: 2 });
  t.text(`Τηλ. ${i.phone}`, { bold: true });
  t.text(i.address, { bold: true });
  if (i.notes) t.text(`ΣΗΜ.: ${i.notes}`, { bold: true });
  t.hr();
  for (const l of i.lines) {
    t.row(`${l.qty} x ${l.name}`, formatEuro(l.lineTotalCents));
    for (const m of l.modifiers) t.text(`     + ${m}`);
  }
  t.hr();
  t.row("ΠΡΟΣ ΕΙΣΠΡΑΞΗ", formatEuro(i.totalCents), { bold: true, size: 2 });
  t.center("Η απόδειξη εκδίδεται με την πληρωμή στο ταμείο.");
  t.cut();
  return t.doc();
}

export type BillLine = { qty: number; name: string; modifiers: string[]; lineTotalCents: number };
export type VatBreakdown = { ratePct: number; netCents: number; vatCents: number; grossCents: number }[];

export type BillInput = {
  venueName: string;
  tableName: string;
  waiter: string;
  time: Date;
  covers: number;
  lines: BillLine[];
  subtotalCents: number;
  discountCents: number;
  /** Εισφορά πλαστικών (ν. 4736/2020): χωριστή γραμμή πριν από το σύνολο. */
  plasticFee?: PlasticFee | null;
  totalCents: number;
  vat: VatBreakdown;
  sessionId: number;
  logo?: TicketImage | null;
};

/**
 * Υποσύνολο, έκπτωση και εισφορά πλαστικών πάνω από το ΣΥΝΟΛΟ. Η εισφορά γράφεται διακριτά και ευανάγνωστα
 * (τεμάχια × 0,04 € + ΦΠΑ 24%), όπως ζητά η ΑΑΔΕ για τα παραστατικά.
 */
function totalsBlock(t: Ticket, i: BillInput) {
  const fee = i.plasticFee?.grossCents ? i.plasticFee : null;
  if (i.discountCents > 0 || fee) t.row("Υποσύνολο", formatEuro(i.subtotalCents));
  if (i.discountCents > 0) t.row("Έκπτωση", `-${formatEuro(i.discountCents)}`);
  if (fee) {
    t.row(`${PLASTIC_FEE.short} (${fee.pieces} τεμ.)`, formatEuro(fee.grossCents));
    t.text(`  ν.4736/2020: ${fee.pieces} x ${formatEuro(PLASTIC_FEE.netCentsPerPiece)} + ΦΠΑ ${PLASTIC_FEE.vatPct}%`);
  }
}

export function billTicket(i: BillInput): TicketDoc {
  const t = new Ticket();
  if (i.logo) t.image(i.logo);
  t.title(i.venueName);
  t.center("ΛΟΓΑΡΙΑΣΜΟΣ ΤΡΑΠΕΖΙΟΥ", true);
  t.row(`Τραπέζι: ${i.tableName}`, fmtDateTime(i.time));
  t.row(`Σερβ.: ${i.waiter}`, i.covers ? `Άτομα: ${i.covers}` : "");
  t.hr("=");
  for (const l of i.lines) {
    t.row(`${l.qty} x ${l.name}`, formatEuro(l.lineTotalCents));
    for (const m of l.modifiers) t.text(`     + ${m}`);
  }
  t.hr();
  totalsBlock(t, i);
  t.row("ΣΥΝΟΛΟ", formatEuro(i.totalCents), { bold: true, size: 2 });
  t.hr();
  for (const v of i.vat) t.row(`ΦΠΑ ${v.ratePct}% (καθ. ${formatEuro(v.netCents)})`, formatEuro(v.vatCents));
  t.hr("=");
  t.center("ΔΕΝ ΑΠΟΤΕΛΕΙ ΦΟΡΟΛΟΓΙΚΟ ΣΤΟΙΧΕΙΟ", true);
  t.center("Η απόδειξη εκδίδεται από την ταμειακή.");
  t.center(`#${i.sessionId}`);
  t.cut();
  return t.doc();
}

export type ReceiptInput = BillInput & {
  venue: { vatNumber: string; address: string; phone: string; taxOffice: string; email?: string };
  fiscal: {
    series?: string | null;
    number?: string | null;
    mark?: string | null;
    uid?: string | null;
    qrUrl?: string | null;
    providerName: string;
    /** Κωδικός αυθεντικοποίησης του παρόχου. */
    authCode?: string | null;
    /** 2 = χάθηκε η σύνδεση παρόχου–ΑΑΔΕ: η απόδειξη ισχύει και διαβιβάζεται αργότερα. */
    transmissionFailure?: number | null;
  };
  payments: { method: "cash" | "card" | "iris" | "other"; amountCents: number; posTransactionId?: string | null }[];
  /** Τίτλος παραστατικού (προεπιλογή: απόδειξη λιανικής). */
  docTitle?: string;
  /** Τιμολόγιο: τα στοιχεία του αγοραστή. */
  buyer?: { name: string; vat: string; address: string } | null;
};

/** Απόδειξη λιανικής (11.1) ή τιμολόγιο (1.1/2.1) – χρησιμοποιείται ΜΟΝΟ όταν ο πάροχος έχει επιστρέψει ΜΑΡΚ/UID. */
export function receiptTicket(i: ReceiptInput): TicketDoc {
  const t = new Ticket();
  if (i.logo) t.image(i.logo);
  t.title(i.venueName);
  t.center(i.venue.address);
  t.center(`ΑΦΜ ${i.venue.vatNumber} · ΔΟΥ ${i.venue.taxOffice}`);
  t.center(`Τηλ. ${i.venue.phone}`);
  if (i.venue.email) t.center(`Email: ${i.venue.email}`);
  t.hr("=");
  t.center(i.docTitle ?? "ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ ΠΩΛΗΣΗΣ", true);
  t.row(`${i.fiscal.series ?? ""} ${i.fiscal.number ?? ""}`.trim(), fmtDateTime(i.time));
  t.row(i.tableName, `Ταμίας: ${i.waiter}`);
  if (i.buyer) {
    t.hr();
    t.text("ΣΤΟΙΧΕΙΑ ΑΓΟΡΑΣΤΗ", { bold: true });
    t.text(i.buyer.name);
    t.text(`ΑΦΜ: ${i.buyer.vat}`);
    t.text(i.buyer.address);
  }
  t.hr();
  for (const l of i.lines) {
    t.row(`${l.qty} x ${l.name}`, formatEuro(l.lineTotalCents));
    for (const m of l.modifiers) t.text(`     + ${m}`);
  }
  t.hr();
  totalsBlock(t, i);
  t.row("ΣΥΝΟΛΟ", formatEuro(i.totalCents), { bold: true, size: 2 });
  for (const v of i.vat) t.row(`ΦΠΑ ${v.ratePct}% καθ. ${formatEuro(v.netCents)}`, formatEuro(v.vatCents));
  t.hr();
  const METHOD = { cash: "ΜΕΤΡΗΤΑ", card: "ΚΑΡΤΑ", iris: "IRIS", other: "ΑΛΛΟ" } as const;
  for (const p of i.payments) {
    t.row(METHOD[p.method], formatEuro(p.amountCents));
    if (p.posTransactionId) t.text(`  POS: ${p.posTransactionId}`);
  }
  t.hr("=");
  if (i.fiscal.mark) t.text(`ΜΑΡΚ: ${i.fiscal.mark}`);
  if (i.fiscal.uid) t.text(`UID: ${i.fiscal.uid}`);
  if (i.fiscal.authCode) t.text(`Κωδ. αυθεντικοποίησης: ${i.fiscal.authCode}`);
  if (i.fiscal.transmissionFailure === 2) t.center("Απώλεια διασύνδεσης παρόχου - ΑΑΔΕ", true);
  t.center(`Πάροχος: ${i.fiscal.providerName}`);
  if (i.fiscal.qrUrl) t.qr(i.fiscal.qrUrl, 5);
  t.center("Ευχαριστούμε!");
  t.cut();
  t.drawer();
  return t.doc();
}

export function testTicket(stationName: string, columns: number, logo?: TicketImage | null): TicketDoc {
  const t = new Ticket();
  if (logo) t.image(logo);
  t.title("NIDO VILLAGE");
  t.center(`Δοκιμή εκτυπωτή: ${stationName}`, true);
  t.row("Ώρα", fmtDateTime(new Date()));
  t.hr("=");
  t.text("Ελληνικά πεζά: αβγδεζηθικλμνξοπρστυφχψω");
  t.text("ΕΛΛΗΝΙΚΑ ΚΕΦΑΛΑΙΑ: ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ");
  t.text("Τόνοι: άέήίόύώ ΆΈΉΊΌΎΏ ϊϋΐΰ");
  t.text("Έντονα", { bold: true });
  t.text("Διπλό μέγεθος", { size: 2 });
  t.text(`Στήλες: ${columns}`);
  t.text("0123456789".repeat(6).slice(0, columns));
  t.row("Σύνολο", formatEuro(1234567));
  t.qr("https://nido.village/test", 5);
  t.hr("=");
  t.cut();
  return t.doc();
}
