import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Flag, XCircle, Star, ImagePlus } from 'lucide-react';
import { db } from '@/db/database';
import { thumbnailUrlCache } from '@/lib/thumbnailService';
import { COLOR_LABEL_META } from '@/lib/format';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { Photo } from '@/types/models';

interface VirtualPhotoGridProps {
  photos: Photo[];
}

const GRID_GAP = 12;
const GRID_PADDING = 16;
const FOOTER_HEIGHT = 36;
const OVERSCAN_ROWS = 2;

interface PhotoTileProps {
  photo: Photo;
  tileSize: number;
  isSelected: boolean;
  isActive: boolean;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick: () => void;
}

const PhotoTile: React.FC<PhotoTileProps> = React.memo(
  ({ photo, tileSize, isSelected, isActive, onClick, onDoubleClick }) => {
    const thumbKey = photo.parentPhotoId ?? photo.id;
    const [thumbUrl, setThumbUrl] = useState<string | null>(
      () => thumbnailUrlCache.get(thumbKey) ?? null
    );

    useEffect(() => {
      const cached = thumbnailUrlCache.get(thumbKey);
      if (cached) {
        setThumbUrl(cached);
        return;
      }

      let cancelled = false;
      void db.thumbnails.get(thumbKey).then((record) => {
        if (cancelled || !record) return;
        const url = thumbnailUrlCache.set(thumbKey, record.blob);
        setThumbUrl(url);
      });

      return () => {
        cancelled = true;
      };
    }, [thumbKey]);

    const colorHex =
      photo.colorLabel !== 'none'
        ? COLOR_LABEL_META[photo.colorLabel].hex
        : undefined;

    return (
      <div
        role="option"
        aria-selected={isSelected}
        tabIndex={isActive ? 0 : -1}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        style={{
          width: tileSize,
          height: tileSize + FOOTER_HEIGHT,
        }}
        className={`group relative rounded overflow-hidden flex flex-col cursor-pointer transition-colors border ${
          isActive
            ? 'border-lr-accent ring-1 ring-lr-accent bg-lr-elevated'
            : isSelected
              ? 'border-lr-text/60 bg-lr-surface'
              : 'border-lr-border/70 bg-lr-surface/70 hover:border-lr-muted'
        } ${photo.flag === 'reject' ? 'opacity-45' : ''}`}
      >
        {/* Colour label top bar */}
        {colorHex && (
          <div
            className="h-1 w-full shrink-0"
            style={{ backgroundColor: colorHex }}
            aria-label={`${COLOR_LABEL_META[photo.colorLabel].label} label`}
          />
        )}

        {/* Image frame */}
        <div className="relative flex-1 bg-lr-canvas flex items-center justify-center overflow-hidden p-1.5">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={photo.title || photo.filename}
              draggable={false}
              className="max-w-full max-h-full object-contain select-none"
            />
          ) : (
            <div className="w-full h-full bg-lr-surface/40 animate-pulse rounded" />
          )}

          {/* Flag badge (top-left) */}
          {photo.flag === 'pick' && (
            <span
              className="absolute top-1.5 left-1.5 bg-black/75 rounded p-0.5 text-emerald-400"
              title="Picked"
            >
              <Flag className="w-3 h-3 fill-emerald-400" />
            </span>
          )}
          {photo.flag === 'reject' && (
            <span
              className="absolute top-1.5 left-1.5 bg-black/75 rounded p-0.5 text-rose-400"
              title="Rejected"
            >
              <XCircle className="w-3 h-3" />
            </span>
          )}

          {/* File extension, Virtual Copy & edited badges (top-right) */}
          <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
            {photo.parentPhotoId && (
              <span
                className="px-1 py-0.5 rounded bg-amber-600/90 text-[9px] font-mono text-white"
                title={`Virtual Copy (${photo.copyName ?? 'Copy'})`}
              >
                {photo.copyName ?? 'VC'}
              </span>
            )}
            {photo.hasEdits && (
              <span
                className="px-1 py-0.5 rounded bg-lr-accent/90 text-[9px] font-mono text-white"
                title="Has non-destructive edits"
              >
                ±
              </span>
            )}
            <span className="px-1 py-0.5 rounded bg-black/70 text-[9px] font-mono uppercase text-lr-text/80">
              {photo.fileExtension || 'img'}
            </span>
          </div>
        </div>

        {/* Tile Footer: filename + stars */}
        <div className="h-9 px-2 py-1 flex flex-col justify-center bg-lr-panel/90 border-t border-lr-border/60 shrink-0">
          <div className="text-[11px] text-lr-text truncate" title={photo.filename}>
            {photo.filename}
          </div>
          <div className="flex items-center justify-between mt-0.5">
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <Star
                  key={star}
                  className={`w-2.5 h-2.5 ${
                    photo.rating >= star
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-lr-border'
                  }`}
                />
              ))}
            </div>
            <span className="text-[10px] text-lr-muted font-mono">
              {photo.width}×{photo.height}
            </span>
          </div>
        </div>
      </div>
    );
  }
);

PhotoTile.displayName = 'PhotoTile';

export const VirtualPhotoGrid: React.FC<VirtualPhotoGridProps> = ({ photos }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 960, height: 640 });
  const [scrollTop, setScrollTop] = useState(0);

  const thumbnailSize = useCatalogStore((s) => s.thumbnailSize);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const activePhotoId = useCatalogStore((s) => s.activePhotoId);
  const totalCatalogCount = useCatalogStore((s) => s.photos.length);
  const selectPhoto = useCatalogStore((s) => s.selectPhoto);
  const setViewMode = useCatalogStore((s) => s.setViewMode);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visiblePhotoIds = useMemo(() => photos.map((p) => p.id), [photos]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      setViewport({ width: el.clientWidth, height: el.clientHeight });
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Compute grid geometry in O(1)
  const usableWidth = Math.max(1, viewport.width - GRID_PADDING * 2);
  const columns = Math.max(
    1,
    Math.floor((usableWidth + GRID_GAP) / (thumbnailSize + GRID_GAP))
  );
  // Stretch tiles slightly so rows align neatly with the right edge
  const actualTileSize = Math.floor(
    (usableWidth - GRID_GAP * (columns - 1)) / columns
  );
  const rowHeight = actualTileSize + FOOTER_HEIGHT + GRID_GAP;
  const totalRows = Math.ceil(photos.length / columns);
  const totalHeight =
    totalRows > 0
      ? GRID_PADDING * 2 + totalRows * rowHeight - GRID_GAP
      : viewport.height;

  const startRow = Math.max(
    0,
    Math.floor((scrollTop - GRID_PADDING) / rowHeight) - OVERSCAN_ROWS
  );
  const endRow = Math.min(
    totalRows - 1,
    Math.ceil((scrollTop + viewport.height - GRID_PADDING) / rowHeight) +
      OVERSCAN_ROWS
  );

  if (photos.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center select-none">
        <div className="w-16 h-16 rounded-full bg-lr-surface border border-lr-border flex items-center justify-center mb-4">
          <ImagePlus className="w-7 h-7 text-lr-muted" />
        </div>
        <h3 className="text-sm font-medium text-lr-text mb-1">
          {totalCatalogCount === 0
            ? 'Your LumaRoom catalog is empty'
            : 'No photos match the active filters'}
        </h3>
        <p className="text-xs text-lr-muted max-w-sm leading-relaxed">
          {totalCatalogCount === 0
            ? 'Drag and drop JPEG, PNG, WebP, or AVIF photos (or entire folders) anywhere onto this window, or click Import Photos above. All files stay 100% local in your browser.'
            : 'Try clearing the search box, star rating, flag, or collection filter.'}
        </p>
      </div>
    );
  }

  const renderedRows: React.ReactNode[] = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const rowStartIndex = row * columns;
    const rowPhotos = photos.slice(rowStartIndex, rowStartIndex + columns);
    const top = GRID_PADDING + row * rowHeight;

    renderedRows.push(
      <div
        key={row}
        style={{
          position: 'absolute',
          top,
          left: GRID_PADDING,
          right: GRID_PADDING,
          display: 'grid',
          gridTemplateColumns: `repeat(${columns}, ${actualTileSize}px)`,
          gap: `${GRID_GAP}px`,
        }}
      >
        {rowPhotos.map((photo) => (
          <PhotoTile
            key={photo.id}
            photo={photo}
            tileSize={actualTileSize}
            isSelected={selectedSet.has(photo.id)}
            isActive={activePhotoId === photo.id}
            onClick={(e) => {
              if (e.shiftKey) {
                selectPhoto(photo.id, 'range', visiblePhotoIds);
              } else if (e.ctrlKey || e.metaKey) {
                selectPhoto(photo.id, 'toggle', visiblePhotoIds);
              } else {
                selectPhoto(photo.id, 'single', visiblePhotoIds);
              }
            }}
            onDoubleClick={() => {
              selectPhoto(photo.id, 'single', visiblePhotoIds);
              setViewMode('loupe');
            }}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      role="listbox"
      aria-label="Photo grid"
      aria-multiselectable="true"
      className="flex-1 overflow-y-auto overflow-x-hidden relative bg-lr-canvas focus:outline-none"
    >
      <div style={{ height: totalHeight, position: 'relative', width: '100%' }}>
        {renderedRows}
      </div>
    </div>
  );
};
