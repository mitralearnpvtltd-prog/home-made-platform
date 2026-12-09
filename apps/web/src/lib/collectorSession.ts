export type CollectorOrderingFor = "myself" | "someone-else";

export function requiresPickupVehicleDetails(orderingFor: CollectorOrderingFor | null): boolean {
  return orderingFor === "someone-else";
}

export function getPickupVehicleDetailsError(
  orderingFor: CollectorOrderingFor | null,
  busNumber: string,
  seatNumber: string,
): string | null {
  if (!requiresPickupVehicleDetails(orderingFor)) return null;
  if (!busNumber.trim()) return "Please enter your bus number.";
  if (!seatNumber.trim()) return "Please enter your seat number.";
  return null;
}

export type CollectorSelection = {
  orderingFor: CollectorOrderingFor | null;
  pickupName: string;
  pickupPhone: string;
  someoneElseName: string;
  someoneElsePhone: string;
  busNumber: string;
  seatNumber: string;
};

const COLLECTOR_KEY = "aahaa.collector.selection";

export const EMPTY_COLLECTOR_SELECTION: CollectorSelection = {
  orderingFor: null,
  pickupName: "",
  pickupPhone: "",
  someoneElseName: "",
  someoneElsePhone: "",
  busNumber: "",
  seatNumber: "",
};

export const MISSING_COLLECTOR_HOME_MESSAGE =
  "Please choose who will collect your order on the Home page.";

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseOrderingFor(value: unknown): CollectorOrderingFor | null {
  return value === "myself" || value === "someone-else" ? value : null;
}

function parseStored(raw: string | null): CollectorSelection | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<CollectorSelection>;
    if (!data || typeof data !== "object") return null;
    return {
      orderingFor: parseOrderingFor(data.orderingFor),
      pickupName: asTrimmedString(data.pickupName),
      pickupPhone: asTrimmedString(data.pickupPhone),
      someoneElseName: asTrimmedString(data.someoneElseName),
      someoneElsePhone: asTrimmedString(data.someoneElsePhone),
      busNumber: asTrimmedString(data.busNumber),
      seatNumber: asTrimmedString(data.seatNumber),
    };
  } catch {
    return null;
  }
}

/** Restore collector choice so Home, cook menu, snacks, grocery, cart and checkout share one selection. */
export function readCollectorSelection(): CollectorSelection {
  try {
    return parseStored(sessionStorage.getItem(COLLECTOR_KEY)) ?? { ...EMPTY_COLLECTOR_SELECTION };
  } catch {
    return { ...EMPTY_COLLECTOR_SELECTION };
  }
}

/** Persist collector details across listing ↔ kitchen ↔ cart remounts. */
export function writeCollectorSelection(selection: CollectorSelection): void {
  try {
    const payload: CollectorSelection = {
      orderingFor: parseOrderingFor(selection.orderingFor),
      pickupName: selection.pickupName.trim(),
      pickupPhone: selection.pickupPhone.trim(),
      someoneElseName: selection.someoneElseName.trim(),
      someoneElsePhone: selection.someoneElsePhone.trim(),
      busNumber: selection.busNumber.trim(),
      seatNumber: selection.seatNumber.trim(),
    };
    sessionStorage.setItem(COLLECTOR_KEY, JSON.stringify(payload));
  } catch {
    /* ignore quota */
  }
}

export function clearCollectorSelection(): void {
  try {
    sessionStorage.removeItem(COLLECTOR_KEY);
  } catch {
    /* ignore */
  }
}
