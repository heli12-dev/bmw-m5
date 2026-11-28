export type EnvironmentPresetId = 'coastal' | 'studio' | 'dusk';
export type LightMode = 'drl' | 'full' | 'off';
export type CameraPresetId =
  | 'hero'
  | 'front'
  | 'grille'
  | 'headlight'
  | 'hood'
  | 'side'
  | 'rear'
  | 'rearStraight'
  | 'wheel'
  | 'roof'
  | 'interior';

export interface PaintFinish {
  id: string;
  name: string;
  code: string;
  hex: string;
  swatchHex: string;
  metalness: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  flakeStrength: number;
  isFrozen: boolean;
}

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface EnvironmentPreset {
  id: EnvironmentPresetId;
  label: string;
  description: string;
}

/**
 * Real-world BMW M5 Competition (F90) dimensions in meters.
 * Coordinate system:
 *   +Z = Front (+2.483m), -Z = Rear (-2.483m)
 *   +Y = Up (0.0m = ground plane)
 *   +X = Right side (viewer's left when looking at front), symmetric across X = 0
 */
export const M5_DIMS = {
  length: 4.966,
  halfLength: 2.483,
  width: 1.903,
  halfWidth: 0.9515,
  height: 1.473,
  wheelbase: 2.982,
  frontAxleZ: 1.505,
  rearAxleZ: -1.477,
  frontTrackHalf: 0.818,
  rearTrackHalf: 0.812,
  wheelRadius: 0.354,
  rimRadius: 0.262, // 20-inch Style 789M rim
  frontTireWidth: 0.275,
  rearTireWidth: 0.285,
  frontArchRadius: 0.398,
  rearArchRadius: 0.402,
  groundClearance: 0.132,
  roofCenterHeight: 1.473,
  beltlineFrontY: 0.915,
  beltlineRearY: 1.035,
  frontOverhang: 0.978,
  rearOverhang: 1.006,
} as const;

export const PAINT_FINISHES: PaintFinish[] = [
  {
    id: 'frozen-silver',
    name: 'Frozen Cashmere Silver',
    code: 'Aurelia Bespoke Satin',
    hex: '#b5afa7',
    swatchHex: '#b5afa7',
    metalness: 0.64,
    roughness: 0.43,
    clearcoat: 0.16,
    clearcoatRoughness: 0.44,
    flakeStrength: 0.24,
    isFrozen: true,
  },
  {
    id: 'marina-bay-blue',
    name: 'Cerulean Apex Blue',
    code: 'A1K Metallic',
    hex: '#10498a',
    swatchHex: '#1560b0',
    metalness: 0.78,
    roughness: 0.24,
    clearcoat: 0.85,
    clearcoatRoughness: 0.11,
    flakeStrength: 0.2,
    isFrozen: false,
  },
  {
    id: 'donington-grey',
    name: 'Titanium Quartz Grey',
    code: 'A28 Metallic',
    hex: '#73777c',
    swatchHex: '#73777c',
    metalness: 0.76,
    roughness: 0.26,
    clearcoat: 0.82,
    clearcoatRoughness: 0.12,
    flakeStrength: 0.22,
    isFrozen: false,
  },
  {
    id: 'black-sapphire',
    name: 'Obsidian Sapphire',
    code: 'A75 Metallic',
    hex: '#14171d',
    swatchHex: '#1c2026',
    metalness: 0.8,
    roughness: 0.22,
    clearcoat: 0.88,
    clearcoatRoughness: 0.10,
    flakeStrength: 0.18,
    isFrozen: false,
  },
  {
    id: 'motegi-red',
    name: 'Corsa Crimson',
    code: 'A4R Metallic',
    hex: '#8a1720',
    swatchHex: '#a81c26',
    metalness: 0.72,
    roughness: 0.25,
    clearcoat: 0.85,
    clearcoatRoughness: 0.11,
    flakeStrength: 0.2,
    isFrozen: false,
  },
  {
    id: 'alpine-white',
    name: 'Glacier Pearl White',
    code: 'A00 Satin Pearl',
    hex: '#dfe2e6',
    swatchHex: '#dfe2e6',
    metalness: 0.16,
    roughness: 0.26,
    clearcoat: 0.78,
    clearcoatRoughness: 0.13,
    flakeStrength: 0.08,
    isFrozen: false,
  },
];

export const ENVIRONMENT_PRESETS: EnvironmentPreset[] = [
  {
    id: 'coastal',
    label: 'Coastal Day',
    description: 'Mediterranean sunlit promenade',
  },
  {
    id: 'studio',
    label: 'Apex Studio',
    description: 'Dark architectural cyclorama',
  },
  {
    id: 'dusk',
    label: 'Golden Dusk',
    description: 'Low-angle sunset illumination',
  },
];

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'hero',
    label: 'Front 3/4',
    position: [-3.85, 1.32, 4.15],
    target: [0.0, 0.66, 0.12],
    fov: 34,
  },
  {
    id: 'front',
    label: 'Front',
    position: [0.0, 0.94, 4.95],
    target: [0.0, 0.56, 0.65],
    fov: 32,
  },
  {
    id: 'grille',
    label: 'Grille & Logo',
    position: [0.38, 0.78, 3.68],
    target: [0.0, 0.56, 2.38],
    fov: 28,
  },
  {
    id: 'headlight',
    label: 'Headlight',
    position: [-1.52, 0.80, 3.34],
    target: [-0.58, 0.61, 2.25],
    fov: 28,
  },
  {
    id: 'hood',
    label: 'Hood & Emblem',
    position: [-1.08, 1.46, 3.52],
    target: [0.0, 0.76, 1.88],
    fov: 32,
  },
  {
    id: 'side',
    label: 'Side',
    position: [-8.65, 1.28, 0.0],
    target: [0.0, 0.66, 0.0],
    fov: 37,
  },
  {
    id: 'rear',
    label: 'Rear 3/4',
    position: [-5.75, 1.56, -6.35],
    target: [0.0, 0.66, -0.52],
    fov: 37,
  },
  {
    id: 'rearStraight',
    label: 'Rear & Lights',
    position: [0.52, 0.94, -4.45],
    target: [0.0, 0.68, -2.35],
    fov: 30,
  },
  {
    id: 'wheel',
    label: 'Forged Wheel',
    position: [-2.06, 0.52, 2.02],
    target: [-0.84, 0.36, 1.48],
    fov: 28,
  },
  {
    id: 'roof',
    label: 'Bodywork',
    position: [-2.45, 2.85, 2.15],
    target: [0.0, 1.15, -0.15],
    fov: 36,
  },
  {
    id: 'interior',
    label: 'Cockpit',
    // Over-the-shoulder cabin showcase view framing the Aurelia steering wheel, digital gauges & quilted sport seats
    position: [-0.08, 1.15, -0.18],
    target: [0.22, 0.86, 0.48],
    fov: 58,
  },
];

export function getPaintFinish(id: string): PaintFinish {
  return PAINT_FINISHES.find((p) => p.id === id) ?? PAINT_FINISHES[0];
}

export function getCameraPreset(id: CameraPresetId): CameraPreset {
  return CAMERA_PRESETS.find((c) => c.id === id) ?? CAMERA_PRESETS[0];
}
