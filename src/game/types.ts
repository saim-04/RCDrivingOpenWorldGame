export type AreaId =
  | 'village'
  | 'market'
  | 'forest'
  | 'vineyard'
  | 'farmland'
  | 'lakeside';

export type CarId = 'crawler' | 'buggy' | 'truggy' | 'monster';

export type QualityPreset = 'low' | 'medium' | 'high';

export type CameraDistancePreset = 'close' | 'medium' | 'far' | 'scenic';

export type AreaLengthPreset = 'short' | 'standard' | 'long';

export interface PaintColor {
  id: string;
  name: string;
  hex: number;
  css: string;
}

export const PAINT_COLORS: PaintColor[] = [
  { id: 'alpine', name: 'Alpine Green', hex: 0x2c6e49, css: '#2c6e49' },
  { id: 'rust', name: 'Sunset Copper', hex: 0xc8553d, css: '#c8553d' },
  { id: 'cobalt', name: 'Cobalt Blue', hex: 0x285f99, css: '#285f99' },
  { id: 'ochre', name: 'Rally Ochre', hex: 0xe3a82b, css: '#e3a82b' },
  { id: 'slate', name: 'Graphite Slate', hex: 0x434c54, css: '#434c54' },
  { id: 'cream', name: 'Vintage Cream', hex: 0xe6dcc8, css: '#e6dcc8' },
];

export interface CarSpec {
  id: CarId;
  name: string;
  category: string;
  description: string;
  maxSpeed: number; // world units/sec (1/10 RC scale feels ~10x bigger!)
  accel: number;
  reverseSpeed: number;
  steerRate: number;
  grip: number;
  driftGrip: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  suspensionTravel: number;
  rideHeight: number;
  wheelRadius: number;
  wheelWidth: number;
  trackHalf: number; // half width between left/right wheels
  wheelbaseHalf: number; // half length between front/rear axles
  bodyBounceScale: number;
  motorBaseFreq: number;
  motorTopFreq: number;
  gearWhineRatio: number;
  stats: {
    speed: number; // 1..10
    grip: number;
    agility: number;
    suspension: number;
  };
}

export const CAR_SPECS: Record<CarId, CarSpec> = {
  crawler: {
    id: 'crawler',
    name: 'Ridgeback 4x4',
    category: '1/10 Trail Crawler',
    description: 'Hard-body off-roader with roll cage, roof rack, winch, snorkel & spare tyre.',
    maxSpeed: 10.6,
    accel: 14.5,
    reverseSpeed: 5.5,
    steerRate: 2.85,
    grip: 9.8,
    driftGrip: 4.5,
    suspensionStiffness: 52,
    suspensionDamping: 7.4,
    suspensionTravel: 0.24,
    rideHeight: 0.42,
    wheelRadius: 0.34,
    wheelWidth: 0.23,
    trackHalf: 0.56,
    wheelbaseHalf: 0.68,
    bodyBounceScale: 0.9,
    motorBaseFreq: 118,
    motorTopFreq: 420,
    gearWhineRatio: 2.85,
    stats: { speed: 5, grip: 10, agility: 6, suspension: 9 },
  },
  buggy: {
    id: 'buggy',
    name: 'Viper-E',
    category: 'Racing Buggy',
    description: 'Low open-frame racer with exposed shocks and wide rear wing. Built to slide.',
    maxSpeed: 16.4,
    accel: 22.0,
    reverseSpeed: 6.8,
    steerRate: 3.45,
    grip: 6.9,
    driftGrip: 2.2,
    suspensionStiffness: 78,
    suspensionDamping: 9.2,
    suspensionTravel: 0.16,
    rideHeight: 0.26,
    wheelRadius: 0.26,
    wheelWidth: 0.21,
    trackHalf: 0.58,
    wheelbaseHalf: 0.66,
    bodyBounceScale: 0.65,
    motorBaseFreq: 195,
    motorTopFreq: 780,
    gearWhineRatio: 3.4,
    stats: { speed: 10, grip: 6, agility: 10, suspension: 6 },
  },
  truggy: {
    id: 'truggy',
    name: 'Kestrel XT',
    category: 'Stadium Truggy',
    description: 'Wide stance, long suspension arms & big downforce wing for fast stability.',
    maxSpeed: 15.2,
    accel: 19.5,
    reverseSpeed: 6.5,
    steerRate: 3.1,
    grip: 8.4,
    driftGrip: 3.1,
    suspensionStiffness: 64,
    suspensionDamping: 8.4,
    suspensionTravel: 0.21,
    rideHeight: 0.34,
    wheelRadius: 0.32,
    wheelWidth: 0.27,
    trackHalf: 0.68,
    wheelbaseHalf: 0.72,
    bodyBounceScale: 0.78,
    motorBaseFreq: 155,
    motorTopFreq: 610,
    gearWhineRatio: 3.1,
    stats: { speed: 9, grip: 8, agility: 8, suspension: 8 },
  },
  monster: {
    id: 'monster',
    name: 'Thumper MT',
    category: 'Monster Truck',
    description: 'Oversized chevron tyres, tall coilover lift & wheelie bar. Loves bumps.',
    maxSpeed: 13.0,
    accel: 18.2,
    reverseSpeed: 6.0,
    steerRate: 2.75,
    grip: 7.6,
    driftGrip: 2.9,
    suspensionStiffness: 38,
    suspensionDamping: 5.5,
    suspensionTravel: 0.34,
    rideHeight: 0.56,
    wheelRadius: 0.44,
    wheelWidth: 0.36,
    trackHalf: 0.74,
    wheelbaseHalf: 0.66,
    bodyBounceScale: 1.25,
    motorBaseFreq: 98,
    motorTopFreq: 390,
    gearWhineRatio: 2.5,
    stats: { speed: 7, grip: 7, agility: 6, suspension: 10 },
  },
};

export const CAR_ORDER: CarId[] = ['crawler', 'buggy', 'truggy', 'monster'];

export const ALL_AREAS: AreaId[] = [
  'village',
  'market',
  'forest',
  'vineyard',
  'farmland',
  'lakeside',
];

export interface AreaDefinition {
  id: AreaId;
  name: string;
  subtitle: string;
  roadLabel: string;
  skyTint: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  dustColor: number;
  trackColor: number;
  looseSurface: boolean;
  gatewayKind: 'stoneArch' | 'tunnel' | 'coveredBridge' | 'farmGate';
}

export const AREA_DEFS: Record<AreaId, AreaDefinition> = {
  village: {
    id: 'village',
    name: 'European Village',
    subtitle: 'Cobblestone lanes · Stone cottages · Church tower',
    roadLabel: 'Cobblestone',
    skyTint: 0xbfd8f2,
    fogColor: 0xdce6eb,
    fogDensity: 0.0056,
    sunColor: 0xfff3dc,
    sunIntensity: 2.25,
    hemiSky: 0xbdd8f5,
    hemiGround: 0x6f7356,
    dustColor: 0xc2b7a0,
    trackColor: 0x6c6556,
    looseSurface: false,
    gatewayKind: 'stoneArch',
  },
  market: {
    id: 'market',
    name: 'Market Square',
    subtitle: 'Paving stones · Striped stalls · Fountain & cafés',
    roadLabel: 'Paving Stones',
    skyTint: 0xcbe0f4,
    fogColor: 0xe6e4dc,
    fogDensity: 0.0052,
    sunColor: 0xfff5e0,
    sunIntensity: 2.35,
    hemiSky: 0xc8dff5,
    hemiGround: 0x877b6a,
    dustColor: 0xd4c8b4,
    trackColor: 0x7c7468,
    looseSurface: false,
    gatewayKind: 'stoneArch',
  },
  forest: {
    id: 'forest',
    name: 'Deep Pine Forest',
    subtitle: 'Rooted dirt trail · Towering pines · Sunbeams & ferns',
    roadLabel: 'Dirt with Roots',
    skyTint: 0x8fb0a4,
    fogColor: 0x7f9a82,
    fogDensity: 0.0112,
    sunColor: 0xffe8ba,
    sunIntensity: 1.65,
    hemiSky: 0x84a88d,
    hemiGround: 0x3b2f21,
    dustColor: 0x6b5239,
    trackColor: 0x3a2a1d,
    looseSurface: true,
    gatewayKind: 'tunnel',
  },
  vineyard: {
    id: 'vineyard',
    name: 'Vineyard Hills',
    subtitle: 'Pale gravel climbs · Vine rows · Cypress avenues',
    roadLabel: 'Pale Gravel',
    skyTint: 0x9ec8ed,
    fogColor: 0xefe2c6,
    fogDensity: 0.0058,
    sunColor: 0xffe3a8,
    sunIntensity: 2.55,
    hemiSky: 0xd5e3f0,
    hemiGround: 0x826f48,
    dustColor: 0xe2d5b8,
    trackColor: 0x8d8064,
    looseSurface: true,
    gatewayKind: 'stoneArch',
  },
  farmland: {
    id: 'farmland',
    name: 'American Farmland',
    subtitle: 'Red-brown dirt · Red barns · Wheat & windmill',
    roadLabel: 'Red-Brown Dirt',
    skyTint: 0x95c6f0,
    fogColor: 0xe9dec2,
    fogDensity: 0.0046,
    sunColor: 0xffebbd,
    sunIntensity: 2.45,
    hemiSky: 0xc2def7,
    hemiGround: 0x7d5d38,
    dustColor: 0xb67a4e,
    trackColor: 0x5c3621,
    looseSurface: true,
    gatewayKind: 'farmGate',
  },
  lakeside: {
    id: 'lakeside',
    name: 'Lakeside',
    subtitle: 'Gravel & boardwalk · Open lake · Jetties & boats',
    roadLabel: 'Gravel & Boardwalk',
    skyTint: 0x8fc3ed,
    fogColor: 0xcce1ee,
    fogDensity: 0.0042,
    sunColor: 0xfff5e2,
    sunIntensity: 2.35,
    hemiSky: 0xaed2f2,
    hemiGround: 0x626c62,
    dustColor: 0xc7beab,
    trackColor: 0x6c655a,
    looseSurface: true,
    gatewayKind: 'coveredBridge',
  },
};

export const AREA_LENGTH_METERS: Record<AreaLengthPreset, number> = {
  short: 280,
  standard: 780,
  long: 1350,
};

export interface GameSettings {
  carId: CarId;
  paintId: string;
  quality: QualityPreset;
  autoResScale: boolean;
  cameraDistance: CameraDistancePreset;
  areaLength: AreaLengthPreset;
  motorVolume: number; // 0..1
  natureVolume: number; // 0..1
  muted: boolean;
}

export interface QualityConfig {
  chunkRadius: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  maxPixelRatio: number;
  grassDensity: number;
  flowerDensity: number;
  propDensity: number;
  fogScale: number;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  low: {
    chunkRadius: 2,
    shadowMapSize: 512,
    shadowsEnabled: false,
    maxPixelRatio: 1.0,
    grassDensity: 0.45,
    flowerDensity: 0.4,
    propDensity: 0.75,
    fogScale: 1.15,
  },
  medium: {
    chunkRadius: 3,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    maxPixelRatio: 1.5,
    grassDensity: 0.85,
    flowerDensity: 0.8,
    propDensity: 1.0,
    fogScale: 1.0,
  },
  high: {
    chunkRadius: 3,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    maxPixelRatio: 2.0,
    grassDensity: 1.35,
    flowerDensity: 1.25,
    propDensity: 1.25,
    fogScale: 0.88,
  },
};

export interface ColliderCircle {
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface WaterSource {
  x: number;
  z: number;
  radius: number;
  kind: 'fountain' | 'lake';
}

export interface HudSnapshot {
  started: boolean;
  paused: boolean;
  loadingProgress: number; // 0..1
  loadingLabel: string;
  area: AreaId;
  nextArea: AreaId;
  areaProgress: number; // 0..1 toward next gateway
  surface: string;
  speedKmh: number;
  muted: boolean;
  fadeAlpha: number;
  transitionBanner: { title: string; subtitle: string } | null;
}

export interface DebugStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  activeChunks: number;
  queuedChunks: number;
  resScale: number;
  pixelRatio: number;
  x: number;
  y: number;
  z: number;
  area: AreaId;
  nextArea: AreaId;
  surface: string;
  carId: CarId;
  distanceDriven: number;
  isSoftwareGl: boolean;
  hdriLoaded: boolean;
  modelsLoaded: number;
}

export const DEFAULT_SETTINGS: GameSettings = {
  carId: 'crawler',
  paintId: 'alpine',
  quality: 'medium',
  autoResScale: true,
  cameraDistance: 'close',
  areaLength: 'standard',
  motorVolume: 0.58,
  natureVolume: 0.72,
  muted: false,
};
