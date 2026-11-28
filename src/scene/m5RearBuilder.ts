import * as THREE from 'three';
import { bodyRearSurfaceZ, bodySurfaceX, evaluateBodyStation, smoothstep } from './m5GeometryMath';
import { M5MaterialLibrary } from './m5Materials';

/**
 * Helper: Build a smooth curved 3D surface patch from parametric (u, v) -> [x, y, z].
 */
function buildCurvedPatch(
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

/**
 * Build a solid closed perimeter return wall connecting frontProud back INTO the trunk/bumper body
 * so rear taillights, reflectors, and diffuser have crisp factory-stamped edges with zero gaps.
 */
function buildPerimeterReturnSkirt(
  stepsU: number,
  stepsV: number,
  evalSurface: (u: number, v: number, proud: number) => [number, number, number],
  frontProud: number,
  backDepth: number,
  flipWinding: boolean,
): THREE.BufferGeometry {
  const boundaryUV: Array<[number, number]> = [];
  for (let i = 0; i < stepsU; i++) boundaryUV.push([i / stepsU, 0]);
  for (let j = 0; j < stepsV; j++) boundaryUV.push([1, j / stepsV]);
  for (let i = stepsU; i > 0; i--) boundaryUV.push([i / stepsU, 1]);
  for (let j = stepsV; j > 0; j--) boundaryUV.push([0, j / stepsV]);
  boundaryUV.push([0, 0]);

  const n = boundaryUV.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const [u, v] = boundaryUV[i];
    const [fx, fy, fz] = evalSurface(u, v, frontProud);
    const [bx, by, bz] = evalSurface(u, v, backDepth);
    positions.push(fx, fy, fz, bx, by, bz);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    if (flipWinding) {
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

/**
 * Build one solid-recessed wrap-around L-shaped 3D LED Taillight assembly.
 * Parameterized directly in rear-view width X across the trunk and rear fender shoulder
 * (from x=0.258 next to the trunk license plate alcove out to x=0.678 inside the rear haunch,
 * then wrapping forward along the rear quarter panel) so it sits 100% flush inside the body silhouette.
 */
function buildSingleTaillight(side: number, materials: M5MaterialLibrary): THREE.Group {
  const tl = new THREE.Group();
  tl.name = side === 1 ? 'M5_Taillight_R' : 'M5_Taillight_L';

  const evalTl = (u: number, v: number, proud: number): [number, number, number] => {
    const lStep = smoothstep(0.38, 0.64, u);
    const yBot = 0.782 - Math.sin(Math.min(1, u / 0.78) * Math.PI) * 0.007 + u * 0.020;
    const yTop = 0.862 + lStep * 0.064 - Math.max(0, u - 0.78) * 0.035;

    const innerRound = 0.84 + 0.16 * smoothstep(0.0, 0.07, u);
    const outerTaper = 1 - Math.pow(Math.max(0, (u - 0.78) / 0.22), 1.8) * 0.42;
    const yMid = (yBot + yTop) * 0.5;
    const y = yMid + (yBot + v * (yTop - yBot) - yMid) * innerRound * outerTaper;

    // Exact outer corner width at z = -2.285 guarantees 0.000mm continuity between rear face and side wrap!
    const xCorner = bodySurfaceX(-2.285, y);

    if (u <= 0.78) {
      const tRear = u / 0.78;
      const sRear = Math.sin(tRear * Math.PI * 0.5);
      const xInner = 0.256 + (1 - v) * 0.018;
      const xSurf = xInner + sRear * (xCorner - xInner);
      const zSurf = bodyRearSurfaceZ(xSurf, y);

      const angle = 0.06 + tRear * 1.15;
      const nx = Math.sin(angle);
      const nz = -Math.cos(angle);
      return [(xSurf + proud * nx) * side, y, zSurf + proud * nz];
    }

    const tSide = (u - 0.78) / 0.22;
    const zEnd = -2.14 - (1 - v) * 0.025;
    const zSurf = -2.285 + tSide * (zEnd - -2.285);
    const xSurf = bodySurfaceX(zSurf, y);

    const angle = 1.21 + tSide * 0.34;
    const nx = Math.sin(angle);
    const nz = -Math.cos(angle);
    return [(xSurf + proud * nx) * side, y, zSurf + proud * nz];
  };

  // 1. Dark smoked inner taillight cavity housing
  const housingGeo = buildCurvedPatch(32, 10, (u, v) => evalTl(u, v, 0.011), side === 1);
  tl.add(new THREE.Mesh(housingGeo, materials.headlightHousing));

  // 2. Solid 3D Gloss-Black Perimeter Return Bezel Walls sealed deep INTO trunk & quarter panel (-0.045m)
  const skirtGeo = buildPerimeterReturnSkirt(
    32,
    8,
    evalTl,
    0.022,
    -0.045,
    side === -1,
  );
  tl.add(new THREE.Mesh(skirtGeo, materials.glossBlack));

  const zoneKey = side === 1 ? 'taillightL' : 'taillightR';

  // 3. Signature 3D Sculpted Ruby-Red L-Shaped Dual LED Light Blades
  const addLedBlade = (
    uStart: number,
    uEnd: number,
    vInner: number,
    uHookStart: number,
    vOuterHook: number,
    radius: number,
  ) => {
    const pts: THREE.Vector3[] = [];
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const u = uStart + (i / steps) * (uEnd - uStart);
      const hookT = smoothstep(uHookStart, uEnd, u);
      const v = vInner + Math.pow(hookT, 1.25) * (vOuterHook - vInner);
      const [px, py, pz] = evalTl(u, v, 0.017);
      pts.push(new THREE.Vector3(px, py, pz));
    }
    const bladeMesh = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(pts, false, 'centripetal'),
        36,
        radius,
        8,
        false,
      ),
      materials.taillightRedLed,
    );
    bladeMesh.userData.lightZone = zoneKey;
    tl.add(bladeMesh);
  };

  // Primary bold lower L-blade running horizontally and hooking crisply UP at the outer corner
  addLedBlade(0.03, 0.76, 0.24, 0.48, 0.78, 0.0102);
  // Secondary upper L-blade paralleling the lower blade into the upper outer wing
  addLedBlade(0.03, 0.68, 0.56, 0.40, 0.86, 0.0082);

  // 4. Crystal-White Horizontal Reverse / Indicator LED Bar in the inner trunk L-step
  const revPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const u = 0.04 + (i / 10) * 0.34;
    const [px, py, pz] = evalTl(u, 0.82, 0.017);
    revPts.push(new THREE.Vector3(px, py, pz));
  }
  const revMesh = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(revPts, false, 'centripetal'),
      14,
      0.0058,
      6,
      false,
    ),
    materials.taillightReverseLed,
  );
  revMesh.userData.lightZone = zoneKey;
  tl.add(revMesh);

  // 5. Glossy Ruby-Red Curved Outer Polycarbonate Lens Cover flush with return bezel
  const lensGeo = buildCurvedPatch(32, 10, (u, v) => evalTl(u, v, 0.022), side === 1);
  const lensMesh = new THREE.Mesh(lensGeo, materials.taillightLens);
  lensMesh.name = side === 1 ? 'M5_TaillightLens_L' : 'M5_TaillightLens_R';
  lensMesh.renderOrder = 3;
  lensMesh.userData.glassZone = zoneKey;
  tl.add(lensMesh);

  return tl;
}

/**
 * Build one pair of beveled black-chrome quad exhaust outlets seated inside the diffuser exhaust cove.
 */
function buildExhaustPair(side: number, materials: M5MaterialLibrary): THREE.Group {
  const pair = new THREE.Group();

  const outerRadius = 0.048;
  const innerRadius = 0.042;
  const length = 0.17;

  const tipProfile = [
    new THREE.Vector2(innerRadius, -length * 0.5),
    new THREE.Vector2(innerRadius, length * 0.44),
    new THREE.Vector2(outerRadius - 0.002, length * 0.5),
    new THREE.Vector2(outerRadius, length * 0.46),
    new THREE.Vector2(outerRadius, -length * 0.5),
  ];
  const tipGeo = new THREE.LatheGeometry(tipProfile, 28);
  tipGeo.rotateX(Math.PI / 2);

  const boreGeo = new THREE.CylinderGeometry(innerRadius - 0.001, innerRadius - 0.001, 0.10, 22);
  boreGeo.rotateX(Math.PI / 2);

  for (const offset of [-0.055, 0.055]) {
    const tip = new THREE.Mesh(tipGeo, materials.blackChromeExhaust);
    tip.position.set(offset, 0, offset * side * 0.14);
    tip.castShadow = true;
    pair.add(tip);

    const bore = new THREE.Mesh(boreGeo, materials.exhaustInnerSoot);
    bore.position.set(offset, 0, offset * side * 0.14 - 0.02);
    pair.add(bore);
  }

  const zCove = bodyRearSurfaceZ(0.495, 0.295);
  pair.position.set(side * 0.495, 0.296, zCove - 0.016);
  pair.rotation.y = Math.PI - side * 0.11;
  return pair;
}

/**
 * Build the complete rear fascia:
 * - Stepped L-shaped 3D LED taillights framed cleanly inside the rear quarter shoulders
 * - Recessed trapezoidal trunk license plate alcove between the taillights + "AU GT 908" plate
 * - Central Aurelia Winged-A trunk crest + "GT-R" trunk performance badge
 * - Surface-conformed gloss-black ducktail trunk lip spoiler
 * - Sculpted rear bumper upper shelf, recessed horizontal red reflectors, and flush side air outlets
 * - Twin-cove gloss-black rear diffuser with perimeter return wall, 4 aero strakes, and quad exhausts
 */
export function buildM5RearFascia(
  materials: M5MaterialLibrary,
  trunkContent?: THREE.Group,
): THREE.Group {
  const rear = new THREE.Group();
  rear.name = 'M5_RearFascia';

  // 1. Solid-Recessed Stepped L-Shaped 3D LED Taillights
  rear.add(buildSingleTaillight(1, materials));
  rear.add(buildSingleTaillight(-1, materials));

  // 2. Surface-Conformed Gloss-Black Ducktail Airfoil Trunk Lip Spoiler
  const spoilerGeo = buildCurvedPatch(
    28,
    8,
    (u, v) => {
      const t = -1 + u * 2; // -1 left -> +1 right
      const absT = Math.abs(t);
      const x = t * 0.625;
      const zLead = -2.195 - (1 - absT * absT) * 0.055;
      const st = evaluateBodyStation(zLead);
      // Match trunk deck cross-section crown height across width x
      const crownDrop = Math.pow(absT, 1.75) * (st.centerTopY - st.shoulderY) * 0.74;
      // Subtle twin-bubble M-competition dip at center (x = 0)
      const centerNotch = (1 - smoothstep(0.0, 0.35, absT)) * 0.004;
      const yBase = st.centerTopY - crownDrop - centerNotch - 0.002;
      const tipTaper = 1 - Math.pow(absT, 3.2) * 0.55;

      // Smooth airfoil cross-section interpolation from leading edge (v=0) -> gurney kick (v=0.58) -> trailing bottom (v=1)
      const profile: Array<[number, number]> = [
        [0.0, 0.0],
        [-0.015, 0.011],
        [-0.036, 0.022],
        [-0.054, 0.028],
        [-0.058, 0.019],
        [-0.042, 0.004],
        [-0.022, -0.006],
      ];
      const fIdx = v * (profile.length - 1);
      const i0 = Math.min(profile.length - 2, Math.floor(fIdx));
      const frac = fIdx - i0;
      const dz = (profile[i0][0] * (1 - frac) + profile[i0 + 1][0] * frac) * tipTaper;
      const dy = (profile[i0][1] * (1 - frac) + profile[i0 + 1][1] * frac) * tipTaper;

      return [x, yBase + dy, zLead + dz];
    },
    false,
  );
  const spoiler = new THREE.Mesh(spoilerGeo, materials.glossBlack);
  spoiler.name = 'M5_TrunkSpoiler';
  spoiler.castShadow = true;
  spoiler.userData.interactiveType = 'trunk';
  if (trunkContent) {
    trunkContent.add(spoiler);
  } else {
    rear.add(spoiler);
  }

  // 3. Recessed Trapezoidal Trunk License Plate Alcove (seated between inner taillight tips!)
  const evalPlateAlcove = (u: number, v: number, proud: number): [number, number, number] => {
    const t = -1 + u * 2;
    // Trapezoidal contour: wider at upper brow (0.252m half-width), narrower at bottom (0.224m half-width)
    const halfW = 0.224 + v * 0.028;
    const x = t * halfW;
    const y = 0.770 + v * (0.882 - 0.770);
    const zSurf = bodyRearSurfaceZ(x, y);
    return [x, y, zSurf - proud];
  };

  // Dark shadow-catching alcove backing panel on vertical trunk face
  const alcoveBackGeo = buildCurvedPatch(
    18,
    6,
    (u, v) => evalPlateAlcove(u, v, 0.004),
    true,
  );
  rear.add(new THREE.Mesh(alcoveBackGeo, materials.panelGapDark));

  // Crisp upper trunk handle brow strip bridging the inner top edges of both taillights
  const browGeo = buildCurvedPatch(
    18,
    3,
    (u, v) => {
      const t = -1 + u * 2;
      const x = t * 0.258;
      const y = 0.880 + v * 0.013;
      const zSurf = bodyRearSurfaceZ(x, y);
      const proud = 0.004 + (1 - v) * 0.008;
      return [x, y, zSurf - proud];
    },
    true,
  );
  const browMesh = new THREE.Mesh(browGeo, materials.bodyPaint);
  browMesh.castShadow = true;
  rear.add(browMesh);

  // Rear License Plate ("AU GT 908") centered cleanly inside the trunk lid alcove
  const plateY = 0.824;
  const plateZ = bodyRearSurfaceZ(0, plateY);
  const rearPlateHolder = new THREE.Mesh(
    new THREE.BoxGeometry(0.428, 0.094, 0.014),
    materials.glossBlack,
  );
  rearPlateHolder.position.set(0, plateY, plateZ - 0.008);
  rear.add(rearPlateHolder);

  const rearPlateFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.414, 0.084),
    materials.licensePlate,
  );
  rearPlateFace.rotation.y = Math.PI;
  rearPlateFace.position.set(0, plateY, plateZ - 0.016);
  rear.add(rearPlateFace);

  // 4. Rear Aurelia Winged-A Medallion (centered on upper vertical trunk crest above license plate alcove)
  const roundelY = 0.928;
  const roundelZ = bodyRearSurfaceZ(0, roundelY);
  const roundelGroup = new THREE.Group();
  roundelGroup.position.set(0, roundelY, roundelZ - 0.004);
  roundelGroup.rotation.x = 0.14;

  const roundelBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.038, 0.008, 28),
    materials.chrome,
  );
  roundelBase.rotation.x = Math.PI / 2;
  roundelGroup.add(roundelBase);

  const roundelFace = new THREE.Mesh(
    new THREE.CircleGeometry(0.035, 28),
    materials.bmwRoundel,
  );
  roundelFace.rotation.y = Math.PI;
  roundelFace.position.set(0, 0, -0.005);
  roundelGroup.add(roundelFace);
  rear.add(roundelGroup);

  // 5. "GT-R" Trunk Performance Badge (right side of trunk lid above right inner taillight step)
  const badgeY = 0.905;
  const badgeX = -0.375;
  const badgeZ = bodyRearSurfaceZ(Math.abs(badgeX), badgeY);
  const badgeGroup = new THREE.Group();
  badgeGroup.position.set(badgeX, badgeY, badgeZ - 0.006);
  badgeGroup.rotation.set(-0.08, Math.PI + 0.11, 0);

  const badgePlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.124, 0.034, 0.005),
    materials.glossBlack,
  );
  badgeGroup.add(badgePlate);

  const badgeFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.120, 0.030),
    materials.m5TrunkBadge,
  );
  badgeFace.position.set(0, 0, 0.0035);
  badgeGroup.add(badgeFace);
  rear.add(badgeGroup);

  // 6. Sculpted Rear Bumper Upper Shelf Lip & Trunk Bottom Shutline Seam (y = 0.748)
  const trunkSeamGeo = buildCurvedPatch(
    24,
    2,
    (u, v) => {
      const x = (-1 + u * 2) * 0.675;
      const y = 0.748 + v * 0.005;
      const zSurf = bodyRearSurfaceZ(x, y);
      return [x, y, zSurf - 0.003];
    },
    true,
  );
  rear.add(new THREE.Mesh(trunkSeamGeo, materials.panelGapDark));

  // Detachable lower rear bumper & twin-cove diffuser assembly
  const rearBumperAssembly = new THREE.Group();
  rearBumperAssembly.name = 'M5_RearBumperAssembly';
  rear.add(rearBumperAssembly);

  // Recessed structural aluminum rear impact beam (exposed if rear bumper rips off)
  const rearCrashBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.10, 0.08),
    materials.wheelMachinedSilver,
  );
  rearCrashBar.name = 'M5_RearCrashBar';
  rearCrashBar.position.set(0, 0.42, -2.30);
  rear.add(rearCrashBar);

  // 7. Surface-Conforming Recessed Rear Bumper Red Reflectors & Outer Bumper Aero Vents
  for (const side of [1, -1]) {
    const evalReflector = (u: number, v: number, proud: number): [number, number, number] => {
      const x = 0.445 + u * (0.672 - 0.445);
      const y = 0.468 + v * 0.022 + u * 0.004;
      const zSurf = bodyRearSurfaceZ(x, y);
      const angle = 0.12 + u * 0.34;
      const nx = Math.sin(angle);
      const nz = -Math.cos(angle);
      return [(x + proud * nx) * side, y, zSurf + proud * nz];
    };

    const refSkirtGeo = buildPerimeterReturnSkirt(
      12,
      3,
      evalReflector,
      0.009,
      -0.022,
      side === -1,
    );
    rearBumperAssembly.add(new THREE.Mesh(refSkirtGeo, materials.glossBlack));

    const refLensGeo = buildCurvedPatch(
      12,
      3,
      (u, v) => evalReflector(u, v, 0.009),
      side === 1,
    );
    rearBumperAssembly.add(new THREE.Mesh(refLensGeo, materials.reflectorRed));

    // Recessed vertical outer bumper air-curtain outlet slit (conformed cleanly to bumper corner!)
    const evalCornerVent = (u: number, v: number, proud: number): [number, number, number] => {
      const x = 0.708 + u * 0.024;
      const y = 0.385 + v * (0.535 - 0.385);
      const zSurf = bodyRearSurfaceZ(x, y);
      const angle = 0.45 + u * 0.25;
      const nx = Math.sin(angle);
      const nz = -Math.cos(angle);
      return [(x + proud * nx) * side, y, zSurf + proud * nz];
    };

    const ventBackGeo = buildCurvedPatch(4, 8, (u, v) => evalCornerVent(u, v, 0.004), side === 1);
    rearBumperAssembly.add(new THREE.Mesh(ventBackGeo, materials.panelGapDark));

    const ventSkirtGeo = buildPerimeterReturnSkirt(4, 8, evalCornerVent, 0.007, -0.024, side === -1);
    rearBumperAssembly.add(new THREE.Mesh(ventSkirtGeo, materials.glossBlack));
  }

  // 8. Sculpted Twin-Cove Gloss-Black Rear Diffuser + Perimeter Return Wall + 4 Aero Strakes
  const evalDiffuser = (u: number, v: number, proud: number): [number, number, number] => {
    const t = -1 + u * 2;
    const absT = Math.abs(t);
    const x = t * 0.695;

    // Arching upper contour over central venturi section and left/right quad exhaust coves
    const coveZone =
      smoothstep(0.46, 0.56, absT) * (1 - smoothstep(0.84, 0.94, absT));
    const yBot = 0.264 + absT * absT * 0.012 + coveZone * 0.028;
    const yTop = 0.412 - Math.pow(absT, 2.2) * 0.038 + coveZone * 0.012;
    const y = yBot + v * (yTop - yBot);

    const zSurf = bodyRearSurfaceZ(Math.abs(x), y);
    const angle = absT * 0.42;
    const nx = Math.sin(angle) * Math.sign(t);
    const nz = -Math.cos(angle);
    return [x + proud * nx, y, zSurf + proud * nz];
  };

  const diffuserShellGeo = buildCurvedPatch(
    36,
    8,
    (u, v) => evalDiffuser(u, v, 0.011),
    true,
  );
  const diffuserShell = new THREE.Mesh(diffuserShellGeo, materials.glossBlack);
  diffuserShell.name = 'M5_RearDiffuser';
  diffuserShell.castShadow = true;
  rearBumperAssembly.add(diffuserShell);

  // Solid perimeter return skirt sealing the diffuser into the lower rear bumper with zero paint poke-through
  const diffuserSkirtGeo = buildPerimeterReturnSkirt(
    36,
    8,
    evalDiffuser,
    0.011,
    -0.048,
    false,
  );
  rearBumperAssembly.add(new THREE.Mesh(diffuserSkirtGeo, materials.glossBlack));

  // Dark recessed underbody Tray & Exhaust Cove Backing behind the quad pipes
  const diffuserUnder = new THREE.Mesh(
    new THREE.BoxGeometry(1.32, 0.10, 0.16),
    materials.interiorShell,
  );
  diffuserUnder.position.set(0, 0.305, -2.385);
  rearBumperAssembly.add(diffuserUnder);

  // 4 Tapered Central Vertical Aero Diffuser Strakes
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0.095, 0);
  finShape.lineTo(0.075, 0.132);
  finShape.lineTo(0.014, 0.138);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.013,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  finGeo.translate(-0.048, -0.068, -0.0065);
  finGeo.rotateY(Math.PI / 2);

  for (const fx of [-0.255, -0.088, 0.088, 0.255]) {
    const fin = new THREE.Mesh(finGeo, materials.glossBlack);
    const fz = bodyRearSurfaceZ(Math.abs(fx), 0.325);
    fin.position.set(fx, 0.325, fz - 0.012);
    fin.castShadow = true;
    rearBumperAssembly.add(fin);
  }

  // 9. Quad Beveled Black-Chrome Exhaust Outlets (mounted to chassis exhaust hangers behind bumper)
  rear.add(buildExhaustPair(1, materials));
  rear.add(buildExhaustPair(-1, materials));

  return rear;
}
