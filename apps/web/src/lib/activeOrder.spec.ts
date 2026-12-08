import { orderIdFromLocationSearch } from "./activeOrder";

describe("payment return query params", () => {
  it("reads Aahaa orderId from the Cashfree return URL search string", () => {
    expect(
      orderIdFromLocationSearch(
        "?orderId=11111111-1111-1111-1111-111111111111&order_id=a_11111111-1111-1111-1111-111111111111_abc",
      ),
    ).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("does not treat Cashfree order_id alone as the Aahaa order id", () => {
    expect(
      orderIdFromLocationSearch(
        "?order_id=a_11111111-1111-1111-1111-111111111111_abc",
      ),
    ).toBeNull();
  });
});
