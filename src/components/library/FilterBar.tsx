import React, { useMemo } from 'react';
import * as Slider from '@radix-ui/react-slider';
import {
  Search,
  LayoutGrid,
  Maximize2,
  ArrowUpDown,
  RotateCcw,
  Star,
} from 'lucide-react';
import { useCatalogStore } from '@/store/useCatalogStore';
import { COLOR_LABEL_META } from '@/lib/format';
import type {
  ColorLabel,
  FlagStatus,
  SortField,
  StarRating,
} from '@/types/models';

interface FilterBarProps {
  visibleCount: number;
}

const COLOR_OPTIONS: ColorLabel[] = ['red', 'yellow', 'green', 'blue', 'purple'];

export const FilterBar: React.FC<FilterBarProps> = ({ visibleCount }) => {
  const photos = useCatalogStore((s) => s.photos);
  const filter = useCatalogStore((s) => s.filter);
  const sortField = useCatalogStore((s) => s.sortField);
  const sortDirection = useCatalogStore((s) => s.sortDirection);
  const viewMode = useCatalogStore((s) => s.viewMode);
  const thumbnailSize = useCatalogStore((s) => s.thumbnailSize);

  const setFilter = useCatalogStore((s) => s.setFilter);
  const resetFilter = useCatalogStore((s) => s.resetFilter);
  const setSort = useCatalogStore((s) => s.setSort);
  const setViewMode = useCatalogStore((s) => s.setViewMode);
  const setThumbnailSize = useCatalogStore((s) => s.setThumbnailSize);

  const cameras = useMemo(() => {
    const set = new Set<string>();
    for (const p of photos) {
      if (p.exif.cameraModel) set.add(p.exif.cameraModel);
    }
    return Array.from(set).sort();
  }, [photos]);

  const hasActiveFilter =
    filter.search !== '' ||
    filter.minRating > 0 ||
    filter.flag !== 'all' ||
    filter.colorLabel !== 'all' ||
    filter.camera !== '' ||
    filter.fileExtension !== '' ||
    filter.collectionId !== null ||
    filter.smartCollectionId !== null;

  return (
    <div className="min-h-10 bg-lr-panel border-b border-lr-border px-3 py-1.5 flex flex-wrap items-center gap-2.5 text-xs shrink-0">
      {/* Search Input */}
      <div className="relative flex items-center w-48">
        <Search
          className="w-3.5 h-3.5 text-lr-muted absolute left-2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="search"
          value={filter.search}
          onChange={(e) => setFilter({ search: e.target.value })}
          placeholder="Search filename, tag, EXIF..."
          aria-label="Search photos"
          className="w-full bg-lr-canvas border border-lr-border rounded pl-7 pr-2 py-1 text-xs text-lr-text placeholder:text-lr-muted focus:outline-none focus:border-lr-accent"
        />
      </div>

      {/* Min Rating */}
      <div
        className="flex items-center gap-0.5 bg-lr-canvas border border-lr-border rounded px-1.5 py-0.5"
        role="group"
        aria-label="Filter by minimum star rating"
      >
        <span className="text-[11px] text-lr-muted mr-1">≥</span>
        {([1, 2, 3, 4, 5] as StarRating[]).map((star) => {
          const active = filter.minRating >= star;
          return (
            <button
              key={star}
              type="button"
              onClick={() =>
                setFilter({
                  minRating: filter.minRating === star ? 0 : star,
                })
              }
              className="p-0.5 hover:scale-110 transition-transform"
              aria-label={`Minimum ${star} stars`}
              title={`Minimum ${star} stars`}
            >
              <Star
                className={`w-3 h-3 ${
                  active
                    ? 'fill-amber-400 text-amber-400'
                    : 'text-lr-muted/60'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Flag Filter */}
      <select
        value={filter.flag}
        onChange={(e) =>
          setFilter({ flag: e.target.value as 'all' | FlagStatus })
        }
        aria-label="Filter by flag"
        className="bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
      >
        <option value="all">All Flags</option>
        <option value="pick">Picked Only</option>
        <option value="none">Unflagged</option>
        <option value="reject">Rejected Only</option>
      </select>

      {/* Colour Label Swatches */}
      <div
        className="flex items-center gap-1 bg-lr-canvas border border-lr-border rounded px-2 py-1"
        role="group"
        aria-label="Filter by colour label"
      >
        {COLOR_OPTIONS.map((color) => {
          const active = filter.colorLabel === color;
          return (
            <button
              key={color}
              type="button"
              onClick={() =>
                setFilter({
                  colorLabel: active ? 'all' : color,
                })
              }
              className={`w-3 h-3 rounded-full transition-transform ${
                active ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              style={{ backgroundColor: COLOR_LABEL_META[color].hex }}
              aria-label={`Filter by ${COLOR_LABEL_META[color].label} label`}
              title={`${COLOR_LABEL_META[color].label} label`}
            />
          );
        })}
      </div>

      {/* Camera Filter (appears dynamically when catalog has camera EXIF) */}
      {cameras.length > 0 && (
        <select
          value={filter.camera}
          onChange={(e) => setFilter({ camera: e.target.value })}
          aria-label="Filter by camera model"
          className="bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text max-w-[140px] focus:outline-none focus:border-lr-accent"
        >
          <option value="">All Cameras</option>
          {cameras.map((cam) => (
            <option key={cam} value={cam}>
              {cam}
            </option>
          ))}
        </select>
      )}

      {hasActiveFilter && (
        <button
          type="button"
          onClick={resetFilter}
          className="flex items-center gap-1 px-2 py-1 rounded text-lr-muted hover:text-lr-text hover:bg-lr-surface"
          title="Reset all filters"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      )}

      {/* Spacer */}
      <div className="flex-1" />

      {/* Visible count */}
      <span className="text-[11px] text-lr-muted font-mono">
        {visibleCount} shown
      </span>

      {/* Sort Selector */}
      <div className="flex items-center gap-1">
        <select
          value={sortField}
          onChange={(e) => setSort(e.target.value as SortField)}
          aria-label="Sort photos by"
          className="bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
        >
          <option value="captureDate">Capture Date</option>
          <option value="importedAt">Import Date</option>
          <option value="filename">Filename</option>
          <option value="rating">Rating</option>
          <option value="hasEdits">Edit Status</option>
        </select>
        <button
          type="button"
          onClick={() =>
            setSort(sortField, sortDirection === 'asc' ? 'desc' : 'asc')
          }
          className="p-1.5 rounded bg-lr-canvas border border-lr-border hover:bg-lr-surface text-lr-text"
          title={`Sort order: ${sortDirection === 'asc' ? 'Ascending' : 'Descending'}`}
          aria-label="Toggle sort direction"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Thumbnail Size Slider (Radix UI) */}
      {viewMode === 'grid' && (
        <div className="flex items-center gap-2 pl-2 border-l border-lr-border">
          <span className="text-[11px] text-lr-muted">Size</span>
          <Slider.Root
            className="relative flex items-center select-none touch-none w-24 h-4"
            value={[thumbnailSize]}
            min={120}
            max={340}
            step={10}
            onValueChange={([val]) => setThumbnailSize(val)}
            aria-label="Thumbnail size"
          >
            <Slider.Track className="bg-lr-canvas relative grow rounded-full h-1 border border-lr-border">
              <Slider.Range className="absolute bg-lr-accent rounded-full h-full" />
            </Slider.Track>
            <Slider.Thumb className="block w-3 h-3 bg-lr-text rounded-full shadow focus:outline-none focus:ring-2 focus:ring-lr-accent cursor-pointer" />
          </Slider.Root>
        </div>
      )}

      {/* Grid / Loupe Mode Toggle */}
      <div
        className="flex items-center bg-lr-canvas border border-lr-border rounded p-0.5"
        role="group"
        aria-label="View mode"
      >
        <button
          type="button"
          onClick={() => setViewMode('grid')}
          className={`p-1 rounded ${
            viewMode === 'grid'
              ? 'bg-lr-elevated text-white'
              : 'text-lr-muted hover:text-lr-text'
          }`}
          title="Grid View (G)"
          aria-label="Grid View"
          aria-pressed={viewMode === 'grid'}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setViewMode('loupe')}
          className={`p-1 rounded ${
            viewMode === 'loupe'
              ? 'bg-lr-elevated text-white'
              : 'text-lr-muted hover:text-lr-text'
          }`}
          title="Loupe View (E)"
          aria-label="Loupe View"
          aria-pressed={viewMode === 'loupe'}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
