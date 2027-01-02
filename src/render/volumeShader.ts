// volumeShader.ts — the ray-marching shader (first ported from the Unity viewer's VolumeRaymarch.shader).
// For every pixel a ray goes through the box; along it the 3D texture is read sample by sample.
//
// Four render modes:
//   0 Composite    direct volume rendering: every sample adds its colour and opacity, front to back
//   1 MIP          maximum intensity projection: the largest value on the ray
//   2 Isosurface   the first surface where the value reaches the iso level, lit
//   3 Shells       every crossing of the iso level as a see-through shell
//
// Sampling: the step is set in voxels (uRate samples per voxel), whatever the box's shape or the view direction.
// Opacity is corrected for the step length, so the picture keeps its look when the sampling rate changes.
//
// Coordinates: the box is −0.5..0.5 in object space; texture coordinates are that + 0.5.
//
// A line among the data (lineVertex / lineFragment) uses the same marching: for each of its pixels the volume is
// marched from the viewer as far as the line, and the line is drawn under what was gathered there.

export const volumeVertex = /* glsl */ `
out vec3 vObj;      // this point of the box, object space
out vec3 vCamObj;   // the camera, object space
void main() {
  vObj = position;
  vCamObj = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// the uniforms and the marching, shared by the volume and by a line among its data
const marching = /* glsl */ `
precision highp float;
precision highp sampler3D;

out vec4 fragColor;

uniform sampler3D uVolume;
uniform sampler3D uKeys;
uniform sampler2D uColormap;       // the colour map: 256 colours, low -> high
uniform float uVMin, uVMax;        // the colour range: value at the map's start / end
uniform float uWinLo, uWinHi;      // value window (±1e9 = off)
uniform float uMode;               // 0 composite, 1 MIP, 2 isosurface, 3 shells
// the opacity transfer function (the same formula as transfer.ts)
uniform float uDensity;            // overall opacity
uniform vec2 uRamp;                // opacity 0 at .x, full at .y (on the colour range, 0..1)
uniform float uGamma;              // the curve between them
uniform float uValueOpaque;        // 1 = every shown value has the same opacity
uniform float uEdge;               // boundary emphasis: opacity follows the gradient
uniform float uSilhouette;         // more opacity where a boundary turns away from the viewer
// lighting
uniform float uShading;            // 0 = unlit, 1 = fully lit (composite)
uniform vec4 uMaterial;            // ambient, diffuse, specular, shininess
uniform vec3 uLightDir;            // towards the key light, world space
uniform float uDepthFade;
// sampling
uniform float uRate;               // samples per voxel
uniform float uJitter;             // 1 = each pixel's ray starts at its own offset (hides banding)
uniform float uCubic;              // 1 = tricubic interpolation (composite, MIP)
uniform float uLevel;              // the iso level
uniform vec3 uCropLo, uCropHi;     // crop box, object space
uniform vec3 uTexel;               // 1 / (X, Y, Z)
uniform float uColorBy;            // 0 value, 1 run, 2 time
uniform float uKeyMin, uKeyMax;
uniform vec3 uPalette[10];
uniform mat3 uNormalToWorld;       // object normal -> world (correct for a stretched box)
uniform mat3 uObjToWorldDir;       // object direction -> world

const int MAX_STEPS = 1536;
const float REF_SAMPLES = 128.0;   // opacities are given for 128 samples along the box's longest side

float gStep;      // the step along the ray, object space
float gStepVox;   // the same step in voxels
float gRefVox;    // the reference step in voxels

vec3 colormap(float t) {
  return texture(uColormap, vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).rgb;
}
vec3 keyColour(float key, vec3 fallback) {
  if (key < 0.0) return fallback;
  if (uColorBy < 1.5) return uPalette[int(mod(key + 0.5, 10.0))];
  float u = uKeyMax > uKeyMin ? clamp((key - uKeyMin) / (uKeyMax - uKeyMin), 0.0, 1.0) : 1.0;
  return colormap(u);
}
float windowed(float v) { return (v < uWinLo || v > uWinHi) ? 0.0 : v; }
float rawV(vec3 uvw) { return texture(uVolume, uvw).r; }
float sampleV(vec3 uvw) { return windowed(rawV(uvw)); }
float tap(vec3 uvw, bool win) { return win ? sampleV(uvw) : rawV(uvw); }
float onRange(float v) { return clamp((v - uVMin) / max(uVMax - uVMin, 1e-6), 0.0, 1.0); }

// smooth tricubic B-spline from 8 trilinear lookups (keeps small objects round); win: of the windowed values
float cubic(vec3 uvw, bool win) {
  vec3 D = max(floor(1.0 / max(uTexel, vec3(1e-4)) + 0.5), vec3(1.0));
  vec3 c = uvw * D - 0.5;
  vec3 i = floor(c);
  vec3 f = c - i;
  vec3 f2 = f * f, f3 = f2 * f;
  vec3 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec3 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec3 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec3 w3 = f3 / 6.0;
  vec3 g0 = w0 + w1, g1 = w2 + w3;
  vec3 h0 = (i - 0.5 + w1 / g0) / D;
  vec3 h1 = (i + 1.5 + w3 / g1) / D;
  float a = mix(tap(vec3(h1.x, h0.y, h0.z), win), tap(vec3(h0.x, h0.y, h0.z), win), g0.x);
  float b = mix(tap(vec3(h1.x, h1.y, h0.z), win), tap(vec3(h0.x, h1.y, h0.z), win), g0.x);
  float z0 = mix(b, a, g0.y);
  a = mix(tap(vec3(h1.x, h0.y, h1.z), win), tap(vec3(h0.x, h0.y, h1.z), win), g0.x);
  b = mix(tap(vec3(h1.x, h1.y, h1.z), win), tap(vec3(h0.x, h1.y, h1.z), win), g0.x);
  float z1 = mix(b, a, g0.y);
  return mix(z1, z0, g0.z);
}
float sampleS(vec3 uvw) { return cubic(uvw, true); }
// the value at a sample of the composite / MIP modes, before the value window (the window is applied between
// two samples, see marchComposite)
float sampleD(vec3 uvw) { return uCubic > 0.5 ? cubic(uvw, false) : rawV(uvw); }

// the value's change over one voxel along each axis (central differences)
vec3 slopeVox(vec3 uvw, vec3 h) {
  return 0.5 * vec3(sampleV(uvw + vec3(h.x, 0, 0)) - sampleV(uvw - vec3(h.x, 0, 0)),
                    sampleV(uvw + vec3(0, h.y, 0)) - sampleV(uvw - vec3(0, h.y, 0)),
                    sampleV(uvw + vec3(0, 0, h.z)) - sampleV(uvw - vec3(0, 0, h.z)));
}
vec3 smoothNormalObj(vec3 uvw) {
  vec3 h = max(uTexel, vec3(1e-4)) * 0.75;
  vec3 g = vec3(sampleS(uvw + vec3(h.x, 0, 0)) - sampleS(uvw - vec3(h.x, 0, 0)),
                sampleS(uvw + vec3(0, h.y, 0)) - sampleS(uvw - vec3(0, h.y, 0)),
                sampleS(uvw + vec3(0, 0, h.z)) - sampleS(uvw - vec3(0, 0, h.z))) / h;
  return -g;
}
vec3 normalToWorld(vec3 n) { return normalize(uNormalToWorld * n); }
vec3 viewToWorld(vec3 dir) { return -normalize(uObjToWorldDir * dir); }
float jitterAt() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
float rayStart(float tNear) { return tNear + gStep * (uJitter > 0.5 ? jitterAt() : 0.5); }
float depthCue(vec3 pObj, vec3 dir) { return 1.0 - uDepthFade * clamp(0.5 + dot(pObj, dir) / 1.7320508, 0.0, 1.0); }

// Blinn-Phong with a key light and a weaker fill light at the viewer (so the side away from the key is not black).
// nW faces the viewer. A surface facing both lights gets ambient + diffuse: with those adding up to about 1 the
// lit colour stays the colour map's colour.
// (ambientShare: an opaque surface takes half the ambient light, so its shape shows with more contrast)
float diffuseOf(vec3 nW, vec3 viewW, float ambientShare) {
  return uMaterial.x * ambientShare + uMaterial.y * (max(dot(nW, uLightDir), 0.0) + 0.4 * max(dot(nW, viewW), 0.0)) / 1.4;
}
float specularOf(vec3 nW, vec3 viewW) {
  return pow(max(dot(nW, normalize(uLightDir + viewW)), 0.0), uMaterial.w) * uMaterial.z;
}
vec3 lit(vec3 base, vec3 nW, vec3 viewW, float ambientShare) {
  return base * diffuseOf(nW, viewW, ambientShare) + specularOf(nW, viewW);
}

// the opacity transfer function: 0..1 for a value n on the colour range
float tfShape(float n) {
  float ramp = pow(clamp((n - uRamp.x) / max(uRamp.y - uRamp.x, 1e-4), 0.0, 1.0), uGamma);
  float even = 0.5 * smoothstep(uRamp.x + 0.005, uRamp.x + 0.03, n);
  return mix(ramp, even, uValueOpaque);
}

// ---- 0 composite: emission and absorption, front to back.
// Between two samples the value changes; a thin layer (a boundary seen through the value window, a steep opacity
// ramp) can lie wholly between them. So the transfer function is averaged over the values from the last sample to
// this one, not read at this sample alone: thin layers stay whole instead of breaking into dots and rings.
vec4 marchComposite(vec3 cam, vec3 dir, float tNear, float tFar) {
  float t0 = rayStart(tNear);
  float vPrev = sampleD(cam + dir * tNear + 0.5);
  float corr = gStepVox / gRefVox;   // opacity correction: this step against the reference step
  vec3 viewW = viewToWorld(dir);
  vec3 h = max(uTexel, vec3(1e-4));
  float range = max(uVMax - uVMin, 1e-6);
  bool useSlope = uShading > 0.001 || uEdge > 0.001 || uSilhouette > 0.001;
  vec4 acc = vec4(0.0);
  for (int s = 0; s < MAX_STEPS; s++) {
    float t = t0 + float(s) * gStep;
    if (t > tFar) break;
    vec3 pObj = cam + dir * t;
    vec3 p = pObj + 0.5;
    float v = sampleD(p);
    float aSum = 0.0, nSum = 0.0;
    for (int k = 0; k < 4; k++) {
      float nk = onRange(windowed(mix(vPrev, v, (float(k) + 0.5) * 0.25)));
      float ak = tfShape(nk);
      aSum += ak;
      nSum += ak * nk;
    }
    vPrev = v;
    float a0 = aSum * 0.25 * uDensity * 0.1;
    if (a0 < 0.0004) continue;        // empty space: nothing to add
    float n = nSum / aSum;            // the value seen in this step: the opacity-weighted mean
    vec3 col = colormap(n);
    if (uColorBy > 0.5) col = keyColour(texture(uKeys, p).r, col) * (0.45 + 0.55 * n);
    if (useSlope) {
      vec3 d = slopeVox(p, h);
      // how strong the boundary is here: 0 inside an even region, 1 at a clear boundary
      float strength = clamp(length(d) / range * 6.0, 0.0, 1.0);
      a0 *= mix(1.0, strength, uEdge);
      vec3 nW = uNormalToWorld * (-d / h);
      float len = length(nW);
      if (len > 1e-6) {
        nW /= len;
        if (dot(nW, viewW) < 0.0) nW = -nW;
        col = mix(col, lit(col, nW, viewW, 1.0), uShading * strength);
        float rim = pow(1.0 - max(dot(nW, viewW), 0.0), 2.0);
        a0 *= mix(1.0, 0.3 + 2.2 * rim, uSilhouette * strength);
      }
    }
    float a = 1.0 - pow(1.0 - min(a0, 0.999), corr);
    col *= depthCue(pObj, dir);
    acc.rgb += (1.0 - acc.a) * col * a;
    acc.a += (1.0 - acc.a) * a;
    if (acc.a > 0.99) break;          // nothing behind shows any more
  }
  return acc;
}

// ---- 1 MIP: the largest value on the ray
vec4 marchMip(vec3 cam, vec3 dir, float tNear, float tFar) {
  float t0 = rayStart(tNear);
  float best = 0.0;
  float tBest = tNear;
  float vPrev = sampleD(cam + dir * tNear + 0.5);
  for (int s = 0; s < MAX_STEPS; s++) {
    float t = t0 + float(s) * gStep;
    if (t > tFar) break;
    float v = sampleD(cam + dir * t + 0.5);
    // the largest windowed value between the last sample and this one
    float lo = min(vPrev, v), hi = max(vPrev, v);
    float m = (hi < uWinLo || lo > uWinHi) ? 0.0 : min(hi, uWinHi);
    vPrev = v;
    if (m > best) { best = m; tBest = t; }
    if (best >= uVMax) break;         // the colour range's top: no larger value can change the pixel
  }
  float n = onRange(best);
  float a = 1.0 - pow(1.0 - min(tfShape(n) * (1.0 + uValueOpaque), 0.999), 4.0 * uDensity);
  if (a < 0.002) return vec4(0.0);
  vec3 pObj = cam + dir * tBest;
  vec3 col = colormap(n);
  if (uColorBy > 0.5) col = keyColour(texture(uKeys, pObj + 0.5).r, col) * (0.45 + 0.55 * n);
  col *= depthCue(pObj, dir);
  return vec4(col * a, a);
}

// ---- 2 isosurface: the first crossing of the iso level, lit
vec4 marchIso(vec3 cam, vec3 dir, float tNear, float tFar) {
  float st = gStep * 0.5;             // surfaces: half the step (one lookup per step, thin sheets are easy to miss)
  float t = tNear + st * (uJitter > 0.5 ? jitterAt() : 0.5);
  vec3 viewW = viewToWorld(dir);
  float tOut = t, tIn = t;
  bool hit = sampleS(cam + dir * t + 0.5) >= uLevel;
  for (int s = 1; s < 2 * MAX_STEPS; s++) {
    if (hit) break;
    float tn = t + st;
    if (tn > tFar) break;
    if (sampleS(cam + dir * tn + 0.5) >= uLevel) { hit = true; tOut = t; tIn = tn; }
    t = tn;
  }
  if (!hit) return vec4(0.0);
  for (int b = 0; b < 6; b++) {       // halve the last step six times: the exact crossing
    float tm = 0.5 * (tOut + tIn);
    if (sampleS(cam + dir * tm + 0.5) >= uLevel) tIn = tm; else tOut = tm;
  }
  vec3 pObj = cam + dir * tIn;
  vec3 nObj = smoothNormalObj(pObj + 0.5);
  vec3 nW = normalToWorld(nObj);
  if (dot(nW, viewW) < 0.0) nW = -nW;
  vec3 base = colormap(onRange(uLevel));   // a surface of one value: that value's colour
  if (uColorBy > 0.5) base = keyColour(texture(uKeys, pObj + 0.5 - normalize(nObj + 1e-6) * uTexel * 0.75).r, base);
  float rim = pow(1.0 - max(dot(nW, viewW), 0.0), 3.0) * (0.25 + 0.5 * uSilhouette);
  vec3 col = (lit(base, nW, viewW, 0.5) + rim) * (1.0 - 0.6 * (1.0 - depthCue(pObj, dir)));
  return vec4(col, 1.0);
}

// ---- 3 shells: every crossing of the iso level, see-through
vec4 marchShells(vec3 cam, vec3 dir, float tNear, float tFar) {
  vec3 viewW = viewToWorld(dir);
  float st = gStep * 0.5;
  float t = tNear + st * (uJitter > 0.5 ? jitterAt() : 0.5);
  float vPrev = sampleS(cam + dir * t + 0.5);
  bool inPrev = vPrev >= uLevel;
  vec4 acc = vec4(0.0);
  int hits = 0;
  for (int s = 1; s < 2 * MAX_STEPS; s++) {
    float tn = t + st;
    if (tn > tFar) break;
    float v = sampleS(cam + dir * tn + 0.5);
    bool inside = v >= uLevel;
    if (inside != inPrev) {
      float f = clamp((uLevel - vPrev) / (v - vPrev), 0.0, 1.0);
      vec3 pc = cam + dir * (t + f * st);
      vec3 nW = normalToWorld(smoothNormalObj(pc + 0.5));
      float rim = pow(1.0 - abs(dot(nW, viewW)), 2.5);
      float a = clamp((0.06 + (0.8 + 0.8 * uSilhouette) * rim) * uDensity, 0.0, 1.0);
      if (dot(nW, viewW) < 0.0) nW = -nW;
      vec3 base = colormap(onRange(uLevel));
      if (uColorBy > 0.5) base = keyColour(texture(uKeys, pc + 0.5).r, base);
      float spec = specularOf(nW, viewW);
      vec3 col = base * (0.7 + 0.6 * rim) * diffuseOf(nW, viewW, 1.0) + spec;
      a = clamp(a + spec * 0.5, 0.0, 1.0);   // a highlight shows even on a faint shell
      col *= depthCue(pc, dir);
      acc.rgb += (1.0 - acc.a) * col * a;
      acc.a += (1.0 - acc.a) * a;
      hits++;
      if (hits >= 12 || acc.a > 0.98) break;
    }
    vPrev = v; inPrev = inside; t = tn;
  }
  return acc;
}

// The volume's picture along one ray (premultiplied alpha): through the whole crop box, or only as far as tStop
// (what lies in front of a point among the data). The samples are the same ones in both cases.
vec4 marchRay(vec3 cam, vec3 dir, float tStop) {
  vec3 inv = 1.0 / dir;
  vec3 t0 = (uCropLo - cam) * inv;
  vec3 t1 = (uCropHi - cam) * inv;
  vec3 tmin3 = min(t0, t1), tmax3 = max(t0, t1);
  float tNear = max(max(max(tmin3.x, tmin3.y), tmin3.z), 0.0);
  float tFar = min(min(tmax3.x, tmax3.y), tmax3.z);
  if (tFar <= tNear) return vec4(0.0);

  // the step: 1 / uRate voxels along this ray (a ray crosses length(dir * D) voxels per unit of t)
  vec3 D = max(floor(1.0 / max(uTexel, vec3(1e-4)) + 0.5), vec3(1.0));
  float voxPerT = max(length(dir * D), 1e-4);
  gStepVox = 1.0 / max(uRate, 0.05);
  gStep = gStepVox / voxPerT;
  if ((tFar - tNear) / gStep > float(MAX_STEPS) - 2.0) {   // a very fine setting: as fine as the loop allows
    gStep = (tFar - tNear) / (float(MAX_STEPS) - 2.0);
    gStepVox = gStep * voxPerT;
  }
  gRefVox = max(D.x, max(D.y, D.z)) / REF_SAMPLES;

  tFar = min(tFar, tStop);
  if (tFar <= tNear) return vec4(0.0);
  if (uMode < 0.5) return marchComposite(cam, dir, tNear, tFar);
  if (uMode < 1.5) return marchMip(cam, dir, tNear, tFar);
  if (uMode < 2.5) return marchIso(cam, dir, tNear, tFar);
  return marchShells(cam, dir, tNear, tFar);
}
`;

export const volumeFragment = /* glsl */ `
${marching}
in vec3 vObj;
in vec3 vCamObj;
void main() {
  vec4 c = marchRay(vCamObj, normalize(vObj - vCamObj), 1e20);
  if (c.a <= 0.0) discard;
  fragColor = c;   // premultiplied alpha
}
`;

// ---- a line among the data (the link from a core's voxel to its table).
// The line's points are given in any space; uWorldToVolume takes them to the volume's box.
export const lineVertex = /* glsl */ `
uniform mat4 uWorldToVolume;
in vec4 aColour;    // the line's colour as shown (not linear) and its opacity
out vec3 vObj;      // this point of the line, the volume's object space
out vec4 vColour;
void main() {
  vObj = (uWorldToVolume * modelMatrix * vec4(position, 1.0)).xyz;
  vColour = aColour;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The ray is the pixel's own (through its centre), not the one through the line's point: so it is exactly the ray
// the volume was drawn with at this pixel, and what is gathered in front of the line is the same picture.
// With F the volume in front of the line and a the line's opacity, the pixel becomes
//   (1 − a) · pixel + a · (F over the line's colour),
// which is the volume drawn with the line inside it: wholly covered where F is opaque, untouched where F is empty.
export const lineFragment = /* glsl */ `
${marching}
uniform mat4 uClipToVolume;   // a point of the picture (−1..1) -> the volume's object space
uniform vec3 uCamVolume;      // the camera, the volume's object space
uniform vec4 uViewport;       // x, y, width, height in pixels
in vec3 vObj;
in vec4 vColour;
void main() {
  vec2 ndc = (gl_FragCoord.xy - uViewport.xy) / uViewport.zw * 2.0 - 1.0;
  vec4 back = uClipToVolume * vec4(ndc, 1.0, 1.0);   // the pixel's point on the far plane
  vec3 dir = normalize(back.xyz / back.w - uCamVolume);
  vec4 front = marchRay(uCamVolume, dir, dot(vObj - uCamVolume, dir));
  fragColor = vec4(front.rgb + (1.0 - front.a) * vColour.rgb, 1.0) * vColour.a;   // premultiplied alpha
}
`;
