// =============================================================================
// SOLARIS — Hand-Crafted WebGL Engine (Assets, Boids, Buoyancy, Glider, FX)
// =============================================================================

import {
  WORLD_SIZE, WORLD_HALF, m4, v3, clamp, lerp,
  evalWaveHeight, evalWaveNormal, evaluateAtmosphere
} from "./math.js";
import {
  SKY_VERT, SKY_FRAG,
  TERRAIN_VERT, TERRAIN_FRAG,
  OCEAN_VERT, OCEAN_FRAG,
  PROP_VERT, PROP_FRAG,
  BEAM_VERT, BEAM_FRAG,
  PARTICLE_VERT, PARTICLE_FRAG,
  QUAD_VERT, BRIGHT_FRAG, BLUR_FRAG, COMP_FRAG
} from "./shaders.js";
import { BIOMES } from "./world.js";

// Geometry builder helper (pos3 + norm3 + col3 + emissive1 = 10 floats/vert)
class MeshBuilder {
  constructor() {
    this.data = [];
  }
  pushTri(a, b, c, color, emissive = 0) {
    const ab = v3.sub(b, a);
    const ac = v3.sub(c, a);
    const n = v3.norm(v3.cross(ab, ac));
    for (const p of [a, b, c]) {
      this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], color[0], color[1], color[2], emissive);
    }
  }
  pushQuad(a, b, c, d, color, emissive = 0) {
    this.pushTri(a, b, c, color, emissive);
    this.pushTri(a, c, d, color, emissive);
  }
  addBox(cx, cy, cz, sx, sy, sz, color, emissive = 0) {
    const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
    const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
    const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
    this.pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, emissive);
    this.pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, emissive);
    this.pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color, emissive);
    this.pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, emissive);
    this.pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, emissive);
    this.pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, emissive);
  }
  addFrustum(cx, y0, y1, cz, r0, r1, segs, color, emissive = 0, capTop = true, capBot = false) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p00 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
      const p10 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
      const p01 = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
      const p11 = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
      this.pushQuad(p00, p10, p11, p01, color, emissive);
      if (capTop && r1 > 0.001) this.pushTri([cx, y1, cz], p11, p01, color, emissive);
      if (capBot && r0 > 0.001) this.pushTri([cx, y0, cz], p00, p10, color, emissive);
    }
  }
  addCone(cx, y0, y1, cz, r, segs, color, emissive = 0) {
    this.addFrustum(cx, y0, y1, cz, r, 0.001, segs, color, emissive, false, true);
  }
  addIcoBlob(cx, cy, cz, rx, ry, rz, segs, color, emissive = 0) {
    const rings = 4;
    for (let r = 0; r < rings; r++) {
      const t0 = (r / rings) * Math.PI;
      const t1 = ((r + 1) / rings) * Math.PI;
      for (let s = 0; s < segs; s++) {
        const p0 = (s / segs) * Math.PI * 2;
        const p1 = ((s + 1) / segs) * Math.PI * 2;
        const pt = (t, p) => [
          cx + Math.sin(t) * Math.cos(p) * rx,
          cy + Math.cos(t) * ry,
          cz + Math.sin(t) * Math.sin(p) * rz
        ];
        const a = pt(t0, p0), b = pt(t0, p1), c = pt(t1, p1), d = pt(t1, p0);
        if (r > 0) this.pushTri(a, d, c, color, emissive);
        if (r < rings - 1) this.pushTri(a, c, b, color, emissive);
      }
    }
  }
  addTorus(majorR, minorR, majSegs, minSegs, color, emissive = 0) {
    for (let i = 0; i < majSegs; i++) {
      const u0 = (i / majSegs) * Math.PI * 2;
      const u1 = ((i + 1) / majSegs) * Math.PI * 2;
      for (let j = 0; j < minSegs; j++) {
        const v0 = (j / minSegs) * Math.PI * 2;
        const v1 = ((j + 1) / minSegs) * Math.PI * 2;
        const pt = (u, v) => {
          const rad = majorR + minorR * Math.cos(v);
          return [rad * Math.cos(u), rad * Math.sin(u), minorR * Math.sin(v)];
        };
        this.pushQuad(pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1), color, emissive);
      }
    }
  }
  toFloat32() {
    return new Float32Array(this.data);
  }
}

function buildSkyCube() {
  const s = 1;
  const v = [
    [-s,-s, s],[ s,-s, s],[ s, s, s], [-s,-s, s],[ s, s, s],[-s, s, s],
    [ s,-s,-s],[-s,-s,-s],[-s, s,-s], [ s,-s,-s],[-s, s,-s],[ s, s,-s],
    [-s, s, s],[ s, s, s],[ s, s,-s], [-s, s, s],[ s, s,-s],[-s, s,-s],
    [-s,-s,-s],[ s,-s,-s],[ s,-s, s], [-s,-s,-s],[ s,-s, s],[-s,-s, s],
    [ s,-s, s],[ s,-s,-s],[ s, s,-s], [ s,-s, s],[ s, s,-s],[ s, s, s],
    [-s,-s,-s],[-s,-s, s],[-s, s, s], [-s,-s,-s],[-s, s, s],[-s, s,-s]
  ];
  return new Float32Array(v.flat());
}

function buildOceanGrid(res = 88, size = 340) {
  const half = size * 0.5;
  const verts = new Float32Array(res * res * 2);
  let p = 0;
  for (let z = 0; z < res; z++) {
    for (let x = 0; x < res; x++) {
      verts[p++] = (x / (res - 1)) * size - half;
      verts[p++] = (z / (res - 1)) * size - half;
    }
  }
  const indices = new Uint16Array((res - 1) * (res - 1) * 6);
  let q = 0;
  for (let z = 0; z < res - 1; z++) {
    for (let x = 0; x < res - 1; x++) {
      const a = z * res + x, b = a + 1, c = a + res, d = c + 1;
      indices[q++] = a; indices[q++] = c; indices[q++] = b;
      indices[q++] = b; indices[q++] = c; indices[q++] = d;
    }
  }
  return { verts, indices };
}

function buildBeamCone() {
  const segs = 20;
  const len = 34;
  const rFar = 6.5;
  const out = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    // Tip at (0,0,0), opens along +X axis
    out.push(0.4, 0, 0, 0.85);
    out.push(len, Math.cos(a0) * rFar, Math.sin(a0) * rFar, 0.0);
    out.push(len, Math.cos(a1) * rFar, Math.sin(a1) * rFar, 0.0);
  }
  return new Float32Array(out);
}

// =============================================================================
// ENGINE CLASS
// =============================================================================
export class SolarisEngine {
  constructor(canvas, world, audio, callbacks) {
    this.canvas = canvas;
    this.world = world;
    this.audio = audio;
    this.cb = callbacks || {};

    this.gl = canvas.getContext("webgl", {
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true
    }) || canvas.getContext("experimental-webgl", { antialias: true, preserveDrawingBuffer: true });

    this.time = 0;
    this.hour = 10.6;
    this.autoDay = false;
    this.weather = "clear";
    this.waveScale = 1.0;
    this.waterClarity = 1.0;
    this.bloomAmt = 0.65;
    this.exposure = 1.08;
    this.qualityScale = 1.0;

    // Modes: orbit | raise | lower | flatten | lava | forest | lighthouse | torii | house | lantern | flight
    this.tool = "orbit";
    this.brushRadius = 9.0;
    this.brushHit = { active: false, pos: [0, 0, 0] };

    // Dynamic events
    this.lightning = 0;
    this.nextLightning = 6;
    this.shake = 0;
    this.ripple = { pos: [0, 0, 0], time: -20, amp: 0 };
    this.meteors = [];
    this.eruptTimer = 0;
    this.particles = []; // { x,y,z, vx,vy,vz, r,g,b, size, alpha, life, maxLife, kind }

    // Camera (cinematic low-angle Ghibli vista framing islands, sea & sky!)
    this.cam = {
      yaw: 0.72,
      pitch: 0.29,
      dist: 76,
      targetYaw: 0.72,
      targetPitch: 0.29,
      targetDist: 76,
      target: [0, 5.2, 0],
      pos: [45, 28, 60],
      autoOrbit: true
    };

    // Sky-Glider playable vehicle
    this.glider = {
      pos: [0, 24, 52],
      yaw: Math.PI,
      pitch: 0,
      roll: 0,
      speed: 24,
      boost: 0,
      score: 0,
      combo: 1,
      comboTimer: 0,
      keys: {}
    };

    // Boids seabird flock
    this.birds = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.birds.push({
        pos: [Math.cos(a) * (24 + Math.random() * 20), 17 + Math.random() * 14, Math.sin(a) * (24 + Math.random() * 20)],
        vel: [-Math.sin(a) * 9, 0, Math.cos(a) * 9],
        phase: Math.random() * Math.PI * 2
      });
    }

    this.viewProj = m4.identity();
    this.invViewProj = m4.identity();
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.fps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._lastStatMs = 0;
    this._lastTs = performance.now();
    this._running = true;

    this.initGL();
    this.rebuildWorldMesh();
    this.resize();
  }

  compile(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error("SOLARIS GLSL Error:", gl.getShaderInfoLog(sh));
      return null;
    }
    return sh;
  }

  makeProgram(vs, fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    const v = this.compile(gl.VERTEX_SHADER, vs);
    const f = this.compile(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return null;
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error("SOLARIS Link Error:", gl.getProgramInfoLog(p));
      return null;
    }
    return p;
  }

  makeMesh(data) {
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return { buf, count: data.length / 10 };
  }

  makeFBO(w, h) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, rb, w, h };
  }

  destroyFBO(f) {
    if (!f) return;
    const gl = this.gl;
    gl.deleteTexture(f.tex);
    gl.deleteRenderbuffer(f.rb);
    gl.deleteFramebuffer(f.fbo);
  }

  initGL() {
    const gl = this.gl;
    if (!gl) return;

    this.pSky = this.makeProgram(SKY_VERT, SKY_FRAG);
    this.pTerrain = this.makeProgram(TERRAIN_VERT, TERRAIN_FRAG);
    this.pOcean = this.makeProgram(OCEAN_VERT, OCEAN_FRAG);
    this.pProp = this.makeProgram(PROP_VERT, PROP_FRAG);
    this.pBeam = this.makeProgram(BEAM_VERT, BEAM_FRAG);
    this.pPart = this.makeProgram(PARTICLE_VERT, PARTICLE_FRAG);
    this.pBright = this.makeProgram(QUAD_VERT, BRIGHT_FRAG);
    this.pBlur = this.makeProgram(QUAD_VERT, BLUR_FRAG);
    this.pComp = this.makeProgram(QUAD_VERT, COMP_FRAG);

    // Sky buffer
    const skyData = buildSkyCube();
    this.skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, skyData, gl.STATIC_DRAW);

    // Quad buffer
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

    // Terrain dynamic buffers
    this.terrainVbo = gl.createBuffer();
    this.terrainIbo = gl.createBuffer();
    const tIdx = this.world.buildIndices();
    this.terrainIdxCount = tIdx.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.terrainIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tIdx, gl.STATIC_DRAW);

    // Heightmap texture for exact ocean depth & foam
    this.heightTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // Ocean mesh (massive 640x640 skirted sea flattens smoothly to horizon)
    const oc = buildOceanGrid(104, 640);
    this.oceanVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.oceanVbo);
    gl.bufferData(gl.ARRAY_BUFFER, oc.verts, gl.STATIC_DRAW);
    this.oceanIbo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.oceanIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, oc.indices, gl.STATIC_DRAW);
    this.oceanIdxCount = oc.indices.length;

    // Lighthouse volumetric beam cone
    const bData = buildBeamCone();
    this.beamVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.beamVbo);
    gl.bufferData(gl.ARRAY_BUFFER, bData, gl.STATIC_DRAW);
    this.beamCount = bData.length / 4;

    // Particle dynamic buffer (max 1400 particles * 8 floats)
    this.maxParticles = 1400;
    this.partData = new Float32Array(this.maxParticles * 8);
    this.partVbo = gl.createBuffer();

    // Active 3D floating sky lanterns + stylized drifting clouds
    this.floatingLanterns = [];
    this.clouds = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.35;
      const r = 68 + Math.random() * 95;
      this.clouds.push({
        x: Math.cos(a) * r,
        y: 32 + Math.random() * 20,
        z: Math.sin(a) * r,
        scale: [1.15 + Math.random() * 1.5, 0.55 + Math.random() * 0.45, 0.85 + Math.random() * 1.1],
        speed: 1.4 + Math.random() * 1.8,
        yaw: Math.random() * 6.28
      });
    }

    // Build stylized 3D procedural assets!
    this.buildAssets();
  }

  buildAssets() {
    const biome = BIOMES[this.world.biomeKey] || BIOMES.mediterranean;
    const f1 = biome.foliage;
    const f2 = biome.foliageAlt;

    // 1. Pine tree
    const pine = new MeshBuilder();
    pine.addFrustum(0, 0, 1.8, 0, 0.24, 0.14, 6, [0.34, 0.22, 0.14]);
    pine.addCone(0, 1.4, 3.8, 0, 1.55, 7, f1);
    pine.addCone(0, 2.7, 4.9, 0, 1.22, 7, f1.map((v) => Math.min(1, v * 1.12)));
    pine.addCone(0, 3.8, 5.7, 0, 0.82, 7, f2);
    this.meshPine = this.makeMesh(pine.toFloat32());

    // 2. Sakura / lush round canopy tree
    const sak = new MeshBuilder();
    sak.addFrustum(0, 0, 2.1, 0, 0.26, 0.15, 6, [0.30, 0.20, 0.16]);
    sak.addIcoBlob(0, 3.0, 0, 1.85, 1.25, 1.75, 7, f1);
    sak.addIcoBlob(0.85, 2.7, 0.55, 1.1, 0.85, 1.05, 6, f2);
    sak.addIcoBlob(-0.85, 3.3, -0.45, 1.15, 0.85, 1.1, 6, f2);
    this.meshSakura = this.makeMesh(sak.toFloat32());

    // 3. Cypress / coastal bright tree
    const cyp = new MeshBuilder();
    cyp.addFrustum(0, 0, 1.4, 0, 0.18, 0.12, 6, [0.34, 0.22, 0.14]);
    cyp.addIcoBlob(0, 3.4, 0, 0.88, 2.35, 0.88, 7, f2);
    this.meshCypress = this.makeMesh(cyp.toFloat32());

    // 4. Lighthouse (iconic coastal beacon!)
    const lh = new MeshBuilder();
    lh.addFrustum(0, 0, 1.0, 0, 2.4, 2.15, 10, [0.68, 0.68, 0.72]); // stone plinth
    lh.addFrustum(0, 1.0, 3.0, 0, 1.65, 1.42, 10, [0.95, 0.94, 0.92]);
    lh.addFrustum(0, 3.0, 4.6, 0, 1.42, 1.24, 10, [0.88, 0.28, 0.24]);
    lh.addFrustum(0, 4.6, 6.2, 0, 1.24, 1.08, 10, [0.95, 0.94, 0.92]);
    lh.addFrustum(0, 6.2, 7.2, 0, 1.08, 1.0, 10, [0.88, 0.28, 0.24]);
    lh.addFrustum(0, 7.2, 7.5, 0, 1.38, 1.38, 10, [0.22, 0.24, 0.28], 0, true, true); // gallery
    lh.addFrustum(0, 7.5, 8.9, 0, 0.86, 0.86, 10, [1.0, 0.90, 0.56], 2.2); // glowing lantern glass!
    lh.addCone(0, 8.9, 10.6, 0, 1.22, 10, [0.20, 0.22, 0.26]); // roof
    this.meshLighthouse = this.makeMesh(lh.toFloat32());

    // 5. Sanctuary Torii Gate
    const tor = new MeshBuilder();
    const verm = [0.86, 0.20, 0.16];
    const dark = [0.16, 0.14, 0.16];
    tor.addBox(-2.0, 2.5, 0, 0.52, 5.0, 0.52, verm);
    tor.addBox(2.0, 2.5, 0, 0.52, 5.0, 0.52, verm);
    tor.addBox(0, 4.1, 0, 5.6, 0.42, 0.48, verm);
    tor.addBox(0, 5.15, 0, 6.8, 0.48, 0.72, verm);
    tor.addBox(0, 5.45, 0, 7.2, 0.24, 0.84, dark);
    tor.addBox(-1.1, 3.6, 0.4, 0.35, 0.55, 0.35, [1.0, 0.84, 0.44], 1.8);
    tor.addBox(1.1, 3.6, 0.4, 0.35, 0.55, 0.35, [1.0, 0.84, 0.44], 1.8);
    this.meshTorii = this.makeMesh(tor.toFloat32());

    // 6. Cozy Coastal Villa / Cottage
    const hs = new MeshBuilder();
    hs.addBox(0, 1.25, 0, 3.8, 2.5, 3.2, [0.95, 0.92, 0.86]);
    hs.addBox(0, 2.65, 0, 4.3, 0.35, 3.7, [0.76, 0.34, 0.22]);
    hs.addCone(0, 2.75, 4.2, 0, 2.75, 4, [0.82, 0.36, 0.24]);
    // Glowing warm windows!
    hs.addBox(-0.9, 1.35, 1.62, 0.65, 0.8, 0.08, [1.0, 0.84, 0.46], 1.65);
    hs.addBox(0.9, 1.35, 1.62, 0.65, 0.8, 0.08, [1.0, 0.84, 0.46], 1.65);
    hs.addBox(0, 1.0, -1.62, 0.75, 1.1, 0.08, [1.0, 0.80, 0.40], 1.5);
    this.meshHouse = this.makeMesh(hs.toFloat32());

    // 7. Garden Stone Lantern
    const lan = new MeshBuilder();
    lan.addFrustum(0, 0, 1.2, 0, 0.22, 0.16, 6, [0.46, 0.46, 0.50]);
    lan.addBox(0, 1.5, 0, 0.46, 0.52, 0.46, [1.0, 0.84, 0.42], 2.2);
    lan.addCone(0, 1.76, 2.3, 0, 0.52, 6, [0.34, 0.36, 0.40]);
    this.meshLantern = this.makeMesh(lan.toFloat32());

    // 8. Sailboat hull + mast + sail
    const bt = new MeshBuilder();
    bt.addBox(0, 0.32, 0, 1.55, 0.68, 3.6, [0.46, 0.28, 0.16]);
    bt.addCone(0, 0.3, 1.15, 2.35, 0.78, 4, [0.54, 0.34, 0.20]);
    bt.addFrustum(0, 0.5, 4.9, 0.2, 0.08, 0.06, 6, [0.36, 0.24, 0.14]);
    bt.pushTri([0, 4.6, 0.2], [0, 1.15, 0.2], [0, 1.15, -1.95], [1.0, 0.96, 0.90], 0.1);
    bt.pushTri([0, 4.6, 0.2], [0, 1.15, -1.95], [0, 1.15, 0.2], [0.96, 0.92, 0.86], 0.1);
    this.meshBoat = this.makeMesh(bt.toFloat32());

    // 9. Seagull (Boids bird)
    const bd = new MeshBuilder();
    bd.addBox(0, 0, 0, 0.28, 0.16, 0.85, [0.98, 0.98, 1.0], 0.05);
    bd.pushTri([-0.14, 0.05, 0.25], [-1.35, 0.24, -0.15], [-0.14, 0.05, -0.3], [0.95, 0.96, 1.0]);
    bd.pushTri([0.14, 0.05, 0.25], [0.14, 0.05, -0.3], [1.35, 0.24, -0.15], [0.95, 0.96, 1.0]);
    this.meshBird = this.makeMesh(bd.toFloat32());

    // 10. Upgraded Sleek Fantasy Sky-Glider (swept delta + cyan canopy + twin fins + gold trim)
    const glM = new MeshBuilder();
    // Upper wing shading
    glM.pushTri([0, 0.22, 2.3], [-2.7, -0.04, -1.25], [0, 0.14, -0.55], [0.98, 0.99, 1.0], 0.08);
    glM.pushTri([0, 0.22, 2.3], [0, 0.14, -0.55], [2.7, -0.04, -1.25], [0.88, 0.92, 0.98], 0.08);
    // Shaded underbelly
    glM.pushTri([0, -0.04, 2.25], [0, -0.22, -0.65], [-2.7, -0.04, -1.25], [0.55, 0.62, 0.74]);
    glM.pushTri([0, -0.04, 2.25], [2.7, -0.04, -1.25], [0, -0.22, -0.65], [0.50, 0.58, 0.70]);
    // Golden leading-edge accent trims
    glM.addBox(-1.25, 0.08, 0.25, 0.16, 0.06, 2.0, [1.0, 0.76, 0.22], 0.45);
    glM.addBox(1.25, 0.08, 0.25, 0.16, 0.06, 2.0, [1.0, 0.76, 0.22], 0.45);
    // Glowing cyan cockpit canopy
    glM.addIcoBlob(0, 0.26, 0.48, 0.34, 0.24, 0.85, 6, [0.22, 0.86, 1.0], 0.9);
    // Twin vertical tail stabilizers
    glM.pushTri([-0.68, 0.05, -0.6], [-0.95, 0.82, -1.35], [-0.68, -0.02, -1.35], [1.0, 0.68, 0.22], 0.35);
    glM.pushTri([0.68, 0.05, -0.6], [0.68, -0.02, -1.35], [0.95, 0.82, -1.35], [1.0, 0.68, 0.22], 0.35);
    // Twin thruster nozzles
    glM.addBox(-0.36, 0.02, -0.92, 0.28, 0.18, 0.38, [0.25, 0.92, 1.0], 1.6);
    glM.addBox(0.36, 0.02, -0.92, 0.28, 0.18, 0.38, [0.25, 0.92, 1.0], 1.6);
    this.meshGlider = this.makeMesh(glM.toFloat32());

    // 11. Rich Metallic Gold Wind Ring (never clips flat white!)
    const rn = new MeshBuilder();
    rn.addTorus(4.4, 0.32, 28, 10, [1.0, 0.64, 0.10], 0.85);
    this.meshRing = this.makeMesh(rn.toFloat32());

    // 12. Meteor boulder
    const mt = new MeshBuilder();
    mt.addIcoBlob(0, 0, 0, 1.9, 1.8, 1.9, 8, [1.0, 0.44, 0.12], 2.2);
    this.meshMeteor = this.makeMesh(mt.toFloat32());

    // 13. 3-Tier Japanese Vermilion Pagoda (Sakura Hero Landmark!)
    const pg = new MeshBuilder();
    const pgVerm = [0.84, 0.18, 0.15];
    const cream = [0.96, 0.92, 0.84];
    const roof = [0.16, 0.16, 0.22];
    const gold = [1.0, 0.78, 0.24];
    pg.addBox(0, 0.5, 0, 6.2, 1.0, 6.2, [0.46, 0.46, 0.50]); // stone base
    for (let tier = 0; tier < 3; tier++) {
      const y0 = 1.0 + tier * 2.85;
      const w = 4.2 - tier * 0.92;
      pg.addBox(0, y0 + 1.05, 0, w, 2.1, w, tier === 0 ? pgVerm : cream);
      pg.addBox(0, y0 + 1.15, w * 0.5 + 0.04, w * 0.28, 0.75, 0.12, gold, 1.5);
      pg.addBox(0, y0 + 1.15, -w * 0.5 - 0.04, w * 0.28, 0.75, 0.12, gold, 1.5);
      // Swept curved roof
      pg.addCone(0, y0 + 2.0, y0 + 3.2, 0, w * 0.92, 4, roof);
    }
    // Golden spire
    pg.addFrustum(0, 10.6, 12.6, 0, 0.16, 0.04, 6, gold, 1.2);
    this.meshPagoda = this.makeMesh(pg.toFloat32());

    // 14. True 3D Glowing Paper Sky Lantern (warm tangerine/gold!)
    const fl = new MeshBuilder();
    fl.addFrustum(0, -0.55, 0.55, 0, 0.44, 0.62, 8, [1.0, 0.52, 0.12], 1.75, true, true);
    fl.addIcoBlob(0, 0.0, 0, 0.56, 0.66, 0.56, 6, [1.0, 0.74, 0.22], 1.25);
    this.meshFloatLantern = this.makeMesh(fl.toFloat32());

    // 15. Stylized Ghibli-style 3D fluffy cloud cluster (naturally lit by sky & sun, zero night glow!)
    const cl = new MeshBuilder();
    const cw = [0.96, 0.96, 0.99];
    cl.addIcoBlob(0, 0, 0, 9.0, 3.2, 6.2, 8, cw, 0.0);
    cl.addIcoBlob(-6.2, -0.6, 1.5, 6.2, 2.4, 4.8, 7, cw, 0.0);
    cl.addIcoBlob(6.8, -0.5, -1.2, 6.6, 2.6, 5.0, 7, cw, 0.0);
    cl.addIcoBlob(1.8, 1.8, 0.8, 5.4, 2.6, 4.2, 7, cw, 0.0);
    this.meshCloud = this.makeMesh(cl.toFloat32());
  }

  rebuildWorldMesh() {
    const gl = this.gl;
    if (!gl) return;
    const verts = this.world.buildTerrainMesh();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainVbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);

    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, this.world.res, this.world.res, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.world.texData);
  }

  resize() {
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75) * this.qualityScale;
    const w = Math.max(320, Math.floor(this.viewW * dpr));
    const h = Math.max(180, Math.floor(this.viewH * dpr));
    this.canvas.width = w;
    this.canvas.height = h;

    if (!this.gl) return;
    this.destroyFBO(this.fboScene);
    this.destroyFBO(this.fboBloomA);
    this.destroyFBO(this.fboBloomB);
    this.fboScene = this.makeFBO(w, h);
    const bw = Math.max(160, Math.floor(w * 0.38));
    const bh = Math.max(90, Math.floor(h * 0.38));
    this.fboBloomA = this.makeFBO(bw, bh);
    this.fboBloomB = this.makeFBO(bw, bh);
  }

  // Exact raycast onto terrain / water for sculpting brush
  raycast(sx, sy) {
    const nx = (sx / this.viewW) * 2 - 1;
    const ny = -(sy / this.viewH) * 2 + 1;
    const pNear = m4.transformVec4(this.invViewProj, [nx, ny, -1, 1]);
    const pFar = m4.transformVec4(this.invViewProj, [nx, ny, 1, 1]);
    const ro = [pNear[0] / pNear[3], pNear[1] / pNear[3], pNear[2] / pNear[3]];
    const rf = [pFar[0] / pFar[3], pFar[1] / pFar[3], pFar[2] / pFar[3]];
    const rd = v3.norm(v3.sub(rf, ro));

    let t = 4;
    for (let i = 0; i < 64; i++) {
      const px = ro[0] + rd[0] * t;
      const py = ro[1] + rd[1] * t;
      const pz = ro[2] + rd[2] * t;
      const th = Math.max(0, this.world.sampleHeight(px, pz));
      if (py <= th) {
        return { hit: true, pos: [px, th, pz] };
      }
      t += Math.max(0.85, (py - th) * 0.55);
      if (t > 240) break;
    }
    return { hit: false, pos: [0, 0, 0] };
  }

  // World Events
  triggerMeteor(targetPos = null) {
    const tx = targetPos ? targetPos[0] : (Math.random() - 0.5) * 34;
    const tz = targetPos ? targetPos[2] : (Math.random() - 0.5) * 34;
    const ty = Math.max(0, this.world.sampleHeight(tx, tz));
    this.meteors.push({
      pos: [tx + 38, 68, tz - 34],
      target: [tx, ty, tz],
      vel: [-25, -45, 22],
      done: false
    });
  }

  triggerVolcano() {
    this.eruptTimer = 6.5;
    const pk = this.world.volcanoPeak;
    this.world.applyBrush(pk[0], pk[2], 12, 0.7, "lava");
    this.audio.playVolcano();
    this.shake = Math.min(1.5, this.shake + 0.65);
  }

  triggerLanterns() {
    this.audio.playLanternFestival();
    for (let i = 0; i < 48; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 4 + Math.random() * 34;
      const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
      const ly = Math.max(1.8, this.world.sampleHeight(lx, lz) + 1.8 + Math.random() * 6);
      this.floatingLanterns.push({
        x: lx, y: ly, z: lz,
        vy: 2.2 + Math.random() * 2.4,
        phase: Math.random() * Math.PI * 2,
        scale: 0.85 + Math.random() * 0.75,
        life: 16 + Math.random() * 10
      });
    }
    if (this.floatingLanterns.length > 110) {
      this.floatingLanterns.splice(0, this.floatingLanterns.length - 110);
    }
  }

  spawnParticle(x, y, z, vx, vy, vz, r, g, b, size, alpha, life, kind = "spark") {
    if (this.particles.length >= this.maxParticles) this.particles.shift();
    this.particles.push({ x, y, z, vx, vy, vz, r, g, b, size, alpha, life, maxLife: life, kind });
  }

  enterFlightMode() {
    this.glider.pos = [0, 22, 54];
    this.glider.yaw = Math.PI;
    this.glider.pitch = -0.05;
    this.glider.roll = 0;
    this.glider.speed = 26;
    this.glider.score = 0;
    this.glider.combo = 1;
    this.glider.comboTimer = 0;
    this.tool = "flight";
  }

  update(dt) {
    this.time += dt;
    if (this.autoDay) this.hour = (this.hour + dt * 0.42) % 24;

    if (this.world.dirty) this.rebuildWorldMesh();

    const biome = BIOMES[this.world.biomeKey] || BIOMES.mediterranean;
    const atmo = evaluateAtmosphere(this.hour, this.weather, biome);
    this.world.beacon.angle += dt * 0.95;

    // Storm lightning scheduler
    if (this.weather === "storm") {
      this.nextLightning -= dt;
      if (this.nextLightning <= 0) {
        this.lightning = 1.0;
        this.nextLightning = 4.5 + Math.random() * 6.5;
        this.audio.playThunder(0.85 + Math.random() * 0.4);
      }
    }
    this.lightning *= Math.exp(-dt * 4.5);
    this.shake *= Math.exp(-dt * 5.2);
    this.ripple.amp *= Math.exp(-dt * 0.42);

    // Update boats on real Gerstner waves
    for (const b of this.world.boats) {
      b.angle += b.speed * dt;
      b.x = Math.cos(b.angle) * b.radius;
      b.z = Math.sin(b.angle) * b.radius;
      b.yaw = -b.angle + (b.speed > 0 ? Math.PI : 0);
      if (Math.random() < 0.35) {
        this.spawnParticle(
          b.x, evalWaveHeight(b.x, b.z, this.time, this.waveScale) + 0.12, b.z,
          (Math.random() - 0.5) * 0.8, 0.25, (Math.random() - 0.5) * 0.8,
          0.9, 0.96, 1.0, 14, 0.42, 1.8, "wake"
        );
      }
    }

    // Update Boids seabirds around archipelago
    for (const bird of this.birds) {
      bird.phase += dt * 8.5;
      let sep = [0, 0, 0], ali = [0, 0, 0], coh = [0, 0, 0];
      let count = 0;
      for (const other of this.birds) {
        if (other === bird) continue;
        const diff = v3.sub(other.pos, bird.pos);
        const d = v3.len(diff);
        if (d < 18 && d > 0.01) {
          ali = v3.add(ali, other.vel);
          coh = v3.add(coh, other.pos);
          count++;
          if (d < 6) sep = v3.sub(sep, v3.mul(diff, 1 / (d * d)));
        }
      }
      if (count > 0) {
        ali = v3.mul(ali, 1 / count);
        coh = v3.sub(v3.mul(coh, 1 / count), bird.pos);
      }
      const centerTarget = [0, 21 + Math.sin(this.time * 0.3) * 4, 0];
      const pull = v3.mul(v3.sub(centerTarget, bird.pos), 0.12);
      const orbit = v3.mul(v3.norm([-bird.pos[2], 0, bird.pos[0]]), 5.5);

      let acc = v3.add(v3.add(v3.mul(sep, 14), v3.mul(v3.sub(ali, bird.vel), 0.4)), v3.mul(coh, 0.12));
      acc = v3.add(acc, v3.add(pull, orbit));

      const th = this.world.sampleHeight(bird.pos[0], bird.pos[2]);
      if (bird.pos[1] < Math.max(9, th + 6)) acc[1] += 18;
      if (bird.pos[1] > 42) acc[1] -= 10;

      bird.vel = v3.add(bird.vel, v3.mul(acc, dt));
      const spd = clamp(v3.len(bird.vel), 7, 13);
      bird.vel = v3.mul(v3.norm(bird.vel), spd);
      bird.pos = v3.add(bird.pos, v3.mul(bird.vel, dt));
    }

    // Update Meteors
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.pos = v3.add(m.pos, v3.mul(m.vel, dt));
      for (let k = 0; k < 4; k++) {
        this.spawnParticle(
          m.pos[0] + (Math.random() - 0.5) * 1.6,
          m.pos[1] + (Math.random() - 0.5) * 1.6,
          m.pos[2] + (Math.random() - 0.5) * 1.6,
          (Math.random() - 0.5) * 3, 2 + Math.random() * 4, (Math.random() - 0.5) * 3,
          1.0, 0.52 + Math.random() * 0.4, 0.12,
          42 + Math.random() * 20, 0.95, 0.95, "ember"
        );
      }
      if (m.pos[1] <= Math.max(0.2, this.world.sampleHeight(m.pos[0], m.pos[2]))) {
        // IMPACT! Crater + tsunami + shockwave + thunder!
        this.world.applyBrush(m.pos[0], m.pos[2], 14, 1.0, "crater");
        this.ripple = { pos: [...m.pos], time: this.time, amp: 1.45 };
        this.shake = 1.6;
        this.lightning = Math.max(this.lightning, 0.75);
        this.audio.playMeteorImpact();
        for (let k = 0; k < 85; k++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 5 + Math.random() * 22;
          this.spawnParticle(
            m.pos[0], m.pos[1] + 0.5, m.pos[2],
            Math.cos(a) * sp, 10 + Math.random() * 22, Math.sin(a) * sp,
            1.0, k % 3 === 0 ? 0.92 : 0.45, k % 3 === 0 ? 0.65 : 0.12,
            28 + Math.random() * 20, 0.95, 1.4 + Math.random() * 1.2, "ember"
          );
        }
        this.meteors.splice(i, 1);
      }
    }

    // Volcanic eruption plume
    if (this.eruptTimer > 0) {
      this.eruptTimer -= dt;
      const pk = this.world.volcanoPeak;
      for (let i = 0; i < 4; i++) {
        this.spawnParticle(
          pk[0] + (Math.random() - 0.5) * 3, pk[1] + 1.0, pk[2] + (Math.random() - 0.5) * 3,
          (Math.random() - 0.5) * 14, 14 + Math.random() * 18, (Math.random() - 0.5) * 14,
          1.0, 0.42 + Math.random() * 0.45, 0.08,
          26 + Math.random() * 16, 0.92, 1.6 + Math.random() * 1.0, "ember"
        );
      }
      if (Math.random() < 0.7) {
        this.spawnParticle(
          pk[0] + (Math.random() - 0.5) * 4, pk[1] + 2.5, pk[2] + (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4, 8 + Math.random() * 6, (Math.random() - 0.5) * 4,
          0.22, 0.20, 0.22, 65, 0.55, 3.6, "smoke"
        );
      }
    }

    // Weather ambient particles
    if (this.weather === "storm") {
      for (let i = 0; i < 14; i++) {
        const px = this.cam.pos[0] + (Math.random() - 0.5) * 95;
        const pz = this.cam.pos[2] + (Math.random() - 0.5) * 95;
        this.spawnParticle(px, 42 + Math.random() * 18, pz, -3.5, -52, 2.0, 0.74, 0.86, 1.0, 8, 0.58, 1.0, "rain");
      }
    } else if (this.weather === "sakura" || this.world.biomeKey === "sakura") {
      if (Math.random() < 0.85) {
        this.spawnParticle(
          (Math.random() - 0.5) * 95, 16 + Math.random() * 18, (Math.random() - 0.5) * 95,
          3.2 + Math.random() * 1.8, -1.6 - Math.random() * 0.8, 1.2 + Math.random() * 1.2,
          1.0, 0.68 + Math.random() * 0.2, 0.84, 14, 0.88, 6.5, "petal"
        );
      }
    }

    // Night fireflies over islands
    if (atmo.lamp > 0.45 && Math.random() < 0.45) {
      const fx = (Math.random() - 0.5) * 74;
      const fz = (Math.random() - 0.5) * 74;
      const fh = this.world.sampleHeight(fx, fz);
      if (fh > 1.5 && fh < 14) {
        this.spawnParticle(
          fx, fh + 1.4 + Math.random() * 2.5, fz,
          (Math.random() - 0.5) * 1.2, 0.35 + Math.random() * 0.45, (Math.random() - 0.5) * 1.2,
          biome.id === "biolum" ? 0.22 : 1.0,
          biome.id === "biolum" ? 0.98 : 0.86,
          biome.id === "biolum" ? 1.0 : 0.35,
          18, 0.95, 3.8 + Math.random() * 2.5, "firefly"
        );
      }
    }

    // Update 3D drifting fluffy clouds
    for (const c of this.clouds) {
      c.x += c.speed * dt;
      if (c.x > 180) c.x = -180;
    }

    // Update 3D warm glowing Sky Lanterns
    for (let i = this.floatingLanterns.length - 1; i >= 0; i--) {
      const l = this.floatingLanterns[i];
      l.life -= dt;
      if (l.life <= 0) { this.floatingLanterns.splice(i, 1); continue; }
      l.y += l.vy * dt;
      l.x += Math.sin(this.time * 0.8 + l.phase) * 1.15 * dt;
      l.z += Math.cos(this.time * 0.7 + l.phase) * 0.95 * dt;
      // Soft golden ember trail beneath each lantern
      if (Math.random() < 0.14) {
        this.spawnParticle(
          l.x, l.y - 0.5, l.z, 0, -0.5, 0,
          1.0, 0.58, 0.14, 26, 0.65, 0.9, "ember"
        );
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      if (p.kind === "ember") p.vy -= 18 * dt;
      if (p.kind === "petal") {
        p.vx += Math.sin(this.time * 2 + i) * 0.9 * dt;
      }
      if (p.kind === "lantern") {
        p.vx += Math.sin(this.time * 0.7 + i) * 0.4 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }

    // Update camera or Sky-Glider flight controls
    let windAudio = 0.08;
    if (this.tool === "flight") {
      windAudio = this.updateGlider(dt);
    } else {
      if (this.cam.autoOrbit) this.cam.targetYaw += dt * 0.065;
      const k = 1 - Math.exp(-dt * 6.5);
      this.cam.yaw += (this.cam.targetYaw - this.cam.yaw) * k;
      this.cam.pitch += (this.cam.targetPitch - this.cam.pitch) * k;
      this.cam.dist += (this.cam.targetDist - this.cam.dist) * k;

      const cp = Math.cos(this.cam.pitch), sp = Math.sin(this.cam.pitch);
      const cy = Math.cos(this.cam.yaw), sy = Math.sin(this.cam.yaw);
      const sx = this.shake > 0.01 ? (Math.random() - 0.5) * this.shake * 2.2 : 0;
      const syS = this.shake > 0.01 ? (Math.random() - 0.5) * this.shake * 2.2 : 0;
      this.cam.pos = [
        this.cam.target[0] + this.cam.dist * cp * sy + sx,
        this.cam.target[1] + this.cam.dist * sp + syS,
        this.cam.target[2] + this.cam.dist * cp * cy
      ];
      windAudio = clamp((this.cam.pos[1] - 10) / 80, 0.05, 0.35);
    }

    this.audio.update(this.hour, this.weather, this.waveScale, windAudio);
    this.render(atmo, biome);
  }

  updateGlider(dt) {
    const g = this.glider;
    const keys = g.keys;
    const turn = (keys["KeyA"] || keys["ArrowLeft"] ? 1 : 0) - (keys["KeyD"] || keys["ArrowRight"] ? 1 : 0);
    const climb = (keys["KeyS"] || keys["ArrowDown"] ? 1 : 0) - (keys["KeyW"] || keys["ArrowUp"] ? 1 : 0);
    const boosting = keys["ShiftLeft"] || keys["ShiftRight"] || keys["Space"];

    g.yaw += turn * dt * 1.85;
    g.pitch = clamp(lerp(g.pitch, climb * 0.65, dt * 4.2), -0.68, 0.68);
    g.roll = lerp(g.roll, turn * 0.72, dt * 5.2);

    const targetSpd = boosting ? 48 : 25 + Math.max(0, -g.pitch) * 14;
    g.speed = lerp(g.speed, targetSpd, dt * 3.0);
    g.boost = lerp(g.boost, boosting ? 1 : 0, dt * 4.0);

    const fwd = [
      Math.sin(g.yaw) * Math.cos(g.pitch),
      Math.sin(g.pitch),
      Math.cos(g.yaw) * Math.cos(g.pitch)
    ];
    g.pos = v3.add(g.pos, v3.mul(fwd, g.speed * dt));

    // Gentle soft boundary turnback
    const dCenter = Math.hypot(g.pos[0], g.pos[2]);
    if (dCenter > 92) {
      const toC = Math.atan2(-g.pos[0], -g.pos[2]);
      let diff = toC - g.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      g.yaw += diff * dt * 1.5;
    }

    const groundY = Math.max(2.2, this.world.sampleHeight(g.pos[0], g.pos[2]) + 3.2);
    if (g.pos[1] < groundY) {
      g.pos[1] = groundY;
      g.pitch = Math.max(0.08, g.pitch);
    }
    if (g.pos[1] > 56) g.pos[1] = 56;

    // Wingtip contrails
    const right = [Math.cos(g.yaw), 0, -Math.sin(g.yaw)];
    for (const s of [-2.2, 2.2]) {
      this.spawnParticle(
        g.pos[0] + right[0] * s, g.pos[1], g.pos[2] + right[2] * s,
        0, 0, 0, boosting ? 0.35 : 0.92, boosting ? 0.92 : 0.96, 1.0,
        boosting ? 16 : 9, boosting ? 0.8 : 0.45, 0.75, "trail"
      );
    }

    // Wind rings scoring!
    if (g.comboTimer > 0) {
      g.comboTimer -= dt;
      if (g.comboTimer <= 0) g.combo = 1;
    }
    for (const ring of this.world.rings) {
      ring.pulse += dt * 2.5;
      if (ring.cooldown > 0) { ring.cooldown -= dt; continue; }
      const d = Math.hypot(g.pos[0] - ring.x, g.pos[1] - ring.y, g.pos[2] - ring.z);
      if (d < 5.6) {
        ring.cooldown = 5.0;
        const pts = 100 * g.combo;
        g.score += pts;
        g.combo = Math.min(10, g.combo + 1);
        g.comboTimer = 9.0;
        g.speed = Math.min(54, g.speed + 12);
        this.audio.playRing(g.combo);
        for (let k = 0; k < 24; k++) {
          this.spawnParticle(
            ring.x, ring.y, ring.z,
            (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18,
            1.0, 0.86, 0.32, 22, 0.95, 1.1, "firefly"
          );
        }
        if (this.cb.onRing) this.cb.onRing(g.score, g.combo, pts);
      }
    }

    // Dynamic chase camera
    const chaseDist = 11.5 + g.boost * 3.5;
    const targetPos = [
      g.pos[0] - fwd[0] * chaseDist,
      g.pos[1] - fwd[1] * chaseDist + 3.8,
      g.pos[2] - fwd[2] * chaseDist
    ];
    const k = 1 - Math.exp(-dt * 8.0);
    this.cam.pos = [
      lerp(this.cam.pos[0], targetPos[0], k),
      lerp(this.cam.pos[1], targetPos[1], k),
      lerp(this.cam.pos[2], targetPos[2], k)
    ];
    this.cam.target = v3.add(g.pos, v3.mul(fwd, 14));
    return clamp((g.speed - 18) / 36, 0.15, 1.0);
  }

  render(atmo, biome) {
    const gl = this.gl;
    if (!gl || !this.fboScene) return;

    const aspect = this.viewW / Math.max(this.viewH, 1);
    const fov = this.tool === "flight" ? (54 + this.glider.boost * 9) : 48;
    const proj = m4.perspective((fov * Math.PI) / 180, aspect, 0.6, 520);
    const view = m4.lookAt(this.cam.pos, this.cam.target, [0, 1, 0]);
    this.viewProj = m4.multiply(proj, view);
    this.invViewProj = m4.invert(this.viewProj);

    // 1. Render main 3D HDR scene to FBO
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboScene.fbo);
    gl.viewport(0, 0, this.fboScene.w, this.fboScene.h);
    gl.clearColor(atmo.horizon[0], atmo.horizon[1], atmo.horizon[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    // --- SKY ---
    gl.depthMask(false);
    gl.useProgram(this.pSky);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    const skyPos = gl.getAttribLocation(this.pSky, "aPos");
    gl.enableVertexAttribArray(skyPos);
    gl.vertexAttribPointer(skyPos, 3, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.pSky, "uViewProj"), false, this.viewProj);
    gl.uniform3fv(gl.getUniformLocation(this.pSky, "uCamPos"), this.cam.pos);
    gl.uniform1f(gl.getUniformLocation(this.pSky, "uTime"), this.time);
    gl.uniform3fv(gl.getUniformLocation(this.pSky, "uSunDir"), atmo.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.pSky, "uZenith"), atmo.zenith);
    gl.uniform3fv(gl.getUniformLocation(this.pSky, "uHorizon"), atmo.horizon);
    gl.uniform3fv(gl.getUniformLocation(this.pSky, "uSunCol"), atmo.sunCol);
    gl.uniform1f(gl.getUniformLocation(this.pSky, "uStars"), atmo.stars);
    gl.uniform1f(gl.getUniformLocation(this.pSky, "uAurora"), atmo.aurora);
    gl.uniform1f(gl.getUniformLocation(this.pSky, "uCloudCover"), atmo.cloudCover);
    gl.uniform1f(gl.getUniformLocation(this.pSky, "uLightning"), this.lightning);
    gl.drawArrays(gl.TRIANGLES, 0, 36);
    gl.depthMask(true);

    // --- TERRAIN ---
    gl.useProgram(this.pTerrain);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainVbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.terrainIbo);
    const tStride = 28;
    const tPos = gl.getAttribLocation(this.pTerrain, "aPos");
    const tNorm = gl.getAttribLocation(this.pTerrain, "aNormal");
    const tHeat = gl.getAttribLocation(this.pTerrain, "aHeat");
    gl.enableVertexAttribArray(tPos);
    gl.vertexAttribPointer(tPos, 3, gl.FLOAT, false, tStride, 0);
    gl.enableVertexAttribArray(tNorm);
    gl.vertexAttribPointer(tNorm, 3, gl.FLOAT, false, tStride, 12);
    gl.enableVertexAttribArray(tHeat);
    gl.vertexAttribPointer(tHeat, 1, gl.FLOAT, false, tStride, 24);

    gl.uniformMatrix4fv(gl.getUniformLocation(this.pTerrain, "uViewProj"), false, this.viewProj);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uTime"), this.time);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uCamPos"), this.cam.pos);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uLightDir"), atmo.lightDir);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uSunCol"), atmo.sunCol);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uAmbSky"), atmo.ambSky);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uAmbGnd"), atmo.ambGnd);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uFogCol"), atmo.fog);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uFogDensity"), atmo.fogDensity);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uSunInt"), atmo.sunInt);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uLampGlow"), atmo.lamp);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uWaveAmp"), this.waveScale);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uSandCol"), biome.sand);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uGrassCol"), biome.grass);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uMeadowCol"), biome.meadow);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uRockCol"), biome.rock);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uSnowCol"), biome.snow);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uSnowLine"), biome.snowLine);

    const brushOn = this.tool !== "orbit" && this.tool !== "flight" && this.brushHit.active;
    const brushColor = this.tool === "lower" ? [1.0, 0.36, 0.48] : this.tool === "lava" ? [1.0, 0.52, 0.14] : [0.28, 0.92, 1.0];
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uBrushPos"), this.brushHit.pos);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uBrushRadius"), this.brushRadius);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uBrushActive"), brushOn ? 1.0 : 0.0);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uBrushCol"), brushColor);
    gl.uniform3fv(gl.getUniformLocation(this.pTerrain, "uBeaconPos"), this.world.beacon.pos);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uBeaconAngle"), this.world.beacon.angle);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uBeaconActive"), this.world.beacon.active ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(this.pTerrain, "uLightning"), this.lightning);
    gl.drawElements(gl.TRIANGLES, this.terrainIdxCount, gl.UNSIGNED_SHORT, 0);

    // --- PROPS (Trees, Lighthouse, Torii, Houses, Lanterns, Boats, Birds, Rings, Glider) ---
    gl.useProgram(this.pProp);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.pProp, "uViewProj"), false, this.viewProj);
    gl.uniform1f(gl.getUniformLocation(this.pProp, "uTime"), this.time);
    gl.uniform3fv(gl.getUniformLocation(this.pProp, "uCamPos"), this.cam.pos);
    gl.uniform3fv(gl.getUniformLocation(this.pProp, "uLightDir"), atmo.lightDir);
    gl.uniform3fv(gl.getUniformLocation(this.pProp, "uSunCol"), atmo.sunCol);
    gl.uniform3fv(gl.getUniformLocation(this.pProp, "uAmbSky"), atmo.ambSky);
    gl.uniform3fv(gl.getUniformLocation(this.pProp, "uAmbGnd"), atmo.ambGnd);
    gl.uniform3fv(gl.getUniformLocation(this.pProp, "uFogCol"), atmo.fog);
    gl.uniform1f(gl.getUniformLocation(this.pProp, "uFogDensity"), atmo.fogDensity);
    gl.uniform1f(gl.getUniformLocation(this.pProp, "uSunInt"), atmo.sunInt);
    gl.uniform1f(gl.getUniformLocation(this.pProp, "uLampGlow"), atmo.lamp);
    gl.uniform1f(gl.getUniformLocation(this.pProp, "uLightning"), this.lightning);

    const pLoc = {
      pos: gl.getAttribLocation(this.pProp, "aPos"),
      norm: gl.getAttribLocation(this.pProp, "aNormal"),
      col: gl.getAttribLocation(this.pProp, "aColor"),
      em: gl.getAttribLocation(this.pProp, "aEmissive"),
      model: gl.getUniformLocation(this.pProp, "uModel"),
      sway: gl.getUniformLocation(this.pProp, "uSway")
    };

    const drawMesh = (mesh, model, sway = 0) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
      gl.enableVertexAttribArray(pLoc.pos);
      gl.vertexAttribPointer(pLoc.pos, 3, gl.FLOAT, false, 40, 0);
      gl.enableVertexAttribArray(pLoc.norm);
      gl.vertexAttribPointer(pLoc.norm, 3, gl.FLOAT, false, 40, 12);
      gl.enableVertexAttribArray(pLoc.col);
      gl.vertexAttribPointer(pLoc.col, 3, gl.FLOAT, false, 40, 24);
      gl.enableVertexAttribArray(pLoc.em);
      gl.vertexAttribPointer(pLoc.em, 1, gl.FLOAT, false, 40, 36);
      gl.uniformMatrix4fv(pLoc.model, false, model);
      gl.uniform1f(pLoc.sway, sway);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    };

    for (const p of this.world.props) {
      const m = m4.composeTRS([p.x, p.y - 0.15, p.z], p.yaw, 0, 0, p.scale);
      if (p.type === "tree") {
        const mesh = p.variant === 1 ? this.meshSakura : p.variant === 2 ? this.meshCypress : this.meshPine;
        drawMesh(mesh, m, this.weather === "storm" ? 0.55 : 0.22);
      } else if (p.type === "lighthouse") {
        drawMesh(this.meshLighthouse, m, 0);
      } else if (p.type === "pagoda") {
        drawMesh(this.meshPagoda, m, 0);
      } else if (p.type === "torii") {
        drawMesh(this.meshTorii, m, 0);
      } else if (p.type === "house") {
        drawMesh(this.meshHouse, m, 0);
      } else if (p.type === "lantern") {
        drawMesh(this.meshLantern, m, 0);
      }
    }

    // Stylized drifting 3D clouds
    for (const c of this.clouds) {
      drawMesh(this.meshCloud, m4.composeTRS([c.x, c.y, c.z], c.yaw, 0, 0, c.scale), 0);
    }

    // True 3D warm golden floating sky lanterns!
    for (const l of this.floatingLanterns) {
      const fadeS = l.scale * Math.min(1, l.life / 2.5);
      drawMesh(this.meshFloatLantern, m4.composeTRS([l.x, l.y, l.z], this.time * 0.35 + l.phase, 0, Math.sin(this.time + l.phase) * 0.12, fadeS), 0);
    }

    // Boats bobbing with REAL Gerstner waves!
    for (const b of this.world.boats) {
      const wh = evalWaveHeight(b.x, b.z, this.time, this.waveScale);
      const wn = evalWaveNormal(b.x, b.z, this.time, this.waveScale);
      const pitch = wn[2] * 0.65;
      const roll = -wn[0] * 0.65;
      drawMesh(this.meshBoat, m4.composeTRS([b.x, wh - 0.15, b.z], b.yaw, pitch, roll, 1.15), 0);
    }

    // Boids seabirds
    for (const bird of this.birds) {
      const yaw = Math.atan2(bird.vel[0], bird.vel[2]);
      const flap = Math.sin(bird.phase) * 0.28;
      drawMesh(this.meshBird, m4.composeTRS(bird.pos, yaw, 0, flap, 1.05), 0);
    }

    // Sky-Glider wind rings (shown ONLY in flight mode so scenic island views stay spotless!)
    if (this.tool === "flight") {
      for (const ring of this.world.rings) {
        const scale = 1.15 + Math.sin(ring.pulse) * 0.06;
        drawMesh(this.meshRing, m4.composeTRS([ring.x, ring.y, ring.z], ring.yaw, 0, this.time * 0.4, scale), 0);
      }
    }

    // Playable Sky-Glider
    if (this.tool === "flight") {
      const g = this.glider;
      drawMesh(this.meshGlider, m4.composeTRS(g.pos, g.yaw, -g.pitch, -g.roll, 1.05), 0);
    }

    // Active Meteors
    for (const m of this.meteors) {
      drawMesh(this.meshMeteor, m4.composeTRS(m.pos, this.time * 3, this.time * 2, 0, 1.1), 0);
    }

    // --- OCEAN (Transparent blending with Beer-Lambert depth & foam) ---
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.pOcean);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.oceanVbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.oceanIbo);
    const oPos = gl.getAttribLocation(this.pOcean, "aXZ");
    gl.enableVertexAttribArray(oPos);
    gl.vertexAttribPointer(oPos, 2, gl.FLOAT, false, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.uniform1i(gl.getUniformLocation(this.pOcean, "uHeightTex"), 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.pOcean, "uViewProj"), false, this.viewProj);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uTime"), this.time);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uWorldSize"), WORLD_SIZE);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uWaveScale"), this.waveScale);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uRipplePos"), this.ripple.pos);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uRippleAge"), this.time - this.ripple.time);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uRippleAmp"), this.ripple.amp);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uCamPos"), this.cam.pos);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uSunDir"), atmo.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uZenith"), atmo.zenith);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uHorizon"), atmo.horizon);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uSunCol"), atmo.sunCol);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uFogCol"), atmo.fog);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uFogDensity"), atmo.fogDensity);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uSunInt"), atmo.sunInt);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uStars"), atmo.stars);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uBioGlow"), biome.bioNight * atmo.lamp);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uShallowCol"), biome.shallow);
    gl.uniform3fv(gl.getUniformLocation(this.pOcean, "uDeepCol"), biome.deep);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uClarity"), this.waterClarity);
    gl.uniform1f(gl.getUniformLocation(this.pOcean, "uLightning"), this.lightning);
    gl.drawElements(gl.TRIANGLES, this.oceanIdxCount, gl.UNSIGNED_SHORT, 0);

    // --- LIGHTHOUSE VOLUMETRIC ROTATING BEAM ---
    if (this.world.beacon.active && atmo.lamp > 0.12) {
      gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(this.pBeam);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.beamVbo);
      const bPos = gl.getAttribLocation(this.pBeam, "aPos");
      const bAlpha = gl.getAttribLocation(this.pBeam, "aAlpha");
      gl.enableVertexAttribArray(bPos);
      gl.vertexAttribPointer(bPos, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(bAlpha);
      gl.vertexAttribPointer(bAlpha, 1, gl.FLOAT, false, 16, 12);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.pBeam, "uViewProj"), false, this.viewProj);
      gl.uniform3fv(gl.getUniformLocation(this.pBeam, "uColor"), [1.0, 0.85, 0.48]);
      gl.uniform1f(gl.getUniformLocation(this.pBeam, "uStrength"), atmo.lamp * 0.24);
      const bm = m4.composeTRS(this.world.beacon.pos, -this.world.beacon.angle, -0.05, 0, 1);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.pBeam, "uModel"), false, bm);
      gl.drawArrays(gl.TRIANGLES, 0, this.beamCount);
      gl.depthMask(true);
    }

    // --- PARTICLES ---
    if (this.particles.length > 0) {
      let idx = 0;
      for (const p of this.particles) {
        const lifeT = clamp(p.life / p.maxLife, 0, 1);
        this.partData[idx++] = p.x;
        this.partData[idx++] = p.y;
        this.partData[idx++] = p.z;
        this.partData[idx++] = p.r;
        this.partData[idx++] = p.g;
        this.partData[idx++] = p.b;
        this.partData[idx++] = p.size;
        this.partData[idx++] = p.alpha * Math.sin(lifeT * Math.PI);
      }
      gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(this.pPart);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.partVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.partData.subarray(0, idx), gl.DYNAMIC_DRAW);
      const pPos = gl.getAttribLocation(this.pPart, "aPos");
      const pCol = gl.getAttribLocation(this.pPart, "aColor");
      const pSize = gl.getAttribLocation(this.pPart, "aSize");
      const pAlp = gl.getAttribLocation(this.pPart, "aAlpha");
      gl.enableVertexAttribArray(pPos);
      gl.vertexAttribPointer(pPos, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(pCol);
      gl.vertexAttribPointer(pCol, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(pSize);
      gl.vertexAttribPointer(pSize, 1, gl.FLOAT, false, 32, 24);
      gl.enableVertexAttribArray(pAlp);
      gl.vertexAttribPointer(pAlp, 1, gl.FLOAT, false, 32, 28);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.pPart, "uViewProj"), false, this.viewProj);
      gl.uniform1f(gl.getUniformLocation(this.pPart, "uPointScale"), this.fboScene.h * 0.11);
      gl.drawArrays(gl.POINTS, 0, this.particles.length);
      gl.depthMask(true);
    }

    // 2. HDR Bloom Pass + ACES Composite to Screen
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    const drawQuad = (prog) => {
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      const qLoc = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(qLoc);
      gl.vertexAttribPointer(qLoc, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBloomA.fbo);
    gl.viewport(0, 0, this.fboBloomA.w, this.fboBloomA.h);
    gl.useProgram(this.pBright);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboScene.tex);
    gl.uniform1i(gl.getUniformLocation(this.pBright, "uTex"), 0);
    drawQuad(this.pBright);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBloomB.fbo);
    gl.useProgram(this.pBlur);
    gl.bindTexture(gl.TEXTURE_2D, this.fboBloomA.tex);
    gl.uniform1i(gl.getUniformLocation(this.pBlur, "uTex"), 0);
    gl.uniform2f(gl.getUniformLocation(this.pBlur, "uDir"), 1.35 / this.fboBloomA.w, 0);
    drawQuad(this.pBlur);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBloomA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, this.fboBloomB.tex);
    gl.uniform2f(gl.getUniformLocation(this.pBlur, "uDir"), 0, 1.35 / this.fboBloomA.h);
    drawQuad(this.pBlur);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.pComp);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboScene.tex);
    gl.uniform1i(gl.getUniformLocation(this.pComp, "uScene"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fboBloomA.tex);
    gl.uniform1i(gl.getUniformLocation(this.pComp, "uBloom"), 1);
    gl.uniform1f(gl.getUniformLocation(this.pComp, "uBloomAmt"), this.bloomAmt);
    gl.uniform1f(gl.getUniformLocation(this.pComp, "uExposure"), this.exposure);
    gl.uniform1f(gl.getUniformLocation(this.pComp, "uTime"), this.time);
    drawQuad(this.pComp);
  }

  start() {
    const loop = (ts) => {
      if (!this._running) return;
      const dt = Math.min(0.05, (ts - this._lastTs) / 1000);
      this._lastTs = ts;
      this.update(dt);

      this._fpsAccum += dt;
      this._fpsFrames++;
      if (ts - this._lastStatMs > 450) {
        this.fps = Math.round(this._fpsFrames / Math.max(this._fpsAccum, 0.001));
        this._fpsAccum = 0;
        this._fpsFrames = 0;
        this._lastStatMs = ts;
        if (this.cb.onStats) {
          this.cb.onStats({
            fps: this.fps,
            props: this.world.props.length,
            particles: this.particles.length,
            hour: this.hour,
            speed: Math.round(this.glider.speed * 3.6),
            score: this.glider.score,
            combo: this.glider.combo
          });
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
