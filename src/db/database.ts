import Dexie, { type Table } from 'dexie';
import type {
  Collection,
  ExportPreset,
  HistoryEntry,
  Photo,
  PhotoBlobRecord,
  Preset,
  SmartCollection,
  Snapshot,
  ThumbnailRecord,
} from '@/types/models';

export class LumaRoomDatabase extends Dexie {
  photos!: Table<Photo, string>;
  photoBlobs!: Table<PhotoBlobRecord, string>;
  thumbnails!: Table<ThumbnailRecord, string>;
  presets!: Table<Preset, string>;
  snapshots!: Table<Snapshot, string>;
  history!: Table<HistoryEntry, string>;
  collections!: Table<Collection, string>;
  smartCollections!: Table<SmartCollection, string>;
  exportPresets!: Table<ExportPreset, string>;

  constructor(name = 'LumaRoomCatalogDB') {
    super(name);

    // Only index columns we query/sort on directly.
    // Heavy binary blobs live in separate tables (`photoBlobs` & `thumbnails`)
    // so loading the catalog metadata for 10,000 photos stays fast and light.
    this.version(1).stores({
      photos:
        'id, parentPhotoId, filename, importedAt, rating, flag, colorLabel, *keywords, *collectionIds',
      photoBlobs: 'photoId',
      thumbnails: 'photoId',
      presets: 'id, group, name',
      snapshots: 'id, photoId, createdAt',
      history: 'id, photoId, timestamp',
      collections: 'id, name, createdAt',
      smartCollections: 'id, name, createdAt',
      exportPresets: 'id, name',
    });
  }
}

export const db = new LumaRoomDatabase();

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; inner?: { name?: string } };
  return (
    e.name === 'QuotaExceededError' ||
    e.inner?.name === 'QuotaExceededError'
  );
}

/**
 * Persists a photo's metadata, original binary blob, and thumbnail atomically.
 * If any table write fails (e.g., disk quota exceeded), Dexie rolls back all three.
 */
export async function saveImportedPhoto(
  photo: Photo,
  originalBlob: Blob,
  thumbnail: ThumbnailRecord,
  database: LumaRoomDatabase = db
): Promise<void> {
  await database.transaction(
    'rw',
    [database.photos, database.photoBlobs, database.thumbnails],
    async () => {
      await database.photos.put(photo);
      await database.photoBlobs.put({
        photoId: photo.id,
        blob: originalBlob,
        mimeType: photo.mimeType,
        fileSize: photo.fileSize,
      });
      await database.thumbnails.put(thumbnail);
    }
  );
}

/**
 * Deletes photos along with their snapshots and history.
 * Reference-counts shared binary blobs (`photoBlobs` & `thumbnails`) so deleting a
 * Virtual Copy NEVER destroys the underlying binary still used by the master photo or siblings!
 */
export async function deletePhotosFromDb(
  photoIds: string[],
  database: LumaRoomDatabase = db
): Promise<void> {
  if (photoIds.length === 0) return;

  await database.transaction(
    'rw',
    [
      database.photos,
      database.photoBlobs,
      database.thumbnails,
      database.snapshots,
      database.history,
    ],
    async () => {
      const toDelete = await database.photos.bulkGet(photoIds);
      const candidateBlobIds = new Set<string>();
      for (const p of toDelete) {
        if (p) {
          candidateBlobIds.add(p.parentPhotoId ?? p.id);
        }
      }

      await database.photos.bulkDelete(photoIds);
      await database.snapshots.where('photoId').anyOf(photoIds).delete();
      await database.history.where('photoId').anyOf(photoIds).delete();

      // Check which binary blobs are still referenced by any surviving photo or virtual copy
      const remaining = await database.photos.toArray();
      const stillReferenced = new Set<string>();
      for (const p of remaining) {
        stillReferenced.add(p.parentPhotoId ?? p.id);
      }

      const orphanBlobIds = Array.from(candidateBlobIds).filter(
        (blobId) => !stillReferenced.has(blobId)
      );

      if (orphanBlobIds.length > 0) {
        await database.photoBlobs.bulkDelete(orphanBlobIds);
        await database.thumbnails.bulkDelete(orphanBlobIds);
      }
    }
  );
}
