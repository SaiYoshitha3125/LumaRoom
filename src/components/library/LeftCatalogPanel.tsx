import React, { useMemo, useState } from 'react';
import {
  Images,
  Flag,
  XCircle,
  Star,
  Folder,
  Plus,
  Trash2,
  FolderInput,
  Sparkles,
} from 'lucide-react';
import { evaluateSmartCollection } from '@/lib/smartCollections';
import { useCatalogStore } from '@/store/useCatalogStore';
import { SmartCollectionDialog } from './SmartCollectionDialog';

export const LeftCatalogPanel: React.FC = () => {
  const [newCollectionName, setNewCollectionName] = useState('');
  const [showSmartDialog, setShowSmartDialog] = useState(false);

  const photos = useCatalogStore((s) => s.photos);
  const collections = useCatalogStore((s) => s.collections);
  const smartCollections = useCatalogStore((s) => s.smartCollections);
  const filter = useCatalogStore((s) => s.filter);
  const selectedIds = useCatalogStore((s) => s.selectedIds);
  const setFilter = useCatalogStore((s) => s.setFilter);
  const resetFilter = useCatalogStore((s) => s.resetFilter);
  const createCollection = useCatalogStore((s) => s.createCollection);
  const deleteCollection = useCatalogStore((s) => s.deleteCollection);
  const addSelectionToCollection = useCatalogStore(
    (s) => s.addSelectionToCollection
  );
  const createSmartCollection = useCatalogStore((s) => s.createSmartCollection);
  const deleteSmartCollection = useCatalogStore((s) => s.deleteSmartCollection);

  const counts = useMemo(() => {
    let picks = 0;
    let rejects = 0;
    let rated = 0;
    const byCollection = new Map<string, number>();

    for (const p of photos) {
      if (p.flag === 'pick') picks += 1;
      if (p.flag === 'reject') rejects += 1;
      if (p.rating > 0) rated += 1;
      for (const cid of p.collectionIds) {
        byCollection.set(cid, (byCollection.get(cid) ?? 0) + 1);
      }
    }
    return { total: photos.length, picks, rejects, rated, byCollection };
  }, [photos]);

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollectionName.trim()) return;
    await createCollection(newCollectionName);
    setNewCollectionName('');
  };

  const smartCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const sc of smartCollections) {
      map.set(sc.id, evaluateSmartCollection(photos, sc).length);
    }
    return map;
  }, [photos, smartCollections]);

  const isAllActive =
    filter.collectionId === null &&
    filter.smartCollectionId === null &&
    filter.flag === 'all' &&
    filter.minRating === 0;

  return (
    <aside
      className="w-56 bg-lr-panel border-r border-lr-border flex flex-col shrink-0 select-none overflow-y-auto"
      aria-label="Catalog and collections"
    >
      {/* Catalog Section */}
      <section className="p-3 border-b border-lr-border">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted mb-2">
          Catalog
        </h2>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => resetFilter()}
            className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
              isAllActive
                ? 'bg-lr-elevated text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
          >
            <span className="flex items-center gap-2">
              <Images className="w-3.5 h-3.5 text-lr-muted" />
              All Photographs
            </span>
            <span className="text-lr-muted font-mono text-[11px]">
              {counts.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setFilter({ collectionId: null, flag: 'pick', minRating: 0 })
            }
            className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
              filter.collectionId === null && filter.flag === 'pick'
                ? 'bg-lr-elevated text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
          >
            <span className="flex items-center gap-2">
              <Flag className="w-3.5 h-3.5 text-emerald-400" />
              Picked
            </span>
            <span className="text-lr-muted font-mono text-[11px]">
              {counts.picks}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setFilter({ collectionId: null, flag: 'reject', minRating: 0 })
            }
            className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
              filter.collectionId === null && filter.flag === 'reject'
                ? 'bg-lr-elevated text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
          >
            <span className="flex items-center gap-2">
              <XCircle className="w-3.5 h-3.5 text-rose-400" />
              Rejected
            </span>
            <span className="text-lr-muted font-mono text-[11px]">
              {counts.rejects}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setFilter({ collectionId: null, flag: 'all', minRating: 1 })
            }
            className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
              filter.collectionId === null &&
              filter.flag === 'all' &&
              filter.minRating > 0
                ? 'bg-lr-elevated text-white'
                : 'text-lr-text hover:bg-lr-surface'
            }`}
          >
            <span className="flex items-center gap-2">
              <Star className="w-3.5 h-3.5 text-amber-400" />
              Rated (1★+)
            </span>
            <span className="text-lr-muted font-mono text-[11px]">
              {counts.rated}
            </span>
          </button>
        </div>
      </section>

      {/* Manual Collections Section */}
      <section className="p-3 border-b border-lr-border">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted">
            Collections
          </h2>
        </div>

        <form onSubmit={handleCreateCollection} className="flex gap-1 mb-2.5">
          <input
            type="text"
            value={newCollectionName}
            onChange={(e) => setNewCollectionName(e.target.value)}
            placeholder="New collection..."
            aria-label="New collection name"
            className="flex-1 min-w-0 bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text placeholder:text-lr-muted focus:outline-none focus:border-lr-accent"
          />
          <button
            type="submit"
            className="p-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
            aria-label="Create collection"
            title="Create collection"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>

        {collections.length === 0 ? (
          <p className="text-[11px] text-lr-muted leading-relaxed">
            Create a manual collection to group selected photos.
          </p>
        ) : (
          <div className="space-y-1">
            {collections.map((col) => {
              const isSelected = filter.collectionId === col.id;
              const count = counts.byCollection.get(col.id) ?? 0;
              return (
                <div
                  key={col.id}
                  className={`group flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
                    isSelected
                      ? 'bg-lr-elevated text-white'
                      : 'text-lr-text hover:bg-lr-surface'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setFilter({
                        smartCollectionId: null,
                        collectionId: isSelected ? null : col.id,
                      })
                    }
                    className="flex items-center gap-2 flex-1 min-w-0 text-left"
                  >
                    <Folder className="w-3.5 h-3.5 text-lr-muted shrink-0" />
                    <span className="truncate">{col.name}</span>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    {selectedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void addSelectionToCollection(col.id)}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-lr-muted hover:text-lr-accent"
                        title={`Add ${selectedIds.length} selected photo(s) to "${col.name}"`}
                        aria-label={`Add selected photos to ${col.name}`}
                      >
                        <FolderInput className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void deleteCollection(col.id)}
                      className="opacity-0 group-hover:opacity-100 p-0.5 text-lr-muted hover:text-rose-400"
                      title={`Delete collection "${col.name}"`}
                      aria-label={`Delete collection ${col.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    <span className="text-lr-muted font-mono text-[11px] pl-1">
                      {count}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Smart Collections (Rule-Based) */}
      <section className="p-3 flex-1">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted">
            Smart Collections
          </h2>
          <button
            type="button"
            onClick={() => setShowSmartDialog(true)}
            className="p-1 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-lr-text"
            title="New Smart Collection"
            aria-label="New Smart Collection"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>

        <div className="space-y-1">
          {smartCollections.map((sc) => {
            const active = filter.smartCollectionId === sc.id;
            const matchCount = smartCounts.get(sc.id) ?? 0;
            return (
              <div
                key={sc.id}
                className={`group flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
                  active
                    ? 'bg-lr-elevated text-white'
                    : 'text-lr-text hover:bg-lr-surface'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setFilter({
                      collectionId: null,
                      smartCollectionId: active ? null : sc.id,
                    })
                  }
                  className="flex items-center gap-2 flex-1 min-w-0 text-left"
                >
                  <Sparkles className="w-3.5 h-3.5 text-lr-accent shrink-0" />
                  <span className="truncate">{sc.name}</span>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void deleteSmartCollection(sc.id)}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-lr-muted hover:text-rose-400"
                    title={`Delete smart collection "${sc.name}"`}
                    aria-label={`Delete smart collection ${sc.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <span className="text-lr-muted font-mono text-[11px] pl-1">
                    {matchCount}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {showSmartDialog && (
        <SmartCollectionDialog
          onClose={() => setShowSmartDialog(false)}
          onCreate={(name, match, rules) =>
            void createSmartCollection(name, match, rules)
          }
        />
      )}

      {/* Keyboard Shortcuts Quick Legend */}
      <footer className="p-3 border-t border-lr-border text-[11px] text-lr-muted space-y-1">
        <div className="font-semibold text-lr-text/80 uppercase tracking-wider text-[10px]">
          Shortcuts
        </div>
        <div className="flex justify-between">
          <span>Rate 1–5 / Clear</span>
          <span className="font-mono text-lr-text">1–5 / 0</span>
        </div>
        <div className="flex justify-between">
          <span>Pick / Reject / Unflag</span>
          <span className="font-mono text-lr-text">P / X / U</span>
        </div>
        <div className="flex justify-between">
          <span>Colour Labels</span>
          <span className="font-mono text-lr-text">6–9</span>
        </div>
        <div className="flex justify-between">
          <span>Grid / Loupe</span>
          <span className="font-mono text-lr-text">G / E</span>
        </div>
      </footer>
    </aside>
  );
};
