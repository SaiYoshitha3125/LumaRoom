import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  decodeUncompressedBayerDng,
  extractLargestEmbeddedJpeg,
  isRawFilename,
} from '@/lib/rawDecoder';
import {
  evaluateSmartCollection,
  evaluateSmartRule,
} from '@/lib/smartCollections';
import {
  LumaRoomDatabase,
  deletePhotosFromDb,
  saveImportedPhoto,
} from '@/db/database';
import {
  createDefaultEditSettings,
  type Photo,
  type SmartCollection,
} from '@/types/models';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Builds a minimal valid little-endian uncompressed Bayer DNG/TIFF in memory.
 *
 * Layout:
 *   [0..7]     TIFF header: 'II', 42, offset-to-IFD (=8)
 *   [8..]      IFD: entry count, N * 12-byte entries, next-IFD offset (0)
 *   [dataOff]  raw 16-bit mosaic samples
 *
 * TIFF requires IFD entries sorted by ascending tag number.
 */
function buildBayerDng(
  width: number,
  height: number,
  pattern: [number, number, number, number],
  sample: (x: number, y: number) => number
): ArrayBuffer {
  const entryCount = 9;
  const ifdSize = 2 + entryCount * 12 + 4;
  const dataOffset = 8 + ifdSize;
  const buffer = new ArrayBuffer(dataOffset + width * height * 2);
  const view = new DataView(buffer);

  view.setUint8(0, 0x49);
  view.setUint8(1, 0x49);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);

  let pos = 8;
  view.setUint16(pos, entryCount, true);
  pos += 2;

  const writeShort = (tag: number, value: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, 3, true); // SHORT
    view.setUint32(pos + 4, 1, true);
    view.setUint16(pos + 8, value, true);
    pos += 12;
  };
  const writeLong = (tag: number, value: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, 4, true); // LONG
    view.setUint32(pos + 4, 1, true);
    view.setUint32(pos + 8, value, true);
    pos += 12;
  };
  const writeCfa = (tag: number, p: number[]) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, 1, true); // BYTE
    view.setUint32(pos + 4, 4, true);
    for (let i = 0; i < 4; i += 1) view.setUint8(pos + 8 + i, p[i]);
    pos += 12;
  };

  writeShort(256, width); // ImageWidth
  writeShort(257, height); // ImageLength
  writeShort(258, 16); // BitsPerSample
  writeShort(259, 1); // Compression: none
  writeShort(262, 32803); // PhotometricInterpretation: CFA
  writeLong(273, dataOffset); // StripOffsets
  writeCfa(33422, pattern); // CFAPattern
  writeShort(50714, 0); // BlackLevel
  writeShort(50717, 65535); // WhiteLevel
  view.setUint32(pos, 0, true); // next IFD = none

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      view.setUint16(dataOffset + (y * width + x) * 2, sample(x, y), true);
    }
  }
  return buffer;
}

/** Fake-but-structurally-valid JPEG: SOI, APP0, SOS, entropy bytes, EOI. */
function fakeJpeg(scanBytes: number, fill: number): Uint8Array {
  const out = new Uint8Array(2 + 2 + 4 + 2 + 2 + scanBytes + 2);
  let p = 0;
  out.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], p); // SOI + APP0(len=4)
  p += 8;
  out.set([0xff, 0xda, 0x00, 0x02], p); // SOS marker + minimal header
  p += 4;
  out.fill(fill, p, p + scanBytes);
  p += scanBytes;
  out.set([0xff, 0xd9], p); // EOI
  return out;
}

function makePhoto(overrides: Partial<Photo> = {}): Photo {
  return {
    id: 'p1',
    filename: 'IMG_0001.jpg',
    mimeType: 'image/jpeg',
    fileExtension: 'jpg',
    fileSize: 1000,
    width: 100,
    height: 100,
    importedAt: 1,
    updatedAt: 1,
    hasEdits: false,
    rating: 0,
    flag: 'none',
    colorLabel: 'none',
    title: '',
    caption: '',
    keywords: [],
    collectionIds: [],
    exif: {},
    editSettings: createDefaultEditSettings(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// RAW decoding
// ---------------------------------------------------------------------------

describe('RAW: uncompressed Bayer DNG demosaic', () => {
  it('maps a fully saturated mosaic to pure white', () => {
    const dng = buildBayerDng(4, 4, [0, 1, 1, 2], () => 65535);
    const img = decodeUncompressedBayerDng(dng);
    expect(img).not.toBeNull();
    expect(img!.width).toBe(4);
    expect(img!.height).toBe(4);
    for (let i = 0; i < 16; i += 1) {
      expect(img!.rgba[i * 4]).toBe(255);
      expect(img!.rgba[i * 4 + 1]).toBe(255);
      expect(img!.rgba[i * 4 + 2]).toBe(255);
      expect(img!.rgba[i * 4 + 3]).toBe(255);
    }
  });

  it('applies the sRGB transfer curve to linear mid-grey (0.5 -> ~188)', () => {
    const dng = buildBayerDng(4, 4, [0, 1, 1, 2], () => 32768);
    const img = decodeUncompressedBayerDng(dng)!;
    expect(Math.abs(img.rgba[0] - 188)).toBeLessThanOrEqual(1);
  });

  it('keeps red photosites red and respects the CFA pattern (RGGB)', () => {
    // Only red photosites (even x, even y) are lit.
    const dng = buildBayerDng(4, 4, [0, 1, 1, 2], (x, y) =>
      x % 2 === 0 && y % 2 === 0 ? 65535 : 0
    );
    const img = decodeUncompressedBayerDng(dng)!;
    // Pixel (0,0) is a red site: R = full, G and B interpolated from dark neighbours.
    expect(img.rgba[0]).toBe(255);
    expect(img.rgba[1]).toBe(0);
    expect(img.rgba[2]).toBe(0);
  });

  it('honours a BGGR pattern: blue lives at (0,0)', () => {
    const dng = buildBayerDng(4, 4, [2, 1, 1, 0], (x, y) =>
      x % 2 === 0 && y % 2 === 0 ? 65535 : 0
    );
    const img = decodeUncompressedBayerDng(dng)!;
    expect(img.rgba[0]).toBe(0);
    expect(img.rgba[1]).toBe(0);
    expect(img.rgba[2]).toBe(255);
  });

  it('returns null for non-TIFF data and truncated buffers', () => {
    expect(decodeUncompressedBayerDng(new ArrayBuffer(8))).toBeNull();
    expect(decodeUncompressedBayerDng(new Uint8Array(64).buffer)).toBeNull();
    const dng = buildBayerDng(4, 4, [0, 1, 1, 2], () => 1);
    expect(decodeUncompressedBayerDng(dng.slice(0, dng.byteLength - 8))).toBeNull();
  });
});

describe('RAW: embedded JPEG preview extraction', () => {
  it('extracts the LARGEST embedded JPEG intact and ignores tiny stubs', async () => {
    const thumb = fakeJpeg(100, 0x11); // below the 2 KB floor
    const full = fakeJpeg(5000, 0x22);
    const junk = new Uint8Array(37).fill(0x7f);
    const container = new Uint8Array(
      junk.length + thumb.length + junk.length + full.length + junk.length
    );
    let p = 0;
    for (const chunk of [junk, thumb, junk, full, junk]) {
      container.set(chunk, p);
      p += chunk.length;
    }

    const blob = extractLargestEmbeddedJpeg(container.buffer);
    expect(blob).not.toBeNull();
    expect(blob!.type).toBe('image/jpeg');
    expect(blob!.size).toBe(full.length);
    // jsdom's Blob lacks .arrayBuffer(), so read it back through FileReader instead.
    const bytes = new Uint8Array(
      await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob!);
      })
    );
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(Array.from(bytes.subarray(bytes.length - 2))).toEqual([0xff, 0xd9]);
  });

  it('returns null when only sub-2KB previews exist', () => {
    expect(extractLargestEmbeddedJpeg(fakeJpeg(100, 0x33).buffer as ArrayBuffer)).toBeNull();
  });

  it('recognises RAW filenames case-insensitively', () => {
    for (const n of ['a.CR2', 'b.nef', 'c.ARW', 'd.dng', 'e.RAF', 'f.orf', 'g.rw2', 'h.cr3']) {
      expect(isRawFilename(n)).toBe(true);
    }
    expect(isRawFilename('photo.jpg')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Smart Collections
// ---------------------------------------------------------------------------

describe('Smart Collections rule evaluation', () => {
  const photos: Photo[] = [
    makePhoto({
      id: 'a',
      rating: 5,
      flag: 'pick',
      hasEdits: true,
      keywords: ['Wedding', 'portrait'],
      exif: { cameraMake: 'Canon', cameraModel: 'EOS R5', iso: 3200 },
    }),
    makePhoto({
      id: 'b',
      rating: 4,
      exif: { cameraMake: 'Canon', cameraModel: 'EOS 5D', iso: 100 },
    }),
    makePhoto({
      id: 'c',
      rating: 2,
      keywords: ['landscape'],
      exif: { cameraMake: 'Nikon', cameraModel: 'Z7', iso: 64 },
    }),
  ];

  it('evaluates single rules for each field type', () => {
    expect(evaluateSmartRule(photos[0], { field: 'rating', operator: 'gte', value: 5 })).toBe(true);
    expect(evaluateSmartRule(photos[1], { field: 'rating', operator: 'gte', value: 5 })).toBe(false);
    expect(evaluateSmartRule(photos[0], { field: 'iso', operator: 'gte', value: 1600 })).toBe(true);
    expect(evaluateSmartRule(photos[2], { field: 'iso', operator: 'lte', value: 100 })).toBe(true);
    expect(evaluateSmartRule(photos[0], { field: 'flag', operator: 'eq', value: 'pick' })).toBe(true);
    expect(evaluateSmartRule(photos[0], { field: 'hasEdits', operator: 'eq', value: true })).toBe(true);
    expect(evaluateSmartRule(photos[2], { field: 'hasEdits', operator: 'eq', value: true })).toBe(false);
    expect(evaluateSmartRule(photos[0], { field: 'keyword', operator: 'eq', value: 'wedding' })).toBe(true);
    expect(evaluateSmartRule(photos[2], { field: 'cameraModel', operator: 'contains', value: 'nikon' })).toBe(true);
  });

  it('treats a missing ISO as non-matching', () => {
    expect(
      evaluateSmartRule(makePhoto(), { field: 'iso', operator: 'gte', value: 1 })
    ).toBe(false);
  });

  it('match "all" behaves as AND (rating >= 4 AND camera contains Canon)', () => {
    const sc: SmartCollection = {
      id: 's1',
      name: 'Canon keepers',
      match: 'all',
      createdAt: 0,
      rules: [
        { field: 'rating', operator: 'gte', value: 4 },
        { field: 'cameraModel', operator: 'contains', value: 'canon' },
      ],
    };
    expect(evaluateSmartCollection(photos, sc).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('match "any" behaves as OR', () => {
    const sc: SmartCollection = {
      id: 's2',
      name: 'Landscape or high ISO',
      match: 'any',
      createdAt: 0,
      rules: [
        { field: 'keyword', operator: 'eq', value: 'landscape' },
        { field: 'iso', operator: 'gte', value: 3200 },
      ],
    };
    expect(evaluateSmartCollection(photos, sc).map((p) => p.id)).toEqual(['a', 'c']);
  });

  it('an empty rule list matches everything', () => {
    const sc: SmartCollection = { id: 's3', name: 'All', match: 'all', rules: [], createdAt: 0 };
    expect(evaluateSmartCollection(photos, sc)).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Virtual copies: reference-counted blob deletion
// ---------------------------------------------------------------------------

describe('Virtual Copies: shared binary reference counting', () => {
  it('keeps the shared blob until the LAST referencing photo is deleted', async () => {
    const database = new LumaRoomDatabase();
    const blob = new Blob(['original-bytes'], { type: 'image/jpeg' });
    const thumb = new Blob(['thumb'], { type: 'image/jpeg' });

    const master = makePhoto({ id: 'master' });
    const copy = makePhoto({ id: 'copy-1', parentPhotoId: 'master', copyName: 'Copy 1' });

    await saveImportedPhoto(master, blob, { photoId: 'master', blob: thumb, width: 10, height: 10 }, database);
    await database.photos.put(copy);

    // Delete ONLY the virtual copy: shared binary must survive.
    await deletePhotosFromDb(['copy-1'], database);
    expect(await database.photos.get('copy-1')).toBeUndefined();
    expect(await database.photoBlobs.get('master')).toBeDefined();
    expect(await database.thumbnails.get('master')).toBeDefined();

    // Re-add a copy, then delete the MASTER: copy still needs the binary.
    await database.photos.put(copy);
    await deletePhotosFromDb(['master'], database);
    expect(await database.photoBlobs.get('master')).toBeDefined();

    // Delete the final reference: binary is now garbage collected.
    await deletePhotosFromDb(['copy-1'], database);
    expect(await database.photoBlobs.get('master')).toBeUndefined();
    expect(await database.thumbnails.get('master')).toBeUndefined();

    database.close();
  });
});
