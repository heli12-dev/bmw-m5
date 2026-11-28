import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  ColliderSpatialGrid,
  DynamicVehicleState,
  PLAYER_OBB_HALF_L,
  PLAYER_OBB_HALF_W,
  WorldCollider,
  resolveVehicleCollisions,
} from './m5CollisionPhysics';
import {
  M5VehicleDamageVisualizer,
  VehicleDamageState,
  applyImpactToDamageState,
  computeDamageDriveConsequences,
  createInitialDamageState,
} from './m5VehicleDamage';
import { M5CrashEffects } from './m5CrashEffects';
import { createInitialDriveState, stepM5DrivePhysics } from './m5DrivePhysics';
import { buildM5Body } from './m5BodyBuilder';
import { buildM5FrontFascia } from './m5FrontBuilder';
import { buildM5RearFascia } from './m5RearBuilder';
import { buildM5ExteriorDetails } from './m5DetailsBuilder';
import { buildM5Wheels } from './m5WheelBuilder';
import { M5MaterialLibrary } from './m5Materials';
import { M5DestructionSystem } from './m5DestructionPhysics';

const NO_INPUT = {
  throttle: false,
  brake: false,
  steerLeft: false,
  steerRight: false,
  handbrake: false,
};

function createTestMaterials(): M5MaterialLibrary {
  const phys = () => new THREE.MeshPhysicalMaterial();
  const std = () => new THREE.MeshStandardMaterial();
  return {
    bodyPaint: phys(),
    carbonRoof: phys(),
    glossBlack: phys(),
    matteBlackPlastic: std(),
    panelGapDark: std(),
    tintedGlass: phys(),
    privacyGlass: phys(),
    interiorShell: std(),
    headlightGlass: phys(),
    headlightHousing: std(),
    headlightChrome: std(),
    headlightBlueAccent: std(),
    drlEmissive: std(),
    projectorEmissive: std(),
    turnSignalAccent: std(),
    taillightLens: phys(),
    taillightRedLed: std(),
    taillightReverseLed: std(),
    reflectorRed: phys(),
    chrome: std(),
    blackChromeExhaust: std(),
    exhaustInnerSoot: std(),
    honeycombMesh: std(),
    wheelMachinedSilver: phys(),
    wheelGlossBlack: phys(),
    tireTread: std(),
    tireSidewall: std(),
    brakeRotor: std(),
    brakeHat: std(),
    brakeCaliperGold: phys(),
    licensePlate: std(),
    bmwRoundel: phys(),
    m5GrilleBadge: std(),
    m5TrunkBadge: std(),
    mirrorGlass: phys(),
    brokenLightOff: std(),
    glassCrackLight: null,
    glassCrackHeavy: null,
    applyPaintFinish: () => {},
    applyLightMode: () => {},
    setDriveLightState: () => {},
    dispose: () => {},
  };
}

function buildTestCar() {
  const mats = createTestMaterials();
  const scene = new THREE.Scene();
  const carRoot = new THREE.Group();
  const chassis = new THREE.Group();
  const body = buildM5Body(mats);
  chassis.add(body.root);
  chassis.add(buildM5FrontFascia(mats));
  chassis.add(buildM5RearFascia(mats));
  chassis.add(buildM5ExteriorDetails(mats, body.leftDoorContent, body.rightDoorContent));
  carRoot.add(chassis);
  const wheels = buildM5Wheels(mats);
  carRoot.add(wheels.root);
  scene.add(carRoot);
  const visualizer = new M5VehicleDamageVisualizer(
    carRoot,
    chassis,
    new Set([mats.bodyPaint, mats.glossBlack]),
  );
  const destruction = new M5DestructionSystem(carRoot, chassis, mats);
  scene.add(destruction.detachedRoot);
  return { scene, mats, carRoot, chassis, body, visualizer, destruction };
}

test('Black-screen regression guard: all shared chassis & door vertex normals stay unit-length and NaN-free after crash deformation', () => {
  const { carRoot, chassis, body, visualizer } = buildTestCar();
  const frontImpact = {
    colliderId: 'tree_nan_guard',
    material: 'wood' as const,
    worldX: 0,
    worldY: 0.48,
    worldZ: 12.4,
    normalX: 0,
    normalZ: -1,
    localX: 0,
    localY: 0.48,
    localZ: 2.38,
    localInX: 0,
    localInZ: -1,
    impactSpeed: 24,
    tangentialSpeed: 0,
    impactEnergyKJ: 480,
    intensity: 0.82,
    severity: 'heavy' as const,
    damageDelta: 0.58,
  };
  const dmg = applyImpactToDamageState(createInitialDamageState(), frontImpact);
  visualizer.applyImpact(frontImpact, dmg);

  // Check EVERY mesh across chassis and both articulated doors for zero/NaN normals
  let checkedVertices = 0;
  carRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const norm = obj.geometry.getAttribute('normal');
    if (!(norm instanceof THREE.BufferAttribute)) return;
    for (let i = 0; i < norm.count; i++) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      assert.ok(
        Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz),
        `Mesh ${obj.name} vertex ${i} has non-finite normal`,
      );
      const len = Math.hypot(nx, ny, nz);
      assert.ok(
        len > 0.9 && len < 1.1,
        `Mesh ${obj.name} vertex ${i} has degenerate normal length ${len.toFixed(4)} (causes NaN in UnrealBloomPass!)`,
      );
      checkedVertices++;
    }
  });
  assert.ok(checkedVertices > 1000, 'Should validate thousands of car vertices including door skins');
  assert.ok(body.root.getObjectByName('M5_LeftDoorOuterSkin'));
  assert.ok(chassis.getObjectByName('M5_MainChassis'));

  // Also verify M5CrashEffects never leaves degenerate zero-scale active instances
  const fx = new M5CrashEffects();
  fx.emitImpact(frontImpact, '#c8d1db');
  const shake = fx.update(0.016);
  assert.ok(Number.isFinite(shake.shakeX) && Math.abs(shake.shakeX) < 0.08);
  fx.root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      const m = new THREE.Matrix4();
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, m);
        const det = m.determinant();
        assert.ok(
          Number.isFinite(det) && Math.abs(det) > 1e-8,
          `Active InstancedMesh slot ${i} has singular matrix det=${det}`,
        );
      }
    }
  });
  fx.clear();
  fx.dispose();
});

test('Test 1: Gently touching a tree produces only a tiny scratch with zero denting and zero performance loss', () => {
  const tree: WorldCollider = {
    id: 'tree_gentle',
    kind: 'circle',
    x: 0,
    z: 10,
    radius: 0.45,
    material: 'wood',
    envGroup: 'outdoor',
  };
  const grid = new ColliderSpatialGrid([tree]);
  const { chassis, body, visualizer } = buildTestCar();
  const chassisMesh = body.root.getObjectByName('M5_MainChassis') as THREE.Mesh;
  const posAttr = chassisMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const dmgAttr = chassisMesh.geometry.getAttribute('aDamage') as THREE.BufferAttribute;
  const restPositions = new Float32Array(posAttr.array as Float32Array);

  // Gently bump tree at ~1.9 m/s (~6.8 km/h)
  const res = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 7.22, heading: 0, speed: 1.9 },
    grid,
    [],
    true,
  );
  assert.ok(res.impacts.length >= 1, 'Gentle tree touch should register a scuff contact');
  const imp = res.impacts[0];
  assert.equal(imp.severity, 'scuff', `Expected scuff severity at 1.9 m/s, got ${imp.severity}`);

  const dmg = applyImpactToDamageState(createInitialDamageState(), imp);
  visualizer.applyImpact(imp, dmg);

  assert.ok(dmg.overallDamage < 0.025, `Gentle touch should stay <2.5% damage, got ${(dmg.overallDamage * 100).toFixed(1)}%`);
  const perf = computeDamageDriveConsequences(dmg);
  assert.equal(perf.powerScale, 1, 'Gentle touch must not reduce performance');
  assert.equal(perf.steeringPull, 0);

  let maxVertMove = 0;
  let maxScratch = 0;
  for (let i = 0; i < posAttr.count; i++) {
    const moved = Math.hypot(
      posAttr.getX(i) - restPositions[i * 3],
      posAttr.getY(i) - restPositions[i * 3 + 1],
      posAttr.getZ(i) - restPositions[i * 3 + 2],
    );
    if (moved > maxVertMove) maxVertMove = moved;
    maxScratch = Math.max(maxScratch, dmgAttr.getY(i));
  }
  assert.ok(maxVertMove < 0.001, `Gentle touch should produce no major dent, got ${(maxVertMove * 1000).toFixed(2)}mm`);
  assert.ok(maxScratch > 0.02 && maxScratch < 0.25, `Gentle touch should leave subtle paint mark, got ${maxScratch.toFixed(3)}`);
  assert.equal(chassis.getObjectByName('M5_FrontFascia')!.position.y, 0, 'Bumper must remain aligned');
});

test('Test 2: Slowly bumping into a wall causes minor scratches and a very subtle dent without pass-through or getting stuck', () => {
  const wall: WorldCollider = {
    id: 'wall_slow',
    kind: 'obb',
    x: 0,
    z: 24,
    halfW: 8.0,
    halfL: 3.0,
    yaw: 0,
    material: 'building',
    envGroup: 'outdoor',
  };
  const grid = new ColliderSpatialGrid([wall]);
  const { chassis, body, visualizer } = buildTestCar();
  const chassisMesh = body.root.getObjectByName('M5_MainChassis') as THREE.Mesh;
  const posAttr = chassisMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const restPositions = new Float32Array(posAttr.array as Float32Array);

  // Slowly bump wall at 4.5 m/s (~16 km/h)
  const res = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 18.62, heading: 0, speed: 4.5 },
    grid,
    [],
    true,
  );
  assert.ok(res.impacts.length >= 1);
  const imp = res.impacts[0];
  assert.equal(imp.severity, 'minor', `Expected minor severity for 4.5 m/s wall bump, got ${imp.severity}`);

  const dmg = applyImpactToDamageState(createInitialDamageState(), imp);
  visualizer.applyImpact(imp, dmg);

  assert.ok(
    res.driveState.z + PLAYER_OBB_HALF_L <= 21.02,
    `Vehicle front (${(res.driveState.z + PLAYER_OBB_HALF_L).toFixed(3)}) must stay outside wall face (21.0)`,
  );
  assert.ok(dmg.overallDamage > 0.02 && dmg.overallDamage < 0.10, `Slow wall bump should be minor cosmetic damage, got ${(dmg.overallDamage * 100).toFixed(1)}%`);
  assert.equal(computeDamageDriveConsequences(dmg).powerScale, 1, 'Light bump must keep full engine power');
  assert.equal(chassis.getObjectByName('M5_FrontFascia')!.position.y, 0, 'Light bump must not sag bumper');

  let maxVertMove = 0;
  for (let i = 0; i < posAttr.count; i++) {
    maxVertMove = Math.max(
      maxVertMove,
      Math.hypot(
        posAttr.getX(i) - restPositions[i * 3],
        posAttr.getY(i) - restPositions[i * 3 + 1],
        posAttr.getZ(i) - restPositions[i * 3 + 2],
      ),
    );
  }
  assert.ok(maxVertMove > 0.001 && maxVertMove < 0.016, `Light bump should create subtle dent (1-16mm), got ${(maxVertMove * 1000).toFixed(1)}mm`);

  // Ensure vehicle can freely reverse away from wall
  let drive = res.driveState;
  for (let i = 0; i < 40; i++) {
    drive = stepM5DrivePhysics(drive, { ...NO_INPUT, brake: true }, 1 / 60);
    drive = resolveVehicleCollisions(drive, grid, [], true).driveState;
  }
  assert.ok(drive.z < 17.5, 'Car should reverse freely away from wall without getting stuck');
});

test('Test 3: Lightly hitting another vehicle transfers momentum and causes less damage than hitting a solid wall at the same speed', () => {
  const npc: DynamicVehicleState = {
    id: 'npc_light_hit',
    x: 0,
    z: 14.0,
    vx: 0,
    vz: 0,
    heading: 0,
    angularVel: 0,
    pitch: 0,
    roll: 0,
    halfW: 0.90,
    halfL: 2.30,
    mass: 1620,
    stunTimer: 0,
  };
  const emptyGrid = new ColliderSpatialGrid([]);
  // Hit parked car at 5.5 m/s (~20 km/h)
  const carHit = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 9.35, heading: 0, speed: 5.5 },
    emptyGrid,
    [npc],
    true,
  );
  assert.ok(carHit.impacts.length >= 1);
  const carImp = carHit.impacts[0];
  assert.equal(carImp.severity, 'minor', `Light 5.5 m/s car bump should be minor, got ${carImp.severity}`);
  assert.ok(npc.vz > 1.5, 'Struck vehicle should roll forward from momentum transfer');

  // Compare against hitting an immovable concrete wall at identical 5.5 m/s
  const wallGrid = new ColliderSpatialGrid([
    { id: 'wall_cmp', kind: 'obb', x: 0, z: 14.0, halfW: 5, halfL: 2.3, yaw: 0, material: 'building' },
  ]);
  const wallHit = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 9.35, heading: 0, speed: 5.5 },
    wallGrid,
    [],
    true,
  );
  assert.ok(
    carImp.impactEnergyKJ < wallHit.impacts[0].impactEnergyKJ * 0.6,
    'Hitting a movable vehicle must absorb significantly less energy than hitting an immovable concrete wall',
  );
  const dmg = applyImpactToDamageState(createInitialDamageState(), carImp);
  assert.equal(computeDamageDriveConsequences(dmg).powerScale, 1, 'Light car bump must keep full performance');
});

test('Test 4: Colliding with a barrier at moderate speed produces moderate localized dents and scratches', () => {
  const barrier: WorldCollider = {
    id: 'mod_barrier',
    kind: 'obb',
    x: 0,
    z: 16,
    halfW: 6,
    halfL: 0.4,
    yaw: 0,
    material: 'barrier',
    envGroup: 'always',
  };
  const grid = new ColliderSpatialGrid([barrier]);
  const { body, visualizer } = buildTestCar();
  const chassisMesh = body.root.getObjectByName('M5_MainChassis') as THREE.Mesh;
  const posAttr = chassisMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const restPositions = new Float32Array(posAttr.array as Float32Array);

  // Collide at moderate 13 m/s (~47 km/h)
  const res = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 13.22, heading: 0, speed: 13.0 },
    grid,
    [],
    true,
  );
  assert.ok(res.impacts.length >= 1);
  const imp = res.impacts[0];
  assert.equal(imp.severity, 'moderate', `Expected moderate severity for 13 m/s barrier hit, got ${imp.severity}`);

  const dmg = applyImpactToDamageState(createInitialDamageState(), imp);
  visualizer.applyImpact(imp, dmg);

  assert.ok(dmg.overallDamage >= 0.10 && dmg.overallDamage < 0.28, `Moderate hit should produce moderate overall damage, got ${(dmg.overallDamage * 100).toFixed(1)}%`);

  let maxFrontMove = 0;
  let maxRearMove = 0;
  for (let i = 0; i < posAttr.count; i++) {
    const moved = Math.hypot(
      posAttr.getX(i) - restPositions[i * 3],
      posAttr.getY(i) - restPositions[i * 3 + 1],
      posAttr.getZ(i) - restPositions[i * 3 + 2],
    );
    if (restPositions[i * 3 + 2] > 1.4) maxFrontMove = Math.max(maxFrontMove, moved);
    if (restPositions[i * 3 + 2] < -1.0) maxRearMove = Math.max(maxRearMove, moved);
  }
  assert.ok(maxFrontMove > 0.015 && maxFrontMove < 0.065, `Moderate hit should leave noticeable localized dent (15-65mm), got ${(maxFrontMove * 1000).toFixed(1)}mm`);
  assert.equal(maxRearMove, 0, 'Moderate front barrier impact must remain localized and leave rear untouched');
});

test('Test 5: Crashing into a solid object at high speed produces severe localized deformation and proportional performance consequences', () => {
  const rock: WorldCollider = {
    id: 'solid_boulder_fast',
    kind: 'circle',
    x: 0.45,
    z: 20,
    radius: 0.75,
    material: 'stone',
    envGroup: 'outdoor',
  };
  const grid = new ColliderSpatialGrid([rock]);
  const { carRoot, chassis, body, visualizer } = buildTestCar();
  const chassisMesh = body.root.getObjectByName('M5_MainChassis') as THREE.Mesh;
  const posAttr = chassisMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const dmgAttr = chassisMesh.geometry.getAttribute('aDamage') as THREE.BufferAttribute;
  const restPositions = new Float32Array(posAttr.array as Float32Array);

  // High-speed 34 m/s (~122 km/h) crash into solid boulder
  const res = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 16.95, heading: 0, speed: 34.0 },
    grid,
    [],
    true,
  );
  assert.ok(res.impacts.length >= 1);
  const imp = res.impacts[0];
  assert.equal(imp.severity, 'severe', `Expected severe rating at 34 m/s into boulder, got ${imp.severity}`);

  const dmg = applyImpactToDamageState(createInitialDamageState(), imp);
  visualizer.applyImpact(imp, dmg);

  assert.ok(res.driveState.speed < 10, `Severe crash should dramatically arrest speed, got ${res.driveState.speed.toFixed(2)}`);
  assert.ok(dmg.frontLeft > dmg.frontRight, 'Left-offset crash must localize heavier damage to frontLeft');
  assert.equal(dmg.rearCenter, 0, 'Front crash must leave rear zone undamaged');

  const perf = computeDamageDriveConsequences(dmg);
  assert.ok(perf.powerScale < 0.92, `Severe high-speed damage must reduce powerScale, got ${perf.powerScale.toFixed(3)}`);

  let maxFrontMove = 0;
  let maxRearMove = 0;
  let maxScratch = 0;
  for (let i = 0; i < posAttr.count; i++) {
    const moved = Math.hypot(
      posAttr.getX(i) - restPositions[i * 3],
      posAttr.getY(i) - restPositions[i * 3 + 1],
      posAttr.getZ(i) - restPositions[i * 3 + 2],
    );
    if (restPositions[i * 3 + 2] > 1.4) maxFrontMove = Math.max(maxFrontMove, moved);
    if (restPositions[i * 3 + 2] < -1.0) maxRearMove = Math.max(maxRearMove, moved);
    maxScratch = Math.max(maxScratch, dmgAttr.getY(i));
  }
  assert.ok(maxFrontMove > 0.06, `Severe crash should cause major localized deformation (>60mm), got ${(maxFrontMove * 1000).toFixed(1)}mm`);
  assert.equal(maxRearMove, 0, 'Severe front crash must not deform untouched rear panels');
  assert.ok(maxScratch > 0.6, 'Severe crash should scrape deep paint/metal');

  const frontFascia = chassis.getObjectByName('M5_FrontFascia')!;
  assert.ok(frontFascia.position.y < -0.01, 'Severe front crash must misalign front fascia');

  // Verify persistence when driving away and full lossless restore on repair
  carRoot.position.set(55, 0, 110);
  carRoot.updateMatrixWorld(true);
  assert.ok(frontFascia.position.y < -0.01, 'Damage must persist when driving away');

  visualizer.resetDamage();
  assert.equal(frontFascia.position.y, 0);
  let residualDiff = 0;
  for (let i = 0; i < posAttr.count; i++) {
    residualDiff = Math.max(
      residualDiff,
      Math.abs(posAttr.getX(i) - restPositions[i * 3]),
      Math.abs(posAttr.getY(i) - restPositions[i * 3 + 1]),
      Math.abs(posAttr.getZ(i) - restPositions[i * 3 + 2]),
      dmgAttr.getX(i),
      dmgAttr.getY(i),
    );
  }
  assert.equal(residualDiff, 0, 'Repair must restore every mesh vertex and attribute to pristine');
});

test('Reverse collision, consecutive accumulation, and spatial hash grid efficiency remain accurate', () => {
  const obstacles: WorldCollider[] = [
    { id: 'obs_front', kind: 'circle', x: 0, z: 12, radius: 0.5, material: 'stone', envGroup: 'outdoor' },
    { id: 'obs_rear', kind: 'circle', x: 0, z: -12, radius: 0.5, material: 'metal', envGroup: 'always' },
  ];
  const grid = new ColliderSpatialGrid(obstacles);
  let dmg = createInitialDamageState();

  const hitFront = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: 9.1, heading: 0, speed: 11.0 },
    grid,
    [],
    true,
  );
  for (const imp of hitFront.impacts) dmg = applyImpactToDamageState(dmg, imp);
  const afterFront = dmg.frontCenter;
  const afterFrontOverall = dmg.overallDamage;
  assert.ok(afterFront > 0);

  const hitRear = resolveVehicleCollisions(
    { ...createInitialDriveState(), x: 0, z: -9.1, heading: 0, speed: -10.5 },
    grid,
    [],
    true,
  );
  for (const imp of hitRear.impacts) dmg = applyImpactToDamageState(dmg, imp);
  assert.equal(dmg.frontCenter, afterFront, 'Rear hit must preserve existing front damage');
  assert.ok(dmg.rearCenter > 0, 'Reverse hit must localize damage to rearCenter');
  assert.ok(dmg.overallDamage > afterFrontOverall, 'Multiple crashes must accumulate monotonically');

  // Verify spatial hash filters distant colliders
  const many: WorldCollider[] = [];
  for (let i = 0; i < 150; i++) {
    many.push({ id: `far_${i}`, kind: 'circle', x: 60 + (i % 10) * 14, z: 60 + Math.floor(i / 10) * 14, radius: 0.5, material: 'wood' });
  }
  many.push({ id: 'near_one', kind: 'circle', x: 3, z: 4, radius: 0.5, material: 'wood' });
  const bigGrid = new ColliderSpatialGrid(many);
  const nearby = bigGrid.queryNearby(0, 0, 8);
  assert.equal(nearby.length, 1);
  assert.equal(nearby[0].id, 'near_one');
});

test('Cinematic destruction scaling: low speed keeps parts intact, extreme front crash detaches bumper/hood, shatters glass, triggers slow-mo & unobstructed crash camera', () => {
  const { carRoot, chassis, visualizer, destruction, mats } = buildTestCar();
  const drive = { ...createInitialDriveState(), x: 0, z: 10, heading: 0, speed: 3.2 };
  carRoot.position.set(drive.x, 0, drive.z);

  // 1. Low-speed bump: zero detachments, zero broken glass, no slow-mo
  const lowImpact = {
    colliderId: 'curb_low',
    material: 'stone' as const,
    worldX: 0,
    worldY: 0.45,
    worldZ: 12.4,
    normalX: 0,
    normalZ: -1,
    localX: 0.1,
    localY: 0.45,
    localZ: 2.38,
    localInX: 0,
    localInZ: -1,
    impactSpeed: 3.2,
    tangentialSpeed: 0,
    impactEnergyKJ: 12,
    intensity: 0.14,
    severity: 'minor' as const,
    damageDelta: 0.04,
  };
  let dmg = applyImpactToDamageState(createInitialDamageState(), lowImpact);
  visualizer.applyImpact(lowImpact, dmg);
  const lowOut = destruction.applyImpact(lowImpact, dmg, drive, carRoot);
  assert.equal(lowOut.detachedParts.length, 0, 'Low-speed bump must not detach any parts');
  assert.equal(lowOut.glassEvents.length, 0, 'Low-speed bump must not crack or shatter glass');
  assert.equal(lowOut.triggerSlowMo, false);
  assert.equal(lowOut.triggerCinematicCam, false);

  // 2. Extreme high-speed frontal crash into concrete wall
  const fastDrive = { ...createInitialDriveState(), x: 0, z: 16, heading: 0, speed: 36 };
  carRoot.position.set(fastDrive.x, 0, fastDrive.z);
  const extremeFront = {
    colliderId: 'concrete_wall_extreme',
    material: 'building' as const,
    worldX: 0,
    worldY: 0.55,
    worldZ: 18.4,
    normalX: 0,
    normalZ: -1,
    localX: 0.05,
    localY: 0.55,
    localZ: 2.38,
    localInX: 0,
    localInZ: -1,
    impactSpeed: 36,
    tangentialSpeed: 0,
    impactEnergyKJ: 720,
    intensity: 0.92,
    severity: 'severe' as const,
    damageDelta: 0.72,
  };
  dmg = applyImpactToDamageState(dmg, extremeFront);
  visualizer.applyImpact(extremeFront, dmg);
  const extremeOut = destruction.applyImpact(extremeFront, dmg, fastDrive, carRoot);

  assert.ok(extremeOut.detachedParts.includes('frontBumper'), 'Extreme front crash must detach front bumper');
  assert.ok(extremeOut.detachedParts.includes('hood'), 'Extreme front crash must detach hood');
  assert.equal(destruction.isPartDetached('frontBumper'), true);
  assert.equal(destruction.isPartDetached('hood'), true);
  assert.equal(destruction.isPartDetached('rearBumper'), false, 'Front crash must not detach rear bumper');
  assert.equal(destruction.isPartDetached('trunk'), false, 'Front crash must not detach trunk');

  assert.equal(destruction.getGlassStage('headlightL'), 3, 'Left headlight must shatter');
  assert.equal(destruction.getGlassStage('headlightR'), 3, 'Right headlight must shatter');
  assert.equal(destruction.getGlassStage('windshield'), 3, 'Windshield must shatter in extreme frontal crash');
  assert.equal(destruction.getGlassStage('taillightL'), 0, 'Taillights must remain intact on front crash');
  assert.equal(destruction.getGlassStage('rearWindow'), 0, 'Rear window must remain intact on front crash');

  // Verify broken headlight LEDs switched to brokenLightOff material
  let foundExtinguishedHeadlightLed = false;
  chassis.traverse((o) => {
    if (o instanceof THREE.Mesh && o.userData?.lightZone === 'headlightL') {
      assert.equal(o.material, mats.brokenLightOff, 'Shattered headlight LED must extinguish');
      foundExtinguishedHeadlightLed = true;
    }
  });
  assert.ok(foundExtinguishedHeadlightLed, 'Should verify extinguished headlight LED meshes');

  // Verify slow-motion time dilation and unobstructed elevated cinematic camera
  assert.equal(extremeOut.triggerSlowMo, true, 'Extreme crash should trigger brief slow-motion');
  assert.equal(extremeOut.triggerCinematicCam, true, 'Extreme crash should trigger cinematic crash camera');
  assert.equal(destruction.isCinematicCameraActive(), true);
  const scaleMid = destruction.stepCinematic(0.25);
  assert.ok(scaleMid < 0.55 && scaleMid >= 0.25, `Slow-mo timeScale should dip cleanly, got ${scaleMid}`);
  const camPose = destruction.evaluateCinematicCamera(fastDrive.x, fastDrive.z);
  assert.equal(camPose.active, true);
  assert.ok(Number.isFinite(camPose.pos.x) && Number.isFinite(camPose.pos.y) && Number.isFinite(camPose.pos.z));
  assert.ok(camPose.pos.y >= 1.3, `Crash camera must stay elevated above ground, got y=${camPose.pos.y}`);
  // Advance past slow-mo & cinematic duration -> both return cleanly to normal
  for (let i = 0; i < 40; i++) destruction.stepCinematic(0.08);
  assert.equal(destruction.getCurrentTimeScale(), 1.0, 'Slow-motion must ease fully back to 1.0x');
  assert.equal(destruction.isCinematicCameraActive(), false, 'Cinematic camera must never permanently lock');

  // Verify glass shatter InstancedMesh & every car/detached mesh normal stays strictly finite & non-singular
  const fx = new M5CrashEffects();
  fx.emitImpact(extremeFront, '#d8e1ea');
  for (const g of extremeOut.glassEvents) {
    fx.emitGlassShatter(g.worldX, g.worldY, g.worldZ, g.normalX, g.normalZ, g.shardColorHex, g.shardCount, extremeFront.intensity);
  }
  fx.update(0.016);
  let totalActiveFx = 0;
  fx.root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      totalActiveFx += obj.count;
      const m = new THREE.Matrix4();
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, m);
        const det = m.determinant();
        assert.ok(Number.isFinite(det) && Math.abs(det) > 1e-8, `Glass/crash InstancedMesh slot ${i} has singular matrix`);
      }
    }
  });
  assert.ok(totalActiveFx > 20, 'Glass shatter and impact particles should emit active instances');
  fx.dispose();
  destruction.dispose();
});

test('All-direction & corner destruction: rear, left-side, and right-side high-speed impacts detach and shatter only the struck region', () => {
  // 1. Rear high-speed crash
  {
    const { carRoot, visualizer, destruction } = buildTestCar();
    const drive = { ...createInitialDriveState(), x: 0, z: 0, heading: 0, speed: -28 };
    const rearImpact = {
      colliderId: 'rear_pillar',
      material: 'stone' as const,
      worldX: 0,
      worldY: 0.52,
      worldZ: -2.4,
      normalX: 0,
      normalZ: 1,
      localX: 0,
      localY: 0.52,
      localZ: -2.38,
      localInX: 0,
      localInZ: 1,
      impactSpeed: 28,
      tangentialSpeed: 0,
      impactEnergyKJ: 540,
      intensity: 0.80,
      severity: 'severe' as const,
      damageDelta: 0.62,
    };
    const dmg = applyImpactToDamageState(createInitialDamageState(), rearImpact);
    visualizer.applyImpact(rearImpact, dmg);
    const out = destruction.applyImpact(rearImpact, dmg, drive, carRoot);
    assert.ok(out.detachedParts.includes('trunkSpoiler'), 'Rear crash must detach trunk spoiler');
    assert.ok(out.detachedParts.includes('rearBumper'), 'Rear crash must detach rear bumper');
    assert.ok(out.detachedParts.includes('trunk'), 'Rear crash must detach trunk lid');
    assert.equal(destruction.isPartDetached('frontBumper'), false);
    assert.equal(destruction.isPartDetached('hood'), false);
    assert.equal(destruction.getGlassStage('taillightL'), 3);
    assert.equal(destruction.getGlassStage('taillightR'), 3);
    assert.equal(destruction.getGlassStage('rearWindow'), 3);
    assert.equal(destruction.getGlassStage('headlightL'), 0);
    assert.equal(destruction.getGlassStage('headlightR'), 0);
    destruction.dispose();
  }

  // 2. Left-side (+X) high-speed impact
  {
    const { carRoot, visualizer, destruction } = buildTestCar();
    const drive = { ...createInitialDriveState(), x: 0, z: 0, heading: 0, speed: 24 };
    const leftSideImpact = {
      colliderId: 'left_guardrail',
      material: 'metal' as const,
      worldX: 0.96,
      worldY: 0.62,
      worldZ: 0.1,
      normalX: -1,
      normalZ: 0,
      localX: 0.95,
      localY: 0.62,
      localZ: 0.1,
      localInX: -1,
      localInZ: 0,
      impactSpeed: 25,
      tangentialSpeed: 6,
      impactEnergyKJ: 420,
      intensity: 0.72,
      severity: 'heavy' as const,
      damageDelta: 0.52,
    };
    const dmg = applyImpactToDamageState(createInitialDamageState(), leftSideImpact);
    visualizer.applyImpact(leftSideImpact, dmg);
    const out = destruction.applyImpact(leftSideImpact, dmg, drive, carRoot);
    assert.ok(out.detachedParts.includes('leftMirror'), 'Left side crash must snap left mirror');
    assert.ok(out.detachedParts.includes('leftDoor'), 'Heavy left side crash must detach left door');
    assert.equal(destruction.getGlassStage('frontSideL'), 3, 'Left front side window must shatter');
    assert.equal(destruction.getGlassStage('rearSideL'), 3, 'Left rear side window must shatter');
    assert.equal(destruction.isPartDetached('rightMirror'), false, 'Left hit must spare right mirror');
    assert.equal(destruction.isPartDetached('rightDoor'), false, 'Left hit must spare right door');
    assert.equal(destruction.getGlassStage('frontSideR'), 0, 'Left hit must spare right windows');
    destruction.dispose();
  }

  // 3. Right-side (-X) high-speed impact
  {
    const { carRoot, visualizer, destruction } = buildTestCar();
    const drive = { ...createInitialDriveState(), x: 0, z: 0, heading: 0, speed: 24 };
    const rightSideImpact = {
      colliderId: 'right_tree',
      material: 'wood' as const,
      worldX: -0.96,
      worldY: 0.62,
      worldZ: 0.1,
      normalX: 1,
      normalZ: 0,
      localX: -0.95,
      localY: 0.62,
      localZ: 0.1,
      localInX: 1,
      localInZ: 0,
      impactSpeed: 25,
      tangentialSpeed: 4,
      impactEnergyKJ: 420,
      intensity: 0.72,
      severity: 'heavy' as const,
      damageDelta: 0.52,
    };
    const dmg = applyImpactToDamageState(createInitialDamageState(), rightSideImpact);
    visualizer.applyImpact(rightSideImpact, dmg);
    const out = destruction.applyImpact(rightSideImpact, dmg, drive, carRoot);
    assert.ok(out.detachedParts.includes('rightMirror'), 'Right side crash must snap right mirror');
    assert.ok(out.detachedParts.includes('rightDoor'), 'Heavy right side crash must detach right door');
    assert.equal(destruction.getGlassStage('frontSideR'), 3, 'Right front side window must shatter');
    assert.equal(destruction.isPartDetached('leftDoor'), false, 'Right hit must spare left door');
    assert.equal(destruction.getGlassStage('frontSideL'), 0, 'Right hit must spare left windows');
    destruction.dispose();
  }
});

test('Detached parts simulate 3D rigid-body physics, settle on ground without NaNs, persist, and restore losslessly on repair', () => {
  const { carRoot, chassis, visualizer, destruction, mats } = buildTestCar();
  const frontBumperObj = chassis.getObjectByName('M5_FrontBumperAssembly')!;
  const hoodObj = chassis.getObjectByName('M5_HoodPivot')!;
  const origBumperParent = frontBumperObj.parent!;
  const origHoodParent = hoodObj.parent!;
  const origHoodPos = hoodObj.position.clone();

  const wallCollider: WorldCollider = {
    id: 'wall_debris_bounce',
    kind: 'obb',
    x: 0,
    z: 8,
    halfW: 8,
    halfL: 1.5,
    yaw: 0,
    material: 'building',
    envGroup: 'outdoor',
  };
  const grid = new ColliderSpatialGrid([wallCollider]);

  const drive = { ...createInitialDriveState(), x: 0, z: 4.1, heading: 0, speed: 34 };
  carRoot.position.set(drive.x, 0, drive.z);
  const crash = {
    colliderId: 'wall_debris_bounce',
    material: 'building' as const,
    worldX: 0,
    worldY: 0.5,
    worldZ: 6.5,
    normalX: 0,
    normalZ: -1,
    localX: 0,
    localY: 0.5,
    localZ: 2.38,
    localInX: 0,
    localInZ: -1,
    impactSpeed: 34,
    tangentialSpeed: 0,
    impactEnergyKJ: 640,
    intensity: 0.88,
    severity: 'severe' as const,
    damageDelta: 0.68,
  };
  const dmg = applyImpactToDamageState(createInitialDamageState(), crash);
  visualizer.applyImpact(crash, dmg);
  destruction.applyImpact(crash, dmg, drive, carRoot);

  assert.ok(destruction.getActiveDetachedBodyCount() >= 2, 'Should spawn detached rigid bodies');
  assert.equal(destruction.hasMovingDetachedBodies(), true);

  // Step detached-part 3D physics over 6 seconds -> must move, stay above ground, never NaN, and settle to rest
  for (let step = 0; step < 200; step++) {
    destruction.updateDetachedParts(0.03, grid, true);
  }

  for (const wrapper of destruction.detachedRoot.children) {
    assert.ok(
      Number.isFinite(wrapper.position.x) &&
        Number.isFinite(wrapper.position.y) &&
        Number.isFinite(wrapper.position.z),
      `Detached wrapper ${wrapper.name} must stay finite`,
    );
    assert.ok(wrapper.position.y >= 0.03, `Detached wrapper ${wrapper.name} must stay above ground`);
  }
  assert.equal(destruction.hasMovingDetachedBodies(), false, 'Detached parts should settle cleanly to rest');

  // Verify persistence when driving away
  carRoot.position.set(40, 0, -60);
  carRoot.updateMatrixWorld(true);
  assert.equal(destruction.isPartDetached('frontBumper'), true);
  assert.equal(destruction.getGlassStage('windshield'), 3);

  // Verify lossless repair restores every detached part, every glass pane, and every LED
  destruction.resetAll();
  visualizer.resetDamage();

  assert.equal(destruction.getActiveDetachedBodyCount(), 0);
  assert.equal(destruction.detachedRoot.children.length, 0);
  assert.equal(destruction.isPartDetached('frontBumper'), false);
  assert.equal(destruction.isPartDetached('hood'), false);
  assert.equal(frontBumperObj.parent, origBumperParent, 'Front bumper must re-attach to factory parent');
  assert.equal(hoodObj.parent, origHoodParent, 'Hood must re-attach to factory parent');
  assert.ok(hoodObj.position.distanceTo(origHoodPos) < 1e-6, 'Hood position must restore to exact rest pose');
  assert.equal(destruction.getGlassStage('windshield'), 0);
  assert.equal(destruction.getGlassStage('headlightL'), 0);
  assert.equal(destruction.getGlassStage('headlightR'), 0);

  let restoredHeadlightLed = false;
  chassis.traverse((o) => {
    if (o instanceof THREE.Mesh && o.userData?.lightZone === 'headlightL') {
      assert.notEqual(o.material, mats.brokenLightOff, 'Repair must restore original headlight LED material');
      restoredHeadlightLed = true;
    }
  });
  assert.ok(restoredHeadlightLed);
  destruction.dispose();
});

