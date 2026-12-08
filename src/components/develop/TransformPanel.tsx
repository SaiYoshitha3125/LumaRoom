import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Compass, RotateCcw, Trash2 } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { EditSettings } from '@/types/models';

interface TransformPanelProps {
  settings: EditSettings;
  guidedActive: boolean;
  onToggleGuided: () => void;
  onClearGuides: () => void;
  onDragStart: () => void;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
  onCommit: () => void;
}

export const TransformPanel: React.FC<TransformPanelProps> = ({
  settings,
  guidedActive,
  onToggleGuided,
  onClearGuides,
  onDragStart,
  onMutate,
  onCommit,
}) => {
  const [open, setOpen] = useState(false);
  const tr = settings.transform;

  const handleReset = () => {
    onMutate((draft) => {
      draft.transform = {
        vertical: 0,
        horizontal: 0,
        rotate: 0,
        aspect: 0,
        scale: 100,
        guidedLines: [],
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
          <span>Transform</span>
        </button>

        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white transition-colors"
          aria-label="Reset Transform panel"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-3">
          {/* Guided Upright Controls */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={onToggleGuided}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1 rounded text-[11px] border transition-colors ${
                guidedActive
                  ? 'bg-lr-accent border-lr-accent text-white'
                  : 'bg-lr-canvas border-lr-border text-lr-text hover:bg-lr-surface'
              }`}
              aria-pressed={guidedActive}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>
                {guidedActive
                  ? `Guided (${tr.guidedLines.length}/4)`
                  : 'Guided Upright'}
              </span>
            </button>

            {tr.guidedLines.length > 0 && (
              <button
                type="button"
                onClick={onClearGuides}
                className="p-1.5 rounded bg-lr-canvas border border-lr-border text-lr-muted hover:text-rose-400"
                title="Clear upright guide lines"
                aria-label="Clear guide lines"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="space-y-2">
            <EditSlider
              label="Vertical"
              value={tr.vertical}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.transform.vertical = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Horizontal"
              value={tr.horizontal}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.transform.horizontal = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Rotate"
              value={tr.rotate}
              min={-10}
              max={10}
              step={0.1}
              formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.transform.rotate = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Aspect"
              value={tr.aspect}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.transform.aspect = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Scale"
              value={tr.scale}
              min={50}
              max={150}
              defaultValue={100}
              formatValue={(v) => `${v}%`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((d) => {
                  d.transform.scale = v;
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
