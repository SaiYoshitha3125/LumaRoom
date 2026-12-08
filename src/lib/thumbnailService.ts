import type {
  ThumbnailWorkerRequest,
  ThumbnailWorkerResponse,
} from '@/workers/thumbnail.worker';

export interface GeneratedThumbnail {
  thumbnailBlob: Blob;
  thumbWidth: number;
  thumbHeight: number;
  originalWidth: number;
  originalHeight: number;
}

interface PendingJob {
  resolve: (value: GeneratedThumbnail) => void;
  reject: (reason: Error) => void;
}

class ThumbnailWorkerPool {
  private workers: Worker[] = [];
  private pending = new Map<number, PendingJob>();
  private nextJobId = 1;
  private roundRobin = 0;

  private ensureWorkers(): boolean {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      return false;
    }
    if (this.workers.length > 0) return true;

    const poolSize = Math.max(
      1,
      Math.min(4, (navigator.hardwareConcurrency || 4) - 1)
    );

    for (let i = 0; i < poolSize; i += 1) {
      const worker = new Worker(
        new URL('../workers/thumbnail.worker.ts', import.meta.url),
        { type: 'module' }
      );
      worker.onmessage = (event: MessageEvent<ThumbnailWorkerResponse>) => {
        const msg = event.data;
        const job = this.pending.get(msg.id);
        if (!job) return;
        this.pending.delete(msg.id);

        if (msg.ok) {
          job.resolve({
            thumbnailBlob: msg.thumbnailBlob,
            thumbWidth: msg.thumbWidth,
            thumbHeight: msg.thumbHeight,
            originalWidth: msg.originalWidth,
            originalHeight: msg.originalHeight,
          });
        } else {
          job.reject(new Error(msg.error));
        }
      };
      worker.onerror = (err) => {
        // Reject any in-flight jobs if a worker crashes unexpectedly
        for (const [jobId, job] of this.pending.entries()) {
          job.reject(new Error(err.message || 'Thumbnail worker crashed'));
          this.pending.delete(jobId);
        }
      };
      this.workers.push(worker);
    }

    return true;
  }

  async generate(
    blob: Blob,
    maxEdge = 512,
    quality = 0.82
  ): Promise<GeneratedThumbnail> {
    if (!this.ensureWorkers()) {
      return generateThumbnailOnMainThread(blob, maxEdge, quality);
    }

    const id = this.nextJobId++;
    const worker = this.workers[this.roundRobin % this.workers.length];
    this.roundRobin += 1;

    return new Promise<GeneratedThumbnail>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const request: ThumbnailWorkerRequest = { id, blob, maxEdge, quality };
      worker.postMessage(request);
    });
  }

  dispose(): void {
    for (const worker of this.workers) {
      worker.terminate();
    }
    this.workers = [];
    this.pending.clear();
  }
}

async function generateThumbnailOnMainThread(
  blob: Blob,
  maxEdge: number,
  quality: number
): Promise<GeneratedThumbnail> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image failed to decode'));
      el.src = url;
    });

    const originalWidth = img.naturalWidth;
    const originalHeight = img.naturalHeight;
    const scale = Math.min(1, maxEdge / Math.max(originalWidth, originalHeight));
    const thumbWidth = Math.max(1, Math.round(originalWidth * scale));
    const thumbHeight = Math.max(1, Math.round(originalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = thumbWidth;
    canvas.height = thumbHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    ctx.drawImage(img, 0, 0, thumbWidth, thumbHeight);

    const thumbnailBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Failed to encode thumbnail blob'));
        },
        'image/jpeg',
        quality
      );
    });

    return {
      thumbnailBlob,
      thumbWidth,
      thumbHeight,
      originalWidth,
      originalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const thumbnailPool = new ThumbnailWorkerPool();

/**
 * Bounded LRU cache of `blob:` Object URLs for thumbnails.
 * Prevents browser memory leaks when scrolling through thousands of photos
 * by revoking the least-recently-used Object URLs once capacity is exceeded.
 */
export class ThumbnailUrlCache {
  private cache = new Map<string, string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 400) {
    this.maxEntries = maxEntries;
  }

  get(photoId: string): string | undefined {
    const url = this.cache.get(photoId);
    if (!url) return undefined;
    // Refresh recency by re-inserting at the end of Map iteration order
    this.cache.delete(photoId);
    this.cache.set(photoId, url);
    return url;
  }

  set(photoId: string, blob: Blob): string {
    const existing = this.cache.get(photoId);
    if (existing) {
      URL.revokeObjectURL(existing);
      this.cache.delete(photoId);
    }

    const url = URL.createObjectURL(blob);
    this.cache.set(photoId, url);

    if (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        const oldestUrl = this.cache.get(oldestKey);
        if (oldestUrl) URL.revokeObjectURL(oldestUrl);
        this.cache.delete(oldestKey);
      }
    }

    return url;
  }

  evict(photoId: string): void {
    const existing = this.cache.get(photoId);
    if (existing) {
      URL.revokeObjectURL(existing);
      this.cache.delete(photoId);
    }
  }

  clear(): void {
    for (const url of this.cache.values()) {
      URL.revokeObjectURL(url);
    }
    this.cache.clear();
  }
}

export const thumbnailUrlCache = new ThumbnailUrlCache(400);
