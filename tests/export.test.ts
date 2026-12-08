import { describe, it, expect } from 'vitest';
import {
  computeExportDimensions,
  encode16BitTiff,
  formatExportFilename,
  injectJpegComment,
} from '@/lib/exportHelpers';

describe('computeExportDimensions', () => {
  it('computes exact target sizes across all 5 resize modes without unintended upscaling', () => {
    expect(
      computeExportDimensions(6000, 4000, { resizeMode: 'original' })
    ).toEqual({ width: 6000, height: 4000 });

    expect(
      computeExportDimensions(6000, 4000, {
        resizeMode: 'longEdge',
        resizeWidth: 2048,
      })
    ).toEqual({ width: 2048, height: 1365 });

    expect(
      computeExportDimensions(6000, 4000, {
        resizeMode: 'shortEdge',
        resizeWidth: 1000,
      })
    ).toEqual({ width: 1500, height: 1000 });

    expect(
      computeExportDimensions(6000, 4000, {
        resizeMode: 'fit',
        resizeWidth: 1080,
        resizeHeight: 1350,
      })
    ).toEqual({ width: 1080, height: 720 });

    expect(
      computeExportDimensions(6000, 4000, {
        resizeMode: 'percentage',
        resizePercent: 50,
      })
    ).toEqual({ width: 3000, height: 2000 });
  });
});

describe('formatExportFilename', () => {
  it('expands all template tokens and strips OS-illegal characters', () => {
    const out = formatExportFilename(
      '{original}_{date}_{seq}_{camera}_{iso}',
      {
        filename: 'Sunset:01.JPG',
        importedAt: new Date(2026, 4, 9).getTime(),
        rating: 5,
        exif: { cameraModel: 'Canon R5', iso: 400 },
      },
      7,
      'tiff'
    );
    expect(out).toBe('Sunset_01_20260509_007_Canon_R5_ISO400.tif');
  });
});

describe('encode16BitTiff (Baseline 16-bit RGB TIFF 6.0)', () => {
  it('writes valid little-endian TIFF header, 12 IFD tags, and exact 16-bit pixel values', () => {
    // 2x1 image: pixel 0 = pure red (1, 0, 0), pixel 1 = pure white (1, 1, 1)
    const pixels = new Float32Array([1, 0, 0, 1, 1, 1, 1, 1]);
    const tiff = encode16BitTiff(pixels, 2, 1);
    const view = new DataView(tiff.buffer);

    // Header: 'II' + magic 42 + IFD offset 8
    expect(view.getUint8(0)).toBe(0x49);
    expect(view.getUint8(1)).toBe(0x49);
    expect(view.getUint16(2, true)).toBe(42);
    expect(view.getUint32(4, true)).toBe(8);

    // IFD0 has 12 entries
    expect(view.getUint16(8, true)).toBe(12);

    // Pixel data starts at byte 180 (2 pixels * 6 bytes = 12 bytes)
    expect(tiff.length).toBe(180 + 12);
    // Pixel 0 (red): R=65535, G=0, B=0
    expect(view.getUint16(180, true)).toBe(65535);
    expect(view.getUint16(182, true)).toBe(0);
    expect(view.getUint16(184, true)).toBe(0);
    // Pixel 1 (white): R=65535, G=65535, B=65535
    expect(view.getUint16(186, true)).toBe(65535);
    expect(view.getUint16(188, true)).toBe(65535);
    expect(view.getUint16(190, true)).toBe(65535);
  });
});

describe('injectJpegComment', () => {
  it('inserts a valid FF FE COM segment directly after JPEG SOI marker', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]);
    const out = injectJpegComment(fakeJpeg, 'Copyright LumaRoom');

    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
    expect(out[2]).toBe(0xff);
    expect(out[3]).toBe(0xfe); // COM marker
    const segLen = (out[4] << 8) | out[5];
    expect(segLen).toBe('Copyright LumaRoom'.length + 2);
    // Original APP0 marker follows immediately after comment payload
    expect(out[4 + segLen]).toBe(0xff);
    expect(out[5 + segLen]).toBe(0xe0);
  });
});
