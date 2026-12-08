import React, { useEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  formatAperture,
  formatFocalLength,
  formatShutterSpeed,
} from '@/lib/format';
import type { Photo } from '@/types/models';
import type { HistogramData } from '@/workers/histogram.worker';

interface HistogramPanelProps {
  photo: Photo;
  histogram: HistogramData | null;
  showClipping: boolean;
  onToggleClipping: () => void;
}

const CANVAS_W = 256;
const CANVAS_H = 104;

export const HistogramPanel: React.FC<HistogramPanelProps> = ({
  photo,
  histogram,
  showClipping,
  onToggleClipping,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = CANVAS_W * dpr;
    canvas.height = CANVAS_H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background + 4 vertical tonal zone dividers (Blacks, Shadows, Exposure, Highlights, Whites)
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 5; i += 1) {
      const x = Math.round((CANVAS_W / 5) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }

    if (!histogram) return;

    const { r, g, b, luma, maxCount } = histogram;
    const invMax = 1 / Math.max(1, maxCount);

    const drawChannel = (
      bins: Uint32Array,
      fill: string,
      composite: GlobalCompositeOperation
    ) => {
      ctx.save();
      ctx.globalCompositeOperation = composite;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, CANVAS_H);
      for (let i = 0; i < 256; i += 1) {
        const norm = Math.min(1, bins[i] * invMax);
        // Gentle sqrt compression keeps subtle shadow/highlight tails visible
        const h = Math.pow(norm, 0.85) * (CANVAS_H - 6);
        ctx.lineTo(i, CANVAS_H - h);
      }
      ctx.lineTo(255, CANVAS_H);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    // Additive screen blending: R+G=Yellow, G+B=Cyan, R+B=Magenta, R+G+B=White (just like Lightroom)
    drawChannel(r, 'rgba(230, 57, 70, 0.85)', 'screen');
    drawChannel(g, 'rgba(46, 204, 113, 0.85)', 'screen');
    drawChannel(b, 'rgba(59, 130, 246, 0.85)', 'screen');

    // Crisp luminance outline on top
    ctx.strokeStyle = 'rgba(225, 225, 225, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 256; i += 1) {
      const norm = Math.min(1, luma[i] * invMax);
      const y = CANVAS_H - Math.pow(norm, 0.85) * (CANVAS_H - 6);
      if (i === 0) ctx.moveTo(i, y);
      else ctx.lineTo(i, y);
    }
    ctx.stroke();
  }, [histogram]);

  return (
    <section className="p-3 border-b border-lr-border bg-lr-panel select-none">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-lr-text">
          Histogram
        </span>
        <button
          type="button"
          onClick={onToggleClipping}
          className={`text-[10px] px-1.5 py-0.5 rounded border font-mono transition-colors ${
            showClipping
              ? 'bg-lr-accent border-lr-accent text-white'
              : 'bg-lr-canvas border-lr-border text-lr-muted hover:text-lr-text'
          }`}
          title="Toggle shadow/highlight clipping overlay on image (J)"
          aria-pressed={showClipping}
        >
          Clip (J)
        </button>
      </div>

      {/* Histogram Canvas + Clipping Warning Triangles */}
      <div className="relative rounded overflow-hidden border border-lr-border bg-[#121212]">
        <canvas
          ref={canvasRef}
          className="w-full h-[104px] block"
          aria-label="Live RGB and luminance histogram"
        />

        {/* Shadow Clipping Warning (Top-Left) */}
        <button
          type="button"
          onClick={onToggleClipping}
          title={
            histogram
              ? `Shadow clipping: ${histogram.shadowClipPercent.toFixed(2)}% (Press J to toggle overlay)`
              : 'Shadow clipping indicator (J)'
          }
          aria-label="Toggle shadow clipping warning"
          className={`absolute top-1 left-1 p-0.5 rounded transition-colors ${
            histogram?.shadowClipped
              ? 'bg-blue-600 text-white'
              : showClipping
                ? 'bg-lr-surface text-blue-400'
                : 'bg-black/50 text-lr-muted/50 hover:text-lr-text'
          }`}
        >
          <AlertTriangle className="w-3 h-3" />
        </button>

        {/* Highlight Clipping Warning (Top-Right) */}
        <button
          type="button"
          onClick={onToggleClipping}
          title={
            histogram
              ? `Highlight clipping: ${histogram.highlightClipPercent.toFixed(2)}% (Press J to toggle overlay)`
              : 'Highlight clipping indicator (J)'
          }
          aria-label="Toggle highlight clipping warning"
          className={`absolute top-1 right-1 p-0.5 rounded transition-colors ${
            histogram?.highlightClipped
              ? 'bg-red-600 text-white'
              : showClipping
                ? 'bg-lr-surface text-red-400'
                : 'bg-black/50 text-lr-muted/50 hover:text-lr-text'
          }`}
        >
          <AlertTriangle className="w-3 h-3" />
        </button>
      </div>

      {/* EXIF Summary Strip Directly Below Histogram */}
      <div className="mt-2 pt-1.5 border-t border-lr-border/50">
        <div className="text-[11px] font-mono text-lr-text/90 flex items-center justify-between">
          <span>ISO {photo.exif.iso ?? '—'}</span>
          <span>{formatFocalLength(photo.exif.focalLengthMm)}</span>
          <span>{formatAperture(photo.exif.aperture)}</span>
          <span>{formatShutterSpeed(photo.exif.shutterSpeed)}</span>
        </div>
        <div className="text-[10px] text-lr-muted mt-0.5 truncate">
          {photo.width} × {photo.height} px
          {photo.exif.cameraModel ? ` · ${photo.exif.cameraModel}` : ''}
        </div>
      </div>
    </section>
  );
};
