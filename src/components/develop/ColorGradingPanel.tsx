import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { ColorWheelValue, EditSettings } from '@/types/models';

type WheelKey = 'shadows' | 'midtones' | 'highlights' | 'global';

interface ColorGradingPanelProps {
  settings: EditSettings;
  onDragStart: () => void;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
  onCommit: () => void;
}

const WHEEL_LABELS: Record<WheelKey, string> = {
  shadows: 'Shadows',
  midtones: 'Midtones',
  highlights: 'Highlights',
  global: 'Global',
};

interface ColorWheelControlProps {
  label: string;
  value: ColorWheelValue;
  onDragStart: () => void;
  onChange: (next: ColorWheelValue) => void;
  onCommit: () => void;
  onReset: () => void;
}

const ColorWheelControl: React.FC<ColorWheelControlProps> = ({
  label,
  value,
  onDragStart,
  onChange,
  onCommit,
  onReset,
}) => {
  const wheelRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = wheelRef.current!.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width / 2;

    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.min(radius, Math.hypot(dx, dy));

    // Angle in degrees where 0° = right (Red), increasing clockwise to match conic-gradient
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle < 0) angle += 360;

    const saturation = Math.round((dist / radius) * 100);
    const hue = Math.round(angle) % 360;

    onChange({ ...value, hue, saturation });
  };

  // Convert polar (hue, saturation) -> CSS % coordinates for the draggable puck
  const rad = (value.hue * Math.PI) / 180;
  const rPct = (value.saturation / 100) * 50;
  const puckLeft = 50 + Math.cos(rad) * rPct;
  const puckTop = 50 + Math.sin(rad) * rPct;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-lr-text font-medium">{label}</span>
        <span className="font-mono text-[10px] text-lr-muted">
          H:{value.hue}° · S:{value.saturation}%
        </span>
      </div>

      {/* 2D Polar Color Wheel */}
      <div className="flex justify-center">
        <div
          ref={wheelRef}
          role="slider"
          aria-label={`${label} color wheel`}
          aria-valuetext={`Hue ${value.hue} degrees, Saturation ${value.saturation} percent`}
          tabIndex={0}
          onDoubleClick={onReset}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            onDragStart();
            updateFromPointer(e);
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            updateFromPointer(e);
          }}
          onPointerUp={() => {
            if (!dragging) return;
            setDragging(false);
            onCommit();
          }}
          onPointerCancel={() => {
            if (!dragging) return;
            setDragging(false);
            onCommit();
          }}
          style={{
            background:
              'radial-gradient(circle, #808080 0%, rgba(128,128,128,0) 72%), conic-gradient(from 90deg, #ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff2d55, #ff3b30)',
          }}
          className="relative w-36 h-36 rounded-full border border-lr-border shadow-inner cursor-crosshair touch-none"
          title="Drag to tint; double-click to reset"
        >
          {/* Center Neutral Crosshair */}
          <div className="absolute left-1/2 top-1/2 w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/40 pointer-events-none" />

          {/* Draggable Tint Puck */}
          <div
            style={{ left: `${puckLeft}%`, top: `${puckTop}%` }}
            className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/40 shadow pointer-events-none"
          />
        </div>
      </div>

      {/* Per-Wheel Luminance Slider */}
      <EditSlider
        label="Luminance"
        value={value.luminance}
        min={-100}
        max={100}
        onDragStart={onDragStart}
        onChange={(luminance) => onChange({ ...value, luminance })}
        onCommit={() => onCommit()}
      />
    </div>
  );
};

export const ColorGradingPanel: React.FC<ColorGradingPanelProps> = ({
  settings,
  onDragStart,
  onMutate,
  onCommit,
}) => {
  const [open, setOpen] = useState(false);
  const [activeWheel, setActiveWheel] = useState<WheelKey>('shadows');

  const cg = settings.colorGrading;

  const handleResetAll = () => {
    onMutate((d) => {
      d.colorGrading = {
        shadows: { hue: 0, saturation: 0, luminance: 0 },
        midtones: { hue: 0, saturation: 0, luminance: 0 },
        highlights: { hue: 0, saturation: 0, luminance: 0 },
        global: { hue: 0, saturation: 0, luminance: 0 },
        blending: 50,
        balance: 0,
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
          <span>Color Grading</span>
        </button>

        <button
          type="button"
          onClick={handleResetAll}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white transition-colors"
          aria-label="Reset Color Grading"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-3">
          {/* Wheel Selector Tabs */}
          <div
            className="grid grid-cols-4 bg-lr-canvas border border-lr-border rounded p-0.5 text-[10px]"
            role="tablist"
          >
            {(['shadows', 'midtones', 'highlights', 'global'] as WheelKey[]).map(
              (wk) => {
                const modified =
                  cg[wk].saturation > 0 || cg[wk].luminance !== 0;
                return (
                  <button
                    key={wk}
                    type="button"
                    role="tab"
                    aria-selected={activeWheel === wk}
                    onClick={() => setActiveWheel(wk)}
                    className={`py-1 rounded transition-colors relative ${
                      activeWheel === wk
                        ? 'bg-lr-elevated text-white font-medium'
                        : 'text-lr-muted hover:text-lr-text'
                    }`}
                  >
                    {wk === 'highlights'
                      ? 'Highs'
                      : wk === 'midtones'
                        ? 'Mids'
                        : WHEEL_LABELS[wk]}
                    {modified && (
                      <span className="inline-block w-1 h-1 rounded-full bg-lr-accent ml-1 align-middle" />
                    )}
                  </button>
                );
              }
            )}
          </div>

          <ColorWheelControl
            label={WHEEL_LABELS[activeWheel]}
            value={cg[activeWheel]}
            onDragStart={onDragStart}
            onChange={(next) =>
              onMutate((d) => {
                d.colorGrading[activeWheel] = next;
              }, false)
            }
            onCommit={() => onCommit()}
            onReset={() =>
              onMutate((d) => {
                d.colorGrading[activeWheel] = {
                  hue: 0,
                  saturation: 0,
                  luminance: 0,
                };
              }, true)
            }
          />

          {/* Blending & Balance Sliders */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <EditSlider
              label="Blending"
              value={cg.blending}
              min={0}
              max={100}
              defaultValue={50}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.colorGrading.blending = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Balance"
              value={cg.balance}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.colorGrading.balance = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />
          </div>
        </div>
      )}
    </section>
  );
};
