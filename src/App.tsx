import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronRight,
  Compass,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GameEngine } from './game/engine';
import {
  AREA_DEFS,
  CAR_ORDER,
  CAR_SPECS,
  DEFAULT_SETTINGS,
  PAINT_COLORS,
  type AreaLengthPreset,
  type CameraDistancePreset,
  type CarId,
  type DebugStats,
  type GameSettings,
  type HudSnapshot,
  type QualityPreset,
} from './game/types';

function StatBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-20 text-stone-300">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-sm bg-white/15">
        <div
          className="h-full bg-amber-400 transition-all duration-300"
          style={{ width: `${Math.min(100, value * 10)}%` }}
        />
      </div>
      <span className="w-5 text-right font-mono text-stone-200">{value}</span>
    </div>
  );
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [hud, setHud] = useState<HudSnapshot>({
    started: false,
    paused: false,
    loadingProgress: 0,
    loadingLabel: 'Loading assets…',
    area: 'village',
    nextArea: 'farmland',
    areaProgress: 0,
    surface: 'Cobblestone',
    speedKmh: 0,
    muted: false,
    fadeAlpha: 0,
    transitionBanner: null,
  });
  const [debug, setDebug] = useState<DebugStats | null>(null);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new GameEngine(el, {
      onHudUpdate: setHud,
      onDebugUpdate: setDebug,
      onSettingsSync: setSettings,
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const updateSettings = (partial: Partial<GameSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
    engineRef.current?.updateSettings(partial);
  };

  const selectedCar = CAR_SPECS[settings.carId];
  const loadingDone = hud.loadingProgress >= 1;

  return (
    <div className="relative h-screen w-screen overflow-hidden select-none bg-[#1d221d] font-sans text-stone-100">
      {/* Isolated WebGL canvas mount */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Gentle fade overlay for rescue / area skip */}
      {hud.fadeAlpha > 0.01 && (
        <div
          className="pointer-events-none absolute inset-0 bg-[#181c18]"
          style={{ opacity: hud.fadeAlpha }}
        />
      )}

      {/* 1. First-start Loading Bar (only before assets finish loading) */}
      {!loadingDone && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#181d18]">
          <h1 className="text-3xl font-semibold tracking-tight text-stone-100">Countryside RC</h1>
          <p className="mt-1.5 text-sm text-stone-400">Open-World Summer Free Drive</p>
          <div className="mt-7 h-1.5 w-72 overflow-hidden rounded-sm bg-white/15">
            <div
              className="h-full bg-amber-400 transition-all duration-150"
              style={{ width: `${Math.round(hud.loadingProgress * 100)}%` }}
            />
          </div>
          <p className="mt-2.5 text-xs text-stone-400">
            {hud.loadingLabel} · {Math.round(hud.loadingProgress * 100)}%
          </p>
        </div>
      )}

      {/* 2. Live 3D RC Car Garage Selection Menu */}
      {loadingDone && !hud.started && (
        <>
          <div className="pointer-events-none absolute top-6 left-7">
            <h1 className="text-3xl font-semibold tracking-tight text-white drop-shadow">
              Countryside RC
            </h1>
            <p className="text-sm text-stone-200/90 drop-shadow">
              Choose your rig · European &amp; American summer free drive
            </p>
          </div>

          <div
            className="absolute right-6 bottom-6 left-6 mx-auto flex max-w-5xl flex-col gap-4 rounded-lg border border-white/15 p-5 shadow-2xl md:flex-row md:items-end md:justify-between"
            style={{ backgroundColor: 'rgba(22, 26, 22, 0.88)' }}
          >
            {/* 4 RC Car Tabs */}
            <div className="flex flex-1 flex-col gap-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {CAR_ORDER.map((id: CarId) => {
                  const spec = CAR_SPECS[id];
                  const active = settings.carId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateSettings({ carId: id })}
                      className={`rounded border px-3 py-2 text-left transition ${
                        active
                          ? 'border-amber-400 bg-amber-400/20 text-white'
                          : 'border-white/15 bg-white/5 text-stone-300 hover:bg-white/10'
                      }`}
                    >
                      <div className="text-sm font-semibold">{spec.name}</div>
                      <div className="text-[11px] text-stone-400">{spec.category}</div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {/* Description & Paint Swatches */}
                <div className="flex flex-col justify-between gap-2">
                  <p className="text-xs leading-relaxed text-stone-300">
                    {selectedCar.description}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-xs text-stone-400">Paint</span>
                    {PAINT_COLORS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        title={p.name}
                        onClick={() => updateSettings({ paintId: p.id })}
                        className={`h-6 w-6 rounded-sm border-2 transition ${
                          settings.paintId === p.id
                            ? 'scale-110 border-white'
                            : 'border-white/25 hover:border-white/60'
                        }`}
                        style={{ backgroundColor: p.css }}
                      />
                    ))}
                  </div>
                </div>

                {/* Handling Stat Bars */}
                <div className="flex flex-col gap-1.5">
                  <StatBar label="Speed" value={selectedCar.stats.speed} />
                  <StatBar label="Grip" value={selectedCar.stats.grip} />
                  <StatBar label="Agility" value={selectedCar.stats.agility} />
                  <StatBar label="Suspension" value={selectedCar.stats.suspension} />
                </div>
              </div>
            </div>

            {/* Drive Action + Compact Controls Hint */}
            <div className="flex flex-col items-stretch gap-2 md:w-52">
              <button
                type="button"
                onClick={() => engineRef.current?.startDriving()}
                className="flex items-center justify-center gap-2 rounded bg-amber-400 px-5 py-3 text-sm font-semibold text-stone-950 transition hover:bg-amber-300"
              >
                <Play className="h-4 w-4 fill-current" />
                Drive
              </button>
              <div className="text-center text-[11px] leading-snug text-stone-400">
                WASD / Arrows · Space drift · C cam · R road · Esc menu
              </div>
            </div>
          </div>
        </>
      )}

      {/* 3. Minimal Driving HUD */}
      {loadingDone && hud.started && (
        <>
          <div className="absolute top-4 left-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => engineRef.current?.setPaused(!hud.paused)}
              className="flex items-center gap-1.5 rounded border border-white/15 px-3 py-1.5 text-xs font-medium text-stone-100 transition hover:border-amber-400/70"
              style={{ backgroundColor: 'rgba(22, 26, 22, 0.78)' }}
            >
              <Settings className="h-3.5 w-3.5" />
              Menu
            </button>
            <button
              type="button"
              aria-label="Toggle mute"
              onClick={() => engineRef.current?.toggleMute()}
              className="rounded border border-white/15 p-1.5 text-stone-100 transition hover:border-amber-400/70"
              style={{ backgroundColor: 'rgba(22, 26, 22, 0.78)' }}
            >
              {hud.muted ? <VolumeX className="h-4 w-4 text-amber-300" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>

          {/* Subtle top-right Area & Next-Gateway progress */}
          <div
            className="absolute top-4 right-4 w-56 rounded border border-white/15 px-3 py-2"
            style={{ backgroundColor: 'rgba(22, 26, 22, 0.78)' }}
          >
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="flex items-center gap-1.5 text-stone-100">
                <Compass className="h-3.5 w-3.5 text-amber-400" />
                {AREA_DEFS[hud.area].name}
              </span>
              <span className="font-mono text-[11px] text-stone-300">{hud.speedKmh} km/h</span>
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-sm bg-white/15">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{ width: `${Math.round(hud.areaProgress * 100)}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-stone-400">
              <span>{hud.surface}</span>
              <span>Next: {AREA_DEFS[hud.nextArea].name}</span>
            </div>
          </div>

          {/* Transient Gateway Transition Banner */}
          {hud.transitionBanner && (
            <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 rounded border border-amber-400/40 px-6 py-3 text-center shadow-lg" style={{ backgroundColor: 'rgba(22, 26, 22, 0.84)' }}>
              <div className="text-lg font-semibold text-white">{hud.transitionBanner.title}</div>
              <div className="text-xs text-stone-300">{hud.transitionBanner.subtitle}</div>
            </div>
          )}
        </>
      )}

      {/* 4. Pause & Settings Menu (Esc) */}
      {hud.paused && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-lg rounded-lg border border-white/15 p-5 shadow-2xl"
            style={{ backgroundColor: 'rgba(22, 26, 22, 0.96)' }}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Pause className="h-4 w-4 text-amber-400" />
                <h2 className="text-base font-semibold">Paused &amp; Settings</h2>
              </div>
              <button
                type="button"
                onClick={() => engineRef.current?.setPaused(false)}
                className="rounded bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-300"
              >
                Resume
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-4 text-xs">
              {/* Switch RC Car & Paint */}
              <div>
                <div className="mb-1.5 text-stone-400">RC Vehicle</div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {CAR_ORDER.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateSettings({ carId: id })}
                      className={`rounded border px-2 py-1.5 text-left ${
                        settings.carId === id
                          ? 'border-amber-400 bg-amber-400/20 text-white'
                          : 'border-white/15 bg-white/5 text-stone-300'
                      }`}
                    >
                      {CAR_SPECS[id].name}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-stone-400">Paint</span>
                  {PAINT_COLORS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title={p.name}
                      onClick={() => updateSettings({ paintId: p.id })}
                      className={`h-5 w-5 rounded-sm border-2 ${
                        settings.paintId === p.id ? 'border-white' : 'border-white/25'
                      }`}
                      style={{ backgroundColor: p.css }}
                    />
                  ))}
                </div>
              </div>

              {/* Quality, Camera Distance, Area Length */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1">
                  <span className="text-stone-400">Graphics Quality</span>
                  <select
                    value={settings.quality}
                    onChange={(e) => updateSettings({ quality: e.target.value as QualityPreset })}
                    className="rounded border border-white/15 bg-stone-900 px-2 py-1.5 text-stone-100"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="flex items-center gap-1 text-stone-400">
                    <Camera className="h-3 w-3" /> Camera
                  </span>
                  <select
                    value={settings.cameraDistance}
                    onChange={(e) =>
                      updateSettings({ cameraDistance: e.target.value as CameraDistancePreset })
                    }
                    className="rounded border border-white/15 bg-stone-900 px-2 py-1.5 text-stone-100"
                  >
                    <option value="close">Close RC</option>
                    <option value="medium">Medium</option>
                    <option value="far">Far</option>
                    <option value="scenic">Scenic</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-stone-400">Area Length</span>
                  <select
                    value={settings.areaLength}
                    onChange={(e) =>
                      updateSettings({ areaLength: e.target.value as AreaLengthPreset })
                    }
                    className="rounded border border-white/15 bg-stone-900 px-2 py-1.5 text-stone-100"
                  >
                    <option value="short">Short (280m)</option>
                    <option value="standard">Standard (780m)</option>
                    <option value="long">Long (1350m)</option>
                  </select>
                </label>
              </div>

              {/* Separate Motor & Nature Volume Sliders */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between text-stone-400">
                    <span>RC Motor &amp; Tyres</span>
                    <span className="font-mono">{Math.round(settings.motorVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={settings.motorVolume}
                    onChange={(e) => updateSettings({ motorVolume: Number(e.target.value) })}
                    className="accent-amber-400"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between text-stone-400">
                    <span>Nature &amp; Surroundings</span>
                    <span className="font-mono">{Math.round(settings.natureVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={settings.natureVolume}
                    onChange={(e) => updateSettings({ natureVolume: Number(e.target.value) })}
                    className="accent-amber-400"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2 text-stone-300">
                <input
                  type="checkbox"
                  checked={settings.autoResScale}
                  onChange={(e) => updateSettings({ autoResScale: e.target.checked })}
                  className="accent-amber-400"
                />
                Automatic resolution scaling (targets smooth 60 FPS on integrated graphics)
              </label>

              {/* Quick Actions */}
              <div className="flex flex-wrap gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.triggerReturnToRoad();
                    engineRef.current?.setPaused(false);
                  }}
                  className="flex items-center gap-1.5 rounded border border-white/15 bg-white/5 px-3 py-1.5 hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Return to Road (R)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.triggerNextArea();
                    engineRef.current?.setPaused(false);
                  }}
                  className="flex items-center gap-1.5 rounded border border-amber-400/50 bg-amber-400/15 px-3 py-1.5 text-amber-200 hover:bg-amber-400/25"
                >
                  Next Area: {AREA_DEFS[hud.nextArea].name}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="text-[11px] text-stone-400">
                Controls: WASD / Arrow keys drive · Space drift/handbrake · Drag mouse to look · C camera · R return to road · M mute · F3 diagnostics · Esc pause
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. F3 Diagnostics Overlay */}
      {debug && (
        <div
          className="pointer-events-none absolute bottom-3 left-3 rounded border border-white/15 px-3 py-2 font-mono text-[11px] leading-relaxed text-stone-200"
          style={{ backgroundColor: 'rgba(14, 18, 14, 0.85)' }}
        >
          <div>
            FPS {debug.fps} ({debug.frameMs} ms) · Draws {debug.drawCalls} · Tris {debug.triangles}
          </div>
          <div>
            Geo {debug.geometries} · Tex {debug.textures} · Chunks {debug.activeChunks} (q:{debug.queuedChunks})
          </div>
          <div>
            Res {debug.resScale}x (PR {debug.pixelRatio}) · SW:{debug.isSoftwareGl ? 'Y' : 'N'} · HDRI:
            {debug.hdriLoaded ? 'OK' : 'FB'} · Models:{debug.modelsLoaded}/3
          </div>
          <div>
            Area {debug.area} → {debug.nextArea} · Surf {debug.surface} · Car {debug.carId}
          </div>
          <div>
            Pos ({debug.x}, {debug.y}, {debug.z}) · Dist {debug.distanceDriven}m
          </div>
        </div>
      )}
    </div>
  );
}
