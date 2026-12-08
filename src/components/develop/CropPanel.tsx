import React from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import { ASPECT_RATIO_PRESETS, fitCropToAspectRatio } from '@/lib/geometryMath';
import type { CropSettings } from '@/types/models';

export type CropGridOverlay = 'thirds' | 'golden' | 'diagonal' | 'none';

interface CropPanelProps {
  crop: CropSettings;
  imageWidth: number;
  imageHeight: number;
  gridOverlay: CropGridOverlay;
  onChangeGridOverlay: (overlay: CropGridOverlay) => void;
  onDragStart: () => void;
  onChangeCrop: (next: CropSettings, persist: boolean) => void;
  onDone: () => void;
}

export const CropPanel: React.FC<CropPanelProps> = ({
  crop,
  imageWidth,
  imageHeight,
  gridOverlay,
  onChangeGridOverlay,
  onDragStart,
  onChangeCrop,
  onDone,
}) => {
  const handleResetCrop = () => {
    onChangeCrop(
      {
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        angle: 0,
        aspectRatio: 'original',
      },
      true
    );
  };

  return (
    <section className="p-3 border-b border-lr-accent/60 bg-lr-surface/50 space-y-3 select-none">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-lr-accent">
          Crop &amp; Straighten
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleResetCrop}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-lr-muted hover:text-white"
            title="Reset crop and angle"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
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

      {/* Aspect Ratio Presets */}
      <div>
        <label
          htmlFor="crop-aspect"
          className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted mb-1"
        >
          Aspect Ratio
        </label>
        <select
          id="crop-aspect"
          value={crop.aspectRatio}
          onChange={(e) => {
            const fitted = fitCropToAspectRatio(
              crop,
              e.target.value,
              imageWidth,
              imageHeight
            );
            onChangeCrop(fitted, true);
          }}
          className="w-full bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
        >
          {ASPECT_RATIO_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {/* Straighten Angle Slider */}
      <EditSlider
        label="Angle"
        value={crop.angle}
        min={-45}
        max={45}
        step={0.1}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`}
        onDragStart={onDragStart}
        onChange={(angle) => onChangeCrop({ ...crop, angle }, false)}
        onCommit={(angle) => onChangeCrop({ ...crop, angle }, true)}
      />

      {/* Composition Grid Overlay */}
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted mb-1">
          Overlay (O to cycle)
        </span>
        <div className="grid grid-cols-4 gap-1 text-[10px]">
          {(
            [
              ['thirds', 'Thirds'],
              ['golden', 'Golden'],
              ['diagonal', 'Diag'],
              ['none', 'Off'],
            ] as Array<[CropGridOverlay, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeGridOverlay(id)}
              className={`py-1 rounded border transition-colors ${
                gridOverlay === id
                  ? 'bg-lr-elevated border-white/60 text-white'
                  : 'bg-lr-canvas border-lr-border text-lr-muted hover:text-lr-text'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
