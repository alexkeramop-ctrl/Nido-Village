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
  const { registers, register } = await deviceRegister();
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
        <OpenShiftPanel key={register.id} register={{ id: register.id, name: register.name }} canSwitch={registers.length > 1} areas={areas} defaultQr={defaultQr} qrOthers={qrOthers} />
      </Shell>
    );
  }
  const [menu, frequentIds, snapshot] = await Promise.all([getMenu(), topProducts(), tillSnapshot(register.id)]);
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
      />
    </Shell>
  );
}
