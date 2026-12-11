import {
  computeAutoMaskBytesGl,
  createAnalysisImage,
  isAutoMaskKind,
  type AnalysisImage,
} from '@/lib/autoMask';
import { extractLabStatsFromRgba, type LabStats } from '@/lib/colorMatch';
import { whiteBalanceMultipliers } from '@/lib/colorMath';
import { packCubeLutToRgba8 } from '@/lib/cubeLut';
import { HSL_BAND_ORDER } from '@/lib/curveSpline';
import { CAMERA_PROFILES } from '@/lib/geometryMath';
import {
  BRUSH_MASK_RES,
  getMaskAmount,
  getMaskTransition,
  rasterizeBrushMask,
  type BrushMaskParams,
  type ColorRangeParams,
  type LinearGradientParams,
  type LuminanceRangeParams,
  type RadialGradientParams,
} from '@/lib/maskHelpers';
import type { EditSettings, MaskCombineOp, MaskShapeType } from '@/types/models';
import { FramebufferPool, HISTOGRAM_FBO_SIZE } from './FramebufferPool';
import { CurveLutTexture } from './LutBuilder';
import { FULLSCREEN_VERTEX_SHADER } from './shaders/common';
import {
  BASIC_TONE_FRAGMENT_SHADER,
  COLOR_FRAGMENT_SHADER,
  DETAIL_FRAGMENT_SHADER,
  EFFECTS_FRAGMENT_SHADER,
  GEOMETRY_FRAGMENT_SHADER,
  LINEARIZE_FRAGMENT_SHADER,
  LOCAL_MASK_APPLY_FRAGMENT_SHADER,
  MASK_BLUR_FRAGMENT_SHADER,
  MASK_COMPONENT_FRAGMENT_SHADER,
  OUTPUT_FRAGMENT_SHADER,
  PRESENCE_APPLY_FRAGMENT_SHADER,
  PRESENCE_BLUR_FRAGMENT_SHADER,
  SPOT_REMOVAL_FRAGMENT_SHADER,
  TONE_CURVE_FRAGMENT_SHADER,
} from './shaders/passes';

// Pipeline stage indices for dirty-pass invalidation
const STAGE_LINEARIZE = 0;
const STAGE_SPOTS = 1;
const STAGE_BASIC_TONE = 2;
const STAGE_PRESENCE = 3;
const STAGE_COLOR = 4;
const STAGE_TONE_CURVE = 5;
const STAGE_LOCAL_MASKS = 6;
const STAGE_DETAIL = 7;
const STAGE_GEOMETRY = 8;
const STAGE_EFFECTS = 9;
const STAGE_OUTPUT = 10;

const PROXY_MAX_EDGE = 1600;

export type CompareMode = 'off' | 'before' | 'split' | 'side-by-side';

export type ExportColorSpace = 'srgb' | 'display-p3' | 'adobe-rgb';

export type MaskOverlayMode =
  | 'color'
  | 'white-on-black'
  | 'color-on-bw'
  | 'image-on-black';

export interface RenderOptions {
  useProxy: boolean;
  showClipping: boolean;
  showFalseColor?: boolean;
  applyCrop: boolean;
  compareMode: CompareMode;
  splitX: number; // [0, 1]
  activeMaskId?: string | null;
  showMaskOverlay?: boolean;
  maskOverlayMode?: MaskOverlayMode;
  maskOverlayColor?: [number, number, number];
  maskOverlayOpacity?: number;
  colorSpace?: ExportColorSpace;
}

interface CompiledProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

export interface PipelineRenderStats {
  renderWidth: number;
  renderHeight: number;
  usedProxy: boolean;
  dirtyFromStage: number;
  floatPipeline: boolean;
}

function compareModeToInt(mode: CompareMode): number {
  switch (mode) {
    case 'before':
      return 1;
    case 'split':
      return 2;
    case 'side-by-side':
      return 3;
    default:
      return 0;
  }
}

function maskShapeToInt(type: MaskShapeType): number {
  switch (type) {
    case 'brush':
      return 0;
    case 'linearGradient':
      return 1;
    case 'radialGradient':
      return 2;
    case 'luminanceRange':
      return 3;
    case 'colorRange':
      return 4;
    case 'subject':
    case 'sky':
    case 'background':
    case 'people':
    case 'depth':
      return 5;
  }
}

function maskOverlayModeToInt(mode: MaskOverlayMode = 'color'): number {
  switch (mode) {
    case 'white-on-black':
      return 1;
    case 'color-on-bw':
      return 2;
    case 'image-on-black':
      return 3;
    default:
      return 0;
  }
}

function maskOpToInt(op: MaskCombineOp): number {
  if (op === 'subtract') return 1;
  if (op === 'intersect') return 2;
  return 0;
}

function colorSpaceToInt(cs: ExportColorSpace = 'srgb'): number {
  if (cs === 'display-p3') return 1;
  if (cs === 'adobe-rgb') return 2;
  return 0;
}

export class RenderPipeline {
  private readonly gl: WebGL2RenderingContext;
  private readonly fboPool: FramebufferPool;
  private readonly curveLut: CurveLutTexture;
  private readonly vao: WebGLVertexArrayObject;
  private readonly brushTexture: WebGLTexture;
  private readonly autoMaskTexture: WebGLTexture;
  private readonly lut3dTexture: WebGLTexture;
  private autoMaskTexWidth = 0;
  private autoMaskTexHeight = 0;
  private lastUploadedLutData: number[] | null = null;
  private sourceLabStats: LabStats | null = null;

  private readonly linearizeProg: CompiledProgram;
  private readonly spotProg: CompiledProgram;
  private readonly basicToneProg: CompiledProgram;
  private readonly presenceBlurProg: CompiledProgram;
  private readonly presenceApplyProg: CompiledProgram;
  private readonly colorProg: CompiledProgram;
  private readonly toneCurveProg: CompiledProgram;
  private readonly maskCompProg: CompiledProgram;
  private readonly maskBlurProg: CompiledProgram;
  private readonly localMaskApplyProg: CompiledProgram;
  private readonly detailProg: CompiledProgram;
  private readonly geometryProg: CompiledProgram;
  private readonly effectsProg: CompiledProgram;
  private readonly outputProg: CompiledProgram;

  private analysisImage: AnalysisImage | null = null;

  private fullTexture: WebGLTexture | null = null;
  private fullWidth = 0;
  private fullHeight = 0;

  private proxyTexture: WebGLTexture | null = null;
  private proxyWidth = 0;
  private proxyHeight = 0;

  private lastSettings: EditSettings | null = null;
  private lastUsedProxy: boolean | null = null;
  private lastApplyCrop: boolean | null = null;
  private lastActiveMaskId: string | null = null;
  private lastShowMaskOverlay = false;
  private finalPostEffectsTex: WebGLTexture | null = null;
  private hasActiveMaskOverlayTex = false;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error(
        'WebGL2 is unavailable on this browser/device. Hardware acceleration is required for LumaRoom Develop.'
      );
    }

    this.gl = gl;
    gl.getExtension('OES_texture_float_linear');
    this.fboPool = new FramebufferPool(gl);
    this.curveLut = new CurveLutTexture(gl, this.fboPool.isFloatPipeline);

    const vao = gl.createVertexArray();
    const brushTex = gl.createTexture();
    const autoMaskTex = gl.createTexture();
    const lut3dTex = gl.createTexture();
    if (!vao || !brushTex || !autoMaskTex || !lut3dTex) {
      throw new Error('Failed to create WebGL2 VAO or textures');
    }
    this.vao = vao;
    this.brushTexture = brushTex;
    this.autoMaskTexture = autoMaskTex;
    this.lut3dTexture = lut3dTex;

    // Initialize reusable 3D LUT strip texture (1x1 placeholder until a .cube LUT is active)
    gl.bindTexture(gl.TEXTURE_2D, this.lut3dTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255])
    );

    // Initialize reusable auto-mask R8 texture (sized dynamically to AnalysisImage)
    gl.bindTexture(gl.TEXTURE_2D, this.autoMaskTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      1,
      1,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0])
    );
    this.autoMaskTexWidth = 1;
    this.autoMaskTexHeight = 1;

    // Initialize reusable 512x512 single-channel R8 brush alpha texture
    gl.bindTexture(gl.TEXTURE_2D, this.brushTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      BRUSH_MASK_RES,
      BRUSH_MASK_RES,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      new Uint8Array(BRUSH_MASK_RES * BRUSH_MASK_RES)
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.linearizeProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      LINEARIZE_FRAGMENT_SHADER,
      ['u_sourceTex', 'u_profileMatrix', 'u_profileContrast']
    );
    this.spotProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      SPOT_REMOVAL_FRAGMENT_SHADER,
      ['u_inputTex', 'u_aspect', 'u_spotCount', 'u_spotTarget', 'u_spotSource']
    );
    this.basicToneProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      BASIC_TONE_FRAGMENT_SHADER,
      [
        'u_inputTex',
        'u_wbMultipliers',
        'u_exposure',
        'u_contrast',
        'u_highlights',
        'u_shadows',
        'u_whites',
        'u_blacks',
      ]
    );
    this.presenceBlurProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      PRESENCE_BLUR_FRAGMENT_SHADER,
      ['u_inputTex', 'u_direction', 'u_isFirstPass']
    );
    this.presenceApplyProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      PRESENCE_APPLY_FRAGMENT_SHADER,
      ['u_inputTex', 'u_blurTex', 'u_texture', 'u_clarity', 'u_dehaze']
    );
    this.colorProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      COLOR_FRAGMENT_SHADER,
      [
        'u_inputTex',
        'u_hslHue',
        'u_hslSat',
        'u_hslLum',
        'u_hasHsl',
        'u_vibrance',
        'u_saturation',
        'u_cgShadows',
        'u_cgMidtones',
        'u_cgHighlights',
        'u_cgGlobal',
        'u_cgBlending',
        'u_cgBalance',
        'u_hasGrading',
        'u_hasColorMatch',
        'u_cmSrcMean',
        'u_cmSrcStd',
        'u_cmTgtMean',
        'u_cmTgtStd',
        'u_cmIntensity',
        'u_lutTex',
        'u_lutSize',
        'u_lutIntensity',
      ]
    );
    this.toneCurveProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      TONE_CURVE_FRAGMENT_SHADER,
      ['u_inputTex', 'u_curveLut']
    );
    this.maskCompProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      MASK_COMPONENT_FRAGMENT_SHADER,
      [
        'u_accumTex',
        'u_imageTex',
        'u_brushTex',
        'u_compType',
        'u_op',
        'u_invertComp',
        'u_isFirst',
        'u_aspect',
        'u_p0',
        'u_p1',
        'u_anchorRgb',
      ]
    );
    this.maskBlurProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      MASK_BLUR_FRAGMENT_SHADER,
      ['u_maskTex', 'u_direction']
    );
    this.localMaskApplyProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      LOCAL_MASK_APPLY_FRAGMENT_SHADER,
      [
        'u_inputTex',
        'u_maskTex',
        'u_texelSize',
        'u_invertMask',
        'u_maskAmount',
        'u_wbMultipliers',
        'u_exposure',
        'u_contrast',
        'u_highlights',
        'u_shadows',
        'u_whites',
        'u_blacks',
        'u_clarity',
        'u_saturation',
        'u_sharpness',
      ]
    );
    this.detailProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      DETAIL_FRAGMENT_SHADER,
      [
        'u_inputTex',
        'u_texelSize',
        'u_sharpenAmount',
        'u_sharpenRadius',
        'u_sharpenDetail',
        'u_sharpenMasking',
        'u_noiseLuminance',
        'u_noiseColor',
      ]
    );
    this.geometryProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      GEOMETRY_FRAGMENT_SHADER,
      [
        'u_inputTex',
        'u_cropRect',
        'u_applyCrop',
        'u_aspect',
        'u_angleRad',
        'u_vertical',
        'u_horizontal',
        'u_aspectAdj',
        'u_scale',
      ]
    );
    this.effectsProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      EFFECTS_FRAGMENT_SHADER,
      [
        'u_inputTex',
        'u_resolution',
        'u_vignetteAmount',
        'u_vignetteMidpoint',
        'u_vignetteRoundness',
        'u_vignetteFeather',
        'u_grainAmount',
        'u_grainSize',
        'u_grainRoughness',
        'u_halationAmount',
        'u_bloomAmount',
      ]
    );
    this.outputProg = this.compileProgram(
      FULLSCREEN_VERTEX_SHADER,
      OUTPUT_FRAGMENT_SHADER,
      [
        'u_afterTex',
        'u_beforeTex',
        'u_maskOverlayTex',
        'u_showClipping',
        'u_showFalseColor',
        'u_showMaskOverlay',
        'u_maskOverlayColor',
        'u_maskOverlayOpacity',
        'u_maskOverlayMode',
        'u_compareMode',
        'u_splitX',
        'u_colorSpace',
      ]
    );
  }

  async loadImage(
    bitmap: ImageBitmap,
    options?: {
      skipProxy?: boolean;
      maxEdge?: number;
      skipAnalysis?: boolean;
    }
  ): Promise<{ width: number; height: number }> {
    const gl = this.gl;
    this.releaseSourceTextures();

    const maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const effectiveMaxEdge = options?.maxEdge
      ? Math.min(maxTexSize, Math.max(64, Math.round(options.maxEdge)))
      : maxTexSize;
    const clampedScale = Math.min(
      1,
      effectiveMaxEdge / Math.max(bitmap.width, bitmap.height)
    );
    const fullW = Math.max(1, Math.round(bitmap.width * clampedScale));
    const fullH = Math.max(1, Math.round(bitmap.height * clampedScale));

    if (clampedScale < 1) {
      const scaled = await createImageBitmap(bitmap, {
        resizeWidth: fullW,
        resizeHeight: fullH,
        resizeQuality: 'high',
      });
      this.fullTexture = this.uploadTexture(scaled);
      scaled.close();
    } else {
      this.fullTexture = this.uploadTexture(bitmap);
    }
    this.fullWidth = fullW;
    this.fullHeight = fullH;

    if (!options?.skipAnalysis) {
      this.analysisImage = createAnalysisImage(bitmap);
      this.sourceLabStats = this.analysisImage
        ? extractLabStatsFromRgba(
            this.analysisImage.rgba,
            this.analysisImage.width * this.analysisImage.height
          )
        : null;
    } else {
      this.analysisImage = null;
      this.sourceLabStats = null;
    }

    const proxyScale = options?.skipProxy
      ? 1
      : Math.min(1, PROXY_MAX_EDGE / Math.max(fullW, fullH));
    if (!options?.skipProxy && proxyScale < 1) {
      const proxyW = Math.max(1, Math.round(fullW * proxyScale));
      const proxyH = Math.max(1, Math.round(fullH * proxyScale));
      const proxyBitmap = await createImageBitmap(bitmap, {
        resizeWidth: proxyW,
        resizeHeight: proxyH,
        resizeQuality: 'high',
      });
      this.proxyTexture = this.uploadTexture(proxyBitmap);
      proxyBitmap.close();
      this.proxyWidth = proxyW;
      this.proxyHeight = proxyH;
    } else {
      this.proxyTexture = null;
      this.proxyWidth = fullW;
      this.proxyHeight = fullH;
    }

    this.lastSettings = null;
    this.lastUsedProxy = null;
    this.lastApplyCrop = null;

    return { width: this.fullWidth, height: this.fullHeight };
  }

  render(
    settings: EditSettings,
    options: RenderOptions
  ): PipelineRenderStats | null {
    if (this.disposed || !this.fullTexture) return null;

    const gl = this.gl;
    const actuallyProxy = options.useProxy && this.proxyTexture !== null;
    const sourceTex = actuallyProxy ? this.proxyTexture! : this.fullTexture;
    const baseW = actuallyProxy ? this.proxyWidth : this.fullWidth;
    const baseH = actuallyProxy ? this.proxyHeight : this.fullHeight;
    const aspect = baseW / Math.max(1, baseH);

    const crop = settings.crop;
    const isCropped =
      options.applyCrop &&
      (crop.x > 0.001 ||
        crop.y > 0.001 ||
        crop.width < 0.999 ||
        crop.height < 0.999);

    const outW = isCropped
      ? Math.max(1, Math.round(baseW * crop.width))
      : baseW;
    const outH = isCropped
      ? Math.max(1, Math.round(baseH * crop.height))
      : baseH;

    const canvasW =
      options.compareMode === 'side-by-side' ? outW * 2 : outW;
    const canvasH = outH;

    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== canvasW || canvas.height !== canvasH) {
      canvas.width = canvasW;
      canvas.height = canvasH;
    }

    const resized = this.fboPool.ensureSize(baseW, baseH);
    const lutUpdated = this.curveLut.sync(settings);
    const activeMaskId = options.activeMaskId ?? null;
    const showMaskOverlay = Boolean(options.showMaskOverlay && activeMaskId);

    const dirtyFromStage = this.computeDirtyStage(
      settings,
      actuallyProxy,
      options.applyCrop,
      activeMaskId,
      showMaskOverlay,
      resized,
      lutUpdated
    );

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, baseW, baseH);

    // Core always-used FBOs (optional stage FBOs are allocated lazily on demand!)
    const linearTarget = this.fboPool.get('linear');
    const basicToneTarget = this.fboPool.get('basicTone');
    const colorTarget = this.fboPool.get('color');
    const toneCurveTarget = this.fboPool.get('toneCurve');

    // Stage 1: Linearize + Camera Profile Calibration
    if (dirtyFromStage <= STAGE_LINEARIZE) {
      const profile =
        CAMERA_PROFILES[settings.calibration.profile] ?? CAMERA_PROFILES.Standard;
      gl.bindFramebuffer(gl.FRAMEBUFFER, linearTarget.fbo);
      gl.useProgram(this.linearizeProg.program);
      this.bindTextureUnit(sourceTex, 0, this.linearizeProg.uniforms.u_sourceTex);
      gl.uniformMatrix3fv(
        this.linearizeProg.uniforms.u_profileMatrix,
        false,
        profile.matrix
      );
      gl.uniform1f(
        this.linearizeProg.uniforms.u_profileContrast,
        profile.contrastBoost
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Stage 1b: Spot Removal (Heal & Clone patch inpainting)
    const spots = settings.spots;
    const hasSpots = spots.length > 0;
    if (dirtyFromStage <= STAGE_SPOTS && hasSpots) {
      const count = Math.min(32, spots.length);
      const tgtData = new Float32Array(32 * 4);
      const srcData = new Float32Array(32 * 4);

      for (let i = 0; i < count; i += 1) {
        const sp = spots[i];
        tgtData[i * 4 + 0] = sp.targetX;
        tgtData[i * 4 + 1] = sp.targetY;
        tgtData[i * 4 + 2] = sp.radius;
        tgtData[i * 4 + 3] = sp.feather;

        srcData[i * 4 + 0] = sp.sourceX;
        srcData[i * 4 + 1] = sp.sourceY;
        srcData[i * 4 + 2] = sp.mode === 'heal' ? 1.0 : 0.0;
        srcData[i * 4 + 3] = sp.opacity;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboPool.get('spots').fbo);
      gl.useProgram(this.spotProg.program);
      this.bindTextureUnit(
        linearTarget.texture,
        0,
        this.spotProg.uniforms.u_inputTex
      );
      gl.uniform1f(this.spotProg.uniforms.u_aspect, aspect);
      gl.uniform1i(this.spotProg.uniforms.u_spotCount, count);
      gl.uniform4fv(this.spotProg.uniforms.u_spotTarget, tgtData);
      gl.uniform4fv(this.spotProg.uniforms.u_spotSource, srcData);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const postSpotsTex = hasSpots
      ? this.fboPool.get('spots').texture
      : linearTarget.texture;

    // Stages 2–4: White Balance, Exposure, Tone Mapping
    if (dirtyFromStage <= STAGE_BASIC_TONE) {
      const wb = whiteBalanceMultipliers(settings.temperature, settings.tint);
      gl.bindFramebuffer(gl.FRAMEBUFFER, basicToneTarget.fbo);
      gl.useProgram(this.basicToneProg.program);
      this.bindTextureUnit(
        postSpotsTex,
        0,
        this.basicToneProg.uniforms.u_inputTex
      );
      gl.uniform3f(
        this.basicToneProg.uniforms.u_wbMultipliers,
        wb[0],
        wb[1],
        wb[2]
      );
      gl.uniform1f(this.basicToneProg.uniforms.u_exposure, settings.exposure);
      gl.uniform1f(this.basicToneProg.uniforms.u_contrast, settings.contrast / 100);
      gl.uniform1f(this.basicToneProg.uniforms.u_highlights, settings.highlights / 100);
      gl.uniform1f(this.basicToneProg.uniforms.u_shadows, settings.shadows / 100);
      gl.uniform1f(this.basicToneProg.uniforms.u_whites, settings.whites / 100);
      gl.uniform1f(this.basicToneProg.uniforms.u_blacks, settings.blacks / 100);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Stage 5: Presence (Texture, Clarity, Dehaze)
    const hasPresence =
      Math.abs(settings.texture) > 0.01 ||
      Math.abs(settings.clarity) > 0.01 ||
      Math.abs(settings.dehaze) > 0.01;

    if (dirtyFromStage <= STAGE_PRESENCE && hasPresence) {
      const blurTempTarget = this.fboPool.get('blurTemp');
      const blurFinalTarget = this.fboPool.get('blurFinal');
      const presenceTarget = this.fboPool.get('presence');

      gl.bindFramebuffer(gl.FRAMEBUFFER, blurTempTarget.fbo);
      gl.useProgram(this.presenceBlurProg.program);
      this.bindTextureUnit(
        basicToneTarget.texture,
        0,
        this.presenceBlurProg.uniforms.u_inputTex
      );
      gl.uniform2f(this.presenceBlurProg.uniforms.u_direction, 1 / baseW, 0);
      gl.uniform1i(this.presenceBlurProg.uniforms.u_isFirstPass, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, blurFinalTarget.fbo);
      this.bindTextureUnit(
        blurTempTarget.texture,
        0,
        this.presenceBlurProg.uniforms.u_inputTex
      );
      gl.uniform2f(this.presenceBlurProg.uniforms.u_direction, 0, 1 / baseH);
      gl.uniform1i(this.presenceBlurProg.uniforms.u_isFirstPass, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, presenceTarget.fbo);
      gl.useProgram(this.presenceApplyProg.program);
      this.bindTextureUnit(
        basicToneTarget.texture,
        0,
        this.presenceApplyProg.uniforms.u_inputTex
      );
      this.bindTextureUnit(
        blurFinalTarget.texture,
        1,
        this.presenceApplyProg.uniforms.u_blurTex
      );
      gl.uniform1f(this.presenceApplyProg.uniforms.u_texture, settings.texture / 100);
      gl.uniform1f(this.presenceApplyProg.uniforms.u_clarity, settings.clarity / 100);
      gl.uniform1f(this.presenceApplyProg.uniforms.u_dehaze, settings.dehaze / 100);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const postPresenceTex = hasPresence
      ? this.fboPool.get('presence').texture
      : basicToneTarget.texture;

    // Stage 6: HSL, Vibrance, Saturation, Color Grading
    if (dirtyFromStage <= STAGE_COLOR) {
      const hueArr = new Float32Array(8);
      const satArr = new Float32Array(8);
      const lumArr = new Float32Array(8);
      let hasHsl = false;

      for (let i = 0; i < 8; i += 1) {
        const band = HSL_BAND_ORDER[i];
        const h = settings.hsl.hue[band] / 100;
        const s = settings.hsl.saturation[band] / 100;
        const l = settings.hsl.luminance[band] / 100;
        hueArr[i] = h;
        satArr[i] = s;
        lumArr[i] = l;
        if (Math.abs(h) > 0.0001 || Math.abs(s) > 0.0001 || Math.abs(l) > 0.0001) {
          hasHsl = true;
        }
      }

      const cg = settings.colorGrading;
      const hasGrading =
        cg.shadows.saturation > 0 ||
        cg.shadows.luminance !== 0 ||
        cg.midtones.saturation > 0 ||
        cg.midtones.luminance !== 0 ||
        cg.highlights.saturation > 0 ||
        cg.highlights.luminance !== 0 ||
        cg.global.saturation > 0 ||
        cg.global.luminance !== 0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, colorTarget.fbo);
      gl.useProgram(this.colorProg.program);
      this.bindTextureUnit(postPresenceTex, 0, this.colorProg.uniforms.u_inputTex);
      gl.uniform1fv(this.colorProg.uniforms.u_hslHue, hueArr);
      gl.uniform1fv(this.colorProg.uniforms.u_hslSat, satArr);
      gl.uniform1fv(this.colorProg.uniforms.u_hslLum, lumArr);
      gl.uniform1i(this.colorProg.uniforms.u_hasHsl, hasHsl ? 1 : 0);
      gl.uniform1f(this.colorProg.uniforms.u_vibrance, settings.vibrance / 100);
      gl.uniform1f(this.colorProg.uniforms.u_saturation, settings.saturation / 100);
      gl.uniform3f(
        this.colorProg.uniforms.u_cgShadows,
        cg.shadows.hue,
        cg.shadows.saturation / 100,
        cg.shadows.luminance / 100
      );
      gl.uniform3f(
        this.colorProg.uniforms.u_cgMidtones,
        cg.midtones.hue,
        cg.midtones.saturation / 100,
        cg.midtones.luminance / 100
      );
      gl.uniform3f(
        this.colorProg.uniforms.u_cgHighlights,
        cg.highlights.hue,
        cg.highlights.saturation / 100,
        cg.highlights.luminance / 100
      );
      gl.uniform3f(
        this.colorProg.uniforms.u_cgGlobal,
        cg.global.hue,
        cg.global.saturation / 100,
        cg.global.luminance / 100
      );
      gl.uniform1f(this.colorProg.uniforms.u_cgBlending, cg.blending / 100);
      gl.uniform1f(this.colorProg.uniforms.u_cgBalance, cg.balance / 100);
      gl.uniform1i(this.colorProg.uniforms.u_hasGrading, hasGrading ? 1 : 0);

      // Reference Color Match (Reinhard Lab Transfer)
      const cm = settings.colorMatch;
      const srcLab = this.sourceLabStats;
      if (cm && srcLab && cm.intensity > 0.01) {
        gl.uniform1i(this.colorProg.uniforms.u_hasColorMatch, 1);
        gl.uniform3f(
          this.colorProg.uniforms.u_cmSrcMean,
          srcLab.meanL,
          srcLab.meanA,
          srcLab.meanB
        );
        gl.uniform3f(
          this.colorProg.uniforms.u_cmSrcStd,
          srcLab.stdL,
          srcLab.stdA,
          srcLab.stdB
        );
        gl.uniform3f(
          this.colorProg.uniforms.u_cmTgtMean,
          cm.meanL,
          cm.meanA,
          cm.meanB
        );
        gl.uniform3f(
          this.colorProg.uniforms.u_cmTgtStd,
          cm.stdL,
          cm.stdA,
          cm.stdB
        );
        gl.uniform1f(
          this.colorProg.uniforms.u_cmIntensity,
          cm.intensity / 100
        );
      } else {
        gl.uniform1i(this.colorProg.uniforms.u_hasColorMatch, 0);
        gl.uniform1f(this.colorProg.uniforms.u_cmIntensity, 0);
      }

      // Cinema 3D .cube LUT
      const lut = settings.lut;
      if (lut && lut.size >= 2 && lut.data.length >= lut.size * lut.size * lut.size * 3 && lut.intensity > 0.01) {
        if (this.lastUploadedLutData !== lut.data) {
          const packed = packCubeLutToRgba8(lut.size, lut.data);
          gl.bindTexture(gl.TEXTURE_2D, this.lut3dTexture);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            packed.width,
            packed.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            packed.pixels
          );
          this.lastUploadedLutData = lut.data;
        }
        this.bindTextureUnit(
          this.lut3dTexture,
          1,
          this.colorProg.uniforms.u_lutTex
        );
        gl.uniform1f(this.colorProg.uniforms.u_lutSize, lut.size);
        gl.uniform1f(this.colorProg.uniforms.u_lutIntensity, lut.intensity / 100);
      } else {
        this.bindTextureUnit(
          this.lut3dTexture,
          1,
          this.colorProg.uniforms.u_lutTex
        );
        gl.uniform1f(this.colorProg.uniforms.u_lutSize, 0);
        gl.uniform1f(this.colorProg.uniforms.u_lutIntensity, 0);
      }

      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Stage 7: Tone Curve LUT
    if (dirtyFromStage <= STAGE_TONE_CURVE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, toneCurveTarget.fbo);
      gl.useProgram(this.toneCurveProg.program);
      this.bindTextureUnit(
        colorTarget.texture,
        0,
        this.toneCurveProg.uniforms.u_inputTex
      );
      this.bindTextureUnit(
        this.curveLut.handle,
        1,
        this.toneCurveProg.uniforms.u_curveLut
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Stage 8: Local Adjustment Masks composited sequentially via ping-pong FBOs
    const activeMasks = settings.masks.filter(
      (m) => m.enabled && m.components.length > 0
    );
    let postLocalTex: WebGLTexture = toneCurveTarget.texture;

    if (dirtyFromStage <= STAGE_LOCAL_MASKS) {
      this.hasActiveMaskOverlayTex = false;

      if (activeMasks.length > 0) {
        const localA = this.fboPool.get('localA');
        const localB = this.fboPool.get('localB');
        const maskAccumA = this.fboPool.get('maskAccumA');
        const maskAccumB = this.fboPool.get('maskAccumB');
        let readImgTex = toneCurveTarget.texture;
        let writeTarget = localA;

        for (const mask of activeMasks) {
          // 8a: Evaluate & combine all boolean MaskComponents into an alpha map
          let maskRead = maskAccumA;
          let maskWrite = maskAccumB;

          for (let ci = 0; ci < mask.components.length; ci += 1) {
            const comp = mask.components[ci];

            let p0: [number, number, number, number] = [0, 0, 0, 0];
            let p1: [number, number, number, number] = [0, 0, 0, 0];
            let anchorRgb: [number, number, number] = [0.5, 0.5, 0.5];
            let rasterTex: WebGLTexture = this.brushTexture;

            if (comp.type === 'brush') {
              const bp = comp.params as unknown as BrushMaskParams;
              const bytes = rasterizeBrushMask(bp.strokes ?? [], BRUSH_MASK_RES);
              gl.bindTexture(gl.TEXTURE_2D, this.brushTexture);
              gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
              gl.texSubImage2D(
                gl.TEXTURE_2D,
                0,
                0,
                0,
                BRUSH_MASK_RES,
                BRUSH_MASK_RES,
                gl.RED,
                gl.UNSIGNED_BYTE,
                bytes
              );
              const lastStroke = bp.strokes?.[bp.strokes.length - 1];
              const useAuto = Boolean(lastStroke?.autoMask && lastStroke?.anchorRgb);
              if (useAuto && lastStroke?.anchorRgb) {
                anchorRgb = lastStroke.anchorRgb;
              }
              p1 = [useAuto ? 1 : 0, bp.autoMaskTolerance ?? 0.22, 0, 0];
            } else if (isAutoMaskKind(comp.type)) {
              rasterTex = this.autoMaskTexture;
              if (this.analysisImage) {
                const { width: aw, height: ah } = this.analysisImage;
                const bytes = computeAutoMaskBytesGl(
                  comp.type,
                  this.analysisImage,
                  comp.params
                );
                gl.bindTexture(gl.TEXTURE_2D, this.autoMaskTexture);
                gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
                if (
                  this.autoMaskTexWidth !== aw ||
                  this.autoMaskTexHeight !== ah
                ) {
                  gl.texImage2D(
                    gl.TEXTURE_2D,
                    0,
                    gl.R8,
                    aw,
                    ah,
                    0,
                    gl.RED,
                    gl.UNSIGNED_BYTE,
                    bytes
                  );
                  this.autoMaskTexWidth = aw;
                  this.autoMaskTexHeight = ah;
                } else {
                  gl.texSubImage2D(
                    gl.TEXTURE_2D,
                    0,
                    0,
                    0,
                    aw,
                    ah,
                    gl.RED,
                    gl.UNSIGNED_BYTE,
                    bytes
                  );
                }
                p0 = [1 / Math.max(1, aw), 1 / Math.max(1, ah), 0.14, 0];
              } else {
                p0 = [0.01, 0.01, 0.14, 0];
              }
            } else if (comp.type === 'linearGradient') {
              const lp = comp.params as unknown as LinearGradientParams;
              p0 = [lp.x1, lp.y1, lp.x2, lp.y2];
            } else if (comp.type === 'radialGradient') {
              const rp = comp.params as unknown as RadialGradientParams;
              p0 = [rp.cx, rp.cy, rp.rx, rp.ry];
              p1 = [rp.feather, 0, 0, 0];
            } else if (comp.type === 'luminanceRange') {
              const lum = comp.params as unknown as LuminanceRangeParams;
              p0 = [lum.minLum, lum.maxLum, lum.smoothness, 0];
            } else if (comp.type === 'colorRange') {
              const cr = comp.params as unknown as ColorRangeParams;
              p0 = [cr.targetR, cr.targetG, cr.targetB, cr.tolerance];
              p1 = [cr.smoothness, 0, 0, 0];
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, maskWrite.fbo);
            gl.useProgram(this.maskCompProg.program);
            this.bindTextureUnit(
              maskRead.texture,
              0,
              this.maskCompProg.uniforms.u_accumTex
            );
            this.bindTextureUnit(
              toneCurveTarget.texture,
              1,
              this.maskCompProg.uniforms.u_imageTex
            );
            this.bindTextureUnit(
              rasterTex,
              2,
              this.maskCompProg.uniforms.u_brushTex
            );
            gl.uniform1i(
              this.maskCompProg.uniforms.u_compType,
              maskShapeToInt(comp.type)
            );
            gl.uniform1i(
              this.maskCompProg.uniforms.u_op,
              maskOpToInt(comp.operation)
            );
            gl.uniform1i(
              this.maskCompProg.uniforms.u_invertComp,
              comp.invert ? 1 : 0
            );
            gl.uniform1i(this.maskCompProg.uniforms.u_isFirst, ci === 0 ? 1 : 0);
            gl.uniform1f(this.maskCompProg.uniforms.u_aspect, aspect);
            gl.uniform4f(
              this.maskCompProg.uniforms.u_p0,
              p0[0],
              p0[1],
              p0[2],
              p0[3]
            );
            gl.uniform4f(
              this.maskCompProg.uniforms.u_p1,
              p1[0],
              p1[1],
              p1[2],
              p1[3]
            );
            gl.uniform3f(
              this.maskCompProg.uniforms.u_anchorRgb,
              anchorRgb[0],
              anchorRgb[1],
              anchorRgb[2]
            );
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            // Swap mask ping-pong buffers
            const tmp = maskRead;
            maskRead = maskWrite;
            maskWrite = tmp;
          }

          // 8a-transition: Optional separable Gaussian edge softness (Transition 0..100%)
          const transition = getMaskTransition(mask);
          if (transition > 0.001) {
            const blurSteps =
              transition > 0.45
                ? [transition * 0.011, transition * 0.0055]
                : [transition * 0.011];
            gl.useProgram(this.maskBlurProg.program);
            for (const stepUv of blurSteps) {
              // Horizontal pass
              gl.bindFramebuffer(gl.FRAMEBUFFER, maskWrite.fbo);
              this.bindTextureUnit(
                maskRead.texture,
                0,
                this.maskBlurProg.uniforms.u_maskTex
              );
              gl.uniform2f(
                this.maskBlurProg.uniforms.u_direction,
                stepUv / Math.max(0.01, aspect),
                0
              );
              gl.drawArrays(gl.TRIANGLES, 0, 3);
              let swap = maskRead;
              maskRead = maskWrite;
              maskWrite = swap;

              // Vertical pass
              gl.bindFramebuffer(gl.FRAMEBUFFER, maskWrite.fbo);
              this.bindTextureUnit(
                maskRead.texture,
                0,
                this.maskBlurProg.uniforms.u_maskTex
              );
              gl.uniform2f(
                this.maskBlurProg.uniforms.u_direction,
                0,
                stepUv
              );
              gl.drawArrays(gl.TRIANGLES, 0, 3);
              swap = maskRead;
              maskRead = maskWrite;
              maskWrite = swap;
            }
          }

          // Cache mask overlay texture if this is the user's selected mask
          if (showMaskOverlay && mask.id === activeMaskId) {
            const maskOverlayTarget = this.fboPool.get('maskOverlay');
            gl.bindFramebuffer(gl.FRAMEBUFFER, maskOverlayTarget.fbo);
            gl.useProgram(this.maskCompProg.program);
            // Pass through maskRead into maskOverlayTarget, applying mask-level invert
            this.bindTextureUnit(
              maskRead.texture,
              0,
              this.maskCompProg.uniforms.u_accumTex
            );
            this.bindTextureUnit(
              toneCurveTarget.texture,
              1,
              this.maskCompProg.uniforms.u_imageTex
            );
            this.bindTextureUnit(
              maskRead.texture,
              2,
              this.maskCompProg.uniforms.u_brushTex
            );
            gl.uniform1i(this.maskCompProg.uniforms.u_compType, 0);
            gl.uniform1i(this.maskCompProg.uniforms.u_op, 0);
            gl.uniform1i(
              this.maskCompProg.uniforms.u_invertComp,
              mask.invert ? 1 : 0
            );
            gl.uniform1i(this.maskCompProg.uniforms.u_isFirst, 1);
            gl.uniform1f(this.maskCompProg.uniforms.u_aspect, aspect);
            gl.uniform4f(this.maskCompProg.uniforms.u_p0, 0, 0, 0, 0);
            gl.uniform4f(this.maskCompProg.uniforms.u_p1, 0, 0, 0, 0);
            gl.uniform3f(this.maskCompProg.uniforms.u_anchorRgb, 0, 0, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            this.hasActiveMaskOverlayTex = true;
          }

          // 8b: Composite this mask's LocalAdjustments onto the image
          const adj = mask.adjustments;
          const localWb = whiteBalanceMultipliers(adj.temperature, adj.tint);

          gl.bindFramebuffer(gl.FRAMEBUFFER, writeTarget.fbo);
          gl.useProgram(this.localMaskApplyProg.program);
          this.bindTextureUnit(
            readImgTex,
            0,
            this.localMaskApplyProg.uniforms.u_inputTex
          );
          this.bindTextureUnit(
            maskRead.texture,
            1,
            this.localMaskApplyProg.uniforms.u_maskTex
          );
          gl.uniform2f(
            this.localMaskApplyProg.uniforms.u_texelSize,
            1 / baseW,
            1 / baseH
          );
          gl.uniform1i(
            this.localMaskApplyProg.uniforms.u_invertMask,
            mask.invert ? 1 : 0
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_maskAmount,
            getMaskAmount(mask)
          );
          gl.uniform3f(
            this.localMaskApplyProg.uniforms.u_wbMultipliers,
            localWb[0],
            localWb[1],
            localWb[2]
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_exposure,
            adj.exposure
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_contrast,
            adj.contrast / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_highlights,
            adj.highlights / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_shadows,
            adj.shadows / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_whites,
            adj.whites / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_blacks,
            adj.blacks / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_clarity,
            adj.clarity / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_saturation,
            adj.saturation / 100
          );
          gl.uniform1f(
            this.localMaskApplyProg.uniforms.u_sharpness,
            adj.sharpness / 100
          );
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          readImgTex = writeTarget.texture;
          writeTarget = writeTarget === localA ? localB : localA;
        }

        postLocalTex = readImgTex;
      }
    } else if (activeMasks.length > 0) {
      // Reuse the final ping-pong output from previous render
      postLocalTex =
        activeMasks.length % 2 === 1
          ? this.fboPool.get('localA').texture
          : this.fboPool.get('localB').texture;
    }

    // Stage 9: Detail (Sharpening + Bilateral Noise Reduction)
    const d = settings.detail;
    const hasDetail =
      d.sharpenAmount > 0.01 || d.noiseLuminance > 0.01 || d.noiseColor > 0.01;

    if (dirtyFromStage <= STAGE_DETAIL && hasDetail) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboPool.get('detail').fbo);
      gl.useProgram(this.detailProg.program);
      this.bindTextureUnit(
        postLocalTex,
        0,
        this.detailProg.uniforms.u_inputTex
      );
      gl.uniform2f(this.detailProg.uniforms.u_texelSize, 1 / baseW, 1 / baseH);
      gl.uniform1f(this.detailProg.uniforms.u_sharpenAmount, d.sharpenAmount / 100);
      gl.uniform1f(this.detailProg.uniforms.u_sharpenRadius, d.sharpenRadius);
      gl.uniform1f(this.detailProg.uniforms.u_sharpenDetail, d.sharpenDetail / 100);
      gl.uniform1f(this.detailProg.uniforms.u_sharpenMasking, d.sharpenMasking / 100);
      gl.uniform1f(this.detailProg.uniforms.u_noiseLuminance, d.noiseLuminance / 100);
      gl.uniform1f(this.detailProg.uniforms.u_noiseColor, d.noiseColor / 100);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const postDetailTex = hasDetail
      ? this.fboPool.get('detail').texture
      : postLocalTex;

    // Stage 10: Geometry (Crop, Rotate, Perspective Transform)
    const tr = settings.transform;
    const totalAngleDeg = crop.angle + tr.rotate;
    const hasGeometry =
      isCropped ||
      Math.abs(totalAngleDeg) > 0.01 ||
      Math.abs(tr.vertical) > 0.01 ||
      Math.abs(tr.horizontal) > 0.01 ||
      Math.abs(tr.aspect) > 0.01 ||
      Math.abs(tr.scale - 100) > 0.01;

    if (dirtyFromStage <= STAGE_GEOMETRY && hasGeometry) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboPool.get('geometry').fbo);
      gl.useProgram(this.geometryProg.program);
      this.bindTextureUnit(
        postDetailTex,
        0,
        this.geometryProg.uniforms.u_inputTex
      );
      gl.uniform4f(
        this.geometryProg.uniforms.u_cropRect,
        crop.x,
        crop.y,
        crop.width,
        crop.height
      );
      gl.uniform1f(
        this.geometryProg.uniforms.u_applyCrop,
        options.applyCrop ? 1.0 : 0.0
      );
      gl.uniform1f(this.geometryProg.uniforms.u_aspect, aspect);
      gl.uniform1f(
        this.geometryProg.uniforms.u_angleRad,
        (totalAngleDeg * Math.PI) / 180
      );
      gl.uniform1f(this.geometryProg.uniforms.u_vertical, tr.vertical / 100);
      gl.uniform1f(this.geometryProg.uniforms.u_horizontal, tr.horizontal / 100);
      gl.uniform1f(this.geometryProg.uniforms.u_aspectAdj, tr.aspect / 100);
      gl.uniform1f(this.geometryProg.uniforms.u_scale, tr.scale / 100);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const postGeometryTex = hasGeometry
      ? this.fboPool.get('geometry').texture
      : postDetailTex;

    // Stage 11: Effects (Post-Crop Vignette, Film Grain, Cinema Halation & Pro-Mist Bloom)
    const fx = settings.effects;
    const halation = fx.halationAmount ?? 0;
    const bloom = fx.bloomAmount ?? 0;
    const hasEffects =
      Math.abs(fx.vignetteAmount) > 0.01 ||
      fx.grainAmount > 0.01 ||
      halation > 0.01 ||
      bloom > 0.01;

    if (dirtyFromStage <= STAGE_EFFECTS && hasEffects) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboPool.get('effects').fbo);
      gl.useProgram(this.effectsProg.program);
      this.bindTextureUnit(
        postGeometryTex,
        0,
        this.effectsProg.uniforms.u_inputTex
      );
      gl.uniform2f(this.effectsProg.uniforms.u_resolution, outW, outH);
      gl.uniform1f(
        this.effectsProg.uniforms.u_vignetteAmount,
        fx.vignetteAmount / 100
      );
      gl.uniform1f(
        this.effectsProg.uniforms.u_vignetteMidpoint,
        fx.vignetteMidpoint / 100
      );
      gl.uniform1f(
        this.effectsProg.uniforms.u_vignetteRoundness,
        fx.vignetteRoundness / 100
      );
      gl.uniform1f(
        this.effectsProg.uniforms.u_vignetteFeather,
        fx.vignetteFeather / 100
      );
      gl.uniform1f(this.effectsProg.uniforms.u_grainAmount, fx.grainAmount / 100);
      gl.uniform1f(this.effectsProg.uniforms.u_grainSize, fx.grainSize / 100);
      gl.uniform1f(
        this.effectsProg.uniforms.u_grainRoughness,
        fx.grainRoughness / 100
      );
      gl.uniform1f(this.effectsProg.uniforms.u_halationAmount, halation / 100);
      gl.uniform1f(this.effectsProg.uniforms.u_bloomAmount, bloom / 100);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const finalAfterTex = hasEffects
      ? this.fboPool.get('effects').texture
      : postGeometryTex;
    this.finalPostEffectsTex = finalAfterTex;

    const overlayTex =
      this.fboPool.getIfAllocated('maskOverlay')?.texture ?? linearTarget.texture;

    // Stage 12: Output Colour Space, Mask Rubylith Overlay, Before/After & Clipping
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvasW, canvasH);
    gl.useProgram(this.outputProg.program);
    this.bindTextureUnit(finalAfterTex, 0, this.outputProg.uniforms.u_afterTex);
    this.bindTextureUnit(
      linearTarget.texture,
      1,
      this.outputProg.uniforms.u_beforeTex
    );
    this.bindTextureUnit(
      overlayTex,
      2,
      this.outputProg.uniforms.u_maskOverlayTex
    );
    gl.uniform1f(
      this.outputProg.uniforms.u_showClipping,
      options.showClipping ? 1.0 : 0.0
    );
    gl.uniform1f(
      this.outputProg.uniforms.u_showFalseColor,
      options.showFalseColor ? 1.0 : 0.0
    );
    const overlayColor = options.maskOverlayColor ?? [0.95, 0.18, 0.18];
    const overlayOpacity = options.maskOverlayOpacity ?? 0.48;
    const overlayModeInt = maskOverlayModeToInt(options.maskOverlayMode);

    gl.uniform1f(
      this.outputProg.uniforms.u_showMaskOverlay,
      showMaskOverlay && this.hasActiveMaskOverlayTex ? 1.0 : 0.0
    );
    gl.uniform3f(
      this.outputProg.uniforms.u_maskOverlayColor,
      overlayColor[0],
      overlayColor[1],
      overlayColor[2]
    );
    gl.uniform1f(
      this.outputProg.uniforms.u_maskOverlayOpacity,
      overlayOpacity
    );
    gl.uniform1i(
      this.outputProg.uniforms.u_maskOverlayMode,
      overlayModeInt
    );
    gl.uniform1i(
      this.outputProg.uniforms.u_compareMode,
      compareModeToInt(options.compareMode)
    );
    gl.uniform1f(this.outputProg.uniforms.u_splitX, options.splitX);
    gl.uniform1i(
      this.outputProg.uniforms.u_colorSpace,
      colorSpaceToInt(options.colorSpace)
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindVertexArray(null);

    this.lastSettings = settings;
    this.lastUsedProxy = actuallyProxy;
    this.lastApplyCrop = options.applyCrop;
    this.lastActiveMaskId = activeMaskId;
    this.lastShowMaskOverlay = showMaskOverlay;

    return {
      renderWidth: outW,
      renderHeight: outH,
      usedProxy: actuallyProxy,
      dirtyFromStage,
      floatPipeline: this.fboPool.isFloatPipeline,
    };
  }

  readHistogramPixels(): { rgba: Uint8Array; pixelCount: number } | null {
    if (this.disposed || !this.fullTexture || !this.finalPostEffectsTex) {
      return null;
    }

    const gl = this.gl;
    const linearTarget = this.fboPool.get('linear');
    const overlayTex =
      this.fboPool.getIfAllocated('maskOverlay')?.texture ?? linearTarget.texture;
    const histTarget = this.fboPool.getHistogramTarget();

    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, histTarget.fbo);
    gl.viewport(0, 0, HISTOGRAM_FBO_SIZE, HISTOGRAM_FBO_SIZE);

    gl.useProgram(this.outputProg.program);
    this.bindTextureUnit(
      this.finalPostEffectsTex,
      0,
      this.outputProg.uniforms.u_afterTex
    );
    this.bindTextureUnit(
      linearTarget.texture,
      1,
      this.outputProg.uniforms.u_beforeTex
    );
    this.bindTextureUnit(
      overlayTex,
      2,
      this.outputProg.uniforms.u_maskOverlayTex
    );
    gl.uniform1f(this.outputProg.uniforms.u_showClipping, 0.0);
    gl.uniform1f(this.outputProg.uniforms.u_showFalseColor, 0.0);
    gl.uniform1f(this.outputProg.uniforms.u_showMaskOverlay, 0.0);
    gl.uniform1i(this.outputProg.uniforms.u_compareMode, 0);
    gl.uniform1f(this.outputProg.uniforms.u_splitX, 0.5);
    gl.uniform1i(this.outputProg.uniforms.u_colorSpace, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const pixelCount = HISTOGRAM_FBO_SIZE * HISTOGRAM_FBO_SIZE;
    const rgba = new Uint8Array(pixelCount * 4);
    gl.readPixels(
      0,
      0,
      HISTOGRAM_FBO_SIZE,
      HISTOGRAM_FBO_SIZE,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgba
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);

    return { rgba, pixelCount };
  }

  /**
   * Renders the active image at full cropped native resolution in the chosen output
   * colour space and reads top-down pixels for our Export Web Worker.
   * When `highBitDepth` is true (16-bit TIFF), preserves full floating-point precision
   * via a temporary RGBA16F render target.
   */
  renderForExport(
    settings: EditSettings,
    colorSpace: ExportColorSpace,
    highBitDepth: boolean
  ): {
    width: number;
    height: number;
    rgba8?: Uint8Array;
    rgbaFloat?: Float32Array;
  } | null {
    const stats = this.render(settings, {
      useProxy: false,
      showClipping: false,
      applyCrop: true,
      compareMode: 'off',
      splitX: 0.5,
      activeMaskId: null,
      showMaskOverlay: false,
      colorSpace,
    });
    if (!stats || !this.finalPostEffectsTex) return null;

    const gl = this.gl;
    const width = stats.renderWidth;
    const height = stats.renderHeight;
    const linearTarget = this.fboPool.get('linear');
    const overlayTex =
      this.fboPool.getIfAllocated('maskOverlay')?.texture ?? linearTarget.texture;

    if (highBitDepth && this.fboPool.isFloatPipeline) {
      const fbo = gl.createFramebuffer();
      const tex = gl.createTexture();
      if (fbo && tex) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA16F,
          width,
          height,
          0,
          gl.RGBA,
          gl.HALF_FLOAT,
          null
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          tex,
          0
        );

        gl.bindVertexArray(this.vao);
        gl.viewport(0, 0, width, height);
        gl.useProgram(this.outputProg.program);
        this.bindTextureUnit(
          this.finalPostEffectsTex,
          0,
          this.outputProg.uniforms.u_afterTex
        );
        this.bindTextureUnit(
          linearTarget.texture,
          1,
          this.outputProg.uniforms.u_beforeTex
        );
        this.bindTextureUnit(
          overlayTex,
          2,
          this.outputProg.uniforms.u_maskOverlayTex
        );
        gl.uniform1f(this.outputProg.uniforms.u_showClipping, 0.0);
        gl.uniform1f(this.outputProg.uniforms.u_showFalseColor, 0.0);
        gl.uniform1f(this.outputProg.uniforms.u_showMaskOverlay, 0.0);
        gl.uniform1i(this.outputProg.uniforms.u_compareMode, 0);
        gl.uniform1f(this.outputProg.uniforms.u_splitX, 0.5);
        gl.uniform1i(
          this.outputProg.uniforms.u_colorSpace,
          colorSpaceToInt(colorSpace)
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        const bottomUp = new Float32Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, bottomUp);
        const err = gl.getError();

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindVertexArray(null);
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);

        if (err === gl.NO_ERROR) {
          // Flip bottom-up OpenGL rows into top-down image rows
          const topDown = new Float32Array(width * height * 4);
          const rowFloats = width * 4;
          for (let y = 0; y < height; y += 1) {
            const srcStart = (height - 1 - y) * rowFloats;
            topDown.set(
              bottomUp.subarray(srcStart, srcStart + rowFloats),
              y * rowFloats
            );
          }
          return { width, height, rgbaFloat: topDown };
        }
      }
    }

    // Dedicated offscreen RGBA8 FBO readback (avoids default canvas drawingBuffer clamping
    // and black-buffer issues on unattached canvases & Android WebViews!)
    const fbo8 = gl.createFramebuffer();
    const tex8 = gl.createTexture();
    const bottomUp = new Uint8Array(width * height * 4);

    if (fbo8 && tex8) {
      try {
        gl.bindTexture(gl.TEXTURE_2D, tex8);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA8,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo8);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          tex8,
          0
        );

        const fbStatus = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (fbStatus === gl.FRAMEBUFFER_COMPLETE) {
          gl.bindVertexArray(this.vao);
          gl.viewport(0, 0, width, height);
          gl.useProgram(this.outputProg.program);
          this.bindTextureUnit(
            this.finalPostEffectsTex,
            0,
            this.outputProg.uniforms.u_afterTex
          );
          this.bindTextureUnit(
            linearTarget.texture,
            1,
            this.outputProg.uniforms.u_beforeTex
          );
          this.bindTextureUnit(
            overlayTex,
            2,
            this.outputProg.uniforms.u_maskOverlayTex
          );
          gl.uniform1f(this.outputProg.uniforms.u_showClipping, 0.0);
          gl.uniform1f(this.outputProg.uniforms.u_showFalseColor, 0.0);
          gl.uniform1f(this.outputProg.uniforms.u_showMaskOverlay, 0.0);
          gl.uniform1i(this.outputProg.uniforms.u_compareMode, 0);
          gl.uniform1f(this.outputProg.uniforms.u_splitX, 0.5);
          gl.uniform1i(
            this.outputProg.uniforms.u_colorSpace,
            colorSpaceToInt(colorSpace)
          );
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bottomUp);
          gl.bindVertexArray(null);
        } else {
          // Last-resort fallback to default framebuffer
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bottomUp);
        }
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fbo8);
        gl.deleteTexture(tex8);
      }
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bottomUp);
    }

    const topDown = new Uint8Array(width * height * 4);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) {
      const srcStart = (height - 1 - y) * rowBytes;
      topDown.set(
        bottomUp.subarray(srcStart, srcStart + rowBytes),
        y * rowBytes
      );
    }

    if (highBitDepth) {
      // Fallback float promotion if GPU lacked float readPixels
      const promoted = new Float32Array(topDown.length);
      for (let i = 0; i < topDown.length; i += 1) {
        promoted[i] = topDown[i] / 255;
      }
      return { width, height, rgbaFloat: promoted };
    }

    return { width, height, rgba8: topDown };
  }

  sampleLinearPixel(
    u: number,
    v: number,
    stage: 'linear' | 'basicTone' | 'toneCurve' = 'linear'
  ): [number, number, number] | null {
    if (this.disposed || !this.fullTexture) return null;

    const gl = this.gl;
    const target = this.fboPool.get(stage);
    const w = target.width;
    const h = target.height;

    const cx = Math.max(1, Math.min(w - 2, Math.round(u * (w - 1))));
    const cy = Math.max(1, Math.min(h - 2, Math.round((1 - v) * (h - 1))));

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    const count = 9;

    if (this.fboPool.isFloatPipeline) {
      const pixels = new Float32Array(count * 4);
      gl.readPixels(cx - 1, cy - 1, 3, 3, gl.RGBA, gl.FLOAT, pixels);
      if (gl.getError() === gl.NO_ERROR) {
        for (let i = 0; i < count; i += 1) {
          rSum += pixels[i * 4];
          gSum += pixels[i * 4 + 1];
          bSum += pixels[i * 4 + 2];
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return [rSum / count, gSum / count, bSum / count];
      }
    }

    const pixels = new Uint8Array(count * 4);
    gl.readPixels(cx - 1, cy - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    for (let i = 0; i < count; i += 1) {
      rSum += pixels[i * 4] / 255;
      gSum += pixels[i * 4 + 1] / 255;
      bSum += pixels[i * 4 + 2] / 255;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [rSum / count, gSum / count, bSum / count];
  }

  private computeDirtyStage(
    next: EditSettings,
    useProxy: boolean,
    applyCrop: boolean,
    activeMaskId: string | null,
    showMaskOverlay: boolean,
    resized: boolean,
    lutUpdated: boolean
  ): number {
    const prev = this.lastSettings;
    if (
      !prev ||
      resized ||
      this.lastUsedProxy !== useProxy ||
      prev.calibration.profile !== next.calibration.profile
    ) {
      return STAGE_LINEARIZE;
    }

    if (prev.spots !== next.spots) {
      return STAGE_SPOTS;
    }

    if (
      prev.temperature !== next.temperature ||
      prev.tint !== next.tint ||
      prev.exposure !== next.exposure ||
      prev.contrast !== next.contrast ||
      prev.highlights !== next.highlights ||
      prev.shadows !== next.shadows ||
      prev.whites !== next.whites ||
      prev.blacks !== next.blacks
    ) {
      return STAGE_BASIC_TONE;
    }

    if (
      prev.texture !== next.texture ||
      prev.clarity !== next.clarity ||
      prev.dehaze !== next.dehaze
    ) {
      return STAGE_PRESENCE;
    }

    if (
      prev.vibrance !== next.vibrance ||
      prev.saturation !== next.saturation ||
      prev.hsl !== next.hsl ||
      prev.colorGrading !== next.colorGrading ||
      prev.lut !== next.lut ||
      prev.colorMatch !== next.colorMatch
    ) {
      return STAGE_COLOR;
    }

    if (lutUpdated) {
      return STAGE_TONE_CURVE;
    }

    if (
      prev.masks !== next.masks ||
      this.lastActiveMaskId !== activeMaskId ||
      this.lastShowMaskOverlay !== showMaskOverlay
    ) {
      return STAGE_LOCAL_MASKS;
    }

    if (prev.detail !== next.detail) {
      return STAGE_DETAIL;
    }

    if (
      prev.crop !== next.crop ||
      prev.transform !== next.transform ||
      this.lastApplyCrop !== applyCrop
    ) {
      return STAGE_GEOMETRY;
    }

    if (prev.effects !== next.effects) {
      return STAGE_EFFECTS;
    }

    return STAGE_OUTPUT;
  }

  private bindTextureUnit(
    texture: WebGLTexture,
    unit: number,
    uniformLoc: WebGLUniformLocation | null
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uniformLoc, unit);
  }

  private uploadTexture(source: ImageBitmap): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) {
      throw new Error('Failed to create WebGL2 source texture');
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      source
    );
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  private compileProgram(
    vsSource: string,
    fsSource: string,
    uniformNames: string[]
  ): CompiledProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSource);

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error('Failed to create WebGLProgram');
    }

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) || 'Unknown link error';
      gl.deleteProgram(program);
      throw new Error(`WebGL2 program link error: ${log}`);
    }

    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniformNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }

    return { program, uniforms };
  }

  private compileShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error('Failed to create WebGLShader');
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
      gl.deleteShader(shader);
      throw new Error(`GLSL compile error: ${log}`);
    }
    return shader;
  }

  private releaseSourceTextures(): void {
    const gl = this.gl;
    if (this.fullTexture) {
      gl.deleteTexture(this.fullTexture);
      this.fullTexture = null;
    }
    if (this.proxyTexture) {
      gl.deleteTexture(this.proxyTexture);
      this.proxyTexture = null;
    }
    this.fullWidth = 0;
    this.fullHeight = 0;
    this.proxyWidth = 0;
    this.proxyHeight = 0;
    this.finalPostEffectsTex = null;
    this.analysisImage = null;
    this.sourceLabStats = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const gl = this.gl;
    this.releaseSourceTextures();
    this.fboPool.dispose();
    this.curveLut.dispose();
    gl.deleteTexture(this.brushTexture);
    gl.deleteTexture(this.autoMaskTexture);
    gl.deleteTexture(this.lut3dTexture);
    gl.deleteProgram(this.linearizeProg.program);
    gl.deleteProgram(this.spotProg.program);
    gl.deleteProgram(this.basicToneProg.program);
    gl.deleteProgram(this.presenceBlurProg.program);
    gl.deleteProgram(this.presenceApplyProg.program);
    gl.deleteProgram(this.colorProg.program);
    gl.deleteProgram(this.toneCurveProg.program);
    gl.deleteProgram(this.maskCompProg.program);
    gl.deleteProgram(this.maskBlurProg.program);
    gl.deleteProgram(this.localMaskApplyProg.program);
    gl.deleteProgram(this.detailProg.program);
    gl.deleteProgram(this.geometryProg.program);
    gl.deleteProgram(this.effectsProg.program);
    gl.deleteProgram(this.outputProg.program);
    gl.deleteVertexArray(this.vao);
  }
}
