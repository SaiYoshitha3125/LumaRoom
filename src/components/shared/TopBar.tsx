import React, { useRef } from 'react';
import { FolderPlus, ImagePlus, Aperture, HelpCircle } from 'lucide-react';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { AppModule } from '@/types/models';

const MODULES: Array<{ id: AppModule; label: string; milestoneHint?: string }> = [
  { id: 'library', label: 'Library' },
  { id: 'develop', label: 'Develop' },
  { id: 'export', label: 'Export' },
];

interface TopBarProps {
  onOpenShortcuts?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ onOpenShortcuts }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const activeModule = useCatalogStore((s) => s.activeModule);
  const setActiveModule = useCatalogStore((s) => s.setActiveModule);
  const importFiles = useCatalogStore((s) => s.importFiles);
  const photoCount = useCatalogStore((s) => s.photos.length);
  const selectedCount = useCatalogStore((s) => s.selectedIds.length);
  const importActive = useCatalogStore((s) => s.importProgress.active);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length > 0) {
      void importFiles(files);
    }
    // Reset value so re-importing the same file still fires onChange
    e.target.value = '';
  };

  return (
    <header className="h-11 bg-lr-panel border-b border-lr-border px-3 flex items-center justify-between select-none shrink-0">
      {/* Left: Brand + Import Controls */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 pr-2 border-r border-lr-border">
          <Aperture className="w-5 h-5 text-lr-accent" aria-hidden="true" />
          <span className="font-semibold tracking-wide text-sm text-lr-text">
            LumaRoom
          </span>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={importActive}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-lr-accent hover:bg-lr-accentHover disabled:opacity-50 text-white text-xs font-medium transition-colors"
          aria-label="Import photo files"
        >
          <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Import Photos</span>
        </button>

        <button
          type="button"
          onClick={() => folderInputRef.current?.click()}
          disabled={importActive}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border disabled:opacity-50 text-lr-text text-xs font-medium transition-colors"
          aria-label="Import folder of photos"
        >
          <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Import Folder</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.cr2,.cr3,.nef,.arw,.dng"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Non-standard webkitdirectory attribute enables whole-folder picking in Chromium/Firefox/Safari */}
        <input
          ref={folderInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFileChange}
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        />
      </div>

      {/* Center: Status summary */}
      <div className="text-xs text-lr-muted hidden md:block">
        {photoCount} photo{photoCount === 1 ? '' : 's'} in catalog
        {selectedCount > 0 ? ` · ${selectedCount} selected` : ''}
      </div>

      {/* Right: Module Switcher */}
      <nav className="flex items-center gap-1" aria-label="Workspace modules">
        {MODULES.map((mod) => {
          const isActive = activeModule === mod.id;
          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => setActiveModule(mod.id)}
              className={`px-3 py-1 rounded text-xs font-medium tracking-wide uppercase transition-colors flex items-center gap-1.5 ${
                isActive
                  ? 'bg-lr-elevated text-white border border-lr-border'
                  : 'text-lr-muted hover:text-lr-text hover:bg-lr-surface'
              }`}
              aria-current={isActive ? 'page' : undefined}
            >
              <span>{mod.label}</span>
              {mod.milestoneHint && (
                <span className="text-[10px] px-1 rounded bg-lr-canvas text-lr-muted">
                  {mod.milestoneHint}
                </span>
              )}
            </button>
          );
        })}

        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            className="ml-1.5 p-1.5 rounded text-lr-muted hover:text-white hover:bg-lr-surface transition-colors"
            title="Keyboard shortcuts (?)"
            aria-label="Open keyboard shortcuts"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        )}
      </nav>
    </header>
  );
};
