import ExperienceDocument from "../documents/experience-document";
import Experience from "../interfaces/i-experience";
import { mapDocument, mapDocuments } from "./generic-mapper";

export const mapDocumentToExperience = (doc: ExperienceDocument): Experience => {
  return mapDocument(doc) as Experience;
};

export const mapDocumentsToExperiences = (docs: ExperienceDocument[]): Experience[] => {
  return mapDocuments(docs) as Experience[];
};
