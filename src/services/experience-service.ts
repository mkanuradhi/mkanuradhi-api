import { getCacheStrategy } from "../cache/cache-factory";
import logger from "../config/logger-config";
import { EXPERIENCE_LIST_CACHE_KEY_PREFIX } from "../constants/common-vars";
import AppError from "../errors/app-error";
import AppUser from "../interfaces/i-app-user";
import Experience from "../interfaces/i-experience";
import { mapDocumentsToExperiences, mapDocumentToExperience } from "../mappers/experience-mapper";
import ExperienceModel from "../models/experience-model";
import { validatePaginationDetails } from "../validators/common-validator";
import { ActivationExperienceDto, CreateExperienceDto, UpdateExperienceDto } from "../validators/experience-validator";

export const getExperiences = async (page: number, size: number): Promise<{ items: Experience[], totalCount: number }> => {
  validatePaginationDetails(page, size);
  const [totalCount, experienceDocs] = await Promise.all([
    ExperienceModel.countDocuments({ deleted: false }),
    ExperienceModel
      .find(
        { deleted: false  }, 
        {
          category: 1,
          position: 1,
          organization: 1,
          context: 1,
          description: 1,
          periodStart: 1,
          periodEnd: 1,
          precision: 1,
          ongoing: 1,
          sourceUrl: 1,
          featured: 1,
          status: 1,
        })
      .sort({ ongoing: -1, periodStart: -1, _id: -1 })
      .skip(page * size)
      .limit(size)
  ]);
  return {
    items: mapDocumentsToExperiences(experienceDocs),
    totalCount
  };
}

export const getExperience = async (experienceId: string): Promise<Experience> => {
  const experienceDoc = await ExperienceModel.findOne({
    _id:     experienceId,
    deleted: false,
  });

  if (!experienceDoc) throw new AppError(`Experience not found for id: ${experienceId}`, 404);

  return mapDocumentToExperience(experienceDoc);
}

export const createExperience = async (experienceDto: CreateExperienceDto, appUser?: AppUser | null): Promise<Experience> => {
  // either locale may be missing
  const positionLocale = experienceDto.position.en ? 'en' : 'si';
  const organizationLocale = experienceDto.organization.en ? 'en' : 'si';
  const positionText = experienceDto.position[positionLocale]!;
  const organizationText = experienceDto.organization[organizationLocale]!;

  // duplicate check — same category, position, organization and start date is almost certainly a mistake
  const existingExperienceDoc = await ExperienceModel.findOne({
    deleted: false,
    category: experienceDto.category,
    periodStart: experienceDto.periodStart,
    [`position.${positionLocale}`]: positionText,
    [`organization.${organizationLocale}`]: organizationText,
  });
  if (existingExperienceDoc) {
    throw new AppError(`An experience already exists for '${positionText}' at '${organizationText}' with the same start date.`, 400);
  }

  const experienceDoc = await ExperienceModel.create({
    ...experienceDto,
    sourceUrl: experienceDto.sourceUrl ?? undefined, // schema allows null, the database should not store it
    createdBy: appUser ?? undefined,
    updatedBy: appUser ?? undefined,
  });

  logger.info(`Experience created: ${positionText} at ${organizationText}`);
  await invalidateExperienceListCache();
  return mapDocumentToExperience(experienceDoc);
}

export const updateExperience = async (experienceId: string, experienceDto: UpdateExperienceDto, appUser?: AppUser | null): Promise<Experience> => {
  // Verify experience exists first
  const existingExperienceDoc = await ExperienceModel.findOne({ _id: experienceId, deleted: false });
  if (!existingExperienceDoc) throw new AppError(`Experience not found for id: ${experienceId}`, 404);

  const positionLocale = experienceDto.position.en ? 'en' : 'si';
  const organizationLocale = experienceDto.organization.en ? 'en' : 'si';
  const positionText = experienceDto.position[positionLocale]!;
  const organizationText = experienceDto.organization[organizationLocale]!;

  // duplicate check — same as create, but ignore this document itself
  const existingDuplicateDoc = await ExperienceModel.findOne({
    _id: { $ne: experienceId },
    deleted: false,
    category: experienceDto.category,
    periodStart: experienceDto.periodStart,
    [`position.${positionLocale}`]: positionText,
    [`organization.${organizationLocale}`]: organizationText,
  });
  if (existingDuplicateDoc) {
    throw new AppError(`An experience already exists for '${positionText}' at '${organizationText}' with the same start date.`, 400);
  }

  const experienceDoc = await ExperienceModel.findOneAndUpdate(
    { _id: experienceId, __v: experienceDto.v, deleted: false },  // atomic version check
    {
      $set: {
        category:      experienceDto.category,
        position:      experienceDto.position,
        organization:  experienceDto.organization,
        context:       experienceDto.context ?? null,
        description:   experienceDto.description ?? null,
        periodStart:   experienceDto.periodStart,
        periodEnd:     experienceDto.periodEnd ?? null,
        precision:     experienceDto.precision,
        ongoing:       experienceDto.ongoing,
        sourceUrl:     experienceDto.sourceUrl ?? null,
        featured:      experienceDto.featured,

        updatedBy:     appUser ?? undefined,
      },
      $inc: { __v: 1 },
    },
    { new: true, runValidators: true }
  );

  if (!experienceDoc) {
    throw new AppError('Experience was modified by another request. Please refresh and try again.', 409);
  }

  logger.info(`Experience updated: ${experienceId}`);
  await invalidateExperienceListCache();
  return mapDocumentToExperience(experienceDoc);
}

export const deleteExperience = async (experienceId: string, appUser?: AppUser | null): Promise<void> => {
  const updatedExperienceDoc = await ExperienceModel.findOneAndUpdate(
    { _id: experienceId, deleted: false },
    {
      $set: { deleted: true, updatedBy: appUser ?? undefined },
      $inc: { __v: 1 },
    },
    { new: true }
  );
  if (!updatedExperienceDoc) {
    throw new AppError(`Cannot find the experience with ID '${experienceId}' or it is already deleted.`, 404);
  }

  logger.info(`Experience deleted: ${experienceId}`);
  await invalidateExperienceListCache();
}

export const toggleExperienceActivation = async (experienceId: string, experienceDto: ActivationExperienceDto, appUser?: AppUser | null): Promise<Experience> => {
  const experienceDoc = await ExperienceModel.findOne({ _id: experienceId, deleted: false });

  if (!experienceDoc) {
    throw new AppError(`Cannot find the experience with ID: ${experienceId}.`, 404);
  }

  experienceDoc.status    = experienceDto.status;
  experienceDoc.updatedBy = appUser ?? undefined;
  experienceDoc.increment(); // Increment the version for optimistic concurrency control

  await experienceDoc.save({ validateModifiedOnly: true });

  logger.info(`Experience status updated for ID: ${experienceId}`);
  await invalidateExperienceListCache();
  return mapDocumentToExperience(experienceDoc);
}

export const invalidateExperienceListCache = async (): Promise<void> => {
  const cache = getCacheStrategy();
  await cache.deleteByPrefix(EXPERIENCE_LIST_CACHE_KEY_PREFIX);
}
