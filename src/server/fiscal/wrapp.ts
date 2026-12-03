/**
 * Wrapp (αδειοδοτημένος πάροχος ΥΠΑΗΕΣ): σύνδεση με το API τους για αποδείξεις στο myDATA.
 * Τεκμηρίωση: https://wrapp.ai/api/documentation.md · OpenAPI: https://wrapp.ai/openapi.json
 *
 * Ρυθμίσεις (Cloudflare → Variables and Secrets):
 *   WRAPP_API_KEY  (Secret)  το API key του λογαριασμού
 *   WRAPP_EMAIL    (Secret)  το email σύνδεσης ή, αντί γι' αυτό, WRAPP_USER_ID (το Wrapp user id)
 *   WRAPP_ENV      (Text)    "staging" (δοκιμαστικό, προεπιλογή) ή "production" (πραγματικές αποδείξεις)
 *
 * Εδώ: έλεγχος σύνδεσης (λογαριασμός, βιβλία, POS), έκδοση απόδειξης (POST /invoices) και ανάγνωσή της (GET /invoices/:id).
 * Το τι και πότε εκδίδεται αποφασίζεται στο services/fiscal.ts.
 * Το κλειδί δεν γράφεται ποτέ σε μηνύματα, logs ή απαντήσεις.
 */

export type WrappEnv = "staging" | "production";

export type WrappConfig = { env: WrappEnv; baseUrl: string; apiKey: string; email: string | null; userId: string | null };

const BASE: Record<WrappEnv, string> = { staging: "https://staging.wrapp.ai/api/v1", production: "https://wrapp.ai/api/v1" };
/** Το JWT ισχύει 24 ώρες· το ανανεώνουμε λίγο νωρίτερα. */
const JWT_TTL_MS = 23 * 60 * 60 * 1000;
const TIMEOUT_MS = 20_000;

export class WrappError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    readonly status: number | null = null,
    /** true = δεν ξέρουμε αν εκδόθηκε (δίκτυο, 5xx, 429): η επανάληψη γίνεται με ΤΟ ΙΔΙΟ external_id. */
    readonly uncertain: boolean = false,
  ) {
    super(message);
  }
}

/**
 * Το περιβάλλον από το WRAPP_ENV. Πραγματικές αποδείξεις ΜΟΝΟ με ρητό "production" (ή "wrapp.ai", όπως το γράφει η Wrapp)·
 * οτιδήποτε άλλο ("staging", "staging.wrapp.ai", κενό) = δοκιμαστικό.
 */
export function wrappEnvOf(value: string | undefined): WrappEnv {
  const v = (value ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return v === "production" || v === "wrapp.ai" || v === "www.wrapp.ai" ? "production" : "staging";
}

/** Οι ρυθμίσεις από το περιβάλλον, ή null αν λείπει το κλειδί ή ο χρήστης. */
export function wrappConfig(env: Record<string, string | undefined> = process.env): WrappConfig | null {
  const apiKey = env.WRAPP_API_KEY?.trim();
  const email = env.WRAPP_EMAIL?.trim() || null;
  const userId = env.WRAPP_USER_ID?.trim() || null;
  if (!apiKey || (!email && !userId)) return null;
  const which = wrappEnvOf(env.WRAPP_ENV);
  return { env: which, baseUrl: BASE[which], apiKey, email, userId };
}

/** Τι υπάρχει ρυθμισμένο (χωρίς τιμές), για να το δείχνουν οι Ρυθμίσεις. */
export function wrappSetupStatus(env: Record<string, string | undefined> = process.env) {
  return {
    configured: wrappConfig(env) !== null,
    hasKey: Boolean(env.WRAPP_API_KEY?.trim()),
    hasUser: Boolean(env.WRAPP_EMAIL?.trim() || env.WRAPP_USER_ID?.trim()),
    env: wrappEnvOf(env.WRAPP_ENV),
  };
}

type ApiError = { status?: string; title?: string; message?: string; code?: string; pay_url?: string };
type ApiErrors = { status?: string; errors?: ApiError[] };

/**
 * Πού κρατιέται το JWT ανάμεσα στα αιτήματα. Στο Cloudflare κάθε isolate ξεκινά άδειο, οπότε χωρίς αποθήκευση στη
 * βάση θα γινόταν νέα σύνδεση (και κλήση API) σε κάθε κρύα εκκίνηση. Ορίζεται από το services/fiscal.ts.
 */
export type WrappJwtStore = {
  load(forKey: string): Promise<{ jwt: string; until: number } | null>;
  save(forKey: string, jwt: string, until: number): Promise<void>;
};
let jwtStore: WrappJwtStore | null = null;
export function setWrappJwtStore(store: WrappJwtStore | null) {
  jwtStore = store;
}

let cachedJwt: { forKey: string; jwt: string; until: number } | null = null;

/** Για τα tests. */
export function resetWrappSession() {
  cachedJwt = null;
}

async function call(cfg: WrappConfig, path: string, init: RequestInit & { auth?: string }): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
  if (init.auth) headers.Authorization = `Bearer ${init.auth}`;
  try {
    return await fetch(`${cfg.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new WrappError("Δεν υπάρχει σύνδεση με τη Wrapp ή άργησε να απαντήσει. Δοκίμασε ξανά.", "network", null, true);
  }
}

/** Ελληνικό μήνυμα για τους γνωστούς κωδικούς της Wrapp. */
const KNOWN: Record<string, string> = {
  subscription_inactive: "Η συνδρομή στη Wrapp έχει λήξει: ανανέωσέ τη για να εκδίδονται αποδείξεις.",
  too_many_failed_logins: "Πολλές αποτυχημένες συνδέσεις: η Wrapp μπλόκαρε το κλειδί για 15 λεπτά. Έλεγξε κλειδί και email.",
  provider_required: "Δεν είναι ενεργός ο πάροχος στη Wrapp: ενεργοποίησέ τον στον λογαριασμό Wrapp.",
  my_data_credentials_required: "Λείπουν τα στοιχεία myDATA στη Wrapp: Ρυθμίσεις → MyDATA Settings (τα δίνει ο λογιστής).",
  plan_without_pos: "Το πακέτο Wrapp δεν περιλαμβάνει σύνδεση POS (χρειάζεται Core ή μεγαλύτερο).",
  billing_book_type_mismatch: "Το βιβλίο παραστατικών δεν είναι του σωστού τύπου (Ρυθμίσεις → Wrapp).",
};

async function errorOf(res: Response, fallback: string): Promise<WrappError> {
  const body = (await res.json().catch(() => null)) as ApiErrors | null;
  const errs = Array.isArray(body?.errors) ? body!.errors! : [];
  const e = errs[0];
  const uncertain = res.status >= 500 || res.status === 429;
  if (e?.code && KNOWN[e.code]) return new WrappError(KNOWN[e.code], e.code, res.status, uncertain);
  if (res.status === 429) return new WrappError("Πολλά αιτήματα προς τη Wrapp. Δοκίμασε ξανά σε ένα λεπτό.", "rate_limited", res.status, true);
  const text = errs
    .slice(0, 3)
    .map((x) => [x.code && /^\d+$/.test(x.code) ? `[${x.code}]` : "", x.title ?? x.message ?? ""].join(" ").trim())
    .filter(Boolean)
    .join(" · ");
  const prefix = body?.status === "myDATA Errors" || body?.status === "myData Errors" ? "Το myDATA απέρριψε την απόδειξη" : fallback;
  return new WrappError(`${prefix} (${res.status}${text ? `: ${text}` : ""})`, e?.code ?? null, res.status, uncertain);
}

async function login(cfg: WrappConfig, force = false): Promise<string> {
  const forKey = `${cfg.baseUrl}|${cfg.email ?? cfg.userId}`;
  if (!force && cachedJwt && cachedJwt.forKey === forKey && cachedJwt.until > Date.now()) return cachedJwt.jwt;
  if (!force && jwtStore) {
    const stored = await jwtStore.load(forKey).catch(() => null);
    if (stored && stored.until > Date.now()) {
      cachedJwt = { forKey, ...stored };
      return stored.jwt;
    }
  }
  const body = cfg.email ? { api_key: cfg.apiKey, email: cfg.email } : { api_key: cfg.apiKey, wrapp_user_id: cfg.userId };
  const res = await call(cfg, "/login", { method: "POST", body: JSON.stringify(body) });
  if (res.status === 403 || res.status === 401) {
    const err = await errorOf(res, "Η Wrapp δεν δέχτηκε τη σύνδεση");
    if (err.code) throw err;
    throw new WrappError("Η Wrapp δεν δέχτηκε το κλειδί ή το email. Έλεγξε WRAPP_API_KEY και WRAPP_EMAIL (και ότι είναι του σωστού περιβάλλοντος).", "auth", res.status);
  }
  if (!res.ok) throw await errorOf(res, "Η σύνδεση με τη Wrapp απέτυχε");
  const data = (await res.json().catch(() => null)) as { data?: { attributes?: { jwt?: string } } } | null;
  const jwt = data?.data?.attributes?.jwt;
  if (!jwt) throw new WrappError("Η Wrapp δεν έδωσε κλειδί συνεδρίας.", "no_jwt");
  cachedJwt = { forKey, jwt, until: Date.now() + JWT_TTL_MS };
  await jwtStore?.save(forKey, jwt, cachedJwt.until).catch(() => undefined);
  return jwt;
}

/** Αίτημα με το JWT· αν έχει λήξει (401), ξανασυνδέεται μία φορά. */
async function authed(cfg: WrappConfig, path: string, init: RequestInit = { method: "GET" }): Promise<Response> {
  const res = await call(cfg, path, { ...init, auth: await login(cfg) });
  if (res.status !== 401) return res;
  return call(cfg, path, { ...init, auth: await login(cfg, true) });
}

async function get<T>(cfg: WrappConfig, path: string): Promise<T> {
  const res = await authed(cfg, path);
  if (!res.ok) throw await errorOf(res, `Η Wrapp απάντησε με σφάλμα στο ${path}`);
  return (await res.json()) as T;
}

/** Ένα παραστατικό όπως το επιστρέφει η Wrapp (έκδοση ή ανάγνωση). */
export type WrappInvoice = {
  id: string;
  /** true = δεν έχει ολοκληρωθεί ακόμη (π.χ. περιμένει το myDATA ή το POS): ξαναρωτάμε με το id. */
  pending: boolean;
  mark: string | null;
  uid: string | null;
  qrUrl: string | null;
  series: string | null;
  num: number | null;
  authCode: string | null;
  /** 2 = χάθηκε η σύνδεση Wrapp–ΑΑΔΕ: η απόδειξη ισχύει (UID/QR) και διαβιβάζεται αυτόματα αργότερα. */
  transmissionFailure: number | null;
  url: string | null;
  externalId: string | null;
  cancelledByMark: string | null;
  billingWarning: string | null;
};

type RawInvoice = {
  id?: string;
  invoice_id?: string;
  status?: string;
  my_data_mark?: string | null;
  my_data_uid?: string | null;
  my_data_qr_url?: string | null;
  series?: string | null;
  num?: number | null;
  authentication_code?: string | null;
  transmission_failure?: number | null;
  wrapp_invoice_url?: string | null;
  external_id?: string | null;
  cancelled_by_mark?: string | null;
  billing_warning?: { title?: string } | null;
};

export function parseWrappInvoice(raw: RawInvoice): WrappInvoice {
  const id = raw.id ?? raw.invoice_id;
  if (!id) throw new WrappError("Η Wrapp απάντησε χωρίς id παραστατικού.", "no_id");
  // «pending» χωρίς UID = δεν έχει ολοκληρωθεί· «pending» με UID (transmission_failure 2) = έγκυρο, διαβιβάζεται αργότερα.
  const pending = raw.status === "pending" && !raw.my_data_uid && !raw.my_data_mark;
  return {
    id,
    pending,
    mark: raw.my_data_mark ?? null,
    uid: raw.my_data_uid ?? null,
    qrUrl: raw.my_data_qr_url ?? null,
    series: raw.series ?? null,
    num: typeof raw.num === "number" ? raw.num : null,
    authCode: raw.authentication_code ?? null,
    transmissionFailure: raw.transmission_failure ?? null,
    url: raw.wrapp_invoice_url ?? null,
    externalId: raw.external_id ?? null,
    cancelledByMark: raw.cancelled_by_mark ?? null,
    billingWarning: raw.billing_warning?.title ?? null,
  };
}

/** Έκδοση παραστατικού (POST /invoices). Ρίχνει WrappError· με code "external_id_taken" όταν υπάρχει ήδη. */
export async function wrappIssueInvoice(cfg: WrappConfig, body: object): Promise<WrappInvoice> {
  const res = await authed(cfg, "/invoices", { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw await errorOf(res, "Η Wrapp δεν εξέδωσε την απόδειξη");
  const raw = (await res.json().catch(() => null)) as RawInvoice | null;
  if (!raw) throw new WrappError("Η Wrapp απάντησε χωρίς στοιχεία παραστατικού.", "no_body", res.status, true);
  return parseWrappInvoice(raw);
}

/** Ανάγνωση παραστατικού με το id της Wrapp ή με το δικό μας external_id. null αν δεν υπάρχει. */
export async function wrappFindInvoice(cfg: WrappConfig, idOrExternalId: string): Promise<WrappInvoice | null> {
  const res = await authed(cfg, `/invoices/${encodeURIComponent(idOrExternalId)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw await errorOf(res, "Η Wrapp δεν έδωσε το παραστατικό");
  const raw = (await res.json().catch(() => null)) as RawInvoice | null;
  return raw ? parseWrappInvoice(raw) : null;
}

export type WrappBillingBook = { id: string; name: string; series: string; invoiceTypeCode: string; nextNumber: number | null };
export type WrappCheck = {
  env: WrappEnv;
  tenant: { email: string | null; planName: string | null; readyToIssue: boolean; billingStatus: string | null };
  branches: { id: string; name: string; code: string | null }[];
  billingBooks: WrappBillingBook[];
  posDevices: { id: string; name: string; terminalId: string | null }[];
  /** Τι λείπει για να εκδίδονται αποδείξεις από το ταμείο. */
  missing: string[];
};

/** Έλεγχος σύνδεσης: συνδέεται και διαβάζει λογαριασμό, υποκαταστήματα, βιβλία παραστατικών και POS. Δεν εκδίδει τίποτα. */
export async function wrappConnectionCheck(env: Record<string, string | undefined> = process.env): Promise<WrappCheck> {
  const cfg = wrappConfig(env);
  if (!cfg) throw new WrappError("Δεν έχουν οριστεί τα στοιχεία της Wrapp (WRAPP_API_KEY και WRAPP_EMAIL στο Cloudflare).", "not_configured");
  type Tenant = { email?: string; plan_name?: string | null; issue_invoice_status?: boolean; billing?: { status?: string } };
  const tenant = await get<Tenant>(cfg, "/tenant_details");
  const [branches, books, pos] = await Promise.all([
    get<{ id: string; name: string; code?: string }[]>(cfg, "/branches"),
    get<{ id: string; name: string; series: string; invoice_type_code: string; number?: number }[]>(cfg, "/billing_books"),
    get<{ id: string; name: string; terminal_id?: string }[]>(cfg, "/pos_devices"),
  ]);
  const billingBooks = (Array.isArray(books) ? books : []).map((b) => ({
    id: b.id,
    name: b.name,
    series: b.series,
    invoiceTypeCode: String(b.invoice_type_code),
    nextNumber: typeof b.number === "number" ? b.number + 1 : null,
  }));
  const posDevices = (Array.isArray(pos) ? pos : []).map((p) => ({ id: p.id, name: p.name, terminalId: p.terminal_id ?? null }));
  const missing: string[] = [];
  if (!tenant.issue_invoice_status) missing.push("Ο λογαριασμός δεν είναι ακόμη έτοιμος για έκδοση (ρυθμίσεις myDATA ή πακέτο με API στη Wrapp).");
  if (!billingBooks.some((b) => b.invoiceTypeCode === "11.1")) missing.push("Δεν υπάρχει βιβλίο «Απόδειξη Λιανικής Πώλησης» (11.1).");
  if (!billingBooks.some((b) => b.invoiceTypeCode === "11.4")) missing.push("Δεν υπάρχει βιβλίο «Πιστωτικό Στοιχείο Λιανικής» (11.4) για επιστροφές.");
  if (!posDevices.length) missing.push("Δεν έχει δηλωθεί POS καρτών (χρειάζεται για πληρωμές με κάρτα).");
  if (!billingBooks.some((b) => b.invoiceTypeCode === "1.1" || b.invoiceTypeCode === "2.1"))
    missing.push("Δεν υπάρχει βιβλίο τιμολογίων (1.1 Πώλησης ή 2.1 Παροχής Υπηρεσιών): χωρίς αυτό το ταμείο βγάζει μόνο αποδείξεις, όχι τιμολόγια σε επιχειρήσεις.");
  return {
    env: cfg.env,
    tenant: { email: tenant.email ?? null, planName: tenant.plan_name ?? null, readyToIssue: Boolean(tenant.issue_invoice_status), billingStatus: tenant.billing?.status ?? null },
    branches: (Array.isArray(branches) ? branches : []).map((b) => ({ id: b.id, name: b.name, code: b.code ?? null })),
    billingBooks,
    posDevices,
    missing,
  };
}

/** Στοιχεία επιχείρησης από τον ΑΦΜ (μητρώο ΑΑΔΕ μέσω Wrapp). */
export type WrappVatResult = { vat: string; name: string; street: string; number: string; city: string; postalCode: string };

/** GET /vat_search?vat=…&country_code=EL. null αν δεν βρέθηκε ο ΑΦΜ. */
export async function wrappVatSearch(cfg: WrappConfig, vat: string): Promise<WrappVatResult | null> {
  const res = await authed(cfg, `/vat_search?vat=${encodeURIComponent(vat)}&country_code=EL`);
  type Raw = { vat_no?: string; name?: string; city?: string; address?: string; postal_code?: string; street_number?: string; errors?: { title?: string }[] };
  if (!res.ok) {
    // «Vat not found»: δεν είναι σφάλμα σύνδεσης, απλώς δεν υπάρχει (ή δεν είναι ενεργός) ο ΑΦΜ.
    if (res.status === 404 || res.status === 422 || res.status === 400) {
      const body = (await res.clone().json().catch(() => null)) as Raw | null;
      if (res.status === 404 || (body?.errors ?? []).some((e) => /not found/i.test(e.title ?? ""))) return null;
    }
    throw await errorOf(res, "Η αναζήτηση ΑΦΜ στη Wrapp απέτυχε");
  }
  const raw = (await res.json().catch(() => null)) as Raw | null;
  if (!raw || raw.errors || !raw.name) return null;
  const s = (v: unknown) => String(v ?? "").trim();
  return { vat: s(raw.vat_no) || vat, name: s(raw.name), street: s(raw.address), number: s(raw.street_number), city: s(raw.city), postalCode: s(raw.postal_code).replace(/\D/g, "") };
}
