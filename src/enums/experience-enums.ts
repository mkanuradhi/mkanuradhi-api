export const EXPERIENCE_CATEGORIES = [
  "academic",
  "administrative",
  "professional",
] as const;

export type ExperienceCategory = typeof EXPERIENCE_CATEGORIES[number];
