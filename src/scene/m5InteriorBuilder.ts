import * as THREE from 'three';
import {
  evalCabinSideSurface,
  FRONT_DOOR_HINGE_Z,
  FRONT_DOOR_REAR_Z,
} from './m5BodyBuilder';
import { evaluateCabinStation } from './m5GeometryMath';
import { M5MaterialLibrary } from './m5Materials';
import { M5TextureSet } from './m5Textures';

export type EngineIgnitionState = 'off' | 'starting' | 'running';

export interface M5DashboardState {
  speedKmh: number;
  gear: string;
  rpm: number;
  rpmRatio: number;
  fuelLevel: number; // 0.0 to 1.0
  engineState: EngineIgnitionState;
  startupProgress: number; // 0.0 to 1.0
  leftDoorOpen: boolean;
  rightDoorOpen: boolean;
}

export interface M5InteriorHandles {
  root: THREE.Group;
  steeringWheelGroup: THREE.Group;
  shifterGroup: THREE.Group;
  throttlePedalPivot: THREE.Group;
  brakePedalPivot: THREE.Group;
  startStopPlunger: THREE.Mesh;
  updateDashboard: (state: M5DashboardState) => void;
  setPedalInput: (throttle: number, brake: number) => void;
  dispose: () => void;
}

/**
 * High-resolution procedural canvas texture for the 3D ENGINE START / STOP push-button face.
 */
function createStartStopButtonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(110, 95, 12, 128, 128, 124);
  grad.addColorStop(0, '#ef233c');
  grad.addColorStop(0.65, '#b80d21');
  grad.addColorStop(1, '#680510');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.fill();

  // Inner metallic ring
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  // Power symbol at top
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(128, 72, 20, -Math.PI * 0.25, Math.PI * 1.25, false);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(128, 44);
  ctx.lineTo(128, 70);
  ctx.stroke();

  // Crisp button typography
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 25px sans-serif';
  ctx.fillText('ENGINE', 128, 128);
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('START', 128, 160);
  ctx.font = 'bold 22px sans-serif';
  ctx.fillStyle = '#fecdd3';
  ctx.fillText('STOP', 128, 190);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create & dynamically update the 10.25" Aurelia Apex Central Infotainment Display
 * with coordinated startup ceremony and live V8 Biturbo power/torque/fuel/track telemetry.
 */
function createCentralInfotainmentScreen(): {
  texture: THREE.CanvasTexture;
  draw: (state: M5DashboardState) => void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 280;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  let lastKey = '';

  const draw = (state: M5DashboardState) => {
    const pQuant = Math.round(state.startupProgress * 30);
    const rpmQuant = Math.round(state.rpm / 100) * 100;
    const fuelPct = Math.round(state.fuelLevel * 100);
    const key = `${state.engineState}_${pQuant}_${state.speedKmh}_${rpmQuant}_${fuelPct}_${state.leftDoorOpen}_${state.rightDoorOpen}`;
    if (key === lastKey) return;
    lastKey = key;

    const w = canvas.width;
    const h = canvas.height;

    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#05080f');
    bg.addColorStop(0.5, '#0a1220');
    bg.addColorStop(1, '#060a12');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    if (state.engineState === 'off') {
      // Standby minimalist Aurelia screen
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.lineWidth = 2;
      ctx.strokeRect(18, 18, w - 36, h - 36);

      // Winged-A crest silhouette
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w / 2, 62);
      ctx.lineTo(w / 2 + 34, 134);
      ctx.lineTo(w / 2 + 16, 134);
      ctx.lineTo(w / 2, 96);
      ctx.lineTo(w / 2 - 16, 134);
      ctx.lineTo(w / 2 - 34, 134);
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('AURELIA V8 GT-R · SERIES IX', w / 2, 174);

      ctx.fillStyle = '#38bdf8';
      ctx.font = '14px monospace';
      ctx.fillText(
        state.leftDoorOpen || state.rightDoorOpen
          ? 'DOOR AJAR · PRESS ENGINE START / STOP TO IGNITE'
          : 'STANDBY · PRESS ENGINE START / STOP TO IGNITE',
        w / 2,
        208,
      );

      texture.needsUpdate = true;
      return;
    }

    if (state.engineState === 'starting') {
      const p = state.startupProgress;
      // Ceremonial Aurelia Boot Animation
      const scanY = Math.round(p * h);
      const scanGrad = ctx.createLinearGradient(0, scanY - 35, 0, scanY + 35);
      scanGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
      scanGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.35)');
      scanGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = scanGrad;
      ctx.fillRect(0, 0, w, h);

      // Expanding telemetry rings
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.75 - p * 0.45})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2 - 12, 36 + p * 85, 0, Math.PI * 2);
      ctx.stroke();

      // Golden Winged-A Emblem
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(w / 2, 58);
      ctx.lineTo(w / 2 + 36, 134);
      ctx.lineTo(w / 2 + 18, 134);
      ctx.lineTo(w / 2, 92);
      ctx.lineTo(w / 2 - 18, 134);
      ctx.lineTo(w / 2 - 36, 134);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('AURELIA APEX OS · INITIALIZING', w / 2, 178);

      // Progress bar
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(140, 204, 360, 12);
      const barGrad = ctx.createLinearGradient(140, 0, 500, 0);
      barGrad.addColorStop(0, '#0284c7');
      barGrad.addColorStop(0.6, '#38bdf8');
      barGrad.addColorStop(1, '#f59e0b');
      ctx.fillStyle = barGrad;
      ctx.fillRect(140, 204, Math.round(360 * p), 12);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '13px monospace';
      ctx.fillText(`TWIN-TURBO V8 TELEMETRY CHECK · ${Math.round(p * 100)}%`, w / 2, 242);

      texture.needsUpdate = true;
      return;
    }

    // RUNNING STATE: Aurelia Apex Performance & GPS Display
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(20, 14, 70, 5);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(94, 14, 70, 5);
    ctx.fillStyle = '#e11d48';
    ctx.fillRect(168, 14, 70, 5);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('AURELIA APEX DRIVE · AWD TRACK MODE', 20, 42);

    ctx.fillStyle = '#64748b';
    ctx.font = '13px monospace';
    ctx.fillText(
      `ENGINE: CORSA V8   CHASSIS: ADAPTIVE   FUEL: ${fuelPct}% (${Math.round(state.fuelLevel * 625)} KM)`,
      20,
      64,
    );

    // Left widget: Live V8 Power (kW) & Torque (Nm)
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 82, 285, 176);

    const kwRatio = Math.max(0.08, Math.min(1, state.rpmRatio * 0.92 + (state.speedKmh / 260) * 0.15));
    const liveHp = Math.round(85 + kwRatio * 555);
    const liveNm = Math.round(180 + Math.min(1, state.rpmRatio * 1.15) * 600);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`POWER: ${liveHp} HP / 640 HP`, 34, 112);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(34, 124, 254, 16);
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(34, 124, Math.round(254 * kwRatio), 16);

    ctx.fillStyle = '#fb7185';
    ctx.fillText(`TORQUE: ${liveNm} Nm / 780 Nm`, 34, 174);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(34, 186, 254, 16);
    ctx.fillStyle = '#e11d48';
    ctx.fillRect(34, 186, Math.round(254 * Math.min(1, state.rpmRatio * 1.1)), 16);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px monospace';
    ctx.fillText(
      `OIL: 96°C   BOOST: ${(0.2 + state.rpmRatio * 1.4).toFixed(1)} BAR   DOORS: ${
        state.leftDoorOpen || state.rightDoorOpen ? 'OPEN' : 'LOCKED'
      }`,
      34,
      236,
    );

    // Right widget: Coastal Proving Ground GPS Circuit Map
    ctx.strokeStyle = '#1e293b';
    ctx.strokeRect(322, 82, 298, 176);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(471, 172, 108, 56, -0.14, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(562, 146, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 13px monospace';
    ctx.fillText('PROVING CIRCUIT · GPS TELEMETRY', 336, 108);

    texture.needsUpdate = true;
  };

  draw({
    speedKmh: 0,
    gear: 'P',
    rpm: 0,
    rpmRatio: 0,
    fuelLevel: 0.86,
    engineState: 'running',
    startupProgress: 1,
    leftDoorOpen: false,
    rightDoorOpen: false,
  });

  return { texture, draw };
}

/**
 * Helper to draw a high-precision circular automotive gauge dial with tick marks, numbers,
 * glowing active arc, and tapered illuminated needle.
 */
function drawCircularDial(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  valueFraction: number, // 0..1
  ticks: string[],
  accentColor: string,
  redlineStartFrac: number,
) {
  const startAngle = Math.PI * 0.75; // 135 deg (bottom-left)
  const sweepAngle = Math.PI * 1.5; // 270 deg sweep to 45 deg (bottom-right)
  const clampedFrac = Math.max(0, Math.min(1, valueFraction));
  const currentAngle = startAngle + clampedFrac * sweepAngle;

  // Outer dark metallic bezel ring
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startAngle, startAngle + sweepAngle, false);
  ctx.stroke();

  // Redline warning arc segment
  if (redlineStartFrac < 1.0) {
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.42)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(
      cx,
      cy,
      radius,
      startAngle + redlineStartFrac * sweepAngle,
      startAngle + sweepAngle,
      false,
    );
    ctx.stroke();
  }

  // Glowing active value arc
  if (clampedFrac > 0.005) {
    ctx.strokeStyle = clampedFrac >= redlineStartFrac ? '#f43f5e' : accentColor;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, currentAngle, false);
    ctx.stroke();
  }

  // Major & minor tick marks + dial numerals
  const numMajor = ticks.length;
  for (let i = 0; i < numMajor; i++) {
    const frac = i / (numMajor - 1);
    const ang = startAngle + frac * sweepAngle;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    const isRed = frac >= redlineStartFrac;
    ctx.strokeStyle = isRed ? '#fb7185' : '#cbd5e1';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(cx + cosA * (radius - 10), cy + sinA * (radius - 10));
    ctx.lineTo(cx + cosA * (radius + 6), cy + sinA * (radius + 6));
    ctx.stroke();

    // Tick numeral
    ctx.fillStyle = isRed ? '#fda4af' : '#e2e8f0';
    ctx.font = 'bold 17px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ticks[i], cx + cosA * (radius - 32), cy + sinA * (radius - 32));

    // Minor half-step tick
    if (i < numMajor - 1) {
      const midAng = ang + (0.5 / (numMajor - 1)) * sweepAngle;
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(midAng) * (radius - 4), cy + Math.sin(midAng) * (radius - 4));
      ctx.lineTo(cx + Math.cos(midAng) * (radius + 5), cy + Math.sin(midAng) * (radius + 5));
      ctx.stroke();
    }
  }
  ctx.textBaseline = 'alphabetic';

  // Illuminated physical gauge needle from center pivot
  const needleCos = Math.cos(currentAngle);
  const needleSin = Math.sin(currentAngle);
  const perpCos = -needleSin;
  const perpSin = needleCos;

  ctx.fillStyle = '#f43f5e';
  ctx.beginPath();
  ctx.moveTo(cx + needleCos * (radius - 8), cy + needleSin * (radius - 8));
  ctx.lineTo(cx + perpCos * 4.5 - needleCos * 18, cy + perpSin * 4.5 - needleSin * 18);
  ctx.lineTo(cx - perpCos * 4.5 - needleCos * 18, cy - perpSin * 4.5 - needleSin * 18);
  ctx.closePath();
  ctx.fill();

  // Center brushed-aluminum needle cap
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2.5;
  ctx.stroke();
}

/**
 * Create & dynamically update the 12.3" Aurelia Digital Instrument Cluster (1024 x 512)
 * featuring animated Speedometer (km/h), Tachometer (RPM), Fuel Level gauge, Gear display,
 * and ceremonial startup needle sweep animation.
 */
function createDigitalInstrumentCluster(): {
  texture: THREE.CanvasTexture;
  draw: (state: M5DashboardState) => void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  let lastKey = '';

  const draw = (state: M5DashboardState) => {
    const pQuant = Math.round(state.startupProgress * 45);
    const roundedRpm = Math.round(state.rpm / 25) * 25;
    const fuelPct = Math.round(state.fuelLevel * 100);
    const key = `${state.engineState}_${pQuant}_${state.speedKmh}_${state.gear}_${roundedRpm}_${fuelPct}_${state.leftDoorOpen}_${state.rightDoorOpen}`;
    if (key === lastKey) return;
    lastKey = key;

    const w = canvas.width;
    const h = canvas.height;

    // Deep OLED cluster background
    const bg = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, 560);
    bg.addColorStop(0, '#0b1322');
    bg.addColorStop(0.65, '#060a12');
    bg.addColorStop(1, '#030509');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // STAGE 1: ENGINE OFF STANDBY DISPLAY
    if (state.engineState === 'off') {
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(235, 272, 178, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(789, 272, 178, 0, Math.PI * 2);
      ctx.stroke();

      // Center Aurelia Winged Crest
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(w / 2, 115);
      ctx.lineTo(w / 2 + 44, 205);
      ctx.lineTo(w / 2 + 22, 205);
      ctx.lineTo(w / 2, 156);
      ctx.lineTo(w / 2 - 22, 205);
      ctx.lineTo(w / 2 - 44, 205);
      ctx.closePath();
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('AURELIA V8 GT-R', w / 2, 254);

      ctx.fillStyle = '#f43f5e';
      ctx.font = 'bold 22px monospace';
      ctx.fillText('ENGINE OFF · PRESS START / STOP', w / 2, 302);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '18px monospace';
      ctx.fillText(
        `GEAR: P   ·   FUEL: ${fuelPct}% (${Math.round(state.fuelLevel * 625)} KM)   ·   DOORS: ${
          state.leftDoorOpen || state.rightDoorOpen ? 'OPEN' : 'CLOSED'
        }`,
        w / 2,
        365,
      );

      texture.needsUpdate = true;
      return;
    }

    // Compute animated display values (ceremonial needle sweep when engineState === 'starting')
    let displaySpeedKmh = state.speedKmh;
    let displayRpm = state.rpm;
    let displayFuel = state.fuelLevel;
    let displayShiftRatio = state.rpmRatio;
    let bannerText = 'AURELIA GT-R · V8 BITURBO';

    if (state.engineState === 'starting') {
      const p = state.startupProgress;
      // Smooth ceremonial full-scale needle sweep: 0 -> 1 -> idle
      const sweepBell = Math.sin(Math.min(1, p / 0.88) * Math.PI);
      displaySpeedKmh = Math.round(sweepBell * 320);
      displayRpm = Math.round(sweepBell * 8000);
      displayFuel = sweepBell * 1.0 * (1 - p * 0.3) + state.fuelLevel * (p * 0.3);
      displayShiftRatio = sweepBell;
      bannerText = p < 0.5 ? 'IGNITION SEQUENCE · GAUGE CHECK' : 'V8 BITURBO · SYSTEMS READY';
    }

    // Top 14-segment sequential shift-light array
    const numLeds = 14;
    const ledStartX = 182;
    const ledStepX = 48;
    const activeLeds = Math.round(displayShiftRatio * numLeds);
    for (let i = 0; i < numLeds; i++) {
      const isLit = i < activeLeds;
      let col = '#111827';
      if (isLit) {
        col = i < 6 ? '#0ea5e9' : i < 10 ? '#10b981' : i < 12 ? '#f59e0b' : '#ef4444';
      }
      ctx.fillStyle = col;
      ctx.fillRect(ledStartX + i * ledStepX, 24, 38, 16);
    }

    // LEFT DIAL: Animated Speedometer (0..320 km/h)
    const speedFrac = Math.min(1, displaySpeedKmh / 320);
    drawCircularDial(
      ctx,
      235,
      274,
      184,
      speedFrac,
      ['0', '40', '80', '120', '160', '200', '240', '280', '320'],
      '#0ea5e9',
      0.85,
    );

    // Digital km/h readout box below speedometer needle hub
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(155, 326, 160, 82);
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 2;
    ctx.strokeRect(155, 326, 160, 82);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 52px monospace';
    ctx.fillText(String(displaySpeedKmh), 235, 378);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('km/h', 235, 401);

    // RIGHT DIAL: Animated Tachometer (0..8 x1000 RPM)
    const rpmFrac = Math.min(1, displayRpm / 8000);
    drawCircularDial(
      ctx,
      789,
      274,
      184,
      rpmFrac,
      ['0', '1', '2', '3', '4', '5', '6', '7', '8'],
      '#38bdf8',
      0.8125, // 6500 RPM redline
    );

    // Digital RPM readout box below tachometer hub
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(709, 326, 160, 82);
    ctx.strokeStyle = displayRpm >= 6500 ? '#f43f5e' : '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(709, 326, 160, 82);

    ctx.fillStyle = displayRpm >= 6500 ? '#fda4af' : '#ffffff';
    ctx.font = 'bold 42px monospace';
    ctx.fillText(String(Math.round(displayRpm)), 789, 374);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('RPM ×1000', 789, 400);

    // CENTER COLUMN: Aurelia Header, Gear Indicator, Fuel Level Bar & Vehicle Status
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(bannerText, w / 2, 82);

    // Center Gear Indicator Box
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(442, 104, 140, 128);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(442, 104, 140, 128);

    const displayGear =
      state.gear === 'N' && state.speedKmh === 0
        ? 'N'
        : state.gear === 'R'
          ? 'R'
          : state.gear === 'P'
            ? 'P'
            : `D${state.gear}`;

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 74px monospace';
    ctx.fillText(displayGear, w / 2, 188);

    // Gear PRND strip underneath main gear
    const modes = ['P', 'R', 'N', 'D'];
    const activeMode =
      state.gear === 'P' ? 'P' : state.gear === 'R' ? 'R' : state.gear === 'N' ? 'N' : 'D';
    ctx.font = 'bold 18px monospace';
    modes.forEach((m, idx) => {
      const mx = 464 + idx * 32;
      ctx.fillStyle = m === activeMode ? '#38bdf8' : '#475569';
      ctx.fillText(m, mx, 222);
    });

    // Dedicated FUEL LEVEL Gauge Widget in Center-Lower Cluster
    const fuelBoxX = 392;
    const fuelBoxY = 266;
    const fuelBoxW = 240;
    const fuelBoxH = 88;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(fuelBoxX, fuelBoxY, fuelBoxW, fuelBoxH);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(fuelBoxX, fuelBoxY, fuelBoxW, fuelBoxH);

    const clampedFuel = Math.max(0, Math.min(1, displayFuel));
    const rangeKm = Math.round(clampedFuel * 625);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 17px monospace';
    ctx.fillText(`FUEL  ${Math.round(clampedFuel * 100)}%`, fuelBoxX + 16, fuelBoxY + 28);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${rangeKm} km`, fuelBoxX + fuelBoxW - 16, fuelBoxY + 28);

    // Segmented Fuel Bar (E .. 1/2 .. F)
    const numSegs = 12;
    const segW = 15;
    const segGap = 3;
    const activeSegs = Math.round(clampedFuel * numSegs);
    for (let s = 0; s < numSegs; s++) {
      ctx.fillStyle =
        s < activeSegs ? (clampedFuel < 0.18 ? '#ef4444' : '#0ea5e9') : '#1e293b';
      ctx.fillRect(fuelBoxX + 14 + s * (segW + segGap), fuelBoxY + 42, segW, 18);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 14px monospace';
    ctx.fillText('E', fuelBoxX + 14, fuelBoxY + 78);
    ctx.textAlign = 'center';
    ctx.fillText('1/2', fuelBoxX + fuelBoxW / 2, fuelBoxY + 78);
    ctx.textAlign = 'right';
    ctx.fillText('F', fuelBoxX + fuelBoxW - 14, fuelBoxY + 78);

    // Bottom status bar (Oil temp, Door status, Stability status)
    ctx.textAlign = 'center';
    ctx.fillStyle = state.leftDoorOpen || state.rightDoorOpen ? '#f59e0b' : '#94a3b8';
    ctx.font = 'bold 17px monospace';
    ctx.fillText(
      state.leftDoorOpen || state.rightDoorOpen
        ? 'DOOR AJAR  ·  OIL 96°C  ·  APEX AWD ACTIVE'
        : 'OIL 96°C  ·  APEX AWD SPORT  ·  TRACTION ON',
      w / 2,
      476,
    );

    texture.needsUpdate = true;
  };

  draw({
    speedKmh: 0,
    gear: 'P',
    rpm: 820,
    rpmRatio: 0.04,
    fuelLevel: 0.86,
    engineState: 'running',
    startupProgress: 1,
    leftDoorOpen: false,
    rightDoorOpen: false,
  });
  return { texture, draw };
}

/**
 * Build a detailed louvered HVAC Air Vent assembly with brushed-aluminum outer bezel,
 * horizontal directional slats, chrome center director tab, and cyan ambient accent.
 */
function buildDetailedAirVent(
  width: number,
  height: number,
  bezelMat: THREE.Material,
  slatMat: THREE.Material,
  chromeMat: THREE.Material,
  ambientMat: THREE.Material,
): THREE.Group {
  const vent = new THREE.Group();

  // Outer brushed-aluminum frame
  const outerFrame = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.014, height + 0.014, 0.022),
    bezelMat,
  );
  vent.add(outerFrame);

  // Dark recessed vent cavity
  const cavity = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, 0.024),
    slatMat,
  );
  cavity.position.set(0, 0, -0.002);
  vent.add(cavity);

  // 4 horizontal aerodynamic louver slats
  const slatCount = 4;
  for (let i = 0; i < slatCount; i++) {
    const sy = -height * 0.34 + (i / (slatCount - 1)) * (height * 0.68);
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(width - 0.008, 0.0035, 0.016),
      slatMat,
    );
    slat.position.set(0, sy, -0.006);
    slat.rotation.x = -0.12;
    vent.add(slat);
  }

  // Chrome center airflow director tab
  const directorTab = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.010, 0.012),
    chromeMat,
  );
  directorTab.position.set(0, 0, -0.013);
  vent.add(directorTab);

  // Subtle glowing ambient strip below vent
  const accent = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.85, 0.003, 0.006),
    ambientMat,
  );
  accent.position.set(0, -height * 0.5 - 0.006, -0.010);
  vent.add(accent);

  return vent;
}

/**
 * Create a rounded-rectangle THREE.Shape centered at (0, 0) for beveled organic trim and cushions.
 */
function createRoundedRectShape(w: number, h: number, radius: number): THREE.Shape {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const r = Math.min(radius, hw * 0.95, hh * 0.95);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  s.closePath();
  return s;
}

/**
 * Normalize planar UVs on an ExtrudeGeometry so leather grain / quilted Nappa textures map evenly.
 */
function applyBoxUvScale(geo: THREE.BufferGeometry, scale = 1.6): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  if (!pos || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 0;
    const nz = norm ? Math.abs(norm.getZ(i)) : 1;
    if (nx >= ny && nx >= nz) {
      uv.setXY(i, z * scale, y * scale);
    } else if (ny >= nx && ny >= nz) {
      uv.setXY(i, x * scale, z * scale);
    } else {
      uv.setXY(i, x * scale, y * scale);
    }
  }
  uv.needsUpdate = true;
}

/**
 * Build a closed sculpted cushion or bolster by lofting elliptical cross-sections along a 3D spine.
 * Guarantees smooth organic silhouettes, natural tuck-ins, and zero sharp box edges.
 */
function buildLoftedBolster(
  stations: Array<{
    center: THREE.Vector3;
    rx: number;
    ry: number;
    twist?: number;
    flattenInner?: number;
  }>,
  ringSegments = 18,
  uvRepeat: [number, number] = [1.4, 2.2],
  upHint = new THREE.Vector3(0, 1, 0),
): THREE.BufferGeometry {
  const numS = stations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Compute unit tangents along the 3D spine
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < numS; i++) {
    const prev = stations[Math.max(0, i - 1)].center;
    const next = stations[Math.min(numS - 1, i + 1)].center;
    const t = next.clone().sub(prev);
    if (t.lengthSq() < 1e-10) {
      t.set(0, 0, 1);
    } else {
      t.normalize();
    }
    tangents.push(t);
  }

  // Parallel-transport right-handed frame (R, U, T) with R x U = +T so normals ALWAYS face outward
  const ref = upHint.clone().normalize();
  if (Math.abs(tangents[0].dot(ref)) > 0.92) {
    ref.set(0, 0, 1);
    if (Math.abs(tangents[0].dot(ref)) > 0.92) {
      ref.set(1, 0, 0);
    }
  }
  let curR = new THREE.Vector3().crossVectors(ref, tangents[0]).normalize();
  let curU = new THREE.Vector3().crossVectors(tangents[0], curR).normalize();
  const stepQuat = new THREE.Quaternion();

  for (let i = 0; i < numS; i++) {
    if (i > 0) {
      stepQuat.setFromUnitVectors(tangents[i - 1], tangents[i]);
      curR = curR.clone().applyQuaternion(stepQuat);
      curR.addScaledVector(tangents[i], -curR.dot(tangents[i])).normalize();
      curU = new THREE.Vector3().crossVectors(tangents[i], curR).normalize();
    }

    const st = stations[i];
    const v = i / Math.max(1, numS - 1);
    const twist = st.twist ?? 0;
    const cosTw = Math.cos(twist);
    const sinTw = Math.sin(twist);
    const rAxis = curR.clone().multiplyScalar(cosTw).addScaledVector(curU, sinTw);
    const uAxis = curU.clone().multiplyScalar(cosTw).addScaledVector(curR, -sinTw);
    const flat = st.flattenInner ?? 0;

    for (let j = 0; j <= ringSegments; j++) {
      const u = j / ringSegments;
      const theta = u * Math.PI * 2;
      let lx = Math.cos(theta) * st.rx;
      const ly = Math.sin(theta) * st.ry;
      if (flat > 0 && lx < 0) {
        lx *= 1 - flat;
      } else if (flat < 0 && lx > 0) {
        lx *= 1 + flat;
      }
      const p = st.center
        .clone()
        .addScaledVector(rAxis, lx)
        .addScaledVector(uAxis, ly);
      positions.push(p.x, p.y, p.z);
      uvs.push(u * uvRepeat[0], v * uvRepeat[1]);
    }
  }

  // With right-handed (R, U, T), (+dP/dtheta) x (+dP/di) = (+U) x (+T) = +R (strictly outward)
  const cols = ringSegments + 1;
  for (let i = 0; i < numS - 1; i++) {
    for (let j = 0; j < ringSegments; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = i * cols + (j + 1);
      const d = (i + 1) * cols + (j + 1);
      indices.push(a, c, b, c, d, b);
    }
  }

  // Outward-facing start (-T_0) and end (+T_{n-1}) caps
  const addCap = (stationIdx: number, reverse: boolean) => {
    const centerIdx = positions.length / 3;
    const c = stations[stationIdx].center;
    positions.push(c.x, c.y, c.z);
    uvs.push(0.5, stationIdx === 0 ? 0 : 1);
    const ringStart = stationIdx * cols;
    for (let j = 0; j < ringSegments; j++) {
      const a = ringStart + j;
      const b = ringStart + j + 1;
      if (reverse) {
        indices.push(centerIdx, b, a);
      } else {
        indices.push(centerIdx, a, b);
      }
    }
  };
  addCap(0, true);
  addCap(numS - 1, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a smoothly contoured parametric surface patch (top/front cushion skin or headliner shell).
 */
function buildContouredPatch(
  uSteps: number,
  vSteps: number,
  evalPoint: (u: number, v: number) => [number, number, number],
  uvScale: [number, number] = [1, 1],
  flipWinding = false,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= uSteps; i++) {
    const u = i / uSteps;
    for (let j = 0; j <= vSteps; j++) {
      const v = j / vSteps;
      const [x, y, z] = evalPoint(u, v);
      positions.push(x, y, z);
      uvs.push(u * uvScale[0], v * uvScale[1]);
    }
  }

  const cols = vSteps + 1;
  for (let i = 0; i < uSteps; i++) {
    for (let j = 0; j < vSteps; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = i * cols + (j + 1);
      const d = (i + 1) * cols + (j + 1);
      if (flipWinding) {
        indices.push(a, c, b, c, d, b);
      } else {
        indices.push(a, b, c, c, b, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build one deeply contoured Aurelia V8 GT-R Sports Bucket Seat with:
 * - Ergonomically dished lower cushion with natural transverse leather pleats & rounded thigh extension
 * - Lofted tapered thigh & ribcage side bolsters sweeping seamlessly into motorsport shoulder wings
 * - S-curved anatomical diamond-quilted seatback with lumbar swell & curved carbon-fiber rear shell
 * - Integrated sculpted bucket headrest with harness pass-through surround & illuminated GT-R crest
 * - Continuous curved 3D contrast French-seam piping along every bolster junction
 */
function buildAureliaSportSeat(
  leatherDark: THREE.Material,
  leatherQuilted: THREE.Material,
  stitchingMat: THREE.Material,
  carbonMat: THREE.Material,
  crestBadgeMat: THREE.Material,
  brushedAlumMat: THREE.Material,
): THREE.Group {
  const seat = new THREE.Group();

  // 1. Sculpted Lower Seat Base Tub & Slide Frame Skirt
  const baseTubShape = createRoundedRectShape(0.46, 0.50, 0.085);
  const baseTubGeo = new THREE.ExtrudeGeometry(baseTubShape, {
    depth: 0.052,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.014,
    bevelSegments: 4,
    curveSegments: 12,
  });
  baseTubGeo.rotateX(Math.PI / 2);
  applyBoxUvScale(baseTubGeo, 1.8);
  const baseTub = new THREE.Mesh(baseTubGeo, leatherDark);
  baseTub.position.set(0, 0.362, 0.055);
  baseTub.rotation.x = -0.065;
  seat.add(baseTub);

  // 2. Contoured Diamond-Quilted Lower Cushion Center (ergonomic lateral dish + 3 natural leather pleats)
  const cushionCenterGroup = new THREE.Group();
  cushionCenterGroup.position.set(0, 0.366, 0.045);
  cushionCenterGroup.rotation.x = -0.065;

  const cushionTopGeo = buildContouredPatch(
    18,
    24,
    (u, v) => {
      // u: -1..+1 across seat width, v: 0 (rear hip) .. 1 (front knee)
      const s = -1 + u * 2;
      const absS = Math.abs(s);
      // Taper slightly narrower at hip pocket, wider at front thighs
      const halfW = 0.168 + v * 0.016 - Math.pow(Math.max(0, v - 0.85) / 0.15, 2) * 0.014;
      const x = s * halfW;
      const z = -0.22 + v * 0.45;
      // Subtle concave ergonomic cradle + rounded waterfall drop at front & back + 2 natural transverse pleats
      const sideEdgeRoll = Math.pow(absS, 2.6) * 0.018;
      const frontRoll = Math.pow(Math.max(0, v - 0.78) / 0.22, 2.0) * 0.026;
      const rearRoll = Math.pow(Math.max(0, 0.14 - v) / 0.14, 2.0) * 0.018;
      const cradleDip = -(1 - absS * absS) * Math.sin(v * Math.PI) * 0.011;
      // Natural transverse upholstery seam creases at v = 0.34 and v = 0.67
      const crease1 = -Math.exp(-Math.pow((v - 0.34) / 0.032, 2)) * 0.0055;
      const crease2 = -Math.exp(-Math.pow((v - 0.67) / 0.032, 2)) * 0.0055;
      const pillowCrown = (1 - absS * absS) * 0.010;
      const y = 0.044 + pillowCrown + cradleDip + crease1 + crease2 - sideEdgeRoll - frontRoll - rearRoll;
      return [x, y, z];
    },
    [0.82, 1.05],
    true,
  );
  cushionCenterGroup.add(new THREE.Mesh(cushionTopGeo, leatherQuilted));

  // Transverse contrast seam threads nestled inside the two lower cushion pleats
  for (const vCrease of [0.34, 0.67]) {
    const seamPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const s = -0.92 + (i / 10) * 1.84;
      const halfW = 0.168 + vCrease * 0.016;
      const x = s * halfW;
      const z = -0.22 + vCrease * 0.45;
      const y = 0.043 - s * s * 0.008;
      seamPts.push(new THREE.Vector3(x, y, z));
    }
    cushionCenterGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seamPts), 14, 0.0018, 6, false),
        stitchingMat,
      ),
    );
  }

  // Rounded Fore-Aft Extendable Thigh Bolster Cushion at front waterfall edge
  const thighBolsterStations: Array<{
    center: THREE.Vector3;
    rx: number;
    ry: number;
    twist?: number;
  }> = [];
  for (let i = 0; i <= 12; i++) {
    const t = -1 + (i / 12) * 2;
    const taper = Math.sqrt(Math.max(0.22, 1 - Math.pow(Math.abs(t), 3.4) * 0.68));
    thighBolsterStations.push({
      center: new THREE.Vector3(t * 0.165, 0.022 - Math.abs(t) * 0.005, 0.252 - t * t * 0.012),
      rx: 0.044 * taper,
      ry: 0.036 * taper,
      twist: -0.22,
    });
  }
  const thighSupportGeo = buildLoftedBolster(
    thighBolsterStations,
    16,
    [1.2, 2.0],
    new THREE.Vector3(0, 1, 0),
  );
  cushionCenterGroup.add(new THREE.Mesh(thighSupportGeo, leatherDark));

  // 3. Sculpted Organic Lower Thigh Side Bolsters + Continuous Curved French-Seam Piping
  for (const s of [-1, 1]) {
    const bolsterStations = [
      { center: new THREE.Vector3(s * 0.166, 0.030, -0.210), rx: 0.036, ry: 0.042, twist: -s * 0.16 },
      { center: new THREE.Vector3(s * 0.176, 0.056, -0.110), rx: 0.042, ry: 0.062, twist: -s * 0.24 },
      { center: new THREE.Vector3(s * 0.180, 0.068, 0.015), rx: 0.044, ry: 0.068, twist: -s * 0.26 },
      { center: new THREE.Vector3(s * 0.178, 0.060, 0.140), rx: 0.042, ry: 0.060, twist: -s * 0.22 },
      { center: new THREE.Vector3(s * 0.170, 0.036, 0.240), rx: 0.034, ry: 0.042, twist: -s * 0.14 },
      { center: new THREE.Vector3(s * 0.158, 0.020, 0.272), rx: 0.022, ry: 0.024, twist: -s * 0.08 },
    ];
    cushionCenterGroup.add(
      new THREE.Mesh(
        buildLoftedBolster(bolsterStations, 18, [1.2, 2.2], new THREE.Vector3(0, 1, 0)),
        leatherDark,
      ),
    );

    // Curved contrast piping hugging the exact inner ridge of the thigh bolster
    const pipePts = [
      new THREE.Vector3(s * 0.146, 0.056, -0.190),
      new THREE.Vector3(s * 0.150, 0.092, -0.090),
      new THREE.Vector3(s * 0.152, 0.104, 0.025),
      new THREE.Vector3(s * 0.152, 0.092, 0.145),
      new THREE.Vector3(s * 0.150, 0.058, 0.240),
    ];
    cushionCenterGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pipePts), 22, 0.0026, 8, false),
        stitchingMat,
      ),
    );
  }
  seat.add(cushionCenterGroup);

  // 4. Anatomically Curved Sports Bucket Seatback + Continuous Torso/Shoulder Wings + Integrated Headrest
  const backrestGroup = new THREE.Group();
  backrestGroup.position.set(0, 0.405, -0.175);
  backrestGroup.rotation.x = -0.21;

  // Spine S-curve helper: gentle forward lumbar swell at v=0.28, ergonomic cradle at v=0.62, forward head cradle at v=0.92
  const evalBackSpineZ = (v: number): number => {
    const lumbar = Math.exp(-Math.pow((v - 0.26) / 0.20, 2)) * 0.026;
    const thoracic = -Math.exp(-Math.pow((v - 0.62) / 0.22, 2)) * 0.012;
    const headForward = Math.pow(Math.max(0, v - 0.72) / 0.28, 1.7) * 0.036;
    return lumbar + thoracic + headForward;
  };

  // Seatback center quilted width tapers organically from hips -> slim waist -> broad shoulders -> tapered neck
  const evalCenterHalfW = (v: number): number => {
    const base = 0.152;
    const waistIn = -Math.exp(-Math.pow((v - 0.36) / 0.22, 2)) * 0.012;
    const shoulderOut = Math.exp(-Math.pow((v - 0.74) / 0.18, 2)) * 0.014;
    const neckTaper = -Math.pow(Math.max(0, v - 0.80) / 0.20, 1.8) * 0.048;
    return base + waistIn + shoulderOut + neckTaper;
  };

  // 4a. Curved Diamond-Quilted Perforated Nappa Seatback Center (v = 0..0.82 up to harness bezel)
  const backQuiltGeo = buildContouredPatch(
    18,
    28,
    (u, vNorm) => {
      const v = vNorm * 0.82;
      const s = -1 + u * 2;
      const absS = Math.abs(s);
      const halfW = evalCenterHalfW(v);
      const x = s * halfW;
      const y = 0.018 + v * 0.68;
      // Lateral ergonomic cup + 3 natural horizontal leather fold pleats
      const cupZ = absS * absS * 0.016 - Math.pow(absS, 4) * 0.012;
      const pleat1 = -Math.exp(-Math.pow((v - 0.22) / 0.026, 2)) * 0.005;
      const pleat2 = -Math.exp(-Math.pow((v - 0.44) / 0.026, 2)) * 0.005;
      const pleat3 = -Math.exp(-Math.pow((v - 0.65) / 0.026, 2)) * 0.0045;
      const topBottomRoll =
        -Math.pow(Math.max(0, 0.08 - v) / 0.08, 2) * 0.018 -
        Math.pow(Math.max(0, v - 0.76) / 0.06, 2) * 0.014;
      const z = 0.040 + evalBackSpineZ(v) + cupZ + pleat1 + pleat2 + pleat3 + topBottomRoll;
      return [x, y, z];
    },
    [0.78, 1.25],
    false,
  );
  backrestGroup.add(new THREE.Mesh(backQuiltGeo, leatherQuilted));

  // Transverse contrast seam threads inside the seatback horizontal pleats
  for (const vPleat of [0.22, 0.44, 0.65]) {
    const pPts: THREE.Vector3[] = [];
    const halfW = evalCenterHalfW(vPleat) * 0.94;
    const y = 0.018 + vPleat * 0.68;
    const zBase = 0.036 + evalBackSpineZ(vPleat);
    for (let i = 0; i <= 10; i++) {
      const s = -1 + (i / 10) * 2;
      pPts.push(new THREE.Vector3(s * halfW, y, zBase + s * s * 0.012));
    }
    backrestGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pPts), 14, 0.0017, 6, false),
        stitchingMat,
      ),
    );
  }

  // 4b. Molded Curved Carbon-Fiber Rear Bucket Shell wrapping smoothly around the seatback & headrest
  const carbonShellGeo = buildContouredPatch(
    22,
    30,
    (u, v) => {
      const s = -1 + u * 2;
      const absS = Math.abs(s);
      // Width swells across ribcage & sweeping motorsport shoulder wings, then tapers into integrated headrest
      const bodyW =
        0.215 +
        Math.exp(-Math.pow((v - 0.68) / 0.20, 2)) * 0.048 -
        Math.pow(Math.max(0, v - 0.72) / 0.28, 1.7) * 0.125;
      const x = s * bodyW;
      const y = 0.015 + v * 0.755;
      // Smooth curved rear shell wrapping forward around the side edges
      const sideWrap = Math.pow(absS, 2.3) * 0.068;
      const rearCrown = -(1 - absS * absS) * 0.022;
      const topRoll = Math.pow(Math.max(0, v - 0.90) / 0.10, 2) * 0.038;
      const z = -0.028 + evalBackSpineZ(v) + sideWrap + rearCrown + topRoll;
      return [x, y, z];
    },
    [1.1, 1.8],
    true,
  );
  backrestGroup.add(new THREE.Mesh(carbonShellGeo, carbonMat));

  // 4c. Continuous Sculpted Torso Side Bolsters -> Sweeping Motorsport Shoulder Wings -> Upper Collar
  for (const s of [-1, 1]) {
    const torsoStations = [
      { center: new THREE.Vector3(s * 0.168, 0.045, 0.028), rx: 0.044, ry: 0.048, twist: s * 0.22 },
      { center: new THREE.Vector3(s * 0.178, 0.150, 0.056), rx: 0.048, ry: 0.062, twist: s * 0.34 },
      { center: new THREE.Vector3(s * 0.184, 0.275, 0.064), rx: 0.050, ry: 0.066, twist: s * 0.38 },
      { center: new THREE.Vector3(s * 0.196, 0.400, 0.056), rx: 0.052, ry: 0.064, twist: s * 0.34 },
      // Aggressive motorsport shoulder wing flare
      { center: new THREE.Vector3(s * 0.214, 0.495, 0.052), rx: 0.056, ry: 0.066, twist: s * 0.30 },
      { center: new THREE.Vector3(s * 0.194, 0.565, 0.048), rx: 0.048, ry: 0.056, twist: s * 0.24 },
      // Organic taper into integrated headrest collar
      { center: new THREE.Vector3(s * 0.136, 0.618, 0.046), rx: 0.040, ry: 0.044, twist: s * 0.14 },
      { center: new THREE.Vector3(s * 0.086, 0.656, 0.050), rx: 0.030, ry: 0.036, twist: s * 0.08 },
    ];
    const bolsterGeo = buildLoftedBolster(
      torsoStations,
      18,
      [1.2, 2.8],
      new THREE.Vector3(0, 0, 1),
    );
    backrestGroup.add(new THREE.Mesh(bolsterGeo, leatherDark));

    // Continuous sweeping contrast French-seam piping following the exact inner bolster contour
    const backPipePts = [
      new THREE.Vector3(s * 0.148, 0.048, 0.052),
      new THREE.Vector3(s * 0.146, 0.165, 0.088),
      new THREE.Vector3(s * 0.145, 0.285, 0.095),
      new THREE.Vector3(s * 0.156, 0.410, 0.086),
      new THREE.Vector3(s * 0.176, 0.498, 0.082),
      new THREE.Vector3(s * 0.156, 0.568, 0.072),
      new THREE.Vector3(s * 0.106, 0.620, 0.064),
    ];
    backrestGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(backPipePts), 28, 0.0025, 8, false),
        stitchingMat,
      ),
    );
  }

  // 4d. Sculpted Carbon & Brushed-Aluminum Harness Pass-Through Surround + Illuminated GT-R Badge
  const passThroughOuter = new THREE.Mesh(
    new THREE.TorusGeometry(0.038, 0.006, 10, 24),
    carbonMat,
  );
  passThroughOuter.scale.set(1.70, 0.62, 1.0);
  passThroughOuter.position.set(0, 0.556, 0.044);
  backrestGroup.add(passThroughOuter);

  const passThroughTrim = new THREE.Mesh(
    new THREE.TorusGeometry(0.034, 0.0024, 8, 24),
    brushedAlumMat,
  );
  passThroughTrim.scale.set(1.68, 0.58, 1.0);
  passThroughTrim.position.set(0, 0.556, 0.048);
  backrestGroup.add(passThroughTrim);

  const gtBadge = new THREE.Mesh(new THREE.PlaneGeometry(0.058, 0.020), crestBadgeMat);
  gtBadge.position.set(0, 0.504, 0.051);
  backrestGroup.add(gtBadge);

  // 5. Integrated Sculpted Sports Bucket Headrest (rounded beveled Nappa collar + domed quilted pillow)
  const headrestGroup = new THREE.Group();
  headrestGroup.position.set(0, 0.690, 0.036);
  headrestGroup.rotation.x = 0.14;

  // Tapered teardrop-oval headrest shell via beveled Shape
  const hrShape = new THREE.Shape();
  hrShape.moveTo(-0.088, -0.086);
  hrShape.quadraticCurveTo(0, -0.096, 0.088, -0.086);
  hrShape.quadraticCurveTo(0.124, -0.030, 0.114, 0.048);
  hrShape.quadraticCurveTo(0.096, 0.104, 0, 0.108);
  hrShape.quadraticCurveTo(-0.096, 0.104, -0.114, 0.048);
  hrShape.quadraticCurveTo(-0.124, -0.030, -0.088, -0.086);

  const hrGeo = new THREE.ExtrudeGeometry(hrShape, {
    depth: 0.052,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.016,
    bevelSegments: 5,
    curveSegments: 14,
  });
  hrGeo.translate(0, 0, -0.026);
  applyBoxUvScale(hrGeo, 2.2);
  headrestGroup.add(new THREE.Mesh(hrGeo, leatherDark));

  // Gently domed diamond-quilted inner headrest pillow cushion
  const hrPadGeo = buildContouredPatch(
    14,
    14,
    (u, v) => {
      const sx = -1 + u * 2;
      const sy = -1 + v * 2;
      const r2 = sx * sx + sy * sy;
      // Taper slightly narrower toward top crown
      const wScale = 0.086 - Math.max(0, sy) * 0.012;
      const hScale = 0.078;
      const x = sx * wScale * Math.sqrt(Math.max(0.25, 1 - sy * sy * 0.24));
      const y = sy * hScale * Math.sqrt(Math.max(0.25, 1 - sx * sx * 0.18));
      const dome = Math.max(0, 1 - r2 * 0.58) * 0.018;
      const z = 0.040 + dome;
      return [x, y, z];
    },
    [0.52, 0.52],
    false,
  );
  headrestGroup.add(new THREE.Mesh(hrPadGeo, leatherQuilted));

  // Curved contrast French-seam stitching framing the headrest cushion
  for (const s of [-1, 1]) {
    const hrStitchPts = [
      new THREE.Vector3(s * 0.072, -0.068, 0.044),
      new THREE.Vector3(s * 0.090, -0.008, 0.046),
      new THREE.Vector3(s * 0.082, 0.054, 0.045),
      new THREE.Vector3(s * 0.044, 0.082, 0.042),
    ];
    headrestGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hrStitchPts), 16, 0.0020, 6, false),
        stitchingMat,
      ),
    );
  }

  backrestGroup.add(headrestGroup);
  seat.add(backrestGroup);
  return seat;
}

/**
 * Build a finished, multi-contour interior door panel (used for both articulated front doors
 * and fixed rear doors) with curved stitched upper leather roll, recessed diamond-quilted insert,
 * sculpted cantilevered leather armrest + grab bridge, detailed window switches, recessed handle cup,
 * chamfered metallic speaker grilles with acoustic mesh cores, and molded lower storage pocket.
 */
function buildSculptedDoorCard(options: {
  side: number;
  zStart: number;
  zEnd: number;
  isFront: boolean;
  nappaBlack: THREE.Material;
  quiltedLeather: THREE.Material;
  stitchingMat: THREE.Material;
  carbonMat: THREE.Material;
  brushedAlumMat: THREE.Material;
  glossBlackMat: THREE.Material;
  matteBlackMat: THREE.Material;
  meshMat: THREE.Material;
  ambientLedMat: THREE.Material;
}): THREE.Group {
  const {
    side,
    zStart,
    zEnd,
    isFront,
    nappaBlack,
    quiltedLeather,
    stitchingMat,
    carbonMat,
    brushedAlumMat,
    glossBlackMat,
    matteBlackMat,
    meshMat,
    ambientLedMat,
  } = options;

  const card = new THREE.Group();
  const len = Math.abs(zEnd - zStart);
  const midZ = 0.5 * (zStart + zEnd);

  // 1. Contoured Main Door Backing Substrate (rounded bevels, gentle waist curvature along cabin profile)
  const mainBackingGeo = buildContouredPatch(
    18,
    16,
    (u, v) => {
      // u: 0 (rear of door) -> 1 (front of door), v: 0 (bottom sill y=0.29) -> 1 (beltline y=0.86)
      const z = zStart + u * (zEnd - zStart);
      // Slight gentle downward rake toward the front of the car matching exterior beltline
      const yTop = 0.875 - (z + 0.6) * 0.025;
      const yBot = 0.295;
      const y = yBot + v * (yTop - yBot);
      // Sculpted inward waist bulge around armrest/beltline & gentle recess in mid-panel
      const upperRoll = Math.exp(-Math.pow((v - 0.94) / 0.12, 2)) * 0.026;
      const midRecess = -Math.exp(-Math.pow((v - 0.58) / 0.18, 2)) * 0.012;
      const lowerBulge = Math.exp(-Math.pow((v - 0.14) / 0.16, 2)) * 0.018;
      const endTaper = Math.sin(u * Math.PI) * 0.008;
      const xIn = 0.778 - upperRoll - midRecess - lowerBulge - endTaper;
      return [xIn * side, y, z];
    },
    [1.6, 1.2],
    side === -1,
  );
  card.add(new THREE.Mesh(mainBackingGeo, nappaBlack));

  // Solid outer backing plate behind the sculpted inner skin so no gaps appear when door swings open
  const doorBackPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.032, 0.56, len),
    matteBlackMat,
  );
  doorBackPlate.position.set(0.794 * side, 0.575, midZ);
  card.add(doorBackPlate);

  // 2. Sculpted Padded Nappa Upper Door Shoulder Bolster + Continuous Contrast Stitch + Rubber Window Seal
  const upperStations: Array<{ center: THREE.Vector3; rx: number; ry: number }> = [];
  const upperStitchPts: THREE.Vector3[] = [];
  const sealPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const z = zStart + 0.02 + t * (len - 0.04);
    const yTop = 0.858 - (z + 0.6) * 0.025;
    const bulge = 0.006 * Math.sin(t * Math.PI);
    upperStations.push({
      center: new THREE.Vector3((0.764 - bulge) * side, yTop, z),
      rx: 0.026,
      ry: 0.030,
    });
    upperStitchPts.push(new THREE.Vector3((0.738 - bulge) * side, yTop - 0.004, z));
    sealPts.push(new THREE.Vector3((0.776 - bulge * 0.4) * side, yTop + 0.026, z));
  }
  card.add(new THREE.Mesh(buildLoftedBolster(upperStations, 14, [1.0, 2.2]), nappaBlack));
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(upperStitchPts), 20, 0.0022, 6, false),
      stitchingMat,
    ),
  );
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sealPts), 16, 0.007, 8, false),
      matteBlackMat,
    ),
  );

  // 3. Softly Pillowed Diamond-Quilted Perforated Leather Center Insert
  const quiltGeo = buildContouredPatch(
    14,
    10,
    (u, v) => {
      const z = zStart + 0.065 + u * (len - 0.13);
      const yBase = 0.565 - (z + 0.6) * 0.015;
      const y = yBase + v * 0.185;
      const pillow = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.010;
      const x = (0.768 - pillow) * side;
      return [x, y, z];
    },
    [1.35, 0.62],
    side === -1,
  );
  card.add(new THREE.Mesh(quiltGeo, quiltedLeather));

  // 4. Beveled Carbon-Fiber Architectural Spear + Brushed Aluminum Upper Fillet + Cyan Ambient Light Pipe
  const spearLen = len - 0.10;
  const spearShape = createRoundedRectShape(spearLen, 0.038, 0.012);
  const spearGeo = new THREE.ExtrudeGeometry(spearShape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 3,
  });
  spearGeo.rotateY(side === 1 ? -Math.PI / 2 : Math.PI / 2);
  applyBoxUvScale(spearGeo, 2.4);
  const spearY = 0.778 - (midZ + 0.6) * 0.022;
  const spearMesh = new THREE.Mesh(spearGeo, carbonMat);
  spearMesh.position.set(0.758 * side, spearY, midZ);
  spearMesh.rotation.x = -0.024;
  card.add(spearMesh);

  const alumFillet = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.006, spearLen - 0.02),
    brushedAlumMat,
  );
  alumFillet.position.set(0.744 * side, spearY + 0.022, midZ);
  alumFillet.rotation.x = -0.024;
  card.add(alumFillet);

  const ledPipePts = [
    new THREE.Vector3(0.746 * side, spearY - 0.024, zStart + 0.07),
    new THREE.Vector3(0.744 * side, spearY - 0.024, midZ),
    new THREE.Vector3(0.746 * side, spearY - 0.024, zEnd - 0.07),
  ];
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ledPipePts), 16, 0.0032, 6, false),
      ambientLedMat,
    ),
  );

  // 5. Ergonomically Sculpted Cantilevered Nappa Leather Armrest + Sweeping Pull Handle Bridge
  const armStartZ = isFront ? zStart + 0.14 : zStart + 0.16;
  const armEndZ = isFront ? zEnd - 0.18 : zEnd - 0.18;
  const armStations: Array<{ center: THREE.Vector3; rx: number; ry: number }> = [];
  const armStitchTopPts: THREE.Vector3[] = [];
  const armStitchSidePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const z = armStartZ + t * (armEndZ - armStartZ);
    // Gentle ergonomic rise toward the forward switch console
    const y = 0.592 + Math.pow(t, 1.3) * 0.036;
    const reach = 0.056 + Math.sin(t * Math.PI) * 0.016;
    const x = (0.768 - reach) * side;
    const rx = 0.042 + Math.sin(t * Math.PI) * 0.012;
    const ry = 0.024 + (1 - Math.abs(t - 0.5) * 1.4) * 0.006;
    armStations.push({ center: new THREE.Vector3(x, y, z), rx, ry });
    armStitchTopPts.push(new THREE.Vector3((0.768 - reach - rx * 0.72) * side, y + ry * 0.85, z));
    armStitchSidePts.push(new THREE.Vector3((0.768 - reach - rx * 0.96) * side, y - ry * 0.2, z));
  }
  card.add(new THREE.Mesh(buildLoftedBolster(armStations, 16, [1.2, 2.0]), nappaBlack));
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(armStitchTopPts), 18, 0.0020, 6, false),
      stitchingMat,
    ),
  );
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(armStitchSidePts), 18, 0.0018, 6, false),
      stitchingMat,
    ),
  );

  // Angled Sweeping Grab-Handle Pillar sweeping smoothly up from armrest into the upper carbon trim
  const grabCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.706 * side, 0.625, armEndZ - 0.06),
    new THREE.Vector3(0.710 * side, 0.680, armEndZ + 0.01),
    new THREE.Vector3(0.736 * side, 0.742, armEndZ + 0.07),
  ]);
  card.add(
    new THREE.Mesh(new THREE.TubeGeometry(grabCurve, 14, 0.017, 10, false), nappaBlack),
  );

  // Detailed Window & Mirror Switch Console embedded into the forward armrest ramp
  const swZ = isFront ? armEndZ - 0.08 : armEndZ - 0.12;
  const swY = 0.632;
  const swBezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.036, 0.010, isFront ? 0.135 : 0.058),
    glossBlackMat,
  );
  swBezel.position.set(0.708 * side, swY, swZ);
  swBezel.rotation.x = -0.08;
  card.add(swBezel);

  const swTrim = new THREE.Mesh(
    new THREE.BoxGeometry(0.040, 0.006, isFront ? 0.140 : 0.064),
    brushedAlumMat,
  );
  swTrim.position.set(0.708 * side, swY - 0.003, swZ);
  swTrim.rotation.x = -0.08;
  card.add(swTrim);

  const switchCount = isFront ? 4 : 1;
  for (let i = 0; i < switchCount; i++) {
    const zOff = isFront ? -0.044 + i * 0.024 : 0;
    const rocker = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.008, 0.015),
      brushedAlumMat,
    );
    rocker.position.set(0.706 * side, swY + 0.006, swZ + zOff);
    rocker.rotation.x = -0.08;
    card.add(rocker);
  }

  // 6. Recessed Gloss-Black Door Release Cup + Curved Brushed-Aluminum Pull Lever + Lock Button
  const handleZ = isFront ? zEnd - 0.28 : zEnd - 0.24;
  const handleY = spearY - 0.062;

  const cupShape = createRoundedRectShape(0.125, 0.048, 0.014);
  const cupGeo = new THREE.ExtrudeGeometry(cupShape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  cupGeo.rotateY(side === 1 ? -Math.PI / 2 : Math.PI / 2);
  const cupMesh = new THREE.Mesh(cupGeo, glossBlackMat);
  cupMesh.position.set(0.758 * side, handleY, handleZ);
  card.add(cupMesh);

  const leverPts = [
    new THREE.Vector3(0.750 * side, handleY, handleZ + 0.042),
    new THREE.Vector3(0.734 * side, handleY, handleZ + 0.014),
    new THREE.Vector3(0.736 * side, handleY, handleZ - 0.036),
  ];
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(leverPts), 12, 0.0075, 8, false),
      brushedAlumMat,
    ),
  );

  // Tactile Central Lock Switch next to handle bezel
  const lockBtn = new THREE.Mesh(
    new THREE.BoxGeometry(0.010, 0.018, 0.022),
    brushedAlumMat,
  );
  lockBtn.position.set(0.748 * side, handleY, handleZ + 0.080);
  card.add(lockBtn);

  // 7. Layered High-End Metallic Audio Speaker Grilles (Lower Woofer + Upper Midrange + Sail Tweeter)
  const addSpeaker = (r: number, y: number, z: number) => {
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(r, 0.0048, 8, 28),
      brushedAlumMat,
    );
    outerRing.rotation.y = Math.PI / 2;
    outerRing.position.set(0.744 * side, y, z);
    card.add(outerRing);

    const innerMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.94, r * 0.94, 0.010, 24),
      meshMat,
    );
    innerMesh.rotation.z = Math.PI / 2;
    innerMesh.position.set(0.749 * side, y, z);
    card.add(innerMesh);

    const centerBadge = new THREE.Mesh(
      new THREE.BoxGeometry(0.008, 0.007, r * 0.65),
      brushedAlumMat,
    );
    centerBadge.position.set(0.743 * side, y, z);
    card.add(centerBadge);
  };

  if (isFront) {
    addSpeaker(0.070, 0.415, zEnd - 0.22); // Main door bass woofer
    addSpeaker(0.038, spearY - 0.060, zEnd - 0.13); // Coaxial midrange speaker
    // Sculpted A-pillar mirror-sail tweeter pod
    const sailPod = new THREE.Mesh(
      new THREE.ConeGeometry(0.036, 0.022, 16),
      glossBlackMat,
    );
    sailPod.rotation.z = side * (Math.PI / 2);
    sailPod.position.set(0.754 * side, 0.865, zEnd - 0.09);
    card.add(sailPod);
    addSpeaker(0.022, 0.865, zEnd - 0.09);
  } else {
    addSpeaker(0.062, 0.425, zEnd - 0.22);
    addSpeaker(0.032, spearY - 0.060, zEnd - 0.12);
  }

  // 8. Molded Lower Door Storage Pocket & Bottle Holder Lip
  const pocketLen = len * 0.56;
  const pocketZ = zStart + len * 0.36;
  const pocketLipPts = [
    new THREE.Vector3(0.752 * side, 0.345, pocketZ - pocketLen * 0.5),
    new THREE.Vector3(0.728 * side, 0.445, pocketZ - pocketLen * 0.42),
    new THREE.Vector3(0.724 * side, 0.435, pocketZ + pocketLen * 0.38),
    new THREE.Vector3(0.746 * side, 0.350, pocketZ + pocketLen * 0.5),
  ];
  card.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pocketLipPts), 18, 0.011, 8, false),
      nappaBlack,
    ),
  );

  const pocketRecess = new THREE.Mesh(
    new THREE.BoxGeometry(0.024, 0.115, pocketLen * 0.86),
    matteBlackMat,
  );
  pocketRecess.position.set(0.748 * side, 0.382, pocketZ);
  card.add(pocketRecess);

  return card;
}

/**
 * Build finished contoured interior greenhouse trim:
 * - Double-arched curved Alcantara headliner conforming cleanly inside evaluateCabinStation(z)
 * - Sculpted Alcantara A-pillars, dual-tone B-pillars (with seatbelt anchors), and C-pillar bolsters
 * - Curved Alcantara roof cant-rails with molded overhead grab handles
 * - Sculpted overhead dome-light console & rounded beveled Alcantara sun visors
 */
function buildCabinPillarAndHeadlinerTrim(options: {
  alcantaraMat: THREE.Material;
  nappaBlack: THREE.Material;
  stitchingMat: THREE.Material;
  brushedAlumMat: THREE.Material;
  glossBlackMat: THREE.Material;
  matteBlackMat: THREE.Material;
  mirrorGlassMat: THREE.Material;
  domeLedMat: THREE.Material;
}): THREE.Group {
  const {
    alcantaraMat,
    nappaBlack,
    stitchingMat,
    brushedAlumMat,
    glossBlackMat,
    matteBlackMat,
    mirrorGlassMat,
    domeLedMat,
  } = options;

  const trim = new THREE.Group();
  trim.name = 'Aurelia_GreenhouseInteriorTrim';

  // 1. Contoured Curved Alcantara Headliner Canopy (z = -1.24 to +0.52)
  // Conforms strictly 0.022m inside evaluateCabinStation(z) so it NEVER pokes through the carbon roof!
  const headlinerGeo = buildContouredPatch(
    22,
    24,
    (u, v) => {
      // u: -1..+1 across roof width, v: 0 (rear glass header z=-1.22) .. 1 (windshield header z=+0.52)
      const s = -1 + u * 2;
      const absS = Math.abs(s);
      const z = -1.22 + v * (0.52 - -1.22);
      const c = evaluateCabinStation(z);
      const maxX = Math.max(0.46, c.roofEdgeX - 0.056);
      const x = s * maxX;
      // Smooth arched canopy blending from center height down to roof cant-rails + gentle header tuck
      const yCenter = c.roofCenterY - 0.026 - c.doubleBubbleDip * 0.5;
      const yEdge = c.roofEdgeY - 0.024;
      const arch = Math.pow(absS, 1.85);
      const headerTuck =
        Math.pow(Math.max(0, v - 0.90) / 0.10, 2) * 0.012 +
        Math.pow(Math.max(0, 0.08 - v) / 0.08, 2) * 0.012;
      const y = yCenter * (1 - arch) + yEdge * arch - headerTuck;
      return [x, y, z];
    },
    [2.2, 3.2],
    false,
  );
  trim.add(new THREE.Mesh(headlinerGeo, alcantaraMat));

  // 2. Sculpted Contoured A-Pillars, Roof Cant-Rails, B-Pillars & C-Pillars (Left & Right)
  for (const side of [1, -1]) {
    // 2a. Sculpted Alcantara A-Pillar Inner Trim Molding (from dashboard cowl z=0.92 up to roof header z=0.45)
    const aStations: Array<{ center: THREE.Vector3; rx: number; ry: number; twist?: number }> = [];
    const aSeamPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const z = 0.92 - t * (0.92 - 0.45);
      const c = evaluateCabinStation(z);
      const sLevel = Math.min(0.93, 0.35 + t * 0.62);
      const [xSide, ySide] = evalCabinSideSurface(z, sLevel);
      const x = (Math.min(xSide, c.roofEdgeX) - 0.044) * side;
      const y = Math.min(ySide, c.roofEdgeY) - 0.028;
      // Thicker sculpted bolster at dash junction tapering smoothly into roof cant-rail
      const rx = 0.024 - t * 0.004;
      const ry = 0.026 - t * 0.004;
      aStations.push({
        center: new THREE.Vector3(x, y, z),
        rx,
        ry,
        twist: side * 0.16,
      });
      aSeamPts.push(new THREE.Vector3((Math.abs(x) - rx * 0.72) * side, y - ry * 0.30, z - 0.010));
    }
    trim.add(
      new THREE.Mesh(
        buildLoftedBolster(aStations, 14, [1.0, 2.6], new THREE.Vector3(0, 1, 0)),
        alcantaraMat,
      ),
    );
    trim.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(aSeamPts), 16, 0.0018, 6, false),
        stitchingMat,
      ),
    );

    // Subtle metallic AIRBAG badge accent on upper A-pillar trim
    const aAirbagTag = new THREE.Mesh(
      new THREE.BoxGeometry(0.008, 0.012, 0.034),
      brushedAlumMat,
    );
    aAirbagTag.position.set(0.580 * side, 1.305, 0.545);
    aAirbagTag.rotation.set(0.68, side * -0.25, 0);
    trim.add(aAirbagTag);

    // 2b. Continuous Curved Alcantara Roof Cant-Rail (z = +0.46 back to -1.20) + Overhead Grab Handles
    const railStations: Array<{ center: THREE.Vector3; rx: number; ry: number }> = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const z = 0.46 - t * (0.46 - -1.20);
      const c = evaluateCabinStation(z);
      const x = (c.roofEdgeX - 0.048) * side;
      const y = c.roofEdgeY - 0.028;
      railStations.push({
        center: new THREE.Vector3(x, y, z),
        rx: 0.024,
        ry: 0.022,
      });
    }
    trim.add(
      new THREE.Mesh(
        buildLoftedBolster(railStations, 12, [1.0, 4.0], new THREE.Vector3(0, 1, 0)),
        alcantaraMat,
      ),
    );

    // Molded roof assist grab handles above front passenger & rear windows
    for (const gz of [0.06, -0.78]) {
      const cg = evaluateCabinStation(gz);
      const gx = (cg.roofEdgeX - 0.072) * side;
      const gy = cg.roofEdgeY - 0.044;
      const grabPts = [
        new THREE.Vector3((cg.roofEdgeX - 0.052) * side, gy + 0.006, gz - 0.075),
        new THREE.Vector3(gx, gy - 0.006, gz - 0.048),
        new THREE.Vector3(gx, gy - 0.006, gz + 0.048),
        new THREE.Vector3((cg.roofEdgeX - 0.052) * side, gy + 0.006, gz + 0.075),
      ];
      trim.add(
        new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.CatmullRomCurve3(grabPts), 14, 0.0075, 8, false),
          nappaBlack,
        ),
      );
    }

    // 2c. Contoured Dual-Tone B-Pillar Inner Column (z = -0.14) + Seatbelt Height Anchor
    const bLowerStations: Array<{ center: THREE.Vector3; rx: number; ry: number }> = [];
    const bUpperStations: Array<{ center: THREE.Vector3; rx: number; ry: number }> = [];
    for (let i = 0; i <= 6; i++) {
      const s = 0.0 + (i / 6) * 0.45;
      const [xs, ys] = evalCabinSideSurface(FRONT_DOOR_REAR_Z, s);
      bLowerStations.push({
        center: new THREE.Vector3((xs - 0.050) * side, ys, FRONT_DOOR_REAR_Z),
        rx: 0.024,
        ry: 0.042,
      });
    }
    for (let i = 0; i <= 6; i++) {
      const s = 0.44 + (i / 6) * 0.50;
      const [xs, ys] = evalCabinSideSurface(FRONT_DOOR_REAR_Z, s);
      bUpperStations.push({
        center: new THREE.Vector3((xs - 0.048) * side, ys, FRONT_DOOR_REAR_Z),
        rx: 0.021,
        ry: 0.036,
      });
    }
    trim.add(
      new THREE.Mesh(
        buildLoftedBolster(bLowerStations, 12, [1.0, 1.8], new THREE.Vector3(0, 0, 1)),
        nappaBlack,
      ),
    );
    trim.add(
      new THREE.Mesh(
        buildLoftedBolster(bUpperStations, 12, [1.0, 1.8], new THREE.Vector3(0, 0, 1)),
        alcantaraMat,
      ),
    );

    // Brushed-aluminum seatbelt shoulder anchor loop on upper B-pillar
    const [bxBelt, byBelt] = evalCabinSideSurface(FRONT_DOOR_REAR_Z, 0.58);
    const beltAnchor = new THREE.Mesh(
      new THREE.TorusGeometry(0.018, 0.004, 8, 16),
      brushedAlumMat,
    );
    beltAnchor.rotation.y = Math.PI / 2;
    beltAnchor.scale.set(1.4, 0.72, 1.0);
    beltAnchor.position.set((bxBelt - 0.072) * side, byBelt, FRONT_DOOR_REAR_Z);
    trim.add(beltAnchor);

    // 2d. Contoured Alcantara C-Pillar Inner Quarter Bolsters framing rear window
    const cStations: Array<{ center: THREE.Vector3; rx: number; ry: number }> = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const z = -1.62 + t * (-1.18 - -1.62);
      const [xs, ys] = evalCabinSideSurface(z, 0.15 + t * 0.78);
      cStations.push({
        center: new THREE.Vector3((xs - 0.056) * side, ys - 0.018, z),
        rx: 0.030 - t * 0.006,
        ry: 0.054 - t * 0.012,
      });
    }
    trim.add(
      new THREE.Mesh(
        buildLoftedBolster(cStations, 12, [1.0, 2.2], new THREE.Vector3(0, 1, 0)),
        alcantaraMat,
      ),
    );
  }

  // 3. Sculpted Overhead Dome-Light & SOS Console Pod nestled flush against front headliner
  const domeShape = createRoundedRectShape(0.185, 0.145, 0.028);
  const domeGeo = new THREE.ExtrudeGeometry(domeShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 3,
  });
  domeGeo.rotateX(Math.PI / 2);
  const domePod = new THREE.Mesh(domeGeo, matteBlackMat);
  domePod.position.set(0, 1.388, 0.34);
  domePod.rotation.x = 0.18;
  trim.add(domePod);

  // Dual warm-white frosted LED map reading light lenses + central ambient console switches
  for (const s of [-1, 1]) {
    const mapLens = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.006, 0.024),
      domeLedMat,
    );
    mapLens.position.set(s * 0.048, 1.366, 0.315);
    mapLens.rotation.x = 0.18;
    trim.add(mapLens);

    const switchTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.006, 0.014),
      brushedAlumMat,
    );
    switchTrim.position.set(s * 0.026, 1.368, 0.355);
    switchTrim.rotation.x = 0.18;
    trim.add(switchTrim);
  }

  // 4. Frameless Auto-Dimming Rearview Mirror + Sensor Shroud
  const mirrorMount = new THREE.Mesh(
    new THREE.BoxGeometry(0.088, 0.056, 0.135),
    matteBlackMat,
  );
  mirrorMount.position.set(0, 1.335, 0.445);
  trim.add(mirrorMount);

  const mirrorStalk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.011, 0.055, 10),
    matteBlackMat,
  );
  mirrorStalk.position.set(0, 1.302, 0.405);
  mirrorStalk.rotation.x = 0.32;
  trim.add(mirrorStalk);

  const mirrorShape = createRoundedRectShape(0.24, 0.058, 0.016);
  const mirrorHousingGeo = new THREE.ExtrudeGeometry(mirrorShape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 3,
  });
  mirrorHousingGeo.translate(0, 0, -0.008);
  const mirrorHousing = new THREE.Mesh(mirrorHousingGeo, glossBlackMat);
  mirrorHousing.position.set(0, 1.275, 0.39);
  mirrorHousing.rotation.y = 0.08;
  trim.add(mirrorHousing);

  const rearViewGlass = new THREE.Mesh(
    new THREE.ShapeGeometry(createRoundedRectShape(0.232, 0.052, 0.014), 8),
    mirrorGlassMat,
  );
  rearViewGlass.position.set(0, 1.275, 0.376);
  rearViewGlass.rotation.y = Math.PI + 0.08;
  trim.add(rearViewGlass);

  // 5. Rounded Beveled Alcantara Sun Visors with Subtle Vanity Mirror Flap & Clip Mounts
  const visorShape = createRoundedRectShape(0.34, 0.13, 0.026);
  const visorGeo = new THREE.ExtrudeGeometry(visorShape, {
    depth: 0.010,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 3,
  });
  visorGeo.rotateX(Math.PI / 2);
  applyBoxUvScale(visorGeo, 2.4);

  for (const s of [-1, 1]) {
    const visor = new THREE.Mesh(visorGeo, alcantaraMat);
    visor.position.set(s * 0.285, 1.362, 0.355);
    visor.rotation.x = 0.16;
    trim.add(visor);

    const visorClip = new THREE.Mesh(
      new THREE.BoxGeometry(0.020, 0.018, 0.024),
      matteBlackMat,
    );
    visorClip.position.set(s * 0.125, 1.376, 0.378);
    trim.add(visorClip);
  }

  return trim;
}

/**
 * Build the complete Aurelia V8 GT-R 3D Interior Cockpit with articulated front door cards,
 * functional 3D ENGINE START/STOP push-button, animated gear selector & foot pedals,
 * 4 louvered HVAC air vents, diamond-quilted stitched leather seats, and dual digital displays.
 */
export function buildM5Interior(
  materials: M5MaterialLibrary,
  textures: M5TextureSet,
  leftDoorContent?: THREE.Group,
  rightDoorContent?: THREE.Group,
): M5InteriorHandles {
  const root = new THREE.Group();
  root.name = 'Aurelia_DetailedInterior';

  // Rich natural tactile PBR leather & micro-suede materials (matte-satin sheen, zero glossy plastic)
  const nappaBlack = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.leatherDarkColor,
    roughness: 0.96,
    metalness: 0.02,
    normalMap: textures.leatherGrainNormal,
    normalScale: new THREE.Vector2(0.58, 0.58),
    roughnessMap: textures.leatherGrainRoughness,
    sheen: 0.34,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0x525864),
    clearcoat: 0.0,
    envMapIntensity: 0.50,
  });

  const perforatedLeatherGrip = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.leatherPerfColor,
    normalMap: textures.leatherPerfNormal,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: textures.leatherGrainRoughness,
    roughness: 0.95,
    metalness: 0.02,
    sheen: 0.28,
    sheenRoughness: 0.76,
    sheenColor: new THREE.Color(0x464c56),
    envMapIntensity: 0.46,
  });

  const quiltedLeatherSilver = new THREE.MeshPhysicalMaterial({
    color: 0xf4f0e8,
    map: textures.leatherQuiltColor,
    normalMap: textures.leatherQuiltNormal,
    normalScale: new THREE.Vector2(0.74, 0.74),
    roughnessMap: textures.leatherQuiltRoughness,
    roughness: 0.95,
    metalness: 0.01,
    sheen: 0.38,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color(0xf0eadf),
    clearcoat: 0.0,
    envMapIntensity: 0.52,
  });

  const contrastStitchingMat = new THREE.MeshStandardMaterial({
    color: 0xebe6dc,
    roughness: 0.72,
    metalness: 0.02,
  });

  const alcantaraHeadliner = new THREE.MeshPhysicalMaterial({
    color: 0x16181e,
    normalMap: textures.alcantaraNormal,
    normalScale: new THREE.Vector2(0.38, 0.38),
    roughnessMap: textures.alcantaraRoughness,
    roughness: 0.98,
    metalness: 0.0,
    sheen: 0.42,
    sheenRoughness: 0.85,
    sheenColor: new THREE.Color(0x3a3f4a),
    envMapIntensity: 0.24,
    side: THREE.DoubleSide,
  });

  const brushedAluminum = new THREE.MeshStandardMaterial({
    color: 0xc2c9d4,
    roughness: 0.92,
    roughnessMap: textures.brushedMetalRoughness,
    normalMap: textures.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    metalness: 0.86,
    envMapIntensity: 0.85,
  });

  const crimsonAccentMat = new THREE.MeshStandardMaterial({
    color: 0xd91d46,
    emissive: 0x520818,
    emissiveIntensity: 0.42,
    roughness: 0.36,
    metalness: 0.16,
  });

  const startStopRingMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x059669,
    emissiveIntensity: 1.55,
    roughness: 0.22,
  });

  const ambientLedCyan = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    emissive: 0x0088ff,
    emissiveIntensity: 1.65,
    roughness: 0.22,
  });

  const startStopFaceTex = createStartStopButtonTexture();
  const startStopFaceMat = new THREE.MeshStandardMaterial({
    map: startStopFaceTex,
    emissive: 0x3b0812,
    emissiveIntensity: 0.52,
    roughness: 0.34,
    metalness: 0.12,
  });

  const centralDisplay = createCentralInfotainmentScreen();
  const centralScreenMat = new THREE.MeshBasicMaterial({ map: centralDisplay.texture });

  const instrumentCluster = createDigitalInstrumentCluster();
  const clusterMat = new THREE.MeshBasicMaterial({ map: instrumentCluster.texture });

  // 1. Cabin Floor Tub, Transmission Tunnel & Rear Parcel Shelf
  const floorPan = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.04, 2.35),
    alcantaraHeadliner,
  );
  floorPan.position.set(0, 0.22, -0.32);
  root.add(floorPan);

  const parcelShelf = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.24, 0.44),
    nappaBlack,
  );
  parcelShelf.position.set(0, 0.82, -1.52);
  root.add(parcelShelf);

  const frontBulkhead = new THREE.Mesh(
    new THREE.BoxGeometry(1.62, 0.76, 0.14),
    alcantaraHeadliner,
  );
  frontBulkhead.position.set(0, 0.56, 0.84);
  root.add(frontBulkhead);

  // 2. Sculpted Center Console, Carbon-Fiber Deck & Animated Electronic Gear Selector
  const consoleGroup = new THREE.Group();
  const consoleBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.32, 1.32),
    nappaBlack,
  );
  consoleBase.position.set(0, 0.38, 0.08);
  consoleGroup.add(consoleBase);

  // Contrast stitched leather side knee bolsters along center console
  for (const s of [-1, 1]) {
    const kneePad = new THREE.Mesh(
      new THREE.BoxGeometry(0.025, 0.11, 0.86),
      nappaBlack,
    );
    kneePad.position.set(s * 0.145, 0.50, 0.26);
    consoleGroup.add(kneePad);

    const kneeStitch = new THREE.Mesh(
      new THREE.BoxGeometry(0.005, 0.005, 0.84),
      contrastStitchingMat,
    );
    kneeStitch.position.set(s * 0.156, 0.552, 0.26);
    consoleGroup.add(kneeStitch);
  }

  // Carbon Fiber Center Console Top Trim Plate flanked by brushed aluminum rails
  const consoleCarbonTop = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.025, 0.82),
    materials.carbonRoof,
  );
  consoleCarbonTop.position.set(0, 0.55, 0.30);
  consoleCarbonTop.rotation.x = 0.07;
  consoleGroup.add(consoleCarbonTop);

  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(0.010, 0.012, 0.80),
      brushedAluminum,
    );
    rail.position.set(s * 0.128, 0.562, 0.30);
    rail.rotation.x = 0.07;
    consoleGroup.add(rail);
  }

  // Split Nappa leather center armrest with dual contrast French seams
  for (const s of [-1, 1]) {
    const armrestHalf = new THREE.Mesh(
      new THREE.BoxGeometry(0.126, 0.078, 0.44),
      nappaBlack,
    );
    armrestHalf.position.set(s * 0.066, 0.58, -0.28);
    consoleGroup.add(armrestHalf);

    const armStitch = new THREE.Mesh(
      new THREE.BoxGeometry(0.004, 0.004, 0.42),
      contrastStitchingMat,
    );
    armStitch.position.set(s * 0.012, 0.620, -0.28);
    consoleGroup.add(armStitch);
  }

  // Electronic Gear Selector Base + Animated Lever Group (shifterGroup)
  const shifterBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.026, 0.115),
    materials.glossBlack,
  );
  shifterBase.position.set(0.055, 0.57, 0.24);
  consoleGroup.add(shifterBase);

  const shifterSurround = new THREE.Mesh(
    new THREE.BoxGeometry(0.078, 0.018, 0.122),
    brushedAluminum,
  );
  shifterSurround.position.set(0.055, 0.566, 0.24);
  consoleGroup.add(shifterSurround);

  const shifterGroup = new THREE.Group();
  shifterGroup.name = 'Aurelia_GearSelector';
  shifterGroup.position.set(0.055, 0.575, 0.24);

  const shifterStalk = new THREE.Mesh(
    new THREE.BoxGeometry(0.044, 0.095, 0.052),
    perforatedLeatherGrip,
  );
  shifterStalk.position.set(0, 0.048, 0.006);
  shifterStalk.rotation.x = 0.16;
  shifterGroup.add(shifterStalk);

  const shifterCap = new THREE.Mesh(
    new THREE.BoxGeometry(0.046, 0.016, 0.058),
    materials.carbonRoof,
  );
  shifterCap.position.set(0, 0.095, 0.014);
  shifterCap.rotation.x = 0.16;
  shifterGroup.add(shifterCap);

  const shifterAccent = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.008, 0.054),
    crimsonAccentMat,
  );
  shifterAccent.position.set(0, 0.086, 0.012);
  shifterAccent.rotation.x = 0.16;
  shifterGroup.add(shifterAccent);

  consoleGroup.add(shifterGroup);

  // Knurled Metallic Rotary Infotainment Controller Dial + Tactile Drive-Mode Toggle Switches
  const rotaryDial = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.035, 0.024, 28),
    brushedAluminum,
  );
  rotaryDial.position.set(-0.045, 0.57, 0.18);
  consoleGroup.add(rotaryDial);

  const rotaryTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.026, 0.026, 0.006, 28),
    materials.glossBlack,
  );
  rotaryTop.position.set(-0.045, 0.584, 0.18);
  consoleGroup.add(rotaryTop);

  for (let i = 0; i < 3; i++) {
    const tz = 0.07 + i * 0.034;
    const toggle = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.010, 0.014),
      brushedAluminum,
    );
    toggle.position.set(0.055, 0.568, tz);
    consoleGroup.add(toggle);
  }

  // Twin Cupholder Bezel Rings in forward console
  for (const cx of [-0.048, 0.048]) {
    const cupRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.034, 0.003, 8, 22),
      brushedAluminum,
    );
    cupRing.rotation.x = Math.PI / 2;
    cupRing.position.set(cx, 0.575, 0.44);
    consoleGroup.add(cupRing);
  }

  root.add(consoleGroup);

  // 3. Sculpted Multi-Layer Dashboard, Contrast Stitching, 4 Louvered Air Vents & Interactive START/STOP Pod
  const dashGroup = new THREE.Group();

  const dashUpper = new THREE.Mesh(
    new THREE.BoxGeometry(1.56, 0.15, 0.44),
    nappaBlack,
  );
  dashUpper.position.set(0, 0.875, 0.74);
  dashUpper.rotation.x = 0.09;
  dashGroup.add(dashUpper);

  // Dual-row contrast platinum French stitching along leading edge of upper Nappa dashboard
  for (const zOff of [0.532, 0.544]) {
    const dashStitchLine = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, 0.004, 0.004),
      contrastStitchingMat,
    );
    dashStitchLine.position.set(0, 0.935 + (zOff - 0.532) * 0.09, zOff);
    dashGroup.add(dashStitchLine);
  }

  // Center-dash flush audio tweeter speaker grille
  const dashSpeaker = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.008, 0.11),
    materials.honeycombMesh,
  );
  dashSpeaker.position.set(0, 0.954, 0.72);
  dashSpeaker.rotation.x = 0.09;
  dashGroup.add(dashSpeaker);

  // Open curved leather driver gauge binnacle visor arch with contrast seam above 12.3" cluster (at X = +0.35m)
  const binnacleVisor = new THREE.Mesh(
    new THREE.TorusGeometry(0.185, 0.018, 12, 28, Math.PI),
    nappaBlack,
  );
  binnacleVisor.scale.set(1.08, 0.56, 2.8);
  binnacleVisor.position.set(0.35, 0.915, 0.515);
  dashGroup.add(binnacleVisor);

  const binnacleStitch = new THREE.Mesh(
    new THREE.TorusGeometry(0.194, 0.0024, 6, 28, Math.PI),
    contrastStitchingMat,
  );
  binnacleStitch.scale.set(1.08, 0.56, 1.0);
  binnacleStitch.position.set(0.35, 0.917, 0.478);
  dashGroup.add(binnacleStitch);

  // Full-width Carbon Fiber & Brushed Aluminum dashboard trim bar
  const dashCarbonTrim = new THREE.Mesh(
    new THREE.BoxGeometry(1.46, 0.044, 0.08),
    materials.carbonRoof,
  );
  dashCarbonTrim.position.set(0, 0.815, 0.51);
  dashGroup.add(dashCarbonTrim);

  const dashAlumAccent = new THREE.Mesh(
    new THREE.BoxGeometry(1.46, 0.007, 0.083),
    brushedAluminum,
  );
  dashAlumAccent.position.set(0, 0.838, 0.51);
  dashGroup.add(dashAlumAccent);

  // Glowing Cyan Ambient Contour LED Strip underneath carbon trim
  const dashAmbientLed = new THREE.Mesh(
    new THREE.BoxGeometry(1.44, 0.007, 0.084),
    ambientLedCyan,
  );
  dashAmbientLed.position.set(0, 0.79, 0.51);
  dashGroup.add(dashAmbientLed);

  // Lower dashboard knee bolster & glovebox
  const dashLower = new THREE.Mesh(
    new THREE.BoxGeometry(1.52, 0.26, 0.34),
    nappaBlack,
  );
  dashLower.position.set(0, 0.67, 0.63);
  dashGroup.add(dashLower);

  // 4 Detailed Louvered HVAC Air Vents across the dashboard fascia
  // (Driver Outer Vent at X=+0.61, Dual Center Vents at X=+0.09 and X=-0.09, Passenger Outer Vent at X=-0.61)
  const ventConfigs: Array<{ x: number; y: number; z: number; w: number; h: number; ry: number }> = [
    { x: 0.61, y: 0.835, z: 0.478, w: 0.105, h: 0.048, ry: 0.14 },
    { x: 0.095, y: 0.832, z: 0.472, w: 0.125, h: 0.046, ry: -0.04 },
    { x: -0.095, y: 0.832, z: 0.472, w: 0.125, h: 0.046, ry: -0.04 },
    { x: -0.61, y: 0.835, z: 0.478, w: 0.105, h: 0.048, ry: -0.14 },
  ];
  for (const vc of ventConfigs) {
    const vent = buildDetailedAirVent(
      vc.w,
      vc.h,
      brushedAluminum,
      materials.glossBlack,
      materials.chrome,
      ambientLedCyan,
    );
    vent.position.set(vc.x, vc.y, vc.z);
    vent.rotation.y = vc.ry;
    dashGroup.add(vent);
  }

  // Center Climate Control Panel with knurled metallic temperature dials & toggle buttons
  const hvacPanel = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.095, 0.06),
    materials.glossBlack,
  );
  hvacPanel.position.set(0, 0.725, 0.478);
  hvacPanel.rotation.x = -0.14;
  dashGroup.add(hvacPanel);

  for (const sx of [-0.115, 0.115]) {
    const tempDial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.019, 0.018, 22),
      brushedAluminum,
    );
    tempDial.rotation.x = Math.PI / 2 - 0.14;
    tempDial.position.set(sx, 0.725, 0.446);
    dashGroup.add(tempDial);
  }
  for (let i = -2; i <= 2; i++) {
    const hvacToggle = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.010, 0.014),
      brushedAluminum,
    );
    hvacToggle.position.set(i * 0.032, 0.706, 0.448);
    hvacToggle.rotation.x = -0.14;
    dashGroup.add(hvacToggle);
  }

  // 4. Prominent Interactive 3D ENGINE START / STOP Push-Button Pod (mounted on carbon dash fascia at X = +0.142, Y = 0.868, Z = 0.465 — clearly visible between wheel and central screen!)
  const startStopPod = new THREE.Group();
  startStopPod.name = 'Aurelia_EngineStartStopPod';
  startStopPod.position.set(0.142, 0.868, 0.465);
  startStopPod.rotation.x = -0.08;
  startStopPod.rotation.y = -0.10; // Angled directly toward the seated driver!

  const podHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.033, 0.036, 0.018, 28),
    brushedAluminum,
  );
  podHousing.rotation.x = Math.PI / 2;
  startStopPod.add(podHousing);

  const podStatusRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.0275, 0.003, 10, 28),
    startStopRingMat,
  );
  podStatusRing.position.set(0, 0, -0.009);
  startStopPod.add(podStatusRing);

  const startStopPlunger = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.014, 28),
    crimsonAccentMat,
  );
  startStopPlunger.rotation.x = Math.PI / 2;
  startStopPlunger.position.set(0, 0, -0.005);
  startStopPod.add(startStopPlunger);

  // High-res textured button face facing driver (-Z)
  const startStopFace = new THREE.Mesh(
    new THREE.CircleGeometry(0.0235, 28),
    startStopFaceMat,
  );
  startStopFace.rotation.y = Math.PI;
  startStopFace.position.set(0, 0, -0.0075);
  startStopPlunger.add(startStopFace);

  // Tag entire pod for 3D raycast interaction
  startStopPod.traverse((child) => {
    child.userData.interactiveType = 'engineStartStop';
  });
  dashGroup.add(startStopPod);

  // 5. 12.3" Aurelia Digital Instrument Cluster (facing driver in -Z direction)
  const clusterHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.162, 0.024),
    materials.glossBlack,
  );
  clusterHousing.position.set(0.35, 0.912, 0.522);
  dashGroup.add(clusterHousing);

  const clusterScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.336, 0.150),
    clusterMat,
  );
  clusterScreen.position.set(0.35, 0.912, 0.508);
  clusterScreen.rotation.y = Math.PI;
  dashGroup.add(clusterScreen);

  // 6. Floating 10.25" Central Infotainment Widescreen Display (angled toward driver)
  const centralHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.155, 0.022),
    materials.glossBlack,
  );
  centralHousing.position.set(-0.04, 0.955, 0.482);
  centralHousing.rotation.y = -0.10;
  dashGroup.add(centralHousing);

  const centralFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.358, 0.162, 0.016),
    brushedAluminum,
  );
  centralFrame.position.set(-0.04, 0.955, 0.485);
  centralFrame.rotation.y = -0.10;
  dashGroup.add(centralFrame);

  const centralScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.335, 0.142),
    centralScreenMat,
  );
  centralScreen.position.set(-0.042, 0.955, 0.468);
  centralScreen.rotation.y = Math.PI - 0.10;
  dashGroup.add(centralScreen);

  root.add(dashGroup);

  // 7. Aurelia Leather & Carbon Sport Steering Wheel (positioned so the upper rim frames 100% of the 12.3" gauge cluster!)
  const steeringColumn = new THREE.Mesh(
    new THREE.CylinderGeometry(0.040, 0.046, 0.18, 16),
    nappaBlack,
  );
  steeringColumn.rotation.x = Math.PI / 2 + 0.34;
  steeringColumn.position.set(0.35, 0.838, 0.40);
  root.add(steeringColumn);

  // Column turn-signal & wiper stalks
  for (const s of [-1, 1]) {
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.008, 0.11, 10),
      materials.matteBlackPlastic,
    );
    stalk.rotation.z = s * (Math.PI / 2 - 0.18);
    stalk.position.set(0.35 + s * 0.065, 0.858, 0.365);
    root.add(stalk);
  }

  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.name = 'Aurelia_SteeringWheel';
  steeringWheelGroup.position.set(0.35, 0.865, 0.315);
  steeringWheelGroup.rotation.x = 0.32;

  // Contoured Nappa leather rim with perforated 3/9 grip sleeves, 10/2 thumb bolsters & contrast inner stitch
  const rimMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.176, 0.0195, 18, 52),
    nappaBlack,
  );
  steeringWheelGroup.add(rimMesh);

  // Perforated leather side grip zones at 3-o'clock and 9-o'clock
  for (const startAng of [-0.52, Math.PI - 0.52]) {
    const gripSleeve = new THREE.Mesh(
      new THREE.TorusGeometry(0.176, 0.0204, 14, 18, 1.04),
      perforatedLeatherGrip,
    );
    gripSleeve.rotation.z = startAng;
    steeringWheelGroup.add(gripSleeve);
  }

  // Sculpted 10-and-2 ergonomic motorsport thumb bolsters
  for (const s of [-1, 1]) {
    const thumbBolster = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 12, 10),
      nappaBlack,
    );
    thumbBolster.scale.set(0.85, 1.15, 0.85);
    thumbBolster.position.set(s * 0.156, 0.072, -0.002);
    steeringWheelGroup.add(thumbBolster);
  }

  // Inner-rim hand-stitched contrast seam track
  const rimStitch = new THREE.Mesh(
    new THREE.TorusGeometry(0.157, 0.0022, 6, 48),
    contrastStitchingMat,
  );
  rimStitch.position.z = -0.003;
  steeringWheelGroup.add(rimStitch);

  // Crimson 12-o'clock motorsport centering stripe at top of rim
  const topStripe = new THREE.Mesh(
    new THREE.TorusGeometry(0.176, 0.0209, 10, 12, 0.14),
    crimsonAccentMat,
  );
  topStripe.rotation.z = Math.PI / 2 - 0.07;
  steeringWheelGroup.add(topStripe);

  // Compact stitched leather airbag center hub + Aurelia Winged Crest medallion facing driver (-Z)
  const hubMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.052, 0.058, 0.042, 28),
    nappaBlack,
  );
  hubMesh.rotation.x = Math.PI / 2;
  hubMesh.position.set(0, -0.012, -0.006);
  steeringWheelGroup.add(hubMesh);

  const hubStitch = new THREE.Mesh(
    new THREE.TorusGeometry(0.049, 0.0018, 6, 28),
    contrastStitchingMat,
  );
  hubStitch.position.set(0, -0.012, -0.027);
  steeringWheelGroup.add(hubStitch);

  const wheelCrestRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.022, 0.0024, 8, 24),
    brushedAluminum,
  );
  wheelCrestRing.position.set(0, -0.012, -0.028);
  steeringWheelGroup.add(wheelCrestRing);

  const wheelCrest = new THREE.Mesh(
    new THREE.CircleGeometry(0.021, 24),
    materials.bmwRoundel,
  );
  wheelCrest.rotation.y = Math.PI;
  wheelCrest.position.set(0, -0.012, -0.029);
  steeringWheelGroup.add(wheelCrest);

  // Left & Right multi-function spokes with tactile scroll rollers & brushed-metal shift paddles
  for (const s of [-1, 1]) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.118, 0.032, 0.020),
      nappaBlack,
    );
    spoke.position.set(s * 0.106, -0.026, -0.004);
    spoke.rotation.z = -s * 0.16;
    steeringWheelGroup.add(spoke);

    const spokeTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.102, 0.008, 0.022),
      brushedAluminum,
    );
    spokeTrim.position.set(s * 0.106, -0.031, -0.006);
    spokeTrim.rotation.z = -s * 0.16;
    steeringWheelGroup.add(spokeTrim);

    // Knurled metallic thumb scroll wheel on each multi-function spoke
    const scrollRoller = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.006, 0.014, 12),
      brushedAluminum,
    );
    scrollRoller.position.set(s * 0.118, -0.020, -0.015);
    steeringWheelGroup.add(scrollRoller);

    // Crimson Apex Mode thumb triggers
    const apexThumbBtn = new THREE.Mesh(
      new THREE.BoxGeometry(0.024, 0.012, 0.016),
      crimsonAccentMat,
    );
    apexThumbBtn.position.set(s * 0.086, -0.004, -0.008);
    apexThumbBtn.rotation.z = -s * 0.22;
    steeringWheelGroup.add(apexThumbBtn);

    // Machined brushed-aluminum shift paddles (- / +) with crimson tip accents
    const paddle = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.090, 0.007),
      brushedAluminum,
    );
    paddle.position.set(s * 0.122, 0.006, 0.028);
    paddle.rotation.z = -s * 0.10;
    steeringWheelGroup.add(paddle);

    const paddleTip = new THREE.Mesh(
      new THREE.BoxGeometry(0.028, 0.014, 0.0085),
      crimsonAccentMat,
    );
    paddleTip.position.set(s * 0.126, 0.044, 0.028);
    paddleTip.rotation.z = -s * 0.10;
    steeringWheelGroup.add(paddleTip);
  }

  // Bottom split carbon-fiber & aluminum steering wheel spoke
  const bottomSpoke = new THREE.Mesh(
    new THREE.BoxGeometry(0.056, 0.108, 0.022),
    materials.carbonRoof,
  );
  bottomSpoke.position.set(0, -0.105, -0.004);
  steeringWheelGroup.add(bottomSpoke);

  const bottomTrimL = new THREE.Mesh(
    new THREE.BoxGeometry(0.010, 0.095, 0.025),
    brushedAluminum,
  );
  bottomTrimL.position.set(0.022, -0.105, -0.006);
  bottomTrimL.rotation.z = -0.08;
  steeringWheelGroup.add(bottomTrimL);

  const bottomTrimR = new THREE.Mesh(
    new THREE.BoxGeometry(0.010, 0.095, 0.025),
    brushedAluminum,
  );
  bottomTrimR.position.set(-0.022, -0.105, -0.006);
  bottomTrimR.rotation.z = 0.08;
  steeringWheelGroup.add(bottomTrimR);

  root.add(steeringWheelGroup);

  // 8. Driver & Front Passenger Contoured Sports Bucket Seats
  const driverSeat = buildAureliaSportSeat(
    nappaBlack,
    quiltedLeatherSilver,
    contrastStitchingMat,
    materials.carbonRoof,
    materials.m5GrilleBadge,
    brushedAluminum,
  );
  driverSeat.position.set(0.36, 0, -0.22);
  driverSeat.traverse((child) => {
    child.userData.interactiveType = 'driverSeat';
  });
  root.add(driverSeat);

  const passengerSeat = buildAureliaSportSeat(
    nappaBlack,
    quiltedLeatherSilver,
    contrastStitchingMat,
    materials.carbonRoof,
    materials.m5GrilleBadge,
    brushedAluminum,
  );
  passengerSeat.position.set(-0.36, 0, -0.22);
  root.add(passengerSeat);

  // 9. Contoured Rear Diamond-Quilted Leather Bench Seat + Rounded Bolsters & Headrests
  const rearGroup = new THREE.Group();
  const rearCushionShape = createRoundedRectShape(1.30, 0.46, 0.075);
  const rearCushionGeo = new THREE.ExtrudeGeometry(rearCushionShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 4,
  });
  rearCushionGeo.rotateX(Math.PI / 2);
  applyBoxUvScale(rearCushionGeo, 1.5);
  const rearCushion = new THREE.Mesh(rearCushionGeo, nappaBlack);
  rearCushion.position.set(0, 0.42, -1.04);
  rearGroup.add(rearCushion);

  const rearBackShape = createRoundedRectShape(1.30, 0.52, 0.075);
  const rearBackGeo = new THREE.ExtrudeGeometry(rearBackShape, {
    depth: 0.09,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 4,
  });
  rearBackGeo.translate(0, 0, -0.045);
  applyBoxUvScale(rearBackGeo, 1.5);
  const rearBackrest = new THREE.Mesh(rearBackGeo, nappaBlack);
  rearBackrest.position.set(0, 0.66, -1.26);
  rearBackrest.rotation.x = -0.18;
  rearGroup.add(rearBackrest);

  const rearHrShape = createRoundedRectShape(0.22, 0.14, 0.048);
  const rearHrGeo = new THREE.ExtrudeGeometry(rearHrShape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 4,
  });
  rearHrGeo.translate(0, 0, -0.027);
  applyBoxUvScale(rearHrGeo, 2.2);

  for (const s of [-1, 1]) {
    const rearPadShape = createRoundedRectShape(0.32, 0.42, 0.045);
    const rearPadGeo = new THREE.ExtrudeGeometry(rearPadShape, {
      depth: 0.014,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 3,
    });
    applyBoxUvScale(rearPadGeo, 1.6);
    const rearInsert = new THREE.Mesh(rearPadGeo, quiltedLeatherSilver);
    rearInsert.position.set(s * 0.36, 0.66, -1.202);
    rearInsert.rotation.x = -0.18;
    rearGroup.add(rearInsert);

    const rearSeatPadGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.34, 0.36, 0.045), {
      depth: 0.014,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 3,
    });
    rearSeatPadGeo.rotateX(Math.PI / 2);
    applyBoxUvScale(rearSeatPadGeo, 1.6);
    const rearSeatPad = new THREE.Mesh(rearSeatPadGeo, quiltedLeatherSilver);
    rearSeatPad.position.set(s * 0.36, 0.452, -1.02);
    rearGroup.add(rearSeatPad);

    const rearHeadrest = new THREE.Mesh(rearHrGeo, nappaBlack);
    rearHeadrest.position.set(s * 0.36, 0.985, -1.34);
    rearGroup.add(rearHeadrest);
  }
  root.add(rearGroup);

  // 10. Sculpted Articulated Front Interior Door Panels (swing open with doors!) + Fixed Rear Door Cards
  for (const side of [1, -1]) {
    const frontCardGroup = buildSculptedDoorCard({
      side,
      zStart: FRONT_DOOR_REAR_Z + 0.02,
      zEnd: FRONT_DOOR_HINGE_Z - 0.02,
      isFront: true,
      nappaBlack,
      quiltedLeather: quiltedLeatherSilver,
      stitchingMat: contrastStitchingMat,
      carbonMat: materials.carbonRoof,
      brushedAlumMat: brushedAluminum,
      glossBlackMat: materials.glossBlack,
      matteBlackMat: materials.matteBlackPlastic,
      meshMat: materials.honeycombMesh,
      ambientLedMat: ambientLedCyan,
    });
    frontCardGroup.name = side === 1 ? 'Aurelia_LeftDoorInterior' : 'Aurelia_RightDoorInterior';

    const doorTag = side === 1 ? 'doorLeft' : 'doorRight';
    frontCardGroup.traverse((child) => {
      child.userData.interactiveType = doorTag;
    });

    if (side === 1 && leftDoorContent) {
      leftDoorContent.add(frontCardGroup);
    } else if (side === -1 && rightDoorContent) {
      rightDoorContent.add(frontCardGroup);
    } else {
      root.add(frontCardGroup);
    }

    // 10b. Sculpted Fixed Rear Door Card (z = -1.14 to -0.18)
    const rearCardGroup = buildSculptedDoorCard({
      side,
      zStart: -1.14,
      zEnd: -0.18,
      isFront: false,
      nappaBlack,
      quiltedLeather: quiltedLeatherSilver,
      stitchingMat: contrastStitchingMat,
      carbonMat: materials.carbonRoof,
      brushedAlumMat: brushedAluminum,
      glossBlackMat: materials.glossBlack,
      matteBlackMat: materials.matteBlackPlastic,
      meshMat: materials.honeycombMesh,
      ambientLedMat: ambientLedCyan,
    });
    rearCardGroup.name = side === 1 ? 'Aurelia_RearLeftDoorInterior' : 'Aurelia_RearRightDoorInterior';
    root.add(rearCardGroup);
  }

  // 11. Contoured Alcantara Headliner, A/B/C-Pillar Trim, Roof Cant-Rails, Overhead Console & Visors
  const domeLedMat = new THREE.MeshStandardMaterial({
    color: 0xfff4e0,
    emissive: 0xffedd0,
    emissiveIntensity: 0.72,
    roughness: 0.35,
  });
  const cabinUpperTrim = buildCabinPillarAndHeadlinerTrim({
    alcantaraMat: alcantaraHeadliner,
    nappaBlack,
    stitchingMat: contrastStitchingMat,
    brushedAlumMat: brushedAluminum,
    glossBlackMat: materials.glossBlack,
    matteBlackMat: materials.matteBlackPlastic,
    mirrorGlassMat: materials.mirrorGlass,
    domeLedMat,
  });
  root.add(cabinUpperTrim);

  // 12. Animated Stainless-Steel Sport Foot Pedals in Driver Footwell (X = +0.27..+0.46m)
  const throttlePedalPivot = new THREE.Group();
  throttlePedalPivot.position.set(0.27, 0.28, 0.70);
  const throttlePad = new THREE.Mesh(
    new THREE.BoxGeometry(0.044, 0.115, 0.012),
    brushedAluminum,
  );
  throttlePad.position.set(0, 0.04, -0.02);
  throttlePad.rotation.x = -0.45;
  throttlePedalPivot.add(throttlePad);
  root.add(throttlePedalPivot);

  const brakePedalPivot = new THREE.Group();
  brakePedalPivot.position.set(0.36, 0.36, 0.67);
  const brakeArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.08, 0.014),
    materials.matteBlackPlastic,
  );
  brakeArm.position.set(0, -0.02, -0.015);
  brakePedalPivot.add(brakeArm);
  const brakePad = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.056, 0.014),
    brushedAluminum,
  );
  brakePad.position.set(0, -0.04, -0.03);
  brakePad.rotation.x = -0.45;
  brakePedalPivot.add(brakePad);
  root.add(brakePedalPivot);

  // Dead-pedal footrest
  const deadPedal = new THREE.Mesh(
    new THREE.BoxGeometry(0.054, 0.125, 0.012),
    brushedAluminum,
  );
  deadPedal.position.set(0.46, 0.32, 0.67);
  deadPedal.rotation.x = -0.45;
  root.add(deadPedal);

  const setPedalInput = (throttle: number, brake: number) => {
    throttlePedalPivot.rotation.x = THREE.MathUtils.clamp(throttle, 0, 1) * 0.28;
    brakePedalPivot.rotation.x = THREE.MathUtils.clamp(brake, 0, 1) * 0.24;
  };

  const updateDashboard = (state: M5DashboardState) => {
    instrumentCluster.draw(state);
    centralDisplay.draw(state);

    // Update 3D START/STOP button status ring color & glow
    if (state.engineState === 'off') {
      startStopRingMat.color.setHex(0xef4444);
      startStopRingMat.emissive.setHex(0xb91c1c);
      startStopRingMat.emissiveIntensity = 1.6;
    } else if (state.engineState === 'starting') {
      startStopRingMat.color.setHex(0xf59e0b);
      startStopRingMat.emissive.setHex(0xd97706);
      startStopRingMat.emissiveIntensity = 2.8;
    } else {
      startStopRingMat.color.setHex(0x10b981);
      startStopRingMat.emissive.setHex(0x059669);
      startStopRingMat.emissiveIntensity = 2.4;
    }

    // Update 3D electronic gear selector tilt based on gear
    const targetShiftTilt =
      state.gear === 'P'
        ? -0.14
        : state.gear === 'R'
          ? -0.07
          : state.gear === 'N'
            ? 0.0
            : 0.11;
    shifterGroup.rotation.x = targetShiftTilt;
  };

  return {
    root,
    steeringWheelGroup,
    shifterGroup,
    throttlePedalPivot,
    brakePedalPivot,
    startStopPlunger,
    updateDashboard,
    setPedalInput,
    dispose: () => {
      startStopFaceTex.dispose();
      centralDisplay.texture.dispose();
      instrumentCluster.texture.dispose();
      nappaBlack.dispose();
      perforatedLeatherGrip.dispose();
      quiltedLeatherSilver.dispose();
      contrastStitchingMat.dispose();
      alcantaraHeadliner.dispose();
      brushedAluminum.dispose();
      crimsonAccentMat.dispose();
      startStopRingMat.dispose();
      ambientLedCyan.dispose();
      domeLedMat.dispose();
      startStopFaceMat.dispose();
      centralScreenMat.dispose();
      clusterMat.dispose();
    },
  };
}
