import { BookLanguage } from "../enums/book-enums";
import DocumentStatus from "../enums/document-status";
import { BookAuthor, BookIsbn, BookPrice, BookPublisher } from "../interfaces/i-book";
import { PreviewImage } from "../interfaces/i-preview-image";
import { LocalizedString } from "../types/locale.types";
import BaseDocument from "./base-document";

interface BookDocument extends BaseDocument {
  title: LocalizedString;
  titleOriginal: string;
  subtitle?: LocalizedString;
  subtitleOriginal?: string;
  description: LocalizedString;
  content: LocalizedString;
  subjects: LocalizedString[];
  authors: BookAuthor[];
  writtenLang: BookLanguage;
  path: string;

  publisher?: BookPublisher;
  publishedYear: number;
  edition: string;
  isbns?: BookIsbn[];
  pages: number;
  tags: string[];
  price: BookPrice;
  audiences: LocalizedString[];
  dimensions?: LocalizedString;

  // Media & links
  coverImage?:    string;
  previewImages?: PreviewImage[];
  buyLink?:       string;
  kindleLink?:    string;
  pdfTeaser?:     string;

  // Portfolio display
  featured:      boolean;
  displayOrder?: number;
  
  // Status
  status:  DocumentStatus;
  deleted: boolean;
}

export default BookDocument;
