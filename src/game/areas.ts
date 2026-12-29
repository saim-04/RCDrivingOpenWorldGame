import * as THREE from 'three';
import { clamp, createRng, hashInt, lerp } from './noise';
import type { LoadedAssets } from './assets';
import type { AreaId, ColliderCircle, QualityConfig, WaterSource } from './types';
import { CHUNK_SIZE, HALF_CHUNK, LAKE_WATER_Y, type ChunkLayout, type WorldSystem } from './world';

export interface MovingActor {
  group: THREE.Group;
  kind: 'person' | 'cow' | 'duck' | 'boat';
  homeX: number;
  homeZ: number;
  x: number;
  z: number;
  heading: number;
  phase: number;
  baseY: number;
}

export interface ChunkInstance {
  key: string;
  cx: number;
  cz: number;
  area: AreaId;
  group: THREE.Group;
  colliders: ColliderCircle[];
  waterSources: WaterSource[];
  actors: MovingActor[];
  spinners: THREE.Object3D[]; // windmill blades!
  swayItems: Array<{ obj: THREE.Object3D; phase: number; amp: number }>;
  disposables: Array<{ dispose: () => void }>;
}

/** Shared PBR materials backed by REAL downloaded CC0 Poly Haven textures */
export class SharedBiomeMaterials {
  public readonly ground: Record<AreaId, THREE.MeshStandardMaterial>;
  public readonly road: Record<AreaId, THREE.MeshStandardMaterial>;
  public readonly stoneWall: THREE.MeshStandardMaterial;
  public readonly stuccoWarm: THREE.MeshStandardMaterial;
  public readonly stuccoCream: THREE.MeshStandardMaterial;
  public readonly roofTile: THREE.MeshStandardMaterial;
  public readonly slateRoof: THREE.MeshStandardMaterial;
  public readonly darkTimber: THREE.MeshStandardMaterial;
  public readonly whiteFence: THREE.MeshStandardMaterial;
  public readonly barnRed: THREE.MeshStandardMaterial;
  public readonly siloMetal: THREE.MeshStandardMaterial;
  public readonly planks: THREE.MeshStandardMaterial;
  public readonly bark: THREE.MeshStandardMaterial;
  public readonly pineNeedle: THREE.MeshStandardMaterial;
  public readonly pineNeedleDark: THREE.MeshStandardMaterial;
  public readonly cypressMat: THREE.MeshStandardMaterial;
  public readonly vineLeafMat: THREE.MeshStandardMaterial;
  public readonly grapeMat: THREE.MeshStandardMaterial;
  public readonly grassBladeMat: THREE.MeshStandardMaterial;
  public readonly wheatMat: THREE.MeshStandardMaterial;
  public readonly cornMat: THREE.MeshStandardMaterial;
  public readonly flowerMat: THREE.MeshStandardMaterial;
  public readonly reedMat: THREE.MeshStandardMaterial;
  public readonly lakeWater: THREE.MeshPhysicalMaterial;
  public readonly fountainWater: THREE.MeshStandardMaterial;
  public readonly mossRock: THREE.MeshStandardMaterial;
  public readonly sunbeamMat: THREE.MeshBasicMaterial;
  public readonly stripedAwning: THREE.CanvasTexture[];
  public readonly clockFace: THREE.CanvasTexture;
  public readonly glassWin: THREE.MeshStandardMaterial;
  public readonly mountainMat: THREE.MeshStandardMaterial;

  // Shared InstancedMesh base geometries
  public readonly grassGeo: THREE.BufferGeometry;
  public readonly flowerGeo: THREE.BufferGeometry;
  public readonly wheatGeo: THREE.BufferGeometry;
  public readonly cornGeo: THREE.BufferGeometry;
  public readonly reedGeo: THREE.BufferGeometry;
  public readonly vineBushGeo: THREE.BufferGeometry;
  public readonly pineTierGeo: THREE.BufferGeometry;

  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(assets: LoadedAssets) {
    const reg = <T extends { dispose: () => void }>(d: T): T => {
      this.disposables.push(d);
      return d;
    };

    const pbrMat = (
      set: LoadedAssets['pbr'][keyof LoadedAssets['pbr']],
      colorHex: number,
      rough = 0.9,
      metal = 0.0,
      norScale = 1.0,
      polyOff = false,
    ) =>
      reg(
        new THREE.MeshStandardMaterial({
          map: set.map,
          normalMap: set.normalMap,
          normalScale: new THREE.Vector2(norScale, norScale),
          roughnessMap: set.roughnessMap,
          color: colorHex,
          roughness: rough,
          metalness: metal,
          polygonOffset: polyOff,
          polygonOffsetFactor: polyOff ? -1 : 0,
          polygonOffsetUnits: polyOff ? -1 : 0,
        }),
      );

    // Area-exclusive ground materials (zero blending across biomes!)
    this.ground = {
      village: pbrMat(assets.pbr.grass, 0x99b86b, 0.95, 0, 0.9),
      market: pbrMat(assets.pbr.paving, 0xd8cfc0, 0.88, 0, 1.0),
      forest: pbrMat(assets.pbr.forestDirt, 0x7c6a50, 0.96, 0, 1.25),
      vineyard: pbrMat(assets.pbr.grass, 0xb8b566, 0.94, 0, 0.9),
      farmland: pbrMat(assets.pbr.grass, 0xcab16a, 0.95, 0, 0.85),
      lakeside: pbrMat(assets.pbr.gravel, 0xd5cdb9, 0.92, 0, 1.0),
    };

    // Area-exclusive road materials (every area instantly recognisable!)
    this.road = {
      village: pbrMat(assets.pbr.cobble, 0xd0c9bc, 0.84, 0.02, 1.25, true),
      market: pbrMat(assets.pbr.paving, 0xe0d8c8, 0.82, 0.02, 1.1, true),
      forest: pbrMat(assets.pbr.forestDirt, 0x9c7f62, 0.96, 0, 1.35, true),
      vineyard: pbrMat(assets.pbr.gravel, 0xe6decb, 0.92, 0, 1.15, true),
      farmland: pbrMat(assets.pbr.farmDirt, 0xc97b4c, 0.95, 0, 1.3, true),
      lakeside: pbrMat(assets.pbr.planks, 0xc8a47c, 0.84, 0.02, 1.1, true),
    };

    this.stoneWall = pbrMat(assets.pbr.stoneWall, 0xd8d0c0, 0.92, 0.0, 1.2);
    this.stuccoWarm = reg(new THREE.MeshStandardMaterial({ color: 0xe6cfb0, roughness: 0.9 }));
    this.stuccoCream = reg(new THREE.MeshStandardMaterial({ color: 0xefe7d6, roughness: 0.9 }));
    this.roofTile = pbrMat(assets.pbr.roofTile, 0xd67c5a, 0.78, 0.02, 1.1);
    this.slateRoof = reg(new THREE.MeshStandardMaterial({ color: 0x454e58, roughness: 0.68, metalness: 0.1 }));
    this.darkTimber = reg(new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.88 }));
    this.whiteFence = reg(new THREE.MeshStandardMaterial({ color: 0xf4f0e6, roughness: 0.78 }));
    this.barnRed = reg(new THREE.MeshStandardMaterial({ color: 0xa63128, roughness: 0.82 }));
    this.siloMetal = reg(new THREE.MeshStandardMaterial({ color: 0xc8d0d6, roughness: 0.34, metalness: 0.82 }));
    this.planks = pbrMat(assets.pbr.planks, 0xbc966c, 0.86, 0.0, 1.1);
    this.bark = pbrMat(assets.pbr.bark, 0x99795a, 0.96, 0.0, 1.35);

    this.pineNeedle = reg(new THREE.MeshStandardMaterial({ color: 0x2f5434, roughness: 0.88 }));
    this.pineNeedleDark = reg(new THREE.MeshStandardMaterial({ color: 0x213e26, roughness: 0.9 }));
    this.cypressMat = reg(new THREE.MeshStandardMaterial({ color: 0x3b5c30, roughness: 0.86 }));
    this.vineLeafMat = reg(new THREE.MeshStandardMaterial({ color: 0x4e7c34, roughness: 0.8 }));
    this.grapeMat = reg(new THREE.MeshStandardMaterial({ color: 0x4c285e, roughness: 0.45 }));
    this.grassBladeMat = reg(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, side: THREE.DoubleSide }));
    this.wheatMat = reg(new THREE.MeshStandardMaterial({ color: 0xe6be58, roughness: 0.88, side: THREE.DoubleSide }));
    this.cornMat = reg(new THREE.MeshStandardMaterial({ color: 0x4d8c34, roughness: 0.84, side: THREE.DoubleSide }));
    this.flowerMat = reg(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 }));
    this.reedMat = reg(new THREE.MeshStandardMaterial({ color: 0x7a964e, roughness: 0.85, side: THREE.DoubleSide }));

    this.lakeWater = reg(
      new THREE.MeshPhysicalMaterial({
        map: assets.sprites.waterRipple,
        color: 0x3b80a0,
        roughness: 0.08,
        metalness: 0.15,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: 0.88,
      }),
    );
    this.fountainWater = reg(
      new THREE.MeshStandardMaterial({
        map: assets.sprites.waterRipple,
        color: 0x67b8d4,
        roughness: 0.12,
        metalness: 0.15,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.mossRock = reg(new THREE.MeshStandardMaterial({ color: 0x6a7060, roughness: 0.94 }));
    this.sunbeamMat = reg(
      new THREE.MeshBasicMaterial({
        map: assets.sprites.sunbeam,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    this.glassWin = reg(
      new THREE.MeshStandardMaterial({
        color: 0x314554,
        roughness: 0.12,
        metalness: 0.45,
      }),
    );
    this.mountainMat = reg(
      new THREE.MeshStandardMaterial({
        color: 0x6e8599,
        roughness: 0.98,
        metalness: 0.0,
      }),
    );

    // Striped cloth awnings for Market Square stalls
    const makeStripe = (c1: string, c2: string) => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d')!;
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 === 0 ? c1 : c2;
        ctx.fillRect(i * 16, 0, 16, 128);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      reg(t);
      return t;
    };
    this.stripedAwning = [
      makeStripe('#c43d32', '#f7f1e3'),
      makeStripe('#2d6299', '#f7f1e3'),
      makeStripe('#2f7d4e', '#f7f1e3'),
      makeStripe('#d99b26', '#f7f1e3'),
    ];

    // Church clock face canvas
    const cc = document.createElement('canvas');
    cc.width = 128;
    cc.height = 128;
    const cctx = cc.getContext('2d')!;
    cctx.fillStyle = '#f2ece0';
    cctx.beginPath();
    cctx.arc(64, 64, 58, 0, Math.PI * 2);
    cctx.fill();
    cctx.strokeStyle = '#332e26';
    cctx.lineWidth = 6;
    cctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      cctx.fillRect(62 + Math.cos(a) * 44, 62 + Math.sin(a) * 44, 4, 8);
    }
    cctx.strokeStyle = '#222';
    cctx.lineWidth = 5;
    cctx.beginPath();
    cctx.moveTo(64, 64);
    cctx.lineTo(64, 28);
    cctx.moveTo(64, 64);
    cctx.lineTo(90, 64);
    cctx.stroke();
    this.clockFace = reg(new THREE.CanvasTexture(cc));
    this.clockFace.colorSpace = THREE.SRGBColorSpace;

    // Shared geometries for high-FPS instancing
    const gGeo = new THREE.ConeGeometry(0.14, 0.62, 3);
    gGeo.translate(0, 0.3, 0);
    this.grassGeo = reg(gGeo);

    const fGeo = new THREE.DodecahedronGeometry(0.11, 0);
    fGeo.translate(0, 0.56, 0);
    this.flowerGeo = reg(fGeo);

    const wGeo = new THREE.BoxGeometry(0.16, 1.35, 0.16);
    wGeo.translate(0, 0.66, 0);
    this.wheatGeo = reg(wGeo);

    const cGeo = new THREE.CylinderGeometry(0.06, 0.1, 2.55, 5);
    cGeo.translate(0, 1.25, 0);
    this.cornGeo = reg(cGeo);

    const rGeo = new THREE.CylinderGeometry(0.025, 0.05, 2.1, 4);
    rGeo.translate(0, 1.0, 0);
    this.reedGeo = reg(rGeo);

    const vGeo = new THREE.BoxGeometry(1.1, 1.45, 2.6);
    vGeo.translate(0, 1.35, 0);
    this.vineBushGeo = reg(vGeo);

    const ptGeo = new THREE.ConeGeometry(2.8, 5.2, 8);
    ptGeo.translate(0, 2.6, 0);
    this.pineTierGeo = reg(ptGeo);
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export class AreaBuilder {
  private mats: SharedBiomeMaterials;
  private assets: LoadedAssets;
  private world: WorldSystem;

  constructor(mats: SharedBiomeMaterials, assets: LoadedAssets, world: WorldSystem) {
    this.mats = mats;
    this.assets = assets;
    this.world = world;
  }

  /** Builds a memorable transition gateway straight over the road into the next area! */
  public buildGateway(
    kind: 'stoneArch' | 'tunnel' | 'coveredBridge' | 'farmGate',
    x: number,
    y: number,
    z: number,
    yaw: number,
    nextAreaName: string,
  ): { group: THREE.Group; dispose: () => void } {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = yaw;
    const disp: Array<{ dispose: () => void }> = [];
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
      disp.push(geo);
      return m;
    };

    if (kind === 'stoneArch') {
      add(new THREE.BoxGeometry(2.2, 6.2, 2.2), this.mats.stoneWall, -5.0, 3.1, 0);
      add(new THREE.BoxGeometry(2.2, 6.2, 2.2), this.mats.stoneWall, 5.0, 3.1, 0);
      const arch = add(new THREE.TorusGeometry(5.0, 1.05, 8, 20, Math.PI), this.mats.stoneWall, 0, 4.4, 0);
      arch.castShadow = true;
      add(new THREE.BoxGeometry(12.2, 0.7, 2.8), this.mats.roofTile, 0, 9.6, 0);
    } else if (kind === 'tunnel') {
      // Short arched stone/timber forest tunnel
      add(new THREE.BoxGeometry(2.6, 6.4, 10.5), this.mats.stoneWall, -5.4, 3.2, 0);
      add(new THREE.BoxGeometry(2.6, 6.4, 10.5), this.mats.stoneWall, 5.4, 3.2, 0);
      const roof = add(new THREE.CylinderGeometry(6.2, 6.2, 10.8, 16, 1, false, 0, Math.PI), this.mats.stoneWall, 0, 5.0, 0);
      roof.rotation.z = Math.PI * 0.5;
      roof.rotation.y = Math.PI * 0.5;
      add(new THREE.BoxGeometry(13.2, 1.1, 11.2), this.mats.mossRock, 0, 8.8, 0);
    } else if (kind === 'coveredBridge') {
      // Iconic red-and-timber covered bridge
      add(new THREE.BoxGeometry(0.6, 4.8, 13.0), this.mats.barnRed, -4.6, 2.4, 0);
      add(new THREE.BoxGeometry(0.6, 4.8, 13.0), this.mats.barnRed, 4.6, 2.4, 0);
      const roof = add(new THREE.ConeGeometry(6.8, 2.8, 4), this.mats.slateRoof, 0, 6.2, 0);
      roof.rotation.y = Math.PI * 0.25;
      roof.scale.set(1.0, 1.0, 1.85);
      add(new THREE.BoxGeometry(9.0, 0.16, 13.0), this.mats.planks, 0, 0.04, 0);
    } else {
      // American timber ranch / farm gate
      add(new THREE.BoxGeometry(0.75, 5.8, 0.75), this.mats.whiteFence, -5.0, 2.9, 0);
      add(new THREE.BoxGeometry(0.75, 5.8, 0.75), this.mats.whiteFence, 5.0, 2.9, 0);
      add(new THREE.BoxGeometry(11.4, 0.55, 0.55), this.mats.whiteFence, 0, 5.6, 0);
      add(new THREE.BoxGeometry(10.8, 0.35, 0.35), this.mats.barnRed, 0, 4.95, 0);
    }

    // Crisp overhead painted signboard with incoming area name!
    const sc = document.createElement('canvas');
    sc.width = 512;
    sc.height = 128;
    const ctx = sc.getContext('2d')!;
    ctx.fillStyle = '#242920';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#e5be60';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = '#f8f2e4';
    ctx.font = 'bold 46px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(nextAreaName, 256, 66);
    const st = new THREE.CanvasTexture(sc);
    st.colorSpace = THREE.SRGBColorSpace;
    const sMat = new THREE.MeshStandardMaterial({ map: st, roughness: 0.65 });
    const signGeo = new THREE.BoxGeometry(5.6, 1.35, 0.2);
    const sign = new THREE.Mesh(signGeo, sMat);
    sign.position.set(0, kind === 'farmGate' ? 5.9 : 6.1, kind === 'tunnel' ? -5.5 : 0);
    group.add(sign);
    disp.push(st, sMat, signGeo);

    return {
      group,
      dispose: () => {
        for (const d of disp) d.dispose();
      },
    };
  }

  public buildChunk(cx: number, cz: number, area: AreaId, quality: QualityConfig): ChunkInstance {
    const key = `${cx},${cz}`;
    const rng = createRng(hashInt(cx, cz, this.world.seed + area.charCodeAt(0) * 97));
    this.world.assignChunkArea(cx, cz, area);
    const layout = this.world.getChunkLayout(cx, cz, area);

    const group = new THREE.Group();
    const colliders: ColliderCircle[] = [];
    const waterSources: WaterSource[] = [];
    const actors: MovingActor[] = [];
    const spinners: THREE.Object3D[] = [];
    const swayItems: ChunkInstance['swayItems'] = [];
    const disposables: Array<{ dispose: () => void }> = [];

    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const centerX = x0 + CHUNK_SIZE * 0.5;
    const centerZ = z0 + CHUNK_SIZE * 0.5;

    // 1. Area-exclusive PBR textured terrain mesh
    const segs = area === 'vineyard' || area === 'lakeside' ? 22 : 16;
    const tGeo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, segs, segs);
    tGeo.rotateX(-Math.PI * 0.5);
    tGeo.translate(centerX, 0, centerZ);
    const posAttr = tGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      posAttr.setY(i, this.world.getRawHeight(vx, vz, area));
    }
    tGeo.computeVertexNormals();
    const terrain = new THREE.Mesh(tGeo, this.mats.ground[area]);
    terrain.receiveShadow = true;
    group.add(terrain);
    disposables.push(tGeo);

    // 2. Irregular organic road ribbon mesh (market square is already full paving stone!)
    if (area !== 'market') {
      this.buildRoadRibbons(layout, area, group, disposables);
    }

    // 3. Strictly biome-isolated scenery (ZERO mixing between areas!)
    switch (area) {
      case 'village':
        this.populateVillage(layout, group, colliders, disposables, quality, rng);
        break;
      case 'market':
        this.populateMarket(layout, group, colliders, waterSources, actors, disposables, rng);
        break;
      case 'forest':
        this.populateForest(layout, group, colliders, swayItems, disposables, quality, rng);
        break;
      case 'vineyard':
        this.populateVineyard(layout, group, colliders, disposables, quality, rng);
        break;
      case 'farmland':
        this.populateFarmland(layout, group, colliders, actors, spinners, disposables, quality, rng);
        break;
      case 'lakeside':
        this.populateLakeside(layout, group, colliders, waterSources, actors, disposables, quality, rng);
        break;
    }

    return {
      key,
      cx,
      cz,
      area,
      group,
      colliders,
      waterSources,
      actors,
      spinners,
      swayItems,
      disposables,
    };
  }

  private buildRoadRibbons(
    layout: ChunkLayout,
    area: AreaId,
    group: THREE.Group,
    disposables: Array<{ dispose: () => void }>,
  ): void {
    const roadMat = this.mats.road[area];
    for (const line of layout.polylines) {
      if (line.length < 2) continue;
      const verts: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      let vIdx = 0;

      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        const nxA = -a.tz;
        const nzA = a.tx;
        const nxB = -b.tz;
        const nzB = b.tx;
        const hwA = a.width * 0.5;
        const hwB = b.width * 0.5;

        const rYA = this.world.getRawHeight(a.x, a.z, area);
        const rYB = this.world.getRawHeight(b.x, b.z, area);
        const yA = area === 'lakeside' && rYA < LAKE_WATER_Y + 0.08 ? LAKE_WATER_Y + 0.36 : rYA + 0.05;
        const yB = area === 'lakeside' && rYB < LAKE_WATER_Y + 0.08 ? LAKE_WATER_Y + 0.36 : rYB + 0.05;

        verts.push(
          a.x - nxA * hwA, yA, a.z - nzA * hwA,
          a.x + nxA * hwA, yA, a.z + nzA * hwA,
          b.x - nxB * hwB, yB, b.z - nzB * hwB,
          b.x + nxB * hwB, yB, b.z + nzB * hwB,
        );
        uvs.push(
          0, a.distAlong * 0.22,
          1, a.distAlong * 0.22,
          0, b.distAlong * 0.22,
          1, b.distAlong * 0.22,
        );
        indices.push(vIdx, vIdx + 2, vIdx + 1, vIdx + 1, vIdx + 2, vIdx + 3);
        vIdx += 4;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, roadMat);
      mesh.receiveShadow = true;
      group.add(mesh);
      disposables.push(geo);
    }
  }

  private cloneModel(proto: THREE.Group | null, scale: number): THREE.Group | null {
    if (!proto) return null;
    const c = proto.clone(true);
    c.scale.setScalar(scale);
    return c;
  }

  private trySpot(
    layout: ChunkLayout,
    rng: () => number,
    minRoadDist = 6.2,
    margin = 5,
    avoidWater = true,
  ): { x: number; z: number; y: number } | null {
    const x0 = layout.cx * CHUNK_SIZE;
    const z0 = layout.cz * CHUNK_SIZE;
    for (let i = 0; i < 8; i++) {
      const px = x0 + margin + rng() * (CHUNK_SIZE - margin * 2);
      const pz = z0 + margin + rng() * (CHUNK_SIZE - margin * 2);
      const road = this.world.getRoadInfo(px, pz);
      if (road.dist < minRoadDist) continue;
      const py = this.world.getRawHeight(px, pz, layout.area);
      if (avoidWater && layout.area === 'lakeside' && py < LAKE_WATER_Y + 0.35) continue;
      return { x: px, z: pz, y: py };
    }
    return null;
  }

  private scatterGrassAndFlowers(
    layout: ChunkLayout,
    group: THREE.Group,
    disposables: Array<{ dispose: () => void }>,
    quality: QualityConfig,
    rng: () => number,
    grassHexPalette: number[],
    flowerPalette: number[],
    densityMul = 1.0,
  ): void {
    const x0 = layout.cx * CHUNK_SIZE;
    const z0 = layout.cz * CHUNK_SIZE;
    const gCount = Math.floor(200 * quality.grassDensity * densityMul);
    if (gCount > 0) {
      const gMesh = new THREE.InstancedMesh(this.mats.grassGeo, this.mats.grassBladeMat, gCount);
      let placed = 0;
      for (let i = 0; i < gCount * 2 && placed < gCount; i++) {
        const px = x0 + rng() * CHUNK_SIZE;
        const pz = z0 + rng() * CHUNK_SIZE;
        if (this.world.getRoadInfo(px, pz).onRoad) continue;
        const py = this.world.getRawHeight(px, pz, layout.area);
        if (layout.area === 'lakeside' && py < LAKE_WATER_Y + 0.15) continue;
        _dummy.position.set(px, py - 0.04, pz);
        _dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
        const s = 0.72 + rng() * 0.85;
        _dummy.scale.set(s, s * (0.75 + rng() * 0.65), s);
        _dummy.updateMatrix();
        gMesh.setMatrixAt(placed, _dummy.matrix);
        gMesh.setColorAt(placed, _color.setHex(grassHexPalette[Math.floor(rng() * grassHexPalette.length)]));
        placed++;
      }
      gMesh.count = placed;
      gMesh.instanceMatrix.needsUpdate = true;
      if (gMesh.instanceColor) gMesh.instanceColor.needsUpdate = true;
      gMesh.computeBoundingSphere();
      group.add(gMesh);
      disposables.push(gMesh);
    }

    const fCount = Math.floor(85 * quality.flowerDensity * densityMul);
    if (fCount > 0 && flowerPalette.length > 0) {
      const fMesh = new THREE.InstancedMesh(this.mats.flowerGeo, this.mats.flowerMat, fCount);
      let placed = 0;
      for (let i = 0; i < fCount * 2 && placed < fCount; i++) {
        const px = x0 + rng() * CHUNK_SIZE;
        const pz = z0 + rng() * CHUNK_SIZE;
        const r = this.world.getRoadInfo(px, pz);
        if (r.onRoad || (r.dist > 14 && rng() > 0.35)) continue;
        const py = this.world.getRawHeight(px, pz, layout.area);
        if (layout.area === 'lakeside' && py < LAKE_WATER_Y + 0.2) continue;
        _dummy.position.set(px, py - 0.02, pz);
        _dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        _dummy.scale.setScalar(0.85 + rng() * 0.55);
        _dummy.updateMatrix();
        fMesh.setMatrixAt(placed, _dummy.matrix);
        fMesh.setColorAt(placed, _color.setHex(flowerPalette[Math.floor(rng() * flowerPalette.length)]));
        placed++;
      }
      fMesh.count = placed;
      fMesh.instanceMatrix.needsUpdate = true;
      if (fMesh.instanceColor) fMesh.instanceColor.needsUpdate = true;
      fMesh.computeBoundingSphere();
      group.add(fMesh);
      disposables.push(fMesh);
    }
  }

  /** a) European Village: stone/half-timber houses, church tower, flower boxes, low stone walls, benches */
  private populateVillage(
    layout: ChunkLayout,
    group: THREE.Group,
    colliders: ColliderCircle[],
    disposables: Array<{ dispose: () => void }>,
    quality: QualityConfig,
    rng: () => number,
  ): void {
    const houseCount = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < houseCount; i++) {
      const p = this.trySpot(layout, rng, 8.8, 8);
      if (!p) continue;
      this.buildEuroHouse(p.x, p.y, p.z, rng() * Math.PI * 2, group, colliders, disposables, rng);
    }

    // Occasional iconic church tower landmark with clock face!
    if ((layout.cx === 0 && layout.cz === 1) || rng() < 0.24) {
      const p = this.trySpot(layout, rng, 11, 12);
      if (p) {
        const tg = new THREE.Group();
        tg.position.set(p.x, p.y, p.z);
        group.add(tg);
        const towerGeo = new THREE.BoxGeometry(6.8, 16.5, 6.8);
        const tower = new THREE.Mesh(towerGeo, this.mats.stoneWall);
        tower.position.y = 8.2;
        tower.castShadow = true;
        tower.receiveShadow = true;
        tg.add(tower);
        const spireGeo = new THREE.ConeGeometry(5.2, 9.5, 4);
        spireGeo.rotateY(Math.PI * 0.25);
        const spire = new THREE.Mesh(spireGeo, this.mats.slateRoof);
        spire.position.y = 21.2;
        spire.castShadow = true;
        tg.add(spire);
        const clockGeo = new THREE.CircleGeometry(1.4, 16);
        const clockMat = new THREE.MeshBasicMaterial({ map: this.mats.clockFace });
        const clock = new THREE.Mesh(clockGeo, clockMat);
        clock.position.set(0, 12.6, 3.45);
        tg.add(clock);
        const clockBack = clock.clone();
        clockBack.position.set(0, 12.6, -3.45);
        clockBack.rotation.y = Math.PI;
        tg.add(clockBack);
        disposables.push(towerGeo, spireGeo, clockGeo, clockMat);
        colliders.push({ x: p.x, z: p.z, radius: 4.1, height: 18 });
      }
    }

    // Real CC0 painted wooden benches & oak barrels along cobblestone lanes
    for (let i = 0; i < 3; i++) {
      const p = this.trySpot(layout, rng, 4.8, 5);
      if (!p) continue;
      const bench = this.cloneModel(this.assets.models.bench, 2.2);
      if (bench) {
        bench.position.set(p.x, p.y, p.z);
        bench.rotation.y = rng() * Math.PI * 2;
        group.add(bench);
        colliders.push({ x: p.x, z: p.z, radius: 1.1, height: 1.1 });
      }
    }

    // Low stone garden walls
    const wallGeo = new THREE.BoxGeometry(8.5, 1.35, 0.72);
    disposables.push(wallGeo);
    for (let i = 0; i < 4; i++) {
      const p = this.trySpot(layout, rng, 6.2, 6);
      if (!p) continue;
      const w = new THREE.Mesh(wallGeo, this.mats.stoneWall);
      w.position.set(p.x, p.y + 0.65, p.z);
      w.rotation.y = rng() * Math.PI;
      w.castShadow = true;
      w.receiveShadow = true;
      group.add(w);
      colliders.push({ x: p.x, z: p.z, radius: 1.2, height: 1.4 });
    }

    // Lush meadow grass & colorful village wildflowers (NO dense forest!)
    this.scatterGrassAndFlowers(
      layout,
      group,
      disposables,
      quality,
      rng,
      [0x5c8538, 0x6f9942, 0x4e7532],
      [0xfff8e6, 0xe85a4f, 0xf2c14e, 0xd8a7e0],
      0.9,
    );
  }

  private buildEuroHouse(
    x: number,
    y: number,
    z: number,
    yaw: number,
    group: THREE.Group,
    colliders: ColliderCircle[],
    disposables: Array<{ dispose: () => void }>,
    rng: () => number,
  ): void {
    const hg = new THREE.Group();
    hg.position.set(x, y, z);
    hg.rotation.y = yaw;
    group.add(hg);

    const w = 6.2 + rng() * 2.2;
    const d = 5.4 + rng() * 1.6;
    const h = 5.2 + rng() * 1.4;
    const wallMat = rng() > 0.45 ? this.mats.stuccoCream : this.mats.stoneWall;

    const baseGeo = new THREE.BoxGeometry(w, h, d);
    const body = new THREE.Mesh(baseGeo, wallMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    hg.add(body);

    const roofGeo = new THREE.ConeGeometry(Math.hypot(w, d) * 0.64, 3.2, 4);
    roofGeo.rotateY(Math.PI * 0.25);
    roofGeo.scale(1.06, 1, d / w);
    const roof = new THREE.Mesh(roofGeo, this.mats.roofTile);
    roof.position.y = h + 1.5;
    roof.castShadow = true;
    hg.add(roof);

    // Timber cross beams & window flower boxes!
    const beamGeo = new THREE.BoxGeometry(w + 0.14, 0.22, d + 0.14);
    const beam = new THREE.Mesh(beamGeo, this.mats.darkTimber);
    beam.position.y = h * 0.52;
    hg.add(beam);

    const winGeo = new THREE.BoxGeometry(1.15, 1.35, 0.14);
    const boxGeo = new THREE.BoxGeometry(1.3, 0.34, 0.4);
    const flowerGeo = new THREE.BoxGeometry(1.2, 0.28, 0.32);
    const flMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0xd9483d : 0xe36cb0, roughness: 0.78 });
    for (const wx of [-w * 0.25, w * 0.25]) {
      const win = new THREE.Mesh(winGeo, this.mats.glassWin);
      win.position.set(wx, h * 0.68, d * 0.5 + 0.06);
      hg.add(win);
      const fbox = new THREE.Mesh(boxGeo, this.mats.darkTimber);
      fbox.position.set(wx, h * 0.68 - 0.8, d * 0.5 + 0.2);
      hg.add(fbox);
      const fl = new THREE.Mesh(flowerGeo, flMat);
      fl.position.set(wx, h * 0.68 - 0.56, d * 0.5 + 0.22);
      hg.add(fl);
    }

    const doorGeo = new THREE.BoxGeometry(1.35, 2.3, 0.18);
    const door = new THREE.Mesh(doorGeo, this.mats.darkTimber);
    door.position.set(0, 1.15, d * 0.5 + 0.06);
    hg.add(door);

    disposables.push(baseGeo, roofGeo, beamGeo, winGeo, boxGeo, flowerGeo, flMat, doorGeo);
    colliders.push({ x, z, radius: Math.max(w, d) * 0.56, height: h + 3 });
  }

  /** b) Market Square: paving stones, striped stalls, fountain, café tables, bunting, townspeople (NO farm fields!) */
  private populateMarket(
    layout: ChunkLayout,
    group: THREE.Group,
    colliders: ColliderCircle[],
    waterSources: WaterSource[],
    actors: MovingActor[],
    disposables: Array<{ dispose: () => void }>,
    rng: () => number,
  ): void {
    const cx = layout.hubX;
    const cz = layout.hubZ;
    const baseY = this.world.getRawHeight(cx, cz, 'market');

    // Central ornate stone fountain with animated water!
    if (layout.hasRoad) {
      const fg = new THREE.Group();
      fg.position.set(cx, baseY, cz);
      group.add(fg);

      const basinGeo = new THREE.CylinderGeometry(3.8, 4.1, 1.05, 16);
      const basin = new THREE.Mesh(basinGeo, this.mats.stoneWall);
      basin.position.y = 0.52;
      basin.castShadow = true;
      basin.receiveShadow = true;
      fg.add(basin);

      const wGeo = new THREE.CylinderGeometry(3.25, 3.25, 0.15, 16);
      const water = new THREE.Mesh(wGeo, this.mats.fountainWater);
      water.position.y = 0.96;
      fg.add(water);

      const spireGeo = new THREE.CylinderGeometry(0.45, 0.72, 3.2, 10);
      const spire = new THREE.Mesh(spireGeo, this.mats.stoneWall);
      spire.position.y = 2.0;
      spire.castShadow = true;
      fg.add(spire);

      const jetGeo = new THREE.CylinderGeometry(0.08, 0.25, 1.65, 8);
      const jet = new THREE.Mesh(jetGeo, this.mats.fountainWater);
      jet.position.y = 3.8;
      fg.add(jet);

      disposables.push(basinGeo, wGeo, spireGeo, jetGeo);
      colliders.push({ x: cx, z: cz, radius: 4.1, height: 3.6 });
      waterSources.push({ x: cx, z: cz, radius: 26, kind: 'fountain' });
    }

    // Striped cloth market stalls around square perimeter
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.09, 3.0, 6);
    const roofGeo = new THREE.BoxGeometry(4.2, 0.12, 2.8);
    const tableGeo = new THREE.BoxGeometry(3.8, 0.85, 1.45);
    disposables.push(poleGeo, roofGeo, tableGeo);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.25;
      const sx = cx + Math.cos(a) * 14.5;
      const sz = cz + Math.sin(a) * 14.5;
      const sy = this.world.getRawHeight(sx, sz, 'market');
      const sg = new THREE.Group();
      sg.position.set(sx, sy, sz);
      sg.rotation.y = -a + Math.PI * 0.5;
      group.add(sg);

      const awningMat = new THREE.MeshStandardMaterial({
        map: this.mats.stripedAwning[i % this.mats.stripedAwning.length],
        roughness: 0.85,
      });
      disposables.push(awningMat);
      const roof = new THREE.Mesh(roofGeo, awningMat);
      roof.position.y = 3.05;
      roof.rotation.x = 0.18;
      roof.castShadow = true;
      sg.add(roof);

      for (const [px, pz] of [
        [-1.85, -1.15],
        [1.85, -1.15],
        [-1.85, 1.15],
        [1.85, 1.15],
      ]) {
        const p = new THREE.Mesh(poleGeo, this.mats.darkTimber);
        p.position.set(px, 1.5, pz);
        sg.add(p);
      }

      const tbl = new THREE.Mesh(tableGeo, this.mats.planks);
      tbl.position.y = 0.45;
      tbl.castShadow = true;
      sg.add(tbl);

      // Real CC0 oak barrel beside stall!
      const barrel = this.cloneModel(this.assets.models.barrel, 1.45);
      if (barrel) {
        barrel.position.set(2.4, 0, 0.2);
        sg.add(barrel);
      }

      colliders.push({ x: sx, z: sz, radius: 2.2, height: 3.1 });
    }

    // Café tables with bright sunny parasols
    const umbGeo = new THREE.ConeGeometry(1.9, 0.72, 8);
    const tTopGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.1, 12);
    const tPoleGeo = new THREE.CylinderGeometry(0.05, 0.06, 2.7, 6);
    disposables.push(umbGeo, tTopGeo, tPoleGeo);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.7;
      const tx = cx + Math.cos(a) * 8.6;
      const tz = cz + Math.sin(a) * 8.6;
      const ty = this.world.getRawHeight(tx, tz, 'market');
      const cg = new THREE.Group();
      cg.position.set(tx, ty, tz);
      group.add(cg);
      const top = new THREE.Mesh(tTopGeo, this.mats.stuccoCream);
      top.position.y = 0.92;
      top.castShadow = true;
      cg.add(top);
      const pole = new THREE.Mesh(tPoleGeo, this.mats.darkTimber);
      pole.position.y = 1.35;
      cg.add(pole);
      const umbMat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? 0xf2ece0 : 0xc84b36,
        roughness: 0.85,
      });
      disposables.push(umbMat);
      const umb = new THREE.Mesh(umbGeo, umbMat);
      umb.position.y = 2.72;
      umb.castShadow = true;
      cg.add(umb);
      colliders.push({ x: tx, z: tz, radius: 1.0, height: 2.8 });
    }

    // Overhead festive bunting triangles strung across square!
    const buntColors = [0xd94b3d, 0xf2c14e, 0x2e6ba3, 0x3b8f5c];
    const triGeo = new THREE.ConeGeometry(0.32, 0.56, 3);
    triGeo.rotateZ(Math.PI);
    disposables.push(triGeo);
    for (let s = 0; s < 2; s++) {
      for (let k = -4; k <= 4; k++) {
        const bMat = new THREE.MeshBasicMaterial({ color: buntColors[Math.abs(k + s) % buntColors.length] });
        disposables.push(bMat);
        const flag = new THREE.Mesh(triGeo, bMat);
        const t = k * 2.2;
        if (s === 0) {
          flag.position.set(cx + t, baseY + 5.8 - Math.cos((t / 10) * Math.PI * 0.5) * 0.5, cz - 8);
        } else {
          flag.position.set(cx - 8, baseY + 5.8 - Math.cos((t / 10) * Math.PI * 0.5) * 0.5, cz + t);
          flag.rotation.y = Math.PI * 0.5;
        }
        group.add(flag);
      }
    }

    // Charming townspeople walking peacefully & stepping aside!
    const bodyGeo = new THREE.CylinderGeometry(0.28, 0.34, 1.5, 8);
    const headGeo = new THREE.SphereGeometry(0.24, 8, 8);
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b896, roughness: 0.75 });
    disposables.push(bodyGeo, headGeo, skinMat);
    for (let i = 0; i < 6; i++) {
      const a = rng() * Math.PI * 2;
      const px = cx + Math.cos(a) * (6 + rng() * 10);
      const pz = cz + Math.sin(a) * (6 + rng() * 10);
      const pg = new THREE.Group();
      const coatMat = new THREE.MeshStandardMaterial({
        color: buntColors[i % buntColors.length],
        roughness: 0.85,
      });
      disposables.push(coatMat);
      const body = new THREE.Mesh(bodyGeo, coatMat);
      body.position.y = 0.8;
      body.castShadow = true;
      pg.add(body);
      const head = new THREE.Mesh(headGeo, skinMat);
      head.position.y = 1.82;
      pg.add(head);
      const py = this.world.getRawHeight(px, pz, 'market');
      pg.position.set(px, py, pz);
      group.add(pg);
      actors.push({
        group: pg,
        kind: 'person',
        homeX: px,
        homeZ: pz,
        x: px,
        z: pz,
        heading: rng() * Math.PI * 2,
        phase: rng() * Math.PI * 2,
        baseY: py,
      });
    }
  }

  /** c) Deep Pine Forest: towering pines, rooted dirt, real CC0 ferns, mossy logs, golden sunbeams (NO houses, NO lake!) */
  private populateForest(
    layout: ChunkLayout,
    group: THREE.Group,
    colliders: ColliderCircle[],
    swayItems: ChunkInstance['swayItems'],
    disposables: Array<{ dispose: () => void }>,
    quality: QualityConfig,
    rng: () => number,
  ): void {
    // Tall layered pine trees!
    const treeCount = Math.floor(26 * quality.propDensity);
    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.55, 11.5, 8);
    disposables.push(trunkGeo);

    for (let i = 0; i < treeCount; i++) {
      const p = this.trySpot(layout, rng, 5.2, 3, false);
      if (!p) continue;
      const pg = new THREE.Group();
      pg.position.set(p.x, p.y, p.z);
      const s = 0.85 + rng() * 0.55;
      pg.scale.setScalar(s);
      group.add(pg);

      const trunk = new THREE.Mesh(trunkGeo, this.mats.bark);
      trunk.position.y = 5.75;
      trunk.castShadow = true;
      pg.add(trunk);

      for (let tier = 0; tier < 4; tier++) {
        const cone = new THREE.Mesh(
          this.mats.pineTierGeo,
          tier % 2 === 0 ? this.mats.pineNeedle : this.mats.pineNeedleDark,
        );
        const ts = 1.15 - tier * 0.22;
        cone.scale.set(ts, 0.72, ts);
        cone.position.y = 4.6 + tier * 2.3;
        cone.castShadow = true;
        pg.add(cone);
      }

      swayItems.push({ obj: pg, phase: rng() * Math.PI * 2, amp: 0.018 });
      colliders.push({ x: p.x, z: p.z, radius: 0.65 * s, height: 12 * s });
    }

    // Exposed gnarled roots edging the dirt trail
    const rootGeo = new THREE.CylinderGeometry(0.14, 0.24, 3.6, 6);
    rootGeo.rotateZ(Math.PI * 0.5);
    disposables.push(rootGeo);
    for (let i = 0; i < 6; i++) {
      const p = this.trySpot(layout, rng, 3.6, 4, false);
      if (!p) continue;
      const root = new THREE.Mesh(rootGeo, this.mats.bark);
      root.position.set(p.x, p.y + 0.06, p.z);
      root.rotation.y = rng() * Math.PI;
      group.add(root);
    }

    // Real scanned CC0 Poly Haven woodland ferns (`fern_02`)!
    const fernCount = Math.floor(14 * quality.grassDensity);
    for (let i = 0; i < fernCount; i++) {
      const p = this.trySpot(layout, rng, 4.0, 3, false);
      if (!p) continue;
      const fern = this.cloneModel(this.assets.models.fern, 1.4 + rng() * 1.1);
      if (fern) {
        fern.position.set(p.x, p.y, p.z);
        fern.rotation.y = rng() * Math.PI * 2;
        group.add(fern);
      }
    }

    // Mossy fallen logs & mossy forest boulders
    const logGeo = new THREE.CylinderGeometry(0.45, 0.52, 5.2, 8);
    logGeo.rotateZ(Math.PI * 0.5);
    const rockGeo = new THREE.DodecahedronGeometry(1.15, 1);
    disposables.push(logGeo, rockGeo);
    for (let i = 0; i < 4; i++) {
      const p = this.trySpot(layout, rng, 4.6, 4, false);
      if (!p) continue;
      if (i % 2 === 0) {
        const log = new THREE.Mesh(logGeo, this.mats.bark);
        log.position.set(p.x, p.y + 0.34, p.z);
        log.rotation.y = rng() * Math.PI;
        log.castShadow = true;
        group.add(log);
        colliders.push({ x: p.x, z: p.z, radius: 1.0, height: 0.9 });
      } else {
        const rock = new THREE.Mesh(rockGeo, this.mats.mossRock);
        rock.position.set(p.x, p.y + 0.38, p.z);
        rock.scale.set(1.2 + rng() * 0.6, 0.72, 1.0 + rng() * 0.5);
        rock.castShadow = true;
        group.add(rock);
        colliders.push({ x: p.x, z: p.z, radius: 1.25, height: 1.2 });
      }
    }

    // Volumetric golden sunbeam light shafts angling softly through the tall pine canopy!
    const beamGeo = new THREE.PlaneGeometry(5.5, 19);
    disposables.push(beamGeo);
    for (let i = 0; i < 3; i++) {
      const p = this.trySpot(layout, rng, 2.5, 8, false);
      if (!p) continue;
      const beam = new THREE.Mesh(beamGeo, this.mats.sunbeamMat);
      beam.position.set(p.x, p.y + 8.5, p.z);
      beam.rotation.set(0.18, rng() * Math.PI, -0.32);
      group.add(beam);
    }

    // Shade grass (NO wildflowers crowding the dark pine floor)
    this.scatterGrassAndFlowers(
      layout,
      group,
      disposables,
      quality,
      rng,
      [0x3a5a2d, 0x4b6e32, 0x2f4926],
      [],
      0.55,
    );
  }

  /** d) Vineyard Hills: pale gravel, trellised vine rows, cypress trees, stone farmhouse, wine barrels (NO pine forest!) */
  private populateVineyard(
    layout: ChunkLayout,
    group: THREE.Group,
    colliders: ColliderCircle[],
    disposables: Array<{ dispose: () => void }>,
    quality: QualityConfig,
    rng: () => number,
  ): void {
    const x0 = layout.cx * CHUNK_SIZE;
    const z0 = layout.cz * CHUNK_SIZE;

    // Dense sweeping trellised grapevine rows!
    const maxVines = Math.floor(96 * quality.propDensity);
    const vines = new THREE.InstancedMesh(this.mats.vineBushGeo, this.mats.vineLeafMat, maxVines);
    vines.castShadow = true;
    vines.receiveShadow = true;
    let placed = 0;
    for (let rz = 4; rz < CHUNK_SIZE - 4 && placed < maxVines; rz += 6.2) {
      for (let rx = 4; rx < CHUNK_SIZE - 4 && placed < maxVines; rx += 5.0) {
        const px = x0 + rx;
        const pz = z0 + rz;
        if (this.world.getRoadInfo(px, pz).dist < 5.6) continue;
        const py = this.world.getRawHeight(px, pz, 'vineyard');
        _dummy.position.set(px, py - 0.1, pz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(0.95 + rng() * 0.15, 0.9 + rng() * 0.2, 1.1);
        _dummy.updateMatrix();
        vines.setMatrixAt(placed, _dummy.matrix);
        _color.setHSL(0.25 + (rng() - 0.5) * 0.04, 0.5, 0.36 + rng() * 0.08);
        vines.setColorAt(placed, _color);
        placed++;
      }
    }
    vines.count = placed;
    vines.instanceMatrix.needsUpdate = true;
    if (vines.instanceColor) vines.instanceColor.needsUpdate = true;
    vines.computeBoundingSphere();
    group.add(vines);
    disposables.push(vines);

    // Tall slender Mediterranean cypress trees flanking the pale gravel climbs!
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 2.6, 6);
    const cyGeo = new THREE.ConeGeometry(1.15, 11.2, 9);
    disposables.push(trunkGeo, cyGeo);
    for (let i = 0; i < 9; i++) {
      const p = this.trySpot(layout, rng, 5.2, 4, false);
      if (!p) continue;
      const cg = new THREE.Group();
      cg.position.set(p.x, p.y, p.z);
      const s = 0.85 + rng() * 0.45;
      cg.scale.setScalar(s);
      group.add(cg);
      const tr = new THREE.Mesh(trunkGeo, this.mats.bark);
      tr.position.y = 1.3;
      cg.add(tr);
      const foliage = new THREE.Mesh(cyGeo, this.mats.cypressMat);
      foliage.position.y = 6.9;
      foliage.castShadow = true;
      cg.add(foliage);
      colliders.push({ x: p.x, z: p.z, radius: 0.6 * s, height: 11 * s });
    }

    // Warm Mediterranean ochre stone farmhouse + real CC0 wine barrels
    if (rng() < 0.48) {
      const p = this.trySpot(layout, rng, 10.5, 10, false);
      if (p) {
        const fg = new THREE.Group();
        fg.position.set(p.x, p.y, p.z);
        fg.rotation.y = rng() * Math.PI * 2;
        group.add(fg);
        const wGeo = new THREE.BoxGeometry(9.2, 5.8, 6.2);
        const walls = new THREE.Mesh(wGeo, this.mats.stuccoWarm);
        walls.position.y = 2.9;
        walls.castShadow = true;
        fg.add(walls);
        const rGeo = new THREE.ConeGeometry(7.2, 2.6, 4);
        rGeo.rotateY(Math.PI * 0.25);
        rGeo.scale(1.1, 1, 0.78);
        const roof = new THREE.Mesh(rGeo, this.mats.roofTile);
        roof.position.y = 7.0;
        roof.castShadow = true;
        fg.add(roof);
        for (let b = 0; b < 3; b++) {
          const barrel = this.cloneModel(this.assets.models.barrel, 1.6);
          if (barrel) {
            barrel.position.set(-2.5 + b * 1.4, 0, 3.8);
            fg.add(barrel);
          }
        }
        disposables.push(wGeo, rGeo);
        colliders.push({ x: p.x, z: p.z, radius: 4.9, height: 7.5 });
      }
    }

    this.scatterGrassAndFlowers(
      layout,
      group,
      disposables,
      quality,
      rng,
      [0x8d9e49, 0xa8aa58, 0x768b42],
      [0xf7cf45, 0xfff8e6, 0xe89238],
      0.7,
    );
  }

  /** e) American Farmland: wide red-brown dirt, red barns, silos, wheat & corn, white fences, spinning windmill, cows (NO European houses!) */
  private populateFarmland(
    layout: ChunkLayout,
    group: THREE.Group,
    colliders: ColliderCircle[],
    actors: MovingActor[],
    spinners: THREE.Object3D[],
    disposables: Array<{ dispose: () => void }>,
    quality: QualityConfig,
    rng: () => number,
  ): void {
    const x0 = layout.cx * CHUNK_SIZE;
    const z0 = layout.cz * CHUNK_SIZE;

    // Sweeping golden wheat or tall green corn field!
    const isCorn = rng() > 0.5;
    const cropCount = Math.floor((isCorn ? 140 : 220) * quality.grassDensity);
    const cropGeo = isCorn ? this.mats.cornGeo : this.mats.wheatGeo;
    const cropMat = isCorn ? this.mats.cornMat : this.mats.wheatMat;
    const crops = new THREE.InstancedMesh(cropGeo, cropMat, cropCount);
    let placed = 0;
    for (let i = 0; i < cropCount * 2 && placed < cropCount; i++) {
      const px = x0 + 3 + rng() * (CHUNK_SIZE - 6);
      const pz = z0 + 3 + rng() * (CHUNK_SIZE - 6);
      if (this.world.getRoadInfo(px, pz).dist < 6.4) continue;
      const py = this.world.getRawHeight(px, pz, 'farmland');
      _dummy.position.set(px, py - 0.05, pz);
      _dummy.rotation.set(0, rng() * Math.PI, 0);
      _dummy.scale.set(1, 0.85 + rng() * 0.35, 1);
      _dummy.updateMatrix();
      crops.setMatrixAt(placed++, _dummy.matrix);
    }
    crops.count = placed;
    crops.instanceMatrix.needsUpdate = true;
    crops.computeBoundingSphere();
    group.add(crops);
    disposables.push(crops);

    // Classic American red barn + gleaming silver grain silo!
    if ((layout.cx === 0 && layout.cz === 0) || rng() < 0.42) {
      const p = this.trySpot(layout, rng, 12.5, 11, false);
      if (p) {
        const bg = new THREE.Group();
        bg.position.set(p.x, p.y, p.z);
        bg.rotation.y = rng() * Math.PI * 2;
        group.add(bg);

        const bodyGeo = new THREE.BoxGeometry(10.5, 6.4, 14.0);
        const body = new THREE.Mesh(bodyGeo, this.mats.barnRed);
        body.position.y = 3.2;
        body.castShadow = true;
        body.receiveShadow = true;
        bg.add(body);

        const roofGeo = new THREE.CylinderGeometry(6.8, 6.8, 14.4, 6, 1, false, 0, Math.PI);
        roofGeo.rotateX(Math.PI * 0.5);
        const roof = new THREE.Mesh(roofGeo, this.mats.slateRoof);
        roof.position.y = 6.2;
        roof.scale.set(0.84, 0.65, 1.0);
        roof.castShadow = true;
        bg.add(roof);

        // White barn door trim
        const doorGeo = new THREE.BoxGeometry(4.2, 4.4, 0.25);
        const door = new THREE.Mesh(doorGeo, this.mats.whiteFence);
        door.position.set(0, 2.2, 7.08);
        bg.add(door);

        // Silver grain silo next to barn!
        const siloGeo = new THREE.CylinderGeometry(2.6, 2.6, 13.0, 14);
        const silo = new THREE.Mesh(siloGeo, this.mats.siloMetal);
        silo.position.set(8.2, 6.5, -2.5);
        silo.castShadow = true;
        bg.add(silo);
        const domeGeo = new THREE.SphereGeometry(2.62, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
        const dome = new THREE.Mesh(domeGeo, this.mats.siloMetal);
        dome.position.set(8.2, 13.0, -2.5);
        bg.add(dome);

        disposables.push(bodyGeo, roofGeo, doorGeo, siloGeo, domeGeo);
        colliders.push({ x: p.x, z: p.z, radius: 6.4, height: 10 });
      }
    }

    // Spinning American lattice farm windmill!
    if (rng() < 0.45) {
      const p = this.trySpot(layout, rng, 9.0, 9, false);
      if (p) {
        const wg = new THREE.Group();
        wg.position.set(p.x, p.y, p.z);
        group.add(wg);
        const mastGeo = new THREE.CylinderGeometry(0.28, 1.05, 12.5, 4);
        const mast = new THREE.Mesh(mastGeo, this.mats.siloMetal);
        mast.position.y = 6.25;
        mast.castShadow = true;
        wg.add(mast);

        const rotor = new THREE.Group();
        rotor.position.set(0, 12.4, 0.7);
        wg.add(rotor);
        const bladeGeo = new THREE.BoxGeometry(0.55, 3.8, 0.08);
        for (let b = 0; b < 8; b++) {
          const bl = new THREE.Mesh(bladeGeo, this.mats.siloMetal);
          bl.rotation.z = (b / 8) * Math.PI * 2;
          bl.position.set(Math.sin((b / 8) * Math.PI * 2) * 1.9, Math.cos((b / 8) * Math.PI * 2) * 1.9, 0);
          rotor.add(bl);
        }
        spinners.push(rotor);
        disposables.push(mastGeo, bladeGeo);
        colliders.push({ x: p.x, z: p.z, radius: 1.2, height: 12 });
      }
    }

    // Crisp white plank ranch fences flanking the wide red-brown dirt road
    const railGeo = new THREE.BoxGeometry(10.0, 0.16, 0.16);
    const postGeo = new THREE.BoxGeometry(0.2, 1.65, 0.2);
    disposables.push(railGeo, postGeo);
    for (let i = 0; i < 4; i++) {
      const p = this.trySpot(layout, rng, 5.2, 6, false);
      if (!p) continue;
      const fg = new THREE.Group();
      fg.position.set(p.x, p.y, p.z);
      fg.rotation.y = rng() * Math.PI;
      group.add(fg);
      const r1 = new THREE.Mesh(railGeo, this.mats.whiteFence);
      r1.position.y = 0.65;
      const r2 = new THREE.Mesh(railGeo, this.mats.whiteFence);
      r2.position.y = 1.25;
      fg.add(r1, r2);
      for (const px of [-4.5, 0, 4.5]) {
        const post = new THREE.Mesh(postGeo, this.mats.whiteFence);
        post.position.set(px, 0.82, 0);
        fg.add(post);
      }
    }

    // Grazing Holstein cows
    if (rng() < 0.55) {
      const p = this.trySpot(layout, rng, 7.5, 6, false);
      if (p) {
        const cg = new THREE.Group();
        const bodyGeo = new THREE.BoxGeometry(1.15, 1.15, 2.3);
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf0ece0, roughness: 0.88 });
        const spotMat = new THREE.MeshStandardMaterial({ color: 0x262422, roughness: 0.9 });
        const b = new THREE.Mesh(bodyGeo, whiteMat);
        b.position.y = 1.35;
        b.castShadow = true;
        cg.add(b);
        const headGeo = new THREE.BoxGeometry(0.68, 0.68, 0.85);
        const h = new THREE.Mesh(headGeo, spotMat);
        h.position.set(0, 1.68, 1.35);
        cg.add(h);
        cg.position.set(p.x, p.y, p.z);
        group.add(cg);
        disposables.push(bodyGeo, headGeo, whiteMat, spotMat);
        actors.push({
          group: cg,
          kind: 'cow',
          homeX: p.x,
          homeZ: p.z,
          x: p.x,
          z: p.z,
          heading: rng() * Math.PI * 2,
          phase: rng() * Math.PI * 2,
          baseY: p.y,
        });
      }
    }
  }

  /** f) Lakeside: open reflective lake, wooden jetties, bobbing boats, reeds, distant mountains (NO market, NO barns!) */
  private populateLakeside(
    layout: ChunkLayout,
    group: THREE.Group,
    colliders: ColliderCircle[],
    waterSources: WaterSource[],
    actors: MovingActor[],
    disposables: Array<{ dispose: () => void }>,
    quality: QualityConfig,
    rng: () => number,
  ): void {
    const centerX = layout.cx * CHUNK_SIZE + HALF_CHUNK;
    const centerZ = layout.cz * CHUNK_SIZE + HALF_CHUNK;

    // Vast shimmering open lake plane covering chunk water area!
    const wGeo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE);
    wGeo.rotateX(-Math.PI * 0.5);
    const lake = new THREE.Mesh(wGeo, this.mats.lakeWater);
    lake.position.set(centerX, LAKE_WATER_Y, centerZ);
    lake.receiveShadow = true;
    group.add(lake);
    disposables.push(wGeo);

    // Push positional lake water source ONLY where water is open!
    if (layout.isLakesideWaterSide) {
      waterSources.push({ x: centerX, z: centerZ, radius: 46, kind: 'lake' });

      // Wooden jetty jutting into lake!
      const jg = new THREE.Group();
      jg.position.set(centerX - 10, LAKE_WATER_Y + 0.34, centerZ);
      group.add(jg);
      const deckGeo = new THREE.BoxGeometry(16, 0.24, 3.6);
      const deck = new THREE.Mesh(deckGeo, this.mats.planks);
      deck.castShadow = true;
      deck.receiveShadow = true;
      jg.add(deck);
      const postGeo = new THREE.CylinderGeometry(0.18, 0.2, 2.6, 6);
      for (const px of [-6, 0, 6]) {
        for (const pz of [-1.6, 1.6]) {
          const p = new THREE.Mesh(postGeo, this.mats.bark);
          p.position.set(px, -0.5, pz);
          jg.add(p);
        }
      }
      disposables.push(deckGeo, postGeo);

      // Moored bobbing rowboat / sailboat!
      const bg = new THREE.Group();
      const hullGeo = new THREE.BoxGeometry(2.1, 0.72, 4.8);
      const hullMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0xf2ede0 : 0x36648b, roughness: 0.55 });
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.position.y = 0.25;
      hull.castShadow = true;
      bg.add(hull);
      if (rng() > 0.4) {
        const mastGeo = new THREE.CylinderGeometry(0.06, 0.08, 6.2, 6);
        const mast = new THREE.Mesh(mastGeo, this.mats.darkTimber);
        mast.position.set(0, 3.2, 0);
        bg.add(mast);
        const sailGeo = new THREE.ConeGeometry(1.9, 5.0, 3);
        const sailMat = new THREE.MeshStandardMaterial({ color: 0xfffaf0, roughness: 0.85 });
        const sail = new THREE.Mesh(sailGeo, sailMat);
        sail.position.set(0, 3.6, 0.85);
        sail.scale.set(0.12, 1, 1);
        bg.add(sail);
        disposables.push(mastGeo, sailGeo, sailMat);
      }
      bg.position.set(centerX + 4, LAKE_WATER_Y + 0.04, centerZ + (rng() - 0.5) * 14);
      bg.rotation.y = rng() * Math.PI * 2;
      group.add(bg);
      disposables.push(hullGeo, hullMat);
      actors.push({
        group: bg,
        kind: 'boat',
        homeX: bg.position.x,
        homeZ: bg.position.z,
        x: bg.position.x,
        z: bg.position.z,
        heading: bg.rotation.y,
        phase: rng() * Math.PI * 2,
        baseY: LAKE_WATER_Y + 0.04,
      });

      // Distant towering blue-hazy mountain silhouettes on the far shore!
      const mGeo = new THREE.ConeGeometry(34, 28 + rng() * 14, 7);
      const mtn = new THREE.Mesh(mGeo, this.mats.mountainMat);
      mtn.position.set(centerX + 52, 8, centerZ + (rng() - 0.5) * 20);
      mtn.scale.set(1.2, 1, 1.5);
      group.add(mtn);
      disposables.push(mGeo);
    }

    // Real CC0 wooden bench facing lake view
    const bp = this.trySpot(layout, rng, 5.2, 6, true);
    if (bp) {
      const bench = this.cloneModel(this.assets.models.bench, 2.2);
      if (bench) {
        bench.position.set(bp.x, bp.y, bp.z);
        bench.rotation.y = Math.PI * 0.5;
        group.add(bench);
        colliders.push({ x: bp.x, z: bp.z, radius: 1.1, height: 1.1 });
      }
    }

    // Dense reeds along shoreline
    const reedCount = Math.floor(85 * quality.grassDensity);
    const reeds = new THREE.InstancedMesh(this.mats.reedGeo, this.mats.reedMat, reedCount);
    let rPlaced = 0;
    const x0 = layout.cx * CHUNK_SIZE;
    const z0 = layout.cz * CHUNK_SIZE;
    for (let i = 0; i < reedCount * 3 && rPlaced < reedCount; i++) {
      const px = x0 + rng() * CHUNK_SIZE;
      const pz = z0 + rng() * CHUNK_SIZE;
      const py = this.world.getRawHeight(px, pz, 'lakeside');
      if (py < LAKE_WATER_Y - 0.35 || py > LAKE_WATER_Y + 0.45) continue;
      if (this.world.getRoadInfo(px, pz).onRoad) continue;
      _dummy.position.set(px, py - 0.1, pz);
      _dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      _dummy.scale.setScalar(0.8 + rng() * 0.65);
      _dummy.updateMatrix();
      reeds.setMatrixAt(rPlaced++, _dummy.matrix);
    }
    reeds.count = rPlaced;
    reeds.instanceMatrix.needsUpdate = true;
    reeds.computeBoundingSphere();
    group.add(reeds);
    disposables.push(reeds);

    this.scatterGrassAndFlowers(
      layout,
      group,
      disposables,
      quality,
      rng,
      [0x628c45, 0x769f54],
      [0xfff8e6, 0x8cc3e6],
      0.65,
    );
  }
}
