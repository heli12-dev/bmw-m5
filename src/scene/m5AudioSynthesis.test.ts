import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AcousticEnvironmentState,
  buildCrossPlaneV8Harmonics,
  computeAutomotiveAcousticParams,
  createExhaustSaturationCurve,
  generateAcousticImpulseResponse,
  generatePinkNoiseSamples,
  stepTurboBoostModel,
} from './m5AudioSynthesis';

const BASE_ENV: AcousticEnvironmentState = {
  rpm: 820,
  speedKmh: 0,
  throttleLoad: 0,
  brakeActive: false,
  handbrakeActive: false,
  steerAngleRad: 0,
  hoodOpen: false,
  doorOpen: false,
  isInsideCar: false,
  rattleIntensity: 0,
  engineHealth: 1.0,
  engineBroken: false,
  listenerDistanceM: 2.0,
  isStudioRoom: false,
};

test('Cross-plane V8 harmonic spectrum, saturation curve, pink noise, and reverb IR stay finite and bounded', () => {
  const { real, imag } = buildCrossPlaneV8Harmonics(24);
  assert.equal(real.length, 24);
  assert.equal(imag.length, 24);
  assert.equal(real[0], 0);
  assert.equal(imag[0], 0);
  // Half-order burble (k=1) and main V8 firing order (k=2) must be strong
  assert.ok(Math.hypot(real[1], imag[1]) > 0.35, 'Half-order V8 burble harmonic must be audible');
  assert.ok(Math.hypot(real[2], imag[2]) > Math.hypot(real[1], imag[1]), 'Main firing fundamental must dominate');
  for (let i = 0; i < real.length; i++) {
    assert.ok(Number.isFinite(real[i]) && Number.isFinite(imag[i]));
  }

  const curve = createExhaustSaturationCurve(2.8, 256);
  assert.equal(curve.length, 256);
  for (let i = 0; i < curve.length; i++) {
    assert.ok(Number.isFinite(curve[i]) && curve[i] >= -1 && curve[i] <= 1);
  }
  assert.ok(curve[255] > 0.9 && curve[0] < -0.9, 'Saturation curve spans [-1, 1]');

  const pink = generatePinkNoiseSamples(4096, 42);
  let rms = 0;
  for (let i = 0; i < pink.length; i++) {
    assert.ok(Number.isFinite(pink[i]) && Math.abs(pink[i]) <= 1.0);
    rms += pink[i] * pink[i];
  }
  rms = Math.sqrt(rms / pink.length);
  assert.ok(rms > 0.08 && rms < 0.75, `Pink noise RMS should be healthy (got ${rms.toFixed(3)})`);

  const ir = generateAcousticImpulseResponse(44100, 0.35, 6.0, 0);
  assert.ok(ir.length > 10000);
  let tailEnergy = 0;
  for (let i = ir.length - 500; i < ir.length; i++) {
    tailEnergy += Math.abs(ir[i]);
  }
  assert.ok(tailEnergy / 500 < 0.08, 'Impulse response must decay smoothly toward silence');
});

test('V8 acoustic parameters scale realistically with RPM, throttle, cabin insulation, hood state, and distance', () => {
  const idle = computeAutomotiveAcousticParams(BASE_ENV, 0, 1.0);
  const redline = computeAutomotiveAcousticParams(
    { ...BASE_ENV, rpm: 7000, throttleLoad: 1.0, speedKmh: 210 },
    0.9,
    1.0,
  );

  assert.ok(redline.bankAFreqHz > idle.bankAFreqHz * 6, 'Redline pitch must scale proportionally with RPM');
  assert.ok(redline.bankBFreqHz > redline.bankAFreqHz, 'Dual exhaust banks must have subtle detune spread');
  assert.ok(redline.engineGain > idle.engineGain, 'Full-throttle redline must be louder than idle');
  assert.ok(redline.exhaustRaspGain > idle.exhaustRaspGain * 3, 'Upper exhaust rasp must open up at high RPM');
  assert.ok(redline.lowpassCutoffHz > idle.lowpassCutoffHz * 2, 'Exhaust filter opens under throttle & RPM');
  assert.ok(idle.burbleDepth > redline.burbleDepth, 'Cross-plane V8 burble must be strongest at idle');
  assert.ok(redline.turboWhineGain > 0.01, 'Twin-turbo spool must be audible under high boost');
  assert.ok(redline.windRushGain > 0.02, 'Aerodynamic wind rush must build at highway speed');
  assert.ok(redline.tireRollGain > 0.03, 'Tire road hum must build with vehicle speed');

  // Cabin acoustic occlusion vs open door & hood
  const sealedInside = computeAutomotiveAcousticParams(
    { ...BASE_ENV, rpm: 3200, isInsideCar: true, doorOpen: false },
    0.4,
    1.0,
  );
  const openDoorInside = computeAutomotiveAcousticParams(
    { ...BASE_ENV, rpm: 3200, isInsideCar: true, doorOpen: true },
    0.4,
    1.0,
  );
  assert.ok(
    openDoorInside.cabinMuffleCutoffHz > sealedInside.cabinMuffleCutoffHz * 2,
    'Opening cabin door must remove interior acoustic muffling',
  );

  const hoodOpen = computeAutomotiveAcousticParams({ ...BASE_ENV, hoodOpen: true }, 0, 1.0);
  assert.ok(
    hoodOpen.rattleGain > idle.rattleGain * 2.5,
    'Opening the hood must expose valvetrain & mechanical engine bay acoustics',
  );

  const farAway = computeAutomotiveAcousticParams({ ...BASE_ENV, listenerDistanceM: 18 }, 0, 1.0);
  assert.ok(farAway.engineGain < idle.engineGain * 0.35, 'Walking far from the car must attenuate engine audio');
});

test('Turbo boost model spools under load and triggers BOV flutter on throttle lift or upshift', () => {
  let boost = 0;
  for (let i = 0; i < 40; i++) {
    const step = stepTurboBoostModel(boost, 5400, 1.0, false, 0.025);
    boost = step.boost;
    assert.equal(step.bovTriggered, false);
  }
  assert.ok(boost > 0.7, `Turbos should reach high boost under full throttle (got ${boost.toFixed(3)})`);

  // Lift off throttle abruptly -> BOV vents pressure
  const lift = stepTurboBoostModel(boost, 5200, 0.0, false, 0.025);
  assert.equal(lift.bovTriggered, true, 'Lifting throttle from high boost must trigger BOV release');
  assert.ok(lift.bovIntensity > 0.5);
  assert.ok(lift.boost < boost * 0.6, 'BOV must vent manifold pressure');

  // High-boost upshift -> crisp BOV chirp
  const shift = stepTurboBoostModel(0.85, 6600, 1.0, true, 0.025);
  assert.equal(shift.bovTriggered, true, 'Full-boost upshift must trigger turbo BOV flutter');
});

test('Tire screech, brake friction, and broken radiator steam activate accurately under physics conditions', () => {
  const straightSlow = computeAutomotiveAcousticParams(
    { ...BASE_ENV, speedKmh: 20, steerAngleRad: 0.02 },
    0,
    2.0,
  );
  assert.equal(straightSlow.tireScreechGain, 0, 'Gentle straight driving must not squeal tires');

  const hardCorner = computeAutomotiveAcousticParams(
    { ...BASE_ENV, speedKmh: 95, steerAngleRad: 0.32 },
    0.5,
    2.0,
  );
  assert.ok(hardCorner.tireScreechGain > 0.02, 'Fast aggressive cornering must trigger tire screech');

  const hardBrake = computeAutomotiveAcousticParams(
    { ...BASE_ENV, speedKmh: 110, brakeActive: true },
    0,
    2.0,
  );
  assert.ok(hardBrake.brakeHissGain > 0.015, 'High-speed braking must trigger carbon-ceramic brake friction');

  const broken = computeAutomotiveAcousticParams(
    { ...BASE_ENV, engineBroken: true, engineHealth: 0, rpm: 0 },
    0,
    2.0,
  );
  assert.equal(broken.engineGain, 0, 'Broken engine produces zero combustion tone');
  assert.ok(broken.radiatorSteamGain > 0.02, 'Broken engine emits continuous radiator steam hiss');
});
