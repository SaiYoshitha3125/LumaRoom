import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileImage,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import { db } from '@/db/database';
import {
  BUILT_IN_EXPORT_PRESETS,
  computeExportDimensions,
  formatExportFilename,
} from '@/lib/exportHelpers';
import {
  runBatchExport,
  type BatchExportProgress,
} from '@/lib/exportService';
import { formatFileSize } from '@/lib/format';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { ExportPreset } from '@/types/models';

const TEMPLATE_TOKENS = [
  '{original}',
  '{date}',
  '{seq}',
  '{camera}',
  '{iso}',
  '{rating}',
];

export const ExportModule: React.FC = () => {
  const photos = useCatalogStore((s) => s.photos);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const setActiveModule = useCatalogStore((s) => s.setActiveModule);
  const pushNotice = useCatalogStore((s) => s.pushNotice);

  const [customPresets, setCustomPresets] = useState<ExportPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [scope, setScope] = useState<'selected' | 'all'>(() =>
    selectedIds.length > 0 ? 'selected' : 'all'
  );

  const [config, setConfig] = useState<ExportPreset>(() => ({
    ...BUILT_IN_EXPORT_PRESETS[0],
    watermark: { ...BUILT_IN_EXPORT_PRESETS[0].watermark! },
  }));

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<BatchExportProgress | null>(null);
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void db.exportPresets.toArray().then(setCustomPresets);
  }, []);

  const targetPhotos = useMemo(() => {
    if (scope === 'selected' && selectedIds.length > 0) {
      const idSet = new Set(selectedIds);
      return photos.filter((p) => idSet.has(p.id));
    }
    return photos;
  }, [scope, selectedIds, photos]);

  const samplePhoto = targetPhotos[0] ?? null;
  const sampleFilename = samplePhoto
    ? formatExportFilename(config.filenameTemplate, samplePhoto, 1, config.format)
    : 'photo.jpg';

  const sampleDimensions = useMemo(() => {
    if (!samplePhoto) return null;
    const croppedW = Math.round(
      samplePhoto.width * samplePhoto.editSettings.crop.width
    );
    const croppedH = Math.round(
      samplePhoto.height * samplePhoto.editSettings.crop.height
    );
    return computeExportDimensions(croppedW, croppedH, config);
  }, [samplePhoto, config]);

  const allPresets = useMemo(
    () => [...BUILT_IN_EXPORT_PRESETS, ...customPresets],
    [customPresets]
  );

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const saved: ExportPreset = {
      ...JSON.parse(JSON.stringify(config)),
      id: `user-export-${Date.now()}`,
      name: trimmed,
    };
    await db.exportPresets.put(saved);
    setCustomPresets((prev) => [...prev, saved]);
    setNewPresetName('');
    pushNotice('info', `Saved export preset "${trimmed}".`);
  };

  const handleDeleteCustomPreset = async (id: string) => {
    await db.exportPresets.delete(id);
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
  };

  const handleStartExport = async () => {
    if (targetPhotos.length === 0 || exporting) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setExporting(true);
    setLastSummary(null);
    setProgress({
      completed: 0,
      total: targetPhotos.length,
      currentFilename: sampleFilename,
      exportedBytes: 0,
    });

    const result = await runBatchExport(
      targetPhotos,
      config,
      (p) => setProgress(p),
      controller.signal
    );

    setExporting(false);
    abortRef.current = null;

    const msg = controller.signal.aborted
      ? `Export cancelled after ${result.exported} file(s).`
      : result.failed > 0
        ? `Exported ${result.exported} photo(s); ${result.failed} failed.`
        : `Successfully exported ${result.exported} photo${result.exported === 1 ? '' : 's'}.`;
    setLastSummary(msg);
    pushNotice(result.failed > 0 ? 'warning' : 'info', msg);
  };

  const wm = config.watermark ?? {
    enabled: false,
    text: '© LumaRoom',
    position: 'bottom-right' as const,
    opacity: 60,
    size: 3,
  };

  if (photos.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <FileImage className="w-8 h-8 text-lr-muted mb-3" />
        <h2 className="text-sm font-medium text-lr-text mb-1">
          No photos in catalog to export
        </h2>
        <p className="text-xs text-lr-muted max-w-sm mb-4">
          Import photos in Library first, then return here to batch export.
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

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden bg-lr-canvas">
      {/* Left Sidebar: Export Presets */}
      <aside
        className="w-full md:w-64 bg-lr-panel border-b md:border-b-0 md:border-r border-lr-border p-3 flex flex-col shrink-0 overflow-y-auto select-none"
        aria-label="Export presets"
      >
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted mb-2">
          Export Presets
        </h2>

        <div className="space-y-1 mb-4">
          {allPresets.map((preset) => {
            const isBuiltIn = preset.id.startsWith('export-');
            const active = config.id === preset.id;
            return (
              <div
                key={preset.id}
                className={`group flex items-center justify-between rounded px-2 py-1.5 text-xs transition-colors ${
                  active
                    ? 'bg-lr-elevated text-white border border-lr-accent/70'
                    : 'text-lr-text hover:bg-lr-surface'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setConfig({
                      ...JSON.parse(JSON.stringify(preset)),
                      watermark: preset.watermark
                        ? { ...preset.watermark }
                        : { ...wm },
                    })
                  }
                  className="flex-1 text-left truncate"
                >
                  {preset.name}
                </button>
                {!isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteCustomPreset(preset.id)}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-lr-muted hover:text-rose-400"
                    aria-label={`Delete export preset ${preset.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <form onSubmit={handleSavePreset} className="mt-auto pt-3 border-t border-lr-border flex gap-1">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            placeholder="Save current as preset..."
            aria-label="New export preset name"
            className="flex-1 min-w-0 bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text placeholder:text-lr-muted focus:outline-none focus:border-lr-accent"
          />
          <button
            type="submit"
            className="p-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
            title="Save Export Preset"
            aria-label="Save export preset"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>
      </aside>

      {/* Main Export Settings Form */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="max-w-3xl mx-auto space-y-5">
            {/* Scope & Live Preview Summary */}
            <section className="rounded bg-lr-panel border border-lr-border p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                  1. Batch Queue &amp; File Naming
                </h2>
                <div className="flex bg-lr-canvas border border-lr-border rounded p-0.5 text-xs">
                  <button
                    type="button"
                    disabled={selectedIds.length === 0}
                    onClick={() => setScope('selected')}
                    className={`px-2.5 py-0.5 rounded disabled:opacity-40 ${
                      scope === 'selected'
                        ? 'bg-lr-elevated text-white'
                        : 'text-lr-muted hover:text-lr-text'
                    }`}
                  >
                    Selected ({selectedIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('all')}
                    className={`px-2.5 py-0.5 rounded ${
                      scope === 'all'
                        ? 'bg-lr-elevated text-white'
                        : 'text-lr-muted hover:text-lr-text'
                    }`}
                  >
                    All Catalog ({photos.length})
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="export-template"
                  className="block text-[11px] text-lr-muted"
                >
                  Filename Template
                </label>
                <input
                  id="export-template"
                  type="text"
                  value={config.filenameTemplate}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, filenameTemplate: e.target.value }))
                  }
                  className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs font-mono text-lr-text focus:outline-none focus:border-lr-accent"
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {TEMPLATE_TOKENS.map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      onClick={() =>
                        setConfig((c) => ({
                          ...c,
                          filenameTemplate: `${c.filenameTemplate}_${tok}`,
                        }))
                      }
                      className="px-1.5 py-0.5 rounded bg-lr-canvas hover:bg-lr-surface border border-lr-border font-mono text-[10px] text-lr-muted hover:text-white"
                    >
                      {tok}
                    </button>
                  ))}
                </div>
                <div className="text-[11px] text-lr-muted pt-1">
                  Preview:{' '}
                  <span className="font-mono text-lr-accent">
                    {sampleFilename}
                  </span>
                  {sampleDimensions && (
                    <span className="ml-2 font-mono text-lr-text/80">
                      ({sampleDimensions.width} × {sampleDimensions.height} px)
                    </span>
                  )}
                </div>
              </div>
            </section>

            {/* File Settings & Colour Space */}
            <section className="rounded bg-lr-panel border border-lr-border p-4 space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                2. File Format &amp; Colour Space
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="export-format"
                    className="block text-[11px] text-lr-muted mb-1"
                  >
                    Image Format
                  </label>
                  <select
                    id="export-format"
                    value={config.format}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        format: e.target.value as ExportPreset['format'],
                      }))
                    }
                    className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
                  >
                    <option value="jpeg">JPEG (8-bit Lossy)</option>
                    <option value="png">PNG (8-bit Lossless)</option>
                    <option value="webp">WebP (Modern Web)</option>
                    <option value="tiff">TIFF (16-bit Uncompressed Print)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="export-colorspace"
                    className="block text-[11px] text-lr-muted mb-1"
                  >
                    Colour Space
                  </label>
                  <select
                    id="export-colorspace"
                    value={config.colorSpace}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        colorSpace: e.target.value as ExportPreset['colorSpace'],
                      }))
                    }
                    className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
                  >
                    <option value="srgb">sRGB IEC61966-2.1 (Web Standard)</option>
                    <option value="display-p3">Display P3 (Wide Gamut Screens)</option>
                    <option value="adobe-rgb">AdobeRGB (1998 · Print)</option>
                  </select>
                </div>
              </div>

              {(config.format === 'jpeg' || config.format === 'webp') && (
                <EditSlider
                  label="Quality"
                  value={config.quality}
                  min={10}
                  max={100}
                  defaultValue={85}
                  formatValue={(v) => `${v}%`}
                  onChange={(quality) => setConfig((c) => ({ ...c, quality }))}
                />
              )}
            </section>

            {/* Image Sizing & Output Sharpening */}
            <section className="rounded bg-lr-panel border border-lr-border p-4 space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                3. Image Sizing &amp; Output Sharpening
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="export-resize"
                    className="block text-[11px] text-lr-muted mb-1"
                  >
                    Resize Mode
                  </label>
                  <select
                    id="export-resize"
                    value={config.resizeMode}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        resizeMode: e.target.value as ExportPreset['resizeMode'],
                      }))
                    }
                    className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
                  >
                    <option value="original">Original Resolution</option>
                    <option value="longEdge">Long Edge (px)</option>
                    <option value="shortEdge">Short Edge (px)</option>
                    <option value="fit">Fit Within W × H (px)</option>
                    <option value="percentage">Percentage (%)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="export-sharpen"
                    className="block text-[11px] text-lr-muted mb-1"
                  >
                    Output Sharpening
                  </label>
                  <select
                    id="export-sharpen"
                    value={config.sharpenFor}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        sharpenFor: e.target.value as ExportPreset['sharpenFor'],
                      }))
                    }
                    className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
                  >
                    <option value="none">None</option>
                    <option value="screen">Sharpen for Screen</option>
                    <option value="glossy">Sharpen for Glossy Paper</option>
                    <option value="matte">Sharpen for Matte Paper</option>
                  </select>
                </div>
              </div>

              {(config.resizeMode === 'longEdge' ||
                config.resizeMode === 'shortEdge') && (
                <div className="w-48">
                  <label
                    htmlFor="export-edge-px"
                    className="block text-[11px] text-lr-muted mb-1"
                  >
                    Target Pixels
                  </label>
                  <input
                    id="export-edge-px"
                    type="number"
                    min={64}
                    max={12000}
                    value={config.resizeWidth ?? 2048}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        resizeWidth: Number(e.target.value) || 2048,
                      }))
                    }
                    className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs font-mono text-lr-text"
                  />
                </div>
              )}

              {config.resizeMode === 'fit' && (
                <div className="flex items-center gap-3">
                  <div>
                    <label
                      htmlFor="export-fit-w"
                      className="block text-[11px] text-lr-muted mb-1"
                    >
                      Max Width (px)
                    </label>
                    <input
                      id="export-fit-w"
                      type="number"
                      min={64}
                      max={12000}
                      value={config.resizeWidth ?? 1920}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          resizeWidth: Number(e.target.value) || 1920,
                        }))
                      }
                      className="w-32 bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs font-mono text-lr-text"
                    />
                  </div>
                  <span className="mt-5 text-lr-muted">×</span>
                  <div>
                    <label
                      htmlFor="export-fit-h"
                      className="block text-[11px] text-lr-muted mb-1"
                    >
                      Max Height (px)
                    </label>
                    <input
                      id="export-fit-h"
                      type="number"
                      min={64}
                      max={12000}
                      value={config.resizeHeight ?? 1080}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          resizeHeight: Number(e.target.value) || 1080,
                        }))
                      }
                      className="w-32 bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs font-mono text-lr-text"
                    />
                  </div>
                </div>
              )}

              {config.resizeMode === 'percentage' && (
                <EditSlider
                  label="Scale Percentage"
                  value={config.resizePercent ?? 100}
                  min={10}
                  max={100}
                  defaultValue={100}
                  formatValue={(v) => `${v}%`}
                  onChange={(resizePercent) =>
                    setConfig((c) => ({ ...c, resizePercent }))
                  }
                />
              )}
            </section>

            {/* Metadata & Watermark */}
            <section className="rounded bg-lr-panel border border-lr-border p-4 space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                4. Metadata &amp; Watermark
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="export-metadata"
                    className="block text-[11px] text-lr-muted mb-1"
                  >
                    Metadata Policy
                  </label>
                  <select
                    id="export-metadata"
                    value={config.metadataMode}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        metadataMode: e.target.value as ExportPreset['metadataMode'],
                      }))
                    }
                    className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
                  >
                    <option value="all">Include All (Title, Camera, Keywords)</option>
                    <option value="copyright">Copyright Only</option>
                    <option value="none">Strip All Metadata (Privacy)</option>
                  </select>
                </div>

                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-xs text-lr-text cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wm.enabled}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          watermark: { ...wm, enabled: e.target.checked },
                        }))
                      }
                      className="accent-lr-accent"
                    />
                    <span>Apply Text Watermark</span>
                  </label>
                </div>
              </div>

              {wm.enabled && (
                <div className="p-3 rounded bg-lr-canvas/70 border border-lr-border space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="wm-text"
                        className="block text-[11px] text-lr-muted mb-1"
                      >
                        Watermark Text
                      </label>
                      <input
                        id="wm-text"
                        type="text"
                        value={wm.text}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            watermark: { ...wm, text: e.target.value },
                          }))
                        }
                        className="w-full bg-lr-panel border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wm-pos"
                        className="block text-[11px] text-lr-muted mb-1"
                      >
                        Position
                      </label>
                      <select
                        id="wm-pos"
                        value={wm.position}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            watermark: {
                              ...wm,
                              position: e.target
                                .value as NonNullable<ExportPreset['watermark']>['position'],
                            },
                          }))
                        }
                        className="w-full bg-lr-panel border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                      >
                        <option value="bottom-right">Bottom Right</option>
                        <option value="bottom-left">Bottom Left</option>
                        <option value="top-right">Top Right</option>
                        <option value="top-left">Top Left</option>
                        <option value="center">Center</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <EditSlider
                      label="Opacity"
                      value={wm.opacity}
                      min={10}
                      max={100}
                      defaultValue={60}
                      formatValue={(v) => `${v}%`}
                      onChange={(opacity) =>
                        setConfig((c) => ({
                          ...c,
                          watermark: { ...wm, opacity },
                        }))
                      }
                    />
                    <EditSlider
                      label="Text Size"
                      value={wm.size}
                      min={1}
                      max={10}
                      step={0.5}
                      defaultValue={3}
                      formatValue={(v) => `${v}%`}
                      onChange={(size) =>
                        setConfig((c) => ({
                          ...c,
                          watermark: { ...wm, size },
                        }))
                      }
                    />
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Sticky Export Action & Batch Progress Bar */}
        <footer className="bg-lr-panel border-t border-lr-border px-4 py-3 shrink-0">
          <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex-1 min-w-[200px]">
              {exporting && progress ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-lr-text font-medium truncate">
                      Exporting {progress.completed}/{progress.total} ·{' '}
                      {progress.currentFilename}
                    </span>
                    <span className="font-mono text-lr-muted ml-2">
                      {pct}% ({formatFileSize(progress.exportedBytes)})
                    </span>
                  </div>
                  <div className="h-1.5 bg-lr-canvas rounded-full overflow-hidden">
                    <div
                      className="h-full bg-lr-accent transition-all duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              ) : lastSummary ? (
                <div className="flex items-center gap-1.5 text-xs text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{lastSummary}</span>
                </div>
              ) : (
                <span className="text-xs text-lr-muted">
                  Ready to render {targetPhotos.length} photo
                  {targetPhotos.length === 1 ? '' : 's'} locally via WebGL2 +
                  Export Worker
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {exporting && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="flex items-center gap-1 px-3 py-1.5 rounded bg-rose-950/70 hover:bg-rose-900 border border-rose-700 text-xs text-rose-100"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )}
              <button
                type="button"
                disabled={exporting || targetPhotos.length === 0}
                onClick={() => void handleStartExport()}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded bg-lr-accent hover:bg-lr-accentHover disabled:opacity-40 text-white text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {exporting
                    ? 'Exporting...'
                    : `Export ${targetPhotos.length} Photo${targetPhotos.length === 1 ? '' : 's'}`}
                </span>
              </button>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
};
