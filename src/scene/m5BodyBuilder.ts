import * as THREE from 'three';
import { M5_DIMS } from './m5Specs';
import {
  bodySurfaceX,
  evaluateBodyStation,
  evaluateCabinStation,
  getWheelArchCutoutY,
  smoothstep,
} from './m5GeometryMath';
import { M5MaterialLibrary } from './m5Materials';
import {
  buildDetailedEngineBayAndTrunk,
  EngineAnimationParams,
} from './m5EngineBayBuilder';

export interface M5BodyHandles {
  root: THREE.Group;
  leftDoorPivot: THREE.Group;
  rightDoorPivot: THREE.Group;
  leftDoorContent: THREE.Group;
  rightDoorContent: THREE.Group;
  hoodPivot: THREE.Group;
  hoodContent: THREE.Group;
  trunkPivot: THREE.Group;
  trunkContent: THREE.Group;
  updateHoodStruts: (hoodOpenAngle: number, hoodDetached: boolean) => void;
  updateEngineAnimation: (params: EngineAnimationParams) => void;
}

export const FRONT_DOOR_HINGE_X = 0.865;
export const FRONT_DOOR_HINGE_Z = 0.845;
export const FRONT_DOOR_REAR_Z = -0.14;
export const HOOD_REAR_Z = 0.96;
export const HOOD_FRONT_Z = 2.28;
export const TRUNK_FRONT_Z = -1.78;
export const TRUNK_REAR_Z = -2.28;

/**
 * High-density longitudinal Z stations including exact front door hinge/B-pillar stations
 * (-0.14 and +0.845), hood & trunk shutline stations, plus smooth rounded nose & tail roll-off.
 */
function buildBodyZStations(): number[] {
  const zSet = new Set<number>([
    FRONT_DOOR_REAR_Z,
    FRONT_DOOR_HINGE_Z,
    HOOD_REAR_Z,
    HOOD_FRONT_Z,
    TRUNK_FRONT_Z,
    TRUNK_REAR_Z,
  ]);
  const addRange = (start: number, end: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      const val = start + (end - start) * (i / steps);
      zSet.add(Number(val.toFixed(4)));
    }
  };

  // Smooth uniform-angle elliptical rear bumper & trunk corner roll-off (-2.482 to -2.280)
  const rearWrapStart = -2.280;
  const rearWrapEnd = -2.482;
  const rearWrapSteps = 28;
  for (let i = 0; i <= rearWrapSteps; i++) {
    const theta = (i / rearWrapSteps) * (Math.PI * 0.5);
    const val = rearWrapStart - (rearWrapStart - rearWrapEnd) * Math.cos(theta);
    zSet.add(Number(val.toFixed(4)));
  }
  addRange(-2.280, -1.90, 16);
  // High-density around rear wheel arch
  addRange(-1.90, -1.04, 40);
  // Smooth door flanks with exact stations at -0.14 and 0.845
  addRange(-1.04, FRONT_DOOR_REAR_Z, 14);
  addRange(FRONT_DOOR_REAR_Z, FRONT_DOOR_HINGE_Z, 16);
  addRange(FRONT_DOOR_HINGE_Z, 1.08, 6);
  // High-density around front wheel arch
  addRange(1.08, 1.94, 40);
  // Front fender & sleek shark nose roll-off with uniform-angle elliptical spacing
  addRange(1.94, 2.34, 22);
  addRange(2.34, 2.418, 12);
  const frontWrapStart = 2.418;
  const frontWrapEnd = 2.442;
  const frontWrapSteps = 14;
  for (let i = 1; i <= frontWrapSteps; i++) {
    const theta = (i / frontWrapSteps) * (Math.PI * 0.5);
    const val = frontWrapStart + (frontWrapEnd - frontWrapStart) * Math.sin(theta);
    zSet.add(Number(val.toFixed(4)));
  }

  return Array.from(zSet).sort((a, b) => a - b);
}

/**
 * Evaluate exact sculpted flank X at a given height y on a body station.
 */
function evalFlankXAtY(
  st: ReturnType<typeof evaluateBodyStation>,
  y: number,
): number {
  const pts: Array<[number, number]> = [
    [st.rockerY, st.rockerX],
    [st.lowerBulgeY, st.lowerBulgeX],
    [st.midFlankY, st.midFlankX],
    [st.creaseY, st.creaseX],
  ];
  if (y <= pts[0][0]) return pts[0][1];
  if (y >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [y0, x0] = pts[i];
    const [y1, x1] = pts[i + 1];
    if (y >= y0 && y <= y1) {
      const t = (y - y0) / Math.max(1e-5, y1 - y0);
      return x0 + t * (x1 - x0);
    }
  }
  return st.creaseX;
}

/**
 * Sample sculpted half cross-section at longitudinal coordinate z.
 */
function sampleLowerBodyCrossSection(z: number): Array<[number, number]> {
  let endScale = 1.0;
  let zEval = z;
  let isFrontRoll = false;
  if (z < -2.280) {
    const u = Math.max(0, Math.min(1, (-2.280 - z) / (-2.280 - -2.482)));
    endScale = Math.sqrt(Math.max(0, 1 - u * u));
    zEval = -2.280;
  } else if (z > 2.418) {
    const t = Math.max(0, Math.min(1, (z - 2.418) / (2.442 - 2.418)));
    endScale = Math.sqrt(Math.max(0.0004, 1 - t * t));
    zEval = 2.418;
    isFrontRoll = true;
  }

  const st = evaluateBodyStation(zEval);
  const archY = getWheelArchCutoutY(zEval);

  const bottomY = archY !== null ? Math.max(st.rockerY, archY) : st.rockerY;
  const inArch = archY !== null && archY > st.rockerY + 0.008;

  const spanFlank = Math.max(0.04, st.creaseY - bottomY);
  const y1 = bottomY;
  const y2 = bottomY + spanFlank * 0.28;
  const y3 = bottomY + spanFlank * 0.62;
  const y4 = bottomY + spanFlank * 0.86;

  const x1 = evalFlankXAtY(st, y1);
  const x2 = evalFlankXAtY(st, y2);
  const x3 = evalFlankXAtY(st, y3);
  const x4 = evalFlankXAtY(st, y4);

  const hoodZone = smoothstep(0.96, 1.32, zEval) * (1 - smoothstep(2.08, 2.34, zEval));
  const powerDomeLift = hoodZone * 0.011;

  const midY = (bottomY + st.centerTopY) * 0.5;
  const yBlend = (y: number) =>
    isFrontRoll ? midY + (y - midY) * (0.82 + 0.18 * endScale) : y;
  const xScale = (x: number) => x * endScale;

  return [
    // 0: Bottom sill / arch inner return lip
    [xScale(Math.max(0, x1 - (inArch ? 0.028 : 0.040))), yBlend(y1 - (inArch ? 0.004 : 0.003))],
    // 1: Bottom outer lip
    [xScale(x1), yBlend(y1)],
    // 2: Lower rocker bulge
    [xScale(x2), yBlend(y2)],
    // 3: Concave lower door shadow catcher
    [xScale(x3), yBlend(y3)],
    // 4: Pre-crease inflection
    [xScale(x4), yBlend(y4)],
    // 5: Sharp shoulder swage line apex
    [xScale(st.creaseX), yBlend(st.creaseY)],
    // 6: Upper flank curving inward to beltline shoulder
    [
      xScale(st.creaseX * 0.42 + st.shoulderX * 0.58),
      yBlend(st.creaseY * 0.42 + st.shoulderY * 0.58),
    ],
    // 7: Beltline / fender top outer shoulder
    [xScale(st.shoulderX), yBlend(st.shoulderY)],
    // 8: Outer hood / fender crown roll
    [
      xScale(st.shoulderX * 0.78 + st.topInnerX * 0.22),
      yBlend(st.shoulderY * 0.65 + st.topInnerY * 0.35 + 0.007),
    ],
    // 9: Integrated power-dome outer shoulder
    [xScale(st.topInnerX * 1.15), yBlend(st.topInnerY + 0.004 + powerDomeLift * 0.45)],
    // 10: Integrated power-dome crest
    [
      xScale(st.topInnerX * 0.70),
      yBlend(st.topInnerY * 0.65 + st.centerTopY * 0.35 + 0.004 + powerDomeLift),
    ],
    // 11: Inner hood valley sloping smoothly to center
    [xScale(st.topInnerX * 0.28), yBlend(st.centerTopY + powerDomeLift * 0.15)],
    // 12: Exact centerline (X = 0)
    [0.0, yBlend(st.centerTopY)],
  ];
}

function buildSymmetricLoftedGeometry(
  zStations: number[],
  sampleHalfCrossSection: (z: number) => Array<[number, number]>,
  options: { capEnds?: boolean; uvScale?: number; openCabinTopDeck?: boolean } = {},
): THREE.BufferGeometry {
  const numZ = zStations.length;
  const firstProfile = sampleHalfCrossSection(zStations[0]);
  const numP = firstProfile.length;
  const uvScale = options.uvScale ?? 1.0;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const side of [1, -1]) {
    const baseOffset = positions.length / 3;

    for (let i = 0; i < numZ; i++) {
      const z = zStations[i];
      const profile = sampleHalfCrossSection(z);
      const u = ((z + M5_DIMS.halfLength) / M5_DIMS.length) * uvScale;

      for (let j = 0; j < numP; j++) {
        const [px, py] = profile[j];
        positions.push(px * side, py, z);
        uvs.push(u, (j / (numP - 1)) * uvScale);
      }
    }

    for (let i = 0; i < numZ - 1; i++) {
      const zMid = 0.5 * (zStations[i] + zStations[i + 1]);
      const isCabinOpenZone =
        Boolean(options.openCabinTopDeck) && zMid > -1.32 && zMid < 0.84;

      for (let j = 0; j < numP - 1; j++) {
        if (isCabinOpenZone && j >= 7) {
          continue;
        }

        const a = baseOffset + i * numP + j;
        const b = baseOffset + (i + 1) * numP + j;
        const c = baseOffset + i * numP + (j + 1);
        const d = baseOffset + (i + 1) * numP + (j + 1);

        if (side === 1) {
          indices.push(a, c, b);
          indices.push(c, d, b);
        } else {
          indices.push(a, b, c);
          indices.push(c, b, d);
        }
      }
    }
  }

  if (options.capEnds) {
    const addCap = (zIdx: number, isFront: boolean) => {
      const z = zStations[zIdx];
      const profile = sampleHalfCrossSection(z);
      const centerIdx = positions.length / 3;
      const midY = (profile[0][1] + profile[profile.length - 1][1]) * 0.5;
      positions.push(0, midY, z);
      uvs.push(0.5, 0.5);

      const ringStart = positions.length / 3;
      const ring: Array<[number, number]> = [];
      for (let j = 0; j < numP; j++) ring.push([profile[j][0], profile[j][1]]);
      for (let j = numP - 2; j >= 0; j--) ring.push([-profile[j][0], profile[j][1]]);

      for (const [rx, ry] of ring) {
        positions.push(rx, ry, z);
        uvs.push(0.5 + rx * 0.4, ry * 0.4);
      }

      const ringLen = ring.length;
      for (let k = 0; k < ringLen; k++) {
        const curr = ringStart + k;
        const next = ringStart + ((k + 1) % ringLen);
        if (isFront) {
          indices.push(centerIdx, curr, next);
        } else {
          indices.push(centerIdx, next, curr);
        }
      }
    };
    // Only cap the front nose; the rear parabolic loft closes naturally along X = 0 at zStations[0] = -2.482
    addCap(numZ - 1, true);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    if (Math.abs(posAttr.getX(i)) < 1e-4) {
      const ny = normAttr.getY(i);
      const nz = normAttr.getZ(i);
      const len = Math.hypot(ny, nz);
      if (len > 1e-5) {
        normAttr.setXYZ(i, 0, ny / len, nz / len);
      }
    }
  }
  normAttr.needsUpdate = true;

  return geo;
}

/**
 * Extract an independent, compact BufferGeometry containing ONLY vertices referenced by `indices`,
 * copying exact unified surface positions, smooth normals, and UVs so seams match with 0.000mm
 * error while allowing each panel (doors, hood, trunk, chassis) to dent & detach independently.
 */
function extractCompactSubGeometry(
  sourceGeo: THREE.BufferGeometry,
  indices: number[],
): THREE.BufferGeometry {
  const srcPos = sourceGeo.getAttribute('position') as THREE.BufferAttribute;
  const srcNorm = sourceGeo.getAttribute('normal') as THREE.BufferAttribute;
  const srcUv = sourceGeo.getAttribute('uv') as THREE.BufferAttribute;

  const remap = new Map<number, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const newIndices: number[] = [];

  for (let i = 0; i < indices.length; i++) {
    const oldIdx = indices[i];
    let nextIdx = remap.get(oldIdx);
    if (nextIdx === undefined) {
      nextIdx = positions.length / 3;
      remap.set(oldIdx, nextIdx);
      positions.push(srcPos.getX(oldIdx), srcPos.getY(oldIdx), srcPos.getZ(oldIdx));
      normals.push(srcNorm.getX(oldIdx), srcNorm.getY(oldIdx), srcNorm.getZ(oldIdx));
      uvs.push(srcUv.getX(oldIdx), srcUv.getY(oldIdx));
    }
    newIndices.push(nextIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(newIndices);
  return geo;
}

/**
 * Create a dark recessed inner stiffening liner beneath a detachable painted panel (hood/trunk)
 * so the panel reads as solid stamped metal when popped ajar or tumbling through the air.
 */
function buildPanelUndersideLiner(
  outerGeo: THREE.BufferGeometry,
  yOffset: number,
): THREE.BufferGeometry {
  const geo = outerGeo.clone();
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, pos.getY(i) + yOffset);
    norm.setXYZ(i, -norm.getX(i), -norm.getY(i), -norm.getZ(i));
  }
  const idx = geo.getIndex();
  if (idx) {
    const arr = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    idx.needsUpdate = true;
  }
  pos.needsUpdate = true;
  norm.needsUpdate = true;
  return geo;
}

/**
 * Build the main body chassis, articulated left/right front door outer skins, sculpted hood panel,
 * and trunk deck lid from a single unified normal-continuous surface so closed shutlines align
 * with 0.000mm seam deviation while every panel can crumple, buckle, and detach independently.
 */
function buildBodyAndPanelGeometries(zStations: number[]): {
  chassisGeo: THREE.BufferGeometry;
  leftDoorOuterGeo: THREE.BufferGeometry;
  rightDoorOuterGeo: THREE.BufferGeometry;
  hoodGeo: THREE.BufferGeometry;
  trunkGeo: THREE.BufferGeometry;
} {
  const fullGeo = buildSymmetricLoftedGeometry(zStations, sampleLowerBodyCrossSection, {
    capEnds: true,
    uvScale: 2.0,
    openCabinTopDeck: true,
  });

  const numZ = zStations.length;
  const numP = sampleLowerBodyCrossSection(zStations[0]).length;

  const chassisIndices: number[] = [];
  const leftDoorIndices: number[] = [];
  const rightDoorIndices: number[] = [];
  const hoodIndices: number[] = [];
  const trunkIndices: number[] = [];

  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const side = sIdx === 0 ? 1 : -1;
    const baseOffset = sIdx * numZ * numP;

    for (let i = 0; i < numZ - 1; i++) {
      const zMid = 0.5 * (zStations[i] + zStations[i + 1]);
      const isCabinOpenZone = zMid > -1.32 && zMid < 0.84;
      const isFrontDoorSpan = zMid > FRONT_DOOR_REAR_Z && zMid < FRONT_DOOR_HINGE_Z;
      const isHoodSpan = zMid > HOOD_REAR_Z && zMid < HOOD_FRONT_Z;
      const isTrunkSpan = zMid > TRUNK_REAR_Z && zMid < TRUNK_FRONT_Z;

      for (let j = 0; j < numP - 1; j++) {
        if (isCabinOpenZone && j >= 7) {
          continue;
        }

        const a = baseOffset + i * numP + j;
        const b = baseOffset + (i + 1) * numP + j;
        const c = baseOffset + i * numP + (j + 1);
        const d = baseOffset + (i + 1) * numP + (j + 1);

        const isDoorQuad = isFrontDoorSpan && j >= 1 && j < 7;
        const isHoodQuad = isHoodSpan && j >= 8;
        const isTrunkQuad = isTrunkSpan && j >= 8;

        const target = isDoorQuad
          ? side === 1
            ? leftDoorIndices
            : rightDoorIndices
          : isHoodQuad
            ? hoodIndices
            : isTrunkQuad
              ? trunkIndices
              : chassisIndices;

        if (side === 1) {
          target.push(a, c, b, c, d, b);
        } else {
          target.push(a, b, c, c, b, d);
        }
      }
    }
  }

  // Copy end-cap triangles from fullGeo index buffer into chassisIndices
  const fullIndex = fullGeo.getIndex()!;
  const bodyQuadTriIndexCount =
    leftDoorIndices.length +
    rightDoorIndices.length +
    hoodIndices.length +
    trunkIndices.length +
    chassisIndices.length;
  for (let k = bodyQuadTriIndexCount; k < fullIndex.count; k++) {
    chassisIndices.push(fullIndex.getX(k));
  }

  const result = {
    chassisGeo: extractCompactSubGeometry(fullGeo, chassisIndices),
    leftDoorOuterGeo: extractCompactSubGeometry(fullGeo, leftDoorIndices),
    rightDoorOuterGeo: extractCompactSubGeometry(fullGeo, rightDoorIndices),
    hoodGeo: extractCompactSubGeometry(fullGeo, hoodIndices),
    trunkGeo: extractCompactSubGeometry(fullGeo, trunkIndices),
  };

  fullGeo.dispose();
  return result;
}

/**
 * Evaluate exact greenhouse tumblehome surface point (x, y) at longitudinal z and vertical frac s in [0..1]
 */
export function evalCabinSideSurface(z: number, s: number): [number, number] {
  const c = evaluateCabinStation(z);
  const t = Math.max(0, Math.min(1, s));
  const inv = 1 - t;
  const x = inv * inv * c.baseX + 2 * inv * t * c.midX + t * t * c.roofEdgeX;
  const y = inv * inv * c.baseY + 2 * inv * t * c.midY + t * t * c.roofEdgeY;
  return [x, y];
}

function buildParametricPatch(
  uSteps: number,
  vSteps: number,
  evalPoint: (u: number, v: number) => [number, number, number],
  flipWinding: boolean,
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
      uvs.push(u, v);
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

function buildFlatShutlineRibbon(
  points: THREE.Vector3[],
  normals: THREE.Vector3[],
  halfWidth: number,
): THREE.BufferGeometry {
  const n = points.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    const tang = new THREE.Vector3().subVectors(next, prev).normalize();
    const norm = normals[i].clone().normalize();
    const bitang = new THREE.Vector3().crossVectors(norm, tang).normalize();

    const pL = p.clone().addScaledVector(bitang, -halfWidth);
    const pR = p.clone().addScaledVector(bitang, halfWidth);
    positions.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b, c, d, b);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildGreenhouseAndCarbonRoof(
  materials: M5MaterialLibrary,
  leftDoorContent: THREE.Group,
  rightDoorContent: THREE.Group,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'M5_Greenhouse';

  // 1. Sculpted double-bubble Carbon Fiber Reinforced Plastic (CFRP) roof panel
  const roofZ: number[] = [];
  for (let i = 0; i <= 28; i++) {
    roofZ.push(-1.18 + (i / 28) * (0.48 - -1.18));
  }
  const carbonRoofGeo = buildSymmetricLoftedGeometry(
    roofZ,
    (z) => {
      const c = evaluateCabinStation(z);
      const w = c.roofEdgeX - 0.044;
      const dip = c.doubleBubbleDip;
      const bubbleCrestY = c.roofCenterY + 0.006;
      return [
        [w, c.roofEdgeY + 0.006],
        [w * 0.78, c.roofEdgeY * 0.25 + bubbleCrestY * 0.75 + 0.006],
        [w * 0.50, bubbleCrestY + 0.006],
        [w * 0.22, bubbleCrestY - dip * 0.75 + 0.005],
        [0.0, bubbleCrestY - dip + 0.005],
      ];
    },
    { uvScale: 1.0 },
  );
  const carbonRoofMesh = new THREE.Mesh(carbonRoofGeo, materials.carbonRoof);
  carbonRoofMesh.name = 'M5_CarbonRoof';
  carbonRoofMesh.castShadow = true;
  carbonRoofMesh.receiveShadow = true;
  group.add(carbonRoofMesh);

  // 2. Seamless Painted Roof Cant-Rails + A-Pillars + Sculpted C-Pillars + Interior Pillar Liners
  for (const side of [1, -1]) {
    const roofRailGeo = buildParametricPatch(
      24,
      4,
      (u, v) => {
        const z = -1.18 + u * (0.48 - -1.18);
        const c = evaluateCabinStation(z);
        const [xOut, yOut] = evalCabinSideSurface(z, 0.96);
        const xIn = c.roofEdgeX - 0.046;
        const yIn = c.roofEdgeY + 0.008;
        const x = xOut * (1 - v) + xIn * v + 0.002 * (1 - v);
        const y = yOut * (1 - v) + yIn * v + Math.sin(v * Math.PI) * 0.007;
        return [x * side, y, z];
      },
      side === 1,
    );
    const roofRailMesh = new THREE.Mesh(roofRailGeo, materials.bodyPaint);
    roofRailMesh.castShadow = true;
    roofRailMesh.receiveShadow = true;
    group.add(roofRailMesh);

    const aPillarGeo = buildParametricPatch(
      20,
      4,
      (u, v) => {
        const z = 0.48 + u * (0.95 - 0.48);
        const c = evaluateCabinStation(z);
        const [xOut, yOut] = evalCabinSideSurface(z, 0.96);
        const xIn = c.roofEdgeX - 0.046;
        const yIn = c.roofEdgeY + 0.008;
        const x = (xOut + 0.002) * (1 - v) + xIn * v;
        const y = (yOut + 0.002) * (1 - v) + yIn * v + Math.sin(v * Math.PI) * 0.006;
        return [x * side, y, z];
      },
      side === 1,
    );
    const aPillarMesh = new THREE.Mesh(aPillarGeo, materials.bodyPaint);
    aPillarMesh.castShadow = true;
    aPillarMesh.receiveShadow = true;
    group.add(aPillarMesh);

    const aPillarInnerGeo = buildParametricPatch(
      20,
      3,
      (u, v) => {
        const z = 0.42 + u * (0.95 - 0.42);
        const c = evaluateCabinStation(z);
        const [xOut, yOut] = evalCabinSideSurface(z, 0.94);
        const xIn = c.roofEdgeX - 0.048;
        const yIn = c.roofEdgeY - 0.002;
        const x = (xOut - 0.008) * (1 - v) + xIn * v;
        const y = (yOut - 0.008) * (1 - v) + yIn * v;
        return [x * side, y, z];
      },
      side === -1,
    );
    group.add(new THREE.Mesh(aPillarInnerGeo, materials.interiorShell));

    const cPillarGeo = buildParametricPatch(
      22,
      8,
      (u, v) => {
        const s = u * 0.98;
        const zLead = -1.24 + s * 0.06 - Math.sin(s * Math.PI) * 0.095;
        const zTrail = -1.78 + s * (-1.17 - -1.78);
        const z = zLead * (1 - v) + zTrail * v;
        const [xSurf, ySurf] = evalCabinSideSurface(z, s);
        const rearTuck = smoothstep(0.75, 1.0, v) * (1 - s * 0.65);
        const x = xSurf + 0.003 - rearTuck * 0.032;
        const y = ySurf + 0.003 + rearTuck * 0.004;
        return [x * side, y, z];
      },
      side === 1,
    );
    const cPillarMesh = new THREE.Mesh(cPillarGeo, materials.bodyPaint);
    cPillarMesh.castShadow = true;
    cPillarMesh.receiveShadow = true;
    group.add(cPillarMesh);

    const chPts: THREE.Vector3[] = [];
    const chNorms: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i++) {
      const z = -1.17 + (i / 18) * (0.47 - -1.17);
      const c = evaluateCabinStation(z);
      chPts.push(new THREE.Vector3((c.roofEdgeX - 0.045) * side, c.roofEdgeY + 0.009, z));
      chNorms.push(new THREE.Vector3(0.2 * side, 0.98, 0));
    }
    group.add(new THREE.Mesh(buildFlatShutlineRibbon(chPts, chNorms, 0.007), materials.glossBlack));
  }

  // 3. Curved Front Windshield
  const wsZ: number[] = [];
  for (let i = 0; i <= 18; i++) {
    wsZ.push(0.46 + (i / 18) * (0.95 - 0.46));
  }
  const windshieldGeo = buildSymmetricLoftedGeometry(wsZ, (z) => {
    const c = evaluateCabinStation(z);
    const halfW = c.roofEdgeX - 0.032;
    const edgeY = c.roofEdgeY + 0.002;
    const centerY = c.roofCenterY + 0.004;
    return [
      [halfW, edgeY],
      [halfW * 0.66, edgeY * 0.42 + centerY * 0.58 + 0.005],
      [halfW * 0.33, edgeY * 0.14 + centerY * 0.86 + 0.008],
      [0.0, centerY + 0.008],
    ];
  });
  const windshieldMesh = new THREE.Mesh(windshieldGeo, materials.tintedGlass);
  windshieldMesh.name = 'M5_Windshield';
  windshieldMesh.renderOrder = 2;
  windshieldMesh.userData.glassZone = 'windshield';
  group.add(windshieldMesh);

  // 4. Curved Rear Backlight Window + Upper Header Trim & High-Mount LED Third Brake Light
  const rwZ: number[] = [];
  for (let i = 0; i <= 18; i++) {
    rwZ.push(-1.78 + (i / 18) * (-1.17 - -1.78));
  }
  const rearGlassGeo = buildSymmetricLoftedGeometry(rwZ, (z) => {
    const t = (z - -1.78) / (-1.17 - -1.78);
    const c = evaluateCabinStation(z);
    const st = evaluateBodyStation(z);
    const halfW = (c.baseX - 0.032) * (1 - t) + (c.roofEdgeX - 0.036) * t;
    const edgeY = (c.baseY + 0.018) * (1 - t) + (c.roofEdgeY + 0.004) * t;
    const centerY = (st.centerTopY + 0.008) * (1 - t) + (c.roofCenterY + 0.004) * t;
    return [
      [halfW, edgeY],
      [halfW * 0.66, edgeY * 0.38 + centerY * 0.62 + 0.006],
      [halfW * 0.33, edgeY * 0.14 + centerY * 0.86 + 0.009],
      [0.0, centerY + 0.010],
    ];
  });
  const rearGlassMesh = new THREE.Mesh(rearGlassGeo, materials.privacyGlass);
  rearGlassMesh.name = 'M5_RearWindow';
  rearGlassMesh.renderOrder = 2;
  rearGlassMesh.userData.glassZone = 'rearWindow';
  group.add(rearGlassMesh);

  // High-mount LED 3rd brake light strip tucked cleanly at the top inside edge of the rear window
  const chmslPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const u = -1 + (i / 12) * 2;
    const x = u * 0.24;
    const cTop = evaluateCabinStation(-1.21);
    const y = cTop.roofCenterY + 0.006 - u * u * 0.009;
    chmslPts.push(new THREE.Vector3(x, y, -1.21 - u * u * 0.012));
  }
  const chmslMesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(chmslPts), 16, 0.0045, 6, false),
    materials.taillightRedLed,
  );
  group.add(chmslMesh);

  // 5. Front Side Windows attached to articulated left/right doors + Rear Side Windows on fixed greenhouse
  for (const side of [1, -1]) {
    const frontGlassGeo = buildParametricPatch(
      20,
      8,
      (u, v) => {
        const s = v;
        const z = FRONT_DOOR_REAR_Z + u * (0.90 - FRONT_DOOR_REAR_Z);
        const [xSurf, ySurf] = evalCabinSideSurface(z, 0.02 + s * 0.94);
        return [(xSurf - 0.003) * side, ySurf, z];
      },
      side === -1,
    );
    const frontGlassMesh = new THREE.Mesh(frontGlassGeo, materials.tintedGlass);
    frontGlassMesh.name = `M5_FrontSideGlass_${side === 1 ? 'L' : 'R'}`;
    frontGlassMesh.renderOrder = 2;
    frontGlassMesh.userData.interactiveType = side === 1 ? 'doorLeft' : 'doorRight';
    frontGlassMesh.userData.glassZone = side === 1 ? 'frontSideL' : 'frontSideR';
    if (side === 1) {
      leftDoorContent.add(frontGlassMesh);
    } else {
      rightDoorContent.add(frontGlassMesh);
    }

    const rearGlassSideGeo = buildParametricPatch(
      20,
      8,
      (u, v) => {
        const s = v;
        const zMin = -1.27 + s * 0.06 - Math.sin(s * Math.PI) * 0.095;
        const z = zMin + u * (FRONT_DOOR_REAR_Z - zMin);
        const [xSurf, ySurf] = evalCabinSideSurface(z, 0.02 + s * 0.94);
        return [(xSurf - 0.003) * side, ySurf, z];
      },
      side === -1,
    );
    const rearGlassSideMesh = new THREE.Mesh(rearGlassSideGeo, materials.privacyGlass);
    rearGlassSideMesh.name = `M5_RearSideGlass_${side === 1 ? 'L' : 'R'}`;
    rearGlassSideMesh.renderOrder = 2;
    rearGlassSideMesh.userData.glassZone = side === 1 ? 'rearSideL' : 'rearSideR';
    group.add(rearGlassSideMesh);
  }

  // 6. Roof Shark-Fin Antenna
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0.17, 0);
  finShape.quadraticCurveTo(0.12, 0.022, 0.032, 0.056);
  finShape.quadraticCurveTo(0.01, 0.058, 0, 0.046);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.005,
    bevelSegments: 3,
  });
  finGeo.translate(-0.085, 0, -0.012);
  finGeo.rotateY(Math.PI / 2);
  const sharkFin = new THREE.Mesh(finGeo, materials.glossBlack);
  const finStation = evaluateCabinStation(-1.02);
  sharkFin.position.set(0, finStation.roofCenterY - finStation.doubleBubbleDip - 0.003, -1.02);
  sharkFin.castShadow = true;
  group.add(sharkFin);

  return group;
}

function buildWheelWellsAndSideSkirts(materials: M5MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = 'M5_WheelWellsAndSkirts';

  const archConfigs = [
    { z: M5_DIMS.frontAxleZ, r: M5_DIMS.frontArchRadius, width: 0.36, xOuter: 0.945 },
    { z: M5_DIMS.rearAxleZ, r: M5_DIMS.rearArchRadius, width: 0.38, xOuter: 0.942 },
  ];

  const archCenterY = M5_DIMS.wheelRadius + 0.014;

  for (const cfg of archConfigs) {
    for (const side of [1, -1]) {
      const linerGeo = new THREE.CylinderGeometry(
        cfg.r - 0.006,
        cfg.r - 0.006,
        cfg.width,
        32,
        1,
        true,
        0,
        Math.PI,
      );
      linerGeo.rotateZ(Math.PI / 2);
      const linerMat = materials.matteBlackPlastic.clone();
      linerMat.side = THREE.DoubleSide;
      const liner = new THREE.Mesh(linerGeo, linerMat);
      liner.position.set((cfg.xOuter - cfg.width * 0.5) * side, archCenterY, cfg.z);
      group.add(liner);

      const backGeo = new THREE.CircleGeometry(cfg.r - 0.008, 28, 0, Math.PI);
      backGeo.rotateY(side === 1 ? Math.PI / 2 : -Math.PI / 2);
      const back = new THREE.Mesh(backGeo, materials.interiorShell);
      back.position.set((cfg.xOuter - cfg.width) * side, archCenterY, cfg.z);
      group.add(back);

      const lipPts: THREE.Vector3[] = [];
      const lipSteps = 36;
      for (let i = 0; i <= lipSteps; i++) {
        const theta = 0.14 + (i / lipSteps) * (Math.PI - 0.28);
        const lz = cfg.z + Math.cos(theta) * (cfg.r - 0.001);
        const ly = archCenterY + Math.sin(theta) * (cfg.r - 0.001);
        const st = evaluateBodyStation(lz);
        if (ly >= st.rockerY + 0.04) {
          const lx = bodySurfaceX(lz, ly) - 0.002;
          lipPts.push(new THREE.Vector3(lx * side, ly, lz));
        }
      }
      if (lipPts.length >= 4) {
        const lipCurve = new THREE.CatmullRomCurve3(lipPts);
        const lipGeo = new THREE.TubeGeometry(lipCurve, 40, 0.0075, 10, false);
        const lipMesh = new THREE.Mesh(lipGeo, materials.bodyPaint);
        lipMesh.castShadow = true;
        lipMesh.receiveShadow = true;
        group.add(lipMesh);
      }
    }
  }

  for (const side of [1, -1]) {
    const skirtPts: THREE.Vector3[] = [];
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const z = -1.03 + t * (1.07 - -1.03);
      const st = evaluateBodyStation(z);
      const endTaper = smoothstep(0.0, 0.12, t) * (1 - smoothstep(0.88, 1.0, t));
      const xOut = st.rockerX + 0.003 + endTaper * 0.015;
      skirtPts.push(new THREE.Vector3(xOut * side, st.rockerY + 0.016, z));
    }
    const skirtCurve = new THREE.CatmullRomCurve3(skirtPts);
    const skirtGeo = new THREE.TubeGeometry(skirtCurve, 28, 0.017, 10, false);
    const skirtMesh = new THREE.Mesh(skirtGeo, materials.bodyPaint);
    skirtMesh.castShadow = true;
    skirtMesh.receiveShadow = true;
    group.add(skirtMesh);

    const bladeGeo = new THREE.BoxGeometry(0.040, 0.010, 2.00);
    const blade = new THREE.Mesh(bladeGeo, materials.glossBlack);
    blade.position.set(0.870 * side, M5_DIMS.groundClearance + 0.003, 0.02);
    group.add(blade);

    // Doorway structural rocker sill & illuminated Aurelia GT-R scuff plate (revealed when doors swing open!)
    const sillStep = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.075, 0.96),
      materials.interiorShell,
    );
    sillStep.position.set(0.795 * side, 0.23, 0.35);
    group.add(sillStep);

    const scuffPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.006, 0.56),
      materials.chrome,
    );
    scuffPlate.position.set(0.81 * side, 0.27, 0.35);
    group.add(scuffPlate);

    // Structural inner B-pillar jamb post at z = -0.14
    const bPillarJamb = new THREE.Mesh(
      new THREE.BoxGeometry(0.075, 0.68, 0.08),
      materials.interiorShell,
    );
    bPillarJamb.position.set(0.79 * side, 0.58, FRONT_DOOR_REAR_Z);
    group.add(bPillarJamb);
  }

  // Dark matte flat underbody floorpan
  const floorGeo = new THREE.BoxGeometry(1.36, 0.04, 4.18);
  const floorMesh = new THREE.Mesh(floorGeo, materials.interiorShell);
  floorMesh.position.set(0, M5_DIMS.groundClearance + 0.045, 0.0);
  floorMesh.castShadow = true;
  group.add(floorMesh);

  return group;
}

function buildPanelShutlines(materials: M5MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = 'M5_PanelShutlines';

  const addRibbon = (pts: THREE.Vector3[], norms: THREE.Vector3[], halfW = 0.0020) => {
    if (pts.length < 2) return;
    const mesh = new THREE.Mesh(buildFlatShutlineRibbon(pts, norms, halfW), materials.panelGapDark);
    group.add(mesh);
  };

  for (const side of [1, -1]) {
    // 1. Hood side shutlines (stopping cleanly at the front bumper nose cut z = 2.275)
    const hoodPts: THREE.Vector3[] = [];
    const hoodNorms: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const z = 0.96 + t * (2.275 - 0.96);
      const st = evaluateBodyStation(z);
      const hoodZone = smoothstep(0.96, 1.32, z) * (1 - smoothstep(2.08, 2.34, z));
      const powerDomeLift = hoodZone * 0.011;
      const x8 = st.shoulderX * 0.78 + st.topInnerX * 0.22;
      const y8 = st.shoulderY * 0.65 + st.topInnerY * 0.35 + 0.007;
      const x9 = st.topInnerX * 1.15;
      const y9 = st.topInnerY + 0.004 + powerDomeLift * 0.45;
      const blend = 0.22 + Math.pow(t, 1.5) * 0.38;
      const x = (x8 * (1 - blend) + x9 * blend) * side;
      const y = y8 * (1 - blend) + y9 * blend + 0.0032;
      hoodPts.push(new THREE.Vector3(x, y, z));
      hoodNorms.push(new THREE.Vector3(0.24 * side, 0.95, 0.16));
    }
    addRibbon(hoodPts, hoodNorms, 0.0015);

    // 2. Front door leading seam
    const fPts: THREE.Vector3[] = [];
    const fNorms: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const z = FRONT_DOOR_HINGE_Z;
      const st = evaluateBodyStation(z);
      const y = st.rockerY + 0.032 + t * (st.shoulderY - (st.rockerY + 0.032));
      const x = bodySurfaceX(z, y) + 0.0024;
      fPts.push(new THREE.Vector3(x * side, y, z));
      fNorms.push(new THREE.Vector3(side, 0.18 * t, 0));
    }
    addRibbon(fPts, fNorms, 0.0017);

    // 3. Center B-pillar door seam
    const mPts: THREE.Vector3[] = [];
    const mNorms: THREE.Vector3[] = [];
    const midZ = FRONT_DOOR_REAR_Z;
    const stMid = evaluateBodyStation(midZ);
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const y = stMid.rockerY + 0.032 + t * (stMid.shoulderY - (stMid.rockerY + 0.032));
      const x = bodySurfaceX(midZ, y) + 0.0024;
      mPts.push(new THREE.Vector3(x * side, y, midZ));
      mNorms.push(new THREE.Vector3(side, 0.18 * t, 0));
    }
    addRibbon(mPts, mNorms, 0.0017);

    // 4. Rear door trailing seam curving smoothly around rear wheel arch
    const rPts: THREE.Vector3[] = [];
    const rNorms: THREE.Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const rz = -1.03 - Math.pow(t, 1.35) * 0.21;
      const st = evaluateBodyStation(rz);
      const yStart = st.rockerY + 0.04;
      const yEnd = st.shoulderY;
      const ry = yStart + t * (yEnd - yStart);
      const rx = bodySurfaceX(rz, ry) + 0.0024;
      rPts.push(new THREE.Vector3(rx * side, ry, rz));
      rNorms.push(new THREE.Vector3(side, 0.20 * t, 0));
    }
    addRibbon(rPts, rNorms, 0.0017);

    // 5. Trunk lid side shutline
    const trPts: THREE.Vector3[] = [];
    const trNorms: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const z = -1.80 - (i / 16) * (2.22 - 1.80);
      const st = evaluateBodyStation(z);
      const x = st.shoulderX * 0.78 * side;
      const y = st.shoulderY * 0.38 + st.centerTopY * 0.62 + 0.0048;
      trPts.push(new THREE.Vector3(x, y, z));
      trNorms.push(new THREE.Vector3(0.22 * side, 0.96, -0.1));
    }
    addRibbon(trPts, trNorms, 0.0017);
  }

  // 6. Clean horizontal front hood leading-edge shutline across the nose (just behind the emblem)
  const noseCutPts: THREE.Vector3[] = [];
  const noseCutNorms: THREE.Vector3[] = [];
  const noseCutSteps = 26;
  for (let i = 0; i <= noseCutSteps; i++) {
    const s = -1 + (i / noseCutSteps) * 2; // -1..+1 across nose
    const absS = Math.abs(s);
    const z = 2.288 - absS * absS * 0.024;
    const st = evaluateBodyStation(z);
    const xEnd = st.shoulderX * 0.78 + st.topInnerX * 0.22;
    const x9 = st.topInnerX * 1.15;
    const maxNoseX = xEnd * 0.40 + x9 * 0.60;
    const x = s * maxNoseX;
    // Exact interpolated hood surface height across X
    const ratio = absS;
    const yOuter =
      (st.shoulderY * 0.65 + st.topInnerY * 0.35 + 0.007) * 0.40 +
      (st.topInnerY + 0.004) * 0.60;
    const y = st.centerTopY * (1 - ratio * ratio) + yOuter * (ratio * ratio) + 0.0032;
    noseCutPts.push(new THREE.Vector3(x, y, z));
    noseCutNorms.push(new THREE.Vector3(s * 0.16, 0.94, 0.30));
  }
  addRibbon(noseCutPts, noseCutNorms, 0.0015);

  return group;
}



export function buildM5Body(materials: M5MaterialLibrary): M5BodyHandles {
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'M5_BodyShell';

  // Articulated Front Left (Driver, side = +1) & Front Right (Passenger, side = -1) Door Assemblies
  const leftDoorPivot = new THREE.Group();
  leftDoorPivot.name = 'M5_LeftDoorPivot';
  leftDoorPivot.position.set(FRONT_DOOR_HINGE_X, 0, FRONT_DOOR_HINGE_Z);

  const leftDoorContent = new THREE.Group();
  leftDoorContent.name = 'M5_LeftDoorContent';
  leftDoorContent.position.set(-FRONT_DOOR_HINGE_X, 0, -FRONT_DOOR_HINGE_Z);
  leftDoorPivot.add(leftDoorContent);
  bodyGroup.add(leftDoorPivot);

  const rightDoorPivot = new THREE.Group();
  rightDoorPivot.name = 'M5_RightDoorPivot';
  rightDoorPivot.position.set(-FRONT_DOOR_HINGE_X, 0, FRONT_DOOR_HINGE_Z);

  const rightDoorContent = new THREE.Group();
  rightDoorContent.name = 'M5_RightDoorContent';
  rightDoorContent.position.set(FRONT_DOOR_HINGE_X, 0, -FRONT_DOOR_HINGE_Z);
  rightDoorPivot.add(rightDoorContent);
  bodyGroup.add(rightDoorPivot);

  // Hinged & Detachable Hood Panel Group (hinged at cowl z = HOOD_REAR_Z)
  const hoodHingeY = evaluateBodyStation(HOOD_REAR_Z).centerTopY;
  const hoodPivot = new THREE.Group();
  hoodPivot.name = 'M5_HoodPivot';
  hoodPivot.position.set(0, hoodHingeY, HOOD_REAR_Z);

  const hoodContent = new THREE.Group();
  hoodContent.name = 'M5_HoodContent';
  hoodContent.position.set(0, -hoodHingeY, -HOOD_REAR_Z);
  hoodPivot.add(hoodContent);
  bodyGroup.add(hoodPivot);

  // Hinged & Detachable Trunk Deck Lid Group (hinged at rear window base z = TRUNK_FRONT_Z)
  const trunkHingeY = evaluateBodyStation(TRUNK_FRONT_Z).centerTopY;
  const trunkPivot = new THREE.Group();
  trunkPivot.name = 'M5_TrunkPivot';
  trunkPivot.position.set(0, trunkHingeY, TRUNK_FRONT_Z);

  const trunkContent = new THREE.Group();
  trunkContent.name = 'M5_TrunkContent';
  trunkContent.position.set(0, -trunkHingeY, -TRUNK_FRONT_Z);
  trunkPivot.add(trunkContent);
  bodyGroup.add(trunkPivot);

  const zStations = buildBodyZStations();
  const { chassisGeo, leftDoorOuterGeo, rightDoorOuterGeo, hoodGeo, trunkGeo } =
    buildBodyAndPanelGeometries(zStations);

  const mainBodyMesh = new THREE.Mesh(chassisGeo, materials.bodyPaint);
  mainBodyMesh.name = 'M5_MainChassis';
  mainBodyMesh.castShadow = true;
  mainBodyMesh.receiveShadow = true;
  bodyGroup.add(mainBodyMesh);

  const leftDoorOuterMesh = new THREE.Mesh(leftDoorOuterGeo, materials.bodyPaint);
  leftDoorOuterMesh.name = 'M5_LeftDoorOuterSkin';
  leftDoorOuterMesh.castShadow = true;
  leftDoorOuterMesh.receiveShadow = true;
  leftDoorOuterMesh.userData.interactiveType = 'doorLeft';
  leftDoorContent.add(leftDoorOuterMesh);

  const rightDoorOuterMesh = new THREE.Mesh(rightDoorOuterGeo, materials.bodyPaint);
  rightDoorOuterMesh.name = 'M5_RightDoorOuterSkin';
  rightDoorOuterMesh.castShadow = true;
  rightDoorOuterMesh.receiveShadow = true;
  rightDoorOuterMesh.userData.interactiveType = 'doorRight';
  rightDoorContent.add(rightDoorOuterMesh);

  const hoodMesh = new THREE.Mesh(hoodGeo, materials.bodyPaint);
  hoodMesh.name = 'M5_HoodPanel';
  hoodMesh.castShadow = true;
  hoodMesh.receiveShadow = true;
  hoodMesh.userData.interactiveType = 'hood';
  hoodContent.add(hoodMesh);

  const hoodUnderMesh = new THREE.Mesh(
    buildPanelUndersideLiner(hoodGeo, -0.012),
    materials.interiorShell,
  );
  hoodUnderMesh.name = 'M5_HoodUnderside';
  hoodUnderMesh.userData.interactiveType = 'hood';
  hoodContent.add(hoodUnderMesh);

  const trunkMesh = new THREE.Mesh(trunkGeo, materials.bodyPaint);
  trunkMesh.name = 'M5_TrunkPanel';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  trunkMesh.userData.interactiveType = 'trunk';
  trunkContent.add(trunkMesh);

  const trunkUnderMesh = new THREE.Mesh(
    buildPanelUndersideLiner(trunkGeo, -0.012),
    materials.interiorShell,
  );
  trunkUnderMesh.name = 'M5_TrunkUnderside';
  trunkUnderMesh.userData.interactiveType = 'trunk';
  trunkContent.add(trunkUnderMesh);

  const detailedBays = buildDetailedEngineBayAndTrunk(
    materials,
    hoodContent,
    trunkContent,
    HOOD_REAR_Z,
    TRUNK_FRONT_Z,
  );
  bodyGroup.add(detailedBays.structuralBaysGroup);
  bodyGroup.add(buildGreenhouseAndCarbonRoof(materials, leftDoorContent, rightDoorContent));
  bodyGroup.add(buildWheelWellsAndSideSkirts(materials));
  bodyGroup.add(buildPanelShutlines(materials));

  return {
    root: bodyGroup,
    leftDoorPivot,
    rightDoorPivot,
    leftDoorContent,
    rightDoorContent,
    hoodPivot,
    hoodContent,
    trunkPivot,
    trunkContent,
    updateHoodStruts: detailedBays.updateHoodStruts,
    updateEngineAnimation: detailedBays.updateEngineAnimation,
  };
}
