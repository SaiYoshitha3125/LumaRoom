/// <reference lib="webworker" />

import {
  computeExportDimensions,
  encode16BitTiff,
  injectJpegComment,
} from '@/lib/exportHelpers';
import type { ExportFrameSettings, ExportPreset } from '@/types/models';

export interface ExportExifStamp {
  cameraLine: string;
  settingsLine: string;
}

export interface ExportWorkerRequest {
  id: number;
  srcWidth: number;
  srcHeight: number;
  rgba8Buffer?: ArrayBuffer;
  rgbaFloatBuffer?: ArrayBuffer;
  preset: ExportPreset;
  metadataComment: string;
  exifStamp?: ExportExifStamp;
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

function isDarkHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

/**
 * Composites the rendered photo inside an EXIF Polaroid / Leica Gallery / Film-Strip frame.
 */
function applyExifFrame(
  photoCanvas: OffscreenCanvas,
  frame: ExportFrameSettings,
  exifStamp?: ExportExifStamp
): OffscreenCanvas {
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

  // Enforce optional social media aspect ratio by expanding borders cleanly (never cropping!)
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

  const framed = new OffscreenCanvas(canvasW, canvasH);
  const ctx = framed.getContext('2d');
  if (!ctx) return photoCanvas;

  const bg = frame.style === 'film-strip' ? '#111215' : frame.backgroundColor || '#ffffff';
  const dark = isDarkHex(bg);

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Center photo horizontally, bias slightly upward to leave gallery caption breathing room
  const drawX = Math.round((canvasW - pw) / 2);
  const availH = canvasH - bottomPad;
  const drawY = Math.max(topPad, Math.round((availH - ph) / 2));

  // Film-strip sprocket holes along top and bottom margins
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

  // Subtle drop shadow under photo for gallery/polaroid depth
  ctx.save();
  ctx.shadowColor = dark ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.14)';
  ctx.shadowBlur = Math.max(6, Math.round(shortSide * 0.015));
  ctx.shadowOffsetY = Math.max(2, Math.round(shortSide * 0.004));
  ctx.drawImage(photoCanvas, drawX, drawY);
  ctx.restore();

  // Crisp hairline photo border
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
  ctx.lineWidth = Math.max(1, Math.round(shortSide * 0.0015));
  ctx.strokeRect(drawX, drawY, pw, ph);

  // EXIF & caption stamp in lower border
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

self.onmessage = async (event: MessageEvent<ExportWorkerRequest>) => {
  const {
    id,
    srcWidth,
    srcHeight,
    rgba8Buffer,
    rgbaFloatBuffer,
    preset,
    metadataComment,
    exifStamp,
  } = event.data;

  try {
    const { width: outW, height: outH } = computeExportDimensions(
      srcWidth,
      srcHeight,
      preset
    );
    const sharpenStrength = getSharpenStrength(preset.sharpenFor);

    // 16-bit TIFF branch (preserves full 16-bit depth end-to-end)
    if (preset.format === 'tiff' && rgbaFloatBuffer) {
      const floatPixels = resizeFloatRgba(
        new Float32Array(rgbaFloatBuffer),
        srcWidth,
        srcHeight,
        outW,
        outH
      );
      if (sharpenStrength > 0) {
        sharpenFloatRgba(floatPixels, outW, outH, sharpenStrength);
      }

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
      const res: ExportWorkerSuccess = {
        id,
        ok: true,
        blob,
        outWidth: outW,
        outHeight: outH,
      };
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

    let outCanvas = new OffscreenCanvas(outW, outH);
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Failed to acquire output 2D context');

    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(srcCanvas, 0, 0, outW, outH);

    if (sharpenStrength > 0) {
      const imgData = outCtx.getImageData(0, 0, outW, outH);
      sharpenRgba8(imgData.data, outW, outH, sharpenStrength);
      outCtx.putImageData(imgData, 0, 0);
    }

    if (preset.watermark?.enabled) {
      drawWatermarkOnContext(outCtx, outW, outH, preset.watermark);
    }

    if (preset.frame?.enabled) {
      outCanvas = applyExifFrame(outCanvas, preset.frame, exifStamp);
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

    if (
      preset.format === 'jpeg' &&
      preset.metadataMode !== 'none' &&
      metadataComment
    ) {
      const rawBytes = new Uint8Array(await blob.arrayBuffer());
      const withMeta = injectJpegComment(rawBytes, metadataComment);
      blob = new Blob([withMeta.buffer as ArrayBuffer], { type: 'image/jpeg' });
    }

    const res: ExportWorkerSuccess = {
      id,
      ok: true,
      blob,
      outWidth: outCanvas.width,
      outHeight: outCanvas.height,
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
