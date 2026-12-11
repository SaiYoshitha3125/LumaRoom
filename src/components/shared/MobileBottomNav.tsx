import React from 'react';
import { Download, Images, PlusCircle, SlidersHorizontal } from 'lucide-react';
import { useCatalogStore } from '@/store/useCatalogStore';
import type { AppModule } from '@/types/models';

const TABS: Array<{
  id: AppModule;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'library', label: 'Library', icon: Images },
  { id: 'develop', label: 'Develop', icon: SlidersHorizontal },
  { id: 'export', label: 'Export', icon: Download },
];

/**
 * Native-style bottom tab navigation displayed on mobile screens (< md).
 * Respects Android gesture bar / iOS home indicator safe-area insets.
 */
export const MobileBottomNav: React.FC = () => {
  const activeModule = useCatalogStore((s) => s.activeModule);
  const setActiveModule = useCatalogStore((s) => s.setActiveModule);

  const triggerImport = () => {
    const input = document.getElementById(
      'lumaroom-import-files'
    ) as HTMLInputElement | null;
    input?.click();
  };

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden shrink-0 bg-lr-panel/95 backdrop-blur-sm border-t border-lr-border px-2 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1 select-none z-30"
    >
      {TABS.map(({ id, label, icon: Icon }) => {
        const active = activeModule === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setActiveModule(id)}
            aria-current={active ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-md text-[10px] font-medium transition-colors ${
              active
                ? 'text-lr-accent bg-lr-elevated/70'
                : 'text-lr-muted hover:text-white'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={triggerImport}
        className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-md text-[10px] font-medium text-lr-text hover:bg-lr-surface transition-colors"
        aria-label="Import photos from gallery"
      >
        <PlusCircle className="w-4 h-4 text-lr-accent" />
        <span>Add Photo</span>
      </button>
    </nav>
  );
};
