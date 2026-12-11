import React, { useMemo, useState } from 'react';
import { Check, ClipboardCopy, Download, QrCode, X } from 'lucide-react';
import {
  decodeEditRecipe,
  encodeEditRecipe,
  generateQrMatrix,
} from '@/lib/recipeQr';
import type { EditSettings } from '@/types/models';

interface RecipeShareModalProps {
  photoFilename: string;
  settings: EditSettings;
  onApplyRecipe: (patch: Partial<EditSettings>) => void;
  onClose: () => void;
}

export const RecipeShareModal: React.FC<RecipeShareModalProps> = ({
  photoFilename,
  settings,
  onApplyRecipe,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const recipeCode = useMemo(() => encodeEditRecipe(settings), [settings]);
  const qr = useMemo(() => generateQrMatrix(recipeCode), [recipeCode]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(recipeCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard blocked
    }
  };

  const handleDownloadCard = () => {
    if (!qr) return;
    const scale = 8;
    const quiet = 4;
    const qrPx = (qr.size + quiet * 2) * scale;
    const cardW = Math.max(360, qrPx + 64);
    const cardH = qrPx + 128;

    const canvas = document.createElement('canvas');
    canvas.width = cardW;
    canvas.height = cardH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#141518';
    ctx.fillRect(0, 0, cardW, cardH);

    // Draw crisp white QR card box
    const ox = Math.round((cardW - qrPx) / 2);
    const oy = 32;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ox, oy, qrPx, qrPx);

    ctx.fillStyle = '#111215';
    for (let y = 0; y < qr.size; y += 1) {
      for (let x = 0; x < qr.size; x += 1) {
        if (qr.modules[y * qr.size + x]) {
          ctx.fillRect(ox + (x + quiet) * scale, oy + (y + quiet) * scale, scale, scale);
        }
      }
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('LumaRoom Edit Recipe', cardW / 2, oy + qrPx + 36);

    ctx.fillStyle = '#9ca3af';
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(photoFilename, cardW / 2, oy + qrPx + 60);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${photoFilename.replace(/\.[^.]+$/, '')}_recipe_qr.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, 'image/png');
  };

  const handleImport = () => {
    setImportError(null);
    try {
      const parsed = decodeEditRecipe(importText);
      onApplyRecipe(parsed);
      onClose();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Invalid recipe code'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share or Import Edit Recipe QR Code"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg bg-lr-panel border border-lr-border shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-lr-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-lr-accent" />
            <h2 className="text-sm font-semibold text-white">
              Edit Recipe QR &amp; Share Code
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close recipe dialog"
            className="p-1 rounded text-lr-muted hover:text-white hover:bg-lr-surface"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Generated QR Code */}
          <div className="flex flex-col items-center gap-2">
            {qr ? (
              <div className="p-3 rounded-lg bg-white shadow">
                <svg
                  width={200}
                  height={200}
                  viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`}
                  shapeRendering="crispEdges"
                  aria-label="Scannable edit recipe QR code"
                >
                  <rect
                    x={-4}
                    y={-4}
                    width={qr.size + 8}
                    height={qr.size + 8}
                    fill="#ffffff"
                  />
                  {Array.from({ length: qr.size * qr.size }).map((_, idx) => {
                    if (!qr.modules[idx]) return null;
                    const x = idx % qr.size;
                    const y = Math.floor(idx / qr.size);
                    return (
                      <rect
                        key={idx}
                        x={x}
                        y={y}
                        width={1}
                        height={1}
                        fill="#111215"
                      />
                    );
                  })}
                </svg>
              </div>
            ) : (
              <div className="p-4 rounded bg-lr-canvas border border-lr-border text-xs text-lr-muted text-center">
                This edit stack is very detailed ({recipeCode.length} chars) —
                exceeds QR v10 capacity. Copy the recipe code below instead!
              </div>
            )}

            <div className="flex items-center gap-2 w-full">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-lr-accent hover:bg-lr-accentHover text-white text-xs font-medium"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copied Recipe Code!</span>
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>Copy Recipe Code</span>
                  </>
                )}
              </button>
              {qr && (
                <button
                  type="button"
                  onClick={handleDownloadCard}
                  className="flex items-center gap-1.5 px-3 py-2 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-xs text-white"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>QR Card</span>
                </button>
              )}
            </div>
          </div>

          {/* Compact Recipe String */}
          <div className="space-y-1">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted">
              Current Recipe ({recipeCode.length} chars)
            </label>
            <textarea
              readOnly
              rows={2}
              value={recipeCode}
              className="w-full bg-lr-canvas border border-lr-border rounded p-2 text-[11px] font-mono text-lr-text/90 resize-none"
            />
          </div>

          {/* Paste / Apply Recipe */}
          <div className="space-y-2 pt-3 border-t border-lr-border">
            <label
              htmlFor="paste-recipe-input"
              className="block text-[10px] font-semibold uppercase tracking-wider text-lr-muted"
            >
              Apply a Friend&apos;s Recipe Code
            </label>
            <textarea
              id="paste-recipe-input"
              rows={2}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Paste LR1:... recipe code or JSON here..."
              className="w-full bg-lr-canvas border border-lr-border rounded p-2 text-[11px] font-mono text-white placeholder:text-lr-muted resize-none focus:outline-none focus:border-lr-accent"
            />
            {importError && (
              <p className="text-[11px] text-rose-400">{importError}</p>
            )}
            <button
              type="button"
              disabled={!importText.trim()}
              onClick={handleImport}
              className="w-full py-2 rounded bg-lr-surface hover:bg-lr-elevated disabled:opacity-40 border border-lr-border text-xs text-white font-medium"
            >
              Apply Recipe to Active Photo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
