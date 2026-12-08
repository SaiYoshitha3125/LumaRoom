// ============================================================================
// Intermediate Framebuffer Pool for Multi-Pass Linear-Light WebGL2 Pipeline
// ============================================================================

export type StageTargetName =
  | 'linear'
  | 'spots'
  | 'basicTone'
  | 'blurTemp'
  | 'blurFinal'
  | 'presence'
  | 'color'
  | 'toneCurve'
  | 'localA'
  | 'localB'
  | 'maskAccumA'
  | 'maskAccumB'
  | 'maskOverlay'
  | 'detail'
  | 'geometry'
  | 'effects';

export interface RenderTarget {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

export const HISTOGRAM_FBO_SIZE = 256;

export class FramebufferPool {
  private readonly gl: WebGL2RenderingContext;
  private readonly supportsHalfFloatFbo: boolean;
  private targets = new Map<StageTargetName, RenderTarget>();
  private histogramTarget: RenderTarget | null = null;
  private currentWidth = 0;
  private currentHeight = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
    this.supportsHalfFloatFbo = Boolean(extFloat || extHalfFloat);
  }

  get isFloatPipeline(): boolean {
    return this.supportsHalfFloatFbo;
  }

  ensureSize(width: number, height: number): boolean {
    if (
      width === this.currentWidth &&
      height === this.currentHeight &&
      this.targets.size > 0
    ) {
      return false;
    }

    this.disposeStageTargets();
    this.currentWidth = width;
    this.currentHeight = height;

    const names: StageTargetName[] = [
      'linear',
      'spots',
      'basicTone',
      'blurTemp',
      'blurFinal',
      'presence',
      'color',
      'toneCurve',
      'localA',
      'localB',
      'maskAccumA',
      'maskAccumB',
      'maskOverlay',
      'detail',
      'geometry',
      'effects',
    ];
    for (const name of names) {
      const needsFloat =
        name !== 'maskAccumA' &&
        name !== 'maskAccumB' &&
        name !== 'maskOverlay';
      this.targets.set(name, this.createTarget(width, height, needsFloat));
    }
    return true;
  }

  get(name: StageTargetName): RenderTarget {
    const target = this.targets.get(name);
    if (!target) {
      throw new Error(
        `RenderTarget "${name}" not allocated. Call ensureSize() first.`
      );
    }
    return target;
  }

  getHistogramTarget(): RenderTarget {
    if (!this.histogramTarget) {
      this.histogramTarget = this.createTarget(
        HISTOGRAM_FBO_SIZE,
        HISTOGRAM_FBO_SIZE,
        false
      );
    }
    return this.histogramTarget;
  }

  private createTarget(
    width: number,
    height: number,
    allowHalfFloat: boolean
  ): RenderTarget {
    const gl = this.gl;

    const texture = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!texture || !fbo) {
      throw new Error('Failed to allocate WebGL2 framebuffer or texture');
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    if (allowHalfFloat && this.supportsHalfFloatFbo) {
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
    } else {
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
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0
    );

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(texture);
      throw new Error(
        `WebGL2 framebuffer incomplete (status 0x${status.toString(16)})`
      );
    }

    return { fbo, texture, width, height };
  }

  private disposeStageTargets(): void {
    const gl = this.gl;
    for (const target of this.targets.values()) {
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.texture);
    }
    this.targets.clear();
    this.currentWidth = 0;
    this.currentHeight = 0;
  }

  dispose(): void {
    this.disposeStageTargets();
    if (this.histogramTarget) {
      this.gl.deleteFramebuffer(this.histogramTarget.fbo);
      this.gl.deleteTexture(this.histogramTarget.texture);
      this.histogramTarget = null;
    }
  }
}
