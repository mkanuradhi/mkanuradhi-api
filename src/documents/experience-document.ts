import { DatePrecision } from "../enums/common-enums";
import DocumentStatus from "../enums/document-status";
import { ExperienceCategory } from "../enums/experience-enums";
import { LocalizedString } from "../types/locale.types";
import BaseDocument from "./base-document";

interface ExperienceDocument extends BaseDocument {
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

  // Status
  status:  DocumentStatus;
  deleted: boolean;
}

export default ExperienceDocument;