import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { seeded, employeeByName, productByName } from "./helpers";
import { loginWithPin } from "@/server/auth";
import { setupTillCodes, PARK_TICKETS } from "@/server/services/setup";
import { assertShiftAllowed, deviceRegister } from "@/server/services/device-register";
import { listRegisters, openRegisterShift } from "@/server/services/registers";
import { quickSale, type TillEmployee } from "@/server/services/till";
import { ticketHours } from "@/server/printing/templates";
import { getMenu } from "@/server/services/catalog";

let admin: { id: number };
let codes: Awaited<ReturnType<typeof setupTillCodes>>;
let ref = 0;
const clientRef = () => `codes-${++ref}-${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  await seeded();
  admin = await employeeByName("Αλέξης");
  codes = await setupTillCodes(admin.id);
});

describe("κωδικοί ταμείων: μπαρ 1, μπαρ 2, πάρκο", () => {
  it("φτιάχνει 3 κωδικούς ταμία δεμένους στα 2 ταμεία μπαρ και στο Πάρκο, που πουλά μόνο εισιτήρια", async () => {
    expect(codes.created.map((c) => c.name)).toEqual(["Ταμείο μπαρ 1", "Ταμείο μπαρ 2", "Ταμείο πάρκου"]);
    expect(new Set(codes.created.map((c) => c.pin)).size).toBe(3);
    for (const c of codes.created) expect(c.pin).toMatch(/^\d{4}$/);
    const regs = await listRegisters();
    const park = regs.find((r) => r.name === "Πάρκο")!;
    const db = await getDb();
    const cat = await db.query.categories.findFirst({ where: eq(schema.categories.name, "Εισιτήρια") });
    expect(cat!.ticket).toBe(true);
    expect(park.categoryIds).toEqual([cat!.id]);
    const tickets = await db.query.products.findMany({ where: eq(schema.products.categoryId, cat!.id) });
    expect(tickets.map((t) => t.name).sort()).toEqual(PARK_TICKETS.map(([n]) => n).sort());
    expect(codes.created.find((c) => c.name === "Ταμείο πάρκου")!.registerName).toBe("Πάρκο");
  });

  it("ξανά: τίποτα διπλό", async () => {
    const again = await setupTillCodes(admin.id);
    expect(again.created).toEqual([]);
    expect(again.existing).toHaveLength(3);
    expect(again.newTickets).toBe(0);
    expect((await listRegisters()).filter((r) => r.name === "Πάρκο")).toHaveLength(1);
  });

  it("το PIN του πάρκου ανοίγει ΜΟΝΟ το Πάρκο και δεν πουλά από άλλη βάρδια", async () => {
    const parkPin = codes.created.find((c) => c.name === "Ταμείο πάρκου")!.pin;
    const user = (await loginWithPin(parkPin))!;
    expect(user).toMatchObject({ name: "Ταμείο πάρκου", role: "cashier" });
    const dev = await deviceRegister(user.id);
    expect(dev.locked).toBe(true);
    expect(dev.register?.name).toBe("Πάρκο");
    const bar1 = (await listRegisters()).find((r) => r.name === codes.created[0].registerName)!;
    const barShift = await openRegisterShift(bar1.id, 0, admin.id);
    await expect(assertShiftAllowed(user.id, barShift.id)).rejects.toThrow(/μόνο το δικό του ταμείο/);
    const parkShift = await openRegisterShift(dev.register!.id, 0, user.id);
    await expect(assertShiftAllowed(user.id, parkShift.id)).resolves.toBeUndefined();
  });

  it("Πάρκο: πουλά εισιτήριο (τυπώνεται εισιτήριο με ώρα λήξης), αρνείται καφέ", async () => {
    const parkPin = codes.created.find((c) => c.name === "Ταμείο πάρκου")!.pin;
    const user = (await loginWithPin(parkPin))! as TillEmployee;
    const park = (await listRegisters()).find((r) => r.name === "Πάρκο")!;
    const shiftId = park.openShift!.id;
    const ticket = await productByName("Είσοδος παιδιού · 2 ώρες");
    const coffee = await productByName("Espresso");
    await expect(quickSale({ cashSessionId: shiftId, clientRef: clientRef(), lines: [{ productId: coffee.id, qty: 1 }], tender: { cashCents: coffee.priceCents, cardCents: 0 } }, user)).rejects.toThrow(
      /«Πάρκο» δεν πουλά «Espresso»/,
    );
    const sale = await quickSale({ cashSessionId: shiftId, clientRef: clientRef(), lines: [{ productId: ticket.id, qty: 2 }], tender: { cashCents: ticket.priceCents * 2, cardCents: 0 } }, user);
    const db = await getDb();
    const job = await db.query.printJobs.findFirst({ where: eq(schema.printJobs.kind, "entry_ticket"), with: { station: true } });
    expect(job!.station.kind).toBe("receipt");
    expect(job!.renderedText).toContain("ΕΙΣΙΤΗΡΙΟ");
    expect(job!.renderedText).toMatch(/2 X ΕΙΣΟΔΟΣ ΠΑΙΔΙΟΥ/);
    expect(job!.renderedText).toMatch(/έως \d{2}:\d{2}/);
    expect(job!.renderedText).toContain(`Αρ. ${sale.sessionId}`);
    // Τα εισιτήρια δεν πάνε σε κουζίνα/μπαρ.
    const kitchenJobs = await db.query.printJobs.findMany({ where: eq(schema.printJobs.kind, "kitchen_ticket") });
    expect(kitchenJobs.filter((j) => (j.renderedText ?? "").includes("Είσοδος"))).toHaveLength(0);
  });

  it("το μενού σημαίνει την κατηγορία εισιτηρίων· οι ώρες βγαίνουν από το όνομα", async () => {
    const menu = await getMenu();
    expect(menu.find((c) => c.name === "Εισιτήρια")!.ticket).toBe(true);
    expect(menu.find((c) => c.name === "Καφέδες")!.ticket).toBe(false);
    expect(ticketHours("Είσοδος παιδιού · 2 ώρες")).toBe(2);
    expect(ticketHours("Επιπλέον ώρα παιδιού · 1 ώρα")).toBe(1);
    expect(ticketHours("1,5 ώρες")).toBe(1.5);
    expect(ticketHours("Είσοδος παιδιού · όλη μέρα")).toBeNull();
  });
});
