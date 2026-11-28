import { M5_DIMS } from './m5Specs';

export type DriveCameraMode = 'cockpit' | 'chase' | 'low' | 'hood' | 'orbit';

export interface M5DriveInput {
  throttle: boolean;
  brake: boolean;
  steerLeft: boolean;
  steerRight: boolean;
  handbrake: boolean;
}

export interface M5DriveState {
  x: number;
  z: number;
  heading: number; // radians, 0 = facing +Z
  speed: number; // m/s (positive = forward, negative = reverse)
  lateralVelocity: number; // m/s subtle drift slip
  steerInput: number; // normalized progressive steering input [-1, 1]
  steerInputVelocity: number; // rate of change of steerInput (1/s)
  steerAngle: number; // radians (positive = turning left / +X in car frame)
  wheelSpin: number; // cumulative radians
  pitch: number; // chassis suspension pitch (rad)
  roll: number; // chassis suspension roll (rad)
  gear: string; // 'P' | 'R' | 'N' | '1'..'8'
  gearIndex: number; // active forward gear index 0..7
  shiftTimer: number; // remaining normalized dual-clutch shift blend [0, 1]
  throttleLoad: number; // smoothed engine throttle load [0, 1]
  rpm: number; // 0..7200
  fuelLevel: number; // 0.0..1.0 (86% initial tank)
  isBraking: boolean;
  isReversing: boolean;
}

import type { DamageDriveConsequences } from './m5VehicleDamage';

export interface M5DriveTelemetry {
  speedKmh: number;
  gear: string;
  rpm: number;
  rpmRatio: number;
  fuelLevel: number;
  isBraking: boolean;
  isReversing: boolean;
  damagePercent?: number;
  damageSeverity?: 'none' | 'scuff' | 'minor' | 'moderate' | 'heavy' | 'severe';
  engineHealth?: number;
  engineBroken?: boolean;
}

export const WORLD_DRIVE_RADIUS = 195;
export const DEFAULT_STEERING_SENSITIVITY = 1.0;
export const MIN_STEERING_SENSITIVITY = 0.35;
export const MAX_STEERING_SENSITIVITY = 2.0;

export function clampSteeringSensitivity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_STEERING_SENSITIVITY;
  return Math.max(MIN_STEERING_SENSITIVITY, Math.min(MAX_STEERING_SENSITIVITY, value));
}

// 8-speed Apex dual-clutch transmission gear ratios & speed bands (m/s)
const FORWARD_GEARS: ReadonlyArray<{
  up: number;
  down: number;
  drive: number;
  topRef: number;
}> = [
  { up: 14.2, down: 0.0, drive: 12.2, topRef: 14.8 }, // 1st: 0 - 51 km/h
  { up: 22.8, down: 9.8, drive: 11.1, topRef: 23.6 }, // 2nd: 35 - 82 km/h
  { up: 32.0, down: 17.0, drive: 10.0, topRef: 33.0 }, // 3rd: 61 - 115 km/h
  { up: 41.5, down: 25.0, drive: 8.9, topRef: 42.8 }, // 4th: 90 - 149 km/h
  { up: 50.8, down: 34.0, drive: 7.7, topRef: 52.2 }, // 5th: 122 - 183 km/h
  { up: 59.0, down: 43.0, drive: 6.5, topRef: 60.8 }, // 6th: 155 - 212 km/h
  { up: 65.8, down: 50.8, drive: 5.4, topRef: 67.8 }, // 7th: 183 - 237 km/h
  { up: 99.0, down: 58.0, drive: 4.35, topRef: 75.0 }, // 8th: 209 - 259 km/h
];
const MAX_FORWARD_SPEED = 72.0; // ~259 km/h
const MAX_REVERSE_SPEED = 14.5; // ~52 km/h
const MAX_STEER_ANGLE = 0.50; // ~28.6 deg full lock
const SHIFT_DURATION_SEC = 0.10; // crisp 100ms dual-clutch shift

export function createInitialDriveState(): M5DriveState {
  return {
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    lateralVelocity: 0,
    steerInput: 0,
    steerInputVelocity: 0,
    steerAngle: 0,
    wheelSpin: 0,
    pitch: 0,
    roll: 0,
    gear: 'N',
    gearIndex: 0,
    shiftTimer: 0,
    throttleLoad: 0,
    rpm: 820,
    fuelLevel: 0.86,
    isBraking: false,
    isReversing: false,
  };
}

export function extractDriveTelemetry(state: M5DriveState): M5DriveTelemetry {
  const speedKmh = Math.round(Math.abs(state.speed) * 3.6);
  const rpmRatio = Math.max(0, Math.min(1, (state.rpm - 800) / (7200 - 800)));
  return {
    speedKmh,
    gear: state.gear,
    rpm: Math.round(state.rpm),
    rpmRatio,
    fuelLevel: state.fuelLevel,
    isBraking: state.isBraking,
    isReversing: state.isReversing,
  };
}

function expDamp(current: number, target: number, lambda: number, dt: number): number {
  const factor = 1 - Math.exp(-lambda * dt);
  return current + (target - current) * factor;
}

/**
 * Pure, deterministic step function for Aurelia V8 GT-R vehicle dynamics.
 * Coordinate convention: heading = 0 faces +Z; positive heading turns left (+X).
 */
export function stepM5DrivePhysics(
  state: M5DriveState,
  input: M5DriveInput,
  rawDt: number,
  engineRunning = true,
  steeringSensitivity = DEFAULT_STEERING_SENSITIVITY,
  damageConsequences?: DamageDriveConsequences,
): M5DriveState {
  const dt = Math.min(0.05, Math.max(0.001, rawDt));

  const speedAbs = Math.abs(state.speed);
  const forwardDir = state.speed >= -0.05 ? 1 : -1;
  const effectiveEngineRunning = engineRunning && !(damageConsequences?.engineBroken ?? false);
  const dmgPowerScale = damageConsequences?.powerScale ?? 1.0;
  const dmgSteerPull = damageConsequences?.steeringPull ?? 0.0;
  const dmgDragPenalty = damageConsequences?.dragPenalty ?? 0.0;
  const dmgWobble = damageConsequences?.wobbleAmp ?? 0.0;

  // 1. Progressive, speed-sensitive steering with smooth acceleration/deceleration & self-centering
  const sens = clampSteeringSensitivity(steeringSensitivity);
  const speedLockFactor = 1 / (1 + speedAbs * 0.045 + speedAbs * speedAbs * 0.00018);
  const speedRateFactor = 1 / (1 + speedAbs * 0.015);
  const rawSteerInput = (input.steerLeft ? 1 : 0) - (input.steerRight ? 1 : 0);

  const curSteerInput = state.steerInput ?? 0;
  const curSteerVel = state.steerInputVelocity ?? 0;

  let desiredSteerVel = 0;
  let velAccelLambda = 16.5;

  if (rawSteerInput !== 0) {
    const err = rawSteerInput - curSteerInput;
    const isCounterSteer = curSteerInput * rawSteerInput < -0.01;
    if (isCounterSteer) {
      // Responsive counter-steering back across center
      const counterSpeed = (2.6 + 1.8 * sens) * speedRateFactor;
      desiredSteerVel = Math.sign(err) * Math.min(counterSpeed, Math.abs(err) * 5.5);
      velAccelLambda = 20.0;
    } else {
      const absIn = Math.abs(curSteerInput);
      const remaining = Math.max(0, 1 - absIn);
      // Responsive initial bite for short taps, progressively ramping as held, soft-cushioning near full lock
      const baseSpeed = (0.62 + 0.55 * sens) * speedRateFactor;
      const maxSweepSpeed = (1.35 + 1.15 * sens) * speedRateFactor;
      const rampProgress = Math.min(1, absIn / 0.45);
      const smoothRamp = rampProgress * rampProgress * (3 - 2 * rampProgress);
      const sweepSpeed = baseSpeed + (maxSweepSpeed - baseSpeed) * smoothRamp;
      const endCushion = remaining < 0.3 ? Math.pow(remaining / 0.3, 0.85) : 1;
      desiredSteerVel = rawSteerInput * sweepSpeed * endCushion;
      velAccelLambda = (14.0 + 6.0 * sens) * (0.78 + 0.22 * speedRateFactor);
    }
  } else {
    // Smooth self-centering return toward straight when no steering key is pressed
    const returnRate = (3.1 + 1.5 * Math.min(1, speedAbs / 15)) * (0.72 + 0.28 * sens);
    desiredSteerVel = -curSteerInput * returnRate;
    velAccelLambda = 16.5;
  }

  let nextSteerVel = expDamp(curSteerVel, desiredSteerVel, velAccelLambda, dt);
  let nextSteerInput = curSteerInput + nextSteerVel * dt;
  if (nextSteerInput >= 1) {
    nextSteerInput = 1;
    nextSteerVel = Math.min(0, nextSteerVel);
  } else if (nextSteerInput <= -1) {
    nextSteerInput = -1;
    nextSteerVel = Math.max(0, nextSteerVel);
  }
  if (rawSteerInput === 0 && Math.abs(nextSteerInput) < 0.001 && Math.abs(nextSteerVel) < 0.005) {
    nextSteerInput = 0;
    nextSteerVel = 0;
  }

  const pullTerm = dmgSteerPull * Math.min(1, speedAbs / 12);
  const wobbleTerm =
    dmgWobble > 0 && speedAbs > 4
      ? Math.sin(state.wheelSpin * 0.7) * dmgWobble * Math.min(1, speedAbs / 24)
      : 0;
  const targetSteer = nextSteerInput * MAX_STEER_ANGLE * speedLockFactor + pullTerm + wobbleTerm;
  const steerAngle = expDamp(state.steerAngle, targetSteer, 32.0, dt);

  // 2. 8-Speed Dual-Clutch Gearbox, Smooth Throttle Spool-Up, Per-Gear Torque, Braking & Natural Coasting
  let gearIdx = Math.max(0, Math.min(FORWARD_GEARS.length - 1, state.gearIndex ?? 0));
  let shiftTimer = Math.max(0, (state.shiftTimer ?? 0) - dt / SHIFT_DURATION_SEC);

  const forwardActive = effectiveEngineRunning && state.speed >= -0.05 && !input.handbrake;
  if (!effectiveEngineRunning || state.speed < -0.15) {
    gearIdx = 0;
    shiftTimer = 0;
  } else if (forwardActive && shiftTimer <= 0) {
    if (gearIdx < FORWARD_GEARS.length - 1 && state.speed >= FORWARD_GEARS[gearIdx].up) {
      gearIdx++;
      shiftTimer = 1.0;
    } else if (gearIdx > 0 && state.speed <= FORWARD_GEARS[gearIdx].down) {
      gearIdx--;
      shiftTimer = 1.0;
    }
  }

  const targetThrottleLoad =
    effectiveEngineRunning && input.throttle && !input.brake && !input.handbrake && state.speed >= -0.5
      ? 1.0
      : 0.0;
  const throttleLoad = expDamp(
    state.throttleLoad ?? 0,
    targetThrottleLoad,
    targetThrottleLoad > 0 ? 9.0 : 12.0,
    dt,
  );

  // Twin-turbo V8 torque factor across current engine RPM band
  const activeGear = FORWARD_GEARS[gearIdx];
  const curRpmNorm = Math.max(0, Math.min(1, ((state.rpm ?? 820) - 820) / (7200 - 820)));
  const rpmTorqueFactor =
    curRpmNorm < 0.22
      ? 0.78 + (curRpmNorm / 0.22) * 0.22
      : curRpmNorm < 0.84
        ? 1.0
        : 1.0 - ((curRpmNorm - 0.84) / 0.16) * 0.10;
  // Brief, smooth dual-clutch torque handoff during shifts without sudden speed jumps
  const shiftBlend = shiftTimer > 0 ? 1 - 0.28 * Math.sin(shiftTimer * Math.PI) : 1.0;

  let accel = 0;
  let isBraking = false;
  let isReversing = false;

  if (input.handbrake || !effectiveEngineRunning) {
    if (input.handbrake || input.brake) {
      isBraking = true;
    }
    if (speedAbs > 0.25) {
      accel = -Math.sign(state.speed) * (input.handbrake || input.brake ? 22.0 : 4.2);
    }
  } else if (input.throttle && !input.brake) {
    if (state.speed < -0.5) {
      // Braking out of reverse before accelerating forward
      accel = 24.0;
      isBraking = true;
    } else {
      // Smooth per-gear V8 acceleration: strong in lower gears, tapering smoothly into top speed
      accel = throttleLoad * activeGear.drive * rpmTorqueFactor * shiftBlend * dmgPowerScale;
    }
  } else if (input.brake && !input.throttle) {
    if (state.speed > 0.6) {
      // Distinct, powerful carbon-ceramic braking deceleration
      accel = -25.5;
      isBraking = true;
    } else {
      // Smooth reverse gear acceleration
      const revNorm = Math.min(1, Math.abs(state.speed) / MAX_REVERSE_SPEED);
      accel = -6.8 * (1 - 0.5 * revNorm);
      isReversing = true;
    }
  } else if (input.throttle && input.brake) {
    isBraking = true;
    if (speedAbs > 0.2) {
      accel = -Math.sign(state.speed) * 23.0;
    }
  }

  // Realistic rolling resistance, aerodynamic drag (v^2), and gentle off-throttle engine braking
  const rollingResist = speedAbs > 0.04 ? Math.sign(state.speed) * (0.15 + dmgDragPenalty) : 0;
  const aeroDrag = Math.sign(state.speed) * 0.0004 * speedAbs * speedAbs;
  const isCoastingForward =
    effectiveEngineRunning && !input.throttle && !input.brake && !input.handbrake && state.speed > 0.1;
  const engineDrag = isCoastingForward
    ? (0.016 + 0.004 * ((FORWARD_GEARS.length - 1 - gearIdx) / (FORWARD_GEARS.length - 1))) *
      state.speed
    : 0.004 * state.speed;

  let nextSpeed = state.speed + (accel - rollingResist - aeroDrag - engineDrag) * dt;

  // Clean zero-snap when coasting/braking to a standstill
  if ((!input.throttle || !effectiveEngineRunning) && !input.brake && Math.abs(nextSpeed) < 0.08) {
    nextSpeed = 0;
  }
  if ((input.handbrake || !effectiveEngineRunning) && Math.abs(nextSpeed) < 0.28) {
    nextSpeed = 0;
  }

  nextSpeed = Math.max(-MAX_REVERSE_SPEED, Math.min(MAX_FORWARD_SPEED, nextSpeed));

  if (nextSpeed < -0.15) {
    isReversing = true;
  }

  // 3. Bicycle Ackermann yaw dynamics + controllable AWD slight drift slip
  const wheelbase = M5_DIMS.wheelbase;
  const gripFactor = input.handbrake ? 0.58 : 1.0;
  const yawRate =
    Math.abs(nextSpeed) > 0.04
      ? (nextSpeed / wheelbase) * Math.tan(steerAngle) * (input.handbrake ? 1.38 : 1.0)
      : 0;

  const nextHeading = state.heading + yawRate * dt;

  // Subtle lateral drift velocity on aggressive handbrake turns
  const targetLat = input.handbrake
    ? -Math.sin(steerAngle) * nextSpeed * 0.28
    : -yawRate * 0.14 * forwardDir;
  const nextLateral = expDamp(state.lateralVelocity, targetLat, gripFactor * 6.5, dt);

  // 4. Integrate world position (+Z forward at heading = 0)
  const sinH = Math.sin(nextHeading);
  const cosH = Math.cos(nextHeading);
  let nextX = state.x + (sinH * nextSpeed - cosH * nextLateral) * dt;
  let nextZ = state.z + (cosH * nextSpeed + sinH * nextLateral) * dt;

  // Soft circular proving-ground boundary containment
  const distFromCenter = Math.hypot(nextX, nextZ);
  if (distFromCenter > WORLD_DRIVE_RADIUS) {
    const scale = WORLD_DRIVE_RADIUS / distFromCenter;
    nextX *= scale;
    nextZ *= scale;
    nextSpeed *= 0.82;
  }

  // 5. Accurate wheel rotation & suspension weight transfer (pitch + roll)
  const wheelSpin = state.wheelSpin + (nextSpeed * dt) / M5_DIMS.wheelRadius;

  const effectiveLongAccel = (nextSpeed - state.speed) / dt;
  const targetPitch = Math.max(-0.024, Math.min(0.028, -effectiveLongAccel * 0.0012));
  const nextPitch = expDamp(state.pitch, targetPitch, 9.0, dt);

  const lateralAccel = nextSpeed * yawRate;
  const targetRoll = Math.max(-0.036, Math.min(0.036, lateralAccel * 0.0022));
  const nextRoll = expDamp(state.roll, targetRoll, 9.0, dt);

  // 6. Coupled Gear Display, Realistic Engine RPM Sawtooth & Fuel Consumption
  let gear = effectiveEngineRunning ? 'N' : 'P';
  let targetRpm = effectiveEngineRunning ? 820 : 0;

  if (effectiveEngineRunning) {
    if (nextSpeed < -0.15) {
      gear = 'R';
      const revRatio = Math.min(1, Math.abs(nextSpeed) / MAX_REVERSE_SPEED);
      targetRpm = 1050 + revRatio * 3400;
    } else if (nextSpeed > 0.15 || input.throttle) {
      gear = String(gearIdx + 1);
      const mechRpm = 820 + (Math.max(0, nextSpeed) / activeGear.topRef) * (7000 - 820);
      const launchSlip =
        gearIdx === 0 && nextSpeed < 4.5
          ? (1 - Math.max(0, nextSpeed) / 4.5) * 1400 * throttleLoad
          : 0;
      targetRpm = Math.min(7200, Math.max(820, mechRpm + launchSlip));
    }
  }

  const rpmRate = shiftTimer > 0 ? 24.0 : 14.0;
  const nextRpm = expDamp(state.rpm, Math.min(7200, targetRpm), rpmRate, dt);

  const fuelBurn =
    effectiveEngineRunning && (input.throttle || Math.abs(nextSpeed) > 0.5)
      ? (0.00004 + (input.throttle ? 0.00018 : 0.00004)) * dt
      : 0;
  const nextFuel = Math.max(0.08, (state.fuelLevel ?? 0.86) - fuelBurn);

  return {
    x: nextX,
    z: nextZ,
    heading: nextHeading,
    speed: nextSpeed,
    lateralVelocity: nextLateral,
    steerInput: nextSteerInput,
    steerInputVelocity: nextSteerVel,
    steerAngle,
    wheelSpin,
    pitch: nextPitch,
    roll: nextRoll,
    gear,
    gearIndex: gearIdx,
    shiftTimer,
    throttleLoad,
    rpm: nextRpm,
    fuelLevel: nextFuel,
    isBraking,
    isReversing,
  };
}
