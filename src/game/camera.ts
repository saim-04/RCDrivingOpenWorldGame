import * as THREE from 'three';
import { clamp, lerp } from './noise';
import type { CameraDistancePreset, ColliderCircle } from './types';
import type { RcVehicle } from './car';
import type { InputState } from './input';
import type { WorldSystem } from './world';

const PRESETS: Record<
  CameraDistancePreset,
  { dist: number; height: number; lookAhead: number; fov: number }
> = {
  close: { dist: 3.9, height: 1.55, lookAhead: 3.0, fov: 58 },
  medium: { dist: 5.5, height: 2.35, lookAhead: 3.8, fov: 56 },
  far: { dist: 8.2, height: 3.85, lookAhead: 4.5, fov: 54 },
  scenic: { dist: 12.2, height: 5.8, lookAhead: 5.4, fov: 52 },
};

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

export class ChaseCamera {
  public readonly camera: THREE.PerspectiveCamera;
  public preset: CameraDistancePreset = 'close';
  private curPos = new THREE.Vector3(32, 2.2, 2.0);
  private curLook = new THREE.Vector3(32, 0.8, 8.0);
  private heading = 0;
  private garageAngle = 0.55;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.12, 420);
  }

  public setPreset(preset: CameraDistancePreset): void {
    this.preset = preset;
  }

  public cyclePreset(): CameraDistancePreset {
    const order: CameraDistancePreset[] = ['close', 'medium', 'far', 'scenic'];
    this.preset = order[(order.indexOf(this.preset) + 1) % order.length];
    return this.preset;
  }

  public snapToCar(car: RcVehicle): void {
    const p = PRESETS[this.preset];
    this.heading = car.heading;
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.curPos.set(car.x - fx * p.dist, car.y + p.height, car.z - fz * p.dist);
    this.curLook.set(car.x + fx * p.lookAhead, car.y + 0.55, car.z + fz * p.lookAhead);
    this.camera.position.copy(this.curPos);
    this.camera.lookAt(this.curLook);
  }

  /** Smooth large rotating 3D showroom preview for the RC car selection menu */
  public updateGarageShowcase(dt: number, car: RcVehicle): void {
    this.garageAngle += dt * 0.48;
    const dist = car.carId === 'monster' ? 3.55 : 3.15;
    const yOff = car.carId === 'monster' ? 1.45 : 1.18;
    _targetPos.set(
      car.x + Math.sin(this.garageAngle) * dist,
      car.y + yOff,
      car.z + Math.cos(this.garageAngle) * dist,
    );
    _targetLook.set(car.x, car.y + (car.carId === 'monster' ? 0.62 : 0.44), car.z);
    const k = 1 - Math.exp(-5.0 * dt);
    this.curPos.lerp(_targetPos, k);
    this.curLook.lerp(_targetLook, k);
    this.camera.position.copy(this.curPos);
    this.camera.lookAt(this.curLook);
  }

  /** Low, responsive close RC chase camera that avoids terrain and solid obstacles */
  public update(
    dt: number,
    car: RcVehicle,
    input: InputState,
    world: WorldSystem,
    colliders: ColliderCircle[],
  ): void {
    const p = PRESETS[this.preset];

    let dA = (car.heading - this.heading) % (Math.PI * 2);
    if (dA > Math.PI) dA -= Math.PI * 2;
    if (dA < -Math.PI) dA += Math.PI * 2;
    this.heading += dA * (1 - Math.exp(-(car.forwardSpeed < -0.4 ? 2.0 : 5.2) * dt));

    const yaw = this.heading + input.lookYaw;
    const cosP = Math.cos(input.lookPitch);
    const bx = Math.sin(yaw);
    const bz = Math.cos(yaw);

    let cx = car.x - bx * p.dist * cosP;
    let cz = car.z - bz * p.dist * cosP;
    let cy = car.y + Math.max(0.85, p.height + Math.sin(input.lookPitch) * p.dist * 0.68);

    // Push camera forward smoothly if obstructed by trees/buildings
    const px = car.x;
    const py = car.y + 0.72;
    const pz = car.z;
    const rx = cx - px;
    const rz = cz - pz;
    const rayLen = Math.hypot(rx, rz) || 1;
    const dx = rx / rayLen;
    const dz = rz / rayLen;
    let safe = rayLen;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.height < 1.6) continue;
      const vx = c.x - px;
      const vz = c.z - pz;
      const proj = vx * dx + vz * dz;
      if (proj <= 0.4 || proj >= safe) continue;
      const perpSq = vx * vx + vz * vz - proj * proj;
      const rPad = c.radius + 0.55;
      if (perpSq < rPad * rPad) {
        const hit = Math.max(1.9, proj - Math.sqrt(rPad * rPad - perpSq) * 0.7);
        if (hit < safe) safe = hit;
      }
    }
    if (safe < rayLen) {
      cx = px + dx * safe;
      cz = pz + dz * safe;
      cy += (rayLen - safe) * 0.25;
    }

    cy = Math.max(cy, world.getGroundAt(cx, cz).height + 0.75);
    _targetPos.set(cx, cy, cz);
    _targetLook.set(
      car.x + Math.sin(this.heading) * p.lookAhead,
      py + 0.08,
      car.z + Math.cos(this.heading) * p.lookAhead,
    );

    this.curPos.lerp(_targetPos, 1 - Math.exp(-8.5 * dt));
    this.curLook.lerp(_targetLook, 1 - Math.exp(-12.0 * dt));
    this.camera.position.copy(this.curPos);
    this.camera.lookAt(this.curLook);

    const targetFov = p.fov + clamp(car.speed / 16, 0, 1) * 7.5;
    if (Math.abs(this.camera.fov - targetFov) > 0.06) {
      this.camera.fov = lerp(this.camera.fov, targetFov, 1 - Math.exp(-5.0 * dt));
      this.camera.updateProjectionMatrix();
    }
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
