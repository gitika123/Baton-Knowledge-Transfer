/**
 * Days-left countdown for departing personas .
 * Computed from `departure_date` — never hardcoded.
 */

/**
 * Compute days left until departure.
 * @param departureDate ISO date string
 * @param now Reference date (default: current date)
 * @returns Object with daysLeft and label
 */
export function computeDaysLeft(
  departureDate: string | null,
  now: Date = new Date(),
): { daysLeft: number; label: string; status: "active" | "departing" | "departed" } {
  if (!departureDate) {
    return { daysLeft: 0, label: "Active", status: "active" };
  }

  const departure = new Date(departureDate);
  // Normalize to midnight for both dates to get whole days
  const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const departureMidnight = new Date(departure.getFullYear(), departure.getMonth(), departure.getDate());

  const msPerDay = 1000 * 60 * 60 * 24;
  const diffMs = departureMidnight.getTime() - nowMidnight.getTime();
  const daysLeft = Math.floor(diffMs / msPerDay);

  if (daysLeft < 0) {
    return { daysLeft: 0, label: "Departed", status: "departed" };
  }
  if (daysLeft === 0) {
    return { daysLeft: 0, label: "Departs today", status: "departing" };
  }
  if (daysLeft <= 7) {
    return { daysLeft, label: `${daysLeft} day${daysLeft > 1 ? "s" : ""} left`, status: "departing" };
  }
  return { daysLeft, label: `${daysLeft} days left`, status: "active" };
}
