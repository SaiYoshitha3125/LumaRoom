import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  formatAperture,
  formatFocalLength,
  formatShutterSpeed,
} from '@/lib/format';
import type { Photo } from '@/types/models';
import {
  VECTORSCOPE_SIZE,
  type HistogramData,
} from '@/workers/histogram.worker';

interface HistogramPanelProps {
  photo: Photo;
  histogram: HistogramData | null;
  showClipping: boolean;
  showFalseColor?: boolean;
  onToggleClipping: () => void;
  onToggleFalseColor?: () => void;
}

const CANVAS_W = 256;
const CANVAS_H = 112;

export const HistogramPanel: React.FC<HistogramPanelProps> = ({
  photo,
  histogram,
  showClipping,
  showFalseColor = false,
  onToggleClipping,
  onToggleFalseColor,
}) => {
  const [scopeTab, setScopeTab] = useState<'histogram' | 'vectorscope'>(
    'histogram'
  );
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

    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    if (scopeTab === 'vectorscope') {
      const cx = CANVAS_W / 2;
      const cy = CANVAS_H / 2;
      const radius = Math.min(CANVAS_W, CANVAS_H) * 0.45;

      // Concentric saturation rings & crosshairs
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 1;
      for (const frac of [0.35, 0.7, 1.0]) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - radius, cy);
      ctx.lineTo(cx + radius, cy);
      ctx.moveTo(cx, cy - radius);
      ctx.lineTo(cx, cy + radius);
      ctx.stroke();

      // Cinema Skin-Tone I-Line (~123° in Cb/Cr plane -> upper-left quadrant!)
      const skinAngle = (-123 * Math.PI) / 180;
      ctx.strokeStyle = 'rgba(251, 146, 176, 0.75)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(
        cx + Math.cos(skinAngle) * radius,
        cy + Math.sin(skinAngle) * radius
      );
      ctx.stroke();
      ctx.setLineDash([]);

      // Standard Rec.709 color target labels (R, Mg, B, Cy, G, Yl)
      const targets: Array<{ label: string; cb: number; cr: number; col: string }> = [
        { label: 'R', cb: -0.115, cr: 0.5, col: '#ef4444' },
        { label: 'Mg', cb: 0.385, cr: 0.454, col: '#e879f9' },
        { label: 'B', cb: 0.5, cr: -0.046, col: '#3b82f6' },
        { label: 'Cy', cb: 0.115, cr: -0.5, col: '#22d3ee' },
        { label: 'G', cb: -0.385, cr: -0.454, col: '#22c55e' },
        { label: 'Yl', cb: -0.5, cr: 0.046, col: '#eab308' },
      ];
      ctx.font = '9px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const t of targets) {
        const tx = cx + t.cb * radius * 1.85;
        const ty = cy - t.cr * radius * 1.85;
        ctx.fillStyle = t.col;
        ctx.fillText(t.label, tx, ty);
      }

      // Plot live chroma scatter from histogram worker
      if (histogram?.vectorscope) {
        const vs = histogram.vectorscope;
        const logMax = Math.log1p(Math.max(1, histogram.vectorscopeMax ?? 1));
        for (let vy = 0; vy < VECTORSCOPE_SIZE; vy += 1) {
          for (let vx = 0; vx < VECTORSCOPE_SIZE; vx += 1) {
            const cnt = vs[vy * VECTORSCOPE_SIZE + vx];
            if (cnt === 0) continue;
            const cb = vx / (VECTORSCOPE_SIZE - 1) - 0.5;
            const cr = 0.5 - vy / (VECTORSCOPE_SIZE - 1);
            const px = cx + cb * radius * 2.0;
            const py = cy - cr * radius * 2.0;
            const intensity = Math.min(1, Math.log1p(cnt) / logMax);
            // Convert approximate Cb/Cr back to vivid tint around Y=0.65
            const r = Math.round(Math.max(0, Math.min(1, 0.65 + 1.5748 * cr)) * 255);
            const g = Math.round(
              Math.max(0, Math.min(1, 0.65 - 0.1873 * cb - 0.4681 * cr)) * 255
            );
            const b = Math.round(Math.max(0, Math.min(1, 0.65 + 1.8556 * cb)) * 255);
            ctx.fillStyle = `rgba(${r},${g},${b},${0.25 + intensity * 0.75})`;
            ctx.fillRect(px - 1, py - 1, 2.2, 2.2);
          }
        }
      }
      return;
    }

    // Histogram view: 4 vertical tonal zone dividers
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
        const h = Math.pow(norm, 0.85) * (CANVAS_H - 6);
        ctx.lineTo(i, CANVAS_H - h);
      }
      ctx.lineTo(255, CANVAS_H);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    drawChannel(r, 'rgba(230, 57, 70, 0.85)', 'screen');
    drawChannel(g, 'rgba(46, 204, 113, 0.85)', 'screen');
    drawChannel(b, 'rgba(59, 130, 246, 0.85)', 'screen');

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
  }, [histogram, scopeTab]);

  return (
    <section className="p-3 border-b border-lr-border bg-lr-panel select-none">
      <div className="flex items-center justify-between gap-1 mb-1.5">
        <div className="inline-flex rounded bg-lr-canvas border border-lr-border p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setScopeTab('histogram')}
            className={`px-1.5 py-0.5 rounded font-semibold uppercase tracking-wider ${
              scopeTab === 'histogram'
                ? 'bg-lr-elevated text-white'
                : 'text-lr-muted hover:text-lr-text'
            }`}
          >
            Histogram
          </button>
          <button
            type="button"
            onClick={() => setScopeTab('vectorscope')}
            className={`px-1.5 py-0.5 rounded font-semibold uppercase tracking-wider ${
              scopeTab === 'vectorscope'
                ? 'bg-lr-elevated text-white'
                : 'text-lr-muted hover:text-lr-text'
            }`}
            title="Skin-Tone Vectorscope (Rec.709 Cb/Cr + I-Line)"
          >
            Scope
          </button>
        </div>

        <div className="flex items-center gap-1">
          {onToggleFalseColor && (
            <button
              type="button"
              onClick={onToggleFalseColor}
              className={`text-[10px] px-1.5 py-0.5 rounded border font-mono transition-colors ${
                showFalseColor
                  ? 'bg-emerald-600 border-emerald-500 text-white'
                  : 'bg-lr-canvas border-lr-border text-lr-muted hover:text-lr-text'
              }`}
              title="Toggle Cinema False-Color IRE exposure map (F)"
              aria-pressed={showFalseColor}
            >
              IRE
            </button>
          )}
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
      </div>

      {/* Scope Canvas + Clipping Warning Triangles */}
      <div className="relative rounded overflow-hidden border border-lr-border bg-[#121212]">
        <canvas
          ref={canvasRef}
          className="w-full h-[112px] block"
          aria-label={
            scopeTab === 'histogram'
              ? 'Live RGB and luminance histogram'
              : 'Live skin-tone vectorscope'
          }
        />

        {scopeTab === 'histogram' && (
          <>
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
          </>
        )}

        {scopeTab === 'vectorscope' && (
          <span className="absolute bottom-1 left-1.5 text-[9px] font-mono text-pink-300/85 pointer-events-none">
            --- Skin Tone Line
          </span>
        )}
      </div>

      {/* False-Color IRE Legend when enabled */}
      {showFalseColor && (
        <div className="mt-1.5 flex items-center justify-between gap-1 text-[9px] font-mono text-lr-muted">
          <span className="flex items-center gap-0.5">
            <span className="w-2 h-2 rounded-sm bg-purple-600 inline-block" />
            &lt;3
          </span>
          <span className="flex items-center gap-0.5">
            <span className="w-2 h-2 rounded-sm bg-blue-600 inline-block" />
            Shd
          </span>
          <span className="flex items-center gap-0.5">
            <span className="w-2 h-2 rounded-sm bg-emerald-500 inline-block" />
            18%
          </span>
          <span className="flex items-center gap-0.5">
            <span className="w-2 h-2 rounded-sm bg-pink-400 inline-block" />
            Skin
          </span>
          <span className="flex items-center gap-0.5">
            <span className="w-2 h-2 rounded-sm bg-yellow-400 inline-block" />
            Hi
          </span>
          <span className="flex items-center gap-0.5">
            <span className="w-2 h-2 rounded-sm bg-red-600 inline-block" />
            Clip
          </span>
        </div>
      )}

      {/* EXIF Summary Strip Directly Below Scope */}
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
