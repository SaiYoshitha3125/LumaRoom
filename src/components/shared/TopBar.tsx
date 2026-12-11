import React, { useRef } from 'react';
import { FolderPlus, HelpCircle, ImagePlus } from 'lucide-react';
import { LumaRoomLogo } from '@/components/shared/LumaRoomLogo';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { AppModule } from '@/types/models';

const MODULES: Array<{ id: AppModule; label: string }> = [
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
    e.target.value = '';
  };

  return (
    <header className="h-12 md:h-11 bg-lr-panel border-b border-lr-border px-2.5 md:px-3 flex items-center justify-between select-none shrink-0">
      {/* Left: Custom LumaRoom Logo + Import Controls */}
      <div className="flex items-center gap-2 md:gap-3 min-w-0">
        <div className="flex items-center gap-2 pr-2 md:border-r border-lr-border shrink-0">
          <LumaRoomLogo className="w-7 h-7 md:w-6 md:h-6 shrink-0 rounded-md shadow-sm" />
          <span className="font-semibold tracking-wide text-sm text-white">
            LumaRoom
          </span>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={importActive}
          className="flex items-center gap-1.5 px-2.5 py-1.5 md:py-1 rounded bg-lr-accent hover:bg-lr-accentHover disabled:opacity-50 text-white text-xs font-medium transition-colors"
          aria-label="Import photo files"
        >
          <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Import Photos</span>
          <span className="sm:hidden">Import</span>
        </button>

        <button
          type="button"
          onClick={() => folderInputRef.current?.click()}
          disabled={importActive}
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border disabled:opacity-50 text-lr-text text-xs font-medium transition-colors"
          aria-label="Import folder of photos"
        >
          <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Import Folder</span>
        </button>

        <input
          id="lumaroom-import-files"
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
          className="hidden"
          onChange={handleFileChange}
        />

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
      <div className="text-xs text-lr-muted hidden lg:block">
        {photoCount} photo{photoCount === 1 ? '' : 's'} in catalog
        {selectedCount > 0 ? ` · ${selectedCount} selected` : ''}
      </div>

      {/* Right: Desktop Module Switcher + Compact Mobile Status */}
      <div className="flex items-center gap-1">
        <span className="text-[11px] text-lr-muted md:hidden mr-1">
          {photoCount} {photoCount === 1 ? 'photo' : 'photos'}
        </span>

        <nav
          className="hidden md:flex items-center gap-1"
          aria-label="Workspace modules"
        >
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
              </button>
            );
          })}
        </nav>

        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            className="ml-0.5 md:ml-1.5 p-1.5 rounded text-lr-muted hover:text-white hover:bg-lr-surface transition-colors"
            title="Keyboard shortcuts (?)"
            aria-label="Open keyboard shortcuts"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
};
