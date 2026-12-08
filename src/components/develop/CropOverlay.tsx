import React, { useRef } from 'react';
import { resolveAspectRatio } from '@/lib/geometryMath';
import type { CropSettings } from '@/types/models';
import type { CropGridOverlay } from './CropPanel';

interface CropOverlayProps {
  crop: CropSettings;
  imageWidth: number;
  imageHeight: number;
  gridOverlay: CropGridOverlay;
  onDragStart: () => void;
  onChangeCrop: (next: CropSettings, persist: boolean) => void;
}

type HandleMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface DragState {
  mode: HandleMode;
  startX: number;
  startY: number;
  startCrop: CropSettings;
  rectWidth: number;
  rectHeight: number;
}

const MIN_SIZE = 0.08;

export const CropOverlay: React.FC<CropOverlayProps> = ({
  crop,
  imageWidth,
  imageHeight,
  gridOverlay,
  onDragStart,
  onChangeCrop,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const lockedPixelRatio = resolveAspectRatio(
    crop.aspectRatio,
    imageWidth,
    imageHeight
  );
  const imageRatio = imageHeight > 0 ? imageWidth / imageHeight : 1;
  // Normalized width / height ratio when aspect ratio is locked
  const lockedNormRatio =
    lockedPixelRatio !== null ? lockedPixelRatio / imageRatio : null;

  const beginDrag = (
    mode: HandleMode,
    e: React.PointerEvent<HTMLElement>
  ) => {
    e.stopPropagation();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      rectWidth: rect.width,
      rectHeight: rect.height,
    };
    onDragStart();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();

    const dx = (e.clientX - drag.startX) / drag.rectWidth;
    const dy = (e.clientY - drag.startY) / drag.rectHeight;
    const sc = drag.startCrop;

    if (drag.mode === 'move') {
      const x = Math.max(0, Math.min(1 - sc.width, sc.x + dx));
      const y = Math.max(0, Math.min(1 - sc.height, sc.y + dy));
      onChangeCrop({ ...sc, x, y }, false);
      return;
    }

    let left = sc.x;
    let right = sc.x + sc.width;
    let top = sc.y;
    let bottom = sc.y + sc.height;

    if (drag.mode.includes('w')) {
      left = Math.max(0, Math.min(right - MIN_SIZE, sc.x + dx));
    }
    if (drag.mode.includes('e')) {
      right = Math.min(1, Math.max(left + MIN_SIZE, sc.x + sc.width + dx));
    }
    if (drag.mode.includes('n')) {
      top = Math.max(0, Math.min(bottom - MIN_SIZE, sc.y + dy));
    }
    if (drag.mode.includes('s')) {
      bottom = Math.min(1, Math.max(top + MIN_SIZE, sc.y + sc.height + dy));
    }

    let width = right - left;
    let height = bottom - top;

    // Enforce locked aspect ratio if active
    if (lockedNormRatio !== null) {
      if (drag.mode === 'n' || drag.mode === 's') {
        width = height * lockedNormRatio;
        const cx = (left + right) / 2;
        left = Math.max(0, Math.min(1 - width, cx - width / 2));
        if (width > 1) {
          width = 1;
          height = width / lockedNormRatio;
          left = 0;
        }
      } else {
        height = width / lockedNormRatio;
        if (drag.mode.includes('n')) {
          top = bottom - height;
          if (top < 0) {
            top = 0;
            height = bottom;
            width = height * lockedNormRatio;
            if (drag.mode.includes('w')) left = right - width;
          }
        } else {
          if (top + height > 1) {
            height = 1 - top;
            width = height * lockedNormRatio;
            if (drag.mode.includes('w')) left = right - width;
          }
        }
      }
    }

    onChangeCrop(
      {
        ...sc,
        x: Math.max(0, Math.min(1 - MIN_SIZE, left)),
        y: Math.max(0, Math.min(1 - MIN_SIZE, top)),
        width: Math.max(MIN_SIZE, Math.min(1 - left, width)),
        height: Math.max(MIN_SIZE, Math.min(1 - top, height)),
      },
      false
    );
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    dragRef.current = null;
    onChangeCrop(crop, true);
  };

  const leftPct = crop.x * 100;
  const topPct = crop.y * 100;
  const widthPct = crop.width * 100;
  const heightPct = crop.height * 100;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 select-none touch-none"
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Dimmed Mask Outside Crop Box */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        <path
          fill="rgba(0, 0, 0, 0.62)"
          fillRule="evenodd"
          d={`M0,0 H100 V100 H0 Z M${leftPct},${topPct} H${leftPct + widthPct} V${topPct + heightPct} H${leftPct} Z`}
        />
      </svg>

      {/* Interactive Crop Frame */}
      <div
        onPointerDown={(e) => beginDrag('move', e)}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
        className="absolute border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move"
      >
        {/* Composition Grid Lines */}
        {gridOverlay === 'thirds' && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.4" />
            <line x1="66.67" y1="0" x2="66.67" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.4" />
            <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.45)" strokeWidth="0.4" />
            <line x1="0" y1="66.67" x2="100" y2="66.67" stroke="rgba(255,255,255,0.45)" strokeWidth="0.4" />
          </svg>
        )}

        {gridOverlay === 'golden' && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {/* Golden Ratio Phi Grid: 38.197% and 61.803% */}
            <line x1="38.2" y1="0" x2="38.2" y2="100" stroke="rgba(255,215,120,0.55)" strokeWidth="0.4" />
            <line x1="61.8" y1="0" x2="61.8" y2="100" stroke="rgba(255,215,120,0.55)" strokeWidth="0.4" />
            <line x1="0" y1="38.2" x2="100" y2="38.2" stroke="rgba(255,215,120,0.55)" strokeWidth="0.4" />
            <line x1="0" y1="61.8" x2="100" y2="61.8" stroke="rgba(255,215,120,0.55)" strokeWidth="0.4" />
          </svg>
        )}

        {gridOverlay === 'diagonal' && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(255,255,255,0.4)" strokeWidth="0.4" />
            <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(255,255,255,0.4)" strokeWidth="0.4" />
          </svg>
        )}

        {/* 4 Corner Handles */}
        {(
          [
            ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
            ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
            ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
            ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
          ] as Array<[HandleMode, string]>
        ).map(([dir, posClass]) => (
          <div
            key={dir}
            onPointerDown={(e) => beginDrag(dir, e)}
            className={`absolute w-3.5 h-3.5 bg-white border border-black/80 rounded-sm shadow ${posClass}`}
          />
        ))}

        {/* 4 Edge Handles */}
        <div
          onPointerDown={(e) => beginDrag('n', e)}
          className="absolute -top-1 left-1/2 -translate-x-1/2 w-7 h-2 bg-white/90 border border-black/70 rounded-sm cursor-ns-resize"
        />
        <div
          onPointerDown={(e) => beginDrag('s', e)}
          className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-7 h-2 bg-white/90 border border-black/70 rounded-sm cursor-ns-resize"
        />
        <div
          onPointerDown={(e) => beginDrag('w', e)}
          className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-7 bg-white/90 border border-black/70 rounded-sm cursor-ew-resize"
        />
        <div
          onPointerDown={(e) => beginDrag('e', e)}
          className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-7 bg-white/90 border border-black/70 rounded-sm cursor-ew-resize"
        />
      </div>
    </div>
  );
};
