// =============================================================================
// SOLARIS — Procedural Archipelago Generator, Biomes, Terraforming & Undo
// =============================================================================

import { GRID_RES, WORLD_SIZE, WORLD_HALF, Noise2D, createRng, clamp, lerp, smoothstep } from "./math.js";

export const BIOMES = {
  mediterranean: {
    id: "mediterranean",
    label: "Средиземноморье",
    accent: "#38bdf8",
    sand: [0.92, 0.84, 0.64],
    grass: [0.22, 0.58, 0.25],
    meadow: [0.42, 0.69, 0.28],
    rock: [0.49, 0.46, 0.43],
    snow: [0.95, 0.96, 0.99],
    shallow: [0.06, 0.72, 0.76],
    deep: [0.03, 0.16, 0.36],
    foliage: [0.16, 0.49, 0.22],
    foliageAlt: [0.32, 0.62, 0.26],
    skyTint: [0.14, 0.48, 0.90],
    horizonTint: [0.74, 0.88, 0.98],
    snowLine: 19.5,
    bioNight: 0.25,
    defaultHour: 10.6,
    defaultWeather: "clear"
  },
  sakura: {
    id: "sakura",
    label: "Сакура",
    accent: "#ff7eb6",
    sand: [0.92, 0.82, 0.78],
    grass: [0.26, 0.56, 0.30],
    meadow: [0.54, 0.68, 0.38],
    rock: [0.43, 0.40, 0.46],
    snow: [0.98, 0.94, 0.97],
    shallow: [0.18, 0.68, 0.80],
    deep: [0.07, 0.16, 0.38],
    foliage: [0.99, 0.58, 0.76],
    foliageAlt: [1.0, 0.78, 0.88],
    skyTint: [0.56, 0.44, 0.78],
    horizonTint: [0.99, 0.76, 0.82],
    snowLine: 17.0,
    bioNight: 0.35,
    defaultHour: 16.8,
    defaultWeather: "sakura"
  },
  iceland: {
    id: "iceland",
    label: "Северные фьорды",
    accent: "#44f2a8",
    sand: [0.22, 0.24, 0.27],
    grass: [0.24, 0.42, 0.29],
    meadow: [0.36, 0.48, 0.30],
    rock: [0.30, 0.34, 0.40],
    snow: [0.92, 0.96, 1.0],
    shallow: [0.08, 0.56, 0.66],
    deep: [0.02, 0.11, 0.24],
    foliage: [0.11, 0.31, 0.24],
    foliageAlt: [0.16, 0.40, 0.30],
    skyTint: [0.08, 0.24, 0.48],
    horizonTint: [0.42, 0.62, 0.76],
    snowLine: 9.5,
    bioNight: 0.45,
    auroraBoost: true,
    defaultHour: 22.4,
    defaultWeather: "fog"
  },
  volcano: {
    id: "volcano",
    label: "Кальдера",
    accent: "#ff7340",
    sand: [0.19, 0.16, 0.16],
    grass: [0.26, 0.35, 0.20],
    meadow: [0.38, 0.40, 0.22],
    rock: [0.25, 0.22, 0.22],
    snow: [0.85, 0.80, 0.78],
    shallow: [0.08, 0.46, 0.52],
    deep: [0.05, 0.08, 0.16],
    foliage: [0.18, 0.34, 0.18],
    foliageAlt: [0.45, 0.30, 0.14],
    skyTint: [0.34, 0.16, 0.24],
    horizonTint: [0.92, 0.46, 0.28],
    snowLine: 26.0,
    bioNight: 0.25,
    volcanic: true,
    defaultHour: 18.6,
    defaultWeather: "clear"
  },
  biolum: {
    id: "biolum",
    label: "Биолюм",
    accent: "#3cf0ff",
    sand: [0.16, 0.26, 0.34],
    grass: [0.08, 0.36, 0.38],
    meadow: [0.14, 0.52, 0.48],
    rock: [0.16, 0.22, 0.32],
    snow: [0.76, 0.96, 1.0],
    shallow: [0.04, 0.88, 0.96],
    deep: [0.02, 0.08, 0.24],
    foliage: [0.10, 0.78, 0.82],
    foliageAlt: [0.36, 0.58, 0.99],
    skyTint: [0.04, 0.14, 0.32],
    horizonTint: [0.08, 0.38, 0.52],
    snowLine: 15.5,
    bioNight: 1.45,
    auroraBoost: true,
    defaultHour: 23.2,
    defaultWeather: "clear"
  },
  tropical: {
    id: "tropical",
    label: "Тропики",
    accent: "#2dd4bf",
    sand: [0.97, 0.90, 0.68],
    grass: [0.14, 0.62, 0.22],
    meadow: [0.32, 0.78, 0.28],
    rock: [0.46, 0.42, 0.38],
    snow: [0.96, 0.96, 0.94],
    shallow: [0.02, 0.86, 0.82],
    deep: [0.01, 0.20, 0.44],
    foliage: [0.10, 0.58, 0.20],
    foliageAlt: [0.28, 0.76, 0.26],
    skyTint: [0.06, 0.46, 0.86],
    horizonTint: [0.48, 0.88, 0.94],
    snowLine: 26.0,
    bioNight: 0.6,
    defaultHour: 11.4,
    defaultWeather: "clear"
  }
};

export class WorldData {
  constructor() {
    this.res = GRID_RES;
    this.size = WORLD_SIZE;
    this.heights = new Float32Array(this.res * this.res);
    this.heats = new Float32Array(this.res * this.res);
    this.texData = new Uint8Array(this.res * this.res);
    this.props = []; // { id, type, x, y, z, yaw, scale, variant }
    this.boats = [];
    this.rings = []; // glider wind rings
    this.undoStack = [];
    this.nextId = 1;
    this.seed = 4219;
    this.biomeKey = "mediterranean";
    this.dirty = true;
    this.volcanoPeak = [0, 12, 0];
    this.beacon = { active: false, pos: [0, 12, 0], angle: 0 };
  }

  idx(ix, iz) {
    return iz * this.res + ix;
  }

  gridToWorld(ix, iz) {
    const tX = ix / (this.res - 1);
    const tZ = iz / (this.res - 1);
    return [tX * this.size - WORLD_HALF, tZ * this.size - WORLD_HALF];
  }

  worldToGrid(x, z) {
    const fx = ((x + WORLD_HALF) / this.size) * (this.res - 1);
    const fz = ((z + WORLD_HALF) / this.size) * (this.res - 1);
    return [fx, fz];
  }

  sampleHeight(x, z) {
    const [fx, fz] = this.worldToGrid(x, z);
    if (fx < 0 || fz < 0 || fx >= this.res - 1 || fz >= this.res - 1) return -8.5;
    const x0 = Math.floor(fx), z0 = Math.floor(fz);
    const tx = fx - x0, tz = fz - z0;
    const h00 = this.heights[this.idx(x0, z0)];
    const h10 = this.heights[this.idx(x0 + 1, z0)];
    const h01 = this.heights[this.idx(x0, z0 + 1)];
    const h11 = this.heights[this.idx(x0 + 1, z0 + 1)];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  }

  sampleNormal(x, z) {
    const e = this.size / (this.res - 1);
    const hl = this.sampleHeight(x - e, z);
    const hr = this.sampleHeight(x + e, z);
    const hd = this.sampleHeight(x, z - e);
    const hu = this.sampleHeight(x, z + e);
    const nx = hl - hr;
    const ny = 2 * e;
    const nz = hd - hu;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  pushUndo() {
    if (this.undoStack.length >= 12) this.undoStack.shift();
    this.undoStack.push({
      heights: new Float32Array(this.heights),
      heats: new Float32Array(this.heats),
      props: this.props.map((p) => ({ ...p }))
    });
  }

  popUndo() {
    if (!this.undoStack.length) return false;
    const snap = this.undoStack.pop();
    this.heights.set(snap.heights);
    this.heats.set(snap.heats);
    this.props = snap.props;
    this.refreshBeacon();
    this.dirty = true;
    return true;
  }

  generate(seed = this.seed, biomeKey = this.biomeKey) {
    this.seed = seed | 0;
    this.biomeKey = biomeKey;
    this.undoStack = [];
    const biome = BIOMES[biomeKey] || BIOMES.mediterranean;
    const rng = createRng(this.seed);
    const n1 = new Noise2D(this.seed);
    const n2 = new Noise2D(this.seed + 911);

    // 3–4 main island lobes for a dramatic archipelago silhouette
    const lobes = [
      { x: (rng() - 0.5) * 10, z: (rng() - 0.5) * 10, r: 29 + rng() * 8, h: biome.volcanic ? 26 : 19 + rng() * 6 },
      { x: 28 + (rng() - 0.5) * 14, z: -20 + (rng() - 0.5) * 16, r: 17 + rng() * 7, h: 11 + rng() * 6 },
      { x: -30 + (rng() - 0.5) * 14, z: 18 + (rng() - 0.5) * 16, r: 18 + rng() * 6, h: 12 + rng() * 6 },
      { x: -16 + (rng() - 0.5) * 12, z: -34 + (rng() - 0.5) * 10, r: 12 + rng() * 5, h: 7 + rng() * 4 }
    ];

    let maxH = -99;
    let peak = [0, 12, 0];

    for (let iz = 0; iz < this.res; iz++) {
      for (let ix = 0; ix < this.res; ix++) {
        const [x, z] = this.gridToWorld(ix, iz);
        // Domain warp for organic coastlines
        const wx = x + (n1.fbm(x * 0.022, z * 0.022, 3) - 0.5) * 18;
        const wz = z + (n2.fbm(x * 0.022 + 9, z * 0.022 + 4, 3) - 0.5) * 18;

        let base = 0;
        for (let l = 0; l < lobes.length; l++) {
          const lb = lobes[l];
          const d = Math.hypot(wx - lb.x, wz - lb.z) / lb.r;
          const m = Math.max(0, 1 - d * d);
          base = Math.max(base, m * m * lb.h);
        }

        const ridge = n1.ridged(wx * 0.042, wz * 0.042, 4);
        const detail = n2.fbm(wx * 0.068, wz * 0.068, 4);
        let h = -8.2 + base * (0.68 + ridge * 0.42 + (detail - 0.5) * 0.34);

        // Volcanic caldera carve on main island
        let heat = 0;
        if (biome.volcanic) {
          const cd = Math.hypot(x - lobes[0].x, z - lobes[0].z);
          if (cd < 7.5) {
            const cup = smoothstep(7.5, 2.2, cd);
            h -= cup * 10.5;
            heat = Math.max(heat, smoothstep(6.2, 2.5, cd) * 0.92);
          }
          // Glowing lava channels down slope
          if (cd > 5.0 && cd < 22.0 && h > 0.5) {
            const channel = Math.abs(Math.sin(Math.atan2(z - lobes[0].z, x - lobes[0].x) * 3 + detail * 2.5));
            if (channel < 0.09) heat = Math.max(heat, (1 - channel / 0.09) * smoothstep(22, 7, cd) * 0.85);
          }
        }

        // Smooth radial circular edge sink so seabed vanishes seamlessly into deep ocean (zero square seam!)
        const edgeDist = Math.hypot(x, z) / WORLD_HALF;
        h = lerp(h, -15.5, smoothstep(0.60, 0.94, edgeDist));

        const i = this.idx(ix, iz);
        this.heights[i] = clamp(h, -15.5, 29.0);
        this.heats[i] = heat;

        if (this.heights[i] > maxH) {
          maxH = this.heights[i];
          peak = [x, this.heights[i], z];
        }
      }
    }

    this.volcanoPeak = [lobes[0].x, Math.max(8, this.sampleHeight(lobes[0].x, lobes[0].z)), lobes[0].z];
    this.props = [];
    this.boats = [];
    this.rings = [];

    // Auto-populate rich sanctuary & nature!
    this.populateStarterWorld(rng, biome, lobes, peak);
    this.refreshBeacon();
    this.dirty = true;
  }

  flattenPad(wx, wz, radius, targetH) {
    const [cx, cz] = this.worldToGrid(wx, wz);
    const span = Math.ceil((radius / this.size) * this.res) + 1;
    for (let dz = -span; dz <= span; dz++) {
      const iz = Math.round(cz + dz);
      if (iz < 1 || iz >= this.res - 1) continue;
      for (let dx = -span; dx <= span; dx++) {
        const ix = Math.round(cx + dx);
        if (ix < 1 || ix >= this.res - 1) continue;
        const [gx, gz] = this.gridToWorld(ix, iz);
        const d = Math.hypot(gx - wx, gz - wz);
        if (d > radius) continue;
        const f = smoothstep(radius, radius * 0.45, d);
        const i = this.idx(ix, iz);
        this.heights[i] = lerp(this.heights[i], targetH, f);
      }
    }
  }

  populateStarterWorld(rng, biome, lobes, peak) {
    if (biome.id === "sakura") {
      // Iconic Japanese 3-tier Vermilion Pagoda + shoreline Torii wading in lagoon!
      const pg = this.findSpotNear(lobes[1].x, lobes[1].z, 12, 3.0, 17.0, rng) || peak;
      this.flattenPad(pg[0], pg[2], 6.5, pg[1]);
      this.props.push({ id: this.nextId++, type: "pagoda", x: pg[0], y: pg[1], z: pg[2], yaw: rng() * Math.PI * 2, scale: 1.05, variant: 1 });

      // Miyajima-style vermilion Torii standing right in the shallow turquoise lagoon!
      let placedTorii = null;
      for (let i = 0; i < 240; i++) {
        const a = rng() * Math.PI * 2;
        const r = 12 + rng() * 34;
        const tx = Math.cos(a) * r, tz = Math.sin(a) * r;
        const th = this.sampleHeight(tx, tz);
        if (th >= -0.9 && th <= 0.7) {
          placedTorii = [tx, Math.min(0.05, th), tz];
          break;
        }
      }
      if (placedTorii) {
        this.props.push({ id: this.nextId++, type: "torii", x: placedTorii[0], y: -0.15, z: placedTorii[2], yaw: Math.atan2(-placedTorii[0], -placedTorii[2]), scale: 1.25, variant: 1 });
      }
    } else {
      // Iconic Lighthouse on leveled stone terrace pad
      const lh = this.findSpotNear(lobes[1].x, lobes[1].z, 12, 3.0, 18.0, rng) || peak;
      this.flattenPad(lh[0], lh[2], 6.0, lh[1]);
      this.props.push({ id: this.nextId++, type: "lighthouse", x: lh[0], y: lh[1], z: lh[2], yaw: rng() * Math.PI * 2, scale: 1.05, variant: 0 });

      const tg = this.findSpotNear(lobes[2].x, lobes[2].z, 12, 2.4, 16.0, rng);
      if (tg) {
        this.flattenPad(tg[0], tg[2], 5.0, tg[1]);
        this.props.push({ id: this.nextId++, type: "torii", x: tg[0], y: tg[1], z: tg[2], yaw: Math.atan2(-tg[0], -tg[2]), scale: 1.0, variant: 0 });
      }
    }

    // Place Cozy Lantern Villa near meadow on leveled terrace
    const wm = this.findSpotNear(lobes[0].x + 12, lobes[0].z + 10, 14, 2.4, 14.0, rng);
    if (wm) {
      this.flattenPad(wm[0], wm[2], 5.0, wm[1]);
      this.props.push({ id: this.nextId++, type: "house", x: wm[0], y: wm[1], z: wm[2], yaw: rng() * Math.PI * 2, scale: 1.0, variant: 0 });
    }

    // Scatter glowing garden lanterns along beaches & sanctuary
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2;
      const r = 10 + rng() * 34;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = this.sampleHeight(x, z);
      if (h > 1.3 && h < 12.5) {
        this.props.push({ id: this.nextId++, type: "lantern", x, y: h, z, yaw: rng() * 6.28, scale: 0.9 + rng() * 0.25, variant: 0 });
      }
    }

    // Dense lush forest (pine or sakura based on biome!)
    const targetTrees = biome.id === "volcano" ? 65 : 135;
    let placed = 0;
    for (let tries = 0; tries < 950 && placed < targetTrees; tries++) {
      const x = (rng() - 0.5) * 108;
      const z = (rng() - 0.5) * 108;
      const h = this.sampleHeight(x, z);
      if (h < 2.1 || h > biome.snowLine - 2.0) continue;
      if (this.heats[this.idx(Math.round(this.worldToGrid(x, z)[0]), Math.round(this.worldToGrid(x, z)[1]))] > 0.2) continue;
      const n = this.sampleNormal(x, z);
      if (n[1] < 0.78) continue;
      // Avoid overlapping lighthouse/torii
      let blocked = false;
      for (let j = 0; j < Math.min(this.props.length, 4); j++) {
        if (Math.hypot(this.props[j].x - x, this.props[j].z - z) < 5.5) { blocked = true; break; }
      }
      if (blocked) continue;
      this.props.push({
        id: this.nextId++,
        type: "tree",
        x, y: h, z,
        yaw: rng() * Math.PI * 2,
        scale: 0.72 + rng() * 0.65,
        variant: biome.id === "sakura" ? 1 : (rng() < 0.25 ? 2 : 0) // 0 pine, 1 sakura, 2 cypress/bright
      });
      placed++;
    }

    // Add 3 serene sailboats circling the archipelago
    for (let i = 0; i < 3; i++) {
      this.boats.push({
        angle: (i / 3) * Math.PI * 2 + rng() * 0.4,
        radius: 44 + i * 7.5 + rng() * 3,
        speed: (0.045 + rng() * 0.025) * (i % 2 === 0 ? 1 : -1),
        x: 0, z: 0, yaw: 0,
        sailColor: i === 0 ? [1.0, 0.96, 0.88] : i === 1 ? [1.0, 0.72, 0.56] : [0.76, 0.92, 1.0]
      });
    }

    // Place 8 glowing Sky-Glider wind rings around scenic points!
    const ringCount = 8;
    for (let i = 0; i < ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2;
      const r = 30 + (i % 2) * 14;
      const rx = Math.cos(a) * r;
      const rz = Math.sin(a) * r;
      const ry = Math.max(12, this.sampleHeight(rx, rz) + 8.5 + (i % 3) * 3.5);
      this.rings.push({
        x: rx, y: ry, z: rz,
        yaw: a + Math.PI * 0.5,
        cooldown: 0,
        pulse: i * 0.9
      });
    }
  }

  findSpotNear(cx, cz, radius, minH, maxH, rng) {
    for (let i = 0; i < 120; i++) {
      const a = rng() * Math.PI * 2;
      const r = rng() * radius;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const h = this.sampleHeight(x, z);
      const n = this.sampleNormal(x, z);
      if (h >= minH && h <= maxH && n[1] > 0.84) return [x, h, z];
    }
    return null;
  }

  refreshBeacon() {
    const lh = this.props.find((p) => p.type === "lighthouse");
    if (lh) {
      this.beacon.active = true;
      this.beacon.pos = [lh.x, lh.y + 8.2 * lh.scale, lh.z];
    } else {
      this.beacon.active = false;
    }
  }

  applyBrush(wx, wz, radius, strength, mode = "raise") {
    const [cx, cz] = this.worldToGrid(wx, wz);
    const cellSpan = Math.ceil((radius / this.size) * this.res) + 1;
    let targetH = this.sampleHeight(wx, wz);

    for (let dz = -cellSpan; dz <= cellSpan; dz++) {
      const iz = Math.round(cz + dz);
      if (iz < 1 || iz >= this.res - 1) continue;
      for (let dx = -cellSpan; dx <= cellSpan; dx++) {
        const ix = Math.round(cx + dx);
        if (ix < 1 || ix >= this.res - 1) continue;
        const [gx, gz] = this.gridToWorld(ix, iz);
        const dist = Math.hypot(gx - wx, gz - wz);
        if (dist > radius) continue;
        const falloff = smoothstep(radius, 0, dist);
        const i = this.idx(ix, iz);
        if (mode === "raise") {
          this.heights[i] = clamp(this.heights[i] + strength * falloff, -11.5, 29.0);
        } else if (mode === "lower") {
          this.heights[i] = clamp(this.heights[i] - strength * falloff, -11.5, 29.0);
        } else if (mode === "flatten") {
          this.heights[i] = lerp(this.heights[i], targetH, falloff * Math.min(0.45, strength * 0.25));
        } else if (mode === "crater") {
          // Dramatic meteor impact crater + raised rim!
          const t = dist / radius;
          const delta = t < 0.65 ? -(1 - t / 0.65) * 6.5 : Math.sin(((t - 0.65) / 0.35) * Math.PI) * 2.2;
          this.heights[i] = clamp(this.heights[i] + delta * strength, -11.5, 29.0);
          if (t < 0.55) this.heats[i] = Math.max(this.heats[i], (1 - t / 0.55) * 0.95);
        } else if (mode === "lava") {
          this.heats[i] = clamp(this.heats[i] + falloff * 0.35, 0, 1);
          this.heights[i] = clamp(this.heights[i] + strength * falloff * 0.45, -11.5, 29.0);
        }
      }
    }

    // Re-seat props sitting inside the brush radius so nothing floats or sinks!
    for (let i = this.props.length - 1; i >= 0; i--) {
      const p = this.props[i];
      if (Math.hypot(p.x - wx, p.z - wz) <= radius + 1.5) {
        const nh = this.sampleHeight(p.x, p.z);
        if (nh < 0.45 && p.type !== "lantern") {
          this.props.splice(i, 1);
        } else {
          p.y = Math.max(0.2, nh);
        }
      }
    }

    this.refreshBeacon();
    this.dirty = true;
  }

  placeProp(type, x, z) {
    const h = this.sampleHeight(x, z);
    if (h < 0.55 && type !== "lantern") return null;
    if (type === "forest") {
      const biome = BIOMES[this.biomeKey];
      let added = 0;
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * 5.2;
        const tx = x + Math.cos(a) * r, tz = z + Math.sin(a) * r;
        const th = this.sampleHeight(tx, tz);
        if (th < 1.2) continue;
        this.props.push({
          id: this.nextId++,
          type: "tree",
          x: tx, y: th, z: tz,
          yaw: Math.random() * Math.PI * 2,
          scale: 0.72 + Math.random() * 0.65,
          variant: biome.id === "sakura" ? 1 : (Math.random() < 0.35 ? 2 : 0)
        });
        added++;
      }
      return added ? true : null;
    }

    const p = {
      id: this.nextId++,
      type,
      x, y: Math.max(0.1, h), z,
      yaw: Math.random() * Math.PI * 2,
      scale: type === "lighthouse" ? 1.05 : 1.0,
      variant: this.biomeKey === "sakura" ? 1 : 0
    };
    if (type === "lighthouse" || type === "pagoda" || type === "house") {
      this.flattenPad(x, z, type === "pagoda" ? 6.2 : 5.2, Math.max(1.2, h));
      p.y = Math.max(1.2, this.sampleHeight(x, z));
      this.dirty = true;
    }
    if (type === "lighthouse") {
      // Keep one main rotating lighthouse beacon (latest wins!)
      this.props.push(p);
      this.refreshBeacon();
    } else {
      this.props.push(p);
    }
    if (this.props.length > 420) this.props.shift();
    return p;
  }

  exportJSON() {
    return JSON.stringify({
      version: 1,
      seed: this.seed,
      biomeKey: this.biomeKey,
      heights: Array.from(this.heights, (v) => Number(v.toFixed(2))),
      heats: Array.from(this.heats, (v) => Number(v.toFixed(2))),
      props: this.props
    });
  }

  importJSON(raw) {
    const data = JSON.parse(raw);
    if (!data || !data.heights || data.heights.length !== this.heights.length) {
      throw new Error("Некорректный формат файла острова");
    }
    this.seed = data.seed || 1;
    this.biomeKey = BIOMES[data.biomeKey] ? data.biomeKey : "mediterranean";
    this.heights.set(data.heights);
    if (data.heats) this.heats.set(data.heats);
    this.props = Array.isArray(data.props) ? data.props : [];
    this.refreshBeacon();
    this.dirty = true;
  }

  buildTerrainMesh() {
    const n = this.res;
    const verts = new Float32Array(n * n * 7); // pos(3) normal(3) heat(1)
    let p = 0;
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const [x, z] = this.gridToWorld(ix, iz);
        const idx = this.idx(ix, iz);
        const h = this.heights[idx];
        const norm = this.sampleNormal(x, z);
        verts[p++] = x;
        verts[p++] = h;
        verts[p++] = z;
        verts[p++] = norm[0];
        verts[p++] = norm[1];
        verts[p++] = norm[2];
        verts[p++] = this.heats[idx];

        // Pack height [ -12, +30 ] -> [ 0, 255 ] for exact GPU ocean depth & foam
        this.texData[idx] = Math.round(clamp((h + 12) / 42, 0, 1) * 255);
      }
    }
    this.dirty = false;
    return verts;
  }

  buildIndices() {
    const n = this.res;
    const indices = new Uint16Array((n - 1) * (n - 1) * 6);
    let p = 0;
    for (let iz = 0; iz < n - 1; iz++) {
      for (let ix = 0; ix < n - 1; ix++) {
        const a = iz * n + ix;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        indices[p++] = a; indices[p++] = c; indices[p++] = b;
        indices[p++] = b; indices[p++] = c; indices[p++] = d;
      }
    }
    return indices;
  }
}
