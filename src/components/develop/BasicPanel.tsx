import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Pipette, RotateCcw, Wand2 } from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { EditSettings } from '@/types/models';

interface BasicPanelProps {
  settings: EditSettings;
  eyedropperActive: boolean;
  onToggleEyedropper: () => void;
  onAutoTone: () => void;
  canAutoTone: boolean;
  onChange: (patch: Partial<EditSettings>) => void;
  onDragStart: () => void;
  onCommit: (patch?: Partial<EditSettings>) => void;
  onResetBasic: () => void;
}

export const BasicPanel: React.FC<BasicPanelProps> = ({
  settings,
  eyedropperActive,
  onToggleEyedropper,
  onAutoTone,
  canAutoTone,
  onChange,
  onDragStart,
  onCommit,
  onResetBasic,
}) => {
  const [open, setOpen] = useState(true);

  const isBasicModified =
    settings.temperature !== 0 ||
    settings.tint !== 0 ||
    settings.exposure !== 0 ||
    settings.contrast !== 0 ||
    settings.highlights !== 0 ||
    settings.shadows !== 0 ||
    settings.whites !== 0 ||
    settings.blacks !== 0 ||
    settings.texture !== 0 ||
    settings.clarity !== 0 ||
    settings.dehaze !== 0 ||
    settings.vibrance !== 0 ||
    settings.saturation !== 0;

  return (
    <section className="border-b border-lr-border">
      {/* Collapsible Header */}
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
          <span>Basic</span>
        </button>

        <button
          type="button"
          onClick={onResetBasic}
          disabled={!isBasicModified}
          className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white disabled:opacity-35 transition-colors"
          title="Reset Basic panel sliders"
          aria-label="Reset Basic panel"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-4">
          {/* White Balance */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
                White Balance
              </span>
              <button
                type="button"
                onClick={onToggleEyedropper}
                className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border transition-colors ${
                  eyedropperActive
                    ? 'bg-lr-accent border-lr-accent text-white'
                    : 'bg-lr-canvas border-lr-border text-lr-text hover:bg-lr-surface'
                }`}
                title="White Balance Selector (W)"
                aria-label="White Balance Eyedropper"
                aria-pressed={eyedropperActive}
              >
                <Pipette className="w-3 h-3" />
                <span>{eyedropperActive ? 'Click Grey' : 'Eyedropper (W)'}</span>
              </button>
            </div>

            <EditSlider
              label="Temp"
              value={settings.temperature}
              min={-100}
              max={100}
              trackGradient="linear-gradient(to right, #3b82f6, #808080, #f59e0b)"
              onDragStart={onDragStart}
              onChange={(temperature) => onChange({ temperature })}
              onCommit={(temperature) => onCommit({ temperature })}
            />

            <EditSlider
              label="Tint"
              value={settings.tint}
              min={-100}
              max={100}
              trackGradient="linear-gradient(to right, #22c55e, #808080, #d946ef)"
              onDragStart={onDragStart}
              onChange={(tint) => onChange({ tint })}
              onCommit={(tint) => onCommit({ tint })}
            />
          </div>

          {/* Tone */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
                Tone
              </span>
              <button
                type="button"
                onClick={onAutoTone}
                disabled={!canAutoTone}
                className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-lr-canvas hover:bg-lr-surface border border-lr-border disabled:opacity-40 text-lr-text transition-colors"
                title="Analyze live histogram and auto-balance tone sliders"
              >
                <Wand2 className="w-3 h-3 text-lr-accent" />
                <span>Auto</span>
              </button>
            </div>

            <EditSlider
              label="Exposure"
              value={settings.exposure}
              min={-5}
              max={5}
              step={0.05}
              formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`}
              onDragStart={onDragStart}
              onChange={(exposure) => onChange({ exposure })}
              onCommit={(exposure) => onCommit({ exposure })}
            />

            <EditSlider
              label="Contrast"
              value={settings.contrast}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(contrast) => onChange({ contrast })}
              onCommit={(contrast) => onCommit({ contrast })}
            />

            <EditSlider
              label="Highlights"
              value={settings.highlights}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(highlights) => onChange({ highlights })}
              onCommit={(highlights) => onCommit({ highlights })}
            />

            <EditSlider
              label="Shadows"
              value={settings.shadows}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(shadows) => onChange({ shadows })}
              onCommit={(shadows) => onCommit({ shadows })}
            />

            <EditSlider
              label="Whites"
              value={settings.whites}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(whites) => onChange({ whites })}
              onCommit={(whites) => onCommit({ whites })}
            />

            <EditSlider
              label="Blacks"
              value={settings.blacks}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(blacks) => onChange({ blacks })}
              onCommit={(blacks) => onCommit({ blacks })}
            />
          </div>

          {/* Presence */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Presence
            </span>

            <EditSlider
              label="Texture"
              value={settings.texture}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(texture) => onChange({ texture })}
              onCommit={(texture) => onCommit({ texture })}
            />

            <EditSlider
              label="Clarity"
              value={settings.clarity}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(clarity) => onChange({ clarity })}
              onCommit={(clarity) => onCommit({ clarity })}
            />

            <EditSlider
              label="Dehaze"
              value={settings.dehaze}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(dehaze) => onChange({ dehaze })}
              onCommit={(dehaze) => onCommit({ dehaze })}
            />

            <EditSlider
              label="Vibrance"
              value={settings.vibrance}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(vibrance) => onChange({ vibrance })}
              onCommit={(vibrance) => onCommit({ vibrance })}
            />

            <EditSlider
              label="Saturation"
              value={settings.saturation}
              min={-100}
              max={100}
              trackGradient="linear-gradient(to right, #555555, #808080, #e11d48)"
              onDragStart={onDragStart}
              onChange={(saturation) => onChange({ saturation })}
              onCommit={(saturation) => onCommit({ saturation })}
            />
          </div>
        </div>
      )}
    </section>
  );
};
