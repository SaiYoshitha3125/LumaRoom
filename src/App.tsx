import React, { useEffect, useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { TopBar } from '@/components/shared/TopBar';
import { MobileBottomNav } from '@/components/shared/MobileBottomNav';
import { ShortcutsModal } from '@/components/shared/ShortcutsModal';
import { LibraryModule } from '@/components/library/LibraryModule';
import { DevelopModule } from '@/components/develop/DevelopModule';
import { ExportModule } from '@/components/export/ExportModule';
import { useCatalogStore } from '@/store/useCatalogStore';

export const App: React.FC = () => {
  const [showShortcuts, setShowShortcuts] = useState(false);

  const initialized = useCatalogStore((s) => s.initialized);
  const activeModule = useCatalogStore((s) => s.activeModule);
  const hydrateFromDb = useCatalogStore((s) => s.hydrateFromDb);

  useEffect(() => {
    void hydrateFromDb();
  }, [hydrateFromDb]);

  // Global `?` shortcut to open/close Keyboard Shortcuts Overlay
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' ||
          e.target.tagName === 'TEXTAREA' ||
          e.target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
      } else if (e.key === 'Escape' && showShortcuts) {
        e.preventDefault();
        setShowShortcuts(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showShortcuts]);

  return (
    <Tooltip.Provider delayDuration={300}>
      <div className="h-[100dvh] w-screen flex flex-col bg-lr-canvas text-lr-text overflow-hidden">
        <TopBar onOpenShortcuts={() => setShowShortcuts(true)} />

        {!initialized ? (
          <div className="flex-1 flex items-center justify-center text-xs text-lr-muted">
            Opening local IndexedDB catalog...
          </div>
        ) : activeModule === 'library' ? (
          <LibraryModule />
        ) : activeModule === 'develop' ? (
          <DevelopModule />
        ) : (
          <ExportModule />
        )}

        <MobileBottomNav />

        {showShortcuts && (
          <ShortcutsModal onClose={() => setShowShortcuts(false)} />
        )}
      </div>
    </Tooltip.Provider>
  );
};

export default App;
