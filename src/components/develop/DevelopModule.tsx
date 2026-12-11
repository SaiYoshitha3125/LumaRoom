import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  Eraser,
  Film,
  History,
  Palette,
  QrCode,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Sun,
  TrendingUp,
  Undo2,
  Wand2,
} from 'lucide-react';
import { CopySyncDialog } from '@/components/shared/CopySyncDialog';
import { EditSlider } from '@/components/shared/EditSlider';
import { RecipeShareModal } from '@/components/shared/RecipeShareModal';
import type { CompareMode } from '@/gl/RenderPipeline';
import { solveGuidedUpright } from '@/lib/geometryMath';
import { cloneMask } from '@/lib/maskHelpers';
import { applyPresetToSettings, computeAutoSettings } from '@/lib/presets';
import { useCatalogStore } from '@/store/useCatalogStore';
import type {
  AdjustmentMask,
  CropSettings,
  EditSettings,
  Preset,
  SpotRemovalItem,
} from '@/types/models';
import type { HistogramData } from '@/workers/histogram.worker';
import { BasicPanel } from './BasicPanel';
import { CalibrationPanel } from './CalibrationPanel';
import { CinemaLookPanel } from './CinemaLookPanel';
import { ColorGradingPanel } from './ColorGradingPanel';
import { CropPanel, type CropGridOverlay } from './CropPanel';
import { DetailPanel } from './DetailPanel';
import { DevelopCanvas, type ZoomPreset } from './DevelopCanvas';
import { DevelopLeftPanel } from './DevelopLeftPanel';
import { EffectsPanel } from './EffectsPanel';
import { HistogramPanel } from './HistogramPanel';
import { HslPanel, type HslChannelMode } from './HslPanel';
import {
  MaskingPanel,
  type BrushToolConfig,
  type MaskOverlayConfig,
} from './MaskingPanel';
import { SpotRemovalPanel, type SpotToolBrush } from './SpotRemovalPanel';
import { ToneCurvePanel } from './ToneCurvePanel';
import { TransformPanel } from './TransformPanel';

const GRID_OVERLAY_CYCLE: CropGridOverlay[] = [
  'thirds',
  'golden',
  'diagonal',
  'none',
];

type MobileToolTab =
  | 'presets'
  | 'light'
  | 'color'
  | 'curve'
  | 'look'
  | 'fx'
  | 'crop'
  | 'mask'
  | 'spot'
  | 'scope'
  | 'history';

const MOBILE_TOOL_TABS: Array<{
  id: MobileToolTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'presets', label: 'Presets', icon: Wand2 },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'color', label: 'Color', icon: Palette },
  { id: 'curve', label: 'Curve', icon: TrendingUp },
  { id: 'look', label: 'LUT/Match', icon: Film },
  { id: 'fx', label: 'Film/FX', icon: Sparkles },
  { id: 'mask', label: 'Mask', icon: SlidersHorizontal },
  { id: 'crop', label: 'Crop', icon: Crop },
  { id: 'spot', label: 'Spot', icon: Eraser },
  { id: 'scope', label: 'Scope', icon: Activity },
  { id: 'history', label: 'History', icon: History },
];

export const DevelopModule: React.FC = () => {
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [tatMode, setTatMode] = useState<HslChannelMode | null>(null);
  const [guidedActive, setGuidedActive] = useState(false);
  const [cropMode, setCropMode] = useState(false);
  const [spotMode, setSpotMode] = useState(false);
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [spotBrush, setSpotBrush] = useState<SpotToolBrush>({
    mode: 'heal',
    radius: 0.035,
    feather: 0.5,
    opacity: 1.0,
  });
  const [maskMode, setMaskMode] = useState(false);
  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [activeMaskCompId, setActiveMaskCompId] = useState<string | null>(null);
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);
  const [maskOverlayConfig, setMaskOverlayConfig] = useState<MaskOverlayConfig>(
    {
      mode: 'color',
      color: '#f22e2e',
      opacity: 0.48,
    }
  );
  const [brushConfig, setBrushConfig] = useState<BrushToolConfig>({
    radius: 0.06,
    feather: 0.6,
    flow: 0.75,
    autoMask: false,
    erase: false,
  });
  const [cropGridOverlay, setCropGridOverlay] =
    useState<CropGridOverlay>('thirds');
  const [showClipping, setShowClipping] = useState(false);
  const [showFalseColor, setShowFalseColor] = useState(false);
  const [compareMode, setCompareMode] = useState<CompareMode>('off');
  const [zoomPreset, setZoomPreset] = useState<ZoomPreset>('fit');
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [hoveredPreset, setHoveredPreset] = useState<Preset | null>(null);
  const [presetIntensity, setPresetIntensity] = useState(100);
  const [dialogMode, setDialogMode] = useState<'copy' | 'sync' | null>(null);
  const [showRecipeQr, setShowRecipeQr] = useState(false);
  const [mobileTool, setMobileTool] = useState<MobileToolTab | null>('light');

  const photos = useCatalogStore((s) => s.photos);
  const presets = useCatalogStore((s) => s.presets);
  const applyPresetToPhoto = useCatalogStore((s) => s.applyPresetToPhoto);
  const importSidecarToPhoto = useCatalogStore((s) => s.importSidecarToPhoto);
  const activePhotoId = useCatalogStore((s) => s.activePhotoId);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const selectPhoto = useCatalogStore((s) => s.selectPhoto);
  const setActiveModule = useCatalogStore((s) => s.setActiveModule);
  const updateEditSettings = useCatalogStore((s) => s.updateEditSettings);
  const mutateEditSettings = useCatalogStore((s) => s.mutateEditSettings);
  const persistPhotoEdits = useCatalogStore((s) => s.persistPhotoEdits);
  const resetPhotoEdits = useCatalogStore((s) => s.resetPhotoEdits);
  const loadPhotoWorkflowData = useCatalogStore((s) => s.loadPhotoWorkflowData);
  const undoEdit = useCatalogStore((s) => s.undoEdit);
  const redoEdit = useCatalogStore((s) => s.redoEdit);
  const copySettingsToClipboard = useCatalogStore(
    (s) => s.copySettingsToClipboard
  );
  const maskClipboard = useCatalogStore((s) => s.maskClipboard);
  const copyMasksToClipboard = useCatalogStore((s) => s.copyMasksToClipboard);
  const pasteSettingsToPhotos = useCatalogStore((s) => s.pasteSettingsToPhotos);
  const syncSettingsAcrossSelection = useCatalogStore(
    (s) => s.syncSettingsAcrossSelection
  );

  const currentIndex = photos.findIndex((p) => p.id === activePhotoId);
  const activePhoto =
    currentIndex >= 0 ? photos[currentIndex] : photos[0] ?? null;

  // Hydrate persisted History & Snapshots whenever the active photo changes
  useEffect(() => {
    if (activePhoto?.id) {
      void loadPhotoWorkflowData(activePhoto.id);
    }
  }, [activePhoto?.id, loadPhotoWorkflowData]);

  // Live hover-preview settings (rendered on GPU without mutating photo or history)
  const displayedSettings = useMemo(() => {
    if (!activePhoto) return null;
    if (!hoveredPreset) return activePhoto.editSettings;
    return applyPresetToSettings(
      activePhoto.editSettings,
      hoveredPreset.settings,
      presetIntensity
    );
  }, [activePhoto, hoveredPreset, presetIntensity]);

  // Keyboard shortcuts for Develop module + Workflow (Undo/Redo/Copy/Paste)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' ||
          e.target.tagName === 'TEXTAREA' ||
          e.target.tagName === 'SELECT')
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();

      // Undo / Redo (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y)
      if (mod && activePhoto) {
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          void undoEdit(activePhoto.id);
          return;
        }
        if ((lower === 'z' && e.shiftKey) || lower === 'y') {
          e.preventDefault();
          void redoEdit(activePhoto.id);
          return;
        }
        // Virtual Copy (Ctrl+')
        if (!e.shiftKey && e.key === "'") {
          e.preventDefault();
          void useCatalogStore.getState().createVirtualCopy(activePhoto.id);
          return;
        }
        // Copy / Paste Settings (Ctrl+Shift+C / Ctrl+Shift+V)
        if (e.shiftKey && lower === 'c') {
          e.preventDefault();
          setDialogMode('copy');
          return;
        }
        if (e.shiftKey && lower === 'v') {
          e.preventDefault();
          void pasteSettingsToPhotos([activePhoto.id]);
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === 'Escape') {
        if (dialogMode) {
          setDialogMode(null);
          return;
        }
        if (
          eyedropperActive ||
          tatMode ||
          guidedActive ||
          cropMode ||
          spotMode ||
          maskMode
        ) {
          e.preventDefault();
          setEyedropperActive(false);
          setTatMode(null);
          setGuidedActive(false);
          setCropMode(false);
          setSpotMode(false);
          setMaskMode(false);
          return;
        }
      }

      if (e.key === 'Enter' && (cropMode || spotMode || maskMode)) {
        e.preventDefault();
        setCropMode(false);
        setSpotMode(false);
        setMaskMode(false);
        return;
      }

      if (e.key === '\\') {
        e.preventDefault();
        setCompareMode((prev) => (prev === 'before' ? 'off' : 'before'));
        return;
      }

      if (lower === 'g') {
        e.preventDefault();
        setActiveModule('library');
      } else if (lower === 'r') {
        e.preventDefault();
        setEyedropperActive(false);
        setTatMode(null);
        setGuidedActive(false);
        setSpotMode(false);
        setMaskMode(false);
        setCropMode((prev) => !prev);
      } else if (lower === 'q') {
        e.preventDefault();
        setEyedropperActive(false);
        setTatMode(null);
        setGuidedActive(false);
        setCropMode(false);
        setMaskMode(false);
        setSpotMode((prev) => !prev);
      } else if (lower === 'k') {
        e.preventDefault();
        setEyedropperActive(false);
        setTatMode(null);
        setGuidedActive(false);
        setCropMode(false);
        setSpotMode(false);
        setMaskMode((prev) => !prev);
      } else if (lower === 'o' && cropMode) {
        e.preventDefault();
        setCropGridOverlay((prev) => {
          const idx = GRID_OVERLAY_CYCLE.indexOf(prev);
          return GRID_OVERLAY_CYCLE[(idx + 1) % GRID_OVERLAY_CYCLE.length];
        });
      } else if (lower === 'o' && maskMode) {
        e.preventDefault();
        setShowMaskOverlay((prev) => !prev);
      } else if (lower === 'w') {
        e.preventDefault();
        setTatMode(null);
        setGuidedActive(false);
        setCropMode(false);
        setSpotMode(false);
        setMaskMode(false);
        setEyedropperActive((prev) => !prev);
      } else if (lower === 'j') {
        e.preventDefault();
        setShowClipping((prev) => !prev);
      } else if (lower === 'f') {
        e.preventDefault();
        setShowFalseColor((prev) => !prev);
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        selectPhoto(photos[currentIndex - 1].id, 'single');
      } else if (
        e.key === 'ArrowRight' &&
        currentIndex >= 0 &&
        currentIndex < photos.length - 1
      ) {
        e.preventDefault();
        selectPhoto(photos[currentIndex + 1].id, 'single');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activePhoto,
    dialogMode,
    eyedropperActive,
    tatMode,
    guidedActive,
    cropMode,
    spotMode,
    maskMode,
    currentIndex,
    photos,
    selectPhoto,
    setActiveModule,
    undoEdit,
    redoEdit,
    pasteSettingsToPhotos,
  ]);

  if (!activePhoto || !displayedSettings) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <SlidersHorizontal className="w-8 h-8 text-lr-muted mb-3" />
        <h2 className="text-sm font-medium text-lr-text mb-1">
          No photo selected to develop
        </h2>
        <p className="text-xs text-lr-muted max-w-sm mb-4">
          Import at least one photo in the Library module, then click Develop or
          press D.
        </p>
        <button
          type="button"
          onClick={() => setActiveModule('library')}
          className="px-3 py-1.5 rounded bg-lr-accent hover:bg-lr-accentHover text-white text-xs font-medium"
        >
          Go to Library
        </button>
      </div>
    );
  }

  const handleSliderChange = (patch: Partial<EditSettings>) => {
    updateEditSettings(activePhoto.id, patch, false);
  };

  const handleSliderCommit = (label: string, patch?: Partial<EditSettings>) => {
    setIsDraggingSlider(false);
    if (patch) {
      updateEditSettings(activePhoto.id, patch, false);
    }
    void persistPhotoEdits(activePhoto.id, label);
  };

  const handleMutate = (
    recipe: (draft: EditSettings) => void,
    persist: boolean,
    label?: string
  ) => {
    mutateEditSettings(activePhoto.id, recipe, false);
    if (persist) {
      setIsDraggingSlider(false);
      void persistPhotoEdits(activePhoto.id, label ?? 'Edit Adjustment');
    }
  };

  const handleChangeCrop = (next: CropSettings, persist: boolean) => {
    handleMutate(
      (d) => {
        d.crop = next;
      },
      persist,
      'Crop & Straighten'
    );
  };

  const handleAddGuidedLine = (line: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }) => {
    handleMutate(
      (d) => {
        const nextLines = [...d.transform.guidedLines, line].slice(0, 4);
        d.transform.guidedLines = nextLines;
        const solved = solveGuidedUpright(
          nextLines,
          activePhoto.width,
          activePhoto.height
        );
        d.transform.rotate = solved.rotate;
        d.transform.vertical = solved.vertical;
        d.transform.horizontal = solved.horizontal;
      },
      true,
      'Guided Upright'
    );
  };

  const handleAutoTone = () => {
    if (!histogram) return;
    const autoPatch = computeAutoSettings(histogram, activePhoto.editSettings);
    handleSliderCommit('Auto Tone', autoPatch);
  };

  const handleResetBasic = () => {
    handleSliderCommit('Reset Basic', {
      temperature: 0,
      tint: 0,
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      whites: 0,
      blacks: 0,
      texture: 0,
      clarity: 0,
      dehaze: 0,
      vibrance: 0,
      saturation: 0,
    });
  };

  const handleMutateMasks = (
    recipe: (masks: AdjustmentMask[]) => void,
    persist: boolean,
    label = 'Mask Adjustment'
  ) => {
    handleMutate(
      (d) => {
        recipe(d.masks);
      },
      persist,
      label
    );
  };

  const handlePasteMasks = () => {
    if (!maskClipboard || maskClipboard.masks.length === 0) return;
    const clones = maskClipboard.masks.map((m) => cloneMask(m, m.name));
    handleMutateMasks(
      (list) => {
        list.push(...clones);
      },
      true,
      `Paste ${clones.length} Mask${clones.length === 1 ? '' : 's'}`
    );
    const first = clones[0];
    if (first) {
      setActiveMaskId(first.id);
      setActiveMaskCompId(first.components[0]?.id ?? null);
    }
  };

  const handleAddSpot = (spot: SpotRemovalItem) => {
    handleMutate(
      (d) => {
        d.spots.push(spot);
      },
      true,
      `Spot ${spot.mode === 'heal' ? 'Heal' : 'Clone'}`
    );
  };

  const handleUpdateSpot = (
    id: string,
    patch: Partial<SpotRemovalItem>,
    persist: boolean
  ) => {
    handleMutate(
      (d) => {
        const sp = d.spots.find((s) => s.id === id);
        if (sp) Object.assign(sp, patch);
      },
      persist,
      'Refine Spot Removal'
    );
  };

  const activeMask =
    activePhoto.editSettings.masks.find((m) => m.id === activeMaskId) ??
    activePhoto.editSettings.masks[0] ??
    null;
  const activeMaskComp =
    activeMask?.components.find((c) => c.id === activeMaskCompId) ??
    activeMask?.components[0] ??
    null;

  const handleSelectMobileTool = (tab: MobileToolTab) => {
    const next = mobileTool === tab ? null : tab;
    setMobileTool(next);
    setCropMode(next === 'crop');
    setMaskMode(next === 'mask');
    setSpotMode(next === 'spot');
    if (next !== 'light') setEyedropperActive(false);
    if (next !== 'color') setTatMode(null);
    if (next !== 'crop') setGuidedActive(false);
  };

  return (
    <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
      {/* Desktop Left Panel: Presets (Hover Preview), Snapshots, History, Photos */}
      <div className="hidden lg:flex shrink-0">
        <DevelopLeftPanel
          activePhoto={activePhoto}
          presetIntensity={presetIntensity}
          onChangePresetIntensity={setPresetIntensity}
          onHoverPreset={setHoveredPreset}
          onOpenCopyDialog={() => setDialogMode('copy')}
          onOpenSyncDialog={() => setDialogMode('sync')}
        />
      </div>

      {/* Center: WebGL2 Canvas + Zoom & Before/After Toolbar */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 relative">
        {/* Mobile Quick Action Header Bar */}
        <div className="md:hidden shrink-0 bg-lr-panel border-b border-lr-border px-2 py-1 flex items-center justify-between gap-1 text-xs">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void undoEdit(activePhoto.id)}
              className="p-1.5 rounded bg-lr-surface text-lr-text active:bg-lr-elevated"
              aria-label="Undo edit"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void redoEdit(activePhoto.id)}
              className="p-1.5 rounded bg-lr-surface text-lr-text active:bg-lr-elevated"
              aria-label="Redo edit"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={histogram === null}
              onClick={handleAutoTone}
              className="px-2 py-1 rounded bg-lr-surface disabled:opacity-40 text-[11px] font-medium text-lr-accent"
            >
              Auto
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowFalseColor((v) => !v)}
              className={`px-1.5 py-1 rounded text-[10px] font-mono border ${
                showFalseColor
                  ? 'bg-emerald-600 border-emerald-500 text-white'
                  : 'bg-lr-surface border-lr-border text-lr-muted'
              }`}
            >
              IRE
            </button>
            <button
              type="button"
              onClick={() =>
                setCompareMode((m) => (m === 'split' ? 'off' : 'split'))
              }
              className={`px-1.5 py-1 rounded text-[10px] border ${
                compareMode === 'split'
                  ? 'bg-lr-accent border-lr-accent text-white'
                  : 'bg-lr-surface border-lr-border text-lr-muted'
              }`}
            >
              Split
            </button>
            <button
              type="button"
              onClick={() => setShowRecipeQr(true)}
              className="p-1.5 rounded bg-lr-surface border border-lr-border text-lr-text"
              aria-label="Share recipe QR"
            >
              <QrCode className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {hoveredPreset && (
          <div className="absolute top-12 md:top-3 left-3 z-30 px-2.5 py-1 rounded bg-black/80 border border-lr-accent text-[11px] text-white pointer-events-none">
            Previewing Preset: {hoveredPreset.name} ({presetIntensity}%)
          </div>
        )}

        <DevelopCanvas
          photoId={activePhoto.id}
          blobId={activePhoto.parentPhotoId ?? activePhoto.id}
          filename={activePhoto.filename}
          imageWidth={activePhoto.width}
          imageHeight={activePhoto.height}
          settings={displayedSettings}
          isDragging={isDraggingSlider || hoveredPreset !== null}
          showClipping={showClipping}
          showFalseColor={showFalseColor}
          compareMode={compareMode}
          cropMode={cropMode}
          cropGridOverlay={cropGridOverlay}
          spotMode={spotMode}
          selectedSpotId={selectedSpotId}
          spotBrush={spotBrush}
          maskMode={maskMode}
          activeMask={activeMask}
          activeMaskComponent={activeMaskComp}
          showMaskOverlay={showMaskOverlay}
          maskOverlayConfig={maskOverlayConfig}
          brushConfig={brushConfig}
          eyedropperActive={eyedropperActive}
          tatMode={tatMode}
          guidedActive={guidedActive}
          zoomPreset={zoomPreset}
          onChangeZoomPreset={setZoomPreset}
          onEyedropperPick={(wb) => {
            setEyedropperActive(false);
            handleSliderCommit('White Balance Eyedropper', wb);
          }}
          onTatDragStart={() => setIsDraggingSlider(true)}
          onTatAdjust={(mode, nextValues) =>
            handleMutate((d) => {
              d.hsl[mode] = nextValues;
            }, false)
          }
          onTatDragEnd={() => handleSliderCommit('HSL Targeted Adjustment')}
          onCropDragStart={() => setIsDraggingSlider(true)}
          onChangeCrop={handleChangeCrop}
          onSelectSpot={setSelectedSpotId}
          onAddSpot={handleAddSpot}
          onUpdateSpot={handleUpdateSpot}
          onMutateMasks={handleMutateMasks}
          onAddGuidedLine={handleAddGuidedLine}
          onHistogramUpdate={setHistogram}
        />

        {/* Desktop Bottom Develop Viewport Toolbar */}
        <div className="hidden md:flex min-h-9 bg-lr-panel border-t border-lr-border px-3 py-1 flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() =>
                currentIndex > 0 &&
                selectPhoto(photos[currentIndex - 1].id, 'single')
              }
              disabled={currentIndex <= 0}
              className="p-1 rounded bg-lr-surface hover:bg-lr-elevated disabled:opacity-35"
              aria-label="Previous photo"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                currentIndex < photos.length - 1 &&
                selectPhoto(photos[currentIndex + 1].id, 'single')
              }
              disabled={currentIndex >= photos.length - 1}
              className="p-1 rounded bg-lr-surface hover:bg-lr-elevated disabled:opacity-35"
              aria-label="Next photo"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <span className="truncate text-lr-text font-medium max-w-[140px]">
              {activePhoto.filename}
            </span>
          </div>

          <div
            className="flex items-center bg-lr-canvas border border-lr-border rounded p-0.5 text-[11px]"
            role="group"
            aria-label="Before and After comparison mode"
          >
            <button
              type="button"
              onClick={() => setCompareMode('off')}
              className={`px-2 py-0.5 rounded ${
                compareMode === 'off'
                  ? 'bg-lr-elevated text-white'
                  : 'text-lr-muted hover:text-lr-text'
              }`}
            >
              After
            </button>
            <button
              type="button"
              onClick={() =>
                setCompareMode((m) => (m === 'before' ? 'off' : 'before'))
              }
              className={`px-2 py-0.5 rounded ${
                compareMode === 'before'
                  ? 'bg-lr-elevated text-white'
                  : 'text-lr-muted hover:text-lr-text'
              }`}
              title="Toggle Before (\)"
            >
              Before (\)
            </button>
            <button
              type="button"
              onClick={() => setCompareMode('split')}
              className={`px-1.5 py-0.5 rounded flex items-center gap-1 ${
                compareMode === 'split'
                  ? 'bg-lr-elevated text-white'
                  : 'text-lr-muted hover:text-lr-text'
              }`}
              title="Split-screen wipe slider"
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Split</span>
            </button>
            <button
              type="button"
              onClick={() => setCompareMode('side-by-side')}
              className={`px-1.5 py-0.5 rounded flex items-center gap-1 ${
                compareMode === 'side-by-side'
                  ? 'bg-lr-elevated text-white'
                  : 'text-lr-muted hover:text-lr-text'
              }`}
              title="Side-by-side Before and After"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Side</span>
            </button>
          </div>

          <div
            className="flex items-center bg-lr-canvas border border-lr-border rounded p-0.5 text-[11px] font-mono"
            role="group"
            aria-label="Zoom level"
          >
            {(
              [
                ['fit', 'Fit'],
                ['fill', 'Fill'],
                ['100', '100%'],
                ['200', '200%'],
              ] as Array<[ZoomPreset, string]>
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => setZoomPreset(preset)}
                className={`px-1.5 py-0.5 rounded ${
                  zoomPreset === preset
                    ? 'bg-lr-elevated text-white'
                    : 'text-lr-muted hover:text-lr-text'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </main>

      {/* Mobile Lightroom-Style Collapsible Tool Tray + Bottom Horizontal Tool Dock */}
      <div className="md:hidden shrink-0 flex flex-col bg-lr-panel border-t border-lr-border">
        {mobileTool && (
          <div className="max-h-[40vh] overflow-y-auto border-b border-lr-border">
            {mobileTool === 'presets' && (
              <div className="p-3 space-y-3">
                <EditSlider
                  label="Preset Intensity"
                  value={presetIntensity}
                  min={0}
                  max={200}
                  defaultValue={100}
                  formatValue={(v) => `${v}%`}
                  onChange={setPresetIntensity}
                />
                <div className="flex gap-2 overflow-x-auto pb-1.5">
                  {presets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        void applyPresetToPhoto(
                          activePhoto.id,
                          preset,
                          presetIntensity
                        )
                      }
                      className="shrink-0 w-28 px-2.5 py-2 rounded-md bg-lr-canvas hover:bg-lr-elevated border border-lr-border text-left"
                    >
                      <div className="text-[10px] uppercase tracking-wider text-lr-accent truncate">
                        {preset.group}
                      </div>
                      <div className="text-xs font-medium text-white truncate mt-0.5">
                        {preset.name}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mobileTool === 'light' && (
              <BasicPanel
                settings={activePhoto.editSettings}
                eyedropperActive={eyedropperActive}
                onToggleEyedropper={() => {
                  setTatMode(null);
                  setGuidedActive(false);
                  setCropMode(false);
                  setEyedropperActive((prev) => !prev);
                }}
                onAutoTone={handleAutoTone}
                canAutoTone={histogram !== null}
                onDragStart={() => setIsDraggingSlider(true)}
                onChange={handleSliderChange}
                onCommit={(patch) => handleSliderCommit('Basic Adjustment', patch)}
                onResetBasic={handleResetBasic}
              />
            )}

            {mobileTool === 'color' && (
              <>
                <HslPanel
                  settings={activePhoto.editSettings}
                  tatMode={tatMode}
                  onToggleTat={(mode) => {
                    setEyedropperActive(false);
                    setGuidedActive(false);
                    setCropMode(false);
                    setTatMode((prev) => (prev === mode ? null : mode));
                  }}
                  onDragStart={() => setIsDraggingSlider(true)}
                  onMutate={(r, p) => handleMutate(r, p, 'HSL / Color')}
                  onCommit={() => handleSliderCommit('HSL / Color')}
                />
                <ColorGradingPanel
                  settings={activePhoto.editSettings}
                  onDragStart={() => setIsDraggingSlider(true)}
                  onMutate={(r, p) => handleMutate(r, p, 'Color Grading')}
                  onCommit={() => handleSliderCommit('Color Grading')}
                />
              </>
            )}

            {mobileTool === 'curve' && (
              <ToneCurvePanel
                settings={activePhoto.editSettings}
                onDragStart={() => setIsDraggingSlider(true)}
                onMutate={(r, p) => handleMutate(r, p, 'Tone Curve')}
                onCommit={() => handleSliderCommit('Tone Curve')}
              />
            )}

            {mobileTool === 'look' && (
              <CinemaLookPanel
                settings={activePhoto.editSettings}
                defaultOpen
                onDragStart={() => setIsDraggingSlider(true)}
                onMutate={(r, p, label) =>
                  handleMutate(r, p, label ?? 'Cinema Look')
                }
                onCommit={(label) => handleSliderCommit(label)}
                onOpenRecipeQr={() => setShowRecipeQr(true)}
              />
            )}

            {mobileTool === 'fx' && (
              <>
                <EffectsPanel
                  settings={activePhoto.editSettings}
                  onDragStart={() => setIsDraggingSlider(true)}
                  onMutate={(r, p) => handleMutate(r, p, 'Effects')}
                  onCommit={() => handleSliderCommit('Effects')}
                />
                <DetailPanel
                  settings={activePhoto.editSettings}
                  onDragStart={() => setIsDraggingSlider(true)}
                  onMutate={(r, p) => handleMutate(r, p, 'Detail')}
                  onCommit={() => handleSliderCommit('Detail')}
                />
                <CalibrationPanel
                  settings={activePhoto.editSettings}
                  onMutate={(r, p) => handleMutate(r, p, 'Camera Calibration')}
                />
              </>
            )}

            {mobileTool === 'crop' && (
              <>
                <CropPanel
                  crop={activePhoto.editSettings.crop}
                  imageWidth={activePhoto.width}
                  imageHeight={activePhoto.height}
                  gridOverlay={cropGridOverlay}
                  onChangeGridOverlay={setCropGridOverlay}
                  onDragStart={() => setIsDraggingSlider(true)}
                  onChangeCrop={handleChangeCrop}
                  onDone={() => handleSelectMobileTool('crop')}
                />
                <TransformPanel
                  settings={activePhoto.editSettings}
                  guidedActive={guidedActive}
                  onToggleGuided={() => setGuidedActive((prev) => !prev)}
                  onClearGuides={() =>
                    handleMutate(
                      (d) => {
                        d.transform.guidedLines = [];
                        d.transform.rotate = 0;
                        d.transform.vertical = 0;
                        d.transform.horizontal = 0;
                      },
                      true,
                      'Reset Guided Upright'
                    )
                  }
                  onDragStart={() => setIsDraggingSlider(true)}
                  onMutate={(r, p) => handleMutate(r, p, 'Transform')}
                  onCommit={() => handleSliderCommit('Transform')}
                />
              </>
            )}

            {mobileTool === 'mask' && (
              <MaskingPanel
                masks={activePhoto.editSettings.masks}
                activeMaskId={activeMask?.id ?? null}
                activeComponentId={activeMaskComp?.id ?? null}
                showMaskOverlay={showMaskOverlay}
                overlayConfig={maskOverlayConfig}
                brushConfig={brushConfig}
                clipboardCount={maskClipboard?.masks.length ?? 0}
                onChangeBrushConfig={setBrushConfig}
                onChangeOverlayConfig={setMaskOverlayConfig}
                onToggleMaskOverlay={() => setShowMaskOverlay((prev) => !prev)}
                onSelectMask={(mid, cid) => {
                  setActiveMaskId(mid);
                  setActiveMaskCompId(cid ?? null);
                }}
                onSelectComponent={setActiveMaskCompId}
                onCopyMasks={(masksToCopy) =>
                  copyMasksToClipboard(activePhoto.filename, masksToCopy)
                }
                onPasteMasks={handlePasteMasks}
                onMutateMasks={handleMutateMasks}
                onDragStart={() => setIsDraggingSlider(true)}
                onCommit={(label) => handleSliderCommit(label)}
                onDone={() => handleSelectMobileTool('mask')}
              />
            )}

            {mobileTool === 'spot' && (
              <SpotRemovalPanel
                spots={activePhoto.editSettings.spots}
                selectedSpotId={selectedSpotId}
                brush={spotBrush}
                onChangeBrush={setSpotBrush}
                onSelectSpot={setSelectedSpotId}
                onUpdateSpot={handleUpdateSpot}
                onDeleteSpot={(id) => {
                  handleMutate(
                    (d) => {
                      d.spots = d.spots.filter((s) => s.id !== id);
                    },
                    true,
                    'Delete Spot'
                  );
                  if (selectedSpotId === id) setSelectedSpotId(null);
                }}
                onClearAll={() => {
                  handleMutate(
                    (d) => {
                      d.spots = [];
                    },
                    true,
                    'Clear All Spots'
                  );
                  setSelectedSpotId(null);
                }}
                onDragStart={() => setIsDraggingSlider(true)}
                onDone={() => handleSelectMobileTool('spot')}
              />
            )}

            {mobileTool === 'scope' && (
              <HistogramPanel
                photo={activePhoto}
                histogram={histogram}
                showClipping={showClipping}
                showFalseColor={showFalseColor}
                onToggleClipping={() => setShowClipping((prev) => !prev)}
                onToggleFalseColor={() => setShowFalseColor((prev) => !prev)}
              />
            )}

            {mobileTool === 'history' && (
              <DevelopLeftPanel
                activePhoto={activePhoto}
                presetIntensity={presetIntensity}
                onChangePresetIntensity={setPresetIntensity}
                onHoverPreset={setHoveredPreset}
                onOpenCopyDialog={() => setDialogMode('copy')}
                onOpenSyncDialog={() => setDialogMode('sync')}
              />
            )}
          </div>
        )}

        {/* Horizontal Scrollable Mobile Tool Dock */}
        <div
          className="flex items-center gap-1 px-2 py-1.5 overflow-x-auto select-none bg-lr-canvas/90"
          role="toolbar"
          aria-label="Mobile Develop tools"
        >
          {MOBILE_TOOL_TABS.map(({ id, label, icon: Icon }) => {
            const active = mobileTool === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectMobileTool(id)}
                className={`shrink-0 flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-md text-[10px] font-medium transition-colors ${
                  active
                    ? 'bg-lr-accent text-white'
                    : 'text-lr-muted hover:text-white bg-lr-panel/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop Right Panel: Histogram + Tools Strip + Panels 2..10 */}
      <aside
        className="hidden md:flex md:w-72 bg-lr-panel border-l border-lr-border flex-col shrink-0 overflow-y-auto"
        aria-label="Develop editing panels"
      >
        <HistogramPanel
          photo={activePhoto}
          histogram={histogram}
          showClipping={showClipping}
          showFalseColor={showFalseColor}
          onToggleClipping={() => setShowClipping((prev) => !prev)}
          onToggleFalseColor={() => setShowFalseColor((prev) => !prev)}
        />

        {/* Tools Strip */}
        <div
          className="px-3 py-1.5 border-b border-lr-border bg-lr-canvas/70 flex items-center justify-around"
          role="toolbar"
          aria-label="Develop tools strip"
        >
          <button
            type="button"
            onClick={() => {
              setEyedropperActive(false);
              setTatMode(null);
              setGuidedActive(false);
              setSpotMode(false);
              setMaskMode(false);
              setCropMode((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] transition-colors ${
              cropMode
                ? 'bg-lr-accent text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
            title="Crop & Rotate Overlay (R)"
            aria-pressed={cropMode}
          >
            <Crop className="w-3.5 h-3.5" />
            <span>Crop (R)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEyedropperActive(false);
              setTatMode(null);
              setGuidedActive(false);
              setCropMode(false);
              setMaskMode(false);
              setSpotMode((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] transition-colors ${
              spotMode
                ? 'bg-lr-accent text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
            title="Spot Removal — Heal / Clone (Q)"
            aria-pressed={spotMode}
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>Spot (Q)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEyedropperActive(false);
              setTatMode(null);
              setGuidedActive(false);
              setCropMode(false);
              setSpotMode(false);
              setMaskMode((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] transition-colors ${
              maskMode
                ? 'bg-lr-accent text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
            title="Local Adjustment Masks (K)"
            aria-pressed={maskMode}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Mask (K)</span>
          </button>
        </div>

        {cropMode && (
          <CropPanel
            crop={activePhoto.editSettings.crop}
            imageWidth={activePhoto.width}
            imageHeight={activePhoto.height}
            gridOverlay={cropGridOverlay}
            onChangeGridOverlay={setCropGridOverlay}
            onDragStart={() => setIsDraggingSlider(true)}
            onChangeCrop={handleChangeCrop}
            onDone={() => setCropMode(false)}
          />
        )}

        {spotMode && (
          <SpotRemovalPanel
            spots={activePhoto.editSettings.spots}
            selectedSpotId={selectedSpotId}
            brush={spotBrush}
            onChangeBrush={setSpotBrush}
            onSelectSpot={setSelectedSpotId}
            onUpdateSpot={handleUpdateSpot}
            onDeleteSpot={(id) => {
              handleMutate(
                (d) => {
                  d.spots = d.spots.filter((s) => s.id !== id);
                },
                true,
                'Delete Spot'
              );
              if (selectedSpotId === id) setSelectedSpotId(null);
            }}
            onClearAll={() => {
              handleMutate(
                (d) => {
                  d.spots = [];
                },
                true,
                'Clear All Spots'
              );
              setSelectedSpotId(null);
            }}
            onDragStart={() => setIsDraggingSlider(true)}
            onDone={() => setSpotMode(false)}
          />
        )}

        {maskMode && (
          <MaskingPanel
            masks={activePhoto.editSettings.masks}
            activeMaskId={activeMask?.id ?? null}
            activeComponentId={activeMaskComp?.id ?? null}
            showMaskOverlay={showMaskOverlay}
            overlayConfig={maskOverlayConfig}
            brushConfig={brushConfig}
            clipboardCount={maskClipboard?.masks.length ?? 0}
            onChangeBrushConfig={setBrushConfig}
            onChangeOverlayConfig={setMaskOverlayConfig}
            onToggleMaskOverlay={() => setShowMaskOverlay((prev) => !prev)}
            onSelectMask={(mid, cid) => {
              setActiveMaskId(mid);
              setActiveMaskCompId(cid ?? null);
            }}
            onSelectComponent={setActiveMaskCompId}
            onCopyMasks={(masksToCopy) =>
              copyMasksToClipboard(activePhoto.filename, masksToCopy)
            }
            onPasteMasks={handlePasteMasks}
            onMutateMasks={handleMutateMasks}
            onDragStart={() => setIsDraggingSlider(true)}
            onCommit={(label) => handleSliderCommit(label)}
            onDone={() => setMaskMode(false)}
          />
        )}

        <BasicPanel
          settings={activePhoto.editSettings}
          eyedropperActive={eyedropperActive}
          onToggleEyedropper={() => {
            setTatMode(null);
            setGuidedActive(false);
            setCropMode(false);
            setEyedropperActive((prev) => !prev);
          }}
          onAutoTone={handleAutoTone}
          canAutoTone={histogram !== null}
          onDragStart={() => setIsDraggingSlider(true)}
          onChange={handleSliderChange}
          onCommit={(patch) => handleSliderCommit('Basic Adjustment', patch)}
          onResetBasic={handleResetBasic}
        />

        <ToneCurvePanel
          settings={activePhoto.editSettings}
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p) => handleMutate(r, p, 'Tone Curve')}
          onCommit={() => handleSliderCommit('Tone Curve')}
        />

        <HslPanel
          settings={activePhoto.editSettings}
          tatMode={tatMode}
          onToggleTat={(mode) => {
            setEyedropperActive(false);
            setGuidedActive(false);
            setCropMode(false);
            setTatMode((prev) => (prev === mode ? null : mode));
          }}
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p) => handleMutate(r, p, 'HSL / Color')}
          onCommit={() => handleSliderCommit('HSL / Color')}
        />

        <ColorGradingPanel
          settings={activePhoto.editSettings}
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p) => handleMutate(r, p, 'Color Grading')}
          onCommit={() => handleSliderCommit('Color Grading')}
        />

        <CinemaLookPanel
          settings={activePhoto.editSettings}
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p, label) =>
            handleMutate(r, p, label ?? 'Cinema Look')
          }
          onCommit={(label) => handleSliderCommit(label)}
          onOpenRecipeQr={() => setShowRecipeQr(true)}
        />

        <DetailPanel
          settings={activePhoto.editSettings}
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p) => handleMutate(r, p, 'Detail')}
          onCommit={() => handleSliderCommit('Detail')}
        />

        <TransformPanel
          settings={activePhoto.editSettings}
          guidedActive={guidedActive}
          onToggleGuided={() => {
            setEyedropperActive(false);
            setTatMode(null);
            setCropMode(false);
            setGuidedActive((prev) => !prev);
          }}
          onClearGuides={() =>
            handleMutate(
              (d) => {
                d.transform.guidedLines = [];
                d.transform.rotate = 0;
                d.transform.vertical = 0;
                d.transform.horizontal = 0;
              },
              true,
              'Reset Guided Upright'
            )
          }
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p) => handleMutate(r, p, 'Transform')}
          onCommit={() => handleSliderCommit('Transform')}
        />

        <EffectsPanel
          settings={activePhoto.editSettings}
          onDragStart={() => setIsDraggingSlider(true)}
          onMutate={(r, p) => handleMutate(r, p, 'Effects')}
          onCommit={() => handleSliderCommit('Effects')}
        />

        <CalibrationPanel
          settings={activePhoto.editSettings}
          onMutate={(r, p) => handleMutate(r, p, 'Camera Calibration')}
        />

        <div className="mt-auto p-3 border-t border-lr-border bg-lr-panel">
          <button
            type="button"
            onClick={() => void resetPhotoEdits(activePhoto.id)}
            disabled={!activePhoto.hasEdits}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border disabled:opacity-40 text-xs font-medium text-lr-text transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset All Edits</span>
          </button>
        </div>
      </aside>

      {/* Copy / Sync Settings Modal */}
      {dialogMode && (
        <CopySyncDialog
          mode={dialogMode}
          sourceFilename={activePhoto.filename}
          targetCount={Math.max(0, selectedIds.length - 1)}
          onClose={() => setDialogMode(null)}
          onConfirm={(groups) => {
            if (dialogMode === 'copy') {
              copySettingsToClipboard(activePhoto.id, groups);
            } else {
              void syncSettingsAcrossSelection(activePhoto.id, groups);
            }
          }}
        />
      )}

      {/* Share / Import Edit Recipe QR Code Modal */}
      {showRecipeQr && (
        <RecipeShareModal
          photoFilename={activePhoto.filename}
          settings={activePhoto.editSettings}
          onApplyRecipe={(patch) => {
            void importSidecarToPhoto(
              activePhoto.id,
              patch,
              'Apply Shared Recipe'
            );
          }}
          onClose={() => setShowRecipeQr(false)}
        />
      )}
    </div>
  );
};
