import { ColliderMaterial } from './m5CollisionPhysics';
import {
  AcousticEnvironmentState,
  buildCrossPlaneV8Harmonics,
  computeAutomotiveAcousticParams,
  createExhaustSaturationCurve,
  generateAcousticImpulseResponse,
  generatePinkNoiseSamples,
  stepTurboBoostModel,
} from './m5AudioSynthesis';

export type PanelAudioType = 'door' | 'hood' | 'trunk';

export interface EngineAudioUpdateOptions {
  hoodOpen?: boolean;
  doorOpen?: boolean;
  rattleIntensity?: number; // 0..1 damaged mechanical knocking/clatter
  engineHealth?: number; // 0..1
  engineBroken?: boolean;
  isInsideCar?: boolean;
  speedKmh?: number;
  throttleLoad?: number; // 0..1
  brakeActive?: boolean;
  handbrakeActive?: boolean;
  steerAngleRad?: number;
  listenerDistanceM?: number;
  isStudioRoom?: boolean;
  dt?: number;
}

/**
 * Studio-grade procedural Web Audio engine for the Aurelia V8 GT-R (4.4L Twin-Turbo Cross-Plane V8):
 * - Custom Fourier cross-plane V8 PeriodicWave dual-bank oscillators + sub-order burble + saturation
 * - Twin-turbocharger compressor spool whine + blow-off valve (BOV) flutter on throttle lift / upshift
 * - 8-speed dual-clutch upshift ignition-cut "BRAP" pop, downshift blip & sport exhaust overrun crackles
 * - Speed-coupled asphalt tire roll, lateral/handbrake tire screech, aerodynamic wind rush & brake hiss
 * - Realistic multi-stage ignition (fuel pump prime -> starter compression crank -> V8 cold-start bark)
 * - Engine shutdown unwind + hot exhaust cooling ticks, breakdown clang + radiator steam, failed crank
 * - Distinct door/hood/trunk latch & hydraulic strut acoustics + first-person asphalt footsteps
 * - Material-aware multi-layered crash/debris/glass acoustics through mastering limiter + room reverb
 */
export class M5EngineAudio {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private outputGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;

  // Cabin acoustic perspective bus (muffles exterior sound when inside with doors closed)
  private perspectiveFilter: BiquadFilterNode | null = null;

  // Cross-plane V8 core voice
  private oscBankA: OscillatorNode | null = null;
  private oscBankB: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private burbleLfo: OscillatorNode | null = null;
  private burbleDepthGain: GainNode | null = null;
  private enginePreGain: GainNode | null = null;
  private exhaustSaturator: WaveShaperNode | null = null;
  private engineLowpass: BiquadFilterNode | null = null;
  private exhaustBodyEq: BiquadFilterNode | null = null;
  private exhaustRaspFilter: BiquadFilterNode | null = null;
  private exhaustRaspGain: GainNode | null = null;
  private engineMasterGain: GainNode | null = null;

  // Mechanical valvetrain / heat-shield / damaged engine rattle layer
  private rattleNoiseSrc: AudioBufferSourceNode | null = null;
  private rattleFilter: BiquadFilterNode | null = null;
  private rattleGain: GainNode | null = null;
  private rattleLfo: OscillatorNode | null = null;
  private rattleLfoGain: GainNode | null = null;

  // Twin-turbocharger spool whine
  private turboOsc: OscillatorNode | null = null;
  private turboFilter: BiquadFilterNode | null = null;
  private turboGain: GainNode | null = null;

  // Road tire roll, lateral tire screech, wind rush, carbon-ceramic brakes & radiator steam
  private tireRollSrc: AudioBufferSourceNode | null = null;
  private tireRollFilter: BiquadFilterNode | null = null;
  private tireRollGain: GainNode | null = null;

  private tireScreechOscA: OscillatorNode | null = null;
  private tireScreechOscB: OscillatorNode | null = null;
  private tireScreechFilter: BiquadFilterNode | null = null;
  private tireScreechGain: GainNode | null = null;

  private windSrc: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private brakeSrc: AudioBufferSourceNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;
  private brakeGain: GainNode | null = null;

  private steamSrc: AudioBufferSourceNode | null = null;
  private steamFilter: BiquadFilterNode | null = null;
  private steamGain: GainNode | null = null;

  // Reusable noise buffers
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  // Runtime acoustic state
  private boostPressure = 0;
  private prevThrottleLoad = 0;
  private prevRpm = 0;
  private lastImpactAudioTime = 0;
  private lastFailedCrankTime = 0;
  private lastBovTime = 0;
  private lastCrackleTime = 0;
  private lastFootstepTime = 0;
  private overrunCrackleArmed = false;
  private overrunRemainingPops = 0;
  private enabled = false;
  private hasUserGesture = false;

  private ensureContext(): void {
    if (this.ctx) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    const sr = ctx.sampleRate;

    // 1. Pre-generate 2.0s white noise & 2.5s pink noise buffers (loopable, zero allocations later)
    const whiteLen = Math.floor(sr * 2.0);
    this.whiteNoiseBuffer = ctx.createBuffer(1, whiteLen, sr);
    const wCh = this.whiteNoiseBuffer.getChannelData(0);
    for (let i = 0; i < whiteLen; i++) {
      wCh[i] = Math.random() * 2 - 1;
    }

    const pinkLen = Math.floor(sr * 2.5);
    const pinkSamples = generatePinkNoiseSamples(pinkLen, 9041);
    this.pinkNoiseBuffer = ctx.createBuffer(1, pinkLen, sr);
    this.pinkNoiseBuffer.getChannelData(0).set(pinkSamples);

    // 2. Mastering Bus: DynamicsCompressor + Short Stereo Early-Reflection Reverb
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 5.5;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.16;

    this.outputGain = ctx.createGain();
    this.outputGain.gain.value = 0.92;

    this.compressor.connect(this.outputGain);
    this.outputGain.connect(ctx.destination);

    // Stereo early-reflection convolver for realistic tarmac / studio depth
    this.reverbNode = ctx.createConvolver();
    const irLen = Math.floor(sr * 0.42);
    const irBuf = ctx.createBuffer(2, irLen, sr);
    irBuf.getChannelData(0).set(generateAcousticImpulseResponse(sr, 0.42, 5.8, 0));
    irBuf.getChannelData(1).set(generateAcousticImpulseResponse(sr, 0.42, 5.8, 1));
    this.reverbNode.buffer = irBuf;

    this.reverbWetGain = ctx.createGain();
    this.reverbWetGain.gain.value = 0.14;
    this.reverbNode.connect(this.reverbWetGain);
    this.reverbWetGain.connect(this.compressor);

    // Cabin / exterior acoustic perspective filter
    this.perspectiveFilter = ctx.createBiquadFilter();
    this.perspectiveFilter.type = 'lowpass';
    this.perspectiveFilter.frequency.value = 9200;
    this.perspectiveFilter.Q.value = 0.7;
    this.perspectiveFilter.connect(this.compressor);
    this.perspectiveFilter.connect(this.reverbNode);

    // 3. Cross-Plane 4.4L Twin-Turbo V8 Multi-Bank Synthesizer
    const { real, imag } = buildCrossPlaneV8Harmonics(24);
    const v8Wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });

    this.oscBankA = ctx.createOscillator();
    this.oscBankA.setPeriodicWave(v8Wave);
    this.oscBankA.frequency.value = 28;

    this.oscBankB = ctx.createOscillator();
    this.oscBankB.setPeriodicWave(v8Wave);
    this.oscBankB.frequency.value = 28.18;

    this.oscSub = ctx.createOscillator();
    this.oscSub.type = 'sine';
    this.oscSub.frequency.value = 28;

    this.oscHarmonic = ctx.createOscillator();
    this.oscHarmonic.type = 'triangle';
    this.oscHarmonic.frequency.value = 56;

    const bankAGain = ctx.createGain();
    bankAGain.gain.value = 0.52;
    const bankBGain = ctx.createGain();
    bankBGain.gain.value = 0.48;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.46;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.34;

    this.enginePreGain = ctx.createGain();
    this.enginePreGain.gain.value = 0.85;

    // Cross-plane uneven V8 idle burble LFO modulating pre-gain
    this.burbleLfo = ctx.createOscillator();
    this.burbleLfo.type = 'sine';
    this.burbleLfo.frequency.value = 9.0;
    this.burbleDepthGain = ctx.createGain();
    this.burbleDepthGain.gain.value = 0.16;
    this.burbleLfo.connect(this.burbleDepthGain);
    this.burbleDepthGain.connect(this.enginePreGain.gain);

    // Soft asymmetric exhaust manifold saturation
    this.exhaustSaturator = ctx.createWaveShaper();
    this.exhaustSaturator.curve = createExhaustSaturationCurve(2.6, 512) as Float32Array<ArrayBuffer>;
    this.exhaustSaturator.oversample = '2x';

    // Helmholtz deep exhaust body resonance
    this.exhaustBodyEq = ctx.createBiquadFilter();
    this.exhaustBodyEq.type = 'peaking';
    this.exhaustBodyEq.frequency.value = 115;
    this.exhaustBodyEq.Q.value = 1.6;
    this.exhaustBodyEq.gain.value = 5.5;

    // Dynamic throttle-tracking exhaust lowpass
    this.engineLowpass = ctx.createBiquadFilter();
    this.engineLowpass.type = 'lowpass';
    this.engineLowpass.frequency.value = 320;
    this.engineLowpass.Q.value = 1.85;

    this.engineMasterGain = ctx.createGain();
    this.engineMasterGain.gain.value = 0.0001;

    // Parallel titanium quad-tip upper exhaust rasp band
    this.exhaustRaspFilter = ctx.createBiquadFilter();
    this.exhaustRaspFilter.type = 'bandpass';
    this.exhaustRaspFilter.frequency.value = 1250;
    this.exhaustRaspFilter.Q.value = 2.4;

    this.exhaustRaspGain = ctx.createGain();
    this.exhaustRaspGain.gain.value = 0.0001;

    this.oscBankA.connect(bankAGain);
    this.oscBankB.connect(bankBGain);
    this.oscSub.connect(subGain);
    this.oscHarmonic.connect(harmGain);

    bankAGain.connect(this.enginePreGain);
    bankBGain.connect(this.enginePreGain);
    subGain.connect(this.enginePreGain);
    harmGain.connect(this.enginePreGain);

    this.enginePreGain.connect(this.exhaustSaturator);
    this.exhaustSaturator.connect(this.exhaustBodyEq);
    this.exhaustBodyEq.connect(this.engineLowpass);
    this.engineLowpass.connect(this.engineMasterGain);
    this.engineMasterGain.connect(this.perspectiveFilter);

    this.exhaustSaturator.connect(this.exhaustRaspFilter);
    this.exhaustRaspFilter.connect(this.exhaustRaspGain);
    this.exhaustRaspGain.connect(this.perspectiveFilter);

    // 4. Mechanical Valvetrain / Direct-Injection Tick & Damaged Engine Rattle
    this.rattleNoiseSrc = ctx.createBufferSource();
    this.rattleNoiseSrc.buffer = this.whiteNoiseBuffer;
    this.rattleNoiseSrc.loop = true;

    this.rattleFilter = ctx.createBiquadFilter();
    this.rattleFilter.type = 'bandpass';
    this.rattleFilter.frequency.value = 1520;
    this.rattleFilter.Q.value = 4.4;

    this.rattleGain = ctx.createGain();
    this.rattleGain.gain.value = 0.0001;

    this.rattleLfo = ctx.createOscillator();
    this.rattleLfo.type = 'sawtooth';
    this.rattleLfo.frequency.value = 18;
    this.rattleLfoGain = ctx.createGain();
    this.rattleLfoGain.gain.value = 0.003;
    this.rattleLfo.connect(this.rattleLfoGain);
    this.rattleLfoGain.connect(this.rattleGain.gain);

    this.rattleNoiseSrc.connect(this.rattleFilter);
    this.rattleFilter.connect(this.rattleGain);
    this.rattleGain.connect(this.perspectiveFilter);

    // 5. Twin-Turbocharger Spool Whine
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2400;
    this.turboFilter = ctx.createBiquadFilter();
    this.turboFilter.type = 'bandpass';
    this.turboFilter.frequency.value = 3200;
    this.turboFilter.Q.value = 3.0;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0.0001;
    this.turboOsc.connect(this.turboFilter);
    this.turboFilter.connect(this.turboGain);
    this.turboGain.connect(this.perspectiveFilter);

    // 6. Asphalt Tire Roll Hum (Pink Noise)
    this.tireRollSrc = ctx.createBufferSource();
    this.tireRollSrc.buffer = this.pinkNoiseBuffer;
    this.tireRollSrc.loop = true;
    this.tireRollFilter = ctx.createBiquadFilter();
    this.tireRollFilter.type = 'lowpass';
    this.tireRollFilter.frequency.value = 220;
    this.tireRollFilter.Q.value = 0.9;
    this.tireRollGain = ctx.createGain();
    this.tireRollGain.gain.value = 0.0001;
    this.tireRollSrc.connect(this.tireRollFilter);
    this.tireRollFilter.connect(this.tireRollGain);
    this.tireRollGain.connect(this.compressor);

    // 7. Tire Lateral Slip & Hard-Brake Screech (Dual Detuned Resonant Rubber Squeal)
    this.tireScreechOscA = ctx.createOscillator();
    this.tireScreechOscA.type = 'sawtooth';
    this.tireScreechOscA.frequency.value = 920;
    this.tireScreechOscB = ctx.createOscillator();
    this.tireScreechOscB.type = 'triangle';
    this.tireScreechOscB.frequency.value = 1485;
    this.tireScreechFilter = ctx.createBiquadFilter();
    this.tireScreechFilter.type = 'bandpass';
    this.tireScreechFilter.frequency.value = 1180;
    this.tireScreechFilter.Q.value = 5.5;
    this.tireScreechGain = ctx.createGain();
    this.tireScreechGain.gain.value = 0.0001;
    this.tireScreechOscA.connect(this.tireScreechFilter);
    this.tireScreechOscB.connect(this.tireScreechFilter);
    this.tireScreechFilter.connect(this.tireScreechGain);
    this.tireScreechGain.connect(this.perspectiveFilter);

    // 8. Aerodynamic Wind Rush at Highway Speed
    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = this.pinkNoiseBuffer;
    this.windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 560;
    this.windFilter.Q.value = 0.85;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0001;
    this.windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.compressor);

    // 9. Carbon-Ceramic Brake Rotor Friction Hiss
    this.brakeSrc = ctx.createBufferSource();
    this.brakeSrc.buffer = this.whiteNoiseBuffer;
    this.brakeSrc.loop = true;
    this.brakeFilter = ctx.createBiquadFilter();
    this.brakeFilter.type = 'bandpass';
    this.brakeFilter.frequency.value = 2650;
    this.brakeFilter.Q.value = 2.6;
    this.brakeGain = ctx.createGain();
    this.brakeGain.gain.value = 0.0001;
    this.brakeSrc.connect(this.brakeFilter);
    this.brakeFilter.connect(this.brakeGain);
    this.brakeGain.connect(this.perspectiveFilter);

    // 10. Continuous Radiator Boiling Steam Hiss (Active when damaged/broken)
    this.steamSrc = ctx.createBufferSource();
    this.steamSrc.buffer = this.whiteNoiseBuffer;
    this.steamSrc.loop = true;
    this.steamFilter = ctx.createBiquadFilter();
    this.steamFilter.type = 'bandpass';
    this.steamFilter.frequency.value = 2500;
    this.steamFilter.Q.value = 1.9;
    this.steamGain = ctx.createGain();
    this.steamGain.gain.value = 0.0001;
    this.steamSrc.connect(this.steamFilter);
    this.steamFilter.connect(this.steamGain);
    this.steamGain.connect(this.perspectiveFilter);

    // Start all continuous sources once
    this.oscBankA.start();
    this.oscBankB.start();
    this.oscSub.start();
    this.oscHarmonic.start();
    this.burbleLfo.start();
    this.rattleNoiseSrc.start();
    this.rattleLfo.start();
    this.turboOsc.start();
    this.tireRollSrc.start();
    this.tireScreechOscA.start();
    this.tireScreechOscB.start();
    this.windSrc.start();
    this.brakeSrc.start();
    this.steamSrc.start();
  }

  private getMainBus(): AudioNode | null {
    return this.perspectiveFilter ?? this.compressor ?? this.ctx?.destination ?? null;
  }

  private getDirectBus(): AudioNode | null {
    return this.compressor ?? this.ctx?.destination ?? null;
  }

  public unlockFromGesture(): void {
    this.hasUserGesture = true;
    if (!this.enabled) return;
    try {
      this.ensureContext();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } catch {
      // Ignore Web Audio gesture unlock errors
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.engineMasterGain?.gain.setTargetAtTime(0.0001, now, 0.06);
        this.exhaustRaspGain?.gain.setTargetAtTime(0.0001, now, 0.05);
        this.rattleGain?.gain.setTargetAtTime(0.0001, now, 0.05);
        this.rattleLfoGain?.gain.setTargetAtTime(0.0, now, 0.05);
        this.turboGain?.gain.setTargetAtTime(0.0001, now, 0.05);
        this.tireRollGain?.gain.setTargetAtTime(0.0001, now, 0.05);
        this.tireScreechGain?.gain.setTargetAtTime(0.0001, now, 0.04);
        this.windGain?.gain.setTargetAtTime(0.0001, now, 0.05);
        this.brakeGain?.gain.setTargetAtTime(0.0001, now, 0.04);
        this.steamGain?.gain.setTargetAtTime(0.0001, now, 0.05);
      }
      return;
    }

    // Avoid creating an AudioContext before the first user gesture (prevents browser autoplay warnings)
    if (!this.hasUserGesture && !this.ctx) {
      return;
    }

    try {
      this.ensureContext();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } catch {
      // Ignore Web Audio errors in headless/restricted environments
    }
  }

  /**
   * Realistic 3-stage ignition ceremony:
   * 1) Interior relay click + high-pressure electric fuel pump prime hum
   * 2) High-torque starter pinion whine + 4-5 compression-stroke chugs & engine mount rattle
   * 3) Explosive cross-plane V8 cold-start exhaust bark with sub-bass punch & idle settle
   */
  public triggerIgnitionFlare(engineHealth = 1.0, hoodOpen = false): void {
    if (!this.enabled) return;
    try {
      this.ensureContext();
      const bus = this.getMainBus();
      if (
        !this.ctx ||
        !bus ||
        !this.oscBankA ||
        !this.oscBankB ||
        !this.oscSub ||
        !this.oscHarmonic ||
        !this.engineLowpass ||
        !this.engineMasterGain ||
        !this.whiteNoiseBuffer ||
        !this.pinkNoiseBuffer
      ) {
        return;
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }

      const now = this.ctx.currentTime;
      const health = Math.max(0, Math.min(1, engineHealth));
      const hoodBoost = hoodOpen ? 1.38 : 1.0;

      // Stage 0: Crisp ignition button/relay click + electric fuel-pump prime hum (0.00s .. 0.14s)
      const relaySrc = this.ctx.createBufferSource();
      relaySrc.buffer = this.whiteNoiseBuffer;
      const relayBp = this.ctx.createBiquadFilter();
      relayBp.type = 'bandpass';
      relayBp.frequency.value = 3400;
      relayBp.Q.value = 5.0;
      const relayGain = this.ctx.createGain();
      relayGain.gain.setValueAtTime(0.065, now);
      relayGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
      relaySrc.connect(relayBp);
      relayBp.connect(relayGain);
      relayGain.connect(this.getDirectBus() ?? bus);
      relaySrc.start(now);
      relaySrc.stop(now + 0.025);

      const pumpOsc = this.ctx.createOscillator();
      const pumpGain = this.ctx.createGain();
      pumpOsc.type = 'sine';
      pumpOsc.frequency.setValueAtTime(640, now + 0.01);
      pumpOsc.frequency.linearRampToValueAtTime(720, now + 0.14);
      pumpGain.gain.setValueAtTime(0.001, now + 0.01);
      pumpGain.gain.linearRampToValueAtTime(0.016, now + 0.04);
      pumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      pumpOsc.connect(pumpGain);
      pumpGain.connect(bus);
      pumpOsc.start(now + 0.01);
      pumpOsc.stop(now + 0.17);

      // Stage 1: Rhythmic high-torque starter motor cranking + compression chugs (0.08s .. 0.48s)
      const crankStart = now + 0.07;
      const crankPulses = health < 0.55 ? 5 : 4;
      const crankStep = 0.098;
      for (let i = 0; i < crankPulses; i++) {
        const t0 = crankStart + i * crankStep;

        // Starter gear whine (high harmonic + compression load dip)
        const starterOsc = this.ctx.createOscillator();
        const starterWhine = this.ctx.createOscillator();
        const starterFilter = this.ctx.createBiquadFilter();
        const starterGain = this.ctx.createGain();

        starterOsc.type = 'sawtooth';
        starterOsc.frequency.setValueAtTime(128 + (i % 2) * 12, t0);
        starterOsc.frequency.exponentialRampToValueAtTime(78, t0 + 0.082);

        starterWhine.type = 'triangle';
        starterWhine.frequency.setValueAtTime(680 + i * 18, t0);
        starterWhine.frequency.exponentialRampToValueAtTime(510, t0 + 0.082);

        starterFilter.type = 'bandpass';
        starterFilter.frequency.value = 540;
        starterFilter.Q.value = 1.8;

        starterGain.gain.setValueAtTime(0.001, t0);
        starterGain.gain.linearRampToValueAtTime(0.088 * hoodBoost, t0 + 0.018);
        starterGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);

        const whineAtten = this.ctx.createGain();
        whineAtten.gain.value = 0.28;
        starterOsc.connect(starterFilter);
        starterWhine.connect(whineAtten);
        whineAtten.connect(starterFilter);
        starterFilter.connect(starterGain);
        starterGain.connect(bus);
        starterOsc.start(t0);
        starterWhine.start(t0);
        starterOsc.stop(t0 + 0.095);
        starterWhine.stop(t0 + 0.095);

        // Engine-mount & timing-chain rattle burst per compression stroke
        const ratSrc = this.ctx.createBufferSource();
        ratSrc.buffer = this.whiteNoiseBuffer;
        const ratBp = this.ctx.createBiquadFilter();
        ratBp.type = 'bandpass';
        ratBp.frequency.value = 1650 + i * 95;
        ratBp.Q.value = 3.8;
        const ratGain = this.ctx.createGain();
        const ratAmp = (0.042 + (1 - health) * 0.09) * hoodBoost;
        ratGain.gain.setValueAtTime(ratAmp, t0);
        ratGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.08);
        ratSrc.connect(ratBp);
        ratBp.connect(ratGain);
        ratGain.connect(bus);
        ratSrc.start(t0);
        ratSrc.stop(t0 + 0.088);
      }

      // Stage 2: Explosive Twin-Turbo V8 Cold-Start Bark (sub-bass chest punch + exhaust blast)
      const fireAt = crankStart + crankPulses * crankStep;

      const barkSub = this.ctx.createOscillator();
      const barkSubGain = this.ctx.createGain();
      barkSub.type = 'sine';
      barkSub.frequency.setValueAtTime(118, fireAt);
      barkSub.frequency.exponentialRampToValueAtTime(42, fireAt + 0.38);
      barkSubGain.gain.setValueAtTime(0.001, fireAt);
      barkSubGain.gain.linearRampToValueAtTime(0.32, fireAt + 0.03);
      barkSubGain.gain.exponentialRampToValueAtTime(0.001, fireAt + 0.44);
      barkSub.connect(barkSubGain);
      barkSubGain.connect(bus);
      barkSub.start(fireAt);
      barkSub.stop(fireAt + 0.46);

      // Exhaust tailpipe air-blast transient on cold-start ignition
      const blastSrc = this.ctx.createBufferSource();
      blastSrc.buffer = this.pinkNoiseBuffer;
      const blastBp = this.ctx.createBiquadFilter();
      blastBp.type = 'bandpass';
      blastBp.frequency.setValueAtTime(520, fireAt);
      blastBp.frequency.exponentialRampToValueAtTime(190, fireAt + 0.34);
      blastBp.Q.value = 1.2;
      const blastGain = this.ctx.createGain();
      blastGain.gain.setValueAtTime(0.001, fireAt);
      blastGain.gain.linearRampToValueAtTime(0.24 * hoodBoost, fireAt + 0.032);
      blastGain.gain.exponentialRampToValueAtTime(0.001, fireAt + 0.38);
      blastSrc.connect(blastBp);
      blastBp.connect(blastGain);
      blastGain.connect(bus);
      blastSrc.start(fireAt);
      blastSrc.stop(fireAt + 0.40);

      // Stage 3: Main V8 oscillator flare & settle to lumpy idle
      this.engineMasterGain.gain.cancelScheduledValues(now);
      this.engineMasterGain.gain.setValueAtTime(0.012, now);
      this.engineMasterGain.gain.setValueAtTime(0.02, fireAt);
      this.engineMasterGain.gain.linearRampToValueAtTime(0.24 * hoodBoost, fireAt + 0.085);
      this.engineMasterGain.gain.exponentialRampToValueAtTime(0.115 * hoodBoost, fireAt + 1.15);

      this.oscBankA.frequency.cancelScheduledValues(now);
      this.oscBankA.frequency.setValueAtTime(18, now);
      this.oscBankA.frequency.setValueAtTime(22, fireAt);
      this.oscBankA.frequency.linearRampToValueAtTime(64, fireAt + 0.11);
      this.oscBankA.frequency.exponentialRampToValueAtTime(27.5, fireAt + 1.15);

      this.oscBankB.frequency.cancelScheduledValues(now);
      this.oscBankB.frequency.setValueAtTime(18.1, now);
      this.oscBankB.frequency.setValueAtTime(22.15, fireAt);
      this.oscBankB.frequency.linearRampToValueAtTime(64.4, fireAt + 0.11);
      this.oscBankB.frequency.exponentialRampToValueAtTime(27.68, fireAt + 1.15);

      this.engineLowpass.frequency.cancelScheduledValues(now);
      this.engineLowpass.frequency.setValueAtTime(190, now);
      this.engineLowpass.frequency.linearRampToValueAtTime(1150, fireAt + 0.11);
      this.engineLowpass.frequency.exponentialRampToValueAtTime(340, fireAt + 1.15);
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Natural V8 shutdown compression unwind + hot catalytic converter cooling metal ticks.
   */
  public triggerEngineShutdown(): void {
    if (!this.enabled) return;
    try {
      this.ensureContext();
      const bus = this.getMainBus();
      if (!this.ctx || !bus || !this.oscBankA || !this.oscBankB || !this.engineMasterGain) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.oscBankA.frequency.cancelScheduledValues(now);
      this.oscBankA.frequency.exponentialRampToValueAtTime(13, now + 0.36);
      this.oscBankB.frequency.cancelScheduledValues(now);
      this.oscBankB.frequency.exponentialRampToValueAtTime(13.1, now + 0.36);
      this.engineMasterGain.gain.cancelScheduledValues(now);
      this.engineMasterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.40);
      this.exhaustRaspGain?.gain.setTargetAtTime(0.0001, now, 0.05);
      this.rattleGain?.gain.setTargetAtTime(0.0001, now, 0.06);
      this.rattleLfoGain?.gain.setTargetAtTime(0.0, now, 0.06);
      this.turboGain?.gain.setTargetAtTime(0.0001, now, 0.08);

      // Subtle hot exhaust metal cooling pings (tink... tink...)
      const tickOffsets = [0.52, 1.18, 2.05];
      for (let i = 0; i < tickOffsets.length; i++) {
        const t = now + tickOffsets[i];
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(4200 + i * 480, t);
        osc.frequency.exponentialRampToValueAtTime(3100, t + 0.032);
        g.gain.setValueAtTime(0.014, t);
        g.gain.exponentialRampToValueAtTime(0.0004, t + 0.036);
        osc.connect(g);
        g.connect(bus);
        osc.start(t);
        osc.stop(t + 0.04);
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Dual-clutch 8-speed gear shift acoustics:
   * - Upshift under load: crisp ignition-cut "BRAP / DSG pop"
   * - Downshift: aggressive rev-match throttle blip bark
   */
  public triggerGearShiftSound(isUpshift: boolean, rpm: number, throttleLoad: number): void {
    if (!this.enabled) return;
    try {
      this.ensureContext();
      const bus = this.getMainBus();
      if (!this.ctx || !bus || !this.pinkNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      const load = Math.max(0.25, Math.min(1, throttleLoad));

      if (isUpshift) {
        // Signature twin-turbo V8 dual-clutch ignition-cut exhaust BRAP (55ms)
        const brapOsc = this.ctx.createOscillator();
        const brapGain = this.ctx.createGain();
        brapOsc.type = 'sawtooth';
        const f0 = Math.max(70, Math.min(240, (rpm / 60) * 2.2));
        brapOsc.frequency.setValueAtTime(f0, now);
        brapOsc.frequency.exponentialRampToValueAtTime(f0 * 0.52, now + 0.075);

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 340 + load * 260;
        bp.Q.value = 1.4;

        brapGain.gain.setValueAtTime(0.001, now);
        brapGain.gain.linearRampToValueAtTime(0.16 * load, now + 0.012);
        brapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.088);

        brapOsc.connect(bp);
        bp.connect(brapGain);
        brapGain.connect(bus);
        brapOsc.start(now);
        brapOsc.stop(now + 0.095);

        // Accompanying exhaust pressure pop
        const popSrc = this.ctx.createBufferSource();
        popSrc.buffer = this.pinkNoiseBuffer;
        const popFilter = this.ctx.createBiquadFilter();
        popFilter.type = 'bandpass';
        popFilter.frequency.value = 480;
        popFilter.Q.value = 1.1;
        const popGain = this.ctx.createGain();
        popGain.gain.setValueAtTime(0.14 * load, now);
        popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
        popSrc.connect(popFilter);
        popFilter.connect(popGain);
        popGain.connect(bus);
        popSrc.start(now);
        popSrc.stop(now + 0.078);
      } else {
        // Aggressive downshift rev-match bark + subtle overrun crackle
        const blipOsc = this.ctx.createOscillator();
        const blipGain = this.ctx.createGain();
        blipOsc.type = 'triangle';
        blipOsc.frequency.setValueAtTime(95, now);
        blipOsc.frequency.exponentialRampToValueAtTime(165, now + 0.065);
        blipOsc.frequency.exponentialRampToValueAtTime(80, now + 0.18);
        blipGain.gain.setValueAtTime(0.001, now);
        blipGain.gain.linearRampToValueAtTime(0.13, now + 0.045);
        blipGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
        blipOsc.connect(blipGain);
        blipGain.connect(bus);
        blipOsc.start(now);
        blipOsc.stop(now + 0.21);
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Twin-turbo blow-off valve (BOV) & subtle compressor surge flutter ("psshhh-tu-tu-tu").
   */
  public triggerTurboBov(intensity: number, hoodOpen = false): void {
    if (!this.enabled) return;
    const nowPerf = performance.now();
    if (nowPerf - this.lastBovTime < 260) return;
    this.lastBovTime = nowPerf;

    try {
      this.ensureContext();
      const bus = this.getMainBus();
      if (!this.ctx || !bus || !this.whiteNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      const amp = Math.max(0.2, Math.min(1, intensity)) * (hoodOpen ? 1.45 : 1.0);

      // 3 rapid fluttering air-release pulses (compressor surge / diverter valve)
      const pulses = amp > 0.55 ? 3 : 2;
      for (let i = 0; i < pulses; i++) {
        const t0 = now + i * 0.062;
        const decay = 1 - i * 0.28;
        const src = this.ctx.createBufferSource();
        src.buffer = this.whiteNoiseBuffer;

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(3800 - i * 450, t0);
        bp.frequency.exponentialRampToValueAtTime(1650, t0 + 0.085);
        bp.Q.value = 3.2;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.062 * amp * decay, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.095);

        src.connect(bp);
        bp.connect(g);
        g.connect(bus);
        src.start(t0);
        src.stop(t0 + 0.105);
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Sport-exhaust overrun pop / crackle when lifting off the throttle at elevated RPM.
   */
  private triggerExhaustPop(intensity: number): void {
    if (!this.ctx || !this.pinkNoiseBuffer) return;
    const bus = this.getMainBus();
    if (!bus) return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.2, Math.min(1.0, intensity));

    // Crisp unburnt-fuel exhaust detonation crackle
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420 + Math.random() * 520, now);
    bp.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14 * amp, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.048 + Math.random() * 0.035);

    src.connect(bp);
    bp.connect(g);
    g.connect(bus);
    src.start(now);
    src.stop(now + 0.095);

    // Low tailpipe resonance thump
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(115 + Math.random() * 35, now);
    thump.frequency.exponentialRampToValueAtTime(46, now + 0.055);
    tg.gain.setValueAtTime(0.10 * amp, now);
    tg.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);
    thump.connect(tg);
    tg.connect(bus);
    thump.start(now);
    thump.stop(now + 0.068);
  }

  /**
   * Dramatic mechanical engine breakdown: cast-iron rod-seize clang, serpentine belt chirp,
   * choking sputter-stall & pressurized boiling radiator steam blowout.
   */
  public triggerEngineBreakdown(): void {
    if (!this.enabled) return;
    try {
      this.ensureContext();
      const bus = this.getMainBus();
      if (!this.ctx || !bus || !this.whiteNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;

      this.engineMasterGain?.gain.cancelScheduledValues(now);
      this.engineMasterGain?.gain.setTargetAtTime(0.0001, now, 0.10);
      this.exhaustRaspGain?.gain.setTargetAtTime(0.0001, now, 0.06);
      this.rattleGain?.gain.setTargetAtTime(0.0001, now, 0.08);
      this.rattleLfoGain?.gain.setTargetAtTime(0.0, now, 0.08);
      this.turboGain?.gain.setTargetAtTime(0.0001, now, 0.06);

      // 1. Heavy metallic rod-snap / seized crank clang
      const clunk = this.ctx.createOscillator();
      const clunkGain = this.ctx.createGain();
      clunk.type = 'sawtooth';
      clunk.frequency.setValueAtTime(195, now);
      clunk.frequency.exponentialRampToValueAtTime(32, now + 0.30);
      clunkGain.gain.setValueAtTime(0.28, now);
      clunkGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      clunk.connect(clunkGain);
      clunkGain.connect(bus);
      clunk.start(now);
      clunk.stop(now + 0.36);

      // Brief serpentine belt slip chirp
      const belt = this.ctx.createOscillator();
      const beltGain = this.ctx.createGain();
      belt.type = 'triangle';
      belt.frequency.setValueAtTime(2400, now + 0.02);
      belt.frequency.exponentialRampToValueAtTime(1150, now + 0.16);
      beltGain.gain.setValueAtTime(0.055, now + 0.02);
      beltGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      belt.connect(beltGain);
      beltGain.connect(bus);
      belt.start(now + 0.02);
      belt.stop(now + 0.19);

      // 2. Two dying sputter-stall coughs
      for (let i = 0; i < 2; i++) {
        const t = now + 0.17 + i * 0.19;
        const cough = this.ctx.createOscillator();
        const cg = this.ctx.createGain();
        cough.type = 'triangle';
        cough.frequency.setValueAtTime(64 - i * 16, t);
        cough.frequency.exponentialRampToValueAtTime(22, t + 0.14);
        cg.gain.setValueAtTime(0.15, t);
        cg.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        cough.connect(cg);
        cg.connect(bus);
        cough.start(t);
        cough.stop(t + 0.17);
      }

      // 3. Pressurized radiator steam blowout hiss (0.10s .. 1.45s)
      const steamSrc = this.ctx.createBufferSource();
      steamSrc.buffer = this.whiteNoiseBuffer;
      const steamHp = this.ctx.createBiquadFilter();
      steamHp.type = 'bandpass';
      steamHp.frequency.setValueAtTime(3400, now + 0.08);
      steamHp.frequency.exponentialRampToValueAtTime(1650, now + 1.38);
      steamHp.Q.value = 1.5;

      const steamGain = this.ctx.createGain();
      steamGain.gain.setValueAtTime(0.001, now + 0.08);
      steamGain.gain.linearRampToValueAtTime(0.16, now + 0.22);
      steamGain.gain.exponentialRampToValueAtTime(0.001, now + 1.40);

      steamSrc.connect(steamHp);
      steamHp.connect(steamGain);
      steamGain.connect(bus);
      steamSrc.start(now + 0.08);
      steamSrc.stop(now + 1.44);
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Realistic failed starter cranking (sharp solenoid clicks + labored dying flywheel groan)
   * when trying to start or rev a broken-down car.
   */
  public triggerFailedCrank(hoodOpen = false): void {
    if (!this.enabled) return;
    const nowPerf = performance.now();
    if (nowPerf - this.lastFailedCrankTime < 520) return;
    this.lastFailedCrankTime = nowPerf;

    try {
      this.ensureContext();
      const bus = this.getMainBus();
      if (!this.ctx || !bus || !this.whiteNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      const boost = hoodOpen ? 1.35 : 1.0;

      for (let i = 0; i < 3; i++) {
        const t = now + i * 0.16;

        // Sharp solenoid relay click
        const clickSrc = this.ctx.createBufferSource();
        clickSrc.buffer = this.whiteNoiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 2600;
        bp.Q.value = 4.8;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.11 * boost, t);
        cg.gain.exponentialRampToValueAtTime(0.001, t + 0.028);
        clickSrc.connect(bp);
        bp.connect(cg);
        cg.connect(bus);
        clickSrc.start(t);
        clickSrc.stop(t + 0.036);

        // Labored dying starter groan slowing down each stroke
        const groan = this.ctx.createOscillator();
        const gf = this.ctx.createBiquadFilter();
        const gg = this.ctx.createGain();
        groan.type = 'sawtooth';
        groan.frequency.setValueAtTime(86 - i * 14, t + 0.014);
        groan.frequency.exponentialRampToValueAtTime(38 - i * 5, t + 0.13);
        gf.type = 'lowpass';
        gf.frequency.value = 360;
        gg.gain.setValueAtTime(0.11 * boost, t + 0.014);
        gg.gain.exponentialRampToValueAtTime(0.001, t + 0.135);
        groan.connect(gf);
        gf.connect(gg);
        gg.connect(bus);
        groan.start(t + 0.014);
        groan.stop(t + 0.142);
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Tailored mechanical latch, hydraulic gas-strut, and sealed German luxury thud acoustics
   * differentiated by panel type (door, hood, trunk) and open vs close motion.
   */
  public triggerPanelLatchSound(opening: boolean, panelType: PanelAudioType = 'door'): void {
    if (!this.enabled) return;
    try {
      this.ensureContext();
      const bus = this.getDirectBus();
      if (!this.ctx || !bus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;

      if (panelType === 'door') {
        if (opening) {
          // Crisp handle pull click + rubber weatherstrip release
          const click = this.ctx.createBufferSource();
          click.buffer = this.whiteNoiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 2400;
          bp.Q.value = 3.2;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.075, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
          click.connect(bp);
          bp.connect(g);
          g.connect(bus);
          click.start(now);
          click.stop(now + 0.055);

          const mech = this.ctx.createOscillator();
          const mg = this.ctx.createGain();
          mech.type = 'triangle';
          mech.frequency.setValueAtTime(280, now + 0.02);
          mech.frequency.exponentialRampToValueAtTime(110, now + 0.09);
          mg.gain.setValueAtTime(0.05, now + 0.02);
          mg.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
          mech.connect(mg);
          mg.connect(bus);
          mech.start(now + 0.02);
          mech.stop(now + 0.11);
        } else {
          // Iconic heavy luxury-sedan sealed door THUD (deep cabin air pressure + dual latch click)
          const thud = this.ctx.createOscillator();
          const tg = this.ctx.createGain();
          thud.type = 'sine';
          thud.frequency.setValueAtTime(108, now);
          thud.frequency.exponentialRampToValueAtTime(38, now + 0.11);
          tg.gain.setValueAtTime(0.24, now);
          tg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
          thud.connect(tg);
          tg.connect(bus);
          thud.start(now);
          thud.stop(now + 0.14);

          const seal = this.ctx.createBufferSource();
          seal.buffer = this.pinkNoiseBuffer;
          const lp = this.ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 520;
          const sg = this.ctx.createGain();
          sg.gain.setValueAtTime(0.14, now);
          sg.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
          seal.connect(lp);
          lp.connect(sg);
          sg.connect(bus);
          seal.start(now);
          seal.stop(now + 0.095);
        }
      } else if (panelType === 'hood') {
        if (opening) {
          // Metallic hood latch pop + pressurized twin gas-strut hydraulic lift hiss
          const pop = this.ctx.createOscillator();
          const pg = this.ctx.createGain();
          pop.type = 'triangle';
          pop.frequency.setValueAtTime(420, now);
          pop.frequency.exponentialRampToValueAtTime(150, now + 0.065);
          pg.gain.setValueAtTime(0.08, now);
          pg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
          pop.connect(pg);
          pg.connect(bus);
          pop.start(now);
          pop.stop(now + 0.08);

          // Twin pneumatic strut soft hiss
          const hiss = this.ctx.createBufferSource();
          hiss.buffer = this.whiteNoiseBuffer;
          const hp = this.ctx.createBiquadFilter();
          hp.type = 'bandpass';
          hp.frequency.setValueAtTime(2200, now + 0.05);
          hp.frequency.linearRampToValueAtTime(1500, now + 0.42);
          hp.Q.value = 2.4;
          const hg = this.ctx.createGain();
          hg.gain.setValueAtTime(0.001, now + 0.05);
          hg.gain.linearRampToValueAtTime(0.036, now + 0.12);
          hg.gain.exponentialRampToValueAtTime(0.0008, now + 0.44);
          hiss.connect(hp);
          hp.connect(hg);
          hg.connect(bus);
          hiss.start(now + 0.05);
          hiss.stop(now + 0.46);
        } else {
          // Solid aluminum hood drop-slam + dual striker latch lock
          const slam = this.ctx.createOscillator();
          const sg = this.ctx.createGain();
          slam.type = 'triangle';
          slam.frequency.setValueAtTime(135, now);
          slam.frequency.exponentialRampToValueAtTime(44, now + 0.12);
          sg.gain.setValueAtTime(0.22, now);
          sg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
          slam.connect(sg);
          sg.connect(bus);
          slam.start(now);
          slam.stop(now + 0.15);

          const latch = this.ctx.createBufferSource();
          latch.buffer = this.whiteNoiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1450;
          bp.Q.value = 2.2;
          const lg = this.ctx.createGain();
          lg.gain.setValueAtTime(0.11, now + 0.01);
          lg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
          latch.connect(bp);
          bp.connect(lg);
          lg.connect(bus);
          latch.start(now + 0.01);
          latch.stop(now + 0.085);
        }
      } else {
        // Trunk: electric motorized solenoid release whirr on open, crisp decklid thunk on close
        if (opening) {
          const motor = this.ctx.createOscillator();
          const mg = this.ctx.createGain();
          motor.type = 'sawtooth';
          motor.frequency.setValueAtTime(310, now);
          motor.frequency.linearRampToValueAtTime(440, now + 0.16);
          const mf = this.ctx.createBiquadFilter();
          mf.type = 'bandpass';
          mf.frequency.value = 920;
          mf.Q.value = 2.0;
          mg.gain.setValueAtTime(0.001, now);
          mg.gain.linearRampToValueAtTime(0.045, now + 0.03);
          mg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          motor.connect(mf);
          mf.connect(mg);
          mg.connect(bus);
          motor.start(now);
          motor.stop(now + 0.24);
        } else {
          const thunk = this.ctx.createOscillator();
          const tg = this.ctx.createGain();
          thunk.type = 'sine';
          thunk.frequency.setValueAtTime(122, now);
          thunk.frequency.exponentialRampToValueAtTime(46, now + 0.10);
          tg.gain.setValueAtTime(0.19, now);
          tg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
          thunk.connect(tg);
          tg.connect(bus);
          thunk.start(now);
          thunk.stop(now + 0.13);
        }
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Realistic first-person asphalt footstep crunch (heel-strike + gritty toe-off),
   * synchronized to the walking/sprinting camera head-bob cadence.
   */
  public triggerFootstepSound(isSprinting: boolean, stepIndex: number): void {
    if (!this.enabled) return;
    const nowPerf = performance.now();
    const minInterval = isSprinting ? 235 : 350;
    if (nowPerf - this.lastFootstepTime < minInterval) return;
    this.lastFootstepTime = nowPerf;

    try {
      this.ensureContext();
      const bus = this.getDirectBus();
      if (!this.ctx || !bus || !this.pinkNoiseBuffer || !this.whiteNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      const alt = stepIndex % 2 === 0 ? 1.0 : 0.92;
      const energy = isSprinting ? 1.38 : 1.0;

      // 1. Rubber shoe heel impact thump on asphalt
      const heel = this.ctx.createOscillator();
      const hg = this.ctx.createGain();
      heel.type = 'sine';
      heel.frequency.setValueAtTime(105 * alt, now);
      heel.frequency.exponentialRampToValueAtTime(44, now + 0.055);
      hg.gain.setValueAtTime(0.072 * energy, now);
      hg.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
      heel.connect(hg);
      hg.connect(bus);
      heel.start(now);
      heel.stop(now + 0.072);

      // 2. Fine asphalt grit scrape & shoe sole scuff
      const grit = this.ctx.createBufferSource();
      grit.buffer = this.pinkNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime((1250 + (stepIndex % 3) * 180) * alt, now);
      bp.Q.value = 1.6;
      const gg = this.ctx.createGain();
      gg.gain.setValueAtTime(0.048 * energy, now + 0.006);
      gg.gain.exponentialRampToValueAtTime(0.0008, now + (isSprinting ? 0.085 : 0.11));
      grit.connect(bp);
      bp.connect(gg);
      gg.connect(bus);
      grit.start(now + 0.006);
      grit.stop(now + 0.12);
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Multi-layered material-aware collision audio (sub-bass structural thump, pink-noise
   * body crunch, steel resonance ring, heavy panel tear & tumbling asphalt debris scatter).
   */
  public triggerCollisionSound(impactSpeed: number, material: ColliderMaterial): void {
    if (!this.enabled) return;
    const nowPerf = performance.now();
    if (nowPerf - this.lastImpactAudioTime < 65) return;
    this.lastImpactAudioTime = nowPerf;

    try {
      this.ensureContext();
      const bus = this.getDirectBus();
      if (!this.ctx || !bus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }

      const now = this.ctx.currentTime;
      const norm = Math.max(0.08, Math.min(1.0, (impactSpeed - 1.0) / 28.0));

      // 1. Deep chassis structural sub-thump
      const thumpOsc = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      thumpOsc.type = material === 'wood' || material === 'rubber' ? 'sine' : 'triangle';
      const startFreq =
        material === 'wood'
          ? 88 + norm * 36
          : material === 'rubber'
            ? 72 + norm * 25
            : 128 + norm * 80;
      thumpOsc.frequency.setValueAtTime(startFreq, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(26, now + 0.15 + norm * 0.20);

      const thumpAmp = (0.11 + norm * 0.38) * (material === 'rubber' ? 0.72 : 1.0);
      thumpGain.gain.setValueAtTime(thumpAmp, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18 + norm * 0.26);
      thumpOsc.connect(thumpGain);
      thumpGain.connect(bus);
      thumpOsc.start(now);
      thumpOsc.stop(now + 0.48);

      // 2. Rich pink-noise sheet-metal crumple & bumper crush
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.pinkNoiseBuffer;
      const noiseFilter = this.ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(
        material === 'wood'
          ? 420 + norm * 420
          : material === 'metal' || material === 'barrier' || material === 'vehicle'
            ? 880 + norm * 1450
            : 620 + norm * 920,
        now,
      );
      noiseFilter.frequency.exponentialRampToValueAtTime(240, now + 0.14 + norm * 0.34);
      noiseFilter.Q.value = material === 'metal' || material === 'barrier' ? 2.4 : 1.05;

      const noiseGain = this.ctx.createGain();
      const crunchDur = 0.09 + norm * 0.38;
      noiseGain.gain.setValueAtTime(0.07 + norm * 0.32, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + crunchDur);
      noiseSrc.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(bus);
      if (this.reverbNode) noiseGain.connect(this.reverbNode);
      noiseSrc.start(now);
      noiseSrc.stop(now + crunchDur + 0.02);

      // 3. Metallic panel resonance ring for steel barriers, poles, or vehicles
      if (
        norm > 0.2 &&
        (material === 'metal' || material === 'barrier' || material === 'vehicle')
      ) {
        const ringOsc = this.ctx.createOscillator();
        const ringGain = this.ctx.createGain();
        ringOsc.type = 'sine';
        ringOsc.frequency.setValueAtTime(material === 'metal' ? 680 : 415, now);
        ringOsc.frequency.exponentialRampToValueAtTime(185, now + 0.28 + norm * 0.22);
        ringGain.gain.setValueAtTime(0.045 + norm * 0.11, now);
        ringGain.gain.exponentialRampToValueAtTime(0.001, now + 0.30 + norm * 0.24);
        ringOsc.connect(ringGain);
        ringGain.connect(bus);
        ringOsc.start(now);
        ringOsc.stop(now + 0.56);
      }

      // 4. Heavy structural chassis tear + skittering asphalt debris clatter on moderate/severe impacts
      if (norm > 0.45) {
        const tearSrc = this.ctx.createBufferSource();
        tearSrc.buffer = this.whiteNoiseBuffer;
        const tearFilter = this.ctx.createBiquadFilter();
        tearFilter.type = 'bandpass';
        tearFilter.frequency.setValueAtTime(1700, now + 0.03);
        tearFilter.frequency.exponentialRampToValueAtTime(380, now + 0.52);
        tearFilter.Q.value = 3.0;

        const tearGain = this.ctx.createGain();
        tearGain.gain.setValueAtTime(0.001, now);
        tearGain.gain.linearRampToValueAtTime(0.20 * norm, now + 0.045);
        tearGain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
        tearSrc.connect(tearFilter);
        tearFilter.connect(tearGain);
        tearGain.connect(bus);
        tearSrc.start(now + 0.02);
        tearSrc.stop(now + 0.60);

        // Cascading broken plastic/metal debris bouncing on pavement
        const bounceCount = norm > 0.72 ? 5 : 3;
        for (let b = 0; b < bounceCount; b++) {
          const t = now + 0.14 + b * (0.085 + b * 0.022);
          const debSrc = this.ctx.createBufferSource();
          debSrc.buffer = this.whiteNoiseBuffer;
          const debBp = this.ctx.createBiquadFilter();
          debBp.type = 'bandpass';
          debBp.frequency.value = 1400 + b * 360;
          debBp.Q.value = 4.0;
          const debG = this.ctx.createGain();
          debG.gain.setValueAtTime(0.055 * norm * (1 - b * 0.14), t);
          debG.gain.exponentialRampToValueAtTime(0.0008, t + 0.055);
          debSrc.connect(debBp);
          debBp.connect(debG);
          debG.connect(bus);
          debSrc.start(t);
          debSrc.stop(t + 0.065);
        }
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Realistic automotive laminated/tempered glass fracture & cascading shard scatter.
   */
  public triggerGlassShatterSound(intensity: number): void {
    if (!this.enabled) return;
    try {
      this.ensureContext();
      const bus = this.getDirectBus();
      if (!this.ctx || !bus || !this.whiteNoiseBuffer) return;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      const amp = Math.max(0.18, Math.min(1.0, intensity));

      // Crisp high-frequency glass explosion burst
      const burstSrc = this.ctx.createBufferSource();
      burstSrc.buffer = this.whiteNoiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3200, now);

      const burstGain = this.ctx.createGain();
      burstGain.gain.setValueAtTime(0.20 * amp, now);
      burstGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28 + amp * 0.20);
      burstSrc.connect(hp);
      hp.connect(burstGain);
      burstGain.connect(bus);
      if (this.reverbNode) burstGain.connect(this.reverbNode);
      burstSrc.start(now);
      burstSrc.stop(now + 0.50);

      // Multi-shard crystalline scatter tinkles hitting the tarmac
      const freqs = [2680, 3490, 4310, 5140, 5980, 6840];
      for (let i = 0; i < freqs.length; i++) {
        const delay = i * 0.036 + (i % 2) * 0.015;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freqs[i], now + delay);
        osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.84, now + delay + 0.10);
        g.gain.setValueAtTime(0.032 * amp * (1 - i * 0.08), now + delay);
        g.gain.exponentialRampToValueAtTime(0.0006, now + delay + 0.115);
        osc.connect(g);
        g.connect(bus);
        osc.start(now + delay);
        osc.stop(now + delay + 0.13);
      }
    } catch {
      // Ignore Web Audio errors
    }
  }

  /**
   * Real-time continuous acoustic update loop driving V8 cross-plane banks, exhaust rasp,
   * twin-turbo spool & BOV, exhaust overrun crackles, tire roll/screech, wind rush, brakes & steam.
   */
  public update(
    rpm: number,
    throttleActive: boolean,
    options: EngineAudioUpdateOptions = {},
  ): void {
    if (
      !this.enabled ||
      !this.ctx ||
      !this.oscBankA ||
      !this.oscBankB ||
      !this.oscSub ||
      !this.oscHarmonic ||
      !this.engineLowpass ||
      !this.engineMasterGain
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const dt = Math.max(0.005, Math.min(0.08, options.dt ?? 0.016));
    const throttleLoad = options.throttleLoad ?? (throttleActive ? 1.0 : 0.0);
    const engineBroken = options.engineBroken ?? false;
    const effectiveRpm = engineBroken ? 0 : rpm;

    // Step turbo boost model & fire BOV flutter on lift-off from boost
    const turboStep = stepTurboBoostModel(
      this.boostPressure,
      effectiveRpm,
      throttleLoad,
      false,
      dt,
    );
    this.boostPressure = turboStep.boost;
    if (turboStep.bovTriggered) {
      this.triggerTurboBov(turboStep.bovIntensity, options.hoodOpen ?? false);
    }

    // Arm & schedule authentic sport-exhaust overrun crackle-pops when lifting throttle at high RPM
    if (throttleLoad > 0.55 && effectiveRpm > 3300) {
      this.overrunCrackleArmed = true;
    }
    if (
      this.overrunCrackleArmed &&
      this.prevThrottleLoad > 0.25 &&
      throttleLoad < 0.08 &&
      effectiveRpm > 2900
    ) {
      this.overrunCrackleArmed = false;
      this.overrunRemainingPops = effectiveRpm > 4600 ? 4 : 2;
      this.lastCrackleTime = performance.now() - 80;
    }
    if (this.overrunRemainingPops > 0 && throttleLoad < 0.1 && effectiveRpm > 2100) {
      const nowPerf = performance.now();
      if (nowPerf - this.lastCrackleTime > 115 + Math.random() * 95) {
        this.lastCrackleTime = nowPerf;
        this.overrunRemainingPops--;
        const popIntensity = Math.min(1, (effectiveRpm - 1800) / 4200);
        this.triggerExhaustPop(popIntensity);
      }
    } else if (throttleLoad > 0.2 || effectiveRpm < 1600) {
      this.overrunRemainingPops = 0;
    }

    const acousticEnv: AcousticEnvironmentState = {
      rpm: effectiveRpm,
      speedKmh: options.speedKmh ?? 0,
      throttleLoad,
      brakeActive: options.brakeActive ?? false,
      handbrakeActive: options.handbrakeActive ?? false,
      steerAngleRad: options.steerAngleRad ?? 0,
      hoodOpen: options.hoodOpen ?? false,
      doorOpen: options.doorOpen ?? false,
      isInsideCar: options.isInsideCar ?? false,
      rattleIntensity: options.rattleIntensity ?? 0,
      engineHealth: options.engineHealth ?? 1.0,
      engineBroken,
      listenerDistanceM: options.listenerDistanceM ?? 0,
      isStudioRoom: options.isStudioRoom ?? false,
    };

    const params = computeAutomotiveAcousticParams(acousticEnv, this.boostPressure, now);

    // Acoustic perspective filter & studio/outdoor reverb blend
    this.perspectiveFilter?.frequency.setTargetAtTime(params.cabinMuffleCutoffHz, now, 0.06);
    this.reverbWetGain?.gain.setTargetAtTime(params.reverbWetGain, now, 0.08);

    // Cross-plane V8 oscillators & exhaust sculpture
    this.oscBankA.frequency.setTargetAtTime(params.bankAFreqHz, now, 0.035);
    this.oscBankB.frequency.setTargetAtTime(params.bankBFreqHz, now, 0.035);
    this.oscSub.frequency.setTargetAtTime(params.subFreqHz, now, 0.035);
    this.oscHarmonic.frequency.setTargetAtTime(params.exhaustHarmonicFreqHz, now, 0.035);

    this.burbleLfo?.frequency.setTargetAtTime(params.burbleRateHz, now, 0.06);
    this.burbleDepthGain?.gain.setTargetAtTime(params.burbleDepth * 0.45, now, 0.06);
    this.enginePreGain?.gain.setTargetAtTime(0.65 + params.driveSaturation * 0.75, now, 0.05);

    this.exhaustBodyEq?.frequency.setTargetAtTime(params.exhaustBodyFreqHz, now, 0.05);
    this.engineLowpass.frequency.setTargetAtTime(params.lowpassCutoffHz, now, 0.05);
    this.engineMasterGain.gain.setTargetAtTime(
      Math.max(0.0001, params.engineGain),
      now,
      0.05,
    );

    this.exhaustRaspFilter?.frequency.setTargetAtTime(params.exhaustRaspFreqHz, now, 0.05);
    this.exhaustRaspGain?.gain.setTargetAtTime(
      Math.max(0.0001, params.exhaustRaspGain),
      now,
      0.05,
    );

    // Mechanical valvetrain / heat-shield / damaged rod-knock rattle
    if (this.rattleGain && this.rattleFilter && this.rattleLfo && this.rattleLfoGain) {
      this.rattleLfo.frequency.setTargetAtTime(params.rattleLfoHz, now, 0.05);
      this.rattleFilter.frequency.setTargetAtTime(params.rattleFreqHz, now, 0.06);
      this.rattleGain.gain.setTargetAtTime(Math.max(0.0001, params.rattleGain), now, 0.05);
      this.rattleLfoGain.gain.setTargetAtTime(params.rattleGain * 0.72, now, 0.05);
    }

    // Twin-turbocharger spool whine
    if (this.turboOsc && this.turboFilter && this.turboGain) {
      this.turboOsc.frequency.setTargetAtTime(params.turboSpoolFreqHz, now, 0.05);
      this.turboFilter.frequency.setTargetAtTime(params.turboSpoolFreqHz * 1.05, now, 0.05);
      this.turboGain.gain.setTargetAtTime(Math.max(0.0001, params.turboWhineGain), now, 0.06);
    }

    // Asphalt tire roll hum
    if (this.tireRollFilter && this.tireRollGain) {
      this.tireRollFilter.frequency.setTargetAtTime(params.tireRollCutoffHz, now, 0.07);
      this.tireRollGain.gain.setTargetAtTime(Math.max(0.0001, params.tireRollGain), now, 0.07);
    }

    // Lateral slip & handbrake tire screech
    if (
      this.tireScreechOscA &&
      this.tireScreechOscB &&
      this.tireScreechFilter &&
      this.tireScreechGain
    ) {
      this.tireScreechOscA.frequency.setTargetAtTime(params.tireScreechFreqHz, now, 0.04);
      this.tireScreechOscB.frequency.setTargetAtTime(params.tireScreechFreqHz * 1.54, now, 0.04);
      this.tireScreechFilter.frequency.setTargetAtTime(params.tireScreechFreqHz * 1.18, now, 0.04);
      this.tireScreechGain.gain.setTargetAtTime(
        Math.max(0.0001, params.tireScreechGain),
        now,
        0.04,
      );
    }

    // Aerodynamic wind rush
    if (this.windFilter && this.windGain) {
      this.windFilter.frequency.setTargetAtTime(params.windRushCutoffHz, now, 0.08);
      this.windGain.gain.setTargetAtTime(Math.max(0.0001, params.windRushGain), now, 0.08);
    }

    // Carbon-ceramic brake rotor friction hiss
    if (this.brakeGain) {
      this.brakeGain.gain.setTargetAtTime(Math.max(0.0001, params.brakeHissGain), now, 0.04);
    }

    // Continuous pressurized radiator steam hiss while damaged/broken
    if (this.steamGain) {
      this.steamGain.gain.setTargetAtTime(Math.max(0.0001, params.radiatorSteamGain), now, 0.08);
    }

    this.prevThrottleLoad = throttleLoad;
    this.prevRpm = effectiveRpm;
  }

  /**
   * Notify audio engine of an automatic or manual gear change so it fires the dual-clutch
   * shift pop and high-boost turbo BOV flutter cleanly.
   */
  public notifyGearChange(
    prevGearIndex: number,
    nextGearIndex: number,
    rpm: number,
    throttleLoad: number,
    hoodOpen: boolean,
  ): void {
    if (!this.enabled || prevGearIndex === nextGearIndex) return;
    const isUpshift = nextGearIndex > prevGearIndex;
    this.triggerGearShiftSound(isUpshift, rpm, throttleLoad);
    if (isUpshift && this.boostPressure > 0.34 && rpm > 2600) {
      const bov = stepTurboBoostModel(this.boostPressure, rpm, throttleLoad, true, 0.016);
      this.boostPressure = bov.boost;
      if (bov.bovTriggered) {
        this.triggerTurboBov(bov.bovIntensity, hoodOpen);
      }
    }
  }

  public getLastRpm(): number {
    return this.prevRpm;
  }

  public dispose(): void {
    const nodes: Array<{ stop?: () => void } | null> = [
      this.oscBankA,
      this.oscBankB,
      this.oscSub,
      this.oscHarmonic,
      this.burbleLfo,
      this.rattleNoiseSrc,
      this.rattleLfo,
      this.turboOsc,
      this.tireRollSrc,
      this.tireScreechOscA,
      this.tireScreechOscB,
      this.windSrc,
      this.brakeSrc,
      this.steamSrc,
    ];
    for (const n of nodes) {
      try {
        n?.stop?.();
      } catch {
        // Ignore stop errors
      }
    }
    try {
      void this.ctx?.close();
    } catch {
      // Ignore close errors
    }
    this.ctx = null;
    this.compressor = null;
    this.outputGain = null;
    this.reverbNode = null;
    this.reverbWetGain = null;
    this.perspectiveFilter = null;
    this.oscBankA = null;
    this.oscBankB = null;
    this.oscSub = null;
    this.oscHarmonic = null;
    this.burbleLfo = null;
    this.burbleDepthGain = null;
    this.enginePreGain = null;
    this.exhaustSaturator = null;
    this.engineLowpass = null;
    this.exhaustBodyEq = null;
    this.exhaustRaspFilter = null;
    this.exhaustRaspGain = null;
    this.engineMasterGain = null;
    this.rattleNoiseSrc = null;
    this.rattleFilter = null;
    this.rattleGain = null;
    this.rattleLfo = null;
    this.rattleLfoGain = null;
    this.turboOsc = null;
    this.turboFilter = null;
    this.turboGain = null;
    this.tireRollSrc = null;
    this.tireRollFilter = null;
    this.tireRollGain = null;
    this.tireScreechOscA = null;
    this.tireScreechOscB = null;
    this.tireScreechFilter = null;
    this.tireScreechGain = null;
    this.windSrc = null;
    this.windFilter = null;
    this.windGain = null;
    this.brakeSrc = null;
    this.brakeFilter = null;
    this.brakeGain = null;
    this.steamSrc = null;
    this.steamFilter = null;
    this.steamGain = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
  }
}
