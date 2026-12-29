import { clamp, lerp } from './noise';
import { CAR_SPECS, type AreaId, type CarId, type WaterSource } from './types';
import type { SurfaceKind } from './world';

/**
 * Spatial procedural Web Audio engine for Countryside RC:
 * - Authentic electric RC brushless motor + spur/pinion gear whine (per car spec)
 * - 3-tone ESC arming chirp on launch / car switch
 * - Surface-specific tyre roll noise (cobble, paving, gravel, dirt, boardwalk, grass)
 * - Suspension bump & landing thuds
 * - Area-isolated natural soundscapes with smooth crossfades:
 *   - forest: canopy wind, panning multi-species birds, woodpecker, creaking branches, insects (ZERO water sound!)
 *   - village: distant church bell toll, warm sparrows, gentle breeze
 *   - market: distant chatter murmur, occasional bell, strictly POSITIONAL fountain water
 *   - vineyard: summer cicadas, warm breeze, distant songbirds
 *   - farmland: wind in wheat, windmill creak, occasional cow moo
 *   - lakeside: strictly POSITIONAL lake waves, occasional ducks
 *
 * Note: Audio is synthesized in real time via Web Audio API (no external CC0 recordings downloaded).
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private motorBus: GainNode | null = null;
  private natureBus: GainNode | null = null;

  // RC motor & gear whine nodes
  private motorOsc: OscillatorNode | null = null;
  private gearOsc: OscillatorNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  private motorGain: GainNode | null = null;
  private gearGain: GainNode | null = null;

  // Surface tyre roll noise
  private tyreGain: GainNode | null = null;
  private tyreFilter: BiquadFilterNode | null = null;

  // Ambient continuous beds (strictly isolated per area!)
  private breezeGain: GainNode | null = null;
  private breezeFilter: BiquadFilterNode | null = null;
  private cicadaGain: GainNode | null = null;
  private cicadaMod: OscillatorNode | null = null;
  private chatterGain: GainNode | null = null;
  private fountainGain: GainNode | null = null;
  private lakeWaveGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private unlocked = false;
  private motorVolume = 0.58;
  private natureVolume = 0.72;
  private muted = false;
  private carId: CarId = 'crawler';
  private areaMix: Record<AreaId, number> = {
    village: 1,
    market: 0,
    forest: 0,
    vineyard: 0,
    farmland: 0,
    lakeside: 0,
  };

  // One-shot timers
  private birdTimer = 1.6;
  private woodpeckerTimer = 5.5;
  private creakTimer = 6.5;
  private bellTimer = 12.0;
  private cowTimer = 9.0;
  private duckTimer = 6.0;
  private leafTimer = 2.8;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.unlocked = true;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 1;
    this.masterGain.connect(this.ctx.destination);

    this.motorBus = this.ctx.createGain();
    this.motorBus.gain.value = this.motorVolume;
    this.motorBus.connect(this.masterGain);

    this.natureBus = this.ctx.createGain();
    this.natureBus.gain.value = this.natureVolume;
    this.natureBus.connect(this.masterGain);

    // Build shared 2-second white/pink noise buffer
    const sr = this.ctx.sampleRate;
    const len = sr * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.22) * 0.65;
    }

    const startNoiseLoop = (filterType: BiquadFilterType, freq: number, q: number) => {
      const src = this.ctx!.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const filter = this.ctx!.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = this.ctx!.createGain();
      gain.gain.value = 0;
      src.connect(filter);
      filter.connect(gain);
      src.start();
      return { filter, gain };
    };

    // 1. Brushless electric RC motor + high-pitched spur/pinion gear whine
    this.motorOsc = this.ctx.createOscillator();
    this.motorOsc.type = 'sawtooth';
    this.motorOsc.frequency.value = CAR_SPECS[this.carId].motorBaseFreq;
    this.motorFilter = this.ctx.createBiquadFilter();
    this.motorFilter.type = 'bandpass';
    this.motorFilter.frequency.value = 420;
    this.motorFilter.Q.value = 1.6;
    this.motorGain = this.ctx.createGain();
    this.motorGain.gain.value = 0;
    this.motorOsc.connect(this.motorFilter);
    this.motorFilter.connect(this.motorGain);
    this.motorGain.connect(this.motorBus);
    this.motorOsc.start();

    this.gearOsc = this.ctx.createOscillator();
    this.gearOsc.type = 'triangle';
    this.gearOsc.frequency.value = CAR_SPECS[this.carId].motorBaseFreq * CAR_SPECS[this.carId].gearWhineRatio;
    this.gearGain = this.ctx.createGain();
    this.gearGain.gain.value = 0;
    this.gearOsc.connect(this.gearGain);
    this.gearGain.connect(this.motorBus);
    this.gearOsc.start();

    // 2. Tyre rolling noise (filtered per surface)
    const tyre = startNoiseLoop('bandpass', 620, 0.9);
    this.tyreFilter = tyre.filter;
    this.tyreGain = tyre.gain;
    this.tyreGain.connect(this.motorBus);

    // 3. Canopy / wheat / summer breeze
    const breeze = startNoiseLoop('bandpass', 360, 0.6);
    this.breezeFilter = breeze.filter;
    this.breezeGain = breeze.gain;
    this.breezeGain.connect(this.natureBus);

    // 4. Vineyard & summer insects / cicadas (amplitude-modulated high shimmer)
    const cicada = startNoiseLoop('bandpass', 4300, 5.5);
    this.cicadaGain = cicada.gain;
    this.cicadaMod = this.ctx.createOscillator();
    this.cicadaMod.type = 'sine';
    this.cicadaMod.frequency.value = 11.5;
    const modDepth = this.ctx.createGain();
    modDepth.gain.value = 0.015;
    this.cicadaMod.connect(modDepth);
    modDepth.connect(this.cicadaGain.gain);
    this.cicadaMod.start();
    this.cicadaGain.connect(this.natureBus);

    // 5. Market Square gentle distant chatter bed
    const chatter = startNoiseLoop('bandpass', 720, 1.4);
    this.chatterGain = chatter.gain;
    this.chatterGain.connect(this.natureBus);

    // 6. STRICTLY POSITIONAL fountain water (ONLY active near a market fountain!)
    const fountain = startNoiseLoop('bandpass', 1550, 0.8);
    this.fountainGain = fountain.gain;
    this.fountainGain.connect(this.natureBus);

    // 7. STRICTLY POSITIONAL lake shoreline waves (ONLY active near the lake!)
    const lake = startNoiseLoop('lowpass', 520, 0.7);
    this.lakeWaveGain = lake.gain;
    this.lakeWaveGain.connect(this.natureBus);

    this.playEscChirp();
  }

  public setCarId(carId: CarId): void {
    this.carId = carId;
    if (this.unlocked) this.playEscChirp();
  }

  public setVolumes(motorVolume: number, natureVolume: number, muted: boolean): void {
    this.motorVolume = motorVolume;
    this.natureVolume = natureVolume;
    this.muted = muted;
    if (!this.ctx || !this.masterGain || !this.motorBus || !this.natureBus) return;
    const t = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, t, 0.04);
    this.motorBus.gain.setTargetAtTime(motorVolume, t, 0.04);
    this.natureBus.gain.setTargetAtTime(natureVolume, t, 0.04);
  }

  /** Signature 3-tone RC ESC arming chirp when pressing Drive or switching vehicles! */
  public playEscChirp(): void {
    if (!this.ctx || !this.motorBus || this.muted) return;
    const notes = [1046, 1318, 1568];
    const now = this.ctx.currentTime + 0.04;
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now + i * 0.11);
      g.gain.linearRampToValueAtTime(0.11, now + i * 0.11 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.095);
      osc.connect(g);
      g.connect(this.motorBus!);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.1);
    });
  }

  /** Suspension thud / bump impact */
  public playImpact(strength: number): void {
    if (!this.ctx || !this.motorBus || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115 + strength * 35, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.14);
    g.gain.setValueAtTime(clamp(strength * 0.24, 0.02, 0.26), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(g);
    g.connect(this.motorBus);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  private playPanningBird(species: 'robin' | 'warbler' | 'dove'): void {
    if (!this.ctx || !this.natureBus || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.random() * 1.6 - 0.8;
    panner.connect(this.natureBus);

    if (species === 'dove') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520 + Math.random() * 45, now);
      osc.frequency.exponentialRampToValueAtTime(415, now + 0.34);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      osc.connect(g);
      g.connect(panner);
      osc.start(now);
      osc.stop(now + 0.42);
      return;
    }

    const chirps = species === 'warbler' ? 4 : 2;
    const base = species === 'warbler' ? 2550 + Math.random() * 750 : 1950 + Math.random() * 600;
    for (let i = 0; i < chirps; i++) {
      const t = now + i * (0.095 + Math.random() * 0.05);
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * (1.2 + Math.random() * 0.25), t + 0.055);
      osc.frequency.exponentialRampToValueAtTime(base * 0.92, t + 0.11);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.036, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.connect(g);
      g.connect(panner);
      osc.start(t);
      osc.stop(t + 0.14);
    }
  }

  private playWoodpecker(): void {
    if (!this.ctx || !this.natureBus || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.random() > 0.5 ? 0.65 : -0.65;
    panner.connect(this.natureBus);

    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.068;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(480, t);
      osc.frequency.exponentialRampToValueAtTime(160, t + 0.028);
      g.gain.setValueAtTime(0.028, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      osc.connect(g);
      g.connect(panner);
      osc.start(t);
      osc.stop(t + 0.04);
    }
  }

  private playCreakingBranch(): void {
    if (!this.ctx || !this.natureBus || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.random() * 1.4 - 0.7;
    panner.connect(this.natureBus);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.linearRampToValueAtTime(188, now + 0.25);
    osc.frequency.linearRampToValueAtTime(122, now + 0.58);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 260;
    f.Q.value = 4;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.024, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
    osc.connect(f);
    f.connect(g);
    g.connect(panner);
    osc.start(now);
    osc.stop(now + 0.65);
  }

  private playChurchBell(): void {
    if (!this.ctx || !this.natureBus || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [293.66, 587.33, 880.0];
    freqs.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const peak = i === 0 ? 0.055 : i === 1 ? 0.028 : 0.012;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 / (i + 1));
      osc.connect(g);
      g.connect(this.natureBus!);
      osc.start(now);
      osc.stop(now + 3.0);
    });
  }

  private playCowMoo(): void {
    if (!this.ctx || !this.natureBus || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.random() * 1.4 - 0.7;
    panner.connect(this.natureBus);
    const osc = this.ctx.createOscillator();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(108, now);
    osc.frequency.linearRampToValueAtTime(126, now + 0.35);
    osc.frequency.linearRampToValueAtTime(92, now + 1.05);
    f.type = 'lowpass';
    f.frequency.value = 340;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);
    osc.connect(f);
    f.connect(g);
    g.connect(panner);
    osc.start(now);
    osc.stop(now + 1.2);
  }

  private playDuckQuack(): void {
    if (!this.ctx || !this.natureBus || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.random() * 1.4 - 0.7;
    panner.connect(this.natureBus);
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.22;
      const osc = this.ctx.createOscillator();
      const f = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(310, t + 0.14);
      f.type = 'bandpass';
      f.frequency.value = 950;
      f.Q.value = 2.6;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.03, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(f);
      f.connect(g);
      g.connect(panner);
      osc.start(t);
      osc.stop(t + 0.18);
    }
  }

  private playLeafRustle(): void {
    if (!this.ctx || !this.natureBus || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 2200;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
    src.connect(f);
    f.connect(g);
    g.connect(this.natureBus);
    src.start(now, Math.random(), 0.9);
  }

  public update(
    dt: number,
    playing: boolean,
    carX: number,
    carZ: number,
    speed: number,
    throttleActive: boolean,
    drifting: boolean,
    surface: SurfaceKind,
    currentArea: AreaId,
    waterSources: WaterSource[],
  ): void {
    if (!this.ctx || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const spec = CAR_SPECS[this.carId];

    // Smoothly crossfade area weights so audio blends gracefully across gateways
    const fadeK = 1 - Math.exp(-0.9 * dt);
    (Object.keys(this.areaMix) as AreaId[]).forEach((aid) => {
      this.areaMix[aid] = lerp(this.areaMix[aid], aid === currentArea ? 1 : 0, fadeK);
    });

    // 1. Electric RC motor pitch + high-frequency spur/pinion gear whine
    const speedRatio = clamp(speed / spec.maxSpeed, 0, 1.15);
    if (this.motorOsc && this.gearOsc && this.motorFilter && this.motorGain && this.gearGain) {
      const mFreq = lerp(spec.motorBaseFreq, spec.motorTopFreq, speedRatio);
      this.motorOsc.frequency.setTargetAtTime(mFreq, now, 0.045);
      this.gearOsc.frequency.setTargetAtTime(mFreq * spec.gearWhineRatio, now, 0.04);
      this.motorFilter.frequency.setTargetAtTime(360 + speedRatio * 1450 + (throttleActive ? 280 : 0), now, 0.05);

      const loadVol = playing ? (throttleActive ? 0.085 : speed > 0.35 ? 0.042 : 0.002) : 0;
      this.motorGain.gain.setTargetAtTime(loadVol, now, 0.05);
      this.gearGain.gain.setTargetAtTime(loadVol * (0.28 + speedRatio * 0.38), now, 0.05);
    }

    // 2. Surface-dependent tyre noise (cobble rumble, gravel crunch, boardwalk clack, grass swish)
    if (this.tyreGain && this.tyreFilter) {
      let tyreFreq = 700;
      let tyreScale = 0.08;
      if (surface === 'gravel') {
        tyreFreq = 1650;
        tyreScale = 0.14;
      } else if (surface === 'forestDirt' || surface === 'farmDirt') {
        tyreFreq = 880;
        tyreScale = 0.11;
      } else if (surface === 'cobble') {
        tyreFreq = 420;
        tyreScale = 0.13;
      } else if (surface === 'boardwalk') {
        tyreFreq = 520;
        tyreScale = 0.12;
      } else if (surface === 'grass') {
        tyreFreq = 1280;
        tyreScale = 0.09;
      } else if (surface === 'paving') {
        tyreFreq = 600;
        tyreScale = 0.06;
      }
      this.tyreFilter.frequency.setTargetAtTime(tyreFreq + speedRatio * 420, now, 0.06);
      const tVol = playing && speed > 0.4 ? (speedRatio * tyreScale + (drifting ? 0.09 : 0)) : 0;
      this.tyreGain.gain.setTargetAtTime(tVol, now, 0.05);
    }

    // 3. Area ambient beds (NO water sound in forest, village, vineyard, or farmland!)
    const windMix =
      this.areaMix.forest * 0.055 +
      this.areaMix.farmland * 0.065 +
      this.areaMix.vineyard * 0.036 +
      this.areaMix.lakeside * 0.042 +
      this.areaMix.village * 0.022;
    this.breezeGain?.gain.setTargetAtTime(windMix, now, 0.25);
    this.breezeFilter?.frequency.setTargetAtTime(
      320 + Math.sin(now * 0.35) * 95 + this.areaMix.farmland * 140,
      now,
      0.2,
    );

    const insectMix = this.areaMix.vineyard * 0.038 + this.areaMix.forest * 0.02 + this.areaMix.farmland * 0.015;
    this.cicadaGain?.gain.setTargetAtTime(insectMix, now, 0.3);

    this.chatterGain?.gain.setTargetAtTime(this.areaMix.market * 0.045, now, 0.3);

    // 4. STRICTLY POSITIONAL water audio (fountain in market, lake waves in lakeside!)
    let fountainProx = 0;
    let lakeProx = 0;
    for (let i = 0; i < waterSources.length; i++) {
      const ws = waterSources[i];
      const d = Math.hypot(carX - ws.x, carZ - ws.z);
      if (d < ws.radius) {
        const p = 1 - d / ws.radius;
        if (ws.kind === 'fountain') {
          fountainProx = Math.max(fountainProx, p * p);
        } else {
          lakeProx = Math.max(lakeProx, p);
        }
      }
    }
    this.fountainGain?.gain.setTargetAtTime(fountainProx * 0.14 * this.areaMix.market, now, 0.15);
    const wavePulse = 0.72 + Math.sin(now * 0.85) * 0.28;
    this.lakeWaveGain?.gain.setTargetAtTime(lakeProx * 0.12 * wavePulse * this.areaMix.lakeside, now, 0.2);

    // 5. Area-specific organic one-shots
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      const rate = this.areaMix.forest > 0.4 ? 1.8 : 3.8;
      this.birdTimer = rate + Math.random() * 3.2;
      if (this.areaMix.forest > 0.35) {
        this.playPanningBird(Math.random() > 0.4 ? 'warbler' : 'dove');
      } else if (this.areaMix.village > 0.3 || this.areaMix.vineyard > 0.3) {
        this.playPanningBird('robin');
      }
    }

    if (this.areaMix.forest > 0.45) {
      this.woodpeckerTimer -= dt;
      if (this.woodpeckerTimer <= 0) {
        this.woodpeckerTimer = 7.5 + Math.random() * 8.0;
        this.playWoodpecker();
      }
      this.creakTimer -= dt;
      if (this.creakTimer <= 0) {
        this.creakTimer = 8.0 + Math.random() * 9.0;
        this.playCreakingBranch();
      }
      this.leafTimer -= dt;
      if (this.leafTimer <= 0) {
        this.leafTimer = 3.2 + Math.random() * 4.5;
        this.playLeafRustle();
      }
    }

    if (this.areaMix.village > 0.45 || this.areaMix.market > 0.45) {
      this.bellTimer -= dt;
      if (this.bellTimer <= 0) {
        this.bellTimer = 18.0 + Math.random() * 14.0;
        this.playChurchBell();
      }
    }

    if (this.areaMix.farmland > 0.45) {
      this.cowTimer -= dt;
      if (this.cowTimer <= 0) {
        this.cowTimer = 10.5 + Math.random() * 10.0;
        this.playCowMoo();
      }
    }

    if (this.areaMix.lakeside > 0.45) {
      this.duckTimer -= dt;
      if (this.duckTimer <= 0) {
        this.duckTimer = 6.5 + Math.random() * 7.5;
        this.playDuckQuack();
      }
    }
  }

  public dispose(): void {
    try {
      this.motorOsc?.stop();
      this.gearOsc?.stop();
      this.cicadaMod?.stop();
      void this.ctx?.close();
    } catch {
      // Safe cleanup
    }
    this.ctx = null;
  }
}
