import type {
  AdjustmentMask,
  LocalAdjustments,
  MaskCombineOp,
  MaskComponent,
  MaskShapeType,
  SpotRemovalItem,
} from '@/types/models';

export interface BrushStroke {
  points: Array<{ x: number; y: number }>; // normalized [0, 1] top-down
  radius: number;                          // normalized [0.005, 0.25]
  feather: number;                         // [0, 1]
  flow: number;                            // [0.05, 1]
  autoMask: boolean;
  /** Eraser dab: subtracts from whatever earlier strokes painted (Alt-drag in the UI). */
  erase?: boolean;
  anchorRgb?: [number, number, number];    // sampled linear RGB for Auto-Mask edge detection
}

export interface BrushMaskParams {
  strokes: BrushStroke[];
  autoMaskTolerance: number; // [0.05, 0.6]
}

export interface LinearGradientParams {
  x1: number; // full mask = 1 side (top-down normalized)
  y1: number;
  x2: number; // zero mask = 0 side
  y2: number;
}

export interface RadialGradientParams {
  cx: number;
  cy: number;
  rx: number;      // horizontal radius [0.02, 1.0]
  ry: number;      // vertical radius [0.02, 1.0]
  feather: number; // [0, 1]
}

export interface LuminanceRangeParams {
  minLum: number;     // [0, 1] perceptual luminance lower bound
  maxLum: number;     // [0, 1] upper bound
  smoothness: number; // [0.01, 0.5] falloff softness
}

export interface ColorRangeParams {
  targetR: number;    // sampled linear RGB target
  targetG: number;
  targetB: number;
  tolerance: number;  // [0.05, 0.8]
  smoothness: number; // [0.02, 0.5]
}

export const BRUSH_MASK_RES = 512;

/** Shared by Subject / Sky / Background / People. */
export interface AutoMaskParams {
  /** [0, 1]. Higher = grow the detected region (lower detection threshold). */
  sensitivity: number;
}

/** Estimated Depth Range mask: keeps pixels whose estimated depth lies in [nearDepth, farDepth]. */
export interface DepthRangeParams {
  nearDepth: number;  // [0, 1] 0 = nearest
  farDepth: number;   // [0, 1] 1 = farthest
  smoothness: number; // [0.01, 0.5]
}

export const AUTO_MASK_TYPES: readonly MaskShapeType[] = [
  'subject',
  'sky',
  'background',
  'people',
  'depth',
];

export function isAutoMaskType(type: MaskShapeType): boolean {
  return AUTO_MASK_TYPES.includes(type);
}

/** Mask strength in [0, 1], tolerating masks saved before `amount` existed. */
export function getMaskAmount(mask: AdjustmentMask): number {
  const a = mask.amount ?? 100;
  return Math.max(0, Math.min(100, a)) / 100;
}

/** Mask edge transition in [0, 1], tolerating masks saved before `transition` existed. */
export function getMaskTransition(mask: AdjustmentMask): number {
  const t = mask.transition ?? 0;
  return Math.max(0, Math.min(100, t)) / 100;
}

export function createDefaultLocalAdjustments(): LocalAdjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temperature: 0,
    tint: 0,
    clarity: 0,
    texture: 0,
    dehaze: 0,
    saturation: 0,
    sharpness: 0,
  };
}

export function makeMaskId(prefix = 'mask'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createMaskComponent(
  type: MaskShapeType,
  operation: MaskCombineOp = 'add'
): MaskComponent {
  let params: Record<string, unknown>;
  switch (type) {
    case 'brush':
      params = {
        strokes: [],
        autoMaskTolerance: 0.22,
      } satisfies BrushMaskParams;
      break;
    case 'linearGradient':
      params = {
        x1: 0.5,
        y1: 0.15,
        x2: 0.5,
        y2: 0.65,
      } satisfies LinearGradientParams;
      break;
    case 'radialGradient':
      params = {
        cx: 0.5,
        cy: 0.5,
        rx: 0.3,
        ry: 0.3,
        feather: 0.55,
      } satisfies RadialGradientParams;
      break;
    case 'luminanceRange':
      params = {
        minLum: 0.55,
        maxLum: 1.0,
        smoothness: 0.18,
      } satisfies LuminanceRangeParams;
      break;
    case 'colorRange':
      params = {
        targetR: 0.12,
        targetG: 0.32,
        targetB: 0.72,
        tolerance: 0.28,
        smoothness: 0.15,
      } satisfies ColorRangeParams;
      break;
    case 'subject':
    case 'sky':
    case 'background':
    case 'people':
      params = { sensitivity: 0.5 } satisfies AutoMaskParams;
      break;
    case 'depth':
      params = {
        nearDepth: 0,
        farDepth: 0.45,
        smoothness: 0.12,
      } satisfies DepthRangeParams;
      break;
  }

  return {
    id: makeMaskId('comp'),
    type,
    operation,
    invert: false,
    params,
  };
}

export function createAdjustmentMask(
  name: string,
  initialType: MaskShapeType
): AdjustmentMask {
  return {
    id: makeMaskId('mask'),
    name,
    enabled: true,
    invert: false,
    amount: 100,
    transition: 0,
    components: [createMaskComponent(initialType, 'add')],
    adjustments: createDefaultLocalAdjustments(),
  };
}

/**
 * Deep-copies a mask (including brush strokes) and gives the copy and every one of its
 * components fresh ids so it can live next to the original, or on another photo.
 */
export function cloneMask(mask: AdjustmentMask, name?: string): AdjustmentMask {
  const copy = JSON.parse(JSON.stringify(mask)) as AdjustmentMask;
  copy.id = makeMaskId('mask');
  copy.name = name ?? `${mask.name} copy`;
  copy.components = copy.components.map((c) => ({ ...c, id: makeMaskId('comp') }));
  return copy;
}

/** Moves the item at `index` by `delta` positions (clamped). Returns the new index. */
export function moveItem<T>(list: T[], index: number, delta: number): number {
  const target = Math.max(0, Math.min(list.length - 1, index + delta));
  if (index < 0 || index >= list.length || target === index) return index;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  return target;
}

export function createSpotRemovalItem(
  targetX: number,
  targetY: number,
  mode: 'heal' | 'clone' = 'heal',
  radius = 0.035,
  feather = 0.5,
  opacity = 1.0
): SpotRemovalItem {
  // Automatically place source patch slightly to the right/left inside image bounds
  const offsetX = targetX + radius * 2.4 <= 0.94 ? radius * 2.4 : -radius * 2.4;
  const sourceX = Math.max(0.03, Math.min(0.97, targetX + offsetX));
  const sourceY = Math.max(0.03, Math.min(0.97, targetY));

  return {
    id: makeMaskId('spot'),
    mode,
    targetX,
    targetY,
    sourceX,
    sourceY,
    radius,
    feather,
    opacity,
  };
}

/**
 * Pure boolean mask combiner (mirrored identically in our WebGL2 mask shader).
 */
export function evaluateMaskCombine(
  accum: number,
  incomingRaw: number,
  operation: MaskCombineOp,
  invertIncoming: boolean
): number {
  const val = invertIncoming ? 1 - incomingRaw : incomingRaw;
  if (operation === 'add') {
    return Math.min(1, accum + val * (1 - accum));
  }
  if (operation === 'subtract') {
    return Math.max(0, accum - val);
  }
  // intersect
  return Math.max(0, Math.min(1, accum * val));
}

/**
 * Rasterizes brush strokes into a single-channel 512×512 Uint8Array alpha texture
 * (rows stored bottom-up to match OpenGL UV coordinates with zero vertical flip).
 *
 * Uses smooth hermite feathering and airbrush flow accumulation:
 *   newAlpha = oldAlpha + dabAlpha * (1 - oldAlpha)
 * so slow repeated strokes build density smoothly without hard circular rings.
 */
export function rasterizeBrushMask(
  strokes: BrushStroke[],
  res = BRUSH_MASK_RES
): Uint8Array {
  const buf = new Float32Array(res * res);

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;

    const rPx = Math.max(1.5, stroke.radius * res);
    const innerR = rPx * (1 - Math.max(0, Math.min(0.98, stroke.feather)));
    const flow = Math.max(0.04, Math.min(1, stroke.flow));
    // Stamp dabs spaced at 25% of radius along each segment for silky-smooth continuous strokes
    const spacing = Math.max(1, rPx * 0.25);

    const stampDab = (cx: number, cy: number) => {
      const minX = Math.max(0, Math.floor(cx - rPx));
      const maxX = Math.min(res - 1, Math.ceil(cx + rPx));
      const minY = Math.max(0, Math.floor(cy - rPx));
      const maxY = Math.min(res - 1, Math.ceil(cy + rPx));

      for (let y = minY; y <= maxY; y += 1) {
        const dy = y - cy;
        // Flip Y into OpenGL bottom-up row order
        const glRow = (res - 1 - y) * res;
        for (let x = minX; x <= maxX; x += 1) {
          const dx = x - cx;
          const dist = Math.hypot(dx, dy);
          if (dist >= rPx) continue;

          let falloff = 1;
          if (dist > innerR && rPx > innerR) {
            const t = (dist - innerR) / (rPx - innerR);
            // Smoothstep falloff: 1 - (3t^2 - 2t^3)
            falloff = 1 - t * t * (3 - 2 * t);
          }

          const dab = falloff * flow;
          const idx = glRow + x;
          if (stroke.erase) {
            // Eraser: remove coverage proportionally, so soft edges erase softly
            buf[idx] = buf[idx] * (1 - dab);
          } else {
            buf[idx] = Math.min(1, buf[idx] + dab * (1 - buf[idx]));
          }
        }
      }
    };

    if (pts.length === 1) {
      stampDab(pts[0].x * (res - 1), pts[0].y * (res - 1));
      continue;
    }

    for (let i = 0; i < pts.length - 1; i += 1) {
      const x0 = pts[i].x * (res - 1);
      const y0 = pts[i].y * (res - 1);
      const x1 = pts[i + 1].x * (res - 1);
      const y1 = pts[i + 1].y * (res - 1);
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(segLen / spacing));

      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        stampDab(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      }
    }
  }

  const out = new Uint8Array(res * res);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Math.round(Math.max(0, Math.min(1, buf[i])) * 255);
  }
  return out;
}
