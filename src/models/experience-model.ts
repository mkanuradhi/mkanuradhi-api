import { model, Schema } from "mongoose";
import { localizedStringSchema } from "./localized-string-schema";
import ExperienceDocument from "../documents/experience-document";
import { EXPERIENCE_CATEGORIES } from "../enums/experience-enums";
import DocumentStatus from "../enums/document-status";
import AppUserSchema from "./app-user-schema";
import { DATE_PRECISIONS } from "../enums/common-enums";

const MAX_ORGANIZATION_LENGTH = 500;
const MAX_DESCRIPTION_LENGTH = 1000;

const experienceSchema = new Schema<ExperienceDocument>(
  {
    category: {
      type: String,
      enum: {
        values: EXPERIENCE_CATEGORIES,
        message: 'Experience category `{VALUE}` is not valid.',
      },
      required: true,
    },
    position: {
      type: localizedStringSchema,
      required: [true, "Experience position is required."],
    },
    organization: {
      type: localizedStringSchema,
      maxLength: [MAX_ORGANIZATION_LENGTH, `Organization cannot exceed ${MAX_ORGANIZATION_LENGTH} characters.`],
      required: [true, "Organization is required."],
    },
    context: {
      type: localizedStringSchema,
      maxLength: [MAX_DESCRIPTION_LENGTH, `Context cannot exceed ${MAX_DESCRIPTION_LENGTH} characters.`],
      required: false,
    },
    description: {
      type: localizedStringSchema,
      maxLength: [MAX_DESCRIPTION_LENGTH, `Description cannot exceed ${MAX_DESCRIPTION_LENGTH} characters.`],
      required: false,
    },
    periodStart: {
      type: Date,
      required: [true, "Start date is required."],
    },
    periodEnd: {
      type: Date,
      required: false,
    },
    precision: {
      type: String,
      enum: {
        values: DATE_PRECISIONS,
        message: 'Precision `{VALUE}` is not valid.',
      },
      required: true,
    },
    ongoing: {
      type: Boolean,
      default: false,
      required: true,
    },
    sourceUrl: {
      type: String,
      maxLength: 2048,
      trim: true,
      required: false,
    },
    featured: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: {
        values: Object.values(DocumentStatus),
        message: 'Experience status `{VALUE}` is not valid.',
      },
      default: DocumentStatus.ACTIVE,
    },
    deleted: {
      type: Boolean,
      default: false,
    },
    createdBy: { type: AppUserSchema, required: false },
    updatedBy: { type: AppUserSchema, required: false },
  },
  {
    timestamps: true,
  }
);

// Main listing query: active, non-deleted, sorted by date desc
experienceSchema.index({ status: 1, deleted: 1, ongoing: -1, periodStart: -1 });

// Filtering by category (once you add more categories and want a category filter)
experienceSchema.index({ category: 1, periodStart: -1 });

const ExperienceModel = model<ExperienceDocument>("Experience", experienceSchema);

export default ExperienceModel;