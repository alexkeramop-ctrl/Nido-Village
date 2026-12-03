/** Τα 14 αλλεργιογόνα του Κανονισμού (ΕΕ) 1169/2011 (Παράρτημα II). Κοινό σε διαχείριση, ταμείο και QR μενού. */
export const ALLERGENS = [
  { key: "gluten", label: "Γλουτένη", icon: "🌾" },
  { key: "crustaceans", label: "Οστρακοειδή", icon: "🦐" },
  { key: "eggs", label: "Αυγά", icon: "🥚" },
  { key: "fish", label: "Ψάρι", icon: "🐟" },
  { key: "peanuts", label: "Αράπικα φιστίκια", icon: "🥜" },
  { key: "soy", label: "Σόγια", icon: "🫘" },
  { key: "milk", label: "Γάλα / λακτόζη", icon: "🥛" },
  { key: "nuts", label: "Ξηροί καρποί", icon: "🌰" },
  { key: "celery", label: "Σέλινο", icon: "🥬" },
  { key: "mustard", label: "Μουστάρδα", icon: "🟡" },
  { key: "sesame", label: "Σουσάμι", icon: "⚪" },
  { key: "sulphites", label: "Θειώδη", icon: "🍷" },
  { key: "lupin", label: "Λούπινο", icon: "🌼" },
  { key: "molluscs", label: "Μαλάκια", icon: "🦑" },
] as const;

export type AllergenKey = (typeof ALLERGENS)[number]["key"];
const KEYS = new Set<string>(ALLERGENS.map((a) => a.key));

/** Μόνο γνωστά κλειδιά, χωρίς διπλά, στη σειρά του κανονισμού. */
export function cleanAllergens(v: unknown): AllergenKey[] {
  const set = new Set((Array.isArray(v) ? v : []).map(String).filter((k) => KEYS.has(k)));
  return ALLERGENS.filter((a) => set.has(a.key)).map((a) => a.key);
}

export function allergenLabels(keys: readonly string[]): { key: string; label: string; icon: string }[] {
  return ALLERGENS.filter((a) => keys.includes(a.key));
}
