import * as THREE from 'three';
import { EnvironmentPresetId } from './m5Specs';
import {
  heightFieldToNormalRgba,
  roughnessFieldToRgba,
  tileableFbm2D,
} from './m5PbrMath';
import { DynamicVehicleState, WorldCollider } from './m5CollisionPhysics';

export interface M5WorldHandles {
  root: THREE.Group;
  colliders: WorldCollider[];
  dynamicVehicles: DynamicVehicleState[];
  isOutdoorActive: () => boolean;
  updateDynamicVehicles: (dt: number) => void;
  resetDynamicVehicles: () => void;
  applyEnvironment: (envId: EnvironmentPresetId) => void;
  dispose: () => void;
}

/**
 * Procedural dry asphalt proving-circuit PBR texture set (albedo + aggregate normal + matte roughness).
 */
function createAsphaltTrackTextures(maxAnisotropy: number): {
  color: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = tileableFbm2D(u, v, 6, 2, 601);
      const aggregate = tileableFbm2D(u, v, 64, 2, 617);
      const fine = tileableFbm2D(u, v, 128, 2, 631);

      const trackL = Math.exp(-Math.pow((u - 0.28) / 0.11, 2));
      const trackR = Math.exp(-Math.pow((u - 0.72) / 0.11, 2));
      const wear = Math.max(trackL, trackR);

      const h = aggregate * 0.45 + fine * 0.55;
      heights[y * size + x] = h;
      roughField[y * size + x] = Math.max(0.12, Math.min(1, 0.42 + (1 - h) * 0.58 - wear * 0.14));

      const base =
        (40 + (macro - 0.5) * 6 + (aggregate - 0.5) * 12 + (fine - 0.5) * 10) *
        (1 - wear * 0.14);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.max(18, Math.min(92, Math.round(base * 0.96)));
      img.data[idx + 1] = Math.max(20, Math.min(96, Math.round(base * 1.0)));
      img.data[idx + 2] = Math.max(22, Math.min(104, Math.round(base * 1.07)));
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  ctx.fillStyle = 'rgba(224, 230, 238, 0.88)';
  ctx.fillRect(16, 0, 9, size);
  ctx.fillRect(487, 0, 9, size);

  ctx.fillStyle = 'rgba(220, 226, 234, 0.52)';
  ctx.fillRect(253, 32, 6, 170);
  ctx.fillRect(253, 288, 6, 170);

  const color = new THREE.CanvasTexture(canvas);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = THREE.ClampToEdgeWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.repeat.set(1, 1);
  color.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  color.needsUpdate = true;

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 1.05);
  const normal = new THREE.DataTexture(normalRgba, size, size, THREE.RGBAFormat);
  normal.colorSpace = THREE.NoColorSpace;
  normal.generateMipmaps = true;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.magFilter = THREE.LinearFilter;
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.RepeatWrapping;
  normal.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  normal.needsUpdate = true;

  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.86, 0.96);
  const roughness = new THREE.DataTexture(roughRgba, size, size, THREE.RGBAFormat);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.generateMipmaps = true;
  roughness.minFilter = THREE.LinearMipmapLinearFilter;
  roughness.magFilter = THREE.LinearFilter;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  roughness.needsUpdate = true;

  return { color, normal, roughness };
}

function createKerbTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#c8242b';
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = '#e5e9ef';
  ctx.fillRect(0, 128, 64, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

function buildTrackRibbon(
  points: THREE.Vector2[],
  innerOffset: number,
  outerOffset: number,
  y: number,
  uvRepeatLen = 10,
): THREE.BufferGeometry {
  const n = points.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let distAcc = 0;
  for (let i = 0; i <= n; i++) {
    const curr = points[i % n];
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];

    if (i > 0) {
      distAcc += curr.distanceTo(prev);
    }

    const tangent = new THREE.Vector2().subVectors(next, prev).normalize();
    const normal = new THREE.Vector2(-tangent.y, tangent.x);

    const lx = curr.x + normal.x * innerOffset;
    const lz = curr.y + normal.y * innerOffset;
    const rx = curr.x + normal.x * outerOffset;
    const rz = curr.y + normal.y * outerOffset;

    positions.push(lx, y, lz);
    positions.push(rx, y, rz);

    const vCoord = distAcc / uvRepeatLen;
    uvs.push(0, vCoord);
    uvs.push(1, vCoord);
  }

  const p0 = new THREE.Vector3(positions[0], positions[1], positions[2]);
  const p1 = new THREE.Vector3(positions[3], positions[4], positions[5]);
  const p2 = new THREE.Vector3(positions[6], positions[7], positions[8]);
  const crossY = new THREE.Vector3()
    .subVectors(p1, p0)
    .cross(new THREE.Vector3().subVectors(p2, p0)).y;
  const flip = crossY < 0;

  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    if (flip) {
      indices.push(a, c, b, c, d, b);
    } else {
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface AmbientCarVisual {
  root: THREE.Group;
  chassis: THREE.Group;
  wheels: THREE.Mesh[];
  initX: number;
  initZ: number;
  initHeading: number;
}

function createAmbientCircuitCar(
  paintHex: number,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
): AmbientCarVisual {
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: paintHex,
    metalness: 0.74,
    roughness: 0.25,
    clearcoat: 0.78,
    clearcoatRoughness: 0.14,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x101822,
    metalness: 0.1,
    roughness: 0.08,
    clearcoat: 0.85,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x14171d,
    roughness: 0.65,
    metalness: 0.2,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c20,
    roughness: 0.86,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xcbd2db,
    metalness: 0.86,
    roughness: 0.24,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xf4f8ff,
    emissive: 0xdbeafe,
    emissiveIntensity: 0.85,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xd91c24,
    emissive: 0xb91c1c,
    emissiveIntensity: 0.85,
  });
  sharedMats.push(paintMat, glassMat, trimMat, tireMat, rimMat, headMat, tailMat);

  // Lower sculpted body silhouette
  const lowerGeo = new THREE.BoxGeometry(1.84, 0.56, 4.68);
  const lowerMesh = new THREE.Mesh(lowerGeo, paintMat);
  lowerMesh.position.y = 0.50;
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  chassis.add(lowerMesh);

  // Tapered hood deck
  const hoodGeo = new THREE.BoxGeometry(1.76, 0.16, 1.48);
  const hoodMesh = new THREE.Mesh(hoodGeo, paintMat);
  hoodMesh.position.set(0, 0.78, 1.44);
  hoodMesh.rotation.x = 0.06;
  hoodMesh.castShadow = true;
  chassis.add(hoodMesh);

  // Greenhouse cabin
  const cabinGeo = new THREE.BoxGeometry(1.48, 0.48, 2.15);
  const cabinMesh = new THREE.Mesh(cabinGeo, glassMat);
  cabinMesh.position.set(0, 1.01, -0.18);
  cabinMesh.castShadow = true;
  chassis.add(cabinMesh);

  // Painted roof cap
  const roofGeo = new THREE.BoxGeometry(1.42, 0.06, 1.46);
  const roofMesh = new THREE.Mesh(roofGeo, paintMat);
  roofMesh.position.set(0, 1.26, -0.22);
  roofMesh.castShadow = true;
  chassis.add(roofMesh);

  // Front & rear bumpers + grille
  const bumperGeo = new THREE.BoxGeometry(1.86, 0.22, 0.14);
  const frontBumper = new THREE.Mesh(bumperGeo, trimMat);
  frontBumper.position.set(0, 0.30, 2.34);
  const rearBumper = new THREE.Mesh(bumperGeo, trimMat);
  rearBumper.position.set(0, 0.30, -2.34);
  chassis.add(frontBumper, rearBumper);

  const grilleGeo = new THREE.BoxGeometry(0.74, 0.22, 0.06);
  const grilleMesh = new THREE.Mesh(grilleGeo, trimMat);
  grilleMesh.position.set(0, 0.52, 2.34);
  chassis.add(grilleMesh);

  // Headlights & Taillights
  const lightGeo = new THREE.BoxGeometry(0.36, 0.10, 0.06);
  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(lightGeo, headMat);
    hl.position.set(sx, 0.58, 2.33);
    const tl = new THREE.Mesh(lightGeo, tailMat);
    tl.position.set(sx, 0.66, -2.33);
    chassis.add(hl, tl);
  }

  // 4 Wheels (tire + alloy hub)
  const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.27, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const wheels: THREE.Mesh[] = [];
  for (const [wx, wz] of [
    [-0.82, 1.44],
    [0.82, 1.44],
    [-0.82, -1.42],
    [0.82, -1.42],
  ] as Array<[number, number]>) {
    const wMesh = new THREE.Mesh(tireGeo, tireMat);
    wMesh.position.set(wx, 0.34, wz);
    wMesh.castShadow = true;
    const rMesh = new THREE.Mesh(rimGeo, rimMat);
    wMesh.add(rMesh);
    root.add(wMesh);
    wheels.push(wMesh);
  }

  sharedGeos.push(lowerGeo, hoodGeo, cabinGeo, roofGeo, bumperGeo, grilleGeo, lightGeo, tireGeo, rimGeo);

  return {
    root,
    chassis,
    wheels,
    initX: 0,
    initZ: 0,
    initHeading: 0,
  };
}

export function buildM5DrivableWorld(maxAnisotropy: number): M5WorldHandles {
  const root = new THREE.Group();
  root.name = 'M5_DrivableWorld';

  const colliders: WorldCollider[] = [];
  const dynamicVehicles: DynamicVehicleState[] = [];
  const dynamicVisuals: AmbientCarVisual[] = [];
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  const trackTex = createAsphaltTrackTextures(maxAnisotropy);
  const kerbTexture = createKerbTexture(maxAnisotropy);

  // Flowing 460m proving circuit with a long clean straight through (0, 0) facing +Z
  const controlPts = [
    new THREE.Vector2(0, -54),
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0, 62),
    new THREE.Vector2(18, 112),
    new THREE.Vector2(68, 126),
    new THREE.Vector2(118, 98),
    new THREE.Vector2(128, 34),
    new THREE.Vector2(106, -28),
    new THREE.Vector2(116, -86),
    new THREE.Vector2(76, -122),
    new THREE.Vector2(20, -108),
  ];

  const spline3 = new THREE.CatmullRomCurve3(
    controlPts.map((p) => new THREE.Vector3(p.x, 0, p.y)),
    true,
    'centripetal',
  );
  const sampleCount = 200;
  const sampled2D: THREE.Vector2[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const pt = spline3.getPoint(i / sampleCount);
    sampled2D.push(new THREE.Vector2(pt.x, pt.z));
  }

  // 1. Dry Matte Aggregate Asphalt Road Ribbon
  const trackGeo = buildTrackRibbon(sampled2D, -7.2, 7.2, 0.010, 12);
  const trackMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: trackTex.color,
    normalMap: trackTex.normal,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: trackTex.roughness,
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.18,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  trackMesh.name = 'M5_ProvingTrack';
  trackMesh.receiveShadow = true;
  root.add(trackMesh);
  disposableGeos.push(trackGeo);
  disposableMats.push(trackMat);

  // 2. Red & White FIA Motorsport Shoulder Kerbs
  const kerbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: kerbTexture,
    roughness: 0.65,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const leftKerbGeo = buildTrackRibbon(sampled2D, -8.1, -7.2, 0.013, 3.6);
  const rightKerbGeo = buildTrackRibbon(sampled2D, 7.2, 8.1, 0.013, 3.6);
  const leftKerb = new THREE.Mesh(leftKerbGeo, kerbMat);
  const rightKerb = new THREE.Mesh(rightKerbGeo, kerbMat);
  leftKerb.receiveShadow = true;
  rightKerb.receiveShadow = true;
  root.add(leftKerb, rightKerb);
  disposableGeos.push(leftKerbGeo, rightKerbGeo);
  disposableMats.push(kerbMat);

  // 3. Start/Finish Line & Architectural Proving Gantry (pillars have exact OBB colliders!)
  const startLineMat = new THREE.MeshStandardMaterial({
    color: 0xe6ebf2,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const startLineGeo = new THREE.PlaneGeometry(13.8, 0.52);
  const startLine = new THREE.Mesh(startLineGeo, startLineMat);
  startLine.rotation.x = -Math.PI / 2;
  startLine.position.set(0, 0.016, 26.0);
  root.add(startLine);

  const gantryMat = new THREE.MeshStandardMaterial({
    color: 0x1c2028,
    roughness: 0.38,
    metalness: 0.65,
  });
  const gantryGroup = new THREE.Group();
  gantryGroup.position.set(0, 0, 26.0);

  const pillarGeo = new THREE.BoxGeometry(0.42, 5.4, 0.56);
  pillarGeo.translate(0, 2.7, 0);
  const leftPillar = new THREE.Mesh(pillarGeo, gantryMat);
  leftPillar.position.x = -8.7;
  leftPillar.castShadow = true;
  const rightPillar = new THREE.Mesh(pillarGeo, gantryMat);
  rightPillar.position.x = 8.7;
  rightPillar.castShadow = true;
  const crossBeamGeo = new THREE.BoxGeometry(17.8, 0.62, 0.64);
  const crossBeam = new THREE.Mesh(crossBeamGeo, gantryMat);
  crossBeam.position.set(0, 5.45, 0);

  const stripeGeo = new THREE.BoxGeometry(2.6, 0.14, 0.68);
  const stripeBlue1Mat = new THREE.MeshBasicMaterial({ color: 0x009ada });
  const stripeBlue2Mat = new THREE.MeshBasicMaterial({ color: 0x162d6c });
  const stripeRedMat = new THREE.MeshBasicMaterial({ color: 0xe22718 });
  const stripeBlue1 = new THREE.Mesh(stripeGeo, stripeBlue1Mat);
  stripeBlue1.position.set(-2.6, 5.45, 0);
  const stripeBlue2 = new THREE.Mesh(stripeGeo, stripeBlue2Mat);
  stripeBlue2.position.set(0, 5.45, 0);
  const stripeRed = new THREE.Mesh(stripeGeo, stripeRedMat);
  stripeRed.position.set(2.6, 5.45, 0);

  gantryGroup.add(leftPillar, rightPillar, crossBeam, stripeBlue1, stripeBlue2, stripeRed);
  root.add(gantryGroup);
  disposableGeos.push(startLineGeo, pillarGeo, crossBeamGeo, stripeGeo);
  disposableMats.push(startLineMat, gantryMat, stripeBlue1Mat, stripeBlue2Mat, stripeRedMat);

  colliders.push(
    {
      id: 'gantry_pillar_left',
      kind: 'obb',
      x: -8.7,
      z: 26.0,
      halfW: 0.24,
      halfL: 0.30,
      yaw: 0,
      material: 'metal',
      envGroup: 'always',
    },
    {
      id: 'gantry_pillar_right',
      kind: 'obb',
      x: 8.7,
      z: 26.0,
      halfW: 0.24,
      halfL: 0.30,
      yaw: 0,
      material: 'metal',
      envGroup: 'always',
    },
  );

  // 4. Instanced Trackside Distance Bollards (with exact roadside circle colliders)
  const bollardCount = 48;
  const bollardGeo = new THREE.CylinderGeometry(0.08, 0.10, 0.88, 10);
  bollardGeo.translate(0, 0.44, 0);
  const bollardMat = new THREE.MeshStandardMaterial({
    color: 0x20242c,
    roughness: 0.45,
    metalness: 0.38,
  });
  const bollardCapGeo = new THREE.CylinderGeometry(0.084, 0.084, 0.13, 10);
  bollardCapGeo.translate(0, 0.76, 0);
  const bollardCapMat = new THREE.MeshStandardMaterial({
    color: 0xe2eaf4,
    emissive: 0x3b82f6,
    emissiveIntensity: 0.35,
    roughness: 0.25,
  });

  const bollards = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardCount);
  const bollardCaps = new THREE.InstancedMesh(bollardCapGeo, bollardCapMat, bollardCount);
  bollards.receiveShadow = true;

  const dummy = new THREE.Object3D();
  let bIdx = 0;
  for (let i = 0; i < sampleCount && bIdx < bollardCount; i += 4) {
    const curr = sampled2D[i];
    const next = sampled2D[(i + 1) % sampleCount];
    if (curr.length() < 22) continue;

    const tangent = new THREE.Vector2().subVectors(next, curr).normalize();
    const normal = new THREE.Vector2(-tangent.y, tangent.x);
    const side = i % 8 === 0 ? 1 : -1;
    const px = curr.x + normal.x * side * 9.8;
    const pz = curr.y + normal.y * side * 9.8;

    dummy.position.set(px, 0, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bollards.setMatrixAt(bIdx, dummy.matrix);
    bollardCaps.setMatrixAt(bIdx, dummy.matrix);

    colliders.push({
      id: `bollard_${bIdx}`,
      kind: 'circle',
      x: px,
      z: pz,
      radius: 0.14,
      material: 'metal',
      envGroup: 'always',
    });
    bIdx++;
  }
  bollards.count = bIdx;
  bollardCaps.count = bIdx;
  bollards.instanceMatrix.needsUpdate = true;
  bollardCaps.instanceMatrix.needsUpdate = true;
  bollards.computeBoundingSphere();
  bollardCaps.computeBoundingSphere();
  root.add(bollards, bollardCaps);
  disposableGeos.push(bollardGeo, bollardCapGeo);
  disposableMats.push(bollardMat, bollardCapMat);

  // Outdoor Environment Group (hidden in studio cyclorama mode, active in Coastal/Dusk)
  const outdoorGroup = new THREE.Group();
  outdoorGroup.name = 'M5_OutdoorEnvironmentProps';
  root.add(outdoorGroup);

  // 5. Mediterranean Cypress Trees (perimeter + trackside clusters, with exact TRUNK circle colliders)
  const maxTrees = 56;
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.9, 8);
  trunkGeo.translate(0, 0.95, 0);
  const tier1Geo = new THREE.SphereGeometry(1.25, 10, 8);
  tier1Geo.scale(0.82, 1.85, 0.82);
  tier1Geo.translate(0, 3.1, 0);
  const tier2Geo = new THREE.SphereGeometry(0.95, 10, 8);
  tier2Geo.scale(0.76, 1.8, 0.76);
  tier2Geo.translate(0, 5.2, 0);
  const tier3Geo = new THREE.SphereGeometry(0.58, 8, 7);
  tier3Geo.scale(0.72, 1.75, 0.72);
  tier3Geo.translate(0, 6.9, 0);

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3f35, roughness: 0.92 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x324d3b, roughness: 0.86 });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
  const tier1 = new THREE.InstancedMesh(tier1Geo, crownMat, maxTrees);
  const tier2 = new THREE.InstancedMesh(tier2Geo, crownMat, maxTrees);
  const tier3 = new THREE.InstancedMesh(tier3Geo, crownMat, maxTrees);
  const colorTmp = new THREE.Color();

  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let tIdx = 0;
  const addTree = (tx: number, tz: number, sc: number, rotY: number, hScale: number) => {
    if (tIdx >= maxTrees) return;
    dummy.position.set(tx, 0, tz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(sc, sc * hScale, sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(tIdx, dummy.matrix);
    tier1.setMatrixAt(tIdx, dummy.matrix);
    tier2.setMatrixAt(tIdx, dummy.matrix);
    tier3.setMatrixAt(tIdx, dummy.matrix);

    colorTmp.setHSL(0.36 + (rand() - 0.5) * 0.04, 0.24, 0.22 + rand() * 0.07);
    tier1.setColorAt(tIdx, colorTmp);
    tier2.setColorAt(tIdx, colorTmp);
    tier3.setColorAt(tIdx, colorTmp);

    colliders.push({
      id: `tree_${tIdx}`,
      kind: 'circle',
      x: tx,
      z: tz,
      radius: 0.26 * sc,
      material: 'wood',
      envGroup: 'outdoor',
    });
    tIdx++;
  };

  // Dedicated reachable trackside cypress trees off the straight & turns (clear of initial hero sightlines)
  const tracksideTrees: Array<[number, number, number]> = [
    [-12.6, 40.5, 1.08],
    [13.4, 54.0, 1.12],
    [-14.2, 74.0, 1.05],
    [34.0, 94.0, 1.15],
    [82.0, 102.0, 1.10],
    [104.0, 56.0, 1.06],
    [92.0, -48.0, 1.14],
    [54.0, -96.0, 1.08],
  ];
  for (const [tx, tz, sc] of tracksideTrees) {
    addTree(tx, tz, sc, rand() * Math.PI * 2, 1.02);
  }

  for (let attempt = 0; attempt < 260 && tIdx < maxTrees; attempt++) {
    const angle = (attempt / 260) * Math.PI * 2 + rand() * 0.22;
    const r = 64 + rand() * 115;
    const tx = 52 + Math.cos(angle) * r;
    const tz = Math.sin(angle) * r;

    if (Math.hypot(tx, tz) < 58) continue;
    let tooCloseToRoad = false;
    for (let s = 0; s < sampleCount; s += 3) {
      if (Math.hypot(tx - sampled2D[s].x, tz - sampled2D[s].y) < 17.0) {
        tooCloseToRoad = true;
        break;
      }
    }
    if (tooCloseToRoad) continue;

    const sc = 0.85 + rand() * 0.4;
    addTree(tx, tz, sc, rand() * Math.PI * 2, 0.9 + rand() * 0.22);
  }
  for (const im of [trunks, tier1, tier2, tier3]) {
    im.count = tIdx;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
  }
  outdoorGroup.add(trunks, tier1, tier2, tier3);
  disposableGeos.push(trunkGeo, tier1Geo, tier2Geo, tier3Geo);
  disposableMats.push(trunkMat, crownMat);

  // 6. Sculpted Natural Rocks & Boulders (with exact circle footprints)
  const rockGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const rockPos = rockGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rockPos.count; i++) {
    const vx = rockPos.getX(i);
    const vy = rockPos.getY(i);
    const vz = rockPos.getZ(i);
    const n = 0.84 + 0.22 * Math.sin(vx * 3.7 + vz * 2.9) * Math.cos(vy * 3.1);
    rockPos.setXYZ(i, vx * n, Math.max(-0.25, vy * n * 0.72), vz * n);
  }
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x76746e,
    roughness: 0.92,
    metalness: 0.04,
  });

  const rockSpecs: Array<[number, number, number]> = [
    [-14.8, 34.5, 1.15],
    [13.6, 39.0, 1.05],
    [-16.2, 66.0, 1.42],
    [32.0, 134.0, 1.55],
    [52.0, 138.0, 1.28],
    [136.0, 56.0, 1.48],
    [140.0, 18.0, 1.35],
    [132.0, -68.0, 1.52],
    [94.0, -128.0, 1.45],
    [32.0, -124.0, 1.25],
    [-22.0, -76.0, 1.38],
    [54.0, 18.0, 1.22],
  ];
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockSpecs.length);
  rockInst.castShadow = true;
  rockInst.receiveShadow = true;
  rockSpecs.forEach(([rx, rz, rScale], idx) => {
    dummy.position.set(rx, rScale * 0.34, rz);
    dummy.rotation.set(rand() * 0.25, rand() * Math.PI * 2, rand() * 0.25);
    dummy.scale.set(rScale, rScale * 0.82, rScale * 1.08);
    dummy.updateMatrix();
    rockInst.setMatrixAt(idx, dummy.matrix);
    colorTmp.setHSL(0.08, 0.06, 0.38 + rand() * 0.14);
    rockInst.setColorAt(idx, colorTmp);

    colliders.push({
      id: `rock_${idx}`,
      kind: 'circle',
      x: rx,
      z: rz,
      radius: rScale * 0.92,
      material: 'stone',
      envGroup: 'outdoor',
    });
  });
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  outdoorGroup.add(rockInst);
  disposableGeos.push(rockGeo);
  disposableMats.push(rockMat);

  // 7. FIA Motorsport Concrete Jersey Barriers & Steel Guardrails along outer curve shoulders
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xa7abb2,
    roughness: 0.90,
    metalness: 0.05,
  });
  const railSteelMat = new THREE.MeshStandardMaterial({
    color: 0x8e96a0,
    roughness: 0.42,
    metalness: 0.72,
  });

  // Composite Jersey Barrier + Armco Guardrail segment mesh geometry
  const barrierBaseGeo = new THREE.BoxGeometry(0.62, 0.88, 7.6);
  barrierBaseGeo.translate(0, 0.44, 0);
  const railBeamGeo = new THREE.BoxGeometry(0.14, 0.26, 7.6);
  railBeamGeo.translate(0, 0.68, 0);

  const barrierPlacements: Array<[number, number, number]> = [
    // East straightaway wall outside road
    [138.0, 52.0, 0.05],
    [138.6, 44.0, 0.02],
    [138.8, 36.0, -0.02],
    [138.4, 28.0, -0.08],
    [137.2, 20.0, -0.14],
    // Turn 1 outer safety barrier wall (north bend)
    [8.0, 122.0, 1.15],
    [16.0, 125.6, 1.32],
    [24.2, 128.4, 1.44],
    [32.5, 130.8, 1.52],
    [40.8, 132.4, 1.58],
    // Trackside right-hand chicane test barrier just ahead of start straight
    [11.4, 42.0, 0.02],
    [11.4, 50.0, 0.02],
  ];

  const barrierMesh = new THREE.InstancedMesh(barrierBaseGeo, concreteMat, barrierPlacements.length);
  const railMesh = new THREE.InstancedMesh(railBeamGeo, railSteelMat, barrierPlacements.length);
  barrierMesh.castShadow = true;
  barrierMesh.receiveShadow = true;

  barrierPlacements.forEach(([bx, bz, yaw], idx) => {
    dummy.position.set(bx, 0, bz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    barrierMesh.setMatrixAt(idx, dummy.matrix);
    railMesh.setMatrixAt(idx, dummy.matrix);

    colliders.push({
      id: `barrier_${idx}`,
      kind: 'obb',
      x: bx,
      z: bz,
      halfW: 0.34,
      halfL: 3.82,
      yaw,
      material: 'barrier',
      envGroup: 'always',
    });
  });
  barrierMesh.instanceMatrix.needsUpdate = true;
  railMesh.instanceMatrix.needsUpdate = true;
  barrierMesh.computeBoundingSphere();
  railMesh.computeBoundingSphere();
  root.add(barrierMesh, railMesh);
  disposableGeos.push(barrierBaseGeo, railBeamGeo);
  disposableMats.push(concreteMat, railSteelMat);

  // 8. Perimeter Safety Fence along Paddock Outer Line (x = -34, z = 26..90)
  const fenceGroup = new THREE.Group();
  const postGeo = new THREE.CylinderGeometry(0.055, 0.055, 2.2, 8);
  postGeo.translate(0, 1.1, 0);
  const meshPanelGeo = new THREE.BoxGeometry(0.06, 1.9, 7.8);
  meshPanelGeo.translate(0, 1.05, 0);
  const fenceWireMat = new THREE.MeshStandardMaterial({
    color: 0x5c6470,
    roughness: 0.55,
    metalness: 0.62,
    transparent: true,
    opacity: 0.72,
  });
  for (let i = 0; i < 8; i++) {
    const fz = 30 + i * 8;
    const fx = -35.5;
    const post = new THREE.Mesh(postGeo, railSteelMat);
    post.position.set(fx, 0, fz - 3.9);
    const panel = new THREE.Mesh(meshPanelGeo, fenceWireMat);
    panel.position.set(fx, 0, fz);
    fenceGroup.add(post, panel);

    colliders.push({
      id: `fence_${i}`,
      kind: 'obb',
      x: fx,
      z: fz,
      halfW: 0.14,
      halfL: 3.95,
      yaw: 0,
      material: 'metal',
      envGroup: 'outdoor',
    });
  }
  outdoorGroup.add(fenceGroup);
  disposableGeos.push(postGeo, meshPanelGeo);
  disposableMats.push(fenceWireMat);

  // 9. Motorsport Telemetry Pavilion Building & Flanking Retaining Walls (NW Paddock x = -27, z = 62)
  const buildingGroup = new THREE.Group();
  buildingGroup.position.set(-27.5, 0, 62.0);
  const bWallMat = new THREE.MeshStandardMaterial({ color: 0x262b34, roughness: 0.76, metalness: 0.18 });
  const bRoofMat = new THREE.MeshStandardMaterial({ color: 0x171a21, roughness: 0.48, metalness: 0.55 });
  const bGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x182636, roughness: 0.12, metalness: 0.25, clearcoat: 0.75 });

  const plinthGeo = new THREE.BoxGeometry(10.6, 0.26, 20.6);
  const plinth = new THREE.Mesh(plinthGeo, concreteMat);
  plinth.position.y = 0.13;
  plinth.receiveShadow = true;

  const mainHallGeo = new THREE.BoxGeometry(8.8, 4.8, 18.4);
  const mainHall = new THREE.Mesh(mainHallGeo, bWallMat);
  mainHall.position.set(-0.5, 2.66, 0);
  mainHall.castShadow = true;
  mainHall.receiveShadow = true;

  const windowBandGeo = new THREE.BoxGeometry(0.18, 1.85, 14.8);
  const windowBand = new THREE.Mesh(windowBandGeo, bGlassMat);
  windowBand.position.set(3.92, 3.05, 0);

  const roofOverhangGeo = new THREE.BoxGeometry(11.4, 0.34, 21.2);
  const roofOverhang = new THREE.Mesh(roofOverhangGeo, bRoofMat);
  roofOverhang.position.set(0.3, 5.22, 0);
  roofOverhang.castShadow = true;

  buildingGroup.add(plinth, mainHall, windowBand, roofOverhang);
  outdoorGroup.add(buildingGroup);
  disposableGeos.push(plinthGeo, mainHallGeo, windowBandGeo, roofOverhangGeo);
  disposableMats.push(bWallMat, bRoofMat, bGlassMat);

  colliders.push({
    id: 'paddock_building',
    kind: 'obb',
    x: -27.5,
    z: 62.0,
    halfW: 5.3,
    halfL: 10.3,
    yaw: 0,
    material: 'building',
    envGroup: 'outdoor',
  });

  // Twin concrete retaining walls flanking the paddock entrance (at x = -21, z = 44 & z = 80)
  const wallGeo = new THREE.BoxGeometry(6.8, 1.35, 0.68);
  wallGeo.translate(0, 0.675, 0);
  for (const [idx, wz] of [
    [0, 44.0],
    [1, 80.0],
  ] as Array<[number, number]>) {
    const wMesh = new THREE.Mesh(wallGeo, concreteMat);
    wMesh.position.set(-21.2, 0, wz);
    wMesh.castShadow = true;
    wMesh.receiveShadow = true;
    outdoorGroup.add(wMesh);

    colliders.push({
      id: `paddock_wall_${idx}`,
      kind: 'obb',
      x: -21.2,
      z: wz,
      halfW: 3.4,
      halfL: 0.36,
      yaw: 0,
      material: 'building',
      envGroup: 'outdoor',
    });
  }
  disposableGeos.push(wallGeo);

  // 10. Red/White FIA Apex Tire Stacks (high-cushion rubber obstacle collisions)
  const tireStackRedMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.84 });
  const tireStackWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.80 });
  const stackRingGeo = new THREE.TorusGeometry(0.36, 0.16, 10, 20);
  stackRingGeo.rotateX(Math.PI / 2);

  const tireStackPositions: Array<[number, number]> = [
    [-11.8, 30.0],
    [11.8, 30.0],
    [10.2, 106.0],
    [124.0, 82.0],
    [116.0, -78.0],
  ];
  tireStackPositions.forEach(([sx, sz], idx) => {
    const stack = new THREE.Group();
    stack.position.set(sx, 0, sz);
    for (let layer = 0; layer < 4; layer++) {
      const ring = new THREE.Mesh(
        stackRingGeo,
        layer % 2 === 0 ? tireStackRedMat : tireStackWhiteMat,
      );
      ring.position.y = 0.16 + layer * 0.28;
      ring.castShadow = true;
      stack.add(ring);
    }
    root.add(stack);

    colliders.push({
      id: `tire_stack_${idx}`,
      kind: 'circle',
      x: sx,
      z: sz,
      radius: 0.56,
      material: 'rubber',
      envGroup: 'always',
    });
  });
  disposableGeos.push(stackRingGeo);
  disposableMats.push(tireStackRedMat, tireStackWhiteMat);

  // 11. 3 Composite Ambient Circuit Vehicles with Real Dynamic Impulse Response
  const carConfigs: Array<{
    id: string;
    x: number;
    z: number;
    heading: number;
    color: number;
    cruise: boolean;
  }> = [
    // Paddock car right ahead/left past the start gantry for immediate vehicle-to-vehicle testing
    { id: 'ambient_car_paddock', x: -12.8, z: 48.0, heading: 0.08, color: 0x991b1b, cruise: false },
    // Sector 2 circuit coupe
    { id: 'ambient_car_sector2', x: 58.0, z: 121.0, heading: 1.48, color: 0x1d4ed8, cruise: false },
    // East backstretch obsidian pace sedan
    { id: 'ambient_car_backstretch', x: 123.5, z: 24.0, heading: 3.05, color: 0x1f2937, cruise: false },
  ];

  carConfigs.forEach((cfg, idx) => {
    const vis = createAmbientCircuitCar(cfg.color, disposableGeos, disposableMats);
    vis.initX = cfg.x;
    vis.initZ = cfg.z;
    vis.initHeading = cfg.heading;
    vis.root.position.set(cfg.x, 0, cfg.z);
    vis.root.rotation.y = cfg.heading;
    outdoorGroup.add(vis.root);
    dynamicVisuals.push(vis);

    const state: DynamicVehicleState = {
      id: cfg.id,
      x: cfg.x,
      z: cfg.z,
      vx: 0,
      vz: 0,
      heading: cfg.heading,
      angularVel: 0,
      pitch: 0,
      roll: 0,
      halfW: 0.92,
      halfL: 2.34,
      mass: 1680,
      isCruising: cfg.cruise,
      stunTimer: 0,
    };
    dynamicVehicles.push(state);

    colliders.push({
      id: cfg.id,
      kind: 'obb',
      x: cfg.x,
      z: cfg.z,
      halfW: state.halfW,
      halfL: state.halfL,
      yaw: cfg.heading,
      material: 'vehicle',
      envGroup: 'outdoor',
      dynamicIndex: idx,
      mass: state.mass,
    });
  });

  let outdoorVisible = true;

  const updateDynamicVehicles = (dt: number) => {
    for (let i = 0; i < dynamicVehicles.length; i++) {
      const dv = dynamicVehicles[i];
      const vis = dynamicVisuals[i];
      if (!outdoorVisible) continue;

      if (dv.stunTimer > 0) {
        dv.stunTimer = Math.max(0, dv.stunTimer - dt);
      }

      // Rolling/sliding friction & angular damping after impact
      const damp = Math.exp(-3.4 * dt);
      dv.vx *= damp;
      dv.vz *= damp;
      dv.angularVel *= Math.exp(-5.0 * dt);
      dv.pitch *= Math.exp(-7.5 * dt);
      dv.roll *= Math.exp(-7.5 * dt);

      if (Math.hypot(dv.vx, dv.vz) < 0.03) {
        dv.vx = 0;
        dv.vz = 0;
      }
      if (Math.abs(dv.angularVel) < 0.005) {
        dv.angularVel = 0;
      }

      dv.x += dv.vx * dt;
      dv.z += dv.vz * dt;
      dv.heading += dv.angularVel * dt;

      // Soft proving ground boundary
      const dist = Math.hypot(dv.x, dv.z);
      if (dist > 192) {
        const sc = 192 / dist;
        dv.x *= sc;
        dv.z *= sc;
        dv.vx *= -0.25;
        dv.vz *= -0.25;
      }

      vis.root.position.set(dv.x, 0, dv.z);
      vis.root.rotation.y = dv.heading;
      vis.chassis.rotation.x = dv.pitch;
      vis.chassis.rotation.z = dv.roll;

      const fwdSpeed = dv.vx * Math.sin(dv.heading) + dv.vz * Math.cos(dv.heading);
      if (Math.abs(fwdSpeed) > 0.05) {
        const spinDelta = (fwdSpeed * dt) / 0.34;
        for (const w of vis.wheels) {
          w.rotation.x += spinDelta;
        }
      }
    }
  };

  const resetDynamicVehicles = () => {
    for (let i = 0; i < dynamicVehicles.length; i++) {
      const dv = dynamicVehicles[i];
      const vis = dynamicVisuals[i];
      dv.x = vis.initX;
      dv.z = vis.initZ;
      dv.vx = 0;
      dv.vz = 0;
      dv.heading = vis.initHeading;
      dv.angularVel = 0;
      dv.pitch = 0;
      dv.roll = 0;
      dv.stunTimer = 0;
      vis.root.position.set(dv.x, 0, dv.z);
      vis.root.rotation.y = dv.heading;
      vis.chassis.rotation.set(0, 0, 0);
    }
  };

  const applyEnvironment = (envId: EnvironmentPresetId) => {
    if (envId === 'studio') {
      trackMat.color.set('#444c59');
      trackMat.roughness = 0.86;
      trackMat.envMapIntensity = 0.36;
      kerbMat.color.set('#8f9eb0');
      kerbMat.roughness = 0.78;
      outdoorVisible = false;
      outdoorGroup.visible = false;
      bollardCapMat.emissive.set('#38bdf8');
      bollardCapMat.emissiveIntensity = 0.85;
    } else if (envId === 'dusk') {
      trackMat.color.set('#969aa3');
      trackMat.roughness = 0.96;
      trackMat.envMapIntensity = 0.24;
      kerbMat.color.set('#d2c2b6');
      kerbMat.roughness = 0.84;
      outdoorVisible = true;
      outdoorGroup.visible = true;
      bollardCapMat.emissive.set('#fb923c');
      bollardCapMat.emissiveIntensity = 1.0;
    } else {
      trackMat.color.set('#c4c9d1');
      trackMat.roughness = 1.0;
      trackMat.envMapIntensity = 0.22;
      kerbMat.color.set('#e8ecf1');
      kerbMat.roughness = 0.84;
      outdoorVisible = true;
      outdoorGroup.visible = true;
      bollardCapMat.emissive.set('#38bdf8');
      bollardCapMat.emissiveIntensity = 0.26;
    }
    trackMat.needsUpdate = true;
    kerbMat.needsUpdate = true;
  };

  return {
    root,
    colliders,
    dynamicVehicles,
    isOutdoorActive: () => outdoorVisible,
    updateDynamicVehicles,
    resetDynamicVehicles,
    applyEnvironment,
    dispose: () => {
      trackTex.color.dispose();
      trackTex.normal.dispose();
      trackTex.roughness.dispose();
      kerbTexture.dispose();
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
    },
  };
}
