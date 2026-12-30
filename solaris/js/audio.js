// =============================================================================
// SOLARIS — Procedural Web Audio Soundscape & Adaptive Music Engine
// =============================================================================

export class SolarisAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.oceanGain = null;
    this.oceanFilter = null;
    this.windGain = null;
    this.windFilter = null;
    this.rainGain = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.enabled = false;
    this.musicTimer = null;
    this.lastBrushMs = 0;
    this.chordStep = 0;
    this.currentHour = 10;
  }

  createNoiseBuffer(seconds = 3, type = "pink") {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        if (type === "pink") {
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
          b6 = white * 0.115926;
        } else {
          data[i] = white * 0.22;
        }
      }
    }
    return buf;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0001;

    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3.2;

    // Lush stereo space delay/reverb send
    const dL = this.ctx.createDelay(1.2);
    const dR = this.ctx.createDelay(1.2);
    dL.delayTime.value = 0.38;
    dR.delayTime.value = 0.57;
    const fbL = this.ctx.createGain();
    const fbR = this.ctx.createGain();
    fbL.gain.value = 0.36;
    fbR.gain.value = 0.33;
    const revLP = this.ctx.createBiquadFilter();
    revLP.type = "lowpass";
    revLP.frequency.value = 2100;
    const revMix = this.ctx.createGain();
    revMix.gain.value = 0.38;

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = 0.85;
    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = 0.9;

    this.musicBus.connect(comp);
    this.musicBus.connect(dL);
    this.sfxBus.connect(comp);
    this.sfxBus.connect(dL);

    dL.connect(revLP);
    revLP.connect(fbL);
    fbL.connect(dR);
    dR.connect(fbR);
    fbR.connect(dL);
    dL.connect(revMix);
    dR.connect(revMix);
    revMix.connect(comp);

    comp.connect(this.master);
    this.master.connect(this.ctx.destination);

    const pinkBuf = this.createNoiseBuffer(4.0, "pink");
    const whiteBuf = this.createNoiseBuffer(2.5, "white");

    // 1. Ocean surf loop with slow wave swell LFO
    const oceanSrc = this.ctx.createBufferSource();
    oceanSrc.buffer = pinkBuf;
    oceanSrc.loop = true;
    this.oceanFilter = this.ctx.createBiquadFilter();
    this.oceanFilter.type = "lowpass";
    this.oceanFilter.frequency.value = 420;
    this.oceanGain = this.ctx.createGain();
    this.oceanGain.gain.value = 0.24;

    const swellLFO = this.ctx.createOscillator();
    const swellAmp = this.ctx.createGain();
    swellLFO.frequency.value = 0.14;
    swellAmp.gain.value = 210;
    swellLFO.connect(swellAmp);
    swellAmp.connect(this.oceanFilter.frequency);
    swellLFO.start();

    oceanSrc.connect(this.oceanFilter);
    this.oceanFilter.connect(this.oceanGain);
    this.oceanGain.connect(comp);
    oceanSrc.start();

    // 2. Wind loop (scales with camera height & glider speed)
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = pinkBuf;
    windSrc.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.value = 520;
    this.windFilter.Q.value = 1.4;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.04;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(comp);
    windSrc.start();

    // 3. Rain bed
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = whiteBuf;
    rainSrc.loop = true;
    const rainHP = this.ctx.createBiquadFilter();
    rainHP.type = "bandpass";
    rainHP.frequency.value = 2200;
    rainHP.Q.value = 0.6;
    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0.0001;
    rainSrc.connect(rainHP);
    rainHP.connect(this.rainGain);
    this.rainGain.connect(comp);
    rainSrc.start();
  }

  async toggle() {
    this.init();
    if (!this.ctx) return false;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.enabled = !this.enabled;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.enabled ? 0.72 : 0.0001, now, 0.25);

    if (this.enabled) {
      this.startMusicLoop();
    } else if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    return this.enabled;
  }

  startMusicLoop() {
    if (this.musicTimer) clearInterval(this.musicTimer);
    // Day: Lydian warm major 7; Night: dreamy Aeolian minor 9
    const dayChords = [
      [261.63, 329.63, 392.00, 493.88], // Cmaj7
      [293.66, 369.99, 440.00, 523.25], // D7/9
      [220.00, 261.63, 329.63, 392.00], // Am7
      [174.61, 220.00, 261.63, 329.63]  // Fmaj7
    ];
    const nightChords = [
      [220.00, 261.63, 329.63, 493.88], // Am9
      [174.61, 220.00, 261.63, 392.00], // Fmaj9
      [196.00, 246.94, 293.66, 440.00], // Gadd9
      [164.81, 196.00, 246.94, 329.63]  // Em7
    ];

    const playStep = () => {
      if (!this.enabled || !this.ctx) return;
      const isNight = this.currentHour < 5.5 || this.currentHour > 19.5;
      const chords = isNight ? nightChords : dayChords;
      const chord = chords[this.chordStep % chords.length];
      this.chordStep++;
      const now = this.ctx.currentTime;

      // Soft harp-like arpeggiated notes
      chord.forEach((freq, i) => {
        if (Math.random() < 0.18 && i > 0) return;
        const t = now + i * (0.28 + Math.random() * 0.16);
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = isNight ? "sine" : "triangle";
        o.frequency.setValueAtTime(freq * (Math.random() < 0.25 ? 2 : 1), t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(isNight ? 0.042 : 0.036, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
        o.connect(g);
        g.connect(this.musicBus);
        o.start(t);
        o.stop(t + 3.4);
      });
    };

    playStep();
    this.musicTimer = setInterval(playStep, 3400);
  }

  update(hour, weather, waveScale, windSpeed01) {
    this.currentHour = hour;
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const isStorm = weather === "storm";
    this.oceanGain.gain.setTargetAtTime(0.16 + waveScale * 0.14 + (isStorm ? 0.10 : 0), now, 0.25);
    this.windGain.gain.setTargetAtTime(0.03 + windSpeed01 * 0.26 + (isStorm ? 0.12 : 0), now, 0.18);
    this.windFilter.frequency.setTargetAtTime(360 + windSpeed01 * 920, now, 0.18);
    this.rainGain.gain.setTargetAtTime(isStorm ? 0.22 : 0.0001, now, 0.4);
  }

  playBrush(isRaise = true) {
    if (!this.enabled || !this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastBrushMs < 110) return;
    this.lastBrushMs = nowMs;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(isRaise ? 130 + Math.random() * 45 : 95 + Math.random() * 25, now);
    o.frequency.exponentialRampToValueAtTime(isRaise ? 220 : 62, now + 0.12);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    o.connect(g);
    g.connect(this.sfxBus);
    o.start(now);
    o.stop(now + 0.16);
  }

  playBuild(kind = "tree") {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const base = kind === "lighthouse" ? 392 : kind === "torii" ? 329.63 : kind === "lantern" ? 523.25 : 261.63;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = kind === "lantern" ? "sine" : "triangle";
    o.frequency.setValueAtTime(base * 0.9, now);
    o.frequency.exponentialRampToValueAtTime(base, now + 0.08);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.75);
    o.connect(g);
    g.connect(this.sfxBus);
    o.start(now);
    o.stop(now + 0.8);
  }

  playThunder(strength = 1.0) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const buf = this.createNoiseBuffer(3.2, "pink");
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(520, now);
    lp.frequency.exponentialRampToValueAtTime(75, now + 2.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.45 * strength, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.0);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    src.start(now);
  }

  playMeteorImpact() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Deep shockwave boom
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(145, now);
    o.frequency.exponentialRampToValueAtTime(24, now + 1.45);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.55, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.65);
    o.connect(g);
    g.connect(this.sfxBus);
    o.start(now);
    o.stop(now + 1.7);
    this.playThunder(1.3);
  }

  playVolcano() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "sawtooth";
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 110;
    o.frequency.setValueAtTime(52, now);
    o.frequency.exponentialRampToValueAtTime(34, now + 1.9);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 2.1);
    o.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    o.start(now);
    o.stop(now + 2.2);
  }

  playLanternFestival() {
    if (!this.enabled || !this.ctx) return;
    const notes = [523.25, 587.33, 659.25, 783.99, 987.77, 1046.5];
    const now = this.ctx.currentTime;
    notes.forEach((f, i) => {
      const t = now + i * 0.11;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.075, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g);
      g.connect(this.sfxBus);
      o.start(t);
      o.stop(t + 1.5);
    });
  }

  playRing(combo = 1) {
    if (!this.enabled || !this.ctx) return;
    const scale = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25, 783.99, 880.0];
    const f = scale[Math.min(combo - 1, scale.length - 1)];
    const now = this.ctx.currentTime;
    [1, 1.5].forEach((mult, idx) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(f * mult, now + idx * 0.06);
      g.gain.setValueAtTime(0.0001, now + idx * 0.06);
      g.gain.linearRampToValueAtTime(0.11, now + idx * 0.06 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.9);
      o.connect(g);
      g.connect(this.sfxBus);
      o.start(now + idx * 0.06);
      o.stop(now + idx * 0.06 + 0.95);
    });
  }
}
