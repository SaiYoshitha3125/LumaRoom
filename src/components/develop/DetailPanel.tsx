import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { EditSettings } from '@/types/models';

interface DetailPanelProps {
  settings: EditSettings;
  onDragStart: () => void;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
  onCommit: () => void;
}

export const DetailPanel: React.FC<DetailPanelProps> = ({
  settings,
  onDragStart,
  onMutate,
  onCommit,
}) => {
  const [open, setOpen] = useState(false);
  const d = settings.detail;

  const handleReset = () => {
    onMutate((draft) => {
      draft.detail = {
        sharpenAmount: 0,
        sharpenRadius: 1.0,
        sharpenDetail: 25,
        sharpenMasking: 0,
        noiseLuminance: 0,
        noiseColor: 0,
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
          <span>Detail</span>
        </button>

        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white transition-colors"
          aria-label="Reset Detail panel"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-4">
          {/* Sharpening */}
          <div className="space-y-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Sharpening
            </span>

            <EditSlider
              label="Amount"
              value={d.sharpenAmount}
              min={0}
              max={150}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((draft) => {
                  draft.detail.sharpenAmount = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Radius"
              value={d.sharpenRadius}
              min={0.5}
              max={3.0}
              step={0.1}
              defaultValue={1.0}
              formatValue={(v) => `${v.toFixed(1)} px`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((draft) => {
                  draft.detail.sharpenRadius = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Detail"
              value={d.sharpenDetail}
              min={0}
              max={100}
              defaultValue={25}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((draft) => {
                  draft.detail.sharpenDetail = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Masking"
              value={d.sharpenMasking}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((draft) => {
                  draft.detail.sharpenMasking = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />
          </div>

          {/* Noise Reduction */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Noise Reduction (Bilateral)
            </span>

            <EditSlider
              label="Luminance"
              value={d.noiseLuminance}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((draft) => {
                  draft.detail.noiseLuminance = v;
                }, false)
              }
              onCommit={() => onCommit()}
            />

            <EditSlider
              label="Color"
              value={d.noiseColor}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}`}
              onDragStart={onDragStart}
              onChange={(v) =>
                onMutate((draft) => {
                  draft.detail.noiseColor = v;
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
