import { getFileExtension, RAW_IMAGE_EXTENSIONS } from './exif';
import { linearToSrgb } from './colorMath';

export interface DecodedRgbaImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

interface TiffIfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOrOffset: number;
  rawOffset: number;
}

function readTiffValue(
  view: DataView,
  entry: TiffIfdEntry,
  littleEndian: boolean
): number {
  if (entry.type === 3 && entry.count === 1) {
    return view.getUint16(entry.rawOffset + 8, littleEndian);
  }
  if (entry.type === 1 && entry.count === 1) {
    return view.getUint8(entry.rawOffset + 8);
  }
  return entry.valueOrOffset;
}

function readIfdEntries(
  view: DataView,
  ifdOffset: number,
  littleEndian: boolean
): TiffIfdEntry[] {
  if (ifdOffset <= 0 || ifdOffset + 2 > view.byteLength) return [];
  const count = view.getUint16(ifdOffset, littleEndian);
  const entries: TiffIfdEntry[] = [];
  let pos = ifdOffset + 2;

  for (let i = 0; i < count; i += 1) {
    if (pos + 12 > view.byteLength) break;
    const tag = view.getUint16(pos, littleEndian);
    const type = view.getUint16(pos + 2, littleEndian);
    const valCount = view.getUint32(pos + 4, littleEndian);
    const valueOrOffset = view.getUint32(pos + 8, littleEndian);
    entries.push({ tag, type, count: valCount, valueOrOffset, rawOffset: pos });
    pos += 12;
  }
  return entries;
}

/**
 * Tier 1 RAW Decoder: Uncompressed Bayer CFA TIFF / DNG parser + Bilinear Demosaic.
 *
 * Parses TIFF header ('II' little-endian or 'MM' big-endian), locates the CFA IFD
 * (PhotometricInterpretation === 32803), reads 12/14/16-bit raw mosaic sensor data,
 * normalizes (raw - blackLevel) / (whiteLevel - blackLevel) in linear light, and
 * demosaics the 2x2 Bayer Colour Filter Array (RGGB, BGGR, GRBG, or GBRG) into RGB.
 */
export function decodeUncompressedBayerDng(
  buffer: ArrayBuffer
): DecodedRgbaImage | null {
  if (buffer.byteLength < 16) return null;
  const view = new DataView(buffer);

  const b0 = view.getUint8(0);
  const b1 = view.getUint8(1);
  let littleEndian: boolean;
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true; // 'II'
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false; // 'MM'
  } else {
    return null;
  }

  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) return null;

  const ifd0Offset = view.getUint32(4, littleEndian);
  const candidateOffsets: number[] = [ifd0Offset];

  // Check SubIFDs (tag 330) — DNG files often store the full CFA raw in a SubIFD
  const ifd0 = readIfdEntries(view, ifd0Offset, littleEndian);
  const subIfdTag = ifd0.find((e) => e.tag === 330);
  if (subIfdTag) {
    if (subIfdTag.count === 1) {
      candidateOffsets.push(subIfdTag.valueOrOffset);
    } else if (
      subIfdTag.valueOrOffset + subIfdTag.count * 4 <=
      view.byteLength
    ) {
      for (let i = 0; i < subIfdTag.count; i += 1) {
        candidateOffsets.push(
          view.getUint32(subIfdTag.valueOrOffset + i * 4, littleEndian)
        );
      }
    }
  }

  for (const offset of candidateOffsets) {
    const entries = readIfdEntries(view, offset, littleEndian);
    const getTag = (t: number) => entries.find((e) => e.tag === t);

    const photoInterp = getTag(262);
    const compression = getTag(259);
    // 32803 = CFA (Bayer Color Filter Array), Compression 1 = Uncompressed
    if (
      !photoInterp ||
      readTiffValue(view, photoInterp, littleEndian) !== 32803
    ) {
      continue;
    }
    if (compression && readTiffValue(view, compression, littleEndian) !== 1) {
      continue;
    }

    const widthTag = getTag(256);
    const heightTag = getTag(257);
    const bpsTag = getTag(258);
    const stripOffTag = getTag(273);

    if (!widthTag || !heightTag || !bpsTag || !stripOffTag) continue;

    const width = readTiffValue(view, widthTag, littleEndian);
    const height = readTiffValue(view, heightTag, littleEndian);
    const bitsPerSample = readTiffValue(view, bpsTag, littleEndian);
    const stripOffset = readTiffValue(view, stripOffTag, littleEndian);

    if (
      width < 2 ||
      height < 2 ||
      (bitsPerSample !== 16 && bitsPerSample !== 8)
    ) {
      continue;
    }

    const bytesPerSample = bitsPerSample === 16 ? 2 : 1;
    const expectedBytes = width * height * bytesPerSample;
    if (stripOffset + expectedBytes > view.byteLength) continue;

    // CFAPattern tag (33422): 4 bytes encoding 2x2 mosaic (0=Red, 1=Green, 2=Blue)
    let pattern = [0, 1, 1, 2]; // Default RGGB
    const cfaTag = getTag(33422);
    if (cfaTag && cfaTag.count >= 4) {
      pattern = [
        view.getUint8(cfaTag.rawOffset + 8),
        view.getUint8(cfaTag.rawOffset + 9),
        view.getUint8(cfaTag.rawOffset + 10),
        view.getUint8(cfaTag.rawOffset + 11),
      ];
    }

    const blackTag = getTag(50714);
    const whiteTag = getTag(50717);
    const blackLevel = blackTag
      ? readTiffValue(view, blackTag, littleEndian)
      : 0;
    const maxSample = bitsPerSample === 16 ? 65535 : 255;
    const whiteLevel = whiteTag
      ? readTiffValue(view, whiteTag, littleEndian)
      : maxSample;
    const invRange = 1 / Math.max(1, whiteLevel - blackLevel);

    // 1. Read normalized linear mosaic samples [0, 1]
    const mosaic = new Float32Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      const raw =
        bitsPerSample === 16
          ? view.getUint16(stripOffset + i * 2, littleEndian)
          : view.getUint8(stripOffset + i);
      mosaic[i] = Math.max(0, Math.min(1, (raw - blackLevel) * invRange));
    }

    // 2. Bilinear Bayer CFA demosaicing (computes missing 2 channels from 3x3 neighborhood)
    const rgba = new Uint8ClampedArray(width * height * 4);
    const colorAt = (x: number, y: number): number =>
      pattern[((y & 1) << 1) | (x & 1)];

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let sumR = 0;
        let cntR = 0;
        let sumG = 0;
        let cntG = 0;
        let sumB = 0;
        let cntB = 0;

        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = Math.max(0, Math.min(height - 1, y + dy));
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = Math.max(0, Math.min(width - 1, x + dx));
            const v = mosaic[ny * width + nx];
            const c = colorAt(nx, ny);
            if (c === 0) {
              sumR += v;
              cntR += 1;
            } else if (c === 1) {
              sumG += v;
              cntG += 1;
            } else {
              sumB += v;
              cntB += 1;
            }
          }
        }

        const selfC = colorAt(x, y);
        const selfV = mosaic[y * width + x];
        const rLin = selfC === 0 ? selfV : cntR > 0 ? sumR / cntR : selfV;
        const gLin = selfC === 1 ? selfV : cntG > 0 ? sumG / cntG : selfV;
        const bLin = selfC === 2 ? selfV : cntB > 0 ? sumB / cntB : selfV;

        const out = (y * width + x) * 4;
        rgba[out + 0] = Math.round(linearToSrgb(rLin) * 255);
        rgba[out + 1] = Math.round(linearToSrgb(gLin) * 255);
        rgba[out + 2] = Math.round(linearToSrgb(bLin) * 255);
        rgba[out + 3] = 255;
      }
    }

    return { width, height, rgba };
  }

  return null;
}

/**
 * Tier 2 RAW Decoder: Extracts the largest embedded full-resolution JPEG preview
 * from camera RAW containers (.CR2, .CR3, .NEF, .ARW, .DNG, .RAF, .ORF, .RW2).
 *
 * Virtually all camera RAW formats embed a full-sensor-resolution JPEG preview
 * marked by JPEG SOI (0xFF 0xD8 0xFF) ... EOI (0xFF 0xD9).
 */
export function extractLargestEmbeddedJpeg(buffer: ArrayBuffer): Blob | null {
  const bytes = new Uint8Array(buffer);
  const len = bytes.length;

  let bestStart = -1;
  let bestEnd = -1;
  let bestSize = 0;

  let i = 0;
  while (i < len - 3) {
    // Look for JPEG SOI followed by a valid marker byte (0xFF 0xD8 0xFF)
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const start = i;
      let j = start + 2;
      let foundEnd = -1;

      // Walk JPEG marker segments until SOS (0xDA), then scan for EOI (0xFF 0xD9)
      while (j < len - 1) {
        if (bytes[j] !== 0xff) {
          j += 1;
          continue;
        }
        const marker = bytes[j + 1];
        if (marker === 0xd9) {
          foundEnd = j + 2;
          break;
        }
        if (marker === 0xda) {
          // Inside entropy-coded scan data: advance until unescaped FF D9
          j += 2;
          while (j < len - 1) {
            if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
              foundEnd = j + 2;
              break;
            }
            j += 1;
          }
          break;
        }
        // Standalone markers with no length field (RST0..RST7, SOI, TEM)
        if (
          marker === 0x00 ||
          marker === 0x01 ||
          (marker >= 0xd0 && marker <= 0xd8)
        ) {
          j += 2;
          continue;
        }
        if (j + 3 >= len) break;
        const segLen = (bytes[j + 2] << 8) | bytes[j + 3];
        if (segLen < 2) break;
        j += 2 + segLen;
      }

      if (foundEnd > start) {
        const size = foundEnd - start;
        if (size > bestSize) {
          bestSize = size;
          bestStart = start;
          bestEnd = foundEnd;
        }
        i = foundEnd;
        continue;
      }
    }
    i += 1;
  }

  // Require at least 2 KB to avoid tiny broken header stubs
  if (bestStart >= 0 && bestSize >= 2048) {
    return new Blob([bytes.subarray(bestStart, bestEnd)], {
      type: 'image/jpeg',
    });
  }
  return null;
}

export function isRawFilename(filename: string): boolean {
  return RAW_IMAGE_EXTENSIONS.has(getFileExtension(filename));
}

/**
 * Decodes ANY supported photo (JPEG/PNG/WebP/AVIF OR camera RAW) into an ImageBitmap.
 */
export async function decodePhotoBlobToBitmap(
  blob: Blob,
  filename: string
): Promise<ImageBitmap> {
  if (!isRawFilename(filename)) {
    return createImageBitmap(blob, { imageOrientation: 'from-image' });
  }

  const buffer = await blob.arrayBuffer();

  // Tier 1: Uncompressed Bayer DNG/TIFF sensor demosaic
  const demosaiced = decodeUncompressedBayerDng(buffer);
  if (demosaiced) {
    const imgData = new ImageData(
      new Uint8ClampedArray(demosaiced.rgba),
      demosaiced.width,
      demosaiced.height
    );
    return createImageBitmap(imgData);
  }

  // Tier 2: Embedded full-resolution JPEG preview extraction (.CR2/.NEF/.ARW/.DNG/etc.)
  const embedded = extractLargestEmbeddedJpeg(buffer);
  if (embedded) {
    return createImageBitmap(embedded, { imageOrientation: 'from-image' });
  }

  throw new Error(
    `Could not decode RAW file "${filename}". Ensure it is an uncompressed Bayer DNG or contains an embedded preview.`
  );
}

/**
 * Converts a RAW blob into a browser-decodable Blob (for Loupe view & thumbnail worker).
 */
export async function decodeRawToDisplayBlob(
  blob: Blob,
  filename: string
): Promise<Blob> {
  if (!isRawFilename(filename)) return blob;

  const buffer = await blob.arrayBuffer();

  // Fast path: if embedded full-res JPEG exists, reuse it directly for thumbnails/Loupe
  const embedded = extractLargestEmbeddedJpeg(buffer);
  if (embedded) return embedded;

  // Otherwise demosaic uncompressed Bayer DNG and encode via OffscreenCanvas/canvas
  const demosaiced = decodeUncompressedBayerDng(buffer);
  if (demosaiced) {
    const canvas = document.createElement('canvas');
    canvas.width = demosaiced.width;
    canvas.height = demosaiced.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(
        new ImageData(
          new Uint8ClampedArray(demosaiced.rgba),
          demosaiced.width,
          demosaiced.height
        ),
        0,
        0
      );
      const out = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.94)
      );
      if (out) return out;
    }
  }

  throw new Error(`Unsupported or corrupt RAW image "${filename}"`);
}
