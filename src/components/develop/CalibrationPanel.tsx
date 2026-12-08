import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { CAMERA_PROFILES } from '@/lib/geometryMath';
import type { CameraProfile, EditSettings } from '@/types/models';

interface CalibrationPanelProps {
  settings: EditSettings;
  onMutate: (recipe: (draft: EditSettings) => void, persist: boolean) => void;
}

const PROFILE_OPTIONS: CameraProfile[] = [
  'Standard',
  'Neutral',
  'Vivid',
  'Landscape',
  'Portrait',
];

export const CalibrationPanel: React.FC<CalibrationPanelProps> = ({
  settings,
  onMutate,
}) => {
  const [open, setOpen] = useState(false);
  const current = settings.calibration.profile;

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
          <span>Calibration</span>
        </button>
        <span className="text-[10px] font-mono text-lr-muted">{current}</span>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2">
          <label
            htmlFor="camera-profile-select"
            className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted"
          >
            Camera Profile
          </label>
          <select
            id="camera-profile-select"
            value={current}
            onChange={(e) =>
              onMutate((d) => {
                d.calibration.profile = e.target.value as CameraProfile;
              }, true)
            }
            className="w-full bg-lr-canvas border border-lr-border rounded px-2 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
          >
            {PROFILE_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-lr-muted leading-relaxed">
            {CAMERA_PROFILES[current].description}
          </p>
        </div>
      )}
    </section>
  );
};
