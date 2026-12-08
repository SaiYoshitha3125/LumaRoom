import exifr from 'exifr';
import type {
  ExifMetadata,
  LibraryFilter,
  Photo,
  SortDirection,
  SortField,
} from '@/types/models';

export const BROWSER_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'bmp',
]);

export const RAW_IMAGE_EXTENSIONS = new Set([
  'cr2',
  'cr3',
  'nef',
  'arw',
  'dng',
  'raf',
  'orf',
  'rw2',
]);

export function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase();
}

export function classifyImageFile(file: File): 'supported' | 'raw' | 'unsupported' {
  const ext = getFileExtension(file.name);
  if (RAW_IMAGE_EXTENSIONS.has(ext)) {
    return 'raw';
  }
  if (
    BROWSER_IMAGE_EXTENSIONS.has(ext) ||
    file.type.startsWith('image/jpeg') ||
    file.type.startsWith('image/png') ||
    file.type.startsWith('image/webp') ||
    file.type.startsWith('image/avif')
  ) {
    return 'supported';
  }
  return 'unsupported';
}

export async function extractExifMetadata(file: Blob): Promise<ExifMetadata> {
  try {
    const raw = await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
    });

    if (!raw || typeof raw !== 'object') {
      return {};
    }

    const captureSource = raw.DateTimeOriginal ?? raw.CreateDate ?? raw.ModifyDate;
    let captureDate: number | undefined;
    if (captureSource instanceof Date && !Number.isNaN(captureSource.getTime())) {
      captureDate = captureSource.getTime();
    } else if (typeof captureSource === 'string') {
      const parsed = Date.parse(captureSource);
      if (!Number.isNaN(parsed)) captureDate = parsed;
    }

    return {
      cameraMake: typeof raw.Make === 'string' ? raw.Make.trim() : undefined,
      cameraModel: typeof raw.Model === 'string' ? raw.Model.trim() : undefined,
      lensModel:
        typeof raw.LensModel === 'string'
          ? raw.LensModel.trim()
          : typeof raw.Lens === 'string'
            ? raw.Lens.trim()
            : undefined,
      focalLengthMm:
        typeof raw.FocalLength === 'number' ? Math.round(raw.FocalLength * 10) / 10 : undefined,
      aperture:
        typeof raw.FNumber === 'number' ? Math.round(raw.FNumber * 10) / 10 : undefined,
      shutterSpeed: typeof raw.ExposureTime === 'number' ? raw.ExposureTime : undefined,
      iso: typeof raw.ISO === 'number' ? Math.round(raw.ISO) : undefined,
      captureDate,
      gpsLatitude: typeof raw.latitude === 'number' ? raw.latitude : undefined,
      gpsLongitude: typeof raw.longitude === 'number' ? raw.longitude : undefined,
      orientation: typeof raw.Orientation === 'number' ? raw.Orientation : undefined,
    };
  } catch {
    // Non-EXIF images (e.g., PNGs or stripped WebP files) should import cleanly without EXIF
    return {};
  }
}

export function filterAndSortPhotos(
  photos: Photo[],
  filter: LibraryFilter,
  sortField: SortField,
  sortDirection: SortDirection
): Photo[] {
  const query = filter.search.trim().toLowerCase();

  const filtered = photos.filter((photo) => {
    if (filter.collectionId && !photo.collectionIds.includes(filter.collectionId)) {
      return false;
    }
    if (filter.minRating > 0 && photo.rating < filter.minRating) {
      return false;
    }
    if (filter.flag !== 'all' && photo.flag !== filter.flag) {
      return false;
    }
    if (filter.colorLabel !== 'all' && photo.colorLabel !== filter.colorLabel) {
      return false;
    }
    if (filter.camera && photo.exif.cameraModel !== filter.camera) {
      return false;
    }
    if (filter.fileExtension && photo.fileExtension !== filter.fileExtension) {
      return false;
    }
    if (query) {
      const haystack = [
        photo.filename,
        photo.title,
        photo.caption,
        photo.exif.cameraMake ?? '',
        photo.exif.cameraModel ?? '',
        photo.exif.lensModel ?? '',
        ...photo.keywords,
      ]
        .join(' ')
        .toLowerCase();

      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });

  const dir = sortDirection === 'asc' ? 1 : -1;

  return filtered.sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case 'captureDate': {
        const dateA = a.exif.captureDate ?? a.importedAt;
        const dateB = b.exif.captureDate ?? b.importedAt;
        cmp = dateA - dateB;
        break;
      }
      case 'filename':
        cmp = a.filename.localeCompare(b.filename, undefined, { numeric: true });
        break;
      case 'rating':
        cmp = a.rating - b.rating;
        break;
      case 'hasEdits':
        cmp = Number(a.hasEdits) - Number(b.hasEdits);
        break;
      case 'importedAt':
        cmp = a.importedAt - b.importedAt;
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return a.filename.localeCompare(b.filename, undefined, { numeric: true });
  });
}
