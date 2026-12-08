import type { ExportPreset, Photo } from '@/types/models';

export const BUILT_IN_EXPORT_PRESETS: ExportPreset[] = [
  {
    id: 'export-web',
    name: 'Web (JPEG 2048px)',
    format: 'jpeg',
    quality: 85,
    resizeMode: 'longEdge',
    resizeWidth: 2048,
    sharpenFor: 'screen',
    colorSpace: 'srgb',
    metadataMode: 'copyright',
    filenameTemplate: '{original}_web_{seq}',
    watermark: {
      enabled: false,
      text: '© LumaRoom',
      position: 'bottom-right',
      opacity: 60,
      size: 3,
    },
  },
  {
    id: 'export-instagram',
    name: 'Instagram (1080px sRGB)',
    format: 'jpeg',
    quality: 88,
    resizeMode: 'fit',
    resizeWidth: 1080,
    resizeHeight: 1350,
    sharpenFor: 'screen',
    colorSpace: 'srgb',
    metadataMode: 'none',
    filenameTemplate: '{original}_ig_{seq}',
    watermark: {
      enabled: false,
      text: '© LumaRoom',
      position: 'bottom-right',
      opacity: 55,
      size: 3,
    },
  },
  {
    id: 'export-print',
    name: 'Print (16-bit TIFF · AdobeRGB)',
    format: 'tiff',
    quality: 100,
    resizeMode: 'original',
    sharpenFor: 'matte',
    colorSpace: 'adobe-rgb',
    metadataMode: 'all',
    filenameTemplate: '{original}_print_{date}',
    watermark: {
      enabled: false,
      text: '© LumaRoom',
      position: 'bottom-right',
      opacity: 50,
      size: 2,
    },
  },
  {
    id: 'export-original',
    name: 'Original Size (Full Quality JPEG)',
    format: 'jpeg',
    quality: 96,
    resizeMode: 'original',
    sharpenFor: 'none',
    colorSpace: 'display-p3',
    metadataMode: 'all',
    filenameTemplate: '{original}_{date}_{seq}',
    watermark: {
      enabled: false,
      text: '© LumaRoom',
      position: 'bottom-right',
      opacity: 60,
      size: 3,
    },
  },
];

export function computeExportDimensions(
  srcWidth: number,
  srcHeight: number,
  preset: Pick<
    ExportPreset,
    'resizeMode' | 'resizeWidth' | 'resizeHeight' | 'resizePercent'
  >
): { width: number; height: number } {
  const w = Math.max(1, Math.round(srcWidth));
  const h = Math.max(1, Math.round(srcHeight));

  switch (preset.resizeMode) {
    case 'original':
      return { width: w, height: h };

    case 'percentage': {
      const pct = Math.max(5, Math.min(200, preset.resizePercent ?? 100)) / 100;
      return {
        width: Math.max(1, Math.round(w * pct)),
        height: Math.max(1, Math.round(h * pct)),
      };
    }

    case 'longEdge': {
      const target = Math.max(64, preset.resizeWidth ?? 2048);
      const longSide = Math.max(w, h);
      const scale = Math.min(1, target / longSide);
      return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
      };
    }

    case 'shortEdge': {
      const target = Math.max(64, preset.resizeWidth ?? 1080);
      const shortSide = Math.min(w, h);
      const scale = Math.min(1, target / shortSide);
      return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
      };
    }

    case 'fit': {
      const maxW = Math.max(64, preset.resizeWidth ?? 1920);
      const maxH = Math.max(64, preset.resizeHeight ?? 1080);
      const scale = Math.min(1, maxW / w, maxH / h);
      return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
      };
    }
  }
}

export function getFormatExtension(format: ExportPreset['format']): string {
  switch (format) {
    case 'jpeg':
      return 'jpg';
    case 'png':
      return 'png';
    case 'webp':
      return 'webp';
    case 'tiff':
      return 'tif';
  }
}

/**
 * Expands filename template tokens:
 *   {original} -> original base filename without extension
 *   {date}     -> YYYYMMDD capture (or import) date
 *   {seq}      -> 3-digit zero-padded sequence number (001, 002, ...)
 *   {camera}   -> camera model or 'camera'
 *   {iso}      -> ISO number or 'auto'
 *   {rating}   -> star rating 0..5
 */
export function formatExportFilename(
  template: string,
  photo: Pick<Photo, 'filename' | 'importedAt' | 'rating' | 'exif'>,
  seqNumber: number,
  format: ExportPreset['format']
): string {
  const baseName = photo.filename.replace(/\.[^.]+$/, '') || 'photo';
  const dt = new Date(photo.exif.captureDate ?? photo.importedAt);
  const dateStr = [
    dt.getFullYear(),
    String(dt.getMonth() + 1).padStart(2, '0'),
    String(dt.getDate()).padStart(2, '0'),
  ].join('');
  const seqStr = String(seqNumber).padStart(3, '0');
  const cameraStr = (photo.exif.cameraModel ?? 'camera').replace(/\s+/g, '_');
  const isoStr = photo.exif.iso ? `ISO${photo.exif.iso}` : 'ISO';

  const raw = (template.trim() || '{original}')
    .replaceAll('{original}', baseName)
    .replaceAll('{date}', dateStr)
    .replaceAll('{seq}', seqStr)
    .replaceAll('{camera}', cameraStr)
    .replaceAll('{iso}', isoStr)
    .replaceAll('{rating}', `${photo.rating}star`);

  // Strip OS-illegal filename characters (Windows & Android safe)
  const sanitized = raw.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
  const ext = getFormatExtension(format);
  return `${sanitized}.${ext}`;
}

/**
 * Encodes top-down normalized RGBA Float32 pixels [0, 1] into a spec-compliant
 * Little-Endian Baseline 16-bit Uncompressed RGB TIFF 6.0 binary file (300 DPI).
 */
export function encode16BitTiff(
  rgbaFloatTopDown: Float32Array,
  width: number,
  height: number
): Uint8Array {
  const numTags = 12;
  const headerSize = 8;
  const ifdSize = 2 + numTags * 12 + 4; // 150 bytes
  const extraDataOffset = headerSize + ifdSize; // 158
  // Extra data: BitsPerSample (3*2=6 bytes) + XRes (8 bytes) + YRes (8 bytes) = 22 bytes
  const bitsPerSampleOffset = extraDataOffset;
  const xResOffset = bitsPerSampleOffset + 6;
  const yResOffset = xResOffset + 8;
  const pixelDataOffset = yResOffset + 8; // 180

  const stripByteCount = width * height * 3 * 2; // 3 channels * 2 bytes (16-bit)
  const totalBytes = pixelDataOffset + stripByteCount;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // 1. TIFF Header: 'II' (little-endian), magic 42, IFD0 offset = 8
  view.setUint8(0, 0x49); // 'I'
  view.setUint8(1, 0x49); // 'I'
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  // 2. IFD0 Directory (tags MUST be sorted in strictly ascending order per TIFF 6.0 spec)
  let pos = headerSize;
  view.setUint16(pos, numTags, true);
  pos += 2;

  const writeTag = (tag: number, type: number, count: number, valueOrOffset: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    if (type === 3 && count === 1) {
      view.setUint16(pos + 8, valueOrOffset, true);
      view.setUint16(pos + 10, 0, true);
    } else {
      view.setUint32(pos + 8, valueOrOffset, true);
    }
    pos += 12;
  };

  // TIFF types: 3 = SHORT (16-bit), 4 = LONG (32-bit), 5 = RATIONAL (2x32-bit)
  writeTag(256, 4, 1, width);                 // ImageWidth
  writeTag(257, 4, 1, height);                // ImageLength
  writeTag(258, 3, 3, bitsPerSampleOffset);   // BitsPerSample -> [16, 16, 16]
  writeTag(259, 3, 1, 1);                     // Compression = 1 (Uncompressed)
  writeTag(262, 3, 1, 2);                     // PhotometricInterpretation = 2 (RGB)
  writeTag(273, 4, 1, pixelDataOffset);       // StripOffsets
  writeTag(277, 3, 1, 3);                     // SamplesPerPixel = 3 (RGB)
  writeTag(278, 4, 1, height);                // RowsPerStrip
  writeTag(279, 4, 1, stripByteCount);        // StripByteCounts
  writeTag(282, 5, 1, xResOffset);            // XResolution = 300/1 DPI
  writeTag(283, 5, 1, yResOffset);            // YResolution = 300/1 DPI
  writeTag(296, 3, 1, 2);                     // ResolutionUnit = 2 (Inches)

  // Next IFD offset = 0 (single image)
  view.setUint32(pos, 0, true);

  // 3. Extra tag payloads
  view.setUint16(bitsPerSampleOffset, 16, true);
  view.setUint16(bitsPerSampleOffset + 2, 16, true);
  view.setUint16(bitsPerSampleOffset + 4, 16, true);

  view.setUint32(xResOffset, 300, true);
  view.setUint32(xResOffset + 4, 1, true);
  view.setUint32(yResOffset, 300, true);
  view.setUint32(yResOffset + 4, 1, true);

  // 4. 16-bit RGB pixel payload (scaled [0, 1] -> [0, 65535])
  let pxPos = pixelDataOffset;
  const pixelCount = width * height;
  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    const r = Math.round(Math.max(0, Math.min(1, rgbaFloatTopDown[off])) * 65535);
    const g = Math.round(Math.max(0, Math.min(1, rgbaFloatTopDown[off + 1])) * 65535);
    const b = Math.round(Math.max(0, Math.min(1, rgbaFloatTopDown[off + 2])) * 65535);
    view.setUint16(pxPos, r, true);
    view.setUint16(pxPos + 2, g, true);
    view.setUint16(pxPos + 4, b, true);
    pxPos += 6;
  }

  return bytes;
}

/**
 * Injects a UTF-8 JPEG Comment (0xFF 0xFE) metadata segment directly after SOI (0xFF 0xD8).
 * Used when exporting JPEGs with metadataMode === 'all' or 'copyright'.
 */
export function injectJpegComment(
  jpegBytes: Uint8Array,
  commentText: string
): Uint8Array {
  if (
    jpegBytes.length < 4 ||
    jpegBytes[0] !== 0xff ||
    jpegBytes[1] !== 0xd8 ||
    !commentText
  ) {
    return jpegBytes;
  }

  const encoded = new TextEncoder().encode(commentText);
  const maxPayload = Math.min(encoded.length, 65500);
  const segLen = maxPayload + 2; // length includes the 2 length bytes themselves
  const out = new Uint8Array(jpegBytes.length + 2 + segLen);

  // Copy SOI marker (FF D8)
  out[0] = 0xff;
  out[1] = 0xd8;
  // Write COM marker (FF FE) + big-endian length + UTF-8 payload
  out[2] = 0xff;
  out[3] = 0xfe;
  out[4] = (segLen >> 8) & 0xff;
  out[5] = segLen & 0xff;
  out.set(encoded.subarray(0, maxPayload), 6);
  // Copy remainder of JPEG stream
  out.set(jpegBytes.subarray(2), 6 + maxPayload);
  return out;
}
