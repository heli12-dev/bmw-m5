import * as THREE from 'three';
import { M5_DIMS } from './m5Specs';
import { M5MaterialLibrary } from './m5Materials';

export interface WheelAssemblyHandles {
  root: THREE.Group;
  spinningGroups: THREE.Group[];
  frontSteerGroups: THREE.Group[];
}

/**
 * Build a realistic sculpted Michelin Pilot Sport 4S performance tire (LatheGeometry)
 * with rounded shoulders, rim protector lip, tread belt, and separate sidewall detail.
 */
function buildTire(
  tireRadius: number,
  rimRadius: number,
  tireWidth: number,
  materials: M5MaterialLibrary,
): THREE.Group {
  const tireGroup = new THREE.Group();
  const hw = tireWidth * 0.5;
  const shoulderR = tireRadius - 0.014;

  // Tread band cylinder with bumped rain channels & sipes
  const treadGeo = new THREE.CylinderGeometry(
    tireRadius,
    tireRadius,
    tireWidth * 0.84,
    40,
    1,
    true,
  );
  treadGeo.rotateZ(Math.PI / 2);
  const treadMesh = new THREE.Mesh(treadGeo, materials.tireTread);
  treadMesh.castShadow = true;
  treadMesh.receiveShadow = true;
  tireGroup.add(treadMesh);

  // Full sculpted tire carcass + rounded shoulders + rim protector lip via LatheGeometry
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rimRadius - 0.004, -hw * 0.94),
    new THREE.Vector2(rimRadius + 0.016, -hw * 1.02), // Outer rim protector lip
    new THREE.Vector2((rimRadius + tireRadius) * 0.5, -hw * 1.01), // Sidewall bulge
    new THREE.Vector2(shoulderR, -hw * 0.92),
    new THREE.Vector2(tireRadius - 0.002, -hw * 0.42),
    new THREE.Vector2(tireRadius - 0.002, hw * 0.42),
    new THREE.Vector2(shoulderR, hw * 0.92),
    new THREE.Vector2((rimRadius + tireRadius) * 0.5, hw * 1.01),
    new THREE.Vector2(rimRadius + 0.016, hw * 1.02),
    new THREE.Vector2(rimRadius - 0.004, hw * 0.94),
  ];
  const carcassGeo = new THREE.LatheGeometry(pts, 40);
  carcassGeo.rotateZ(Math.PI / 2);
  const carcassMesh = new THREE.Mesh(carcassGeo, materials.tireSidewall);
  carcassMesh.castShadow = true;
  carcassMesh.receiveShadow = true;
  tireGroup.add(carcassMesh);

  return tireGroup;
}

/**
 * Build one 20-inch BMW M5 Competition Style 789M Bi-Color Forged Y-Spoke Rim!
 * Features:
 * - Gloss-black deep forged inner barrel & stepped lip
 * - Machined diamond-cut silver outer lip accent
 * - 5 pairs of iconic delicate bifurcated Y-spokes (10 Y-branches total) with gloss-black side walls
 *   and razor-sharp diamond-cut machined silver front faces (exact match to reference photo!)
 * - Recessed center hub with 5 lug bolts & crisp BMW roundel center cap
 */
function buildStyle789MRim(
  rimRadius: number,
  tireWidth: number,
  side: number,
  materials: M5MaterialLibrary,
): THREE.Group {
  const rim = new THREE.Group();
  const hw = tireWidth * 0.5;
  const faceX = side * (hw - 0.022); // Outer machined face coordinate

  // 1. Deep gloss-black inner wheel barrel
  const barrelProfile = [
    new THREE.Vector2(rimRadius - 0.016, -hw * 0.92),
    new THREE.Vector2(rimRadius, -hw * 0.92),
    new THREE.Vector2(rimRadius, hw * 0.92),
    new THREE.Vector2(rimRadius - 0.012, hw * 0.92),
    new THREE.Vector2(rimRadius - 0.022, hw * 0.72),
    new THREE.Vector2(rimRadius - 0.024, -hw * 0.72),
    new THREE.Vector2(rimRadius - 0.016, -hw * 0.92),
  ];
  const barrelGeo = new THREE.LatheGeometry(barrelProfile, 36);
  barrelGeo.rotateZ(Math.PI / 2);
  const barrelMesh = new THREE.Mesh(barrelGeo, materials.wheelGlossBlack);
  rim.add(barrelMesh);

  // 2. Diamond-cut machined outer rim lip ring (catches bright sunlight just like reference photo!)
  const lipRingGeo = new THREE.TorusGeometry(rimRadius - 0.005, 0.0055, 8, 40);
  lipRingGeo.rotateY(Math.PI / 2);
  const lipRing = new THREE.Mesh(lipRingGeo, materials.wheelMachinedSilver);
  lipRing.position.x = side * (hw - 0.014);
  rim.add(lipRing);

  // 3. Central forged hub boss + 5 recessed metallic lug bolts + BMW center cap
  const hubGeo = new THREE.CylinderGeometry(0.056, 0.064, 0.055, 24);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, materials.wheelGlossBlack);
  hub.position.x = faceX - side * 0.026;
  rim.add(hub);

  // Machined inner center ring around lugs
  const centerAccent = new THREE.Mesh(
    new THREE.TorusGeometry(0.055, 0.0035, 6, 24),
    materials.wheelMachinedSilver,
  );
  centerAccent.rotation.y = Math.PI / 2;
  centerAccent.position.x = faceX - side * 0.008;
  rim.add(centerAccent);

  // 5 Lug bolts with recessed dark alloy seats
  const lugGeo = new THREE.CylinderGeometry(0.0078, 0.0085, 0.014, 6);
  lugGeo.rotateZ(Math.PI / 2);
  const lugSeatGeo = new THREE.TorusGeometry(0.0102, 0.0022, 6, 14);
  lugSeatGeo.rotateY(Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const ly = Math.sin(a) * 0.039;
    const lz = Math.cos(a) * 0.039;
    const lug = new THREE.Mesh(lugGeo, materials.chrome);
    lug.position.set(faceX - side * 0.011, ly, lz);
    rim.add(lug);

    const seat = new THREE.Mesh(lugSeatGeo, materials.wheelMachinedSilver);
    seat.position.set(faceX - side * 0.006, ly, lz);
    rim.add(seat);
  }

  // Machined Aurelia Center Cap Collar + Crest Medallion
  const capCollar = new THREE.Mesh(
    new THREE.TorusGeometry(0.0285, 0.0022, 8, 24),
    materials.chrome,
  );
  capCollar.rotation.y = Math.PI / 2;
  capCollar.position.x = faceX + side * 0.0015;
  rim.add(capCollar);

  const capDisk = new THREE.Mesh(
    new THREE.CircleGeometry(0.0275, 24),
    materials.bmwRoundel,
  );
  capDisk.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
  capDisk.position.x = faceX + side * 0.0022;
  rim.add(capDisk);

  // Machined metal tire valve stem inside outer rim barrel
  const valveStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0032, 0.0036, 0.022, 10),
    materials.chrome,
  );
  valveStem.position.set(faceX - side * 0.024, rimRadius - 0.024, 0);
  rim.add(valveStem);

  // 4. Iconic Style 789M 10-Spoke Bifurcated Y-Spoke Geometry!
  // 5 primary Y-clusters (each splitting into 2 sleek angled branches) + 5 secondary dark-silver inner Y-clusters
  const addSpokeSegment = (
    r0: number,
    a0: number,
    x0: number,
    r1: number,
    a1: number,
    x1: number,
    width: number,
    depth: number,
    machinedFace: boolean,
  ) => {
    const p0 = new THREE.Vector3(x0, Math.sin(a0) * r0, Math.cos(a0) * r0);
    const p1 = new THREE.Vector3(x1, Math.sin(a1) * r1, Math.cos(a1) * r1);
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);

    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize(),
    );

    // Gloss-black forged spoke body
    const bodyGeo = new THREE.BoxGeometry(depth, len, width);
    const bodyMesh = new THREE.Mesh(bodyGeo, materials.wheelGlossBlack);
    bodyMesh.position.copy(mid);
    bodyMesh.quaternion.copy(quat);
    rim.add(bodyMesh);

    // Razor-sharp machined silver front face strip (bi-color diamond-cut 789M look!)
    if (machinedFace) {
      const faceGeo = new THREE.BoxGeometry(0.0045, len + 0.004, width * 0.72);
      const faceMesh = new THREE.Mesh(faceGeo, materials.wheelMachinedSilver);
      faceMesh.position.copy(mid);
      faceMesh.position.x += side * (depth * 0.5 + 0.0015);
      faceMesh.quaternion.copy(quat);
      rim.add(faceMesh);
    }
  };

  const spokeClusters = 5;
  const hubX = faceX - side * 0.022;
  const splitX = faceX - side * 0.006;
  const rimX = faceX + side * 0.001;

  for (let i = 0; i < spokeClusters; i++) {
    const baseAngle = (i / spokeClusters) * Math.PI * 2;
    // Primary bright machined Y-spoke (pair of stems that fork outward into wide crisp Y-arms)
    for (const sgn of [-1, 1]) {
      const stemA = baseAngle + sgn * 0.085;
      const splitA = baseAngle + sgn * 0.135;
      const outerA = baseAngle + sgn * 0.305;

      // Stem from hub to Y-split
      addSpokeSegment(0.056, stemA, hubX, 0.132, splitA, splitX, 0.0115, 0.022, true);
      // Outer angled Y-branch to rim barrel
      addSpokeSegment(0.130, splitA, splitX, rimRadius - 0.008, outerA, rimX, 0.010, 0.02, true);
      // Secondary inner cross-brace creating the 789M star mesh geometry
      const innerCrossA = baseAngle + sgn * 0.04;
      addSpokeSegment(0.132, splitA, splitX - side * 0.006, 0.215, innerCrossA, rimX - side * 0.008, 0.008, 0.016, false);
    }

    // Recessed secondary gloss-black Y-spoke nestled between primary machined spokes (authentic 789M multi-layer depth!)
    const midAngle = baseAngle + Math.PI / spokeClusters;
    for (const sgn of [-1, 1]) {
      addSpokeSegment(
        0.058,
        midAngle + sgn * 0.05,
        hubX - side * 0.014,
        rimRadius - 0.01,
        midAngle + sgn * 0.24,
        rimX - side * 0.012,
        0.009,
        0.018,
        false,
      );
    }
  }

  return rim;
}

/**
 * Build cross-drilled M Carbon-Ceramic brake rotor (rotates with wheel)
 * and stationary metallic gold 6-piston M brake caliper (does NOT rotate with wheel!).
 */
function buildBrakeAssembly(
  isFront: boolean,
  side: number,
  materials: M5MaterialLibrary,
): { rotorGroup: THREE.Group; caliperGroup: THREE.Group } {
  const rotorGroup = new THREE.Group();
  const caliperGroup = new THREE.Group();

  const rotorRadius = isFront ? 0.202 : 0.186; // Huge 400mm front / 380mm rear M Carbon-Ceramic discs!
  const rotorX = side * 0.015;

  // Cross-drilled ceramic brake disc (two faces + vented edge cylinder)
  const discGeo = new THREE.CylinderGeometry(rotorRadius, rotorRadius, 0.024, 32);
  discGeo.rotateZ(Math.PI / 2);
  const discEdge = new THREE.Mesh(discGeo, materials.brakeHat);
  discEdge.position.x = rotorX;
  rotorGroup.add(discEdge);

  const faceGeo = new THREE.CircleGeometry(rotorRadius - 0.002, 32);
  const outerFace = new THREE.Mesh(faceGeo, materials.brakeRotor);
  outerFace.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
  outerFace.position.x = rotorX + side * 0.013;
  rotorGroup.add(outerFace);

  const innerFace = new THREE.Mesh(faceGeo, materials.brakeRotor);
  innerFace.rotation.y = side === 1 ? -Math.PI / 2 : Math.PI / 2;
  innerFace.position.x = rotorX - side * 0.013;
  rotorGroup.add(innerFace);

  // Dark anodized central rotor hat
  const hatGeo = new THREE.CylinderGeometry(0.088, 0.095, 0.044, 24);
  hatGeo.rotateZ(Math.PI / 2);
  const hat = new THREE.Mesh(hatGeo, materials.brakeHat);
  hat.position.x = rotorX + side * 0.012;
  rotorGroup.add(hat);

  // Sculpted Metallic Gold 6-Piston M Carbon-Ceramic Brake Caliper
  // Front calipers sit toward the rear edge of the front rotor (just like in the reference photo!),
  // Rear calipers sit toward the front edge of the rear rotor.
  const caliperAngle = isFront ? Math.PI * 0.86 : Math.PI * 0.16;
  const calSpan = isFront ? 0.62 : 0.46;
  const calOuterR = rotorRadius + 0.016;
  const calInnerR = rotorRadius - 0.056;

  const calShape = new THREE.Shape();
  const arcSteps = 10;
  for (let i = 0; i <= arcSteps; i++) {
    const a = caliperAngle - calSpan * 0.5 + (i / arcSteps) * calSpan;
    const x = Math.cos(a) * calOuterR;
    const y = Math.sin(a) * calOuterR;
    if (i === 0) calShape.moveTo(x, y);
    else calShape.lineTo(x, y);
  }
  for (let i = arcSteps; i >= 0; i--) {
    const a = caliperAngle - calSpan * 0.5 + (i / arcSteps) * calSpan;
    calShape.lineTo(Math.cos(a) * calInnerR, Math.sin(a) * calInnerR);
  }
  calShape.closePath();

  const calGeo = new THREE.ExtrudeGeometry(calShape, {
    depth: 0.068,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  calGeo.translate(0, 0, -0.034);
  calGeo.rotateY(Math.PI / 2);

  const caliperMesh = new THREE.Mesh(calGeo, materials.brakeCaliperGold);
  caliperMesh.position.x = rotorX + side * 0.016;
  caliperMesh.castShadow = true;
  caliperGroup.add(caliperMesh);

  return { rotorGroup, caliperGroup };
}

/**
 * Build all 4 BMW M5 Competition wheels (20" Style 789M Y-Spoke Bi-Color Forged rims,
 * Michelin Pilot Sport 4S tires, cross-drilled carbon-ceramic discs, and gold M brake calipers).
 */
export function buildM5Wheels(materials: M5MaterialLibrary): WheelAssemblyHandles {
  const root = new THREE.Group();
  root.name = 'M5_WheelsAndBrakes';
  const spinningGroups: THREE.Group[] = [];
  const frontSteerGroups: THREE.Group[] = [];

  const corners = [
    {
      name: 'FL',
      x: -M5_DIMS.frontTrackHalf,
      z: M5_DIMS.frontAxleZ,
      side: -1,
      isFront: true,
      width: M5_DIMS.frontTireWidth,
    },
    {
      name: 'FR',
      x: M5_DIMS.frontTrackHalf,
      z: M5_DIMS.frontAxleZ,
      side: 1,
      isFront: true,
      width: M5_DIMS.frontTireWidth,
    },
    {
      name: 'RL',
      x: -M5_DIMS.rearTrackHalf,
      z: M5_DIMS.rearAxleZ,
      side: -1,
      isFront: false,
      width: M5_DIMS.rearTireWidth,
    },
    {
      name: 'RR',
      x: M5_DIMS.rearTrackHalf,
      z: M5_DIMS.rearAxleZ,
      side: 1,
      isFront: false,
      width: M5_DIMS.rearTireWidth,
    },
  ];

  for (const c of corners) {
    const cornerGroup = new THREE.Group();
    cornerGroup.name = `M5_Wheel_${c.name}`;
    cornerGroup.position.set(c.x, M5_DIMS.wheelRadius, c.z);

    // Steering knuckle group rotates around Y for front wheels (moving both rim/tire and brake caliper together)
    const steerGroup = new THREE.Group();
    steerGroup.name = `M5_Steer_${c.name}`;

    const spinGroup = new THREE.Group();
    spinGroup.add(buildTire(M5_DIMS.wheelRadius, M5_DIMS.rimRadius, c.width, materials));
    spinGroup.add(buildStyle789MRim(M5_DIMS.rimRadius, c.width, c.side, materials));

    const { rotorGroup, caliperGroup } = buildBrakeAssembly(c.isFront, c.side, materials);
    spinGroup.add(rotorGroup);

    steerGroup.add(spinGroup);
    steerGroup.add(caliperGroup);
    cornerGroup.add(steerGroup);
    root.add(cornerGroup);

    spinningGroups.push(spinGroup);
    if (c.isFront) {
      frontSteerGroups.push(steerGroup);
    }
  }

  return { root, spinningGroups, frontSteerGroups };
}
