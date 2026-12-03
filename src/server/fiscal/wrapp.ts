/**
 * Wrapp (αδειοδοτημένος πάροχος ΥΠΑΗΕΣ): σύνδεση με το API τους για αποδείξεις στο myDATA.
 * Τεκμηρίωση: https://wrapp.ai/api/documentation.md · OpenAPI: https://wrapp.ai/openapi.json
 *
 * Ρυθμίσεις (Cloudflare → Variables and Secrets):
 *   WRAPP_API_KEY  (Secret)  το API key του λογαριασμού
 *   WRAPP_EMAIL    (Secret)  το email σύνδεσης ή, αντί γι' αυτό, WRAPP_USER_ID (το Wrapp user id)
 *   WRAPP_ENV      (Text)    "staging" (δοκιμαστικό, προεπιλογή) ή "production" (πραγματικές αποδείξεις)
 *
 * Σε αυτό το στάδιο υπάρχει μόνο ο ΕΛΕΓΧΟΣ σύνδεσης (στοιχεία λογαριασμού, βιβλία παραστατικών, POS). Δεν εκδίδεται τίποτα.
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

type ApiErrors = { errors?: { status?: string; title?: string; code?: string; pay_url?: string }[] };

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
    throw new WrappError("Δεν υπάρχει σύνδεση με τη Wrapp ή άργησε να απαντήσει. Δοκίμασε ξανά.", "network");
  }
}

async function errorOf(res: Response, fallback: string): Promise<WrappError> {
  const body = (await res.json().catch(() => null)) as ApiErrors | null;
  const e = body?.errors?.[0];
  if (e?.code === "subscription_inactive") return new WrappError("Η συνδρομή στη Wrapp έχει λήξει: ανανέωσέ τη για να εκδίδονται αποδείξεις.", e.code, res.status);
  if (e?.code === "too_many_failed_logins") return new WrappError("Πολλές αποτυχημένες συνδέσεις: η Wrapp μπλόκαρε το κλειδί για 15 λεπτά. Έλεγξε κλειδί και email.", e.code, res.status);
  if (res.status === 429) return new WrappError("Πολλά αιτήματα προς τη Wrapp. Δοκίμασε ξανά σε ένα λεπτό.", "rate_limited", res.status);
  return new WrappError(`${fallback} (${res.status}${e?.title ? `: ${e.title}` : ""})`, e?.code ?? null, res.status);
}

async function login(cfg: WrappConfig, force = false): Promise<string> {
  const forKey = `${cfg.baseUrl}|${cfg.email ?? cfg.userId}`;
  if (!force && cachedJwt && cachedJwt.forKey === forKey && cachedJwt.until > Date.now()) return cachedJwt.jwt;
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
  return jwt;
}

/** GET με το JWT· αν έχει λήξει (401), ξανασυνδέεται μία φορά. */
async function get<T>(cfg: WrappConfig, path: string): Promise<T> {
  let res = await call(cfg, path, { method: "GET", auth: await login(cfg) });
  if (res.status === 401) res = await call(cfg, path, { method: "GET", auth: await login(cfg, true) });
  if (!res.ok) throw await errorOf(res, `Η Wrapp απάντησε με σφάλμα στο ${path}`);
  return (await res.json()) as T;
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
  return {
    env: cfg.env,
    tenant: { email: tenant.email ?? null, planName: tenant.plan_name ?? null, readyToIssue: Boolean(tenant.issue_invoice_status), billingStatus: tenant.billing?.status ?? null },
    branches: (Array.isArray(branches) ? branches : []).map((b) => ({ id: b.id, name: b.name, code: b.code ?? null })),
    billingBooks,
    posDevices,
    missing,
  };
}
