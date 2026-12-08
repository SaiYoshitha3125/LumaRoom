import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Flag,
  XCircle,
  Star,
} from 'lucide-react';
import { db } from '@/db/database';
import { decodeRawToDisplayBlob } from '@/lib/rawDecoder';
import { thumbnailUrlCache } from '@/lib/thumbnailService';
import { COLOR_LABEL_META } from '@/lib/format';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { Photo, StarRating } from '@/types/models';

interface LoupeViewProps {
  photos: Photo[];
}

export const LoupeView: React.FC<LoupeViewProps> = ({ photos }) => {
  const activePhotoId = useCatalogStore((s) => s.activePhotoId);
  const selectPhoto = useCatalogStore((s) => s.selectPhoto);
  const setViewMode = useCatalogStore((s) => s.setViewMode);
  const setRatingForSelection = useCatalogStore((s) => s.setRatingForSelection);
  const setFlagForSelection = useCatalogStore((s) => s.setFlagForSelection);

  const currentIndex = photos.findIndex((p) => p.id === activePhotoId);
  const activePhoto = currentIndex >= 0 ? photos[currentIndex] : photos[0] ?? null;

  const [fullUrl, setFullUrl] = useState<string | null>(null);
  const [fallbackThumb, setFallbackThumb] = useState<string | null>(null);

  useEffect(() => {
    if (!activePhoto) {
      setFullUrl(null);
      setFallbackThumb(null);
      return;
    }

    const blobKey = activePhoto.parentPhotoId ?? activePhoto.id;
    // Show cached thumbnail immediately while the full-resolution blob loads from IndexedDB
    setFallbackThumb(thumbnailUrlCache.get(blobKey) ?? null);
    setFullUrl(null);

    let revoked = false;
    let createdUrl: string | null = null;

    void db.photoBlobs.get(blobKey).then(async (record) => {
      if (revoked || !record) return;
      try {
        const displayBlob = await decodeRawToDisplayBlob(
          record.blob,
          activePhoto.filename
        );
        if (revoked) return;
        createdUrl = URL.createObjectURL(displayBlob);
        setFullUrl(createdUrl);
      } catch {
        // Keep thumbnail fallback if RAW display decode fails
      }
    });

    return () => {
      revoked = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [activePhoto]);

  if (!activePhoto) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-lr-muted">
        No photo selected.
      </div>
    );
  }

  const goPrev = () => {
    if (currentIndex > 0) {
      selectPhoto(photos[currentIndex - 1].id, 'single');
    }
  };

  const goNext = () => {
    if (currentIndex >= 0 && currentIndex < photos.length - 1) {
      selectPhoto(photos[currentIndex + 1].id, 'single');
    }
  };

  const displayUrl = fullUrl ?? fallbackThumb;

  return (
    <div className="flex-1 flex flex-col bg-lr-canvas overflow-hidden relative select-none">
      {/* Main Image Stage */}
      <div className="flex-1 relative flex items-center justify-center p-6 overflow-hidden">
        {displayUrl ? (
          <img
            src={displayUrl}
            alt={activePhoto.title || activePhoto.filename}
            className={`max-w-full max-h-full object-contain transition-opacity duration-150 ${
              fullUrl ? 'opacity-100' : 'opacity-80'
            }`}
          />
        ) : (
          <div className="text-xs text-lr-muted">Loading full-resolution image...</div>
        )}

        {/* Prev / Next Navigation Buttons */}
        {currentIndex > 0 && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous photo"
            className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {currentIndex < photos.length - 1 && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next photo"
            className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Loupe HUD */}
      <div className="h-10 bg-lr-panel border-t border-lr-border px-4 flex items-center justify-between text-xs shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Grid (G)</span>
          </button>
          <span className="text-lr-text font-medium truncate">
            {activePhoto.filename}
          </span>
          <span className="text-lr-muted font-mono">
            {currentIndex + 1} / {photos.length}
          </span>
          {activePhoto.colorLabel !== 'none' && (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{
                backgroundColor: COLOR_LABEL_META[activePhoto.colorLabel].hex,
              }}
              title={COLOR_LABEL_META[activePhoto.colorLabel].label}
            />
          )}
        </div>

        {/* Quick Culling Controls */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-0.5">
            {([1, 2, 3, 4, 5] as StarRating[]).map((star) => (
              <button
                key={star}
                type="button"
                onClick={() =>
                  void setRatingForSelection(
                    activePhoto.rating === star ? 0 : star
                  )
                }
                aria-label={`Rate ${star} stars`}
                className="p-0.5"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    activePhoto.rating >= star
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-lr-muted'
                  }`}
                />
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              void setFlagForSelection(
                activePhoto.flag === 'pick' ? 'none' : 'pick'
              )
            }
            className={`p-1 rounded ${
              activePhoto.flag === 'pick'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'text-lr-muted hover:text-lr-text'
            }`}
            title="Pick (P)"
            aria-label="Flag as pick"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              void setFlagForSelection(
                activePhoto.flag === 'reject' ? 'none' : 'reject'
              )
            }
            className={`p-1 rounded ${
              activePhoto.flag === 'reject'
                ? 'bg-rose-500/20 text-rose-400'
                : 'text-lr-muted hover:text-lr-text'
            }`}
            title="Reject (X)"
            aria-label="Flag as reject"
          >
            <XCircle className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
