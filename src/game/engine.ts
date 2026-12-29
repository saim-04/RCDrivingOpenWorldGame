import * as THREE from 'three';
import {
  AREA_DEFS,
  AREA_LENGTH_METERS,
  DEFAULT_SETTINGS,
  QUALITY_PRESETS,
  type AreaId,
  type CarId,
  type DebugStats,
  type GameSettings,
  type HudSnapshot,
  type WaterSource,
} from './types';
import { loadAllAssets, type LoadedAssets } from './assets';
import { SharedBiomeMaterials, AreaBuilder, type ChunkInstance } from './areas';
import { WorldSystem, CHUNK_SIZE, HALF_CHUNK } from './world';
import { RcVehicle } from './car';
import { WeatherSystem } from './weather';
import { SoundEngine } from './audio';
import { ChaseCamera } from './camera';
import { InputController } from './input';
import { clamp } from './noise';

export interface EngineCallbacks {
  onHudUpdate: (snap: HudSnapshot) => void;
  onDebugUpdate: (stats: DebugStats | null) => void;
  onSettingsSync: (settings: GameSettings) => void;
}

const FIXED_DT = 1 / 60;

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly chaseCam: ChaseCamera;
  private readonly input: InputController;
  private readonly audio = new SoundEngine();
  private readonly isSoftwareGl: boolean;

  private assets: LoadedAssets | null = null;
  private mats: SharedBiomeMaterials | null = null;
  private areaBuilder: AreaBuilder | null = null;
  private world: WorldSystem;
  private car: RcVehicle | null = null;
  private weather: WeatherSystem | null = null;

  private chunks = new Map<string, ChunkInstance>();
  private buildQueue: Array<{ cx: number; cz: number; area: AreaId; distSq: number }> = [];
  private activeGateway: { group: THREE.Group; dispose: () => void; x: number; z: number; yaw: number; nextArea: AreaId } | null = null;

  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private ready = false;
  private started = false;
  private paused = false;
  private disposed = false;
  private showDebug = false;

  private areaDistance = 0;
  private totalDistance = 0;
  private transitionBanner: { title: string; subtitle: string; timer: number } | null = null;
  private fadeAlpha = 0;
  private rescuing = false;

  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private simTime = 0;
  private hudTimer = 0;
  private debugTimer = 0;
  private resScale = 1.0;
  private smoothFps = 60;
  private frameMs = 16.6;
  private resCooldown = 0;
  private loadingProgress = 0;
  private loadingLabel = 'Initializing…';
  private allWaterSources: WaterSource[] = [];
  private activeColliders: ChunkInstance['colliders'] = [];
  private frameTickRunning = false;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[this.settings.quality].maxPixelRatio));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    container.appendChild(this.renderer.domElement);

    // Detect software WebGL rasterizers safely (never UA sniffing)
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    this.isSoftwareGl = /SwiftShader|llvmpipe|Software/i.test(rendererStr);
    if (this.isSoftwareGl) {
      this.renderer.shadowMap.enabled = false;
      this.renderer.setPixelRatio(1);
    }

    this.world = new WorldSystem(2026, 'village');
    this.chaseCam = new ChaseCamera(
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
    );
    this.input = new InputController(this.renderer.domElement, {
      onCycleCamera: () => {
        const next = this.chaseCam.cyclePreset();
        this.settings = { ...this.settings, cameraDistance: next };
        this.callbacks.onSettingsSync(this.settings);
      },
      onReturnToRoad: () => this.triggerReturnToRoad(),
      onToggleMute: () => this.toggleMute(),
      onTogglePause: () => {
        if (!this.started) return;
        this.setPaused(!this.paused);
      },
      onToggleDebug: () => {
        this.showDebug = !this.showDebug;
        if (this.showDebug) {
          this.emitDebug();
        } else {
          this.callbacks.onDebugUpdate(null);
        }
      },
    });

    window.addEventListener('resize', this.handleResize);
    void this.boot();
  }

  private async boot(): Promise<void> {
    this.emitHud();
    const assets = await loadAllAssets(this.renderer, (ratio, label) => {
      if (this.disposed) return;
      this.loadingProgress = ratio;
      this.loadingLabel = label;
      this.emitHud();
    });
    if (this.disposed) {
      assets.dispose();
      return;
    }

    this.assets = assets;
    this.mats = new SharedBiomeMaterials(assets);
    this.areaBuilder = new AreaBuilder(this.mats, assets, this.world);
    this.weather = new WeatherSystem(this.scene, assets, this.world.currentArea, this.isSoftwareGl);
    this.weather.applyQuality(QUALITY_PRESETS[this.settings.quality]);

    // Build initial chunks immediately around spawn for instant crisp 3D garage showcase
    this.car = new RcVehicle(this.scene, assets, this.world, this.settings.carId, this.settings.paintId);
    const spawn = this.world.getNearestRoadPoint(HALF_CHUNK, 12);
    this.car.setPosition(spawn.x, spawn.y, spawn.z, spawn.heading);
    this.chaseCam.snapToCar(this.car);

    this.enqueueSurroundingChunks(true);
    while (this.buildQueue.length > 0 && this.chunks.size < 9) {
      this.buildNextQueuedChunk();
    }
    this.rebuildSpatialLists();

    this.loadingProgress = 1;
    this.loadingLabel = 'Ready';
    this.ready = true;
    this.emitHud();
    if (this.showDebug) this.emitDebug();

    this.lastTime = performance.now();
    this.scheduleNextFrame();
  }

  private scheduleNextFrame(): void {
    if (this.disposed || this.frameTickRunning) return;
    this.frameTickRunning = true;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private afterDraw(fn: () => void): void {
    // Prevents overlapping WebGL frames on software rasterizers
    if (this.isSoftwareGl) {
      setTimeout(() => {
        if (!this.disposed) fn();
      }, 16);
    } else {
      this.rafId = requestAnimationFrame(fn);
    }
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.chaseCam.setAspect(w / h);
    this.updateRendererPixelRatio();
    this.renderer.setSize(w, h);
  };

  private updateRendererPixelRatio(): void {
    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
      return;
    }
    const maxPr = QUALITY_PRESETS[this.settings.quality].maxPixelRatio;
    const basePr = Math.min(window.devicePixelRatio || 1, maxPr);
    this.renderer.setPixelRatio(Math.max(0.65, basePr * this.resScale));
  }

  private enqueueSurroundingChunks(initial = false): void {
    if (!this.car) return;
    const radius = this.isSoftwareGl ? 2 : QUALITY_PRESETS[this.settings.quality].chunkRadius;
    const centerCx = Math.floor(this.car.x / CHUNK_SIZE);
    const centerCz = Math.floor(this.car.z / CHUNK_SIZE);

    // Prune far chunks immediately (strict memory cap!)
    for (const [key, ch] of this.chunks) {
      if (Math.abs(ch.cx - centerCx) > radius + 1 || Math.abs(ch.cz - centerCz) > radius + 1) {
        this.scene.remove(ch.group);
        for (const d of ch.disposables) d.dispose();
        this.chunks.delete(key);
      }
    }
    this.world.pruneOutside(centerCx, centerCz, radius + 2);

    // Queue missing chunks sorted closest-first
    const wanted = new Set<string>();
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx},${cz}`;
        wanted.add(key);
        if (this.chunks.has(key)) continue;
        if (this.buildQueue.some((q) => q.cx === cx && q.cz === cz)) continue;
        const area = !initial && this.world.preloadNext ? this.world.nextArea : this.world.currentArea;
        this.buildQueue.push({ cx, cz, area, distSq: dx * dx + dz * dz });
      }
    }
    this.buildQueue = this.buildQueue.filter((q) => wanted.has(`${q.cx},${q.cz}`));
    this.buildQueue.sort((a, b) => a.distSq - b.distSq);
  }

  private buildNextQueuedChunk(): void {
    if (!this.areaBuilder || this.buildQueue.length === 0) return;
    const job = this.buildQueue.shift()!;
    const key = `${job.cx},${job.cz}`;
    if (this.chunks.has(key)) return;
    const ch = this.areaBuilder.buildChunk(job.cx, job.cz, job.area, QUALITY_PRESETS[this.settings.quality]);
    this.scene.add(ch.group);
    this.chunks.set(key, ch);
  }

  private rebuildSpatialLists(): void {
    this.allWaterSources = [];
    this.activeColliders = [];
    if (!this.car) return;
    const cx = Math.floor(this.car.x / CHUNK_SIZE);
    const cz = Math.floor(this.car.z / CHUNK_SIZE);
    for (const ch of this.chunks.values()) {
      for (const ws of ch.waterSources) this.allWaterSources.push(ws);
      if (Math.abs(ch.cx - cx) <= 1 && Math.abs(ch.cz - cz) <= 1) {
        for (const c of ch.colliders) this.activeColliders.push(c);
      }
    }
  }

  private spawnGatewayAhead(): void {
    if (!this.car || !this.areaBuilder || this.activeGateway) return;
    const fx = Math.sin(this.car.heading);
    const fz = Math.cos(this.car.heading);
    const probeX = this.car.x + fx * 38;
    const probeZ = this.car.z + fz * 38;
    const roadPt = this.world.getNearestRoadPoint(probeX, probeZ);
    const nextDef = AREA_DEFS[this.world.nextArea];
    const kind = this.world.getGatewayForArea(this.world.nextArea);
    const built = this.areaBuilder.buildGateway(
      kind,
      roadPt.x,
      roadPt.y,
      roadPt.z,
      roadPt.heading,
      nextDef.name,
    );
    this.scene.add(built.group);
    this.activeGateway = {
      ...built,
      x: roadPt.x,
      z: roadPt.z,
      yaw: roadPt.heading,
      nextArea: this.world.nextArea,
    };
    this.world.gatewayPos = {
      x: roadPt.x,
      z: roadPt.z,
      yaw: roadPt.heading,
      area: this.world.nextArea,
      kind,
    };
  }

  private clearGateway(): void {
    if (!this.activeGateway) return;
    this.scene.remove(this.activeGateway.group);
    this.activeGateway.dispose();
    this.activeGateway = null;
    this.world.gatewayPos = null;
  }

  private completeAreaTransition(forceTeleport = false): void {
    if (!this.car || !this.weather) return;
    this.clearGateway();
    const { current } = this.world.advanceArea();
    this.areaDistance = 0;
    const def = AREA_DEFS[current];
    this.weather.setTargetArea(current);
    this.transitionBanner = {
      title: def.name,
      subtitle: def.subtitle,
      timer: 4.0,
    };

    if (forceTeleport) {
      // Clear all old chunks so the new area fills the ENTIRE view instantly
      for (const ch of this.chunks.values()) {
        this.scene.remove(ch.group);
        for (const d of ch.disposables) d.dispose();
      }
      this.chunks.clear();
      this.buildQueue = [];
      this.weather.snapToArea(current);
      const pt = this.world.getNearestRoadPoint(this.car.x, this.car.z);
      this.car.setPosition(pt.x, pt.y, pt.z, pt.heading);
      this.chaseCam.snapToCar(this.car);
      this.enqueueSurroundingChunks(true);
      while (this.buildQueue.length > 0 && this.chunks.size < 9) {
        this.buildNextQueuedChunk();
      }
      this.rebuildSpatialLists();
    } else {
      // Refresh distant chunks to the newly entered area
      this.enqueueSurroundingChunks(false);
    }
    this.emitHud();
  }

  public startDriving(): void {
    if (!this.ready || !this.car) return;
    this.audio.unlock();
    this.audio.setCarId(this.settings.carId);
    this.audio.setVolumes(this.settings.motorVolume, this.settings.natureVolume, this.settings.muted);
    this.started = true;
    this.paused = false;
    this.input.setDrivingEnabled(true);
    this.chaseCam.snapToCar(this.car);
    this.emitHud();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.input.setDrivingEnabled(this.started && !paused);
    this.emitHud();
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    const prevCar = this.settings.carId;
    const prevPaint = this.settings.paintId;
    const prevQual = this.settings.quality;
    this.settings = { ...this.settings, ...partial };

    if ((partial.carId || partial.paintId) && this.car) {
      if (this.settings.carId !== prevCar || this.settings.paintId !== prevPaint) {
        this.car.setCarAndPaint(this.settings.carId, this.settings.paintId);
        if (this.settings.carId !== prevCar) this.audio.setCarId(this.settings.carId);
      }
    }

    if (partial.cameraDistance) {
      this.chaseCam.setPreset(this.settings.cameraDistance);
    }

    if (partial.quality && partial.quality !== prevQual) {
      this.resScale = 1.0;
      this.updateRendererPixelRatio();
      this.weather?.applyQuality(QUALITY_PRESETS[this.settings.quality]);
      // Rebuild chunks with new density preset
      for (const ch of this.chunks.values()) {
        this.scene.remove(ch.group);
        for (const d of ch.disposables) d.dispose();
      }
      this.chunks.clear();
      this.buildQueue = [];
      this.enqueueSurroundingChunks(true);
      while (this.buildQueue.length > 0 && this.chunks.size < 9) {
        this.buildNextQueuedChunk();
      }
      this.rebuildSpatialLists();
    }

    if (
      partial.motorVolume !== undefined ||
      partial.natureVolume !== undefined ||
      partial.muted !== undefined
    ) {
      this.audio.setVolumes(this.settings.motorVolume, this.settings.natureVolume, this.settings.muted);
    }

    this.callbacks.onSettingsSync(this.settings);
    this.emitHud();
  }

  public toggleMute(): void {
    this.updateSettings({ muted: !this.settings.muted });
  }

  public triggerNextArea(): void {
    if (!this.ready) return;
    this.fadeAlpha = 1.0;
    this.completeAreaTransition(true);
  }

  public triggerReturnToRoad(): void {
    if (!this.car || this.rescuing) return;
    this.rescuing = true;
    this.fadeAlpha = 0.85;
    const pt = this.world.getNearestRoadPoint(this.car.x, this.car.z);
    this.car.setPosition(pt.x, pt.y, pt.z, pt.heading);
    this.chaseCam.snapToCar(this.car);
    this.rescuing = false;
  }

  private tick = (now: number): void => {
    this.frameTickRunning = false;
    if (this.disposed || !this.ready || !this.car || !this.weather) return;

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = clamp(rawDt, 0.001, 0.08);
    this.simTime += dt;
    this.frameMs = this.frameMs * 0.9 + rawDt * 1000 * 0.1;
    this.smoothFps = this.smoothFps * 0.9 + (1 / Math.max(rawDt, 0.001)) * 0.1;

    // Gentle auto resolution scaling for integrated GPUs
    if (this.settings.autoResScale && !this.isSoftwareGl && this.started && !this.paused) {
      this.resCooldown -= dt;
      if (this.resCooldown <= 0) {
        if (this.smoothFps < 34 && this.resScale > 0.65) {
          this.resScale = Math.max(0.65, this.resScale - 0.1);
          this.updateRendererPixelRatio();
          this.resCooldown = 2.0;
        } else if (this.smoothFps > 56 && this.resScale < 1.0) {
          this.resScale = Math.min(1.0, this.resScale + 0.05);
          this.updateRendererPixelRatio();
          this.resCooldown = 3.0;
        }
      }
    }

    // Smooth fade recovery after rescue / area skip
    if (this.fadeAlpha > 0) {
      this.fadeAlpha = Math.max(0, this.fadeAlpha - dt * 1.8);
    }
    if (this.transitionBanner) {
      this.transitionBanner.timer -= dt;
      if (this.transitionBanner.timer <= 0) this.transitionBanner = null;
    }

    // Stream chunks gracefully (1 chunk/frame so zero hitches!)
    this.enqueueSurroundingChunks(false);
    if (this.buildQueue.length > 0) {
      this.buildNextQueuedChunk();
      this.rebuildSpatialLists();
    }

    // Animate windmills, bobbing lake boats, grazing cows, strolling townspeople, swaying pines
    for (const ch of this.chunks.values()) {
      for (const s of ch.spinners) {
        s.rotation.z += dt * 0.65;
      }
      for (const sw of ch.swayItems) {
        sw.obj.rotation.z = Math.sin(this.simTime * 0.8 + sw.phase) * sw.amp;
      }
      for (const actor of ch.actors) {
        if (actor.kind === 'boat') {
          actor.group.position.y = actor.baseY + Math.sin(this.simTime * 1.2 + actor.phase) * 0.09;
          actor.group.rotation.z = Math.sin(this.simTime * 0.9 + actor.phase) * 0.04;
        } else if (actor.kind === 'person') {
          const walk = Math.sin(this.simTime * 0.55 + actor.phase) * 2.4;
          actor.x = actor.homeX + Math.cos(actor.heading) * walk;
          actor.z = actor.homeZ + Math.sin(actor.heading) * walk;
          // Gently step aside if RC car approaches!
          const dx = actor.x - this.car.x;
          const dz = actor.z - this.car.z;
          const d = Math.hypot(dx, dz);
          if (d < 3.4 && d > 0.01) {
            actor.x += (dx / d) * (3.4 - d) * 0.55;
            actor.z += (dz / d) * (3.4 - d) * 0.55;
          }
          actor.group.position.x = actor.x;
          actor.group.position.z = actor.z;
        } else if (actor.kind === 'cow') {
          actor.group.rotation.y = actor.heading + Math.sin(this.simTime * 0.35 + actor.phase) * 0.25;
        }
      }
    }

    if (!this.started) {
      // Live rotating 3D RC car garage showcase!
      this.car.renderUpdate(1, dt);
      this.chaseCam.updateGarageShowcase(dt, this.car);
      this.weather.update(dt, this.car.x, this.car.y, this.car.z);
    } else if (!this.paused) {
      this.input.update(dt);
      this.accumulator = Math.min(this.accumulator + dt, FIXED_DT * 4);
      while (this.accumulator >= FIXED_DT) {
        const res = this.car.fixedUpdate(
          FIXED_DT,
          this.input.state,
          this.world,
          this.activeColliders,
          this.world.currentArea,
        );
        if (this.car.landingImpact > 0.15) this.audio.playImpact(this.car.landingImpact);
        if (this.car.bumpImpulse > 0.2) this.audio.playImpact(this.car.bumpImpulse * 0.65);

        this.areaDistance += res.movedDist;
        this.totalDistance += res.movedDist;
        if (res.needsRescue) this.triggerReturnToRoad();
        this.accumulator -= FIXED_DT;
      }

      // Shuffled-bag transition lifecycle: preload next area at 65% & spawn gateway!
      const targetLen = AREA_LENGTH_METERS[this.settings.areaLength];
      if (!this.world.preloadNext && this.areaDistance >= targetLen * 0.65) {
        this.world.preloadNext = true;
        this.spawnGatewayAhead();
      }
      if (this.activeGateway) {
        const dGate = Math.hypot(this.car.x - this.activeGateway.x, this.car.z - this.activeGateway.z);
        if (dGate < 6.8 || this.areaDistance >= targetLen * 1.18) {
          this.completeAreaTransition(false);
        }
      }

      this.car.renderUpdate(clamp(this.accumulator / FIXED_DT, 0, 1), dt);
      this.chaseCam.update(dt, this.car, this.input.state, this.world, this.activeColliders);
      this.weather.update(dt, this.car.x, this.car.y, this.car.z);

      this.audio.update(
        dt,
        true,
        this.car.x,
        this.car.z,
        this.car.speed,
        this.input.state.forward || this.input.state.backward,
        this.car.drifting,
        this.car.currentGround.surface,
        this.world.currentArea,
        this.allWaterSources,
      );
    }

    // Subtle animated water ripples
    if (this.assets) {
      this.assets.sprites.waterRipple.offset.x = (this.simTime * 0.04) % 1;
      this.assets.sprites.waterRipple.offset.y = (this.simTime * 0.028) % 1;
    }

    this.renderer.render(this.scene, this.chaseCam.camera);

    this.hudTimer += dt;
    if (this.hudTimer >= 0.1) {
      this.hudTimer = 0;
      this.emitHud();
    }
    if (this.showDebug) {
      this.debugTimer += dt;
      if (this.debugTimer >= 0.2) {
        this.debugTimer = 0;
        this.emitDebug();
      }
    }

    this.frameTickRunning = true;
    this.afterDraw(() => {
      this.frameTickRunning = false;
      this.tick(performance.now());
    });
  };

  private emitHud(): void {
    const targetLen = AREA_LENGTH_METERS[this.settings.areaLength];
    const surfaceLabel: Record<string, string> = {
      cobble: 'Cobblestone',
      paving: 'Paving Stones',
      forestDirt: 'Dirt & Roots',
      gravel: 'Pale Gravel',
      farmDirt: 'Red-Brown Dirt',
      boardwalk: 'Wooden Boardwalk',
      grass: 'Grass',
      water: 'Shallow Water',
    };
    this.callbacks.onHudUpdate({
      started: this.started,
      paused: this.paused,
      loadingProgress: this.loadingProgress,
      loadingLabel: this.loadingLabel,
      area: this.world.currentArea,
      nextArea: this.world.nextArea,
      areaProgress: clamp(this.areaDistance / targetLen, 0, 1),
      surface: this.car ? surfaceLabel[this.car.currentGround.surface] ?? 'Road' : 'Cobblestone',
      speedKmh: this.car ? Math.round(this.car.speed * 3.8) : 0,
      muted: this.settings.muted,
      fadeAlpha: this.fadeAlpha,
      transitionBanner: this.transitionBanner
        ? { title: this.transitionBanner.title, subtitle: this.transitionBanner.subtitle }
        : null,
    });
  }

  private emitDebug(): void {
    const info = this.renderer.info;
    this.callbacks.onDebugUpdate({
      fps: Math.round(this.smoothFps),
      frameMs: Math.round(this.frameMs * 10) / 10,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      activeChunks: this.chunks.size,
      queuedChunks: this.buildQueue.length,
      resScale: Math.round(this.resScale * 100) / 100,
      pixelRatio: Math.round(this.renderer.getPixelRatio() * 100) / 100,
      x: this.car ? Math.round(this.car.x * 10) / 10 : 0,
      y: this.car ? Math.round(this.car.y * 10) / 10 : 0,
      z: this.car ? Math.round(this.car.z * 10) / 10 : 0,
      area: this.world.currentArea,
      nextArea: this.world.nextArea,
      surface: this.car ? this.car.currentGround.surface : 'cobble',
      carId: this.settings.carId,
      distanceDriven: Math.round(this.totalDistance),
      isSoftwareGl: this.isSoftwareGl,
      hdriLoaded: this.assets?.hdriLoaded ?? false,
      modelsLoaded: this.assets?.modelsLoaded ?? 0,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.input.dispose();
    this.audio.dispose();
    this.clearGateway();
    for (const ch of this.chunks.values()) {
      for (const d of ch.disposables) d.dispose();
    }
    this.chunks.clear();
    this.car?.dispose();
    this.weather?.dispose();
    this.mats?.dispose();
    this.assets?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
