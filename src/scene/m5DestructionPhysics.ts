import * as THREE from 'three';
import {
  ColliderSpatialGrid,
  ImpactEvent,
  WorldCollider,
} from './m5CollisionPhysics';
import { M5DriveState } from './m5DrivePhysics';
import { M5MaterialLibrary } from './m5Materials';
import { VehicleDamageState } from './m5VehicleDamage';

export type DetachablePartId =
  | 'frontBumper'
  | 'rearBumper'
  | 'hood'
  | 'trunk'
  | 'trunkSpoiler'
  | 'leftDoor'
  | 'rightDoor'
  | 'leftMirror'
  | 'rightMirror';

export type GlassZoneId =
  | 'windshield'
  | 'rearWindow'
  | 'frontSideL'
  | 'frontSideR'
  | 'rearSideL'
  | 'rearSideR'
  | 'headlightL'
  | 'headlightR'
  | 'taillightL'
  | 'taillightR';

export type GlassDamageStage = 0 | 1 | 2 | 3;

export interface GlassShatterEvent {
  zone: GlassZoneId;
  newStage: GlassDamageStage;
  worldX: number;
  worldY: number;
  worldZ: number;
  normalX: number;
  normalZ: number;
  shardColorHex: number;
  shardCount: number;
}

export interface DestructionImpactOutcome {
  detachedParts: DetachablePartId[];
  glassEvents: GlassShatterEvent[];
  triggerSlowMo: boolean;
  triggerCinematicCam: boolean;
  cinematicIntensity: number;
}

interface PartSnapshot {
  id: DetachablePartId;
  object: THREE.Object3D;
  originalParent: THREE.Object3D;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  restScale: THREE.Vector3;
  detached: boolean;
  halfHeight: number;
  radius: number;
  restitution: number;
  massKg: number;
}

interface ActiveDetachedBody {
  snapshot: PartSnapshot;
  wrapper: THREE.Group;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
  age: number;
  resting: boolean;
}

interface GlassZoneRecord {
  id: GlassZoneId;
  mesh: THREE.Mesh;
  originalMaterial: THREE.MeshPhysicalMaterial;
  clonedMaterial: THREE.MeshPhysicalMaterial;
  baseOpacity: number;
  baseRoughness: number;
  baseColorHex: number;
  stage: GlassDamageStage;
  lightMeshes: Array<{ mesh: THREE.Mesh; originalMaterial: THREE.Material }>;
}

interface CinematicCameraPose {
  active: boolean;
  pos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
  blendAlpha: number;
}

const PART_OBJECT_NAMES: Record<DetachablePartId, string> = {
  frontBumper: 'M5_FrontBumperAssembly',
  rearBumper: 'M5_RearBumperAssembly',
  hood: 'M5_HoodPivot',
  trunk: 'M5_TrunkPivot',
  trunkSpoiler: 'M5_TrunkSpoiler',
  leftDoor: 'M5_LeftDoorPivot',
  rightDoor: 'M5_RightDoorPivot',
  leftMirror: 'M5_Mirror_L',
  rightMirror: 'M5_Mirror_R',
};

const PART_PHYSICS_PROPS: Record<
  DetachablePartId,
  { halfHeight: number; radius: number; restitution: number; massKg: number }
> = {
  frontBumper: { halfHeight: 0.14, radius: 0.68, restitution: 0.28, massKg: 14 },
  rearBumper: { halfHeight: 0.14, radius: 0.66, restitution: 0.28, massKg: 15 },
  hood: { halfHeight: 0.06, radius: 0.65, restitution: 0.24, massKg: 18 },
  trunk: { halfHeight: 0.06, radius: 0.52, restitution: 0.24, massKg: 12 },
  trunkSpoiler: { halfHeight: 0.035, radius: 0.36, restitution: 0.36, massKg: 3.5 },
  leftDoor: { halfHeight: 0.12, radius: 0.54, restitution: 0.22, massKg: 34 },
  rightDoor: { halfHeight: 0.12, radius: 0.54, restitution: 0.22, massKg: 34 },
  leftMirror: { halfHeight: 0.055, radius: 0.12, restitution: 0.40, massKg: 2.2 },
  rightMirror: { halfHeight: 0.055, radius: 0.12, restitution: 0.40, massKg: 2.2 },
};

const _box = new THREE.Box3();
const _center = new THREE.Vector3();
const _spinAxis = new THREE.Vector3();
const _deltaQuat = new THREE.Quaternion();
const _nearbyPartsScratch: WorldCollider[] = [];
const _seenPartsScratch = new Set<string>();
const _camPosScratch = new THREE.Vector3();
const _camLookScratch = new THREE.Vector3();

/**
 * Manages breakable/detachable vehicle body components, independent glass/light cracking
 * and shattering, world-space detached-part 3D rigid-body physics, brief slow-motion time
 * dilation, and dramatic unobstructed exterior crash camera moments.
 */
export class M5DestructionSystem {
  public readonly detachedRoot: THREE.Group;

  private materials: M5MaterialLibrary;
  private parts = new Map<DetachablePartId, PartSnapshot>();
  private activeBodies: ActiveDetachedBody[] = [];
  private glassZones = new Map<GlassZoneId, GlassZoneRecord>();
  private clonedMaterials: THREE.Material[] = [];

  // Brief slow-motion state (real-time seconds)
  private slowMoTimer = 0;
  private slowMoDuration = 0;
  private slowMoMinScale = 1.0;
  private currentTimeScale = 1.0;

  // Brief unobstructed exterior cinematic crash camera state
  private cineActive = false;
  private cineElapsed = 0;
  private cineDuration = 0;
  private cineStartAngle = 0;
  private cineOrbitDir = 1;
  private cineRadius = 6.6;
  private cineHeight = 2.15;
  private cineFocus = new THREE.Vector3();
  private cineCooldown = 0;

  constructor(
    carRoot: THREE.Object3D,
    chassisGroup: THREE.Group,
    materials: M5MaterialLibrary,
  ) {
    this.materials = materials;
    this.detachedRoot = new THREE.Group();
    this.detachedRoot.name = 'M5_DetachedPartsRoot';

    carRoot.updateMatrixWorld(true);

    // 1. Snapshot every detachable body component's factory parent & local transform
    for (const id of Object.keys(PART_OBJECT_NAMES) as DetachablePartId[]) {
      const obj = chassisGroup.getObjectByName(PART_OBJECT_NAMES[id]);
      if (!obj || !obj.parent) continue;
      const props = PART_PHYSICS_PROPS[id];
      this.parts.set(id, {
        id,
        object: obj,
        originalParent: obj.parent,
        restPos: obj.position.clone(),
        restQuat: obj.quaternion.clone(),
        restScale: obj.scale.clone(),
        detached: false,
        halfHeight: props.halfHeight,
        radius: props.radius,
        restitution: props.restitution,
        massKg: props.massKg,
      });
    }

    // 2. Discover all 10 independent glass & light zones and prepare per-zone crackable materials
    const lightMeshesByZone = new Map<
      GlassZoneId,
      Array<{ mesh: THREE.Mesh; originalMaterial: THREE.Material }>
    >();

    chassisGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const lightZone = obj.userData?.lightZone as GlassZoneId | undefined;
      if (lightZone && !Array.isArray(obj.material)) {
        let arr = lightMeshesByZone.get(lightZone);
        if (!arr) {
          arr = [];
          lightMeshesByZone.set(lightZone, arr);
        }
        arr.push({ mesh: obj, originalMaterial: obj.material });
      }
    });

    chassisGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const zoneId = obj.userData?.glassZone as GlassZoneId | undefined;
      if (!zoneId || !(obj.material instanceof THREE.MeshPhysicalMaterial)) return;

      const origMat = obj.material;
      const clonedMat = origMat.clone();
      this.clonedMaterials.push(clonedMat);
      obj.material = clonedMat;

      this.glassZones.set(zoneId, {
        id: zoneId,
        mesh: obj,
        originalMaterial: origMat,
        clonedMaterial: clonedMat,
        baseOpacity: origMat.opacity,
        baseRoughness: origMat.roughness,
        baseColorHex: origMat.color.getHex(),
        stage: 0,
        lightMeshes: lightMeshesByZone.get(zoneId) ?? [],
      });
    });
  }

  public isPartDetached(id: DetachablePartId): boolean {
    return this.parts.get(id)?.detached ?? false;
  }

  public getDetachedPartIds(): DetachablePartId[] {
    const out: DetachablePartId[] = [];
    for (const [id, snap] of this.parts) {
      if (snap.detached) out.push(id);
    }
    return out;
  }

  public getGlassStage(zone: GlassZoneId): GlassDamageStage {
    return this.glassZones.get(zone)?.stage ?? 0;
  }

  public getActiveDetachedBodyCount(): number {
    return this.activeBodies.length;
  }

  public hasMovingDetachedBodies(): boolean {
    for (let i = 0; i < this.activeBodies.length; i++) {
      if (!this.activeBodies[i].resting) return true;
    }
    return false;
  }

  public isSlowMoActive(): boolean {
    return this.slowMoTimer > 0;
  }

  public getCurrentTimeScale(): number {
    return this.currentTimeScale;
  }

  public isCinematicCameraActive(): boolean {
    return this.cineActive;
  }

  public cancelCinematicCamera(): void {
    this.cineActive = false;
    this.cineElapsed = 0;
  }

  /**
   * Evaluate directional impact physics and progressively crack/shatter glass,
   * extinguish broken lamps, detach struck components, and trigger cinematic crash moments.
   */
  public applyImpact(
    impact: ImpactEvent,
    damageState: VehicleDamageState,
    driveState: M5DriveState,
    carRoot: THREE.Object3D,
  ): DestructionImpactOutcome {
    carRoot.updateMatrixWorld(true);

    const intensity = Math.max(0.025, Math.min(1.0, impact.intensity ?? 0.25));
    const speed = impact.impactSpeed;
    const energyKJ = impact.impactEnergyKJ;
    const lx = impact.localX;
    const lz = impact.localZ;

    const detachedParts: DetachablePartId[] = [];
    const glassEvents: GlassShatterEvent[] = [];

    // Low-speed scuffs & gentle bumps (< 0.24 intensity) stay cosmetic scratches/subtle dents only
    if (intensity < 0.24 && damageState.overallDamage < 0.25) {
      return {
        detachedParts,
        glassEvents,
        triggerSlowMo: false,
        triggerCinematicCam: false,
        cinematicIntensity: 0,
      };
    }

    const tryGlass = (zone: GlassZoneId, targetStage: GlassDamageStage, shardScale = 1.0) => {
      const evt = this.advanceGlassZone(zone, targetStage, impact, shardScale);
      if (evt) glassEvents.push(evt);
    };

    const tryDetach = (id: DetachablePartId, impulseBoost = 1.0) => {
      if (this.detachPart(id, impact, driveState, impulseBoost)) {
        detachedParts.push(id);
      }
    };

    const isFront = lz > 1.05;
    const isRear = lz < -1.05;
    const isLeftCorner = lx > 0.26;
    const isRightCorner = lx < -0.26;
    const isLeftSide = !isFront && !isRear && lx >= 0;
    const isRightSide = !isFront && !isRear && lx < 0;

    // -------------------------------------------------------------------------
    // 1. FRONT & FRONT-CORNER IMPACTS
    // -------------------------------------------------------------------------
    if (isFront) {
      const frontDmg = Math.max(
        damageState.frontCenter,
        damageState.frontLeft,
        damageState.frontRight,
      );

      // Headlights crack at medium speed and shatter + extinguish on heavy/direct corner hits
      if (isLeftCorner || Math.abs(lx) <= 0.38) {
        const hlStage: GlassDamageStage =
          intensity >= 0.48 || damageState.frontLeft >= 0.56
            ? 3
            : intensity >= 0.34
              ? 2
              : intensity >= 0.25
                ? 1
                : 0;
        if (hlStage > 0) tryGlass('headlightL', hlStage);
      }
      if (isRightCorner || Math.abs(lx) <= 0.38) {
        const hlStage: GlassDamageStage =
          intensity >= 0.48 || damageState.frontRight >= 0.56
            ? 3
            : intensity >= 0.34
              ? 2
              : intensity >= 0.25
                ? 1
                : 0;
        if (hlStage > 0) tryGlass('headlightR', hlStage);
      }

      // Windshield: hairline spiderweb at medium-high, heavy web at high, shatters in extreme crashes
      if (intensity >= 0.78 || (intensity >= 0.62 && frontDmg >= 0.82)) {
        tryGlass('windshield', 3, 1.45);
      } else if (intensity >= 0.55 || frontDmg >= 0.68) {
        tryGlass('windshield', 2);
      } else if (intensity >= 0.38 || frontDmg >= 0.46) {
        tryGlass('windshield', 1);
      }

      // Front bumper tears off on high-speed or heavily accumulated front crashes
      if (intensity >= 0.54 || frontDmg >= 0.64) {
        tryDetach('frontBumper', 1.15);
      }

      // Hood rips off in severe/high-speed frontal impacts (exposing the V8 engine bay)
      if (intensity >= 0.64 || frontDmg >= 0.76) {
        tryDetach('hood', 1.25);
      }

      // Heavy front-corner hits also snap the struck-side mirror & crack/shatter the front side window
      if (isLeftCorner) {
        if (intensity >= 0.56 || damageState.frontLeft >= 0.68) tryDetach('leftMirror', 1.1);
        if (intensity >= 0.72) tryGlass('frontSideL', 3);
        else if (intensity >= 0.54) tryGlass('frontSideL', 1);
        if (intensity >= 0.80) tryDetach('leftDoor', 0.95);
      }
      if (isRightCorner) {
        if (intensity >= 0.56 || damageState.frontRight >= 0.68) tryDetach('rightMirror', 1.1);
        if (intensity >= 0.72) tryGlass('frontSideR', 3);
        else if (intensity >= 0.54) tryGlass('frontSideR', 1);
        if (intensity >= 0.80) tryDetach('rightDoor', 0.95);
      }

      // Extreme frontal shockwave shatters both front side windows & rips mirrors
      if (intensity >= 0.84) {
        tryGlass('headlightL', 3);
        tryGlass('headlightR', 3);
        tryGlass('frontSideL', 3);
        tryGlass('frontSideR', 3);
        tryDetach('leftMirror', 1.0);
        tryDetach('rightMirror', 1.0);
      }
    }

    // -------------------------------------------------------------------------
    // 2. REAR & REAR-CORNER IMPACTS
    // -------------------------------------------------------------------------
    if (isRear) {
      const rearDmg = Math.max(
        damageState.rearCenter,
        damageState.rearLeft,
        damageState.rearRight,
      );

      // Taillights crack and shatter independently per struck corner
      if (isLeftCorner || Math.abs(lx) <= 0.38) {
        const tlStage: GlassDamageStage =
          intensity >= 0.44 || damageState.rearLeft >= 0.54
            ? 3
            : intensity >= 0.32
              ? 2
              : intensity >= 0.24
                ? 1
                : 0;
        if (tlStage > 0) tryGlass('taillightL', tlStage);
      }
      if (isRightCorner || Math.abs(lx) <= 0.38) {
        const tlStage: GlassDamageStage =
          intensity >= 0.44 || damageState.rearRight >= 0.54
            ? 3
            : intensity >= 0.32
              ? 2
              : intensity >= 0.24
                ? 1
                : 0;
        if (tlStage > 0) tryGlass('taillightR', tlStage);
      }

      // Rear window cracks at medium-high and shatters in severe rear crashes
      if (intensity >= 0.72 || (intensity >= 0.56 && rearDmg >= 0.78)) {
        tryGlass('rearWindow', 3, 1.35);
      } else if (intensity >= 0.50 || rearDmg >= 0.62) {
        tryGlass('rearWindow', 2);
      } else if (intensity >= 0.36 || rearDmg >= 0.44) {
        tryGlass('rearWindow', 1);
      }

      // Trunk spoiler snaps off first on moderate-heavy rear hits
      if (intensity >= 0.46 || rearDmg >= 0.55) {
        tryDetach('trunkSpoiler', 1.25);
      }

      // Rear bumper/diffuser detaches on heavy rear impacts
      if (intensity >= 0.54 || rearDmg >= 0.64) {
        tryDetach('rearBumper', 1.12);
      }

      // Trunk lid tears off on severe rear crashes (revealing trunk cavity)
      if (intensity >= 0.66 || rearDmg >= 0.78) {
        tryDetach('trunk', 1.2);
      }

      // Corner rear hits shatter corresponding rear quarter glass
      if (isLeftCorner && intensity >= 0.60) tryGlass('rearSideL', 3);
      if (isRightCorner && intensity >= 0.60) tryGlass('rearSideR', 3);
    }

    // -------------------------------------------------------------------------
    // 3. LEFT (+X) & RIGHT (-X) SIDE IMPACTS
    // -------------------------------------------------------------------------
    if (isLeftSide) {
      const sideDmg = damageState.leftSide;
      if (intensity >= 0.36 || sideDmg >= 0.46) {
        tryDetach('leftMirror', 1.25);
      }
      if (intensity >= 0.48 || sideDmg >= 0.58) {
        tryGlass('frontSideL', 3);
        if (lz < 0.25) tryGlass('rearSideL', 3);
      } else if (intensity >= 0.30 || sideDmg >= 0.36) {
        tryGlass('frontSideL', 2);
        if (lz < 0.25) tryGlass('rearSideL', 1);
      }
      if (intensity >= 0.62 || sideDmg >= 0.74) {
        tryDetach('leftDoor', 1.15);
      }
      if (intensity >= 0.74) {
        tryGlass('windshield', 2);
        tryGlass('rearSideL', 3);
      }
    }

    if (isRightSide) {
      const sideDmg = damageState.rightSide;
      if (intensity >= 0.36 || sideDmg >= 0.46) {
        tryDetach('rightMirror', 1.25);
      }
      if (intensity >= 0.48 || sideDmg >= 0.58) {
        tryGlass('frontSideR', 3);
        if (lz < 0.25) tryGlass('rearSideR', 3);
      } else if (intensity >= 0.30 || sideDmg >= 0.36) {
        tryGlass('frontSideR', 2);
        if (lz < 0.25) tryGlass('rearSideR', 1);
      }
      if (intensity >= 0.62 || sideDmg >= 0.74) {
        tryDetach('rightDoor', 1.15);
      }
      if (intensity >= 0.74) {
        tryGlass('windshield', 2);
        tryGlass('rearSideR', 3);
      }
    }

    // -------------------------------------------------------------------------
    // 4. CINEMATIC SLOW-MOTION & DRAMATIC CRASH CAMERA TRIGGER
    // -------------------------------------------------------------------------
    const isMajorDestruction =
      intensity >= 0.62 ||
      energyKJ >= 380 ||
      detachedParts.length >= 2 ||
      (detachedParts.length >= 1 && speed >= 18);

    const isExtremeCinematic =
      intensity >= 0.76 ||
      energyKJ >= 520 ||
      detachedParts.length >= 2;

    if (isMajorDestruction) {
      const dur = 0.65 + Math.min(0.45, (intensity - 0.55) * 0.9);
      const minScale = Math.max(0.26, 0.44 - (intensity - 0.55) * 0.38);
      if (this.slowMoTimer <= 0.15) {
        this.slowMoDuration = dur;
        this.slowMoTimer = dur;
        this.slowMoMinScale = minScale;
      }
    }

    let triggerCinematicCam = false;
    if (isExtremeCinematic && this.cineCooldown <= 0) {
      this.startCinematicCamera(driveState, impact, intensity);
      triggerCinematicCam = true;
    }

    return {
      detachedParts,
      glassEvents,
      triggerSlowMo: isMajorDestruction,
      triggerCinematicCam,
      cinematicIntensity: isMajorDestruction ? intensity : 0,
    };
  }

  private advanceGlassZone(
    zoneId: GlassZoneId,
    targetStage: GlassDamageStage,
    impact: ImpactEvent,
    shardScale: number,
  ): GlassShatterEvent | null {
    const rec = this.glassZones.get(zoneId);
    if (!rec || targetStage <= rec.stage) return null;

    rec.stage = targetStage;
    const isTail = zoneId === 'taillightL' || zoneId === 'taillightR';
    const isHead = zoneId === 'headlightL' || zoneId === 'headlightR';

    if (targetStage === 1) {
      rec.clonedMaterial.map = this.materials.glassCrackLight;
      rec.clonedMaterial.opacity = Math.min(0.88, rec.baseOpacity + 0.24);
      rec.clonedMaterial.roughness = Math.min(0.45, rec.baseRoughness + 0.18);
      rec.clonedMaterial.needsUpdate = true;
    } else if (targetStage === 2) {
      rec.clonedMaterial.map = this.materials.glassCrackHeavy;
      rec.clonedMaterial.opacity = Math.min(0.92, rec.baseOpacity + 0.36);
      rec.clonedMaterial.roughness = Math.min(0.58, rec.baseRoughness + 0.30);
      rec.clonedMaterial.needsUpdate = true;
    } else {
      // Stage 3: Glass shatters completely and disappears in a shower of faceted shards!
      rec.mesh.visible = false;
      // Extinguish broken headlight or taillight LEDs independently on the struck side
      for (const lm of rec.lightMeshes) {
        lm.mesh.material = this.materials.brokenLightOff;
      }
    }

    // Compute exact world center of the broken pane/lens for glass shard emission
    _box.setFromObject(rec.mesh);
    if (!_box.isEmpty()) {
      _box.getCenter(_center);
    } else {
      _center.set(impact.worldX, Math.max(0.55, impact.worldY), impact.worldZ);
    }

    const shardColorHex = isTail ? 0xd91c2b : isHead ? 0xeef7ff : 0xcde2f5;
    const baseCount =
      targetStage === 3
        ? isHead || isTail
          ? 14
          : 26
        : targetStage === 2
          ? 8
          : 4;

    return {
      zone: zoneId,
      newStage: targetStage,
      worldX: _center.x,
      worldY: _center.y,
      worldZ: _center.z,
      normalX: impact.normalX,
      normalZ: impact.normalZ,
      shardColorHex,
      shardCount: Math.round(baseCount * shardScale),
    };
  }

  private detachPart(
    id: DetachablePartId,
    impact: ImpactEvent,
    driveState: M5DriveState,
    impulseBoost: number,
  ): boolean {
    const snap = this.parts.get(id);
    if (!snap || snap.detached) return false;

    // If a door detaches while its mirror is still attached, allow mirror to travel with door cleanly
    snap.detached = true;
    const obj = snap.object;
    obj.updateMatrixWorld(true);

    // Compute true world-space bounding-box center so the part tumbles around its own CoM
    _box.setFromObject(obj);
    if (!_box.isEmpty()) {
      _box.getCenter(_center);
    } else {
      obj.getWorldPosition(_center);
    }

    const wrapper = new THREE.Group();
    wrapper.name = `Detached_${id}`;
    wrapper.position.copy(_center);
    wrapper.quaternion.identity();
    this.detachedRoot.add(wrapper);
    wrapper.updateMatrixWorld(true);

    // THREE.Object3D.attach preserves exact world transform -> ZERO visual jump/pop!
    wrapper.attach(obj);

    // Compute realistic launch velocity: inherit partial pre-impact car velocity + rebound normal + lateral scatter + loft
    const sinH = Math.sin(driveState.heading);
    const cosH = Math.cos(driveState.heading);
    const carVx = sinH * driveState.speed - cosH * driveState.lateralVelocity;
    const carVz = cosH * driveState.speed + sinH * driveState.lateralVelocity;

    const nx = impact.normalX;
    const nz = impact.normalZ;
    const tx = -nz;
    const tz = nx;

    // Deterministic per-part scatter seed so multi-part crashes spread naturally rather than stacking
    const partHash = (id.charCodeAt(0) * 31 + id.charCodeAt(id.length - 1) * 17) % 100;
    const scatterSign = partHash % 2 === 0 ? 1 : -1;
    const scatterMag = 0.25 + (partHash / 100) * 0.55;

    const speedFactor = Math.min(1.6, 0.45 + impact.impactSpeed / 24);
    const lightBoost = Math.max(0.72, Math.min(1.45, 16 / (snap.massKg + 4)));
    const launchSpeed = (2.8 + impact.impactSpeed * 0.24) * impulseBoost * lightBoost;

    let vx =
      carVx * 0.36 +
      nx * launchSpeed * 0.68 +
      tx * scatterSign * scatterMag * launchSpeed * 0.55;
    let vz =
      carVz * 0.36 +
      nz * launchSpeed * 0.68 +
      tz * scatterSign * scatterMag * launchSpeed * 0.55;
    let vy = (2.4 + speedFactor * 3.1) * lightBoost;

    // Hood & trunk lid pop upward dramatically off the nose/tail!
    if (id === 'hood' || id === 'trunk' || id === 'trunkSpoiler') {
      vy += 1.8 + speedFactor * 1.6;
    }
    // Side doors & mirrors eject outward away from car flank
    if (id === 'leftDoor' || id === 'leftMirror') {
      vx += cosH * (2.6 + speedFactor * 2.0);
      vz += -sinH * (2.6 + speedFactor * 2.0);
    } else if (id === 'rightDoor' || id === 'rightMirror') {
      vx -= cosH * (2.6 + speedFactor * 2.0);
      vz -= -sinH * (2.6 + speedFactor * 2.0);
    }

    // Clamp peak velocity to keep detached debris visibly framed & physically credible
    const horizSpeed = Math.hypot(vx, vz);
    if (horizSpeed > 18) {
      const s = 18 / horizSpeed;
      vx *= s;
      vz *= s;
    }
    vy = Math.min(9.5, Math.max(1.8, vy));

    const spinScale = (3.4 + speedFactor * 4.8) * lightBoost;
    const wx = scatterSign * spinScale * (0.55 + (partHash % 7) * 0.08);
    const wy = -scatterSign * spinScale * (0.45 + (partHash % 5) * 0.11);
    const wz = scatterSign * spinScale * (0.40 + (partHash % 9) * 0.07);

    this.activeBodies.push({
      snapshot: snap,
      wrapper,
      vx,
      vy,
      vz,
      wx,
      wy,
      wz,
      age: 0,
      resting: false,
    });

    return true;
  }

  private startCinematicCamera(
    driveState: M5DriveState,
    impact: ImpactEvent,
    intensity: number,
  ): void {
    this.cineActive = true;
    this.cineElapsed = 0;
    this.cineDuration = 1.55 + Math.min(0.65, (intensity - 0.72) * 2.0);
    this.cineCooldown = 3.2;
    this.cineRadius = 6.4 + intensity * 1.1;
    this.cineHeight = 2.05 + intensity * 0.45;
    this.cineFocus.set(
      driveState.x * 0.75 + impact.worldX * 0.25,
      0.85,
      driveState.z * 0.75 + impact.worldZ * 0.25,
    );

    // Position the camera on the open side facing the impact normal + 38 deg dramatic 3/4 offset
    const baseAngle = Math.atan2(impact.normalX, impact.normalZ);
    this.cineOrbitDir = impact.localX >= 0 ? 1 : -1;
    this.cineStartAngle = baseAngle + this.cineOrbitDir * 0.62;
  }

  /**
   * Step real-time cinematic slow-motion timer and crash-camera cooldown.
   * Returns current simulation `timeScale` in [0.26 .. 1.0].
   */
  public stepCinematic(realDt: number): number {
    const dt = Math.max(0, Math.min(0.1, realDt));

    if (this.cineCooldown > 0) {
      this.cineCooldown = Math.max(0, this.cineCooldown - dt);
    }

    if (this.cineActive) {
      this.cineElapsed += dt;
      if (this.cineElapsed >= this.cineDuration) {
        this.cineActive = false;
      }
    }

    if (this.slowMoTimer > 0 && this.slowMoDuration > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      const progress = 1 - this.slowMoTimer / this.slowMoDuration;
      // Fast dramatic drop into slow-motion (0..0.14), brief hold (0.14..0.52), smooth ease back to 1.0 (0.52..1.0)
      if (progress < 0.14) {
        const t = progress / 0.14;
        this.currentTimeScale = 1.0 - (1.0 - this.slowMoMinScale) * t;
      } else if (progress < 0.52) {
        this.currentTimeScale = this.slowMoMinScale;
      } else {
        const t = (progress - 0.52) / 0.48;
        const smooth = t * t * (3 - 2 * t);
        this.currentTimeScale = this.slowMoMinScale + (1.0 - this.slowMoMinScale) * smooth;
      }
    } else {
      this.currentTimeScale = 1.0;
    }

    return this.currentTimeScale;
  }

  /**
   * Evaluate the unobstructed elevated 3/4 cinematic crash camera pose framing the wreck & debris.
   */
  public evaluateCinematicCamera(
    carX: number,
    carZ: number,
  ): CinematicCameraPose {
    if (!this.cineActive || this.cineDuration <= 0) {
      return {
        active: false,
        pos: _camPosScratch.set(0, 2, 0),
        lookAt: _camLookScratch.set(carX, 0.85, carZ),
        fov: 42,
        blendAlpha: 0,
      };
    }

    const u = Math.max(0, Math.min(1, this.cineElapsed / this.cineDuration));
    // Gently track car position as it finishes rebounding
    this.cineFocus.x += (carX - this.cineFocus.x) * 0.08;
    this.cineFocus.z += (carZ - this.cineFocus.z) * 0.08;

    // Smooth ~30 deg sweeping arc around the crash site
    const angle = this.cineStartAngle + this.cineOrbitDir * u * 0.52;
    const radius = this.cineRadius + u * 0.65;
    const height = Math.max(1.35, this.cineHeight - u * 0.22);

    _camPosScratch.set(
      this.cineFocus.x + Math.sin(angle) * radius,
      height,
      this.cineFocus.z + Math.cos(angle) * radius,
    );
    _camLookScratch.set(this.cineFocus.x, 0.82, this.cineFocus.z);

    // Smooth fade-in (first 15%) and fade-out (last 28%) so camera transitions feel buttery
    const fadeIn = Math.min(1, u / 0.15);
    const fadeOut = u > 0.72 ? Math.max(0, (1 - u) / 0.28) : 1;
    const blendAlpha = fadeIn * fadeOut;

    return {
      active: true,
      pos: _camPosScratch,
      lookAt: _camLookScratch,
      fov: 44 - u * 3,
      blendAlpha,
    };
  }

  /**
   * Integrate 3D rigid-body physics for all detached vehicle parts (gravity, spin, ground bounce,
   * sliding friction, obstacle deflection, and clean settling to rest).
   */
  public updateDetachedParts(
    simDt: number,
    collisionGrid: ColliderSpatialGrid,
    isOutdoorEnv: boolean,
  ): void {
    const dt = Math.max(0, Math.min(0.05, simDt));
    if (dt <= 0 || this.activeBodies.length === 0) return;

    const gravity = 14.2;

    for (let i = 0; i < this.activeBodies.length; i++) {
      const b = this.activeBodies[i];
      if (b.resting) continue;

      b.age += dt;
      const snap = b.snapshot;
      const w = b.wrapper;

      // Gravity & mild air drag
      b.vy -= gravity * dt;
      const airDamp = Math.max(0.85, 1 - dt * 0.32);
      b.vx *= airDamp;
      b.vz *= airDamp;

      w.position.x += b.vx * dt;
      w.position.y += b.vy * dt;
      w.position.z += b.vz * dt;

      // Angular velocity integration via normalized quaternion step
      const omegaMag = Math.hypot(b.wx, b.wy, b.wz);
      if (omegaMag > 1e-4) {
        _spinAxis.set(b.wx / omegaMag, b.wy / omegaMag, b.wz / omegaMag);
        _deltaQuat.setFromAxisAngle(_spinAxis, omegaMag * dt);
        w.quaternion.premultiply(_deltaQuat).normalize();
      }

      // Ground plane collision, realistic metallic bounce, sliding friction & angular damping
      const minY = snap.halfHeight;
      if (w.position.y <= minY) {
        w.position.y = minY;
        if (b.vy < -0.65) {
          b.vy = -b.vy * snap.restitution;
          b.vx *= 0.76;
          b.vz *= 0.76;
          b.wx *= 0.68;
          b.wy *= 0.72;
          b.wz *= 0.68;
        } else {
          b.vy = 0;
          const slideFriction = Math.max(0, 1 - dt * 5.2);
          b.vx *= slideFriction;
          b.vz *= slideFriction;
          const spinFriction = Math.max(0, 1 - dt * 6.5);
          b.wx *= spinFriction;
          b.wy *= spinFriction;
          b.wz *= spinFriction;
        }
      }

      // Horizontal obstacle deflection against world colliders (trees, walls, barriers, rocks)
      collisionGrid.queryNearby(
        w.position.x,
        w.position.z,
        snap.radius + 1.2,
        _nearbyPartsScratch,
        _seenPartsScratch,
      );
      for (let cIdx = 0; cIdx < _nearbyPartsScratch.length; cIdx++) {
        const col = _nearbyPartsScratch[cIdx];
        if (col.envGroup === 'outdoor' && !isOutdoorEnv) continue;

        let nx = 0;
        let nz = 0;
        let pen = 0;

        if (col.kind === 'circle') {
          const rSum = snap.radius * 0.55 + (col.radius ?? 0.35);
          const dx = w.position.x - col.x;
          const dz = w.position.z - col.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < rSum * rSum && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            nx = dx / dist;
            nz = dz / dist;
            pen = rSum - dist;
          }
        } else {
          const yaw = col.yaw ?? 0;
          const sY = Math.sin(yaw);
          const cY = Math.cos(yaw);
          const hw = col.halfW ?? 1;
          const hl = col.halfL ?? 1;
          const dx = w.position.x - col.x;
          const dz = w.position.z - col.z;
          const lx = dx * cY - dz * sY;
          const lz = dx * sY + dz * cY;
          const cx = Math.max(-hw, Math.min(hw, lx));
          const cz = Math.max(-hl, Math.min(hl, lz));
          const dlx = lx - cx;
          const dlz = lz - cz;
          const effR = snap.radius * 0.45;
          const distSq = dlx * dlx + dlz * dlz;
          if (distSq < effR * effR && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const lnx = dlx / dist;
            const lnz = dlz / dist;
            nx = lnx * cY + lnz * sY;
            nz = -lnx * sY + lnz * cY;
            pen = effR - dist;
          }
        }

        if (pen > 0.001) {
          w.position.x += nx * (pen + 0.01);
          w.position.z += nz * (pen + 0.01);
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            b.vx -= (1 + snap.restitution) * vn * nx;
            b.vz -= (1 + snap.restitution) * vn * nz;
            b.vx *= 0.72;
            b.vz *= 0.72;
            b.wy += (Math.abs(vn) * 0.65) * (nx >= 0 ? 1 : -1);
          }
        }
      }

      // Guard against non-finite values
      if (
        !Number.isFinite(w.position.x) ||
        !Number.isFinite(w.position.y) ||
        !Number.isFinite(w.position.z)
      ) {
        w.position.set(0, minY, 0);
        b.vx = 0;
        b.vy = 0;
        b.vz = 0;
        b.resting = true;
        continue;
      }

      // Settle cleanly to rest once grounded and slow
      const speedLin = Math.hypot(b.vx, b.vy, b.vz);
      if (w.position.y <= minY + 0.012 && speedLin < 0.14 && omegaMag < 0.25 && b.age > 0.35) {
        b.vx = 0;
        b.vy = 0;
        b.vz = 0;
        b.wx = 0;
        b.wy = 0;
        b.wz = 0;
        b.resting = true;
      }
    }
  }

  /**
   * Re-attach EVERY detached body component back to its exact factory parent & transform,
   * and restore EVERY cracked/shattered window and extinguished headlight/taillight to pristine!
   */
  public resetAll(): void {
    // 1. Re-attach detached parts (restore mirrors after doors in case door re-attaches first)
    for (const body of this.activeBodies) {
      const snap = body.snapshot;
      snap.originalParent.add(snap.object);
      snap.object.position.copy(snap.restPos);
      snap.object.quaternion.copy(snap.restQuat);
      snap.object.scale.copy(snap.restScale);
      snap.object.visible = true;
      snap.detached = false;
      this.detachedRoot.remove(body.wrapper);
    }
    this.activeBodies.length = 0;

    // Double-check every registered part snapshot is pristine
    for (const snap of this.parts.values()) {
      if (snap.object.parent !== snap.originalParent) {
        snap.originalParent.add(snap.object);
      }
      snap.object.position.copy(snap.restPos);
      snap.object.quaternion.copy(snap.restQuat);
      snap.object.scale.copy(snap.restScale);
      snap.detached = false;
    }

    // 2. Restore every window and headlight/taillight lens + LEDs
    for (const rec of this.glassZones.values()) {
      rec.stage = 0;
      rec.mesh.visible = true;
      rec.clonedMaterial.map = null;
      rec.clonedMaterial.opacity = rec.baseOpacity;
      rec.clonedMaterial.roughness = rec.baseRoughness;
      rec.clonedMaterial.color.setHex(rec.baseColorHex);
      rec.clonedMaterial.needsUpdate = true;

      for (const lm of rec.lightMeshes) {
        lm.mesh.material = lm.originalMaterial;
      }
    }

    // 3. Clear slow-mo and cinematic camera timers
    this.slowMoTimer = 0;
    this.slowMoDuration = 0;
    this.currentTimeScale = 1.0;
    this.cineActive = false;
    this.cineElapsed = 0;
    this.cineCooldown = 0;
  }

  public dispose(): void {
    this.resetAll();
    for (const mat of this.clonedMaterials) {
      mat.dispose();
    }
    this.clonedMaterials.length = 0;
  }
}
