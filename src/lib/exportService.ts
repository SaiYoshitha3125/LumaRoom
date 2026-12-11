import { db } from '@/db/database';
import { RenderPipeline } from '@/gl/RenderPipeline';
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
import { decodePhotoBlobToBitmap } from '@/lib/rawDecoder';
import type { ExportPreset, Photo } from '@/types/models';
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
  // Generous 60s revocation window so mobile browsers & slow disks finish reading cleanly
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Checks whether native file sharing (Android/iOS Share Sheet -> Save to Photos/Gallery) is supported.
 */
export function canNativeShareFiles(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  );
}

export async function shareExportedFile(item: ExportedFileItem): Promise<boolean> {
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
    // AbortError means the user dismissed the share sheet manually — not a real failure
    if (err instanceof DOMException && err.name === 'AbortError') return true;
    return false;
  }
}

/**
 * Main-thread HTMLCanvasElement fallback encoder for environments (e.g. older Android WebViews)
 * where OffscreenCanvas inside a Web Worker is unavailable or fails.
 */
async function encodeOnMainThread(
  srcWidth: number,
  srcHeight: number,
  rgba8: Uint8Array | undefined,
  rgbaFloat: Float32Array | undefined,
  preset: ExportPreset,
  metadataComment: string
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
    throw new Error('Missing RGBA8 pixel data for main-thread export fallback');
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

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Main-thread output canvas unavailable');
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(srcCanvas, 0, 0, outW, outH);

  const mime =
    preset.format === 'png'
      ? 'image/png'
      : preset.format === 'webp'
        ? 'image/webp'
        : 'image/jpeg';

  let blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('canvas.toBlob returned null'))),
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

  return { blob, outWidth: outW, outHeight: outH };
}

/**
 * Processes a batch of photos sequentially through an isolated WebGL2 pipeline
 * + Export Web Worker queue (with automatic main-thread fallback on WebView),
 * triggering download and returning previewable/shareable files + error diagnostics.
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

  const exportCanvas = document.createElement('canvas');
  const pipeline = new RenderPipeline(exportCanvas);

  let worker: Worker | null = null;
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
      const onMessage = (e: MessageEvent<ExportWorkerResponse>) => {
        if (e.data.id !== req.id) return;
        w.removeEventListener('message', onMessage);
        w.removeEventListener('error', onError);
        if (e.data.ok) {
          resolve({
            blob: e.data.blob,
            outWidth: e.data.outWidth,
            outHeight: e.data.outHeight,
          });
        } else {
          reject(new Error(e.data.error));
        }
      };
      const onError = (err: ErrorEvent) => {
        w.removeEventListener('message', onMessage);
        w.removeEventListener('error', onError);
        reject(new Error(err.message || 'Export worker error'));
      };
      w.addEventListener('message', onMessage);
      w.addEventListener('error', onError);
      w.postMessage(req, transfer);
    });

  let exported = 0;
  let failed = 0;
  let exportedBytes = 0;
  const files: ExportedFileItem[] = [];
  const errors: string[] = [];

  try {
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
        if (!record) throw new Error('Source image blob not found in local catalog');

        const bitmap = await decodePhotoBlobToBitmap(
          record.blob,
          photo.filename
        );
        await pipeline.loadImage(bitmap);
        bitmap.close();

        const rendered = pipeline.renderForExport(
          photo.editSettings,
          preset.colorSpace,
          preset.format === 'tiff'
        );
        if (!rendered) throw new Error('GPU export render returned empty frame');

        const metadataComment = buildMetadataComment(photo, preset.metadataMode);
        const exifStamp = buildExifStamp(photo);

        let result: { blob: Blob; outWidth: number; outHeight: number };

        if (worker) {
          // Keep a lightweight fallback copy only if worker throws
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
            // Seamless fallback to main-thread HTMLCanvasElement encoder
            result = await encodeOnMainThread(
              rendered.width,
              rendered.height,
              rgba8Copy,
              rgbaFloatCopy,
              preset,
              metadataComment
            );
          }
        } else {
          result = await encodeOnMainThread(
            rendered.width,
            rendered.height,
            rendered.rgba8,
            rendered.rgbaFloat,
            preset,
            metadataComment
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
        files.push(item);

        if (autoDownload) {
          triggerBrowserDownload(result.blob, outFilename);
          // Pace multi-file downloads slightly so Chromium doesn't throttle rapid clicks
          if (photos.length > 1 && i < photos.length - 1) {
            await new Promise((r) => setTimeout(r, 250));
          }
        }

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
    pipeline.dispose();
    worker?.terminate();
  }

  return { exported, failed, files, errors };
}
