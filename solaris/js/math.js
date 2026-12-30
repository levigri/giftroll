// =============================================================================
// SOLARIS — Math, Noise, Shared Gerstner Waves & Atmospheric Color Model
// =============================================================================

export const WORLD_SIZE = 160;
export const WORLD_HALF = WORLD_SIZE * 0.5;
export const GRID_RES = 96; // 96x96 = 9216 verts (< 65535 UNSIGNED_SHORT limit)

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp3(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

// Seeded PRNG (Mulberry32)
export function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Vector3 helpers
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  }
};

// Column-major 4x4 Matrix helpers for WebGL
export const m4 = {
  identity() {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  },
  perspective(fovRad, aspect, near, far) {
    const f = 1 / Math.tan(fovRad * 0.5);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0
    ]);
  },
  lookAt(eye, target, up) {
    const z = v3.norm(v3.sub(eye, target));
    const x = v3.norm(v3.cross(up, z));
    const y = v3.cross(z, x);
    return new Float32Array([
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -v3.dot(x, eye), -v3.dot(y, eye), -v3.dot(z, eye), 1
    ]);
  },
  multiply(a, b, out = new Float32Array(16)) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    for (let i = 0; i < 4; i++) {
      const b0 = b[i * 4], b1 = b[i * 4 + 1], b2 = b[i * 4 + 2], b3 = b[i * 4 + 3];
      out[i * 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    }
    return out;
  },
  composeTRS(pos, yaw, pitch, roll, scale) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const sx = Array.isArray(scale) ? scale[0] : scale;
    const syS = Array.isArray(scale) ? scale[1] : scale;
    const sz = Array.isArray(scale) ? scale[2] : scale;

    // Y * X * Z rotation order
    const r00 = cy * cr + sy * sp * sr;
    const r01 = sr * cp;
    const r02 = -sy * cr + cy * sp * sr;
    const r10 = -cy * sr + sy * sp * cr;
    const r11 = cr * cp;
    const r12 = sr * sy + cy * sp * cr;
    const r20 = sy * cp;
    const r21 = -sp;
    const r22 = cy * cp;

    return new Float32Array([
      r00 * sx, r01 * sx, r02 * sx, 0,
      r10 * syS, r11 * syS, r12 * syS, 0,
      r20 * sz, r21 * sz, r22 * sz, 0,
      pos[0], pos[1], pos[2], 1
    ]);
  },
  invert(m) {
    const out = new Float32Array(16);
    const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
    const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
    const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
    const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return m4.identity();
    det = 1 / det;
    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return out;
  },
  transformVec4(m, v) {
    return [
      m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12] * v[3],
      m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13] * v[3],
      m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14] * v[3],
      m[3] * v[0] + m[7] * v[1] + m[11] * v[2] + m[15] * v[3]
    ];
  }
};

// Seeded 2D value noise & fBM
export class Noise2D {
  constructor(seed = 1337) {
    this.seed = seed | 0;
  }
  hash(ix, iy) {
    let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(this.seed, 1442695041)) | 0;
    n = (n ^ (n >>> 13)) | 0;
    n = Math.imul(n, 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  value(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = this.hash(ix, iy);
    const b = this.hash(ix + 1, iy);
    const c = this.hash(ix, iy + 1);
    const d = this.hash(ix + 1, iy + 1);
    return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
  }
  fbm(x, y, octaves = 5) {
    let v = 0, amp = 0.5, freq = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      v += amp * this.value(x * freq, y * freq);
      norm += amp;
      const nx = x * 0.8 - y * 0.6;
      const ny = x * 0.6 + y * 0.8;
      x = nx + 11.7;
      y = ny + 5.3;
      freq *= 2.03;
      amp *= 0.5;
    }
    return v / norm;
  }
  ridged(x, y, octaves = 4) {
    let v = 0, amp = 0.5, freq = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      const n = 1 - Math.abs(this.value(x * freq, y * freq) * 2 - 1);
      v += amp * n * n;
      norm += amp;
      freq *= 2.08;
      amp *= 0.5;
    }
    return v / norm;
  }
}

// Shared ocean waves (matched 1:1 with GLSL in js/shaders.js)
export const WAVES = [
  { dx: 0.86, dz: 0.51, freq: 0.17, amp: 0.44, speed: 1.35 },
  { dx: -0.45, dz: 0.89, freq: 0.25, amp: 0.30, speed: 1.85 },
  { dx: 0.28, dz: -0.96, freq: 0.41, amp: 0.17, speed: 2.35 },
  { dx: -0.92, dz: -0.39, freq: 0.66, amp: 0.09, speed: 2.95 }
];

export function evalWaveHeight(x, z, time, scale = 1.0) {
  let h = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    const phase = (x * w.dx + z * w.dz) * w.freq + time * w.speed;
    h += Math.sin(phase) * w.amp;
  }
  return h * scale;
}

export function evalWaveNormal(x, z, time, scale = 1.0) {
  let gx = 0, gz = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    const phase = (x * w.dx + z * w.dz) * w.freq + time * w.speed;
    const d = Math.cos(phase) * w.amp * w.freq * scale;
    gx += d * w.dx;
    gz += d * w.dz;
  }
  return v3.norm([-gx, 1, -gz]);
}

// Smooth 24h atmospheric lighting keyframes (rich saturated cinema grading)
const SKY_KEYS = [
  { t: 0.0,  zenith: [0.008, 0.016, 0.055], horizon: [0.025, 0.062, 0.145], sunCol: [0.42, 0.54, 0.86], ambSky: [0.08, 0.14, 0.28], ambGnd: [0.025, 0.038, 0.075], fog: [0.022, 0.055, 0.130], stars: 1.0, lamp: 1.0, sunInt: 0.24 },
  { t: 5.4,  zenith: [0.045, 0.065, 0.20],  horizon: [0.58, 0.30, 0.38],    sunCol: [1.0, 0.54, 0.34],  ambSky: [0.22, 0.18, 0.34], ambGnd: [0.08, 0.06, 0.09],   fog: [0.36, 0.22, 0.30], stars: 0.52, lamp: 0.90, sunInt: 0.62 },
  { t: 7.4,  zenith: [0.10, 0.36, 0.78],    horizon: [0.92, 0.66, 0.46],    sunCol: [1.0, 0.80, 0.55],  ambSky: [0.34, 0.42, 0.60], ambGnd: [0.15, 0.14, 0.12],   fog: [0.64, 0.60, 0.58], stars: 0.0, lamp: 0.22, sunInt: 1.05 },
  { t: 12.2, zenith: [0.06, 0.32, 0.78],    horizon: [0.42, 0.72, 0.92],    sunCol: [1.0, 0.97, 0.88],  ambSky: [0.40, 0.54, 0.76], ambGnd: [0.16, 0.22, 0.16],   fog: [0.40, 0.68, 0.88], stars: 0.0, lamp: 0.0, sunInt: 1.28 },
  { t: 17.2, zenith: [0.10, 0.24, 0.62],    horizon: [0.96, 0.52, 0.30],    sunCol: [1.0, 0.62, 0.32],  ambSky: [0.34, 0.32, 0.48], ambGnd: [0.15, 0.10, 0.08],   fog: [0.68, 0.44, 0.34], stars: 0.12, lamp: 0.55, sunInt: 1.05 },
  { t: 19.6, zenith: [0.035, 0.055, 0.20],  horizon: [0.58, 0.22, 0.42],    sunCol: [0.98, 0.38, 0.44], ambSky: [0.15, 0.14, 0.30], ambGnd: [0.06, 0.05, 0.09],   fog: [0.24, 0.14, 0.26], stars: 0.76, lamp: 1.0, sunInt: 0.46 },
  { t: 21.8, zenith: [0.010, 0.020, 0.070], horizon: [0.028, 0.072, 0.165], sunCol: [0.44, 0.56, 0.86], ambSky: [0.08, 0.14, 0.28], ambGnd: [0.03, 0.04, 0.08],   fog: [0.025, 0.062, 0.145], stars: 1.0, lamp: 1.0, sunInt: 0.25 },
  { t: 24.0, zenith: [0.008, 0.016, 0.055], horizon: [0.025, 0.062, 0.145], sunCol: [0.42, 0.54, 0.86], ambSky: [0.08, 0.14, 0.28], ambGnd: [0.025, 0.038, 0.075], fog: [0.022, 0.055, 0.130], stars: 1.0, lamp: 1.0, sunInt: 0.24 }
];

export function evaluateAtmosphere(hour, weather = "clear", biome = null) {
  const h = ((hour % 24) + 24) % 24;
  let k0 = SKY_KEYS[0], k1 = SKY_KEYS[1];
  for (let i = 0; i < SKY_KEYS.length - 1; i++) {
    if (h >= SKY_KEYS[i].t && h <= SKY_KEYS[i + 1].t) {
      k0 = SKY_KEYS[i];
      k1 = SKY_KEYS[i + 1];
      break;
    }
  }
  const t = smoothstep(k0.t, k1.t, h);

  // Sun angle rises at 6:00, peaks at 12:30, sets at 19:00
  const sunAngle = ((h - 6.0) / 13.0) * Math.PI;
  const sunElev = Math.sin(sunAngle);
  const sunHoriz = Math.cos(sunAngle);
  const rawSun = v3.norm([sunHoriz * 0.88, Math.max(sunElev, -0.35), 0.48]);

  // Moon opposite-ish at night
  const isNight = sunElev < 0.02;
  const lightDir = isNight ? v3.norm([-rawSun[0] * 0.8, Math.max(0.32, -sunElev + 0.2), -0.45]) : rawSun;

  let zenith = lerp3(k0.zenith, k1.zenith, t);
  let horizon = lerp3(k0.horizon, k1.horizon, t);
  let fog = lerp3(k0.fog, k1.fog, t);
  let sunCol = lerp3(k0.sunCol, k1.sunCol, t);
  let ambSky = lerp3(k0.ambSky, k1.ambSky, t);
  let ambGnd = lerp3(k0.ambGnd, k1.ambGnd, t);
  let stars = lerp(k0.stars, k1.stars, t);
  let lamp = lerp(k0.lamp, k1.lamp, t);
  let sunInt = lerp(k0.sunInt, k1.sunInt, t);
  let fogDensity = 0.0026;
  let cloudCover = 0.42;

  // Biome atmosphere tint
  if (biome && biome.skyTint) {
    zenith = lerp3(zenith, biome.skyTint, 0.22);
    horizon = lerp3(horizon, biome.horizonTint || biome.skyTint, 0.18);
  }

  // Weather grading
  if (weather === "fog") {
    fogDensity = 0.0072;
    cloudCover = 0.66;
    sunInt *= 0.76;
    horizon = lerp3(horizon, fog, 0.38);
    stars *= 0.3;
  } else if (weather === "storm") {
    fogDensity = 0.0068;
    cloudCover = 0.88;
    zenith = lerp3(zenith, [0.06, 0.08, 0.13], 0.72);
    horizon = lerp3(horizon, [0.14, 0.18, 0.25], 0.65);
    fog = lerp3(fog, [0.12, 0.16, 0.23], 0.68);
    sunInt *= 0.44;
    stars *= 0.08;
    lamp = Math.max(lamp, 0.85);
  } else if (weather === "sakura") {
    cloudCover = 0.32;
    fogDensity = 0.0029;
    horizon = lerp3(horizon, [0.98, 0.72, 0.82], 0.16);
  }

  return {
    sunDir: rawSun,
    lightDir,
    isNight,
    sunElev,
    zenith,
    horizon,
    sunCol,
    ambSky,
    ambGnd,
    fog,
    stars,
    lamp,
    sunInt,
    fogDensity,
    cloudCover,
    aurora: clamp(stars * (biome && biome.auroraBoost ? 1.0 : 0.72), 0, 1)
  };
}
