import * as THREE from 'three';
import { DamageSeverity, ImpactEvent } from './m5CollisionPhysics';

export interface VehicleDamageState {
  frontLeft: number;
  frontCenter: number;
  frontRight: number;
  leftSide: number;
  rightSide: number;
  rearLeft: number;
  rearCenter: number;
  rearRight: number;
  wheelFL: number;
  wheelFR: number;
  wheelRL: number;
  wheelRR: number;
  overallDamage: number;
  severity: 'none' | DamageSeverity;
  impactCount: number;
  significantCrashCount: number;
  engineHealth: number; // 1.0 = healthy, 0.0 = destroyed / seized
  engineBroken: boolean; // true once repeated or extreme crashes kill the car
  lastImpactSeverity: 'none' | DamageSeverity;
}

export interface DamageDriveConsequences {
  powerScale: number;
  steeringPull: number;
  dragPenalty: number;
  wobbleAmp: number;
  engineBroken: boolean;
  engineHealth: number;
  rattleIntensity: number; // 0..1 mechanical rattle & misfire intensity
}

export const MAX_CRASHES_BEFORE_BREAKDOWN = 7;

export function createInitialDamageState(): VehicleDamageState {
  return {
    frontLeft: 0,
    frontCenter: 0,
    frontRight: 0,
    leftSide: 0,
    rightSide: 0,
    rearLeft: 0,
    rearCenter: 0,
    rearRight: 0,
    wheelFL: 0,
    wheelFR: 0,
    wheelRL: 0,
    wheelRR: 0,
    overallDamage: 0,
    severity: 'none',
    impactCount: 0,
    significantCrashCount: 0,
    engineHealth: 1.0,
    engineBroken: false,
    lastImpactSeverity: 'none',
  };
}

function accumulateZone(current: number, add: number): number {
  if (add <= 0) return current;
  // Diminishing saturation toward 1.0 so repeated collisions progressively worsen damage without resetting
  return Math.min(1.0, current + add * (1.0 - current * 0.42));
}

/**
 * Pure monotonic damage accumulator: maps exact car-local impact coordinates (localX, localZ)
 * to localized front, side, rear, wheel/suspension zones, and progressive engine/drivetrain health.
 * Crashing too many times (or taking repeated heavy front impacts) destroys the engine so the car cannot run.
 */
export function applyImpactToDamageState(
  state: VehicleDamageState,
  impact: ImpactEvent,
): VehicleDamageState {
  const d = impact.damageDelta;
  const lx = impact.localX;
  const lz = impact.localZ;

  // Coordinate note: +Z = Front, -Z = Rear, +X = Left (driver side), -X = Right (passenger side)
  let frontLeft = state.frontLeft;
  let frontCenter = state.frontCenter;
  let frontRight = state.frontRight;
  let leftSide = state.leftSide;
  let rightSide = state.rightSide;
  let rearLeft = state.rearLeft;
  let rearCenter = state.rearCenter;
  let rearRight = state.rearRight;
  let wheelFL = state.wheelFL;
  let wheelFR = state.wheelFR;
  let wheelRL = state.wheelRL;
  let wheelRR = state.wheelRR;

  if (lz > 1.25) {
    // Frontal zone
    if (lx > 0.34) {
      frontLeft = accumulateZone(frontLeft, d * 1.15);
      frontCenter = accumulateZone(frontCenter, d * 0.45);
    } else if (lx < -0.34) {
      frontRight = accumulateZone(frontRight, d * 1.15);
      frontCenter = accumulateZone(frontCenter, d * 0.45);
    } else {
      frontCenter = accumulateZone(frontCenter, d * 1.15);
      frontLeft = accumulateZone(frontLeft, d * 0.45);
      frontRight = accumulateZone(frontRight, d * 0.45);
    }
    if (lz < 2.15 && Math.abs(lx) > 0.45) {
      if (lx > 0) wheelFL = accumulateZone(wheelFL, d * 0.85);
      else wheelFR = accumulateZone(wheelFR, d * 0.85);
    }
  } else if (lz < -1.25) {
    // Rear zone
    if (lx > 0.34) {
      rearLeft = accumulateZone(rearLeft, d * 1.15);
      rearCenter = accumulateZone(rearCenter, d * 0.45);
    } else if (lx < -0.34) {
      rearRight = accumulateZone(rearRight, d * 1.15);
      rearCenter = accumulateZone(rearCenter, d * 0.45);
    } else {
      rearCenter = accumulateZone(rearCenter, d * 1.15);
      rearLeft = accumulateZone(rearLeft, d * 0.45);
      rearRight = accumulateZone(rearRight, d * 0.45);
    }
    if (lz > -2.15 && Math.abs(lx) > 0.45) {
      if (lx > 0) wheelRL = accumulateZone(wheelRL, d * 0.85);
      else wheelRR = accumulateZone(wheelRR, d * 0.85);
    }
  } else {
    // Side flanks (doors & rocker/wheel arches)
    if (lx >= 0) {
      leftSide = accumulateZone(leftSide, d * 1.12);
      if (lz > 0.65) wheelFL = accumulateZone(wheelFL, d * 0.90);
      else if (lz < -0.65) wheelRL = accumulateZone(wheelRL, d * 0.90);
    } else {
      rightSide = accumulateZone(rightSide, d * 1.12);
      if (lz > 0.65) wheelFR = accumulateZone(wheelFR, d * 0.90);
      else if (lz < -0.65) wheelRR = accumulateZone(wheelRR, d * 0.90);
    }
  }

  const maxZone = Math.max(
    frontLeft,
    frontCenter,
    frontRight,
    leftSide,
    rightSide,
    rearLeft,
    rearCenter,
    rearRight,
  );
  const avgZone =
    (frontLeft +
      frontCenter +
      frontRight +
      leftSide +
      rightSide +
      rearLeft +
      rearCenter +
      rearRight) /
    8;
  // Weighted so a localized hit affects overall damage proportionally without turning the whole car 100% totaled on one corner bump
  const overallDamage = Math.min(1.0, Math.max(state.overallDamage, maxZone * 0.44 + avgZone * 0.60));

  const severity: VehicleDamageState['severity'] =
    overallDamage < 0.004
      ? 'none'
      : overallDamage < 0.03
        ? 'scuff'
        : overallDamage < 0.11
          ? 'minor'
          : overallDamage < 0.26
            ? 'moderate'
            : overallDamage < 0.44
              ? 'heavy'
              : 'severe';

  // Progressive mechanical engine & drivetrain fatigue:
  // Tiny low-speed scuffs cause ZERO mechanical degradation, while repeated real crashes wear down
  // and eventually break the engine/radiator/mounts so the car stalls and cannot run until repaired.
  const isSignificantCrash = impact.severity !== 'scuff' && d >= 0.025;
  const significantCrashCount = state.significantCrashCount + (isSignificantCrash ? 1 : 0);

  let engineHealth = state.engineHealth;
  if (isSignificantCrash) {
    const isFrontHit = lz > 1.05;
    const baseMechWear = isFrontHit
      ? d * 0.88 +
        (impact.severity === 'severe'
          ? 0.22
          : impact.severity === 'heavy'
            ? 0.13
            : impact.severity === 'moderate'
              ? 0.075
              : 0.035)
      : d * 0.48 +
        (impact.severity === 'severe'
          ? 0.14
          : impact.severity === 'heavy'
            ? 0.09
            : impact.severity === 'moderate'
              ? 0.055
              : 0.025);
    // Repeated impacts compound fatigue on already stressed engine mounts & cooling lines
    const fatigueMult = 1.0 + Math.max(0, significantCrashCount - 2) * 0.15;
    engineHealth = Math.max(0, engineHealth - baseMechWear * fatigueMult);
  }

  const engineBroken =
    state.engineBroken ||
    engineHealth <= 0.04 ||
    significantCrashCount >= MAX_CRASHES_BEFORE_BREAKDOWN ||
    overallDamage >= 0.78;

  if (engineBroken) {
    engineHealth = 0;
  }

  return {
    frontLeft,
    frontCenter,
    frontRight,
    leftSide,
    rightSide,
    rearLeft,
    rearCenter,
    rearRight,
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    overallDamage,
    severity,
    impactCount: state.impactCount + 1,
    significantCrashCount,
    engineHealth,
    engineBroken,
    lastImpactSeverity: impact.severity,
  };
}

/**
 * Compute proportional driving & handling consequences from accumulated damage.
 * Very small scuffs and light minor impacts remain purely cosmetic (zero performance loss).
 * Once the engine breaks after repeated or catastrophic crashes, power drops to 0 and car cannot run.
 */
export function computeDamageDriveConsequences(
  state: VehicleDamageState,
): DamageDriveConsequences {
  const maxFrontWheel = Math.max(state.wheelFL, state.wheelFR);
  const frontDamage = Math.max(state.frontCenter, (state.frontLeft + state.frontRight) * 0.5);
  const rattleIntensity = state.engineBroken
    ? 1.0
    : state.engineHealth < 0.78
      ? Math.min(1.0, (0.78 - state.engineHealth) / 0.74)
      : 0;

  if (state.engineBroken) {
    const wheelDiff = state.wheelFL - state.wheelFR;
    const steeringPull =
      Math.abs(wheelDiff) > 0.22 ? (Math.abs(wheelDiff) - 0.22) * Math.sign(wheelDiff) * 0.048 : 0;
    const avgWheelDmg = (state.wheelFL + state.wheelFR + state.wheelRL + state.wheelRR) * 0.25;
    const dragPenalty = 0.85 + (avgWheelDmg > 0.26 ? (avgWheelDmg - 0.26) * 0.58 : 0);
    const wobbleAmp = maxFrontWheel > 0.36 ? (maxFrontWheel - 0.36) * 0.015 : 0;
    return {
      powerScale: 0,
      steeringPull,
      dragPenalty,
      wobbleAmp,
      engineBroken: true,
      engineHealth: 0,
      rattleIntensity: 1.0,
    };
  }

  if (state.overallDamage < 0.16 && maxFrontWheel < 0.32 && frontDamage < 0.34 && state.engineHealth > 0.78) {
    return {
      powerScale: 1,
      steeringPull: 0,
      dragPenalty: 0,
      wobbleAmp: 0,
      engineBroken: false,
      engineHealth: state.engineHealth,
      rattleIntensity,
    };
  }

  // Heavy/Severe front & overall structural damage progressively limits peak power as engine wears down
  const powerFrac = Math.max(
    0,
    (Math.max(state.overallDamage, frontDamage * 0.72, 1 - state.engineHealth) - 0.16) / 0.84,
  );
  const powerScale = Math.max(0.45, 1.0 - powerFrac * 0.52);

  // Bent front suspension control arm pulls steering subtly toward the more damaged side (+X left vs -X right)
  const wheelDiff = state.wheelFL - state.wheelFR;
  const steeringPull = Math.abs(wheelDiff) > 0.22 ? (Math.abs(wheelDiff) - 0.22) * Math.sign(wheelDiff) * 0.048 : 0;

  // Damaged wheel arches/tires/alignment add subtle rolling drag
  const avgWheelDmg = (state.wheelFL + state.wheelFR + state.wheelRL + state.wheelRR) * 0.25;
  const dragPenalty = avgWheelDmg > 0.26 ? (avgWheelDmg - 0.26) * 0.58 : 0;

  // High-speed steering/chassis vibration from bent wheel rims
  const wobbleAmp = maxFrontWheel > 0.36 ? (maxFrontWheel - 0.36) * 0.015 : 0;

  return {
    powerScale,
    steeringPull,
    dragPenalty,
    wobbleAmp,
    engineBroken: false,
    engineHealth: state.engineHealth,
    rattleIntensity,
  };
}

interface DeformableBufferEntry {
  ownerMesh: THREE.Object3D;
  geometry: THREE.BufferGeometry;
  sharedGeometries: THREE.BufferGeometry[];
  posAttr: THREE.BufferAttribute;
  normAttr: THREE.BufferAttribute | null;
  damageAttr: THREE.BufferAttribute;
  restPositions: Float32Array;
  restNormals: Float32Array | null;
  cumulativeDeform: Float32Array;
  meshToChassis: THREE.Matrix4;
  chassisToMesh: THREE.Matrix4;
  maxDepth: number;
  allowCrumple: boolean;
}

const _vMesh = new THREE.Vector3();
const _vChassis = new THREE.Vector3();
const _dispChassis = new THREE.Vector3();
const _dispMesh = new THREE.Vector3();
const _invChassisRot = new THREE.Matrix4();
const _nA = new THREE.Vector3();
const _nB = new THREE.Vector3();
const _nC = new THREE.Vector3();
const _nCB = new THREE.Vector3();
const _nAB = new THREE.Vector3();

/**
 * Recompute smooth vertex normals across ALL geometries sharing a position/normal buffer
 * (e.g. M5_MainChassis + M5_LeftDoorOuterSkin + M5_RightDoorOuterSkin) and fall back to restNormals
 * for any degenerate/unreferenced vertex so ZERO (0,0,0) or NaN normals can ever reach UnrealBloomPass.
 */
function recomputeSafeNormals(entry: DeformableBufferEntry): void {
  const normAttr = entry.normAttr;
  if (!normAttr) return;
  const posAttr = entry.posAttr;
  const normArr = normAttr.array as Float32Array;
  normArr.fill(0);

  const accumulateTri = (a: number, b: number, c: number) => {
    _nA.fromBufferAttribute(posAttr, a);
    _nB.fromBufferAttribute(posAttr, b);
    _nC.fromBufferAttribute(posAttr, c);
    _nCB.subVectors(_nC, _nB);
    _nAB.subVectors(_nA, _nB);
    _nCB.cross(_nAB);
    const nx = _nCB.x;
    const ny = _nCB.y;
    const nz = _nCB.z;
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
    const ia = a * 3;
    const ib = b * 3;
    const ic = c * 3;
    normArr[ia] += nx;
    normArr[ia + 1] += ny;
    normArr[ia + 2] += nz;
    normArr[ib] += nx;
    normArr[ib + 1] += ny;
    normArr[ib + 2] += nz;
    normArr[ic] += nx;
    normArr[ic + 1] += ny;
    normArr[ic + 2] += nz;
  };

  for (let gIdx = 0; gIdx < entry.sharedGeometries.length; gIdx++) {
    const geo = entry.sharedGeometries[gIdx];
    const index = geo.getIndex();
    if (index) {
      for (let i = 0; i + 2 < index.count; i += 3) {
        accumulateTri(index.getX(i), index.getX(i + 1), index.getX(i + 2));
      }
    } else {
      for (let i = 0; i + 2 < posAttr.count; i += 3) {
        accumulateTri(i, i + 1, i + 2);
      }
    }
  }

  const rest = entry.restNormals;
  for (let i = 0; i < posAttr.count; i++) {
    const i3 = i * 3;
    const nx = normArr[i3];
    const ny = normArr[i3 + 1];
    const nz = normArr[i3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6 && Number.isFinite(len)) {
      const inv = 1 / len;
      normArr[i3] = nx * inv;
      normArr[i3 + 1] = ny * inv;
      normArr[i3 + 2] = nz * inv;
    } else if (rest) {
      const rx = rest[i3];
      const ry = rest[i3 + 1];
      const rz = rest[i3 + 2];
      const rLen = Math.hypot(rx, ry, rz);
      if (rLen > 1e-6 && Number.isFinite(rLen)) {
        const rInv = 1 / rLen;
        normArr[i3] = rx * rInv;
        normArr[i3 + 1] = ry * rInv;
        normArr[i3 + 2] = rz * rInv;
      } else {
        normArr[i3] = 0;
        normArr[i3 + 1] = 1;
        normArr[i3 + 2] = 0;
      }
    } else {
      normArr[i3] = 0;
      normArr[i3 + 1] = 1;
      normArr[i3 + 2] = 0;
    }
  }

  normAttr.needsUpdate = true;
}

/**
 * Ensures EVERY mesh in `root` using `bodyPaint` or `glossBlack` has an `aDamage` attribute
 * initialized to zeros so custom vertex/fragment damage shaders never trigger missing attribute warnings.
 */
export function ensureDamageAttributesOnCar(
  root: THREE.Object3D,
  deformableMaterials: Set<THREE.Material>,
): void {
  const sharedDamageByPosAttr = new Map<THREE.BufferAttribute, THREE.BufferAttribute>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = obj.material;
    const usesTaggedMat = Array.isArray(mat)
      ? mat.some((m) => deformableMaterials.has(m))
      : deformableMaterials.has(mat);
    const geo = obj.geometry;
    if (!(geo instanceof THREE.BufferGeometry)) return;
    const pos = geo.getAttribute('position');
    if (!(pos instanceof THREE.BufferAttribute)) return;
    if (!usesTaggedMat) return;

    const existing = geo.getAttribute('aDamage');
    if (existing instanceof THREE.BufferAttribute) {
      sharedDamageByPosAttr.set(pos, existing);
      return;
    }

    let sharedDmg = sharedDamageByPosAttr.get(pos);
    if (!sharedDmg) {
      sharedDmg = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
      sharedDamageByPosAttr.set(pos, sharedDmg);
    }
    geo.setAttribute('aDamage', sharedDmg);
  });
}

/**
 * Manages real-time localized 3D mesh crumpling, paint scratch attributes, panel sagging/misalignment,
 * wheel camber/toe skew, and lossless repair restoration on the Aurelia V8 GT-R.
 */
export class M5VehicleDamageVisualizer {
  private entries: DeformableBufferEntry[] = [];
  private chassisGroup: THREE.Group;
  private frontFascia: THREE.Object3D | null;
  private rearFascia: THREE.Object3D | null;
  private leftDoorContent: THREE.Object3D | null;
  private rightDoorContent: THREE.Object3D | null;
  private leftMirror: THREE.Object3D | null = null;
  private rightMirror: THREE.Object3D | null = null;
  private hoodPivot: THREE.Object3D | null = null;
  private trunkPivot: THREE.Object3D | null = null;
  private wheelCorners: Record<'FL' | 'FR' | 'RL' | 'RR', THREE.Object3D | null> = {
    FL: null,
    FR: null,
    RL: null,
    RR: null,
  };
  private leftDoorRestPos = new THREE.Vector3();
  private rightDoorRestPos = new THREE.Vector3();
  private leftMirrorRestPos = new THREE.Vector3();
  private rightMirrorRestPos = new THREE.Vector3();
  private hoodBuckleEuler = new THREE.Euler();
  private trunkBuckleEuler = new THREE.Euler();

  public getHoodBuckleEuler(): THREE.Euler {
    return this.hoodBuckleEuler;
  }

  public getTrunkBuckleEuler(): THREE.Euler {
    return this.trunkBuckleEuler;
  }

  private isAttachedToChassis(obj: THREE.Object3D | null): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === this.chassisGroup) return true;
      cur = cur.parent;
    }
    return false;
  }

  constructor(
    carRoot: THREE.Object3D,
    chassisGroup: THREE.Group,
    taggedMaterials: Set<THREE.Material>,
  ) {
    this.chassisGroup = chassisGroup;
    carRoot.updateMatrixWorld(true);

    ensureDamageAttributesOnCar(carRoot, taggedMaterials);

    this.frontFascia = chassisGroup.getObjectByName('M5_FrontFascia') ?? null;
    this.rearFascia = chassisGroup.getObjectByName('M5_RearFascia') ?? null;
    this.leftDoorContent = chassisGroup.getObjectByName('M5_LeftDoorContent') ?? null;
    this.rightDoorContent = chassisGroup.getObjectByName('M5_RightDoorContent') ?? null;
    this.leftMirror = chassisGroup.getObjectByName('M5_Mirror_L') ?? null;
    this.rightMirror = chassisGroup.getObjectByName('M5_Mirror_R') ?? null;
    this.hoodPivot = chassisGroup.getObjectByName('M5_HoodPivot') ?? null;
    this.trunkPivot = chassisGroup.getObjectByName('M5_TrunkPivot') ?? null;

    if (this.leftDoorContent) this.leftDoorRestPos.copy(this.leftDoorContent.position);
    if (this.rightDoorContent) this.rightDoorRestPos.copy(this.rightDoorContent.position);
    if (this.leftMirror) this.leftMirrorRestPos.copy(this.leftMirror.position);
    if (this.rightMirror) this.rightMirrorRestPos.copy(this.rightMirror.position);

    this.wheelCorners.FL = carRoot.getObjectByName('M5_Wheel_FL') ?? null;
    this.wheelCorners.FR = carRoot.getObjectByName('M5_Wheel_FR') ?? null;
    this.wheelCorners.RL = carRoot.getObjectByName('M5_Wheel_RL') ?? null;
    this.wheelCorners.RR = carRoot.getObjectByName('M5_Wheel_RR') ?? null;

    const entryByPosAttr = new Map<THREE.BufferAttribute, DeformableBufferEntry>();
    const chassisInvWorld = new THREE.Matrix4().copy(chassisGroup.matrixWorld).invert();

    // Exclude cabin interior, glass, and internal structural bays from exterior shell crumpling
    const isProtectedNode = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (
          cur.name === 'M5_Interior' ||
          cur.name === 'M5_WheelsAndBrakes' ||
          cur.name === 'M5_StructuralBays' ||
          cur.name === 'M5_EngineBay' ||
          cur.name === 'M5_HoodGasStruts' ||
          cur.name === 'M5_HoodUndersideDetail' ||
          cur.name === 'M5_TrunkUndersideDetail' ||
          cur.name === 'M5_TrunkCavity' ||
          cur.name === 'M5_FrontCrashBar' ||
          cur.name === 'M5_RearCrashBar' ||
          cur.name.includes('Glass') ||
          cur.name.includes('Windshield') ||
          cur.name.includes('Window') ||
          cur.name.includes('Lens')
        ) {
          return true;
        }
        cur = cur.parent;
      }
      return false;
    };

    chassisGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (isProtectedNode(obj)) return;

      const geo = obj.geometry;
      if (!(geo instanceof THREE.BufferGeometry)) return;
      const posAttr = geo.getAttribute('position');
      if (!(posAttr instanceof THREE.BufferAttribute)) return;

      // If another sub-mesh (e.g. articulated door outer skin) shares this position buffer,
      // register its geometry so safe normal recomputation updates EVERY shared triangle!
      const existingEntry = entryByPosAttr.get(posAttr);
      if (existingEntry) {
        if (!existingEntry.sharedGeometries.includes(geo)) {
          existingEntry.sharedGeometries.push(geo);
        }
        if (!geo.getAttribute('aDamage')) {
          geo.setAttribute('aDamage', existingEntry.damageAttr);
        }
        return;
      }

      let damageAttr = geo.getAttribute('aDamage') as THREE.BufferAttribute | undefined;
      if (!damageAttr) {
        damageAttr = new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2);
        geo.setAttribute('aDamage', damageAttr);
      }

      const normAttr = geo.getAttribute('normal');
      const typedNormAttr = normAttr instanceof THREE.BufferAttribute ? normAttr : null;
      const restNormals = typedNormAttr
        ? new Float32Array(typedNormAttr.array as Float32Array)
        : null;

      const meshToChassis = new THREE.Matrix4().multiplyMatrices(chassisInvWorld, obj.matrixWorld);
      const chassisToMesh = new THREE.Matrix4().copy(meshToChassis).invert();

      const entry: DeformableBufferEntry = {
        ownerMesh: obj,
        geometry: geo,
        sharedGeometries: [geo],
        posAttr,
        normAttr: typedNormAttr,
        damageAttr,
        restPositions: new Float32Array(posAttr.array as Float32Array),
        restNormals,
        cumulativeDeform: new Float32Array(posAttr.count),
        meshToChassis,
        chassisToMesh,
        maxDepth: 0.175,
        allowCrumple: true,
      };
      entryByPosAttr.set(posAttr, entry);
      this.entries.push(entry);
    });
  }

  /**
   * Apply localized 3D crumple deformation, paint scratch accumulation, and panel misalignment
   * scaled continuously by kinetic-energy impact intensity so gentle touches stay minor scratches.
   */
  public applyImpact(impact: ImpactEvent, damageState: VehicleDamageState): void {
    const intensity = Math.max(0.025, Math.min(1.0, impact.intensity ?? 0.25));

    // Smooth continuous scaling across 5 tiers:
    // - Very small scuff (intensity < 0.08): tiny surface clearcoat scratch ONLY, zero denting
    // - Light bump (0.08..0.22): small scratch + very subtle 1mm..14mm dent
    // - Moderate (0.22..0.52): noticeable scratch/primer + 1.4cm..5.6cm localized dent
    // - Heavy/Severe (0.52..1.0): deep gouges/bare metal + 5.6cm..16.2cm localized crumple
    let maxDent = 0;
    let radius = 0.24;
    let scratchStrength = 0.10;

    if (intensity < 0.08) {
      maxDent = 0;
      radius = 0.22 + intensity * 0.55;
      scratchStrength = 0.08 + intensity * 1.1;
    } else if (intensity < 0.22) {
      maxDent = (intensity - 0.07) * 0.095;
      radius = 0.26 + intensity * 0.55;
      scratchStrength = 0.14 + intensity * 0.85;
    } else if (intensity < 0.52) {
      maxDent = 0.014 + (intensity - 0.22) * 0.14;
      radius = 0.36 + (intensity - 0.22) * 0.65;
      scratchStrength = 0.32 + (intensity - 0.22) * 0.95;
    } else {
      maxDent = 0.056 + (intensity - 0.52) * 0.22;
      radius = 0.55 + (intensity - 0.52) * 0.56;
      scratchStrength = 0.60 + (intensity - 0.52) * 0.84;
    }

    const radiusSq = radius * radius;

    // Scrape elongation vector along tangential motion when grazing barriers/walls
    const scrapeLen = Math.min(0.55, impact.tangentialSpeed * 0.028);
    const dirLen = Math.hypot(impact.localInX, impact.localInZ) || 1;
    const inX = impact.localInX / dirLen;
    const inZ = impact.localInZ / dirLen;
    // Tangent perpendicular to inward vector in XZ plane
    const tanX = -inZ;
    const tanZ = inX;

    const ix = impact.localX;
    const iy = impact.localY;
    const iz = impact.localZ;

    for (let eIdx = 0; eIdx < this.entries.length; eIdx++) {
      const entry = this.entries[eIdx];
      // Do not deform parts that have already torn off into world space
      if (!this.isAttachedToChassis(entry.ownerMesh)) continue;
      const pos = entry.posAttr;
      const dmg = entry.damageAttr;
      const count = pos.count;
      let posModified = false;
      let dmgModified = false;

      _invChassisRot.copy(entry.chassisToMesh);
      _invChassisRot.setPosition(0, 0, 0);

      for (let i = 0; i < count; i++) {
        _vMesh.set(pos.getX(i), pos.getY(i), pos.getZ(i));
        _vChassis.copy(_vMesh).applyMatrix4(entry.meshToChassis);

        // Protect cockpit interior floor/seatwell zone from poking inward into passenger knees
        if (
          Math.abs(_vChassis.z) < 0.82 &&
          Math.abs(_vChassis.x) < 0.72 &&
          _vChassis.y > 0.22
        ) {
          continue;
        }

        const dx = _vChassis.x - ix;
        const dy = (_vChassis.y - iy) * 1.25;
        const dz = _vChassis.z - iz;

        // Stretch distance slightly along tangential scrape axis so side swipes leave realistic linear scrapes
        const tanProj = dx * tanX + dz * tanZ;
        const perpX = dx - tanProj * tanX;
        const perpZ = dz - tanProj * tanZ;
        const tanFactor = 1 / (1 + scrapeLen * 1.8);
        const effDistSq = perpX * perpX + perpZ * perpZ + (tanProj * tanFactor) ** 2 + dy * dy;

        if (effDistSq >= radiusSq) continue;

        const distRatio = Math.sqrt(effDistSq) / radius;
        const falloff = Math.pow(Math.cos(distRatio * Math.PI * 0.5), 1.65);

        // Scratch intensity accumulates independently even on gentle paint scuffs
        const curDentNorm = dmg.getX(i);
        const curScratch = dmg.getY(i);
        const addedScratch =
          falloff *
          scratchStrength *
          (0.72 + 0.28 * Math.abs(Math.sin(_vChassis.z * 22 + _vChassis.y * 34)));
        const nextScratch = Math.min(1.0, curScratch + addedScratch * (1 - curScratch * 0.35));

        if (entry.allowCrumple && maxDent > 0.0005) {
          const prevCum = entry.cumulativeDeform[i];
          // Cap total crumple depth cleanly (doors slightly shallower than front/rear crumple zones)
          const zoneMax = Math.abs(_vChassis.z) < 1.15 ? 0.11 : entry.maxDepth;
          const headroom = Math.max(0, zoneMax - prevCum);
          if (headroom > 0.0004) {
            // Subtle deterministic sheet-metal buckle ripple inside dent pocket
            const ripple =
              1.0 +
              0.22 *
                Math.sin(_vChassis.z * 28.0 + ix * 9.0) *
                Math.cos(_vChassis.y * 34.0 + _vChassis.x * 16.0);
            const dentAmount = Math.min(headroom, falloff * maxDent * ripple);
            if (dentAmount > 0.0003) {
              entry.cumulativeDeform[i] = prevCum + dentAmount;
              _dispChassis.set(
                inX * dentAmount,
                (Math.sin(_vChassis.z * 19.0) * 0.08 - 0.06) * dentAmount,
                inZ * dentAmount,
              );
              _dispMesh.copy(_dispChassis).applyMatrix4(_invChassisRot);
              pos.setXYZ(
                i,
                _vMesh.x + _dispMesh.x,
                _vMesh.y + _dispMesh.y,
                _vMesh.z + _dispMesh.z,
              );
              posModified = true;
            }
          }
        }

        const nextDentNorm = Math.min(1.0, Math.max(curDentNorm, entry.cumulativeDeform[i] / 0.14));
        if (nextScratch > curScratch + 0.001 || nextDentNorm > curDentNorm + 0.001) {
          dmg.setXY(i, nextDentNorm, nextScratch);
          dmgModified = true;
        }
      }

      if (posModified) {
        pos.needsUpdate = true;
        recomputeSafeNormals(entry);
      }
      if (dmgModified) {
        dmg.needsUpdate = true;
      }
    }

    this.applyPanelMisalignment(damageState);
  }

  /**
   * Apply cumulative physical panel sag, tilt, door misalignment, mirror droop & wheel camber skew.
   */
  public applyPanelMisalignment(damageState: VehicleDamageState): void {
    const frontDmg = Math.max(
      damageState.frontCenter,
      (damageState.frontLeft + damageState.frontRight) * 0.55,
    );
    if (this.frontFascia) {
      // Minor/scuff damage keeps fascia aligned; Moderate/Heavy/Severe sags and twists bumper/grille
      const sag = frontDmg > 0.22 ? (frontDmg - 0.22) / 0.78 : 0;
      const asym = damageState.frontLeft - damageState.frontRight;
      if (sag > 0) {
        this.frontFascia.position.set(asym * sag * 0.015, -sag * 0.032, -sag * 0.036);
        this.frontFascia.rotation.set(sag * 0.065, asym * sag * 0.04, asym * sag * 0.045);
      } else {
        this.frontFascia.position.set(0, 0, 0);
        this.frontFascia.rotation.set(0, 0, 0);
      }
    }

    const rearDmg = Math.max(
      damageState.rearCenter,
      (damageState.rearLeft + damageState.rearRight) * 0.55,
    );
    if (this.rearFascia) {
      const sag = rearDmg > 0.22 ? (rearDmg - 0.22) / 0.78 : 0;
      const asym = damageState.rearLeft - damageState.rearRight;
      if (sag > 0) {
        this.rearFascia.position.set(asym * sag * 0.014, -sag * 0.028, sag * 0.032);
        this.rearFascia.rotation.set(-sag * 0.055, -asym * sag * 0.035, asym * sag * 0.04);
      } else {
        this.rearFascia.position.set(0, 0, 0);
        this.rearFascia.rotation.set(0, 0, 0);
      }
    }

    if (this.hoodPivot && this.isAttachedToChassis(this.hoodPivot)) {
      const buckle = frontDmg > 0.28 ? (frontDmg - 0.28) / 0.72 : 0;
      const asym = damageState.frontLeft - damageState.frontRight;
      if (buckle > 0) {
        // Negative X rotation lifts the leading edge (+Z) of the hood upward & twists slightly
        this.hoodBuckleEuler.set(-buckle * 0.19, asym * buckle * 0.025, asym * buckle * 0.04);
      } else {
        this.hoodBuckleEuler.set(0, 0, 0);
      }
      this.hoodPivot.rotation.copy(this.hoodBuckleEuler);
    }

    if (this.trunkPivot && this.isAttachedToChassis(this.trunkPivot)) {
      const buckle = rearDmg > 0.28 ? (rearDmg - 0.28) / 0.72 : 0;
      const asym = damageState.rearLeft - damageState.rearRight;
      if (buckle > 0) {
        // Positive X rotation lifts the trailing edge (-Z) of the trunk lid upward
        this.trunkBuckleEuler.set(buckle * 0.20, -asym * buckle * 0.025, asym * buckle * 0.035);
      } else {
        this.trunkBuckleEuler.set(0, 0, 0);
      }
      this.trunkPivot.rotation.copy(this.trunkBuckleEuler);
    }

    if (this.leftDoorContent && this.isAttachedToChassis(this.leftDoorContent)) {
      const sag = damageState.leftSide > 0.35 ? (damageState.leftSide - 0.35) / 0.65 : 0;
      this.leftDoorContent.position.set(
        this.leftDoorRestPos.x - sag * 0.012,
        this.leftDoorRestPos.y - sag * 0.014,
        this.leftDoorRestPos.z,
      );
      this.leftDoorContent.rotation.set(sag * 0.025, sag * 0.02, -sag * 0.018);
    }
    if (this.rightDoorContent && this.isAttachedToChassis(this.rightDoorContent)) {
      const sag = damageState.rightSide > 0.35 ? (damageState.rightSide - 0.35) / 0.65 : 0;
      this.rightDoorContent.position.set(
        this.rightDoorRestPos.x + sag * 0.012,
        this.rightDoorRestPos.y - sag * 0.014,
        this.rightDoorRestPos.z,
      );
      this.rightDoorContent.rotation.set(sag * 0.025, -sag * 0.02, sag * 0.018);
    }

    if (this.leftMirror && this.isAttachedToChassis(this.leftMirror)) {
      const droop = damageState.leftSide > 0.28 ? (damageState.leftSide - 0.28) / 0.72 : 0;
      this.leftMirror.position.set(
        this.leftMirrorRestPos.x - droop * 0.018,
        this.leftMirrorRestPos.y - droop * 0.024,
        this.leftMirrorRestPos.z - droop * 0.012,
      );
      this.leftMirror.rotation.set(droop * 0.26, -droop * 0.22, -droop * 0.28);
    }
    if (this.rightMirror && this.isAttachedToChassis(this.rightMirror)) {
      const droop = damageState.rightSide > 0.28 ? (damageState.rightSide - 0.28) / 0.72 : 0;
      this.rightMirror.position.set(
        this.rightMirrorRestPos.x + droop * 0.018,
        this.rightMirrorRestPos.y - droop * 0.024,
        this.rightMirrorRestPos.z - droop * 0.012,
      );
      this.rightMirror.rotation.set(droop * 0.26, droop * 0.22, droop * 0.28);
    }

    // Bent suspension camber/toe misalignment on heavily struck wheel corners
    const applyWheelSkew = (corner: THREE.Object3D | null, dmg: number, sideSign: number) => {
      if (!corner) return;
      const bend = dmg > 0.28 ? (dmg - 0.28) / 0.72 : 0;
      corner.rotation.z = sideSign * bend * 0.11; // negative camber tilt inward at top
      corner.rotation.y = sideSign * bend * 0.07; // slight bent toe
    };
    applyWheelSkew(this.wheelCorners.FL, damageState.wheelFL, 1);
    applyWheelSkew(this.wheelCorners.FR, damageState.wheelFR, -1);
    applyWheelSkew(this.wheelCorners.RL, damageState.wheelRL, 1);
    applyWheelSkew(this.wheelCorners.RR, damageState.wheelRR, -1);
  }

  /**
   * Restore every deformed vertex, scratch attribute, panel alignment, and wheel geometry to factory pristine state.
   */
  public resetDamage(): void {
    for (const entry of this.entries) {
      const posArr = entry.posAttr.array as Float32Array;
      posArr.set(entry.restPositions);
      entry.posAttr.needsUpdate = true;

      if (entry.restNormals && entry.normAttr) {
        (entry.normAttr.array as Float32Array).set(entry.restNormals);
        entry.normAttr.needsUpdate = true;
      } else {
        recomputeSafeNormals(entry);
      }

      const dmgArr = entry.damageAttr.array as Float32Array;
      dmgArr.fill(0);
      entry.damageAttr.needsUpdate = true;
      entry.cumulativeDeform.fill(0);
    }

    if (this.frontFascia) {
      this.frontFascia.position.set(0, 0, 0);
      this.frontFascia.rotation.set(0, 0, 0);
    }
    if (this.rearFascia) {
      this.rearFascia.position.set(0, 0, 0);
      this.rearFascia.rotation.set(0, 0, 0);
    }
    this.hoodBuckleEuler.set(0, 0, 0);
    this.trunkBuckleEuler.set(0, 0, 0);
    if (this.hoodPivot) {
      this.hoodPivot.rotation.set(0, 0, 0);
    }
    if (this.trunkPivot) {
      this.trunkPivot.rotation.set(0, 0, 0);
    }
    if (this.leftDoorContent) {
      this.leftDoorContent.position.copy(this.leftDoorRestPos);
      this.leftDoorContent.rotation.set(0, 0, 0);
    }
    if (this.rightDoorContent) {
      this.rightDoorContent.position.copy(this.rightDoorRestPos);
      this.rightDoorContent.rotation.set(0, 0, 0);
    }
    if (this.leftMirror) {
      this.leftMirror.position.copy(this.leftMirrorRestPos);
      this.leftMirror.rotation.set(0, 0, 0);
    }
    if (this.rightMirror) {
      this.rightMirror.position.copy(this.rightMirrorRestPos);
      this.rightMirror.rotation.set(0, 0, 0);
    }
    for (const key of ['FL', 'FR', 'RL', 'RR'] as const) {
      const corner = this.wheelCorners[key];
      if (corner) {
        corner.rotation.set(0, 0, 0);
      }
    }
  }
}
