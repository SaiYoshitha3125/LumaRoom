import { db } from '@/db/database';
import { RenderPipeline } from '@/gl/RenderPipeline';
import { formatExportFilename } from '@/lib/exportHelpers';
import { decodePhotoBlobToBitmap } from '@/lib/rawDecoder';
import type { ExportPreset, Photo } from '@/types/models';
import type {
  ExportWorkerRequest,
  ExportWorkerResponse,
} from '@/workers/export.worker';

export interface BatchExportProgress {
  completed: number;
  total: number;
  currentFilename: string;
  exportedBytes: number;
}

function buildMetadataComment(photo: Photo, mode: ExportPreset['metadataMode']): string {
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

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revocation slightly so slow downloads/Android WebView start reading cleanly
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Processes a batch of photos sequentially through an isolated WebGL2 pipeline
 * + Export Web Worker queue, downloading each rendered file with live progress updates.
 */
export async function runBatchExport(
  photos: Photo[],
  preset: ExportPreset,
  onProgress: (p: BatchExportProgress) => void,
  signal: AbortSignal
): Promise<{ exported: number; failed: number }> {
  if (photos.length === 0) return { exported: 0, failed: 0 };

  // Create an isolated offscreen HTMLCanvasElement + WebGL2 RenderPipeline for the export job
  const exportCanvas = document.createElement('canvas');
  const pipeline = new RenderPipeline(exportCanvas);

  const worker = new Worker(
    new URL('../workers/export.worker.ts', import.meta.url),
    { type: 'module' }
  );

  const encodeInWorker = (
    req: ExportWorkerRequest,
    transfer: Transferable[]
  ): Promise<{ blob: Blob; outWidth: number; outHeight: number }> =>
    new Promise((resolve, reject) => {
      const onMessage = (e: MessageEvent<ExportWorkerResponse>) => {
        if (e.data.id !== req.id) return;
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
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
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        reject(new Error(err.message || 'Export worker error'));
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage(req, transfer);
    });

  let exported = 0;
  let failed = 0;
  let exportedBytes = 0;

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
        if (!record) throw new Error('Source blob missing');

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
        if (!rendered) throw new Error('GPU export render returned null');

        const metadataComment = buildMetadataComment(photo, preset.metadataMode);
        const transfer: Transferable[] = [];
        const req: ExportWorkerRequest = {
          id: i + 1,
          srcWidth: rendered.width,
          srcHeight: rendered.height,
          preset,
          metadataComment,
        };

        if (rendered.rgbaFloat) {
          req.rgbaFloatBuffer = rendered.rgbaFloat.buffer as ArrayBuffer;
          transfer.push(req.rgbaFloatBuffer);
        } else if (rendered.rgba8) {
          req.rgba8Buffer = rendered.rgba8.buffer as ArrayBuffer;
          transfer.push(req.rgba8Buffer);
        }

        const result = await encodeInWorker(req, transfer);
        if (signal.aborted) break;

        triggerBrowserDownload(result.blob, outFilename);
        exported += 1;
        exportedBytes += result.blob.size;
      } catch {
        failed += 1;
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
    worker.terminate();
  }

  return { exported, failed };
}
