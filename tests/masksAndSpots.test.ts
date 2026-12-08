import { describe, it, expect } from 'vitest';
import {
  computeAutoMaskBytesGl,
  computeAutoMaskTopDown,
  computeDepthMap,
  computePeople,
  computeSky,
  computeSubject,
  depthRangeCoverage,
  type AnalysisImage,
} from '@/lib/autoMask';
import {
  cloneMask,
  createAdjustmentMask,
  createSpotRemovalItem,
  evaluateMaskCombine,
  getMaskAmount,
  getMaskTransition,
  moveItem,
  rasterizeBrushMask,
} from '@/lib/maskHelpers';
import { mergeSelectedEditGroups } from '@/lib/presets';
import { createDefaultEditSettings } from '@/types/models';

function makeImage(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => [number, number, number]
): AnalysisImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixelAt(x, y);
      const i = (y * width + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  return { width, height, rgba };
}

describe('Boolean Mask Component Combination', () => {
  it('computes add, subtract, intersect, and invert cleanly within [0, 1]', () => {
    expect(evaluateMaskCombine(0.5, 0.5, 'add', false)).toBeCloseTo(0.75, 5);
    expect(evaluateMaskCombine(0.8, 0.3, 'subtract', false)).toBeCloseTo(0.5, 5);
    expect(evaluateMaskCombine(0.2, 0.9, 'subtract', false)).toBe(0);
    expect(evaluateMaskCombine(0.8, 0.5, 'intersect', false)).toBeCloseTo(0.4, 5);
    expect(evaluateMaskCombine(0.0, 0.2, 'add', true)).toBeCloseTo(0.8, 5);
  });
});

describe('Brush & Eraser Stroke Rasterizer', () => {
  it('paints a feathered circular dab into bottom-up OpenGL row order', () => {
    const res = 64;
    const bytes = rasterizeBrushMask(
      [
        {
          points: [{ x: 0.5, y: 0.25 }], // top-half in screen coords -> y ~ 0.75 in OpenGL coords
          radius: 0.15,
          feather: 0.5,
          flow: 1.0,
          autoMask: false,
        },
      ],
      res
    );

    expect(bytes.length).toBe(res * res);

    // Center of dab in OpenGL row coordinates: screenY=16 -> glRow = 63 - 16 = 47
    const centerAlpha = bytes[47 * res + 32];
    expect(centerAlpha).toBeGreaterThan(245);

    // Opposite corner far from stroke must remain 0
    expect(bytes[0]).toBe(0);
    expect(bytes[res * res - 1]).toBe(0);
  });

  it('erases painted regions when stroke.erase is true while preserving untouched paint', () => {
    const res = 64;
    const bytes = rasterizeBrushMask(
      [
        {
          points: [{ x: 0.5, y: 0.5 }],
          radius: 0.3,
          feather: 0.2,
          flow: 1.0,
          autoMask: false,
        },
        {
          points: [{ x: 0.5, y: 0.5 }],
          radius: 0.12,
          feather: 0.1,
          flow: 1.0,
          autoMask: false,
          erase: true,
        },
      ],
      res
    );

    const glCenterRow = res - 1 - Math.round(0.5 * (res - 1));
    const centerVal = bytes[glCenterRow * res + 32];
    // Ring outside the eraser (offset by ~0.2 * 64 = 13 px) stays painted
    const ringVal = bytes[glCenterRow * res + (32 + 13)];
    expect(centerVal).toBeLessThan(15);
    expect(ringVal).toBeGreaterThan(200);
  });
});

describe('Auto-Mask Heuristics (Subject, Sky, Background, People, Depth)', () => {
  it('detects a high-contrast central subject and inverts cleanly for background', () => {
    const img = makeImage(64, 64, (x, y) => {
      const inSubject = Math.hypot(x - 32, y - 32) < 12;
      return inSubject ? [230, 50, 40] : [45, 50, 55];
    });

    const subject = computeSubject(img, 0.5);
    const background = computeAutoMaskTopDown('background', img, {
      sensitivity: 0.5,
    });

    const center = subject[32 * 64 + 32];
    const corner = subject[2 * 64 + 2];
    expect(center).toBeGreaterThan(0.8);
    expect(corner).toBeLessThan(0.15);
    expect(background[32 * 64 + 32]).toBeCloseTo(1 - center, 5);
    expect(background[2 * 64 + 2]).toBeCloseTo(1 - corner, 5);
  });

  it('detects a blue top-half sky while ignoring dark ground below', () => {
    const img = makeImage(64, 64, (_x, y) =>
      y < 28 ? [90, 165, 235] : [45, 70, 35]
    );
    const sky = computeSky(img, 0.5);
    const topSky = sky[6 * 64 + 32];
    const ground = sky[54 * 64 + 32];
    expect(topSky).toBeGreaterThan(0.65);
    expect(ground).toBeLessThan(0.1);

    // OpenGL byte conversion flips rows vertically (top of photo -> bottom of buffer)
    const glBytes = computeAutoMaskBytesGl('sky', img, { sensitivity: 0.5 });
    expect(glBytes[(63 - 6) * 64 + 32]).toBeGreaterThan(160);
    expect(glBytes[(63 - 54) * 64 + 32]).toBeLessThan(25);
  });

  it('detects a skin-tone region for People and returns empty on non-skin images', () => {
    const portrait = makeImage(64, 64, (x, y) => {
      const inFace = Math.hypot(x - 32, y - 26) < 11;
      return inFace ? [210, 155, 125] : [35, 65, 95];
    });
    const people = computePeople(portrait, 0.5);
    expect(people[26 * 64 + 32]).toBeGreaterThan(0.65);
    expect(people[58 * 64 + 4]).toBeLessThan(0.15);

    const forest = makeImage(64, 64, () => [40, 120, 50]);
    const none = computePeople(forest, 0.5);
    expect(Math.max(...none)).toBe(0);
  });

  it('estimates near vs far depth cleanly from ground-plane & haze cues', () => {
    const landscape = makeImage(64, 64, (x, y) => {
      if (y < 24) return [195, 210, 225]; // distant hazy sky/horizon
      const stripe = (x + y) % 2 === 0 ? 15 : 0; // foreground texture
      return [60 + stripe, 90 + stripe, 40];
    });
    const depth = computeDepthMap(landscape);
    const topDepth = depth[6 * 64 + 32];
    const bottomDepth = depth[56 * 64 + 32];
    expect(topDepth).toBeGreaterThan(bottomDepth + 0.4);

    const nearMask = depthRangeCoverage(depth, 0, 0.35, 0.08);
    expect(nearMask[56 * 64 + 32]).toBeGreaterThan(0.75);
    expect(nearMask[6 * 64 + 32]).toBeLessThan(0.15);
  });
});

describe('Mask Management (Amount, Transition, Clone, Reorder, Copy/Paste)', () => {
  it('defaults amount to 1.0 and transition to 0.0 for legacy masks', () => {
    const legacy = createAdjustmentMask('Legacy', 'radialGradient');
    delete legacy.amount;
    delete legacy.transition;
    expect(getMaskAmount(legacy)).toBe(1);
    expect(getMaskTransition(legacy)).toBe(0);

    legacy.amount = 65;
    legacy.transition = 40;
    expect(getMaskAmount(legacy)).toBeCloseTo(0.65, 5);
    expect(getMaskTransition(legacy)).toBeCloseTo(0.4, 5);
  });

  it('clones masks with fresh IDs and reorders layers cleanly', () => {
    const m1 = createAdjustmentMask('Subject', 'subject');
    m1.amount = 80;
    m1.transition = 25;
    const m2 = cloneMask(m1, 'Subject Copy');

    expect(m2.id).not.toBe(m1.id);
    expect(m2.components[0].id).not.toBe(m1.components[0].id);
    expect(m2.amount).toBe(80);
    expect(m2.transition).toBe(25);

    const list = [m1, m2];
    moveItem(list, 1, -1);
    expect(list.map((m) => m.id)).toEqual([m2.id, m1.id]);

    // Selective group merge copies masks with cloned IDs
    const src = createDefaultEditSettings();
    src.masks = [m1];
    const dst = mergeSelectedEditGroups(createDefaultEditSettings(), src, ['masks']);
    expect(dst.masks).toHaveLength(1);
    expect(dst.masks[0].id).not.toBe(m1.id);
    expect(dst.masks[0].name).toBe('Subject');
  });
});

describe('Spot Removal & AdjustmentMask factories', () => {
  it('places an automatic in-bounds source offset near the clicked target', () => {
    const spot = createSpotRemovalItem(0.92, 0.5, 'heal', 0.04);
    expect(spot.sourceX).toBeLessThan(spot.targetX);
    expect(spot.sourceX).toBeGreaterThanOrEqual(0.03);
    expect(spot.sourceX).toBeLessThanOrEqual(0.97);
  });

  it('creates an enabled mask with a valid default component and zeroed local adjustments', () => {
    const mask = createAdjustmentMask('Sky', 'linearGradient');
    expect(mask.enabled).toBe(true);
    expect(mask.amount).toBe(100);
    expect(mask.transition).toBe(0);
    expect(mask.components).toHaveLength(1);
    expect(mask.components[0].type).toBe('linearGradient');
    expect(mask.adjustments.exposure).toBe(0);
  });
});
