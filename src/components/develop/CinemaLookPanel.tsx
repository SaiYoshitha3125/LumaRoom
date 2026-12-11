import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Film,
  ImagePlus,
  QrCode,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import { extractColorMatchFromBlob } from '@/lib/colorMatch';
import { BUILT_IN_LUTS, parseCubeLut } from '@/lib/cubeLut';
import type { EditSettings } from '@/types/models';

interface CinemaLookPanelProps {
  settings: EditSettings;
  defaultOpen?: boolean;
  onDragStart: () => void;
  onMutate: (
    recipe: (draft: EditSettings) => void,
    persist: boolean,
    label?: string
  ) => void;
  onCommit: (label: string) => void;
  onOpenRecipeQr: () => void;
}

export const CinemaLookPanel: React.FC<CinemaLookPanelProps> = ({
  settings,
  defaultOpen = false,
  onDragStart,
  onMutate,
  onCommit,
  onOpenRecipeQr,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);
  const matchInputRef = useRef<HTMLInputElement>(null);

  const handleImportCube = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCubeLut(text, file.name);
      onMutate(
        (d) => {
          d.lut = parsed;
        },
        true,
        `Apply 3D LUT: ${parsed.name}`
      );
      setStatusMsg(`Loaded ${parsed.size}³ LUT "${parsed.name}"`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to parse .cube file');
    }
  };

  const handlePickReferencePhoto = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const matched = await extractColorMatchFromBlob(file, file.name);
      onMutate(
        (d) => {
          d.colorMatch = matched;
        },
        true,
        `Color Match: ${file.name}`
      );
      setStatusMsg(`Matched colour palette from "${file.name}"`);
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Failed to analyse reference photo'
      );
    }
  };

  const handleReset = () => {
    onMutate(
      (d) => {
        d.lut = null;
        d.colorMatch = null;
      },
      true,
      'Reset Cinema Look & Color Match'
    );
    setStatusMsg(null);
  };

  const hasActive = Boolean(settings.lut || settings.colorMatch);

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
          <Film className="w-3.5 h-3.5 text-amber-400" />
          <span>Cinema LUT &amp; Color Match</span>
        </button>

        {hasActive && (
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1 text-[11px] text-lr-muted hover:text-white"
            aria-label="Reset Cinema Look"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {open && (
        <div className="px-3 pb-3 pt-1.5 space-y-4">
          {/* 1. Reference Color Match ("Steal the Look") */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-sky-400" />
                <span>Color Match (Steal the Look)</span>
              </span>
              {settings.colorMatch && (
                <button
                  type="button"
                  onClick={() =>
                    onMutate(
                      (d) => {
                        d.colorMatch = null;
                      },
                      true,
                      'Clear Color Match'
                    )
                  }
                  className="text-[10px] text-lr-muted hover:text-rose-400 flex items-center gap-0.5"
                >
                  <X className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => matchInputRef.current?.click()}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded bg-lr-canvas hover:bg-lr-elevated border border-dashed border-lr-border text-xs text-lr-text transition-colors"
            >
              <ImagePlus className="w-3.5 h-3.5 text-sky-400" />
              <span className="truncate">
                {settings.colorMatch
                  ? `Reference: ${settings.colorMatch.referenceName}`
                  : 'Pick Reference Photo to Match Palette'}
              </span>
            </button>
            <input
              ref={matchInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handlePickReferencePhoto(e)}
            />

            {settings.colorMatch && (
              <EditSlider
                label="Match Intensity"
                value={settings.colorMatch.intensity}
                min={0}
                max={100}
                defaultValue={70}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  onMutate((d) => {
                    if (d.colorMatch) d.colorMatch.intensity = v;
                  }, false)
                }
                onCommit={() => onCommit('Color Match Intensity')}
              />
            )}
          </div>

          {/* 2. Cinema 3D .cube LUTs */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
                3D Cinema LUTs (.cube)
              </span>
              <button
                type="button"
                onClick={() => lutInputRef.current?.click()}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-lr-canvas hover:bg-lr-elevated border border-lr-border text-[10px] text-lr-text"
              >
                <Upload className="w-2.5 h-2.5" />
                <span>Import .cube</span>
              </button>
              <input
                ref={lutInputRef}
                type="file"
                accept=".cube,text/plain"
                className="hidden"
                onChange={(e) => void handleImportCube(e)}
              />
            </div>

            <div className="grid grid-cols-1 gap-1">
              {BUILT_IN_LUTS.map((desc) => {
                const active = settings.lut?.name === desc.name;
                return (
                  <button
                    key={desc.id}
                    type="button"
                    onClick={() => {
                      if (active) {
                        onMutate(
                          (d) => {
                            d.lut = null;
                          },
                          true,
                          'Remove 3D LUT'
                        );
                      } else {
                        const built = desc.build();
                        onMutate(
                          (d) => {
                            d.lut = built;
                          },
                          true,
                          `Apply LUT: ${desc.name}`
                        );
                      }
                    }}
                    className={`text-left px-2 py-1.5 rounded border text-xs transition-colors ${
                      active
                        ? 'bg-lr-elevated border-amber-500/70 text-white'
                        : 'bg-lr-canvas/70 border-lr-border text-lr-text hover:bg-lr-surface'
                    }`}
                  >
                    <div className="font-medium flex items-center justify-between">
                      <span>{desc.name}</span>
                      {active && (
                        <span className="text-[10px] text-amber-400">Active</span>
                      )}
                    </div>
                    <div className="text-[10px] text-lr-muted truncate">
                      {desc.description}
                    </div>
                  </button>
                );
              })}
            </div>

            {settings.lut && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-amber-300 truncate">
                    Active: {settings.lut.name} ({settings.lut.size}³)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onMutate(
                        (d) => {
                          d.lut = null;
                        },
                        true,
                        'Remove 3D LUT'
                      )
                    }
                    className="text-lr-muted hover:text-rose-400 text-[10px]"
                  >
                    Remove
                  </button>
                </div>
                <EditSlider
                  label="LUT Intensity"
                  value={settings.lut.intensity}
                  min={0}
                  max={100}
                  defaultValue={85}
                  formatValue={(v) => `${v}%`}
                  onDragStart={onDragStart}
                  onChange={(v) =>
                    onMutate((d) => {
                      if (d.lut) d.lut.intensity = v;
                    }, false)
                  }
                  onCommit={() => onCommit('3D LUT Intensity')}
                />
              </div>
            )}
          </div>

          {/* 3. Share Edit Recipe as QR Code */}
          <div className="pt-2 border-t border-lr-border/60">
            <button
              type="button"
              onClick={onOpenRecipeQr}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-xs text-white font-medium"
            >
              <QrCode className="w-3.5 h-3.5 text-lr-accent" />
              <span>Share / Import Recipe QR Code</span>
            </button>
          </div>

          {statusMsg && (
            <p className="text-[10px] text-sky-300">{statusMsg}</p>
          )}
        </div>
      )}
    </section>
  );
};
