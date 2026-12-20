import { z } from 'zod';
import { localizedStringSchema, optionalLocalizedStringSchema } from './common-validator';
import { EXPERIENCE_CATEGORIES } from '../enums/experience-enums';
import DocumentStatus from '../enums/document-status';
import { DATE_PRECISIONS, DatePrecision } from '../enums/common-enums';

export const MAX_BULK_EXPERIENCES = 100;

/** "2025" | "2018-11" | "2025-10-23" -> UTC Date + precision, or undefined if invalid */
export function parseUtcDate(
  input: string
): { date: Date; precision: DatePrecision } | undefined {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(input);
  if (!m) return undefined;

  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : 1;
  const d = m[3] ? Number(m[3]) : 1;

  const date = new Date(Date.UTC(y, mo - 1, d));
  // rejects impossible dates such as 2025-02-31 (which would roll over to March)
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  ) {
    return undefined;
  }

  const precision: DatePrecision = m[3] ? "day" : m[2] ? "month" : "year";
  return { date, precision };
}

const isValidPartialDate = (v: string) => parseUtcDate(v) !== undefined;

// ----------------------- Create schema -----------------------
export const createExperienceSchema = z.object({
  category: z.enum(EXPERIENCE_CATEGORIES, {
      error: (ctx) => ({ message: `Invalid type '${ctx.input}'. Valid types are: ${EXPERIENCE_CATEGORIES.join(', ')}.` })
    }),
  
  position:     localizedStringSchema,
  organization: localizedStringSchema,
  context:      optionalLocalizedStringSchema,
  description:  optionalLocalizedStringSchema,

  periodStart:  z.string().refine(isValidPartialDate, { message: "Invalid start date. Use YYYY, YYYY-MM or YYYY-MM-DD." }), // "2025", "2018-11" or "2025-10-23"
  periodEnd:    z.string().refine(isValidPartialDate, { message: "Invalid end date. Use YYYY, YYYY-MM or YYYY-MM-DD." }).nullish(),
  precision:    z.enum(DATE_PRECISIONS, {
      error: (ctx) => ({ message: `Invalid precision '${ctx.input}'. Valid precisions are: ${DATE_PRECISIONS.join(', ')}.` })
    }),
  ongoing:      z.boolean().default(false),

  sourceUrl:    z.url({
      protocol: /^https?$/,
      error: 'Invalid source URL. Only http and https links are allowed.',
    }).nullish(),
  featured:     z.boolean().default(false),
})
// 1. periodStart must match the chosen precision
.refine(
  (d) => {
    const start = parseUtcDate(d.periodStart);
    return !start || start.precision === d.precision;   // invalid dates are already reported above
  },
  { message: 'periodStart does not match the selected precision.', path: ['periodStart'] }
)
// 2. periodEnd must use the same precision
.refine(
  (d) => {
    const end = d.periodEnd ? parseUtcDate(d.periodEnd) : undefined;
    return !end || end.precision === d.precision;
  },
  { message: 'periodEnd must use the same precision as periodStart.', path: ['periodEnd'] }
)
// 3. an ongoing item has no end date
.refine(
  (d) => !(d.ongoing && d.periodEnd),
  { message: 'An ongoing item cannot have an end date.', path: ['periodEnd'] }
)
// 4. end cannot be before start
.refine(
  (d) => {
    const start = parseUtcDate(d.periodStart);
    const end = d.periodEnd ? parseUtcDate(d.periodEnd) : undefined;
    return !start || !end || end.date >= start.date;
  },
  { message: 'periodEnd cannot be before periodStart.', path: ['periodEnd'] }
)
  // convert to real UTC Dates for the service layer
.transform((d) => ({
  ...d,
  periodStart: parseUtcDate(d.periodStart)!.date,   // safe: transform only runs if every check above passed
  periodEnd: d.periodEnd ? parseUtcDate(d.periodEnd)!.date : undefined,
}));

// ----------------------- Update schema -----------------------
export const updateExperienceSchema = z.object({
  category: z.enum(EXPERIENCE_CATEGORIES, {
      error: (ctx) => ({ message: `Invalid type '${ctx.input}'. Valid types are: ${EXPERIENCE_CATEGORIES.join(', ')}.` })
    }),
  
  position:     localizedStringSchema,
  organization: localizedStringSchema,
  context:      optionalLocalizedStringSchema,
  description:  optionalLocalizedStringSchema,

  periodStart:  z.string().refine(isValidPartialDate, { message: "Invalid start date. Use YYYY, YYYY-MM or YYYY-MM-DD." }), // "2025", "2018-11" or "2025-10-23"
  periodEnd:    z.string().refine(isValidPartialDate, { message: "Invalid end date. Use YYYY, YYYY-MM or YYYY-MM-DD." }).nullish(),
  precision:    z.enum(DATE_PRECISIONS, {
      error: (ctx) => ({ message: `Invalid precision '${ctx.input}'. Valid precisions are: ${DATE_PRECISIONS.join(', ')}.` })
    }),
  ongoing:      z.boolean().default(false),

  sourceUrl:    z.url({
      protocol: /^https?$/,
      error: 'Invalid source URL. Only http and https links are allowed.',
    }).nullish(),
  featured:     z.boolean().default(false),

  // v defined at same level — never dropped
  v: z.number({ error: 'Version (v) is required and must be a number.' })
      .int('Version must be an integer.')
      .min(0, 'Version cannot be negative.'),
})
// 1. periodStart must match the chosen precision
.refine(
  (d) => {
    const start = parseUtcDate(d.periodStart);
    return !start || start.precision === d.precision;   // invalid dates are already reported above
  },
  { message: 'periodStart does not match the selected precision.', path: ['periodStart'] }
)
// 2. periodEnd must use the same precision
.refine(
  (d) => {
    const end = d.periodEnd ? parseUtcDate(d.periodEnd) : undefined;
    return !end || end.precision === d.precision;
  },
  { message: 'periodEnd must use the same precision as periodStart.', path: ['periodEnd'] }
)
// 3. an ongoing item has no end date
.refine(
  (d) => !(d.ongoing && d.periodEnd),
  { message: 'An ongoing item cannot have an end date.', path: ['periodEnd'] }
)
// 4. end cannot be before start
.refine(
  (d) => {
    const start = parseUtcDate(d.periodStart);
    const end = d.periodEnd ? parseUtcDate(d.periodEnd) : undefined;
    return !start || !end || end.date >= start.date;
  },
  { message: 'periodEnd cannot be before periodStart.', path: ['periodEnd'] }
)
  // convert to real UTC Dates for the service layer
.transform((d) => ({
  ...d,
  periodStart: parseUtcDate(d.periodStart)!.date,   // safe: transform only runs if every check above passed
  periodEnd: d.periodEnd ? parseUtcDate(d.periodEnd)!.date : undefined,
}));

// ----------------------- Activation schema -----------------------
export const activationExperienceSchema = z.object({
  status: z.enum(DocumentStatus, {
    error: (ctx) => ({ message: `Invalid status '${ctx.input}'. Valid values are: ${Object.values(DocumentStatus).join(', ')}.` })
  }),
});

// ----------------------- Bulk Create schema -----------------------
export const bulkCreateExperienceSchema = z.object({
  items: z.array(createExperienceSchema)
    .min(1, 'Provide at least one item.')
    .max(MAX_BULK_EXPERIENCES, `A batch can contain at most ${MAX_BULK_EXPERIENCES} experience items.`),
  dryRun: z.boolean().default(true),
});

// Inferred types — no separate DTO interfaces needed
export type CreateExperienceDto = z.infer<typeof createExperienceSchema>;
export type UpdateExperienceDto = z.infer<typeof updateExperienceSchema>;
export type ActivationExperienceDto = z.infer<typeof activationExperienceSchema>;
export type BulkCreateExperienceDto = z.infer<typeof bulkCreateExperienceSchema>;