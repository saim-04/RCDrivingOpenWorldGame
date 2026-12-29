import {
  clamp,
  fbm2D,
  hashFloat,
  lerp,
  pointToSegmentDistSq,
  smoothstep,
} from './noise';
import {
  ALL_AREAS,
  AREA_DEFS,
  type AreaId,
} from './types';

export const CHUNK_SIZE = 64;
export const HALF_CHUNK = CHUNK_SIZE * 0.5;
export const LAKE_WATER_Y = -0.32;

export type SurfaceKind =
  | 'cobble'
  | 'paving'
  | 'forestDirt'
  | 'gravel'
  | 'farmDirt'
  | 'boardwalk'
  | 'grass'
  | 'water';

export interface RoadPortal {
  open: boolean;
  x: number;
  z: number;
  width: number;
  nx: number;
  nz: number;
}

export interface RoadPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  width: number;
  distAlong: number;
}

export interface RoadSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  width: number;
  length: number;
}

export interface ChunkLayout {
  cx: number;
  cz: number;
  area: AreaId;
  north: RoadPortal;
  south: RoadPortal;
  west: RoadPortal;
  east: RoadPortal;
  hasRoad: boolean;
  hubX: number;
  hubZ: number;
  polylines: RoadPoint[][];
  segments: RoadSegment[];
  hasPlaza: boolean;
  isLakesideWaterSide: boolean;
}

export interface GroundSample {
  height: number;
  surface: SurfaceKind;
  onRoad: boolean;
  roadBlend: number;
  roadDist: number;
  waterDepth: number;
}

export class AreaBag {
  private bag: AreaId[] = [];
  private lastArea: AreaId | null = null;

  public next(): AreaId {
    if (this.bag.length === 0) {
      this.bag = [...ALL_AREAS];
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = this.bag[i];
        this.bag[i] = this.bag[j];
        this.bag[j] = tmp;
      }
      // Guarantee the same area never repeats back-to-back across reshuffle!
      if (this.lastArea && this.bag[this.bag.length - 1] === this.lastArea) {
        const swap = this.bag[0];
        this.bag[0] = this.bag[this.bag.length - 1];
        this.bag[this.bag.length - 1] = swap;
      }
    }
    const picked = this.bag.pop()!;
    this.lastArea = picked;
    return picked;
  }

  public peekOrSeed(preferredStart?: AreaId): AreaId {
    if (preferredStart) {
      this.bag = ALL_AREAS.filter((a) => a !== preferredStart);
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = this.bag[i];
        this.bag[i] = this.bag[j];
        this.bag[j] = tmp;
      }
      this.lastArea = preferredStart;
      return preferredStart;
    }
    return this.next();
  }
}

export class WorldSystem {
  public seed = 2026;
  public currentArea: AreaId = 'village';
  public nextArea: AreaId = 'farmland';
  public areaBag = new AreaBag();
  /** When true, newly generated chunks strictly use `nextArea` (seamless preloading!) */
  public preloadNext = false;
  /** World coordinate where the active transition gateway sits */
  public gatewayPos: { x: number; z: number; yaw: number; area: AreaId; kind: 'stoneArch' | 'tunnel' | 'coveredBridge' | 'farmGate' } | null = null;
  /** Each built chunk retains the area it was generated for, never mixed within a chunk */
  private chunkAreaMap = new Map<string, AreaId>();
  private layoutCache = new Map<string, ChunkLayout>();

  constructor(seed = 2026, initialArea: AreaId = 'village') {
    this.seed = seed | 0;
    this.currentArea = this.areaBag.peekOrSeed(initialArea);
    this.nextArea = this.areaBag.next();
  }

  public assignChunkArea(cx: number, cz: number, area: AreaId): void {
    const key = `${cx},${cz}`;
    this.chunkAreaMap.set(key, area);
    this.layoutCache.delete(key);
  }

  public getChunkArea(cx: number, cz: number): AreaId {
    const key = `${cx},${cz}`;
    return this.chunkAreaMap.get(key) ?? this.currentArea;
  }

  public pruneOutside(centerCx: number, centerCz: number, radius = 5): void {
    for (const [key, layout] of this.layoutCache) {
      if (Math.abs(layout.cx - centerCx) > radius || Math.abs(layout.cz - centerCz) > radius) {
        this.layoutCache.delete(key);
        this.chunkAreaMap.delete(key);
      }
    }
  }

  public advanceArea(): { prev: AreaId; current: AreaId; next: AreaId } {
    const prev = this.currentArea;
    this.currentArea = this.nextArea;
    this.nextArea = this.areaBag.next();
    this.preloadNext = false;
    return { prev, current: this.currentArea, next: this.nextArea };
  }

  public surfaceForArea(area: AreaId): SurfaceKind {
    switch (area) {
      case 'village':
        return 'cobble';
      case 'market':
        return 'paving';
      case 'forest':
        return 'forestDirt';
      case 'vineyard':
        return 'gravel';
      case 'farmland':
        return 'farmDirt';
      case 'lakeside':
        return 'boardwalk';
    }
  }

  /** Pure elevation helper (zero recursion) tailored strictly to each biome */
  public getRawHeight(x: number, z: number, area: AreaId): number {
    switch (area) {
      case 'market':
        // Crisp flat European market plaza
        return fbm2D(x * 0.008, z * 0.008, this.seed + 13, 2) * 0.14;
      case 'village':
        return fbm2D(x * 0.01, z * 0.01, this.seed + 29, 2) * 0.55;
      case 'forest':
        return (
          fbm2D(x * 0.014, z * 0.014, this.seed + 47, 3) * 1.65 +
          Math.sin(x * 0.04 + z * 0.03) * 0.22
        );
      case 'vineyard': {
        // Lush rolling Mediterranean vineyard climbs & descents!
        const hills = fbm2D(x * 0.009, z * 0.009, this.seed + 67, 3) * 6.8;
        const swells = Math.sin(x * 0.02 + z * 0.014) * 1.8;
        return Math.max(-0.5, hills + swells + 1.8);
      }
      case 'farmland':
        return fbm2D(x * 0.007, z * 0.007, this.seed + 83, 2) * 1.15;
      case 'lakeside': {
        // Scenic shore road hugging a vast open lake along +X side of each corridor!
        const relX = ((x % 192) + 192) % 192;
        const lakeDrop = smoothstep(46, 72, relX) * (1 - smoothstep(140, 172, relX));
        const shoreRoll = fbm2D(x * 0.011, z * 0.011, this.seed + 109, 2) * 0.65;
        return lerp(shoreRoll + 0.18, LAKE_WATER_Y - 1.35, lakeDrop);
      }
    }
  }

  private getHorizontalEdge(cx: number, cz: number, area: AreaId): Omit<RoadPortal, 'nx' | 'nz'> {
    // Guaranteed connected loops on every even column
    const isArterial = ((cx % 2) + 2) % 2 === 0;
    const h = hashFloat(cx, cz, this.seed + 211);
    const open = (cx === 0 && (cz === 0 || cz === 1)) || isArterial || h < 0.45;
    let xOff = (hashFloat(cx, cz, this.seed + 223) - 0.5) * 18;
    if (cx === 0 && (cz === 0 || cz === 1)) xOff = 0;

    // Slight natural width modulation by area
    const baseW =
      area === 'farmland' ? 6.2 : area === 'market' ? 6.6 : area === 'forest' ? 4.4 : 5.2;
    return {
      open,
      x: cx * CHUNK_SIZE + HALF_CHUNK + xOff,
      z: cz * CHUNK_SIZE,
      width: baseW,
    };
  }

  private getVerticalEdge(cx: number, cz: number, area: AreaId): Omit<RoadPortal, 'nx' | 'nz'> {
    const isArterial = ((cz % 2) + 2) % 2 === 0;
    const h = hashFloat(cx, cz, this.seed + 311);
    const open = (cz === 0 && (cx === 0 || cx === 1)) || isArterial || h < 0.45;
    let zOff = (hashFloat(cx, cz, this.seed + 323) - 0.5) * 18;
    if (cz === 0 && (cx === 0 || cx === 1)) zOff = 0;

    const baseW =
      area === 'farmland' ? 6.2 : area === 'market' ? 6.6 : area === 'forest' ? 4.4 : 5.2;
    return {
      open,
      x: cx * CHUNK_SIZE,
      z: cz * CHUNK_SIZE + HALF_CHUNK + zOff,
      width: baseW,
    };
  }

  public getChunkLayout(cx: number, cz: number, forceArea?: AreaId): ChunkLayout {
    const key = `${cx},${cz}`;
    const area = forceArea ?? this.getChunkArea(cx, cz);
    const cached = this.layoutCache.get(key);
    if (cached && cached.area === area) return cached;

    const northRaw = this.getHorizontalEdge(cx, cz, area);
    const southRaw = this.getHorizontalEdge(cx, cz + 1, area);
    const westRaw = this.getVerticalEdge(cx, cz, area);
    const eastRaw = this.getVerticalEdge(cx + 1, cz, area);

    const north: RoadPortal = { ...northRaw, nx: 0, nz: -1 };
    const south: RoadPortal = { ...southRaw, nx: 0, nz: 1 };
    const west: RoadPortal = { ...westRaw, nx: -1, nz: 0 };
    const east: RoadPortal = { ...eastRaw, nx: 1, nz: 0 };
    const openPortals = [north, south, west, east].filter((p) => p.open);
    const hasRoad = openPortals.length >= 2;

    const centerX = cx * CHUNK_SIZE + HALF_CHUNK;
    const centerZ = cz * CHUNK_SIZE + HALF_CHUNK;
    let hubX = centerX + (hashFloat(cx, cz, this.seed + 401) - 0.5) * 12;
    let hubZ = centerZ + (hashFloat(cx, cz, this.seed + 409) - 0.5) * 12;
    if (cx === 0 && cz === 0) {
      hubX = 32;
      hubZ = 32;
    }

    const polylines: RoadPoint[][] = [];
    const segments: RoadSegment[] = [];

    const buildCurve = (
      p0x: number,
      p0z: number,
      c1x: number,
      c1z: number,
      c2x: number,
      c2z: number,
      p3x: number,
      p3z: number,
      width: number,
      steps = 14,
    ) => {
      const pts: RoadPoint[] = [];
      let distAlong = 0;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        const x =
          u * u * u * p0x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p3x;
        const z =
          u * u * u * p0z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * p3z;
        const dtx =
          3 * u * u * (c1x - p0x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (p3x - c2x);
        const dtz =
          3 * u * u * (c1z - p0z) + 6 * u * t * (c2z - c1z) + 3 * t * t * (p3z - c2z);
        const tl = Math.hypot(dtx, dtz) || 1;
        // Irregular organic road edge width ripple
        const edgeJitter =
          area === 'market' ? 0 : Math.sin(t * Math.PI * 5 + cx * 1.7 + cz * 2.3) * 0.42;
        if (i > 0) {
          distAlong += Math.hypot(x - pts[i - 1].x, z - pts[i - 1].z);
        }
        pts.push({
          x,
          z,
          tx: dtx / tl,
          tz: dtz / tl,
          width: width + edgeJitter,
          distAlong,
        });
      }
      polylines.push(pts);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        segments.push({
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          width: (a.width + b.width) * 0.5,
          length: Math.hypot(b.x - a.x, b.z - a.z),
        });
      }
    };

    if (openPortals.length === 2) {
      const a = openPortals[0];
      const b = openPortals[1];
      const ctrl = Math.hypot(b.x - a.x, b.z - a.z) * 0.36;
      buildCurve(
        a.x,
        a.z,
        a.x - a.nx * ctrl,
        a.z - a.nz * ctrl,
        b.x - b.nx * ctrl,
        b.z - b.nz * ctrl,
        b.x,
        b.z,
        (a.width + b.width) * 0.5,
      );
    } else if (openPortals.length >= 3) {
      for (const p of openPortals) {
        const len = Math.hypot(hubX - p.x, hubZ - p.z);
        const ctrl = len * 0.36;
        const dx = (p.x - hubX) / (len || 1);
        const dz = (p.z - hubZ) / (len || 1);
        buildCurve(
          p.x,
          p.z,
          p.x - p.nx * ctrl,
          p.z - p.nz * ctrl,
          hubX + dx * ctrl * 0.65,
          hubZ + dz * ctrl * 0.65,
          hubX,
          hubZ,
          p.width,
          10,
        );
      }
    }

    const relX = ((centerX % 192) + 192) % 192;
    const isLakesideWaterSide = area === 'lakeside' && relX > 52 && relX < 168;

    const layout: ChunkLayout = {
      cx,
      cz,
      area,
      north,
      south,
      west,
      east,
      hasRoad,
      hubX,
      hubZ,
      polylines,
      segments,
      hasPlaza: area === 'market' && hasRoad,
      isLakesideWaterSide,
    };

    this.layoutCache.set(key, layout);
    return layout;
  }

  public getRoadInfo(x: number, z: number): {
    onRoad: boolean;
    dist: number;
    halfWidth: number;
    blend: number;
    area: AreaId;
    tx: number;
    tz: number;
    cx: number;
    cz: number;
  } {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    let bestDistSq = Infinity;
    let bestSeg: RoadSegment | null = null;
    let bestArea: AreaId = this.getChunkArea(cx, cz);

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const layout = this.getChunkLayout(cx + dx, cz + dz);
        if (!layout.hasRoad) continue;
        for (const seg of layout.segments) {
          const r = pointToSegmentDistSq(x, z, seg.ax, seg.az, seg.bx, seg.bz);
          if (r.distSq < bestDistSq) {
            bestDistSq = r.distSq;
            bestSeg = seg;
            bestArea = layout.area;
          }
        }
      }
    }

    if (!bestSeg) {
      return {
        onRoad: false,
        dist: 999,
        halfWidth: 2.5,
        blend: 0,
        area: bestArea,
        tx: 0,
        tz: 1,
        cx,
        cz,
      };
    }

    const dist = Math.sqrt(bestDistSq);
    const halfWidth = bestSeg.width * 0.5;
    const blend = 1 - smoothstep(halfWidth * 0.72, halfWidth + 2.2, dist);
    const l = bestSeg.length || 1;
    return {
      onRoad: dist <= halfWidth + 0.15,
      dist,
      halfWidth,
      blend,
      area: bestArea,
      tx: (bestSeg.bx - bestSeg.ax) / l,
      tz: (bestSeg.bz - bestSeg.az) / l,
      cx,
      cz,
    };
  }

  public getGroundAt(x: number, z: number): GroundSample {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const area = this.getChunkArea(cx, cz);
    const rawH = this.getRawHeight(x, z, area);
    const road = this.getRoadInfo(x, z);

    // Market square is wide smooth stone pavers everywhere near center
    if (area === 'market') {
      return {
        height: rawH,
        surface: 'paving',
        onRoad: true,
        roadBlend: 1,
        roadDist: road.dist,
        waterDepth: 0,
      };
    }

    // Lakeside road over open water becomes a crisp raised wooden boardwalk!
    if (area === 'lakeside' && rawH < LAKE_WATER_Y + 0.08 && road.onRoad) {
      return {
        height: LAKE_WATER_Y + 0.36,
        surface: 'boardwalk',
        onRoad: true,
        roadBlend: 1,
        roadDist: road.dist,
        waterDepth: 0,
      };
    }

    const waterDepth = area === 'lakeside' ? Math.max(0, LAKE_WATER_Y - rawH) : 0;
    let h = rawH;
    if (road.onRoad) {
      // Subtle crown on dirt/gravel roads so RC suspension moves naturally
      h += 0.03 * (1 - clamp(road.dist / road.halfWidth, 0, 1));
    }

    let surface: SurfaceKind = 'grass';
    if (waterDepth > 0.05) {
      surface = 'water';
    } else if (road.onRoad) {
      surface = area === 'lakeside' ? 'gravel' : this.surfaceForArea(area);
    }

    return {
      height: h,
      surface,
      onRoad: road.onRoad,
      roadBlend: road.blend,
      roadDist: road.dist,
      waterDepth,
    };
  }

  public getNearestRoadPoint(x: number, z: number): { x: number; z: number; y: number; heading: number } {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    let bestDistSq = Infinity;
    let bestX = cx * CHUNK_SIZE + HALF_CHUNK;
    let bestZ = cz * CHUNK_SIZE + HALF_CHUNK;
    let bestHeading = 0;

    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const layout = this.getChunkLayout(cx + dx, cz + dz);
        if (!layout.hasRoad) continue;
        for (const seg of layout.segments) {
          const r = pointToSegmentDistSq(x, z, seg.ax, seg.az, seg.bx, seg.bz);
          if (r.distSq < bestDistSq) {
            bestDistSq = r.distSq;
            bestX = r.cx;
            bestZ = r.cz;
            bestHeading = Math.atan2(seg.bx - seg.ax, seg.bz - seg.az);
          }
        }
      }
    }

    const g = this.getGroundAt(bestX, bestZ);
    return { x: bestX, z: bestZ, y: g.height + 0.08, heading: bestHeading };
  }

  public getGatewayForArea(area: AreaId): 'stoneArch' | 'tunnel' | 'coveredBridge' | 'farmGate' {
    return AREA_DEFS[area].gatewayKind;
  }
}
