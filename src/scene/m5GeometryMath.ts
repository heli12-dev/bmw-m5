import { M5_DIMS } from './m5Specs';

export interface ControlPoint2D {
  z: number;
  v: number;
}

export interface BodyStationProfile {
  z: number;
  rockerY: number;
  rockerX: number;
  lowerBulgeY: number;
  lowerBulgeX: number;
  midFlankY: number;
  midFlankX: number;
  creaseY: number;
  creaseX: number;
  shoulderY: number;
  shoulderX: number;
  topInnerY: number;
  topInnerX: number;
  centerTopY: number;
}

export interface CabinStationProfile {
  z: number;
  baseY: number;
  baseX: number;
  midY: number;
  midX: number;
  roofEdgeY: number;
  roofEdgeX: number;
  roofCenterY: number;
  doubleBubbleDip: number;
}

/**
 * Smooth monotone-safe cubic Hermite interpolation along a sorted array of (z, value) points.
 */
export function sampleCurve(points: readonly ControlPoint2D[], z: number): number {
  const n = points.length;
  if (n === 0) return 0;
  if (n === 1) return points[0].v;
  if (z <= points[0].z) return points[0].v;
  if (z >= points[n - 1].z) return points[n - 1].v;

  let i = 0;
  while (i < n - 2 && z > points[i + 1].z) {
    i++;
  }

  const p1 = points[i];
  const p2 = points[i + 1];
  const span = p2.z - p1.z;
  if (span <= 1e-6) return p1.v;

  const t = (z - p1.z) / span;
  const p0 = i > 0 ? points[i - 1] : p1;
  const p3 = i < n - 2 ? points[i + 2] : p2;

  const m1 =
    i > 0
      ? 0.5 * ((p1.v - p0.v) / Math.max(1e-5, p1.z - p0.z) + (p2.v - p1.v) / span) * span
      : p2.v - p1.v;
  const m2 =
    i < n - 2
      ? 0.5 * ((p2.v - p1.v) / span + (p3.v - p2.v) / Math.max(1e-5, p3.z - p2.z)) * span
      : p2.v - p1.v;

  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return h00 * p1.v + h10 * m1 + h01 * p2.v + h11 * m2;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ============================================================================
// BMW M5 (F90) LONGITUDINAL PROFILE CURVES (refined low predatory shark-nose stance)
// ============================================================================

/** Centerline hood / cowl / trunk deck height */
export const CENTER_TOP_Y_CURVE: ControlPoint2D[] = [
  { z: -2.483, v: 0.992 }, // Upper vertical trunk face / emblem crest
  { z: -2.280, v: 0.992 }, // Crisp trunk upper trailing corner
  { z: -2.180, v: 1.044 }, // Ducktail trunk crest
  { z: -1.98, v: 1.068 }, // Trunk deck mid
  { z: -1.78, v: 1.084 }, // Base of rear window
  { z: -1.25, v: 1.055 }, // Cabin floor deck
  { z: 0.72, v: 1.005 }, // Base of windshield (cowl)
  { z: 1.08, v: 0.975 }, // Upper hood near cowl
  { z: 1.52, v: 0.918 }, // Hood over front axle
  { z: 1.96, v: 0.838 }, // Sleek sloping front hood
  { z: 2.28, v: 0.748 }, // Hood leading edge at front crest
  { z: 2.41, v: 0.700 }, // Kidney grille upper brow
  { z: 2.465, v: 0.650 }, // Forward nose plane
];

/** Outer beltline / fender top shoulder height */
export const SHOULDER_Y_CURVE: ControlPoint2D[] = [
  { z: -2.483, v: 0.946 },
  { z: -2.280, v: 0.946 },
  { z: -2.170, v: 0.998 },
  { z: -1.98, v: 1.026 },
  { z: -1.78, v: 1.042 },
  { z: -1.15, v: 1.024 },
  { z: -0.15, v: 0.986 },
  { z: 0.74, v: 0.946 },
  { z: 1.25, v: 0.912 },
  { z: 1.62, v: 0.875 },
  { z: 2.02, v: 0.794 },
  { z: 2.30, v: 0.716 },
  { z: 2.465, v: 0.642 },
];

/** Signature sharp shoulder swage crease (runs from front fender gill through door handles into rear bumper shelf) */
export const CREASE_Y_CURVE: ControlPoint2D[] = [
  { z: -2.483, v: 0.755 },
  { z: -2.280, v: 0.755 },
  { z: -2.12, v: 0.852 },
  { z: -1.92, v: 0.896 },
  { z: -1.48, v: 0.892 },
  { z: -0.65, v: 0.862 },
  { z: 0.25, v: 0.834 },
  { z: 0.96, v: 0.808 },
  { z: 1.50, v: 0.778 },
  { z: 2.04, v: 0.710 },
  { z: 2.34, v: 0.640 },
  { z: 2.465, v: 0.575 },
];

/** Lower sill / rocker bottom height */
export const ROCKER_Y_CURVE: ControlPoint2D[] = [
  { z: -2.483, v: 0.265 },
  { z: -2.280, v: 0.265 },
  { z: -1.92, v: 0.205 },
  { z: -1.48, v: 0.138 },
  { z: 0.0, v: 0.132 },
  { z: 1.50, v: 0.134 },
  { z: 2.02, v: 0.142 },
  { z: 2.32, v: 0.155 },
  { z: 2.465, v: 0.175 },
];

/** Maximum half-width at the character crease / flared fenders */
export const MAX_HALF_WIDTH_CURVE: ControlPoint2D[] = [
  { z: -2.483, v: 0.845 },
  { z: -2.280, v: 0.845 },
  { z: -2.12, v: 0.912 },
  { z: -1.90, v: 0.942 },
  { z: -1.48, v: 0.952 },
  { z: -1.02, v: 0.932 },
  { z: -0.15, v: 0.918 },
  { z: 0.75, v: 0.924 },
  { z: 1.15, v: 0.946 },
  { z: 1.50, v: 0.954 },
  { z: 1.92, v: 0.922 },
  { z: 2.15, v: 0.852 }, // Outer corner of headlights & side intakes (z=2.15, x=0.852)
  { z: 2.32, v: 0.680 }, // Mid headlight & side intake (z=2.32, x=0.680)
  { z: 2.435, v: 0.465 }, // Outer edge of kidney grilles / inner tip of headlights
  { z: 2.465, v: 0.460 },
];

/** Half-width at the beltline / upper shoulder (tumblehome inward taper) */
export const SHOULDER_HALF_WIDTH_CURVE: ControlPoint2D[] = [
  { z: -2.483, v: 0.755 },
  { z: -2.280, v: 0.755 },
  { z: -2.10, v: 0.828 },
  { z: -1.78, v: 0.862 },
  { z: -1.15, v: 0.872 },
  { z: 0.0, v: 0.870 },
  { z: 0.85, v: 0.874 },
  { z: 1.50, v: 0.878 },
  { z: 1.98, v: 0.838 },
  { z: 2.18, v: 0.785 },
  { z: 2.34, v: 0.625 },
  { z: 2.435, v: 0.435 },
  { z: 2.465, v: 0.415 },
];

/** Cabin greenhouse roof center height */
export const ROOF_CENTER_Y_CURVE: ControlPoint2D[] = [
  { z: -1.80, v: 1.084 },
  { z: -1.52, v: 1.240 },
  { z: -1.18, v: 1.392 },
  { z: -0.78, v: 1.458 },
  { z: -0.25, v: 1.474 },
  { z: 0.22, v: 1.454 },
  { z: 0.48, v: 1.400 },
  { z: 0.72, v: 1.228 },
  { z: 0.96, v: 0.996 },
];

/** Cabin roof rail half-width */
export const ROOF_EDGE_X_CURVE: ControlPoint2D[] = [
  { z: -1.80, v: 0.735 },
  { z: -1.48, v: 0.692 },
  { z: -1.12, v: 0.640 },
  { z: -0.65, v: 0.624 },
  { z: -0.10, v: 0.622 },
  { z: 0.38, v: 0.620 },
  { z: 0.62, v: 0.642 },
  { z: 0.96, v: 0.752 },
];

export function wheelArchFlare(z: number): number {
  const df = Math.abs(z - M5_DIMS.frontAxleZ);
  const dr = Math.abs(z - M5_DIMS.rearAxleZ);
  const frontFlare = df < 0.56 ? Math.pow(Math.cos((df / 0.56) * Math.PI * 0.5), 1.6) * 0.026 : 0;
  const rearFlare = dr < 0.62 ? Math.pow(Math.cos((dr / 0.62) * Math.PI * 0.5), 1.6) * 0.03 : 0;
  return frontFlare + rearFlare;
}

export function getWheelArchCutoutY(z: number): number | null {
  const centerY = M5_DIMS.wheelRadius + 0.014;
  const df = z - M5_DIMS.frontAxleZ;
  if (Math.abs(df) < M5_DIMS.frontArchRadius) {
    const h = Math.sqrt(Math.max(0, M5_DIMS.frontArchRadius ** 2 - df * df));
    return centerY + h;
  }
  const dr = z - M5_DIMS.rearAxleZ;
  if (Math.abs(dr) < M5_DIMS.rearArchRadius) {
    const h = Math.sqrt(Math.max(0, M5_DIMS.rearArchRadius ** 2 - dr * dr));
    return centerY + h;
  }
  return null;
}

export function isInsideWheelArch(z: number, y: number): boolean {
  const archY = getWheelArchCutoutY(z);
  return archY !== null && y < archY;
}

export function evaluateBodyStation(z: number): BodyStationProfile {
  const flare = wheelArchFlare(z);
  const rockerY = sampleCurve(ROCKER_Y_CURVE, z);
  const creaseY = sampleCurve(CREASE_Y_CURVE, z);
  const shoulderY = sampleCurve(SHOULDER_Y_CURVE, z);
  const centerTopY = sampleCurve(CENTER_TOP_Y_CURVE, z);

  const maxW = sampleCurve(MAX_HALF_WIDTH_CURVE, z) + flare;
  const shoulderW = sampleCurve(SHOULDER_HALF_WIDTH_CURVE, z) + flare * 0.35;

  const doorZone = smoothstep(-1.15, -0.75, z) * (1 - smoothstep(0.75, 1.15, z));
  const rockerUndercut = 0.064 + doorZone * 0.024;

  const rockerX = Math.max(0.42, maxW - rockerUndercut);
  const lowerBulgeY = rockerY + (creaseY - rockerY) * 0.28;
  const lowerBulgeX = maxW - 0.014 - doorZone * 0.014;

  const midFlankY = rockerY + (creaseY - rockerY) * 0.64;
  const midFlankX = maxW - 0.020 - doorZone * 0.022;

  const creaseX = maxW;

  const hoodFactor = smoothstep(0.85, 1.25, z) * (1 - smoothstep(2.05, 2.34, z));
  const topInnerX = shoulderW * 0.44;
  const topInnerY = shoulderY + (centerTopY - shoulderY) * 0.72 + hoodFactor * 0.016;

  return {
    z,
    rockerY,
    rockerX,
    lowerBulgeY,
    lowerBulgeX,
    midFlankY,
    midFlankX,
    creaseY,
    creaseX,
    shoulderY,
    shoulderX: shoulderW,
    topInnerY,
    topInnerX,
    centerTopY,
  };
}

export function evaluateCabinStation(z: number): CabinStationProfile {
  const baseY = sampleCurve(SHOULDER_Y_CURVE, z) - 0.010;
  const baseX = sampleCurve(SHOULDER_HALF_WIDTH_CURVE, z) - 0.020;
  const roofCenterY = sampleCurve(ROOF_CENTER_Y_CURVE, z);
  const roofEdgeX = sampleCurve(ROOF_EDGE_X_CURVE, z);

  const roofZone = smoothstep(-1.25, -0.95, z) * (1 - smoothstep(0.32, 0.55, z));
  const roofEdgeY = roofCenterY - (0.030 + roofZone * 0.011);

  const midY = baseY + (roofEdgeY - baseY) * 0.52;
  const midX = baseX + (roofEdgeX - baseX) * 0.44 + 0.016;

  const doubleBubbleDip = roofZone * 0.0085;

  return {
    z,
    baseY,
    baseX,
    midY,
    midX,
    roofEdgeY,
    roofEdgeX,
    roofCenterY,
    doubleBubbleDip,
  };
}

export function computeWheelArchClearance(): {
  frontRadialClearance: number;
  rearRadialClearance: number;
  frontTopGap: number;
  rearTopGap: number;
} {
  const frontTopY = getWheelArchCutoutY(M5_DIMS.frontAxleZ) ?? 0;
  const rearTopY = getWheelArchCutoutY(M5_DIMS.rearAxleZ) ?? 0;
  const tireTopY = M5_DIMS.wheelRadius * 2;

  return {
    frontRadialClearance: M5_DIMS.frontArchRadius - M5_DIMS.wheelRadius,
    rearRadialClearance: M5_DIMS.rearArchRadius - M5_DIMS.wheelRadius,
    frontTopGap: frontTopY - tireTopY,
    rearTopGap: rearTopY - tireTopY,
  };
}

/**
 * Compute the exact outer half-width X of the sculpted body shell at longitudinal z and height y,
 * including both the smooth elliptical rear corner roll-off (z < -2.280) and the smooth elliptical
 * front nose roll-off (z > 2.418 up to 2.442).
 */
export function bodySurfaceX(z: number, y: number): number {
  let endScale = 1.0;
  let zEval = z;
  let isFrontRoll = false;
  if (z < -2.280) {
    const u = clamp((-2.280 - z) / (-2.280 - -2.482), 0, 1);
    endScale = Math.sqrt(Math.max(0, 1 - u * u));
    zEval = -2.280;
  } else if (z > 2.418) {
    const t = clamp((z - 2.418) / (2.442 - 2.418), 0, 1);
    endScale = Math.sqrt(Math.max(0.0004, 1 - t * t));
    zEval = 2.418;
    isFrontRoll = true;
  }
  const st = evaluateBodyStation(zEval);
  const midY = (st.rockerY + st.centerTopY) * 0.5;
  const yBlend = (val: number) =>
    isFrontRoll ? midY + (val - midY) * (0.82 + 0.18 * endScale) : val;

  const pts: Array<[number, number]> = [
    [yBlend(st.rockerY), st.rockerX],
    [yBlend(st.lowerBulgeY), st.lowerBulgeX],
    [yBlend(st.midFlankY), st.midFlankX],
    [yBlend(st.creaseY), st.creaseX],
    [yBlend(st.shoulderY), st.shoulderX],
    [yBlend(st.topInnerY), st.topInnerX],
    [yBlend(st.centerTopY), 0.0],
  ];
  if (y <= pts[0][0]) return pts[0][1] * endScale;
  if (y >= pts[pts.length - 1][0]) return 0.0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [y0, x0] = pts[i];
    const [y1, x1] = pts[i + 1];
    if (y >= y0 && y <= y1) {
      const t = (y - y0) / Math.max(1e-5, y1 - y0);
      return (x0 + t * (x1 - x0)) * endScale;
    }
  }
  return st.creaseX * endScale;
}

/**
 * Find the exact longitudinal Z of the front bumper/fender surface at a given lateral half-width xTarget and height y.
 */
export function bodyFrontSurfaceZ(xTarget: number, y: number): number {
  const absX = Math.abs(xTarget);
  let lo = 1.90;
  let hi = 2.442;
  if (absX >= bodySurfaceX(lo, y)) return lo;
  if (absX <= bodySurfaceX(hi, y)) return hi;
  for (let iter = 0; iter < 20; iter++) {
    const mid = (lo + hi) * 0.5;
    if (bodySurfaceX(mid, y) > absX) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

/**
 * Compute the unit outward normal (nx, ny, nz) on the +X half of the front fascia at (x >= 0, y)
 * using central finite differences of bodyFrontSurfaceZ(x, y).
 */
export function evaluateFrontSurfaceNormal(x: number, y: number): [number, number, number] {
  const absX = Math.max(0.012, Math.abs(x));
  const dx = 0.012;
  const dy = 0.010;
  const dzdx =
    (bodyFrontSurfaceZ(absX + dx, y) - bodyFrontSurfaceZ(Math.max(0.002, absX - dx), y)) /
    (absX + dx - Math.max(0.002, absX - dx));
  const dzdy = (bodyFrontSurfaceZ(absX, y + dy) - bodyFrontSurfaceZ(absX, y - dy)) / (2 * dy);
  // Surface is z = f(x, y), so outward normal in +Z direction is (-df/dx, -df/dy, 1)
  const nx = -dzdx;
  const ny = -dzdy;
  const nz = 1.0;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/**
 * Evaluate exact centerline hood height, downward slope angle (radians from horizontal),
 * and outward surface normal (0, ny, nz) at longitudinal station z on the hood nose.
 */
export function evaluateHoodCenterSurface(z: number): {
  y: number;
  slopeAngle: number;
  ny: number;
  nz: number;
} {
  const dz = 0.014;
  const yCenter = evaluateBodyStation(z).centerTopY;
  const yBack = evaluateBodyStation(z - dz).centerTopY;
  const yFront = evaluateBodyStation(z + dz).centerTopY;
  const dydz = (yFront - yBack) / (2 * dz);
  // Outward upward-forward normal to y = h(z) is (0, 1, -dh/dz) normalized
  const rawNy = 1.0;
  const rawNz = -dydz;
  const len = Math.hypot(rawNy, rawNz) || 1;
  const ny = rawNy / len;
  const nz = rawNz / len;
  const slopeAngle = Math.atan2(nz, ny);
  return { y: yCenter, slopeAngle, ny, nz };
}

/**
 * Find the exact longitudinal Z of the rear trunk/bumper/quarter-panel surface at lateral half-width xTarget and height y.
 */
export function bodyRearSurfaceZ(xTarget: number, y: number): number {
  const absX = Math.abs(xTarget);
  const yClamped = Math.min(y, 0.942);
  let lo = -2.482;
  let hi = -1.90;
  if (absX <= bodySurfaceX(lo, yClamped)) return lo;
  if (absX >= bodySurfaceX(hi, yClamped)) return hi;
  for (let iter = 0; iter < 18; iter++) {
    const mid = (lo + hi) * 0.5;
    if (bodySurfaceX(mid, yClamped) < absX) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}


