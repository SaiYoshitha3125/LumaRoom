import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Eye,
  FileImage,
  FolderDown,
  Frame,
  Plus,
  Share2,
  Trash2,
  X,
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
  canNativeShareFiles,
  copyExportedImageToClipboard,
  runBatchExport,
  saveExportedFile,
  shareExportedFile,
  triggerBrowserDownload,
  type BatchExportProgress,
  type ExportedFileItem,
} from '@/lib/exportService';
import { formatFileSize } from '@/lib/format';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { ExportFrameSettings, ExportPreset } from '@/types/models';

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
  const [exportErrors, setExportErrors] = useState<string[]>([]);
  const [exportedFiles, setExportedFiles] = useState<ExportedFileItem[]>([]);
  const [previewFile, setPreviewFile] = useState<ExportedFileItem | null>(null);
  const [savedFileMsg, setSavedFileMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const exportedFilesRef = useRef<ExportedFileItem[]>([]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void db.exportPresets.toArray().then(setCustomPresets);
  }, []);

  useEffect(() => {
    exportedFilesRef.current = exportedFiles;
  }, [exportedFiles]);

  useEffect(() => {
    return () => {
      for (const f of exportedFilesRef.current) {
        URL.revokeObjectURL(f.url);
      }
    };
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

  const handleStartExport = async (mode: 'download' | 'share' = 'download') => {
    if (targetPhotos.length === 0 || exporting) return;
    // Revoke previous preview URLs before starting a new batch
    for (const prev of exportedFilesRef.current) {
      URL.revokeObjectURL(prev.url);
    }
    setExportedFiles([]);
    setExportErrors([]);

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

    try {
      const result = await runBatchExport(
        targetPhotos,
        config,
        (p) => setProgress(p),
        controller.signal,
        mode === 'download'
      );

      setExportedFiles(result.files);
      setExportErrors(result.errors);

      if (mode === 'share' && result.files.length === 1) {
        const shared = await shareExportedFile(result.files[0]);
        if (!shared) {
          triggerBrowserDownload(result.files[0].blob, result.files[0].filename);
        }
      }

      const msg = controller.signal.aborted
        ? `Export cancelled after ${result.exported} file(s).`
        : result.failed > 0
          ? `Exported ${result.exported} photo(s); ${result.failed} failed.`
          : `Successfully exported ${result.exported} photo${result.exported === 1 ? '' : 's'}.`;
      setLastSummary(msg);
      pushNotice(result.failed > 0 ? 'warning' : 'info', msg);
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unexpected export failure';
      setExportErrors([reason]);
      setLastSummary(`Export failed: ${reason}`);
      pushNotice('error', `Export failed: ${reason}`);
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const wm = config.watermark ?? {
    enabled: false,
    text: '© LumaRoom',
    position: 'bottom-right' as const,
    opacity: 60,
    size: 3,
  };

  const frame: ExportFrameSettings = config.frame ?? {
    enabled: false,
    style: 'polaroid',
    aspect: 'original',
    showExif: true,
    backgroundColor: '#ffffff',
    caption: '',
  };

  const supportsNativeShare = canNativeShareFiles();

  const handleSaveAs = async (file: ExportedFileItem) => {
    const outcome = await saveExportedFile(file);
    if (outcome === 'saved') {
      const msg = file.nativePath
        ? `Saved to ${file.nativePath}`
        : `Saved "${file.filename}" to your chosen folder.`;
      setSavedFileMsg(msg);
      pushNotice('info', msg);
    } else if (outcome === 'downloaded') {
      const msg = `Triggered download for "${file.filename}". Check your browser's Downloads folder.`;
      setSavedFileMsg(msg);
      pushNotice('info', msg);
    }
  };

  const handleCopyImage = async (file: ExportedFileItem) => {
    const ok = await copyExportedImageToClipboard(file);
    const msg = ok
      ? `Copied "${file.filename}" to clipboard (Ctrl+V to paste anywhere).`
      : 'Clipboard image copy is unavailable in this browser. Use Save As or right-click the preview image.';
    setSavedFileMsg(msg);
    pushNotice(ok ? 'info' : 'warning', msg);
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
      {/* Left Sidebar (Desktop) / Horizontal Preset Strip (Mobile) */}
      <aside
        className="w-full md:w-64 bg-lr-panel border-b md:border-b-0 md:border-r border-lr-border p-2.5 md:p-3 flex flex-col shrink-0 overflow-y-auto select-none"
        aria-label="Export presets"
      >
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted mb-2">
          Export Presets
        </h2>

        <div className="flex md:flex-col gap-1.5 md:gap-1 overflow-x-auto md:overflow-visible pb-1 md:pb-0 md:mb-4">
          {allPresets.map((preset) => {
            const isBuiltIn = preset.id.startsWith('export-');
            const active = config.id === preset.id;
            return (
              <div
                key={preset.id}
                className={`group flex items-center justify-between rounded px-2.5 md:px-2 py-1.5 text-xs shrink-0 md:shrink transition-colors ${
                  active
                    ? 'bg-lr-elevated text-white border border-lr-accent/70'
                    : 'bg-lr-surface/60 md:bg-transparent text-lr-text hover:bg-lr-surface border border-lr-border md:border-transparent'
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

        <form onSubmit={handleSavePreset} className="hidden md:flex mt-auto pt-3 border-t border-lr-border gap-1">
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
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="max-w-3xl mx-auto space-y-5">
            {/* Export Error Diagnostics (Always at top so failures are immediately visible) */}
            {exportErrors.length > 0 && (
              <section className="rounded bg-rose-950/50 border border-rose-700/60 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-medium text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Export diagnostics ({exportErrors.length})</span>
                </div>
                <ul className="text-[11px] text-rose-200/90 list-disc pl-5 space-y-0.5">
                  {exportErrors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Exported Files Preview & Direct Save/Open/Share Tray (Always at top!) */}
            {exportedFiles.length > 0 && (
              <section className="rounded bg-lr-panel border border-emerald-500/60 p-4 space-y-3 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Exported Files Ready ({exportedFiles.length})</span>
                  </h2>
                  <span className="text-[11px] text-lr-muted">
                    Click Save or Open if your browser paused auto-download
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {exportedFiles.map((file) => (
                    <div
                      key={file.url}
                      className="flex items-center gap-3 p-2.5 rounded bg-lr-canvas border border-lr-border"
                    >
                      {file.mimeType !== 'image/tiff' ? (
                        <img
                          src={file.url}
                          alt={file.filename}
                          className="w-16 h-16 object-cover rounded border border-lr-border shrink-0"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded bg-lr-surface border border-lr-border flex items-center justify-center text-[10px] font-mono text-lr-muted shrink-0">
                          16-BIT
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-xs text-white font-medium truncate">
                          {file.filename}
                        </div>
                        <div className="text-[11px] text-lr-muted font-mono">
                          {file.width} × {file.height} · {formatFileSize(file.blob.size)}
                        </div>
                        {file.nativePath && (
                          <div className="text-[10px] text-emerald-300/90 truncate mt-0.5">
                            Saved: {file.nativePath}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveAs(file)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-lr-accent hover:bg-lr-accentHover text-[11px] text-white font-medium"
                            title="Choose folder & save to disk (Save As dialog)"
                          >
                            <FolderDown className="w-3 h-3" />
                            <span>Save As...</span>
                          </button>
                          <a
                            href={file.url}
                            download={file.filename}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-[11px] text-lr-text"
                            title="Direct browser download to Downloads folder"
                          >
                            <Download className="w-3 h-3" />
                            <span>Save</span>
                          </a>
                          {file.mimeType !== 'image/tiff' && (
                            <button
                              type="button"
                              onClick={() => setPreviewFile(file)}
                              className="flex items-center gap-1 px-2 py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-[11px] text-lr-text"
                              title="Preview full exported image (right-click -> Save image as...)"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Preview</span>
                            </button>
                          )}
                          {supportsNativeShare && (
                            <button
                              type="button"
                              onClick={() => void shareExportedFile(file)}
                              className="flex items-center gap-1 px-2 py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-[11px] text-white"
                            >
                              <Share2 className="w-3 h-3" />
                              <span>Share</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {savedFileMsg && (
                  <p className="text-[11px] text-emerald-300/90 pt-1">
                    {savedFileMsg}
                  </p>
                )}
              </section>
            )}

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

            {/* 5. EXIF Polaroid / Gallery Frame Export */}
            <section className="rounded bg-lr-panel border border-lr-border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Frame className="w-4 h-4 text-lr-accent" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                    5. EXIF Polaroid &amp; Gallery Frame
                  </h2>
                </div>
                <label className="flex items-center gap-2 text-xs text-lr-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={frame.enabled}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        frame: { ...frame, enabled: e.target.checked },
                      }))
                    }
                    className="accent-lr-accent"
                  />
                  <span>Enable Frame</span>
                </label>
              </div>

              {frame.enabled && (
                <div className="p-3 rounded bg-lr-canvas/70 border border-lr-border space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="frame-style"
                        className="block text-[11px] text-lr-muted mb-1"
                      >
                        Border Style
                      </label>
                      <select
                        id="frame-style"
                        value={frame.style}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            frame: {
                              ...frame,
                              style: e.target.value as ExportFrameSettings['style'],
                            },
                          }))
                        }
                        className="w-full bg-lr-panel border border-lr-border rounded px-2 py-1.5 text-xs text-lr-text"
                      >
                        <option value="polaroid">Polaroid (Classic Wide Bottom)</option>
                        <option value="gallery">Leica / Gallery White Border</option>
                        <option value="film-strip">35mm Cinema Film Strip</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="frame-aspect"
                        className="block text-[11px] text-lr-muted mb-1"
                      >
                        Social Aspect Ratio
                      </label>
                      <select
                        id="frame-aspect"
                        value={frame.aspect}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            frame: {
                              ...frame,
                              aspect: e.target.value as ExportFrameSettings['aspect'],
                            },
                          }))
                        }
                        className="w-full bg-lr-panel border border-lr-border rounded px-2 py-1.5 text-xs text-lr-text"
                      >
                        <option value="original">Original Photo Ratio</option>
                        <option value="4:5">Instagram Portrait (4:5)</option>
                        <option value="1:1">Square Post (1:1)</option>
                        <option value="9:16">Mobile Story / Reel (9:16)</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs text-lr-text cursor-pointer">
                      <input
                        type="checkbox"
                        checked={frame.showExif}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            frame: { ...frame, showExif: e.target.checked },
                          }))
                        }
                        className="accent-lr-accent"
                      />
                      <span>Stamp Camera, Lens, Focal Length, Aperture &amp; ISO</span>
                    </label>

                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-lr-muted">Paper:</span>
                      {[
                        { hex: '#ffffff', label: 'Pure White' },
                        { hex: '#f4efe6', label: 'Warm Paper' },
                        { hex: '#141518', label: 'Matte Black' },
                      ].map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          onClick={() =>
                            setConfig((c) => ({
                              ...c,
                              frame: { ...frame, backgroundColor: sw.hex },
                            }))
                          }
                          className={`w-5 h-5 rounded-full border ${
                            frame.backgroundColor === sw.hex
                              ? 'border-lr-accent ring-1 ring-lr-accent'
                              : 'border-lr-border'
                          }`}
                          style={{ backgroundColor: sw.hex }}
                          title={sw.label}
                          aria-label={`Set frame background to ${sw.label}`}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="frame-caption"
                      className="block text-[11px] text-lr-muted mb-1"
                    >
                      Custom Title / Signature (optional — defaults to camera model)
                    </label>
                    <input
                      id="frame-caption"
                      type="text"
                      value={frame.caption ?? ''}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          frame: { ...frame, caption: e.target.value },
                        }))
                      }
                      placeholder="e.g. Tokyo Dusk · Leica Q3"
                      className="w-full bg-lr-panel border border-lr-border rounded px-2 py-1.5 text-xs text-lr-text placeholder:text-lr-muted"
                    />
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Sticky Export Action & Batch Progress Bar */}
        <footer className="bg-lr-panel border-t border-lr-border px-3 md:px-4 py-2.5 md:py-3 shrink-0">
          <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex-1 min-w-[180px]">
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
                  {targetPhotos.length === 1 ? '' : 's'} locally via WebGL2
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {exporting && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="flex items-center gap-1 px-3 py-2 md:py-1.5 rounded bg-rose-950/70 hover:bg-rose-900 border border-rose-700 text-xs text-rose-100"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )}
              {supportsNativeShare && targetPhotos.length === 1 && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleStartExport('share')}
                  className="flex items-center gap-1.5 px-3 py-2 md:py-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border disabled:opacity-40 text-white text-xs font-medium"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share</span>
                </button>
              )}
              <button
                type="button"
                disabled={exporting || targetPhotos.length === 0}
                onClick={() => void handleStartExport('download')}
                className="flex items-center gap-1.5 px-4 py-2 md:py-1.5 rounded bg-lr-accent hover:bg-lr-accentHover disabled:opacity-40 text-white text-xs font-medium transition-colors"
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

      {/* Full-Screen Export Preview Modal (works inside every browser & embedded webview!) */}
      {previewFile && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex flex-col items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Exported photo preview"
          onClick={() => setPreviewFile(null)}
        >
          <div
            className="w-full max-w-4xl max-h-[92vh] bg-lr-panel border border-lr-border rounded-lg overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-lr-border flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {previewFile.filename}
                </div>
                <div className="text-[11px] text-lr-muted font-mono">
                  {previewFile.width} × {previewFile.height} ·{' '}
                  {formatFileSize(previewFile.blob.size)} · Tip: Right-click or
                  long-press image → Save Image As
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                aria-label="Close export preview"
                className="p-1.5 rounded text-lr-muted hover:text-white hover:bg-lr-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 bg-[#101010] flex items-center justify-center p-3 overflow-auto">
              <img
                src={previewFile.url}
                alt={previewFile.filename}
                className="max-w-full max-h-[70vh] object-contain rounded shadow-xl"
              />
            </div>

            <div className="px-4 py-2.5 border-t border-lr-border flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleCopyImage(previewFile)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-xs text-lr-text"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                <span>Copy Image</span>
              </button>
              <a
                href={previewFile.url}
                download={previewFile.filename}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-xs text-white"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </a>
              <button
                type="button"
                onClick={() => void handleSaveAs(previewFile)}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-lr-accent hover:bg-lr-accentHover text-xs text-white font-medium"
              >
                <FolderDown className="w-3.5 h-3.5" />
                <span>Save As...</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
