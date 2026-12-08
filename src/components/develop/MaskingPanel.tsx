import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Brush,
  Check,
  Circle,
  ClipboardCopy,
  ClipboardPaste,
  CloudSun,
  Contrast,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Layers,
  Mountain,
  Palette,
  Pencil,
  RotateCcw,
  Scan,
  Sliders,
  Trash2,
  Users,
} from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import type { MaskOverlayMode } from '@/gl/RenderPipeline';
import {
  cloneMask,
  createAdjustmentMask,
  createDefaultLocalAdjustments,
  createMaskComponent,
  moveItem,
  type AutoMaskParams,
  type BrushMaskParams,
  type ColorRangeParams,
  type DepthRangeParams,
  type LuminanceRangeParams,
  type RadialGradientParams,
} from '@/lib/maskHelpers';
import type {
  AdjustmentMask,
  LocalAdjustments,
  MaskCombineOp,
  MaskShapeType,
} from '@/types/models';

export interface BrushToolConfig {
  radius: number;
  feather: number;
  flow: number;
  autoMask: boolean;
  erase: boolean;
}

export interface MaskOverlayConfig {
  mode: MaskOverlayMode;
  color: string; // #rrggbb hex
  opacity: number; // [0.1, 1.0]
}

interface MaskingPanelProps {
  masks: AdjustmentMask[];
  activeMaskId: string | null;
  activeComponentId: string | null;
  showMaskOverlay: boolean;
  overlayConfig: MaskOverlayConfig;
  brushConfig: BrushToolConfig;
  clipboardCount: number;
  onChangeBrushConfig: (next: BrushToolConfig) => void;
  onChangeOverlayConfig: (next: MaskOverlayConfig) => void;
  onToggleMaskOverlay: () => void;
  onSelectMask: (maskId: string | null, compId?: string | null) => void;
  onSelectComponent: (compId: string) => void;
  onCopyMasks: (masksToCopy: AdjustmentMask[]) => void;
  onPasteMasks: () => void;
  onMutateMasks: (
    recipe: (masks: AdjustmentMask[]) => void,
    persist: boolean,
    label?: string
  ) => void;
  onDragStart: () => void;
  onCommit: (label: string) => void;
  onDone: () => void;
}

const AUTO_SHAPE_BUTTONS: Array<{
  type: MaskShapeType;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { type: 'subject', label: 'Subject', icon: Scan },
  { type: 'sky', label: 'Sky', icon: CloudSun },
  { type: 'background', label: 'Bg', icon: Layers },
  { type: 'people', label: 'People', icon: Users },
  { type: 'depth', label: 'Depth', icon: Mountain },
];

const MANUAL_SHAPE_BUTTONS: Array<{
  type: MaskShapeType;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { type: 'brush', label: 'Brush', icon: Brush },
  { type: 'linearGradient', label: 'Linear', icon: Sliders },
  { type: 'radialGradient', label: 'Radial', icon: Circle },
  { type: 'luminanceRange', label: 'Luma', icon: Contrast },
  { type: 'colorRange', label: 'Color', icon: Palette },
];

const SHAPE_LABELS: Record<MaskShapeType, string> = {
  brush: 'Brush',
  linearGradient: 'Linear Gradient',
  radialGradient: 'Radial Gradient',
  luminanceRange: 'Luminance Range',
  colorRange: 'Color Range',
  subject: 'Subject',
  sky: 'Sky',
  background: 'Background',
  people: 'People',
  depth: 'Depth Range',
};

const OVERLAY_SWATCHES = [
  { hex: '#f22e2e', label: 'Rubylith Red' },
  { hex: '#22c55e', label: 'Green' },
  { hex: '#06b6d4', label: 'Cyan' },
  { hex: '#f59e0b', label: 'Amber' },
  { hex: '#ffffff', label: 'White' },
];

const OVERLAY_MODES: Array<{ value: MaskOverlayMode; label: string }> = [
  { value: 'color', label: 'Color Overlay' },
  { value: 'color-on-bw', label: 'Color on B&W' },
  { value: 'white-on-black', label: 'White on Black' },
  { value: 'image-on-black', label: 'Image on Black' },
];

const OP_SYMBOLS: Record<MaskCombineOp, string> = {
  add: '+',
  subtract: '−',
  intersect: '∩',
};

function linearToHex(r: number, g: number, b: number): string {
  const toByte = (lin: number) => {
    const c = Math.max(0, Math.min(1, lin));
    const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, s)) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.5, 0.5, 0.5];
  const toLin = (byte: number) => {
    const s = byte / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [
    toLin(parseInt(clean.slice(0, 2), 16)),
    toLin(parseInt(clean.slice(2, 4), 16)),
    toLin(parseInt(clean.slice(4, 6), 16)),
  ];
}

export function hexToSrgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.95, 0.18, 0.18];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

export const MaskingPanel: React.FC<MaskingPanelProps> = ({
  masks,
  activeMaskId,
  activeComponentId,
  showMaskOverlay,
  overlayConfig,
  brushConfig,
  clipboardCount,
  onChangeBrushConfig,
  onChangeOverlayConfig,
  onToggleMaskOverlay,
  onSelectMask,
  onSelectComponent,
  onCopyMasks,
  onPasteMasks,
  onMutateMasks,
  onDragStart,
  onCommit,
  onDone,
}) => {
  const [combineMode, setCombineMode] = useState<MaskCombineOp | null>(null);
  const [showOverlayOptions, setShowOverlayOptions] = useState(false);
  const [renamingMaskId, setRenamingMaskId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const activeMask = masks.find((m) => m.id === activeMaskId) ?? masks[0] ?? null;
  const activeComp =
    activeMask?.components.find((c) => c.id === activeComponentId) ??
    activeMask?.components[0] ??
    null;

  const handleAddMask = (shape: MaskShapeType) => {
    const newMask = createAdjustmentMask(
      `Mask ${masks.length + 1} (${SHAPE_LABELS[shape]})`,
      shape
    );
    onMutateMasks(
      (list) => {
        list.push(newMask);
      },
      true,
      `Add ${SHAPE_LABELS[shape]} Mask`
    );
    onSelectMask(newMask.id, newMask.components[0].id);
  };

  const handleAddComponent = (shape: MaskShapeType, op: MaskCombineOp) => {
    if (!activeMask) return;
    const comp = createMaskComponent(shape, op);
    onMutateMasks(
      (list) => {
        const m = list.find((item) => item.id === activeMask.id);
        if (m) m.components.push(comp);
      },
      true,
      `Mask ${op} ${SHAPE_LABELS[shape]}`
    );
    onSelectComponent(comp.id);
    setCombineMode(null);
  };

  const handleDuplicateMask = (mask: AdjustmentMask) => {
    const copy = cloneMask(mask, `${mask.name} Copy`);
    onMutateMasks(
      (list) => {
        const idx = list.findIndex((item) => item.id === mask.id);
        if (idx >= 0) list.splice(idx + 1, 0, copy);
        else list.push(copy);
      },
      true,
      `Duplicate ${mask.name}`
    );
    onSelectMask(copy.id, copy.components[0]?.id ?? null);
  };

  const handleMoveMask = (index: number, delta: number) => {
    onMutateMasks(
      (list) => {
        moveItem(list, index, delta);
      },
      true,
      'Reorder Mask Layer'
    );
  };

  const startRename = (mask: AdjustmentMask) => {
    setRenamingMaskId(mask.id);
    setRenameDraft(mask.name);
  };

  const commitRename = () => {
    if (!renamingMaskId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onMutateMasks(
        (list) => {
          const target = list.find((item) => item.id === renamingMaskId);
          if (target) target.name = trimmed;
        },
        true,
        'Rename Mask'
      );
    }
    setRenamingMaskId(null);
  };

  const updateLocalAdj = <K extends keyof LocalAdjustments>(
    key: K,
    val: LocalAdjustments[K],
    persist: boolean
  ) => {
    if (!activeMask) return;
    onMutateMasks(
      (list) => {
        const m = list.find((item) => item.id === activeMask.id);
        if (m) m.adjustments[key] = val;
      },
      persist,
      'Local Mask Adjustment'
    );
  };

  const updateMaskProp = (
    patch: Partial<Pick<AdjustmentMask, 'amount' | 'transition'>>,
    persist: boolean,
    label: string
  ) => {
    if (!activeMask) return;
    onMutateMasks(
      (list) => {
        const m = list.find((item) => item.id === activeMask.id);
        if (m) Object.assign(m, patch);
      },
      persist,
      label
    );
  };

  const updateActiveCompParam = (
    patch: Record<string, unknown>,
    persist: boolean
  ) => {
    if (!activeMask || !activeComp) return;
    onMutateMasks(
      (list) => {
        const m = list.find((item) => item.id === activeMask.id);
        const c = m?.components.find((item) => item.id === activeComp.id);
        if (c) Object.assign(c.params, patch);
      },
      persist,
      'Adjust Mask Shape'
    );
  };

  const isAutoComp =
    activeComp?.type === 'subject' ||
    activeComp?.type === 'sky' ||
    activeComp?.type === 'background' ||
    activeComp?.type === 'people';

  return (
    <section className="p-3 border-b border-lr-accent/60 bg-lr-surface/50 space-y-3 select-none">
      {/* Header */}
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-lr-accent">
          Masking ({masks.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleMaskOverlay}
            className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
              showMaskOverlay
                ? 'bg-lr-elevated border-lr-accent text-white'
                : 'bg-lr-canvas border-lr-border text-lr-muted hover:text-white'
            }`}
            title="Show/Hide mask overlay (O)"
            aria-pressed={showMaskOverlay}
          >
            <span
              className="w-2 h-2 rounded-full border border-white/40 shrink-0"
              style={{ backgroundColor: overlayConfig.color }}
            />
            <span>Overlay (O)</span>
          </button>
          <button
            type="button"
            onClick={() => setShowOverlayOptions((v) => !v)}
            className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
              showOverlayOptions
                ? 'bg-lr-elevated border-lr-accent text-white'
                : 'bg-lr-canvas border-lr-border text-lr-muted hover:text-white'
            }`}
            title="Overlay mode, colour and opacity options"
            aria-label="Overlay options"
            aria-expanded={showOverlayOptions}
          >
            ⋯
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

      {/* Overlay Options Drawer */}
      {showOverlayOptions && (
        <div className="p-2 rounded bg-lr-canvas border border-lr-border space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="mask-overlay-mode"
              className="text-[10px] text-lr-muted uppercase tracking-wider"
            >
              Mode
            </label>
            <select
              id="mask-overlay-mode"
              aria-label="Mask overlay mode"
              value={overlayConfig.mode}
              onChange={(e) =>
                onChangeOverlayConfig({
                  ...overlayConfig,
                  mode: e.target.value as MaskOverlayMode,
                })
              }
              className="bg-lr-surface border border-lr-border rounded px-1.5 py-0.5 text-[11px] text-lr-text"
            >
              {OVERLAY_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-lr-muted uppercase tracking-wider">
              Color
            </span>
            <div className="flex items-center gap-1">
              {OVERLAY_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() =>
                    onChangeOverlayConfig({ ...overlayConfig, color: sw.hex })
                  }
                  className={`w-4 h-4 rounded-full border ${
                    overlayConfig.color.toLowerCase() === sw.hex
                      ? 'border-white ring-1 ring-lr-accent'
                      : 'border-white/30'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                  title={sw.label}
                  aria-label={`Set overlay color to ${sw.label}`}
                />
              ))}
              <input
                type="color"
                aria-label="Custom mask overlay color"
                value={overlayConfig.color}
                onChange={(e) =>
                  onChangeOverlayConfig({
                    ...overlayConfig,
                    color: e.target.value,
                  })
                }
                className="w-5 h-5 bg-transparent border-0 cursor-pointer p-0"
                title="Pick custom overlay color"
              />
            </div>
          </div>

          <EditSlider
            label="Overlay Opacity"
            value={Math.round(overlayConfig.opacity * 100)}
            min={10}
            max={100}
            defaultValue={48}
            formatValue={(v) => `${v}%`}
            onChange={(v) =>
              onChangeOverlayConfig({ ...overlayConfig, opacity: v / 100 })
            }
          />
        </div>
      )}

      {/* Create New Mask: Auto Select (Subject / Sky / Background / People / Depth) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
            Auto Select (On-Device)
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1">
          {AUTO_SHAPE_BUTTONS.map(({ type, label, icon: Icon }) => (
            <button
              key={type}
              type="button"
              onClick={() => handleAddMask(type)}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded bg-lr-canvas hover:bg-lr-elevated border border-lr-border text-[10px] text-lr-text"
              title={`Auto-select ${SHAPE_LABELS[type]} (on-device heuristic)`}
            >
              <Icon className="w-3.5 h-3.5 text-sky-400" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Create New Mask: Manual & Range */}
      <div className="space-y-1">
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
          Manual & Range
        </span>
        <div className="grid grid-cols-5 gap-1">
          {MANUAL_SHAPE_BUTTONS.map(({ type, label, icon: Icon }) => (
            <button
              key={type}
              type="button"
              onClick={() => handleAddMask(type)}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded bg-lr-canvas hover:bg-lr-elevated border border-lr-border text-[10px] text-lr-text"
              title={`Create new ${SHAPE_LABELS[type]} mask`}
            >
              <Icon className="w-3.5 h-3.5 text-lr-accent" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Mask Layers List + Copy/Paste toolbar */}
      <div className="space-y-1 pt-1 border-t border-lr-border/60">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
            Layers
          </span>
          <div className="flex items-center gap-1">
            {masks.length > 0 && (
              <button
                type="button"
                onClick={() => onCopyMasks(masks)}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-lr-canvas hover:bg-lr-elevated border border-lr-border text-[10px] text-lr-text"
                title="Copy all masks to clipboard"
              >
                <ClipboardCopy className="w-2.5 h-2.5" />
                <span>Copy All</span>
              </button>
            )}
            <button
              type="button"
              disabled={clipboardCount === 0}
              onClick={onPasteMasks}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-lr-canvas hover:bg-lr-elevated disabled:opacity-40 border border-lr-border text-[10px] text-lr-text"
              title="Paste copied mask(s) onto this photo"
            >
              <ClipboardPaste className="w-2.5 h-2.5" />
              <span>Paste{clipboardCount > 0 ? ` (${clipboardCount})` : ''}</span>
            </button>
          </div>
        </div>

        {masks.length > 0 && (
          <div className="space-y-1 max-h-36 overflow-y-auto">
            {masks.map((m, idx) => {
              const isSel = activeMask?.id === m.id;
              const isRenaming = renamingMaskId === m.id;
              return (
                <div
                  key={m.id}
                  className={`flex items-center gap-0.5 px-1.5 py-1 rounded text-xs ${
                    isSel
                      ? 'bg-lr-elevated text-white border border-lr-accent/70'
                      : 'text-lr-text/85 hover:bg-lr-surface'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onMutateMasks(
                        (list) => {
                          const target = list.find((item) => item.id === m.id);
                          if (target) target.enabled = !target.enabled;
                        },
                        true,
                        'Toggle Mask'
                      )
                    }
                    className="p-0.5 text-lr-muted hover:text-white"
                    title={m.enabled ? 'Hide mask' : 'Show mask'}
                    aria-label={m.enabled ? `Hide ${m.name}` : `Show ${m.name}`}
                  >
                    {m.enabled ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 opacity-40" />
                    )}
                  </button>

                  {isRenaming ? (
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setRenamingMaskId(null);
                      }}
                      autoFocus
                      aria-label="Rename mask"
                      className="flex-1 min-w-0 bg-lr-canvas border border-lr-accent rounded px-1 py-0.5 text-xs text-white focus:outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectMask(m.id, m.components[0]?.id ?? null)
                      }
                      onDoubleClick={() => startRename(m)}
                      className="flex-1 min-w-0 text-left truncate px-0.5"
                      title="Click to select, double-click to rename"
                    >
                      {m.name}
                    </button>
                  )}

                  {masks.length > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveMask(idx, -1)}
                        className="p-0.5 text-lr-muted hover:text-white disabled:opacity-25"
                        title="Move mask up"
                        aria-label={`Move ${m.name} up`}
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === masks.length - 1}
                        onClick={() => handleMoveMask(idx, 1)}
                        className="p-0.5 text-lr-muted hover:text-white disabled:opacity-25"
                        title="Move mask down"
                        aria-label={`Move ${m.name} down`}
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => startRename(m)}
                    className="p-0.5 text-lr-muted hover:text-white"
                    title="Rename mask"
                    aria-label={`Rename ${m.name}`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicateMask(m)}
                    className="p-0.5 text-lr-muted hover:text-white"
                    title="Duplicate mask"
                    aria-label={`Duplicate ${m.name}`}
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onCopyMasks([m])}
                    className="p-0.5 text-lr-muted hover:text-white"
                    title="Copy mask to clipboard"
                    aria-label={`Copy ${m.name}`}
                  >
                    <ClipboardCopy className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onMutateMasks(
                        (list) => {
                          const target = list.find((item) => item.id === m.id);
                          if (target) target.invert = !target.invert;
                        },
                        true,
                        'Invert Mask'
                      )
                    }
                    className={`p-0.5 rounded ${
                      m.invert
                        ? 'text-lr-accent'
                        : 'text-lr-muted hover:text-white'
                    }`}
                    title="Invert entire mask"
                    aria-label={`Invert ${m.name}`}
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onMutateMasks(
                        (list) => {
                          const i = list.findIndex((item) => item.id === m.id);
                          if (i >= 0) list.splice(i, 1);
                        },
                        true,
                        'Delete Mask'
                      );
                    }}
                    className="p-0.5 text-lr-muted hover:text-rose-400"
                    aria-label={`Delete ${m.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Active Mask Strength (Amount) & Edge Transition Effect */}
      {activeMask && (
        <div className="space-y-2 pt-2 border-t border-lr-border/60">
          <div className="p-2 rounded bg-lr-canvas/70 border border-lr-border/60 space-y-2">
            <EditSlider
              label="Amount"
              value={Math.round(activeMask.amount ?? 100)}
              min={0}
              max={100}
              defaultValue={100}
              formatValue={(v) => `${v}%`}
              onDragStart={onDragStart}
              onChange={(v) =>
                updateMaskProp({ amount: v }, false, 'Mask Amount')
              }
              onCommit={(v) =>
                updateMaskProp({ amount: v }, true, 'Mask Amount')
              }
            />
            <EditSlider
              label="Transition"
              value={Math.round(activeMask.transition ?? 0)}
              min={0}
              max={100}
              defaultValue={0}
              formatValue={(v) => `${v}%`}
              onDragStart={onDragStart}
              onChange={(v) =>
                updateMaskProp({ transition: v }, false, 'Mask Transition')
              }
              onCommit={(v) =>
                updateMaskProp({ transition: v }, true, 'Mask Transition')
              }
            />
          </div>

          {/* Active Mask Components (Add / Subtract / Intersect) */}
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Components
            </span>
            <div className="flex gap-1 text-[10px]">
              {(['add', 'subtract', 'intersect'] as MaskCombineOp[]).map(
                (op) => (
                  <button
                    key={op}
                    type="button"
                    onClick={() =>
                      setCombineMode((prev) => (prev === op ? null : op))
                    }
                    className={`px-1.5 py-0.5 rounded border capitalize ${
                      combineMode === op
                        ? 'bg-lr-accent border-lr-accent text-white'
                        : 'bg-lr-canvas border-lr-border text-lr-text hover:bg-lr-elevated'
                    }`}
                  >
                    {OP_SYMBOLS[op]}{' '}
                    {op === 'intersect' ? 'Int' : op === 'subtract' ? 'Sub' : 'Add'}
                  </button>
                )
              )}
            </div>
          </div>

          {combineMode && (
            <div className="space-y-1 p-1.5 rounded bg-lr-canvas border border-lr-accent/60">
              <div className="grid grid-cols-5 gap-1">
                {AUTO_SHAPE_BUTTONS.map(({ type, label }) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleAddComponent(type, combineMode)}
                    className="py-1 rounded bg-lr-surface hover:bg-lr-elevated text-[10px] text-sky-300"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-5 gap-1">
                {MANUAL_SHAPE_BUTTONS.map(({ type, label }) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleAddComponent(type, combineMode)}
                    className="py-1 rounded bg-lr-surface hover:bg-lr-elevated text-[10px] text-lr-text"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1">
            {activeMask.components.map((comp) => (
              <div
                key={comp.id}
                className={`flex items-center justify-between px-2 py-1 rounded text-[11px] ${
                  activeComp?.id === comp.id
                    ? 'bg-lr-canvas border border-lr-accent/70 text-white'
                    : 'bg-lr-canvas/50 border border-lr-border/60 text-lr-text/80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectComponent(comp.id)}
                  className="flex-1 text-left truncate font-mono"
                >
                  {OP_SYMBOLS[comp.operation]} {SHAPE_LABELS[comp.type]}
                  {comp.invert ? ' (inv)' : ''}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onMutateMasks(
                      (list) => {
                        const m = list.find((item) => item.id === activeMask.id);
                        const c = m?.components.find((i) => i.id === comp.id);
                        if (c) c.invert = !c.invert;
                      },
                      true,
                      'Invert Mask Component'
                    )
                  }
                  className={`p-0.5 ${
                    comp.invert
                      ? 'text-lr-accent'
                      : 'text-lr-muted hover:text-white'
                  }`}
                  title="Invert component"
                >
                  <FlipHorizontal2 className="w-3 h-3" />
                </button>
                {activeMask.components.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onMutateMasks(
                        (list) => {
                          const m = list.find((item) => item.id === activeMask.id);
                          if (!m) return;
                          m.components = m.components.filter(
                            (c) => c.id !== comp.id
                          );
                        },
                        true,
                        'Remove Mask Component'
                      )
                    }
                    className="p-0.5 text-lr-muted hover:text-rose-400"
                    aria-label="Delete mask component"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Active Component Parameters */}
          {activeComp?.type === 'brush' && (
            <div className="space-y-2 p-2 rounded bg-lr-canvas/70 border border-lr-border/60">
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <div
                  className="inline-flex rounded border border-lr-border overflow-hidden"
                  role="group"
                  aria-label="Brush paint or erase mode"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onChangeBrushConfig({ ...brushConfig, erase: false })
                    }
                    aria-pressed={!brushConfig.erase}
                    className={`flex items-center gap-1 px-2 py-0.5 text-[10px] ${
                      !brushConfig.erase
                        ? 'bg-lr-accent text-white'
                        : 'bg-lr-surface text-lr-muted hover:text-white'
                    }`}
                  >
                    <Brush className="w-3 h-3" />
                    <span>Paint</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeBrushConfig({ ...brushConfig, erase: true })
                    }
                    aria-pressed={brushConfig.erase}
                    className={`flex items-center gap-1 px-2 py-0.5 text-[10px] ${
                      brushConfig.erase
                        ? 'bg-rose-600 text-white'
                        : 'bg-lr-surface text-lr-muted hover:text-white'
                    }`}
                    title="Erase brush strokes (or hold Alt while dragging)"
                  >
                    <Eraser className="w-3 h-3" />
                    <span>Erase</span>
                  </button>
                </div>

                <label className="flex items-center gap-1.5 text-lr-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brushConfig.autoMask}
                    onChange={(e) =>
                      onChangeBrushConfig({
                        ...brushConfig,
                        autoMask: e.target.checked,
                      })
                    }
                    className="accent-lr-accent"
                  />
                  <span className="text-[10px]">Auto-Mask</span>
                </label>
              </div>
              <p className="text-[10px] text-lr-muted">
                Drag on photo to {brushConfig.erase ? 'erase' : 'paint'}. Hold{' '}
                <span className="font-mono text-lr-text">Alt</span> to erase temporarily.
              </p>
              <EditSlider
                label="Size"
                value={Math.round(brushConfig.radius * 500)}
                min={5}
                max={120}
                defaultValue={30}
                formatValue={(v) => `${v}`}
                onChange={(v) =>
                  onChangeBrushConfig({ ...brushConfig, radius: v / 500 })
                }
              />
              <EditSlider
                label="Feather"
                value={Math.round(brushConfig.feather * 100)}
                min={0}
                max={100}
                defaultValue={60}
                formatValue={(v) => `${v}%`}
                onChange={(v) =>
                  onChangeBrushConfig({ ...brushConfig, feather: v / 100 })
                }
              />
              <EditSlider
                label="Flow"
                value={Math.round(brushConfig.flow * 100)}
                min={5}
                max={100}
                defaultValue={75}
                formatValue={(v) => `${v}%`}
                onChange={(v) =>
                  onChangeBrushConfig({ ...brushConfig, flow: v / 100 })
                }
              />
              {brushConfig.autoMask && (
                <EditSlider
                  label="Edge Tolerance"
                  value={Math.round(
                    ((activeComp.params as unknown as BrushMaskParams)
                      .autoMaskTolerance ?? 0.22) * 100
                  )}
                  min={5}
                  max={60}
                  defaultValue={22}
                  formatValue={(v) => `${v}`}
                  onDragStart={onDragStart}
                  onChange={(v) =>
                    updateActiveCompParam({ autoMaskTolerance: v / 100 }, false)
                  }
                  onCommit={(v) =>
                    updateActiveCompParam({ autoMaskTolerance: v / 100 }, true)
                  }
                />
              )}
              {((activeComp.params as unknown as BrushMaskParams).strokes?.length ??
                0) > 0 && (
                <button
                  type="button"
                  onClick={() => updateActiveCompParam({ strokes: [] }, true)}
                  className="text-[10px] text-lr-muted hover:text-rose-400 underline"
                >
                  Clear brush strokes
                </button>
              )}
            </div>
          )}

          {isAutoComp && activeComp && (
            <div className="space-y-2 p-2 rounded bg-lr-canvas/70 border border-lr-border/60">
              <p className="text-[10px] text-lr-muted">
                On-device heuristic detection with GPU edge snapping. Refine with
                Add/Subtract Brush if needed.
              </p>
              <EditSlider
                label="Sensitivity"
                value={Math.round(
                  ((activeComp.params as unknown as AutoMaskParams)
                    .sensitivity ?? 0.5) * 100
                )}
                min={0}
                max={100}
                defaultValue={50}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ sensitivity: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ sensitivity: v / 100 }, true)
                }
              />
            </div>
          )}

          {activeComp?.type === 'depth' && (
            <div className="space-y-2 p-2 rounded bg-lr-canvas/70 border border-lr-border/60">
              <p className="text-[10px] text-lr-muted">
                Estimated depth from ground-plane, haze & defocus cues (0% =
                near, 100% = far).
              </p>
              <EditSlider
                label="Near Depth"
                value={Math.round(
                  ((activeComp.params as unknown as DepthRangeParams)
                    .nearDepth ?? 0) * 100
                )}
                min={0}
                max={100}
                defaultValue={0}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ nearDepth: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ nearDepth: v / 100 }, true)
                }
              />
              <EditSlider
                label="Far Depth"
                value={Math.round(
                  ((activeComp.params as unknown as DepthRangeParams)
                    .farDepth ?? 0.45) * 100
                )}
                min={0}
                max={100}
                defaultValue={45}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ farDepth: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ farDepth: v / 100 }, true)
                }
              />
              <EditSlider
                label="Smoothness"
                value={Math.round(
                  ((activeComp.params as unknown as DepthRangeParams)
                    .smoothness ?? 0.12) * 100
                )}
                min={2}
                max={50}
                defaultValue={12}
                formatValue={(v) => `${v}`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ smoothness: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ smoothness: v / 100 }, true)
                }
              />
            </div>
          )}

          {activeComp?.type === 'radialGradient' && (
            <div className="space-y-2 p-2 rounded bg-lr-canvas/70 border border-lr-border/60">
              <EditSlider
                label="Radial Feather"
                value={Math.round(
                  ((activeComp.params as unknown as RadialGradientParams)
                    .feather ?? 0.55) * 100
                )}
                min={2}
                max={100}
                defaultValue={55}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) => updateActiveCompParam({ feather: v / 100 }, false)}
                onCommit={(v) => updateActiveCompParam({ feather: v / 100 }, true)}
              />
            </div>
          )}

          {activeComp?.type === 'luminanceRange' && (
            <div className="space-y-2 p-2 rounded bg-lr-canvas/70 border border-lr-border/60">
              <EditSlider
                label="Min Luminance"
                value={Math.round(
                  ((activeComp.params as unknown as LuminanceRangeParams)
                    .minLum ?? 0.5) * 100
                )}
                min={0}
                max={100}
                defaultValue={55}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) => updateActiveCompParam({ minLum: v / 100 }, false)}
                onCommit={(v) => updateActiveCompParam({ minLum: v / 100 }, true)}
              />
              <EditSlider
                label="Max Luminance"
                value={Math.round(
                  ((activeComp.params as unknown as LuminanceRangeParams)
                    .maxLum ?? 1.0) * 100
                )}
                min={0}
                max={100}
                defaultValue={100}
                formatValue={(v) => `${v}%`}
                onDragStart={onDragStart}
                onChange={(v) => updateActiveCompParam({ maxLum: v / 100 }, false)}
                onCommit={(v) => updateActiveCompParam({ maxLum: v / 100 }, true)}
              />
              <EditSlider
                label="Smoothness"
                value={Math.round(
                  ((activeComp.params as unknown as LuminanceRangeParams)
                    .smoothness ?? 0.18) * 100
                )}
                min={2}
                max={50}
                defaultValue={18}
                formatValue={(v) => `${v}`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ smoothness: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ smoothness: v / 100 }, true)
                }
              />
            </div>
          )}

          {activeComp?.type === 'colorRange' && (
            <div className="space-y-2 p-2 rounded bg-lr-canvas/70 border border-lr-border/60">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] text-lr-muted">
                  Click the photo or pick a target colour:
                </p>
                <input
                  type="color"
                  aria-label="Color range target color"
                  value={linearToHex(
                    (activeComp.params as unknown as ColorRangeParams)
                      .targetR ?? 0.12,
                    (activeComp.params as unknown as ColorRangeParams)
                      .targetG ?? 0.32,
                    (activeComp.params as unknown as ColorRangeParams)
                      .targetB ?? 0.72
                  )}
                  onChange={(e) => {
                    const [targetR, targetG, targetB] = hexToLinearRgb(
                      e.target.value
                    );
                    updateActiveCompParam({ targetR, targetG, targetB }, true);
                  }}
                  className="w-6 h-5 bg-transparent border border-lr-border rounded cursor-pointer p-0 shrink-0"
                />
              </div>
              <EditSlider
                label="Tolerance"
                value={Math.round(
                  ((activeComp.params as unknown as ColorRangeParams)
                    .tolerance ?? 0.28) * 100
                )}
                min={5}
                max={80}
                defaultValue={28}
                formatValue={(v) => `${v}`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ tolerance: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ tolerance: v / 100 }, true)
                }
              />
              <EditSlider
                label="Smoothness"
                value={Math.round(
                  ((activeComp.params as unknown as ColorRangeParams)
                    .smoothness ?? 0.15) * 100
                )}
                min={2}
                max={50}
                defaultValue={15}
                formatValue={(v) => `${v}`}
                onDragStart={onDragStart}
                onChange={(v) =>
                  updateActiveCompParam({ smoothness: v / 100 }, false)
                }
                onCommit={(v) =>
                  updateActiveCompParam({ smoothness: v / 100 }, true)
                }
              />
            </div>
          )}

          {/* Local Adjustment Sliders for Active Mask */}
          <div className="space-y-2 pt-2 border-t border-lr-border/60">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
                Local Adjustments
              </span>
              <button
                type="button"
                onClick={() =>
                  onMutateMasks(
                    (list) => {
                      const m = list.find((item) => item.id === activeMask.id);
                      if (m) m.adjustments = createDefaultLocalAdjustments();
                    },
                    true,
                    'Reset Local Adjustments'
                  )
                }
                className="flex items-center gap-1 text-[10px] text-lr-muted hover:text-white"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Reset</span>
              </button>
            </div>

            <EditSlider
              label="Exposure"
              value={activeMask.adjustments.exposure}
              min={-4}
              max={4}
              step={0.05}
              formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('exposure', v, false)}
              onCommit={() => onCommit('Local Mask Exposure')}
            />
            <EditSlider
              label="Contrast"
              value={activeMask.adjustments.contrast}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('contrast', v, false)}
              onCommit={() => onCommit('Local Mask Contrast')}
            />
            <EditSlider
              label="Highlights"
              value={activeMask.adjustments.highlights}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('highlights', v, false)}
              onCommit={() => onCommit('Local Mask Highlights')}
            />
            <EditSlider
              label="Shadows"
              value={activeMask.adjustments.shadows}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('shadows', v, false)}
              onCommit={() => onCommit('Local Mask Shadows')}
            />
            <EditSlider
              label="Whites"
              value={activeMask.adjustments.whites}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('whites', v, false)}
              onCommit={() => onCommit('Local Mask Whites')}
            />
            <EditSlider
              label="Blacks"
              value={activeMask.adjustments.blacks}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('blacks', v, false)}
              onCommit={() => onCommit('Local Mask Blacks')}
            />
            <EditSlider
              label="Temp"
              value={activeMask.adjustments.temperature}
              min={-100}
              max={100}
              trackGradient="linear-gradient(to right, #3b82f6, #808080, #f59e0b)"
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('temperature', v, false)}
              onCommit={() => onCommit('Local Mask Temp')}
            />
            <EditSlider
              label="Tint"
              value={activeMask.adjustments.tint}
              min={-100}
              max={100}
              trackGradient="linear-gradient(to right, #22c55e, #808080, #d946ef)"
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('tint', v, false)}
              onCommit={() => onCommit('Local Mask Tint')}
            />
            <EditSlider
              label="Clarity"
              value={activeMask.adjustments.clarity}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('clarity', v, false)}
              onCommit={() => onCommit('Local Mask Clarity')}
            />
            <EditSlider
              label="Saturation"
              value={activeMask.adjustments.saturation}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('saturation', v, false)}
              onCommit={() => onCommit('Local Mask Saturation')}
            />
            <EditSlider
              label="Sharpness"
              value={activeMask.adjustments.sharpness}
              min={-100}
              max={100}
              onDragStart={onDragStart}
              onChange={(v) => updateLocalAdj('sharpness', v, false)}
              onCommit={() => onCommit('Local Mask Sharpness')}
            />
          </div>
        </div>
      )}
    </section>
  );
};
