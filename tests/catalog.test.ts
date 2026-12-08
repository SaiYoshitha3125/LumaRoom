import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  LumaRoomDatabase,
  deletePhotosFromDb,
  saveImportedPhoto,
} from '@/db/database';
import { classifyImageFile, filterAndSortPhotos } from '@/lib/exif';
import {
  formatAperture,
  formatFileSize,
  formatGps,
  formatShutterSpeed,
} from '@/lib/format';
import { ThumbnailUrlCache } from '@/lib/thumbnailService';
import { DEFAULT_FILTER } from '@/store/useCatalogStore';
import { createDefaultEditSettings, type Photo } from '@/types/models';

function makePhoto(overrides: Partial<Photo> = {}): Photo {
  return {
    id: overrides.id ?? 'photo-1',
    filename: overrides.filename ?? 'IMG_0001.jpg',
    mimeType: 'image/jpeg',
    fileExtension: 'jpg',
    fileSize: 2_500_000,
    width: 6000,
    height: 4000,
    importedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    hasEdits: false,
    rating: 0,
    flag: 'none',
    colorLabel: 'none',
    title: '',
    caption: '',
    keywords: [],
    collectionIds: [],
    exif: {},
    editSettings: createDefaultEditSettings(),
    ...overrides,
  };
}

describe('Data model & JSON sidecar serialisability', () => {
  it('round-trips EditSettings cleanly through JSON.stringify / JSON.parse', () => {
    const defaults = createDefaultEditSettings();
    const roundTripped = JSON.parse(JSON.stringify(defaults));
    expect(roundTripped).toEqual(defaults);
    expect(roundTripped.exposure).toBe(0);
    expect(roundTripped.pointCurves.rgb).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
  });
});

describe('File classification & EXIF formatters', () => {
  it('classifies browser images, RAW files, and unsupported files', () => {
    expect(
      classifyImageFile(new File([''], 'sunset.jpg', { type: 'image/jpeg' }))
    ).toBe('supported');
    expect(classifyImageFile(new File([''], 'portrait.CR2'))).toBe('raw');
    expect(
      classifyImageFile(new File([''], 'notes.txt', { type: 'text/plain' }))
    ).toBe('unsupported');
  });

  it('formats photographic EXIF values accurately', () => {
    expect(formatShutterSpeed(0.004)).toBe('1/250 s');
    expect(formatShutterSpeed(2.5)).toBe('2.5 s');
    expect(formatShutterSpeed(undefined)).toBe('—');
    expect(formatAperture(2.8)).toBe('f/2.8');
    expect(formatFileSize(1024 * 1024 * 3.5)).toBe('3.50 MB');
    expect(formatGps(35.6762, 139.6503)).toBe('35.67620° N, 139.65030° E');
  });
});

describe('filterAndSortPhotos', () => {
  const samplePhotos: Photo[] = [
    makePhoto({
      id: '1',
      filename: 'IMG_10.jpg',
      rating: 5,
      flag: 'pick',
      colorLabel: 'green',
      keywords: ['mountain', 'sunrise'],
      exif: { cameraModel: 'Canon EOS R5', captureDate: 1_700_000_002_000 },
    }),
    makePhoto({
      id: '2',
      filename: 'IMG_2.jpg',
      rating: 2,
      flag: 'reject',
      colorLabel: 'red',
      keywords: ['street'],
      exif: { cameraModel: 'Sony A7 IV', captureDate: 1_700_000_005_000 },
    }),
    makePhoto({
      id: '3',
      filename: 'IMG_1.jpg',
      rating: 4,
      flag: 'pick',
      colorLabel: 'green',
      collectionIds: ['col-favorites'],
      exif: { cameraModel: 'Canon EOS R5', captureDate: 1_700_000_001_000 },
    }),
  ];

  it('filters by rating, flag, camera, keyword, and collection', () => {
    const result = filterAndSortPhotos(
      samplePhotos,
      {
        ...DEFAULT_FILTER,
        minRating: 4,
        flag: 'pick',
        camera: 'Canon EOS R5',
        search: 'sunrise',
      },
      'captureDate',
      'desc'
    );
    expect(result.map((p) => p.id)).toEqual(['1']);

    const inCol = filterAndSortPhotos(
      samplePhotos,
      { ...DEFAULT_FILTER, collectionId: 'col-favorites' },
      'captureDate',
      'desc'
    );
    expect(inCol.map((p) => p.id)).toEqual(['3']);
  });

  it('sorts filenames numerically (IMG_1, IMG_2, IMG_10)', () => {
    const sorted = filterAndSortPhotos(
      samplePhotos,
      DEFAULT_FILTER,
      'filename',
      'asc'
    );
    expect(sorted.map((p) => p.filename)).toEqual([
      'IMG_1.jpg',
      'IMG_2.jpg',
      'IMG_10.jpg',
    ]);
  });
});

describe('ThumbnailUrlCache LRU eviction', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
  });

  it('revokes least-recently-used Object URLs when capacity is exceeded', () => {
    let counter = 0;
    const createMock = vi.fn(() => `blob:mock-${++counter}`);
    const revokeMock = vi.fn();
    URL.createObjectURL = createMock;
    URL.revokeObjectURL = revokeMock;

    const cache = new ThumbnailUrlCache(2);
    const blob = new Blob(['test'], { type: 'image/jpeg' });

    cache.set('a', blob); // blob:mock-1
    cache.set('b', blob); // blob:mock-2
    // Access 'a' so 'b' becomes least-recently-used
    expect(cache.get('a')).toBe('blob:mock-1');
    cache.set('c', blob); // should evict 'b'

    expect(createMock).toHaveBeenCalledTimes(3);
    expect(revokeMock).toHaveBeenCalledWith('blob:mock-2');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('blob:mock-1');
    expect(cache.get('c')).toBe('blob:mock-3');
  });
});

describe('IndexedDB transactional persistence (Dexie)', () => {
  it('saves and cascades deletes across photos, photoBlobs, and thumbnails', async () => {
    const testDb = new LumaRoomDatabase(`LumaRoomTest_${Date.now()}`);
    const photo = makePhoto({ id: 'p-db-1', filename: 'lake.jpg' });
    const originalBlob = new Blob([new Uint8Array([1, 2, 3])], {
      type: 'image/jpeg',
    });
    const thumbBlob = new Blob([new Uint8Array([4, 5])], {
      type: 'image/webp',
    });

    await saveImportedPhoto(
      photo,
      originalBlob,
      { photoId: photo.id, blob: thumbBlob, width: 512, height: 341 },
      testDb
    );

    expect(await testDb.photos.count()).toBe(1);
    expect(await testDb.photoBlobs.count()).toBe(1);
    expect(await testDb.thumbnails.count()).toBe(1);

    await deletePhotosFromDb([photo.id], testDb);

    expect(await testDb.photos.count()).toBe(0);
    expect(await testDb.photoBlobs.count()).toBe(0);
    expect(await testDb.thumbnails.count()).toBe(0);

    await testDb.delete();
  });
});
