import React, { useEffect, useState } from 'react';
import { Copy, Trash2, Star, Flag, XCircle } from 'lucide-react';
import {
  COLOR_LABEL_META,
  formatAperture,
  formatCaptureDate,
  formatFileSize,
  formatFocalLength,
  formatGps,
  formatShutterSpeed,
} from '@/lib/format';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { ColorLabel, StarRating } from '@/types/models';

const LABEL_CHOICES: ColorLabel[] = ['red', 'yellow', 'green', 'blue', 'purple'];

export const MetadataPanel: React.FC = () => {
  const photos = useCatalogStore((s) => s.photos);
  const activePhotoId = useCatalogStore((s) => s.activePhotoId);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const updatePhotoMetadata = useCatalogStore((s) => s.updatePhotoMetadata);
  const setRatingForSelection = useCatalogStore((s) => s.setRatingForSelection);
  const setFlagForSelection = useCatalogStore((s) => s.setFlagForSelection);
  const setColorLabelForSelection = useCatalogStore(
    (s) => s.setColorLabelForSelection
  );
  const deleteSelectedPhotos = useCatalogStore((s) => s.deleteSelectedPhotos);
  const createVirtualCopy = useCatalogStore((s) => s.createVirtualCopy);

  const activePhoto = photos.find((p) => p.id === activePhotoId) ?? null;

  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [keywordsText, setKeywordsText] = useState('');

  useEffect(() => {
    if (!activePhoto) {
      setTitle('');
      setCaption('');
      setKeywordsText('');
      return;
    }
    setTitle(activePhoto.title);
    setCaption(activePhoto.caption);
    setKeywordsText(activePhoto.keywords.join(', '));
  }, [activePhoto?.id, activePhoto?.title, activePhoto?.caption, activePhoto?.keywords]);

  if (!activePhoto) {
    return (
      <aside
        className="w-72 bg-lr-panel border-l border-lr-border p-4 text-xs text-lr-muted shrink-0"
        aria-label="Photo metadata inspector"
      >
        Select a photo to inspect EXIF metadata and edit title, caption, or
        keywords.
      </aside>
    );
  }

  const commitMetadata = () => {
    const parsedKeywords = keywordsText
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    void updatePhotoMetadata(activePhoto.id, {
      title: title.trim(),
      caption: caption.trim(),
      keywords: Array.from(new Set(parsedKeywords)),
    });
  };

  return (
    <aside
      className="w-72 bg-lr-panel border-l border-lr-border flex flex-col shrink-0 overflow-y-auto"
      aria-label="Photo metadata inspector"
    >
      {/* Quick Culling Controls */}
      <section className="p-3 border-b border-lr-border space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted">
            Selection ({selectedIds.length})
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void createVirtualCopy(activePhoto.id)}
              className="flex items-center gap-1 text-[11px] text-lr-accent hover:text-white"
              title="Create non-destructive Virtual Copy"
            >
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </button>
            <button
              type="button"
              onClick={() => void deleteSelectedPhotos()}
              className="flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
              aria-label="Remove selected photos from catalog"
            >
              <Trash2 className="w-3 h-3" />
              <span>Remove</span>
            </button>
          </div>
        </div>

        {/* Rating + Flags */}
        <div className="flex items-center justify-between">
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
                aria-label={`Set rating to ${star} stars`}
                className="p-0.5"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    activePhoto.rating >= star
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-lr-muted/60 hover:text-lr-text'
                  }`}
                />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                void setFlagForSelection(
                  activePhoto.flag === 'pick' ? 'none' : 'pick'
                )
              }
              className={`p-1 rounded border ${
                activePhoto.flag === 'pick'
                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-400'
                  : 'border-lr-border bg-lr-canvas text-lr-muted hover:text-lr-text'
              }`}
              title="Pick (P)"
              aria-label="Pick photo"
            >
              <Flag className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() =>
                void setFlagForSelection(
                  activePhoto.flag === 'reject' ? 'none' : 'reject'
                )
              }
              className={`p-1 rounded border ${
                activePhoto.flag === 'reject'
                  ? 'border-rose-500/60 bg-rose-500/20 text-rose-400'
                  : 'border-lr-border bg-lr-canvas text-lr-muted hover:text-lr-text'
              }`}
              title="Reject (X)"
              aria-label="Reject photo"
            >
              <XCircle className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Colour Labels */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-lr-muted mr-1">Label:</span>
          {LABEL_CHOICES.map((color) => {
            const active = activePhoto.colorLabel === color;
            return (
              <button
                key={color}
                type="button"
                onClick={() => void setColorLabelForSelection(color)}
                className={`w-4 h-4 rounded-full transition-transform ${
                  active ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                }`}
                style={{ backgroundColor: COLOR_LABEL_META[color].hex }}
                title={`${COLOR_LABEL_META[color].label}${
                  COLOR_LABEL_META[color].keyHint
                    ? ` (${COLOR_LABEL_META[color].keyHint})`
                    : ''
                }`}
                aria-label={`Set colour label to ${COLOR_LABEL_META[color].label}`}
              />
            );
          })}
        </div>
      </section>

      {/* EXIF Summary */}
      <section className="p-3 border-b border-lr-border">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted mb-2">
          EXIF &amp; File Info
        </h2>
        <dl className="grid grid-cols-[90px_1fr] gap-y-1.5 gap-x-2 text-xs">
          <dt className="text-lr-muted">Filename</dt>
          <dd className="text-lr-text truncate" title={activePhoto.filename}>
            {activePhoto.filename}
          </dd>

          <dt className="text-lr-muted">Dimensions</dt>
          <dd className="text-lr-text font-mono">
            {activePhoto.width} × {activePhoto.height} px
          </dd>

          <dt className="text-lr-muted">File Size</dt>
          <dd className="text-lr-text font-mono">
            {formatFileSize(activePhoto.fileSize)}
          </dd>

          <dt className="text-lr-muted">Captured</dt>
          <dd className="text-lr-text">
            {formatCaptureDate(activePhoto.exif.captureDate)}
          </dd>

          <dt className="text-lr-muted">Camera</dt>
          <dd className="text-lr-text truncate">
            {[activePhoto.exif.cameraMake, activePhoto.exif.cameraModel]
              .filter(Boolean)
              .join(' ') || '—'}
          </dd>

          <dt className="text-lr-muted">Lens</dt>
          <dd className="text-lr-text truncate">
            {activePhoto.exif.lensModel || '—'}
          </dd>

          <dt className="text-lr-muted">Exposure</dt>
          <dd className="text-lr-text font-mono">
            {formatShutterSpeed(activePhoto.exif.shutterSpeed)} ·{' '}
            {formatAperture(activePhoto.exif.aperture)} · ISO{' '}
            {activePhoto.exif.iso ?? '—'}
          </dd>

          <dt className="text-lr-muted">Focal Length</dt>
          <dd className="text-lr-text font-mono">
            {formatFocalLength(activePhoto.exif.focalLengthMm)}
          </dd>

          <dt className="text-lr-muted">GPS</dt>
          <dd className="text-lr-text font-mono text-[11px]">
            {formatGps(
              activePhoto.exif.gpsLatitude,
              activePhoto.exif.gpsLongitude
            )}
          </dd>
        </dl>
      </section>

      {/* Editable IPTC / Catalog Metadata */}
      <section className="p-3 space-y-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted">
          Metadata
        </h2>

        <div>
          <label
            htmlFor="meta-title"
            className="block text-[11px] text-lr-muted mb-1"
          >
            Title
          </label>
          <input
            id="meta-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitMetadata}
            placeholder="Untitled photo"
            className="w-full bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
          />
        </div>

        <div>
          <label
            htmlFor="meta-caption"
            className="block text-[11px] text-lr-muted mb-1"
          >
            Caption
          </label>
          <textarea
            id="meta-caption"
            rows={3}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            onBlur={commitMetadata}
            placeholder="Add description or notes..."
            className="w-full bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text resize-none focus:outline-none focus:border-lr-accent"
          />
        </div>

        <div>
          <label
            htmlFor="meta-keywords"
            className="block text-[11px] text-lr-muted mb-1"
          >
            Keywords (comma-separated)
          </label>
          <input
            id="meta-keywords"
            type="text"
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            onBlur={commitMetadata}
            placeholder="landscape, golden hour, travel"
            className="w-full bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
          />
          {activePhoto.keywords.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {activePhoto.keywords.map((kw) => (
                <span
                  key={kw}
                  className="px-1.5 py-0.5 rounded bg-lr-surface border border-lr-border text-[11px] text-lr-text"
                >
                  {kw}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>
    </aside>
  );
};
