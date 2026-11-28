import {
  ColliderSpatialGrid,
  DynamicVehicleState,
  PLAYER_OBB_HALF_L,
  PLAYER_OBB_HALF_W,
  WorldCollider,
} from './m5CollisionPhysics';

export interface M5WalkInput {
  forward: boolean;
  backward: boolean;
  strafeLeft: boolean;
  strafeRight: boolean;
  sprint: boolean;
}

export interface M5WalkState {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  bobPhase: number;
  bobAmount: number;
  eyeHeight: number;
  isMoving: boolean;
  isSprinting: boolean;
}

export type WalkInteractionTarget =
  | 'hood'
  | 'trunk'
  | 'doorLeft'
  | 'doorRight'
  | 'enterCar';

export interface WalkInteractionPrompt {
  target: WalkInteractionTarget;
  label: string;
  secondaryLabel?: string;
  distance: number;
  canEnterCar: boolean;
}

export interface VehiclePanelStatus {
  leftDoorOpen: boolean;
  rightDoorOpen: boolean;
  hoodOpen: boolean;
  trunkOpen: boolean;
  leftDoorDetached?: boolean;
  rightDoorDetached?: boolean;
  hoodDetached?: boolean;
  trunkDetached?: boolean;
}

export const PLAYER_EYE_HEIGHT = 1.66;
export const PLAYER_WALK_RADIUS = 0.36;
export const PLAYER_WALK_SPEED = 2.85;
export const PLAYER_SPRINT_SPEED = 5.1;
export const PLAYER_PITCH_MIN = -1.25;
export const PLAYER_PITCH_MAX = 1.18;
const WORLD_WALK_BOUNDARY = 186;

const _nearbyWalkScratch: WorldCollider[] = [];
const _seenWalkScratch = new Set<string>();

/**
 * Resolve circle-vs-OBB pushout in XZ so the walking player glides smoothly around
 * the Aurelia V8 GT-R, parked/NPC vehicles, buildings, and fences without clipping inside.
 */
function pushCircleOutOfObb(
  px: number,
  pz: number,
  radius: number,
  ox: number,
  oz: number,
  yaw: number,
  halfW: number,
  halfL: number,
): [number, number] {
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const dx = px - ox;
  const dz = pz - oz;

  // Transform point into OBB local frame (+Z = forward, +X = left)
  const lx = dx * cosY - dz * sinY;
  const lz = dx * sinY + dz * cosY;

  const clampedX = Math.max(-halfW, Math.min(halfW, lx));
  const clampedZ = Math.max(-halfL, Math.min(halfL, lz));
  const diffX = lx - clampedX;
  const diffZ = lz - clampedZ;
  const distSq = diffX * diffX + diffZ * diffZ;

  if (distSq >= radius * radius) {
    return [px, pz];
  }

  let pushLocalX = 0;
  let pushLocalZ = 0;
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const pen = radius - dist;
    pushLocalX = (diffX / dist) * pen;
    pushLocalZ = (diffZ / dist) * pen;
  } else {
    // Inside OBB center: push out along nearest face
    const penX = halfW - Math.abs(lx) + radius;
    const penZ = halfL - Math.abs(lz) + radius;
    if (penX < penZ) {
      pushLocalX = (lx >= 0 ? 1 : -1) * penX;
    } else {
      pushLocalZ = (lz >= 0 ? 1 : -1) * penZ;
    }
  }

  // Transform push vector back to world XZ
  const pushWorldX = pushLocalX * cosY + pushLocalZ * sinY;
  const pushWorldZ = -pushLocalX * sinY + pushLocalZ * cosY;
  return [px + pushWorldX, pz + pushWorldZ];
}

function resolveWalkPositionCollisions(
  x: number,
  z: number,
  carX: number,
  carZ: number,
  carHeading: number,
  collisionGrid: ColliderSpatialGrid,
  dynamicVehicles: DynamicVehicleState[],
  isOutdoorEnv: boolean,
): [number, number] {
  let rx = x;
  let rz = z;

  // 2 passes resolve tight corners cleanly without oscillation
  for (let pass = 0; pass < 2; pass++) {
    // 1. Player's own car OBB (allows getting close to hood, trunk, and doors without clipping inside)
    [rx, rz] = pushCircleOutOfObb(
      rx,
      rz,
      PLAYER_WALK_RADIUS,
      carX,
      carZ,
      carHeading,
      PLAYER_OBB_HALF_W + 0.02,
      PLAYER_OBB_HALF_L + 0.02,
    );

    // 2. Dynamic NPC vehicles
    for (let i = 0; i < dynamicVehicles.length; i++) {
      const npc = dynamicVehicles[i];
      [rx, rz] = pushCircleOutOfObb(
        rx,
        rz,
        PLAYER_WALK_RADIUS,
        npc.x,
        npc.z,
        npc.heading,
        npc.halfW + 0.04,
        npc.halfL + 0.04,
      );
    }

    // 3. Static world colliders (trees, rocks, walls, fences, barriers)
    collisionGrid.queryNearby(rx, rz, 4.5, _nearbyWalkScratch, _seenWalkScratch);
    for (let i = 0; i < _nearbyWalkScratch.length; i++) {
      const col = _nearbyWalkScratch[i];
      if (col.envGroup === 'outdoor' && !isOutdoorEnv) continue;

      if (col.kind === 'circle') {
        const rSum = PLAYER_WALK_RADIUS + (col.radius ?? 0.35);
        const dx = rx - col.x;
        const dz = rz - col.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < rSum * rSum) {
          if (distSq > 1e-8) {
            const dist = Math.sqrt(distSq);
            const pen = rSum - dist;
            rx += (dx / dist) * pen;
            rz += (dz / dist) * pen;
          } else {
            rx += rSum;
          }
        }
      } else {
        [rx, rz] = pushCircleOutOfObb(
          rx,
          rz,
          PLAYER_WALK_RADIUS,
          col.x,
          col.z,
          col.yaw ?? 0,
          col.halfW ?? 1,
          col.halfL ?? 1,
        );
      }
    }
  }

  // Softly keep player within playable proving-ground boundary
  const rad = Math.hypot(rx, rz);
  if (rad > WORLD_WALK_BOUNDARY) {
    const s = WORLD_WALK_BOUNDARY / rad;
    rx *= s;
    rz *= s;
  }

  return [rx, rz];
}

/**
 * Compute a safe, unobstructed first-person standing spawn directly beside the driver door
 * (+X left side of car), facing toward the Aurelia V8 GT-R.
 */
export function createExitWalkState(
  carX: number,
  carZ: number,
  carHeading: number,
  collisionGrid: ColliderSpatialGrid,
  dynamicVehicles: DynamicVehicleState[],
  isOutdoorEnv: boolean,
): M5WalkState {
  const sinH = Math.sin(carHeading);
  const cosH = Math.cos(carHeading);

  // Preferred standing spot: just outside driver door (+X = +1.72m, +Z = +0.18m)
  const localX = 1.72;
  const localZ = 0.18;
  const rawX = carX + localX * cosH + localZ * sinH;
  const rawZ = carZ - localX * sinH + localZ * cosH;

  const [x, z] = resolveWalkPositionCollisions(
    rawX,
    rawZ,
    carX,
    carZ,
    carHeading,
    collisionGrid,
    dynamicVehicles,
    isOutdoorEnv,
  );

  // Aim player toward the front-left quarter of the car so hood & cabin are immediately visible
  const lookTargetX = carX + 0.55 * sinH;
  const lookTargetZ = carZ + 0.55 * cosH;
  const yaw = Math.atan2(lookTargetX - x, lookTargetZ - z);

  return {
    x,
    z,
    yaw,
    pitch: -0.14,
    vx: 0,
    vz: 0,
    bobPhase: 0,
    bobAmount: 0,
    eyeHeight: PLAYER_EYE_HEIGHT,
    isMoving: false,
    isSprinting: false,
  };
}

/**
 * Step first-person walking kinematics with responsive acceleration/stopping, natural head bob,
 * and smooth collision sliding against the vehicle and environment.
 */
export function stepM5WalkPhysics(
  prev: M5WalkState,
  input: M5WalkInput,
  dt: number,
  carX: number,
  carZ: number,
  carHeading: number,
  collisionGrid: ColliderSpatialGrid,
  dynamicVehicles: DynamicVehicleState[],
  isOutdoorEnv: boolean,
): M5WalkState {
  const stepDt = Math.max(0.001, Math.min(0.05, dt));

  const moveFwd = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  const moveStrafe = (input.strafeRight ? 1 : 0) - (input.strafeLeft ? 1 : 0);

  // Forward unit vector matching car/camera heading convention: (sin(yaw), cos(yaw))
  // Right unit vector in right-handed Y-up space: (-cos(yaw), sin(yaw))
  const sinY = Math.sin(prev.yaw);
  const cosY = Math.cos(prev.yaw);

  let wishX = sinY * moveFwd - cosY * moveStrafe;
  let wishZ = cosY * moveFwd + sinY * moveStrafe;
  const wishLen = Math.hypot(wishX, wishZ);
  const hasWish = wishLen > 0.01;
  const isSprinting = hasWish && input.sprint && moveFwd >= 0;
  const maxSpeed = isSprinting ? PLAYER_SPRINT_SPEED : PLAYER_WALK_SPEED;

  if (hasWish) {
    wishX = (wishX / wishLen) * maxSpeed;
    wishZ = (wishZ / wishLen) * maxSpeed;
  } else {
    wishX = 0;
    wishZ = 0;
  }

  // Smooth exponential acceleration & crisp stopping friction (zero floatiness)
  const accelRate = hasWish ? 13.5 : 16.0;
  const blend = 1 - Math.exp(-accelRate * stepDt);
  const nextVx = prev.vx + (wishX - prev.vx) * blend;
  const nextVz = prev.vz + (wishZ - prev.vz) * blend;

  const rawX = prev.x + nextVx * stepDt;
  const rawZ = prev.z + nextVz * stepDt;

  const [x, z] = resolveWalkPositionCollisions(
    rawX,
    rawZ,
    carX,
    carZ,
    carHeading,
    collisionGrid,
    dynamicVehicles,
    isOutdoorEnv,
  );

  // Project velocity along actual resolved displacement so colliding into a wall kills inward velocity
  const actualVx = (x - prev.x) / stepDt;
  const actualVz = (z - prev.z) / stepDt;
  const speed = Math.hypot(actualVx, actualVz);
  const isMoving = speed > 0.15;

  const bobFreq = isSprinting ? 11.4 : 8.4;
  const nextBobPhase = isMoving ? (prev.bobPhase + stepDt * bobFreq) % (Math.PI * 200) : prev.bobPhase;
  const targetBob = isMoving ? Math.min(1, speed / PLAYER_WALK_SPEED) : 0;
  const bobBlend = 1 - Math.exp(-10 * stepDt);
  const nextBobAmount = prev.bobAmount + (targetBob - prev.bobAmount) * bobBlend;

  return {
    x,
    z,
    yaw: prev.yaw,
    pitch: Math.max(PLAYER_PITCH_MIN, Math.min(PLAYER_PITCH_MAX, prev.pitch)),
    vx: Math.abs(actualVx) < 0.01 && !hasWish ? 0 : actualVx,
    vz: Math.abs(actualVz) < 0.01 && !hasWish ? 0 : actualVz,
    bobPhase: nextBobPhase,
    bobAmount: nextBobAmount,
    eyeHeight: PLAYER_EYE_HEIGHT,
    isMoving,
    isSprinting,
  };
}

/**
 * Evaluate contextual proximity & look-direction interaction around the Aurelia V8 GT-R
 * when walking on foot (Hood, Trunk, Driver Door / Enter Car, Passenger Door).
 */
export function evaluateWalkInteraction(
  walk: M5WalkState,
  carX: number,
  carZ: number,
  carHeading: number,
  panels: VehiclePanelStatus,
): WalkInteractionPrompt | null {
  const sinH = Math.sin(carHeading);
  const cosH = Math.cos(carHeading);

  // Player position in car-local coordinates (+Z front, +X driver left)
  const dx = walk.x - carX;
  const dz = walk.z - carZ;
  const lx = dx * cosH - dz * sinH;
  const lz = dx * sinH + dz * cosH;

  // Player horizontal look direction in car-local coordinates
  const lookWorldX = Math.sin(walk.yaw);
  const lookWorldZ = Math.cos(walk.yaw);
  const lookLx = lookWorldX * cosH - lookWorldZ * sinH;
  const lookLz = lookWorldX * sinH + lookWorldZ * cosH;

  // Anchor points for interactive vehicle zones in car-local XZ
  const candidates: Array<{
    target: WalkInteractionTarget;
    ax: number;
    az: number;
    maxDist: number;
    label: string;
    secondaryLabel?: string;
    canEnterCar: boolean;
    available: boolean;
  }> = [
    {
      target: 'hood',
      ax: 0,
      az: 2.28,
      maxDist: 2.35,
      label: panels.hoodOpen ? 'Close Hood (E)' : 'Open Hood (E)',
      secondaryLabel: 'Inspect Twin-Turbo V8',
      canEnterCar: false,
      available: !panels.hoodDetached,
    },
    {
      target: 'trunk',
      ax: 0,
      az: -2.35,
      maxDist: 2.35,
      label: panels.trunkOpen ? 'Close Trunk (E)' : 'Open Trunk (E)',
      secondaryLabel: 'Inspect Cargo Bay',
      canEnterCar: false,
      available: !panels.trunkDetached,
    },
    {
      target: 'doorLeft',
      ax: 0.96,
      az: 0.28,
      maxDist: 2.30,
      label: panels.leftDoorOpen ? 'Close Driver Door (E)' : 'Open Driver Door (E)',
      secondaryLabel: 'Enter Car (F)',
      canEnterCar: true,
      available: !panels.leftDoorDetached,
    },
    {
      target: 'doorRight',
      ax: -0.96,
      az: 0.28,
      maxDist: 2.25,
      label: panels.rightDoorOpen ? 'Close Passenger Door (E)' : 'Open Passenger Door (E)',
      secondaryLabel: 'Enter Car (F)',
      canEnterCar: true,
      available: !panels.rightDoorDetached,
    },
  ];

  // If driver door was detached in a crash, still allow entering the car cleanly from driver flank
  if (panels.leftDoorDetached) {
    candidates.push({
      target: 'enterCar',
      ax: 0.96,
      az: 0.28,
      maxDist: 2.30,
      label: 'Enter Car (F)',
      canEnterCar: true,
      available: true,
    });
  }

  let best: WalkInteractionPrompt | null = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    if (!c.available) continue;
    const toX = c.ax - lx;
    const toZ = c.az - lz;
    const dist = Math.hypot(toX, toZ);
    if (dist > c.maxDist) continue;

    // Favor the zone the player is both closest to and facing toward
    const invD = dist > 1e-4 ? 1 / dist : 1;
    const facingDot = (toX * lookLx + toZ * lookLz) * invD;
    // Ignore targets strictly behind the player unless very close (< 1.15m)
    if (facingDot < -0.15 && dist > 1.15) continue;

    const score = dist - facingDot * 0.65;
    if (score < bestScore) {
      bestScore = score;
      best = {
        target: c.target,
        label: c.label,
        secondaryLabel: c.secondaryLabel,
        distance: dist,
        canEnterCar: c.canEnterCar,
      };
    }
  }

  return best;
}
