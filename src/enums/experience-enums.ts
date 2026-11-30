export const EXPERIENCE_CATEGORIES = [
  "academic",
  "administrative",
  "professional",
] as const;

export type ExperienceCategory = typeof EXPERIENCE_CATEGORIES[number];

export const DATE_PRECISIONS = ["year", "month", "day"] as const;
export type DatePrecision = typeof DATE_PRECISIONS[number];