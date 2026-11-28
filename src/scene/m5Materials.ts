import * as THREE from 'three';
import { LightMode, PaintFinish, getPaintFinish } from './m5Specs';
import { M5TextureSet } from './m5Textures';

export interface M5MaterialLibrary {
  bodyPaint: THREE.MeshPhysicalMaterial;
  carbonRoof: THREE.MeshPhysicalMaterial;
  glossBlack: THREE.MeshPhysicalMaterial;
  matteBlackPlastic: THREE.MeshStandardMaterial;
  panelGapDark: THREE.MeshStandardMaterial;
  tintedGlass: THREE.MeshPhysicalMaterial;
  privacyGlass: THREE.MeshPhysicalMaterial;
  interiorShell: THREE.MeshStandardMaterial;
  headlightGlass: THREE.MeshPhysicalMaterial;
  headlightHousing: THREE.MeshStandardMaterial;
  headlightChrome: THREE.MeshStandardMaterial;
  headlightBlueAccent: THREE.MeshStandardMaterial;
  drlEmissive: THREE.MeshStandardMaterial;
  projectorEmissive: THREE.MeshStandardMaterial;
  turnSignalAccent: THREE.MeshStandardMaterial;
  taillightLens: THREE.MeshPhysicalMaterial;
  taillightRedLed: THREE.MeshStandardMaterial;
  taillightReverseLed: THREE.MeshStandardMaterial;
  reflectorRed: THREE.MeshPhysicalMaterial;
  chrome: THREE.MeshStandardMaterial;
  blackChromeExhaust: THREE.MeshStandardMaterial;
  exhaustInnerSoot: THREE.MeshStandardMaterial;
  honeycombMesh: THREE.MeshStandardMaterial;
  wheelMachinedSilver: THREE.MeshPhysicalMaterial;
  wheelGlossBlack: THREE.MeshPhysicalMaterial;
  tireTread: THREE.MeshStandardMaterial;
  tireSidewall: THREE.MeshStandardMaterial;
  brakeRotor: THREE.MeshStandardMaterial;
  brakeHat: THREE.MeshStandardMaterial;
  brakeCaliperGold: THREE.MeshPhysicalMaterial;
  licensePlate: THREE.MeshStandardMaterial;
  bmwRoundel: THREE.MeshPhysicalMaterial;
  m5GrilleBadge: THREE.MeshStandardMaterial;
  m5TrunkBadge: THREE.MeshStandardMaterial;
  mirrorGlass: THREE.MeshPhysicalMaterial;
  brokenLightOff: THREE.MeshStandardMaterial;
  glassCrackLight: THREE.Texture | null;
  glassCrackHeavy: THREE.Texture | null;
  applyPaintFinish: (finish: PaintFinish) => void;
  applyLightMode: (mode: LightMode) => void;
  setDriveLightState: (braking: boolean, reversing: boolean) => void;
  dispose: () => void;
}

function attachDamageShader(
  material: THREE.MeshPhysicalMaterial,
  cacheKey: string,
  isGlossBlack: boolean,
): void {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aDamage;
        varying vec2 vDamage;
        varying vec3 vDamagePos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vDamage = aDamage;
        vDamagePos = position;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vDamage;
        varying vec3 vDamagePos;
        float dmgHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float dmgNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(dmgHash(i), dmgHash(i + vec2(1.0, 0.0)), u.x),
            mix(dmgHash(i + vec2(0.0, 1.0)), dmgHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float dmgScratch = clamp(vDamage.y, 0.0, 1.0);
        float dmgDent = clamp(vDamage.x, 0.0, 1.0);
        float dmgMetalMask = 0.0;
        float dmgPrimerMask = 0.0;
        float dmgScuffMask = 0.0;
        if (dmgScratch > 0.015 || dmgDent > 0.015) {
          // Longitudinal & vertical scrape grain locked to car surface coordinates
          float streakA = dmgNoise(vec2(vDamagePos.z * 7.5 + vDamagePos.x * 7.5, vDamagePos.y * 54.0));
          float streakB = dmgNoise(vec2(vDamagePos.z * 16.0 - vDamagePos.x * 14.0, vDamagePos.y * 125.0));
          float gouge = clamp(streakA * 0.62 + streakB * 0.38, 0.0, 1.0);

          dmgScuffMask = smoothstep(0.03, 0.28, dmgScratch) * (0.45 + 0.55 * gouge);
          dmgPrimerMask = smoothstep(0.24, 0.56, dmgScratch) * smoothstep(0.32, 0.72, gouge);
          dmgMetalMask = smoothstep(0.50, 0.88, dmgScratch) * smoothstep(0.46, 0.82, gouge);

          vec3 scuffTint = ${isGlossBlack ? 'vec3(0.16, 0.17, 0.19)' : 'mix(diffuseColor.rgb, vec3(0.76, 0.78, 0.82), 0.36)'};
          vec3 primerTint = vec3(0.17, 0.18, 0.20);
          vec3 bareSteelTint = vec3(0.62, 0.65, 0.69);

          diffuseColor.rgb = mix(diffuseColor.rgb, scuffTint, dmgScuffMask * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, primerTint, dmgPrimerMask * 0.88);
          diffuseColor.rgb = mix(diffuseColor.rgb, bareSteelTint, dmgMetalMask * 0.92);
          // Subtle crease shadowing inside deep crumpled metal pockets
          diffuseColor.rgb *= (1.0 - dmgDent * 0.32);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (dmgScuffMask > 0.01 || dmgPrimerMask > 0.01 || dmgMetalMask > 0.01) {
          roughnessFactor = mix(roughnessFactor, 0.78, dmgScuffMask);
          roughnessFactor = mix(roughnessFactor, 0.86, dmgPrimerMask);
          roughnessFactor = mix(roughnessFactor, 0.40, dmgMetalMask);
        }`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        if (dmgPrimerMask > 0.01 || dmgMetalMask > 0.01) {
          metalnessFactor = mix(metalnessFactor, 0.08, dmgPrimerMask);
          metalnessFactor = mix(metalnessFactor, 0.88, dmgMetalMask);
        }`,
      );
  };
}

export function createM5Materials(
  textures: M5TextureSet,
  isSoftwareGl: boolean,
): M5MaterialLibrary {
  const initialPaint = getPaintFinish('frozen-silver');

  // Physically calibrated metallic / satin automotive finish with subtle micro-flake normal map
  const bodyPaint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaint.hex),
    metalness: initialPaint.metalness,
    roughness: initialPaint.roughness,
    clearcoat: initialPaint.clearcoat,
    clearcoatRoughness: initialPaint.clearcoatRoughness,
    normalMap: textures.paintFlakeNormal,
    normalScale: new THREE.Vector2(0.06, 0.06),
    envMapIntensity: initialPaint.isFrozen ? 0.84 : 1.05,
  });
  attachDamageShader(bodyPaint, 'aurelia-body-damage-v1', false);

  // 2x2 Twill CFRP carbon roof with tangent-space weave normal & calibrated satin-gloss resin clearcoat
  const carbonRoof = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.carbonColor,
    normalMap: textures.carbonNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: textures.carbonRoughness,
    metalness: 0.28,
    roughness: 0.92,
    clearcoat: 0.62,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.92,
  });

  // Piano-black aero trim & diffuser (refined satin-gloss, never harsh mirror glare)
  const glossBlack = new THREE.MeshPhysicalMaterial({
    color: 0x0c0e13,
    metalness: 0.18,
    roughness: 0.22,
    clearcoat: 0.72,
    clearcoatRoughness: 0.13,
    envMapIntensity: 0.92,
  });
  attachDamageShader(glossBlack, 'aurelia-trim-damage-v1', true);

  const matteBlackPlastic = new THREE.MeshStandardMaterial({
    color: 0x171a1f,
    metalness: 0.04,
    roughness: 0.78,
    envMapIntensity: 0.45,
  });

  const panelGapDark = new THREE.MeshStandardMaterial({
    color: 0x060709,
    metalness: 0.02,
    roughness: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // Automotive glass: realistic reflections without washing out the cabin or blowing out highlights
  const tintedGlass = new THREE.MeshPhysicalMaterial({
    color: 0x15212e,
    metalness: 0.08,
    roughness: 0.08,
    clearcoat: 0.78,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: isSoftwareGl ? 0.34 : 0.36,
    depthWrite: false,
    side: THREE.DoubleSide,
    envMapIntensity: 1.12,
  });

  const privacyGlass = new THREE.MeshPhysicalMaterial({
    color: 0x101722,
    metalness: 0.10,
    roughness: 0.08,
    clearcoat: 0.78,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: isSoftwareGl ? 0.54 : 0.56,
    depthWrite: false,
    side: THREE.DoubleSide,
    envMapIntensity: 1.18,
  });

  const interiorShell = new THREE.MeshStandardMaterial({
    color: 0x090a0d,
    metalness: 0.02,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });

  const headlightGlass = new THREE.MeshPhysicalMaterial({
    color: 0xeaf3fc,
    metalness: 0.05,
    roughness: 0.07,
    clearcoat: 0.82,
    clearcoatRoughness: 0.07,
    transparent: true,
    opacity: isSoftwareGl ? 0.22 : 0.24,
    depthWrite: false,
    envMapIntensity: 1.15,
  });

  const headlightHousing = new THREE.MeshStandardMaterial({
    color: 0x0d1015,
    metalness: 0.32,
    roughness: 0.44,
    envMapIntensity: 0.65,
  });

  const headlightChrome = new THREE.MeshStandardMaterial({
    color: 0xd0d8e2,
    metalness: 0.90,
    roughness: 0.20,
    envMapIntensity: 1.05,
  });

  const headlightBlueAccent = new THREE.MeshStandardMaterial({
    color: 0x2a7de1,
    emissive: 0x114599,
    emissiveIntensity: 0.45,
    metalness: 0.42,
    roughness: 0.28,
  });

  // Emissives calibrated to trigger ONLY subtle selective HDR bloom (threshold ~1.42)
  const drlEmissive = new THREE.MeshStandardMaterial({
    color: 0xf8fbff,
    emissive: 0xeef6ff,
    emissiveIntensity: 1.55,
    roughness: 0.18,
    metalness: 0.0,
  });

  const projectorEmissive = new THREE.MeshStandardMaterial({
    color: 0xdce8f8,
    emissive: 0xe8f4ff,
    emissiveIntensity: 0.42,
    roughness: 0.14,
    metalness: 0.24,
  });

  const turnSignalAccent = new THREE.MeshStandardMaterial({
    color: 0xf4f7fb,
    emissive: 0xdbe9ff,
    emissiveIntensity: 0.95,
    roughness: 0.2,
  });

  const taillightLens = new THREE.MeshPhysicalMaterial({
    color: 0x760710,
    metalness: 0.08,
    roughness: 0.12,
    clearcoat: 0.78,
    clearcoatRoughness: 0.10,
    transparent: true,
    opacity: 0.60,
    depthWrite: false,
    envMapIntensity: 1.05,
  });

  const taillightRedLed = new THREE.MeshStandardMaterial({
    color: 0xff222e,
    emissive: 0xe80e1a,
    emissiveIntensity: 1.65,
    roughness: 0.18,
  });

  const taillightReverseLed = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x94a3b8,
    emissiveIntensity: 0.22,
    roughness: 0.18,
    metalness: 0.2,
  });

  const reflectorRed = new THREE.MeshPhysicalMaterial({
    color: 0x9e0c16,
    emissive: 0x350408,
    emissiveIntensity: 0.28,
    metalness: 0.14,
    roughness: 0.22,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
  });

  const chrome = new THREE.MeshStandardMaterial({
    color: 0xdbe2ea,
    metalness: 0.92,
    roughness: 0.18,
    envMapIntensity: 1.05,
  });

  const blackChromeExhaust = new THREE.MeshStandardMaterial({
    color: 0x2c323b,
    metalness: 0.9,
    roughness: 0.26,
    normalMap: textures.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    envMapIntensity: 1.05,
  });

  const exhaustInnerSoot = new THREE.MeshStandardMaterial({
    color: 0x090a0c,
    metalness: 0.05,
    roughness: 0.96,
  });

  const honeycombMesh = new THREE.MeshStandardMaterial({
    color: 0x14171c,
    bumpMap: textures.honeycombBump,
    bumpScale: 0.015,
    metalness: 0.18,
    roughness: 0.56,
    envMapIntensity: 0.55,
  });

  // Forged diamond-cut alloy spoke faces: realistic satin-machined aluminum (zero blinding glare)
  const wheelMachinedSilver = new THREE.MeshPhysicalMaterial({
    color: 0xd4dae2,
    metalness: 0.86,
    roughness: 0.28,
    normalMap: textures.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.16, 0.16),
    roughnessMap: textures.brushedMetalRoughness,
    clearcoat: 0.32,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.95,
  });

  // Forged wheel dark satin-black inner pockets & barrel
  const wheelGlossBlack = new THREE.MeshPhysicalMaterial({
    color: 0x101318,
    metalness: 0.32,
    roughness: 0.28,
    clearcoat: 0.45,
    clearcoatRoughness: 0.20,
    envMapIntensity: 0.85,
  });

  // Dry matte vulcanized performance tire rubber
  const tireTread = new THREE.MeshStandardMaterial({
    color: 0x191b1f,
    normalMap: textures.tireTreadNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    metalness: 0.02,
    roughness: 0.88,
    envMapIntensity: 0.35,
  });

  const tireSidewall = new THREE.MeshStandardMaterial({
    color: 0x1d1f24,
    bumpMap: textures.tireSidewallBump,
    bumpScale: 0.005,
    metalness: 0.03,
    roughness: 0.80,
    envMapIntensity: 0.38,
  });

  const brakeRotor = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.brakeRotorColor,
    normalMap: textures.brakeRotorNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    metalness: 0.82,
    roughness: 0.38,
    envMapIntensity: 0.85,
  });

  const brakeHat = new THREE.MeshStandardMaterial({
    color: 0x262a30,
    metalness: 0.72,
    roughness: 0.44,
    envMapIntensity: 0.75,
  });

  const brakeCaliperGold = new THREE.MeshPhysicalMaterial({
    color: 0xbd8c22,
    metalness: 0.76,
    roughness: 0.30,
    clearcoat: 0.55,
    clearcoatRoughness: 0.20,
    envMapIntensity: 0.95,
  });

  const licensePlate = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.licensePlate,
    metalness: 0.08,
    roughness: 0.48,
    envMapIntensity: 0.55,
  });

  const bmwRoundel = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.bmwRoundel,
    metalness: 0.28,
    roughness: 0.20,
    clearcoat: 0.72,
    clearcoatRoughness: 0.12,
    envMapIntensity: 0.9,
  });

  const m5GrilleBadge = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.m5GrilleBadge,
    metalness: 0.38,
    roughness: 0.28,
    envMapIntensity: 0.8,
  });

  const m5TrunkBadge = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.m5TrunkBadge,
    metalness: 0.55,
    roughness: 0.26,
    envMapIntensity: 0.85,
  });

  const mirrorGlass = new THREE.MeshPhysicalMaterial({
    color: 0xd0dbe6,
    metalness: 0.94,
    roughness: 0.06,
    envMapIntensity: 1.35,
  });

  // Dark extinguished material swapped onto individual shattered headlight/taillight LEDs
  const brokenLightOff = new THREE.MeshStandardMaterial({
    color: 0x161920,
    emissive: 0x000000,
    emissiveIntensity: 0,
    metalness: 0.25,
    roughness: 0.72,
  });

  const applyPaintFinish = (finish: PaintFinish) => {
    bodyPaint.color.set(finish.hex);
    bodyPaint.metalness = finish.metalness;
    bodyPaint.roughness = finish.roughness;
    bodyPaint.clearcoat = finish.clearcoat;
    bodyPaint.clearcoatRoughness = finish.clearcoatRoughness;
    const flakeScale = 0.03 + finish.flakeStrength * 0.16;
    bodyPaint.normalScale.set(flakeScale, flakeScale);
    bodyPaint.envMapIntensity = finish.isFrozen ? 0.84 : 1.05;
    bodyPaint.needsUpdate = true;
  };

  let currentLightMode: LightMode = 'drl';
  let isBrakingState = false;
  let isReversingState = false;

  const syncTailAndReverseLights = () => {
    const baseTail =
      currentLightMode === 'off' ? 0.12 : currentLightMode === 'drl' ? 1.65 : 2.35;
    taillightRedLed.emissiveIntensity = isBrakingState ? 3.2 : baseTail;
    taillightReverseLed.emissiveIntensity = isReversingState ? 2.4 : 0.22;
  };

  const applyLightMode = (mode: LightMode) => {
    currentLightMode = mode;
    if (mode === 'off') {
      drlEmissive.emissiveIntensity = 0.04;
      projectorEmissive.emissiveIntensity = 0.02;
      turnSignalAccent.emissiveIntensity = 0.02;
      headlightBlueAccent.emissiveIntensity = 0.08;
    } else if (mode === 'drl') {
      drlEmissive.emissiveIntensity = 1.55;
      projectorEmissive.emissiveIntensity = 0.42;
      turnSignalAccent.emissiveIntensity = 0.95;
      headlightBlueAccent.emissiveIntensity = 0.45;
    } else {
      drlEmissive.emissiveIntensity = 2.35;
      projectorEmissive.emissiveIntensity = 2.55;
      turnSignalAccent.emissiveIntensity = 1.45;
      headlightBlueAccent.emissiveIntensity = 0.95;
    }
    syncTailAndReverseLights();
  };

  const setDriveLightState = (braking: boolean, reversing: boolean) => {
    if (braking === isBrakingState && reversing === isReversingState) return;
    isBrakingState = braking;
    isReversingState = reversing;
    syncTailAndReverseLights();
  };

  const allMaterials: THREE.Material[] = [
    bodyPaint,
    carbonRoof,
    glossBlack,
    matteBlackPlastic,
    panelGapDark,
    tintedGlass,
    privacyGlass,
    interiorShell,
    headlightGlass,
    headlightHousing,
    headlightChrome,
    headlightBlueAccent,
    drlEmissive,
    projectorEmissive,
    turnSignalAccent,
    taillightLens,
    taillightRedLed,
    taillightReverseLed,
    reflectorRed,
    chrome,
    blackChromeExhaust,
    exhaustInnerSoot,
    honeycombMesh,
    wheelMachinedSilver,
    wheelGlossBlack,
    tireTread,
    tireSidewall,
    brakeRotor,
    brakeHat,
    brakeCaliperGold,
    licensePlate,
    bmwRoundel,
    m5GrilleBadge,
    m5TrunkBadge,
    mirrorGlass,
    brokenLightOff,
  ];

  return {
    bodyPaint,
    carbonRoof,
    glossBlack,
    matteBlackPlastic,
    panelGapDark,
    tintedGlass,
    privacyGlass,
    interiorShell,
    headlightGlass,
    headlightHousing,
    headlightChrome,
    headlightBlueAccent,
    drlEmissive,
    projectorEmissive,
    turnSignalAccent,
    taillightLens,
    taillightRedLed,
    taillightReverseLed,
    reflectorRed,
    chrome,
    blackChromeExhaust,
    exhaustInnerSoot,
    honeycombMesh,
    wheelMachinedSilver,
    wheelGlossBlack,
    tireTread,
    tireSidewall,
    brakeRotor,
    brakeHat,
    brakeCaliperGold,
    licensePlate,
    bmwRoundel,
    m5GrilleBadge,
    m5TrunkBadge,
    mirrorGlass,
    brokenLightOff,
    glassCrackLight: textures.glassCrackLight,
    glassCrackHeavy: textures.glassCrackHeavy,
    applyPaintFinish,
    applyLightMode,
    setDriveLightState,
    dispose: () => {
      for (const m of allMaterials) {
        m.dispose();
      }
    },
  };
}
