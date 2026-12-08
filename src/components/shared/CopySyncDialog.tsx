import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  DEFAULT_COPY_GROUPS,
  EDIT_GROUPS,
  type EditGroupKey,
} from '@/lib/presets';

interface CopySyncDialogProps {
  mode: 'copy' | 'sync';
  sourceFilename: string;
  targetCount?: number;
  onClose: () => void;
  onConfirm: (selectedGroups: EditGroupKey[]) => void;
}

export const CopySyncDialog: React.FC<CopySyncDialogProps> = ({
  mode,
  sourceFilename,
  targetCount = 0,
  onClose,
  onConfirm,
}) => {
  const [selected, setSelected] = useState<Set<EditGroupKey>>(
    () => new Set(DEFAULT_COPY_GROUPS)
  );

  const toggle = (key: EditGroupKey) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'copy' ? 'Copy Edit Settings' : 'Sync Edit Settings'}
    >
      <div className="w-full max-w-md rounded-md bg-lr-panel border border-lr-border shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-lr-border flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {mode === 'copy' ? 'Copy Settings' : 'Sync Settings'}
            </h2>
            <p className="text-[11px] text-lr-muted mt-0.5">
              {mode === 'copy'
                ? `Choose which adjustment groups to copy from ${sourceFilename}`
                : `Sync selected groups from ${sourceFilename} to ${targetCount} other selected photo(s)`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-lr-muted hover:text-white"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-lr-border/60 flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => setSelected(new Set(EDIT_GROUPS.map((g) => g.key)))}
            className="px-2 py-0.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
          >
            Check All
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="px-2 py-0.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
          >
            Check None
          </button>
        </div>

        <div className="p-4 space-y-2 max-h-72 overflow-y-auto">
          {EDIT_GROUPS.map((group) => (
            <label
              key={group.key}
              className="flex items-center gap-2.5 text-xs text-lr-text cursor-pointer hover:text-white"
            >
              <input
                type="checkbox"
                checked={selected.has(group.key)}
                onChange={() => toggle(group.key)}
                className="accent-lr-accent rounded"
              />
              <span>{group.label}</span>
            </label>
          ))}
        </div>

        <div className="px-4 py-3 border-t border-lr-border flex items-center justify-end gap-2 bg-lr-canvas/50">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-xs text-lr-text"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selected.size === 0}
            onClick={() => {
              onConfirm(Array.from(selected));
              onClose();
            }}
            className="px-3 py-1.5 rounded bg-lr-accent hover:bg-lr-accentHover disabled:opacity-40 text-xs font-medium text-white"
          >
            {mode === 'copy' ? 'Copy' : 'Synchronize'}
          </button>
        </div>
      </div>
    </div>
  );
};
