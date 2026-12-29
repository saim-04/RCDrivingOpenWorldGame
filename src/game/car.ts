import * as THREE from 'three';
import { clamp, lerp } from './noise';
import type { LoadedAssets } from './assets';
import type { InputState } from './input';
import {
  AREA_DEFS,
  CAR_SPECS,
  PAINT_COLORS,
  type AreaId,
  type CarId,
  type CarSpec,
  type ColliderCircle,
} from './types';
import type { WorldSystem, GroundSample } from './world';

interface CornerRig {
  side: -1 | 1; // -1 left, +1 right
  front: boolean;
  mountX: number;
  mountZ: number;
  pivot: THREE.Group; // moves up/down with suspension & steers if front
  spinner: THREE.Group; // spins around X axis
  arm: THREE.Mesh; // suspension A-arm connecting chassis to hub
  spring: THREE.Mesh; // coil spring scaling vertically with compression!
  shock: THREE.Mesh; // shock damper rod
  wheelY: number;
}

interface Particle {
  active: boolean;
  kind: 'dust' | 'stone';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
}

interface TrackMark {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  baseOpacity: number;
}

/** Builds a detailed multi-part beadlock RC wheel (deep tread lugs, alloy rim, 8 bolts, center hex nut) */
function createBeadlockWheel(
  radius: number,
  width: number,
  tireMat: THREE.Material,
  alloyMat: THREE.Material,
  boltMat: THREE.Material,
  accentMat: THREE.Material,
  register: (d: { dispose: () => void }) => void,
): THREE.Group {
  const g = new THREE.Group();

  // Tire carcass
  const carcassGeo = new THREE.CylinderGeometry(radius * 0.96, radius * 0.96, width, 20);
  carcassGeo.rotateZ(Math.PI * 0.5);
  const carcass = new THREE.Mesh(carcassGeo, tireMat);
  carcass.castShadow = true;
  carcass.receiveShadow = true;
  g.add(carcass);
  register(carcassGeo);

  // Sidewall bulges
  const wallGeo = new THREE.TorusGeometry(radius * 0.78, width * 0.24, 8, 20);
  wallGeo.rotateY(Math.PI * 0.5);
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(wallGeo, tireMat);
    w.position.x = s * (width * 0.28);
    g.add(w);
  }
  register(wallGeo);

  // Chunky knobby tread blocks around circumference
  const lugCount = radius > 0.38 ? 16 : 14;
  const lugGeo = new THREE.BoxGeometry(width * 0.42, radius * 0.14, radius * 0.22);
  register(lugGeo);
  for (let i = 0; i < lugCount; i++) {
    const a = (i / lugCount) * Math.PI * 2;
    const alt = i % 2 === 0 ? 1 : -1;
    const lug = new THREE.Mesh(lugGeo, tireMat);
    lug.position.set(
      alt * width * 0.24,
      Math.sin(a) * radius * 0.96,
      Math.cos(a) * radius * 0.96,
    );
    lug.rotation.x = -a;
    lug.rotation.y = alt * 0.26;
    g.add(lug);
  }

  // Deep alloy wheel rim & outer beadlock ring
  const rimGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width * 0.88, 14);
  rimGeo.rotateZ(Math.PI * 0.5);
  const rim = new THREE.Mesh(rimGeo, alloyMat);
  g.add(rim);
  register(rimGeo);

  const ringGeo = new THREE.TorusGeometry(radius * 0.54, radius * 0.065, 8, 16);
  ringGeo.rotateY(Math.PI * 0.5);
  const boltGeo = new THREE.CylinderGeometry(radius * 0.032, radius * 0.032, width * 0.08, 6);
  boltGeo.rotateZ(Math.PI * 0.5);
  register(ringGeo);
  register(boltGeo);

  for (const side of [-1, 1]) {
    const ring = new THREE.Mesh(ringGeo, accentMat);
    ring.position.x = side * (width * 0.46);
    g.add(ring);
    if (side === 1) {
      // Visible outer beadlock bolts
      for (let b = 0; b < 8; b++) {
        const ba = (b / 8) * Math.PI * 2;
        const bolt = new THREE.Mesh(boltGeo, boltMat);
        bolt.position.set(
          width * 0.49,
          Math.sin(ba) * radius * 0.54,
          Math.cos(ba) * radius * 0.54,
        );
        g.add(bolt);
      }
    }
  }

  // Wheel spokes (5-spoke alloy star)
  const spokeGeo = new THREE.BoxGeometry(width * 0.94, radius * 0.14, radius * 0.88);
  register(spokeGeo);
  for (let s = 0; s < 3; s++) {
    const sp = new THREE.Mesh(spokeGeo, alloyMat);
    sp.rotation.x = (s / 3) * Math.PI;
    g.add(sp);
  }

  // Center wheel lock nut
  const nutGeo = new THREE.CylinderGeometry(radius * 0.14, radius * 0.16, width * 0.98, 6);
  nutGeo.rotateZ(Math.PI * 0.5);
  const nut = new THREE.Mesh(nutGeo, accentMat);
  g.add(nut);
  register(nutGeo);

  return g;
}

/** Creates a complete detailed RC car model Group + animated wheel/suspension/antenna handles */
export function buildRcCarVisual(
  carId: CarId,
  paintHex: number,
): {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  corners: CornerRig[];
  antennaPivot: THREE.Group;
  paintMat: THREE.MeshPhysicalMaterial;
  dispose: () => void;
} {
  const spec = CAR_SPECS[carId];
  const disposables: Array<{ dispose: () => void }> = [];
  const reg = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = spec.rideHeight;
  root.add(bodyGroup);

  const paintMat = reg(
    new THREE.MeshPhysicalMaterial({
      color: paintHex,
      roughness: 0.2,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    }),
  );
  const chassisMat = reg(
    new THREE.MeshStandardMaterial({ color: 0x22262a, roughness: 0.55, metalness: 0.55 }),
  );
  const carbonMat = reg(
    new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.42, metalness: 0.35 }),
  );
  const tireMat = reg(
    new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.92, metalness: 0.04 }),
  );
  const alloyMat = reg(
    new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.22, metalness: 0.88 }),
  );
  const darkMetalMat = reg(
    new THREE.MeshStandardMaterial({ color: 0x4b525a, roughness: 0.4, metalness: 0.78 }),
  );
  const springMat = reg(
    new THREE.MeshStandardMaterial({
      color: carId === 'buggy' ? 0xf5b82e : carId === 'truggy' ? 0xdc3f35 : 0x2b8ae0,
      roughness: 0.28,
      metalness: 0.65,
    }),
  );
  const accentMat = reg(
    new THREE.MeshStandardMaterial({ color: 0xe6a82e, roughness: 0.3, metalness: 0.7 }),
  );
  const glassMat = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0x192530,
      roughness: 0.08,
      metalness: 0.25,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.78,
    }),
  );
  const ledMat = reg(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff1c4,
      emissiveIntensity: 1.6,
      roughness: 0.15,
    }),
  );
  const tailMat = reg(
    new THREE.MeshStandardMaterial({
      color: 0xd92626,
      emissive: 0xcc1818,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    }),
  );

  const add = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D,
    px: number,
    py: number,
    pz: number,
    cast = true,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.castShadow = cast;
    m.receiveShadow = true;
    parent.add(m);
    reg(geo);
    return m;
  };

  // Shared chassis tub & differential axles
  add(new THREE.BoxGeometry(0.58, 0.1, spec.wheelbaseHalf * 2.1), chassisMat, bodyGroup, 0, -0.02, 0);
  const frontAxle = add(new THREE.CylinderGeometry(0.045, 0.045, spec.trackHalf * 1.75, 8), darkMetalMat, root, 0, spec.wheelRadius, spec.wheelbaseHalf);
  frontAxle.rotation.z = Math.PI * 0.5;
  const rearAxle = add(new THREE.CylinderGeometry(0.045, 0.045, spec.trackHalf * 1.75, 8), darkMetalMat, root, 0, spec.wheelRadius, -spec.wheelbaseHalf);
  rearAxle.rotation.z = Math.PI * 0.5;

  // Front & rear shock towers (exposed mechanical RC detail!)
  for (const zSign of [-1, 1]) {
    add(
      new THREE.BoxGeometry(0.52, 0.28, 0.06),
      darkMetalMat,
      bodyGroup,
      0,
      0.14,
      zSign * (spec.wheelbaseHalf - 0.04),
    );
  }

  // Unique sculpted body shells for each RC car!
  if (carId === 'crawler') {
    // 1. Ridgeback 4x4 — 1/10 scale hard-body off-road jeep crawler
    add(new THREE.BoxGeometry(0.92, 0.28, 1.56), paintMat, bodyGroup, 0, 0.22, -0.02);
    // Tapered front hood & fender flares
    add(new THREE.BoxGeometry(0.84, 0.14, 0.62), paintMat, bodyGroup, 0, 0.36, 0.44);
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.16, 0.1, 0.48), carbonMat, bodyGroup, s * 0.48, 0.16, 0.6);
      add(new THREE.BoxGeometry(0.16, 0.1, 0.48), carbonMat, bodyGroup, s * 0.48, 0.16, -0.6);
    }
    // Cab greenhouse + dark tinted windows
    add(new THREE.BoxGeometry(0.84, 0.36, 0.96), paintMat, bodyGroup, 0, 0.52, -0.22);
    add(new THREE.BoxGeometry(0.76, 0.26, 0.04), glassMat, bodyGroup, 0, 0.52, 0.27);
    add(new THREE.BoxGeometry(0.86, 0.22, 0.72), glassMat, bodyGroup, 0, 0.53, -0.24);
    // Tubular exterior roll cage
    const cageGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.0, 6);
    reg(cageGeo);
    for (const s of [-1, 1]) {
      const rail = new THREE.Mesh(cageGeo, carbonMat);
      rail.position.set(s * 0.41, 0.72, -0.22);
      rail.rotation.x = Math.PI * 0.5;
      bodyGroup.add(rail);
    }
    // Roof rack + hard expedition gear case
    add(new THREE.BoxGeometry(0.72, 0.05, 0.74), darkMetalMat, bodyGroup, 0, 0.74, -0.24);
    add(new THREE.BoxGeometry(0.42, 0.12, 0.32), accentMat, bodyGroup, -0.1, 0.81, -0.22);
    // Roof LED light bar
    add(new THREE.BoxGeometry(0.68, 0.06, 0.06), carbonMat, bodyGroup, 0, 0.74, 0.22);
    add(new THREE.BoxGeometry(0.62, 0.036, 0.03), ledMat, bodyGroup, 0, 0.74, 0.25, false);
    // Side snorkel
    add(new THREE.CylinderGeometry(0.028, 0.032, 0.42, 6), carbonMat, bodyGroup, 0.46, 0.52, 0.28);
    add(new THREE.BoxGeometry(0.06, 0.06, 0.1), carbonMat, bodyGroup, 0.46, 0.73, 0.26);
    // Front steel bumper + electric winch + red tow hook
    add(new THREE.BoxGeometry(1.06, 0.12, 0.18), darkMetalMat, bodyGroup, 0, 0.12, 0.86);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.22, 10).rotateZ(Math.PI * 0.5), alloyMat, bodyGroup, 0, 0.2, 0.88);
    add(new THREE.BoxGeometry(0.08, 0.08, 0.06), springMat, bodyGroup, 0.26, 0.12, 0.96);
    // Front round headlights & rear tail lights
    for (const s of [-1, 1]) {
      const hl = add(new THREE.CylinderGeometry(0.075, 0.08, 0.05, 10), ledMat, bodyGroup, s * 0.3, 0.26, 0.78, false);
      hl.rotation.x = Math.PI * 0.5;
      add(new THREE.BoxGeometry(0.12, 0.09, 0.04), tailMat, bodyGroup, s * 0.36, 0.26, -0.82, false);
    }
    // Rear spare beadlock wheel!
    const spare = createBeadlockWheel(spec.wheelRadius * 0.84, spec.wheelWidth * 0.78, tireMat, alloyMat, accentMat, accentMat, reg);
    spare.position.set(0, 0.38, -0.92);
    spare.rotation.y = Math.PI * 0.5;
    bodyGroup.add(spare);
  } else if (carId === 'buggy') {
    // 2. Viper-E — Low open-frame racing buggy with big rear wing & exposed shocks
    add(new THREE.BoxGeometry(0.46, 0.14, 1.38), carbonMat, bodyGroup, 0, 0.04, -0.02);
    // Tapered nose cone & sculpted cab
    const nose = add(new THREE.BoxGeometry(0.42, 0.13, 0.65), paintMat, bodyGroup, 0, 0.14, 0.38);
    nose.rotation.x = 0.2;
    add(new THREE.BoxGeometry(0.52, 0.18, 0.66), paintMat, bodyGroup, 0, 0.22, -0.14);
    const canopy = add(new THREE.BoxGeometry(0.4, 0.18, 0.48), glassMat, bodyGroup, 0, 0.32, -0.06);
    canopy.rotation.x = 0.16;
    // Open side battery pods
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.16, 0.11, 0.76), paintMat, bodyGroup, s * 0.32, 0.09, -0.04);
      const roll = add(new THREE.CylinderGeometry(0.02, 0.02, 0.72, 6), alloyMat, bodyGroup, s * 0.18, 0.36, -0.22);
      roll.rotation.x = 1.25;
      add(new THREE.CylinderGeometry(0.032, 0.032, 0.04, 8).rotateX(Math.PI * 0.5), ledMat, bodyGroup, s * 0.12, 0.18, 0.7, false);
    }
    // Tall sculpted racing rear wing on dual carbon struts
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.03, 0.38, 0.12), carbonMat, bodyGroup, s * 0.18, 0.36, -0.68);
      add(new THREE.BoxGeometry(0.03, 0.24, 0.42), paintMat, bodyGroup, s * 0.44, 0.54, -0.76);
    }
    const wing = add(new THREE.BoxGeometry(0.92, 0.04, 0.34), carbonMat, bodyGroup, 0, 0.54, -0.76);
    wing.rotation.x = -0.24;
    add(new THREE.BoxGeometry(0.32, 0.04, 0.04), tailMat, bodyGroup, 0, 0.26, -0.7, false);
  } else if (carId === 'truggy') {
    // 3. Kestrel XT — Wide stadium truggy with cab-forward body & giant wing
    add(new THREE.BoxGeometry(0.68, 0.16, 1.56), paintMat, bodyGroup, 0, 0.14, 0.02);
    // Cab-forward sculpted hood + tinted windshield
    add(new THREE.BoxGeometry(0.64, 0.2, 0.76), paintMat, bodyGroup, 0, 0.28, 0.14);
    const wind = add(new THREE.BoxGeometry(0.58, 0.18, 0.04), glassMat, bodyGroup, 0, 0.3, 0.5);
    wind.rotation.x = -0.45;
    add(new THREE.BoxGeometry(0.62, 0.14, 0.54), glassMat, bodyGroup, 0, 0.3, 0.08);
    // Wide flared side guards
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.18, 0.09, 1.05), carbonMat, bodyGroup, s * 0.38, 0.06, -0.02);
      add(new THREE.BoxGeometry(0.14, 0.06, 0.05), ledMat, bodyGroup, s * 0.22, 0.18, 0.8, false);
      add(new THREE.BoxGeometry(0.03, 0.36, 0.14), carbonMat, bodyGroup, s * 0.22, 0.38, -0.72);
      add(new THREE.BoxGeometry(0.03, 0.26, 0.44), paintMat, bodyGroup, s * 0.5, 0.56, -0.8);
    }
    // Giant rear downforce wing
    const wing = add(new THREE.BoxGeometry(1.04, 0.045, 0.38), carbonMat, bodyGroup, 0, 0.56, -0.8);
    wing.rotation.x = -0.22;
    add(new THREE.BoxGeometry(0.46, 0.04, 0.04), tailMat, bodyGroup, 0, 0.2, -0.78, false);
  } else {
    // 4. Thumper MT — Lifted monster truck with huge tires, bullbar & wheelie bar!
    add(new THREE.BoxGeometry(0.9, 0.28, 1.52), paintMat, bodyGroup, 0, 0.26, 0.0);
    // Classic retro boxy pickup cab
    add(new THREE.BoxGeometry(0.86, 0.34, 0.72), paintMat, bodyGroup, 0, 0.54, 0.08);
    add(new THREE.BoxGeometry(0.8, 0.22, 0.04), glassMat, bodyGroup, 0, 0.56, 0.45);
    add(new THREE.BoxGeometry(0.88, 0.2, 0.48), glassMat, bodyGroup, 0, 0.56, 0.06);
    // Open bed roll bar + quad LED pods
    add(new THREE.CylinderGeometry(0.032, 0.032, 0.42, 6), alloyMat, bodyGroup, -0.32, 0.58, -0.4);
    add(new THREE.CylinderGeometry(0.032, 0.032, 0.42, 6), alloyMat, bodyGroup, 0.32, 0.58, -0.4);
    const bar = add(new THREE.CylinderGeometry(0.032, 0.032, 0.68, 6), alloyMat, bodyGroup, 0, 0.78, -0.4);
    bar.rotation.z = Math.PI * 0.5;
    for (let i = -1.5; i <= 1.5; i += 1) {
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 8).rotateX(Math.PI * 0.5), ledMat, bodyGroup, i * 0.16, 0.85, -0.37, false);
    }
    // Chunky chrome front basher bullbar
    add(new THREE.BoxGeometry(0.96, 0.12, 0.16), alloyMat, bodyGroup, 0, 0.12, 0.84);
    add(new THREE.BoxGeometry(0.56, 0.18, 0.06), alloyMat, bodyGroup, 0, 0.26, 0.9);
    // Rear wheelie bar with dual mini wheels
    add(new THREE.BoxGeometry(0.36, 0.05, 0.52), carbonMat, bodyGroup, 0, 0.02, -0.98).rotation.x = 0.22;
    const wbWheel = add(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10).rotateZ(Math.PI * 0.5), tireMat, bodyGroup, -0.15, -0.02, -1.24);
    wbWheel.castShadow = false;
    add(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10).rotateZ(Math.PI * 0.5), tireMat, bodyGroup, 0.15, -0.02, -1.24, false);
    // Headlights & tail lights
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.16, 0.09, 0.04), ledMat, bodyGroup, s * 0.3, 0.28, 0.77, false);
      add(new THREE.BoxGeometry(0.16, 0.09, 0.04), tailMat, bodyGroup, s * 0.32, 0.28, -0.77, false);
    }
  }

  // Flexible rear whip antenna that bends back with speed!
  const antennaPivot = new THREE.Group();
  antennaPivot.position.set(carId === 'buggy' ? -0.14 : -0.34, carId === 'crawler' ? 0.74 : 0.42, -0.58);
  bodyGroup.add(antennaPivot);
  const antPole = add(new THREE.CylinderGeometry(0.009, 0.014, 0.62, 6), carbonMat, antennaPivot, 0, 0.31, 0, false);
  antPole.castShadow = false;
  add(new THREE.SphereGeometry(0.026, 8, 8), springMat, antennaPivot, 0, 0.62, 0, false);

  // 4 corners with beadlock wheels + animated A-arms + animated coilover springs!
  const corners: CornerRig[] = [];
  const wheelCoords: Array<[side: -1 | 1, front: boolean]> = [
    [-1, true],
    [1, true],
    [-1, false],
    [1, false],
  ];

  const armGeo = reg(new THREE.BoxGeometry(spec.trackHalf * 0.78, 0.055, 0.14));
  const springGeo = reg(new THREE.CylinderGeometry(0.052, 0.052, 0.32, 8));
  const shockGeo = reg(new THREE.CylinderGeometry(0.026, 0.026, 0.38, 6));

  for (const [side, front] of wheelCoords) {
    const wx = side * spec.trackHalf;
    const wz = front ? spec.wheelbaseHalf : -spec.wheelbaseHalf;
    const radiusScale = carId === 'buggy' && front ? 0.88 : 1.0;
    const widthScale = carId === 'buggy' && front ? 0.76 : 1.0;

    const pivot = new THREE.Group();
    pivot.position.set(wx, spec.wheelRadius, wz);
    root.add(pivot);

    const spinner = createBeadlockWheel(
      spec.wheelRadius * radiusScale,
      spec.wheelWidth * widthScale,
      tireMat,
      alloyMat,
      darkMetalMat,
      carId === 'buggy' ? springMat : accentMat,
      reg,
    );
    pivot.add(spinner);

    // Lower suspension A-arm linking chassis edge to wheel hub
    const arm = new THREE.Mesh(armGeo, darkMetalMat);
    arm.position.set(side * spec.trackHalf * 0.52, spec.wheelRadius, wz);
    arm.castShadow = true;
    root.add(arm);

    // Exposed coilover spring + shock cylinder
    const shock = new THREE.Mesh(shockGeo, alloyMat);
    shock.position.set(side * spec.trackHalf * 0.58, spec.rideHeight + 0.02, wz);
    shock.rotation.z = side * 0.24;
    root.add(shock);

    const spring = new THREE.Mesh(springGeo, springMat);
    spring.position.set(side * spec.trackHalf * 0.58, spec.rideHeight + 0.02, wz);
    spring.rotation.z = side * 0.24;
    root.add(spring);

    corners.push({
      side,
      front,
      mountX: wx,
      mountZ: wz,
      pivot,
      spinner,
      arm,
      spring,
      shock,
      wheelY: spec.wheelRadius,
    });
  }

  return {
    root,
    bodyGroup,
    corners,
    antennaPivot,
    paintMat,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export class RcVehicle {
  public readonly group = new THREE.Group();
  private visual: ReturnType<typeof buildRcCarVisual>;
  public spec: CarSpec;
  public carId: CarId;
  public paintHex: number;
  private contactShadow: THREE.Mesh;

  // Physics state (fixed-timestep)
  public x = 0;
  public y = 0;
  public z = 0;
  public vx = 0;
  public vy = 0;
  public vz = 0;
  public heading = 0;
  public speed = 0;
  public forwardSpeed = 0;
  public steerAngle = 0;
  public wheelSpin = 0;
  public drifting = false;
  public airborne = false;
  public landingImpact = 0;
  public bumpImpulse = 0;
  public bodyRoll = 0;
  public bodyPitch = 0;
  public suspOffset = 0;
  public suspVel = 0;
  public pitchSlope = 0;
  public rollSlope = 0;
  public currentGround: GroundSample;
  public stuckTimer = 0;

  // Interpolation snapshots
  private prevX = 0;
  private prevY = 0;
  private prevZ = 0;
  private prevHeading = 0;
  private prevRoll = 0;
  private prevPitch = 0;
  private prevSusp = 0;

  // Dirt trail particles: soft dust plumes + flying small stones!
  private readonly maxParticles = 220;
  private particles: Particle[] = [];
  private dustPoints: THREE.Points;
  private dustPositions: Float32Array;
  private dustColors: Float32Array;
  private stonePoints: THREE.Points;
  private stonePositions: Float32Array;
  private stoneColors: Float32Array;
  private particleTimer = 0;

  // Fading dual tire tracks pool
  private readonly maxTracks = 150;
  private tracks: TrackMark[] = [];
  private trackGroup = new THREE.Group();
  private trackCursor = 0;
  private trackDistAccum = 0;
  private trackGeo: THREE.PlaneGeometry;

  private antennaBend = 0;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    world: WorldSystem,
    carId: CarId,
    paintId: string,
  ) {
    this.carId = carId;
    this.spec = CAR_SPECS[carId];
    this.paintHex = PAINT_COLORS.find((p) => p.id === paintId)?.hex ?? PAINT_COLORS[0].hex;
    this.visual = buildRcCarVisual(carId, this.paintHex);
    this.group.add(this.visual.root);

    this.currentGround = world.getGroundAt(0, 0);
    this.y = this.currentGround.height;
    this.prevY = this.y;

    // Grounding soft contact shadow directly under chassis
    const csGeo = new THREE.PlaneGeometry(this.spec.trackHalf * 2.9, this.spec.wheelbaseHalf * 3.4);
    csGeo.rotateX(-Math.PI * 0.5);
    const csMat = new THREE.MeshBasicMaterial({
      map: assets.sprites.contactShadow,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.contactShadow = new THREE.Mesh(csGeo, csMat);
    this.contactShadow.position.y = 0.03;
    this.group.add(this.contactShadow);
    this.disposables.push(csGeo, csMat);

    scene.add(this.group);

    // Initialize particle pool for dust clouds & flying stones
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        active: false,
        kind: 'dust',
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        r: 1,
        g: 1,
        b: 1,
      });
    }

    this.dustPositions = new Float32Array(this.maxParticles * 3);
    this.dustColors = new Float32Array(this.maxParticles * 3);
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(this.dustColors, 3));
    const dustMat = new THREE.PointsMaterial({
      map: assets.sprites.dust,
      vertexColors: true,
      size: 0.68,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);
    this.disposables.push(dustGeo, dustMat);

    this.stonePositions = new Float32Array(this.maxParticles * 3);
    this.stoneColors = new Float32Array(this.maxParticles * 3);
    const stoneGeo = new THREE.BufferGeometry();
    stoneGeo.setAttribute('position', new THREE.BufferAttribute(this.stonePositions, 3));
    stoneGeo.setAttribute('color', new THREE.BufferAttribute(this.stoneColors, 3));
    const stoneMat = new THREE.PointsMaterial({
      vertexColors: true,
      size: 0.14,
      transparent: false,
      sizeAttenuation: true,
    });
    this.stonePoints = new THREE.Points(stoneGeo, stoneMat);
    this.stonePoints.frustumCulled = false;
    scene.add(this.stonePoints);
    this.disposables.push(stoneGeo, stoneMat);

    // Initialize fading dual tire track pool
    this.trackGeo = new THREE.PlaneGeometry(0.32, 0.72);
    this.trackGeo.rotateX(-Math.PI * 0.5);
    scene.add(this.trackGroup);
    for (let i = 0; i < this.maxTracks; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: assets.sprites.tireTrack,
        color: 0x4b3b2c,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const mesh = new THREE.Mesh(this.trackGeo, mat);
      mesh.visible = false;
      this.trackGroup.add(mesh);
      this.tracks.push({ mesh, life: 0, maxLife: 9.0, baseOpacity: 0.5 });
      this.disposables.push(mat);
    }
    this.disposables.push(this.trackGeo);

    this.syncTransforms(1);
  }

  public setCarAndPaint(carId: CarId, paintId: string): void {
    const newHex = PAINT_COLORS.find((p) => p.id === paintId)?.hex ?? PAINT_COLORS[0].hex;
    if (carId === this.carId) {
      this.paintHex = newHex;
      this.visual.paintMat.color.setHex(newHex);
      return;
    }
    this.group.remove(this.visual.root);
    this.visual.dispose();
    this.carId = carId;
    this.spec = CAR_SPECS[carId];
    this.paintHex = newHex;
    this.visual = buildRcCarVisual(carId, newHex);
    this.group.add(this.visual.root);
    this.contactShadow.scale.set(this.spec.trackHalf / 0.56, 1, this.spec.wheelbaseHalf / 0.68);
    this.syncTransforms(1);
  }

  public setPosition(x: number, y: number, z: number, heading: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.heading = heading;
    this.prevX = x;
    this.prevY = y;
    this.prevZ = z;
    this.prevHeading = heading;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.speed = 0;
    this.forwardSpeed = 0;
    this.steerAngle = 0;
    this.airborne = false;
    this.stuckTimer = 0;
    this.syncTransforms(1);
  }

  private spawnParticle(
    kind: 'dust' | 'stone',
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    hex: number,
  ): void {
    const c = new THREE.Color(hex);
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.kind = kind;
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = vx;
        p.vy = vy;
        p.vz = vz;
        p.life = 0;
        p.maxLife = life;
        const jitter = 0.85 + Math.random() * 0.3;
        p.r = Math.min(1, c.r * jitter);
        p.g = Math.min(1, c.g * jitter);
        p.b = Math.min(1, c.b * jitter);
        return;
      }
    }
  }

  private placeTrack(x: number, y: number, z: number, heading: number, colorHex: number, opacity: number): void {
    const t = this.tracks[this.trackCursor];
    this.trackCursor = (this.trackCursor + 1) % this.maxTracks;
    t.mesh.position.set(x, y + 0.032, z);
    t.mesh.rotation.set(0, heading, 0);
    t.mesh.scale.set(this.spec.wheelWidth / 0.24, 1, 1);
    t.mesh.visible = true;
    t.life = 0;
    t.maxLife = 10.0;
    t.baseOpacity = opacity;
    const mat = t.mesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(colorHex);
    mat.opacity = opacity;
  }

  public fixedUpdate(
    dt: number,
    input: InputState,
    world: WorldSystem,
    colliders: ColliderCircle[],
    currentArea: AreaId,
  ): { movedDist: number; needsRescue: boolean } {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevHeading = this.heading;
    this.prevRoll = this.bodyRoll;
    this.prevPitch = this.bodyPitch;
    this.prevSusp = this.suspOffset;
    this.landingImpact = 0;
    this.bumpImpulse = 0;

    const spec = this.spec;
    const ground = world.getGroundAt(this.x, this.z);
    this.currentGround = ground;
    const areaDef = AREA_DEFS[currentArea];

    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    const rx = Math.cos(this.heading);
    const rz = -Math.sin(this.heading);

    let vFwd = this.vx * fx + this.vz * fz;
    let vLat = this.vx * rx + this.vz * rz;

    // Instant electric RC torque & nimble throttle response
    const accelInput = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
    const braking = input.backward && vFwd > 0.7;
    this.drifting = input.drift && Math.abs(vFwd) > 2.4 && !this.airborne;

    let surfaceGripScale = 1.0;
    let surfaceSpeedScale = 1.0;
    if (ground.surface === 'grass') {
      surfaceSpeedScale = 0.88;
      surfaceGripScale = 0.84;
    } else if (ground.surface === 'forestDirt' || ground.surface === 'farmDirt') {
      surfaceSpeedScale = 0.94;
      surfaceGripScale = 0.8;
    } else if (ground.surface === 'gravel') {
      surfaceSpeedScale = 0.96;
      surfaceGripScale = 0.76;
    } else if (ground.surface === 'boardwalk') {
      surfaceSpeedScale = 1.02;
      surfaceGripScale = 0.98;
    }

    let accel = 0;
    if (!this.airborne) {
      if (input.forward) {
        accel = vFwd < 0 ? spec.accel * 1.45 : spec.accel;
      } else if (braking) {
        accel = -spec.accel * 1.55;
      } else if (input.backward) {
        accel = -spec.accel * 0.65;
      }
      if (input.drift) {
        vFwd *= Math.exp(-1.55 * dt);
      }
      vFwd += accel * dt;
      vFwd *= Math.exp(-(accelInput === 0 ? 1.85 : 0.25) * dt);
    }
    vFwd = clamp(vFwd, -spec.reverseSpeed, spec.maxSpeed * surfaceSpeedScale);

    // Quick nimble RC steering
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const maxSteer = 0.62;
    this.steerAngle = lerp(this.steerAngle, steerInput * maxSteer, 1 - Math.exp(-14 * dt));
    const speedFactor = clamp(Math.abs(vFwd) / 1.6, 0, 1);
    if (speedFactor > 0.01 && !this.airborne) {
      const dirSign = vFwd >= -0.05 ? 1 : -1;
      const driftTurn = this.drifting ? 1.55 : 1.0;
      const highSoft = lerp(1.0, 0.76, clamp(Math.abs(vFwd) / spec.maxSpeed, 0, 1));
      this.heading += this.steerAngle * spec.steerRate * speedFactor * driftTurn * highSoft * dirSign * dt;
    }

    const latGrip = (this.drifting ? spec.driftGrip : spec.grip) * surfaceGripScale;
    vLat *= Math.exp(-latGrip * dt);

    const nfx = Math.sin(this.heading);
    const nfz = Math.cos(this.heading);
    const nrx = Math.cos(this.heading);
    const nrz = -Math.sin(this.heading);
    this.vx = nfx * vFwd + nrx * vLat;
    this.vz = nfz * vFwd + nrz * vLat;

    const oldX = this.x;
    const oldZ = this.z;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Soft sliding collision deflection (car never snags or gets stuck!)
    const rcRadius = spec.trackHalf + 0.14;
    let bumped = false;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = this.x - c.x;
      const dz = this.z - c.z;
      const minD = rcRadius + c.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minD * minD && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        this.x += nx * (minD - dist);
        this.z += nz * (minD - dist);
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          this.vx -= nx * vn * 1.18;
          this.vz -= nz * vn * 1.18;
          this.bumpImpulse = Math.min(1, -vn / 8);
          this.suspVel += Math.min(2.2, -vn * 0.25);
        }
        bumped = true;
      }
    }

    // Vertical gravity + small RC jumps over crests & bumps!
    const gNow = world.getGroundAt(this.x, this.z);
    this.currentGround = gNow;
    this.vy -= 18.5 * dt;
    this.y += this.vy * dt;

    if (this.y <= gNow.height) {
      if (this.airborne && this.vy < -2.4) {
        this.landingImpact = clamp(-this.vy / 8.5, 0.18, 1.0);
        this.suspVel -= this.landingImpact * 4.2;
      }
      this.y = gNow.height;
      // Launch gently off crests when moving fast over hilly terrain!
      const prevH = world.getGroundAt(oldX, oldZ).height;
      const slopeRise = (gNow.height - prevH) / Math.max(dt, 0.001);
      if (slopeRise > 2.2 && this.speed > 7.5 && Math.abs(this.vy) < 0.8) {
        this.vy = Math.min(4.8, slopeRise * 0.58);
        this.airborne = true;
      } else {
        this.vy = 0;
        this.airborne = false;
      }
    } else if (this.y - gNow.height > 0.18) {
      this.airborne = true;
    }

    // Terrain slopes
    const hF = world.getGroundAt(this.x + nfx * spec.wheelbaseHalf, this.z + nfz * spec.wheelbaseHalf).height;
    const hB = world.getGroundAt(this.x - nfx * spec.wheelbaseHalf, this.z - nfz * spec.wheelbaseHalf).height;
    const hL = world.getGroundAt(this.x - nrx * spec.trackHalf, this.z - nrz * spec.trackHalf).height;
    const hR = world.getGroundAt(this.x + nrx * spec.trackHalf, this.z + nrz * spec.trackHalf).height;
    this.pitchSlope = lerp(this.pitchSlope, clamp(Math.atan2(hB - hF, spec.wheelbaseHalf * 2), -0.42, 0.42), 1 - Math.exp(-12 * dt));
    this.rollSlope = lerp(this.rollSlope, clamp(Math.atan2(hR - hL, spec.trackHalf * 2), -0.34, 0.34), 1 - Math.exp(-12 * dt));

    this.forwardSpeed = this.vx * nfx + this.vz * nfz;
    this.speed = Math.hypot(this.vx, this.vz);
    this.wheelSpin += (this.forwardSpeed / spec.wheelRadius) * dt;

    // Suspension bounce spring-damper + crisp body lean & accel squat!
    const bumpAmp =
      ground.surface === 'cobble'
        ? 0.45
        : ground.surface === 'gravel' || ground.surface === 'forestDirt'
          ? 0.58
          : ground.surface === 'grass'
            ? 0.72
            : 0.18;
    if (!this.airborne && this.speed > 1.0) {
      this.suspVel +=
        Math.sin(this.wheelSpin * 1.15) * bumpAmp * spec.bodyBounceScale * Math.min(1, this.speed / 8) * dt * 16;
    }
    this.suspVel += (-this.suspOffset * spec.suspensionStiffness - this.suspVel * spec.suspensionDamping) * dt;
    this.suspOffset = clamp(this.suspOffset + this.suspVel * dt, -spec.suspensionTravel * 0.7, spec.suspensionTravel * 0.8);

    const targetRoll = clamp(this.steerAngle * this.forwardSpeed * 0.026 * spec.bodyBounceScale, -0.18, 0.18);
    const targetPitch = clamp(-accel * 0.0065 * spec.bodyBounceScale, -0.14, 0.14);
    this.bodyRoll = lerp(this.bodyRoll, targetRoll, 1 - Math.exp(-10 * dt));
    this.bodyPitch = lerp(this.bodyPitch, targetPitch, 1 - Math.exp(-9 * dt));

    // Dynamic whip antenna bends back with speed & accel!
    const targetBend = clamp(this.forwardSpeed * 0.036 + accel * 0.015, -0.22, 0.68);
    this.antennaBend = lerp(this.antennaBend, targetBend, 1 - Math.exp(-10 * dt));

    // DIRT TRAIL: continuous fading tire tracks on loose surfaces & grass!
    const leavesTrack =
      !this.airborne &&
      this.speed > 0.7 &&
      (ground.surface === 'farmDirt' ||
        ground.surface === 'forestDirt' ||
        ground.surface === 'gravel' ||
        ground.surface === 'grass' ||
        this.drifting);

    if (leavesTrack) {
      this.trackDistAccum += this.speed * dt;
      if (this.trackDistAccum >= 0.34) {
        this.trackDistAccum = 0;
        const tCol =
          ground.surface === 'grass'
            ? 0x3b4e24
            : ground.surface === 'forestDirt'
              ? 0x38281b
              : ground.surface === 'gravel'
                ? 0x80755c
                : areaDef.trackColor;
        const opacity = this.drifting ? 0.68 : ground.surface === 'grass' ? 0.38 : 0.56;
        this.placeTrack(this.x - nrx * spec.trackHalf, gNow.height, this.z - nrz * spec.trackHalf, this.heading, tCol, opacity);
        this.placeTrack(this.x + nrx * spec.trackHalf, gNow.height, this.z + nrz * spec.trackHalf, this.heading, tCol, opacity);
      }
    }

    // DUST PLUMES & SMALL FLYING STONES behind spinning rear wheels!
    this.particleTimer += dt;
    const isLoose =
      ground.surface === 'farmDirt' ||
      ground.surface === 'forestDirt' ||
      ground.surface === 'gravel' ||
      ground.surface === 'grass' ||
      areaDef.looseSurface;

    const slipBoost = this.drifting ? 2.4 : input.forward && this.speed < spec.maxSpeed * 0.75 ? 1.55 : 1.0;
    if (!this.airborne && isLoose && this.speed > 1.4 && this.particleTimer > 0.032 / slipBoost) {
      this.particleTimer = 0;
      const dustHex = ground.surface === 'grass' ? 0x889958 : areaDef.dustColor;
      const stoneHex = ground.surface === 'gravel' ? 0xc2b69c : 0x5c4632;

      for (const side of [-1, 1]) {
        const wx = this.x + nrx * side * spec.trackHalf - nfx * spec.wheelbaseHalf;
        const wz = this.z + nrz * side * spec.trackHalf - nfz * spec.wheelbaseHalf;
        // Billowing dust puff
        this.spawnParticle(
          'dust',
          wx + (Math.random() - 0.5) * 0.16,
          this.y + 0.14,
          wz + (Math.random() - 0.5) * 0.16,
          (Math.random() - 0.5) * 0.9 - nfx * 0.8,
          0.55 + Math.random() * 0.65 * slipBoost,
          (Math.random() - 0.5) * 0.9 - nfz * 0.8,
          0.75 + Math.random() * 0.38,
          dustHex,
        );
        // Small gravel/dirt stones kicked up when accelerating or drifting!
        if (Math.random() < (this.drifting ? 0.82 : 0.42) && ground.surface !== 'grass') {
          this.spawnParticle(
            'stone',
            wx,
            this.y + 0.12,
            wz,
            nrx * side * (Math.random() - 0.3) * 1.6 - nfx * (2.2 + Math.random() * 2.5),
            1.8 + Math.random() * 2.4 * slipBoost,
            nrz * side * (Math.random() - 0.3) * 1.6 - nfz * (2.2 + Math.random() * 2.5),
            0.48 + Math.random() * 0.25,
            stoneHex,
          );
        }
      }
    }

    // Stuck safety rescue (never gets stuck!)
    if (input.forward && this.speed < 0.25 && bumped) {
      this.stuckTimer += dt;
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    }
    const needsRescue = this.stuckTimer >= 2.6 || gNow.waterDepth > 0.55;
    if (needsRescue) this.stuckTimer = 0;

    return {
      movedDist: Math.hypot(this.x - oldX, this.z - oldZ),
      needsRescue,
    };
  }

  public renderUpdate(alpha: number, dt: number): void {
    this.syncTransforms(alpha);

    const spec = this.spec;
    const susp = lerp(this.prevSusp, this.suspOffset, alpha);

    // Animate spinning beadlock wheels, steering knuckles, moving A-arms, & compressing coil springs!
    for (let i = 0; i < this.visual.corners.length; i++) {
      const c = this.visual.corners[i];
      c.spinner.rotation.x = this.wheelSpin;
      if (c.front) c.pivot.rotation.y = this.steerAngle;

      // Subtle per-corner bounce so independent suspension looks genuinely alive!
      const cornerBump = Math.sin(this.wheelSpin * 1.4 + i * 1.7) * (this.speed > 0.8 ? 0.03 : 0);
      const wheelLocalY = spec.wheelRadius + clamp(cornerBump - susp * 0.65, -spec.suspensionTravel * 0.5, spec.suspensionTravel * 0.6);
      c.pivot.position.y = wheelLocalY;

      // Tilt lower A-arm cleanly between chassis & wheel hub
      const chassisY = spec.rideHeight + susp;
      const dy = wheelLocalY - chassisY;
      c.arm.position.y = (wheelLocalY + chassisY) * 0.5;
      c.arm.rotation.z = c.side * Math.atan2(dy, spec.trackHalf * 0.72);

      // Compress coilover spring physically as body drops closer to hub!
      const springLen = clamp(0.85 + (chassisY - wheelLocalY) * 2.2, 0.48, 1.35);
      c.spring.position.y = (wheelLocalY + chassisY) * 0.5 + 0.14;
      c.spring.scale.y = springLen;
      c.shock.position.y = c.spring.position.y;
    }

    // Antenna flex
    this.visual.antennaPivot.rotation.x = -this.antennaBend;
    this.visual.antennaPivot.rotation.z = -this.bodyRoll * 1.6;

    // Update dust & stone particles
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        this.dustPositions[i * 3 + 1] = -999;
        this.stonePositions[i * 3 + 1] = -999;
        continue;
      }
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.dustPositions[i * 3 + 1] = -999;
        this.stonePositions[i * 3 + 1] = -999;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'dust') {
        p.vx *= Math.exp(-2.1 * dt);
        p.vz *= Math.exp(-2.1 * dt);
        p.vy += 0.32 * dt;
        this.dustPositions[i * 3] = p.x;
        this.dustPositions[i * 3 + 1] = p.y;
        this.dustPositions[i * 3 + 2] = p.z;
        this.dustColors[i * 3] = p.r;
        this.dustColors[i * 3 + 1] = p.g;
        this.dustColors[i * 3 + 2] = p.b;
        this.stonePositions[i * 3 + 1] = -999;
      } else {
        p.vy -= 12.5 * dt;
        this.stonePositions[i * 3] = p.x;
        this.stonePositions[i * 3 + 1] = p.y;
        this.stonePositions[i * 3 + 2] = p.z;
        this.stoneColors[i * 3] = p.r;
        this.stoneColors[i * 3 + 1] = p.g;
        this.stoneColors[i * 3 + 2] = p.b;
        this.dustPositions[i * 3 + 1] = -999;
      }
    }
    this.dustPoints.geometry.attributes.position.needsUpdate = true;
    this.dustPoints.geometry.attributes.color.needsUpdate = true;
    this.stonePoints.geometry.attributes.position.needsUpdate = true;
    this.stonePoints.geometry.attributes.color.needsUpdate = true;

    // Fade out tire tracks smoothly
    for (let i = 0; i < this.maxTracks; i++) {
      const t = this.tracks[i];
      if (!t.mesh.visible) continue;
      t.life += dt;
      if (t.life >= t.maxLife) {
        t.mesh.visible = false;
      } else {
        const mat = t.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = t.baseOpacity * (1 - t.life / t.maxLife);
      }
    }
  }

  private syncTransforms(alpha: number): void {
    const ix = lerp(this.prevX, this.x, alpha);
    const iy = lerp(this.prevY, this.y, alpha);
    const iz = lerp(this.prevZ, this.z, alpha);
    let dH = (this.heading - this.prevHeading) % (Math.PI * 2);
    if (dH > Math.PI) dH -= Math.PI * 2;
    if (dH < -Math.PI) dH += Math.PI * 2;
    const ih = this.prevHeading + dH * alpha;

    this.group.position.set(ix, iy, iz);
    this.group.rotation.order = 'YXZ';
    this.group.rotation.set(this.pitchSlope, ih, this.rollSlope);

    this.visual.bodyGroup.position.y = this.spec.rideHeight + lerp(this.prevSusp, this.suspOffset, alpha);
    this.visual.bodyGroup.rotation.x = lerp(this.prevPitch, this.bodyPitch, alpha);
    this.visual.bodyGroup.rotation.z = lerp(this.prevRoll, this.bodyRoll, alpha);
  }

  public dispose(): void {
    this.visual.dispose();
    this.group.parent?.remove(this.group);
    this.dustPoints.parent?.remove(this.dustPoints);
    this.stonePoints.parent?.remove(this.stonePoints);
    this.trackGroup.parent?.remove(this.trackGroup);
    for (const d of this.disposables) d.dispose();
  }
}
