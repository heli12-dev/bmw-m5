import { EnvironmentPresetId } from './m5Specs';

export interface BloomCalibration {
  threshold: number;
  strength: number;
  radius: number;
}

export interface PbrEnvironmentRigConfig {
  backgroundHex: string;
  fogHex: string;
  fogNear: number;
  fogFar: number;
  exposure: number;
  environmentIntensity: number;
  keyColor: string;
  keyIntensity: number;
  keyOffset: [number, number, number];
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  rimPosition: [number, number, number];
  softboxIntensity: number;
  groundRoughness: number;
  groundMetalness: number;
  groundEnvIntensity: number;
  trackRoughness: number;
  trackMetalness: number;
  bloom: BloomCalibration;
}

/**
 * Physical roughness floors to guarantee realistic light diffusion and prevent
 * unnatural mirror-wet plastic/chrome glare on matte and satin surfaces.
 */
export const PHYSICAL_ROUGHNESS_FLOORS = {
  coastalConcrete: 0.84,
  studioConcrete: 0.56,
  duskConcrete: 0.72,
  asphalt: 0.82,
  tireRubber: 0.76,
  nappaLeather: 0.56,
  alcantara: 0.88,
  frozenPaint: 0.38,
  frozenClearcoat: 0.36,
  glossPaintClearcoat: 0.10,
  machinedAlloy: 0.24,
  carbonRoofClearcoat: 0.14,
} as const;

export function clampPhysicalRoughness(value: number, floor: number, ceil = 0.98): number {
  if (!Number.isFinite(value)) return floor;
  return Math.max(floor, Math.min(ceil, value));
}

/**
 * Deterministic 2D integer hash mapped to [0, 1].
 */
export function hash2D(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Seamless tileable 2D value noise over integer period (periodX, periodY).
 * Guarantees value(x + periodX, y) === value(x, y) for artifact-free PBR tiling.
 */
export function tileableValueNoise2D(
  x: number,
  y: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const px = Math.max(1, Math.floor(periodX));
  const py = Math.max(1, Math.floor(periodY));
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const tx = fade(x - fx);
  const ty = fade(y - fy);

  const x0 = ((fx % px) + px) % px;
  const y0 = ((fy % py) + py) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;

  const v00 = hash2D(x0, y0, seed);
  const v10 = hash2D(x1, y0, seed);
  const v01 = hash2D(x0, y1, seed);
  const v11 = hash2D(x1, y1, seed);

  const a = v00 + (v10 - v00) * tx;
  const b = v01 + (v11 - v01) * tx;
  return a + (b - a) * ty;
}

/**
 * Seamless multi-octave tileable fractional Brownian motion in [0, 1].
 */
export function tileableFbm2D(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileableValueNoise2D(u * freq, v * freq, freq, freq, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

/**
 * Convert a tileable scalar heightfield [0..1] into an OpenGL tangent-space RGBA normal map.
 * Uses wrapped 3x3 Sobel kernels so normals tile seamlessly across texture borders.
 */
export function heightFieldToNormalRgba(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const sample = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return heights[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1.0;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * width + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  return out;
}

/**
 * Convert a scalar roughness field [0..1] into an RGBA linear roughness texture
 * clamped cleanly to [minRoughness, maxRoughness].
 */
export function roughnessFieldToRgba(
  field: Float32Array,
  width: number,
  height: number,
  minRoughness: number,
  maxRoughness: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const lo = Math.max(0.02, Math.min(0.99, minRoughness));
  const hi = Math.max(lo, Math.min(0.99, maxRoughness));
  for (let i = 0; i < width * height; i++) {
    const t = Math.max(0, Math.min(1, field[i]));
    const r = lo + t * (hi - lo);
    const byte = Math.round(r * 255);
    const idx = i * 4;
    out[idx] = byte;
    out[idx + 1] = byte;
    out[idx + 2] = byte;
    out[idx + 3] = 255;
  }
  return out;
}

/**
 * Physically calibrated lighting, exposure, ground roughness, and HDR bloom parameters
 * for each environment preset.
 *
 * Key design goals (DLSS 5 / neural ray-reconstructed automotive look without over-gloss):
 * - High HDR bloom threshold (>= 1.35) and restrained strength (<= 0.18) so only LEDs get
 *   a crisp photographic halo and paint/wheels/roof never blow out into white blobs.
 * - Dry matte-satin ground & asphalt roughness (>= 0.56 studio, >= 0.82 outdoor) to eliminate
 *   wet-mirror floor glare.
 * - Balanced sun/sky/bounce contrast with controlled environmentIntensity (0.68..0.85).
 */
export function getPbrEnvironmentRigConfig(envId: EnvironmentPresetId): PbrEnvironmentRigConfig {
  if (envId === 'studio') {
    return {
      backgroundHex: '#11151c',
      fogHex: '#11151c',
      fogNear: 40,
      fogFar: 155,
      exposure: 1.0,
      environmentIntensity: 0.82,
      keyColor: '#f5f8fc',
      keyIntensity: 1.75,
      keyOffset: [-5.5, 8.6, 5.8],
      hemiSkyColor: '#9eb4d0',
      hemiGroundColor: '#1d222b',
      hemiIntensity: 0.52,
      rimColor: '#a8c6ee',
      rimIntensity: 1.05,
      rimPosition: [6.4, 4.2, -6.8],
      softboxIntensity: 1.55,
      groundRoughness: PHYSICAL_ROUGHNESS_FLOORS.studioConcrete,
      groundMetalness: 0.06,
      groundEnvIntensity: 0.42,
      trackRoughness: 0.72,
      trackMetalness: 0.04,
      bloom: {
        threshold: 1.4,
        strength: 0.16,
        radius: 0.26,
      },
    };
  }

  if (envId === 'dusk') {
    return {
      backgroundHex: '#253046',
      fogHex: '#4f4a5c',
      fogNear: 52,
      fogFar: 205,
      exposure: 0.94,
      environmentIntensity: 0.68,
      keyColor: '#ffc28e',
      keyIntensity: 1.85,
      keyOffset: [-9.2, 4.6, 6.8],
      hemiSkyColor: '#728fc4',
      hemiGroundColor: '#3a322e',
      hemiIntensity: 0.64,
      rimColor: '#8eb6eb',
      rimIntensity: 0.88,
      rimPosition: [6.8, 3.8, -6.8],
      softboxIntensity: 0.45,
      groundRoughness: PHYSICAL_ROUGHNESS_FLOORS.duskConcrete,
      groundMetalness: 0.03,
      groundEnvIntensity: 0.28,
      trackRoughness: PHYSICAL_ROUGHNESS_FLOORS.asphalt,
      trackMetalness: 0.03,
      bloom: {
        threshold: 1.42,
        strength: 0.15,
        radius: 0.24,
      },
    };
  }

  // Coastal Day (default)
  return {
    backgroundHex: '#c6dae8',
    fogHex: '#c6dae8',
    fogNear: 62,
    fogFar: 230,
    exposure: 0.96,
    environmentIntensity: 0.74,
    keyColor: '#fff5e6',
    keyIntensity: 1.9,
    keyOffset: [-6.8, 9.2, 7.6],
    hemiSkyColor: '#bcd9f5',
    hemiGroundColor: '#82796c',
    hemiIntensity: 0.74,
    rimColor: '#c2dbf7',
    rimIntensity: 0.78,
    rimPosition: [6.5, 4.6, -7.2],
    softboxIntensity: 0.35,
    groundRoughness: PHYSICAL_ROUGHNESS_FLOORS.coastalConcrete,
    groundMetalness: 0.02,
    groundEnvIntensity: 0.24,
    trackRoughness: PHYSICAL_ROUGHNESS_FLOORS.asphalt,
    trackMetalness: 0.03,
    bloom: {
      threshold: 1.45,
      strength: 0.14,
      radius: 0.22,
    },
  };
}
