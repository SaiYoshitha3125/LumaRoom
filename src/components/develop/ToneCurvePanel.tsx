import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import {
  buildMonotoneSpline,
  evaluateParametricCurve,
  sampleMonotoneSpline,
} from '@/lib/curveSpline';
import type { CurvePoint, EditSettings } from '@/types/models';

type CurveChannel = 'rgb' | 'red' | 'green' | 'blue';

interface ToneCurvePanelProps {
  settings: EditSettings;
  onDragStart: () => void;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
  onCommit: () => void;
}

const CHANNEL_META: Record<
  CurveChannel,
  { label: string; stroke: string; dot: string }
> = {
  rgb: { label: 'RGB', stroke: '#e5e5e5', dot: '#ffffff' },
  red: { label: 'R', stroke: '#ef4444', dot: '#f87171' },
  green: { label: 'G', stroke: '#22c55e', dot: '#4ade80' },
  blue: { label: 'B', stroke: '#3b82f6', dot: '#60a5fa' },
};

const GRAPH_SIZE = 200;

export const ToneCurvePanel: React.FC<ToneCurvePanelProps> = ({
  settings,
  onDragStart,
  onMutate,
  onCommit,
}) => {
  const [open, setOpen] = useState(true);
  const [channel, setChannel] = useState<CurveChannel>('rgb');
  const [draggingPointIdx, setDraggingPointIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const isParametric = settings.toneCurveMode === 'parametric';
  const activePoints = settings.pointCurves[channel];

  // Build SVG polyline path for the currently visible curve
  const curvePath = useMemo(() => {
    const spline = buildMonotoneSpline(activePoints);
    const segments: string[] = [];
    const steps = 64;

    for (let i = 0; i <= steps; i += 1) {
      const x = i / steps;
      const y =
        isParametric && channel === 'rgb'
          ? evaluateParametricCurve(settings.parametricCurve, x)
          : sampleMonotoneSpline(spline, x);
      const sx = (x * GRAPH_SIZE).toFixed(1);
      const sy = ((1 - y) * GRAPH_SIZE).toFixed(1);
      segments.push(`${i === 0 ? 'M' : 'L'}${sx},${sy}`);
    }
    return segments.join(' ');
  }, [activePoints, isParametric, channel, settings.parametricCurve]);

  const toNormalized = (e: React.PointerEvent<SVGSVGElement>): CurvePoint => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(
      0,
      Math.min(1, 1 - (e.clientY - rect.top) / rect.height)
    );
    return { x, y };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isParametric) return;
    const pt = toNormalized(e);

    // Hit-test existing control points first
    const hitIdx = activePoints.findIndex(
      (p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 0.065
    );

    if (hitIdx !== -1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingPointIdx(hitIdx);
      onDragStart();
      return;
    }

    // Otherwise insert a new knot sorted by x (max 12 points per channel)
    if (activePoints.length >= 12) return;
    const nextPts = [...activePoints, pt].sort((a, b) => a.x - b.x);
    const insertedIdx = nextPts.indexOf(pt);

    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingPointIdx(insertedIdx);
    onDragStart();
    onMutate((draft) => {
      draft.pointCurves[channel] = nextPts;
    }, false);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingPointIdx === null || isParametric) return;
    const pt = toNormalized(e);

    onMutate((draft) => {
      const pts = draft.pointCurves[channel];
      const idx = draggingPointIdx;
      if (idx < 0 || idx >= pts.length) return;

      // Keep leftmost & rightmost knots anchored at x=0 and x=1 (y can still move for matte fades!)
      if (idx === 0) {
        pts[0] = { x: 0, y: pt.y };
      } else if (idx === pts.length - 1) {
        pts[idx] = { x: 1, y: pt.y };
      } else {
        const minX = pts[idx - 1].x + 0.02;
        const maxX = pts[idx + 1].x - 0.02;
        pts[idx] = {
          x: Math.max(minX, Math.min(maxX, pt.x)),
          y: pt.y,
        };
      }
    }, false);
  };

  const handleSvgPointerUp = () => {
    if (draggingPointIdx === null) return;
    setDraggingPointIdx(null);
    onCommit();
  };

  const handleDeletePoint = (idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    // Endpoints (0 and last) cannot be deleted
    if (idx <= 0 || idx >= activePoints.length - 1) return;
    onMutate((draft) => {
      draft.pointCurves[channel].splice(idx, 1);
    }, true);
  };

  const handleReset = () => {
    onMutate((draft) => {
      draft.parametricCurve = {
        highlights: 0,
        lights: 0,
        darks: 0,
        shadows: 0,
      };
      draft.pointCurves = {
        rgb: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        red: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        green: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        blue: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      };
    }, true);
  };

  return (
    <section className="border-b border-lr-border select-none">
      {/* Header */}
      <div className="px-3 py-2 flex items-center justify-between bg-lr-panel hover:bg-lr-surface/40">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-lr-text"
          aria-expanded={open}
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-lr-muted" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-lr-muted" />
          )}
          <span>Tone Curve</span>
        </button>

        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white transition-colors"
          aria-label="Reset Tone Curve"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-3">
          {/* Mode Switcher: Parametric vs Point Curve */}
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex bg-lr-canvas border border-lr-border rounded p-0.5 text-[11px]"
              role="group"
              aria-label="Tone curve mode"
            >
              <button
                type="button"
                onClick={() => {
                  setChannel('rgb');
                  onMutate((d) => {
                    d.toneCurveMode = 'parametric';
                  }, true);
                }}
                className={`px-2 py-0.5 rounded ${
                  isParametric
                    ? 'bg-lr-elevated text-white'
                    : 'text-lr-muted hover:text-lr-text'
                }`}
              >
                Parametric
              </button>
              <button
                type="button"
                onClick={() =>
                  onMutate((d) => {
                    d.toneCurveMode = 'point';
                  }, true)
                }
                className={`px-2 py-0.5 rounded ${
                  !isParametric
                    ? 'bg-lr-elevated text-white'
                    : 'text-lr-muted hover:text-lr-text'
                }`}
              >
                Point Curve
              </button>
            </div>

            {/* Channel Tabs (Point Curve mode) */}
            {!isParametric && (
              <div className="flex gap-1" role="group" aria-label="Curve channel">
                {(['rgb', 'red', 'green', 'blue'] as CurveChannel[]).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChannel(ch)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                      channel === ch
                        ? 'bg-lr-elevated border-white/60 text-white'
                        : 'bg-lr-canvas border-lr-border text-lr-muted hover:text-lr-text'
                    }`}
                  >
                    {CHANNEL_META[ch].label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Interactive SVG Curve Graph */}
          <div className="rounded border border-lr-border bg-[#121212] p-1">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${GRAPH_SIZE} ${GRAPH_SIZE}`}
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
              className={`w-full aspect-square touch-none block ${
                isParametric ? 'cursor-default' : 'cursor-crosshair'
              }`}
              aria-label="Interactive tone curve graph"
            >
              {/* 4x4 Grid */}
              {[0.25, 0.5, 0.75].map((f) => (
                <g key={f}>
                  <line
                    x1={f * GRAPH_SIZE}
                    y1={0}
                    x2={f * GRAPH_SIZE}
                    y2={GRAPH_SIZE}
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="1"
                  />
                  <line
                    x1={0}
                    y1={f * GRAPH_SIZE}
                    x2={GRAPH_SIZE}
                    y2={f * GRAPH_SIZE}
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="1"
                  />
                </g>
              ))}

              {/* Identity Diagonal */}
              <line
                x1={0}
                y1={GRAPH_SIZE}
                x2={GRAPH_SIZE}
                y2={0}
                stroke="rgba(255,255,255,0.18)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />

              {/* Rendered Monotone Spline / Parametric Path */}
              <path
                d={curvePath}
                fill="none"
                stroke={CHANNEL_META[channel].stroke}
                strokeWidth="2"
                strokeLinecap="round"
              />

              {/* Draggable Control Points */}
              {!isParametric &&
                activePoints.map((pt, idx) => (
                  <circle
                    key={`${idx}-${pt.x.toFixed(3)}`}
                    cx={pt.x * GRAPH_SIZE}
                    cy={(1 - pt.y) * GRAPH_SIZE}
                    r={draggingPointIdx === idx ? 5.5 : 4.5}
                    fill={CHANNEL_META[channel].dot}
                    stroke="#121212"
                    strokeWidth="1.5"
                    onDoubleClick={(e) => handleDeletePoint(idx, e)}
                    className="cursor-grab active:cursor-grabbing"
                  />
                ))}
            </svg>
          </div>

          {isParametric ? (
            <div className="space-y-2">
              <EditSlider
                label="Highlights"
                value={settings.parametricCurve.highlights}
                min={-100}
                max={100}
                onDragStart={onDragStart}
                onChange={(v) =>
                  onMutate((d) => {
                    d.parametricCurve.highlights = v;
                  }, false)
                }
                onCommit={() => onCommit()}
              />
              <EditSlider
                label="Lights"
                value={settings.parametricCurve.lights}
                min={-100}
                max={100}
                onDragStart={onDragStart}
                onChange={(v) =>
                  onMutate((d) => {
                    d.parametricCurve.lights = v;
                  }, false)
                }
                onCommit={() => onCommit()}
              />
              <EditSlider
                label="Darks"
                value={settings.parametricCurve.darks}
                min={-100}
                max={100}
                onDragStart={onDragStart}
                onChange={(v) =>
                  onMutate((d) => {
                    d.parametricCurve.darks = v;
                  }, false)
                }
                onCommit={() => onCommit()}
              />
              <EditSlider
                label="Shadows"
                value={settings.parametricCurve.shadows}
                min={-100}
                max={100}
                onDragStart={onDragStart}
                onChange={(v) =>
                  onMutate((d) => {
                    d.parametricCurve.shadows = v;
                  }, false)
                }
                onCommit={() => onCommit()}
              />
            </div>
          ) : (
            <p className="text-[10px] text-lr-muted leading-relaxed">
              Click on the curve to add a point, drag to shape (monotone spline
              prevents overshoot), or double-click a point to delete it.
            </p>
          )}
        </div>
      )}
    </section>
  );
};
