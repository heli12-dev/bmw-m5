import * as THREE from 'three';
import { M5MaterialLibrary } from './m5Materials';
import { evaluateBodyStation } from './m5GeometryMath';

export interface EngineAnimationParams {
  dt: number;
  timeSec: number;
  engineState: 'off' | 'starting' | 'running';
  startupProgress: number; // 0..1 while starting
  rpm: number;
  throttleLoad: number; // 0..1
  engineHealth: number; // 0..1
  engineBroken: boolean;
  failedCrankProgress: number; // 0..1 transient shudder when trying to start a broken engine
}

export interface M5EngineBayAndTrunkHandles {
  structuralBaysGroup: THREE.Group;
  updateHoodStruts: (hoodOpenAngle: number, hoodDetached: boolean) => void;
  updateEngineAnimation: (params: EngineAnimationParams) => void;
}

const _strutBase = new THREE.Vector3();
const _strutUpper = new THREE.Vector3();
const _strutDir = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);

/**
 * Create a high-detail procedural metallic plaque texture for the V8 engine cover crest.
 */
function createEnginePlaqueMaterial(): THREE.MeshStandardMaterial {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({
      color: 0x22262e,
      roughness: 0.34,
      metalness: 0.78,
    });
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 512, 192);
    grad.addColorStop(0, '#181c23');
    grad.addColorStop(0.5, '#252b35');
    grad.addColorStop(1, '#14181f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 192);

    // Subtle brushed metal micro-lines
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    for (let y = 4; y < 192; y += 4) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }

    // Aurelia tri-stripe left accent
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(28, 34, 14, 124);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(46, 34, 14, 124);
    ctx.fillStyle = '#e11d48';
    ctx.fillRect(64, 34, 14, 124);

    // Crisp engraved typography
    ctx.fillStyle = '#f1f5f9';
    ctx.font = '700 44px system-ui, -apple-system, sans-serif';
    ctx.fillText('AURELIA APEX', 102, 86);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 24px monospace';
    ctx.fillText('4.4L TWIN-TURBO V8 · 640 HP', 104, 134);

    // Outer milled border
    ctx.strokeStyle = 'rgba(203,213,225,0.45)';
    ctx.lineWidth = 5;
    ctx.strokeRect(8, 8, 496, 176);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.32,
    metalness: 0.72,
  });
}

/**
 * Build the richly detailed Twin-Turbo V8 engine bay, telescoping hydraulic hood gas struts,
 * stamped underside hood insulation/ribs/latch, detailed carpeted trunk compartment,
 * and trunk lid underside trim. Every component sits strictly below the closed painted
 * hood & trunk outer skins so closed shutlines stay 100% flush with zero poke-through.
 */
export function buildDetailedEngineBayAndTrunk(
  materials: M5MaterialLibrary,
  hoodContent: THREE.Group,
  trunkContent: THREE.Group,
  hoodRearZ: number,
  trunkFrontZ: number,
): M5EngineBayAndTrunkHandles {
  const structuralBaysGroup = new THREE.Group();
  structuralBaysGroup.name = 'M5_StructuralBays';

  // Reusable local accent materials (disposed cleanly by M5SceneManager scene traversal)
  const coolantTankMat = new THREE.MeshPhysicalMaterial({
    color: 0xd9e4eb,
    roughness: 0.34,
    metalness: 0.02,
    transparent: true,
    opacity: 0.78,
  });
  const washerCapBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1d6fe2,
    roughness: 0.42,
    metalness: 0.08,
  });
  const hazardYellowMat = new THREE.MeshStandardMaterial({
    color: 0xe6b422,
    roughness: 0.45,
    metalness: 0.08,
  });
  const batteryRedMat = new THREE.MeshStandardMaterial({
    color: 0xb91c1c,
    roughness: 0.42,
    metalness: 0.14,
  });
  const castAluminumMat = new THREE.MeshStandardMaterial({
    color: 0x9aa3ad,
    roughness: 0.46,
    metalness: 0.78,
  });
  const braidedSteelMat = new THREE.MeshStandardMaterial({
    color: 0xbac4cf,
    roughness: 0.34,
    metalness: 0.88,
  });
  const coolantHoseMat = new THREE.MeshStandardMaterial({
    color: 0x16191f,
    roughness: 0.78,
    metalness: 0.04,
  });
  const trunkCarpetMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e24,
    roughness: 0.92,
    metalness: 0.02,
  });
  const emergencyGlowMat = new THREE.MeshStandardMaterial({
    color: 0x86efac,
    emissive: 0x22c55e,
    emissiveIntensity: 0.55,
    roughness: 0.45,
    metalness: 0.05,
  });
  const stripeBlueMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.32,
    metalness: 0.25,
  });
  const stripeAmberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.32,
    metalness: 0.25,
  });
  const stripeCrimsonMat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    roughness: 0.32,
    metalness: 0.25,
  });
  const enginePlaqueMat = createEnginePlaqueMaterial();

  // ===========================================================================
  // 1. DETAILED TWIN-TURBO 4.4L V8 ENGINE BAY (M5_EngineBay)
  // ===========================================================================
  const engineBay = new THREE.Group();
  engineBay.name = 'M5_EngineBay';

  // Lower structural floorpan & subframe rails
  const bayFloor = new THREE.Mesh(
    new THREE.BoxGeometry(1.16, 0.05, 1.24),
    materials.interiorShell,
  );
  bayFloor.position.set(0, 0.32, 1.59);
  engineBay.add(bayFloor);

  // Rear firewall bulkhead & cowl wiper tray behind the V8
  const firewall = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.44, 0.07),
    materials.interiorShell,
  );
  firewall.position.set(0, 0.54, 0.99);
  engineBay.add(firewall);

  const cowlTray = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 0.05, 0.14),
    materials.matteBlackPlastic,
  );
  cowlTray.position.set(0, 0.74, 1.04);
  engineBay.add(cowlTray);

  // Sculpted inner fender aprons, strut towers, and shock top-mount hardware
  for (const side of [1, -1]) {
    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.34, 1.18),
      materials.interiorShell,
    );
    apron.position.set(0.57 * side, 0.50, 1.58);
    engineBay.add(apron);

    // Painted upper fender inner lip flange with row of metallic bolts
    const upperRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.032, 1.14),
      materials.matteBlackPlastic,
    );
    upperRail.position.set(0.56 * side, 0.67, 1.58);
    upperRail.rotation.x = 0.07;
    engineBay.add(upperRail);

    for (let b = 0; b < 5; b++) {
      const bolt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6),
        castAluminumMat,
      );
      bolt.position.set(0.565 * side, 0.692 - b * 0.018, 1.16 + b * 0.22);
      engineBay.add(bolt);
    }

    // Cast aluminum shock strut tower dome
    const strutTower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.115, 0.145, 0.28, 18),
      materials.matteBlackPlastic,
    );
    strutTower.position.set(0.45 * side, 0.55, 1.46);
    engineBay.add(strutTower);

    // Top-mount machined strut ring + 3 mounting studs + gold anodized center damper nut
    const strutRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.075, 0.012, 8, 20),
      castAluminumMat,
    );
    strutRing.rotation.x = Math.PI / 2;
    strutRing.position.set(0.45 * side, 0.692, 1.46);
    engineBay.add(strutRing);

    const damperCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.028, 0.026, 12),
      materials.brakeCaliperGold,
    );
    damperCap.position.set(0.45 * side, 0.70, 1.46);
    engineBay.add(damperCap);

    for (let s = 0; s < 3; s++) {
      const ang = (s / 3) * Math.PI * 2 + 0.35;
      const stud = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.007, 0.02, 8),
        materials.chrome,
      );
      stud.position.set(
        0.45 * side + Math.cos(ang) * 0.075,
        0.702,
        1.46 + Math.sin(ang) * 0.075,
      );
      engineBay.add(stud);
    }
  }

  // Twin-Tube Forged Aluminum & Carbon V-Strut Tower Brace spanning across the engine bay
  const braceMainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.45, 0.705, 1.46),
    new THREE.Vector3(-0.24, 0.735, 1.38),
    new THREE.Vector3(0.0, 0.742, 1.35),
    new THREE.Vector3(0.24, 0.735, 1.38),
    new THREE.Vector3(0.45, 0.705, 1.46),
  ]);
  const braceMain = new THREE.Mesh(
    new THREE.TubeGeometry(braceMainCurve, 28, 0.017, 10, false),
    materials.chrome,
  );
  braceMain.castShadow = true;
  engineBay.add(braceMain);

  for (const side of [1, -1]) {
    const vArm = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.45 * side, 0.702, 1.46),
      new THREE.Vector3(0.25 * side, 0.735, 1.24),
      new THREE.Vector3(0.09 * side, 0.752, 1.05),
    ]);
    const vArmMesh = new THREE.Mesh(
      new THREE.TubeGeometry(vArm, 16, 0.013, 8, false),
      materials.carbonRoof,
    );
    engineBay.add(vArmMesh);
  }

  // ---------------------------------------------------------------------------
  // TWIN-TURBO 4.4L V8 ENGINE CORE (Pivoted at Center of Mass for Startup Rattle & Torque Roll)
  // ---------------------------------------------------------------------------
  const ENGINE_PIVOT_X = 0;
  const ENGINE_PIVOT_Y = 0.54;
  const ENGINE_PIVOT_Z = 1.54;

  const engineCorePivot = new THREE.Group();
  engineCorePivot.name = 'M5_EngineVibratingCore';
  engineCorePivot.position.set(ENGINE_PIVOT_X, ENGINE_PIVOT_Y, ENGINE_PIVOT_Z);

  const engineCoreContent = new THREE.Group();
  engineCoreContent.position.set(-ENGINE_PIVOT_X, -ENGINE_PIVOT_Y, -ENGINE_PIVOT_Z);
  engineCorePivot.add(engineCoreContent);
  engineBay.add(engineCorePivot);

  const v8CoreBlock = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.26, 0.74),
    castAluminumMat,
  );
  v8CoreBlock.position.set(0, 0.47, 1.50);
  engineCoreContent.add(v8CoreBlock);

  // Sculpted Carbon-Fiber Center Engine Shroud & Aurelia Plaque
  const plenumBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.068, 0.60),
    materials.carbonRoof,
  );
  plenumBase.position.set(0, 0.655, 1.49);
  plenumBase.castShadow = true;
  engineCoreContent.add(plenumBase);

  // Raised center rib & engraved V8 plaque
  const plenumCrest = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.018, 0.38),
    materials.glossBlack,
  );
  plenumCrest.position.set(0, 0.696, 1.49);
  engineCoreContent.add(plenumCrest);

  const plaquePlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.22, 0.082),
    enginePlaqueMat,
  );
  plaquePlane.rotation.x = -Math.PI / 2;
  plaquePlane.position.set(0, 0.707, 1.52);
  engineCoreContent.add(plaquePlane);

  // Tri-stripe accent strips along front of carbon cover
  const stripeColors = [stripeBlueMat, stripeAmberMat, stripeCrimsonMat];
  for (let i = 0; i < 3; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.008, 0.14), stripeColors[i]);
    st.position.set(-0.022 + i * 0.022, 0.702, 1.69);
    engineCoreContent.add(st);
  }

  // Oil filler cap on front-left of engine cover
  const oilCapBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.032, 0.024, 16),
    materials.matteBlackPlastic,
  );
  oilCapBase.position.set(0.13, 0.70, 1.72);
  engineCoreContent.add(oilCapBase);

  const oilCapGrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.012, 0.014),
    hazardYellowMat,
  );
  oilCapGrip.position.set(0.13, 0.715, 1.72);
  engineCoreContent.add(oilCapGrip);

  // Left & Right Cylinder Banks: Valve Covers, 8 Ignition Coils, Fuel Rails, Charge Coolers, Turbos, Airboxes
  for (const side of [1, -1]) {
    // Angled bronze-gold cylinder head valve cover
    const valveCover = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.085, 0.66),
      materials.brakeCaliperGold,
    );
    valveCover.position.set(0.245 * side, 0.595, 1.50);
    valveCover.rotation.z = -side * 0.34;
    valveCover.castShadow = true;
    engineCoreContent.add(valveCover);

    // High-pressure billet fuel rail running along each cylinder bank
    const fuelRail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.60, 10),
      braidedSteelMat,
    );
    fuelRail.rotation.x = Math.PI / 2;
    fuelRail.position.set(0.185 * side, 0.648, 1.50);
    engineCoreContent.add(fuelRail);

    // 4 Individual Ignition Coil Packs per bank (8 total V8 cylinders!)
    for (let c = 0; c < 4; c++) {
      const cz = 1.26 + c * 0.155;
      const coil = new THREE.Mesh(
        new THREE.BoxGeometry(0.042, 0.026, 0.042),
        materials.glossBlack,
      );
      coil.position.set(0.262 * side, 0.635, cz);
      coil.rotation.z = -side * 0.34;
      engineCoreContent.add(coil);

      const coilBoot = new THREE.Mesh(
        new THREE.BoxGeometry(0.016, 0.014, 0.022),
        batteryRedMat,
      );
      coilBoot.position.set(0.282 * side, 0.642, cz);
      coilBoot.rotation.z = -side * 0.34;
      engineCoreContent.add(coilBoot);
    }

    // Twin Liquid-to-Air Charge Intercooler Boxes flanking the front V-valley
    const intercooler = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.072, 0.22),
      castAluminumMat,
    );
    intercooler.position.set(0.17 * side, 0.61, 1.88);
    engineCoreContent.add(intercooler);

    // Cooling fins stamped atop each intercooler box
    for (let f = 0; f < 5; f++) {
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(0.145, 0.008, 0.012),
        materials.matteBlackPlastic,
      );
      fin.position.set(0.17 * side, 0.649, 1.80 + f * 0.04);
      engineCoreContent.add(fin);
    }

    // Twin Front Turbocharger Compressor Volutes (Snails)
    const turboSnail = new THREE.Mesh(
      new THREE.TorusGeometry(0.056, 0.024, 10, 18),
      castAluminumMat,
    );
    turboSnail.rotation.y = Math.PI / 2;
    turboSnail.position.set(0.11 * side, 0.54, 1.84);
    engineCoreContent.add(turboSnail);

    const turboHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.06, 12),
      materials.chrome,
    );
    turboHub.rotation.z = Math.PI / 2;
    turboHub.position.set(0.11 * side, 0.54, 1.84);
    engineCoreContent.add(turboHub);

    // Sweeping Polished Titanium Charge Intake Pipe from airbox -> turbo -> plenum
    const intakeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.37 * side, 0.57, 1.98),
      new THREE.Vector3(0.32 * side, 0.625, 1.86),
      new THREE.Vector3(0.21 * side, 0.655, 1.76),
      new THREE.Vector3(0.13 * side, 0.665, 1.66),
    ]);
    const intakePipe = new THREE.Mesh(
      new THREE.TubeGeometry(intakeCurve, 20, 0.026, 10, false),
      materials.chrome,
    );
    intakePipe.castShadow = true;
    engineCoreContent.add(intakePipe);

    // Silicone coupler clamps along charge pipe
    const clamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.030, 0.030, 0.032, 12),
      stripeBlueMat,
    );
    clamp.rotation.x = Math.PI / 2;
    clamp.rotation.z = side * 0.35;
    clamp.position.set(0.25 * side, 0.644, 1.80);
    engineCoreContent.add(clamp);

    // Cold-Air Carbon Intake Airboxes behind the twin front grilles (mounted to chassis aprons)
    const airbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.14, 0.24),
      materials.matteBlackPlastic,
    );
    airbox.position.set(0.39 * side, 0.54, 1.96);
    engineBay.add(airbox);

    const airboxLid = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.018, 0.22),
      materials.carbonRoof,
    );
    airboxLid.position.set(0.39 * side, 0.615, 1.96);
    engineBay.add(airboxLid);

    // Forward ram-air snorkel duct feeding from front core support into airbox
    const snorkel = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.045, 0.14),
      materials.matteBlackPlastic,
    );
    snorkel.position.set(0.37 * side, 0.585, 2.11);
    engineBay.add(snorkel);
  }

  // Front Engine Accessory Drive Pulleys (Crank, Alternator, Water Pump) with spinning spoke markers
  const pulleyRotors: Array<{ group: THREE.Group; ratio: number }> = [];
  const pulleySpecs: Array<[number, number, number, number]> = [
    [0.0, 0.43, 0.068, 1.0],
    [0.14, 0.49, 0.044, -1.55],
    [-0.14, 0.49, 0.044, 1.55],
    [0.0, 0.53, 0.038, -1.8],
  ];
  for (const [px, py, pr, ratio] of pulleySpecs) {
    const rotor = new THREE.Group();
    rotor.position.set(px, py, 1.89);

    const pulley = new THREE.Mesh(
      new THREE.CylinderGeometry(pr, pr, 0.024, 18),
      materials.matteBlackPlastic,
    );
    pulley.rotation.x = Math.PI / 2;
    rotor.add(pulley);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(pr * 0.45, pr * 0.45, 0.028, 12),
      castAluminumMat,
    );
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 0.004;
    rotor.add(hub);

    // Machined visual spoke cross on front of pulley so rotation is clearly visible when running
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(pr * 1.45, pr * 0.18, 0.008),
      castAluminumMat,
    );
    spoke.position.z = 0.015;
    rotor.add(spoke);

    engineCoreContent.add(rotor);
    pulleyRotors.push({ group: rotor, ratio });
  }

  // Cross-Flow Aluminum Radiator Core, Dual Electric Fan Shroud & Spinning 7-Blade Cooling Fans
  const radiator = new THREE.Mesh(
    new THREE.BoxGeometry(0.94, 0.30, 0.055),
    materials.wheelMachinedSilver,
  );
  radiator.position.set(0, 0.46, 2.15);
  engineBay.add(radiator);

  const fanShroud = new THREE.Mesh(
    new THREE.BoxGeometry(0.88, 0.26, 0.035),
    materials.matteBlackPlastic,
  );
  fanShroud.position.set(0, 0.46, 2.105);
  engineBay.add(fanShroud);

  const fanRotors: THREE.Group[] = [];
  const fanBladeGeo = new THREE.BoxGeometry(0.088, 0.022, 0.006);
  for (const side of [1, -1]) {
    const fanRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.105, 0.012, 8, 20),
      materials.interiorShell,
    );
    fanRing.position.set(0.22 * side, 0.46, 2.085);
    engineBay.add(fanRing);

    const fanRotor = new THREE.Group();
    fanRotor.name = side > 0 ? 'M5_RadiatorFan_L' : 'M5_RadiatorFan_R';
    fanRotor.position.set(0.22 * side, 0.46, 2.086);
    const fanHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.018, 12),
      castAluminumMat,
    );
    fanHub.rotation.x = Math.PI / 2;
    fanRotor.add(fanHub);

    for (let b = 0; b < 7; b++) {
      const ang = (b / 7) * Math.PI * 2;
      const bladePivot = new THREE.Group();
      bladePivot.rotation.z = ang;
      const blade = new THREE.Mesh(fanBladeGeo, materials.matteBlackPlastic);
      blade.position.x = 0.052;
      blade.rotation.x = 0.38;
      bladePivot.add(blade);
      fanRotor.add(bladePivot);
    }
    engineBay.add(fanRotor);
    fanRotors.push(fanRotor);
  }

  // Front Radiator Core Support Slam Panel with Center Hood Latch Receiver
  const coreSupport = new THREE.Mesh(
    new THREE.BoxGeometry(1.14, 0.048, 0.11),
    materials.matteBlackPlastic,
  );
  coreSupport.position.set(0, 0.625, 2.17);
  engineBay.add(coreSupport);

  const hoodLatchCatch = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.032, 0.055),
    castAluminumMat,
  );
  hoodLatchCatch.position.set(0, 0.642, 2.18);
  engineBay.add(hoodLatchCatch);

  // Upper & Lower Molded Rubber Coolant Hoses connecting engine to radiator
  const upperHoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.08, 0.58, 1.88),
    new THREE.Vector3(-0.18, 0.59, 1.98),
    new THREE.Vector3(-0.34, 0.57, 2.09),
  ]);
  engineBay.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(upperHoseCurve, 16, 0.017, 8, false),
      coolantHoseMat,
    ),
  );

  // Auxiliary Fluid Reservoirs, Fuse Box & Red Positive Jump Terminal along the aprons
  // Left apron (+X): Coolant Expansion Tank & Windshield Washer Fill Neck
  const coolantTank = new THREE.Mesh(
    new THREE.CylinderGeometry(0.072, 0.068, 0.12, 16),
    coolantTankMat,
  );
  coolantTank.position.set(0.45, 0.56, 1.72);
  engineBay.add(coolantTank);

  const coolantCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.034, 0.036, 0.022, 14),
    materials.matteBlackPlastic,
  );
  coolantCap.position.set(0.45, 0.63, 1.72);
  engineBay.add(coolantCap);

  const coolantSticker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.004, 12),
    hazardYellowMat,
  );
  coolantSticker.position.set(0.45, 0.642, 1.72);
  engineBay.add(coolantSticker);

  const washerNeck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.026, 0.07, 12),
    coolantTankMat,
  );
  washerNeck.position.set(0.48, 0.60, 1.24);
  engineBay.add(washerNeck);

  const washerCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.027, 0.027, 0.016, 12),
    washerCapBlueMat,
  );
  washerCap.position.set(0.48, 0.642, 1.24);
  engineBay.add(washerCap);

  // Right apron (-X): Sealed Relay/Fuse Box, Brake Fluid Reservoir & Red Jump Terminal
  const fuseBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.15, 0.11, 0.22),
    materials.matteBlackPlastic,
  );
  fuseBox.position.set(-0.44, 0.56, 1.70);
  engineBay.add(fuseBox);

  const brakeReservoir = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.09, 0.12),
    coolantTankMat,
  );
  brakeReservoir.position.set(-0.34, 0.62, 1.15);
  engineBay.add(brakeReservoir);

  const brakeCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.018, 12),
    hazardYellowMat,
  );
  brakeCap.position.set(-0.34, 0.672, 1.15);
  engineBay.add(brakeCap);

  const jumpTerminal = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.036, 0.055),
    batteryRedMat,
  );
  jumpTerminal.position.set(-0.46, 0.635, 1.26);
  engineBay.add(jumpTerminal);

  structuralBaysGroup.add(engineBay);

  // ===========================================================================
  // 2. TELESCOPING HYDRAULIC HOOD GAS STRUTS (Animated dynamically with hoodAngle)
  // ===========================================================================
  const hoodHingeY = evaluateBodyStation(hoodRearZ).centerTopY;
  const strutGroup = new THREE.Group();
  strutGroup.name = 'M5_HoodGasStruts';
  const strutCylinderGeo = new THREE.CylinderGeometry(0.0095, 0.0095, 0.42, 10);
  const strutRodGeo = new THREE.CylinderGeometry(0.0052, 0.0052, 0.42, 10);

  const struts: Array<{
    side: number;
    cylinder: THREE.Mesh;
    rod: THREE.Mesh;
    baseLocal: THREE.Vector3;
    upperRestLocal: THREE.Vector3;
  }> = [];

  for (const side of [1, -1]) {
    const cylinder = new THREE.Mesh(strutCylinderGeo, materials.glossBlack);
    const rod = new THREE.Mesh(strutRodGeo, materials.chrome);
    strutGroup.add(cylinder);
    strutGroup.add(rod);
    struts.push({
      side,
      cylinder,
      rod,
      baseLocal: new THREE.Vector3(0.515 * side, 0.625, 1.26),
      upperRestLocal: new THREE.Vector3(0.495 * side, 0.742, 1.72),
    });
  }
  structuralBaysGroup.add(strutGroup);

  const updateHoodStruts = (hoodOpenAngle: number, hoodDetached: boolean): void => {
    strutGroup.visible = !hoodDetached;
    if (hoodDetached) return;
    const cosA = Math.cos(hoodOpenAngle);
    const sinA = Math.sin(hoodOpenAngle);

    for (let i = 0; i < struts.length; i++) {
      const s = struts[i];
      _strutBase.copy(s.baseLocal);
      // Transform upper mount around hoodPivot (0, hoodHingeY, hoodRearZ) by rotation.x = -hoodOpenAngle
      const ry = s.upperRestLocal.y - hoodHingeY;
      const rz = s.upperRestLocal.z - hoodRearZ;
      _strutUpper.set(
        s.upperRestLocal.x,
        hoodHingeY + ry * cosA + rz * sinA,
        hoodRearZ - ry * sinA + rz * cosA,
      );

      _strutDir.subVectors(_strutUpper, _strutBase);
      const len = _strutDir.length();
      if (len < 1e-4) continue;
      _strutDir.divideScalar(len);

      // Outer cylinder anchored at lower base extending toward upper mount
      const cylLen = Math.min(0.42, len * 0.65);
      s.cylinder.scale.set(1, cylLen / 0.42, 1);
      s.cylinder.position.copy(_strutBase).addScaledVector(_strutDir, cylLen * 0.5);
      s.cylinder.quaternion.setFromUnitVectors(_upAxis, _strutDir);

      // Inner chrome piston rod anchored at upper mount reaching back into cylinder
      const rodLen = Math.min(0.42, len * 0.68);
      s.rod.scale.set(1, rodLen / 0.42, 1);
      s.rod.position.copy(_strutUpper).addScaledVector(_strutDir, -rodLen * 0.5);
      s.rod.quaternion.setFromUnitVectors(_upAxis, _strutDir);
    }
  };
  updateHoodStruts(0, false);

  // ===========================================================================
  // 3. DETAILED HOOD UNDERSIDE (Acoustic Pad, Stamped X-Ribs, Hood Latch Loop)
  // ===========================================================================
  const hoodUnderDetail = new THREE.Group();
  hoodUnderDetail.name = 'M5_HoodUndersideDetail';
  hoodUnderDetail.userData.interactiveType = 'hood';

  const zCenter = 1.60;
  const yCenter = evaluateBodyStation(zCenter).centerTopY - 0.022;
  const yFront = evaluateBodyStation(2.14).centerTopY - 0.022;
  const yRear = evaluateBodyStation(1.06).centerTopY - 0.022;
  const hoodSlopeAngle = Math.atan2(yRear - yFront, 2.14 - 1.06);

  // Molded acoustic thermal insulation pad fitted smoothly to underside slope
  const insulationPad = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, 0.012, 0.96),
    trunkCarpetMat,
  );
  insulationPad.position.set(0, yCenter - 0.004, zCenter);
  insulationPad.rotation.x = hoodSlopeAngle;
  insulationPad.userData.interactiveType = 'hood';
  hoodUnderDetail.add(insulationPad);

  // Stamped structural perimeter ribs + diagonal X-stiffening bars under the hood
  for (const side of [1, -1]) {
    const sideRib = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.018, 1.12),
      materials.interiorShell,
    );
    sideRib.position.set(0.45 * side, yCenter - 0.012, zCenter);
    sideRib.rotation.x = hoodSlopeAngle;
    sideRib.userData.interactiveType = 'hood';
    hoodUnderDetail.add(sideRib);

    // Retention clips across acoustic blanket
    for (let r = 0; r < 3; r++) {
      const clipZ = 1.24 + r * 0.34;
      const clipY = evaluateBodyStation(clipZ).centerTopY - 0.032;
      const clip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.011, 0.011, 0.008, 10),
        materials.matteBlackPlastic,
      );
      clip.position.set(0.28 * side, clipY, clipZ);
      hoodUnderDetail.add(clip);
    }
  }

  // Chrome U-shaped safety hood striker latch at the front underside nose
  const latchY = evaluateBodyStation(2.22).centerTopY - 0.030;
  const strikerLoop = new THREE.Mesh(
    new THREE.TorusGeometry(0.022, 0.0045, 8, 14, Math.PI),
    materials.chrome,
  );
  strikerLoop.rotation.z = Math.PI;
  strikerLoop.position.set(0, latchY, 2.21);
  strikerLoop.userData.interactiveType = 'hood';
  hoodUnderDetail.add(strikerLoop);

  hoodContent.add(hoodUnderDetail);

  // ===========================================================================
  // 4. DETAILED CARPETED TRUNK INTERIOR CAVITY (M5_TrunkCavity)
  // ===========================================================================
  const trunkCavity = new THREE.Group();
  trunkCavity.name = 'M5_TrunkCavity';

  // Deep carpeted main luggage floor extending forward to the rear seat bulkhead
  const trunkFloor = new THREE.Mesh(
    new THREE.BoxGeometry(1.12, 0.05, 0.78),
    trunkCarpetMat,
  );
  trunkFloor.position.set(0, 0.52, -1.94);
  trunkCavity.add(trunkFloor);

  // Recessed spare-tire / underfloor storage cover panel with brushed aluminum pull handle
  const floorMatPanel = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, 0.012, 0.52),
    materials.interiorShell,
  );
  floorMatPanel.position.set(0, 0.551, -1.93);
  trunkCavity.add(floorMatPanel);

  const floorPullHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.010, 0.028),
    castAluminumMat,
  );
  floorPullHandle.position.set(0, 0.560, -2.14);
  trunkCavity.add(floorPullHandle);

  // 4 Chrome Cargo Tie-Down D-Rings at the trunk corners
  for (const sx of [1, -1]) {
    for (const sz of [-1.68, -2.18]) {
      const tieRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.018, 0.004, 6, 12),
        materials.chrome,
      );
      tieRing.rotation.x = Math.PI / 2;
      tieRing.position.set(0.46 * sx, 0.555, sz);
      trunkCavity.add(tieRing);
    }
  }

  // Carpeted side wheelhouse liners & molded side storage cubbies
  for (const side of [1, -1]) {
    const sideWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.34, 0.78),
      trunkCarpetMat,
    );
    sideWall.position.set(0.56 * side, 0.70, -1.94);
    trunkCavity.add(sideWall);

    // Sculpted wheel-arch bulge inside trunk
    const archBulge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.09, 14, 1, false, 0, Math.PI),
      trunkCarpetMat,
    );
    archBulge.rotation.z = side * (Math.PI / 2);
    archBulge.rotation.y = Math.PI / 2;
    archBulge.position.set(0.50 * side, 0.54, -1.78);
    trunkCavity.add(archBulge);

    // Side luggage elastic net rail
    const netBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.005, 0.005, 0.28, 8),
      materials.matteBlackPlastic,
    );
    netBar.rotation.x = Math.PI / 2;
    netBar.position.set(0.515 * side, 0.66, -2.06);
    trunkCavity.add(netBar);
  }

  // Emergency First-Aid Kit case tucked neatly in the left trunk side pocket
  const firstAidCase = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.14, 0.21),
    batteryRedMat,
  );
  firstAidCase.position.set(0.48, 0.62, -2.06);
  trunkCavity.add(firstAidCase);

  const crossH = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.018, 0.055),
    materials.chrome,
  );
  crossH.position.set(0.441, 0.62, -2.06);
  trunkCavity.add(crossH);
  const crossV = new THREE.Mesh(
    new THREE.BoxGeometry(0.006, 0.055, 0.018),
    materials.chrome,
  );
  crossV.position.set(0.441, 0.62, -2.06);
  trunkCavity.add(crossV);

  // Rear seat fold-down pass-through bulkhead + center ski hatch + LED cargo strip light
  const trunkBulkhead = new THREE.Mesh(
    new THREE.BoxGeometry(1.12, 0.38, 0.06),
    trunkCarpetMat,
  );
  trunkBulkhead.position.set(0, 0.72, -1.56);
  trunkCavity.add(trunkBulkhead);

  const skiHatchFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.28, 0.018),
    materials.matteBlackPlastic,
  );
  skiHatchFrame.position.set(0, 0.70, -1.595);
  trunkCavity.add(skiHatchFrame);

  const cargoLedStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.012, 0.022),
    materials.drlEmissive,
  );
  cargoLedStrip.position.set(0, 0.885, -1.78);
  trunkCavity.add(cargoLedStrip);

  // Rear loading lip wall + brushed aluminum trunk sill scuff plate + chrome trunk latch striker
  const rearLipWall = new THREE.Mesh(
    new THREE.BoxGeometry(1.12, 0.24, 0.06),
    materials.matteBlackPlastic,
  );
  rearLipWall.position.set(0, 0.65, -2.29);
  trunkCavity.add(rearLipWall);

  const loadingSillPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.014, 0.075),
    castAluminumMat,
  );
  loadingSillPlate.position.set(0, 0.774, -2.285);
  trunkCavity.add(loadingSillPlate);

  const trunkStriker = new THREE.Mesh(
    new THREE.TorusGeometry(0.018, 0.004, 6, 12, Math.PI),
    materials.chrome,
  );
  trunkStriker.position.set(0, 0.785, -2.285);
  trunkCavity.add(trunkStriker);

  structuralBaysGroup.add(trunkCavity);

  // ===========================================================================
  // 5. TRUNK LID UNDERSIDE TRIM (Carpet Liner, Warning Triangle Case, Glow Release)
  // ===========================================================================
  const trunkUnderDetail = new THREE.Group();
  trunkUnderDetail.name = 'M5_TrunkUndersideDetail';
  trunkUnderDetail.userData.interactiveType = 'trunk';

  const trMidZ = (trunkFrontZ - 2.25) * 0.5;
  const trMidY = evaluateBodyStation(trMidZ).centerTopY - 0.024;
  const trFrontY = evaluateBodyStation(trunkFrontZ).centerTopY - 0.022;
  const trRearY = evaluateBodyStation(-2.24).centerTopY - 0.024;
  const trunkSlopeAngle = Math.atan2(trFrontY - trRearY, trunkFrontZ - -2.24);

  const trunkLidLiner = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.012, 0.40),
    trunkCarpetMat,
  );
  trunkLidLiner.position.set(0, trMidY, trMidZ);
  trunkLidLiner.rotation.x = -trunkSlopeAngle;
  trunkLidLiner.userData.interactiveType = 'trunk';
  trunkUnderDetail.add(trunkLidLiner);

  // Molded red Warning Triangle safety case clipped cleanly inside the trunk lid
  const triangleCase = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.024, 0.068),
    batteryRedMat,
  );
  triangleCase.position.set(0, trMidY - 0.012, trMidZ + 0.04);
  triangleCase.rotation.x = -trunkSlopeAngle;
  triangleCase.userData.interactiveType = 'trunk';
  trunkUnderDetail.add(triangleCase);

  // Glow-in-the-dark green emergency interior trunk release handle
  const glowHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.014, 0.026),
    emergencyGlowMat,
  );
  glowHandle.position.set(0.14, trMidY - 0.014, trMidZ - 0.14);
  glowHandle.userData.interactiveType = 'trunk';
  trunkUnderDetail.add(glowHandle);

  // Twin curved gooseneck trunk hinge arms
  for (const side of [1, -1]) {
    const hingeArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.018, 0.32),
      materials.matteBlackPlastic,
    );
    hingeArm.position.set(0.48 * side, trMidY - 0.016, trMidZ + 0.04);
    hingeArm.rotation.x = -trunkSlopeAngle;
    trunkUnderDetail.add(hingeArm);
  }

  trunkContent.add(trunkUnderDetail);

  // ===========================================================================
  // 6. REAL-TIME ENGINE RATTLE, STARTUP SHUDDER, TORQUE ROLL & PULLEY/FAN SPIN
  // ===========================================================================
  let smoothTorqueRoll = 0;
  let fanSpinSpeed = 0;

  const updateEngineAnimation = (params: EngineAnimationParams): void => {
    const dt = Math.max(0.001, Math.min(0.08, params.dt));
    const t = params.timeSec;
    const damageFactor = params.engineBroken
      ? 1.0
      : Math.max(0, Math.min(1, (0.78 - params.engineHealth) / 0.78));

    let shakeX = 0;
    let shakeY = 0;
    let shakeZ = 0;
    let rollZ = 0;
    let pitchX = 0;
    let targetTorqueRoll = 0;
    let pulleyOmega = 0;
    let targetFanOmega = 0;

    if (params.engineState === 'starting' && !params.engineBroken) {
      const p = Math.max(0, Math.min(1, params.startupProgress));
      if (p < 0.34) {
        // Starter motor cranking compression pulses: strong visible rocking on mounts
        const crankPulse = Math.sin(p * Math.PI * 10.5);
        rollZ = crankPulse * (0.038 + damageFactor * 0.022);
        shakeX = crankPulse * (0.006 + damageFactor * 0.004);
        shakeY = Math.abs(crankPulse) * 0.0042;
        pitchX = Math.cos(p * Math.PI * 10.5) * 0.012;
        pulleyOmega = 8.5;
        targetFanOmega = 4.0;
      } else if (p < 0.72) {
        // Ignition catch & V8 cold-start bark: crisp torque kick + high-frequency rattle
        const fireT = (p - 0.34) / 0.38;
        const env = Math.sin(fireT * Math.PI);
        const hiFreq = Math.sin(t * 78) * 0.65 + Math.cos(t * 119) * 0.35;
        targetTorqueRoll = env * 0.056;
        rollZ = hiFreq * env * (0.022 + damageFactor * 0.018);
        shakeX = Math.sin(t * 94) * env * (0.0052 + damageFactor * 0.0038);
        shakeY = Math.cos(t * 112) * env * (0.0038 + damageFactor * 0.0028);
        pitchX = Math.sin(t * 68) * env * 0.009;
        pulleyOmega = 26 + env * 22;
        targetFanOmega = 16;
      } else {
        // Settling down into smooth V8 idle
        const settle = 1 - (p - 0.72) / 0.28;
        const hiFreq = Math.sin(t * 64);
        rollZ = hiFreq * (0.006 + settle * 0.012);
        shakeX = Math.sin(t * 82) * (0.0018 + settle * 0.0022);
        shakeY = Math.cos(t * 96) * (0.0014 + settle * 0.0018);
        pulleyOmega = 18;
        targetFanOmega = 14;
      }
    } else if (params.engineState === 'running' && !params.engineBroken) {
      const rpmNorm = Math.max(0, Math.min(1, (params.rpm - 750) / 6450));
      const fireFreq = 44 + rpmNorm * 72;

      // Living V8 firing vibration (subtle when healthy, rough misfiring rattle when damaged)
      const misfireSpike =
        damageFactor > 0.1
          ? Math.pow(Math.max(0, Math.sin(t * 11.3) * Math.sin(t * 17.9)), 3) * damageFactor
          : 0;
      const amp = 0.0019 + rpmNorm * 0.0014 + damageFactor * 0.0052 + misfireSpike * 0.006;

      shakeX = (Math.sin(t * fireFreq) * 0.7 + Math.sin(t * fireFreq * 1.63) * 0.3) * amp;
      shakeY = (Math.cos(t * fireFreq * 1.27) * 0.75 + Math.sin(t * fireFreq * 0.5) * 0.25) * amp * 0.78;
      shakeZ = Math.sin(t * fireFreq * 0.85) * amp * 0.35;

      // Motor-mount torque roll on throttle & RPM surge
      targetTorqueRoll = params.throttleLoad * (0.028 + rpmNorm * 0.024);
      rollZ =
        Math.sin(t * fireFreq * 0.92) * (0.0045 + damageFactor * 0.016 + misfireSpike * 0.024);
      pitchX = Math.cos(t * fireFreq * 0.71) * (0.002 + damageFactor * 0.008);

      pulleyOmega = 15 + rpmNorm * 46;
      targetFanOmega = 12 + rpmNorm * 14;
    } else if (params.failedCrankProgress > 0.001) {
      // Labored dead-engine crank shudder when trying to start a broken-down car
      const fp = params.failedCrankProgress;
      const chug = Math.sin(fp * Math.PI * 6.0) * fp;
      rollZ = chug * 0.044;
      shakeX = chug * 0.0068;
      shakeY = Math.abs(chug) * 0.0045;
      pitchX = Math.cos(fp * Math.PI * 6.0) * fp * 0.014;
      pulleyOmega = Math.max(0, chug * 5.2);
      targetFanOmega = 0;
    }

    const rollBlend = 1 - Math.exp(-14 * dt);
    smoothTorqueRoll += (targetTorqueRoll - smoothTorqueRoll) * rollBlend;

    engineCorePivot.position.set(
      ENGINE_PIVOT_X + shakeX,
      ENGINE_PIVOT_Y + shakeY,
      ENGINE_PIVOT_Z + shakeZ,
    );
    engineCorePivot.rotation.set(pitchX, 0, smoothTorqueRoll + rollZ);

    if (pulleyOmega !== 0) {
      for (let i = 0; i < pulleyRotors.length; i++) {
        pulleyRotors[i].group.rotation.z =
          (pulleyRotors[i].group.rotation.z + pulleyOmega * pulleyRotors[i].ratio * dt) %
          (Math.PI * 200);
      }
    }

    const fanBlend = 1 - Math.exp(-3.5 * dt);
    fanSpinSpeed += (targetFanOmega - fanSpinSpeed) * fanBlend;
    if (fanSpinSpeed > 0.05) {
      for (let i = 0; i < fanRotors.length; i++) {
        fanRotors[i].rotation.z =
          (fanRotors[i].rotation.z + fanSpinSpeed * (i === 0 ? 1 : -1) * dt) % (Math.PI * 200);
      }
    }
  };

  return {
    structuralBaysGroup,
    updateHoodStruts,
    updateEngineAnimation,
  };
}
