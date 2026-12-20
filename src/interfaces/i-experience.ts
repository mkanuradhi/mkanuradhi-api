import { DatePrecision } from "../enums/common-enums";
import DocumentStatus from "../enums/document-status";
import { ExperienceCategory } from "../enums/experience-enums";
import { LocalizedString } from "../types/locale.types";
import AppUser from "./i-app-user";

interface Experience {
  id: string;

  category: ExperienceCategory;

  position:     LocalizedString;
  organization: LocalizedString;
  context?:     LocalizedString; // department, committee, event, award...
  description?: LocalizedString;

  periodStart:  Date;
  periodEnd?:   Date;
  precision:    DatePrecision;
  ongoing:      boolean; // shows "Present"

  sourceUrl?:   string;
  featured:     boolean;

  status: DocumentStatus;
  deleted: boolean;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: AppUser;
  updatedBy?: AppUser;
  v: number;
}

export interface LocalizedExperience {
  id:            string;
  category: ExperienceCategory;

  position:     string;
  organization: string;
  context?:     string; // department, committee, event, award...
  description?: string;

  periodStart:  Date;
  periodStartFormatted: string;
  periodEnd?:   Date;
  periodEndFormatted?: string;
  precision:    DatePrecision;
  ongoing:      boolean; // shows "Present"

  sourceUrl?:   string;
  featured:     boolean;
}

export interface BulkExperienceResult {
  index: number;                       // position in the uploaded array (0-based)
  status: 'created' | 'skipped' | 'failed';
  reason?: string;
}

export default Experience;