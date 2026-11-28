import * as THREE from 'three';
import {
  bodyFrontSurfaceZ,
  bodySurfaceX,
  evaluateFrontSurfaceNormal,
  evaluateHoodCenterSurface,
} from './m5GeometryMath';
import { M5MaterialLibrary } from './m5Materials';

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
 * Build a solid closed perimeter side-skirt returning cleanly FROM frontProud BACK INTO the body (backDepth < 0).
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
 * Conform a local front-fascia geometry directly to the exact painted body surface Z = bodyFrontSurfaceZ(wx, wy).
 * Every vertex is placed in world space so grilles, surrounds, and slats seat 100% flush with zero floating gaps.
 */
function conformGeometryToBodyNose(
  geo: THREE.BufferGeometry,
  cxWorld: number,
  cyWorld: number,
  baseProud: number,
  sharkTilt = 0.0,
): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const ly = pos.getY(i);
    const lz = pos.getZ(i);
    const wx = cxWorld + lx;
    const wy = cyWorld + ly;
    const zSurf = bodyFrontSurfaceZ(wx, wy);
    pos.setXYZ(i, wx, wy, zSurf + baseProud + lz + ly * sharkTilt);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Create sculpted hexagonal Aurelia V8 GT-R twin grille shape in clean CCW winding for either side.
 */
function createGrilleShape(w: number, h: number, side: number): THREE.Shape {
  const s = new THREE.Shape();
  const pts: Array<[number, number]> = [
    [-w * 0.45, h * 0.45],
    [w * 0.34, h * 0.49],
    [w * 0.49, h * 0.28],
    [w * 0.49, h * 0.02],
    [w * 0.40, -h * 0.36],
    [w * 0.22, -h * 0.49],
    [-w * 0.38, -h * 0.45],
    [-w * 0.49, -h * 0.26],
    [-w * 0.49, h * 0.26],
  ];

  const ordered =
    side === 1 ? pts : [...pts].reverse().map(([x, y]): [number, number] => [-x, y]);

  s.moveTo(ordered[0][0], ordered[0][1]);
  for (let i = 1; i < ordered.length; i++) {
    s.lineTo(ordered[i][0], ordered[i][1]);
  }
  s.closePath();
  return s;
}

/**
 * Build one body-conformed Aurelia hexagonal double-slat performance grille assembly.
 * Conformed strictly to bodyFrontSurfaceZ(wx, wy) so the surround seats seamlessly into the nose
 * with a crisp painted center nose bridge and tight fitment to the inner headlight beak.
 */
function buildSingleGrille(side: number, materials: M5MaterialLibrary): THREE.Group {
  const grille = new THREE.Group();
  grille.name = side === 1 ? 'Aurelia_Grille_R' : 'Aurelia_Grille_L';

  const w = 0.324;
  const h = 0.162;
  const cxWorld = side * 0.178;
  const cyWorld = 0.558;

  // 1. Dark recessed honeycomb intake backing conformed flush to the nose surface
  const innerShape = createGrilleShape(w * 0.87, h * 0.82, side);
  const backGeo = new THREE.ExtrudeGeometry(innerShape, {
    depth: 0.044,
    bevelEnabled: false,
    curveSegments: 8,
  });
  backGeo.translate(0, 0, -0.044);
  conformGeometryToBodyNose(backGeo, cxWorld, cyWorld, 0.002, 0.02);
  grille.add(new THREE.Mesh(backGeo, materials.honeycombMesh));

  // 2. Sculpted gloss-black beveled hexagonal surround returning -44mm into the bumper nose
  const outerShape = createGrilleShape(w, h, side);
  outerShape.holes.push(innerShape);
  const frameGeo = new THREE.ExtrudeGeometry(outerShape, {
    depth: 0.056,
    bevelEnabled: true,
    bevelThickness: 0.0055,
    bevelSize: 0.0045,
    bevelSegments: 3,
    curveSegments: 8,
  });
  frameGeo.translate(0, 0, -0.048);
  conformGeometryToBodyNose(frameGeo, cxWorld, cyWorld, 0.003, 0.02);
  const frameMesh = new THREE.Mesh(frameGeo, materials.glossBlack);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  grille.add(frameMesh);

  // 3. Sculpted vertical double-slat performance bars (7 pairs per grille, subdivided to hug nose curve)
  const pairCount = 7;
  for (let i = 0; i < pairCount; i++) {
    const t = -0.35 + (i / (pairCount - 1)) * 0.70;
    const baseX = t * w;
    const yScale = 0.90 - Math.abs(t) * 0.24;
    for (const pairOffset of [-0.0048, 0.0048]) {
      const slatGeo = new THREE.BoxGeometry(0.0056, h * 0.82 * yScale, 0.018, 1, 6, 1);
      slatGeo.translate(baseX + pairOffset, 0, -0.004);
      conformGeometryToBodyNose(slatGeo, cxWorld, cyWorld, 0.008, 0.02);
      grille.add(new THREE.Mesh(slatGeo, materials.glossBlack));
    }
  }

  // 4. Flush GT-R grille badge on car's left / viewer's right grille
  if (side === -1) {
    const wx = cxWorld - 0.076;
    const wy = cyWorld + 0.006;
    const wz = bodyFrontSurfaceZ(wx, wy) + 0.011;
    const [nx, ny, nz] = evaluateFrontSurfaceNormal(wx, wy);
    const normal = new THREE.Vector3(nx * side, ny, nz).normalize();

    const badgeGroup = new THREE.Group();
    badgeGroup.position.set(wx, wy, wz);
    badgeGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);

    const badgeBacking = new THREE.Mesh(
      new THREE.BoxGeometry(0.062, 0.021, 0.008),
      materials.glossBlack,
    );
    badgeGroup.add(badgeBacking);

    const badgeFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.058, 0.017),
      materials.m5GrilleBadge,
    );
    badgeFace.position.z = 0.0045;
    badgeGroup.add(badgeFace);
    grille.add(badgeGroup);
  }

  return grille;
}

/**
 * Build one flush, seamlessly body-integrated Aurelia Adaptive Bi-LED Headlight.
 * - Front section (u = 0..0.76) conforms 100% strictly to bodyFrontSurfaceZ(x, y) with sine-angle
 *   corner vertex spacing (ZERO floating forward plane).
 * - Side fender wrap (u = 0.76..1.0) sweeps smoothly backward along bodySurfaceX(z, y) into the
 *   front fender with an integrated amber side-marker LED and watertight gloss-black perimeter seal.
 */
function buildSingleHeadlight(side: number, materials: M5MaterialLibrary): THREE.Group {
  const hl = new THREE.Group();
  hl.name = side === 1 ? 'Aurelia_Headlight_R' : 'Aurelia_Headlight_L';

  const uCorner = 0.76;
  const zCorner = 2.155;
  const zSideEnd = 1.985;
  const xInner = 0.346;

  // Evaluate exact surface point AND outward unit normal on the car body at (u, v)
  const evalHlWithNormal = (
    u: number,
    v: number,
  ): { pos: [number, number, number]; normal: [number, number, number] } => {
    // Sleek sculpted headlight silhouette strictly below the hood/fender shoulder
    let yBot: number;
    let yTop: number;
    if (u <= uCorner) {
      const s = u / uCorner;
      // Inner beak narrows toward grille, dips slightly across dual projector bays, sweeps up to fender corner
      yBot =
        (1 - s) * (1 - s) * 0.562 +
        2 * (1 - s) * s * 0.542 +
        s * s * 0.584;
      yTop =
        (1 - s) * (1 - s) * 0.624 +
        2 * (1 - s) * s * 0.658 +
        s * s * 0.688;
    } else {
      const w = (u - uCorner) / (1 - uCorner);
      // Graceful swept fender wing tapering toward the side marker tip
      yBot = 0.584 + w * 0.056;
      yTop = 0.688 - w * 0.008;
    }

    // Smooth automotive corner rounding at inner tip (u -> 0) and sleek tapered side tip (u -> 1)
    const innerRound = Math.pow(Math.min(1, Math.max(0.06, u / 0.14)), 0.30);
    const outerRound = Math.pow(Math.min(1, Math.max(0.04, (1 - u) / 0.22)), 0.42);
    const endRound = innerRound * outerRound;
    const yMid = (yBot + yTop) * 0.5;
    const y = yMid + (yBot + v * (yTop - yBot) - yMid) * endRound;

    let xSurf: number;
    let zSurf: number;
    let nx: number;
    let ny: number;
    let nz: number;

    if (u <= uCorner) {
      const s = u / uCorner;
      const xCorner = bodySurfaceX(zCorner, y);
      // Sine-angle progression packs vertices smoothly around the curved front-fender corner
      const frac = Math.sin(s * Math.PI * 0.5);
      xSurf = xInner + frac * (xCorner - xInner);
      zSurf = bodyFrontSurfaceZ(xSurf, y);

      const [fnx, fny, fnz] = evaluateFrontSurfaceNormal(xSurf, y);
      nx = fnx;
      ny = Math.max(-0.1, Math.min(0.45, fny));
      nz = fnz;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    } else {
      const w = (u - uCorner) / (1 - uCorner);
      zSurf = zCorner - w * (zCorner - zSideEnd);
      xSurf = bodySurfaceX(zSurf, y);

      const [cnx, cny, cnz] = evaluateFrontSurfaceNormal(bodySurfaceX(zCorner, y), y);
      const sx = 0.96;
      const sy = 0.22;
      const sz = 0.16;
      const blend = Math.pow(w, 0.72);
      nx = cnx * (1 - blend) + sx * blend;
      ny = Math.max(-0.1, Math.min(0.45, cny)) * (1 - blend) + sy * blend;
      nz = cnz * (1 - blend) + sz * blend;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    }

    return {
      pos: [xSurf * side, y, zSurf],
      normal: [nx * side, ny, nz],
    };
  };

  const evalHl = (u: number, v: number, proud: number): [number, number, number] => {
    const { pos, normal } = evalHlWithNormal(u, v);
    return [
      pos[0] + proud * normal[0],
      pos[1] + proud * normal[1],
      pos[2] + proud * normal[2],
    ];
  };

  // 1. Dark smoked inner optical reflector housing (flush +2mm on body skin)
  const housingGeo = buildCurvedPatch(32, 12, (u, v) => evalHl(u, v, 0.002), side === -1);
  hl.add(new THREE.Mesh(housingGeo, materials.headlightHousing));

  // 2. Watertight gloss-black perimeter return bezel walls sealing from +13mm deep into the fender (-44mm)
  const skirtGeo = buildPerimeterReturnSkirt(
    30,
    8,
    evalHl,
    0.013,
    -0.044,
    side === -1,
  );
  hl.add(new THREE.Mesh(skirtGeo, materials.glossBlack));

  // 3. Sculpted dark-chrome outer perimeter accent molding framing the upper & lower edges
  for (const vEdge of [0.02, 0.98]) {
    const trimPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const u = 0.02 + (i / 24) * 0.95;
      trimPts.push(new THREE.Vector3(...evalHl(u, vEdge, 0.0135)));
    }
    hl.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(trimPts, false, 'centripetal'),
          28,
          0.0024,
          6,
          false,
        ),
        materials.glossBlack,
      ),
    );
  }

  const zoneKey = side === 1 ? 'headlightL' : 'headlightR';

  // 4. Twin Aurelia Adaptive Bi-LED Projectors + Sculpted Semi-Hexagonal DRL Signature Blades
  const addOpticalBay = (
    uCenter: number,
    uRad: number,
    vCenter: number,
    vRad: number,
    bridgeStartU: number,
  ) => {
    // Open-top precision LED DRL signature blade
    const ringUV: Array<[number, number]> = [
      [uCenter - uRad * 0.84, vCenter + vRad * 0.56],
      [uCenter - uRad * 0.94, vCenter - vRad * 0.14],
      [uCenter - uRad * 0.58, vCenter - vRad * 0.74],
      [uCenter + uRad * 0.58, vCenter - vRad * 0.74],
      [uCenter + uRad * 0.94, vCenter - vRad * 0.14],
      [uCenter + uRad * 0.84, vCenter + vRad * 0.56],
    ];
    const pts = ringUV.map(([ru, rv]) => new THREE.Vector3(...evalHl(ru, rv, 0.0095)));
    const drlMesh = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(pts, false, 'centripetal'),
        24,
        0.0046,
        8,
        false,
      ),
      materials.drlEmissive,
    );
    drlMesh.userData.lightZone = zoneKey;
    hl.add(drlMesh);

    // Horizontal LED light-guide bridge extending inward toward the twin grilles
    const bridgePts = [
      new THREE.Vector3(...evalHl(bridgeStartU, vCenter - vRad * 0.14, 0.0095)),
      new THREE.Vector3(...evalHl(uCenter - uRad * 0.90, vCenter - vRad * 0.14, 0.0095)),
    ];
    const bridgeMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bridgePts), 8, 0.0042, 6, false),
      materials.drlEmissive,
    );
    bridgeMesh.userData.lightZone = zoneKey;
    hl.add(bridgeMesh);

    // Bi-LED optical projector lens + machined satin-chrome shroud oriented to exact local surface normal
    const { pos, normal } = evalHlWithNormal(uCenter, vCenter + 0.04);
    const nVec = new THREE.Vector3(normal[0], normal[1], normal[2]).normalize();
    const bayGroup = new THREE.Group();
    bayGroup.position.set(
      pos[0] + normal[0] * 0.007,
      pos[1] + normal[1] * 0.007,
      pos[2] + normal[2] * 0.007,
    );
    bayGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nVec);

    const reflectorCup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.022, 0.008, 20),
      materials.headlightChrome,
    );
    reflectorCup.rotation.x = Math.PI / 2;
    reflectorCup.position.z = -0.002;
    bayGroup.add(reflectorCup);

    const proj = new THREE.Mesh(
      new THREE.SphereGeometry(0.0185, 16, 12),
      materials.projectorEmissive,
    );
    proj.scale.set(1.0, 0.92, 0.42);
    proj.position.z = 0.001;
    proj.userData.lightZone = zoneKey;
    bayGroup.add(proj);

    const shroud = new THREE.Mesh(
      new THREE.TorusGeometry(0.023, 0.0028, 8, 22),
      materials.headlightChrome,
    );
    shroud.position.z = 0.0025;
    bayGroup.add(shroud);

    hl.add(bayGroup);
  };

  // Inner optical bay + Outer optical bay (both seated comfortably inside u <= 0.72 front section)
  addOpticalBay(0.22, 0.105, 0.48, 0.34, 0.04);
  addOpticalBay(0.54, 0.115, 0.50, 0.34, 0.38);

  // 5. Sleek Upper LED Eyebrow Accent Blade + Sapphire Laser Filament
  const browPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const u = 0.04 + (i / 20) * 0.84;
    browPts.push(new THREE.Vector3(...evalHl(u, 0.87, 0.010)));
  }
  const browMesh = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(browPts, false, 'centripetal'),
      24,
      0.0038,
      6,
      false,
    ),
    materials.turnSignalAccent,
  );
  browMesh.userData.lightZone = zoneKey;
  hl.add(browMesh);

  const laserPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const u = 0.16 + (i / 10) * 0.44;
    laserPts.push(new THREE.Vector3(...evalHl(u, 0.76, 0.0092)));
  }
  const laserMesh = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(laserPts, false, 'centripetal'),
      12,
      0.0028,
      6,
      false,
    ),
    materials.headlightBlueAccent,
  );
  laserMesh.userData.lightZone = zoneKey;
  hl.add(laserMesh);

  // 6. Subtle Amber Side-Marker LED Strip tucked inside the fender-wrap wing
  const sideMarkerPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const u = 0.77 + (i / 8) * 0.17;
    sideMarkerPts.push(new THREE.Vector3(...evalHl(u, 0.46, 0.009)));
  }
  const sideMarkerMesh = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(sideMarkerPts, false, 'centripetal'),
      10,
      0.0032,
      6,
      false,
    ),
    materials.turnSignalAccent,
  );
  sideMarkerMesh.userData.lightZone = zoneKey;
  hl.add(sideMarkerMesh);

  // 7. Flush Crystal Polycarbonate Outer Lens sealed seamlessly to perimeter return bezel
  const lensGeo = buildCurvedPatch(32, 12, (u, v) => evalHl(u, v, 0.013), side === -1);
  const lensMesh = new THREE.Mesh(lensGeo, materials.headlightGlass);
  lensMesh.name = side === 1 ? 'M5_HeadlightLens_L' : 'M5_HeadlightLens_R';
  lensMesh.renderOrder = 3;
  lensMesh.userData.glassZone = zoneKey;
  hl.add(lensMesh);

  return hl;
}

/**
 * Build the genuine manufacturer front Aurelia Winged-A Hood Emblem.
 * Mounted in a single tangent-aligned group using evaluateHoodCenterSurface(z) so the
 * medallion sits 100% flush with the exact hood nose curvature directly above the twin grilles.
 */
function buildFrontEmblem(materials: M5MaterialLibrary): THREE.Group {
  const zEmblem = 2.342;
  const surf = evaluateHoodCenterSurface(zEmblem);

  const emblemGroup = new THREE.Group();
  emblemGroup.name = 'Aurelia_FrontEmblem';
  // Offset 1.0mm along the exact outward hood normal so the recessed collar seats cleanly
  emblemGroup.position.set(0, surf.y + surf.ny * 0.001, zEmblem + surf.nz * 0.001);
  // Rotate around +X by +slopeAngle so local +Y matches the exact hood surface normal (0, ny, nz)
  emblemGroup.rotation.x = surf.slopeAngle;

  // Subtle dark flush mounting gasket ring seated on the paint
  const gasket = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.0392, 0.0014, 36),
    materials.panelGapDark,
  );
  gasket.position.y = 0.0007;
  emblemGroup.add(gasket);

  // Low-profile precision chamfered chrome OEM emblem bezel collar
  const chromeCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0358, 0.0376, 0.0034, 36),
    materials.chrome,
  );
  chromeCollar.position.y = 0.0022;
  emblemGroup.add(chromeCollar);

  // Crisp Aurelia Winged-A crest face oriented strictly toward local +Y (outward hood normal)
  const crestFace = new THREE.Mesh(
    new THREE.CircleGeometry(0.0345, 36),
    materials.bmwRoundel,
  );
  crestFace.rotation.x = -Math.PI / 2;
  crestFace.position.y = 0.0040;
  emblemGroup.add(crestFace);

  // Subtle domed clear enamel optical cap for genuine luxury badge reflection
  const enamelDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.0345, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    materials.headlightGlass,
  );
  enamelDome.scale.set(1, 0.065, 1);
  enamelDome.position.y = 0.0039;
  emblemGroup.add(enamelDome);

  return emblemGroup;
}

/**
 * Build one body-conformed sculpted outer front bumper air intake + aero strakes + flush air curtain.
 * Conformed strictly to bodyFrontSurfaceZ(x, y) so outer lower bumper corners stay crisp and seamless.
 */
function buildOuterSideIntake(side: number, materials: M5MaterialLibrary): THREE.Group {
  const intakeGroup = new THREE.Group();
  intakeGroup.name = side === 1 ? 'Aurelia_SideIntake_R' : 'Aurelia_SideIntake_L';

  const zCorner = 2.185;

  const evalSideIntake = (u: number, v: number, proud: number): [number, number, number] => {
    const yBot = 0.194 + u * 0.012;
    const yTop = 0.360 - Math.pow(u, 1.7) * 0.022;
    const endRound = Math.pow(Math.min(1, Math.max(0.08, (1 - u) / 0.16)), 0.25);
    const yMid = (yBot + yTop) * 0.5;
    const y = yMid + (yBot + v * (yTop - yBot) - yMid) * endRound;

    const xInner = 0.448 - v * 0.024;
    const xOuter = Math.min(0.818, bodySurfaceX(zCorner, y) - 0.012);
    // Sine-angle corner distribution prevents chord pinching around the curved bumper cheek
    const frac = Math.sin(u * Math.PI * 0.5);
    const xSurf = xInner + frac * (xOuter - xInner);
    const zSurf = bodyFrontSurfaceZ(xSurf, y);

    const [nx, ny, nz] = evaluateFrontSurfaceNormal(xSurf, y);
    return [
      (xSurf + proud * nx) * side,
      y + proud * Math.max(-0.1, Math.min(0.2, ny)),
      zSurf + proud * nz,
    ];
  };

  // 1. Dark recessed honeycomb mesh flush on bumper contour
  const meshGeo = buildCurvedPatch(20, 8, (u, v) => evalSideIntake(u, v, 0.002), side === -1);
  intakeGroup.add(new THREE.Mesh(meshGeo, materials.honeycombMesh));

  // 2. Sculpted gloss-black recessed surround returning -44mm into the bumper
  const skirtGeo = buildPerimeterReturnSkirt(
    18,
    6,
    evalSideIntake,
    0.011,
    -0.044,
    side === -1,
  );
  intakeGroup.add(new THREE.Mesh(skirtGeo, materials.glossBlack));

  // 3. Dual horizontal gloss-black motorsport aero blades inside the outer intake
  for (const vBlade of [0.36, 0.62]) {
    const strakeGeo = buildCurvedPatch(
      14,
      2,
      (u, v) => evalSideIntake(0.03 + u * 0.93, vBlade + v * 0.055, 0.011),
      side === -1,
    );
    intakeGroup.add(new THREE.Mesh(strakeGeo, materials.glossBlack));
  }

  // 4. Flush conformed outer vertical air-curtain aerodynamic slot on the bumper cheek
  const curtainGeo = buildCurvedPatch(
    4,
    10,
    (u, v) => {
      const y = 0.218 + v * 0.128;
      const z = 2.145 - u * 0.024;
      const x = bodySurfaceX(z, y) + 0.0035;
      return [x * side, y, z];
    },
    side === -1,
  );
  intakeGroup.add(new THREE.Mesh(curtainGeo, materials.panelGapDark));

  return intakeGroup;
}

export function buildM5FrontFascia(materials: M5MaterialLibrary): THREE.Group {
  const front = new THREE.Group();
  front.name = 'M5_FrontFascia';

  // Detachable lower front bumper / grille / intake / splitter assembly
  const bumperAssembly = new THREE.Group();
  bumperAssembly.name = 'M5_FrontBumperAssembly';
  front.add(bumperAssembly);

  // Recessed structural aluminum front impact bar (stays mounted on frame behind bumper)
  const frontCrashBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.22, 0.10, 0.08),
    materials.wheelMachinedSilver,
  );
  frontCrashBar.name = 'M5_FrontCrashBar';
  frontCrashBar.position.set(0, 0.36, 2.26);
  front.add(frontCrashBar);

  // 1. Body-Conformed Twin Hexagonal Gloss-Black Double-Slat Grilles
  bumperAssembly.add(buildSingleGrille(1, materials));
  bumperAssembly.add(buildSingleGrille(-1, materials));

  // 2. Flush Wrap-Around Adaptive Bi-LED Headlights (independent left/right shatter & detachment)
  front.add(buildSingleHeadlight(1, materials));
  front.add(buildSingleHeadlight(-1, materials));

  // 3. Genuine Tangent-Aligned Manufacturer Front Emblem centered above the twin grille bridge
  front.add(buildFrontEmblem(materials));

  // 4. Body-Conformed Front Registration Plate ("AU GT 908") on central bumper beam
  const evalPlate = (u: number, v: number, proud: number): [number, number, number] => {
    const wx = (-1 + u * 2) * 0.252;
    const wy = 0.348 + v * 0.102;
    const wz = bodyFrontSurfaceZ(wx, wy);
    const [nx, ny, nz] = evaluateFrontSurfaceNormal(wx, wy);
    const signX = wx >= 0 ? 1 : -1;
    return [
      wx + proud * nx * signX,
      wy + proud * Math.max(-0.08, Math.min(0.12, ny)),
      wz + proud * nz,
    ];
  };
  const plateSkirt = buildPerimeterReturnSkirt(14, 4, evalPlate, 0.011, -0.020, false);
  bumperAssembly.add(new THREE.Mesh(plateSkirt, materials.glossBlack));

  const plateFaceGeo = buildCurvedPatch(14, 4, (u, v) => evalPlate(u, v, 0.0115), false);
  bumperAssembly.add(new THREE.Mesh(plateFaceGeo, materials.licensePlate));

  // 5. Body-Conformed Wide Central Trapezoidal Lower Air Intake + Recessed ACC Radar Dome
  const evalCenterIntake = (u: number, v: number, proud: number): [number, number, number] => {
    const wy = 0.190 + v * 0.144;
    const halfW = 0.398 * (1 - v) + 0.340 * v;
    const wx = (-1 + u * 2) * halfW;
    const wz = bodyFrontSurfaceZ(wx, wy);
    const [nx, ny, nz] = evaluateFrontSurfaceNormal(wx, wy);
    const signX = wx >= 0 ? 1 : -1;
    return [
      wx + proud * nx * signX,
      wy + proud * Math.max(-0.08, Math.min(0.12, ny)),
      wz + proud * nz,
    ];
  };

  const centerHoneycombGeo = buildCurvedPatch(
    22,
    8,
    (u, v) => evalCenterIntake(u, v, 0.002),
    false,
  );
  bumperAssembly.add(new THREE.Mesh(centerHoneycombGeo, materials.honeycombMesh));

  const centerSkirtGeo = buildPerimeterReturnSkirt(
    20,
    6,
    evalCenterIntake,
    0.011,
    -0.044,
    false,
  );
  bumperAssembly.add(new THREE.Mesh(centerSkirtGeo, materials.matteBlackPlastic));

  // Horizontal central aero bar across lower intake
  const centerBarGeo = buildCurvedPatch(
    16,
    2,
    (u, v) => evalCenterIntake(0.02 + u * 0.96, 0.56 + v * 0.06, 0.0105),
    false,
  );
  bumperAssembly.add(new THREE.Mesh(centerBarGeo, materials.glossBlack));

  // Flush recessed ACC Radar Sensor Dome centered in lower intake
  const radarZ = bodyFrontSurfaceZ(0, 0.246);
  const radarBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.104, 0.058, 0.022),
    materials.glossBlack,
  );
  radarBox.position.set(0, 0.246, radarZ + 0.002);
  bumperAssembly.add(radarBox);

  // 6. Sculpted Outer Side Air Intakes (conformed cleanly to bumper corners)
  bumperAssembly.add(buildOuterSideIntake(1, materials));
  bumperAssembly.add(buildOuterSideIntake(-1, materials));

  // 7. Continuous Sculpted Carbon/Gloss-Black Front Chin Splitter Blade wrapping the full lower nose
  const splitterEval = (u: number, v: number, proud: number): [number, number, number] => {
    const s = -1 + u * 2; // -1..+1 across full lower bumper width
    const sign = s >= 0 ? 1 : -1;
    const absS = Math.abs(s);
    const maxW = 0.835;
    const wx = sign * Math.sin(absS * Math.PI * 0.5) * maxW;
    const wy = 0.158 + v * 0.022;
    const zSurf = bodyFrontSurfaceZ(wx, wy);
    const lipOut = (1 - v) * 0.022 + 0.008;
    const [nx, , nz] = evaluateFrontSurfaceNormal(wx, wy);
    return [wx + (lipOut + proud) * nx * sign, wy, zSurf + (lipOut + proud) * nz];
  };
  const splitterFrontGeo = buildCurvedPatch(36, 3, (u, v) => splitterEval(u, v, 0), false);
  const splitterMesh = new THREE.Mesh(splitterFrontGeo, materials.glossBlack);
  splitterMesh.castShadow = true;
  splitterMesh.receiveShadow = true;
  bumperAssembly.add(splitterMesh);

  const splitterReturnGeo = buildPerimeterReturnSkirt(
    36,
    3,
    splitterEval,
    0,
    -0.065,
    false,
  );
  bumperAssembly.add(new THREE.Mesh(splitterReturnGeo, materials.matteBlackPlastic));

  return front;
}
