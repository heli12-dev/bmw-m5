import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLD_DRIVE_RADIUS,
  createInitialDriveState,
  extractDriveTelemetry,
  stepM5DrivePhysics,
} from './m5DrivePhysics';

const NO_INPUT = {
  throttle: false,
  brake: false,
  steerLeft: false,
  steerRight: false,
  handbrake: false,
};

test('M5 accelerates forward along +Z, spins wheels, and upshifts through M Steptronic gears', () => {
  let state = createInitialDriveState();
  for (let i = 0; i < 120; i++) {
    state = stepM5DrivePhysics(state, { ...NO_INPUT, throttle: true }, 1 / 60);
  }
  assert.ok(state.speed > 15, `Expected brisk M5 acceleration (>15 m/s), got ${state.speed.toFixed(2)}`);
  assert.ok(state.z > 15, `Car should travel forward along +Z, got z=${state.z.toFixed(2)}`);
  assert.ok(state.wheelSpin > 40, 'Wheels should rotate proportionally to forward travel');
  assert.ok(Number(state.gear) >= 2, `Should upshift past 1st gear, got gear ${state.gear}`);
  assert.ok(state.rpm > 2000 && state.rpm <= 7200, 'RPM stays within valid S63 V8 band');
});

test('Steering left curves heading positively and turns front wheels smoothly', () => {
  let state = createInitialDriveState();
  for (let i = 0; i < 60; i++) {
    state = stepM5DrivePhysics(
      state,
      { ...NO_INPUT, throttle: true, steerLeft: true },
      1 / 60,
    );
  }
  assert.ok(state.steerAngle > 0.15, 'Front wheels should turn positively left');
  assert.ok(state.heading > 0.25, 'Vehicle heading should turn left');
  assert.ok(state.x > 0.5, 'Vehicle should move toward +X when turning left from +Z');
});

test('Braking illuminates brake lights, decelerates strongly, and transitions cleanly into Reverse', () => {
  let state = createInitialDriveState();
  for (let i = 0; i < 60; i++) {
    state = stepM5DrivePhysics(state, { ...NO_INPUT, throttle: true }, 1 / 60);
  }
  const peakSpeed = state.speed;

  // Hard braking phase
  state = stepM5DrivePhysics(state, { ...NO_INPUT, brake: true }, 1 / 60);
  assert.equal(state.isBraking, true, 'Brake lights should activate while decelerating');
  assert.ok(state.speed < peakSpeed, 'Car should decelerate under M Carbon-Ceramic brakes');

  // Hold brake/reverse past standstill into reverse gear
  for (let i = 0; i < 120; i++) {
    state = stepM5DrivePhysics(state, { ...NO_INPUT, brake: true }, 1 / 60);
  }
  assert.ok(state.speed < -2, 'Holding brake at standstill should engage reverse');
  assert.equal(state.gear, 'R', 'Gear readout should display R in reverse');
  assert.equal(state.isReversing, true, 'Reverse LEDs should illuminate');
});

test('World proving-ground boundary softly contains vehicle within playable radius', () => {
  let state = {
    ...createInitialDriveState(),
    x: WORLD_DRIVE_RADIUS + 20,
    z: 0,
    speed: 30,
  };
  state = stepM5DrivePhysics(state, { ...NO_INPUT, throttle: true }, 1 / 60);
  const dist = Math.hypot(state.x, state.z);
  assert.ok(dist <= WORLD_DRIVE_RADIUS + 0.01, `Vehicle should stay within ${WORLD_DRIVE_RADIUS}m`);

  const telemetry = extractDriveTelemetry(state);
  assert.ok(telemetry.speedKmh >= 0 && telemetry.rpmRatio >= 0 && telemetry.rpmRatio <= 1);
  assert.ok(telemetry.fuelLevel > 0.5 && telemetry.fuelLevel <= 1.0, 'Fuel level should be reported in telemetry');
});

test('Engine off state prevents throttle acceleration and holds Park (P) gear', () => {
  let state = createInitialDriveState();
  for (let i = 0; i < 60; i++) {
    state = stepM5DrivePhysics(state, { ...NO_INPUT, throttle: true }, 1 / 60, false);
  }
  assert.equal(state.speed, 0, 'Car must not accelerate when engineRunning is false');
  assert.equal(state.gear, 'P', 'Gear must remain in P when engine is off');
  assert.ok(state.rpm < 10, 'RPM should decay to zero when engine is off');
});

test('Progressive steering builds smoothly with hold duration, honors sensitivity, and dampens at high speed', () => {
  // 1. Short tap (~0.08s) produces small, precise steering angle; longer hold (~0.45s) builds progressively stronger angle
  let shortState = { ...createInitialDriveState(), speed: 8 };
  for (let i = 0; i < 5; i++) {
    shortState = stepM5DrivePhysics(shortState, { ...NO_INPUT, steerLeft: true }, 1 / 60);
  }
  assert.ok(shortState.steerAngle > 0.004 && shortState.steerAngle < 0.06, `Short tap should stay gentle & responsive, got ${shortState.steerAngle.toFixed(4)}`);

  let longState = { ...createInitialDriveState(), speed: 8 };
  let prevRate = 0;
  let sawAcceleration = false;
  for (let i = 0; i < 30; i++) {
    const before = longState.steerInput;
    longState = stepM5DrivePhysics(longState, { ...NO_INPUT, steerLeft: true }, 1 / 60);
    const rate = (longState.steerInput - before) * 60;
    if (i > 1 && rate > prevRate + 0.02) {
      sawAcceleration = true;
    }
    prevRate = rate;
  }
  assert.ok(sawAcceleration, 'Steering rate should accelerate progressively while holding the key');
  assert.ok(longState.steerAngle > shortState.steerAngle * 6, 'Longer hold must produce a much stronger turn than a short tap');

  // 2. Releasing steering key smoothly decelerates and returns steering toward straight (0)
  const peakAngle = longState.steerAngle;
  let released = longState;
  for (let i = 0; i < 45; i++) {
    released = stepM5DrivePhysics(released, NO_INPUT, 1 / 60);
  }
  assert.ok(released.steerAngle > 0 && released.steerAngle < peakAngle * 0.2, `Expected smooth return toward center, got ${released.steerAngle.toFixed(4)} from ${peakAngle.toFixed(4)}`);

  // 3. Configurable steering sensitivity scales responsiveness
  let lowSens = { ...createInitialDriveState(), speed: 10 };
  let highSens = { ...createInitialDriveState(), speed: 10 };
  for (let i = 0; i < 18; i++) {
    lowSens = stepM5DrivePhysics(lowSens, { ...NO_INPUT, steerRight: true }, 1 / 60, true, 0.45);
    highSens = stepM5DrivePhysics(highSens, { ...NO_INPUT, steerRight: true }, 1 / 60, true, 1.75);
  }
  assert.ok(Math.abs(highSens.steerAngle) > Math.abs(lowSens.steerAngle) * 1.8, 'Higher steering sensitivity should turn noticeably faster for same hold duration');

  // 4. Higher vehicle speeds make steering progressively calmer/less aggressive
  let cityTurn = { ...createInitialDriveState(), speed: 8 };
  let highwayTurn = { ...createInitialDriveState(), speed: 52 };
  for (let i = 0; i < 24; i++) {
    cityTurn = stepM5DrivePhysics(cityTurn, { ...NO_INPUT, steerLeft: true }, 1 / 60, true, 1.0);
    highwayTurn = stepM5DrivePhysics(highwayTurn, { ...NO_INPUT, steerLeft: true }, 1 / 60, true, 1.0);
  }
  assert.ok(highwayTurn.steerAngle < cityTurn.steerAngle * 0.45, 'High-speed steering angle must be calmer than low-speed steering');
});

test('8-speed gearbox accelerates smoothly through gears, tapers near top speed, and coasts naturally vs braking', () => {
  // 1. Progressive full-throttle run from 0: climbs sequentially through all 8 gears without sudden speed jumps
  let state = createInitialDriveState();
  const gearOrder: string[] = [];
  let maxSingleFrameJump = 0;
  let lowGearAccelSum = 0;
  let lowGearSamples = 0;
  let highGearAccelSum = 0;
  let highGearSamples = 0;

  for (let frame = 1; frame <= 14 * 60; frame++) {
    const prevSpeed = state.speed;
    // Gentle continuous turn after launch keeps car orbiting well inside the 195m boundary
    state = stepM5DrivePhysics(
      state,
      { ...NO_INPUT, throttle: true, steerLeft: frame > 45 },
      1 / 60,
    );
    if (gearOrder[gearOrder.length - 1] !== state.gear) {
      gearOrder.push(state.gear);
    }
    const deltaSpeed = Math.abs(state.speed - prevSpeed);
    if (deltaSpeed > maxSingleFrameJump) {
      maxSingleFrameJump = deltaSpeed;
    }
    const instAccel = (state.speed - prevSpeed) * 60;
    if (state.gear === '1' || state.gear === '2') {
      lowGearAccelSum += instAccel;
      lowGearSamples++;
    } else if (state.gear === '6' || state.gear === '7' || state.gear === '8') {
      highGearAccelSum += instAccel;
      highGearSamples++;
    }
  }

  assert.deepEqual(
    gearOrder,
    ['1', '2', '3', '4', '5', '6', '7', '8'],
    `Expected clean sequential 8-speed upshift order, got ${gearOrder.join(' -> ')}`,
  );
  assert.ok(
    maxSingleFrameJump < 0.25,
    `Expected smooth acceleration & shifts without sudden speed jumps, max frame delta was ${maxSingleFrameJump.toFixed(3)} m/s`,
  );
  assert.ok(
    state.speed > 68,
    `Car should build smoothly to top speed (~250-259 km/h) under full throttle, got ${(state.speed * 3.6).toFixed(1)} km/h`,
  );
  const avgLowAccel = lowGearAccelSum / Math.max(1, lowGearSamples);
  const avgHighAccel = highGearAccelSum / Math.max(1, highGearSamples);
  assert.ok(
    avgLowAccel > avgHighAccel * 2.0,
    `Lower gears (${avgLowAccel.toFixed(2)} m/s²) must pull noticeably harder than higher gears (${avgHighAccel.toFixed(2)} m/s²)`,
  );

  // 2. Natural gradual coast-down when releasing accelerator vs strong braking
  const coastStart = { ...createInitialDriveState(), speed: 36, gear: '4', gearIndex: 3, rpm: 5800 };
  let coastState = coastStart;
  let brakeState = coastStart;
  for (let i = 0; i < 60; i++) {
    coastState = stepM5DrivePhysics(coastState, NO_INPUT, 1 / 60);
    brakeState = stepM5DrivePhysics(brakeState, { ...NO_INPUT, brake: true }, 1 / 60);
  }
  assert.ok(coastState.speed > 31 && coastState.speed < 35.8, `Coasting for 1s from 36 m/s should lose speed gradually, got ${coastState.speed.toFixed(2)} m/s`);
  assert.ok(brakeState.speed < coastState.speed - 15, `Braking (${brakeState.speed.toFixed(1)} m/s) must feel clearly stronger than coasting (${coastState.speed.toFixed(1)} m/s)`);
});

