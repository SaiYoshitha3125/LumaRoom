/// <reference lib="webworker" />

export interface ThumbnailWorkerRequest {
  id: number;
  blob: Blob;
  maxEdge: number;
  quality: number;
}

export interface ThumbnailWorkerSuccess {
  id: number;
  ok: true;
  thumbnailBlob: Blob;
  thumbWidth: number;
  thumbHeight: number;
  originalWidth: number;
  originalHeight: number;
}

export interface ThumbnailWorkerError {
  id: number;
  ok: false;
  error: string;
}

export type ThumbnailWorkerResponse =
  | ThumbnailWorkerSuccess
  | ThumbnailWorkerError;

self.onmessage = async (event: MessageEvent<ThumbnailWorkerRequest>) => {
  const { id, blob, maxEdge, quality } = event.data;

  try {
    // createImageBitmap decodes off the main thread and automatically respects EXIF orientation
    const bitmap = await createImageBitmap(blob, {
      imageOrientation: 'from-image',
    });

    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;

    const scale = Math.min(1, maxEdge / Math.max(originalWidth, originalHeight));
    const thumbWidth = Math.max(1, Math.round(originalWidth * scale));
    const thumbHeight = Math.max(1, Math.round(originalHeight * scale));

    const canvas = new OffscreenCanvas(thumbWidth, thumbHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      throw new Error('Failed to acquire 2D context on OffscreenCanvas');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, thumbWidth, thumbHeight);

    // Explicitly release native GPU/RAM backing store immediately
    bitmap.close();

    // Prefer WebP for smaller IndexedDB footprint, fall back to JPEG if unsupported
    let thumbnailBlob: Blob;
    try {
      thumbnailBlob = await canvas.convertToBlob({
        type: 'image/webp',
        quality,
      });
    } catch {
      thumbnailBlob = await canvas.convertToBlob({
        type: 'image/jpeg',
        quality,
      });
    }

    const response: ThumbnailWorkerSuccess = {
      id,
      ok: true,
      thumbnailBlob,
      thumbWidth,
      thumbHeight,
      originalWidth,
      originalHeight,
    };
    self.postMessage(response);
  } catch (err) {
    const response: ThumbnailWorkerError = {
      id,
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Failed to decode image for thumbnail generation',
    };
    self.postMessage(response);
  }
};
