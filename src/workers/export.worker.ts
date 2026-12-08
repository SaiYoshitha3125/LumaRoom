/// <reference lib="webworker" />

import {
  computeExportDimensions,
  encode16BitTiff,
  injectJpegComment,
} from '@/lib/exportHelpers';
import type { ExportPreset } from '@/types/models';

export interface ExportWorkerRequest {
  id: number;
  srcWidth: number;
  srcHeight: number;
  rgba8Buffer?: ArrayBuffer;
  rgbaFloatBuffer?: ArrayBuffer;
  preset: ExportPreset;
  metadataComment: string;
}

export interface ExportWorkerSuccess {
  id: number;
  ok: true;
  blob: Blob;
  outWidth: number;
  outHeight: number;
}

export interface ExportWorkerError {
  id: number;
  ok: false;
  error: string;
}

export type ExportWorkerResponse = ExportWorkerSuccess | ExportWorkerError;

function getSharpenStrength(mode: ExportPreset['sharpenFor']): number {
  switch (mode) {
    case 'screen':
      return 0.35;
    case 'glossy':
      return 0.55;
    case 'matte':
      return 0.85;
    default:
      return 0;
  }
}

/**
 * Applies clean 3x3 luminance unsharp mask on top-down RGBA8 pixels at final output size.
 */
function sharpenRgba8(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  amount: number
): void {
  if (amount <= 0 || w < 3 || h < 3) return;
  const copy = new Uint8ClampedArray(data);

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const center = copy[idx + c];
        const blur =
          (copy[((y - 1) * w + x) * 4 + c] +
            copy[((y + 1) * w + x) * 4 + c] +
            copy[(y * w + (x - 1)) * 4 + c] +
            copy[(y * w + (x + 1)) * 4 + c]) *
          0.25;
        const val = center + (center - blur) * amount;
        data[idx + c] = Math.max(0, Math.min(255, Math.round(val)));
      }
    }
  }
}

/**
 * High-precision bilinear resize for Float32 RGBA (preserves full 16-bit depth for TIFF).
 */
function resizeFloatRgba(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Float32Array {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Float32Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const out = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        dst[out + c] = top * (1 - fy) + bot * fy;
      }
    }
  }
  return dst;
}

function sharpenFloatRgba(
  data: Float32Array,
  w: number,
  h: number,
  amount: number
): void {
  if (amount <= 0 || w < 3 || h < 3) return;
  const copy = new Float32Array(data);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const center = copy[idx + c];
        const blur =
          (copy[((y - 1) * w + x) * 4 + c] +
            copy[((y + 1) * w + x) * 4 + c] +
            copy[(y * w + (x - 1)) * 4 + c] +
            copy[(y * w + (x + 1)) * 4 + c]) *
          0.25;
        data[idx + c] = Math.max(0, Math.min(1, center + (center - blur) * amount));
      }
    }
  }
}

function drawWatermarkOnContext(
  ctx: OffscreenCanvasRenderingContext2D,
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
    ctx.textBaseline = 'bottom';
  } else if (wm.position === 'top-left') {
    x = pad;
    y = pad;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  } else if (wm.position === 'top-right') {
    x = width - pad;
    y = pad;
    ctx.textAlign = 'right';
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

self.onmessage = async (event: MessageEvent<ExportWorkerRequest>) => {
  const { id, srcWidth, srcHeight, rgba8Buffer, rgbaFloatBuffer, preset, metadataComment } =
    event.data;

  try {
    const { width: outW, height: outH } = computeExportDimensions(
      srcWidth,
      srcHeight,
      preset
    );
    const sharpenStrength = getSharpenStrength(preset.sharpenFor);

    // 16-bit TIFF branch (preserves full 16-bit depth end-to-end!)
    if (preset.format === 'tiff' && rgbaFloatBuffer) {
      let floatPixels = resizeFloatRgba(
        new Float32Array(rgbaFloatBuffer),
        srcWidth,
        srcHeight,
        outW,
        outH
      );
      if (sharpenStrength > 0) {
        sharpenFloatRgba(floatPixels, outW, outH, sharpenStrength);
      }

      // Composite optional text watermark over 16-bit float pixels
      if (preset.watermark?.enabled && preset.watermark.text.trim()) {
        const wmCanvas = new OffscreenCanvas(outW, outH);
        const wmCtx = wmCanvas.getContext('2d');
        if (wmCtx) {
          drawWatermarkOnContext(wmCtx, outW, outH, preset.watermark);
          const wmData = wmCtx.getImageData(0, 0, outW, outH).data;
          const total = outW * outH;
          for (let i = 0; i < total; i += 1) {
            const a = wmData[i * 4 + 3] / 255;
            if (a > 0) {
              const off = i * 4;
              floatPixels[off] =
                floatPixels[off] * (1 - a) + (wmData[off] / 255) * a;
              floatPixels[off + 1] =
                floatPixels[off + 1] * (1 - a) + (wmData[off + 1] / 255) * a;
              floatPixels[off + 2] =
                floatPixels[off + 2] * (1 - a) + (wmData[off + 2] / 255) * a;
            }
          }
        }
      }

      const tiffBytes = encode16BitTiff(floatPixels, outW, outH);
      const blob = new Blob([tiffBytes.buffer as ArrayBuffer], {
        type: 'image/tiff',
      });
      const res: ExportWorkerSuccess = { id, ok: true, blob, outWidth: outW, outHeight: outH };
      self.postMessage(res);
      return;
    }

    // 8-bit JPEG / PNG / WebP branch via OffscreenCanvas
    if (!rgba8Buffer) {
      throw new Error('Missing RGBA8 pixel buffer for 8-bit export');
    }

    const srcCanvas = new OffscreenCanvas(srcWidth, srcHeight);
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) throw new Error('Failed to acquire OffscreenCanvas 2D context');
    srcCtx.putImageData(
      new ImageData(new Uint8ClampedArray(rgba8Buffer), srcWidth, srcHeight),
      0,
      0
    );

    const outCanvas = new OffscreenCanvas(outW, outH);
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Failed to acquire output 2D context');

    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(srcCanvas, 0, 0, outW, outH);

    // Output sharpening after resizing
    if (sharpenStrength > 0) {
      const imgData = outCtx.getImageData(0, 0, outW, outH);
      sharpenRgba8(imgData.data, outW, outH, sharpenStrength);
      outCtx.putImageData(imgData, 0, 0);
    }

    // Optional text watermark
    if (preset.watermark?.enabled) {
      drawWatermarkOnContext(outCtx, outW, outH, preset.watermark);
    }

    const mime =
      preset.format === 'png'
        ? 'image/png'
        : preset.format === 'webp'
          ? 'image/webp'
          : 'image/jpeg';

    let blob = await outCanvas.convertToBlob({
      type: mime,
      quality: preset.format === 'png' ? undefined : preset.quality / 100,
    });

    // Inject JPEG metadata comment when requested (all / copyright)
    if (preset.format === 'jpeg' && preset.metadataMode !== 'none' && metadataComment) {
      const rawBytes = new Uint8Array(await blob.arrayBuffer());
      const withMeta = injectJpegComment(rawBytes, metadataComment);
      blob = new Blob([withMeta.buffer as ArrayBuffer], { type: 'image/jpeg' });
    }

    const res: ExportWorkerSuccess = {
      id,
      ok: true,
      blob,
      outWidth: outW,
      outHeight: outH,
    };
    self.postMessage(res);
  } catch (err) {
    const res: ExportWorkerError = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Export encoding failed',
    };
    self.postMessage(res);
  }
};
