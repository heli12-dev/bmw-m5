import * as THREE from 'three';
import { ImpactEvent } from './m5CollisionPhysics';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  age: number;
  life: number;
  baseScale: number;
  colorHex: number;
}

const SPARK_COUNT = 96;
const DUST_COUNT = 36;
const DEBRIS_COUNT = 54;
const GLASS_COUNT = 96;
const SMOKE_COUNT = 32;

const _dummy = new THREE.Object3D();
const _sparkDir = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _color = new THREE.Color();

/**
 * Pooled GPU crash visual effects (sparks, low-profile dust, debris chips) & brief damped camera shake.
 * Packs active instances into `mesh.count = activeCount` with strictly positive scale (>= 0.015) so
 * Three.js `USE_INSTANCING` normal math can NEVER divide by zero or emit NaN into post-processing.
 */
export class M5CrashEffects {
  public readonly root: THREE.Group;

  private sparkGeo: THREE.BufferGeometry;
  private sparkMat: THREE.MeshBasicMaterial;
  private sparkMesh: THREE.InstancedMesh;
  private sparks: ParticleSlot[] = [];
  private sparkCursor = 0;

  private dustGeo: THREE.BufferGeometry;
  private dustMat: THREE.MeshStandardMaterial;
  private dustMesh: THREE.InstancedMesh;
  private dusts: ParticleSlot[] = [];
  private dustCursor = 0;

  private debrisGeo: THREE.BufferGeometry;
  private debrisMat: THREE.MeshStandardMaterial;
  private debrisMesh: THREE.InstancedMesh;
  private debris: ParticleSlot[] = [];
  private debrisCursor = 0;

  private glassGeo: THREE.BufferGeometry;
  private glassMat: THREE.MeshPhysicalMaterial;
  private glassMesh: THREE.InstancedMesh;
  private glassShards: ParticleSlot[] = [];
  private glassCursor = 0;

  private smokeGeo: THREE.BufferGeometry;
  private smokeMat: THREE.MeshStandardMaterial;
  private smokeMesh: THREE.InstancedMesh;
  private smokes: ParticleSlot[] = [];
  private smokeCursor = 0;

  // Brief, subtle impact camera shake (trauma-squared damping)
  private trauma = 0;
  private shakePhase = 0;
  private lastShakeX = 0;
  private lastShakeY = 0;
  private lastShakeZ = 0;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'M5_CrashEffects';

    // 1. Metallic sparks (elongated glowing amber-white streaks)
    this.sparkGeo = new THREE.BoxGeometry(0.014, 0.14, 0.014);
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, this.sparkMat, SPARK_COUNT);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;

    // 2. Low-profile natural dust puffs (never opaque or large enough to block the camera)
    this.dustGeo = new THREE.DodecahedronGeometry(0.15, 1);
    this.dustMat = new THREE.MeshStandardMaterial({
      color: 0xa69f95,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.dustMesh = new THREE.InstancedMesh(this.dustGeo, this.dustMat, DUST_COUNT);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.count = 0;

    // 3. Small solid impact debris fragments (paint/bark/stone chips)
    this.debrisGeo = new THREE.DodecahedronGeometry(0.032, 0);
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f46,
      roughness: 0.72,
      metalness: 0.25,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, DEBRIS_COUNT);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.count = 0;

    // 4. Sparkling faceted automotive glass shards (clear/tinted windows, crystal headlights, ruby taillights)
    this.glassGeo = new THREE.OctahedronGeometry(0.024, 0);
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.08,
      metalness: 0.14,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.glassMesh = new THREE.InstancedMesh(this.glassGeo, this.glassMat, GLASS_COUNT);
    this.glassMesh.frustumCulled = false;
    this.glassMesh.count = 0;

    // 5. Rising engine bay radiator steam & breakdown smoke (soft, translucent, never blocks viewport)
    this.smokeGeo = new THREE.DodecahedronGeometry(0.11, 1);
    this.smokeMat = new THREE.MeshStandardMaterial({
      color: 0xd8dfe6,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(this.smokeGeo, this.smokeMat, SMOKE_COUNT);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.count = 0;

    // Initialize every slot with valid non-zero identity matrix and color buffer
    _dummy.position.set(0, -100, 0);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    for (let i = 0; i < SPARK_COUNT; i++) {
      this.sparks.push(this.makeEmptySlot(0xffc966));
      this.sparkMesh.setMatrixAt(i, _dummy.matrix);
      this.sparkMesh.setColorAt(i, _color.setHex(0xffc966));
    }
    for (let i = 0; i < DUST_COUNT; i++) {
      this.dusts.push(this.makeEmptySlot(0xb5afa6));
      this.dustMesh.setMatrixAt(i, _dummy.matrix);
      this.dustMesh.setColorAt(i, _color.setHex(0xb5afa6));
    }
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      this.debris.push(this.makeEmptySlot(0x464b54));
      this.debrisMesh.setMatrixAt(i, _dummy.matrix);
      this.debrisMesh.setColorAt(i, _color.setHex(0x464b54));
    }
    for (let i = 0; i < GLASS_COUNT; i++) {
      this.glassShards.push(this.makeEmptySlot(0xd8ecff));
      this.glassMesh.setMatrixAt(i, _dummy.matrix);
      this.glassMesh.setColorAt(i, _color.setHex(0xd8ecff));
    }
    for (let i = 0; i < SMOKE_COUNT; i++) {
      this.smokes.push(this.makeEmptySlot(0xc8d0d8));
      this.smokeMesh.setMatrixAt(i, _dummy.matrix);
      this.smokeMesh.setColorAt(i, _color.setHex(0xc8d0d8));
    }

    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.glassMesh.instanceMatrix.needsUpdate = true;
    this.smokeMesh.instanceMatrix.needsUpdate = true;

    this.root.add(this.sparkMesh, this.dustMesh, this.debrisMesh, this.glassMesh, this.smokeMesh);
  }

  private makeEmptySlot(colorHex: number): ParticleSlot {
    return {
      active: false,
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      vrx: 0,
      vry: 0,
      vrz: 0,
      age: 0,
      life: 0.5,
      baseScale: 1,
      colorHex,
    };
  }

  public emitImpact(impact: ImpactEvent, paintHex?: string): void {
    const intensity = Math.max(0.025, Math.min(1.0, impact.intensity ?? 0.2));

    // 1. Brief, subtle camera shake scaled to impact intensity (scuffs produce almost zero shake)
    if (intensity >= 0.08) {
      const addedTrauma = Math.min(0.72, 0.08 + intensity * 0.62);
      this.trauma = Math.min(0.75, Math.max(this.trauma, addedTrauma));
    }

    const nx = impact.normalX;
    const nz = impact.normalZ;
    const tx = -nz;
    const tz = nx;

    // 2. Sparks on metal/barrier/vehicle collisions (or high-speed stone/building scrapes), skipped on tiny low-speed scuffs
    const hasSparks =
      intensity >= 0.08 &&
      (impact.material === 'metal' ||
        impact.material === 'barrier' ||
        impact.material === 'vehicle' ||
        (impact.material === 'building' && (impact.impactSpeed > 7 || impact.tangentialSpeed > 5)) ||
        (impact.material === 'stone' && impact.impactSpeed > 9));

    if (hasSparks) {
      const sparkCount = Math.min(22, Math.max(3, Math.round(3 + intensity * 18)));
      for (let i = 0; i < sparkCount; i++) {
        const slot = this.sparks[this.sparkCursor];
        this.sparkCursor = (this.sparkCursor + 1) % SPARK_COUNT;

        const spread = (Math.random() - 0.5) * 1.3;
        const speed = (3.0 + Math.random() * 7.5) * (0.45 + intensity * 0.85);
        slot.active = true;
        slot.x = impact.worldX + (Math.random() - 0.5) * 0.2;
        slot.y = Math.max(0.14, impact.worldY + (Math.random() - 0.5) * 0.16);
        slot.z = impact.worldZ + (Math.random() - 0.5) * 0.2;
        slot.vx = (nx * 0.55 + tx * spread) * speed;
        slot.vy = 1.4 + Math.random() * 4.0 * (0.5 + intensity * 0.7);
        slot.vz = (nz * 0.55 + tz * spread) * speed;
        slot.age = 0;
        slot.life = 0.22 + Math.random() * 0.28;
        slot.baseScale = 0.55 + Math.random() * 0.75;
        slot.colorHex = Math.random() > 0.35 ? 0xffc456 : 0xfff0c2;
      }
    }

    // 3. Low-altitude dust puffs ONLY on moderate/heavy/severe impacts (never blocking the driver's windshield)
    if (intensity >= 0.22) {
      const dustCount = Math.min(10, Math.max(2, Math.round(2 + intensity * 8)));
      const dustHex =
        impact.material === 'wood'
          ? 0x8f8272
          : impact.material === 'rubber'
            ? 0x3b3d42
            : 0xb0aba3;
      for (let i = 0; i < dustCount; i++) {
        const slot = this.dusts[this.dustCursor];
        this.dustCursor = (this.dustCursor + 1) % DUST_COUNT;

        slot.active = true;
        // Offset slightly toward obstacle side & low near bumper/ground so dust stays outside cabin view
        slot.x = impact.worldX - nx * 0.25 + (Math.random() - 0.5) * 0.45;
        slot.y = 0.16 + Math.random() * 0.22;
        slot.z = impact.worldZ - nz * 0.25 + (Math.random() - 0.5) * 0.45;
        slot.vx = (nx * 0.45 + tx * (Math.random() - 0.5) * 1.4) * (1.0 + intensity * 2.0);
        slot.vy = 0.25 + Math.random() * 0.65;
        slot.vz = (nz * 0.45 + tz * (Math.random() - 0.5) * 1.4) * (1.0 + intensity * 2.0);
        slot.rx = Math.random() * Math.PI;
        slot.ry = Math.random() * Math.PI;
        slot.rz = Math.random() * Math.PI;
        slot.age = 0;
        slot.life = 0.45 + Math.random() * 0.40;
        slot.baseScale = 0.45 + intensity * 0.65;
        slot.colorHex = dustHex;
      }
    }

    // 4. Small physical debris chips ONLY on moderate+ impacts
    if (intensity >= 0.24) {
      const debCount = Math.min(12, Math.max(2, Math.round(2 + intensity * 10)));
      const paintHexNum = paintHex ? _color.set(paintHex).getHex() : 0x4b5563;
      for (let i = 0; i < debCount; i++) {
        const slot = this.debris[this.debrisCursor];
        this.debrisCursor = (this.debrisCursor + 1) % DEBRIS_COUNT;

        slot.active = true;
        slot.x = impact.worldX + (Math.random() - 0.5) * 0.30;
        slot.y = Math.max(0.18, impact.worldY + (Math.random() - 0.5) * 0.18);
        slot.z = impact.worldZ + (Math.random() - 0.5) * 0.30;
        const speed = (2.0 + Math.random() * 4.8) * (0.55 + intensity * 0.7);
        slot.vx = (nx * 0.65 + (Math.random() - 0.5) * 1.5) * speed;
        slot.vy = 1.6 + Math.random() * 3.6;
        slot.vz = (nz * 0.65 + (Math.random() - 0.5) * 1.5) * speed;
        slot.rx = Math.random() * Math.PI;
        slot.ry = Math.random() * Math.PI;
        slot.rz = Math.random() * Math.PI;
        slot.vrx = (Math.random() - 0.5) * 14;
        slot.vry = (Math.random() - 0.5) * 14;
        slot.vrz = (Math.random() - 0.5) * 14;
        slot.age = 0;
        slot.life = 0.65 + Math.random() * 0.55;
        slot.baseScale = 0.5 + Math.random() * 0.7;

        if (i % 3 === 0) {
          slot.colorHex = paintHexNum;
        } else if (impact.material === 'wood') {
          slot.colorHex = i % 2 === 0 ? 0x4b3f35 : 0x324d3b;
        } else if (impact.material === 'stone' || impact.material === 'building') {
          slot.colorHex = 0x7c8087;
        } else {
          slot.colorHex = 0x1e222a;
        }
      }
    }
  }

  /**
   * Emit a realistic shower of faceted glass shards (windshields, side windows, headlights, or ruby taillights)
   * with gravity, tumbling angular velocity, and ground bounces.
   */
  public emitGlassShatter(
    worldX: number,
    worldY: number,
    worldZ: number,
    normalX: number,
    normalZ: number,
    colorHex: number,
    count: number,
    intensity: number,
  ): void {
    const safeCount = Math.min(36, Math.max(4, count));
    const tx = -normalZ;
    const tz = normalX;
    for (let i = 0; i < safeCount; i++) {
      const slot = this.glassShards[this.glassCursor];
      this.glassCursor = (this.glassCursor + 1) % GLASS_COUNT;

      slot.active = true;
      slot.x = worldX + (Math.random() - 0.5) * 0.42;
      slot.y = Math.max(0.22, worldY + (Math.random() - 0.5) * 0.24);
      slot.z = worldZ + (Math.random() - 0.5) * 0.42;

      const spread = (Math.random() - 0.5) * 2.2;
      const speed = (2.2 + Math.random() * 6.4) * (0.55 + intensity * 0.75);
      slot.vx = (normalX * 0.52 + tx * spread + (Math.random() - 0.5) * 0.9) * speed;
      slot.vy = 1.4 + Math.random() * 4.4 * (0.5 + intensity * 0.65);
      slot.vz = (normalZ * 0.52 + tz * spread + (Math.random() - 0.5) * 0.9) * speed;

      slot.rx = Math.random() * Math.PI * 2;
      slot.ry = Math.random() * Math.PI * 2;
      slot.rz = Math.random() * Math.PI * 2;
      slot.vrx = (Math.random() - 0.5) * 22;
      slot.vry = (Math.random() - 0.5) * 22;
      slot.vrz = (Math.random() - 0.5) * 22;
      slot.age = 0;
      slot.life = 1.15 + Math.random() * 0.95;
      slot.baseScale = 0.55 + Math.random() * 1.1;
      // Slight bright white glint variation on a subset of shards
      slot.colorHex = i % 5 === 0 ? 0xf4fbff : colorHex;
    }
  }

  /**
   * Emit rising radiator steam (white-gray) or thick broken-engine smoke (dark charcoal-gray)
   * from the engine bay / front grille when engine health degrades or breaks down.
   */
  public emitEngineSmoke(
    worldX: number,
    worldY: number,
    worldZ: number,
    isBroken: boolean,
    burstCount = 1,
  ): void {
    const count = Math.min(8, Math.max(1, burstCount));
    for (let i = 0; i < count; i++) {
      const slot = this.smokes[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % SMOKE_COUNT;

      slot.active = true;
      slot.x = worldX + (Math.random() - 0.5) * 0.42;
      slot.y = worldY + Math.random() * 0.14;
      slot.z = worldZ + (Math.random() - 0.5) * 0.42;
      slot.vx = (Math.random() - 0.5) * (isBroken ? 0.52 : 0.32);
      slot.vy = isBroken ? 0.85 + Math.random() * 0.55 : 0.55 + Math.random() * 0.35;
      slot.vz = (Math.random() - 0.5) * (isBroken ? 0.52 : 0.32);
      slot.rx = Math.random() * Math.PI * 2;
      slot.ry = Math.random() * Math.PI * 2;
      slot.rz = Math.random() * Math.PI * 2;
      slot.age = 0;
      slot.life = isBroken ? 1.45 + Math.random() * 0.65 : 0.95 + Math.random() * 0.45;
      slot.baseScale = isBroken ? 0.65 + Math.random() * 0.45 : 0.42 + Math.random() * 0.28;
      slot.colorHex = isBroken
        ? i % 3 === 0
          ? 0xd6dde6
          : 0x3b4048
        : 0xdce4ec;
    }
  }

  public hasActiveParticles(): boolean {
    if (this.trauma > 0.005) return true;
    for (let i = 0; i < SPARK_COUNT; i++) if (this.sparks[i].active) return true;
    for (let i = 0; i < DUST_COUNT; i++) if (this.dusts[i].active) return true;
    for (let i = 0; i < DEBRIS_COUNT; i++) if (this.debris[i].active) return true;
    for (let i = 0; i < GLASS_COUNT; i++) if (this.glassShards[i].active) return true;
    for (let i = 0; i < SMOKE_COUNT; i++) if (this.smokes[i].active) return true;
    return false;
  }

  public update(dt: number): { shakeX: number; shakeY: number; shakeZ: number } {
    // 1. Update brief, subtle damped camera shake
    if (this.trauma > 0.004) {
      this.trauma = Math.max(0, this.trauma - dt * 3.8);
      this.shakePhase += dt * 46;
      const amp = this.trauma * this.trauma * 0.055;
      this.lastShakeX = Math.sin(this.shakePhase * 1.13) * amp;
      this.lastShakeY = Math.cos(this.shakePhase * 1.67) * amp * 0.75;
      this.lastShakeZ = Math.sin(this.shakePhase * 0.91 + 1.2) * amp * 0.65;
    } else {
      this.trauma = 0;
      this.lastShakeX = 0;
      this.lastShakeY = 0;
      this.lastShakeZ = 0;
    }

    // 2. Update & pack active sparks (zero-scale matrices never emitted!)
    let activeSparks = 0;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.vy -= 14.5 * dt;
      s.vx *= 1 - Math.min(0.4, dt * 1.6);
      s.vz *= 1 - Math.min(0.4, dt * 1.6);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < 0.025) {
        s.y = 0.025;
        s.vy = Math.abs(s.vy) * 0.42;
        s.vx *= 0.75;
        s.vz *= 0.75;
      }

      const lifeFrac = Math.max(0.05, 1 - s.age / s.life);
      _sparkDir.set(s.vx, s.vy, s.vz);
      const speedLen = _sparkDir.length();
      if (speedLen > 0.05) {
        _sparkDir.divideScalar(speedLen);
        _quat.setFromUnitVectors(_upVec, _sparkDir);
      } else {
        _quat.identity();
      }
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.quaternion.copy(_quat);
      const wScale = Math.max(0.02, s.baseScale * lifeFrac);
      const streak = Math.max(0.03, s.baseScale * (0.45 + Math.min(1.6, speedLen * 0.15)) * lifeFrac);
      _dummy.scale.set(wScale, streak, wScale);
      _dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(activeSparks, _dummy.matrix);
      this.sparkMesh.setColorAt(activeSparks, _color.setHex(s.colorHex));
      activeSparks++;
    }
    this.sparkMesh.count = activeSparks;
    if (activeSparks > 0) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 3. Update & pack active dust puffs
    let activeDusts = 0;
    for (let i = 0; i < DUST_COUNT; i++) {
      const s = this.dusts[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.vx *= 1 - Math.min(0.8, dt * 3.0);
      s.vz *= 1 - Math.min(0.8, dt * 3.0);
      s.vy *= 1 - Math.min(0.6, dt * 2.2);
      s.x += s.vx * dt;
      s.y = Math.min(0.68, s.y + s.vy * dt);
      s.z += s.vz * dt;

      const t = s.age / s.life;
      const fade = t > 0.6 ? Math.max(0.04, (1 - t) / 0.4) : 1;
      const sc = Math.max(0.04, s.baseScale * (0.45 + t * 1.15) * fade);
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(s.rx + t, s.ry + t * 0.7, s.rz);
      _dummy.scale.set(sc, sc * 0.72, sc);
      _dummy.updateMatrix();
      this.dustMesh.setMatrixAt(activeDusts, _dummy.matrix);
      this.dustMesh.setColorAt(activeDusts, _color.setHex(s.colorHex));
      activeDusts++;
    }
    this.dustMesh.count = activeDusts;
    if (activeDusts > 0) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
      if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    }

    // 4. Update & pack active debris chips
    let activeDebris = 0;
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const s = this.debris[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.vy -= 15.0 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;
      s.rz += s.vrz * dt;
      if (s.y < 0.025) {
        s.y = 0.025;
        s.vy = Math.abs(s.vy) * 0.32;
        s.vx *= 0.62;
        s.vz *= 0.62;
        s.vrx *= 0.5;
        s.vry *= 0.5;
        s.vrz *= 0.5;
      }

      const fade = s.age > s.life * 0.7 ? Math.max(0.04, (s.life - s.age) / (s.life * 0.3)) : 1;
      const sc = Math.max(0.03, s.baseScale * fade);
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(s.rx, s.ry, s.rz);
      _dummy.scale.set(sc, sc * 0.55, sc * 1.25);
      _dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(activeDebris, _dummy.matrix);
      this.debrisMesh.setColorAt(activeDebris, _color.setHex(s.colorHex));
      activeDebris++;
    }
    this.debrisMesh.count = activeDebris;
    if (activeDebris > 0) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    }

    // 5. Update & pack active glass shards (strictly positive scale >= 0.018)
    let activeGlass = 0;
    for (let i = 0; i < GLASS_COUNT; i++) {
      const s = this.glassShards[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.vy -= 14.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;
      s.rz += s.vrz * dt;
      if (s.y < 0.018) {
        s.y = 0.018;
        s.vy = Math.abs(s.vy) * 0.34;
        s.vx *= 0.64;
        s.vz *= 0.64;
        s.vrx *= 0.55;
        s.vry *= 0.55;
        s.vrz *= 0.55;
      }

      const fade = s.age > s.life * 0.72 ? Math.max(0.05, (s.life - s.age) / (s.life * 0.28)) : 1;
      const sc = Math.max(0.03, s.baseScale * fade);
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(s.rx, s.ry, s.rz);
      // Thin angular crystalline plate proportion
      _dummy.scale.set(sc * 1.15, Math.max(0.018, sc * 0.22), sc * 0.82);
      _dummy.updateMatrix();
      this.glassMesh.setMatrixAt(activeGlass, _dummy.matrix);
      this.glassMesh.setColorAt(activeGlass, _color.setHex(s.colorHex));
      activeGlass++;
    }
    this.glassMesh.count = activeGlass;
    if (activeGlass > 0) {
      this.glassMesh.instanceMatrix.needsUpdate = true;
      if (this.glassMesh.instanceColor) this.glassMesh.instanceColor.needsUpdate = true;
    }

    // 6. Update & pack rising engine steam / smoke puffs
    let activeSmoke = 0;
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const s = this.smokes[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.vx *= 1 - Math.min(0.5, dt * 0.9);
      s.vz *= 1 - Math.min(0.5, dt * 0.9);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      const t = s.age / s.life;
      const fade = t > 0.55 ? Math.max(0.05, (1 - t) / 0.45) : 1;
      const sc = Math.max(0.05, s.baseScale * (0.55 + t * 1.65) * fade);
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(s.rx + t * 0.8, s.ry + t * 1.1, s.rz);
      _dummy.scale.set(sc, sc * 0.88, sc);
      _dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(activeSmoke, _dummy.matrix);
      this.smokeMesh.setColorAt(activeSmoke, _color.setHex(s.colorHex));
      activeSmoke++;
    }
    this.smokeMesh.count = activeSmoke;
    if (activeSmoke > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    }

    return {
      shakeX: this.lastShakeX,
      shakeY: this.lastShakeY,
      shakeZ: this.lastShakeZ,
    };
  }

  public clear(): void {
    this.trauma = 0;
    this.lastShakeX = 0;
    this.lastShakeY = 0;
    this.lastShakeZ = 0;
    for (let i = 0; i < SPARK_COUNT; i++) this.sparks[i].active = false;
    for (let i = 0; i < DUST_COUNT; i++) this.dusts[i].active = false;
    for (let i = 0; i < DEBRIS_COUNT; i++) this.debris[i].active = false;
    for (let i = 0; i < GLASS_COUNT; i++) this.glassShards[i].active = false;
    for (let i = 0; i < SMOKE_COUNT; i++) this.smokes[i].active = false;
    this.sparkMesh.count = 0;
    this.dustMesh.count = 0;
    this.debrisMesh.count = 0;
    this.glassMesh.count = 0;
    this.smokeMesh.count = 0;
  }

  public dispose(): void {
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.dustGeo.dispose();
    this.dustMat.dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.glassGeo.dispose();
    this.glassMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
  }
}
