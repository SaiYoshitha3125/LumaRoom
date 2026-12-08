import React from 'react';
import { Check, Trash2 } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { SpotRemovalItem } from '@/types/models';

export interface SpotToolBrush {
  mode: 'heal' | 'clone';
  radius: number;
  feather: number;
  opacity: number;
}

interface SpotRemovalPanelProps {
  spots: SpotRemovalItem[];
  selectedSpotId: string | null;
  brush: SpotToolBrush;
  onChangeBrush: (next: SpotToolBrush) => void;
  onSelectSpot: (id: string | null) => void;
  onUpdateSpot: (
    id: string,
    patch: Partial<SpotRemovalItem>,
    persist: boolean
  ) => void;
  onDeleteSpot: (id: string) => void;
  onClearAll: () => void;
  onDragStart: () => void;
  onDone: () => void;
}

export const SpotRemovalPanel: React.FC<SpotRemovalPanelProps> = ({
  spots,
  selectedSpotId,
  brush,
  onChangeBrush,
  onSelectSpot,
  onUpdateSpot,
  onDeleteSpot,
  onClearAll,
  onDragStart,
  onDone,
}) => {
  const activeSpot = spots.find((s) => s.id === selectedSpotId) ?? null;

  const currentMode = activeSpot ? activeSpot.mode : brush.mode;
  const currentRadius = activeSpot ? activeSpot.radius : brush.radius;
  const currentFeather = activeSpot ? activeSpot.feather : brush.feather;
  const currentOpacity = activeSpot ? activeSpot.opacity : brush.opacity;

  const setField = <K extends keyof SpotToolBrush>(
    key: K,
    val: SpotToolBrush[K],
    persist: boolean
  ) => {
    onChangeBrush({ ...brush, [key]: val });
    if (activeSpot) {
      onUpdateSpot(activeSpot.id, { [key]: val }, persist);
    }
  };

  return (
    <section className="p-3 border-b border-lr-accent/60 bg-lr-surface/50 space-y-3 select-none">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-lr-accent">
          Spot Removal ({spots.length})
        </span>
        <div className="flex items-center gap-1.5">
          {spots.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="text-[11px] text-rose-400 hover:text-rose-300"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onDone}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-lr-accent hover:bg-lr-accentHover text-white text-[11px] font-medium"
          >
            <Check className="w-3 h-3" />
            <span>Done</span>
          </button>
        </div>
      </div>

      {/* Heal vs Clone */}
      <div className="grid grid-cols-2 bg-lr-canvas border border-lr-border rounded p-0.5 text-xs">
        {(['heal', 'clone'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setField('mode', m, true)}
            className={`py-1 rounded capitalize transition-colors ${
              currentMode === m
                ? 'bg-lr-elevated text-white font-medium'
                : 'text-lr-muted hover:text-lr-text'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      {/* Size / Feather / Opacity */}
      <div className="space-y-2">
        <EditSlider
          label="Size"
          value={Math.round(currentRadius * 1000)}
          min={6}
          max={150}
          defaultValue={35}
          formatValue={(v) => `${v}`}
          onDragStart={onDragStart}
          onChange={(v) => setField('radius', v / 1000, false)}
          onCommit={(v) => setField('radius', v / 1000, true)}
        />
        <EditSlider
          label="Feather"
          value={Math.round(currentFeather * 100)}
          min={5}
          max={100}
          defaultValue={50}
          formatValue={(v) => `${v}%`}
          onDragStart={onDragStart}
          onChange={(v) => setField('feather', v / 100, false)}
          onCommit={(v) => setField('feather', v / 100, true)}
        />
        <EditSlider
          label="Opacity"
          value={Math.round(currentOpacity * 100)}
          min={10}
          max={100}
          defaultValue={100}
          formatValue={(v) => `${v}%`}
          onDragStart={onDragStart}
          onChange={(v) => setField('opacity', v / 100, false)}
          onCommit={(v) => setField('opacity', v / 100, true)}
        />
      </div>

      <p className="text-[10px] text-lr-muted leading-relaxed">
        Click any blemish on the photo to heal or clone. Drag the solid circle
        (target) or dashed circle (source) to refine.
      </p>

      {spots.length > 0 && (
        <div className="space-y-1 max-h-28 overflow-y-auto pt-1 border-t border-lr-border/60">
          {spots.map((sp, idx) => (
            <div
              key={sp.id}
              className={`flex items-center justify-between px-2 py-1 rounded text-xs ${
                selectedSpotId === sp.id
                  ? 'bg-lr-elevated text-white border border-lr-accent/60'
                  : 'text-lr-text/85 hover:bg-lr-surface'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectSpot(sp.id)}
                className="flex-1 text-left truncate"
              >
                Spot #{idx + 1} · {sp.mode === 'heal' ? 'Heal' : 'Clone'}
              </button>
              <button
                type="button"
                onClick={() => onDeleteSpot(sp.id)}
                className="p-0.5 text-lr-muted hover:text-rose-400"
                aria-label={`Delete spot ${idx + 1}`}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
