/**
 * Υγιεινή (HACCP): όρια, πρότυπα και κανόνες «τι χρωστάμε σήμερα». Καθαρές συναρτήσεις, κοινές για server και οθόνη.
 *
 * Πηγές ορίων: ΕΦΕΤ «Οδηγός Υγιεινής Νο 1» (μαζική εστίαση & ζαχαροπλαστική), πίνακας κρίσιμων σημείων.
 * Φάκελος ελέγχου: Υ1γ/Γ.Π/οικ.47829/2017 (ΦΕΚ Β' 2161/23.6.2017), άρθρο 6.
 * Τα πρότυπα (ψυγεία, πρόγραμμα καθαρισμού) είναι αφετηρία: τα προσαρμόζει ο επιχειρηματίας/τεχνολόγος τροφίμων.
 */

export type UnitKind = "fridge" | "freezer" | "display" | "icecream" | "hot" | "other";
export type Frequency = "daily" | "weekly" | "monthly";
export type LogKind = "temp" | "cook" | "task" | "receiving" | "oil" | "pest" | "incident";
export type CookStage = "cook" | "reheat" | "hot" | "cool";
export type DocKind =
  | "license"
  | "health"
  | "training1"
  | "training2"
  | "hood"
  | "water"
  | "chemicals"
  | "grease"
  | "pest"
  | "calibration"
  | "suppliers"
  | "playground"
  | "other";

/** Πόσες μετρήσεις ανά ψυγείο την ημέρα προτείνουμε (άνοιγμα & κλείσιμο). Ο νόμος δεν ορίζει αριθμό. */
export const READINGS_PER_DAY = 2;

export const UNIT_KINDS: Record<UnitKind, { label: string; icon: string; minC: number | null; maxC: number | null; hint: string }> = {
  fridge: { label: "Ψυγείο συντήρησης", icon: "🧊", minC: null, maxC: 5, hint: "Ευαλλοίωτα ≤ 5°C" },
  freezer: { label: "Καταψύκτης", icon: "❄️", minC: null, maxC: -18, hint: "Κατεψυγμένα ≤ −18°C" },
  display: { label: "Βιτρίνα γλυκών", icon: "🍰", minC: null, maxC: 8, hint: "Γλυκά & τούρτες ≤ 8°C (σάντουιτς/σαλάτες ≤ 5°C)" },
  icecream: { label: "Βιτρίνα παγωτού", icon: "🍨", minC: null, maxC: -14, hint: "Παγωτό σε έκθεση ≤ −14°C" },
  hot: { label: "Θερμοθάλαμος / bain-marie", icon: "♨️", minC: 60, maxC: null, hint: "Ζεστή διατήρηση ≥ 60°C" },
  other: { label: "Άλλο", icon: "🌡️", minC: null, maxC: null, hint: "Ορίστε όρια" },
};

export const COOK_STAGES: Record<CookStage, { label: string; minC: number | null; maxC: number | null; hint: string }> = {
  cook: { label: "Μαγείρεμα (κέντρο προϊόντος)", minC: 75, maxC: null, hint: "≥ 75°C στο κέντρο (ή 70°C για 2 λεπτά)" },
  reheat: { label: "Αναθέρμανση", minC: 75, maxC: null, hint: "≥ 75°C στο κέντρο" },
  hot: { label: "Ζεστή διατήρηση", minC: 60, maxC: null, hint: "≥ 60°C" },
  cool: { label: "Ψύξη μαγειρεμένου (τέλος)", minC: null, maxC: 10, hint: "60°C → 10°C σε ≤ 2 ώρες (το πολύ 3), μετά ψυγείο ≤ 5°C" },
};

/** Μέγιστη θερμοκρασία λαδιού τηγανίσματος (ΕΦΕΤ). */
export const OIL_MAX_C = 180;

export const FREQUENCIES: Record<Frequency, { label: string; period: string }> = {
  daily: { label: "Καθημερινά", period: "σήμερα" },
  weekly: { label: "Εβδομαδιαία", period: "αυτή την εβδομάδα" },
  monthly: { label: "Μηνιαία", period: "αυτόν τον μήνα" },
};

export const LOG_KINDS: Record<LogKind, { label: string; icon: string }> = {
  temp: { label: "Θερμοκρασία ψυγείου", icon: "🌡️" },
  cook: { label: "Μαγείρεμα / ψύξη", icon: "🍳" },
  task: { label: "Καθαρισμός", icon: "🧽" },
  receiving: { label: "Παραλαβή", icon: "📦" },
  oil: { label: "Λάδι φριτέζας", icon: "🛢️" },
  pest: { label: "Απεντόμωση / τρωκτικά", icon: "🐜" },
  incident: { label: "Συμβάν / παράπονο", icon: "⚠️" },
};

export const OIL_ACTIONS = ["Έλεγχος", "Φιλτράρισμα", "Αλλαγή λαδιού"] as const;

/** Έτοιμες διορθωτικές ενέργειες για μέτρηση εκτός ορίων (μπορεί να γραφτεί και άλλη). */
export const CORRECTIVE_ACTIONS = [
  "Ρύθμιση θερμοστάτη, ξαναμέτρηση σε 30′",
  "Η πόρτα ήταν ανοιχτή / μόλις φορτώθηκε, ξαναμέτρηση σε 30′",
  "Μεταφορά τροφίμων σε άλλο ψυγείο",
  "Απόρριψη ευαλλοίωτων τροφίμων",
  "Κλήση τεχνικού",
] as const;

/** Αρχεία του φακέλου ελέγχου (47829/2017, άρθρο 6). */
export const FOLDER_FILES: { n: number; title: string; what: string; inApp: string }[] = [
  {
    n: 1,
    title: "Αρχείο 1ο: Προσωπικού – Επιχείρησης",
    what: "Γνωστοποίηση λειτουργίας, κατόψεις, διαγράμματα ροής· κατάσταση προσωπικού με πιστοποιητικά υγείας και εκπαίδευσης· αποδεικτικά καθαρισμού/συντήρησης απαγωγού.",
    inApp: "Έγγραφα: γνωστοποίηση, πιστοποιητικά υγείας, εκπαίδευση, απαγωγός (με λήξεις)",
  },
  {
    n: 2,
    title: "Αρχείο 2ο: Νερού",
    what: "Πώς υδροδοτείται το κατάστημα (από δίκτυο: αντίγραφο του πιο πρόσφατου λογαριασμού)· όπου απαιτείται, αποτελέσματα αναλύσεων.",
    inApp: "Έγγραφα: νερό",
  },
  {
    n: 3,
    title: "Αρχείο 3ο: Καθαρισμού – Απολύμανσης",
    what: "Πρόγραμμα καθαρισμού και απολύμανσης· καθαριστικά/απολυμαντικά κατάλληλα για χώρους τροφίμων· στοιχεία αποκομιδής λιπών.",
    inApp: "Σήμερα: πρόγραμμα καθαρισμού με ✓ · Έγγραφα: απολυμαντικά, λίπη",
  },
  {
    n: 4,
    title: "Αρχείο 4ο: Απεντόμωσης – Μυοκτονίας",
    what: "Σύμβαση με αδειοδοτημένη εταιρεία, εγκρίσεις σκευασμάτων, πρόγραμμα, κάτοψη με δολωματικούς σταθμούς, έντυπα αποτελεσματικότητας.",
    inApp: "Έγγραφα: σύμβαση · Καταγραφή: επισκέψεις συνεργείου και ίχνη",
  },
  {
    n: 5,
    title: "Αρχείο 5ο: Θερμοκρασιών",
    what: "Τεκμηρίωση παρακολούθησης θερμοκρασίας σε όλα τα στάδια: ψυγεία, καταψύκτες, θερμοθάλαμοι, μαγείρεμα.",
    inApp: "Σήμερα: ψυγεία & μαγείρεμα · Αρχείο: εκτύπωση",
  },
  {
    n: 6,
    title: "Αρχείο 6ο: Πρώτων υλών και προμηθευτών",
    what: "Προμηθευτές, δελτία αποστολής/τιμολόγια, στοιχεία ιχνηλασιμότητας.",
    inApp: "Καταγραφή παραλαβών · Αποθήκη: τιμολόγια προμηθευτών",
  },
];

export const DOC_KINDS: Record<DocKind, { label: string; file: number; years: number | null; required: "yes" | "if" | "no"; perPerson?: boolean; hint?: string }> = {
  license: { label: "Γνωστοποίηση λειτουργίας, κατόψεις, διαγράμματα ροής", file: 1, years: null, required: "yes" },
  health: { label: "Πιστοποιητικό υγείας εργαζομένου", file: 1, years: 5, required: "yes", perPerson: true, hint: "Ισχύει 5 χρόνια (Υ1γ/Γ.Π/οικ.35797/2012)" },
  training1: { label: "Εκπαίδευση επιπέδου 1 (εγχειρίδιο + υπεύθυνη δήλωση)", file: 1, years: null, required: "yes", perPerson: true },
  training2: { label: "Εκπαίδευση επιπέδου 2 (υπεύθυνος, 30 ώρες)", file: 1, years: null, required: "if", perPerson: true, hint: "Για ιδιοκτήτη/υπεύθυνο, κατά ΕΦΕΤ" },
  hood: { label: "Καθαρισμός / συντήρηση απαγωγού", file: 1, years: null, required: "if", hint: "Αν υπάρχει απαγωγός" },
  water: { label: "Νερό: λογαριασμός ύδρευσης ή αναλύσεις", file: 2, years: null, required: "yes" },
  chemicals: { label: "Καθαριστικά & απολυμαντικά: φύλλα δεδομένων / εγκρίσεις", file: 3, years: null, required: "yes" },
  grease: { label: "Αποκομιδή λιπών / λιποσυλλέκτης (σύμβαση)", file: 3, years: null, required: "if", hint: "Αν μαγειρεύετε με λίπη/λάδια" },
  pest: { label: "Σύμβαση απεντόμωσης – μυοκτονίας", file: 4, years: 1, required: "yes", hint: "Με αδειοδοτημένη εταιρεία" },
  calibration: { label: "Έλεγχος / βαθμονόμηση θερμομέτρων", file: 5, years: 1, required: "no" },
  suppliers: { label: "Κατάλογος προμηθευτών", file: 6, years: null, required: "yes" },
  playground: { label: "Παιδότοπος: έλεγχος / πιστοποίηση εξοπλισμού", file: 0, years: 1, required: "no", hint: "Δεν είναι του υγειονομικού· ελέγξτε με τον μηχανικό" },
  other: { label: "Άλλο έγγραφο", file: 0, years: null, required: "no" },
};

/** Προεγκατεστημένος εξοπλισμός (μπαίνει μόνος του την πρώτη φορά· τα ονόματα αλλάζουν, προστίθενται κι άλλα με ένα κουμπί). */
export const TEMPLATE_UNITS: { name: string; kind: UnitKind }[] = [
  { name: "Ψυγείο 1", kind: "fridge" },
  { name: "Ψυγείο 2", kind: "fridge" },
  { name: "Καταψύκτης 1", kind: "freezer" },
];

/** Όνομα για νέο εξοπλισμό με ένα πάτημα: «Ψυγείο 3», «Καταψύκτης 2»… */
export const UNIT_BASE_NAME: Record<UnitKind, string> = {
  fridge: "Ψυγείο",
  freezer: "Καταψύκτης",
  display: "Βιτρίνα γλυκών",
  icecream: "Βιτρίνα παγωτού",
  hot: "Θερμοθάλαμος",
  other: "Εξοπλισμός",
};

/**
 * Τιμές με ένα πάτημα ανά είδος (ό,τι δείχνει το θερμόμετρο). Περιέχουν και τιμές εκτός ορίων: ο ταμίας πατά αυτό που
 * ΒΛΕΠΕΙ, και αν είναι εκτός ορίων το πρόγραμμα ζητά διορθωτική ενέργεια.
 */
export const QUICK_VALUES: Record<UnitKind, number[]> = {
  fridge: [2, 3, 4, 5, 6, 8],
  freezer: [-22, -20, -18, -16, -14],
  display: [4, 5, 6, 7, 8, 10],
  icecream: [-20, -18, -16, -14, -12],
  hot: [55, 60, 65, 70, 75],
  other: [],
};

/**
 * Δύο μετρήσεις την ημέρα: πρωί (ως τις 14:00) και απόγευμα (από τις 14:00).
 * Υπενθύμιση στο ταμείο: πρωινή από τις 10:00, απογευματινή από τις 18:00· η πρωινή μετά τις 12:00 θεωρείται εκπρόθεσμη.
 * Η μέτρηση γράφεται ΠΑΝΤΑ με την πραγματική ώρα: το πρόγραμμα δεν συμπληρώνει ποτέ μόνο του τιμές.
 */
export const SLOTS = { eveningFrom: 14, morningRemindFrom: 10, morningDeadline: 12, eveningRemindFrom: 18 } as const;
export type Slot = "morning" | "evening";
export const SLOT_LABEL: Record<Slot, string> = { morning: "Πρωί", evening: "Απόγευμα" };
export const slotOfHour = (hour: number): Slot => (hour < SLOTS.eveningFrom ? "morning" : "evening");

/** Ώρα Αθήνας (0–23) μιας στιγμής. */
export function athensHour(at: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", hour: "2-digit", hourCycle: "h23" }).format(at));
}

/** Πρότυπο πρόγραμμα καθαρισμού για καφέ-εστιατόριο με παιδότοπο. */
export const TEMPLATE_TASKS: { name: string; area: string; frequency: Frequency; instructions: string }[] = [
  { name: "Πάγκοι & επιφάνειες κοπής", area: "Κουζίνα", frequency: "daily", instructions: "Μετά από κάθε χρήση και στο κλείσιμο: απορρυπαντικό, ξέβγαλμα, απολυμαντικό για τρόφιμα." },
  { name: "Δάπεδα κουζίνας & μπαρ", area: "Κουζίνα", frequency: "daily", instructions: "Σκούπισμα και σφουγγάρισμα με απορρυπαντικό στο κλείσιμο." },
  { name: "Νεροχύτες & νιπτήρες (σαπούνι, χαρτί)", area: "Κουζίνα", frequency: "daily", instructions: "Καθαρισμός και έλεγχος ότι υπάρχει υγρό σαπούνι και χειροπετσέτες μιας χρήσης." },
  { name: "Μηχανή καφέ: ακροφύσια, γκρουπ, δίσκος", area: "Μπαρ", frequency: "daily", instructions: "Ακροφύσιο ατμού μετά από κάθε χρήση· backflush και καθαρισμός στο κλείσιμο." },
  { name: "Τουαλέτες πελατών & προσωπικού", area: "Χώροι πελατών", frequency: "daily", instructions: "Καθαρισμός και απολύμανση, έλεγχος σαπουνιού/χαρτιού (και ενδιάμεσα στη μέρα)." },
  { name: "Απορρίμματα: άδειασμα στο κλείσιμο", area: "Γενικά", frequency: "daily", instructions: "Ο νόμος ζητά απομάκρυνση στο τέλος κάθε ημέρας· κάδοι με ποδοκίνητο καπάκι." },
  { name: "Τραπέζια, καρέκλες, καρεκλάκια μωρού", area: "Χώροι πελατών", frequency: "daily", instructions: "Καθαρισμός μετά από κάθε πελάτη και απολύμανση στο κλείσιμο." },
  { name: "Παιδότοπος: έλεγχος & καθαρισμός επιφανειών", area: "Παιδότοπος", frequency: "daily", instructions: "Οπτικός έλεγχος για φθορές/αιχμηρά σημεία, καθαρισμός επιφανειών που πιάνουν τα παιδιά." },
  { name: "Ψυγεία & καταψύκτες εσωτερικά", area: "Κουζίνα", frequency: "weekly", instructions: "Άδειασμα ανά ράφι, καθαρισμός, απολύμανση, έλεγχος λήξεων (FIFO)." },
  { name: "Κάδοι απορριμμάτων: πλύσιμο & απολύμανση", area: "Γενικά", frequency: "weekly", instructions: "" },
  { name: "Φούρνοι, ψηστιέρα, φριτέζα σε βάθος", area: "Κουζίνα", frequency: "weekly", instructions: "" },
  { name: "Μηχανή πάγου εσωτερικά", area: "Μπαρ", frequency: "weekly", instructions: "Κατά τις οδηγίες του κατασκευαστή· η παγοθήκη είναι τρόφιμο." },
  { name: "Σίτες, πόρτες: έλεγχος για έντομα/τρωκτικά", area: "Γενικά", frequency: "weekly", instructions: "Αν δεις ίχνη: καταγραφή «Απεντόμωση» και ειδοποίηση συνεργείου." },
  { name: "Παιδότοπος: πλύσιμο μπαλών & μαλακών επιφανειών", area: "Παιδότοπος", frequency: "weekly", instructions: "" },
  { name: "Απαγωγός: φίλτρα λιπών", area: "Κουζίνα", frequency: "monthly", instructions: "Πλύσιμο φίλτρων· ο πλήρης καθαρισμός αγωγού από συνεργείο με αποδεικτικό (Αρχείο 1ο)." },
  { name: "Αποθήκη ξηρών: ράφια & λήξεις", area: "Αποθήκη", frequency: "monthly", instructions: "Τίποτα στο πάτωμα, έλεγχος λήξεων και συσκευασιών." },
  { name: "Έλεγχος θερμομέτρων (πάγος 0°C)", area: "Γενικά", frequency: "monthly", instructions: "Θερμόμετρο χειρός σε νερό με πολύ πάγο: πρέπει να δείχνει 0°C ±1." },
];

/** Τιμή εντός ορίων; (null όρια = χωρίς έλεγχο από εκείνη την πλευρά) */
export function withinLimits(valueC: number, minC: number | null, maxC: number | null): boolean {
  if (minC != null && valueC < minC) return false;
  if (maxC != null && valueC > maxC) return false;
  return true;
}

export function limitsText(minC: number | null, maxC: number | null): string {
  const f = (n: number) => `${n.toLocaleString("el-GR", { maximumFractionDigits: 1 })}°C`;
  if (minC != null && maxC != null) return `${f(minC)} έως ${f(maxC)}`;
  if (maxC != null) return `≤ ${f(maxC)}`;
  if (minC != null) return `≥ ${f(minC)}`;
  return "χωρίς όριο";
}

/** "-3,5" / "4.2" / "5" -> αριθμός με ένα δεκαδικό ή null. Θερμόμετρα τροφίμων: −50…300°C. */
export function parseTemp(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  const s = String(raw).trim().replace(",", ".").replace(/[−–]/g, "-").replace(/\s*°?\s*c?$/i, "");
  if (!/^-?\d{1,3}(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s) * 10) / 10;
  return n >= -50 && n <= 300 ? n : null;
}

/** Δευτέρα της εβδομάδας μιας ημερομηνίας (ISO). */
export function weekStart(isoDate: string): string {
  const d = new Date(isoDate + "T12:00:00Z");
  const dow = (d.getUTCDay() + 6) % 7; // Δευτέρα = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Από ποια ημέρα μετρά η τρέχουσα περίοδος μιας εργασίας. */
export function periodStart(freq: Frequency, today: string): string {
  if (freq === "weekly") return weekStart(today);
  if (freq === "monthly") return today.slice(0, 8) + "01";
  return today;
}

/** Χρωστάμε την εργασία; lastDoneDay = ημέρα (Αθήνα) της τελευταίας ολοκλήρωσης. */
export function taskDue(freq: Frequency, lastDoneDay: string | null, today: string): boolean {
  return !lastDoneDay || lastDoneDay < periodStart(freq, today);
}

export type DocStatus = "expired" | "soon" | "ok" | "none";

/** Κατάσταση εγγράφου ως προς τη λήξη (30 μέρες προειδοποίηση). */
export function docStatus(expiresOn: string | null, today: string): DocStatus {
  if (!expiresOn) return "none";
  if (expiresOn < today) return "expired";
  const d = new Date(today + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 30);
  return expiresOn <= d.toISOString().slice(0, 10) ? "soon" : "ok";
}

/** Προτεινόμενη λήξη από έκδοση + χρόνια ισχύος (π.χ. πιστοποιητικό υγείας 5 χρόνια). */
export function defaultExpiry(kind: DocKind, issuedOn: string | null): string | null {
  const years = DOC_KINDS[kind]?.years;
  if (!years || !issuedOn || !/^\d{4}-\d{2}-\d{2}$/.test(issuedOn)) return null;
  const [y, m, d] = issuedOn.split("-").map(Number);
  const dt = new Date(Date.UTC(y + years, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0); // 29/2 -> 28/2
  return dt.toISOString().slice(0, 10);
}
