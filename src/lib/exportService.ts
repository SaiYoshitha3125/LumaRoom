import { db } from '@/db/database';
import { RenderPipeline } from '@/gl/RenderPipeline';
import { isAutoMaskKind } from '@/lib/autoMask';
import {
  computeExportDimensions,
  encode16BitTiff,
  formatExportFilename,
  injectJpegComment,
} from '@/lib/exportHelpers';
import {
  formatAperture,
  formatFocalLength,
  formatShutterSpeed,
} from '@/lib/format';
import {
  isNativePlatform,
  saveBlobToNativeDevice,
  shareBlobOnNativeDevice,
} from '@/lib/nativeExport';
import { decodePhotoBlobToBitmap } from '@/lib/rawDecoder';
import type { ExportFrameSettings, ExportPreset, Photo } from '@/types/models';
import type {
  ExportExifStamp,
  ExportWorkerRequest,
  ExportWorkerResponse,
} from '@/workers/export.worker';

export interface BatchExportProgress {
  completed: number;
  total: number;
  currentFilename: string;
  exportedBytes: number;
}

export interface ExportedFileItem {
  filename: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  mimeType: string;
  /** Set on Android/iOS native Capacitor builds after writing to device storage */
  nativeUri?: string;
  nativePath?: string;
}

export interface BatchExportResult {
  exported: number;
  failed: number;
  files: ExportedFileItem[];
  errors: string[];
}

function buildMetadataComment(
  photo: Photo,
  mode: ExportPreset['metadataMode']
): string {
  if (mode === 'none') return '';
  if (mode === 'copyright') {
    return `Copyright LumaRoom · ${photo.title || photo.filename}`;
  }
  const parts = [
    `Software: LumaRoom`,
    photo.title ? `Title: ${photo.title}` : '',
    photo.caption ? `Caption: ${photo.caption}` : '',
    photo.exif.cameraModel ? `Camera: ${photo.exif.cameraModel}` : '',
    photo.exif.lensModel ? `Lens: ${photo.exif.lensModel}` : '',
    photo.exif.iso ? `ISO: ${photo.exif.iso}` : '',
    photo.keywords.length > 0 ? `Keywords: ${photo.keywords.join(', ')}` : '',
  ].filter(Boolean);
  return parts.join(' | ');
}

function buildExifStamp(photo: Photo): ExportExifStamp {
  const cameraParts = [photo.exif.cameraMake, photo.exif.cameraModel].filter(
    Boolean
  );
  const cameraLine =
    cameraParts.length > 0
      ? cameraParts.join(' ').toUpperCase()
      : photo.title?.trim() || 'LUMAROOM STUDIO';

  const settingsParts = [
    photo.exif.focalLengthMm ? formatFocalLength(photo.exif.focalLengthMm) : '',
    photo.exif.aperture ? formatAperture(photo.exif.aperture) : '',
    photo.exif.shutterSpeed ? formatShutterSpeed(photo.exif.shutterSpeed) : '',
    photo.exif.iso ? `ISO ${photo.exif.iso}` : '',
  ].filter((p) => p && p !== '—');

  return {
    cameraLine,
    settingsLine:
      settingsParts.length > 0
        ? settingsParts.join('  ·  ')
        : `${photo.width} × ${photo.height} px`,
  };
}

/**
 * Computes the optimal GPU source maxEdge for export so we don't allocate
 * multi-gigabyte 24MP FBOs when exporting a 1080px/2048px web image.
 */
function computeOptimalGpuMaxEdge(
  srcWidth: number,
  srcHeight: number,
  photo: Photo,
  preset: ExportPreset
): number {
  const cropW = Math.max(0.05, photo.editSettings.crop.width);
  const cropH = Math.max(0.05, photo.editSettings.crop.height);
  const croppedW = srcWidth * cropW;
  const croppedH = srcHeight * cropH;
  const desired = computeExportDimensions(croppedW, croppedH, preset);

  // Add slight headroom (1.25x) for crisp downsampling & sharpening without blowing GPU VRAM
  const neededSrcW = Math.ceil((desired.width / cropW) * 1.25);
  const neededSrcH = Math.ceil((desired.height / cropH) * 1.25);
  const neededLong = Math.max(neededSrcW, neededSrcH);

  // Cap standard 8-bit exports at 4096px GPU working edge if original is massive, unless TIFF
  const safetyCap = preset.format === 'tiff' ? 6144 : 4096;
  return Math.min(Math.max(srcWidth, srcHeight), Math.min(safetyCap, Math.max(neededLong, 512)));
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

/**
 * Saves an exported file using the native OS "Save As" dialog (File System Access API)
 * when available in Chromium/Edge, falling back seamlessly to a browser download.
 * Returns 'saved' | 'cancelled' | 'downloaded'.
 */
export async function saveExportedFile(
  item: ExportedFileItem
): Promise<'saved' | 'cancelled' | 'downloaded'> {
  if (isNativePlatform()) {
    const saved = await saveBlobToNativeDevice(item.blob, item.filename);
    item.nativeUri = saved.uri;
    item.nativePath = saved.displayPath;
    return 'saved';
  }

  const win = window as SaveFilePickerWindow;
  if (typeof win.showSaveFilePicker === 'function') {
    const ext = item.filename.split('.').pop()?.toLowerCase() ?? 'jpg';
    const mime =
      item.mimeType ||
      (ext === 'png'
        ? 'image/png'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'tif' || ext === 'tiff'
            ? 'image/tiff'
            : 'image/jpeg');
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: item.filename,
        types: [
          {
            description: `${ext.toUpperCase()} Image`,
            accept: { [mime]: [`.${ext}`] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(item.blob);
      await writable.close();
      return 'saved';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // SecurityError / cross-origin / webview restriction -> fall through to <a download>
    }
  }

  triggerBrowserDownload(item.blob, item.filename);
  return 'downloaded';
}

/**
 * Copies the exported image to the system clipboard as PNG so users can paste it
 * directly into WhatsApp, Figma, Docs, or Photos even inside restricted webviews.
 */
export async function copyExportedImageToClipboard(
  item: ExportedFileItem
): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    let pngBlob: Blob;
    if (item.mimeType === 'image/png') {
      pngBlob = item.blob;
    } else {
      const bmp = await createImageBitmap(item.blob);
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bmp.close();
        return false;
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('PNG conversion failed'))),
          'image/png'
        );
      });
    }
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': pngBlob }),
    ]);
    return true;
  } catch {
    return false;
  }
}

export function canNativeShareFiles(): boolean {
  if (isNativePlatform()) return true;
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  );
}

export async function shareExportedFile(item: ExportedFileItem): Promise<boolean> {
  if (isNativePlatform()) {
    return shareBlobOnNativeDevice(item.blob, item.filename, item.nativeUri);
  }
  if (!canNativeShareFiles()) return false;
  try {
    const file = new File([item.blob], item.filename, {
      type: item.mimeType || item.blob.type || 'image/jpeg',
    });
    if (!navigator.canShare({ files: [file] })) return false;
    await navigator.share({
      title: item.filename,
      files: [file],
    });
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return true;
    return false;
  }
}

function drawWatermark2d(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  wm: NonNullable<ExportPreset['watermark']>
): void {
  if (!wm.enabled || !wm.text.trim()) return;
  const shortEdge = Math.min(width, height);
  const fontSize = Math.max(12, Math.round((shortEdge * wm.size) / 100));
  const pad = Math.round(shortEdge * 0.03);

  ctx.save();
  ctx.globalAlpha = Math.max(0.05, Math.min(1, wm.opacity / 100));
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = Math.max(2, fontSize * 0.25);
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 1;

  let x = width - pad;
  let y = height - pad;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  if (wm.position === 'bottom-left') {
    x = pad;
    y = height - pad;
    ctx.textAlign = 'left';
  } else if (wm.position === 'top-left') {
    x = pad;
    y = pad;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  } else if (wm.position === 'top-right') {
    x = width - pad;
    y = pad;
    ctx.textBaseline = 'top';
  } else if (wm.position === 'center') {
    x = width / 2;
    y = height / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }
  ctx.fillText(wm.text, x, y);
  ctx.restore();
}

function applyExifFrame2d(
  photoCanvas: HTMLCanvasElement,
  frame: ExportFrameSettings,
  exifStamp?: ExportExifStamp
): HTMLCanvasElement {
  const pw = photoCanvas.width;
  const ph = photoCanvas.height;
  const shortSide = Math.min(pw, ph);

  const sidePad = Math.round(
    shortSide * (frame.style === 'gallery' ? 0.08 : frame.style === 'film-strip' ? 0.06 : 0.05)
  );
  const topPad = sidePad;
  const bottomPad = Math.round(
    shortSide * (frame.style === 'polaroid' ? 0.22 : frame.style === 'gallery' ? 0.14 : 0.12)
  );

  let canvasW = pw + sidePad * 2;
  let canvasH = ph + topPad + bottomPad;

  if (frame.aspect !== 'original') {
    const targetRatio =
      frame.aspect === '4:5' ? 4 / 5 : frame.aspect === '9:16' ? 9 / 16 : 1;
    const currentRatio = canvasW / canvasH;
    if (currentRatio > targetRatio) {
      canvasH = Math.round(canvasW / targetRatio);
    } else {
      canvasW = Math.round(canvasH * targetRatio);
    }
  }

  const framed = document.createElement('canvas');
  framed.width = canvasW;
  framed.height = canvasH;
  const ctx = framed.getContext('2d');
  if (!ctx) return photoCanvas;

  const bg = frame.style === 'film-strip' ? '#111215' : frame.backgroundColor || '#ffffff';
  const clean = bg.replace('#', '');
  const dark =
    clean.length === 6 &&
    0.2126 * parseInt(clean.slice(0, 2), 16) +
      0.7152 * parseInt(clean.slice(2, 4), 16) +
      0.0722 * parseInt(clean.slice(4, 6), 16) <
      128;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  const drawX = Math.round((canvasW - pw) / 2);
  const availH = canvasH - bottomPad;
  const drawY = Math.max(topPad, Math.round((availH - ph) / 2));

  if (frame.style === 'film-strip') {
    ctx.fillStyle = '#252830';
    const holeW = Math.max(10, Math.round(sidePad * 0.45));
    const holeH = Math.max(6, Math.round(sidePad * 0.28));
    const step = holeW * 2.1;
    for (let hx = Math.round(step * 0.5); hx < canvasW - holeW; hx += step) {
      ctx.fillRect(hx, Math.round(topPad * 0.35), holeW, holeH);
      ctx.fillRect(hx, canvasH - Math.round(topPad * 0.35) - holeH, holeW, holeH);
    }
  }

  ctx.save();
  ctx.shadowColor = dark ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.14)';
  ctx.shadowBlur = Math.max(6, Math.round(shortSide * 0.015));
  ctx.shadowOffsetY = Math.max(2, Math.round(shortSide * 0.004));
  ctx.drawImage(photoCanvas, drawX, drawY);
  ctx.restore();

  if (frame.showExif || frame.caption?.trim()) {
    const footerTop = drawY + ph;
    const footerH = canvasH - footerTop;
    const centerY = footerTop + footerH * 0.5;
    const titleSize = Math.max(14, Math.round(shortSide * 0.028));
    const subSize = Math.max(11, Math.round(shortSide * 0.02));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const titleText =
      frame.caption?.trim() || exifStamp?.cameraLine || 'SHOT ON LUMAROOM';
    const detailText = frame.showExif ? exifStamp?.settingsLine || '' : '';

    ctx.fillStyle = dark ? '#f3f4f6' : '#18181b';
    ctx.font = `600 ${titleSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(
      titleText,
      canvasW / 2,
      detailText ? centerY - subSize * 0.72 : centerY
    );
    if (detailText) {
      ctx.fillStyle = dark ? '#9ca3af' : '#52525b';
      ctx.font = `500 ${subSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillText(detailText, canvasW / 2, centerY + titleSize * 0.65);
    }
  }

  return framed;
}

/**
 * Main-thread HTMLCanvasElement encoder fallback (supports resize, watermark,
 * EXIF Polaroid/Gallery frame, metadata, and 16-bit TIFF).
 */
async function encodeOnMainThread(
  srcWidth: number,
  srcHeight: number,
  rgba8: Uint8Array | undefined,
  rgbaFloat: Float32Array | undefined,
  preset: ExportPreset,
  metadataComment: string,
  exifStamp?: ExportExifStamp
): Promise<{ blob: Blob; outWidth: number; outHeight: number }> {
  const { width: outW, height: outH } = computeExportDimensions(
    srcWidth,
    srcHeight,
    preset
  );

  if (preset.format === 'tiff' && rgbaFloat) {
    const tiffBytes = encode16BitTiff(rgbaFloat, srcWidth, srcHeight);
    return {
      blob: new Blob([tiffBytes.buffer as ArrayBuffer], { type: 'image/tiff' }),
      outWidth: srcWidth,
      outHeight: srcHeight,
    };
  }

  if (!rgba8) {
    throw new Error('Missing RGBA8 pixel data for main-thread export');
  }

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcWidth;
  srcCanvas.height = srcHeight;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) throw new Error('Main-thread 2D canvas unavailable');
  srcCtx.putImageData(
    new ImageData(new Uint8ClampedArray(rgba8), srcWidth, srcHeight),
    0,
    0
  );

  let outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Main-thread output canvas unavailable');
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(srcCanvas, 0, 0, outW, outH);

  if (preset.watermark?.enabled) {
    drawWatermark2d(outCtx, outW, outH, preset.watermark);
  }

  if (preset.frame?.enabled) {
    outCanvas = applyExifFrame2d(outCanvas, preset.frame, exifStamp);
  }

  const mime =
    preset.format === 'png'
      ? 'image/png'
      : preset.format === 'webp'
        ? 'image/webp'
        : 'image/jpeg';

  let blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b && b.size > 0 ? resolve(b) : reject(new Error('canvas.toBlob returned empty blob'))),
      mime,
      preset.format === 'png' ? undefined : preset.quality / 100
    );
  });

  if (
    preset.format === 'jpeg' &&
    preset.metadataMode !== 'none' &&
    metadataComment
  ) {
    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const withMeta = injectJpegComment(rawBytes, metadataComment);
    blob = new Blob([withMeta.buffer as ArrayBuffer], { type: 'image/jpeg' });
  }

  return { blob, outWidth: outCanvas.width, outHeight: outCanvas.height };
}

/**
 * Processes a batch of photos sequentially through an isolated WebGL2 pipeline
 * (with lazy FBO allocation & automatic main-thread fallback), downloading
 * and returning previewable/shareable files + full error diagnostics.
 */
export async function runBatchExport(
  photos: Photo[],
  preset: ExportPreset,
  onProgress: (p: BatchExportProgress) => void,
  signal: AbortSignal,
  autoDownload = true
): Promise<BatchExportResult> {
  if (photos.length === 0) {
    return { exported: 0, failed: 0, files: [], errors: [] };
  }

  let pipeline: RenderPipeline | null = null;
  let worker: Worker | null = null;

  let exported = 0;
  let failed = 0;
  let exportedBytes = 0;
  const files: ExportedFileItem[] = [];
  const errors: string[] = [];

  try {
    try {
      const exportCanvas = document.createElement('canvas');
      pipeline = new RenderPipeline(exportCanvas);
    } catch {
      pipeline = null;
    }

    try {
      if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
        worker = new Worker(
          new URL('../workers/export.worker.ts', import.meta.url),
          { type: 'module' }
        );
      }
    } catch {
      worker = null;
    }

    const encodeInWorker = (
      w: Worker,
      req: ExportWorkerRequest,
      transfer: Transferable[]
    ): Promise<{ blob: Blob; outWidth: number; outHeight: number }> =>
      new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
          w.removeEventListener('message', onMessage);
          w.removeEventListener('error', onError);
          reject(new Error('Export worker timed out'));
        }, 15_000);

        const cleanup = () => {
          window.clearTimeout(timer);
          w.removeEventListener('message', onMessage);
          w.removeEventListener('error', onError);
        };

        const onMessage = (e: MessageEvent<ExportWorkerResponse>) => {
          if (e.data.id !== req.id) return;
          cleanup();
          if (e.data.ok && e.data.blob && e.data.blob.size > 0) {
            resolve({
              blob: e.data.blob,
              outWidth: e.data.outWidth,
              outHeight: e.data.outHeight,
            });
          } else {
            reject(
              new Error(
                e.data.ok ? 'Export worker returned empty file' : e.data.error
              )
            );
          }
        };
        const onError = (err: ErrorEvent) => {
          cleanup();
          reject(new Error(err.message || 'Export worker error'));
        };
        w.addEventListener('message', onMessage);
        w.addEventListener('error', onError);
        w.postMessage(req, transfer);
      });

    for (let i = 0; i < photos.length; i += 1) {
      if (signal.aborted) break;
      const photo = photos[i];
      const outFilename = formatExportFilename(
        preset.filenameTemplate,
        photo,
        i + 1,
        preset.format
      );

      onProgress({
        completed: i,
        total: photos.length,
        currentFilename: outFilename,
        exportedBytes,
      });

      try {
        const blobId = photo.parentPhotoId ?? photo.id;
        const record = await db.photoBlobs.get(blobId);
        if (!record) {
          throw new Error('Source image blob not found in local catalog');
        }

        const bitmap = await decodePhotoBlobToBitmap(
          record.blob,
          photo.filename
        );

        const metadataComment = buildMetadataComment(photo, preset.metadataMode);
        const exifStamp = buildExifStamp(photo);

        let rendered: {
          width: number;
          height: number;
          rgba8?: Uint8Array;
          rgbaFloat?: Float32Array;
        } | null = null;

        try {
          if (pipeline) {
            const needsAnalysis =
              Boolean(photo.editSettings.colorMatch) ||
              photo.editSettings.masks.some(
                (m) =>
                  m.enabled &&
                  m.components.some((c) => isAutoMaskKind(c.type))
              );
            const maxEdge = computeOptimalGpuMaxEdge(
              bitmap.width,
              bitmap.height,
              photo,
              preset
            );
            await pipeline.loadImage(bitmap, {
              skipProxy: true,
              maxEdge,
              skipAnalysis: !needsAnalysis,
            });
            rendered = pipeline.renderForExport(
              photo.editSettings,
              preset.colorSpace,
              preset.format === 'tiff'
            );
          }
        } catch {
          rendered = null;
        }

        // Fallback to direct 2D bitmap rasterization if WebGL2 failed (e.g. context lost)
        if (!rendered) {
          const fallbackCanvas = document.createElement('canvas');
          const cw = Math.max(1, Math.round(bitmap.width * photo.editSettings.crop.width));
          const ch = Math.max(1, Math.round(bitmap.height * photo.editSettings.crop.height));
          const cx = Math.round(bitmap.width * photo.editSettings.crop.x);
          const cy = Math.round(bitmap.height * photo.editSettings.crop.y);
          fallbackCanvas.width = cw;
          fallbackCanvas.height = ch;
          const fctx = fallbackCanvas.getContext('2d');
          if (!fctx) throw new Error('Unable to acquire fallback 2D context');
          fctx.drawImage(bitmap, cx, cy, cw, ch, 0, 0, cw, ch);
          const imgData = fctx.getImageData(0, 0, cw, ch);
          rendered = {
            width: cw,
            height: ch,
            rgba8: new Uint8Array(imgData.data.buffer),
          };
        }

        bitmap.close();

        let result: { blob: Blob; outWidth: number; outHeight: number };

        if (worker) {
          const rgba8Copy = rendered.rgba8
            ? new Uint8Array(rendered.rgba8)
            : undefined;
          const rgbaFloatCopy = rendered.rgbaFloat
            ? new Float32Array(rendered.rgbaFloat)
            : undefined;

          const transfer: Transferable[] = [];
          const req: ExportWorkerRequest = {
            id: i + 1,
            srcWidth: rendered.width,
            srcHeight: rendered.height,
            preset,
            metadataComment,
            exifStamp,
          };

          if (rendered.rgbaFloat) {
            req.rgbaFloatBuffer = rendered.rgbaFloat.buffer as ArrayBuffer;
            transfer.push(req.rgbaFloatBuffer);
          } else if (rendered.rgba8) {
            req.rgba8Buffer = rendered.rgba8.buffer as ArrayBuffer;
            transfer.push(req.rgba8Buffer);
          }

          try {
            result = await encodeInWorker(worker, req, transfer);
          } catch {
            result = await encodeOnMainThread(
              rendered.width,
              rendered.height,
              rgba8Copy,
              rgbaFloatCopy,
              preset,
              metadataComment,
              exifStamp
            );
          }
        } else {
          result = await encodeOnMainThread(
            rendered.width,
            rendered.height,
            rendered.rgba8,
            rendered.rgbaFloat,
            preset,
            metadataComment,
            exifStamp
          );
        }

        if (signal.aborted) break;

        const item: ExportedFileItem = {
          filename: outFilename,
          blob: result.blob,
          url: URL.createObjectURL(result.blob),
          width: result.outWidth,
          height: result.outHeight,
          mimeType: result.blob.type || 'image/jpeg',
        };

        if (autoDownload) {
          if (isNativePlatform()) {
            const saved = await saveBlobToNativeDevice(result.blob, outFilename);
            item.nativeUri = saved.uri;
            item.nativePath = saved.displayPath;
          } else {
            triggerBrowserDownload(result.blob, outFilename);
            if (photos.length > 1 && i < photos.length - 1) {
              await new Promise((r) => setTimeout(r, 250));
            }
          }
        }

        files.push(item);

        exported += 1;
        exportedBytes += result.blob.size;
      } catch (err) {
        failed += 1;
        const reason = err instanceof Error ? err.message : 'Unknown export error';
        errors.push(`${photo.filename}: ${reason}`);
      }

      onProgress({
        completed: i + 1,
        total: photos.length,
        currentFilename: outFilename,
        exportedBytes,
      });
    }
  } finally {
    pipeline?.dispose();
    worker?.terminate();
  }

  return { exported, failed, files, errors };
}
