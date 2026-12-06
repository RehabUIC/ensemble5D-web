// volumeShader.ts — the ray-marching shader, ported from the Unity viewer's VolumeRaymarch.shader.
// For every pixel a ray goes through the box; along it the 3D texture is read step by step and the
// colours are added front to back. Four styles: 0 Glow, 1 Enhanced, 2 Solid, 3 Surface (see Unity's file).
//
// Coordinates: the box is −0.5..0.5 in object space; texture coordinates are that + 0.5.

export const volumeVertex = /* glsl */ `
out vec3 vObj;      // this point of the box, object space
out vec3 vCamObj;   // the camera, object space
void main() {
  vObj = position;
  vCamObj = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const volumeFragment = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec3 vObj;
in vec3 vCamObj;
out vec4 fragColor;

uniform sampler3D uVolume;
uniform sampler3D uKeys;
uniform float uVMin, uVMax;        // value at colour start / end
uniform float uWinLo, uWinHi;      // value window (±1e9 = off)
uniform float uOpacity, uAlphaCurve, uSteps, uShading, uDepthFade, uJitter;
uniform float uStyle, uLevel;      // style 0..3, solid / surface level
uniform float uValueOpaque;        // 1 = opacity does not follow the value
uniform vec3 uCropLo, uCropHi;     // crop box, object space
uniform vec3 uTexel;               // 1 / (X, Y, Z)
uniform float uColorBy;            // 0 value, 1 run, 2 time
uniform float uKeyMin, uKeyMax;
uniform vec3 uPalette[10];
uniform mat3 uNormalToWorld;       // object normal -> world (correct for a stretched box)
uniform mat3 uObjToWorldDir;       // object direction -> world

// dark blue -> teal -> yellow (the Unity viewer's colormap)
vec3 colormap(float t) {
  vec3 a = vec3(0.10, 0.12, 0.45), b = vec3(0.10, 0.65, 0.65), c = vec3(1.00, 0.90, 0.25);
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0);
}
vec3 keyColour(float key, vec3 fallback) {
  if (key < 0.0) return fallback;
  if (uColorBy < 1.5) return uPalette[int(mod(key + 0.5, 10.0))];
  float u = uKeyMax > uKeyMin ? clamp((key - uKeyMin) / (uKeyMax - uKeyMin), 0.0, 1.0) : 1.0;
  return colormap(u);
}
float colLo() { return uWinLo > -1e8 ? uWinLo : uVMin; }
float colHi() { return uWinHi < 1e8 ? uWinHi : uVMax; }
float windowed(float v) { return (v < uWinLo || v > uWinHi) ? 0.0 : v; }
float sampleV(vec3 uvw) { return windowed(texture(uVolume, uvw).r); }

// smooth tricubic B-spline from 8 trilinear lookups (keeps small objects round)
float sampleS(vec3 uvw) {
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
  float a = mix(sampleV(vec3(h1.x, h0.y, h0.z)), sampleV(vec3(h0.x, h0.y, h0.z)), g0.x);
  float b = mix(sampleV(vec3(h1.x, h1.y, h0.z)), sampleV(vec3(h0.x, h1.y, h0.z)), g0.x);
  float z0 = mix(b, a, g0.y);
  a = mix(sampleV(vec3(h1.x, h0.y, h1.z)), sampleV(vec3(h0.x, h0.y, h1.z)), g0.x);
  b = mix(sampleV(vec3(h1.x, h1.y, h1.z)), sampleV(vec3(h0.x, h1.y, h1.z)), g0.x);
  float z1 = mix(b, a, g0.y);
  return mix(z1, z0, g0.z);
}
vec3 smoothNormalObj(vec3 uvw) {
  vec3 h = max(uTexel, vec3(1e-4)) * 0.75;
  vec3 g = vec3(sampleS(uvw + vec3(h.x, 0, 0)) - sampleS(uvw - vec3(h.x, 0, 0)),
                sampleS(uvw + vec3(0, h.y, 0)) - sampleS(uvw - vec3(0, h.y, 0)),
                sampleS(uvw + vec3(0, 0, h.z)) - sampleS(uvw - vec3(0, 0, h.z))) / h;
  return -g;
}
const vec3 KEY_W = vec3(-0.4467, 0.7444, 0.4963);   // key light, upper left, in front (three.js: +z toward the viewer)
vec3 normalToWorld(vec3 n) { return normalize(uNormalToWorld * n); }
vec3 viewToWorld(vec3 dir) { return -normalize(uObjToWorldDir * dir); }
float jitterAt() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }

vec4 marchGlow(vec3 cam, vec3 dir, float tNear, float tFar) {
  float stepLen = 1.7320508 / uSteps;
  float alphaScale = 192.0 / uSteps;
  vec4 acc = vec4(0.0);
  for (int s = 0; s < 1024; s++) {
    if (float(s) >= uSteps) break;
    float t = tNear + (float(s) + 0.5) * stepLen;
    if (t > tFar) break;
    vec3 p = cam + dir * t + 0.5;
    float v = sampleV(p);
    float n = clamp((v - colLo()) / max(colHi() - colLo(), 1e-6), 0.0, 1.0);
    float a = clamp(mix(n, 0.5 * smoothstep(0.005, 0.03, n), uValueOpaque) * uOpacity * alphaScale * 0.05, 0.0, 1.0);
    vec3 col = colormap(n);
    if (uColorBy > 0.5) col = keyColour(texture(uKeys, p).r, col) * (0.45 + 0.55 * n);
    acc.rgb += (1.0 - acc.a) * col * a;
    acc.a += (1.0 - acc.a) * a;
    if (acc.a > 0.98) break;
  }
  return acc;
}

vec4 marchEnhanced(vec3 cam, vec3 dir, float tNear, float tFar) {
  float stepLen = 1.7320508 / uSteps;
  float stepRatio = 128.0 / uSteps;
  float tStart = tNear + stepLen * jitterAt() * uJitter;
  vec3 keyW = normalize(vec3(-0.45, 0.75, 0.5));
  vec3 viewW = viewToWorld(dir);
  vec3 halfW = normalize(keyW + viewW);
  vec3 h = max(uTexel, vec3(1e-4));
  float range = max(colHi() - colLo(), 1e-6);
  vec4 acc = vec4(0.0);
  for (int s = 0; s < 1024; s++) {
    if (float(s) >= uSteps) break;
    float t = tStart + float(s) * stepLen;
    if (t > tFar) break;
    vec3 pObj = cam + dir * t;
    vec3 p = pObj + 0.5;
    float v = sampleV(p);
    float n = clamp((v - colLo()) / range, 0.0, 1.0);
    float a0 = clamp(mix(pow(n, uAlphaCurve), 0.5 * smoothstep(0.005, 0.03, n), uValueOpaque) * uOpacity * 0.12, 0.0, 1.0);
    float a = 1.0 - pow(1.0 - a0, stepRatio);
    if (a < 0.002) continue;
    vec3 col = colormap(n);
    if (uColorBy > 0.5) col = keyColour(texture(uKeys, p).r, col) * (0.45 + 0.55 * n);
    if (uShading > 0.001) {
      vec3 d = vec3(sampleV(p + vec3(h.x, 0, 0)) - v, sampleV(p + vec3(0, h.y, 0)) - v, sampleV(p + vec3(0, 0, h.z)) - v);
      vec3 gObj = -d / h;
      float strength = clamp(length(d) / range * 6.0, 0.0, 1.0);
      vec3 nW = uNormalToWorld * gObj;
      float len = length(nW);
      if (len > 1e-6) {
        nW /= len;
        if (dot(nW, viewW) < 0.0) nW = -nW;
        float diff = 0.35 + 0.5 * max(dot(nW, keyW), 0.0) + 0.3 * max(dot(nW, viewW), 0.0);
        float spec = pow(max(dot(nW, halfW), 0.0), 24.0) * 0.35;
        col = mix(col, col * diff + spec, uShading * strength);
      }
    }
    float depth01 = clamp(0.5 + dot(pObj, dir) / 1.7320508, 0.0, 1.0);
    col *= 1.0 - uDepthFade * depth01;
    acc.rgb += (1.0 - acc.a) * col * a;
    acc.a += (1.0 - acc.a) * a;
    if (acc.a > 0.98) break;
  }
  return acc;
}

vec4 marchSolid(vec3 cam, vec3 dir, float tNear, float tFar) {
  float steps = max(uSteps, 1.0) * 2.0;
  float stepLen = 1.7320508 / steps;
  float t = tNear + stepLen * jitterAt() * uJitter;
  vec3 viewW = viewToWorld(dir);
  vec3 halfW = normalize(KEY_W + viewW);
  float tOut = t, tIn = t;
  bool hit = sampleS(cam + dir * t + 0.5) >= uLevel;
  for (int s = 1; s < 2048; s++) {
    if (hit || float(s) >= steps) break;
    float tn = t + stepLen;
    if (tn > tFar) break;
    if (sampleS(cam + dir * tn + 0.5) >= uLevel) { hit = true; tOut = t; tIn = tn; }
    t = tn;
  }
  if (!hit) return vec4(0.0);
  for (int b = 0; b < 6; b++) {
    float tm = 0.5 * (tOut + tIn);
    if (sampleS(cam + dir * tm + 0.5) >= uLevel) tIn = tm; else tOut = tm;
  }
  vec3 pObj = cam + dir * tIn;
  vec3 nW = normalToWorld(smoothNormalObj(pObj + 0.5));
  if (dot(nW, viewW) < 0.0) nW = -nW;
  float diff = 0.22 + 0.62 * max(dot(nW, KEY_W), 0.0) + 0.22 * max(dot(nW, viewW), 0.0);
  float spec = pow(max(dot(nW, halfW), 0.0), 32.0) * 0.45;
  float rim = pow(1.0 - max(dot(nW, viewW), 0.0), 3.0) * 0.25;
  vec3 base = colormap(0.92);
  if (uColorBy > 0.5) base = keyColour(texture(uKeys, pObj + 0.5 - normalize(smoothNormalObj(pObj + 0.5) + 1e-6) * uTexel * 0.75).r, base);
  vec3 col = base * diff + spec + rim;
  float depth01 = clamp(0.5 + dot(pObj, dir) / 1.7320508, 0.0, 1.0);
  col *= 1.0 - uDepthFade * 0.6 * depth01;
  return vec4(col, 1.0);
}

vec4 marchSurface(vec3 cam, vec3 dir, float tNear, float tFar) {
  float steps = max(uSteps, 1.0) * 1.5;
  float stepLen = 1.7320508 / steps;
  vec3 viewW = viewToWorld(dir);
  vec3 halfW = normalize(KEY_W + viewW);
  float t = tNear + stepLen * jitterAt() * uJitter;
  float vPrev = sampleS(cam + dir * t + 0.5);
  bool inPrev = vPrev >= uLevel;
  vec4 acc = vec4(0.0);
  int hits = 0;
  for (int s = 1; s < 2048; s++) {
    if (float(s) >= steps) break;
    float tn = t + stepLen;
    if (tn > tFar) break;
    float v = sampleS(cam + dir * tn + 0.5);
    bool inside = v >= uLevel;
    if (inside != inPrev) {
      float f = clamp((uLevel - vPrev) / (v - vPrev), 0.0, 1.0);
      vec3 pc = cam + dir * (t + f * stepLen);
      vec3 nW = normalToWorld(smoothNormalObj(pc + 0.5));
      float facing = abs(dot(nW, viewW));
      float rim = pow(1.0 - facing, 2.5);
      float a = clamp((0.06 + 0.8 * rim) * uOpacity, 0.0, 1.0);
      if (dot(nW, viewW) < 0.0) nW = -nW;
      float spec = pow(max(dot(nW, halfW), 0.0), 40.0) * 0.6;
      float lightK = 0.55 + 0.45 * max(dot(nW, KEY_W), 0.0);
      vec3 base = colormap(0.95);
      if (uColorBy > 0.5) base = keyColour(texture(uKeys, pc + 0.5).r, base);
      vec3 col = base * lightK * (0.7 + 0.6 * rim) + spec;
      float depth01 = clamp(0.5 + dot(pc, dir) / 1.7320508, 0.0, 1.0);
      col *= 1.0 - uDepthFade * depth01;
      a = clamp(a + spec * 0.5, 0.0, 1.0);
      acc.rgb += (1.0 - acc.a) * col * a;
      acc.a += (1.0 - acc.a) * a;
      hits++;
      if (hits >= 12 || acc.a > 0.98) break;
    }
    vPrev = v; inPrev = inside; t = tn;
  }
  return acc;
}

void main() {
  vec3 cam = vCamObj;
  vec3 dir = normalize(vObj - cam);
  vec3 inv = 1.0 / dir;
  vec3 t0 = (uCropLo - cam) * inv;
  vec3 t1 = (uCropHi - cam) * inv;
  vec3 tmin3 = min(t0, t1), tmax3 = max(t0, t1);
  float tNear = max(max(max(tmin3.x, tmin3.y), tmin3.z), 0.0);
  float tFar = min(min(tmax3.x, tmax3.y), tmax3.z);
  if (tFar <= tNear) discard;
  vec4 c;
  if (uStyle < 0.5) c = marchGlow(cam, dir, tNear, tFar);
  else if (uStyle < 1.5) c = marchEnhanced(cam, dir, tNear, tFar);
  else if (uStyle < 2.5) c = marchSolid(cam, dir, tNear, tFar);
  else c = marchSurface(cam, dir, tNear, tFar);
  if (c.a <= 0.0) discard;
  fragColor = c;   // premultiplied alpha
}
`;
