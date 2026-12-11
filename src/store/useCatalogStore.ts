import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import {
  db,
  deletePhotosFromDb,
  isQuotaExceededError,
  saveImportedPhoto,
} from '@/db/database';
import {
  classifyImageFile,
  extractExifMetadata,
  getFileExtension,
} from '@/lib/exif';
import { hasNonDefaultEdits } from '@/lib/colorMath';
import { cloneMask } from '@/lib/maskHelpers';
import {
  applyPresetToSettings,
  BUILT_IN_PRESETS,
  mergeSelectedEditGroups,
  type EditGroupKey,
} from '@/lib/presets';
import { decodeRawToDisplayBlob } from '@/lib/rawDecoder';
import { DEFAULT_SMART_COLLECTIONS } from '@/lib/smartCollections';
import { thumbnailPool, thumbnailUrlCache } from '@/lib/thumbnailService';
import {
  createDefaultEditSettings,
  type AdjustmentMask,
  type AppModule,
  type Collection,
  type ColorLabel,
  type EditSettings,
  type FlagStatus,
  type HistoryEntry,
  type LibraryFilter,
  type LibraryViewMode,
  type Photo,
  type Preset,
  type SmartCollection,
  type SmartCollectionRule,
  type Snapshot,
  type SortDirection,
  type SortField,
  type StarRating,
} from '@/types/models';

export interface ImportProgress {
  active: boolean;
  total: number;
  completed: number;
  currentFilename: string;
}

export interface StatusNotice {
  id: string;
  level: 'info' | 'warning' | 'error';
  message: string;
}

interface CatalogState {
  initialized: boolean;
  activeModule: AppModule;
  viewMode: LibraryViewMode;
  photos: Photo[];
  collections: Collection[];
  smartCollections: SmartCollection[];
  selectedIds: string[];
  activePhotoId: string | null;
  thumbnailSize: number;
  filter: LibraryFilter;
  sortField: SortField;
  sortDirection: SortDirection;
  importProgress: ImportProgress;
  notices: StatusNotice[];

  // Workflow: Presets, Snapshots, History, Copy/Paste Clipboard
  presets: Preset[];
  snapshotsByPhoto: Record<string, Snapshot[]>;
  historyByPhoto: Record<string, HistoryEntry[]>;
  historyCursorByPhoto: Record<string, number>;
  settingsClipboard: {
    sourceFilename: string;
    settings: EditSettings;
    groups: EditGroupKey[];
  } | null;
  maskClipboard: {
    sourceFilename: string;
    masks: AdjustmentMask[];
  } | null;

  // Lifecycle & Navigation
  hydrateFromDb: () => Promise<void>;
  setActiveModule: (module: AppModule) => void;
  setViewMode: (mode: LibraryViewMode) => void;
  setThumbnailSize: (size: number) => void;

  // Selection
  selectPhoto: (
    photoId: string,
    mode: 'single' | 'toggle' | 'range',
    visibleIds?: string[]
  ) => void;
  selectAllVisible: (visibleIds: string[]) => void;
  clearSelection: () => void;

  // Filter & Sort
  setFilter: (patch: Partial<LibraryFilter>) => void;
  resetFilter: () => void;
  setSort: (field: SortField, direction?: SortDirection) => void;

  // Import & Deletion
  importFiles: (files: File[]) => Promise<void>;
  deleteSelectedPhotos: () => Promise<void>;

  // Culling & Metadata (persisted to IndexedDB)
  setRatingForSelection: (rating: StarRating) => Promise<void>;
  setFlagForSelection: (flag: FlagStatus) => Promise<void>;
  setColorLabelForSelection: (label: ColorLabel) => Promise<void>;
  updatePhotoMetadata: (
    photoId: string,
    patch: Partial<Pick<Photo, 'title' | 'caption' | 'keywords'>>
  ) => Promise<void>;

  // Collections & Smart Collections
  createCollection: (name: string) => Promise<void>;
  deleteCollection: (collectionId: string) => Promise<void>;
  addSelectionToCollection: (collectionId: string) => Promise<void>;
  createSmartCollection: (
    name: string,
    match: 'all' | 'any',
    rules: SmartCollectionRule[]
  ) => Promise<void>;
  deleteSmartCollection: (smartId: string) => Promise<void>;

  // Virtual Copies
  createVirtualCopy: (photoId: string) => Promise<void>;

  // Non-destructive Develop Edits
  updateEditSettings: (
    photoId: string,
    patch: Partial<EditSettings>,
    persist?: boolean
  ) => void;
  mutateEditSettings: (
    photoId: string,
    recipe: (draft: EditSettings) => void,
    persist?: boolean
  ) => void;
  persistPhotoEdits: (photoId: string, historyLabel?: string) => Promise<void>;
  resetPhotoEdits: (photoId: string) => Promise<void>;

  // History & Undo/Redo
  loadPhotoWorkflowData: (photoId: string) => Promise<void>;
  recordHistoryStep: (photoId: string, label: string) => Promise<void>;
  jumpToHistoryIndex: (photoId: string, index: number) => Promise<void>;
  undoEdit: (photoId: string) => Promise<void>;
  redoEdit: (photoId: string) => Promise<void>;

  // Snapshots
  createSnapshot: (photoId: string, name: string) => Promise<void>;
  applySnapshot: (photoId: string, snapshotId: string) => Promise<void>;
  deleteSnapshot: (photoId: string, snapshotId: string) => Promise<void>;

  // Presets & Sidecar Import
  createCustomPreset: (
    name: string,
    group: string,
    settings: EditSettings
  ) => Promise<void>;
  deleteCustomPreset: (presetId: string) => Promise<void>;
  applyPresetToPhoto: (
    photoId: string,
    preset: Preset,
    intensityPercent?: number
  ) => Promise<void>;
  importSidecarToPhoto: (
    photoId: string,
    imported: Partial<EditSettings>,
    label?: string
  ) => Promise<void>;

  // Copy/Paste & Multi-Photo Sync
  copySettingsToClipboard: (photoId: string, groups: EditGroupKey[]) => void;
  copyMasksToClipboard: (sourceFilename: string, masks: AdjustmentMask[]) => void;
  pasteSettingsToPhotos: (
    photoIds: string[],
    groupsOverride?: EditGroupKey[]
  ) => Promise<void>;
  syncSettingsAcrossSelection: (
    sourcePhotoId: string,
    groups: EditGroupKey[]
  ) => Promise<void>;

  // Notifications
  pushNotice: (level: StatusNotice['level'], message: string) => void;
  dismissNotice: (id: string) => void;
}

export const DEFAULT_FILTER: LibraryFilter = {
  search: '',
  minRating: 0,
  flag: 'all',
  colorLabel: 'all',
  camera: '',
  fileExtension: '',
  collectionId: null,
  smartCollectionId: null,
};

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const useCatalogStore = create<CatalogState>()(
  immer((set, get) => ({
    initialized: false,
    activeModule: 'library',
    viewMode: 'grid',
    photos: [],
    collections: [],
    smartCollections: [],
    selectedIds: [],
    activePhotoId: null,
    thumbnailSize: 200,
    filter: { ...DEFAULT_FILTER },
    sortField: 'captureDate',
    sortDirection: 'desc',
    importProgress: {
      active: false,
      total: 0,
      completed: 0,
      currentFilename: '',
    },
    notices: [],
    presets: [...BUILT_IN_PRESETS],
    snapshotsByPhoto: {},
    historyByPhoto: {},
    historyCursorByPhoto: {},
    settingsClipboard: null,
    maskClipboard: null,

    hydrateFromDb: async () => {
      try {
        const [photos, collections, customPresets, existingSmarts] =
          await Promise.all([
            db.photos.toArray(),
            db.collections.orderBy('createdAt').toArray(),
            db.presets.toArray(),
            db.smartCollections.orderBy('createdAt').toArray(),
          ]);

        let smartCollections = existingSmarts;
        if (smartCollections.length === 0) {
          await db.smartCollections.bulkPut(DEFAULT_SMART_COLLECTIONS);
          smartCollections = [...DEFAULT_SMART_COLLECTIONS];
        }

        set((state) => {
          state.photos = photos;
          state.collections = collections;
          state.smartCollections = smartCollections;
          state.presets = [...BUILT_IN_PRESETS, ...customPresets];
          state.initialized = true;
          if (photos.length > 0 && !state.activePhotoId) {
            state.activePhotoId = photos[0].id;
            state.selectedIds = [photos[0].id];
          }
        });
      } catch (err) {
        set((state) => {
          state.initialized = true;
        });
        get().pushNotice(
          'error',
          `Failed to open local catalog database: ${
            err instanceof Error ? err.message : 'Unknown error'
          }`
        );
      }
    },

    setActiveModule: (module) =>
      set((state) => {
        state.activeModule = module;
      }),

    setViewMode: (mode) =>
      set((state) => {
        if (mode === 'loupe' && !state.activePhotoId && state.photos.length > 0) {
          state.activePhotoId = state.photos[0].id;
          state.selectedIds = [state.photos[0].id];
        }
        state.viewMode = mode;
      }),

    setThumbnailSize: (size) =>
      set((state) => {
        state.thumbnailSize = Math.max(110, Math.min(360, Math.round(size)));
      }),

    selectPhoto: (photoId, mode, visibleIds = []) =>
      set((state) => {
        if (mode === 'single') {
          state.selectedIds = [photoId];
          state.activePhotoId = photoId;
          return;
        }

        if (mode === 'toggle') {
          const idx = state.selectedIds.indexOf(photoId);
          if (idx >= 0) {
            state.selectedIds.splice(idx, 1);
            if (state.activePhotoId === photoId) {
              state.activePhotoId =
                state.selectedIds[state.selectedIds.length - 1] ?? null;
            }
          } else {
            state.selectedIds.push(photoId);
            state.activePhotoId = photoId;
          }
          return;
        }

        if (mode === 'range' && state.activePhotoId && visibleIds.length > 0) {
          const anchorIdx = visibleIds.indexOf(state.activePhotoId);
          const targetIdx = visibleIds.indexOf(photoId);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            state.selectedIds = visibleIds.slice(start, end + 1);
            state.activePhotoId = photoId;
            return;
          }
        }

        state.selectedIds = [photoId];
        state.activePhotoId = photoId;
      }),

    selectAllVisible: (visibleIds) =>
      set((state) => {
        state.selectedIds = [...visibleIds];
        if (!state.activePhotoId && visibleIds.length > 0) {
          state.activePhotoId = visibleIds[0];
        }
      }),

    clearSelection: () =>
      set((state) => {
        state.selectedIds = [];
        state.activePhotoId = null;
      }),

    setFilter: (patch) =>
      set((state) => {
        Object.assign(state.filter, patch);
      }),

    resetFilter: () =>
      set((state) => {
        state.filter = { ...DEFAULT_FILTER };
      }),

    setSort: (field, direction) =>
      set((state) => {
        if (direction) {
          state.sortField = field;
          state.sortDirection = direction;
        } else if (state.sortField === field) {
          state.sortDirection = state.sortDirection === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortField = field;
          state.sortDirection = field === 'filename' ? 'asc' : 'desc';
        }
      }),

    importFiles: async (files) => {
      if (files.length === 0) return;

      set((state) => {
        state.importProgress = {
          active: true,
          total: files.length,
          completed: 0,
          currentFilename: files[0].name,
        };
      });

      const importedPhotos: Photo[] = [];
      let unsupportedSkipped = 0;
      let failedCount = 0;
      let quotaHit = false;

      // Process in small concurrent batches so worker pool stays saturated
      // without spiking peak RAM on large folder imports.
      const CONCURRENCY = 4;
      let nextIndex = 0;

      const workerLoop = async () => {
        while (nextIndex < files.length && !quotaHit) {
          const currentIdx = nextIndex++;
          const file = files[currentIdx];

          set((state) => {
            state.importProgress.currentFilename = file.name;
          });

          const kind = classifyImageFile(file);
          if (kind === 'unsupported') {
            unsupportedSkipped += 1;
            set((state) => {
              state.importProgress.completed += 1;
            });
            continue;
          }

          try {
            // For camera RAW files (.CR2/.NEF/.ARW/.DNG), decode Bayer/embedded preview first
            const decodeSource =
              kind === 'raw'
                ? await decodeRawToDisplayBlob(file, file.name)
                : file;

            const [exif, thumb] = await Promise.all([
              extractExifMetadata(file),
              thumbnailPool.generate(decodeSource, 512, 0.82),
            ]);

            const now = Date.now();
            const photoId = generateId();
            const photo: Photo = {
              id: photoId,
              filename: file.name,
              mimeType:
                file.type || (kind === 'raw' ? 'image/x-raw' : 'image/jpeg'),
              fileExtension: getFileExtension(file.name),
              fileSize: file.size,
              width: thumb.originalWidth,
              height: thumb.originalHeight,
              importedAt: now,
              updatedAt: now,
              hasEdits: false,
              rating: 0,
              flag: 'none',
              colorLabel: 'none',
              title: '',
              caption: '',
              keywords: [],
              collectionIds: get().filter.collectionId
                ? [get().filter.collectionId!]
                : [],
              exif,
              editSettings: createDefaultEditSettings(),
            };

            await saveImportedPhoto(photo, file, {
              photoId,
              blob: thumb.thumbnailBlob,
              width: thumb.thumbWidth,
              height: thumb.thumbHeight,
            });

            // Warm the thumbnail URL cache immediately so the newly imported tile renders with zero flash
            thumbnailUrlCache.set(photoId, thumb.thumbnailBlob);
            importedPhotos.push(photo);
          } catch (err) {
            if (isQuotaExceededError(err)) {
              quotaHit = true;
            } else {
              failedCount += 1;
            }
          } finally {
            set((state) => {
              state.importProgress.completed += 1;
            });
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, files.length) }, () =>
          workerLoop()
        )
      );

      set((state) => {
        if (importedPhotos.length > 0) {
          state.photos.push(...importedPhotos);
          state.activePhotoId = importedPhotos[0].id;
          state.selectedIds = [importedPhotos[0].id];
        }
        state.importProgress = {
          active: false,
          total: 0,
          completed: 0,
          currentFilename: '',
        };
      });

      if (quotaHit) {
        get().pushNotice(
          'error',
          'Browser storage quota full. Delete older photos or free disk space before importing more.'
        );
      }
      if (unsupportedSkipped > 0) {
        get().pushNotice(
          'warning',
          `Skipped ${unsupportedSkipped} unsupported non-image file(s).`
        );
      }
      if (failedCount > 0) {
        get().pushNotice(
          'error',
          `Could not decode ${failedCount} file(s) (corrupt or unreadable image data).`
        );
      }
      if (importedPhotos.length > 0) {
        get().pushNotice(
          'info',
          `Imported ${importedPhotos.length} photo${importedPhotos.length === 1 ? '' : 's'} into local catalog.`
        );
      }
    },

    deleteSelectedPhotos: async () => {
      const ids = [...get().selectedIds];
      if (ids.length === 0) return;

      await deletePhotosFromDb(ids);
      for (const id of ids) {
        thumbnailUrlCache.evict(id);
      }

      const idSet = new Set(ids);
      set((state) => {
        state.photos = state.photos.filter((p) => !idSet.has(p.id));
        state.selectedIds = [];
        state.activePhotoId = state.photos[0]?.id ?? null;
        if (state.photos.length === 0) {
          state.viewMode = 'grid';
        }
      });

      get().pushNotice(
        'info',
        `Removed ${ids.length} photo${ids.length === 1 ? '' : 's'} from catalog.`
      );
    },

    setRatingForSelection: async (rating) => {
      const ids = get().selectedIds;
      if (ids.length === 0) return;
      const now = Date.now();
      const idSet = new Set(ids);

      set((state) => {
        for (const photo of state.photos) {
          if (idSet.has(photo.id)) {
            photo.rating = rating;
            photo.updatedAt = now;
          }
        }
      });

      await db.transaction('rw', db.photos, async () => {
        for (const id of ids) {
          await db.photos.update(id, { rating, updatedAt: now });
        }
      });
    },

    setFlagForSelection: async (flag) => {
      const ids = get().selectedIds;
      if (ids.length === 0) return;
      const now = Date.now();
      const idSet = new Set(ids);

      set((state) => {
        for (const photo of state.photos) {
          if (idSet.has(photo.id)) {
            photo.flag = flag;
            photo.updatedAt = now;
          }
        }
      });

      await db.transaction('rw', db.photos, async () => {
        for (const id of ids) {
          await db.photos.update(id, { flag, updatedAt: now });
        }
      });
    },

    setColorLabelForSelection: async (colorLabel) => {
      const ids = get().selectedIds;
      if (ids.length === 0) return;
      const now = Date.now();
      const idSet = new Set(ids);

      set((state) => {
        for (const photo of state.photos) {
          if (idSet.has(photo.id)) {
            // Pressing the same colour label toggles it back to 'none', just like Lightroom
            photo.colorLabel =
              photo.colorLabel === colorLabel ? 'none' : colorLabel;
            photo.updatedAt = now;
          }
        }
      });

      const updatedPhotos = get().photos.filter((p) => idSet.has(p.id));
      await db.transaction('rw', db.photos, async () => {
        for (const p of updatedPhotos) {
          await db.photos.update(p.id, {
            colorLabel: p.colorLabel,
            updatedAt: now,
          });
        }
      });
    },

    updatePhotoMetadata: async (photoId, patch) => {
      const now = Date.now();
      set((state) => {
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) return;
        if (patch.title !== undefined) photo.title = patch.title;
        if (patch.caption !== undefined) photo.caption = patch.caption;
        if (patch.keywords !== undefined) photo.keywords = patch.keywords;
        photo.updatedAt = now;
      });

      await db.photos.update(photoId, { ...patch, updatedAt: now });
    },

    createCollection: async (name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const collection: Collection = {
        id: generateId(),
        name: trimmed,
        createdAt: Date.now(),
      };
      await db.collections.put(collection);
      set((state) => {
        state.collections.push(collection);
      });
    },

    deleteCollection: async (collectionId) => {
      await db.transaction('rw', [db.collections, db.photos], async () => {
        await db.collections.delete(collectionId);
        const affected = await db.photos
          .where('collectionIds')
          .equals(collectionId)
          .toArray();
        for (const photo of affected) {
          await db.photos.update(photo.id, {
            collectionIds: photo.collectionIds.filter((c) => c !== collectionId),
          });
        }
      });

      set((state) => {
        state.collections = state.collections.filter(
          (c) => c.id !== collectionId
        );
        for (const photo of state.photos) {
          photo.collectionIds = photo.collectionIds.filter(
            (c) => c !== collectionId
          );
        }
        if (state.filter.collectionId === collectionId) {
          state.filter.collectionId = null;
        }
      });
    },

    addSelectionToCollection: async (collectionId) => {
      const ids = get().selectedIds;
      if (ids.length === 0) return;
      const idSet = new Set(ids);

      set((state) => {
        for (const photo of state.photos) {
          if (idSet.has(photo.id) && !photo.collectionIds.includes(collectionId)) {
            photo.collectionIds.push(collectionId);
          }
        }
      });

      const updated = get().photos.filter((p) => idSet.has(p.id));
      await db.transaction('rw', db.photos, async () => {
        for (const p of updated) {
          await db.photos.update(p.id, { collectionIds: [...p.collectionIds] });
        }
      });
    },

    createSmartCollection: async (name, match, rules) => {
      const trimmed = name.trim();
      if (!trimmed || rules.length === 0) return;
      const smart: SmartCollection = {
        id: generateId(),
        name: trimmed,
        match,
        rules,
        createdAt: Date.now(),
      };
      await db.smartCollections.put(smart);
      set((state) => {
        state.smartCollections.push(smart);
        state.filter.collectionId = null;
        state.filter.smartCollectionId = smart.id;
      });
    },

    deleteSmartCollection: async (smartId) => {
      await db.smartCollections.delete(smartId);
      set((state) => {
        state.smartCollections = state.smartCollections.filter(
          (sc) => sc.id !== smartId
        );
        if (state.filter.smartCollectionId === smartId) {
          state.filter.smartCollectionId = null;
        }
      });
    },

    createVirtualCopy: async (photoId) => {
      const source = get().photos.find((p) => p.id === photoId);
      if (!source) return;

      const rootId = source.parentPhotoId ?? source.id;
      const existingCopies = get().photos.filter(
        (p) => p.parentPhotoId === rootId
      ).length;
      const copyName = `Copy ${existingCopies + 1}`;
      const now = Date.now();

      // Virtual Copy shares the original binary blob via parentPhotoId (0 extra image bytes!)
      const copy: Photo = {
        ...JSON.parse(JSON.stringify(source)),
        id: generateId(),
        parentPhotoId: rootId,
        copyName,
        importedAt: now,
        updatedAt: now,
      };

      await db.photos.put(copy);
      set((state) => {
        const idx = state.photos.findIndex((p) => p.id === photoId);
        if (idx >= 0) state.photos.splice(idx + 1, 0, copy);
        else state.photos.push(copy);
        state.activePhotoId = copy.id;
        state.selectedIds = [copy.id];
      });
      get().pushNotice(
        'info',
        `Created virtual copy "${source.filename} (${copyName})".`
      );
    },

    updateEditSettings: (photoId, patch, persist = false) => {
      const now = Date.now();
      set((state) => {
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) return;
        Object.assign(photo.editSettings, patch);
        photo.hasEdits = hasNonDefaultEdits(photo.editSettings);
        photo.updatedAt = now;
      });

      if (persist) {
        void get().persistPhotoEdits(photoId);
      }
    },

    mutateEditSettings: (photoId, recipe, persist = false) => {
      const now = Date.now();
      set((state) => {
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) return;
        recipe(photo.editSettings);
        photo.hasEdits = hasNonDefaultEdits(photo.editSettings);
        photo.updatedAt = now;
      });

      if (persist) {
        void get().persistPhotoEdits(photoId);
      }
    },

    persistPhotoEdits: async (photoId, historyLabel) => {
      const photo = get().photos.find((p) => p.id === photoId);
      if (!photo) return;
      const plainSettings: EditSettings = JSON.parse(
        JSON.stringify(photo.editSettings)
      );
      await db.photos.update(photoId, {
        editSettings: plainSettings,
        hasEdits: photo.hasEdits,
        updatedAt: Date.now(),
      });
      if (historyLabel) {
        await get().recordHistoryStep(photoId, historyLabel);
      }
    },

    resetPhotoEdits: async (photoId) => {
      const defaults = createDefaultEditSettings();
      const now = Date.now();
      set((state) => {
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) return;
        photo.editSettings = defaults;
        photo.hasEdits = false;
        photo.updatedAt = now;
      });
      await db.photos.update(photoId, {
        editSettings: defaults,
        hasEdits: false,
        updatedAt: now,
      });
      await get().recordHistoryStep(photoId, 'Reset All Settings');
    },

    loadPhotoWorkflowData: async (photoId) => {
      const photo = get().photos.find((p) => p.id === photoId);
      if (!photo) return;

      const [snapshots, existingHistory] = await Promise.all([
        db.snapshots.where('photoId').equals(photoId).sortBy('createdAt'),
        db.history.where('photoId').equals(photoId).sortBy('timestamp'),
      ]);

      let history = existingHistory;
      if (history.length === 0) {
        const baseline: HistoryEntry = {
          id: generateId(),
          photoId,
          label: photo.hasEdits ? 'Current State' : 'Import',
          settings: JSON.parse(JSON.stringify(photo.editSettings)),
          timestamp: photo.importedAt || Date.now(),
        };
        await db.history.put(baseline);
        history = [baseline];
      }

      set((state) => {
        state.snapshotsByPhoto[photoId] = snapshots;
        state.historyByPhoto[photoId] = history;
        if (state.historyCursorByPhoto[photoId] === undefined) {
          state.historyCursorByPhoto[photoId] = history.length - 1;
        }
      });
    },

    recordHistoryStep: async (photoId, label) => {
      const photo = get().photos.find((p) => p.id === photoId);
      if (!photo) return;

      // Ensure baseline history is loaded before appending
      if (!get().historyByPhoto[photoId]) {
        await get().loadPhotoWorkflowData(photoId);
      }

      const currentHistory = get().historyByPhoto[photoId] ?? [];
      const cursor =
        get().historyCursorByPhoto[photoId] ?? currentHistory.length - 1;
      const plainSettings: EditSettings = JSON.parse(
        JSON.stringify(photo.editSettings)
      );

      // Avoid duplicate consecutive entries if settings did not actually change
      const activeEntry = currentHistory[cursor];
      if (
        activeEntry &&
        JSON.stringify(activeEntry.settings) === JSON.stringify(plainSettings)
      ) {
        return;
      }

      // If user previously stepped backward via Undo, truncate abandoned redo branch
      const removedIds = currentHistory.slice(cursor + 1).map((h) => h.id);
      const kept = currentHistory.slice(0, cursor + 1);

      const newEntry: HistoryEntry = {
        id: generateId(),
        photoId,
        label,
        settings: plainSettings,
        timestamp: Date.now(),
      };

      const nextHistory = [...kept, newEntry];
      // Cap history length at 80 steps per photo
      const prunedIds: string[] = [];
      while (nextHistory.length > 80) {
        const dropped = nextHistory.shift();
        if (dropped) prunedIds.push(dropped.id);
      }

      await db.transaction('rw', db.history, async () => {
        const toDelete = [...removedIds, ...prunedIds];
        if (toDelete.length > 0) {
          await db.history.bulkDelete(toDelete);
        }
        await db.history.put(newEntry);
      });

      set((state) => {
        state.historyByPhoto[photoId] = nextHistory;
        state.historyCursorByPhoto[photoId] = nextHistory.length - 1;
      });
    },

    jumpToHistoryIndex: async (photoId, index) => {
      const history = get().historyByPhoto[photoId];
      if (!history || index < 0 || index >= history.length) return;

      const target = history[index];
      const cloned: EditSettings = JSON.parse(JSON.stringify(target.settings));
      const edited = hasNonDefaultEdits(cloned);
      const now = Date.now();

      set((state) => {
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) return;
        photo.editSettings = cloned;
        photo.hasEdits = edited;
        photo.updatedAt = now;
        state.historyCursorByPhoto[photoId] = index;
      });

      await db.photos.update(photoId, {
        editSettings: cloned,
        hasEdits: edited,
        updatedAt: now,
      });
    },

    undoEdit: async (photoId) => {
      const cursor = get().historyCursorByPhoto[photoId];
      if (cursor === undefined || cursor <= 0) return;
      await get().jumpToHistoryIndex(photoId, cursor - 1);
    },

    redoEdit: async (photoId) => {
      const history = get().historyByPhoto[photoId];
      const cursor = get().historyCursorByPhoto[photoId];
      if (!history || cursor === undefined || cursor >= history.length - 1) {
        return;
      }
      await get().jumpToHistoryIndex(photoId, cursor + 1);
    },

    createSnapshot: async (photoId, name) => {
      const photo = get().photos.find((p) => p.id === photoId);
      const trimmed = name.trim();
      if (!photo || !trimmed) return;

      const snapshot: Snapshot = {
        id: generateId(),
        photoId,
        name: trimmed,
        settings: JSON.parse(JSON.stringify(photo.editSettings)),
        createdAt: Date.now(),
      };

      await db.snapshots.put(snapshot);
      set((state) => {
        const list = state.snapshotsByPhoto[photoId] ?? [];
        list.push(snapshot);
        state.snapshotsByPhoto[photoId] = list;
      });
    },

    applySnapshot: async (photoId, snapshotId) => {
      const list = get().snapshotsByPhoto[photoId] ?? [];
      const snap = list.find((s) => s.id === snapshotId);
      if (!snap) return;

      const cloned: EditSettings = JSON.parse(JSON.stringify(snap.settings));
      const edited = hasNonDefaultEdits(cloned);
      const now = Date.now();

      set((state) => {
        const photo = state.photos.find((p) => p.id === photoId);
        if (!photo) return;
        photo.editSettings = cloned;
        photo.hasEdits = edited;
        photo.updatedAt = now;
      });

      await db.photos.update(photoId, {
        editSettings: cloned,
        hasEdits: edited,
        updatedAt: now,
      });
      await get().recordHistoryStep(photoId, `Snapshot: ${snap.name}`);
    },

    deleteSnapshot: async (photoId, snapshotId) => {
      await db.snapshots.delete(snapshotId);
      set((state) => {
        const list = state.snapshotsByPhoto[photoId] ?? [];
        state.snapshotsByPhoto[photoId] = list.filter(
          (s) => s.id !== snapshotId
        );
      });
    },

    createCustomPreset: async (name, group, settings) => {
      const trimmedName = name.trim();
      const trimmedGroup = group.trim() || 'User Presets';
      if (!trimmedName) return;

      // Exclude framing (crop / transform / spots / masks) when saving a reusable preset
      const cloned: Partial<EditSettings> = JSON.parse(JSON.stringify(settings));
      delete cloned.crop;
      delete cloned.transform;
      delete cloned.spots;
      delete cloned.masks;

      const preset: Preset = {
        id: generateId(),
        name: trimmedName,
        group: trimmedGroup,
        isBuiltIn: false,
        settings: cloned,
        createdAt: Date.now(),
      };

      await db.presets.put(preset);
      set((state) => {
        state.presets.push(preset);
      });
      get().pushNotice('info', `Saved custom preset "${trimmedName}".`);
    },

    deleteCustomPreset: async (presetId) => {
      const target = get().presets.find((p) => p.id === presetId);
      if (!target || target.isBuiltIn) return;

      await db.presets.delete(presetId);
      set((state) => {
        state.presets = state.presets.filter((p) => p.id !== presetId);
      });
    },

    applyPresetToPhoto: async (photoId, preset, intensityPercent = 100) => {
      const photo = get().photos.find((p) => p.id === photoId);
      if (!photo) return;

      const nextSettings = applyPresetToSettings(
        photo.editSettings,
        preset.settings,
        intensityPercent
      );
      const edited = hasNonDefaultEdits(nextSettings);
      const now = Date.now();

      set((state) => {
        const p = state.photos.find((item) => item.id === photoId);
        if (!p) return;
        p.editSettings = nextSettings;
        p.hasEdits = edited;
        p.updatedAt = now;
      });

      await db.photos.update(photoId, {
        editSettings: nextSettings,
        hasEdits: edited,
        updatedAt: now,
      });
      const suffix = intensityPercent !== 100 ? ` (${Math.round(intensityPercent)}%)` : '';
      await get().recordHistoryStep(photoId, `Preset: ${preset.name}${suffix}`);
    },

    importSidecarToPhoto: async (photoId, imported, label = 'Import Sidecar') => {
      const photo = get().photos.find((p) => p.id === photoId);
      if (!photo) return;

      const merged = applyPresetToSettings(photo.editSettings, imported);
      const edited = hasNonDefaultEdits(merged);
      const now = Date.now();

      set((state) => {
        const p = state.photos.find((item) => item.id === photoId);
        if (!p) return;
        p.editSettings = merged;
        p.hasEdits = edited;
        p.updatedAt = now;
      });

      await db.photos.update(photoId, {
        editSettings: merged,
        hasEdits: edited,
        updatedAt: now,
      });
      await get().recordHistoryStep(photoId, label);
    },

    copySettingsToClipboard: (photoId, groups) => {
      const photo = get().photos.find((p) => p.id === photoId);
      if (!photo || groups.length === 0) return;

      set((state) => {
        state.settingsClipboard = {
          sourceFilename: photo.filename,
          settings: JSON.parse(JSON.stringify(photo.editSettings)),
          groups: [...groups],
        };
      });
      get().pushNotice(
        'info',
        `Copied ${groups.length} edit group(s) from ${photo.filename}.`
      );
    },

    copyMasksToClipboard: (sourceFilename, masks) => {
      if (masks.length === 0) return;
      const cloned = masks.map((m) => cloneMask(m, m.name));
      set((state) => {
        state.maskClipboard = {
          sourceFilename,
          masks: cloned,
        };
      });
      get().pushNotice(
        'info',
        `Copied ${cloned.length} mask${cloned.length === 1 ? '' : 's'} from ${sourceFilename}.`
      );
    },

    pasteSettingsToPhotos: async (photoIds, groupsOverride) => {
      const clipboard = get().settingsClipboard;
      if (!clipboard || photoIds.length === 0) {
        get().pushNotice('warning', 'Copy settings first (Ctrl+Shift+C) before pasting.');
        return;
      }

      const groups = groupsOverride ?? clipboard.groups;
      const now = Date.now();
      const updates: Array<{ id: string; settings: EditSettings; hasEdits: boolean }> = [];

      set((state) => {
        const idSet = new Set(photoIds);
        for (const photo of state.photos) {
          if (!idSet.has(photo.id)) continue;
          const merged = mergeSelectedEditGroups(
            photo.editSettings,
            clipboard.settings,
            groups
          );
          const edited = hasNonDefaultEdits(merged);
          photo.editSettings = merged;
          photo.hasEdits = edited;
          photo.updatedAt = now;
          updates.push({ id: photo.id, settings: merged, hasEdits: edited });
        }
      });

      await db.transaction('rw', db.photos, async () => {
        for (const u of updates) {
          await db.photos.update(u.id, {
            editSettings: u.settings,
            hasEdits: u.hasEdits,
            updatedAt: now,
          });
        }
      });

      for (const u of updates) {
        await get().recordHistoryStep(u.id, 'Paste Settings');
      }

      get().pushNotice(
        'info',
        `Pasted settings to ${updates.length} photo${updates.length === 1 ? '' : 's'}.`
      );
    },

    syncSettingsAcrossSelection: async (sourcePhotoId, groups) => {
      const source = get().photos.find((p) => p.id === sourcePhotoId);
      const targetIds = get().selectedIds.filter((id) => id !== sourcePhotoId);
      if (!source || targetIds.length === 0 || groups.length === 0) return;

      const sourcePlain: EditSettings = JSON.parse(
        JSON.stringify(source.editSettings)
      );
      const now = Date.now();
      const updates: Array<{ id: string; settings: EditSettings; hasEdits: boolean }> = [];

      set((state) => {
        const idSet = new Set(targetIds);
        for (const photo of state.photos) {
          if (!idSet.has(photo.id)) continue;
          const merged = mergeSelectedEditGroups(
            photo.editSettings,
            sourcePlain,
            groups
          );
          const edited = hasNonDefaultEdits(merged);
          photo.editSettings = merged;
          photo.hasEdits = edited;
          photo.updatedAt = now;
          updates.push({ id: photo.id, settings: merged, hasEdits: edited });
        }
      });

      await db.transaction('rw', db.photos, async () => {
        for (const u of updates) {
          await db.photos.update(u.id, {
            editSettings: u.settings,
            hasEdits: u.hasEdits,
            updatedAt: now,
          });
        }
      });

      for (const u of updates) {
        await get().recordHistoryStep(u.id, `Sync from ${source.filename}`);
      }

      get().pushNotice(
        'info',
        `Synced ${groups.length} group(s) to ${updates.length} selected photo${updates.length === 1 ? '' : 's'}.`
      );
    },

    pushNotice: (level, message) =>
      set((state) => {
        state.notices.push({ id: generateId(), level, message });
        if (state.notices.length > 4) {
          state.notices.shift();
        }
      }),

    dismissNotice: (id) =>
      set((state) => {
        state.notices = state.notices.filter((n) => n.id !== id);
      }),
  }))
);
