import { AVAILABILITY_TIME_OPTIONS } from "./availabilityTime";

describe("availability time options", () => {
  it("offers a complete time in one 12-hour selection at five-minute intervals", () => {
    expect(AVAILABILITY_TIME_OPTIONS).toHaveLength(288);
    expect(AVAILABILITY_TIME_OPTIONS[0]).toEqual({
      value: "00:00",
      label: "12:00 AM",
    });
    expect(AVAILABILITY_TIME_OPTIONS[72]).toEqual({
      value: "06:00",
      label: "6:00 AM",
    });
    expect(AVAILABILITY_TIME_OPTIONS[144]).toEqual({
      value: "12:00",
      label: "12:00 PM",
    });
    expect(AVAILABILITY_TIME_OPTIONS[156]).toEqual({
      value: "13:00",
      label: "1:00 PM",
    });
    expect(AVAILABILITY_TIME_OPTIONS[287]).toEqual({
      value: "23:55",
      label: "11:55 PM",
    });
  });
});
