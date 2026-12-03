import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { httpsRedirect } from "@/proxy";

const req = (url: string, headers: Record<string, string> = {}) => new NextRequest(url, { headers });

describe("https για τα online domains", () => {
  it("http://pda.nidovillage.gr → https με την ίδια διαδρομή (308)", () => {
    const r = httpsRedirect(req("http://pda.nidovillage.gr/login?next=%2Fcashier", { host: "pda.nidovillage.gr", "x-forwarded-proto": "http" }))!;
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe("https://pda.nidovillage.gr/login?next=%2Fcashier");
    expect(httpsRedirect(req("http://pos.nidovillage.gr/order", { host: "pos.nidovillage.gr" }))!.headers.get("location")).toBe("https://pos.nidovillage.gr/order");
  });
  it("δεν αγγίζει https, το κατάστημα (LAN/localhost) ή άλλα domains", () => {
    expect(httpsRedirect(req("https://pda.nidovillage.gr/login", { host: "pda.nidovillage.gr", "x-forwarded-proto": "https" }))).toBeNull();
    expect(httpsRedirect(req("http://192.168.1.20:3000/cashier", { host: "192.168.1.20:3000" }))).toBeNull();
    expect(httpsRedirect(req("http://localhost:3000/", { host: "localhost:3000" }))).toBeNull();
    expect(httpsRedirect(req("http://example.com/", { host: "example.com", "x-forwarded-proto": "http" }))).toBeNull();
  });
});
