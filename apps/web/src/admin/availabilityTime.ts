export type AvailabilityTimeOption = {
  value: string;
  label: string;
};

export const AVAILABILITY_TIME_OPTIONS: AvailabilityTimeOption[] = Array.from(
  { length: 24 * 12 },
  (_, index) => {
    const minutesOfDay = index * 5;
    const hour24 = Math.floor(minutesOfDay / 60);
    const minute = minutesOfDay % 60;
    const hour12 = hour24 % 12 || 12;
    const period = hour24 < 12 ? "AM" : "PM";

    return {
      value: `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
      label: `${hour12}:${String(minute).padStart(2, "0")} ${period}`,
    };
  },
);
