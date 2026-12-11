import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { EditSettings } from '@/types/models';

interface EffectsPanelProps {
  settings: EditSettings;
  onDragStart: () => void;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
  onCommit: () => void;
}

export const EffectsPanel: React.FC<EffectsPanelProps> = ({
  settings,
  onDragStart,
  onMutate,
  onCommit,
}) => {
  const [open, setOpen] = useState(false);
  const fx = settings.effects;

  const handleReset = () => {
    onMutate((draft) => {
      draft.effects = {
        vignetteAmount: 0,
        vignetteMidpoint: 50,
        vignetteRoundness: 0,
        vignetteFeather: 50,
        grainAmount: 0,
        grainSize: 25,
        grainRoughness: 50,
        halationAmount: 0,
        bloomAmount: 0,
      };
    }, true);
  };

  return (
    <section className="border-b border-lr-border select-none">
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
          <span>Effects</span>
        </button>

        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white transition-colors"
          aria-label="Reset Effects panel"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-4">
          {/* Post-Crop Vignette */}
          <div className="space-y-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Post-Crop Vignette
            </span>

            <EditSlider
              label="Amount"
              value={fx.vignetteAmount}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.vignetteAmount = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Midpoint"
              value={fx.vignetteMidpoint}
              min={0}
              max={100}
              defaultValue={50}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.vignetteMidpoint = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Roundness"
              value={fx.vignetteRoundness}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.vignetteRoundness = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Feather"
              value={fx.vignetteFeather}
              min={0}
              max={100}
              defaultValue={50}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.vignetteFeather = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />
          </div>

          {/* Film Grain */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Grain
            </span>

            <EditSlider
              label="Amount"
              value={fx.grainAmount}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.grainAmount = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Size"
              value={fx.grainSize}
              min={0}
              max={100}
              defaultValue={25}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.grainSize = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Roughness"
              value={fx.grainRoughness}
              min={0}
              max={100}
              defaultValue={50}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.grainRoughness = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />
          </div>

          {/* Cinema Film Emulation (Halation & Pro-Mist Bloom) */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Cinema Film Glow
            </span>

            <EditSlider
              label="Halation"
              value={fx.halationAmount ?? 0}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.halationAmount = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Pro-Mist Bloom"
              value={fx.bloomAmount ?? 0}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.effects.bloomAmount = v;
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
