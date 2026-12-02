import { NextFunction, Request, Response } from "express";
import asyncErrorHandler from "../utils/async-error-handler";
import * as experienceService from "../services/experience-service";
import PaginatedResult from "../interfaces/i-paginated-result";
import Experience, { LocalizedExperience } from "../interfaces/i-experience";
import { parseLangQueryParam } from "../utils/common-util";

export const getExperiences = asyncErrorHandler( async (req: Request, res: Response, next: NextFunction) => {
  const page = parseInt(req.query.page as string) || 0;
  const size = Math.min(parseInt(req.query.size as string) || 10, 200);

  const { items, totalCount } = await experienceService.getExperiences(page, size);
  const totalPages = totalCount > 0 ? Math.ceil(totalCount / size) : 1;

  const result: PaginatedResult<Experience> = {
    items,
    pagination: {
      totalCount,
      totalPages,
      currentPage: page,
      currentPageSize: items.length,
    },
  };

  res.status(200).json(result);
});

export const getExperience = asyncErrorHandler(async (req: Request, res: Response, next: NextFunction) => {
  const experienceId = req.params.id;
  const experience = await experienceService.getExperience(experienceId);
  res.status(200).json(experience);
});

export const createExperience = asyncErrorHandler( async (req: Request, res: Response, next: NextFunction) => {
  const addedExperience = await experienceService.createExperience(req.body, req.appUser);
  res.status(201).json(addedExperience);
});

export const updateExperience = asyncErrorHandler(async (req: Request, res: Response, next: NextFunction) => {
  const experienceId = req.params.id;
  const updatedExperience = await experienceService.updateExperience(experienceId, req.body, req.appUser);
  res.status(200).json(updatedExperience);
});

export const deleteExperience = asyncErrorHandler( async (req: Request, res: Response, next: NextFunction) => {
  const experienceId = req.params.id;
  await experienceService.deleteExperience(experienceId, req.appUser);
  res.status(204).json();
});

export const toggleExperienceActivation = asyncErrorHandler( async (req: Request, res: Response, next: NextFunction) => {
  const experienceId = req.params.id;
  const updatedExperience = await experienceService.toggleExperienceActivation(experienceId, req.body, req.appUser);
  res.status(200).json(updatedExperience);
});

export const getLocalizedExperiences = asyncErrorHandler( async (req: Request, res: Response, next: NextFunction) => {
  const lang: string = parseLangQueryParam(req);
  const page = parseInt(req.query.page as string) || 0;
  const size = Math.min(parseInt(req.query.size as string) || 10, 200);

  const { items, totalCount } = await experienceService.getLocalizedExperiences(lang, page, size);
  const totalPages = totalCount > 0 ? Math.ceil(totalCount / size) : 1;

  const result: PaginatedResult<LocalizedExperience> = {
    items,
    pagination: {
      totalCount,
      totalPages,
      currentPage: page,
      currentPageSize: items.length,
    },
  };

  res.status(200).json(result);
});

export const bulkCreateExperiences = asyncErrorHandler(async (req: Request, res: Response, next: NextFunction) => {
  const { items, dryRun } = req.body;
  const result = await experienceService.bulkCreateExperiences(items, dryRun, req.appUser);
  res.status(200).json(result);
});
