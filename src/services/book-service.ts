import AppUser from "../interfaces/i-app-user";
import AppError from "../errors/app-error";
import Book, { LocalizedBook, LocalizedSummaryBook } from "../interfaces/i-book";
import BookModel from "../models/book-model";
import logger from "../config/logger-config";
import { mapDocumentsToBooks, mapDocumentToBook } from "../mappers/book-mapper";
import { ReorderPreviewImagesDto, validatePaginationDetails } from "../validators/common-validator";
import { generateUniquePath, localizeField, resolveLocale } from "../utils/common-util";
import BookDocument from "../documents/book-document";
import { Locale, SUPPORTED_LOCALES } from "../types/locale.types";
import DocumentStatus from "../enums/document-status";
import { v4 as uuidv4 } from 'uuid';
import { ActivationBookDto, CreateBookDto, MAX_BOOK_PREVIEW_IMAGES, UpdateBookDto } from "../validators/book-validator";
import { deleteFileFromR2, uploadFileToR2 } from "../utils/r2-util";
import { invalidateSummaryStatsCache } from "./stat-service";
import { getCacheStrategy } from "../cache/cache-factory";
import { BOOK_LIST_CACHE_KEY_PREFIX, R2_PATHS } from "../constants/common-vars";
import { PreviewImage } from "../interfaces/i-preview-image";

const BOOK_DETAIL_CACHE_TTL_SECONDS = 60 * 60 * 6; // 6h
const BOOK_LIST_CACHE_TTL_SECONDS = 60 * 60 * 6; // 6h

const bookDetailCacheKey = (path: string, locale: Locale) => `book:detail:${locale}:${path}`;
const bookListCacheKey = (locale: Locale, page: number, size: number) =>
  `${BOOK_LIST_CACHE_KEY_PREFIX}${locale}:${page}:${size}`;

export const createBook = async (bookDto: CreateBookDto, appUser?: AppUser | null): Promise<Book> => {
  const titleTextEn = bookDto.title.en?.trim();
  if (!titleTextEn) throw new AppError('Title must have en locale.', 400);

  // duplicate check — title is the stable unique identifier
  const existingBookDoc = await BookModel.findOne({
    'title.en': titleTextEn,
    deleted: false
  });
  if (existingBookDoc) {
      throw new AppError(`A book already exists with the title: ${titleTextEn}`, 400);
  }

  // generate unique path — checks DB for conflicts automatically
  const uniquePath = await generateUniquePath(
    titleTextEn,
    async (slug) => !!(await BookModel.exists({ path: slug }))
  );

  // generate id for each author — imageUrl not accepted on create
  const authorsWithIds = bookDto.authors.map(author => ({
    id:         uuidv4(),
    name:       author.name,
    role:       author.role,
    profileUrl: author.profileUrl,
    // imageUrl intentionally omitted — handled via separate upload endpoint
  }));

  const bookDoc = await BookModel.create({
    ...bookDto,
    authors:   authorsWithIds,
    path:      uniquePath,
    createdBy: appUser ?? undefined,
    updatedBy: appUser ?? undefined,
  });

  logger.info(`Book created for ${titleTextEn}`);
  await invalidateSummaryStatsCache();
  await invalidateBookListCache();
  return mapDocumentToBook(bookDoc);
}

export const getBooks = async (page: number, size: number): Promise<{ items: Book[], totalCount: number }> => {
  validatePaginationDetails(page, size);
  const [totalCount, bookDocs] = await Promise.all([
    BookModel.countDocuments({ deleted: false }),
    BookModel
      .find(
        { deleted: false  }, 
        {
          title: 1,
          titleOriginal: 1,
          subtitle: 1,
          subtitleOriginal: 1,
          description: 1,
          authors: 1,
          writtenLang: 1,
          path: 1,
          publishedYear: 1,
          tags: 1,
          coverImage: 1,
          featured: 1,
          displayOrder: 1,
          status: 1,
        })
      .sort({ displayOrder: 1, createdAt: -1  })
      .skip(page * size)
      .limit(size)
  ]);
  return {
    items: mapDocumentsToBooks(bookDocs),
    totalCount
  };
}

export const updateBook = async (bookId: string, bookDto: UpdateBookDto, appUser?: AppUser | null): Promise<Book> => {
  // Verify book exists first
  const existingBookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!existingBookDoc) throw new AppError(`Book not found for id: ${bookId}`, 404);

  const titleTextEn = bookDto.title?.en?.trim();
  if (!titleTextEn) throw new AppError('Title must have en locale.', 400);

  // Duplicate title check — exclude current doc
  const existingDuplicateDoc = await BookModel.findOne({
    'title.en': titleTextEn,
    _id:        { $ne: bookId }, // exclude the current doc
    deleted:    false,
  });
  if (existingDuplicateDoc) {
    throw new AppError(`A book already exists with the title: "${titleTextEn}"`, 400);
  }

  const mergedAuthors = getMergedAuthors(bookDto, existingBookDoc);
  const mergedPublisher = getMergedPublisher(bookDto, existingBookDoc);
  const mergedPreviewImages = getMergedPreviewImages(bookDto, existingBookDoc);

  const bookDoc = await BookModel.findOneAndUpdate(
    { _id: bookId, __v: bookDto.v, deleted: false },  // atomic version check
    {
      $set: {
        title:         bookDto.title,
        titleOriginal: bookDto.titleOriginal,
        subtitle:      bookDto.subtitle,
        subtitleOriginal: bookDto.subtitleOriginal,
        description:   bookDto.description,
        content:       bookDto.content,
        subjects:      bookDto.subjects,
        authors:       mergedAuthors,
        writtenLang:   bookDto.writtenLang,
        publisher:     mergedPublisher,
        publishedYear: bookDto.publishedYear,
        edition:       bookDto.edition,
        isbns:         bookDto.isbns,
        pages:         bookDto.pages,
        tags:          bookDto.tags,
        price:         bookDto.price,
        audiences:     bookDto.audiences,
        dimensions:    bookDto.dimensions,
        buyLink:       bookDto.buyLink,
        kindleLink:    bookDto.kindleLink,
        featured:      bookDto.featured,
        displayOrder:  bookDto.displayOrder,
        previewImages: mergedPreviewImages,
        updatedBy:     appUser ?? undefined,
      },
      $inc: { __v: 1 },
    },
    { new: true, runValidators: true }
  );

  if (!bookDoc) {
    throw new AppError('Book was modified by another request. Please refresh and try again.', 409);
  }

  logger.info(`Book updated: ${bookId}`);
  await invalidateBookDetailCache(bookDoc.path);
  await invalidateBookListCache();
  return mapDocumentToBook(bookDoc);
}

const getMergedAuthors = (bookDto: UpdateBookDto, existingBookDoc: BookDocument) => {
  const existingAuthorMap = new Map(
    existingBookDoc.authors.map(a => [a.id, a])
  );

  return bookDto.authors.map(dtoAuthor => {
    if (dtoAuthor.id) {
      // existing author — validate id exists and preserve imageUrl
      const existingAuthor = existingAuthorMap.get(dtoAuthor.id);
      if (!existingAuthor) {
        throw new AppError(`Author not found: ${dtoAuthor.id}`, 400);
      }
      return {
        id:         existingAuthor.id,
        name:       dtoAuthor.name,
        role:       dtoAuthor.role,
        profileUrl: dtoAuthor.profileUrl,
        imageUrl:   existingAuthor.imageUrl,  // preserved — never from client
      };
    } else {
      // new author — generate id, no imageUrl yet
      return {
        id:         uuidv4(),
        name:       dtoAuthor.name,
        role:       dtoAuthor.role,
        profileUrl: dtoAuthor.profileUrl,
      };
    }
  });
}

const getMergedPublisher = (bookDto: UpdateBookDto, existingBookDoc: BookDocument) => {
  // Field not included in the update payload at all — keep existing value
  if (bookDto.publisher === undefined) {
    return existingBookDoc.publisher;
  }

  // Explicitly sent as null — client wants to clear the publisher
  if (bookDto.publisher === null) {
    return undefined;
  }

  if (bookDto.publisher && !bookDto.publisher.name?.en?.trim()) {
    throw new AppError('Publisher name must have en locale.', 400);
  }

  // Publisher data provided — merge, preserving server-managed imageUrl
  return {
    name:     bookDto.publisher.name,
    address:  bookDto.publisher.address,
    webUrl:   bookDto.publisher.webUrl,
    imageUrl: existingBookDoc.publisher?.imageUrl,
  };
}

const getMergedPreviewImages = (bookDto: UpdateBookDto, existingBookDoc: BookDocument) => {
  if (!bookDto.previewImages)
    return existingBookDoc.previewImages ?? [];

  const existingImages = existingBookDoc.previewImages ?? [];

  const existingImageMap = new Map(
    existingImages.map(img => [img.id, img])
  );

  const submittedIds = bookDto.previewImages.map(img => img.id);
  const missingId     = submittedIds.find(id => !existingImageMap.has(id));
  if (missingId) {
    throw new AppError(`Preview image not found: ${missingId}`, 400);
  }

  if (submittedIds.length !== existingImages.length) {
    throw new AppError('Preview images update must include all existing images.', 400);
  }

  return bookDto.previewImages.map(dtoImg => {
    const existingImg = existingImageMap.get(dtoImg.id)!;
    return {
      id:           existingImg.id,
      url:          existingImg.url,
      caption:      dtoImg.caption,
      displayOrder: dtoImg.displayOrder,
    };
  });
}

export const getBook = async (bookId: string): Promise<Book> => {
  const bookDoc = await BookModel.findOne({
    _id:     bookId,
    deleted: false,
  });

  if (!bookDoc) throw new AppError(`Book not found for id: ${bookId}`, 404);

  return mapDocumentToBook(bookDoc);
};

export const deleteBook = async (bookId: string, appUser?: AppUser | null): Promise<void> => {
  const bookDoc = await BookModel.findOne({ 
    _id: bookId,
    deleted: false,
  });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID '${bookId}' or it is already deleted.`, 404);
  }

  const deletedSuffix = `DELETED-${uuidv4()}`;

  const updatedBookDoc = await BookModel.findByIdAndUpdate(
    bookId,
    {
      $set: {
        'title.en': bookDoc.title.en ? `${bookDoc.title.en}-${deletedSuffix}` : undefined,
        'title.si': bookDoc.title.si ? `${bookDoc.title.si}-${deletedSuffix}` : undefined,
        'path':     `${bookDoc.path}-${deletedSuffix}`,
        deleted:    true,
        updatedBy:  appUser ?? undefined,
      },
      $inc: { __v: 1 },
    },
    { new: true }
  );

  if (!updatedBookDoc) {
    throw new AppError('Failed to delete book.', 500);
  }
  logger.info(`Book deleted: ${bookId}`);
  await invalidateSummaryStatsCache();
  await invalidateBookListCache();
  await invalidateBookDetailCache(bookDoc.path); // original path, before the DELETED- suffix was applied
}

export const toggleBookActivation = async (bookId: string, bookDto: ActivationBookDto, appUser?: AppUser | null): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });

  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: ${bookId}.`, 404);
  }

  // cover image is required before a book can be made active
  if (bookDto.status === DocumentStatus.ACTIVE && !bookDoc.coverImage) {
    throw new AppError('Cannot activate a book without a cover image.', 400);
  }

  bookDoc.status    = bookDto.status;
  bookDoc.updatedBy = appUser ?? undefined;
  bookDoc.increment(); // Increment the version for optimistic concurrency control

  await bookDoc.save({ validateModifiedOnly: true });

  logger.info(`Book status updated for ID: ${bookId}`);
  await invalidateBookDetailCache(bookDoc.path);
  await invalidateBookListCache();
  await invalidateSummaryStatsCache();
  return mapDocumentToBook(bookDoc);
}

export const getLocalizedBooks = async (lang: string, page: number, size: number): Promise<{ items: LocalizedSummaryBook[], totalCount: number }> => {
  validatePaginationDetails(page, size);

  const locale = resolveLocale(lang);
  const cache = getCacheStrategy();
  const cacheKey = bookListCacheKey(locale, page, size);

  const cached = await cache.get<{ items: LocalizedSummaryBook[]; totalCount: number }>(cacheKey);
  if (cached) return cached;

  logger.info(`No cache books list found for locale: ${lang}, hitting db to get books list`);

  const [totalCount, bookDocs] = await Promise.all([
    BookModel.countDocuments({ deleted: false, status: DocumentStatus.ACTIVE }),
    BookModel
      .find(
        { deleted: false, status: DocumentStatus.ACTIVE },
        {
          title:         1,
          titleOriginal: 1,
          subtitle:      1,
          subtitleOriginal: 1,
          description:   1,
          writtenLang:   1,
          path:          1,
          publisher:     1,
          publishedYear: 1,
          subjects:      1,
          coverImage:    1,
          featured:      1,
          displayOrder:  1,
        }
      )
      .sort({ displayOrder: 1, createdAt: -1 })
      .skip(page * size)
      .limit(size)
  ]);

  const result = {
    items: bookDocs.map(doc => toLocalizedSummaryBook(doc, locale)),
    totalCount,
  };

  await cache.set(cacheKey, result, BOOK_LIST_CACHE_TTL_SECONDS);
  return result;
};

export const getLocalizedBookByPath = async (lang: string, bookPath: string): Promise<LocalizedBook> => {
  const locale = resolveLocale(lang);
  const cache = getCacheStrategy();
  const cacheKey = bookDetailCacheKey(bookPath.trim(), locale);

  const cached = await cache.get<LocalizedBook>(cacheKey);
  if (cached) return cached;

  logger.info(`No cached book found for path: ${bookPath}, hitting db to get books list`);

  const bookDoc = await BookModel.findOne({
    path:    bookPath.trim(),
    deleted: false,
    status:  DocumentStatus.ACTIVE,   // public only sees active books
  });

  if (!bookDoc) throw new AppError(`Book not found for path: ${bookPath}`, 404);

  const result = toLocalizedBook(bookDoc, locale);
  await cache.set(cacheKey, result, BOOK_DETAIL_CACHE_TTL_SECONDS);

  logger.info(`Book fetched by path: ${bookPath}`);
  return result;
}

export const uploadCoverImage = async (bookId: string, imageFile?: Express.Multer.File): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }

  if (!imageFile) {
    throw new AppError('No cover image file provided.', 400);
  }

  const oldCoverImage = bookDoc.coverImage;
  
  const imageUrl = await uploadFileToR2(imageFile, R2_PATHS.BOOKS_IMAGES);
  if (!imageUrl) {
    throw new AppError('Failed to upload cover image. Please try again.', 500);
  }

  bookDoc.coverImage = imageUrl;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);
  await invalidateBookListCache();

  // The DB no longer references the old file, so don't fail the request if R2 deletion fails.
  if (oldCoverImage) {
    try {
      await deleteFileFromR2(oldCoverImage);
    } catch (error) {
      logger.error(`Failed to delete old cover image '${oldCoverImage}' from R2 for book ID: ${bookId}`, error);
    }
  }

  logger.info(`Uploaded cover image for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const deleteCoverImage = async (bookId: string): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }

  const oldCoverImage = bookDoc.coverImage;
  if (!oldCoverImage) {
    throw new AppError('This book has no cover image to delete.', 400);
  }

  bookDoc.coverImage = undefined;
  bookDoc.status = DocumentStatus.INACTIVE; // Deactivate the book if cover image is deleted
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);
  await invalidateBookListCache();

  // The DB no longer references this file, so don't fail the request if R2 deletion fails.
  try {
    await deleteFileFromR2(oldCoverImage);
  } catch (error) {
    logger.error(`Failed to delete cover image '${oldCoverImage}' from R2 for book ID: ${bookId}`, error);
  }

  logger.info(`Deleted cover image for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const uploadAuthorImage = async (bookId: string, authorId: string, imageFile?: Express.Multer.File): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }
  if (!bookDoc.authors) {
    throw new AppError(`Book with ID: '${bookId}' has no authors.`, 400);
  }

  // find the author within the book
  const authorIndex = bookDoc.authors.findIndex(a => a.id === authorId);
  if (authorIndex === -1) {
    throw new AppError(`Author: '${authorId}' not found for the book ${bookId}.`, 404);
  }

  if (!imageFile) {
    throw new AppError('No author image file provided.', 400);
  }

  const oldAuthorImage = bookDoc.authors[authorIndex].imageUrl;
  
  const imageUrl = await uploadFileToR2(imageFile, R2_PATHS.BOOKS_IMAGES);
  if (!imageUrl) {
    throw new AppError('Failed to upload author image. Please try again.', 500);
  }

  bookDoc.authors[authorIndex].imageUrl = imageUrl;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);
  
  // The DB no longer references the old file, so don't fail the request if R2 deletion fails.
  if (oldAuthorImage) {
    try {
      await deleteFileFromR2(oldAuthorImage);
    } catch (error) {
      logger.error(`Failed to delete old author image '${oldAuthorImage}' from R2 for book ID: ${bookId}`, error);
    }
  }

  logger.info(`Uploaded image for author ID: ${authorId} in book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const deleteAuthorImage = async (bookId: string, authorId: string): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }
  if (!bookDoc.authors) {
    throw new AppError(`Book with ID: '${bookId}' has no authors.`, 400);
  }

  // find the author within the book
  const authorIndex = bookDoc.authors.findIndex(a => a.id === authorId);
  if (authorIndex === -1) {
    throw new AppError(`Author: '${authorId}' not found for the book ${bookId}.`, 404);
  }

  if (!bookDoc.authors[authorIndex].imageUrl) {
    throw new AppError('This author has no image to delete.', 400);
  }

  const oldAuthorImage = bookDoc.authors[authorIndex].imageUrl;
  
  bookDoc.authors[authorIndex].imageUrl = undefined;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);

  // The DB no longer references the old file, so don't fail the request if R2 deletion fails.
  if (oldAuthorImage) {
    try {
      await deleteFileFromR2(oldAuthorImage);
    } catch (error) {
      logger.error(`Failed to delete old author image '${oldAuthorImage}' from R2 for book ID: ${bookId}`, error);
    }
  }

  logger.info(`Deleted author image for author: ${authorId} in book: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const uploadPublisherImage = async (bookId: string, imageFile?: Express.Multer.File): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }

  if (!imageFile) {
    throw new AppError('No publisher image file provided.', 400);
  }

  if (!bookDoc.publisher) {
    throw new AppError(`Book '${bookId}' has no publisher set. Add a publisher before uploading an image.`, 400);
  }

  const oldOutletImage = bookDoc.publisher.imageUrl;
  
  const imageUrl = await uploadFileToR2(imageFile, R2_PATHS.BOOKS_IMAGES);
  if (!imageUrl) {
    throw new AppError('Failed to upload publisher image. Please try again.', 500);
  }

  bookDoc.publisher.imageUrl = imageUrl;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);
  
  // The DB no longer references the old file, so don't fail the request if R2 deletion fails.
  if (oldOutletImage) {
    try {
      await deleteFileFromR2(oldOutletImage);
    } catch (error) {
      logger.error(`Failed to delete old outlet image '${oldOutletImage}' from R2 for book ID: ${bookId}`, error);
    }
  }

  logger.info(`Uploaded publisher image for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const deletePublisherImage = async (bookId: string): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }

  if (!bookDoc.publisher) {
    throw new AppError(`Book '${bookId}' has no publisher set.`, 400);
  }

  if (!bookDoc.publisher.imageUrl) {
    // Already in the desired state — no-op, return as-is
    return mapDocumentToBook(bookDoc);
  }

  const oldOutletImage = bookDoc.publisher.imageUrl;
  
  bookDoc.publisher.imageUrl = undefined;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);
  
  // The DB no longer references the old file, so don't fail the request if R2 deletion fails.
  if (oldOutletImage) {
    try {
      await deleteFileFromR2(oldOutletImage);
    } catch (error) {
      logger.error(`Failed to delete old outlet image '${oldOutletImage}' from R2 for book ID: ${bookId}`, error);
    }
  }

  logger.info(`Deleted publisher image for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const uploadPreviewImages = async (bookId: string, imageFiles?: Express.Multer.File[]): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);

  if (!imageFiles || imageFiles.length === 0) {
    throw new AppError('No preview image files provided.', 400);
  }

  const currentCount = bookDoc.previewImages?.length ?? 0;
  if (currentCount + imageFiles.length > MAX_BOOK_PREVIEW_IMAGES) {
    throw new AppError(`Cannot exceed ${MAX_BOOK_PREVIEW_IMAGES} preview images. Currently has ${currentCount}.`, 400);
  }

  // upload all files concurrently
  const uploadedUrls = await Promise.all(
    imageFiles.map(file => uploadFileToR2(file, R2_PATHS.BOOKS_IMAGES))
  );

  // map each uploaded URL to a BookPreviewImage sub-document
  const newImages: PreviewImage[] = uploadedUrls.map((url, index) => ({
    id: uuidv4(),
    url,
    displayOrder: currentCount + index,  // append after existing images
  }));

  bookDoc.previewImages = [...(bookDoc.previewImages ?? []), ...newImages];
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);

  logger.info(`Uploaded ${uploadedUrls.length} preview image(s) for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const deletePreviewImage = async (bookId: string, previewImageId: string): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);

  const existingImages = bookDoc.previewImages ?? [];

  const imageToDelete = existingImages.find(img => img.id === previewImageId);
  if (!imageToDelete) {
    throw new AppError('Preview image not found for this book.', 404);
  }

  const oldImageUrl = imageToDelete.url;

  bookDoc.previewImages = existingImages.filter(img => img.id !== previewImageId);
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  await invalidateBookDetailCache(bookDoc.path);
  
  // The DB no longer references this file, so don't fail the request if R2 deletion fails.
  if (oldImageUrl) {
    try {
      await deleteFileFromR2(oldImageUrl);
    } catch (error) {
      logger.error(`Failed to delete preview image '${oldImageUrl}' from R2 for book ID: ${bookId}`, error);
    }
  }

  logger.info(`Deleted preview image ${previewImageId} for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const reorderPreviewImages = async (bookId: string, dto: ReorderPreviewImagesDto): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);

  const existingImages = bookDoc.previewImages ?? [];

  // ensure submitted IDs exactly match existing ones — no additions or removals
  const existingIdSet  = new Set(existingImages.map(img => img.id));
  const submittedIdSet = new Set(dto.ids);

  const sameLength = existingIdSet.size === submittedIdSet.size;
  const sameIds    = [...submittedIdSet].every(id => existingIdSet.has(id));

  if (!sameLength || !sameIds) {
    throw new AppError('Reorder list must contain exactly the same IDs as existing preview images.', 400);
  }

  // rebuild array in submitted order with updated displayOrder
  bookDoc.previewImages = dto.ids.map((id, index) => {
    const img = existingImages.find(img => img.id === id)!;
    return { ...img, displayOrder: index };
  });

  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  logger.info(`Reordered preview images for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const uploadPdfTeaser = async (bookId: string, pdfFile?: Express.Multer.File): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }

  if (!pdfFile) {
    throw new AppError('No PDF file provided.', 400);
  }

  // delete old PDF from R2 before uploading new one
  if (bookDoc.pdfTeaser) {
    await deleteFileFromR2(bookDoc.pdfTeaser);
  }

  const pdfUrl = await uploadFileToR2(pdfFile, 'books/pdf-teasers');

  bookDoc.pdfTeaser = pdfUrl;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  logger.info(`Uploaded PDF teaser for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

export const deletePdfTeaser = async (bookId: string): Promise<Book> => {
  const bookDoc = await BookModel.findOne({ _id: bookId, deleted: false });
  if (!bookDoc) {
    throw new AppError(`Cannot find the book with ID: '${bookId}'.`, 404);
  }

  if (!bookDoc.pdfTeaser) {
    throw new AppError('This book has no PDF teaser to delete.', 400);
  }

  await deleteFileFromR2(bookDoc.pdfTeaser);

  bookDoc.pdfTeaser = undefined;
  bookDoc.increment();
  await bookDoc.save({ validateModifiedOnly: true });

  logger.info(`Deleted PDF teaser for book ID: ${bookId}`);
  return mapDocumentToBook(bookDoc);
};

const toLocalizedBook = (doc: BookDocument, locale: Locale): LocalizedBook => {
  return {
    id:            doc._id.toString(),
    title:         localizeField(doc.title, locale),
    titleEn:       doc.title.en ?? '',
    titleOriginal: doc.titleOriginal,
    subtitle:      doc.subtitle ? localizeField(doc.subtitle, locale) : undefined,
    subtitleEn:    doc.subtitle ? doc.subtitle.en : undefined,
    subtitleOriginal: doc.subtitleOriginal,
    description:   localizeField(doc.description, locale),
    content:       localizeField(doc.content, locale),
    subjects:      doc.subjects.map((s) => localizeField(s, locale)),
    authors:       doc.authors.map(a => ({
      id:          a.id,
      name:        localizeField(a.name, locale),
      role:        a.role,
      profileUrl:  a.profileUrl,
      imageUrl:    a.imageUrl,
    })),
    path:          doc.path,
    writtenLang:   doc.writtenLang,
    publisher:     {
      name:     localizeField(doc.publisher?.name, locale),
      address:  localizeField(doc.publisher?.address, locale),
      webUrl:   doc.publisher?.webUrl,
      imageUrl: doc.publisher?.imageUrl,
    },
    publishedYear: doc.publishedYear,
    edition:       doc.edition,
    isbns:         doc.isbns ?? [],
    pages:         doc.pages,
    tags:          doc.tags,
    price:         doc.price,
    audiences:     doc.audiences.map((a) => localizeField(a, locale)),
    dimensions:    localizeField(doc.dimensions, locale),
    coverImage:    doc.coverImage,
    previewImages: doc.previewImages?.map(pi => ({
      id:      pi.id,
      url:     pi.url,
      caption: localizeField(pi.caption, locale),
      displayOrder: pi.displayOrder,
    })),
    buyLink:       doc.buyLink,
    kindleLink:    doc.kindleLink,
    pdfTeaser:     doc.pdfTeaser,
    featured:      doc.featured,
  };
};

const toLocalizedSummaryBook = (doc: BookDocument, locale: Locale): LocalizedSummaryBook => {
  return {
    title:         localizeField(doc.title, locale),
    titleEn:       doc.title.en ?? '',
    titleOriginal: doc.titleOriginal,
    subtitle:      doc.subtitle ? localizeField(doc.subtitle, locale) : undefined,
    subtitleOriginal: doc.subtitleOriginal,
    description:   localizeField(doc.description, locale),
    path:          doc.path,
    writtenLang:   doc.writtenLang,
    publisher:     doc.publisher ? {
      name:     localizeField(doc.publisher.name, locale),
      address:  localizeField(doc.publisher.address, locale),
      webUrl:   doc.publisher.webUrl,
      imageUrl: doc.publisher.imageUrl,
    } : undefined,
    publishedYear: doc.publishedYear,
    subjects:      doc.subjects.map((s) => localizeField(s, locale)),
    coverImage:    doc.coverImage,
    featured:      doc.featured,
    displayOrder:  doc.displayOrder,
  };
};

const invalidateBookDetailCache = async (path: string): Promise<void> => {
  const cache = getCacheStrategy();
  await Promise.all(
    SUPPORTED_LOCALES.map(locale => cache.delete(bookDetailCacheKey(path, locale)))
  );
};

export const invalidateBookListCache = async (): Promise<void> => {
  const cache = getCacheStrategy();
  await cache.deleteByPrefix(BOOK_LIST_CACHE_KEY_PREFIX);
};
