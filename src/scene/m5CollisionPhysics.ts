import { M5DriveState } from './m5DrivePhysics';
import { M5_DIMS } from './m5Specs';

export type ColliderMaterial =
  | 'wood'
  | 'stone'
  | 'barrier'
  | 'building'
  | 'metal'
  | 'rubber'
  | 'vehicle';

export type DamageSeverity = 'scuff' | 'minor' | 'moderate' | 'heavy' | 'severe';

export interface WorldCollider {
  id: string;
  kind: 'circle' | 'obb';
  x: number;
  z: number;
  radius?: number;
  halfW?: number;
  halfL?: number;
  yaw?: number;
  material: ColliderMaterial;
  envGroup?: 'always' | 'outdoor';
  dynamicIndex?: number;
  mass?: number;
  restitution?: number;
  friction?: number;
}

export interface DynamicVehicleState {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  angularVel: number;
  pitch: number;
  roll: number;
  halfW: number;
  halfL: number;
  mass: number;
  isCruising?: boolean;
  cruisePathIdx?: number;
  stunTimer: number;
}

export interface ImpactEvent {
  colliderId: string;
  material: ColliderMaterial;
  worldX: number;
  worldY: number;
  worldZ: number;
  normalX: number;
  normalZ: number;
  localX: number;
  localY: number;
  localZ: number;
  localInX: number;
  localInZ: number;
  impactSpeed: number;
  tangentialSpeed: number;
  impactEnergyKJ: number;
  intensity: number; // continuous [0.025 .. 1.0] derived from absorbed kinetic energy
  severity: DamageSeverity;
  damageDelta: number;
}

export interface CollisionStepResult {
  driveState: M5DriveState;
  impacts: ImpactEvent[];
  verticalBounceImpulse: number;
  maxImpactSpeed: number;
}

// Player vehicle OBB dimensions tightly matching Aurelia V8 GT-R (4.966m x 1.903m)
export const PLAYER_OBB_HALF_W = M5_DIMS.halfWidth - 0.015; // 0.9365m
export const PLAYER_OBB_HALF_L = M5_DIMS.halfLength - 0.025; // 2.458m
export const PLAYER_VEHICLE_MASS = 1855; // kg

const CELL_SIZE = 18;

export class ColliderSpatialGrid {
  private cells = new Map<number, WorldCollider[]>();
  private staticCount = 0;

  constructor(staticColliders: readonly WorldCollider[]) {
    for (const c of staticColliders) {
      if (c.dynamicIndex !== undefined) continue;
      this.insertCollider(c);
      this.staticCount++;
    }
  }

  private hashCell(cx: number, cz: number): number {
    return ((cx + 512) << 12) | (cz + 512);
  }

  private insertCollider(c: WorldCollider): void {
    let ext = c.radius ?? 1.0;
    if (c.kind === 'obb') {
      const hw = c.halfW ?? 1.0;
      const hl = c.halfL ?? 1.0;
      ext = Math.hypot(hw, hl);
    }
    const minCx = Math.floor((c.x - ext) / CELL_SIZE);
    const maxCx = Math.floor((c.x + ext) / CELL_SIZE);
    const minCz = Math.floor((c.z - ext) / CELL_SIZE);
    const maxCz = Math.floor((c.z + ext) / CELL_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = this.hashCell(cx, cz);
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = [];
          this.cells.set(key, bucket);
        }
        bucket.push(c);
      }
    }
  }

  public get size(): number {
    return this.staticCount;
  }

  /**
   * Spatial query into caller-provided `out` array (zero-GC when `out` and `seenIds` are reused).
   */
  public queryNearby(
    x: number,
    z: number,
    radius: number,
    out: WorldCollider[] = [],
    seenIds: Set<string> = new Set(),
  ): WorldCollider[] {
    out.length = 0;
    seenIds.clear();
    const minCx = Math.floor((x - radius) / CELL_SIZE);
    const maxCx = Math.floor((x + radius) / CELL_SIZE);
    const minCz = Math.floor((z - radius) / CELL_SIZE);
    const maxCz = Math.floor((z + radius) / CELL_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(this.hashCell(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            out.push(item);
          }
        }
      }
    }
    return out;
  }
}

interface ContactManifold {
  hit: boolean;
  // Minimum translation vector pushing car OUT of obstacle
  normalX: number;
  normalZ: number;
  penetration: number;
  // World contact point
  contactX: number;
  contactZ: number;
}

const _contact: ContactManifold = {
  hit: false,
  normalX: 0,
  normalZ: 0,
  penetration: 0,
  contactX: 0,
  contactZ: 0,
};

/**
 * Exact 2D OBB-vs-Circle contact test.
 * Car coordinate convention: heading = 0 -> forward (+Z) is (sinH, cosH), local +X is (cosH, -sinH).
 */
function testCarObbVsCircle(
  carX: number,
  carZ: number,
  sinH: number,
  cosH: number,
  carHalfW: number,
  carHalfL: number,
  circleX: number,
  circleZ: number,
  circleR: number,
  out: ContactManifold,
): boolean {
  const dx = circleX - carX;
  const dz = circleZ - carZ;

  // Project obstacle center into car's local frame
  // localX axis = (cosH, -sinH), localZ axis = (sinH, cosH)
  const localCx = dx * cosH - dz * sinH;
  const localCz = dx * sinH + dz * cosH;

  // Slightly chamfered bumper corners for realistic rounded automotive nose/tail edges
  const cornerMargin = 0.08;
  const clampedX = Math.max(-carHalfW, Math.min(carHalfW, localCx));
  const clampedZ = Math.max(-carHalfL, Math.min(carHalfL, localCz));

  // Corner chamfer shrink when near both X and Z extremes
  let effX = clampedX;
  let effZ = clampedZ;
  if (Math.abs(localCx) > carHalfW - cornerMargin && Math.abs(localCz) > carHalfL - cornerMargin) {
    const ox = Math.abs(localCx) - (carHalfW - cornerMargin);
    const oz = Math.abs(localCz) - (carHalfL - cornerMargin);
    const d = Math.hypot(ox, oz);
    if (d > cornerMargin) {
      effX = Math.sign(localCx) * (carHalfW - cornerMargin + (ox / d) * cornerMargin);
      effZ = Math.sign(localCz) * (carHalfL - cornerMargin + (oz / d) * cornerMargin);
    }
  }

  const diffLocalX = localCx - effX;
  const diffLocalZ = localCz - effZ;
  const distSq = diffLocalX * diffLocalX + diffLocalZ * diffLocalZ;

  if (distSq >= circleR * circleR) {
    out.hit = false;
    return false;
  }

  let lnx = 0;
  let lnz = 0;
  let pen = 0;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    // Normal points from obstacle TOWARD car = -(circle - closest)
    lnx = -diffLocalX / dist;
    lnz = -diffLocalZ / dist;
    pen = circleR - dist;
  } else {
    // Circle center is inside OBB; push out along shortest axis
    const penX = carHalfW - Math.abs(localCx);
    const penZ = carHalfL - Math.abs(localCz);
    if (penX < penZ) {
      lnx = localCx >= 0 ? -1 : 1;
      lnz = 0;
      pen = penX + circleR;
    } else {
      lnx = 0;
      lnz = localCz >= 0 ? -1 : 1;
      pen = penZ + circleR;
    }
  }

  // Transform local normal & closest point back to world
  out.hit = true;
  out.normalX = lnx * cosH + lnz * sinH;
  out.normalZ = -lnx * sinH + lnz * cosH;
  out.penetration = pen;
  out.contactX = carX + effX * cosH + effZ * sinH;
  out.contactZ = carZ - effX * sinH + effZ * cosH;
  return true;
}

const _axesX = [0, 0, 0, 0];
const _axesZ = [0, 0, 0, 0];

/**
 * Exact 2D Separating Axis Theorem (SAT) OBB-vs-OBB contact test.
 */
function testCarObbVsObb(
  carX: number,
  carZ: number,
  carSin: number,
  carCos: number,
  carHalfW: number,
  carHalfL: number,
  boxX: number,
  boxZ: number,
  boxYaw: number,
  boxHalfW: number,
  boxHalfL: number,
  out: ContactManifold,
): boolean {
  const bSin = Math.sin(boxYaw);
  const bCos = Math.cos(boxYaw);

  // Axis 0: car local +X, Axis 1: car local +Z, Axis 2: box local +X, Axis 3: box local +Z
  _axesX[0] = carCos;
  _axesZ[0] = -carSin;
  _axesX[1] = carSin;
  _axesZ[1] = carCos;
  _axesX[2] = bCos;
  _axesZ[2] = -bSin;
  _axesX[3] = bSin;
  _axesZ[3] = bCos;

  const dx = carX - boxX;
  const dz = carZ - boxZ;

  let minOverlap = Infinity;
  let bestAxisIdx = 0;
  let bestSign = 1;

  for (let i = 0; i < 4; i++) {
    const ax = _axesX[i];
    const az = _axesZ[i];

    const rA =
      carHalfW * Math.abs(ax * _axesX[0] + az * _axesZ[0]) +
      carHalfL * Math.abs(ax * _axesX[1] + az * _axesZ[1]);
    const rB =
      boxHalfW * Math.abs(ax * _axesX[2] + az * _axesZ[2]) +
      boxHalfL * Math.abs(ax * _axesX[3] + az * _axesZ[3]);

    const centerProj = dx * ax + dz * az;
    const overlap = rA + rB - Math.abs(centerProj);
    if (overlap <= 0) {
      out.hit = false;
      return false;
    }

    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestAxisIdx = i;
      bestSign = centerProj >= 0 ? 1 : -1;
    }
  }

  // Normal points from box TOWARD car
  const nx = _axesX[bestAxisIdx] * bestSign;
  const nz = _axesZ[bestAxisIdx] * bestSign;

  // Compute exact contact point on the overlapping region between the two OBBs:
  // 1) Clamp box center into car OBB local frame
  const bRelToCarX = -dx * _axesX[0] - dz * _axesZ[0];
  const bRelToCarZ = -dx * _axesX[1] - dz * _axesZ[1];
  const pCarLocalX = Math.max(-carHalfW, Math.min(carHalfW, bRelToCarX));
  const pCarLocalZ = Math.max(-carHalfL, Math.min(carHalfL, bRelToCarZ));
  const pCarWorldX = carX + pCarLocalX * _axesX[0] + pCarLocalZ * _axesX[1];
  const pCarWorldZ = carZ + pCarLocalX * _axesZ[0] + pCarLocalZ * _axesZ[1];

  // 2) Clamp car center into box OBB local frame
  const cRelToBoxX = dx * _axesX[2] + dz * _axesZ[2];
  const cRelToBoxZ = dx * _axesX[3] + dz * _axesZ[3];
  const pBoxLocalX = Math.max(-boxHalfW, Math.min(boxHalfW, cRelToBoxX));
  const pBoxLocalZ = Math.max(-boxHalfL, Math.min(boxHalfL, cRelToBoxZ));
  const pBoxWorldX = boxX + pBoxLocalX * _axesX[2] + pBoxLocalZ * _axesX[3];
  const pBoxWorldZ = boxZ + pBoxLocalX * _axesZ[2] + pBoxLocalZ * _axesZ[3];

  let contactX: number;
  let contactZ: number;
  if (bestAxisIdx < 2) {
    // Support vertex on box if sharply angled, or midpoint of clamped face overlap if parallel
    const nDotB0 = nx * _axesX[2] + nz * _axesZ[2];
    const nDotB1 = nx * _axesX[3] + nz * _axesZ[3];
    if (Math.abs(nDotB0) < 0.96 && Math.abs(nDotB1) < 0.96) {
      const bSignX = nDotB0 >= 0 ? 1 : -1;
      const bSignZ = nDotB1 >= 0 ? 1 : -1;
      contactX = boxX + bSignX * boxHalfW * _axesX[2] + bSignZ * boxHalfL * _axesX[3];
      contactZ = boxZ + bSignX * boxHalfW * _axesZ[2] + bSignZ * boxHalfL * _axesZ[3];
    } else {
      contactX = 0.5 * (pCarWorldX + pBoxWorldX);
      contactZ = 0.5 * (pCarWorldZ + pBoxWorldZ);
    }
  } else {
    const nDotC0 = -(nx * _axesX[0] + nz * _axesZ[0]);
    const nDotC1 = -(nx * _axesX[1] + nz * _axesZ[1]);
    if (Math.abs(nDotC0) < 0.96 && Math.abs(nDotC1) < 0.96) {
      const cSignX = nDotC0 >= 0 ? 1 : -1;
      const cSignZ = nDotC1 >= 0 ? 1 : -1;
      contactX = carX + cSignX * carHalfW * _axesX[0] + cSignZ * carHalfL * _axesX[1];
      contactZ = carZ + cSignX * carHalfW * _axesZ[0] + cSignZ * carHalfL * _axesZ[1];
    } else {
      contactX = 0.5 * (pCarWorldX + pBoxWorldX);
      contactZ = 0.5 * (pCarWorldZ + pBoxWorldZ);
    }
  }

  // Clamp contact point inside car OBB bounds so localized damage always maps cleanly onto the car surface
  const relX = contactX - carX;
  const relZ = contactZ - carZ;
  let lX = relX * carCos - relZ * carSin;
  let lZ = relX * carSin + relZ * carCos;
  lX = Math.max(-carHalfW, Math.min(carHalfW, lX));
  lZ = Math.max(-carHalfL, Math.min(carHalfL, lZ));

  out.hit = true;
  out.normalX = nx;
  out.normalZ = nz;
  out.penetration = minOverlap;
  out.contactX = carX + lX * carCos + lZ * carSin;
  out.contactZ = carZ - lX * carSin + lZ * carCos;
  return true;
}

export function classifyImpactSeverity(impactEnergyKJ: number): DamageSeverity {
  if (impactEnergyKJ < 9) return 'scuff';
  if (impactEnergyKJ < 52) return 'minor';
  if (impactEnergyKJ < 220) return 'moderate';
  if (impactEnergyKJ < 560) return 'heavy';
  return 'severe';
}

function getMaterialPhysicsParams(material: ColliderMaterial): {
  restitution: number;
  friction: number;
  stiffness: number;
  effectiveMass: number;
} {
  switch (material) {
    case 'rubber':
      // High-cushion tire stacks absorb impact energy and deform softly
      return { restitution: 0.28, friction: 0.42, stiffness: 0.36, effectiveMass: 1200 };
    case 'metal':
      // Light roadside bollards and fence posts yield slightly rather than acting like solid cliff walls
      return { restitution: 0.16, friction: 0.25, stiffness: 0.68, effectiveMass: 2400 };
    case 'barrier':
      // Highway steel guardrails & concrete jersey barriers deflect along glancing angles
      return { restitution: 0.14, friction: 0.22, stiffness: 0.80, effectiveMass: 12000 };
    case 'vehicle':
      // Another car shares momentum transfer via true reduced mass (overridden by dynVeh.mass)
      return { restitution: 0.18, friction: 0.28, stiffness: 0.88, effectiveMass: 1680 };
    case 'wood':
      // Rigid tree trunks localize energy strongly at higher speeds
      return { restitution: 0.10, friction: 0.36, stiffness: 0.94, effectiveMass: 24000 };
    case 'stone':
    case 'building':
    default:
      // Solid boulders and reinforced concrete buildings are immovable rigid bodies
      return { restitution: 0.08, friction: 0.38, stiffness: 1.05, effectiveMass: Infinity };
  }
}

function computeImpactEnergyAndDamage(
  closingSpeed: number,
  tangentialSpeed: number,
  material: ColliderMaterial,
  otherMassOverride?: number,
): {
  impactEnergyKJ: number;
  intensity: number;
  severity: DamageSeverity;
  damageDelta: number;
} {
  const params = getMaterialPhysicsParams(material);
  const obsMass = otherMassOverride ?? params.effectiveMass;
  // Effective reduced-mass ratio: hitting a movable vehicle absorbs ~half the energy of hitting an immovable wall
  const massRatio = Number.isFinite(obsMass) ? obsMass / (PLAYER_VEHICLE_MASS + obsMass) : 1.0;

  // True kinetic energy absorbed by player chassis (kJ) = 0.5 * m_eff * v_close^2 * stiffness / 1000
  const normalEnergyKJ =
    (0.5 * PLAYER_VEHICLE_MASS * massRatio * closingSpeed * closingSpeed * params.stiffness) / 1000;
  // High-speed side scrapes add a modest surface friction term (never catastrophic structural energy)
  const scrapeEnergyKJ = Math.min(24, (tangentialSpeed * tangentialSpeed * params.friction) / 18);
  const impactEnergyKJ = normalEnergyKJ + scrapeEnergyKJ * 0.25;

  const severity = classifyImpactSeverity(impactEnergyKJ);
  // Smooth continuous intensity curve [0.025 .. 1.0] — small touches stay tiny, severe crashes scale high
  const intensity = Math.min(1.0, Math.max(0.025, Math.pow(impactEnergyKJ / 680, 0.58)));
  const damageDelta = Math.min(0.82, Math.max(0.008, Math.pow(intensity, 1.18) * 0.80));

  return { impactEnergyKJ, intensity, severity, damageDelta };
}

// Pre-allocated scratch buffers for zero-GC per-frame collision checks
const _nearbyScratch: WorldCollider[] = [];
const _seenIdScratch = new Set<string>();

/**
 * Resolve all solid world & dynamic-vehicle collisions for the player car in one substep.
 * Does NOT alter normal acceleration/steering curves when not colliding.
 */
export function resolveVehicleCollisions(
  driveState: M5DriveState,
  grid: ColliderSpatialGrid,
  dynamicVehicles: DynamicVehicleState[],
  isOutdoorEnv: boolean,
): CollisionStepResult {
  let x = driveState.x;
  let z = driveState.z;
  let heading = driveState.heading;
  let speed = driveState.speed;
  let lateralVelocity = driveState.lateralVelocity;
  let pitch = driveState.pitch;
  let roll = driveState.roll;

  const impacts: ImpactEvent[] = [];
  let verticalBounceImpulse = 0;
  let maxImpactSpeed = 0;

  // Query static nearby colliders around player OBB bounding circle (~3.2m)
  grid.queryNearby(x, z, 3.6, _nearbyScratch, _seenIdScratch);

  // Two relaxation passes keep the car cleanly outside corner junctions without jitter
  for (let pass = 0; pass < 2; pass++) {
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);

    // Build combined candidate count: static nearby + dynamic vehicles
    const staticLen = _nearbyScratch.length;
    const totalCandidates = staticLen + dynamicVehicles.length;

    for (let idx = 0; idx < totalCandidates; idx++) {
      let colId: string;
      let material: ColliderMaterial;
      let dynVeh: DynamicVehicleState | null = null;
      let hit = false;

      if (idx < staticLen) {
        const c = _nearbyScratch[idx];
        if (c.envGroup === 'outdoor' && !isOutdoorEnv) continue;
        colId = c.id;
        material = c.material;

        if (c.kind === 'circle') {
          hit = testCarObbVsCircle(
            x,
            z,
            sinH,
            cosH,
            PLAYER_OBB_HALF_W,
            PLAYER_OBB_HALF_L,
            c.x,
            c.z,
            c.radius ?? 0.35,
            _contact,
          );
        } else {
          hit = testCarObbVsObb(
            x,
            z,
            sinH,
            cosH,
            PLAYER_OBB_HALF_W,
            PLAYER_OBB_HALF_L,
            c.x,
            c.z,
            c.yaw ?? 0,
            c.halfW ?? 1,
            c.halfL ?? 1,
            _contact,
          );
        }
      } else {
        const dv = dynamicVehicles[idx - staticLen];
        dynVeh = dv;
        colId = dv.id;
        material = 'vehicle';
        hit = testCarObbVsObb(
          x,
          z,
          sinH,
          cosH,
          PLAYER_OBB_HALF_W,
          PLAYER_OBB_HALF_L,
          dv.x,
          dv.z,
          dv.heading,
          dv.halfW,
          dv.halfL,
          _contact,
        );
      }

      if (!hit || _contact.penetration <= 0.0005) continue;

      const nx = _contact.normalX;
      const nz = _contact.normalZ;
      const pen = _contact.penetration;

      // 1. Positional de-penetration (push car cleanly out; split mass ratio if hitting dynamic vehicle)
      if (dynVeh) {
        const totalMass = PLAYER_VEHICLE_MASS + dynVeh.mass;
        const playerShare = dynVeh.mass / totalMass;
        const otherShare = PLAYER_VEHICLE_MASS / totalMass;
        const sep = pen + 0.005;
        x += nx * sep * playerShare;
        z += nz * sep * playerShare;
        dynVeh.x -= nx * sep * otherShare;
        dynVeh.z -= nz * sep * otherShare;
      } else {
        const sep = pen + 0.005;
        x += nx * sep;
        z += nz * sep;
      }

      // 2. Compute car world velocity vector & relative velocity along contact normal
      // forward = (sinH, cosH), lateralDir = (-cosH, sinH) [matching m5DrivePhysics integration]
      const fwdX = sinH;
      const fwdZ = cosH;
      const latX = -cosH;
      const latZ = sinH;

      const vx = fwdX * speed + latX * lateralVelocity;
      const vz = fwdZ * speed + latZ * lateralVelocity;

      const otherVx = dynVeh ? dynVeh.vx : 0;
      const otherVz = dynVeh ? dynVeh.vz : 0;

      const relVx = vx - otherVx;
      const relVz = vz - otherVz;

      // vn < 0 means moving INTO obstacle (since normal points out of obstacle toward car)
      const vn = relVx * nx + relVz * nz;
      const tx = -nz;
      const tz = nx;
      const vt = relVx * tx + relVz * tz;

      // Contact point in car-local frame
      const relCx = _contact.contactX - x;
      const relCz = _contact.contactZ - z;
      const localX = Math.max(-PLAYER_OBB_HALF_W, Math.min(PLAYER_OBB_HALF_W, relCx * cosH - relCz * sinH));
      const localZ = Math.max(-PLAYER_OBB_HALF_L, Math.min(PLAYER_OBB_HALF_L, relCx * sinH + relCz * cosH));
      // Inward direction into car body in car-local coordinates
      const localInX = -(nx * cosH - nz * sinH);
      const localInZ = -(nx * sinH + nz * cosH);

      if (vn < -0.05) {
        const closingSpeed = -vn;
        const params = getMaterialPhysicsParams(material);
        // Very low bounce at high speed because steel chassis absorbs energy via crumpling
        const speedDampRest = Math.max(0.04, params.restitution - Math.min(0.08, closingSpeed * 0.002));

        const invMassA = 1 / PLAYER_VEHICLE_MASS;
        const invMassB = dynVeh ? 1 / dynVeh.mass : 0;
        const jN = ((1 + speedDampRest) * closingSpeed) / (invMassA + invMassB);

        // Tangential Coulomb-clamped scraping friction
        const maxJt = params.friction * jN;
        const desiredJt = -vt / (invMassA + invMassB);
        const jT = Math.max(-maxJt, Math.min(maxJt, desiredJt));

        const impX = jN * nx + jT * tx;
        const impZ = jN * nz + jT * tz;

        const nextVx = vx + impX * invMassA;
        const nextVz = vz + impZ * invMassA;

        if (dynVeh) {
          dynVeh.vx -= impX * invMassB;
          dynVeh.vz -= impZ * invMassB;
          dynVeh.stunTimer = Math.max(dynVeh.stunTimer, 3.2);
          // Torque impulse on hit vehicle
          const oRelX = _contact.contactX - dynVeh.x;
          const oRelZ = _contact.contactZ - dynVeh.z;
          const oCross = oRelX * (-impZ) - oRelZ * (-impX);
          dynVeh.angularVel = Math.max(-1.8, Math.min(1.8, dynVeh.angularVel + oCross * 0.00018));
          // Suspension jolt on struck vehicle
          const oFwdX = Math.sin(dynVeh.heading);
          const oFwdZ = Math.cos(dynVeh.heading);
          const oHitFwd = (-impX * oFwdX - impZ * oFwdZ) * invMassB;
          dynVeh.pitch = Math.max(-0.05, Math.min(0.05, dynVeh.pitch - oHitFwd * 0.003));
        }

        // Re-project post-crash velocity into car (speed, lateralVelocity)
        speed = nextVx * fwdX + nextVz * fwdZ;
        lateralVelocity = nextVx * latX + nextVz * latZ;

        // Controlled yaw kick from off-center corner collisions (bounded to avoid crazy helicopter spins)
        const rWorldX = _contact.contactX - x;
        const rWorldZ = _contact.contactZ - z;
        // 2D torque tau = r_x * F_z - r_z * F_x (note +heading rotates +Z toward +X, so sign matches right-hand rule around +Y: cross(r, F).y = rZ*Fx - rX*Fz)
        const torqueY = rWorldZ * impX - rWorldX * impZ;
        const yawDelta = Math.max(-0.14, Math.min(0.14, torqueY * 0.00000145));
        heading += yawDelta;

        // Realistic chassis pitch & roll weight-transfer kick on collision
        const localImpForward = impX * fwdX + impZ * fwdZ;
        const localImpRight = impX * (cosH) + impZ * (-sinH);
        pitch = Math.max(-0.065, Math.min(0.065, pitch - localImpForward * invMassA * 0.0038));
        roll = Math.max(-0.075, Math.min(0.075, roll - localImpRight * invMassA * 0.0044));
        verticalBounceImpulse = Math.max(verticalBounceImpulse, Math.min(0.55, closingSpeed * 0.018));

        if (closingSpeed > 0.65) {
          if (closingSpeed > maxImpactSpeed) {
            maxImpactSpeed = closingSpeed;
          }
          const metrics = computeImpactEnergyAndDamage(
            closingSpeed,
            Math.abs(vt),
            material,
            dynVeh ? dynVeh.mass : undefined,
          );

          // Estimate realistic impact height on chassis (bumpers ~0.46m, doors ~0.58m, rocks ~0.38m)
          const contactY =
            Math.abs(localZ) > 1.75
              ? 0.45
              : material === 'stone'
                ? 0.36
                : 0.56;

          impacts.push({
            colliderId: colId,
            material,
            worldX: _contact.contactX,
            worldY: contactY,
            worldZ: _contact.contactZ,
            normalX: nx,
            normalZ: nz,
            localX,
            localY: contactY,
            localZ,
            localInX,
            localInZ,
            impactSpeed: closingSpeed,
            tangentialSpeed: Math.abs(vt),
            impactEnergyKJ: metrics.impactEnergyKJ,
            intensity: metrics.intensity,
            severity: metrics.severity,
            damageDelta: metrics.damageDelta,
          });
        }
      } else if (Math.abs(vt) > 4.5 && pen > 0.015) {
        // High-speed continuous side scrape along a barrier/wall -> light paint scuff
        const frictionSlow = 1 - Math.min(0.08, getMaterialPhysicsParams(material).friction * 0.04);
        speed *= frictionSlow;
        const scrapeSpeed = Math.abs(vt);
        const scrapeEnergyKJ = Math.min(18, (scrapeSpeed * scrapeSpeed) / 36);
        const scrapeIntensity = Math.min(0.14, Math.max(0.03, Math.pow(scrapeEnergyKJ / 680, 0.58)));
        impacts.push({
          colliderId: colId,
          material,
          worldX: _contact.contactX,
          worldY: 0.48,
          worldZ: _contact.contactZ,
          normalX: nx,
          normalZ: nz,
          localX,
          localY: 0.48,
          localZ,
          localInX,
          localInZ,
          impactSpeed: 1.4,
          tangentialSpeed: scrapeSpeed,
          impactEnergyKJ: scrapeEnergyKJ,
          intensity: scrapeIntensity,
          severity: 'scuff',
          damageDelta: 0.012,
        });
      }
    }
  }

  // Strict finite-value guard so collision resolution can NEVER inject NaN into vehicle or camera transforms
  if (!Number.isFinite(x)) x = driveState.x;
  if (!Number.isFinite(z)) z = driveState.z;
  if (!Number.isFinite(heading)) heading = driveState.heading;
  if (!Number.isFinite(speed)) speed = 0;
  if (!Number.isFinite(lateralVelocity)) lateralVelocity = 0;
  if (!Number.isFinite(pitch)) pitch = 0;
  if (!Number.isFinite(roll)) roll = 0;

  if (impacts.length === 0 && x === driveState.x && z === driveState.z) {
    return {
      driveState,
      impacts,
      verticalBounceImpulse: 0,
      maxImpactSpeed: 0,
    };
  }

  return {
    driveState: {
      ...driveState,
      x,
      z,
      heading,
      speed,
      lateralVelocity,
      pitch,
      roll,
    },
    impacts,
    verticalBounceImpulse,
    maxImpactSpeed,
  };
}
