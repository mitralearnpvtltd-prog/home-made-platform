import {
  clearCollectorSelection,
  EMPTY_COLLECTOR_SELECTION,
  getPickupVehicleDetailsError,
  MISSING_COLLECTOR_HOME_MESSAGE,
  readCollectorSelection,
  requiresPickupVehicleDetails,
  writeCollectorSelection,
} from "./collectorSession";

function installSessionStorage() {
  const values = new Map<string, string>();
  const storage = {
    getItem: jest.fn((key: string) => values.get(key) ?? null),
    setItem: jest.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: jest.fn((key: string) => {
      values.delete(key);
    }),
    clear: jest.fn(() => {
      values.clear();
    }),
  };
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: storage,
  });
  return values;
}

describe("collectorSession", () => {
  beforeEach(() => {
    installSessionStorage();
  });

  it("returns empty selection when nothing is stored", () => {
    expect(readCollectorSelection()).toEqual(EMPTY_COLLECTOR_SELECTION);
  });

  it("persists and restores a Myself selection across reads", () => {
    writeCollectorSelection({
      orderingFor: "myself",
      pickupName: "Umme Sara",
      pickupPhone: "+91 70192 97965",
      someoneElseName: "",
      someoneElsePhone: "",
      busNumber: "",
      seatNumber: "",
    });

    expect(readCollectorSelection()).toEqual({
      orderingFor: "myself",
      pickupName: "Umme Sara",
      pickupPhone: "+91 70192 97965",
      someoneElseName: "",
      someoneElsePhone: "",
      busNumber: "",
      seatNumber: "",
    });
  });

  it("persists Someone else details used by meals, snacks and grocery checkout", () => {
    writeCollectorSelection({
      orderingFor: "someone-else",
      pickupName: "Ravi Kumar",
      pickupPhone: "9876543210",
      someoneElseName: "Ravi Kumar",
      someoneElsePhone: "9876543210",
      busNumber: "KA-01-AB-1234",
      seatNumber: "12A",
    });

    const stored = readCollectorSelection();
    expect(stored.orderingFor).toBe("someone-else");
    expect(stored.someoneElseName).toBe("Ravi Kumar");
    expect(stored.someoneElsePhone).toBe("9876543210");
    expect(stored.busNumber).toBe("KA-01-AB-1234");
    expect(stored.seatNumber).toBe("12A");
    expect(stored.pickupName).toBe("Ravi Kumar");
    expect(stored.pickupPhone).toBe("9876543210");
  });

  it.each([
    ["myself", false],
    ["someone-else", true],
    [null, false],
  ] as const)("requires bus and seat details only for %s", (orderingFor, expected) => {
    expect(requiresPickupVehicleDetails(orderingFor)).toBe(expected);
  });

  it.each([
    ["myself", "", "", null],
    ["someone-else", "", "12A", "Please enter your bus number."],
    ["someone-else", "KA-01-AB-1234", "", "Please enter your seat number."],
    ["someone-else", "KA-01-AB-1234", "12A", null],
  ] as const)("validates vehicle details for %s", (orderingFor, busNumber, seatNumber, expected) => {
    expect(getPickupVehicleDetailsError(orderingFor, busNumber, seatNumber)).toBe(expected);
  });

  it("ignores invalid orderingFor values instead of throwing", () => {
    sessionStorage.setItem(
      "aahaa.collector.selection",
      JSON.stringify({ orderingFor: "cousin", pickupName: "X" }),
    );
    expect(readCollectorSelection().orderingFor).toBeNull();
    expect(readCollectorSelection().pickupName).toBe("X");
  });

  it("clears the shared collector selection", () => {
    writeCollectorSelection({
      ...EMPTY_COLLECTOR_SELECTION,
      orderingFor: "myself",
      pickupName: "Test",
    });
    clearCollectorSelection();
    expect(readCollectorSelection()).toEqual(EMPTY_COLLECTOR_SELECTION);
  });

  it("keeps the Home-page guidance message for missing collector validation", () => {
    expect(MISSING_COLLECTOR_HOME_MESSAGE).toContain("Home page");
  });
});
