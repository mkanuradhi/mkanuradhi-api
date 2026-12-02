import express from 'express';
import Role from "../enums/role";
import requireAuthenticated from "../middleware/require-authenticated";
import { validate } from "../middleware/validate-middleware";
import validateObjectId from "../middleware/validate-objectid";
import { activationExperienceSchema, bulkCreateExperienceSchema, createExperienceSchema, updateExperienceSchema } from "../validators/experience-validator";
import * as experienceController from '../controllers/experience-controller';

const experienceRoute = express.Router();

// -------------------------- public --------------------------
// Fetch active localized media contributions (public)
experienceRoute.get('/localized', experienceController.getLocalizedExperiences);

// -------------------------- admin --------------------------
// Fetch all experiences
experienceRoute.get('/', requireAuthenticated([Role.ADMIN]), experienceController.getExperiences);

// Fetch a specific experience by ID
experienceRoute.get('/:id', requireAuthenticated([Role.ADMIN]), validateObjectId, experienceController.getExperience);

// Add a new experience
experienceRoute.post('/', requireAuthenticated([Role.ADMIN]), validate(createExperienceSchema), experienceController.createExperience);

// Update experience data
experienceRoute.put('/:id', requireAuthenticated([Role.ADMIN]), validateObjectId, validate(updateExperienceSchema), experienceController.updateExperience);

// Delete an experience
experienceRoute.delete('/:id', requireAuthenticated([Role.ADMIN]), validateObjectId, experienceController.deleteExperience);

// Activate or deactivate an experience
experienceRoute.patch('/:id/toggle', requireAuthenticated([Role.ADMIN]), validateObjectId, validate(activationExperienceSchema), experienceController.toggleExperienceActivation);

// Bulk import experiences (supports dry run)
experienceRoute.post('/bulk', requireAuthenticated([Role.ADMIN]), validate(bulkCreateExperienceSchema), experienceController.bulkCreateExperiences);

export default experienceRoute;