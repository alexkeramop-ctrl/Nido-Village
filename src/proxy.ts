import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";

const PUBLIC = ["/login", "/partners/login", "/api/health", "/api/sync", "/api/public", "/api/assets", "/api/print-bridge", "/bridge", "/order", "/pickup", "/brand", "/icons", "/manifest.webmanifest", "/sw.js", "/offline", "/offline.html"];

function secret() {
  return new TextEncoder().encode(process.env.NIDO_SECRET ?? "nido-village-dev-secret-change-me");
}

/** Παλιά διεύθυνση: όλα πάνε στο pos (μένει μόνο ως προώθηση, για τυπωμένα QR και αποθηκευμένους συνδέσμους). */
const LEGACY_HOSTS: Record<string, string> = { "pda.nidovillage.gr": "pos.nidovillage.gr" };

/**
 * Online (*.nidovillage.gr) μόνο με https: σε http το PIN και το cookie της σύνδεσης ταξιδεύουν χωρίς κρυπτογράφηση.
 * Το παλιό pda.nidovillage.gr στέλνει στο pos.nidovillage.gr με την ίδια διαδρομή (π.χ. QR μενού /order/…).
 * Στο κατάστημα (local-first, IP του LAN / localhost) δεν αλλάζει τίποτα.
 */
export function httpsRedirect(req: NextRequest): NextResponse | null {
  const host = (req.headers.get("host") ?? req.nextUrl.host).split(":")[0].toLowerCase();
  if (!/(^|\.)nidovillage\.gr$/.test(host)) return null;
  const target = LEGACY_HOSTS[host];
  const proto = (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")).split(",")[0].trim().toLowerCase();
  if (!target && proto !== "http") return null;
  const url = new URL(req.nextUrl.pathname + req.nextUrl.search, `https://${target ?? host}`);
  return NextResponse.redirect(url, 308);
}

export async function proxy(req: NextRequest) {
  const secure = httpsRedirect(req);
  if (secure) return secure;
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();

  if (pathname.startsWith("/partners")) {
    const token = req.cookies.get("nido_partner")?.value;
    if (token) {
      try {
        await jwtVerify(token, secret());
        return NextResponse.next();
      } catch {
        /* fallthrough */
      }
    }
    return NextResponse.redirect(new URL("/partners/login", req.url));
  }

  const token = req.cookies.get("nido_session")?.value;
  if (token) {
    try {
      await jwtVerify(token, secret());
      return NextResponse.next();
    } catch {
      /* fallthrough */
    }
  }
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL("/login", req.url);
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|icons/|brand/|.*\\.(?:png|svg|webp|jpg|ico)$).*)"],
};
