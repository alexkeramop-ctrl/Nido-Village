/** Αρχική οθόνη ανά ρόλο μετά τη σύνδεση. Καθαρή συνάρτηση (όχι server action). */
export function homeFor(role: string): string {
  switch (role) {
    // Χωρίς σερβιτόρους/κάτοψη: κουζίνα και σερβιτόροι βλέπουν το ημερολόγιο εκδηλώσεων.
    case "kitchen":
      return "/pda/calendar";
    // Self-service: ταμίας και υπεύθυνος ξεκινούν από το ταμείο.
    case "cashier":
    case "manager":
      return "/cashier";
    case "waiter":
      return "/pda/calendar";
    default:
      return "/admin";
  }
}
