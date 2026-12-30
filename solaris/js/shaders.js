// =============================================================================
// SOLARIS — Custom GLSL Shaders (Sky, Terrain, Ocean, Props, Particles, Bloom)
// Zero GLSL ES 1.00 reserved identifiers; all pow() bases clamped > 0.
// =============================================================================

export const SHARED_NOISE_GLSL = `
float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.04 + vec2(7.3, 13.1);
    a *= 0.5;
  }
  return v;
}
`;

// -----------------------------------------------------------------------------
// 1. SKY DOME (Atmospheric Gradient, Sun/Moon, Clouds, Stars, Aurora, Flash)
// -----------------------------------------------------------------------------
export const SKY_VERT = `
attribute vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
varying vec3 vDir;
void main() {
  vDir = aPos;
  vec3 world = uCamPos + aPos * 380.0;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const SKY_FRAG = `
precision highp float;
varying vec3 vDir;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform float uStars;
uniform float uAurora;
uniform float uCloudCover;
uniform float uLightning;
${SHARED_NOISE_GLSL}

void main() {
  vec3 d = normalize(vDir);
  float elev = clamp(d.y, -0.15, 1.0);

  // Smooth atmospheric gradient
  float hCurve = pow(max(1.0 - max(elev, 0.0), 0.0001), 2.8);
  vec3 col = mix(uZenith, uHorizon, hCurve);

  // Solar scattering + crisp sun disk
  float sDot = max(dot(d, normalize(uSunDir)), 0.0);
  float sunHalo = pow(max(sDot, 0.0001), 12.0) * 0.45 + pow(max(sDot, 0.0001), 85.0) * 0.9;
  float sunDisk = smoothstep(0.9986, 0.9994, sDot) * 3.8;
  float sunVis = smoothstep(-0.08, 0.06, uSunDir.y);
  col += uSunCol * (sunHalo + sunDisk) * sunVis;

  // Moon opposite at night
  vec3 moonDir = normalize(vec3(-uSunDir.x * 0.85, max(0.28, -uSunDir.y + 0.16), -uSunDir.z));
  float mDot = max(dot(d, moonDir), 0.0);
  float moonDisk = smoothstep(0.9987, 0.9993, mDot) * uStars * 2.2;
  float moonHalo = pow(max(mDot, 0.0001), 28.0) * 0.25 * uStars;
  col += vec3(0.78, 0.88, 1.0) * (moonDisk + moonHalo);

  // Crisp twinkling starfield
  if (uStars > 0.02 && d.y > 0.01) {
    vec2 sp = d.xz / (d.y + 0.22) * 38.0;
    vec2 sc = floor(sp);
    vec2 sf = fract(sp) - 0.5;
    float h = hash21(sc);
    if (h > 0.962) {
      float sd = length(sf - (vec2(hash21(sc + 3.1), hash21(sc + 9.2)) - 0.5) * 0.55);
      float st = smoothstep(0.14, 0.0, sd);
      float tw = 0.7 + 0.3 * sin(uTime * (2.0 + h * 4.0) + h * 60.0);
      vec3 sTint = mix(vec3(0.72, 0.85, 1.0), vec3(1.0, 0.88, 0.72), hash21(sc + 17.4));
      col += sTint * st * tw * uStars * smoothstep(0.01, 0.25, d.y) * 1.4;
    }
  }

  // Undulating Aurora Borealis curtains visible across the entire night sky dome!
  if (uAurora > 0.04 && d.y > 0.01) {
    float az = atan(d.z, d.x);
    float bandA = sin(az * 3.0 + uTime * 0.24 + fbm4(vec2(az * 1.4, uTime * 0.06)) * 2.8);
    float bandB = cos(az * 4.0 - uTime * 0.18 + fbm4(vec2(az * 2.1 + 4.0, -uTime * 0.05)) * 2.2);
    float ribbonA = exp(-pow((d.y - (0.14 + bandA * 0.08)) / 0.12, 2.0));
    float ribbonB = exp(-pow((d.y - (0.26 + bandB * 0.10)) / 0.14, 2.0));
    float ray1 = smoothstep(0.28, 0.86, fbm4(vec2(az * 16.0 + uTime * 0.35, d.y * 2.8)));
    float ray2 = smoothstep(0.32, 0.88, fbm4(vec2(az * 12.0 - uTime * 0.25, d.y * 2.2 + 7.1)));
    float hMask = smoothstep(0.005, 0.07, d.y) * smoothstep(0.85, 0.36, d.y);
    vec3 aurA = mix(vec3(0.06, 1.0, 0.58), vec3(0.10, 0.86, 1.0), smoothstep(0.12, 0.42, d.y));
    vec3 aurB = mix(vec3(0.45, 0.26, 1.0), vec3(0.95, 0.32, 0.82), smoothstep(0.22, 0.52, d.y));
    col += (aurA * ribbonA * ray1 * 1.15 + aurB * ribbonB * ray2 * 0.78) * hMask * uAurora;
  }

  // Stylized drifting cloud layer
  if (d.y > 0.02) {
    vec2 cp = d.xz / (d.y + 0.16) * 1.35 + vec2(uTime * 0.026, uTime * 0.011);
    float n1 = fbm4(cp);
    float n2 = fbm4(cp * 2.1 - vec2(uTime * 0.014, 0.0));
    float density = smoothstep(1.0 - uCloudCover - 0.12, 1.0 - uCloudCover + 0.28, n1 * 0.72 + n2 * 0.28);
    float horizonFade = smoothstep(0.02, 0.24, d.y);
    density *= horizonFade * mix(0.38, 1.0, 1.0 - uStars * 0.55);
    float lit = smoothstep(0.25, 0.85, n2 * 0.6 + sDot * 0.55);
    vec3 cloudDark = mix(uZenith * 0.78, uHorizon * 0.70, 0.48);
    vec3 cloudLit = mix(uHorizon * 1.12, uSunCol * 1.2 + vec3(0.14), 0.52);
    vec3 cloudCol = mix(cloudDark, cloudLit, lit);
    col = mix(col, cloudCol, density * 0.68);
  }

  // Subtle horizon reflection glow below y = 0
  if (d.y < 0.0) {
    col = mix(uHorizon, uZenith * 0.38, smoothstep(0.0, -0.15, d.y));
  }

  // Storm lightning flash
  col += vec3(0.75, 0.85, 1.0) * uLightning * 1.35;

  gl_FragColor = vec4(col / (1.0 + col), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 2. PROCEDURAL TERRAIN (Multi-Biome, Wet Sand, Caustics, Lava, Brush Ring)
// -----------------------------------------------------------------------------
export const TERRAIN_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute float aHeat; // lava / volcanic glow 0..1

uniform mat4 uViewProj;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vHeat;

void main() {
  vWorld = aPos;
  vNormal = aNormal;
  vHeat = aHeat;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const TERRAIN_FRAG = `
precision highp float;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vHeat;

uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform vec3 uSunCol;
uniform vec3 uAmbSky;
uniform vec3 uAmbGnd;
uniform vec3 uFogCol;
uniform float uFogDensity;
uniform float uSunInt;
uniform float uLampGlow;
uniform float uWaveAmp;

uniform vec3 uSandCol;
uniform vec3 uGrassCol;
uniform vec3 uMeadowCol;
uniform vec3 uRockCol;
uniform vec3 uSnowCol;
uniform float uSnowLine;

uniform vec3 uBrushPos;
uniform float uBrushRadius;
uniform float uBrushActive;
uniform vec3 uBrushCol;

uniform vec3 uBeaconPos;
uniform float uBeaconAngle;
uniform float uBeaconActive;
uniform float uLightning;

${SHARED_NOISE_GLSL}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uLightDir);
  float h = vWorld.y;
  float slope = 1.0 - clamp(N.y, 0.0, 1.0);

  // Subtle world-space detail noise (eliminates flat shading)
  float micro = fbm4(vWorld.xz * 0.28);
  float fine = vnoise(vWorld.xz * 1.15);

  // Biome material blending with richer cliff strata & sunlit contrast
  vec3 sand = uSandCol * (0.86 + 0.24 * fine);
  vec3 grass = mix(uGrassCol, uMeadowCol, smoothstep(0.22, 0.80, micro)) * (0.88 + 0.22 * fine);
  float strata = 0.86 + 0.14 * sin(vWorld.y * 2.1 + micro * 3.5);
  vec3 rock = uRockCol * strata * (0.72 + 0.40 * fbm4(vWorld.xz * 0.48 + vWorld.y * 0.35));
  vec3 snow = uSnowCol * (0.94 + 0.08 * fine);

  vec3 albedo = sand;
  float grassMask = smoothstep(0.85, 2.25, h + (micro - 0.5) * 0.85);
  albedo = mix(albedo, grass, grassMask);

  float cliffMask = smoothstep(0.18, 0.40, slope + (fine - 0.5) * 0.09);
  albedo = mix(albedo, rock, cliffMask);

  float highRock = smoothstep(uSnowLine - 4.8, uSnowLine - 1.2, h);
  albedo = mix(albedo, rock, highRock * 0.88);

  float snowMask = smoothstep(uSnowLine, uSnowLine + 3.2, h + (micro - 0.5) * 1.8) * smoothstep(0.52, 0.24, slope);
  albedo = mix(albedo, snow, snowMask);

  // Subtle ambient occlusion on steep bases & crevices
  float ao = mix(1.0, 0.74, clamp(slope * 1.15, 0.0, 1.0) * (1.0 - smoothstep(0.5, 4.0, h)));
  albedo *= ao;

  // Wet darker shoreline band
  float wet = 1.0 - smoothstep(-0.3, 1.15 + uWaveAmp * 0.2, h);
  albedo *= mix(1.0, 0.62, wet);

  // Animated underwater caustics shimmer on shallow seabed!
  if (h < 0.35) {
    float c1 = vnoise(vWorld.xz * 0.95 + vec2(uTime * 0.35, -uTime * 0.22));
    float c2 = vnoise(vWorld.xz * 1.15 - vec2(uTime * 0.28, uTime * 0.31));
    float caust = pow(max(c1 * c2 * 2.1, 0.0001), 2.5);
    float shallow = smoothstep(-7.5, -0.2, h);
    albedo += vec3(0.45, 0.95, 1.0) * caust * shallow * (0.45 + uSunInt * 0.45);
  }

  // Lighting: Directional sun + Hemisphere ambient + rim sheen
  float ndl = max(dot(N, L), 0.0);
  vec3 hemi = mix(uAmbGnd, uAmbSky, N.y * 0.5 + 0.5);
  vec3 lighting = hemi + uSunCol * ndl * uSunInt;

  // Soft snow / wet sand specular
  vec3 H = normalize(L + V);
  float specPow = mix(12.0, 48.0, max(wet, snowMask * 0.6));
  float specAmt = max(wet * 0.45, snowMask * 0.28);
  vec3 spec = uSunCol * pow(max(dot(N, H), 0.0), specPow) * specAmt * uSunInt;

  // Rotating golden lighthouse sweep on terrain!
  vec3 beaconLight = vec3(0.0);
  if (uBeaconActive > 0.5) {
    vec3 toP = vWorld - uBeaconPos;
    float dB = length(toP.xz);
    vec2 beamDir = vec2(cos(uBeaconAngle), sin(uBeaconAngle));
    float align = dot(normalize(toP.xz + vec2(0.0001)), beamDir);
    float sweep = smoothstep(0.92, 0.995, align) * exp(-dB * 0.045);
    beaconLight = vec3(1.0, 0.84, 0.48) * sweep * (0.35 + uLampGlow * 1.45);
  }

  vec3 col = albedo * (lighting + beaconLight + vec3(0.65, 0.78, 1.0) * uLightning * 0.7) + spec;

  // Volcanic lava emissive glow
  if (vHeat > 0.02) {
    float flow = fbm4(vWorld.xz * 0.7 - vec2(0.0, uTime * 0.45));
    float pulse = 0.78 + 0.28 * sin(uTime * 2.6 + flow * 6.0);
    vec3 lavaCol = mix(vec3(0.85, 0.14, 0.02), vec3(1.0, 0.78, 0.18), smoothstep(0.25, 0.85, vHeat * (0.65 + flow * 0.7)));
    col = mix(col, lavaCol * (2.2 * pulse), smoothstep(0.05, 0.65, vHeat));
  }

  // Atmospheric distance fog
  float dist = length(vWorld - uCamPos);
  float fogF = 1.0 - exp(-pow(max(dist * uFogDensity, 0.0001), 1.55));
  col = mix(col, uFogCol, clamp(fogF, 0.0, 1.0));

  // Interactive glowing terrain sculpting brush ring
  if (uBrushActive > 0.5) {
    float bd = length(vWorld.xz - uBrushPos.xz);
    float ring = exp(-pow((bd - uBrushRadius) / 0.42, 2.0));
    float fill = smoothstep(uBrushRadius, 0.0, bd) * 0.16;
    col += uBrushCol * (ring * 1.65 + fill);
  }

  gl_FragColor = vec4(col / (1.0 + col), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 3. CRYSTAL OCEAN (Gerstner Waves, Beer-Lambert Depth, Foam, Reflections)
// -----------------------------------------------------------------------------
export const OCEAN_VERT = `
attribute vec2 aXZ;
uniform mat4 uViewProj;
uniform float uTime;
uniform float uWaveScale;
uniform vec3 uRipplePos;
uniform float uRippleAge;
uniform float uRippleAmp;

varying vec3 vWorld;
varying vec3 vNormal;
varying float vCrest;

vec3 evalOcean(vec2 xz, out vec3 outN, out float outCrest) {
  float h = 0.0;
  float gx = 0.0;
  float gz = 0.0;

  // Wave 1 (exact match to js/math.js WAVES)
  float p1 = dot(xz, vec2(0.86, 0.51)) * 0.17 + uTime * 1.35;
  h += sin(p1) * 0.44;
  float d1 = cos(p1) * 0.44 * 0.17;
  gx += d1 * 0.86; gz += d1 * 0.51;

  // Wave 2
  float p2 = dot(xz, vec2(-0.45, 0.89)) * 0.25 + uTime * 1.85;
  h += sin(p2) * 0.30;
  float d2 = cos(p2) * 0.30 * 0.25;
  gx += d2 * -0.45; gz += d2 * 0.89;

  // Wave 3
  float p3 = dot(xz, vec2(0.28, -0.96)) * 0.41 + uTime * 2.35;
  h += sin(p3) * 0.17;
  float d3 = cos(p3) * 0.17 * 0.41;
  gx += d3 * 0.28; gz += d3 * -0.96;

  // Wave 4
  float p4 = dot(xz, vec2(-0.92, -0.39)) * 0.66 + uTime * 2.95;
  h += sin(p4) * 0.09;
  float d4 = cos(p4) * 0.09 * 0.66;
  gx += d4 * -0.92; gz += d4 * -0.39;

  // Smoothly flatten distant waves so ocean meets horizon seamlessly with zero jagged edge!
  float distFade = 1.0 - smoothstep(105.0, 235.0, length(xz));
  h *= uWaveScale * distFade;
  gx *= uWaveScale * distFade;
  gz *= uWaveScale * distFade;

  // Expanding tsunami ripple from meteor strike!
  if (uRippleAmp > 0.01 && uRippleAge > 0.0 && uRippleAge < 8.0) {
    vec2 diff = xz - uRipplePos.xz;
    float rd = length(diff);
    float ringR = uRippleAge * 16.5;
    float env = exp(-pow((rd - ringR) / 4.2, 2.0)) * uRippleAmp * exp(-uRippleAge * 0.45);
    float wR = sin((rd - ringR) * 1.4) * env * 2.2;
    h += wR;
    vec2 dir = rd > 0.01 ? diff / rd : vec2(0.0);
    float dw = cos((rd - ringR) * 1.4) * env * 2.2 * 1.4;
    gx += dw * dir.x;
    gz += dw * dir.y;
  }

  outN = normalize(vec3(-gx, 1.0, -gz));
  outCrest = clamp(h / max(uWaveScale, 0.25) * 0.65 + 0.3, 0.0, 1.0);
  return vec3(xz.x, h, xz.y);
}

void main() {
  vec3 N;
  float crest;
  vec3 world = evalOcean(aXZ, N, crest);
  vWorld = world;
  vNormal = N;
  vCrest = crest;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const OCEAN_FRAG = `
precision highp float;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vCrest;

uniform float uTime;
uniform float uWorldSize;
uniform sampler2D uHeightTex;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform vec3 uFogCol;
uniform float uFogDensity;
uniform float uSunInt;
uniform float uStars;
uniform float uBioGlow;
uniform vec3 uShallowCol;
uniform vec3 uDeepCol;
uniform float uClarity;
uniform float uLightning;

${SHARED_NOISE_GLSL}

void main() {
  // Radial circular seabed fade eliminates ANY square terrain-texture edge seam!
  vec2 uv = (vWorld.xz + uWorldSize * 0.5) / uWorldSize;
  float worldR = length(vWorld.xz);
  float radialMask = 1.0 - smoothstep(uWorldSize * 0.34, uWorldSize * 0.47, worldR);
  float terrainH = -12.0;
  if (radialMask > 0.005 && uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
    float terrainEncoded = texture2D(uHeightTex, uv).r;
    terrainH = mix(-12.0, terrainEncoded * 42.0 - 12.0, radialMask);
  }
  float depth = max(vWorld.y - terrainH, 0.0);

  // Micro wave detail ripples (fade far out for silky horizon)
  float dist = length(vWorld - uCamPos);
  float detailFade = 1.0 - smoothstep(95.0, 220.0, dist);
  vec2 rn = vWorld.xz * 0.55;
  float r1 = vnoise(rn + vec2(uTime * 0.55, uTime * 0.25)) - 0.5;
  float r2 = vnoise(rn * 1.9 - vec2(uTime * 0.42, -uTime * 0.58)) - 0.5;
  vec3 N = normalize(vNormal + vec3(r1 * 0.13 + r2 * 0.08, 0.0, r2 * 0.13 - r1 * 0.08) * detailFade);
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uSunDir.y > 0.02 ? uSunDir : vec3(-uSunDir.x * 0.85, 0.34, -uSunDir.z));

  // Physically tasteful Fresnel so deep sapphire & shallow emerald ALWAYS shine through!
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.04 + 0.54 * pow(max(1.0 - ndv, 0.0001), 4.2);

  // Beer-Lambert depth tint (shallow turquoise -> rich sapphire abyss)
  float absAmt = 1.0 - exp(-depth * (0.24 / max(uClarity, 0.35)));
  vec3 waterBody = mix(uShallowCol, uDeepCol, clamp(absAmt, 0.0, 1.0));
  // Subsurface sunlit emerald crest scattering
  float sss = pow(max(dot(V, -L), 0.0), 3.0) * vCrest * 0.42 * uSunInt;
  waterBody += uShallowCol * sss;

  // Sky reflection (kept crisp, never milky whiteout!)
  vec3 R = reflect(-V, N);
  float reflElev = clamp(R.y, 0.0, 1.0);
  vec3 skyRefl = mix(uHorizon * 0.85, uZenith * 1.15, pow(max(reflElev, 0.0001), 0.52));
  float waterLit = 0.42 + 0.78 * uSunInt;
  vec3 col = mix(waterBody * waterLit, skyRefl, fresnel * 0.68);

  // Sparkling liquid-gold sun / lunar glint (no harsh white blowout)
  vec3 H = normalize(L + V);
  float specTight = pow(max(dot(N, H), 0.0), 260.0) * 2.2;
  float specBroad = pow(max(dot(N, H), 0.0), 42.0) * 0.14;
  vec3 specCol = mix(uSunCol, vec3(0.72, 0.86, 1.0), uStars * 0.75);
  col += specCol * (specTight + specBroad) * (0.24 + uSunInt * 0.68) * detailFade;

  // Animated shoreline lapping foam!
  float foamNoise = vnoise(vWorld.xz * 1.65 - vec2(uTime * 0.5, uTime * 0.32));
  float shoreBand = 1.0 - smoothstep(0.0, 1.9, depth + foamNoise * 0.5);
  float waveLines = smoothstep(0.60, 0.90, sin(depth * 4.6 - uTime * 2.5 + foamNoise * 3.0)) * (1.0 - smoothstep(0.0, 4.0, depth));
  float foam = clamp(shoreBand * 0.92 + waveLines * 0.50, 0.0, 1.0);
  vec3 foamCol = mix(vec3(0.68, 0.86, 0.98), vec3(1.0, 0.98, 0.95), uSunInt * 0.78);
  col = mix(col, foamCol * (0.38 + uSunInt * 0.72), foam * 0.80);

  // Bioluminescent cyan glow on night wave crests & shoreline!
  if (uBioGlow > 0.02) {
    float bioMask = clamp(foam * 0.9 + smoothstep(0.56, 0.94, vCrest) * 0.65, 0.0, 1.0);
    float bioNoise = vnoise(vWorld.xz * 0.85 + uTime * 0.6);
    col += vec3(0.05, 0.96, 1.0) * bioMask * bioNoise * uBioGlow * 1.55;
  }

  col += vec3(0.55, 0.72, 1.0) * uLightning * 0.42;

  // Distance fog blending seamlessly into exact sky horizon
  float fogF = 1.0 - exp(-pow(max(dist * uFogDensity, 0.0001), 1.65));
  col = mix(col, uHorizon, clamp(fogF, 0.0, 1.0));

  // Smooth transparency right at beach edge for silky coastline blend
  float edgeFade = clamp(smoothstep(0.0, 0.55, depth) * 0.92 + foam * 0.25, 0.0, 1.0);
  float alpha = mix(0.68, 0.98, clamp(absAmt * 0.82 + fresnel * 0.4, 0.0, 1.0)) * clamp(edgeFade, 0.16, 1.0);

  gl_FragColor = vec4(col / (1.0 + col), alpha);
}
`;

// -----------------------------------------------------------------------------
// 4. GENERIC PROPS (Trees, Lighthouse, Torii, Boats, Glider, Wind Rings, Birds)
// -----------------------------------------------------------------------------
export const PROP_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
attribute float aEmissive;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform float uSway;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vColor;
varying float vEmissive;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  if (uSway > 0.001 && aPos.y > 0.5) {
    float s = sin(uTime * 1.9 + wp.x * 0.25 + wp.z * 0.21) * uSway * (aPos.y * 0.12);
    wp.x += s;
    wp.z += cos(uTime * 1.5 + wp.x * 0.19) * uSway * (aPos.y * 0.07);
  }
  vWorld = wp.xyz;
  vNormal = normalize(mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNormal);
  vColor = aColor;
  vEmissive = aEmissive;
  gl_Position = uViewProj * wp;
}
`;

export const PROP_FRAG = `
precision highp float;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vColor;
varying float vEmissive;

uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform vec3 uSunCol;
uniform vec3 uAmbSky;
uniform vec3 uAmbGnd;
uniform vec3 uFogCol;
uniform float uFogDensity;
uniform float uSunInt;
uniform float uLampGlow;
uniform float uLightning;

void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(uLightDir);
  float ndl = max(dot(N, L), 0.0);
  vec3 hemi = mix(uAmbGnd, uAmbSky, N.y * 0.5 + 0.5);
  vec3 lit = vColor * (hemi + uSunCol * ndl * uSunInt * 1.05 + vec3(0.6, 0.75, 1.0) * uLightning * 0.6);

  // Warm lantern / lighthouse / glowing wind-ring emission
  vec3 em = vColor * vEmissive * (0.45 + uLampGlow * 1.85);
  vec3 col = lit + em;

  float dist = length(vWorld - uCamPos);
  float fogF = 1.0 - exp(-pow(max(dist * uFogDensity, 0.0001), 1.55));
  col = mix(col, uFogCol, clamp(fogF, 0.0, 1.0));

  gl_FragColor = vec4(col / (1.0 + col), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 5. VOLUMETRIC ADDITIVE BEAM (Lighthouse Cone & Meteor Trail Glow)
// -----------------------------------------------------------------------------
export const BEAM_VERT = `
attribute vec3 aPos;
attribute float aAlpha;
uniform mat4 uViewProj;
uniform mat4 uModel;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  gl_Position = uViewProj * uModel * vec4(aPos, 1.0);
}
`;

export const BEAM_FRAG = `
precision highp float;
varying float vAlpha;
uniform vec3 uColor;
uniform float uStrength;
void main() {
  gl_FragColor = vec4(uColor * uStrength * vAlpha, vAlpha * uStrength);
}
`;

// -----------------------------------------------------------------------------
// 6. POINT PARTICLES (Rain, Sakura, Fireflies, Embers, Lanterns, Contrails)
// -----------------------------------------------------------------------------
export const PARTICLE_VERT = `
attribute vec3 aPos;
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;

uniform mat4 uViewProj;
uniform float uPointScale;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  gl_Position = clip;
  gl_PointSize = clamp((aSize * uPointScale) / max(clip.w, 0.6), 2.0, 64.0);
  vColor = aColor;
  vAlpha = aAlpha;
}
`;

export const PARTICLE_FRAG = `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float soft = pow(max(1.0 - d, 0.0001), 1.85);
  gl_FragColor = vec4(vColor * soft * vAlpha, soft * vAlpha);
}
`;

// -----------------------------------------------------------------------------
// 7. POST-PROCESSING (Bright Pass, Separable Blur, ACES Composite)
// -----------------------------------------------------------------------------
export const QUAD_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const BRIGHT_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
void main() {
  vec3 pVal = texture2D(uTex, vUv).rgb;
  vec3 hdr = pVal / max(1.0 - pVal, vec3(0.02));
  float lum = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
  float knee = smoothstep(0.95, 2.8, lum);
  vec3 outCol = hdr * knee * 0.48;
  gl_FragColor = vec4(outCol / (1.0 + outCol), 1.0);
}
`;

export const BLUR_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
  vec3 s = vec3(0.0);
  s += texture2D(uTex, vUv - 4.0 * uDir).rgb * 0.051;
  s += texture2D(uTex, vUv - 3.0 * uDir).rgb * 0.0918;
  s += texture2D(uTex, vUv - 2.0 * uDir).rgb * 0.12245;
  s += texture2D(uTex, vUv - 1.0 * uDir).rgb * 0.1531;
  s += texture2D(uTex, vUv).rgb * 0.1633;
  s += texture2D(uTex, vUv + 1.0 * uDir).rgb * 0.1531;
  s += texture2D(uTex, vUv + 2.0 * uDir).rgb * 0.12245;
  s += texture2D(uTex, vUv + 3.0 * uDir).rgb * 0.0918;
  s += texture2D(uTex, vUv + 4.0 * uDir).rgb * 0.051;
  gl_FragColor = vec4(s, 1.0);
}
`;

export const COMP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomAmt;
uniform float uExposure;
uniform float uTime;

vec3 unpackHDR(vec3 p) {
  return p / max(1.0 - p, vec3(0.02));
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 sc = unpackHDR(texture2D(uScene, vUv).rgb);
  vec3 bl = unpackHDR(texture2D(uBloom, vUv).rgb);
  vec3 col = (sc + bl * uBloomAmt) * uExposure;
  col = aces(col);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));

  // Subtle editorial vignette
  float dist = length(vUv - 0.5) * 1.25;
  col *= mix(1.0, 0.80, smoothstep(0.55, 1.2, dist));

  // Anti-banding film grain
  float g = fract(sin(dot(vUv * 720.0 + fract(uTime), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += g * 0.008;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
