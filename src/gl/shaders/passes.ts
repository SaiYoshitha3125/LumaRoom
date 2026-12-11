import { GLSL_COLOR_HELPERS } from './common';

// ============================================================================
// PASS 1 (Pipeline Stage 1): Linearize sRGB + Camera Calibration Profile
// ============================================================================
export const LINEARIZE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_sourceTex;
uniform mat3 u_profileMatrix;
uniform float u_profileContrast;

${GLSL_COLOR_HELPERS}

void main() {
  vec2 flippedUv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec4 texel = texture(u_sourceTex, flippedUv);
  vec3 lin = srgbToLinear(texel.rgb);

  // Camera Profile calibration in linear light
  lin = max(u_profileMatrix * lin, vec3(0.0));
  if (abs(u_profileContrast) > 0.0001) {
    const float MID_GREY = 0.18;
    float expVal = 1.0 + u_profileContrast;
    lin = MID_GREY * pow(max(lin / MID_GREY, vec3(1e-6)), vec3(expVal));
  }

  fragColor = vec4(max(lin, vec3(0.0)), texel.a);
}
`;

// ============================================================================
// PASS 1b: Spot Removal (Heal & Clone Patch-Based Inpainting in Linear Light)
// ============================================================================
// - Clone (mode=0): directly blends feathered pixels from source patch onto target.
// - Heal  (mode=1): computes perimeter ring luminance/colour ratio between target
//   and source (`dstRingAvg / srcRingAvg`) so source texture transfers seamlessly
//   onto target ambient lighting & skin tone (fast GPU Poisson-style blending!).
export const SPOT_REMOVAL_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform float u_aspect;
uniform int u_spotCount;
// u_spotTarget[i] = vec4(targetX, targetY, radius, feather) in top-down UV
uniform vec4 u_spotTarget[32];
// u_spotSource[i] = vec4(sourceX, sourceY, mode(0=clone,1=heal), opacity)
uniform vec4 u_spotSource[32];

vec3 sampleRingAvg(vec2 centerGl, float rX, float rY) {
  vec3 c0 = texture(u_inputTex, clamp(centerGl + vec2( rX, 0.0), 0.0, 1.0)).rgb;
  vec3 c1 = texture(u_inputTex, clamp(centerGl + vec2(-rX, 0.0), 0.0, 1.0)).rgb;
  vec3 c2 = texture(u_inputTex, clamp(centerGl + vec2(0.0,  rY), 0.0, 1.0)).rgb;
  vec3 c3 = texture(u_inputTex, clamp(centerGl + vec2(0.0, -rY), 0.0, 1.0)).rgb;
  return (c0 + c1 + c2 + c3) * 0.25;
}

void main() {
  vec4 baseTexel = texture(u_inputTex, v_uv);
  vec3 rgb = max(baseTexel.rgb, vec3(0.0));

  for (int i = 0; i < 32; i++) {
    if (i >= u_spotCount) break;

    vec4 tgt = u_spotTarget[i];
    vec4 src = u_spotSource[i];

    // Convert top-down coordinates to bottom-up OpenGL UV
    vec2 dstCenter = vec2(tgt.x, 1.0 - tgt.y);
    vec2 srcCenter = vec2(src.x, 1.0 - src.y);
    float radius = max(0.002, tgt.z);
    float feather = clamp(tgt.w, 0.02, 0.98);

    vec2 delta = v_uv - dstCenter;
    // Aspect-corrected distance so spots are true circles on rectangular photos
    float dist = length(vec2(delta.x, delta.y / max(u_aspect, 0.01)));

    if (dist < radius) {
      float innerR = radius * (1.0 - feather);
      float alpha = (1.0 - smoothstep(innerR, radius, dist)) * clamp(src.w, 0.0, 1.0);

      vec2 sampleUv = clamp(srcCenter + delta, 0.0, 1.0);
      vec3 srcCol = max(texture(u_inputTex, sampleUv).rgb, vec3(0.0));

      vec3 patchCol = srcCol;
      if (src.z > 0.5) {
        // Heal mode: match source texture to target ambient colour/luminance
        float rX = radius * 1.15;
        float rY = radius * 1.15 * u_aspect;
        vec3 dstAvg = max(sampleRingAvg(dstCenter, rX, rY), vec3(0.004));
        vec3 srcAvg = max(sampleRingAvg(srcCenter, rX, rY), vec3(0.004));
        vec3 gain = clamp(dstAvg / srcAvg, vec3(0.25), vec3(4.0));
        patchCol = srcCol * gain;
      }

      rgb = mix(rgb, patchCol, alpha);
    }
  }

  fragColor = vec4(max(rgb, vec3(0.0)), baseTexel.a);
}
`;

// ============================================================================
// PASS 2 (Pipeline Stages 2–4): White Balance, Exposure & Full Tone Mapping
// ============================================================================
export const BASIC_TONE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec3 u_wbMultipliers;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;

${GLSL_COLOR_HELPERS}

void main() {
  vec4 texel = texture(u_inputTex, v_uv);
  vec3 rgb = texel.rgb;

  rgb *= u_wbMultipliers;
  rgb *= exp2(u_exposure);
  rgb = max(rgb, vec3(0.0));

  if (abs(u_contrast) > 0.0001) {
    float exponent = (u_contrast >= 0.0)
      ? (1.0 + u_contrast * 0.75)
      : (1.0 / (1.0 - u_contrast * 0.8));
    const float MID_GREY = 0.18;
    rgb = MID_GREY * pow(max(rgb / MID_GREY, vec3(1e-6)), vec3(exponent));
  }

  if (
    abs(u_highlights) > 0.0001 ||
    abs(u_shadows) > 0.0001 ||
    abs(u_whites) > 0.0001 ||
    abs(u_blacks) > 0.0001
  ) {
    float luma = max(linearLuminance(rgb), 1e-6);
    float perc = linearChannelToSrgb(min(luma, 1.0));

    float shadowMask = 1.0 - smoothstep(0.05, 0.55, perc);
    float highlightMask = smoothstep(0.45, 0.95, perc);
    float blackMask = 1.0 - smoothstep(0.0, 0.28, perc);
    float whiteMask = smoothstep(0.70, 1.0, perc);

    float evShift =
      u_shadows * 1.15 * shadowMask +
      u_highlights * 1.15 * highlightMask +
      u_whites * 0.65 * whiteMask;

    rgb *= exp2(evShift);

    if (abs(u_blacks) > 0.0001) {
      float blackDelta = u_blacks * 0.045 * blackMask;
      rgb = max(rgb + vec3(blackDelta), vec3(0.0));
    }
  }

  fragColor = vec4(max(rgb, vec3(0.0)), texel.a);
}
`;

// ============================================================================
// PASS 3a (Pipeline Stage 5 — Separable Dual-Scale Luminance Blur)
// ============================================================================
export const PRESENCE_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec2 u_direction;
uniform int u_isFirstPass;

${GLSL_COLOR_HELPERS}

vec3 extractStats(vec2 uv) {
  vec3 c = max(texture(u_inputTex, uv).rgb, vec3(0.0));
  float luma = log2(1.0 + linearLuminance(c) * 4.0);
  float darkCh = min(c.r, min(c.g, c.b));
  return vec3(luma, luma, darkCh);
}

void main() {
  const float w0 = 0.2270270270;
  const float w1 = 0.1945945946;
  const float w2 = 0.1216216216;
  const float w3 = 0.0540540541;
  const float w4 = 0.0162162162;

  vec3 center = (u_isFirstPass == 1)
    ? extractStats(v_uv)
    : texture(u_inputTex, v_uv).rgb;

  vec2 stepFine = u_direction * 1.25;
  vec2 stepMid  = u_direction * 4.0;

  float fine = center.r * w0;
  float mid  = center.g * w0;
  float dark = center.b * w0;

  float offsets[4] = float[4](1.0, 2.0, 3.0, 4.0);
  float weights[4] = float[4](w1, w2, w3, w4);

  for (int i = 0; i < 4; i++) {
    vec3 fPos = (u_isFirstPass == 1)
      ? extractStats(v_uv + stepFine * offsets[i])
      : texture(u_inputTex, v_uv + stepFine * offsets[i]).rgb;
    vec3 fNeg = (u_isFirstPass == 1)
      ? extractStats(v_uv - stepFine * offsets[i])
      : texture(u_inputTex, v_uv - stepFine * offsets[i]).rgb;
    fine += (fPos.r + fNeg.r) * weights[i];

    vec3 mPos = (u_isFirstPass == 1)
      ? extractStats(v_uv + stepMid * offsets[i])
      : texture(u_inputTex, v_uv + stepMid * offsets[i]).rgb;
    vec3 mNeg = (u_isFirstPass == 1)
      ? extractStats(v_uv - stepMid * offsets[i])
      : texture(u_inputTex, v_uv - stepMid * offsets[i]).rgb;
    mid += (mPos.g + mNeg.g) * weights[i];
    dark += (mPos.b + mNeg.b) * weights[i];
  }

  fragColor = vec4(fine, mid, dark, 1.0);
}
`;

// ============================================================================
// PASS 3b (Pipeline Stage 5 — Apply Texture, Clarity & Dehaze)
// ============================================================================
export const PRESENCE_APPLY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform sampler2D u_blurTex;
uniform float u_texture;
uniform float u_clarity;
uniform float u_dehaze;

${GLSL_COLOR_HELPERS}

void main() {
  vec4 texel = texture(u_inputTex, v_uv);
  vec3 rgb = max(texel.rgb, vec3(0.0));
  vec3 blurStats = texture(u_blurTex, v_uv).rgb;

  if (abs(u_dehaze) > 0.0001) {
    float darkBlurred = clamp(blurStats.b, 0.0, 0.95);
    if (u_dehaze > 0.0) {
      float strength = u_dehaze * 0.72;
      float transmission = max(1.0 - strength * darkBlurred, 0.25);
      const vec3 airlight = vec3(0.85);
      rgb = max((rgb - airlight * (1.0 - transmission)) / transmission, vec3(0.0));
      float l = linearLuminance(rgb);
      rgb = max(mix(vec3(l), rgb, 1.0 + u_dehaze * 0.22), vec3(0.0));
    } else {
      float veil = -u_dehaze * 0.35;
      rgb = mix(rgb, vec3(0.72), veil);
    }
  }

  if (abs(u_texture) > 0.0001 || abs(u_clarity) > 0.0001) {
    float luma = linearLuminance(rgb);
    float logLuma = log2(1.0 + luma * 4.0);
    float perc = linearChannelToSrgb(min(luma, 1.0));
    float midWeight = clamp(4.0 * perc * (1.0 - perc), 0.15, 1.0);

    float fineDiff = logLuma - blurStats.r;
    float midDiff  = logLuma - blurStats.g;

    float localBoost =
      (u_texture * 0.55 * fineDiff + u_clarity * 0.75 * midDiff) * midWeight;

    rgb *= exp2(clamp(localBoost, -1.5, 1.5));
  }

  fragColor = vec4(max(rgb, vec3(0.0)), texel.a);
}
`;

// ============================================================================
// PASS 4 (Pipeline Stage 6): 8-Band HSL, Vibrance, Saturation & Color Grading
// ============================================================================
export const COLOR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;

uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];
uniform int u_hasHsl;

uniform float u_vibrance;
uniform float u_saturation;

uniform vec3 u_cgShadows;
uniform vec3 u_cgMidtones;
uniform vec3 u_cgHighlights;
uniform vec3 u_cgGlobal;
uniform float u_cgBlending;
uniform float u_cgBalance;
uniform int u_hasGrading;

// Reference Color Match ("Steal the Look") via Reinhard CIE L*a*b* transfer
uniform int u_hasColorMatch;
uniform vec3 u_cmSrcMean;
uniform vec3 u_cmSrcStd;
uniform vec3 u_cmTgtMean;
uniform vec3 u_cmTgtStd;
uniform float u_cmIntensity;

// Cinema 3D .cube LUT (packed as (N*N) x N 2D horizontal slice strip)
uniform sampler2D u_lutTex;
uniform float u_lutSize;
uniform float u_lutIntensity;

${GLSL_COLOR_HELPERS}

float labF(float t) {
  return (t > 0.008856) ? pow(t, 1.0 / 3.0) : (7.787 * t + 16.0 / 116.0);
}

float labInvF(float t) {
  float t3 = t * t * t;
  return (t3 > 0.008856) ? t3 : ((t - 16.0 / 116.0) / 7.787);
}

vec3 linearToLab(vec3 rgb) {
  vec3 c = max(rgb, vec3(0.0));
  float x = (0.4124564 * c.r + 0.3575761 * c.g + 0.1804375 * c.b) / 0.95047;
  float y =  0.2126729 * c.r + 0.7151522 * c.g + 0.0721750 * c.b;
  float z = (0.0193339 * c.r + 0.1191920 * c.g + 0.9503041 * c.b) / 1.08883;
  float fx = labF(x);
  float fy = labF(y);
  float fz = labF(z);
  return vec3(116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz));
}

vec3 labToLinear(vec3 lab) {
  float fy = (lab.x + 16.0) / 116.0;
  float fx = lab.y / 500.0 + fy;
  float fz = fy - lab.z / 200.0;
  float x = labInvF(fx) * 0.95047;
  float y = labInvF(fy);
  float z = labInvF(fz) * 1.08883;
  vec3 rgb = vec3(
     3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
     0.0556434 * x - 0.2040259 * y + 1.0572252 * z
  );
  return max(rgb, vec3(0.0));
}

vec3 sample3dLut(vec3 srgb, float n) {
  vec3 c = clamp(srgb, 0.0, 1.0);
  float maxIdx = n - 1.0;
  float bCoord = c.b * maxIdx;
  float b0 = floor(bCoord);
  float b1 = min(b0 + 1.0, maxIdx);
  float bFrac = bCoord - b0;

  float u0 = (b0 * n + c.r * maxIdx + 0.5) / (n * n);
  float u1 = (b1 * n + c.r * maxIdx + 0.5) / (n * n);
  float v = (c.g * maxIdx + 0.5) / n;

  vec3 s0 = texture(u_lutTex, vec2(u0, v)).rgb;
  vec3 s1 = texture(u_lutTex, vec2(u1, v)).rgb;
  return mix(s0, s1, bFrac);
}

vec3 rgbToHsv(vec3 c) {
  float maxC = max(c.r, max(c.g, c.b));
  float minC = min(c.r, min(c.g, c.b));
  float delta = maxC - minC;

  float h = 0.0;
  if (delta > 1e-6) {
    if (maxC == c.r) {
      h = mod((c.g - c.b) / delta, 6.0);
    } else if (maxC == c.g) {
      h = (c.b - c.r) / delta + 2.0;
    } else {
      h = (c.r - c.g) / delta + 4.0;
    }
    h *= 60.0;
    if (h < 0.0) h += 360.0;
  }
  float s = (maxC > 1e-6) ? (delta / maxC) : 0.0;
  return vec3(h, s, maxC);
}

vec3 hsvToRgb(vec3 hsv) {
  float h = mod(hsv.x, 360.0);
  if (h < 0.0) h += 360.0;
  float s = clamp(hsv.y, 0.0, 1.0);
  float v = max(hsv.z, 0.0);

  float c = v * s;
  float x = c * (1.0 - abs(mod(h / 60.0, 2.0) - 1.0));
  float m = v - c;

  vec3 rgb;
  if (h < 60.0) rgb = vec3(c, x, 0.0);
  else if (h < 120.0) rgb = vec3(x, c, 0.0);
  else if (h < 180.0) rgb = vec3(0.0, c, x);
  else if (h < 240.0) rgb = vec3(0.0, x, c);
  else if (h < 300.0) rgb = vec3(x, 0.0, c);
  else rgb = vec3(c, 0.0, x);

  return rgb + vec3(m);
}

vec3 wheelTint(float hueDeg, float sat) {
  if (sat <= 0.0001) return vec3(0.0);
  vec3 pure = hsvToRgb(vec3(hueDeg, 1.0, 1.0));
  float l = linearLuminance(pure);
  return (pure - vec3(l)) * sat;
}

void main() {
  vec4 texel = texture(u_inputTex, v_uv);
  vec3 rgb = max(texel.rgb, vec3(0.0));

  if (u_hasHsl == 1) {
    vec3 hsv = rgbToHsv(rgb);
    float hue = hsv.x;
    float sat = hsv.y;

    const float centers[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 220.0, 275.0, 320.0);

    float dHue = 0.0;
    float dSat = 0.0;
    float dLum = 0.0;

    for (int i = 0; i < 8; i++) {
      float c0 = centers[i];
      float c1 = (i == 7) ? 360.0 : centers[i + 1];
      if (hue >= c0 && hue <= c1) {
        float t = (hue - c0) / max(c1 - c0, 1e-4);
        int nextIdx = (i + 1) % 8;
        dHue = mix(u_hslHue[i], u_hslHue[nextIdx], t);
        dSat = mix(u_hslSat[i], u_hslSat[nextIdx], t);
        dLum = mix(u_hslLum[i], u_hslLum[nextIdx], t);
        break;
      }
    }

    float chromaMask = smoothstep(0.02, 0.14, sat);

    hsv.x = mod(hsv.x + dHue * 30.0 * chromaMask + 360.0, 360.0);
    hsv.y = clamp(hsv.y * (1.0 + dSat * chromaMask), 0.0, 1.0);
    rgb = hsvToRgb(hsv);

    if (abs(dLum) > 0.0001) {
      rgb *= exp2(dLum * 0.85 * chromaMask);
    }
  }

  float luma = linearLuminance(rgb);
  if (abs(u_vibrance) > 0.0001) {
    float maxC = max(rgb.r, max(rgb.g, rgb.b));
    float minC = min(rgb.r, min(rgb.g, rgb.b));
    float sat = (maxC > 1e-5) ? ((maxC - minC) / maxC) : 0.0;

    float skinRG = smoothstep(0.0, 0.15, (rgb.r - rgb.g) / max(maxC, 1e-4));
    float skinGB = smoothstep(0.0, 0.15, (rgb.g - rgb.b) / max(maxC, 1e-4));
    float skinMask = skinRG * skinGB;

    float protection = (u_vibrance > 0.0)
      ? (1.0 - sat * 0.85) * (1.0 - skinMask * 0.65)
      : 1.0;

    float vibGain = 1.0 + u_vibrance * protection;
    rgb = max(mix(vec3(luma), rgb, vibGain), vec3(0.0));
  }

  if (abs(u_saturation) > 0.0001) {
    float lumaPost = linearLuminance(rgb);
    rgb = max(mix(vec3(lumaPost), rgb, 1.0 + u_saturation), vec3(0.0));
  }

  if (u_hasGrading == 1) {
    float lumaG = linearLuminance(rgb);
    float perc = linearChannelToSrgb(min(lumaG, 1.0));

    float pivot = clamp(0.5 + u_cgBalance * 0.25, 0.15, 0.85);
    float width = 0.12 + u_cgBlending * 0.45;

    float wShadows = 1.0 - smoothstep(max(0.0, pivot - width), min(1.0, pivot + width * 0.35), perc);
    float wHighlights = smoothstep(max(0.0, pivot - width * 0.35), min(1.0, pivot + width), perc);
    float wMidtones = clamp(1.0 - wShadows - wHighlights, 0.0, 1.0);

    vec3 tintS = wheelTint(u_cgShadows.x, u_cgShadows.y);
    vec3 tintM = wheelTint(u_cgMidtones.x, u_cgMidtones.y);
    vec3 tintH = wheelTint(u_cgHighlights.x, u_cgHighlights.y);
    vec3 tintG = wheelTint(u_cgGlobal.x, u_cgGlobal.y);

    vec3 tintShift =
      tintS * wShadows * (0.04 + lumaG * 0.55) +
      tintM * wMidtones * (lumaG * 0.65) +
      tintH * wHighlights * (lumaG * 0.65) +
      tintG * (0.02 + lumaG * 0.55);

    float lumShift =
      u_cgShadows.z * 0.55 * wShadows +
      u_cgMidtones.z * 0.55 * wMidtones +
      u_cgHighlights.z * 0.55 * wHighlights +
      u_cgGlobal.z * 0.55;

    rgb = max((rgb + tintShift) * exp2(lumShift), vec3(0.0));
  }

  // Reference Color Match (Reinhard Lab transfer)
  if (u_hasColorMatch == 1 && u_cmIntensity > 0.001) {
    vec3 lab = linearToLab(rgb);
    vec3 scale = clamp(u_cmTgtStd / max(u_cmSrcStd, vec3(1.5)), vec3(0.35), vec3(2.2));
    vec3 matchedLab = (lab - u_cmSrcMean) * scale + u_cmTgtMean;
    matchedLab.x = clamp(matchedLab.x, 0.0, 100.0);
    vec3 matchedRgb = labToLinear(matchedLab);
    rgb = mix(rgb, matchedRgb, clamp(u_cmIntensity, 0.0, 1.0));
  }

  // Cinema 3D .cube LUT (trilinear lookup in sRGB space, blended back in linear light)
  if (u_lutSize > 1.5 && u_lutIntensity > 0.001) {
    vec3 srgbIn = linearToSrgb(max(rgb, vec3(0.0)));
    vec3 lutSrgb = sample3dLut(srgbIn, u_lutSize);
    vec3 lutLin = srgbToLinear(lutSrgb);
    rgb = mix(rgb, lutLin, clamp(u_lutIntensity, 0.0, 1.0));
  }

  fragColor = vec4(max(rgb, vec3(0.0)), texel.a);
}
`;

// ============================================================================
// PASS 5 (Pipeline Stage 7): Tone Curve via 1D Monotone Cubic Spline GPU LUT
// ============================================================================
export const TONE_CURVE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform sampler2D u_curveLut;

${GLSL_COLOR_HELPERS}

void main() {
  vec4 texel = texture(u_inputTex, v_uv);
  vec3 lin = max(texel.rgb, vec3(0.0));

  vec3 baseLin = min(lin, vec3(1.0));
  vec3 hdrExcess = max(lin - vec3(1.0), vec3(0.0));

  vec3 srgb = linearToSrgb(baseLin);

  const float scale = 255.0 / 256.0;
  const float bias = 0.5 / 256.0;

  float mR = texture(u_curveLut, vec2(srgb.r * scale + bias, 0.5)).a;
  float mG = texture(u_curveLut, vec2(srgb.g * scale + bias, 0.5)).a;
  float mB = texture(u_curveLut, vec2(srgb.b * scale + bias, 0.5)).a;

  float oR = texture(u_curveLut, vec2(mR * scale + bias, 0.5)).r;
  float oG = texture(u_curveLut, vec2(mG * scale + bias, 0.5)).g;
  float oB = texture(u_curveLut, vec2(mB * scale + bias, 0.5)).b;

  vec3 outLin = srgbToLinear(vec3(oR, oG, oB)) + hdrExcess;
  fragColor = vec4(max(outLin, vec3(0.0)), texel.a);
}
`;

// ============================================================================
// PASS 5b (Pipeline Stage 8a): Mask Component Evaluator & Boolean Combiner
// ============================================================================
// Evaluates one MaskComponent (Brush, Linear Gradient, Radial Gradient,
// Luminance Range, or Color Range) and combines it with u_accumTex via:
//   u_op: 0 = add, 1 = subtract, 2 = intersect
export const MASK_COMPONENT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_accumTex;
uniform sampler2D u_imageTex;  // Linear RGB image for Auto-Mask, Lum Range, Color Range
uniform sampler2D u_brushTex;  // 512x512 R8 rasterized brush texture

uniform int u_compType;        // 0=brush, 1=linear, 2=radial, 3=lumRange, 4=colorRange, 5=autoMask
uniform int u_op;              // 0=add, 1=subtract, 2=intersect
uniform int u_invertComp;
uniform int u_isFirst;         // 1 = treat prior accum as 0.0
uniform float u_aspect;

// Shared geometry / range parameter slots
uniform vec4 u_p0; // linear:(x1,y1,x2,y2), radial:(cx,cy,rx,ry), lum:(min,max,smooth,0), color:(r,g,b,tol), auto:(stepX,stepY,rangeSigma,0)
uniform vec4 u_p1; // radial:(feather,0,0,0), brush:(autoMask,tol,0,0), color:(smooth,0,0,0)
uniform vec3 u_anchorRgb; // brush auto-mask anchor colour

${GLSL_COLOR_HELPERS}

void main() {
  float accum = (u_isFirst == 1) ? 0.0 : texture(u_accumTex, v_uv).r;
  vec2 topDown = vec2(v_uv.x, 1.0 - v_uv.y);
  float val = 0.0;

  if (u_compType == 0) {
    // Brush mask (with optional Auto-Mask edge detection)
    val = texture(u_brushTex, v_uv).r;
    if (u_p1.x > 0.5 && val > 0.001) {
      vec3 px = linearToSrgb(max(texture(u_imageTex, v_uv).rgb, vec3(0.0)));
      vec3 anchor = linearToSrgb(max(u_anchorRgb, vec3(0.0)));
      float d = length(px - anchor);
      float tol = max(0.04, u_p1.y);
      float edgeKeep = 1.0 - smoothstep(tol * 0.5, tol * 1.6, d);
      val *= edgeKeep;
    }
  } else if (u_compType == 1) {
    // Linear Gradient from (x1, y1) [full=1] to (x2, y2) [zero=0]
    vec2 a = vec2(u_p0.x * u_aspect, u_p0.y);
    vec2 b = vec2(u_p0.z * u_aspect, u_p0.w);
    vec2 p = vec2(topDown.x * u_aspect, topDown.y);
    vec2 ab = b - a;
    float len2 = max(dot(ab, ab), 1e-6);
    float t = clamp(dot(p - a, ab) / len2, 0.0, 1.0);
    // Smooth cubic ease across the gradient ramp
    val = 1.0 - smoothstep(0.0, 1.0, t);
  } else if (u_compType == 2) {
    // Radial Gradient centered at (cx, cy) with radii (rx, ry) and feather
    vec2 d = (topDown - u_p0.xy) / max(u_p0.zw, vec2(0.005));
    float dist = length(d);
    float feather = clamp(u_p1.x, 0.02, 0.98);
    float inner = 1.0 - feather;
    val = 1.0 - smoothstep(inner, 1.0, dist);
  } else if (u_compType == 3) {
    // Luminance Range mask
    vec3 lin = max(texture(u_imageTex, v_uv).rgb, vec3(0.0));
    float perc = linearChannelToSrgb(min(linearLuminance(lin), 1.0));
    float lo = u_p0.x;
    float hi = u_p0.y;
    float sm = max(0.01, u_p0.z);
    float up = (lo <= 0.001) ? 1.0 : smoothstep(lo - sm, lo + sm * 0.5, perc);
    float dn = (hi >= 0.999) ? 1.0 : (1.0 - smoothstep(hi - sm * 0.5, hi + sm, perc));
    val = clamp(up * dn, 0.0, 1.0);
  } else if (u_compType == 4) {
    // Color Range mask
    vec3 px = linearToSrgb(max(texture(u_imageTex, v_uv).rgb, vec3(0.0)));
    vec3 tgt = linearToSrgb(max(u_p0.rgb, vec3(0.0)));
    float dist = length(px - tgt);
    float tol = max(0.03, u_p0.w);
    float sm = max(0.02, u_p1.x);
    val = 1.0 - smoothstep(tol - sm * 0.5, tol + sm, dist);
  } else if (u_compType == 5) {
    // Auto-detected mask (Subject / Sky / Background / People / Depth)
    // 5x5 Joint Bilateral (colour-guided) upsample snaps low-res heuristic edges to real photo edges.
    vec2 stepUv = u_p0.xy;
    float sigma = max(0.03, u_p0.z);
    float invTwoSigma2 = 1.0 / (2.0 * sigma * sigma);
    vec3 centerCol = linearToSrgb(max(texture(u_imageTex, v_uv).rgb, vec3(0.0)));

    float wSum = 0.0;
    float mSum = 0.0;
    for (int dy = -2; dy <= 2; dy++) {
      for (int dx = -2; dx <= 2; dx++) {
        vec2 offset = vec2(float(dx), float(dy)) * stepUv;
        vec2 sampleUv = clamp(v_uv + offset, vec2(0.0), vec2(1.0));
        float m = texture(u_brushTex, sampleUv).r;
        vec3 col = linearToSrgb(max(texture(u_imageTex, sampleUv).rgb, vec3(0.0)));
        vec3 dc = col - centerCol;
        float spatialW = exp(-float(dx * dx + dy * dy) * 0.25);
        float rangeW = exp(-dot(dc, dc) * invTwoSigma2);
        float w = spatialW * rangeW;
        mSum += m * w;
        wSum += w;
      }
    }
    val = (wSum > 1e-5) ? clamp(mSum / wSum, 0.0, 1.0) : texture(u_brushTex, v_uv).r;
  }

  if (u_invertComp == 1) {
    val = 1.0 - val;
  }

  float nextAccum = accum;
  if (u_op == 0) {
    nextAccum = clamp(accum + val * (1.0 - accum), 0.0, 1.0);
  } else if (u_op == 1) {
    nextAccum = clamp(accum - val, 0.0, 1.0);
  } else {
    nextAccum = clamp(accum * val, 0.0, 1.0);
  }

  fragColor = vec4(nextAccum, nextAccum, nextAccum, 1.0);
}
`;

// ============================================================================
// PASS 5b-2 (Pipeline Stage 8a-transition): Separable 9-tap Mask Edge Transition Blur
// ============================================================================
// Smooths the combined mask alpha map horizontally then vertically so the user's
// "Transition" slider produces an isotropic, gradual edge fade on any mask type.
export const MASK_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_maskTex;
uniform vec2 u_direction; // UV step per tap (aspect-corrected for horizontal pass)

void main() {
  float sum = texture(u_maskTex, v_uv).r * 0.227027;
  sum += texture(u_maskTex, clamp(v_uv + u_direction * 1.0, vec2(0.0), vec2(1.0))).r * 0.1945946;
  sum += texture(u_maskTex, clamp(v_uv - u_direction * 1.0, vec2(0.0), vec2(1.0))).r * 0.1945946;
  sum += texture(u_maskTex, clamp(v_uv + u_direction * 2.0, vec2(0.0), vec2(1.0))).r * 0.1216216;
  sum += texture(u_maskTex, clamp(v_uv - u_direction * 2.0, vec2(0.0), vec2(1.0))).r * 0.1216216;
  sum += texture(u_maskTex, clamp(v_uv + u_direction * 3.0, vec2(0.0), vec2(1.0))).r * 0.054054;
  sum += texture(u_maskTex, clamp(v_uv - u_direction * 3.0, vec2(0.0), vec2(1.0))).r * 0.054054;
  sum += texture(u_maskTex, clamp(v_uv + u_direction * 4.0, vec2(0.0), vec2(1.0))).r * 0.016216;
  sum += texture(u_maskTex, clamp(v_uv - u_direction * 4.0, vec2(0.0), vec2(1.0))).r * 0.016216;
  fragColor = vec4(sum, sum, sum, 1.0);
}
`;

// ============================================================================
// PASS 5c (Pipeline Stage 8b): Composite One Local Adjustment Mask
// ============================================================================
export const LOCAL_MASK_APPLY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform sampler2D u_maskTex;
uniform vec2 u_texelSize;
uniform int u_invertMask;
uniform float u_maskAmount; // [0..1] overall mask strength / opacity

uniform vec3 u_wbMultipliers;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_clarity;
uniform float u_saturation;
uniform float u_sharpness;

${GLSL_COLOR_HELPERS}

void main() {
  vec4 texel = texture(u_inputTex, v_uv);
  vec3 orig = max(texel.rgb, vec3(0.0));

  float alpha = texture(u_maskTex, v_uv).r;
  if (u_invertMask == 1) alpha = 1.0 - alpha;
  alpha = clamp(alpha * u_maskAmount, 0.0, 1.0);

  if (alpha <= 0.001) {
    fragColor = vec4(orig, texel.a);
    return;
  }

  vec3 rgb = orig;

  // Local White Balance & Exposure
  rgb *= u_wbMultipliers;
  rgb *= exp2(u_exposure);
  rgb = max(rgb, vec3(0.0));

  // Local Contrast
  if (abs(u_contrast) > 0.0001) {
    float exponent = (u_contrast >= 0.0)
      ? (1.0 + u_contrast * 0.75)
      : (1.0 / (1.0 - u_contrast * 0.8));
    const float MID_GREY = 0.18;
    rgb = MID_GREY * pow(max(rgb / MID_GREY, vec3(1e-6)), vec3(exponent));
  }

  // Local Highlights / Shadows / Whites / Blacks
  if (
    abs(u_highlights) > 0.0001 ||
    abs(u_shadows) > 0.0001 ||
    abs(u_whites) > 0.0001 ||
    abs(u_blacks) > 0.0001
  ) {
    float luma = max(linearLuminance(rgb), 1e-6);
    float perc = linearChannelToSrgb(min(luma, 1.0));
    float shadowMask = 1.0 - smoothstep(0.05, 0.55, perc);
    float highlightMask = smoothstep(0.45, 0.95, perc);
    float blackMask = 1.0 - smoothstep(0.0, 0.28, perc);
    float whiteMask = smoothstep(0.70, 1.0, perc);

    float evShift =
      u_shadows * 1.15 * shadowMask +
      u_highlights * 1.15 * highlightMask +
      u_whites * 0.65 * whiteMask;
    rgb *= exp2(evShift);

    if (abs(u_blacks) > 0.0001) {
      rgb = max(rgb + vec3(u_blacks * 0.045 * blackMask), vec3(0.0));
    }
  }

  // Local Clarity & Sharpness via fast local neighborhood luminance difference
  if (abs(u_clarity) > 0.001 || abs(u_sharpness) > 0.001) {
    float yC = linearLuminance(orig);
    vec2 rSmall = u_texelSize * 1.4;
    vec2 rMid = u_texelSize * 4.0;
    float ySharpBlur = (
      linearLuminance(max(texture(u_inputTex, v_uv + vec2(rSmall.x, 0.0)).rgb, vec3(0.0))) +
      linearLuminance(max(texture(u_inputTex, v_uv - vec2(rSmall.x, 0.0)).rgb, vec3(0.0))) +
      linearLuminance(max(texture(u_inputTex, v_uv + vec2(0.0, rSmall.y)).rgb, vec3(0.0))) +
      linearLuminance(max(texture(u_inputTex, v_uv - vec2(0.0, rSmall.y)).rgb, vec3(0.0)))
    ) * 0.25;
    float yMidBlur = (
      linearLuminance(max(texture(u_inputTex, v_uv + vec2(rMid.x, rMid.y)).rgb, vec3(0.0))) +
      linearLuminance(max(texture(u_inputTex, v_uv + vec2(-rMid.x, rMid.y)).rgb, vec3(0.0))) +
      linearLuminance(max(texture(u_inputTex, v_uv + vec2(rMid.x, -rMid.y)).rgb, vec3(0.0))) +
      linearLuminance(max(texture(u_inputTex, v_uv + vec2(-rMid.x, -rMid.y)).rgb, vec3(0.0)))
    ) * 0.25;

    float boost =
      u_clarity * 1.2 * (log2(1.0 + yC * 4.0) - log2(1.0 + yMidBlur * 4.0)) +
      u_sharpness * 1.8 * (log2(1.0 + yC * 4.0) - log2(1.0 + ySharpBlur * 4.0));
    rgb *= exp2(clamp(boost, -1.2, 1.2));
  }

  // Local Saturation
  if (abs(u_saturation) > 0.0001) {
    float l = linearLuminance(rgb);
    rgb = max(mix(vec3(l), rgb, 1.0 + u_saturation), vec3(0.0));
  }

  fragColor = vec4(mix(orig, max(rgb, vec3(0.0)), alpha), texel.a);
}
`;

// ============================================================================
// PASS 6 (Pipeline Stage 9): Detail — Bilateral Noise Reduction & Unsharp Mask
// ============================================================================
// 1. Bilateral Filter splits each pixel into Luminance (Y) + Chroma (rgb - Y).
//    - Color NR smoothly averages chroma across neighbors with a generous range sigma,
//      erasing red/green/purple sensor blotches while leaving fine luma edges untouched.
//    - Luminance NR uses an edge-stopping range Gaussian exp(-(dL)^2 / (2*sigma^2))
//      so smooth skies denoise while sharp edges stay crisp.
// 2. Unsharp Mask computes high-frequency luminance detail (Y - Y_blur) at u_sharpenRadius
//    and multiplies by an edge mask controlled by u_sharpenMasking so smooth skin stays clean.
export const DETAIL_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec2 u_texelSize;
uniform float u_sharpenAmount;  // [0..1.5]
uniform float u_sharpenRadius;  // [0.5..3.0]
uniform float u_sharpenDetail;  // [0..1]
uniform float u_sharpenMasking; // [0..1]
uniform float u_noiseLuminance; // [0..1]
uniform float u_noiseColor;     // [0..1]

${GLSL_COLOR_HELPERS}

void main() {
  vec4 centerTexel = texture(u_inputTex, v_uv);
  vec3 rgb = max(centerTexel.rgb, vec3(0.0));

  // 1. Bilateral Noise Reduction (5x5 kernel when enabled)
  if (u_noiseLuminance > 0.001 || u_noiseColor > 0.001) {
    float centerY = linearLuminance(rgb);
    vec3 centerChroma = rgb - vec3(centerY);

    float sigmaL = max(0.005, u_noiseLuminance * 0.14);
    float invTwoSigmaL2 = 1.0 / (2.0 * sigmaL * sigmaL);

    float sigmaC = max(0.01, u_noiseColor * 0.30);
    float invTwoSigmaC2 = 1.0 / (2.0 * sigmaC * sigmaC);

    float sumY = 0.0;
    float weightY = 0.0;
    vec3 sumC = vec3(0.0);
    float weightC = 0.0;

    for (int dy = -2; dy <= 2; dy++) {
      for (int dx = -2; dx <= 2; dx++) {
        vec2 offset = vec2(float(dx), float(dy)) * u_texelSize * 1.25;
        vec3 s = max(texture(u_inputTex, v_uv + offset).rgb, vec3(0.0));
        float sy = linearLuminance(s);
        vec3 sc = s - vec3(sy);

        float spatialW = exp(-float(dx * dx + dy * dy) / 6.0);

        if (u_noiseLuminance > 0.001) {
          float diffY = sy - centerY;
          float rangeW = exp(-(diffY * diffY) * invTwoSigmaL2);
          float w = spatialW * rangeW;
          sumY += sy * w;
          weightY += w;
        }

        if (u_noiseColor > 0.001) {
          vec3 diffC = sc - centerChroma;
          // Also lightly respect strong luminance boundaries so colours don't bleed across edges
          float diffY = sy - centerY;
          float rangeW = exp(-(dot(diffC, diffC) + diffY * diffY * 2.0) * invTwoSigmaC2);
          float w = spatialW * rangeW;
          sumC += sc * w;
          weightC += w;
        }
      }
    }

    float finalY = (u_noiseLuminance > 0.001 && weightY > 0.0)
      ? mix(centerY, sumY / weightY, u_noiseLuminance)
      : centerY;
    vec3 finalC = (u_noiseColor > 0.001 && weightC > 0.0)
      ? mix(centerChroma, sumC / weightC, u_noiseColor)
      : centerChroma;

    rgb = max(vec3(finalY) + finalC, vec3(0.0));
  }

  // 2. Edge-Masked Unsharp Mask Sharpening
  if (u_sharpenAmount > 0.001) {
    vec2 r = u_texelSize * u_sharpenRadius;

    float yC  = linearLuminance(rgb);
    float yL  = linearLuminance(max(texture(u_inputTex, v_uv + vec2(-r.x, 0.0)).rgb, vec3(0.0)));
    float yR  = linearLuminance(max(texture(u_inputTex, v_uv + vec2( r.x, 0.0)).rgb, vec3(0.0)));
    float yU  = linearLuminance(max(texture(u_inputTex, v_uv + vec2(0.0,  r.y)).rgb, vec3(0.0)));
    float yD  = linearLuminance(max(texture(u_inputTex, v_uv + vec2(0.0, -r.y)).rgb, vec3(0.0)));
    float yUL = linearLuminance(max(texture(u_inputTex, v_uv + vec2(-r.x,  r.y)).rgb, vec3(0.0)));
    float yUR = linearLuminance(max(texture(u_inputTex, v_uv + vec2( r.x,  r.y)).rgb, vec3(0.0)));
    float yDL = linearLuminance(max(texture(u_inputTex, v_uv + vec2(-r.x, -r.y)).rgb, vec3(0.0)));
    float yDR = linearLuminance(max(texture(u_inputTex, v_uv + vec2( r.x, -r.y)).rgb, vec3(0.0)));

    float yBlur = (yC * 4.0 + (yL + yR + yU + yD) * 2.0 + (yUL + yUR + yDL + yDR)) / 16.0;
    float highFreq = yC - yBlur;

    // Sobel-like edge magnitude for Masking slider (protects flat skin/sky from noise amplification)
    float gx = (yUR + 2.0 * yR + yDR) - (yUL + 2.0 * yL + yDL);
    float gy = (yUL + 2.0 * yU + yUR) - (yDL + 2.0 * yD + yDR);
    float edgeMag = sqrt(gx * gx + gy * gy) / max(yC + 0.05, 0.05);

    float maskThreshold = u_sharpenMasking * 0.45;
    float edgeMask = (u_sharpenMasking > 0.001)
      ? smoothstep(maskThreshold * 0.5, maskThreshold + 0.06, edgeMag)
      : 1.0;

    // Detail slider controls sensitivity to fine low-amplitude textures
    float detailScale = 0.65 + u_sharpenDetail * 0.75;
    float deltaY = highFreq * u_sharpenAmount * 2.2 * detailScale * edgeMask;

    // Preserve hue by scaling linear RGB proportionally to the sharpened luminance
    float scale = (yC > 1e-5) ? max((yC + deltaY) / yC, 0.0) : 1.0;
    rgb = max(rgb * clamp(scale, 0.25, 2.5), vec3(0.0));
  }

  fragColor = vec4(rgb, centerTexel.a);
}
`;

// ============================================================================
// PASS 7 (Pipeline Stage 10): Geometry — Crop, Rotate & Perspective Transform
// ============================================================================
export const GEOMETRY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec4 u_cropRect;   // (x, y, width, height) in top-down normalized [0..1]
uniform float u_applyCrop; // 1.0 = render cropped region; 0.0 = full frame (for Crop Tool editing)
uniform float u_aspect;    // sourceWidth / sourceHeight
uniform float u_angleRad;  // total rotation (crop.angle + transform.rotate) in radians
uniform float u_vertical;  // perspective vertical keystone [-1..1]
uniform float u_horizontal;// perspective horizontal keystone [-1..1]
uniform float u_aspectAdj; // horizontal squeeze/stretch [-1..1]
uniform float u_scale;     // scale factor [0.5..1.5]

void main() {
  // Convert OpenGL bottom-up v_uv to top-down [0..1] to match CropSettings (x,y from top-left)
  vec2 topDown = vec2(v_uv.x, 1.0 - v_uv.y);

  // 1. Apply crop rectangle mapping when not actively editing the crop overlay
  vec2 uv = (u_applyCrop > 0.5)
    ? (u_cropRect.xy + topDown * u_cropRect.zw)
    : topDown;

  // Center coordinates in [-0.5, +0.5]
  vec2 p = uv - vec2(0.5);

  // 2. Scale & Aspect ratio squeeze
  float invScale = 1.0 / max(u_scale, 0.1);
  p *= invScale;
  p.x /= (1.0 + u_aspectAdj * 0.35);

  // 3. Projective keystone transform (homography divide)
  float ky = u_vertical * 0.65;
  float kx = u_horizontal * 0.65;
  float denom = max(0.25, 1.0 + p.y * ky + p.x * kx);
  p /= denom;

  // 4. Aspect-correct rotation so circles never shear into ellipses
  if (abs(u_angleRad) > 0.0001) {
    float c = cos(u_angleRad);
    float s = sin(u_angleRad);
    vec2 metric = vec2(p.x * u_aspect, p.y);
    vec2 rot = vec2(
      metric.x * c - metric.y * s,
      metric.x * s + metric.y * c
    );
    p = vec2(rot.x / u_aspect, rot.y);
  }

  vec2 srcTopDown = p + vec2(0.5);
  vec2 srcUv = vec2(srcTopDown.x, 1.0 - srcTopDown.y);

  // Out-of-bounds areas fill with subtle dark matte background
  if (srcUv.x < 0.0 || srcUv.x > 1.0 || srcUv.y < 0.0 || srcUv.y > 1.0) {
    fragColor = vec4(0.006, 0.006, 0.006, 1.0);
    return;
  }

  fragColor = texture(u_inputTex, srcUv);
}
`;

// ============================================================================
// PASS 8 (Pipeline Stage 11): Effects — Post-Crop Vignette & Film Grain
// ============================================================================
export const EFFECTS_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec2 u_resolution;
uniform float u_vignetteAmount;    // [-1..1]
uniform float u_vignetteMidpoint;  // [0..1]
uniform float u_vignetteRoundness; // [-1..1]
uniform float u_vignetteFeather;   // [0..1]
uniform float u_grainAmount;       // [0..1]
uniform float u_grainSize;         // [0..1]
uniform float u_grainRoughness;    // [0..1]
uniform float u_halationAmount;    // [0..1] Cinema red-orange highlight halation
uniform float u_bloomAmount;       // [0..1] Pro-Mist soft highlight glow

${GLSL_COLOR_HELPERS}

// Fast deterministic 2D hash for procedural silver-halide film grain
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec4 texel = texture(u_inputTex, v_uv);
  vec3 rgb = max(texel.rgb, vec3(0.0));

  // 0. Cinema Film Halation & Pro-Mist Bloom (radial highlight scatter in linear light)
  if (u_halationAmount > 0.001 || u_bloomAmount > 0.001) {
    float aspect = u_resolution.x / max(u_resolution.y, 1.0);
    vec2 r1 = vec2(0.0075 / max(aspect, 0.5), 0.0075);
    vec2 r2 = r1 * 2.3;
    const vec2 dirs[8] = vec2[8](
      vec2( 1.0,  0.0), vec2(-1.0,  0.0), vec2( 0.0,  1.0), vec2( 0.0, -1.0),
      vec2( 0.7071,  0.7071), vec2(-0.7071,  0.7071),
      vec2( 0.7071, -0.7071), vec2(-0.7071, -0.7071)
    );
    vec3 brightSum = vec3(0.0);
    float wSum = 0.0;
    for (int i = 0; i < 8; i++) {
      vec3 s1 = max(texture(u_inputTex, clamp(v_uv + dirs[i] * r1, vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
      vec3 s2 = max(texture(u_inputTex, clamp(v_uv + dirs[i] * r2, vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
      float l1 = linearLuminance(s1);
      float l2 = linearLuminance(s2);
      brightSum += s1 * smoothstep(0.55, 1.15, l1) * 1.0;
      brightSum += s2 * smoothstep(0.50, 1.15, l2) * 0.55;
      wSum += 1.55;
    }
    vec3 glow = brightSum / max(wSum, 1.0);
    if (u_halationAmount > 0.001) {
      // Photographic anti-halation layer scatter: warm crimson-orange halo around bright lights
      vec3 halationTint = vec3(1.0, 0.26, 0.07);
      rgb += glow * halationTint * (u_halationAmount * 0.85);
    }
    if (u_bloomAmount > 0.001) {
      // Pro-Mist optical highlight bloom: clean neutral-warm diffusion
      rgb += glow * vec3(1.0, 0.98, 0.95) * (u_bloomAmount * 0.55);
    }
  }

  // 1. Post-Crop Vignette using superellipse Lp-norm controlled by Roundness
  if (abs(u_vignetteAmount) > 0.0001) {
    vec2 d = (v_uv - vec2(0.5)) * 2.0; // [-1..+1]

    // Blend between aspect-preserving circle (roundness=+1) and frame rectangle (roundness=-1)
    float aspect = u_resolution.x / max(u_resolution.y, 1.0);
    vec2 circleD = vec2(d.x * min(aspect, 1.0), d.y * min(1.0 / aspect, 1.0));
    float roundMix = clamp((u_vignetteRoundness + 1.0) * 0.5, 0.0, 1.0);
    vec2 shaped = mix(d, circleD * 1.15, roundMix);

    // Lp-norm exponent: p=2 is ellipse/circle, p=5 approaches rounded rectangle
    float pNorm = mix(4.5, 2.0, roundMix);
    float dist = pow(
      pow(abs(shaped.x), pNorm) + pow(abs(shaped.y), pNorm),
      1.0 / pNorm
    );

    float inner = mix(0.15, 1.15, u_vignetteMidpoint);
    float feather = max(0.05, u_vignetteFeather * 0.85);
    float vigMask = smoothstep(inner - feather * 0.5, inner + feather * 0.5 + 0.15, dist);

    if (u_vignetteAmount < 0.0) {
      // Negative vignette darkens corners naturally in linear light (EV attenuation)
      rgb *= exp2(u_vignetteAmount * 2.6 * vigMask);
    } else {
      // Positive vignette lifts corners softly toward white
      rgb = mix(rgb, rgb + vec3(0.85), u_vignetteAmount * 0.65 * vigMask);
    }
  }

  // 2. Procedural Silver-Halide Film Grain (strongest in midtones, gentle in deep shadows/whites)
  if (u_grainAmount > 0.001) {
    float grainScale = mix(0.85, 0.22, u_grainSize);
    vec2 pixelCoord = v_uv * u_resolution * grainScale;

    float coarse = valueNoise(pixelCoord) - 0.5;
    float fine = hash21(floor(pixelCoord * 2.0)) - 0.5;
    float noise = mix(coarse, fine, u_grainRoughness);

    float luma = linearLuminance(rgb);
    float perc = linearChannelToSrgb(min(luma, 1.0));
    float midBell = clamp(4.0 * perc * (1.0 - perc), 0.12, 1.0);

    float grainStrength = u_grainAmount * 0.26 * midBell;
    rgb = max(rgb * (1.0 + noise * grainStrength * 2.2) + vec3(noise * grainStrength * 0.04), vec3(0.0));
  }

  fragColor = vec4(max(rgb, vec3(0.0)), texel.a);
}
`;

// ============================================================================
// PASS 9 (Pipeline Stage 12): Output Gamma, Before/After & Clipping Warnings
// ============================================================================
// u_compareMode:
//   0 = normal (After)
//   1 = full Before (\ toggle)
//   2 = vertical split slider (left of u_splitX = Before, right = After)
//   3 = side-by-side (left half = Before, right half = After)
export const OUTPUT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_afterTex;
uniform sampler2D u_beforeTex;
uniform sampler2D u_maskOverlayTex;
uniform float u_showClipping;
uniform float u_showFalseColor;
uniform float u_showMaskOverlay;
uniform vec3 u_maskOverlayColor;
uniform float u_maskOverlayOpacity;
uniform int u_maskOverlayMode; // 0=color, 1=white-on-black, 2=color-on-bw, 3=image-on-black
uniform int u_compareMode;
uniform float u_splitX;
uniform int u_colorSpace; // 0 = sRGB, 1 = Display P3, 2 = AdobeRGB (1998)

${GLSL_COLOR_HELPERS}

vec3 encodeOutputColorSpace(vec3 linRec709, int space) {
  vec3 c = max(linRec709, vec3(0.0));
  if (space == 1) {
    // Linear Rec.709/sRGB (D65) -> Linear Display P3 (D65) (column-major)
    const mat3 rec709ToP3 = mat3(
      0.822462, 0.033194, 0.017083,
      0.177538, 0.966806, 0.072397,
      0.000000, 0.000000, 0.910520
    );
    return linearToSrgb(rec709ToP3 * c);
  }
  if (space == 2) {
    // Linear Rec.709/sRGB (D65) -> Linear AdobeRGB 1998 (D65) (column-major)
    const mat3 rec709ToAdobe = mat3(
      0.715152, 0.000000, 0.000000,
      0.284848, 1.000000, 0.041170,
      0.000000, 0.000000, 0.958830
    );
    vec3 linAdobe = clamp(rec709ToAdobe * c, 0.0, 1.0);
    // AdobeRGB 1998 exact transfer exponent: 256 / 563 = 1 / 2.19921875
    return pow(linAdobe, vec3(1.0 / 2.19921875));
  }
  return linearToSrgb(c);
}

void main() {
  vec3 lin;
  bool isBeforePixel = false;
  vec2 overlayUv = v_uv;

  if (u_compareMode == 1) {
    lin = texture(u_beforeTex, v_uv).rgb;
    isBeforePixel = true;
  } else if (u_compareMode == 2) {
    if (v_uv.x < u_splitX) {
      lin = texture(u_beforeTex, v_uv).rgb;
      isBeforePixel = true;
    } else {
      lin = texture(u_afterTex, v_uv).rgb;
    }
  } else if (u_compareMode == 3) {
    if (v_uv.x < 0.5) {
      lin = texture(u_beforeTex, vec2(v_uv.x * 2.0, v_uv.y)).rgb;
      isBeforePixel = true;
    } else {
      overlayUv = vec2((v_uv.x - 0.5) * 2.0, v_uv.y);
      lin = texture(u_afterTex, overlayUv).rgb;
    }
  } else {
    lin = texture(u_afterTex, v_uv).rgb;
  }

  vec3 displaySrgb = encodeOutputColorSpace(lin, u_colorSpace);

  // Cinema False-Color IRE Exposure Map (Broadcast Monitor Diagnostic)
  if (!isBeforePixel && u_showFalseColor > 0.5) {
    float ire = clamp(dot(displaySrgb, vec3(0.2126, 0.7152, 0.0722)) * 100.0, 0.0, 100.0);
    if (ire < 3.0) {
      displaySrgb = vec3(0.45, 0.08, 0.78);       // Crushed blacks (Purple)
    } else if (ire < 12.0) {
      displaySrgb = vec3(0.10, 0.28, 0.88);       // Deep shadows (Blue)
    } else if (ire < 22.0) {
      displaySrgb = vec3(0.10, 0.68, 0.85);       // Shadows (Cyan)
    } else if (ire >= 38.0 && ire <= 46.0) {
      displaySrgb = vec3(0.16, 0.78, 0.34);       // 18% Middle Grey (Green)
    } else if (ire >= 50.0 && ire <= 58.0) {
      displaySrgb = vec3(0.96, 0.56, 0.70);       // Ideal Skin Tone (Pink)
    } else if (ire >= 82.0 && ire <= 95.0) {
      displaySrgb = vec3(0.98, 0.86, 0.14);       // Near-clip Highlights (Yellow)
    } else if (ire > 95.0) {
      displaySrgb = vec3(0.95, 0.14, 0.14);       // Clipped Highlights (Red)
    } else {
      displaySrgb = vec3(ire / 100.0);            // Neutral monochrome elsewhere
    }
  }

  // Optional mask overlay (Color / White on Black / Color on B&W / Image on Black)
  if (!isBeforePixel && u_showMaskOverlay > 0.5) {
    float maskAlpha = texture(u_maskOverlayTex, overlayUv).r;
    if (u_maskOverlayMode == 1) {
      displaySrgb = vec3(maskAlpha);
    } else if (u_maskOverlayMode == 2) {
      float bw = dot(displaySrgb, vec3(0.2126, 0.7152, 0.0722));
      displaySrgb = mix(vec3(bw), u_maskOverlayColor, maskAlpha * u_maskOverlayOpacity);
    } else if (u_maskOverlayMode == 3) {
      displaySrgb = displaySrgb * maskAlpha;
    } else {
      displaySrgb = mix(displaySrgb, u_maskOverlayColor, maskAlpha * u_maskOverlayOpacity);
    }
  }

  if (!isBeforePixel && u_showClipping > 0.5) {
    bool isShadowClipped =
      displaySrgb.r <= 0.002 &&
      displaySrgb.g <= 0.002 &&
      displaySrgb.b <= 0.002;
    bool isHighlightClipped =
      lin.r >= 0.998 ||
      lin.g >= 0.998 ||
      lin.b >= 0.998;

    if (isHighlightClipped) {
      displaySrgb = vec3(0.94, 0.25, 0.25);
    } else if (isShadowClipped) {
      displaySrgb = vec3(0.15, 0.42, 0.96);
    }
  }

  fragColor = vec4(displaySrgb, 1.0);
}
`;
