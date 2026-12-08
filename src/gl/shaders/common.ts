// ============================================================================
// Shared WebGL2 GLSL 300 es Shaders & Colour-Space Primitives
// ============================================================================

/**
 * Attribute-less fullscreen-triangle vertex shader.
 * Instead of allocating a VBO with 2 triangles (6 vertices) that share a diagonal edge,
 * we generate 1 oversized triangle from `gl_VertexID` (0, 1, 2):
 *   id=0 -> pos(-1, -1), uv(0, 0)
 *   id=1 -> pos( 3, -1), uv(2, 0)
 *   id=2 -> pos(-1,  3), uv(0, 2)
 * The GPU clips the triangle cleanly to NDC [-1, 1] with zero diagonal helper-quad overdraw.
 */
export const FULLSCREEN_VERTEX_SHADER = `#version 300 es
precision highp float;

out vec2 v_uv;

void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  v_uv = vec2(x, y) * 0.5 + 0.5;
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;

/**
 * Exact IEC 61966-2-1 sRGB <-> Linear Light conversion and Rec.709 linear luminance.
 * Included at the top of fragment shaders that convert between display and linear space.
 */
export const GLSL_COLOR_HELPERS = `
float srgbChannelToLinear(float c) {
  float x = clamp(c, 0.0, 1.0);
  return (x <= 0.04045) ? (x / 12.92) : pow((x + 0.055) / 1.055, 2.4);
}

vec3 srgbToLinear(vec3 srgb) {
  return vec3(
    srgbChannelToLinear(srgb.r),
    srgbChannelToLinear(srgb.g),
    srgbChannelToLinear(srgb.b)
  );
}

float linearChannelToSrgb(float c) {
  float x = clamp(c, 0.0, 1.0);
  return (x <= 0.0031308) ? (x * 12.92) : (1.055 * pow(x, 1.0 / 2.4) - 0.055);
}

vec3 linearToSrgb(vec3 lin) {
  return vec3(
    linearChannelToSrgb(lin.r),
    linearChannelToSrgb(lin.g),
    linearChannelToSrgb(lin.b)
  );
}

// Rec.709 / sRGB primaries linear luminance (Y in CIE XYZ)
float linearLuminance(vec3 lin) {
  return dot(lin, vec3(0.2126, 0.7152, 0.0722));
}
`;
