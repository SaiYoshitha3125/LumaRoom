import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Crosshair, RotateCcw } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import { HSL_BAND_ORDER } from '@/lib/curveSpline';
import type { EditSettings, HslBand } from '@/types/models';

export type HslChannelMode = 'hue' | 'saturation' | 'luminance';

interface HslPanelProps {
  settings: EditSettings;
  tatMode: HslChannelMode | null;
  onToggleTat: (mode: HslChannelMode) => void;
  onDragStart: () => void;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
  onCommit: () => void;
}

const BAND_UI: Record<HslBand, { label: string; dot: string }> = {
  red: { label: 'Red', dot: '#ef4444' },
  orange: { label: 'Orange', dot: '#f97316' },
  yellow: { label: 'Yellow', dot: '#eab308' },
  green: { label: 'Green', dot: '#22c55e' },
  aqua: { label: 'Aqua', dot: '#06b6d4' },
  blue: { label: 'Blue', dot: '#3b82f6' },
  purple: { label: 'Purple', dot: '#8b5cf6' },
  magenta: { label: 'Magenta', dot: '#ec4899' },
};

export const HslPanel: React.FC<HslPanelProps> = ({
  settings,
  tatMode,
  onToggleTat,
  onDragStart,
  onMutate,
  onCommit,
}) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<HslChannelMode>('saturation');

  const isTatActive = tatMode === tab;

  const handleReset = () => {
    onMutate((draft) => {
      for (const band of HSL_BAND_ORDER) {
        draft.hsl.hue[band] = 0;
        draft.hsl.saturation[band] = 0;
        draft.hsl.luminance[band] = 0;
      }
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
          <span>HSL / Color</span>
        </button>

        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white transition-colors"
          aria-label="Reset HSL panel"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-3">
          {/* Sub-tabs + Targeted Adjustment Tool */}
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex bg-lr-canvas border border-lr-border rounded p-0.5 text-[11px]"
              role="tablist"
            >
              {(['hue', 'saturation', 'luminance'] as HslChannelMode[]).map(
                (m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={tab === m}
                    onClick={() => setTab(m)}
                    className={`px-2 py-0.5 rounded capitalize ${
                      tab === m
                        ? 'bg-lr-elevated text-white'
                        : 'text-lr-muted hover:text-lr-text'
                    }`}
                  >
                    {m === 'saturation' ? 'Sat' : m === 'luminance' ? 'Lum' : 'Hue'}
                  </button>
                )
              )}
            </div>

            <button
              type="button"
              onClick={() => onToggleTat(tab)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border transition-colors ${
                isTatActive
                  ? 'bg-lr-accent border-lr-accent text-white'
                  : 'bg-lr-canvas border-lr-border text-lr-text hover:bg-lr-surface'
              }`}
              title={`Targeted Adjustment Tool: drag vertically on the photo to adjust ${tab}`}
              aria-pressed={isTatActive}
            >
              <Crosshair className="w-3 h-3" />
              <span>Target</span>
            </button>
          </div>

          {/* 8 Colour Band Sliders */}
          <div className="space-y-2">
            {HSL_BAND_ORDER.map((band) => (
              <div key={band} className="flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 mt-3"
                  style={{ backgroundColor: BAND_UI[band].dot }}
                  aria-hidden="true"
                />
                <div className="flex-1">
                  <EditSlider
                    label={BAND_UI[band].label}
                    value={settings.hsl[tab][band]}
                    min={-100}
                    max={100}
                    onDragStart={onDragStart}
                    onChange={(val) =>
                      onMutate((d) => {
                        d.hsl[tab][band] = val;
                      }, false)
                    }
                    onCommit={() => onCommit()}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
