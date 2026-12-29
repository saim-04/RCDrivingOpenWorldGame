import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface PbrMapSet {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}

export interface LoadedAssets {
  envMap: THREE.Texture;
  skyTexture: THREE.Texture | null;
  hdriLoaded: boolean;
  pbr: {
    cobble: PbrMapSet;
    paving: PbrMapSet;
    forestDirt: PbrMapSet;
    gravel: PbrMapSet;
    farmDirt: PbrMapSet;
    grass: PbrMapSet;
    planks: PbrMapSet;
    stoneWall: PbrMapSet;
    roofTile: PbrMapSet;
    bark: PbrMapSet;
  };
  models: {
    barrel: THREE.Group | null;
    fern: THREE.Group | null;
    bench: THREE.Group | null;
  };
  modelsLoaded: number;
  sprites: {
    contactShadow: THREE.CanvasTexture;
    dust: THREE.CanvasTexture;
    tireTrack: THREE.CanvasTexture;
    waterRipple: THREE.CanvasTexture;
    wheatStripe: THREE.CanvasTexture;
    sunbeam: THREE.CanvasTexture;
  };
  dispose: () => void;
}

const PBR_MANIFEST: Array<{
  key: keyof LoadedAssets['pbr'];
  alias: string;
  rx: number;
  ry: number;
  fallbackHex: number;
}> = [
  { key: 'cobble', alias: 'cobble', rx: 2, ry: 2, fallbackHex: 0x8b867d },
  { key: 'paving', alias: 'paving', rx: 2, ry: 2, fallbackHex: 0xb9b09f },
  { key: 'forestDirt', alias: 'forest_dirt', rx: 2, ry: 2, fallbackHex: 0x5c4632 },
  { key: 'gravel', alias: 'gravel', rx: 2, ry: 2, fallbackHex: 0xc2b8a3 },
  { key: 'farmDirt', alias: 'farm_dirt', rx: 2, ry: 2, fallbackHex: 0x8c5636 },
  { key: 'grass', alias: 'grass', rx: 6, ry: 6, fallbackHex: 0x5f803c },
  { key: 'planks', alias: 'planks', rx: 1, ry: 3, fallbackHex: 0x7c5838 },
  { key: 'stoneWall', alias: 'stone_wall', rx: 2, ry: 2, fallbackHex: 0x9b9284 },
  { key: 'roofTile', alias: 'roof_tile', rx: 2, ry: 2, fallbackHex: 0xa14e34 },
  { key: 'bark', alias: 'bark', rx: 1, ry: 3, fallbackHex: 0x5a402b },
];

function makeFallbackTexture(hex: number): THREE.DataTexture {
  const c = new THREE.Color(hex);
  const data = new Uint8Array([
    Math.round(c.r * 255),
    Math.round(c.g * 255),
    Math.round(c.b * 255),
    255,
  ]);
  const t = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

function makeSprite(draw: (ctx: CanvasRenderingContext2D, size: number) => void, size = 128, srgb = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export async function loadAllAssets(
  renderer: THREE.WebGLRenderer,
  onProgress: (ratio: number, label: string) => void,
): Promise<LoadedAssets> {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();
  const rgbeLoader = new RGBELoader();
  const allTextures: THREE.Texture[] = [];

  const totalSteps = 1 + PBR_MANIFEST.length + 3;
  let completed = 0;
  const bump = (label: string) => {
    completed++;
    onProgress(Math.min(1, completed / totalSteps), label);
  };

  // 1. Load real Poly Haven CC0 summer HDRI sky
  let envMap: THREE.Texture | null = null;
  let skyTexture: THREE.Texture | null = null;
  let hdriLoaded = false;
  onProgress(0.04, 'Loading summer sky HDRI…');
  try {
    const hdr = await rgbeLoader.loadAsync('/assets/hdri/summer_sky_1k.hdr');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    envMap = pmrem.fromEquirectangular(hdr).texture;
    skyTexture = hdr;
    hdriLoaded = true;
    pmrem.dispose();
    allTextures.push(hdr, envMap);
  } catch (err) {
    console.warn('HDRI failed to load, using procedural RoomEnvironment fallback:', err);
    const pmrem = new THREE.PMREMGenerator(renderer);
    envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    allTextures.push(envMap);
  }
  bump('Loading PBR ground & road textures…');

  // 2. Load all 10 Poly Haven CC0 1k PBR texture sets in parallel batches
  const loadMap = async (url: string, rx: number, ry: number, isColor: boolean): Promise<THREE.Texture | null> => {
    try {
      const t = await texLoader.loadAsync(url);
      t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = maxAniso;
      t.needsUpdate = true;
      allTextures.push(t);
      return t;
    } catch {
      return null;
    }
  };

  const pbrEntries = await Promise.all(
    PBR_MANIFEST.map(async (item) => {
      const base = `/assets/textures/${item.alias}`;
      const [diff, nor, rough] = await Promise.all([
        loadMap(`${base}_diff.jpg`, item.rx, item.ry, true),
        loadMap(`${base}_nor.jpg`, item.rx, item.ry, false),
        loadMap(`${base}_rough.jpg`, item.rx, item.ry, false),
      ]);
      const finalDiff = diff || makeFallbackTexture(item.fallbackHex);
      if (!diff) allTextures.push(finalDiff);
      bump(`Loaded ${item.alias.replace('_', ' ')} PBR`);
      return [item.key, { map: finalDiff, normalMap: nor, roughnessMap: rough }] as const;
    }),
  );

  const pbr = Object.fromEntries(pbrEntries) as LoadedAssets['pbr'];

  // 3. Load compact CC0 Poly Haven glTF models (barrel, fern, wooden bench)
  let modelsLoaded = 0;
  const loadModel = async (path: string, label: string): Promise<THREE.Group | null> => {
    try {
      const gltf = await gltfLoader.loadAsync(path);
      gltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      modelsLoaded++;
      bump(`Loaded ${label}`);
      return gltf.scene;
    } catch (err) {
      console.warn(`Model ${path} skipped:`, err);
      bump(`Ready (${label})`);
      return null;
    }
  };

  const [barrel, fern, bench] = await Promise.all([
    loadModel('/assets/models/barrel_03/barrel_03.gltf', 'oak barrel model'),
    loadModel('/assets/models/fern_02/fern_02.gltf', 'woodland fern model'),
    loadModel('/assets/models/painted_wooden_bench/painted_wooden_bench.gltf', 'wooden bench model'),
  ]);

  // 4. Crisp utility sprites (contact shadow, dust puffs, deep tire tread marks, sunbeam shaft, water ripple)
  const contactShadow = makeSprite((ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.08, s / 2, s / 2, s * 0.48);
    g.addColorStop(0, 'rgba(12,14,10,0.78)');
    g.addColorStop(0.55, 'rgba(12,14,10,0.38)');
    g.addColorStop(1, 'rgba(12,14,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }, 128, false);

  const dust = makeSprite((ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s * 0.48);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.42, 'rgba(255,255,255,0.52)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }, 96, true);

  const tireTrack = makeSprite((ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    // Crisp chevron RC knobby tread blocks!
    for (let y = 6; y < s - 6; y += 16) {
      ctx.fillRect(10, y, 22, 9);
      ctx.fillRect(s - 32, y + 6, 22, 9);
      ctx.fillRect(36, y + 3, 24, 8);
    }
  }, 96, false);

  const waterRipple = makeSprite((ctx, s) => {
    ctx.fillStyle = '#3d7488';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const x = (i * 53) % s;
      const y = (i * 37) % s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(195,232,244,0.22)' : 'rgba(26,64,82,0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y, 16 + (i % 10), 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 256, true);
  waterRipple.wrapS = THREE.RepeatWrapping;
  waterRipple.wrapT = THREE.RepeatWrapping;
  waterRipple.repeat.set(6, 6);

  const wheatStripe = makeSprite((ctx, s) => {
    ctx.fillStyle = '#caa044';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 12) {
      ctx.fillStyle = y % 24 === 0 ? 'rgba(148,112,38,0.4)' : 'rgba(232,198,108,0.38)';
      ctx.fillRect(0, y, s, 6);
    }
  }, 128, true);
  wheatStripe.wrapS = THREE.RepeatWrapping;
  wheatStripe.wrapT = THREE.RepeatWrapping;
  wheatStripe.repeat.set(4, 4);

  const sunbeam = makeSprite((ctx, s) => {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, 'rgba(255,244,200,0.48)');
    g.addColorStop(0.65, 'rgba(255,236,180,0.16)');
    g.addColorStop(1, 'rgba(255,232,170,0)');
    ctx.fillStyle = g;
    ctx.fillRect(s * 0.15, 0, s * 0.7, s);
  }, 128, true);

  allTextures.push(contactShadow, dust, tireTrack, waterRipple, wheatStripe, sunbeam);

  return {
    envMap: envMap!,
    skyTexture,
    hdriLoaded,
    pbr,
    models: { barrel, fern, bench },
    modelsLoaded,
    sprites: { contactShadow, dust, tireTrack, waterRipple, wheatStripe, sunbeam },
    dispose: () => {
      for (const t of allTextures) {
        t.dispose();
      }
    },
  };
}
