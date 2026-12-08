import { buildCurveLutData, LUT_SIZE } from '@/lib/curveSpline';
import type { EditSettings } from '@/types/models';

/**
 * Manages a 256×1 1D Tone Curve LUT texture on the GPU.
 * Stores 4 independent curves in one texture fetch:
 *   R = Red channel curve
 *   G = Green channel curve
 *   B = Blue channel curve
 *   A = Master RGB curve (Parametric or RGB Point curve)
 */
export class CurveLutTexture {
  private readonly gl: WebGL2RenderingContext;
  private readonly texture: WebGLTexture;
  private readonly useFloatTex: boolean;
  private lastSignature = '';

  constructor(gl: WebGL2RenderingContext, useFloatTex: boolean) {
    this.gl = gl;
    this.useFloatTex = useFloatTex;

    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Failed to create Tone Curve LUT WebGLTexture');
    }
    this.texture = tex;

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  get handle(): WebGLTexture {
    return this.texture;
  }

  /**
   * Re-bakes and uploads the 256×1 LUT only when tone curve parameters actually changed.
   * Returns true if the GPU texture was updated.
   */
  sync(settings: EditSettings): boolean {
    const signature = JSON.stringify({
      mode: settings.toneCurveMode,
      parametric: settings.parametricCurve,
      point: settings.pointCurves,
    });

    if (signature === this.lastSignature) {
      return false;
    }

    this.lastSignature = signature;
    const floatData = buildCurveLutData(settings);
    const gl = this.gl;

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    if (this.useFloatTex) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA16F,
        LUT_SIZE,
        1,
        0,
        gl.RGBA,
        gl.FLOAT,
        floatData
      );
    } else {
      const byteData = new Uint8Array(LUT_SIZE * 4);
      for (let i = 0; i < byteData.length; i += 1) {
        byteData[i] = Math.round(Math.max(0, Math.min(1, floatData[i])) * 255);
      }
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        LUT_SIZE,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        byteData
      );
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return true;
  }

  dispose(): void {
    this.gl.deleteTexture(this.texture);
  }
}
