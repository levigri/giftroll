// =============================================================================
// SOLARIS — Studio Application Controller & Interactive Input Wiring
// =============================================================================

import { WorldData, BIOMES } from "./world.js";
import { SolarisAudio } from "./audio.js";
import { SolarisEngine } from "./engine.js";

const canvas = document.getElementById("gl-canvas");
const world = new WorldData();
world.generate(4219, "mediterranean");

const audio = new SolarisAudio();

const toastEl = document.getElementById("toast");
let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2300);
}

function formatHour(h) {
  const hh = Math.floor(((h % 24) + 24) % 24);
  const mm = Math.floor((((h % 24) + 24) % 1) * 60);
  return String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
}

function syncSolarUI(h) {
  const el = document.getElementById("s-hour");
  el.value = String(((h % 24) + 24) % 24);
  document.getElementById("v-hour").textContent = formatHour(h);
  document.getElementById("solar-icon").textContent = h >= 6 && h < 18.8 ? "☀" : h >= 18.8 && h < 20.5 ? "🌇" : "☾";
}

function updateSliderFill(el) {
  const pct = ((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100;
  el.style.setProperty("--pct", pct.toFixed(1) + "%");
}

const engine = new SolarisEngine(canvas, world, audio, {
  onRing(score, combo, pts) {
    toast(`+${pts} · Кольцо ветра! Комбо ×${combo}`);
  },
  onStats(s) {
    document.getElementById("st-fps").textContent = String(s.fps);
    document.getElementById("st-props").textContent = String(s.props);
    document.getElementById("st-fx").textContent = String(s.particles);
    const dot = document.getElementById("fps-dot");
    dot.style.background = s.fps >= 42 ? "#44f2a8" : s.fps >= 22 ? "#ffbe55" : "#ff5d8f";
    dot.style.boxShadow = `0 0 8px ${dot.style.background}`;

    if (engine.autoDay) syncSolarUI(s.hour);
    if (engine.tool === "flight") {
      document.getElementById("f-spd").textContent = String(s.speed);
      document.getElementById("f-score").textContent = String(s.score);
      document.getElementById("f-combo").textContent = "x" + s.combo;
    }
  }
});

// Keep studio drawer cleanly below top-right controls at every width
function layoutPanel() {
  const tr = document.querySelector(".top-right");
  const st = document.getElementById("studio");
  if (tr && st) st.style.top = Math.ceil(tr.getBoundingClientRect().bottom + 10) + "px";
}
layoutPanel();
window.addEventListener("resize", () => { engine.resize(); layoutPanel(); });

// Hide intro smoothly
const intro = document.getElementById("intro");
const hideIntro = () => intro.classList.add("gone");
setTimeout(hideIntro, 2600);

// -----------------------------------------------------------------------------
// Biome & Weather Application
// -----------------------------------------------------------------------------
function applyBiome(key, regenerate = true) {
  const b = BIOMES[key];
  if (!b) return;
  document.documentElement.style.setProperty("--accent", b.accent);
  document.documentElement.style.setProperty("--accent-soft", b.accent + "33");
  document.documentElement.style.setProperty("--accent-glow", b.accent + "7a");
  document.getElementById("biome-label").textContent = b.label.toUpperCase();
  document.querySelectorAll("[data-biome]").forEach((el) => {
    el.classList.toggle("active", el.dataset.biome === key);
  });

  if (regenerate) {
    world.generate(world.seed, key);
  } else {
    world.biomeKey = key;
    world.dirty = true;
  }
  engine.buildAssets();
  engine.rebuildWorldMesh();
  engine.hour = b.defaultHour;
  syncSolarUI(engine.hour);
  setWeather(b.defaultWeather, false);
  toast(`Биом: ${b.label}`);
}

function setWeather(w, showToast = true) {
  engine.weather = w;
  document.querySelectorAll("[data-weather]").forEach((b) => {
    b.classList.toggle("active", b.dataset.weather === w);
  });
  if (showToast) {
    const names = { clear: "Ясное небо", fog: "Атмосферный туман", sakura: "Ветер с лепестками", storm: "Гроза и молнии" };
    toast(names[w] || w);
  }
}

document.querySelectorAll("[data-biome]").forEach((btn) => {
  btn.addEventListener("click", () => applyBiome(btn.dataset.biome, true));
});
document.querySelectorAll("[data-weather]").forEach((btn) => {
  btn.addEventListener("click", () => setWeather(btn.dataset.weather, true));
});

// Seed generator
document.getElementById("btn-gen").addEventListener("click", () => {
  const seed = Number(document.getElementById("in-seed").value) || Math.floor(Math.random() * 99999);
  world.generate(seed, world.biomeKey);
  engine.buildAssets();
  engine.rebuildWorldMesh();
  toast(`Создан архипелаг #${seed}`);
});
document.getElementById("btn-rand").addEventListener("click", () => {
  const seed = Math.floor(1000 + Math.random() * 89999);
  document.getElementById("in-seed").value = String(seed);
  world.generate(seed, world.biomeKey);
  engine.buildAssets();
  engine.rebuildWorldMesh();
  toast(`Новый мир #${seed}`);
});

// Time of day scrubber
document.getElementById("s-hour").addEventListener("input", (e) => {
  engine.hour = Number(e.target.value);
  syncSolarUI(engine.hour);
});
document.getElementById("btn-autoday").addEventListener("click", (e) => {
  engine.autoDay = !engine.autoDay;
  e.currentTarget.classList.toggle("active", engine.autoDay);
  e.currentTarget.textContent = engine.autoDay ? "❚❚" : "▶";
  toast(engine.autoDay ? "Авто-цикл дня и ночи включён" : "Цикл времени остановлен");
});

// Sliders
function bindSlider(id, valId, fmt, cb) {
  const el = document.getElementById(id);
  updateSliderFill(el);
  el.addEventListener("input", () => {
    const v = Number(el.value);
    document.getElementById(valId).textContent = fmt(v);
    updateSliderFill(el);
    cb(v);
  });
}
bindSlider("s-wave", "v-wave", (v) => v.toFixed(2) + "×", (v) => engine.waveScale = v);
bindSlider("s-clarity", "v-clarity", (v) => v.toFixed(2) + "×", (v) => engine.waterClarity = v);
bindSlider("s-bloom", "v-bloom", (v) => v.toFixed(2), (v) => engine.bloomAmt = v);
bindSlider("s-exp", "v-exp", (v) => v.toFixed(2), (v) => engine.exposure = v);

const brushEl = document.getElementById("s-brush");
updateSliderFill(brushEl);
brushEl.addEventListener("input", () => {
  engine.brushRadius = Number(brushEl.value);
  updateSliderFill(brushEl);
});

// Quality
document.querySelectorAll("[data-qual]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-qual]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    engine.qualityScale = Number(btn.dataset.qual);
    engine.resize();
  });
});

// -----------------------------------------------------------------------------
// Dock Groups, Tools & Contextual Sub-bars
// -----------------------------------------------------------------------------
let activeGroup = "orbit";
let lastTerraTool = "raise";
let lastBuildTool = "forest";

function setTool(tool) {
  engine.tool = tool;
  document.querySelectorAll("[data-tool]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === tool);
  });
  if (["raise", "lower", "flatten", "lava"].includes(tool)) lastTerraTool = tool;
  if (["forest", "lighthouse", "pagoda", "torii", "house", "lantern"].includes(tool)) lastBuildTool = tool;
  canvas.classList.toggle("tool-active", tool !== "orbit" && tool !== "flight");
}

function setGroup(group) {
  activeGroup = group;
  document.querySelectorAll("[data-group]").forEach((b) => {
    b.classList.toggle("active", b.dataset.group === group);
  });
  document.getElementById("sub-terra").classList.toggle("open", group === "terra");
  document.getElementById("sub-build").classList.toggle("open", group === "build");
  document.getElementById("sub-events").classList.toggle("open", group === "events");
  document.getElementById("flight-hud").classList.toggle("active", group === "flight");

  const hint = document.getElementById("hint-line");
  if (group === "orbit") {
    setTool("orbit");
    hint.textContent = "ЛКМ — облёт камеры · Колесо — зум · Двигай солнце сверху, чтобы менять время суток";
  } else if (group === "terra") {
    setTool(lastTerraTool);
    engine.cam.autoOrbit = false;
    document.getElementById("btn-orbit").classList.remove("active");
    hint.textContent = "ЛКМ по острову — скульптура рельефа · ПКМ — вращать камеру · Ctrl+Z — отмена";
  } else if (group === "build") {
    setTool(lastBuildTool);
    engine.cam.autoOrbit = false;
    document.getElementById("btn-orbit").classList.remove("active");
    hint.textContent = "Клик по острову — разместить объект · ПКМ — вращать камеру";
  } else if (group === "events") {
    setTool("orbit");
    hint.textContent = "Вызывай метеориты, извержения вулкана, фестивали фонариков и молнии!";
  } else if (group === "flight") {
    engine.cam.autoOrbit = false;
    document.getElementById("btn-orbit").classList.remove("active");
    document.getElementById("btn-orbit").setAttribute("aria-pressed", "false");
    engine.enterFlightMode();
    canvas.classList.remove("tool-active");
    hint.textContent = "WASD / Стрелки — управление планером · Shift / Space — турбо · Пролетай сквозь золотые кольца!";
    toast("Режим полёта активирован!");
  }
}

document.querySelectorAll("[data-group]").forEach((btn) => {
  btn.addEventListener("click", () => setGroup(btn.dataset.group));
});
document.querySelectorAll("[data-tool]").forEach((btn) => {
  btn.addEventListener("click", () => setTool(btn.dataset.tool));
});

// Events buttons
document.getElementById("ev-meteor").addEventListener("click", () => {
  engine.triggerMeteor();
  toast("Метеорит входит в атмосферу!");
});
document.getElementById("ev-volcano").addEventListener("click", () => {
  engine.triggerVolcano();
  toast("Извержение вулкана!");
});
document.getElementById("ev-lanterns").addEventListener("click", () => {
  engine.triggerLanterns();
  toast("Фестиваль небесных фонариков ✨");
});
document.getElementById("ev-lightning").addEventListener("click", () => {
  engine.lightning = 1.0;
  audio.playThunder(1.1);
  toast("Удар молнии!");
});

document.getElementById("btn-undo").addEventListener("click", () => {
  if (world.popUndo()) toast("Отменено");
  else toast("Нечего отменять");
});

// Top Right Controls
document.getElementById("btn-audio").addEventListener("click", async (e) => {
  const on = await audio.toggle();
  e.currentTarget.classList.toggle("active", on);
  e.currentTarget.setAttribute("aria-pressed", String(on));
  toast(on ? "Саундтрек и звуки природы включены" : "Звук выключен");
});

document.getElementById("btn-orbit").addEventListener("click", (e) => {
  engine.cam.autoOrbit = !engine.cam.autoOrbit;
  e.currentTarget.classList.toggle("active", engine.cam.autoOrbit);
  e.currentTarget.setAttribute("aria-pressed", String(engine.cam.autoOrbit));
});

document.getElementById("btn-studio").addEventListener("click", (e) => {
  layoutPanel();
  const st = document.getElementById("studio");
  const open = st.classList.toggle("collapsed") === false;
  e.currentTarget.classList.toggle("active", open);
  e.currentTarget.setAttribute("aria-expanded", String(open));
});

let uiHidden = false;
function toggleUI() {
  uiHidden = !uiHidden;
  document.getElementById("hud").classList.toggle("hidden-ui", uiHidden);
  document.getElementById("restore-ui").classList.toggle("visible", uiHidden);
}
document.getElementById("btn-hide").addEventListener("click", toggleUI);
document.getElementById("restore-ui").addEventListener("click", toggleUI);

document.getElementById("btn-shot").addEventListener("click", () => {
  try {
    const a = document.createElement("a");
    a.download = `solaris-world-${world.seed}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    toast("Открытка сохранена в PNG!");
  } catch (_) {
    toast("Ошибка сохранения снимка");
  }
});

// Save / Load World JSON
document.getElementById("btn-export").addEventListener("click", () => {
  const blob = new Blob([world.exportJSON()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.download = `solaris-${world.biomeKey}-${world.seed}.json`;
  a.href = url;
  a.click();
  URL.revokeObjectURL(url);
  toast("Остров сохранён в JSON");
});

const fileImport = document.getElementById("file-import");
document.getElementById("btn-import").addEventListener("click", () => fileImport.click());
fileImport.addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const text = await f.text();
    world.importJSON(text);
    applyBiome(world.biomeKey, false);
    document.getElementById("in-seed").value = String(world.seed);
    toast("Остров загружен!");
  } catch (err) {
    toast("Ошибка загрузки файла");
  }
  fileImport.value = "";
});

// -----------------------------------------------------------------------------
// Pointer & Sculpting / Building Input
// -----------------------------------------------------------------------------
const ptr = { down: false, orbit: false, sculpt: false, lx: 0, ly: 0 };
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

function applySculptAt(sx, sy) {
  const hit = engine.raycast(sx, sy);
  engine.brushHit.active = hit.hit;
  if (!hit.hit) return;
  engine.brushHit.pos = hit.pos;
  const t = engine.tool;
  if (["raise", "lower", "flatten", "lava"].includes(t)) {
    world.applyBrush(hit.pos[0], hit.pos[2], engine.brushRadius, 0.42, t);
    audio.playBrush(t !== "lower");
  }
}

canvas.addEventListener("pointerdown", (e) => {
  hideIntro();
  canvas.setPointerCapture(e.pointerId);
  ptr.down = true;
  ptr.lx = e.clientX;
  ptr.ly = e.clientY;

  if (engine.tool === "flight") return;

  const isRight = e.button === 2;
  if (isRight || engine.tool === "orbit") {
    ptr.orbit = true;
    canvas.classList.add("dragging");
  } else if (["raise", "lower", "flatten", "lava"].includes(engine.tool)) {
    world.pushUndo();
    ptr.sculpt = true;
    applySculptAt(e.clientX, e.clientY);
  } else if (["forest", "lighthouse", "pagoda", "torii", "house", "lantern"].includes(engine.tool)) {
    const hit = engine.raycast(e.clientX, e.clientY);
    if (hit.hit) {
      world.pushUndo();
      const placed = world.placeProp(engine.tool, hit.pos[0], hit.pos[2]);
      if (placed) {
        audio.playBuild(engine.tool);
        toast(engine.tool === "forest" ? "Посажена роща" : "Построено!");
      } else {
        toast("Слишком глубоко — выберите сушу");
      }
    }
  }
});

canvas.addEventListener("pointermove", (e) => {
  if (engine.tool !== "orbit" && engine.tool !== "flight") {
    const hit = engine.raycast(e.clientX, e.clientY);
    engine.brushHit.active = hit.hit;
    if (hit.hit) engine.brushHit.pos = hit.pos;
  } else {
    engine.brushHit.active = false;
  }

  if (!ptr.down) return;
  if (ptr.orbit) {
    const dx = e.clientX - ptr.lx;
    const dy = e.clientY - ptr.ly;
    engine.cam.targetYaw -= dx * 0.0055;
    engine.cam.targetPitch = Math.max(0.10, Math.min(1.22, engine.cam.targetPitch + dy * 0.0052));
    ptr.lx = e.clientX;
    ptr.ly = e.clientY;
  } else if (ptr.sculpt) {
    applySculptAt(e.clientX, e.clientY);
  }
});

function releasePtr(e) {
  ptr.down = false;
  ptr.orbit = false;
  ptr.sculpt = false;
  canvas.classList.remove("dragging");
  try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
}
canvas.addEventListener("pointerup", releasePtr);
canvas.addEventListener("pointercancel", releasePtr);

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (engine.tool === "flight") return;
  engine.cam.targetDist = Math.max(26, Math.min(138, engine.cam.targetDist + e.deltaY * 0.065));
}, { passive: false });

// Keyboard Controls (Flight + Shortcuts)
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  engine.glider.keys[e.code] = true;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (world.popUndo()) toast("Отменено");
    return;
  }
  const k = e.key.toLowerCase();
  if (k === "h") toggleUI();
  else if (k === "m") { engine.triggerMeteor(); toast("Метеорит!"); }
  else if (k === "l") { engine.triggerLanterns(); toast("Фестиваль фонариков ✨"); }
  else if (k === "escape" && engine.tool === "flight") setGroup("orbit");
  else if (k === "1") applyBiome("mediterranean", true);
  else if (k === "2") applyBiome("tropical", true);
  else if (k === "3") applyBiome("sakura", true);
  else if (k === "4") applyBiome("iceland", true);
  else if (k === "5") applyBiome("volcano", true);
  else if (k === "6") applyBiome("biolum", true);
});
window.addEventListener("keyup", (e) => {
  engine.glider.keys[e.code] = false;
});

// Start!
syncSolarUI(engine.hour);
engine.start();
