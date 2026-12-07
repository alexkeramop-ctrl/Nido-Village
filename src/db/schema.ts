/**
 * Nido Village – σχήμα βάσης δεδομένων (Drizzle ORM, PostgreSQL).
 *
 * Συμβάσεις:
 *  - Χρήματα: ακέραια λεπτά (cents) για να μην υπάρχουν σφάλματα κινητής υποδιαστολής.
 *  - Ποσότητες αποθήκης: numeric(14,3) (π.χ. γραμμάρια, ml, τεμάχια).
 *  - Ώρες: timestamptz. Οι αναφορές μετατρέπουν σε Europe/Athens.
 *  - Ό,τι είναι φορολογικά ευαίσθητο (ακυρώσεις, εκπτώσεις) καταγράφεται στο audit_log.
 */
import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  numeric,
  jsonb,
  primaryKey,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import type { FloorPlan } from "@/lib/floor-plan";
import type { DocKind, Frequency, LogKind, UnitKind } from "@/lib/hygiene";

const ts = (name?: string) =>
  name
    ? timestamp(name, { withTimezone: true, mode: "date" })
    : timestamp({ withTimezone: true, mode: "date" });

/* ------------------------------------------------------------------ */
/* Ρυθμίσεις                                                            */
/* ------------------------------------------------------------------ */

export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: ts().notNull().defaultNow(),
});

/* ------------------------------------------------------------------ */
/* Οργάνωση                                                             */
/* ------------------------------------------------------------------ */

export type EmployeeRole = "admin" | "manager" | "waiter" | "cashier" | "kitchen";

export const employees = pgTable("employees", {
  id: serial().primaryKey(),
  name: text().notNull(),
  role: text().$type<EmployeeRole>().notNull().default("waiter"),
  pinHash: text().notNull(),
  /** Το PIN κρυπτογραφημένο (AES-GCM με το NIDO_SECRET) ώστε ο διαχειριστής να μπορεί να το δει. */
  pinEncrypted: text(),
  active: boolean().notNull().default(true),
  /** Διαγραμμένος (κρύβεται παντού, μένει μόνο για το ιστορικό πωλήσεων). */
  deletedAt: ts(),
  /** Κωδικός ταμείου: με αυτό το PIN ανοίγει ΜΟΝΟ αυτό το ταμείο (χωρίς επιλογή/αλλαγή ταμείου). */
  registerId: integer().references((): AnyPgColumn => registers.id),
  createdAt: ts().notNull().defaultNow(),
});

/** Δυαδικά αρχεία (π.χ. εικόνα χάρτη χώρου) αποθηκευμένα ως base64. Σερβίρονται από /api/assets/[id]. */
export const assets = pgTable("assets", {
  id: serial().primaryKey(),
  kind: text().notNull().default("map"),
  mime: text().notNull(),
  data: text().notNull(),
  width: integer(),
  height: integer(),
  createdAt: ts().notNull().defaultNow(),
});

export const areas = pgTable("areas", {
  id: serial().primaryKey(),
  name: text().notNull(),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
  /** Εικόνα φόντου για τον χάρτη του χώρου (π.χ. αεροφωτογραφία). */
  mapAssetId: integer().references(() => assets.id),
  /** Το μπαρ που εξυπηρετεί τον χώρο: τα ροφήματα των τραπεζιών του τυπώνονται εκεί. */
  barStationId: integer().references(() => printStations.id),
  /** Κάτοψη του χώρου: δωμάτια σε χιλιοστά (0–1000), σχεδιασμένα από τον υπεύθυνο. null = χωρίς δωμάτια. */
  plan: jsonb().$type<FloorPlan>(),
});

export type TableShape = "square" | "round" | "wide";

export const tables = pgTable(
  "tables",
  {
    id: serial().primaryKey(),
    areaId: integer()
      .notNull()
      .references(() => areas.id),
    name: text().notNull(),
    seats: integer().notNull().default(4),
    sort: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    /** Θέση στον χάρτη σε χιλιοστά (0–1000) του πλάτους/ύψους. null = δεν έχει τοποθετηθεί. */
    posX: integer(),
    posY: integer(),
    shape: text().$type<TableShape>().notNull().default("square"),
  },
  (t) => [index("tables_area_idx").on(t.areaId)],
);

/* ------------------------------------------------------------------ */
/* Εκτυπωτές / σταθμοί                                                  */
/* ------------------------------------------------------------------ */

/** console = μόνο προεπισκόπηση · tcp = απευθείας από τον server (box στο LAN) · bridge = μέσω της γέφυρας εκτύπωσης στο μαγαζί (online). */
export type PrintDriver = "console" | "tcp" | "bridge";
export type StationKind = "kitchen" | "bar" | "receipt";
export type Codepage = "cp737" | "cp1253" | "iso8859-7";

export const printStations = pgTable("print_stations", {
  id: serial().primaryKey(),
  name: text().notNull(),
  kind: text().$type<StationKind>().notNull().default("kitchen"),
  driver: text().$type<PrintDriver>().notNull().default("console"),
  host: text(),
  port: integer().notNull().default(9100),
  codepage: text().$type<Codepage>().notNull().default("cp737"),
  columns: integer().notNull().default(42),
  cutter: boolean().notNull().default(true),
  drawerKick: boolean().notNull().default(false),
  enabled: boolean().notNull().default(true),
  sort: integer().notNull().default(0),
  lastOkAt: ts(),
  lastError: text(),
});

/* ------------------------------------------------------------------ */
/* Κατάλογος                                                            */
/* ------------------------------------------------------------------ */

export const vatRates = pgTable("vat_rates", {
  id: serial().primaryKey(),
  name: text().notNull(),
  ratePct: numeric({ precision: 5, scale: 2 }).notNull(),
  /** Κατηγορία ΦΠΑ myDATA (1=24%, 2=13%, 3=6%, 7=0%/εξαιρ.). Το επιβεβαιώνει ο λογιστής. */
  mydataCategory: integer(),
  active: boolean().notNull().default(true),
});

export const categories = pgTable("categories", {
  id: serial().primaryKey(),
  name: text().notNull(),
  sort: integer().notNull().default(0),
  color: text().notNull().default("#0f766e"),
  printStationId: integer().references(() => printStations.id),
  active: boolean().notNull().default(true),
  /** Εισιτήρια εισόδου: σε κάθε πώληση τυπώνεται εισιτήριο με την ώρα εισόδου. */
  ticket: boolean().notNull().default(false),
});

export const products = pgTable(
  "products",
  {
    id: serial().primaryKey(),
    categoryId: integer()
      .notNull()
      .references(() => categories.id),
    name: text().notNull(),
    priceCents: integer().notNull().default(0),
    vatRateId: integer()
      .notNull()
      .references(() => vatRates.id),
    /** Αν είναι null, χρησιμοποιείται ο σταθμός της κατηγορίας. */
    printStationId: integer().references(() => printStations.id),
    sku: text(),
    available: boolean().notNull().default(true),
    sort: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    /** Περιγραφή για τον πελάτη (κουμπί Info στο ταμείο και στο QR μενού). */
    description: text(),
    /** Αλλεργιογόνα (κλειδιά από το src/lib/allergens.ts). */
    allergens: jsonb().$type<string[]>(),
    /** Πλαστικά μιας χρήσης ανά τεμάχιο (ποτήρι = 1, ποτήρι + καπάκι = 2): εισφορά ν. 4736/2020 (src/lib/plastic-fee.ts). */
    plasticPieces: integer().notNull().default(0),
  },
  (t) => [index("products_category_idx").on(t.categoryId)],
);

export const modifierGroups = pgTable("modifier_groups", {
  id: serial().primaryKey(),
  name: text().notNull(),
  minSelect: integer().notNull().default(0),
  maxSelect: integer().notNull().default(1),
  active: boolean().notNull().default(true),
});

export const modifiers = pgTable("modifiers", {
  id: serial().primaryKey(),
  groupId: integer()
    .notNull()
    .references(() => modifierGroups.id),
  name: text().notNull(),
  priceDeltaCents: integer().notNull().default(0),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
});

export const productModifierGroups = pgTable(
  "product_modifier_groups",
  {
    productId: integer()
      .notNull()
      .references(() => products.id),
    groupId: integer()
      .notNull()
      .references(() => modifierGroups.id),
    sort: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.productId, t.groupId] })],
);

/* ------------------------------------------------------------------ */
/* Υπηρεσία: τραπέζια, παραγγελίες                                      */
/* ------------------------------------------------------------------ */

export type SessionStatus = "open" | "billed" | "closed" | "cancelled";
export type OrderType = "dine_in" | "takeaway" | "delivery";
/** staff = σερβιτόρος/PDA, qr = παραγγελία πελάτη από QR, till = γρήγορη πώληση στο ταμείο (self-service). */
export type SessionSource = "staff" | "qr" | "till";
export type ItemStatus = "sent" | "preparing" | "ready" | "served" | "voided";

export const tableSessions = pgTable(
  "table_sessions",
  {
    id: serial().primaryKey(),
    tableId: integer().references(() => tables.id),
    orderType: text().$type<OrderType>().notNull().default("dine_in"),
    /** Όνομα πελάτη για takeaway/delivery. */
    label: text(),
    covers: integer().notNull().default(0),
    status: text().$type<SessionStatus>().notNull().default("open"),
    openedBy: integer()
      .notNull()
      .references(() => employees.id),
    openedAt: ts().notNull().defaultNow(),
    closedBy: integer().references(() => employees.id),
    closedAt: ts(),
    discountCents: integer().notNull().default(0),
    discountReason: text(),
    discountBy: integer().references(() => employees.id),
    billPrintedAt: ts(),
    notes: text(),
    /** staff = από PDA/ταμείο, qr = παραγγελία πελάτη από QR. */
    source: text().$type<SessionSource>().notNull().default("staff"),
    /** Τυχαίο token για τη δημόσια σελίδα κατάστασης της παραγγελίας QR. */
    publicToken: text().unique(),
    /** Ημερήσιος αριθμός παραλαβής, π.χ. "042". */
    pickupCode: text(),
    customerName: text(),
    customerPhone: text(),
    /** Πότε ειδοποιήθηκε ο πελάτης ότι η παραγγελία είναι έτοιμη. */
    readyAt: ts(),
    pickedUpAt: ts(),
    /** Αριθμός βομβητή (pager) που πήρε ο πελάτης στο ταμείο. */
    buzzerNo: integer(),
    /** Κλειδί της συσκευής για μία πώληση: το ίδιο κλειδί δεν δημιουργεί δεύτερη πώληση (διπλό πάτημα / επανάληψη). */
    clientRef: text().unique(),
    /** Ο πελάτης της κάρτας (loyalty), αν δηλώθηκε στο ταμείο. */
    customerId: integer().references((): AnyPgColumn => customers.id),
    /** Delivery: η διεύθυνση παράδοσης (το τηλέφωνο είναι στο customerPhone). */
    deliveryAddress: text(),
    /** Τιμολόγιο αντί για απόδειξη: ο αγοραστής (επιχείρηση με ΑΦΜ). Ορίζεται ΠΡΙΝ την έκδοση: τιμολόγιο δεν αντικαθιστά απόδειξη. */
    invoicePartyId: integer().references((): AnyPgColumn => invoiceParties.id),
  },
  (t) => [index("sessions_status_idx").on(t.status), index("sessions_table_idx").on(t.tableId)],
);

export const orders = pgTable(
  "orders",
  {
    id: serial().primaryKey(),
    sessionId: integer()
      .notNull()
      .references(() => tableSessions.id),
    roundNo: integer().notNull().default(1),
    employeeId: integer()
      .notNull()
      .references(() => employees.id),
    notes: text(),
    createdAt: ts().notNull().defaultNow(),
    /**
     * Κρατημένη παραγγελία QR: καταγράφεται αλλά ΔΕΝ τυπώνεται ούτε φαίνεται στην κουζίνα/μπαρ μέχρι να πληρωθεί στο ταμείο.
     * Με την πληρωμή γίνεται false, τα δελτία τυπώνονται (με τον βομβητή) και το createdAt γίνεται η ώρα αποστολής.
     */
    held: boolean().notNull().default(false),
  },
  (t) => [index("orders_session_idx").on(t.sessionId)],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: serial().primaryKey(),
    orderId: integer()
      .notNull()
      .references(() => orders.id),
    sessionId: integer()
      .notNull()
      .references(() => tableSessions.id),
    productId: integer()
      .notNull()
      .references(() => products.id),
    nameSnapshot: text().notNull(),
    unitPriceCents: integer().notNull(),
    qty: integer().notNull().default(1),
    vatRateId: integer()
      .notNull()
      .references(() => vatRates.id),
    vatRatePct: numeric({ precision: 5, scale: 2 }).notNull(),
    course: integer().notNull().default(1),
    notes: text(),
    status: text().$type<ItemStatus>().notNull().default("sent"),
    printStationId: integer().references(() => printStations.id),
    sentAt: ts().notNull().defaultNow(),
    readyAt: ts(),
    servedAt: ts(),
    voidedAt: ts(),
    voidedBy: integer().references(() => employees.id),
    voidReason: text(),
    /** Στιγμιότυπο τη στιγμή της πώλησης: πλαστικά ανά τεμάχιο και η εισφορά τους (καθαρή, ανά τεμάχιο είδους). */
    plasticPieces: integer().notNull().default(0),
    plasticFeeCents: integer().notNull().default(0),
  },
  (t) => [
    index("order_items_session_idx").on(t.sessionId),
    index("order_items_status_idx").on(t.status),
  ],
);

export const orderItemModifiers = pgTable("order_item_modifiers", {
  id: serial().primaryKey(),
  orderItemId: integer()
    .notNull()
    .references(() => orderItems.id),
  modifierId: integer().references(() => modifiers.id),
  nameSnapshot: text().notNull(),
  priceDeltaCents: integer().notNull().default(0),
});

/* ------------------------------------------------------------------ */
/* Εκτυπώσεις                                                           */
/* ------------------------------------------------------------------ */

export type PrintJobStatus = "queued" | "printing" | "done" | "failed";
export type PrintJobKind = "kitchen_ticket" | "void_ticket" | "bill" | "receipt" | "entry_ticket" | "test" | "report";

export const printJobs = pgTable(
  "print_jobs",
  {
    id: serial().primaryKey(),
    stationId: integer()
      .notNull()
      .references(() => printStations.id),
    kind: text().$type<PrintJobKind>().notNull(),
    /** Το έγγραφο εκτύπωσης (TicketDoc) σε JSON – ανεξάρτητο από εκτυπωτή. */
    payload: jsonb().notNull(),
    renderedText: text(),
    status: text().$type<PrintJobStatus>().notNull().default("queued"),
    attempts: integer().notNull().default(0),
    lastError: text(),
    nextAttemptAt: ts(),
    createdAt: ts().notNull().defaultNow(),
    printedAt: ts(),
  },
  (t) => [index("print_jobs_status_idx").on(t.status)],
);

/* ------------------------------------------------------------------ */
/* Πληρωμές, ταμείο, φορολογικά                                         */
/* ------------------------------------------------------------------ */

/** iris = άμεση πληρωμή IRIS (QR της τράπεζας). */
export type PaymentMethod = "cash" | "card" | "iris" | "other";

/** Ταμεία (σημεία πώλησης): «Ταμείο 1», «Ταμείο 2»… Κάθε ταμείο έχει τη δική του βάρδια. */
export const registers = pgTable("registers", {
  id: serial().primaryKey(),
  name: text().notNull().unique(),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
  /** Ο χώρος που εξυπηρετεί το ταμείο: τα ροφήματα των πωλήσεών του τυπώνονται στο μπαρ αυτού του χώρου. */
  areaId: integer().references(() => areas.id),
  /** Ο εκτυπωτής των αποδείξεων αυτού του ταμείου. null = ο πρώτος εκτυπωτής αποδείξεων. */
  receiptStationId: integer().references(() => printStations.id),
  /** Πουλά μόνο αυτές τις κατηγορίες (π.χ. το «Πάρκο» μόνο εισιτήρια). null = όλο το μενού. */
  categoryIds: jsonb().$type<number[]>(),
  createdAt: ts().notNull().defaultNow(),
});

export const cashSessions = pgTable(
  "cash_sessions",
  {
    id: serial().primaryKey(),
    /** Το ταμείο της βάρδιας. null μόνο σε παλιές βάρδιες (πριν από τα πολλά ταμεία). */
    registerId: integer().references(() => registers.id),
    openedBy: integer()
      .notNull()
      .references(() => employees.id),
    openedAt: ts().notNull().defaultNow(),
    openingFloatCents: integer().notNull().default(0),
    closedBy: integer().references(() => employees.id),
    closedAt: ts(),
    countedCashCents: integer(),
    expectedCashCents: integer(),
    notes: text(),
    /** Από ποιους χώρους δέχεται παραγγελίες QR αυτή η βάρδια (id χώρων). null = από όλους (παλιές βάρδιες). */
    qrAreaIds: jsonb().$type<number[]>(),
    /** Δέχεται και παραγγελίες QR χωρίς τραπέζι (πακέτο). */
    qrTakeaway: boolean().notNull().default(true),
  },
  (t) => [
    index("cash_sessions_register_idx").on(t.registerId),
    // Το πολύ ΜΙΑ ανοιχτή βάρδια ανά ταμείο (το εγγυάται η βάση).
    uniqueIndex("cash_sessions_open_register_uq").on(t.registerId).where(sql`${t.closedAt} is null`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: serial().primaryKey(),
    sessionId: integer()
      .notNull()
      .references(() => tableSessions.id),
    cashSessionId: integer().references(() => cashSessions.id),
    method: text().$type<PaymentMethod>().notNull(),
    amountCents: integer().notNull(),
    tenderedCents: integer(),
    changeCents: integer().notNull().default(0),
    /** Συμπληρώνεται από τη γέφυρα POS όταν συνδεθεί (Α.1155/2023). */
    posTransactionId: text(),
    employeeId: integer()
      .notNull()
      .references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index("payments_session_idx").on(t.sessionId), index("payments_cash_session_idx").on(t.cashSessionId)],
);

export type FiscalKind = "order_slip_8_6" | "receipt_11_1" | "invoice" | "credit";
export type FiscalStatus = "not_required" | "pending_provider" | "issued" | "failed";

/**
 * Κάθε παραστατικό που θα έπρεπε να εκδοθεί (ή εκδόθηκε) μέσω ΦΗΜ/παρόχου.
 * Στη Φάση 1 (χωρίς πάροχο) τα rows δημιουργούνται με status "not_required"
 * ώστε όταν συνδεθεί ο πάροχος να υπάρχει ήδη η ροή.
 */
export const fiscalDocuments = pgTable(
  "fiscal_documents",
  {
    id: serial().primaryKey(),
    sessionId: integer().references(() => tableSessions.id),
    orderId: integer().references(() => orders.id),
    kind: text().$type<FiscalKind>().notNull(),
    status: text().$type<FiscalStatus>().notNull().default("not_required"),
    provider: text().notNull().default("none"),
    series: text(),
    number: text(),
    mark: text(),
    uid: text(),
    qrUrl: text(),
    payload: jsonb(),
    error: text(),
    createdAt: ts().notNull().defaultNow(),
    issuedAt: ts(),
    /** Το δικό μας μοναδικό κλειδί προς τον πάροχο (external_id): η επανάληψη δεν εκδίδει ποτέ δεύτερη απόδειξη. */
    externalId: text().unique(),
    /** Το id του παραστατικού στον πάροχο (Wrapp). */
    providerRef: text(),
    /** Προσπάθειες έκδοσης μέχρι τώρα. */
    attempts: integer().notNull().default(0),
    /** Το ταμείο της πληρωμής: εκεί τυπώνεται η απόδειξη και εκεί φαίνεται αν δεν εκδόθηκε. */
    registerId: integer().references(() => registers.id),
  },
  (t) => [index("fiscal_session_idx").on(t.sessionId), index("fiscal_status_idx").on(t.status)],
);

export const auditLog = pgTable("audit_log", {
  id: serial().primaryKey(),
  employeeId: integer().references(() => employees.id),
  action: text().notNull(),
  entity: text().notNull(),
  entityId: integer(),
  details: jsonb(),
  createdAt: ts().notNull().defaultNow(),
});

/* ------------------------------------------------------------------ */
/* Αποθήκη                                                              */
/* ------------------------------------------------------------------ */

export type StockUnit = "g" | "kg" | "ml" | "l" | "pcs";
export type MovementKind = "purchase" | "sale" | "void_reversal" | "waste" | "count" | "manual";

export const suppliers = pgTable("suppliers", {
  id: serial().primaryKey(),
  name: text().notNull(),
  vatNumber: text(),
  phone: text(),
  email: text(),
  notes: text(),
  active: boolean().notNull().default(true),
});

/**
 * Αντιστοίχιση γραμμής τιμολογίου προμηθευτή σε πρώτη ύλη, ώστε στο επόμενο τιμολόγιο να προτείνεται μόνη της.
 * factor: πόσες μονάδες της πρώτης ύλης είναι 1 μονάδα του τιμολογίου (π.χ. 1 κιλό = 1000 γρ., 1 κιβώτιο = 24 τεμ.).
 */
export const invoiceItemAliases = pgTable(
  "invoice_item_aliases",
  {
    id: serial().primaryKey(),
    supplierId: integer().references(() => suppliers.id),
    itemKey: text().notNull(),
    ingredientId: integer()
      .notNull()
      .references(() => ingredients.id),
    factor: numeric({ precision: 12, scale: 4 }).notNull().default("1"),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invoice_item_aliases_uq").on(t.supplierId, t.itemKey)],
);

export const ingredients = pgTable("ingredients", {
  id: serial().primaryKey(),
  name: text().notNull(),
  unit: text().$type<StockUnit>().notNull().default("pcs"),
  stockQty: numeric({ precision: 14, scale: 3 }).notNull().default("0"),
  minQty: numeric({ precision: 14, scale: 3 }).notNull().default("0"),
  /** Κόστος ανά μονάδα σε ευρώ (π.χ. 0.0085 €/g). */
  costPerUnit: numeric({ precision: 12, scale: 4 }).notNull().default("0"),
  supplierId: integer().references(() => suppliers.id),
  /** Συσκευασία: πόσες μονάδες έχει (π.χ. μπουκάλι 700 ml) και πώς λέγεται. Για απογραφή σε συσκευασίες. */
  packSize: numeric({ precision: 12, scale: 3 }),
  packName: text(),
  /** Μερίδα/ποτό: πόσες μονάδες καταναλώνει μία μερίδα (π.χ. 60 ml). Για αναφορές σε «ποτά». */
  portionQty: numeric({ precision: 12, scale: 3 }),
  portionName: text(),
  active: boolean().notNull().default(true),
});

export const recipeLines = pgTable(
  "recipe_lines",
  {
    id: serial().primaryKey(),
    productId: integer().references(() => products.id),
    modifierId: integer().references(() => modifiers.id),
    ingredientId: integer()
      .notNull()
      .references(() => ingredients.id),
    qty: numeric({ precision: 12, scale: 3 }).notNull(),
  },
  (t) => [index("recipe_product_idx").on(t.productId), index("recipe_modifier_idx").on(t.modifierId)],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: serial().primaryKey(),
    ingredientId: integer()
      .notNull()
      .references(() => ingredients.id),
    kind: text().$type<MovementKind>().notNull(),
    qtyDelta: numeric({ precision: 14, scale: 3 }).notNull(),
    unitCost: numeric({ precision: 12, scale: 4 }),
    refType: text(),
    refId: integer(),
    note: text(),
    employeeId: integer().references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index("stock_movements_ingredient_idx").on(t.ingredientId)],
);

export const goodsReceipts = pgTable("goods_receipts", {
  id: serial().primaryKey(),
  supplierId: integer().references(() => suppliers.id),
  docNumber: text(),
  docDate: ts().notNull().defaultNow(),
  totalCents: integer().notNull().default(0),
  employeeId: integer()
    .notNull()
    .references(() => employees.id),
  notes: text(),
  createdAt: ts().notNull().defaultNow(),
});

export const goodsReceiptLines = pgTable("goods_receipt_lines", {
  id: serial().primaryKey(),
  receiptId: integer()
    .notNull()
    .references(() => goodsReceipts.id),
  ingredientId: integer()
    .notNull()
    .references(() => ingredients.id),
  qty: numeric({ precision: 14, scale: 3 }).notNull(),
  unitCost: numeric({ precision: 12, scale: 4 }).notNull().default("0"),
});

/* ------------------------------------------------------------------ */
/* Εκδηλώσεις (γάμοι, βαφτίσεις, πάρτι, σχολικές εκδρομές)              */
/* ------------------------------------------------------------------ */

export type EventType = "wedding" | "christening" | "appointment" | "party" | "school_trip" | "corporate" | "other";

/** Στοιχεία παιδικού πάρτι (μόνο για type = "party"). */
export type PartyDetails = {
  childName?: string;
  childAge?: number | null;
  kids?: number;
  adults?: number;
  /** Κλειδί πακέτου από τον τιμοκατάλογο (π.χ. "bounce"). */
  package?: string;
  /** Μενού ενηλίκων (π.χ. "classic", "grill", "buffet", "none"). */
  adultMenu?: string;
  extras?: string[];
  theme?: string;
  cake?: string;
};
export type EventStatus = "inquiry" | "confirmed" | "cancelled" | "done";

/* ------------------------------------------------------------------ */
/* Πελάτες και κάρτα σφραγίδων (loyalty)                                */
/* ------------------------------------------------------------------ */

/** Πελάτες τιμολογίων: επιχειρήσεις με ΑΦΜ (στοιχεία αγοραστή όπως τα θέλει το myDATA/Wrapp). */
export const invoiceParties = pgTable(
  "invoice_parties",
  {
    id: serial().primaryKey(),
    /** ΑΦΜ, 9 ψηφία χωρίς πρόθεμα. */
    vat: text().notNull(),
    countryCode: text().notNull().default("GR"),
    name: text().notNull(),
    street: text().notNull(),
    number: text().notNull(),
    city: text().notNull(),
    postalCode: text().notNull(),
    /** Το PDF του τιμολογίου στέλνεται εδώ από τη Wrapp. */
    email: text(),
    createdAt: ts().notNull().defaultNow(),
    updatedAt: ts().notNull().defaultNow(),
    lastUsedAt: ts(),
  },
  (t) => [uniqueIndex("invoice_parties_vat_uq").on(t.countryCode, t.vat)],
);

/** Ένα παιδί του πελάτη για υπενθύμιση γενεθλίων (μόνο μικρό όνομα και ημέρα/μήνας, χωρίς έτος). */
export type CustomerKid = { name: string; birthday: string /* "MM-DD" */ };

export const customers = pgTable(
  "customers",
  {
    id: serial().primaryKey(),
    name: text().notNull(),
    /** Κινητό σε 10 ψηφία (χωρίς +30): με αυτό βρίσκεται ο πελάτης στο ταμείο. */
    phone: text().unique(),
    email: text(),
    /** Διεύθυνση για delivery. */
    address: text(),
    notes: text(),
    kids: jsonb().$type<CustomerKid[]>(),
    /** Συναίνεση για ενημερώσεις/προσφορές (SMS, email): χωρίς αυτήν ΔΕΝ στέλνουμε marketing. */
    marketingConsent: boolean().notNull().default(false),
    consentAt: ts(),
    /** Σφραγίδες που έχει τώρα (κάθε Ν = ένα δώρο). */
    stamps: integer().notNull().default(0),
    rewardsRedeemed: integer().notNull().default(0),
    /** Ημέρες με αγορά. */
    visits: integer().notNull().default(0),
    totalCents: integer().notNull().default(0),
    lastVisitAt: ts(),
    /** Όνομα + τηλέφωνο χωρίς τόνους, για αναζήτηση. */
    searchKey: text().notNull().default(""),
    createdAt: ts().notNull().defaultNow(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [index("customers_search_idx").on(t.searchKey)],
);

/** Κάθε αλλαγή σφραγίδων: +1 επίσκεψη, −Ν δώρο, ± χειροκίνητη διόρθωση. Μία σφραγίδα «επίσκεψης» το πολύ ανά πώληση. */
export const loyaltyStamps = pgTable(
  "loyalty_stamps",
  {
    id: serial().primaryKey(),
    customerId: integer()
      .notNull()
      .references(() => customers.id),
    sessionId: integer().references(() => tableSessions.id),
    delta: integer().notNull(),
    reason: text().$type<"visit" | "reward" | "manual">().notNull(),
    note: text(),
    employeeId: integer().references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index("loyalty_customer_idx").on(t.customerId),
    uniqueIndex("loyalty_session_reason_uq").on(t.sessionId, t.reason).where(sql`${t.sessionId} is not null`),
  ],
);

/* ------------------------------------------------------------------ */
/* Υγιεινή (HACCP): θερμοκρασίες, καθαριότητα, παραλαβές, έγγραφα     */
/* ------------------------------------------------------------------ */

export type HygieneUnitKind = UnitKind;

/** Εξοπλισμός που μετριέται (ψυγεία, καταψύκτες, βιτρίνες, θερμοθάλαμοι) με τα όρια του. */
export const hygieneUnits = pgTable("hygiene_units", {
  id: serial().primaryKey(),
  name: text().notNull(),
  kind: text().$type<HygieneUnitKind>().notNull().default("fridge"),
  minC: numeric({ precision: 5, scale: 1 }),
  maxC: numeric({ precision: 5, scale: 1 }),
  active: boolean().notNull().default(true),
  sort: integer().notNull().default(0),
  createdAt: ts().notNull().defaultNow(),
});

export type HygieneFrequency = Frequency;

/** Πρόγραμμα καθαρισμού/ελέγχων: τι, πού, πόσο συχνά, πώς. */
export const hygieneTasks = pgTable("hygiene_tasks", {
  id: serial().primaryKey(),
  name: text().notNull(),
  area: text().notNull().default("Κουζίνα"),
  frequency: text().$type<HygieneFrequency>().notNull().default("daily"),
  instructions: text(),
  active: boolean().notNull().default(true),
  sort: integer().notNull().default(0),
  createdAt: ts().notNull().defaultNow(),
});

export type HygieneLogKind = LogKind;

/**
 * Κάθε καταγραφή (μέτρηση, καθαρισμός, παραλαβή, λάδι, απεντόμωση, συμβάν). Δεν σβήνεται: ένα λάθος «ακυρώνεται»
 * με αιτιολογία και μένει ορατό, ώστε το αρχείο να είναι αξιόπιστο στον έλεγχο.
 */
export const hygieneLogs = pgTable(
  "hygiene_logs",
  {
    id: serial().primaryKey(),
    kind: text().$type<HygieneLogKind>().notNull(),
    unitId: integer().references(() => hygieneUnits.id),
    taskId: integer().references(() => hygieneTasks.id),
    valueC: numeric({ precision: 5, scale: 1 }),
    /** Εντός ορίων / αποδεκτό. false = χρειάζεται διορθωτική ενέργεια (στο note). */
    ok: boolean().notNull().default(true),
    /** Στοιχεία ανά είδος (π.χ. προμηθευτής, προϊόν, φριτέζα). */
    details: jsonb().$type<Record<string, string>>(),
    /** Σημείωση ή διορθωτική ενέργεια. */
    note: text(),
    employeeId: integer()
      .notNull()
      .references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
    voidedAt: ts(),
    voidReason: text(),
    voidedBy: integer().references(() => employees.id),
  },
  (t) => [index("hygiene_logs_kind_time_idx").on(t.kind, t.createdAt), index("hygiene_logs_time_idx").on(t.createdAt)],
);

export type HygieneDocKind = DocKind;

/** Έγγραφα του φακέλου με ημερομηνία λήξης (πιστοποιητικά υγείας, εκπαίδευση, σύμβαση απεντόμωσης…). */
export const hygieneDocs = pgTable("hygiene_docs", {
  id: serial().primaryKey(),
  kind: text().$type<HygieneDocKind>().notNull().default("other"),
  title: text().notNull(),
  /** Για ποιον (π.χ. όνομα εργαζομένου) ή από ποιον (εταιρεία). */
  person: text(),
  /** YYYY-MM-DD */
  issuedOn: text(),
  expiresOn: text(),
  note: text(),
  active: boolean().notNull().default(true),
  createdAt: ts().notNull().defaultNow(),
});

export const events = pgTable(
  "events",
  {
    id: serial().primaryKey(),
    title: text().notNull(),
    type: text().$type<EventType>().notNull().default("party"),
    status: text().$type<EventStatus>().notNull().default("inquiry"),
    /** Ημερομηνία (YYYY-MM-DD, ώρα Αθήνας) και ώρες έναρξης/λήξης (HH:MM). */
    date: text().notNull(),
    startTime: text().notNull().default("12:00"),
    endTime: text().notNull().default("16:00"),
    guests: integer().notNull().default(0),
    areaId: integer().references(() => areas.id),
    customerName: text().notNull().default(""),
    customerPhone: text(),
    customerEmail: text(),
    priceCents: integer().notNull().default(0),
    depositCents: integer().notNull().default(0),
    depositPaid: boolean().notNull().default(false),
    menuNotes: text(),
    notes: text(),
    /** Στοιχεία παιδικού πάρτι (παιδί, ηλικία, πακέτο, τούρτα…). */
    party: jsonb().$type<PartyDetails>(),
    createdBy: integer().references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [index("events_date_idx").on(t.date), index("events_status_idx").on(t.status)],
);

export const eventsRelations = relations(events, ({ one }) => ({
  area: one(areas, { fields: [events.areaId], references: [areas.id] }),
}));

/* ------------------------------------------------------------------ */
/* Cloud: στατιστικά για συνεταίρους                                    */
/* ------------------------------------------------------------------ */

/** Στιγμιότυπα στατιστικών που στέλνει το κατάστημα στο cloud (ή γράφει τοπικά). */
export const statsSnapshots = pgTable("stats_snapshots", {
  key: text().primaryKey(), // "latest" ή "day:2026-09-29"
  payload: jsonb().notNull(),
  computedAt: ts().notNull(),
  receivedAt: ts().notNull().defaultNow(),
});

/** Συνεταίροι/ιδιοκτήτες με πρόσβαση μόνο ανάγνωσης στο online dashboard. */
export const partnerUsers = pgTable("partner_users", {
  id: serial().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  active: boolean().notNull().default(true),
  lastLoginAt: ts(),
  createdAt: ts().notNull().defaultNow(),
});

/* ------------------------------------------------------------------ */
/* Relations (για το relational query API)                              */
/* ------------------------------------------------------------------ */

export const areasRelations = relations(areas, ({ many, one }) => ({
  tables: many(tables),
  mapAsset: one(assets, { fields: [areas.mapAssetId], references: [assets.id] }),
  barStation: one(printStations, { fields: [areas.barStationId], references: [printStations.id] }),
}));
export const tablesRelations = relations(tables, ({ one }) => ({
  area: one(areas, { fields: [tables.areaId], references: [areas.id] }),
}));
export const categoriesRelations = relations(categories, ({ many, one }) => ({
  products: many(products),
  printStation: one(printStations, { fields: [categories.printStationId], references: [printStations.id] }),
}));
export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  vatRate: one(vatRates, { fields: [products.vatRateId], references: [vatRates.id] }),
  printStation: one(printStations, { fields: [products.printStationId], references: [printStations.id] }),
  modifierGroups: many(productModifierGroups),
  recipeLines: many(recipeLines),
}));
export const modifierGroupsRelations = relations(modifierGroups, ({ many }) => ({
  modifiers: many(modifiers),
  products: many(productModifierGroups),
}));
export const modifiersRelations = relations(modifiers, ({ one }) => ({
  group: one(modifierGroups, { fields: [modifiers.groupId], references: [modifierGroups.id] }),
}));
export const productModifierGroupsRelations = relations(productModifierGroups, ({ one }) => ({
  product: one(products, { fields: [productModifierGroups.productId], references: [products.id] }),
  group: one(modifierGroups, { fields: [productModifierGroups.groupId], references: [modifierGroups.id] }),
}));
export const tableSessionsRelations = relations(tableSessions, ({ one, many }) => ({
  table: one(tables, { fields: [tableSessions.tableId], references: [tables.id] }),
  openedByEmployee: one(employees, { fields: [tableSessions.openedBy], references: [employees.id] }),
  orders: many(orders),
  items: many(orderItems),
  payments: many(payments),
  customer: one(customers, { fields: [tableSessions.customerId], references: [customers.id] }),
  invoiceParty: one(invoiceParties, { fields: [tableSessions.invoicePartyId], references: [invoiceParties.id] }),
}));
export const hygieneLogsRelations = relations(hygieneLogs, ({ one }) => ({
  unit: one(hygieneUnits, { fields: [hygieneLogs.unitId], references: [hygieneUnits.id] }),
  task: one(hygieneTasks, { fields: [hygieneLogs.taskId], references: [hygieneTasks.id] }),
  employee: one(employees, { fields: [hygieneLogs.employeeId], references: [employees.id] }),
}));
export const customersRelations = relations(customers, ({ many }) => ({ sessions: many(tableSessions), stampsLog: many(loyaltyStamps) }));
export const loyaltyStampsRelations = relations(loyaltyStamps, ({ one }) => ({
  customer: one(customers, { fields: [loyaltyStamps.customerId], references: [customers.id] }),
}));
export const ordersRelations = relations(orders, ({ one, many }) => ({
  session: one(tableSessions, { fields: [orders.sessionId], references: [tableSessions.id] }),
  employee: one(employees, { fields: [orders.employeeId], references: [employees.id] }),
  items: many(orderItems),
}));
export const orderItemsRelations = relations(orderItems, ({ one, many }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  session: one(tableSessions, { fields: [orderItems.sessionId], references: [tableSessions.id] }),
  product: one(products, { fields: [orderItems.productId], references: [products.id] }),
  modifiers: many(orderItemModifiers),
  printStation: one(printStations, { fields: [orderItems.printStationId], references: [printStations.id] }),
}));
export const orderItemModifiersRelations = relations(orderItemModifiers, ({ one }) => ({
  item: one(orderItems, { fields: [orderItemModifiers.orderItemId], references: [orderItems.id] }),
}));
export const paymentsRelations = relations(payments, ({ one }) => ({
  session: one(tableSessions, { fields: [payments.sessionId], references: [tableSessions.id] }),
  employee: one(employees, { fields: [payments.employeeId], references: [employees.id] }),
  cashSession: one(cashSessions, { fields: [payments.cashSessionId], references: [cashSessions.id] }),
}));
export const registersRelations = relations(registers, ({ many }) => ({ cashSessions: many(cashSessions) }));
export const fiscalDocumentsRelations = relations(fiscalDocuments, ({ one }) => ({
  session: one(tableSessions, { fields: [fiscalDocuments.sessionId], references: [tableSessions.id] }),
  register: one(registers, { fields: [fiscalDocuments.registerId], references: [registers.id] }),
}));
export const cashSessionsRelations = relations(cashSessions, ({ one, many }) => ({
  register: one(registers, { fields: [cashSessions.registerId], references: [registers.id] }),
  openedByEmployee: one(employees, { fields: [cashSessions.openedBy], references: [employees.id] }),
  closedByEmployee: one(employees, { fields: [cashSessions.closedBy], references: [employees.id] }),
  payments: many(payments),
}));
export const ingredientsRelations = relations(ingredients, ({ one, many }) => ({
  supplier: one(suppliers, { fields: [ingredients.supplierId], references: [suppliers.id] }),
  recipeLines: many(recipeLines),
  movements: many(stockMovements),
}));
export const recipeLinesRelations = relations(recipeLines, ({ one }) => ({
  product: one(products, { fields: [recipeLines.productId], references: [products.id] }),
  modifier: one(modifiers, { fields: [recipeLines.modifierId], references: [modifiers.id] }),
  ingredient: one(ingredients, { fields: [recipeLines.ingredientId], references: [ingredients.id] }),
}));
export const stockMovementsRelations = relations(stockMovements, ({ one }) => ({
  ingredient: one(ingredients, { fields: [stockMovements.ingredientId], references: [ingredients.id] }),
  employee: one(employees, { fields: [stockMovements.employeeId], references: [employees.id] }),
}));
export const suppliersRelations = relations(suppliers, ({ many }) => ({ ingredients: many(ingredients) }));
export const employeesRelations = relations(employees, ({ many }) => ({ orders: many(orders) }));
export const printStationsRelations = relations(printStations, ({ many }) => ({ jobs: many(printJobs) }));
export const goodsReceiptsRelations = relations(goodsReceipts, ({ one, many }) => ({
  supplier: one(suppliers, { fields: [goodsReceipts.supplierId], references: [suppliers.id] }),
  lines: many(goodsReceiptLines),
}));
export const goodsReceiptLinesRelations = relations(goodsReceiptLines, ({ one }) => ({
  receipt: one(goodsReceipts, { fields: [goodsReceiptLines.receiptId], references: [goodsReceipts.id] }),
  ingredient: one(ingredients, { fields: [goodsReceiptLines.ingredientId], references: [ingredients.id] }),
}));
export const printJobsRelations = relations(printJobs, ({ one }) => ({
  station: one(printStations, { fields: [printJobs.stationId], references: [printStations.id] }),
}));

/* ------------------------------------------------------------------ */
/* Έσοδα – έξοδα                                                       */
/* ------------------------------------------------------------------ */

export type FinanceKind = "income" | "expense";
export type FinanceMethod = "cash" | "card" | "bank" | "other";

/**
 * Χειροκίνητες κινήσεις εσόδων/εξόδων (ενοίκιο, ρεύμα, μισθοί, προκαταβολές με μεταφορά…).
 * Οι πληρωμές του ταμείου και οι παραλαβές αποθήκης μετριούνται αυτόματα και ΔΕΝ περνιούνται εδώ.
 */
export const financeEntries = pgTable(
  "finance_entries",
  {
    id: serial().primaryKey(),
    kind: text().$type<FinanceKind>().notNull(),
    /** Ημερομηνία παραστατικού/πληρωμής (YYYY-MM-DD, ώρα Αθήνας). */
    date: text().notNull(),
    category: text().notNull(),
    description: text().notNull().default(""),
    /** Συνολικό ποσό με ΦΠΑ, σε λεπτά. */
    amountCents: integer().notNull(),
    vatCents: integer().notNull().default(0),
    method: text().$type<FinanceMethod>().notNull().default("bank"),
    supplierId: integer().references(() => suppliers.id),
    eventId: integer().references(() => events.id),
    docNumber: text(),
    createdBy: integer().references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [index("finance_entries_date_idx").on(t.date)],
);

export const financeEntriesRelations = relations(financeEntries, ({ one }) => ({
  supplier: one(suppliers, { fields: [financeEntries.supplierId], references: [suppliers.id] }),
  event: one(events, { fields: [financeEntries.eventId], references: [events.id] }),
}));

/* ------------------------------------------------------------------ */
/* Πρόγραμμα προσωπικού (βάρδιες εργασίας)                              */
/* ------------------------------------------------------------------ */

/**
 * Βάρδια εργασίας: ποιος, ποια ημέρα, από–έως, πού. Εσωτερικό πρόγραμμα του καταστήματος· το επίσημο ωράριο
 * δηλώνεται στο ΕΡΓΑΝΗ ΙΙ (ψηφιακή κάρτα εργασίας).
 */
export const workShifts = pgTable(
  "work_shifts",
  {
    id: serial().primaryKey(),
    employeeId: integer()
      .notNull()
      .references(() => employees.id),
    /** Ημέρα έναρξης (YYYY-MM-DD, ώρα Αθήνας). */
    day: text().notNull(),
    /** HH:MM· λήξη ≤ έναρξη σημαίνει ότι η βάρδια τελειώνει την επόμενη ημέρα (π.χ. 18:00–02:00). */
    startTime: text().notNull(),
    endTime: text().notNull(),
    /** Θέση: Μπαρ 1, Κουζίνα, Ταμείο 2, Πάρκο… */
    position: text(),
    note: text(),
    createdBy: integer().references(() => employees.id),
    createdAt: ts().notNull().defaultNow(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [index("work_shifts_day_idx").on(t.day), index("work_shifts_employee_idx").on(t.employeeId, t.day)],
);

export const workShiftsRelations = relations(workShifts, ({ one }) => ({
  employee: one(employees, { fields: [workShifts.employeeId], references: [employees.id] }),
}));
