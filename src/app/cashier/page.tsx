import { requirePageUser } from "@/server/page-auth";
import { hasRole } from "@/server/auth";
import { getMenu } from "@/server/services/catalog";
import { deviceRegister } from "@/server/services/device-register";
import { tillSnapshot, topProducts } from "@/server/services/till";
import { listAreas } from "@/server/services/floor";
import { getSettings } from "@/server/services/settings";
import { Shell } from "@/components/shell";
import { OpenShiftPanel, RegisterPicker } from "./shift-panels";
import { TillScreen } from "./till-screen";

export const dynamic = "force-dynamic";

/**
 * Ταμείο self-service. Τρεις καταστάσεις: (1) η συσκευή δεν έχει διαλέξει ταμείο, (2) το ταμείο δεν έχει ανοιχτή βάρδια,
 * (3) γρήγορη πώληση. Ο κατάλογος φορτώνεται εδώ ΜΙΑ φορά και μένει στον browser.
 */
export default async function CashierPage() {
  const user = await requirePageUser("cashier", "manager", "admin");
  const { registers, register, locked } = await deviceRegister(user.id);
  if (!register && locked) {
    return (
      <Shell user={user} active="/cashier" title="Ταμείο">
        <main className="flex-1 w-full max-w-md mx-auto p-4">
          <div className="card p-6 text-center space-y-2">
            <h1 className="text-xl font-bold">Το ταμείο αυτού του κωδικού είναι ανενεργό</h1>
            <p className="text-sm text-ink-2">Ζήτησε από τον διαχειριστή να το ενεργοποιήσει (Ρυθμίσεις → Ταμεία) ή να αλλάξει τον κωδικό (Προσωπικό).</p>
          </div>
        </main>
      </Shell>
    );
  }
  if (!register) {
    return (
      <Shell user={user} active="/cashier" title="Ταμείο">
        <RegisterPicker
          isAdmin={user.role === "admin"}
          registers={registers.map((r) => ({ id: r.id, name: r.name, openShift: r.openShift ? { openedAt: r.openShift.openedAt.toISOString(), openedBy: r.openShift.openedBy } : null }))}
        />
      </Shell>
    );
  }
  // Οι χώροι QR (τι δέχεται κάθε ταμείο) εμφανίζονται μόνο όταν είναι ανοιχτές οι παραγγελίες QR.
  const [allAreas, settings] = await Promise.all([listAreas(), getSettings()]);
  const areas = settings.qrOrdering ? allAreas.map((a) => ({ id: a.id, name: a.name })) : [];
  if (!register.openShift) {
    // Προεπιλογή QR: ο χώρος του ταμείου (αν έχει) αλλιώς όλοι οι χώροι, και τα πακέτα.
    const defaultQr = { areaIds: register.areaId && areas.some((a) => a.id === register.areaId) ? [register.areaId] : areas.map((a) => a.id), takeaway: true };
    const qrOthers = registers
      .filter((r) => r.id !== register.id && r.openShift)
      .map((r) => ({ registerName: r.name, qrAreaIds: r.openShift!.qrAreaIds, qrTakeaway: r.openShift!.qrTakeaway }));
    return (
      <Shell user={user} active="/cashier" title="Ταμείο">
        <OpenShiftPanel key={register.id} register={{ id: register.id, name: register.name }} canSwitch={!locked && registers.length > 1} areas={areas} defaultQr={defaultQr} qrOthers={qrOthers} />
      </Shell>
    );
  }
  const [fullMenu, frequentIds, snapshot] = await Promise.all([getMenu(), topProducts(), tillSnapshot(register.id)]);
  // Ταμείο με συγκεκριμένες κατηγορίες (π.χ. «Πάρκο» → μόνο εισιτήρια): δείχνει μόνο αυτές.
  const menu = register.categoryIds ? fullMenu.filter((c) => register.categoryIds!.includes(c.id)) : fullMenu;
  const ticketsOnly = menu.length > 0 && menu.every((c) => c.ticket);
  return (
    <Shell user={user} active="/cashier" title="Ταμείο">
      <TillScreen
        key={`${register.id}-${register.openShift.id}`}
        register={{ id: register.id, name: register.name }}
        userName={user.name}
        canDiscount={hasRole(user, "manager")}
        menu={menu}
        frequentIds={frequentIds}
        initial={snapshot}
        areas={areas}
        irisQrUrl={settings.irisQrAssetId ? `/api/assets/${settings.irisQrAssetId}` : null}
        locked={locked}
        ticketsOnly={ticketsOnly}
      />
    </Shell>
  );
}
