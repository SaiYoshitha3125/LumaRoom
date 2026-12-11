import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SECTIONS: Array<{
  title: string;
  items: Array<[string, string]>;
}> = [
  {
    title: 'Library Culling & Navigation',
    items: [
      ['1 – 5 / 0', 'Set star rating (1–5) / clear rating'],
      ['P / X / U', 'Flag Pick / Reject / Unflag'],
      ['6 / 7 / 8 / 9', 'Colour label Red / Yellow / Green / Blue'],
      ['G / E (or Enter)', 'Grid View / Loupe View'],
      ['D', 'Open active photo in Develop module'],
      ['← / →', 'Previous / Next photo'],
      ['Ctrl + A', 'Select all visible photos'],
      ["Ctrl + '", 'Create a Virtual Copy of the active photo'],
    ],
  },
  {
    title: 'Develop Viewport & Tools',
    items: [
      ['\\', 'Toggle Before / After comparison (or Hold photo on mobile)'],
      ['J', 'Toggle shadow & highlight clipping overlay'],
      ['F', 'Toggle Cinema False-Color IRE exposure map'],
      ['W', 'White Balance Eyedropper tool'],
      ['R', 'Crop & Straighten overlay tool'],
      ['Q', 'Spot Removal tool (Heal / Clone)'],
      ['K', 'Local Adjustment Masks tool'],
      ['O (Crop / Mask)', 'Cycle crop grids / toggle mask overlay'],
      ['Alt + Drag (Brush)', 'Temporarily switch mask brush to Eraser'],
      ['Double-click canvas', 'Toggle Fit ↔ 100% zoom'],
      ['Double-click slider', 'Reset individual slider to default'],
    ],
  },
  {
    title: 'Workflow & History',
    items: [
      ['Ctrl + Z', 'Undo last edit step'],
      ['Ctrl + Shift + Z', 'Redo edit step'],
      ['Ctrl + Shift + C', 'Copy Settings (with group picker)'],
      ['Ctrl + Shift + V', 'Paste Settings to active/selected photo(s)'],
      ['?', 'Open or close this keyboard shortcuts overlay'],
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-md bg-lr-panel border border-lr-border shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-lr-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-lr-accent" />
            <h2 className="text-sm font-semibold text-white">
              LumaRoom Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-lr-muted hover:text-white"
            aria-label="Close shortcuts overlay"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-5 max-h-[70vh] overflow-y-auto">
          {SECTIONS.map((sec) => (
            <div key={sec.title} className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-lr-accent">
                {sec.title}
              </h3>
              <div className="space-y-1.5">
                {sec.items.map(([keys, desc]) => (
                  <div
                    key={keys}
                    className="flex items-center justify-between gap-3 text-xs border-b border-lr-border/40 pb-1"
                  >
                    <span className="text-lr-text/90">{desc}</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-lr-canvas border border-lr-border font-mono text-[11px] text-white shrink-0">
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
