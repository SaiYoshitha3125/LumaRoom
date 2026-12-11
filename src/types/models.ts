// ============================================================================
// LumaRoom Core Data Model
// All edit parameters are plain JSON-serialisable objects so they can be
// stored in IndexedDB, exported as .lumaroom.json sidecars, or saved as presets.
// ============================================================================

export type FlagStatus = 'none' | 'pick' | 'reject';
export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';
export type StarRating = 0 | 1 | 2 | 3 | 4 | 5;
export type AppModule = 'library' | 'develop' | 'export';
export type LibraryViewMode = 'grid' | 'loupe';

export interface ExifMetadata {
  cameraMake?: string;
  cameraModel?: string;
  lensModel?: string;
  focalLengthMm?: number;
  aperture?: number;        // f-number, e.g. 2.8
  shutterSpeed?: number;    // exposure time in seconds, e.g. 0.004 (1/250s)
  iso?: number;
  captureDate?: number;     // Unix timestamp (ms)
  gpsLatitude?: number;
  gpsLongitude?: number;
  orientation?: number;
}

export interface CurvePoint {
  x: number; // [0, 1] input luminance/channel value
  y: number; // [0, 1] output value
}

export type HslBand =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'aqua'
  | 'blue'
  | 'purple'
  | 'magenta';

export type HslValues = Record<HslBand, number>; // each in [-100, 100]

export interface ColorWheelValue {
  hue: number;        // [0, 360) degrees
  saturation: number; // [0, 100]
  luminance: number;  // [-100, 100]
}

export interface CropSettings {
  x: number;          // normalised left [0, 1]
  y: number;          // normalised top [0, 1]
  width: number;      // normalised width (0, 1]
  height: number;     // normalised height (0, 1]
  angle: number;      // straightener angle in degrees [-45, 45]
  aspectRatio: string; // 'original' | 'free' | '1:1' | '4:5' | '3:2' | '16:9' | ...
}

export interface TransformSettings {
  vertical: number;   // [-100, 100]
  horizontal: number; // [-100, 100]
  rotate: number;     // [-10, 10]
  aspect: number;     // [-100, 100]
  scale: number;      // [50, 150]
  guidedLines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
}

export interface SpotRemovalItem {
  id: string;
  mode: 'heal' | 'clone';
  targetX: number;    // normalised [0, 1]
  targetY: number;
  sourceX: number;
  sourceY: number;
  radius: number;     // normalised fraction of image width
  feather: number;    // [0, 1]
  opacity: number;    // [0, 1]
}

export interface LocalAdjustments {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  clarity: number;
  texture: number;
  dehaze: number;
  saturation: number;
  sharpness: number;
}

export type MaskShapeType =
  | 'brush'
  | 'linearGradient'
  | 'radialGradient'
  | 'luminanceRange'
  | 'colorRange'
  // On-device auto-detected masks (parameters only; the raster is recomputed per photo)
  | 'subject'
  | 'sky'
  | 'background'
  | 'people'
  | 'depth';

export type MaskCombineOp = 'add' | 'subtract' | 'intersect';

export interface MaskComponent {
  id: string;
  type: MaskShapeType;
  operation: MaskCombineOp;
  invert: boolean;
  // Geometry / range payload varies by mask type
  params: Record<string, unknown>;
}

export interface AdjustmentMask {
  id: string;
  name: string;
  enabled: boolean;
  invert: boolean;
  /** Mask strength [0, 100]. Missing (older saved masks) means 100. */
  amount?: number;
  /** Edge transition / softness [0, 100]. Missing means 0 (no extra softening). */
  transition?: number;
  components: MaskComponent[];
  adjustments: LocalAdjustments;
}

export interface CubeLutSettings {
  name: string;
  size: number;      // e.g. 17 or 33
  data: number[];    // flattened RGB [0..1], length = size^3 * 3
  intensity: number; // [0, 100]
}

export interface ColorMatchSettings {
  referenceName: string;
  meanL: number;
  meanA: number;
  meanB: number;
  stdL: number;
  stdA: number;
  stdB: number;
  intensity: number; // [0, 100]
}

export interface ExportFrameSettings {
  enabled: boolean;
  style: 'polaroid' | 'gallery' | 'film-strip';
  aspect: 'original' | '4:5' | '9:16' | '1:1';
  showExif: boolean;
  backgroundColor: string;
  caption?: string;
}

export type CameraProfile =
  | 'Neutral'
  | 'Standard'
  | 'Vivid'
  | 'Landscape'
  | 'Portrait';

export interface EditSettings {
  version: number;

  // 1. Basic
  temperature: number; // Kelvin shift [-100, 100] (relative to As Shot)
  tint: number;        // Green-Magenta [-100, 100]
  exposure: number;    // EV stops [-5, 5]
  contrast: number;    // [-100, 100]
  highlights: number;  // [-100, 100]
  shadows: number;     // [-100, 100]
  whites: number;      // [-100, 100]
  blacks: number;      // [-100, 100]
  texture: number;     // [-100, 100]
  clarity: number;     // [-100, 100]
  dehaze: number;      // [-100, 100]
  vibrance: number;    // [-100, 100]
  saturation: number;  // [-100, 100]

  // 2. Tone Curve
  toneCurveMode: 'parametric' | 'point';
  parametricCurve: {
    highlights: number; // [-100, 100]
    lights: number;
    darks: number;
    shadows: number;
  };
  pointCurves: {
    rgb: CurvePoint[];
    red: CurvePoint[];
    green: CurvePoint[];
    blue: CurvePoint[];
  };

  // 3. HSL / Color
  hsl: {
    hue: HslValues;
    saturation: HslValues;
    luminance: HslValues;
  };

  // 4. Color Grading
  colorGrading: {
    shadows: ColorWheelValue;
    midtones: ColorWheelValue;
    highlights: ColorWheelValue;
    global: ColorWheelValue;
    blending: number; // [0, 100]
    balance: number;  // [-100, 100]
  };

  // 5. Detail
  detail: {
    sharpenAmount: number;    // [0, 150]
    sharpenRadius: number;    // [0.5, 3.0]
    sharpenDetail: number;    // [0, 100]
    sharpenMasking: number;   // [0, 100]
    noiseLuminance: number;   // [0, 100]
    noiseColor: number;       // [0, 100]
  };

  // 6. Crop & Transform
  crop: CropSettings;
  transform: TransformSettings;

  // 7. Effects
  effects: {
    vignetteAmount: number;    // [-100, 100]
    vignetteMidpoint: number;  // [0, 100]
    vignetteRoundness: number; // [-100, 100]
    vignetteFeather: number;   // [0, 100]
    grainAmount: number;       // [0, 100]
    grainSize: number;         // [0, 100]
    grainRoughness: number;    // [0, 100]
    halationAmount?: number;   // [0, 100] Cinema warm highlight halation
    bloomAmount?: number;      // [0, 100] Pro-Mist highlight bloom
  };

  // 8. Calibration
  calibration: {
    profile: CameraProfile;
  };

  // 9. Local & Spot tools
  spots: SpotRemovalItem[];
  masks: AdjustmentMask[];

  // 10. Cinema 3D LUT & Reference Color Match
  lut?: CubeLutSettings | null;
  colorMatch?: ColorMatchSettings | null;
}

export interface Photo {
  id: string;
  parentPhotoId?: string; // Set when this record is a Virtual Copy (M8)
  copyName?: string;
  filename: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  width: number;
  height: number;
  importedAt: number;
  updatedAt: number;
  hasEdits: boolean;
  rating: StarRating;
  flag: FlagStatus;
  colorLabel: ColorLabel;
  title: string;
  caption: string;
  keywords: string[];
  collectionIds: string[];
  exif: ExifMetadata;
  editSettings: EditSettings;
}

export interface PhotoBlobRecord {
  photoId: string;
  blob: Blob;
  mimeType: string;
  fileSize: number;
}

export interface ThumbnailRecord {
  photoId: string;
  blob: Blob;
  width: number;
  height: number;
}

export interface Preset {
  id: string;
  name: string;
  group: string;
  isBuiltIn: boolean;
  settings: Partial<EditSettings>;
  createdAt: number;
}

export interface Snapshot {
  id: string;
  photoId: string;
  name: string;
  settings: EditSettings;
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  photoId: string;
  label: string;
  settings: EditSettings;
  timestamp: number;
}

export interface Collection {
  id: string;
  name: string;
  createdAt: number;
}

export type SmartRuleField =
  | 'rating'
  | 'flag'
  | 'colorLabel'
  | 'cameraModel'
  | 'lensModel'
  | 'iso'
  | 'fileExtension'
  | 'keyword'
  | 'hasEdits';

export type SmartRuleOperator = 'eq' | 'neq' | 'gte' | 'lte' | 'contains';

export interface SmartCollectionRule {
  field: SmartRuleField;
  operator: SmartRuleOperator;
  value: string | number | boolean;
}

export interface SmartCollection {
  id: string;
  name: string;
  match: 'all' | 'any';
  rules: SmartCollectionRule[];
  createdAt: number;
}

export interface ExportPreset {
  id: string;
  name: string;
  format: 'jpeg' | 'png' | 'webp' | 'tiff';
  quality: number; // [1, 100]
  resizeMode: 'original' | 'longEdge' | 'shortEdge' | 'percentage' | 'fit';
  resizeWidth?: number;
  resizeHeight?: number;
  resizePercent?: number;
  sharpenFor: 'none' | 'screen' | 'matte' | 'glossy';
  colorSpace: 'srgb' | 'display-p3' | 'adobe-rgb';
  metadataMode: 'all' | 'copyright' | 'none';
  filenameTemplate: string;
  watermark?: {
    enabled: boolean;
    text: string;
    position: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'center';
    opacity: number;
    size: number;
  };
  frame?: ExportFrameSettings;
}

export type SortField = 'captureDate' | 'filename' | 'rating' | 'hasEdits' | 'importedAt';
export type SortDirection = 'asc' | 'desc';

export interface LibraryFilter {
  search: string;
  minRating: StarRating;
  flag: 'all' | FlagStatus;
  colorLabel: 'all' | ColorLabel;
  camera: string;       // '' means any
  fileExtension: string; // '' means any
  collectionId: string | null;
  smartCollectionId: string | null;
}

function createZeroHsl(): HslValues {
  return {
    red: 0,
    orange: 0,
    yellow: 0,
    green: 0,
    aqua: 0,
    blue: 0,
    purple: 0,
    magenta: 0,
  };
}

function createDefaultWheel(): ColorWheelValue {
  return { hue: 0, saturation: 0, luminance: 0 };
}

function createIdentityCurve(): CurvePoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}

export function createDefaultEditSettings(): EditSettings {
  return {
    version: 1,
    temperature: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
    vibrance: 0,
    saturation: 0,
    toneCurveMode: 'parametric',
    parametricCurve: {
      highlights: 0,
      lights: 0,
      darks: 0,
      shadows: 0,
    },
    pointCurves: {
      rgb: createIdentityCurve(),
      red: createIdentityCurve(),
      green: createIdentityCurve(),
      blue: createIdentityCurve(),
    },
    hsl: {
      hue: createZeroHsl(),
      saturation: createZeroHsl(),
      luminance: createZeroHsl(),
    },
    colorGrading: {
      shadows: createDefaultWheel(),
      midtones: createDefaultWheel(),
      highlights: createDefaultWheel(),
      global: createDefaultWheel(),
      blending: 50,
      balance: 0,
    },
    detail: {
      sharpenAmount: 0,
      sharpenRadius: 1.0,
      sharpenDetail: 25,
      sharpenMasking: 0,
      noiseLuminance: 0,
      noiseColor: 0,
    },
    crop: {
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      angle: 0,
      aspectRatio: 'original',
    },
    transform: {
      vertical: 0,
      horizontal: 0,
      rotate: 0,
      aspect: 0,
      scale: 100,
      guidedLines: [],
    },
    effects: {
      vignetteAmount: 0,
      vignetteMidpoint: 50,
      vignetteRoundness: 0,
      vignetteFeather: 50,
      grainAmount: 0,
      grainSize: 25,
      grainRoughness: 50,
      halationAmount: 0,
      bloomAmount: 0,
    },
    calibration: {
      profile: 'Standard',
    },
    spots: [],
    masks: [],
    lut: null,
    colorMatch: null,
  };
}
