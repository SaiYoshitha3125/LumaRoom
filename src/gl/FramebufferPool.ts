// ============================================================================
// Lazy-Allocated Intermediate Framebuffer Pool for Multi-Pass WebGL2 Pipeline
// ============================================================================
// Allocates each FBO only when its stage actually runs (saving 60–80% VRAM on
// high-resolution 12–24MP photos and full-res exports) and gracefully falls
// back from RGBA16F to RGBA8 if GPU memory is constrained.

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

const MASK_ONLY_TARGETS = new Set<StageTargetName>([
  'maskAccumA',
  'maskAccumB',
  'maskOverlay',
]);

export class FramebufferPool {
  private readonly gl: WebGL2RenderingContext;
  private supportsHalfFloatFbo: boolean;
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
    if (width === this.currentWidth && height === this.currentHeight) {
      return false;
    }

    this.disposeStageTargets();
    this.currentWidth = width;
    this.currentHeight = height;
    return true;
  }

  getIfAllocated(name: StageTargetName): RenderTarget | undefined {
    return this.targets.get(name);
  }

  get(name: StageTargetName): RenderTarget {
    const existing = this.targets.get(name);
    if (existing) return existing;

    if (this.currentWidth <= 0 || this.currentHeight <= 0) {
      throw new Error(
        `RenderTarget "${name}" requested before ensureSize() was called.`
      );
    }

    const needsFloat = !MASK_ONLY_TARGETS.has(name);
    const created = this.createTarget(
      this.currentWidth,
      this.currentHeight,
      needsFloat
    );
    this.targets.set(name, created);
    return created;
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

    const tryAllocate = (useFloat: boolean): RenderTarget | null => {
      const texture = gl.createTexture();
      const fbo = gl.createFramebuffer();
      if (!texture || !fbo) {
        if (texture) gl.deleteTexture(texture);
        if (fbo) gl.deleteFramebuffer(fbo);
        return null;
      }

      // Clear any stale GL error before allocation check
      while (gl.getError() !== gl.NO_ERROR) {
        // drain
      }

      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      if (useFloat) {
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

      const allocErr = gl.getError();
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

      if (allocErr !== gl.NO_ERROR || status !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(texture);
        return null;
      }

      return { fbo, texture, width, height };
    };

    if (allowHalfFloat && this.supportsHalfFloatFbo) {
      const floatTarget = tryAllocate(true);
      if (floatTarget) return floatTarget;
      // Gracefully drop to RGBA8 under VRAM pressure instead of failing export
      this.supportsHalfFloatFbo = false;
    }

    const byteTarget = tryAllocate(false);
    if (byteTarget) return byteTarget;

    throw new Error(
      `WebGL2 framebuffer allocation failed for ${width}×${height}`
    );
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
