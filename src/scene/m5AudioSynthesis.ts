/**
 * Pure physically-inspired automotive acoustic synthesis math & DSP transfer functions
 * for the Aurelia V8 GT-R (4.4L Twin-Turbo Cross-Plane V8).
 *
 * Kept strictly pure and DOM/AudioContext-independent so every acoustic curve,
 * harmonic spectrum, boost/slip model, and impulse response can be deterministically unit-tested.
 */

export interface AcousticEnvironmentState {
  rpm: number;
  speedKmh: number;
  throttleLoad: number; // 0..1
  brakeActive: boolean;
  handbrakeActive: boolean;
  steerAngleRad: number; // current front wheel steer angle
  hoodOpen: boolean;
  doorOpen: boolean;
  isInsideCar: boolean;
  rattleIntensity: number; // 0..1
  engineHealth: number; // 0..1
  engineBroken: boolean;
  listenerDistanceM: number; // distance from car center (0 when inside/near)
  isStudioRoom: boolean; // indoor studio reverberation vs open outdoor asphalt
}

export interface V8AcousticParams {
  bankAFreqHz: number;
  bankBFreqHz: number;
  subFreqHz: number;
  exhaustHarmonicFreqHz: number;
  burbleRateHz: number;
  burbleDepth: number;
  lowpassCutoffHz: number;
  exhaustBodyFreqHz: number;
  exhaustRaspFreqHz: number;
  exhaustRaspGain: number;
  engineGain: number;
  driveSaturation: number; // 0..1 waveshaper grit
  rattleGain: number;
  rattleFreqHz: number;
  rattleLfoHz: number;
  turboSpoolFreqHz: number;
  turboWhineGain: number;
  tireRollGain: number;
  tireRollCutoffHz: number;
  tireScreechGain: number;
  tireScreechFreqHz: number;
  windRushGain: number;
  windRushCutoffHz: number;
  brakeHissGain: number;
  radiatorSteamGain: number;
  reverbWetGain: number;
  cabinMuffleCutoffHz: number;
}

export interface TurboBoostState {
  boost: number; // 0..1 normalized manifold boost pressure
  bovTriggered: boolean;
  bovIntensity: number; // 0..1
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Generates Fourier coefficients (real & imag) for an authentic 90-degree cross-plane V8
 * firing waveform with strong 0.5-order sub-rumble, 1st/2nd/3rd/4th cylinder orders,
 * and rich upper exhaust overtones.
 *
 * Note: Oscillator fundamental should be set to HALF the main firing frequency so
 * index 1 = 0.5x sub-order burble, index 2 = 1.0x firing fundamental, index 3 = 1.5x, etc.
 */
export function buildCrossPlaneV8Harmonics(harmonicCount = 24): {
  real: Float32Array;
  imag: Float32Array;
} {
  const n = Math.max(8, Math.min(64, Math.floor(harmonicCount)));
  const real = new Float32Array(n);
  const imag = new Float32Array(n);

  // Empirically sculpted harmonic weights for a 4.4L cross-plane twin-turbo V8:
  // k=1 (0.5x uneven bank pulse), k=2 (1x main V8 fire), k=3 (1.5x rasp), k=4 (2x octave)
  const weights: Record<number, number> = {
    1: 0.44, // Iconic cross-plane V8 deep lopey half-order rumble
    2: 1.0, // Main 4-fires-per-rev V8 fundamental
    3: 0.58, // Asymmetric dual-bank growl
    4: 0.72, // Second firing harmonic
    5: 0.34,
    6: 0.48, // Third firing harmonic (bark)
    7: 0.22,
    8: 0.31,
    9: 0.16,
    10: 0.21,
    11: 0.12,
    12: 0.15,
  };

  for (let k = 1; k < n; k++) {
    const w = weights[k] ?? 0.14 / Math.pow(k - 10, 1.15);
    // Slight deterministic phase dispersion reduces artificial sawtooth buzziness
    const phase = (k * 0.67) % (Math.PI * 2);
    real[k] = w * Math.cos(phase) * 0.35;
    imag[k] = w * Math.sin(phase) * 0.35 + w * 0.88;
  }

  return { real, imag };
}

/**
 * Generates an asymmetric soft-clipping exhaust manifold saturation curve for WaveShaperNode.
 * Adds warm even + odd harmonics when the V8 is under heavy throttle without harsh digital clipping.
 */
export function createExhaustSaturationCurve(amount = 2.6, samples = 512): Float32Array {
  const n = Math.max(64, Math.floor(samples));
  const curve = new Float32Array(n);
  const drive = Math.max(0.5, amount);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Slight asymmetry introduces realistic even-order exhaust manifold warmth
    const shifted = x + 0.08 * (x * x);
    curve[i] = clamp(Math.tanh(shifted * drive) / Math.tanh(drive), -1, 1);
  }
  return curve;
}

/**
 * Generates a deterministic pink-tinted noise buffer (1/f spectrum) ideal for realistic
 * road rumble, wind rush, cabin ambience, and rich low-mid crash crunch.
 */
export function generatePinkNoiseSamples(length: number, seed = 1337): Float32Array {
  const out = new Float32Array(Math.max(1, Math.floor(length)));
  let s = seed >>> 0;
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };

  // Paul Kellet's refined pink-noise filter approximation
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let maxAbs = 0.0001;

  for (let i = 0; i < out.length; i++) {
    const white = nextRand();
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    out[i] = sample;
    const a = Math.abs(sample);
    if (a > maxAbs) maxAbs = a;
  }

  const inv = 0.92 / maxAbs;
  for (let i = 0; i < out.length; i++) {
    out[i] *= inv;
  }
  return out;
}

/**
 * Generates a short stereo early-reflection impulse response for ConvolverNode so the V8 exhaust,
 * panel slams, footsteps, and crashes sit inside a realistic physical acoustic space.
 */
export function generateAcousticImpulseResponse(
  sampleRate: number,
  durationSec = 0.42,
  decayRate = 5.8,
  channelOffset = 0,
): Float32Array {
  const length = Math.max(64, Math.floor(sampleRate * durationSec));
  const data = new Float32Array(length);
  let s = (7919 + channelOffset * 9973) >>> 0;
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };

  // Low-pass smoothing state so reflections sound like real asphalt/concrete rather than metallic hiss
  let lp = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-decayRate * t);
    const white = nextRand();
    lp = lp * 0.72 + white * 0.28;
    data[i] = lp * env * 0.42;
  }

  // Distinct asphalt ground bounce & side-wall early reflections (8ms, 19ms, 34ms)
  const taps: Array<[number, number]> = [
    [0.008 + channelOffset * 0.0014, 0.55],
    [0.019 + channelOffset * 0.0022, 0.34],
    [0.034 + channelOffset * 0.0018, 0.21],
  ];
  for (const [sec, gain] of taps) {
    const idx = Math.floor(sec * sampleRate);
    if (idx >= 0 && idx < length) {
      data[idx] += gain;
    }
  }

  return data;
}

/**
 * Pure turbocharger boost pressure & blow-off valve (BOV) / compressor-flutter state step.
 */
export function stepTurboBoostModel(
  prevBoost: number,
  rpm: number,
  throttleLoad: number,
  justUpshifted: boolean,
  dt: number,
): TurboBoostState {
  const safeDt = clamp(dt, 0.001, 0.1);
  const rpmFactor = clamp((rpm - 1750) / 4200, 0, 1);
  const targetBoost = throttleLoad > 0.15 ? rpmFactor * clamp(throttleLoad, 0, 1) : 0;

  // Twin-scroll turbos spool smoothly and vent rapidly on throttle lift or upshift
  const rate = targetBoost > prevBoost ? 3.2 + rpmFactor * 2.5 : 8.5;
  let nextBoost = prevBoost + (targetBoost - prevBoost) * (1 - Math.exp(-rate * safeDt));

  let bovTriggered = false;
  let bovIntensity = 0;

  const liftedThrottle = throttleLoad < 0.12 && prevBoost > 0.32;
  if ((liftedThrottle || (justUpshifted && prevBoost > 0.38)) && rpm > 2300) {
    bovTriggered = true;
    bovIntensity = clamp((prevBoost - 0.22) / 0.75, 0.2, 1.0);
    // Vent manifold pressure on BOV release
    nextBoost *= justUpshifted ? 0.55 : 0.35;
  }

  return {
    boost: clamp(nextBoost, 0, 1),
    bovTriggered,
    bovIntensity,
  };
}

/**
 * Evaluates all real-time acoustic targets for the V8 engine, exhaust formants, twin turbos,
 * tire roll/screech, aerodynamic wind rush, carbon-ceramic brakes, cabin muffling, and distance falloff.
 */
export function computeAutomotiveAcousticParams(
  state: AcousticEnvironmentState,
  boost: number,
  timeSec: number,
): V8AcousticParams {
  const rpm = state.engineBroken ? 0 : Math.max(0, state.rpm);
  const speedAbs = Math.max(0, Math.abs(state.speedKmh));
  const speedNorm = clamp(speedAbs / 305, 0, 1);
  const throttle = clamp(state.throttleLoad, 0, 1);
  const rattle = clamp(state.rattleIntensity, 0, 1);
  const health = clamp(state.engineHealth, 0, 1);
  const boostClamped = clamp(boost, 0, 1);

  // Inverse-square-ish natural distance attenuation when walking around the car
  const dist = Math.max(0, state.listenerDistanceM);
  const distAtten = state.isInsideCar ? 1.0 : 1.0 / (1.0 + Math.pow(dist / 7.5, 1.45));

  // Acoustic perspective: sealed luxury cabin vs open door vs open hood
  const sealedCabin = state.isInsideCar && !state.doorOpen;
  const cabinMuffleCutoffHz = sealedCabin
    ? 1750
    : state.isInsideCar
      ? 4800
      : state.hoodOpen
        ? 11500
        : 9200;

  const engineActive = rpm >= 200 && !state.engineBroken;
  const clampedRpm = engineActive ? clamp(rpm, 740, 7400) : 0;
  const rpmNorm = engineActive ? clamp((clampedRpm - 740) / 6660, 0, 1) : 0;

  // Cross-plane V8 firing math:
  // Main V8 firing frequency = (RPM / 60) * 4 cylinders/rev.
  // Because our PeriodicWave has index 1 = 0.5x sub-order and index 2 = 1.0x firing fundamental,
  // oscillator pitch = firingHz * 0.5 = (RPM / 60) * 2.
  const misfireJitter =
    engineActive && rattle > 0.2
      ? Math.sin(timeSec * 24.5) * Math.cos(timeSec * 14.3) * rattle * 2.6
      : 0;
  const baseOscHz = engineActive ? Math.max(18, (clampedRpm / 60) * 2.0 + misfireJitter) : 20;

  // Dual bank slight detune creates rich natural stereo/phase-beating exhaust chorus
  const bankAFreqHz = baseOscHz;
  const bankBFreqHz = baseOscHz * (1.0055 + rattle * 0.008);
  const subFreqHz = Math.max(16, baseOscHz * 1.0); // 1x sub-order chest punch (25–240 Hz)
  const exhaustHarmonicFreqHz = baseOscHz * 2.0; // Main 4-cylinder-per-rev firing order (50–480 Hz)

  // Signature lumpy V8 idle burble cadence (strong at idle, blends smoothly into roar above 3000 RPM)
  const burbleRateHz = engineActive ? clamp((clampedRpm / 60) * 0.65, 6.5, 42) : 8;
  const burbleDepth = engineActive ? (1 - rpmNorm * 0.78) * (0.22 + (1 - throttle) * 0.14) : 0;

  // Dynamic exhaust filter & formant sweeps
  const hoodBoost = state.hoodOpen ? 1.24 : 1.0;
  const cabinEngineScale = sealedCabin ? 0.72 : 1.0;
  const lowpassCutoffHz = engineActive
    ? clamp(
        (260 + rpmNorm * 1450 + throttle * 680 + (state.hoodOpen ? 240 : 0)) *
          (sealedCabin ? 0.68 : 1.0),
        180,
        4200,
      )
    : 180;

  const exhaustBodyFreqHz = 98 + rpmNorm * 135 + throttle * 35;
  const exhaustRaspFreqHz = 950 + rpmNorm * 1550 + throttle * 350;
  const exhaustRaspGain = engineActive
    ? (0.012 + Math.pow(rpmNorm, 1.55) * 0.085 + throttle * 0.055) *
      distAtten *
      (sealedCabin ? 0.45 : 1.0)
    : 0;

  const engineGain = engineActive
    ? (0.095 + rpmNorm * 0.095 + throttle * 0.068) * hoodBoost * cabinEngineScale * distAtten
    : 0;

  const driveSaturation = engineActive ? clamp(0.18 + throttle * 0.58 + rpmNorm * 0.24, 0, 1) : 0;

  // Mechanical valvetrain / direct-injection tick + damaged rod-knock rattle
  const rattleFreqHz = clamp(1450 + rpmNorm * 1100 - rattle * 360, 720, 3200);
  const rattleLfoHz = engineActive ? clamp((clampedRpm / 60) * 1.45, 11, 95) : 12;
  const rattleGain = engineActive
    ? (0.0065 * (state.hoodOpen ? 2.6 : 0.65) + rattle * 0.058 * (state.hoodOpen ? 1.55 : 1.0)) *
      (0.75 + rpmNorm * 0.55) *
      distAtten *
      (sealedCabin ? 0.35 : 1.0)
    : 0;

  // Twin-turbocharger compressor whine (2.1 kHz -> 6.4 kHz)
  const turboSpoolFreqHz = 2100 + boostClamped * 3400 + rpmNorm * 1100;
  const turboWhineGain = engineActive
    ? Math.pow(boostClamped, 1.35) *
      (0.018 + (state.hoodOpen ? 0.022 : 0)) *
      distAtten *
      (sealedCabin ? 0.55 : 1.0)
    : 0;

  // Tire asphalt rolling hum (scales smoothly from 5 km/h to top speed)
  const rollFactor = speedAbs > 3 ? clamp((speedAbs - 3) / 160, 0, 1) : 0;
  const tireRollGain =
    Math.pow(rollFactor, 0.85) * 0.075 * distAtten * (sealedCabin ? 0.68 : 1.0);
  const tireRollCutoffHz = 140 + speedNorm * 680;

  // Tire lateral slip & hard-brake lockup screech
  const absSteer = Math.abs(state.steerAngleRad);
  // Approximates lateral G load: v * steerAngle
  const lateralSlip = speedAbs > 18 ? clamp((speedAbs / 58) * (absSteer / 0.26) - 0.38, 0, 1) : 0;
  const brakeLockSlip =
    (state.handbrakeActive && speedAbs > 14) || (state.brakeActive && speedAbs > 55)
      ? clamp((speedAbs - 14) / 70, 0, 1) * (state.handbrakeActive ? 0.95 : 0.42)
      : 0;
  const combinedSlip = clamp(Math.max(lateralSlip, brakeLockSlip), 0, 1);
  const tireScreechGain = combinedSlip * 0.068 * distAtten * (sealedCabin ? 0.52 : 1.0);
  const tireScreechFreqHz = 860 + combinedSlip * 420 + speedNorm * 220;

  // Aerodynamic wind rush (proportional to v^2, noticeable > 55 km/h)
  const windFactor = speedAbs > 35 ? clamp((speedAbs - 35) / 230, 0, 1) : 0;
  const windRushGain =
    Math.pow(windFactor, 1.85) * 0.095 * distAtten * (sealedCabin ? 0.55 : 1.0);
  const windRushCutoffHz = 320 + windFactor * 1450;

  // Carbon-ceramic brake rotor friction hiss while braking at speed
  const brakeHissGain =
    (state.brakeActive || state.handbrakeActive) && speedAbs > 4
      ? clamp(speedAbs / 90, 0.15, 1.0) * 0.036 * distAtten * (sealedCabin ? 0.5 : 1.0)
      : 0;

  // Continuous low-level pressurized steam hiss when engine is damaged/broken and smoking
  const radiatorSteamGain = state.engineBroken
    ? 0.034 * (state.hoodOpen ? 1.45 : 1.0) * distAtten * (sealedCabin ? 0.35 : 1.0)
    : health < 0.45
      ? ((0.45 - health) / 0.45) * 0.022 * (state.hoodOpen ? 1.45 : 1.0) * distAtten
      : 0;

  // Room reflections: richer inside studio/garage, subtle outdoor tarmac bounce outside
  const reverbWetGain = sealedCabin ? 0.08 : state.isStudioRoom ? 0.24 : 0.12;

  return {
    bankAFreqHz,
    bankBFreqHz,
    subFreqHz,
    exhaustHarmonicFreqHz,
    burbleRateHz,
    burbleDepth,
    lowpassCutoffHz,
    exhaustBodyFreqHz,
    exhaustRaspFreqHz,
    exhaustRaspGain,
    engineGain,
    driveSaturation,
    rattleGain,
    rattleFreqHz,
    rattleLfoHz,
    turboSpoolFreqHz,
    turboWhineGain,
    tireRollGain,
    tireRollCutoffHz,
    tireScreechGain,
    tireScreechFreqHz,
    windRushGain,
    windRushCutoffHz,
    brakeHissGain,
    radiatorSteamGain,
    reverbWetGain,
    cabinMuffleCutoffHz,
  };
}
