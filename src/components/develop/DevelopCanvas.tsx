import React, { useEffect, useRef, useState } from 'react';
import { db } from '@/db/database';
import {
  RenderPipeline,
  type CompareMode,
  type PipelineRenderStats,
} from '@/gl/RenderPipeline';
import { estimateWhiteBalanceFromLinearRgb } from '@/lib/colorMath';
import { computeHslBandWeightsFromRgb, HSL_BAND_ORDER } from '@/lib/curveSpline';
import { histogramService } from '@/lib/histogramService';
import { decodePhotoBlobToBitmap } from '@/lib/rawDecoder';
import type {
  AdjustmentMask,
  CropSettings,
  EditSettings,
  HslBand,
  MaskComponent,
  SpotRemovalItem,
} from '@/types/models';
import type { HistogramData } from '@/workers/histogram.worker';
import { CropOverlay } from './CropOverlay';
import type { CropGridOverlay } from './CropPanel';
import type { HslChannelMode } from './HslPanel';
import {
  hexToSrgbTuple,
  type BrushToolConfig,
  type MaskOverlayConfig,
} from './MaskingPanel';
import { SpotAndMaskOverlay } from './SpotAndMaskOverlay';
import type { SpotToolBrush } from './SpotRemovalPanel';

export type ZoomPreset = 'fit' | 'fill' | '100' | '200';

interface DevelopCanvasProps {
  photoId: string;
  blobId: string;
  filename: string;
  imageWidth: number;
  imageHeight: number;
  settings: EditSettings;
  isDragging: boolean;
  showClipping: boolean;
  showFalseColor?: boolean;
  compareMode: CompareMode;
  cropMode: boolean;
  cropGridOverlay: CropGridOverlay;
  spotMode: boolean;
  selectedSpotId: string | null;
  spotBrush: SpotToolBrush;
  maskMode: boolean;
  activeMask: AdjustmentMask | null;
  activeMaskComponent: MaskComponent | null;
  showMaskOverlay: boolean;
  maskOverlayConfig: MaskOverlayConfig;
  brushConfig: BrushToolConfig;
  eyedropperActive: boolean;
  tatMode: HslChannelMode | null;
  guidedActive: boolean;
  zoomPreset: ZoomPreset;
  onChangeZoomPreset: (preset: ZoomPreset) => void;
  onEyedropperPick: (wb: { temperature: number; tint: number }) => void;
  onTatDragStart: () => void;
  onTatAdjust: (mode: HslChannelMode, nextValues: Record<HslBand, number>) => void;
  onTatDragEnd: () => void;
  onChangeCrop: (next: CropSettings, persist: boolean) => void;
  onCropDragStart: () => void;
  onSelectSpot: (id: string | null) => void;
  onAddSpot: (spot: SpotRemovalItem) => void;
  onUpdateSpot: (
    id: string,
    patch: Partial<SpotRemovalItem>,
    persist: boolean
  ) => void;
  onMutateMasks: (
    recipe: (masks: AdjustmentMask[]) => void,
    persist: boolean,
    label?: string
  ) => void;
  onAddGuidedLine: (line: { x1: number; y1: number; x2: number; y2: number }) => void;
  onHistogramUpdate: (data: HistogramData) => void;
}

interface TatDragSession {
  mode: HslChannelMode;
  startY: number;
  weights: Record<HslBand, number>;
  initialValues: Record<HslBand, number>;
}

interface PanSession {
  startX: number;
  startY: number;
  originPanX: number;
  originPanY: number;
}

export const DevelopCanvas: React.FC<DevelopCanvasProps> = ({
  photoId,
  blobId,
  filename,
  imageWidth,
  imageHeight,
  settings,
  isDragging,
  showClipping,
  showFalseColor = false,
  compareMode,
  cropMode,
  cropGridOverlay,
  spotMode,
  selectedSpotId,
  spotBrush,
  maskMode,
  activeMask,
  activeMaskComponent,
  showMaskOverlay,
  maskOverlayConfig,
  brushConfig,
  eyedropperActive,
  tatMode,
  guidedActive,
  zoomPreset,
  onChangeZoomPreset,
  onEyedropperPick,
  onTatDragStart,
  onTatAdjust,
  onTatDragEnd,
  onChangeCrop,
  onCropDragStart,
  onSelectSpot,
  onAddSpot,
  onUpdateSpot,
  onMutateMasks,
  onAddGuidedLine,
  onHistogramUpdate,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pipelineRef = useRef<RenderPipeline | null>(null);
  const rafRef = useRef<number | null>(null);

  const tatSessionRef = useRef<TatDragSession | null>(null);
  const panSessionRef = useRef<PanSession | null>(null);
  const splitDraggingRef = useRef(false);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 800, height: 600 });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [pinchScale, setPinchScale] = useState(1);
  const [holdBefore, setHoldBefore] = useState(false);
  const [splitX, setSplitX] = useState(0.5);
  const [draftGuide, setDraftGuide] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  const latestSettingsRef = useRef(settings);
  const latestDraggingRef = useRef(isDragging);
  const latestClippingRef = useRef(showClipping);
  const latestFalseColorRef = useRef(showFalseColor);
  const effectiveCompareMode: CompareMode = holdBefore ? 'before' : compareMode;
  const latestCompareRef = useRef(effectiveCompareMode);
  const latestCropModeRef = useRef(cropMode);
  const latestSplitXRef = useRef(splitX);
  const latestActiveMaskIdRef = useRef(activeMask?.id ?? null);
  const latestShowMaskOverlayRef = useRef(maskMode && showMaskOverlay);
  const latestOverlayConfigRef = useRef(maskOverlayConfig);
  const onHistogramRef = useRef(onHistogramUpdate);

  latestSettingsRef.current = settings;
  latestDraggingRef.current = isDragging;
  latestClippingRef.current = showClipping;
  latestFalseColorRef.current = showFalseColor;
  latestCompareRef.current = effectiveCompareMode;
  latestCropModeRef.current = cropMode;
  latestSplitXRef.current = splitX;
  latestActiveMaskIdRef.current = activeMask?.id ?? null;
  latestShowMaskOverlayRef.current = maskMode && showMaskOverlay;
  latestOverlayConfigRef.current = maskOverlayConfig;
  onHistogramRef.current = onHistogramUpdate;

  const [loading, setLoading] = useState(true);
  const [glError, setGlError] = useState<string | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [stats, setStats] = useState<PipelineRenderStats | null>(null);

  // Measure viewport container for accurate Fit / Fill / 100% / 200% zoom math
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setViewportSize({
        width: Math.max(1, el.clientWidth - 32),
        height: Math.max(1, el.clientHeight - 32),
      });
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Reset pan & pinch zoom when switching photos, entering crop mode, or changing zoom preset
  useEffect(() => {
    setPan({ x: 0, y: 0 });
    setPinchScale(1);
    setHoldBefore(false);
  }, [photoId, zoomPreset, cropMode, compareMode]);

  const dispatchHistogram = (pipeline: RenderPipeline) => {
    const readback = pipeline.readHistogramPixels();
    if (!readback) return;
    histogramService.compute(readback.rgba, readback.pixelCount, (data) => {
      onHistogramRef.current(data);
    });
  };

  // 1. Initialize WebGL2 pipeline once on mount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      pipelineRef.current = new RenderPipeline(canvas);
      setGlError(null);
    } catch (err) {
      setGlError(
        err instanceof Error ? err.message : 'Failed to initialize WebGL2'
      );
    }

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      pipelineRef.current?.dispose();
      pipelineRef.current = null;
    };
  }, []);

  // 2. Load active photo blob -> GPU textures
  useEffect(() => {
    const pipeline = pipelineRef.current;
    if (!pipeline) return;

    let cancelled = false;
    setLoading(true);
    setImageReady(false);

    void (async () => {
      try {
        const record = await db.photoBlobs.get(blobId);
        if (cancelled) return;
        if (!record) {
          setGlError('Original image blob was not found in local IndexedDB.');
          setLoading(false);
          return;
        }

        const bitmap = await decodePhotoBlobToBitmap(record.blob, filename);

        if (cancelled) {
          bitmap.close();
          return;
        }

        await pipeline.loadImage(bitmap);
        bitmap.close();

        if (cancelled) return;
        setGlError(null);
        setImageReady(true);
        setLoading(false);

        const initialStats = pipeline.render(latestSettingsRef.current, {
          useProxy: latestDraggingRef.current,
          showClipping: latestClippingRef.current,
          showFalseColor: latestFalseColorRef.current,
          applyCrop: !latestCropModeRef.current,
          compareMode: latestCompareRef.current,
          splitX: latestSplitXRef.current,
          activeMaskId: latestActiveMaskIdRef.current,
          showMaskOverlay: latestShowMaskOverlayRef.current,
          maskOverlayMode: latestOverlayConfigRef.current.mode,
          maskOverlayColor: hexToSrgbTuple(latestOverlayConfigRef.current.color),
          maskOverlayOpacity: latestOverlayConfigRef.current.opacity,
        });
        setStats(initialStats);
        dispatchHistogram(pipeline);
      } catch (err) {
        if (!cancelled) {
          setGlError(
            err instanceof Error
              ? err.message
              : 'Failed to decode photo for WebGL2 rendering'
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [photoId, blobId, filename]);

  // 3. Schedule GPU render + live histogram update inside requestAnimationFrame
  useEffect(() => {
    if (!imageReady || !pipelineRef.current) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const pipeline = pipelineRef.current;
      if (!pipeline) return;
      const nextStats = pipeline.render(latestSettingsRef.current, {
        useProxy: latestDraggingRef.current,
        showClipping: latestClippingRef.current,
        showFalseColor: latestFalseColorRef.current,
        applyCrop: !latestCropModeRef.current,
        compareMode: latestCompareRef.current,
        splitX: latestSplitXRef.current,
        activeMaskId: latestActiveMaskIdRef.current,
        showMaskOverlay: latestShowMaskOverlayRef.current,
        maskOverlayMode: latestOverlayConfigRef.current.mode,
        maskOverlayColor: hexToSrgbTuple(latestOverlayConfigRef.current.color),
        maskOverlayOpacity: latestOverlayConfigRef.current.opacity,
      });
      if (nextStats) {
        setStats(nextStats);
        dispatchHistogram(pipeline);
      }
    });
  }, [
    imageReady,
    settings,
    isDragging,
    showClipping,
    showFalseColor,
    cropMode,
    compareMode,
    holdBefore,
    splitX,
    maskMode,
    activeMask?.id,
    showMaskOverlay,
    maskOverlayConfig,
  ]);

  // Compute displayed CSS frame dimensions for the canvas based on active zoomPreset
  const crop = settings.crop;
  const applyCrop = !cropMode;
  const effectiveW = Math.max(
    1,
    Math.round(imageWidth * (applyCrop ? crop.width : 1)) *
      (compareMode === 'side-by-side' ? 2 : 1)
  );
  const effectiveH = Math.max(
    1,
    Math.round(imageHeight * (applyCrop ? crop.height : 1))
  );

  const fitScale = Math.min(
    viewportSize.width / effectiveW,
    viewportSize.height / effectiveH
  );
  const fillScale = Math.max(
    viewportSize.width / effectiveW,
    viewportSize.height / effectiveH
  );

  const baseScale = cropMode
    ? fitScale
    : zoomPreset === 'fit'
      ? fitScale
      : zoomPreset === 'fill'
        ? fillScale
        : zoomPreset === '100'
          ? 1
          : 2;

  const activeScale = cropMode ? fitScale : baseScale * pinchScale;

  const displayW = Math.max(1, Math.round(effectiveW * activeScale));
  const displayH = Math.max(1, Math.round(effectiveH * activeScale));
  const canPan =
    !cropMode &&
    !eyedropperActive &&
    !tatMode &&
    !guidedActive &&
    (displayW > viewportSize.width + 2 || displayH > viewportSize.height + 2);

  const getNormalizedUv = (
    e: React.PointerEvent<HTMLElement>
  ): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [u, v];
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pipeline = pipelineRef.current;
    if (!pipeline) return;
    const uv = getNormalizedUv(e);
    if (!uv) return;

    // Track active touch pointers for smooth two-finger pinch-to-zoom
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointersRef.current.size === 2 && !cropMode && !maskMode && !spotMode) {
      clearLongPress();
      setHoldBefore(false);
      panSessionRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartRef.current = { dist: Math.max(10, dist), scale: pinchScale };
      return;
    }

    // 1. White Balance Eyedropper
    if (eyedropperActive) {
      const sampled = pipeline.sampleLinearPixel(uv[0], uv[1], 'linear');
      if (!sampled) return;
      onEyedropperPick(
        estimateWhiteBalanceFromLinearRgb(sampled[0], sampled[1], sampled[2])
      );
      return;
    }

    // 2. HSL Targeted Adjustment Tool
    if (tatMode) {
      const sampled = pipeline.sampleLinearPixel(uv[0], uv[1], 'basicTone');
      if (!sampled) return;
      const weights = computeHslBandWeightsFromRgb(
        sampled[0],
        sampled[1],
        sampled[2]
      );
      e.currentTarget.setPointerCapture(e.pointerId);
      tatSessionRef.current = {
        mode: tatMode,
        startY: e.clientY,
        weights,
        initialValues: { ...latestSettingsRef.current.hsl[tatMode] },
      };
      onTatDragStart();
      return;
    }

    // 3. Guided Upright reference line drawing
    if (guidedActive && settings.transform.guidedLines.length < 4) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftGuide({ x1: uv[0], y1: uv[1], x2: uv[0], y2: uv[1] });
      return;
    }

    // 4. Panning when zoomed in
    if (canPan) {
      e.currentTarget.setPointerCapture(e.pointerId);
      panSessionRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        originPanX: pan.x,
        originPanY: pan.y,
      };
    }

    // 5. Press-and-hold (>260ms) anywhere on photo for instant Before/After peek (Lightroom Mobile gesture)
    if (!cropMode && !maskMode && !spotMode && compareMode === 'off') {
      clearLongPress();
      longPressOriginRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        setHoldBefore(true);
        panSessionRef.current = null;
      }, 260);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Two-finger pinch-to-zoom update
    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const ratio = dist / pinchStartRef.current.dist;
      const nextScale = Math.max(0.85, Math.min(4.5, pinchStartRef.current.scale * ratio));
      setPinchScale(nextScale);
      return;
    }

    // Cancel long-press if the user started dragging
    if (longPressOriginRef.current) {
      const moved = Math.hypot(
        e.clientX - longPressOriginRef.current.x,
        e.clientY - longPressOriginRef.current.y
      );
      if (moved > 8) clearLongPress();
    }

    if (tatSessionRef.current) {
      const session = tatSessionRef.current;
      const delta = (session.startY - e.clientY) * 0.7;
      const nextValues = { ...session.initialValues };
      for (const band of HSL_BAND_ORDER) {
        const w = session.weights[band];
        if (w > 0.001) {
          nextValues[band] = Math.round(
            Math.max(-100, Math.min(100, session.initialValues[band] + delta * w))
          );
        }
      }
      onTatAdjust(session.mode, nextValues);
      return;
    }

    if (draftGuide) {
      const uv = getNormalizedUv(e);
      if (uv) {
        setDraftGuide((prev) => (prev ? { ...prev, x2: uv[0], y2: uv[1] } : null));
      }
      return;
    }

    if (panSessionRef.current) {
      const ps = panSessionRef.current;
      const maxPanX = Math.max(0, (displayW - viewportSize.width) / 2 + 40);
      const maxPanY = Math.max(0, (displayH - viewportSize.height) / 2 + 40);
      const nextX = Math.max(
        -maxPanX,
        Math.min(maxPanX, ps.originPanX + (e.clientX - ps.startX))
      );
      const nextY = Math.max(
        -maxPanY,
        Math.min(maxPanY, ps.originPanY + (e.clientY - ps.startY))
      );
      setPan({ x: nextX, y: nextY });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    clearLongPress();
    if (holdBefore) {
      setHoldBefore(false);
    }

    if (tatSessionRef.current) {
      tatSessionRef.current = null;
      onTatDragEnd();
      return;
    }

    if (draftGuide) {
      const finished = draftGuide;
      setDraftGuide(null);
      if (Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) > 0.03) {
        onAddGuidedLine(finished);
      }
      return;
    }

    panSessionRef.current = null;
  };

  const handleDoubleClick = () => {
    if (cropMode || eyedropperActive || tatMode || guidedActive) return;
    if (pinchScale !== 1) {
      setPinchScale(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    onChangeZoomPreset(zoomPreset === 'fit' ? '100' : 'fit');
  };

  const interactiveCursor = eyedropperActive || guidedActive
    ? 'cursor-crosshair'
    : tatMode
      ? 'cursor-ns-resize'
      : canPan
        ? 'cursor-grab active:cursor-grabbing'
        : 'cursor-default';

  const zoomPercentLabel = Math.round(activeScale * 100);

  return (
    <div className="flex-1 flex flex-col bg-lr-canvas overflow-hidden relative select-none">
      {/* Main Zoomable / Pannable WebGL2 Viewport */}
      <div
        ref={viewportRef}
        className="flex-1 relative flex items-center justify-center p-4 overflow-hidden"
      >
        <div
          style={{
            width: displayW,
            height: displayH,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
          }}
          className="relative shrink-0 shadow-2xl"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onDoubleClick={handleDoubleClick}
            style={{
              width: '100%',
              height: '100%',
              imageRendering: activeScale >= 2 ? 'pixelated' : 'auto',
            }}
            className={`block touch-none ${interactiveCursor} ${
              imageReady && !glError ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Interactive Crop & Straighten Overlay */}
          {cropMode && imageReady && !glError && (
            <CropOverlay
              crop={settings.crop}
              imageWidth={imageWidth}
              imageHeight={imageHeight}
              gridOverlay={cropGridOverlay}
              onDragStart={onCropDragStart}
              onChangeCrop={onChangeCrop}
            />
          )}

          {/* Interactive Spot Removal & Local Adjustment Mask Overlay */}
          {(spotMode || maskMode) && imageReady && !glError && (
            <SpotAndMaskOverlay
              mode={spotMode ? 'spot' : 'mask'}
              imageAspect={imageWidth / Math.max(1, imageHeight)}
              spots={settings.spots}
              selectedSpotId={selectedSpotId}
              spotBrush={spotBrush}
              onSelectSpot={onSelectSpot}
              onAddSpot={onAddSpot}
              onUpdateSpot={onUpdateSpot}
              activeMask={activeMask}
              activeComponent={activeMaskComponent}
              brushConfig={brushConfig}
              sampleColorAt={(u, v) =>
                pipelineRef.current?.sampleLinearPixel(u, v, 'toneCurve') ?? null
              }
              onMutateMasks={onMutateMasks}
              onDragStart={onCropDragStart}
            />
          )}

          {/* Guided Upright Reference Lines Overlay */}
          {guidedActive && imageReady && !glError && (
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {settings.transform.guidedLines.map((line, i) => (
                <line
                  key={i}
                  x1={line.x1 * 100}
                  y1={line.y1 * 100}
                  x2={line.x2 * 100}
                  y2={line.y2 * 100}
                  stroke="#38bdf8"
                  strokeWidth="0.6"
                />
              ))}
              {draftGuide && (
                <line
                  x1={draftGuide.x1 * 100}
                  y1={draftGuide.y1 * 100}
                  x2={draftGuide.x2 * 100}
                  y2={draftGuide.y2 * 100}
                  stroke="#facc15"
                  strokeWidth="0.6"
                  strokeDasharray="1.5 1.5"
                />
              )}
            </svg>
          )}

          {/* Instant Press-and-Hold BEFORE Indicator */}
          {holdBefore && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/75 border border-white/25 text-[11px] font-semibold tracking-wider uppercase text-white pointer-events-none z-30">
              Before (Release to return)
            </div>
          )}

          {/* Split-Slider Interactive Divider */}
          {compareMode === 'split' && imageReady && !glError && (
            <div
              style={{ left: `${splitX * 100}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                splitDraggingRef.current = true;
              }}
              onPointerMove={(e) => {
                if (!splitDraggingRef.current) return;
                const uv = getNormalizedUv(e);
                if (uv) setSplitX(Math.max(0.02, Math.min(0.98, uv[0])));
              }}
              onPointerUp={() => {
                splitDraggingRef.current = false;
              }}
              onPointerCancel={() => {
                splitDraggingRef.current = false;
              }}
              className="absolute top-0 bottom-0 -translate-x-1/2 w-5 flex items-center justify-center cursor-ew-resize touch-none z-20"
              aria-label="Drag Before/After split divider"
            >
              <div className="w-0.5 h-full bg-white shadow-[0_0_4px_rgba(0,0,0,0.9)]" />
              <div className="absolute w-6 h-6 rounded-full bg-lr-panel border-2 border-white text-white text-[10px] font-bold flex items-center justify-center shadow-lg">
                ↔
              </div>
            </div>
          )}

          {/* Before / After Badges */}
          {compareMode === 'before' && (
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-medium text-white pointer-events-none">
              Before (\)
            </span>
          )}
          {(compareMode === 'split' || compareMode === 'side-by-side') && (
            <>
              <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-medium text-white pointer-events-none">
                Before
              </span>
              <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-medium text-white pointer-events-none">
                After
              </span>
            </>
          )}
        </div>

        {loading && !glError && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-lr-muted">
            Decoding image &amp; uploading linear GPU texture...
          </div>
        )}

        {glError && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-md rounded border border-rose-700/70 bg-rose-950/60 px-4 py-3 text-xs text-rose-200">
              {glError}
            </div>
          </div>
        )}

        {(eyedropperActive || tatMode || guidedActive) && !glError && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/80 border border-lr-accent text-[11px] text-white pointer-events-none z-30">
            {eyedropperActive
              ? 'Click a neutral white or grey surface to set White Balance (Esc to cancel)'
              : guidedActive
                ? 'Draw 1–4 straight lines along verticals or horizons for Guided Upright (Esc to finish)'
                : `HSL Target (${tatMode}): drag up/down directly on any colour (Esc to exit)`}
          </div>
        )}
      </div>

      {/* Pipeline Telemetry Bar */}
      <div className="h-7 bg-lr-panel border-t border-lr-border px-3 flex items-center justify-between text-[11px] text-lr-muted font-mono shrink-0">
        <div className="flex items-center gap-3">
          <span>
            WebGL2 · {stats?.floatPipeline ? 'RGBA16F Linear' : 'RGBA8'}
          </span>
          {stats && (
            <span>
              {stats.renderWidth}×{stats.renderHeight} · {zoomPercentLabel}% (
              {stats.usedProxy ? 'Proxy 60fps' : 'Full Res'})
            </span>
          )}
        </div>
        {stats && (
          <span className="hidden sm:inline">
            Dirty Pass ≥ Stage {stats.dirtyFromStage + 1}
            {showClipping ? ' · Clipping ON' : ''}
          </span>
        )}
      </div>
    </div>
  );
};
