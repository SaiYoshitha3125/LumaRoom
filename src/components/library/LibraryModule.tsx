import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Flag,
  FolderOpen,
  Info,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { filterAndSortPhotos } from '@/lib/exif';
import { extractFilesFromDataTransfer } from '@/lib/fileDrop';
import { DEFAULT_COPY_GROUPS } from '@/lib/presets';
import { evaluateSmartCollection } from '@/lib/smartCollections';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { ColorLabel, StarRating } from '@/types/models';
import { LeftCatalogPanel } from './LeftCatalogPanel';
import { FilterBar } from './FilterBar';
import { VirtualPhotoGrid } from './VirtualPhotoGrid';
import { LoupeView } from './LoupeView';
import { MetadataPanel } from './MetadataPanel';

const COLOR_SHORTCUTS: Record<string, ColorLabel> = {
  '6': 'red',
  '7': 'yellow',
  '8': 'green',
  '9': 'blue',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export const LibraryModule: React.FC = () => {
  const [isDragging, setIsDragging] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState<'catalog' | 'info' | null>(
    null
  );
  const dragDepthRef = useRef(0);

  const photos = useCatalogStore((s) => s.photos);
  const smartCollections = useCatalogStore((s) => s.smartCollections);
  const filter = useCatalogStore((s) => s.filter);
  const sortField = useCatalogStore((s) => s.sortField);
  const sortDirection = useCatalogStore((s) => s.sortDirection);
  const viewMode = useCatalogStore((s) => s.viewMode);
  const activePhotoId = useCatalogStore((s) => s.activePhotoId);
  const importProgress = useCatalogStore((s) => s.importProgress);
  const notices = useCatalogStore((s) => s.notices);

  const importFiles = useCatalogStore((s) => s.importFiles);
  const selectPhoto = useCatalogStore((s) => s.selectPhoto);
  const selectAllVisible = useCatalogStore((s) => s.selectAllVisible);
  const setActiveModule = useCatalogStore((s) => s.setActiveModule);
  const setViewMode = useCatalogStore((s) => s.setViewMode);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const copySettingsToClipboard = useCatalogStore((s) => s.copySettingsToClipboard);
  const pasteSettingsToPhotos = useCatalogStore((s) => s.pasteSettingsToPhotos);
  const setRatingForSelection = useCatalogStore((s) => s.setRatingForSelection);
  const setFlagForSelection = useCatalogStore((s) => s.setFlagForSelection);
  const setColorLabelForSelection = useCatalogStore(
    (s) => s.setColorLabelForSelection
  );
  const createVirtualCopy = useCatalogStore((s) => s.createVirtualCopy);
  const deleteSelectedPhotos = useCatalogStore((s) => s.deleteSelectedPhotos);
  const dismissNotice = useCatalogStore((s) => s.dismissNotice);

  const visiblePhotos = useMemo(() => {
    const activeSmart = filter.smartCollectionId
      ? smartCollections.find((sc) => sc.id === filter.smartCollectionId)
      : null;
    const base = activeSmart
      ? evaluateSmartCollection(photos, activeSmart)
      : photos;
    return filterAndSortPhotos(base, filter, sortField, sortDirection);
  }, [photos, smartCollections, filter, sortField, sortDirection]);

  // Keyboard-driven Lightroom culling & navigation workflow
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      const key = e.key;

      // Ctrl/Cmd + A: Select all visible photos
      if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAllVisible(visiblePhotos.map((p) => p.id));
        return;
      }

      // Ctrl/Cmd + ' : create a Virtual Copy of the active photo (Lightroom-style)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === "'" && activePhotoId) {
        e.preventDefault();
        void useCatalogStore.getState().createVirtualCopy(activePhotoId);
        return;
      }

      // Ctrl/Cmd + Shift + C / V: Copy & Paste settings across selected photos in Library
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        if (key.toLowerCase() === 'c' && activePhotoId) {
          e.preventDefault();
          copySettingsToClipboard(activePhotoId, DEFAULT_COPY_GROUPS);
          return;
        }
        if (key.toLowerCase() === 'v' && selectedIds.length > 0) {
          e.preventDefault();
          void pasteSettingsToPhotos(selectedIds);
          return;
        }
      }

      // Skip other modifier combos so browser shortcuts keep working
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // Star ratings: 0..5
      if (key >= '0' && key <= '5') {
        e.preventDefault();
        void setRatingForSelection(Number(key) as StarRating);
        return;
      }

      // Colour labels: 6..9
      if (COLOR_SHORTCUTS[key]) {
        e.preventDefault();
        void setColorLabelForSelection(COLOR_SHORTCUTS[key]);
        return;
      }

      const lower = key.toLowerCase();
      if (lower === 'p') {
        e.preventDefault();
        void setFlagForSelection('pick');
      } else if (lower === 'x') {
        e.preventDefault();
        void setFlagForSelection('reject');
      } else if (lower === 'u') {
        e.preventDefault();
        void setFlagForSelection('none');
      } else if (lower === 'g' || key === 'Escape') {
        e.preventDefault();
        setViewMode('grid');
      } else if (lower === 'd') {
        if (visiblePhotos.length > 0) {
          e.preventDefault();
          setActiveModule('develop');
        }
      } else if (lower === 'e' || key === 'Enter') {
        if (visiblePhotos.length > 0) {
          e.preventDefault();
          setViewMode('loupe');
        }
      } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
        if (visiblePhotos.length === 0) return;
        e.preventDefault();
        const idx = visiblePhotos.findIndex((p) => p.id === activePhotoId);
        const delta = key === 'ArrowRight' ? 1 : -1;
        const nextIdx =
          idx === -1
            ? 0
            : Math.max(0, Math.min(visiblePhotos.length - 1, idx + delta));
        selectPhoto(visiblePhotos[nextIdx].id, 'single');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    visiblePhotos,
    activePhotoId,
    selectedIds,
    selectPhoto,
    selectAllVisible,
    setActiveModule,
    setViewMode,
    copySettingsToClipboard,
    pasteSettingsToPhotos,
    setRatingForSelection,
    setFlagForSelection,
    setColorLabelForSelection,
  ]);

  // Drag-and-drop handlers (supports files and entire folders)
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);

    const files = await extractFilesFromDataTransfer(e.dataTransfer);
    if (files.length > 0) {
      void importFiles(files);
    }
  };

  const progressPercent =
    importProgress.total > 0
      ? Math.round((importProgress.completed / importProgress.total) * 100)
      : 0;

  return (
    <div
      className="flex-1 flex min-h-0 relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Desktop Left Catalog Sidebar */}
      <div className="hidden md:flex shrink-0">
        <LeftCatalogPanel />
      </div>

      <main className="flex-1 flex flex-col min-w-0 relative">
        {/* Mobile Quick Drawer Triggers */}
        <div className="md:hidden flex items-center justify-between gap-2 px-2.5 py-1.5 bg-lr-panel border-b border-lr-border shrink-0">
          <button
            type="button"
            onClick={() => setMobileDrawer('catalog')}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-lr-surface border border-lr-border text-xs text-lr-text"
          >
            <FolderOpen className="w-3.5 h-3.5 text-lr-accent" />
            <span>Catalog &amp; Collections</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileDrawer('info')}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-lr-surface border border-lr-border text-xs text-lr-text"
          >
            <Info className="w-3.5 h-3.5 text-lr-accent" />
            <span>EXIF &amp; Info</span>
          </button>
        </div>

        <FilterBar visibleCount={visiblePhotos.length} />

        {/* Import Progress Banner */}
        {importProgress.active && (
          <div className="bg-lr-surface border-b border-lr-border px-4 py-2 flex items-center gap-3 text-xs shrink-0">
            <span className="text-lr-text font-medium whitespace-nowrap">
              Importing {importProgress.completed}/{importProgress.total}
            </span>
            <div className="flex-1 h-1.5 bg-lr-canvas rounded-full overflow-hidden">
              <div
                className="h-full bg-lr-accent transition-all duration-150"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <span className="text-lr-muted truncate max-w-[200px]">
              {importProgress.currentFilename}
            </span>
          </div>
        )}

        {/* Toast / Error Notices */}
        {notices.length > 0 && (
          <div className="bg-lr-canvas border-b border-lr-border px-3 py-1.5 space-y-1 shrink-0">
            {notices.map((n) => (
              <div
                key={n.id}
                role="status"
                className={`flex items-center justify-between px-2.5 py-1 rounded text-xs border ${
                  n.level === 'error'
                    ? 'bg-rose-950/50 border-rose-700/60 text-rose-200'
                    : n.level === 'warning'
                      ? 'bg-amber-950/40 border-amber-700/60 text-amber-200'
                      : 'bg-lr-surface border-lr-border text-lr-text'
                }`}
              >
                <span>{n.message}</span>
                <button
                  type="button"
                  onClick={() => dismissNotice(n.id)}
                  aria-label="Dismiss message"
                  className="p-0.5 hover:opacity-75"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {viewMode === 'grid' ? (
          <VirtualPhotoGrid photos={visiblePhotos} />
        ) : (
          <LoupeView photos={visiblePhotos} />
        )}

        {/* Mobile Floating Selection Action Bar */}
        {selectedIds.length > 0 && (
          <div className="md:hidden shrink-0 bg-lr-panel/95 border-t border-lr-border px-2 py-1.5 flex items-center justify-around gap-1">
            <button
              type="button"
              onClick={() => setActiveModule('develop')}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-lr-accent text-white text-xs font-medium"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={() => void setFlagForSelection('pick')}
              className="p-1.5 rounded bg-lr-surface text-lr-text"
              aria-label="Pick selected"
            >
              <Flag className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void setRatingForSelection(5)}
              className="p-1.5 rounded bg-lr-surface text-amber-400"
              aria-label="Rate 5 stars"
            >
              <Star className="w-3.5 h-3.5 fill-amber-400" />
            </button>
            {activePhotoId && (
              <button
                type="button"
                onClick={() => void createVirtualCopy(activePhotoId)}
                className="p-1.5 rounded bg-lr-surface text-lr-text"
                aria-label="Create Virtual Copy"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveModule('export')}
              className="p-1.5 rounded bg-lr-surface text-lr-text"
              aria-label="Export selected"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void deleteSelectedPhotos()}
              className="p-1.5 rounded bg-lr-surface text-rose-400"
              aria-label="Delete selected"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </main>

      {/* Desktop Right Metadata Sidebar */}
      <div className="hidden md:flex shrink-0">
        <MetadataPanel />
      </div>

      {/* Mobile Slide-Over Catalog / EXIF Drawer */}
      {mobileDrawer && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/70 flex"
          onClick={() => setMobileDrawer(null)}
        >
          <div
            className={`bg-lr-panel h-full max-w-[85vw] flex flex-col shadow-2xl ${
              mobileDrawer === 'info' ? 'ml-auto' : ''
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-2 border-b border-lr-border flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-white">
                {mobileDrawer === 'catalog'
                  ? 'Catalog & Collections'
                  : 'Photo EXIF & Info'}
              </span>
              <button
                type="button"
                onClick={() => setMobileDrawer(null)}
                aria-label="Close drawer"
                className="p-1 rounded text-lr-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto flex">
              {mobileDrawer === 'catalog' ? (
                <LeftCatalogPanel />
              ) : (
                <MetadataPanel />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-viewport Drop Overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-lr-canvas/85 backdrop-blur-sm border-2 border-dashed border-lr-accent flex flex-col items-center justify-center pointer-events-none">
          <Upload className="w-10 h-10 text-lr-accent mb-3" />
          <p className="text-sm font-medium text-white">
            Drop photos or folders to import into LumaRoom
          </p>
          <p className="text-xs text-lr-muted mt-1">
            Stored privately in IndexedDB on this device
          </p>
        </div>
      )}
    </div>
  );
};
