import {
  computeHistogramBins,
  type HistogramData,
  type HistogramWorkerRequest,
  type HistogramWorkerResponse,
} from '@/workers/histogram.worker';

class HistogramService {
  private worker: Worker | null = null;
  private latestJobId = 0;
  private listener: ((data: HistogramData) => void) | null = null;

  private ensureWorker(): boolean {
    if (typeof Worker === 'undefined') return false;
    if (this.worker) return true;

    this.worker = new Worker(
      new URL('../workers/histogram.worker.ts', import.meta.url),
      { type: 'module' }
    );
    this.worker.onmessage = (event: MessageEvent<HistogramWorkerResponse>) => {
      const { id, data } = event.data;
      // Drop outdated results if a newer slider frame was already dispatched
      if (id !== this.latestJobId) return;
      this.listener?.(data);
    };
    return true;
  }

  compute(
    rgba: Uint8Array,
    pixelCount: number,
    onResult: (data: HistogramData) => void
  ): void {
    this.listener = onResult;
    const id = ++this.latestJobId;

    if (!this.ensureWorker() || !this.worker) {
      onResult(computeHistogramBins(rgba, pixelCount));
      return;
    }

    // Transfer the ArrayBuffer zero-copy to the worker thread
    const buffer = rgba.buffer as ArrayBuffer;
    const req: HistogramWorkerRequest = { id, rgbaBuffer: buffer, pixelCount };
    this.worker.postMessage(req, [buffer]);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.listener = null;
  }
}

export const histogramService = new HistogramService();
