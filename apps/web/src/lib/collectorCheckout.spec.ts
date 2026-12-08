import {
  MISSING_COLLECTOR_HOME_MESSAGE,
  readCollectorSelection,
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
}

describe("collector checkout shared state across product flows", () => {
  beforeEach(() => {
    installSessionStorage();
  });

  it.each([
    ["meals", "myself", "Asha Rao", "+91 70192 97965"],
    ["snacks", "someone-else", "Kiran Rao", "9988776655"],
    ["grocery", "someone-else", "Nisha Rao", "9123456780"],
  ] as const)(
    "keeps the Home collector selection when continuing into %s",
    (_flow, orderingFor, name, phone) => {
      writeCollectorSelection({
        orderingFor,
        pickupName: name,
        pickupPhone: phone,
        someoneElseName: orderingFor === "someone-else" ? name : "",
        someoneElsePhone: orderingFor === "someone-else" ? phone : "",
        busNumber: orderingFor === "someone-else" ? "KA-05-1234" : "",
        seatNumber: orderingFor === "someone-else" ? "14" : "",
      });

      const restored = readCollectorSelection();
      expect(restored.orderingFor).toBe(orderingFor);
      expect(restored.pickupName).toBe(name);
      expect(restored.pickupPhone).toBe(phone);
      expect(Boolean(restored.orderingFor)).toBe(true);
      expect(MISSING_COLLECTOR_HOME_MESSAGE).not.toEqual("");
    },
  );

  it("still requires a Home selection before checkout can proceed", () => {
    const selection = readCollectorSelection();
    expect(selection.orderingFor).toBeNull();
    expect(MISSING_COLLECTOR_HOME_MESSAGE).toMatch(/Home page/);
  });
});
