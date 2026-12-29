import * as THREE from 'three';
import { AREA_DEFS, type AreaId, type QualityConfig } from './types';
import type { LoadedAssets } from './assets';
import { lerp } from './noise';

export class WeatherSystem {
  private readonly scene: THREE.Scene;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fog: THREE.FogExp2;
  private readonly cloudGroup = new THREE.Group();
  private readonly clouds: Array<{ mesh: THREE.Mesh; speed: number; offset: number }> = [];
  private readonly skyTintColor = new THREE.Color();
  private readonly targetSkyTint = new THREE.Color();
  private readonly fogColor = new THREE.Color();
  private readonly targetFogColor = new THREE.Color();
  private readonly sunColor = new THREE.Color();
  private readonly targetSunColor = new THREE.Color();
  private readonly hemiSky = new THREE.Color();
  private readonly targetHemiSky = new THREE.Color();
  private readonly hemiGround = new THREE.Color();
  private readonly targetHemiGround = new THREE.Color();
  private readonly skyDome: THREE.Mesh | null = null;
  private readonly skyDomeMat: THREE.MeshBasicMaterial | null = null;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private currentSunIntensity = 2.25;
  private targetSunIntensity = 2.25;
  private currentFogDensity = 0.0056;
  private targetFogDensity = 0.0056;
  private fogScale = 1.0;
  private shadowsEnabled = true;
  private readonly isSoftwareGl: boolean;
  private sunDir = new THREE.Vector3(0.55, 0.72, 0.42).normalize();
  private elapsed = 0;

  constructor(scene: THREE.Scene, assets: LoadedAssets, initialArea: AreaId, isSoftwareGl: boolean) {
    this.scene = scene;
    this.isSoftwareGl = isSoftwareGl;
    const def = AREA_DEFS[initialArea];

    // Real Poly Haven summer HDRI lighting reflection map
    this.scene.environment = assets.envMap;
    this.scene.environmentIntensity = 0.85;

    // Tinted sky dome wrapping the HDRI background (allows smooth area sky tint crossfades!)
    const domeGeo = new THREE.SphereGeometry(280, 28, 16);
    if (assets.skyTexture) {
      this.skyDomeMat = new THREE.MeshBasicMaterial({
        map: assets.skyTexture,
        color: new THREE.Color(def.skyTint),
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
    } else {
      this.skyDomeMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(def.skyTint),
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
    }
    this.skyDome = new THREE.Mesh(domeGeo, this.skyDomeMat);
    this.scene.add(this.skyDome);
    this.disposables.push(domeGeo, this.skyDomeMat);

    // Warm horizon atmospheric haze
    this.skyTintColor.setHex(def.skyTint);
    this.targetSkyTint.setHex(def.skyTint);
    this.fogColor.setHex(def.fogColor);
    this.targetFogColor.setHex(def.fogColor);
    this.sunColor.setHex(def.sunColor);
    this.targetSunColor.setHex(def.sunColor);
    this.hemiSky.setHex(def.hemiSky);
    this.targetHemiSky.setHex(def.hemiSky);
    this.hemiGround.setHex(def.hemiGround);
    this.targetHemiGround.setHex(def.hemiGround);

    this.currentSunIntensity = def.sunIntensity;
    this.targetSunIntensity = def.sunIntensity;
    this.currentFogDensity = def.fogDensity;
    this.targetFogDensity = def.fogDensity;

    this.fog = new THREE.FogExp2(def.fogColor, def.fogDensity);
    this.scene.fog = this.fog;
    this.scene.background = this.fogColor.clone();

    // Hemisphere ambient fill
    this.hemiLight = new THREE.HemisphereLight(def.hemiSky, def.hemiGround, 0.92);
    this.scene.add(this.hemiLight);

    // Warm summer sun directional light with soft tight shadow frustum following RC car
    this.sunLight = new THREE.DirectionalLight(def.sunColor, def.sunIntensity);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(60);
    this.sunLight.castShadow = !isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 8;
    this.sunLight.shadow.camera.far = 140;
    const d = 26;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Soft summer drifting clouds high above the countryside
    const cloudGeo = new THREE.PlaneGeometry(46, 24);
    cloudGeo.rotateX(Math.PI * 0.5);
    const cloudMat = new THREE.MeshBasicMaterial({
      map: assets.sprites.dust,
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      fog: true,
      side: THREE.DoubleSide,
    });
    this.disposables.push(cloudGeo, cloudMat);

    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(cloudGeo, cloudMat);
      const scale = 1.0 + (i % 4) * 0.55;
      m.scale.set(scale * 1.4, 1, scale);
      const angle = (i / 16) * Math.PI * 2;
      const dist = 55 + (i % 3) * 48;
      m.position.set(Math.cos(angle) * dist, 72 + (i % 4) * 7, Math.sin(angle) * dist);
      this.cloudGroup.add(m);
      this.clouds.push({
        mesh: m,
        speed: 0.9 + (i % 5) * 0.35,
        offset: m.position.x,
      });
    }
    this.scene.add(this.cloudGroup);
  }

  public setTargetArea(area: AreaId): void {
    const def = AREA_DEFS[area];
    this.targetSkyTint.setHex(def.skyTint);
    this.targetFogColor.setHex(def.fogColor);
    this.targetSunColor.setHex(def.sunColor);
    this.targetHemiSky.setHex(def.hemiSky);
    this.targetHemiGround.setHex(def.hemiGround);
    this.targetSunIntensity = def.sunIntensity;
    this.targetFogDensity = def.fogDensity;
  }

  public snapToArea(area: AreaId): void {
    this.setTargetArea(area);
    this.skyTintColor.copy(this.targetSkyTint);
    this.fogColor.copy(this.targetFogColor);
    this.sunColor.copy(this.targetSunColor);
    this.hemiSky.copy(this.targetHemiSky);
    this.hemiGround.copy(this.targetHemiGround);
    this.currentSunIntensity = this.targetSunIntensity;
    this.currentFogDensity = this.targetFogDensity;
    this.applyLighting();
  }

  public applyQuality(q: QualityConfig): void {
    this.fogScale = q.fogScale;
    this.shadowsEnabled = q.shadowsEnabled && !this.isSoftwareGl;
    this.sunLight.castShadow = this.shadowsEnabled;
    if (this.shadowsEnabled) {
      this.sunLight.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  private applyLighting(): void {
    if (this.skyDomeMat) {
      // Blend toward bright white so the real HDRI clouds stay crisp while picking up area tint
      this.skyDomeMat.color.setRGB(
        lerp(1.0, this.skyTintColor.r, 0.42),
        lerp(1.0, this.skyTintColor.g, 0.42),
        lerp(1.0, this.skyTintColor.b, 0.42),
      );
    }
    this.fog.color.copy(this.fogColor);
    this.fog.density = this.currentFogDensity * this.fogScale;
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.fogColor);
    }
    this.sunLight.color.copy(this.sunColor);
    this.sunLight.intensity = this.currentSunIntensity;
    this.hemiLight.color.copy(this.hemiSky);
    this.hemiLight.groundColor.copy(this.hemiGround);
  }

  public update(dt: number, focusX: number, focusY: number, focusZ: number): void {
    this.elapsed += dt;
    const k = 1 - Math.exp(-0.85 * dt);

    // Smooth atmospheric crossfade between areas as the player passes through a gateway
    this.skyTintColor.lerp(this.targetSkyTint, k);
    this.fogColor.lerp(this.targetFogColor, k);
    this.sunColor.lerp(this.targetSunColor, k);
    this.hemiSky.lerp(this.targetHemiSky, k);
    this.hemiGround.lerp(this.targetHemiGround, k);
    this.currentSunIntensity = lerp(this.currentSunIntensity, this.targetSunIntensity, k);
    this.currentFogDensity = lerp(this.currentFogDensity, this.targetFogDensity, k);
    this.applyLighting();

    // Keep sky dome, drifting clouds, and tight shadow camera centered on the RC car
    if (this.skyDome) {
      this.skyDome.position.set(focusX, focusY * 0.4, focusZ);
    }
    this.cloudGroup.position.set(focusX, 0, focusZ);
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      let x = c.offset + this.elapsed * c.speed;
      x = (((x + 180) % 360) + 360) % 360 - 180;
      c.mesh.position.x = x;
    }

    this.sunLight.target.position.set(focusX, focusY, focusZ);
    this.sunLight.position.set(
      focusX + this.sunDir.x * 58,
      focusY + this.sunDir.y * 58,
      focusZ + this.sunDir.z * 58,
    );
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
