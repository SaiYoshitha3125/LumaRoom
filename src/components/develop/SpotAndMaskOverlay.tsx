import React, { useRef, useState } from 'react';
import {
  createSpotRemovalItem,
  type BrushMaskParams,
  type BrushStroke,
  type LinearGradientParams,
  type RadialGradientParams,
} from '@/lib/maskHelpers';
import type {
  AdjustmentMask,
  MaskComponent,
  SpotRemovalItem,
} from '@/types/models';
import type { BrushToolConfig } from './MaskingPanel';
import type { SpotToolBrush } from './SpotRemovalPanel';

interface SpotAndMaskOverlayProps {
  mode: 'spot' | 'mask';
  imageAspect: number;
  // Spot props
  spots: SpotRemovalItem[];
  selectedSpotId: string | null;
  spotBrush: SpotToolBrush;
  onSelectSpot: (id: string | null) => void;
  onAddSpot: (spot: SpotRemovalItem) => void;
  onUpdateSpot: (
    id: string,
    patch: Partial<SpotRemovalItem>,
    persist: boolean
  ) => void;
  // Mask props
  activeMask: AdjustmentMask | null;
  activeComponent: MaskComponent | null;
  brushConfig: BrushToolConfig;
  sampleColorAt: (u: number, v: number) => [number, number, number] | null;
  onMutateMasks: (
    recipe: (masks: AdjustmentMask[]) => void,
    persist: boolean,
    label?: string
  ) => void;
  onDragStart: () => void;
}

type OverlayDrag =
  | { kind: 'spot-target'; id: string }
  | { kind: 'spot-source'; id: string }
  | { kind: 'linear-start' }
  | { kind: 'linear-end' }
  | { kind: 'linear-new' }
  | { kind: 'radial-center' }
  | { kind: 'radial-rx' }
  | { kind: 'radial-ry' }
  | { kind: 'brush-paint'; strokeIndex: number };

export const SpotAndMaskOverlay: React.FC<SpotAndMaskOverlayProps> = ({
  mode,
  imageAspect,
  spots,
  selectedSpotId,
  spotBrush,
  onSelectSpot,
  onAddSpot,
  onUpdateSpot,
  activeMask,
  activeComponent,
  brushConfig,
  sampleColorAt,
  onMutateMasks,
  onDragStart,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<OverlayDrag | null>(null);
  const [cursorUv, setCursorUv] = useState<[number, number] | null>(null);
  const [altHeld, setAltHeld] = useState(false);

  const toUv = (e: React.PointerEvent<HTMLElement>): [number, number] => {
    const rect = boxRef.current!.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [u, v];
  };

  const handleBackgroundPointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.stopPropagation();
    const [u, v] = toUv(e);

    if (mode === 'spot') {
      const spot = createSpotRemovalItem(
        u,
        v,
        spotBrush.mode,
        spotBrush.radius,
        spotBrush.feather,
        spotBrush.opacity
      );
      onAddSpot(spot);
      onSelectSpot(spot.id);
      return;
    }

    if (!activeMask || !activeComponent) return;

    if (activeComponent.type === 'brush') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const isErasing = brushConfig.erase || e.altKey;
      const anchor =
        !isErasing && brushConfig.autoMask ? sampleColorAt(u, v) : null;
      const bp = activeComponent.params as unknown as BrushMaskParams;
      const strokeIndex = (bp.strokes ?? []).length;

      const newStroke: BrushStroke = {
        points: [{ x: u, y: v }],
        radius: brushConfig.radius,
        feather: brushConfig.feather,
        flow: brushConfig.flow,
        autoMask: !isErasing && brushConfig.autoMask,
        erase: isErasing,
        anchorRgb: anchor ?? undefined,
      };

      onDragStart();
      dragRef.current = { kind: 'brush-paint', strokeIndex };
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (!c) return;
        const params = c.params as unknown as BrushMaskParams;
        if (!params.strokes) params.strokes = [];
        params.strokes.push(newStroke);
      }, false);
      return;
    }

    if (activeComponent.type === 'linearGradient') {
      e.currentTarget.setPointerCapture(e.pointerId);
      onDragStart();
      dragRef.current = { kind: 'linear-new' };
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (c) Object.assign(c.params, { x1: u, y1: v, x2: u, y2: v });
      }, false);
      return;
    }

    if (activeComponent.type === 'colorRange') {
      const sampled = sampleColorAt(u, v);
      if (!sampled) return;
      onMutateMasks(
        (list) => {
          const m = list.find((item) => item.id === activeMask.id);
          const c = m?.components.find((i) => i.id === activeComponent.id);
          if (c) {
            Object.assign(c.params, {
              targetR: sampled[0],
              targetG: sampled[1],
              targetB: sampled[2],
            });
          }
        },
        true,
        'Sample Color Range Mask'
      );
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const [u, v] = toUv(e);
    if (mode === 'mask' && activeComponent?.type === 'brush') {
      setCursorUv([u, v]);
      setAltHeld(e.altKey);
    }
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();

    if (drag.kind === 'spot-target') {
      onUpdateSpot(drag.id, { targetX: u, targetY: v }, false);
      return;
    }
    if (drag.kind === 'spot-source') {
      onUpdateSpot(drag.id, { sourceX: u, sourceY: v }, false);
      return;
    }

    if (!activeMask || !activeComponent) return;

    if (drag.kind === 'brush-paint') {
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (!c) return;
        const strokes = (c.params as unknown as BrushMaskParams).strokes;
        const stroke = strokes?.[drag.strokeIndex];
        if (!stroke) return;
        const last = stroke.points[stroke.points.length - 1];
        if (!last || Math.hypot(u - last.x, v - last.y) > 0.004) {
          stroke.points.push({ x: u, y: v });
        }
      }, false);
      return;
    }

    if (drag.kind === 'linear-start') {
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (c) Object.assign(c.params, { x1: u, y1: v });
      }, false);
      return;
    }

    if (drag.kind === 'linear-end' || drag.kind === 'linear-new') {
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (c) Object.assign(c.params, { x2: u, y2: v });
      }, false);
      return;
    }

    if (drag.kind === 'radial-center') {
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (c) Object.assign(c.params, { cx: u, cy: v });
      }, false);
      return;
    }

    if (drag.kind === 'radial-rx') {
      const rp = activeComponent.params as unknown as RadialGradientParams;
      const rx = Math.max(0.03, Math.min(0.95, Math.abs(u - rp.cx)));
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (c) Object.assign(c.params, { rx });
      }, false);
      return;
    }

    if (drag.kind === 'radial-ry') {
      const rp = activeComponent.params as unknown as RadialGradientParams;
      const ry = Math.max(0.03, Math.min(0.95, Math.abs(v - rp.cy)));
      onMutateMasks((list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((i) => i.id === activeComponent.id);
        if (c) Object.assign(c.params, { ry });
      }, false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();
    dragRef.current = null;

    if (drag.kind === 'spot-target' || drag.kind === 'spot-source') {
      const sp = spots.find((s) => s.id === drag.id);
      if (sp) onUpdateSpot(sp.id, {}, true);
      return;
    }

    onMutateMasks(() => undefined, true, 'Update Mask');
  };

  const startHandleDrag = (
    kind: OverlayDrag,
    e: React.PointerEvent<HTMLElement>
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    onDragStart();
    dragRef.current = kind;
  };

  const linearParams =
    mode === 'mask' && activeComponent?.type === 'linearGradient'
      ? (activeComponent.params as unknown as LinearGradientParams)
      : null;

  const radialParams =
    mode === 'mask' && activeComponent?.type === 'radialGradient'
      ? (activeComponent.params as unknown as RadialGradientParams)
      : null;

  return (
    <div
      ref={boxRef}
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => setCursorUv(null)}
      className="absolute inset-0 select-none touch-none cursor-crosshair z-20"
    >
      {/* Live Brush / Eraser Cursor Preview */}
      {mode === 'mask' && activeComponent?.type === 'brush' && cursorUv && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {(() => {
            const erasing = brushConfig.erase || altHeld;
            const rx = brushConfig.radius * 100;
            const ry = brushConfig.radius * imageAspect * 100;
            const innerScale = Math.max(0.05, 1 - brushConfig.feather);
            const strokeColor = erasing ? '#fb7185' : '#ffffff';
            return (
              <g>
                <ellipse
                  cx={cursorUv[0] * 100}
                  cy={cursorUv[1] * 100}
                  rx={rx}
                  ry={ry}
                  fill={erasing ? 'rgba(251,113,133,0.12)' : 'rgba(255,255,255,0.08)'}
                  stroke={strokeColor}
                  strokeWidth="0.35"
                  strokeDasharray="1.2 0.8"
                />
                <ellipse
                  cx={cursorUv[0] * 100}
                  cy={cursorUv[1] * 100}
                  rx={rx * innerScale}
                  ry={ry * innerScale}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="0.35"
                />
              </g>
            );
          })()}
        </svg>
      )}
      {/* Spot Removal Pins & Connecting Arrows */}
      {mode === 'spot' && (
        <>
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {spots.map((sp) => {
              const sel = sp.id === selectedSpotId;
              const rx = sp.radius * 100;
              const ry = sp.radius * imageAspect * 100;
              return (
                <g key={sp.id}>
                  <line
                    x1={sp.sourceX * 100}
                    y1={sp.sourceY * 100}
                    x2={sp.targetX * 100}
                    y2={sp.targetY * 100}
                    stroke={sel ? '#4a90d9' : 'rgba(255,255,255,0.65)'}
                    strokeWidth="0.4"
                    strokeDasharray="1.2 1.2"
                  />
                  <ellipse
                    cx={sp.targetX * 100}
                    cy={sp.targetY * 100}
                    rx={rx}
                    ry={ry}
                    fill="none"
                    stroke={sel ? '#ffffff' : 'rgba(255,255,255,0.75)'}
                    strokeWidth={sel ? '0.6' : '0.4'}
                  />
                  <ellipse
                    cx={sp.sourceX * 100}
                    cy={sp.sourceY * 100}
                    rx={rx}
                    ry={ry}
                    fill="none"
                    stroke={sel ? '#38bdf8' : 'rgba(180,220,255,0.7)'}
                    strokeWidth="0.4"
                    strokeDasharray="1.5 1"
                  />
                </g>
              );
            })}
          </svg>

          {spots.map((sp) => {
            const sel = sp.id === selectedSpotId;
            return (
              <React.Fragment key={`handles-${sp.id}`}>
                {/* Target Pin */}
                <div
                  style={{
                    left: `${sp.targetX * 100}%`,
                    top: `${sp.targetY * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    onSelectSpot(sp.id);
                    startHandleDrag({ kind: 'spot-target', id: sp.id }, e);
                  }}
                  className={`absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 cursor-move ${
                    sel
                      ? 'bg-lr-accent border-white'
                      : 'bg-black/60 border-white/80'
                  }`}
                  title="Drag target patch"
                />
                {/* Source Pin */}
                <div
                  style={{
                    left: `${sp.sourceX * 100}%`,
                    top: `${sp.sourceY * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    onSelectSpot(sp.id);
                    startHandleDrag({ kind: 'spot-source', id: sp.id }, e);
                  }}
                  className="absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-300 bg-sky-500/50 cursor-move"
                  title="Drag source sample patch"
                />
              </React.Fragment>
            );
          })}
        </>
      )}

      {/* Linear Gradient Interactive Handles */}
      {linearParams && (
        <>
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <line
              x1={linearParams.x1 * 100}
              y1={linearParams.y1 * 100}
              x2={linearParams.x2 * 100}
              y2={linearParams.y2 * 100}
              stroke="#ffffff"
              strokeWidth="0.5"
            />
          </svg>
          <div
            style={{
              left: `${linearParams.x1 * 100}%`,
              top: `${linearParams.y1 * 100}%`,
            }}
            onPointerDown={(e) => startHandleDrag({ kind: 'linear-start' }, e)}
            className="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lr-accent border-2 border-white cursor-move shadow"
            title="Gradient full-strength start"
          />
          <div
            style={{
              left: `${linearParams.x2 * 100}%`,
              top: `${linearParams.y2 * 100}%`,
            }}
            onPointerDown={(e) => startHandleDrag({ kind: 'linear-end' }, e)}
            className="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lr-panel border-2 border-white cursor-move shadow"
            title="Gradient zero-strength end"
          />
        </>
      )}

      {/* Radial Gradient Interactive Ellipse & Handles */}
      {radialParams && (
        <>
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <ellipse
              cx={radialParams.cx * 100}
              cy={radialParams.cy * 100}
              rx={radialParams.rx * 100}
              ry={radialParams.ry * 100}
              fill="none"
              stroke="#ffffff"
              strokeWidth="0.5"
              strokeDasharray="1.5 1.2"
            />
          </svg>
          <div
            style={{
              left: `${radialParams.cx * 100}%`,
              top: `${radialParams.cy * 100}%`,
            }}
            onPointerDown={(e) => startHandleDrag({ kind: 'radial-center' }, e)}
            className="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lr-accent border-2 border-white cursor-move shadow"
            title="Drag radial center"
          />
          <div
            style={{
              left: `${Math.min(0.99, radialParams.cx + radialParams.rx) * 100}%`,
              top: `${radialParams.cy * 100}%`,
            }}
            onPointerDown={(e) => startHandleDrag({ kind: 'radial-rx' }, e)}
            className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-white border border-black cursor-ew-resize shadow"
            title="Resize horizontal radius"
          />
          <div
            style={{
              left: `${radialParams.cx * 100}%`,
              top: `${Math.min(0.99, radialParams.cy + radialParams.ry) * 100}%`,
            }}
            onPointerDown={(e) => startHandleDrag({ kind: 'radial-ry' }, e)}
            className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-white border border-black cursor-ns-resize shadow"
            title="Resize vertical radius"
          />
        </>
      )}
    </div>
  );
};
