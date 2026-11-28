import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildM5Body } from './m5BodyBuilder';
import { buildM5RearFascia } from './m5RearBuilder';
import { evaluateBodyStation } from './m5GeometryMath';
import { M5MaterialLibrary } from './m5Materials';
import {
  ColliderSpatialGrid,
  DynamicVehicleState,
  ImpactEvent,
  PLAYER_OBB_HALF_L,
  PLAYER_OBB_HALF_W,
  WorldCollider,
} from './m5CollisionPhysics';
import {
  M5WalkInput,
  PLAYER_EYE_HEIGHT,
  PLAYER_WALK_RADIUS,
  createExitWalkState,
  evaluateWalkInteraction,
  stepM5WalkPhysics,
} from './m5WalkPhysics';
import {
  MAX_CRASHES_BEFORE_BREAKDOWN,
  applyImpactToDamageState,
  computeDamageDriveConsequences,
  createInitialDamageState,
} from './m5VehicleDamage';
import {
  createInitialDriveState,
  stepM5DrivePhysics,
} from './m5DrivePhysics';

function createHeadlessMaterials(): M5MaterialLibrary {
  const fallback = new THREE.MeshStandardMaterial({ color: 0x808080 });
  return new Proxy({} as M5MaterialLibrary, {
    get(_target, prop) {
      if (prop === 'dispose') return () => {};
      if (prop === 'setPaintFinish') return () => {};
      if (prop === 'setLightMode') return () => {};
      if (prop === 'setBrakeLightIntensity') return () => {};
      return fallback;
    },
  });
}

test('Openable hood & trunk include detailed V8 engine bay, underside liners, struts, and lifted spoiler with zero poke-through', () => {
  const mats = createHeadlessMaterials();
  const body = buildM5Body(mats);
  const rear = buildM5RearFascia(mats, body.trunkContent);

  const root = new THREE.Group();
  root.add(body.root);
  root.add(rear);
  root.updateMatrixWorld(true);

  const engineBay = root.getObjectByName('M5_EngineBay');
  const hoodStruts = root.getObjectByName('M5_HoodGasStruts');
  const hoodUnderside = root.getObjectByName('M5_HoodUndersideDetail');
  const trunkCavity = root.getObjectByName('M5_TrunkCavity');
  const trunkUnderside = root.getObjectByName('M5_TrunkUndersideDetail');
  const spoiler = body.trunkContent.getObjectByName('M5_TrunkSpoiler');

  assert.ok(engineBay, 'Detailed Twin-Turbo V8 engine bay group must exist');
  assert.ok(hoodStruts, 'Telescoping hood gas struts group must exist');
  assert.ok(hoodUnderside, 'Hood underside insulation & latch group must exist');
  assert.ok(trunkCavity, 'Detailed carpeted trunk cavity group must exist');
  assert.ok(trunkUnderside, 'Trunk lid underside liner & warning triangle group must exist');
  assert.ok(spoiler, 'Ducktail spoiler must be mounted on M5_TrunkContent so it lifts with the trunk lid');
  assert.equal(spoiler.userData.interactiveType, 'trunk', 'Spoiler should be clickable as trunk');

  const hoodPanel = body.hoodContent.getObjectByName('M5_HoodPanel');
  const trunkPanel = body.trunkContent.getObjectByName('M5_TrunkPanel');
  assert.equal(hoodPanel?.userData.interactiveType, 'hood');
  assert.equal(trunkPanel?.userData.interactiveType, 'trunk');

  // Verify substantial engine bay detail mesh count & finite vertex data
  let engineMeshCount = 0;
  const worldPos = new THREE.Vector3();
  const box = new THREE.Box3();
  engineBay.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    engineMeshCount++;
    const posAttr = child.geometry.getAttribute('position');
    assert.ok(posAttr && posAttr.count > 0, `Engine mesh ${child.name} has vertices`);

    box.setFromObject(child);
    assert.ok(
      Number.isFinite(box.min.x) && Number.isFinite(box.max.y) && Number.isFinite(box.max.z),
      `Engine mesh ${child.name} bounds must be finite`,
    );

    // Sample mesh top center to verify zero poke-through above closed painted hood skin
    const midX = (box.min.x + box.max.x) * 0.5;
    const midZ = (box.min.z + box.max.z) * 0.5;
    if (midZ > 1.02 && midZ < 2.24) {
      const st = evaluateBodyStation(midZ);
      const frac = Math.min(1, Math.abs(midX) / Math.max(0.01, st.shoulderX));
      const hoodTopY = st.centerTopY + (st.shoulderY - st.centerTopY) * (frac * frac);
      assert.ok(
        box.max.y <= hoodTopY + 0.012,
        `Engine bay component ${child.name || 'unnamed'} (maxY=${box.max.y.toFixed(3)} at z=${midZ.toFixed(2)}, x=${midX.toFixed(2)}) must stay under closed hood skin (${hoodTopY.toFixed(3)})`,
      );
    }
  });
  assert.ok(engineMeshCount >= 35, `Expected rich V8 engine bay (>= 35 meshes), got ${engineMeshCount}`);

  // Verify trunk cavity sits beneath closed trunk deck
  let trunkMeshCount = 0;
  trunkCavity.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    trunkMeshCount++;
    box.setFromObject(child);
    const midZ = (box.min.z + box.max.z) * 0.5;
    const deckY = evaluateBodyStation(midZ).centerTopY;
    assert.ok(
      box.max.y <= deckY + 0.01,
      `Trunk cavity component (maxY=${box.max.y.toFixed(3)} at z=${midZ.toFixed(2)}) must stay below closed trunk deck (${deckY.toFixed(3)})`,
    );
  });
  assert.ok(trunkMeshCount >= 12, `Expected detailed trunk cavity (>= 12 meshes), got ${trunkMeshCount}`);

  // Test telescoping gas struts extension kinematics as hood opens
  body.updateHoodStruts(0, false);
  assert.equal(hoodStruts.visible, true, 'Installed struts stay seated in fender aprons when closed');
  const closedCylinder = hoodStruts.children[0] as THREE.Mesh;
  const closedRod = hoodStruts.children[1] as THREE.Mesh;
  const closedRodY = closedRod.position.y;
  const closedRodScale = closedRod.scale.y;

  body.updateHoodStruts(0.90, false);
  assert.equal(hoodStruts.visible, true, 'Struts stay visible as hood opens');
  closedCylinder.getWorldPosition(worldPos);
  assert.ok(
    Number.isFinite(worldPos.x) && Number.isFinite(worldPos.y) && Number.isFinite(worldPos.z),
    'Strut transforms must stay finite when hood is open',
  );
  assert.ok(
    closedRod.position.y > closedRodY + 0.18,
    `Chrome strut piston must lift significantly when hood opens (${closedRodY.toFixed(3)} -> ${closedRod.position.y.toFixed(3)})`,
  );
  assert.ok(
    closedRod.scale.y > closedRodScale,
    `Telescoping strut rod extends as hood opens (${closedRodScale.toFixed(3)} -> ${closedRod.scale.y.toFixed(3)})`,
  );

  body.updateHoodStruts(0.90, true);
  assert.equal(hoodStruts.visible, false, 'Struts hide if hood is detached in crash');
});

test('First-person walk physics spawns outside driver door, walks/sprints, and blocks clipping into car or walls', () => {
  const wall: WorldCollider = {
    id: 'test-wall',
    kind: 'obb',
    x: 4.5,
    z: 0,
    yaw: 0,
    halfW: 0.4,
    halfL: 4.0,
    material: 'building',
    envGroup: 'always',
  };
  const grid = new ColliderSpatialGrid([wall]);
  const npcs: DynamicVehicleState[] = [];

  const carX = 0;
  const carZ = 0;
  const carHeading = 0;

  let walk = createExitWalkState(carX, carZ, carHeading, grid, npcs, true);
  assert.equal(walk.eyeHeight, PLAYER_EYE_HEIGHT);
  assert.ok(walk.x > PLAYER_OBB_HALF_W + PLAYER_WALK_RADIUS - 0.01, 'Spawn must be outside driver flank');

  // Walk directly toward the car center (-X direction: yaw = -PI/2)
  walk = { ...walk, yaw: -Math.PI / 2 };
  const forwardInput: M5WalkInput = {
    forward: true,
    backward: false,
    strafeLeft: false,
    strafeRight: false,
    sprint: false,
  };

  for (let i = 0; i < 90; i++) {
    walk = stepM5WalkPhysics(walk, forwardInput, 1 / 60, carX, carZ, carHeading, grid, npcs, true);
  }
  assert.ok(
    walk.x >= PLAYER_OBB_HALF_W + PLAYER_WALK_RADIUS - 0.02,
    `Player must not clip into car body (x=${walk.x.toFixed(3)})`,
  );

  // Turn away (+X) and walk toward the wall at x=4.5 (left face at x=4.1)
  walk = { ...walk, yaw: Math.PI / 2, vx: 0, vz: 0 };
  const startX = walk.x;
  const walkOnce = stepM5WalkPhysics(walk, forwardInput, 0.05, carX, carZ, carHeading, grid, npcs, true);
  const sprintOnce = stepM5WalkPhysics(
    walk,
    { ...forwardInput, sprint: true },
    0.05,
    carX,
    carZ,
    carHeading,
    grid,
    npcs,
    true,
  );
  assert.ok(sprintOnce.x - startX > walkOnce.x - startX, 'Sprint must cover more distance than normal walk');

  for (let i = 0; i < 150; i++) {
    walk = stepM5WalkPhysics(
      walk,
      { ...forwardInput, sprint: true },
      1 / 60,
      carX,
      carZ,
      carHeading,
      grid,
      npcs,
      true,
    );
  }
  assert.ok(
    walk.x <= 4.1 - PLAYER_WALK_RADIUS + 0.02,
    `Player must stop against solid wall (x=${walk.x.toFixed(3)})`,
  );
});

test('Contextual on-foot interaction detects hood, trunk, driver door, and skips detached panels', () => {
  const basePanels = {
    leftDoorOpen: false,
    rightDoorOpen: false,
    hoodOpen: false,
    trunkOpen: false,
  };

  // Standing in front of hood facing -Z (yaw = PI)
  const frontPrompt = evaluateWalkInteraction(
    {
      x: 0,
      z: 3.1,
      yaw: Math.PI,
      pitch: -0.2,
      vx: 0,
      vz: 0,
      bobPhase: 0,
      bobAmount: 0,
      eyeHeight: PLAYER_EYE_HEIGHT,
      isMoving: false,
      isSprinting: false,
    },
    0,
    0,
    0,
    basePanels,
  );
  assert.equal(frontPrompt?.target, 'hood');
  assert.match(frontPrompt?.label ?? '', /Open Hood/);

  // Standing behind trunk facing +Z (yaw = 0) with trunk open
  const rearPrompt = evaluateWalkInteraction(
    {
      x: 0,
      z: -3.2,
      yaw: 0,
      pitch: -0.15,
      vx: 0,
      vz: 0,
      bobPhase: 0,
      bobAmount: 0,
      eyeHeight: PLAYER_EYE_HEIGHT,
      isMoving: false,
      isSprinting: false,
    },
    0,
    0,
    0,
    { ...basePanels, trunkOpen: true },
  );
  assert.equal(rearPrompt?.target, 'trunk');
  assert.match(rearPrompt?.label ?? '', /Close Trunk/);

  // Standing beside driver door facing car (-X, yaw = -PI/2)
  const doorPrompt = evaluateWalkInteraction(
    {
      x: 1.72,
      z: 0.25,
      yaw: -Math.PI / 2,
      pitch: -0.1,
      vx: 0,
      vz: 0,
      bobPhase: 0,
      bobAmount: 0,
      eyeHeight: PLAYER_EYE_HEIGHT,
      isMoving: false,
      isSprinting: false,
    },
    0,
    0,
    0,
    basePanels,
  );
  assert.equal(doorPrompt?.target, 'doorLeft');
  assert.equal(doorPrompt?.canEnterCar, true);

  // If hood is detached in a severe crash, front nose should not prompt to open hood
  const detachedHoodPrompt = evaluateWalkInteraction(
    {
      x: 0,
      z: 3.1,
      yaw: Math.PI,
      pitch: -0.2,
      vx: 0,
      vz: 0,
      bobPhase: 0,
      bobAmount: 0,
      eyeHeight: PLAYER_EYE_HEIGHT,
      isMoving: false,
      isSprinting: false,
    },
    0,
    0,
    0,
    { ...basePanels, hoodDetached: true },
  );
  assert.equal(detachedHoodPrompt, null);
});

test('Repeated real crashes break the engine so the car cannot run, while tiny scuffs cause zero mechanical wear', () => {
  let damage = createInitialDamageState();

  const makeImpact = (overrides: Partial<ImpactEvent>): ImpactEvent => ({
    colliderId: 'test-barrier',
    material: 'barrier',
    worldX: 0,
    worldY: 0.55,
    worldZ: 2.38,
    normalX: 0,
    normalZ: -1,
    localX: 0.2,
    localY: 0.55,
    localZ: 2.35,
    localInX: 0,
    localInZ: -1,
    impactSpeed: 1.4,
    tangentialSpeed: 0,
    impactEnergyKJ: 1.8,
    intensity: 0.04,
    severity: 'scuff',
    damageDelta: 0.015,
    ...overrides,
  });

  // 1. Repeated very low-speed scuffs should NOT wear down the engine or trigger breakdown
  for (let i = 0; i < 10; i++) {
    damage = applyImpactToDamageState(damage, makeImpact({}));
  }
  assert.equal(damage.significantCrashCount, 0, 'Tiny low-speed scuffs must not count as significant crashes');
  assert.equal(damage.engineHealth, 1.0, 'Tiny low-speed scuffs must not degrade engine health');
  assert.equal(damage.engineBroken, false, 'Tiny low-speed scuffs must never break the engine');

  // 2. Repeated moderate/heavy crashes progressively degrade engine health and eventually break the car
  for (let i = 0; i < MAX_CRASHES_BEFORE_BREAKDOWN; i++) {
    damage = applyImpactToDamageState(
      damage,
      makeImpact({
        localX: i % 2 === 0 ? 0.35 : -0.35,
        localZ: 2.38,
        impactSpeed: 11.5,
        material: 'building',
        impactEnergyKJ: 120,
        intensity: 0.42,
        severity: 'moderate',
        damageDelta: 0.22,
      }),
    );
  }

  assert.equal(damage.engineBroken, true, 'Repeated crashes must break the engine');
  assert.ok(damage.engineHealth <= 0.05, `Broken engine health should be near 0 (got ${damage.engineHealth})`);

  const consequences = computeDamageDriveConsequences(damage);
  assert.equal(consequences.engineBroken, true);
  assert.equal(consequences.powerScale, 0, 'Broken engine must deliver zero drive power');
  assert.ok(consequences.rattleIntensity >= 0.9, 'Broken engine should report high rattle intensity');

  // 3. Even if caller passes engineRunning=true and full throttle, drive physics refuses to run
  let drive = createInitialDriveState();
  const fullThrottle = {
    throttle: true,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  for (let i = 0; i < 90; i++) {
    drive = stepM5DrivePhysics(drive, fullThrottle, 1 / 60, true, 1.0, consequences);
  }
  assert.equal(drive.speed, 0, 'Car with broken engine must not accelerate');
  assert.equal(drive.gear, 'P', 'Car with broken engine must stay parked/stalled');
  assert.ok(drive.rpm < 1, `Car with broken engine must decay to 0 RPM (got ${drive.rpm})`);
});

test('3D V8 engine rattle animation rocks the engine block on startup/running/failed-crank and spins radiator fans', () => {
  const mats = createHeadlessMaterials();
  const body = buildM5Body(mats);
  body.root.updateMatrixWorld(true);

  const engineCore = body.root.getObjectByName('M5_EngineVibratingCore');
  const fanL = body.root.getObjectByName('M5_RadiatorFan_L');
  const fanR = body.root.getObjectByName('M5_RadiatorFan_R');

  assert.ok(engineCore, 'Vibrating V8 engine core group must exist');
  assert.ok(fanL && fanR, 'Twin electric radiator fans must exist');

  // Startup cranking produces noticeable shudder & torque roll
  body.updateEngineAnimation({
    dt: 0.05,
    timeSec: 0.32,
    engineState: 'starting',
    startupProgress: 0.22,
    rpm: 1650,
    throttleLoad: 0,
    engineHealth: 1.0,
    engineBroken: false,
    failedCrankProgress: 0,
  });
  const crankRoll = Math.abs(engineCore.rotation.z);
  assert.ok(
    crankRoll > 0.004 && Number.isFinite(crankRoll),
    `Engine must visibly rock during starter cranking (got roll=${crankRoll.toFixed(5)} rad)`,
  );

  // Running at revving throttle spins fans and tilts engine with torque reaction
  const fanBefore = fanL.rotation.z;
  body.updateEngineAnimation({
    dt: 0.1,
    timeSec: 1.25,
    engineState: 'running',
    startupProgress: 1.0,
    rpm: 5200,
    throttleLoad: 1.0,
    engineHealth: 0.45,
    engineBroken: false,
    failedCrankProgress: 0,
  });
  assert.ok(
    Math.abs(fanL.rotation.z - fanBefore) > 0.3,
    'Electric cooling fans must spin while V8 is running',
  );
  assert.ok(
    Math.abs(engineCore.rotation.z) > 0.008,
    'Running V8 under throttle/damage must exhibit torque roll and rattle',
  );

  // Failed crank attempt when engine is broken still shudders weakly without running
  body.updateEngineAnimation({
    dt: 0.05,
    timeSec: 2.1,
    engineState: 'off',
    startupProgress: 0,
    rpm: 0,
    throttleLoad: 0,
    engineHealth: 0,
    engineBroken: true,
    failedCrankProgress: 0.35,
  });
  assert.ok(
    Math.abs(engineCore.rotation.z) > 0.001,
    'Failed starter crank on a broken engine should produce a visible dead shudder',
  );

  // Engine completely off & idle settles cleanly back to rest
  for (let i = 0; i < 40; i++) {
    body.updateEngineAnimation({
      dt: 0.05,
      timeSec: 3.0 + i * 0.05,
      engineState: 'off',
      startupProgress: 0,
      rpm: 0,
      throttleLoad: 0,
      engineHealth: 1.0,
      engineBroken: false,
      failedCrankProgress: 0,
    });
  }
  assert.ok(
    Math.abs(engineCore.rotation.z) < 0.0005 && Math.abs(engineCore.position.x) < 0.0005,
    'Engine core must settle back to zero rest offset when switched off',
  );
});
