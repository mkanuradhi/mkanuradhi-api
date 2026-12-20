export const DATE_PRECISIONS = ["year", "month", "day"] as const;
export type DatePrecision = typeof DATE_PRECISIONS[number];
