import * as THREE from 'three';
import { evaluateBodyStation } from './m5GeometryMath';
import {
  evalCabinSideSurface,
  FRONT_DOOR_HINGE_Z,
  FRONT_DOOR_REAR_Z,
} from './m5BodyBuilder';
import { M5MaterialLibrary } from './m5Materials';

function buildFlushPillarStrip(
  zCenter: number,
  halfWidthZ: number,
  zTopTilt: number,
  side: number,
  proudOffset = 0.0025,
): THREE.BufferGeometry {
  const vSteps = 8;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= vSteps; i++) {
    const s = 0.02 + (i / vSteps) * 0.94;
    const z = zCenter + s * zTopTilt;
    const [xSurf, ySurf] = evalCabinSideSurface(z, s);
    positions.push((xSurf + proudOffset) * side, ySurf, z - halfWidthZ);
    positions.push((xSurf + proudOffset) * side, ySurf, z + halfWidthZ);
  }

  for (let i = 0; i < vSteps; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    if (side === 1) {
      indices.push(a, c, b, c, d, b);
    } else {
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildCabinTrimRibbon(
  samples: Array<{ z: number; s: number }>,
  halfWidthS: number,
  side: number,
  proudOffset = 0.0028,
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const { z, s } = samples[i];
    const [x0, y0] = evalCabinSideSurface(z, Math.max(0, s - halfWidthS));
    const [x1, y1] = evalCabinSideSurface(z, Math.min(1, s + halfWidthS));
    positions.push((x0 + proudOffset) * side, y0, z);
    positions.push((x1 + proudOffset) * side, y1, z);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    if (side === 1) {
      indices.push(a, b, c, c, b, d);
    } else {
      indices.push(a, c, b, c, d, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a sculpted aerodynamic twin-stalk wing mirror with solid housing and flush recessed mirror glass.
 */
function buildSculptedM5Mirror(side: number, materials: M5MaterialLibrary): THREE.Group {
  const mirrorGroup = new THREE.Group();
  mirrorGroup.name = side === 1 ? 'M5_Mirror_L' : 'M5_Mirror_R';

  // Sculpted aerodynamic teardrop sail base seated flush against A-pillar corner
  const sailShape = new THREE.Shape();
  sailShape.moveTo(-0.072, -0.028);
  sailShape.quadraticCurveTo(0.0, -0.036, 0.072, -0.016);
  sailShape.quadraticCurveTo(0.068, 0.026, 0.012, 0.038);
  sailShape.quadraticCurveTo(-0.056, 0.034, -0.072, -0.028);
  const sailGeo = new THREE.ExtrudeGeometry(sailShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 3,
  });
  sailGeo.rotateY(Math.PI / 2);
  sailGeo.translate(-0.013, 0, 0);
  const baseMesh = new THREE.Mesh(sailGeo, materials.glossBlack);
  baseMesh.castShadow = true;
  mirrorGroup.add(baseMesh);

  const lowerArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.105, 0.020, 0.042),
    materials.matteBlackPlastic,
  );
  lowerArm.position.set(0.058 * side, -0.014, -0.010);
  lowerArm.rotation.z = side * 0.14;
  mirrorGroup.add(lowerArm);

  const hookPts = [
    new THREE.Vector3(0.008 * side, 0.040, 0.012),
    new THREE.Vector3(0.060 * side, 0.050, 0.006),
    new THREE.Vector3(0.112 * side, 0.044, -0.004),
  ];
  const hookMesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hookPts), 14, 0.011, 8, false),
    materials.glossBlack,
  );
  hookMesh.castShadow = true;
  mirrorGroup.add(hookMesh);

  const housingShape = new THREE.Shape();
  const hw = 0.095;
  const hh = 0.048;
  housingShape.moveTo(-hw * 0.85, -hh);
  housingShape.quadraticCurveTo(hw * 0.65, -hh * 1.05, hw, -hh * 0.35);
  housingShape.quadraticCurveTo(hw * 1.04, hh * 0.72, hw * 0.55, hh);
  housingShape.quadraticCurveTo(-hw * 0.55, hh * 1.02, -hw, hh * 0.40);
  housingShape.quadraticCurveTo(-hw * 1.04, -hh * 0.70, -hw * 0.85, -hh);

  const housingGeo = new THREE.ExtrudeGeometry(housingShape, {
    depth: 0.072,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.012,
    bevelSegments: 4,
  });
  housingGeo.translate(0, 0, -0.036);

  const housingHolder = new THREE.Group();
  housingHolder.position.set(0.142 * side, 0.014, -0.006);
  housingHolder.rotation.y = side * -0.18;

  const housingMesh = new THREE.Mesh(housingGeo, materials.glossBlack);
  housingMesh.castShadow = true;
  housingHolder.add(housingMesh);

  const bezelShape = new THREE.Shape();
  const bw = 0.088;
  const bh = 0.044;
  bezelShape.moveTo(-bw * 0.85, -bh);
  bezelShape.quadraticCurveTo(bw * 0.65, -bh * 1.04, bw, -bh * 0.34);
  bezelShape.quadraticCurveTo(bw * 1.02, bh * 0.72, bw * 0.54, bh);
  bezelShape.quadraticCurveTo(-bw * 0.55, bh * 1.0, -bw, bh * 0.38);
  bezelShape.quadraticCurveTo(-bw * 1.02, -bh * 0.70, -bw * 0.85, -bh);

  const mirrorLensGeo = new THREE.ShapeGeometry(bezelShape, 10);
  const mirrorLens = new THREE.Mesh(mirrorLensGeo, materials.mirrorGlass);
  mirrorLens.rotation.y = Math.PI;
  mirrorLens.position.set(0, 0, -0.055);
  housingHolder.add(mirrorLens);

  const ledStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.115, 0.006, 0.008),
    materials.turnSignalAccent,
  );
  ledStrip.position.set(0.005 * side, -0.002, 0.054);
  housingHolder.add(ledStrip);

  mirrorGroup.add(housingHolder);
  mirrorGroup.position.set(0.844 * side, 0.996, 0.642);
  return mirrorGroup;
}

/**
 * Build exterior side details, attaching front door mirrors, front door handles, and front door
 * weatherstrip trim directly to the articulated left/right front door content groups!
 */
export function buildM5ExteriorDetails(
  materials: M5MaterialLibrary,
  leftDoorContent?: THREE.Group,
  rightDoorContent?: THREE.Group,
): THREE.Group {
  const details = new THREE.Group();
  details.name = 'M5_ExteriorDetails';

  const tagDoorInteractive = (obj: THREE.Object3D, side: number) => {
    const tag = side === 1 ? 'doorLeft' : 'doorRight';
    obj.userData.interactiveType = tag;
    obj.traverse((child) => {
      child.userData.interactiveType = tag;
    });
  };

  for (const side of [1, -1]) {
    const doorContainer =
      side === 1 ? (leftDoorContent ?? details) : (rightDoorContent ?? details);

    // 1. FLUSH FRONT FENDER SIDE GILLS (on fixed front fender z = 0.90..1.07)
    const gillZBack = 0.90;
    const gillZFront = 1.07;
    const stBack = evaluateBodyStation(gillZBack);
    const stFront = evaluateBodyStation(gillZFront);
    const yMid = (stBack.creaseY + stFront.creaseY) * 0.5 - 0.018;

    const vPos = new Float32Array([
      (stBack.creaseX + 0.002) * side, yMid - 0.005, gillZBack + 0.012,
      (stFront.creaseX + 0.002) * side, yMid - 0.022, gillZFront - 0.012,
      (stFront.creaseX + 0.002) * side, yMid + 0.012, gillZFront - 0.026,
      (stBack.creaseX + 0.002) * side, yMid + 0.013, gillZBack + 0.014,
    ]);
    const vIdx = side === 1 ? [0, 3, 1, 3, 2, 1] : [0, 1, 3, 3, 1, 2];
    const ventGeo = new THREE.BufferGeometry();
    ventGeo.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
    ventGeo.setIndex(vIdx);
    ventGeo.computeVertexNormals();
    details.add(new THREE.Mesh(ventGeo, materials.panelGapDark));

    const boomPts = [
      new THREE.Vector3((stBack.creaseX + 0.006) * side, yMid + 0.013, gillZBack + 0.01),
      new THREE.Vector3(((stBack.creaseX + stFront.creaseX) * 0.5 + 0.009) * side, yMid + 0.011, (gillZBack + gillZFront) * 0.5 + 0.016),
      new THREE.Vector3((stFront.creaseX + 0.005) * side, yMid - 0.023, gillZFront - 0.008),
    ];
    const boomMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(boomPts), 14, 0.0078, 8, false),
      materials.glossBlack,
    );
    boomMesh.castShadow = true;
    details.add(boomMesh);

    const miniBadge = new THREE.Mesh(
      new THREE.PlaneGeometry(0.042, 0.014),
      materials.m5GrilleBadge,
    );
    miniBadge.position.set(
      ((stBack.creaseX + stFront.creaseX) * 0.5 + 0.017) * side,
      yMid + 0.012,
      (gillZBack + gillZFront) * 0.5 - 0.005,
    );
    miniBadge.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
    details.add(miniBadge);

    // 2. SCULPTED AERODYNAMIC TWIN-STALK WING MIRRORS (mounted on front door corner z = 0.642!)
    const mirror = buildSculptedM5Mirror(side, materials);
    tagDoorInteractive(mirror, side);
    doorContainer.add(mirror);

    // 3. FLUSH SCULPTED BODY-COLORED DOOR HANDLES (front handle on articulated door, rear handle on body)
    for (const hz of [0.06, -0.84]) {
      const hSt = evaluateBodyStation(hz);
      const handleGroup = new THREE.Group();

      const pocket = new THREE.Mesh(
        new THREE.BoxGeometry(0.010, 0.028, 0.144),
        materials.panelGapDark,
      );
      pocket.position.set(-0.001 * side, 0, 0);
      handleGroup.add(pocket);

      const gripPts = [
        new THREE.Vector3(0.001 * side, 0, -0.070),
        new THREE.Vector3(0.019 * side, 0, -0.038),
        new THREE.Vector3(0.021 * side, 0, 0.038),
        new THREE.Vector3(0.001 * side, 0, 0.070),
      ];
      const gripGeo = new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(gripPts, false, 'centripetal'),
        16,
        0.0115,
        8,
        false,
      );
      gripGeo.scale(0.82, 1.12, 1.0);
      const grip = new THREE.Mesh(gripGeo, materials.bodyPaint);
      grip.castShadow = true;
      handleGroup.add(grip);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.015, 0.023, 0.026),
        materials.bodyPaint,
      );
      cap.position.set(0.006 * side, 0, -0.084);
      handleGroup.add(cap);

      // Subtle machined chrome key-lock / upper handle accent bar
      const chromeTrim = new THREE.Mesh(
        new THREE.BoxGeometry(0.004, 0.004, 0.108),
        materials.chrome,
      );
      chromeTrim.position.set(0.020 * side, 0.010, 0.0);
      handleGroup.add(chromeTrim);

      handleGroup.position.set((hSt.creaseX + 0.001) * side, hSt.creaseY - 0.002, hz);
      if (hz > 0) {
        tagDoorInteractive(handleGroup, side);
        doorContainer.add(handleGroup);
      } else {
        details.add(handleGroup);
      }
    }

    // 4. SHADOWLINE WINDOW SURROUND SPLIT CLEANLY AT B-PILLAR (z = -0.14) SO FRONT DOOR FRAME OPENS WITH DOOR
    const topDloRear: Array<{ z: number; s: number }> = [];
    for (let i = 0; i <= 14; i++) {
      const z = -1.18 + (i / 14) * (FRONT_DOOR_REAR_Z - -1.18);
      topDloRear.push({ z, s: 0.955 });
    }
    details.add(new THREE.Mesh(buildCabinTrimRibbon(topDloRear, 0.030, side, 0.0032), materials.glossBlack));

    const topDloFront: Array<{ z: number; s: number }> = [];
    for (let i = 0; i <= 14; i++) {
      const z = FRONT_DOOR_REAR_Z + (i / 14) * (0.90 - FRONT_DOOR_REAR_Z);
      topDloFront.push({ z, s: 0.955 });
    }
    const frontTopTrim = new THREE.Mesh(
      buildCabinTrimRibbon(topDloFront, 0.030, side, 0.0032),
      materials.glossBlack,
    );
    tagDoorInteractive(frontTopTrim, side);
    doorContainer.add(frontTopTrim);

    // Lower beltline Shadowline weatherstrip split at z = -0.14
    const beltRear: Array<{ z: number; s: number }> = [];
    for (let i = 0; i <= 12; i++) {
      const z = -1.24 + (i / 12) * (FRONT_DOOR_REAR_Z - -1.24);
      beltRear.push({ z, s: 0.025 });
    }
    details.add(new THREE.Mesh(buildCabinTrimRibbon(beltRear, 0.028, side, 0.0032), materials.glossBlack));

    const beltFront: Array<{ z: number; s: number }> = [];
    for (let i = 0; i <= 12; i++) {
      const z = FRONT_DOOR_REAR_Z + (i / 12) * (FRONT_DOOR_HINGE_Z - FRONT_DOOR_REAR_Z);
      beltFront.push({ z, s: 0.025 });
    }
    const frontBeltTrim = new THREE.Mesh(
      buildCabinTrimRibbon(beltFront, 0.028, side, 0.0032),
      materials.glossBlack,
    );
    tagDoorInteractive(frontBeltTrim, side);
    doorContainer.add(frontBeltTrim);

    // Rearquarter C-pillar kink border
    const hkSteps = 16;
    const hkPositions: number[] = [];
    const hkIndices: number[] = [];
    for (let i = 0; i <= hkSteps; i++) {
      const s = 0.02 + (i / hkSteps) * 0.94;
      const zEdge = -1.24 + s * 0.06 - Math.sin(s * Math.PI) * 0.095;
      const [xA, yA] = evalCabinSideSurface(zEdge, s);
      const [xB, yB] = evalCabinSideSurface(zEdge + 0.022, s);
      hkPositions.push((xA + 0.0035) * side, yA, zEdge);
      hkPositions.push((xB + 0.0035) * side, yB, zEdge + 0.022);
    }
    for (let i = 0; i < hkSteps; i++) {
      const a = i * 2;
      const b = i * 2 + 1;
      const c = (i + 1) * 2;
      const d = (i + 1) * 2 + 1;
      if (side === 1) {
        hkIndices.push(a, c, b, c, d, b);
      } else {
        hkIndices.push(a, b, c, c, b, d);
      }
    }
    const hkGeo = new THREE.BufferGeometry();
    hkGeo.setAttribute('position', new THREE.Float32BufferAttribute(hkPositions, 3));
    hkGeo.setIndex(hkIndices);
    hkGeo.computeVertexNormals();
    details.add(new THREE.Mesh(hkGeo, materials.glossBlack));

    // Front door trailing vertical window frame strip (moves with front door) + Rear door B-pillar strip
    const frontDoorFrameStrip = new THREE.Mesh(
      buildFlushPillarStrip(FRONT_DOOR_REAR_Z + 0.021, 0.021, -0.02, side, 0.003),
      materials.glossBlack,
    );
    tagDoorInteractive(frontDoorFrameStrip, side);
    doorContainer.add(frontDoorFrameStrip);

    const rearDoorBStrip = new THREE.Mesh(
      buildFlushPillarStrip(FRONT_DOOR_REAR_Z - 0.021, 0.021, -0.02, side, 0.003),
      materials.glossBlack,
    );
    details.add(rearDoorBStrip);

    // Flush thin rear quarter glass vertical divider bar
    const qDivGeo = buildFlushPillarStrip(-1.00, 0.011, -0.04, side, 0.003);
    details.add(new THREE.Mesh(qDivGeo, materials.glossBlack));
  }

  // 5. FRONT COWL TRIM & TWIN WINDSHIELD WIPERS
  const cowlTrim = new THREE.Mesh(
    new THREE.BoxGeometry(1.40, 0.020, 0.090),
    materials.matteBlackPlastic,
  );
  cowlTrim.position.set(0, 1.002, 0.942);
  cowlTrim.rotation.x = 0.25;
  details.add(cowlTrim);

  for (const [wx, len, rotY] of [
    [-0.22, 0.56, -0.12],
    [0.26, 0.52, -0.18],
  ] as Array<[number, number, number]>) {
    const wiper = new THREE.Mesh(
      new THREE.BoxGeometry(len, 0.012, 0.014),
      materials.matteBlackPlastic,
    );
    wiper.position.set(wx, 1.016, 0.932);
    wiper.rotation.set(0.32, rotY, 0.05);
    details.add(wiper);
  }

  return details;
}
