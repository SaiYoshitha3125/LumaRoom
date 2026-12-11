import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  History,
  LayoutGrid,
  Plus,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { EditSlider } from '@/components/shared/EditSlider';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { EditSettings, Photo, Preset } from '@/types/models';

interface DevelopLeftPanelProps {
  activePhoto: Photo;
  presetIntensity: number;
  onChangePresetIntensity: (val: number) => void;
  onHoverPreset: (preset: Preset | null) => void;
  onOpenCopyDialog: () => void;
  onOpenSyncDialog: () => void;
}

export const DevelopLeftPanel: React.FC<DevelopLeftPanelProps> = ({
  activePhoto,
  presetIntensity,
  onChangePresetIntensity,
  onHoverPreset,
  onOpenCopyDialog,
  onOpenSyncDialog,
}) => {
  const [presetsOpen, setPresetsOpen] = useState(true);
  const [snapshotsOpen, setSnapshotsOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [photosOpen, setPhotosOpen] = useState(false);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [creatingPreset, setCreatingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetGroup, setPresetGroup] = useState('User Presets');
  const [snapshotName, setSnapshotName] = useState('');

  const importInputRef = useRef<HTMLInputElement>(null);

  const photos = useCatalogStore((s) => s.photos);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const presets = useCatalogStore((s) => s.presets);
  const snapshots =
    useCatalogStore((s) => s.snapshotsByPhoto[activePhoto.id]) ?? [];
  const history =
    useCatalogStore((s) => s.historyByPhoto[activePhoto.id]) ?? [];
  const historyCursor =
    useCatalogStore((s) => s.historyCursorByPhoto[activePhoto.id]) ??
    history.length - 1;
  const clipboard = useCatalogStore((s) => s.settingsClipboard);

  const selectPhoto = useCatalogStore((s) => s.selectPhoto);
  const setActiveModule = useCatalogStore((s) => s.setActiveModule);
  const applyPresetToPhoto = useCatalogStore((s) => s.applyPresetToPhoto);
  const createCustomPreset = useCatalogStore((s) => s.createCustomPreset);
  const deleteCustomPreset = useCatalogStore((s) => s.deleteCustomPreset);
  const importSidecarToPhoto = useCatalogStore((s) => s.importSidecarToPhoto);
  const createSnapshot = useCatalogStore((s) => s.createSnapshot);
  const applySnapshot = useCatalogStore((s) => s.applySnapshot);
  const deleteSnapshot = useCatalogStore((s) => s.deleteSnapshot);
  const jumpToHistoryIndex = useCatalogStore((s) => s.jumpToHistoryIndex);
  const undoEdit = useCatalogStore((s) => s.undoEdit);
  const redoEdit = useCatalogStore((s) => s.redoEdit);
  const pasteSettingsToPhotos = useCatalogStore((s) => s.pasteSettingsToPhotos);
  const pushNotice = useCatalogStore((s) => s.pushNotice);

  // Group presets by folder name while preserving built-in order
  const groupedPresets = useMemo(() => {
    const map = new Map<string, Preset[]>();
    for (const p of presets) {
      const list = map.get(p.group) ?? [];
      list.push(p);
      map.set(p.group, list);
    }
    return Array.from(map.entries());
  }, [presets]);

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    await createCustomPreset(presetName, presetGroup, activePhoto.editSettings);
    setPresetName('');
    setCreatingPreset(false);
  };

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    const label =
      snapshotName.trim() || `Snapshot ${snapshots.length + 1}`;
    await createSnapshot(activePhoto.id, label);
    setSnapshotName('');
  };

  const handleExportSidecar = () => {
    const payload = {
      lumaroomSidecar: 1,
      filename: activePhoto.filename,
      exportedAt: new Date().toISOString(),
      settings: activePhoto.editSettings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseName = activePhoto.filename.replace(/\.[^.]+$/, '');
    a.href = url;
    a.download = `${baseName}.lumaroom.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushNotice('info', `Exported sidecar ${baseName}.lumaroom.json`);
  };

  const handleImportSidecarFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        settings?: Partial<EditSettings>;
        name?: string;
      } & Partial<EditSettings>;

      const settingsObj = parsed.settings ?? parsed;
      if (!settingsObj || typeof settingsObj !== 'object') {
        throw new Error('Invalid LumaRoom JSON structure');
      }

      await importSidecarToPhoto(
        activePhoto.id,
        settingsObj,
        `Import: ${file.name}`
      );
      pushNotice('info', `Applied settings from ${file.name}.`);
    } catch {
      pushNotice('error', `Could not parse "${file.name}" as a valid LumaRoom preset/sidecar.`);
    }
  };

  const canUndo = historyCursor > 0;
  const canRedo = historyCursor < history.length - 1;

  return (
    <aside
      className="flex w-full lg:w-60 bg-lr-panel lg:border-r border-lr-border flex-col shrink-0 select-none overflow-y-auto"
      aria-label="Develop presets, snapshots, and history"
    >
      {/* Top Quick Workflow Actions: Copy / Paste / Sync */}
      <div className="p-2 border-b border-lr-border bg-lr-canvas/60 grid grid-cols-3 gap-1 text-[11px]">
        <button
          type="button"
          onClick={onOpenCopyDialog}
          className="py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
          title="Copy Settings (Ctrl+Shift+C)"
        >
          Copy
        </button>
        <button
          type="button"
          onClick={() => void pasteSettingsToPhotos([activePhoto.id])}
          disabled={!clipboard}
          className="py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border disabled:opacity-35 text-lr-text"
          title="Paste Settings (Ctrl+Shift+V)"
        >
          Paste
        </button>
        <button
          type="button"
          onClick={onOpenSyncDialog}
          disabled={selectedIds.length < 2}
          className="py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border disabled:opacity-35 text-lr-text"
          title="Sync edits across selected photos"
        >
          Sync ({selectedIds.length})
        </button>
      </div>

      {/* 1. PRESETS PANEL */}
      <section className="border-b border-lr-border">
        <div className="px-3 py-2 flex items-center justify-between hover:bg-lr-surface/40">
          <button
            type="button"
            onClick={() => setPresetsOpen((o) => !o)}
            className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-lr-text"
            aria-expanded={presetsOpen}
          >
            {presetsOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-lr-muted" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-lr-muted" />
            )}
            <Sparkles className="w-3 h-3 text-lr-muted" />
            <span>Presets</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCreatingPreset((v) => !v)}
              className="p-1 rounded text-lr-muted hover:text-white hover:bg-lr-surface"
              title="Create preset from current edits"
              aria-label="Create preset"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="p-1 rounded text-lr-muted hover:text-white hover:bg-lr-surface"
              title="Import .lumaroom.json sidecar / preset"
              aria-label="Import sidecar JSON"
            >
              <Upload className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleExportSidecar}
              className="p-1 rounded text-lr-muted hover:text-white hover:bg-lr-surface"
              title="Export current edits as .lumaroom.json sidecar"
              aria-label="Export sidecar JSON"
            >
              <Download className="w-3 h-3" />
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={handleImportSidecarFile}
            />
          </div>
        </div>

        {presetsOpen && (
          <div
            className="px-2 pb-2 space-y-1.5 max-h-64 overflow-y-auto"
            onMouseLeave={() => onHoverPreset(null)}
          >
            <div className="px-1.5 pt-1 pb-1.5 border-b border-lr-border/50">
              <EditSlider
                label="Preset Intensity"
                value={presetIntensity}
                min={0}
                max={200}
                defaultValue={100}
                formatValue={(v) => `${v}%`}
                onChange={onChangePresetIntensity}
              />
            </div>
            {creatingPreset && (
              <form
                onSubmit={handleSavePreset}
                className="p-2 mb-1 rounded bg-lr-canvas border border-lr-border space-y-1.5"
              >
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Preset name..."
                  className="w-full bg-lr-panel border border-lr-border rounded px-2 py-1 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
                />
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={presetGroup}
                    onChange={(e) => setPresetGroup(e.target.value)}
                    placeholder="Group"
                    className="flex-1 min-w-0 bg-lr-panel border border-lr-border rounded px-2 py-1 text-[11px] text-lr-text focus:outline-none focus:border-lr-accent"
                  />
                  <button
                    type="submit"
                    className="px-2 py-1 rounded bg-lr-accent text-white text-[11px] font-medium"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {groupedPresets.map(([groupName, items]) => {
              const isCollapsed = Boolean(collapsedGroups[groupName]);
              return (
                <div key={groupName}>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups((prev) => ({
                        ...prev,
                        [groupName]: !prev[groupName],
                      }))
                    }
                    className="w-full flex items-center gap-1.5 px-1.5 py-1 text-[11px] text-lr-muted hover:text-lr-text font-medium"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                    <Folder className="w-3 h-3" />
                    <span className="truncate">{groupName}</span>
                    <span className="ml-auto text-[10px] font-mono">
                      {items.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="pl-4 space-y-0.5">
                      {items.map((preset) => (
                        <div
                          key={preset.id}
                          className="group flex items-center justify-between rounded hover:bg-lr-elevated/80"
                        >
                          <button
                            type="button"
                            onMouseEnter={() => onHoverPreset(preset)}
                            onMouseLeave={() => onHoverPreset(null)}
                            onClick={() => {
                              onHoverPreset(null);
                              void applyPresetToPhoto(
                                activePhoto.id,
                                preset,
                                presetIntensity
                              );
                            }}
                            className="flex-1 text-left px-2 py-1 text-xs text-lr-text/90 hover:text-white truncate"
                          >
                            {preset.name}
                          </button>
                          {!preset.isBuiltIn && (
                            <button
                              type="button"
                              onClick={() => void deleteCustomPreset(preset.id)}
                              className="opacity-0 group-hover:opacity-100 p-1 text-lr-muted hover:text-rose-400"
                              aria-label={`Delete preset ${preset.name}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. SNAPSHOTS PANEL */}
      <section className="border-b border-lr-border">
        <div className="px-3 py-2 flex items-center justify-between hover:bg-lr-surface/40">
          <button
            type="button"
            onClick={() => setSnapshotsOpen((o) => !o)}
            className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-lr-text"
            aria-expanded={snapshotsOpen}
          >
            {snapshotsOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-lr-muted" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-lr-muted" />
            )}
            <Camera className="w-3 h-3 text-lr-muted" />
            <span>Snapshots ({snapshots.length})</span>
          </button>
        </div>

        {snapshotsOpen && (
          <div className="px-3 pb-2.5 space-y-2">
            <form onSubmit={handleSaveSnapshot} className="flex gap-1">
              <input
                type="text"
                value={snapshotName}
                onChange={(e) => setSnapshotName(e.target.value)}
                placeholder="Snapshot name..."
                aria-label="New snapshot name"
                className="flex-1 min-w-0 bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text placeholder:text-lr-muted focus:outline-none focus:border-lr-accent"
              />
              <button
                type="submit"
                className="p-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
                title="Save Snapshot"
                aria-label="Save Snapshot"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>

            {snapshots.length === 0 ? (
              <p className="text-[11px] text-lr-muted">
                Save named checkpoints to compare looks on this photo.
              </p>
            ) : (
              <div className="space-y-0.5 max-h-32 overflow-y-auto">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="group flex items-center justify-between rounded hover:bg-lr-surface"
                  >
                    <button
                      type="button"
                      onClick={() => void applySnapshot(activePhoto.id, snap.id)}
                      className="flex-1 text-left px-2 py-1 text-xs text-lr-text truncate"
                    >
                      {snap.name}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void deleteSnapshot(activePhoto.id, snap.id)
                      }
                      className="opacity-0 group-hover:opacity-100 p-1 text-lr-muted hover:text-rose-400"
                      aria-label={`Delete snapshot ${snap.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. HISTORY PANEL (Undo / Redo Stack) */}
      <section className="border-b border-lr-border">
        <div className="px-3 py-2 flex items-center justify-between hover:bg-lr-surface/40">
          <button
            type="button"
            onClick={() => setHistoryOpen((o) => !o)}
            className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-lr-text"
            aria-expanded={historyOpen}
          >
            {historyOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-lr-muted" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-lr-muted" />
            )}
            <History className="w-3 h-3 text-lr-muted" />
            <span>History</span>
          </button>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => void undoEdit(activePhoto.id)}
              disabled={!canUndo}
              className="p-1 rounded text-lr-muted hover:text-white disabled:opacity-30"
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void redoEdit(activePhoto.id)}
              disabled={!canRedo}
              className="p-1 rounded text-lr-muted hover:text-white disabled:opacity-30"
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {historyOpen && (
          <div className="px-2 pb-2 max-h-48 overflow-y-auto flex flex-col-reverse gap-0.5">
            {history.map((entry, idx) => {
              const isCurrent = idx === historyCursor;
              const isFuture = idx > historyCursor;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => void jumpToHistoryIndex(activePhoto.id, idx)}
                  className={`w-full text-left px-2 py-1 rounded text-xs flex items-center justify-between transition-colors ${
                    isCurrent
                      ? 'bg-lr-accent/25 border border-lr-accent/70 text-white font-medium'
                      : isFuture
                        ? 'text-lr-muted/50 hover:bg-lr-surface hover:text-lr-text'
                        : 'text-lr-text/85 hover:bg-lr-surface'
                  }`}
                >
                  <span className="truncate">{entry.label}</span>
                  <span className="text-[10px] font-mono text-lr-muted ml-2 shrink-0">
                    #{idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. PHOTOS QUICK SWITCHER */}
      <section className="border-b border-lr-border">
        <div className="px-3 py-2 flex items-center justify-between hover:bg-lr-surface/40">
          <button
            type="button"
            onClick={() => setPhotosOpen((o) => !o)}
            className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-lr-text"
            aria-expanded={photosOpen}
          >
            {photosOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-lr-muted" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-lr-muted" />
            )}
            <span>Photos ({photos.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('library')}
            className="text-[11px] text-lr-muted hover:text-white flex items-center gap-1"
            title="Back to Library Grid (G)"
          >
            <LayoutGrid className="w-3 h-3" />
            <span>Grid</span>
          </button>
        </div>

        {photosOpen && (
          <div className="px-2 pb-2 space-y-0.5 max-h-48 overflow-y-auto">
            {photos.map((p) => {
              const active = p.id === activePhoto.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectPhoto(p.id, 'single')}
                  className={`w-full flex items-center justify-between px-2 py-1 rounded text-xs text-left ${
                    active
                      ? 'bg-lr-elevated text-white border border-lr-accent/70'
                      : 'text-lr-text/80 hover:bg-lr-surface'
                  }`}
                >
                  <span className="truncate">{p.filename}</span>
                  {p.hasEdits && (
                    <span className="text-[10px] font-mono text-lr-accent ml-1">
                      ±
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </aside>
  );
};
