import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  CameraPresetId,
  EnvironmentPresetId,
  LightMode,
  getCameraPreset,
  getPaintFinish,
} from './m5Specs';
import { createM5EnvironmentRig, M5EnvironmentRig } from './m5EnvironmentRig';
import { getPbrEnvironmentRigConfig } from './m5PbrMath';
import { createM5Textures, M5TextureSet } from './m5Textures';
import { createM5Materials, M5MaterialLibrary } from './m5Materials';
import { buildM5Body, M5BodyHandles } from './m5BodyBuilder';
import { buildM5FrontFascia } from './m5FrontBuilder';
import { buildM5RearFascia } from './m5RearBuilder';
import { buildM5ExteriorDetails } from './m5DetailsBuilder';
import {
  buildM5Interior,
  EngineIgnitionState,
  M5InteriorHandles,
} from './m5InteriorBuilder';
import { buildM5Wheels } from './m5WheelBuilder';
import {
  DEFAULT_STEERING_SENSITIVITY,
  DriveCameraMode,
  M5DriveInput,
  M5DriveState,
  M5DriveTelemetry,
  clampSteeringSensitivity,
  createInitialDriveState,
  extractDriveTelemetry,
  stepM5DrivePhysics,
} from './m5DrivePhysics';
import { buildM5DrivableWorld, M5WorldHandles } from './m5WorldBuilder';
import { M5EngineAudio } from './m5EngineAudio';
import { ColliderSpatialGrid, resolveVehicleCollisions } from './m5CollisionPhysics';
import {
  M5VehicleDamageVisualizer,
  VehicleDamageState,
  applyImpactToDamageState,
  computeDamageDriveConsequences,
  createInitialDamageState,
} from './m5VehicleDamage';
import { M5CrashEffects } from './m5CrashEffects';
import { M5DestructionSystem } from './m5DestructionPhysics';
import {
  M5WalkInput,
  M5WalkState,
  PLAYER_PITCH_MAX,
  PLAYER_PITCH_MIN,
  WalkInteractionPrompt,
  createExitWalkState,
  evaluateWalkInteraction,
  stepM5WalkPhysics,
} from './m5WalkPhysics';

export interface M5SceneState {
  paintId: string;
  environmentId: EnvironmentPresetId;
  lightMode: LightMode;
  cameraPreset: CameraPresetId;
  turntable: boolean;
  driveMode: boolean;
  driveCameraMode: DriveCameraMode;
  soundEnabled: boolean;
  steeringSensitivity?: number;
  doorsOpen?: boolean;
  engineRunning?: boolean;
}

export interface M5SimulatorStatus {
  leftDoorOpen: boolean;
  rightDoorOpen: boolean;
  hoodOpen: boolean;
  trunkOpen: boolean;
  engineState: EngineIgnitionState;
  startupProgress: number;
  isInsideCar: boolean;
  walkMode: boolean;
  walkPrompt: WalkInteractionPrompt | null;
  engineBroken: boolean;
  engineHealth: number;
  significantCrashes: number;
}

export interface M5SceneCallbacks {
  onTelemetry?: (telemetry: M5DriveTelemetry) => void;
  onSimulatorStatus?: (status: M5SimulatorStatus) => void;
  onAutoEnterDrive?: () => void;
  onExitVehicle?: () => void;
  onCycleDriveCamera?: () => void;
}

// Module-scope reusable scratch vectors
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _chaseCamPos = new THREE.Vector3();
const _chaseLookAt = new THREE.Vector3();
const _forwardVec = new THREE.Vector3();
const _rightVec = new THREE.Vector3();
const _carPos = new THREE.Vector3();
const _keyLightOffset = new THREE.Vector3(-6.5, 8.8, 7.8);

const MAX_DOOR_OPEN_ANGLE = 1.08; // ~62 degrees
const MAX_HOOD_OPEN_ANGLE = 0.90; // ~52 degrees
const MAX_TRUNK_OPEN_ANGLE = 1.06; // ~61 degrees

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createSkyDome(): {
  mesh: THREE.Mesh;
  uniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSunIntensity: { value: number };
  };
} {
  const uniforms = {
    uTopColor: { value: new THREE.Color('#6ba6d8') },
    uHorizonColor: { value: new THREE.Color('#d8e6f0') },
    uBottomColor: { value: new THREE.Color('#b7aea1') },
    uSunDir: { value: new THREE.Vector3(-0.55, 0.42, 0.72).normalize() },
    uSunColor: { value: new THREE.Color('#fff5df') },
    uSunIntensity: { value: 0.45 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uBottomColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunIntensity;
      varying vec3 vWorldDir;

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = d.y;
        vec3 col;
        if (h >= 0.0) {
          float t = pow(clamp(h, 0.0, 1.0), 0.55);
          col = mix(uHorizonColor, uTopColor, t);
        } else {
          float t = pow(clamp(-h * 3.0, 0.0, 1.0), 0.7);
          col = mix(uHorizonColor, uBottomColor, t);
        }
        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sunDot, 28.0) * uSunIntensity;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(290, 32, 20), mat);
  mesh.name = 'SkyDome';
  return { mesh, uniforms };
}

export class M5SceneManager {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;
  private callbacks: M5SceneCallbacks;

  private textures: M5TextureSet;
  private materials: M5MaterialLibrary;
  private envRig: M5EnvironmentRig;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private world: M5WorldHandles;
  private collisionGrid: ColliderSpatialGrid;
  private body: M5BodyHandles;
  private interior: M5InteriorHandles;
  private damageVisualizer: M5VehicleDamageVisualizer;
  private destruction: M5DestructionSystem;
  private crashEffects: M5CrashEffects;
  private engineAudio: M5EngineAudio;

  private carRoot: THREE.Group;
  private carChassisGroup: THREE.Group;
  private wheelSpinGroups: THREE.Group[] = [];
  private frontSteerGroups: THREE.Group[] = [];
  private groundMesh: THREE.Mesh;
  private groundMaterial: THREE.MeshStandardMaterial;
  private contactShadowMesh: THREE.Mesh;
  private skyDome: ReturnType<typeof createSkyDome>;

  private keyLight: THREE.DirectionalLight;
  private fillHemi: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private cabinLight: THREE.PointLight;
  private softboxLights: THREE.RectAreaLight[] = [];
  private studioLightStrips: THREE.Group;

  private cameraAnimating = false;
  private targetFov = 34;
  private turntableActive = false;

  // Articulated 3D Door, Hood & Trunk State (Left = Driver side +1, Right = Passenger side -1)
  private leftDoorOpen = false;
  private rightDoorOpen = false;
  private leftDoorAngle = 0;
  private rightDoorAngle = 0;
  private hoodOpen = false;
  private trunkOpen = false;
  private hoodAngle = 0;
  private trunkAngle = 0;

  // First-Person On-Foot Walk Mode State
  private walkMode = false;
  private walkState: M5WalkState | null = null;
  private walkKeyInput: M5WalkInput = {
    forward: false,
    backward: false,
    strafeLeft: false,
    strafeRight: false,
    sprint: false,
  };
  private walkVirtualInput: M5WalkInput = {
    forward: false,
    backward: false,
    strafeLeft: false,
    strafeRight: false,
    sprint: false,
  };
  private isWalkLooking = false;
  private failedCrankAnim = 0;
  private engineSmokeAccum = 0;
  private lastFailedThrottleCrank = 0;
  private currentWalkPrompt: WalkInteractionPrompt | null = null;
  private lastWalkPromptKey = '';

  // Engine Ignition & Dashboard Startup Ceremony State
  private engineState: EngineIgnitionState = 'running';
  private startupProgress = 1.0;
  private startButtonPressAnim = 0;

  // First-person cockpit free-look head angles (radians)
  private headYaw = 0;
  private headPitch = 0;
  private pointerDownPos = { x: 0, y: 0 };
  private isCockpitLooking = false;
  private pointerMovedDist = 0;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  // Driving state & inputs
  private driveMode = false;
  private driveCameraMode: DriveCameraMode = 'cockpit';
  private soundEnabled = false;
  private steeringSensitivity = DEFAULT_STEERING_SENSITIVITY;
  private driveState: M5DriveState = createInitialDriveState();
  private keyInput: M5DriveInput = {
    throttle: false,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  private virtualInput: M5DriveInput = {
    throttle: false,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  private smoothThrottlePedal = 0;
  private smoothBrakePedal = 0;
  private lastTelemetryTime = 0;

  // Collision, progressive damage & suspension impact state
  private damageState: VehicleDamageState = createInitialDamageState();
  private currentPaintHex = getPaintFinish('frozen-silver').hex;
  private chassisBounceY = 0;
  private chassisBounceVel = 0;
  private lastAppliedShake = new THREE.Vector3();
  private scrapeCooldownByCollider = new Map<string, number>();
  private currentEnvironmentId: EnvironmentPresetId = 'coastal';
  private lastFootstepCycle = -1;

  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private lastTickTime = performance.now();
  private disposed = false;

  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onWindowBlurBound: () => void;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onGlobalAudioUnlockBound: () => void;

  constructor(
    container: HTMLElement,
    initialState: M5SceneState,
    callbacks: M5SceneCallbacks = {},
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#c6dae8');
    this.scene.fog = new THREE.Fog('#c6dae8', 62, 230);

    // Bespoke HDR equirectangular PMREM lightstage per preset (Coastal, Studio, Dusk)
    this.envRig = createM5EnvironmentRig(this.renderer);
    this.scene.environment = this.envRig.getEnvironmentTexture(initialState.environmentId);
    this.scene.environmentIntensity = 0.74;

    const heroPreset = getCameraPreset(initialState.cameraPreset);
    this.camera = new THREE.PerspectiveCamera(heroPreset.fov, width / height, 0.05, 420);
    this.camera.position.set(...heroPreset.position);
    this.targetFov = heroPreset.fov;

    // GPU-only HDR EffectComposer with strictly thresholded micro-bloom (ONLY emissive LEDs glow;
    // car paint, roof, wheels, and ground NEVER blow out). Skipped on software WebGL for speed.
    if (!this.isSoftwareGl) {
      const renderTarget = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      this.composer = new EffectComposer(this.renderer, renderTarget);
      this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.composer.setSize(width, height);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2))),
        0.14,
        0.22,
        1.45,
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(...heroPreset.target);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 14.0;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.488;
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.cameraAnimating = false;
      this.destruction?.cancelCinematicCamera();
    });
    this.controls.addEventListener('change', () => {
      if (!this.driveMode || this.driveCameraMode === 'orbit') {
        this.requestRender();
      }
    });

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createM5Textures(maxAniso);
    this.materials = createM5Materials(this.textures, this.isSoftwareGl);
    this.engineAudio = new M5EngineAudio();

    // Assemble complete Aurelia V8 GT-R Exterior, Articulated 3D Doors & Detailed Cockpit
    this.carRoot = new THREE.Group();
    this.carRoot.name = 'Aurelia_V8_GTR';

    this.carChassisGroup = new THREE.Group();
    this.carChassisGroup.name = 'Aurelia_SuspendedChassis';

    this.body = buildM5Body(this.materials);
    this.carChassisGroup.add(this.body.root);
    this.carChassisGroup.add(buildM5FrontFascia(this.materials));
    this.carChassisGroup.add(buildM5RearFascia(this.materials, this.body.trunkContent));
    this.carChassisGroup.add(
      buildM5ExteriorDetails(
        this.materials,
        this.body.leftDoorContent,
        this.body.rightDoorContent,
      ),
    );

    this.interior = buildM5Interior(
      this.materials,
      this.textures,
      this.body.leftDoorContent,
      this.body.rightDoorContent,
    );
    this.carChassisGroup.add(this.interior.root);

    this.cabinLight = new THREE.PointLight('#eef4ff', 0.72, 2.8, 1.5);
    this.cabinLight.position.set(0.08, 1.22, 0.12);
    this.carChassisGroup.add(this.cabinLight);

    this.carRoot.add(this.carChassisGroup);

    const wheels = buildM5Wheels(this.materials);
    this.wheelSpinGroups = wheels.spinningGroups;
    this.frontSteerGroups = wheels.frontSteerGroups;
    this.carRoot.add(wheels.root);

    this.scene.add(this.carRoot);

    this.damageVisualizer = new M5VehicleDamageVisualizer(
      this.carRoot,
      this.carChassisGroup,
      new Set([this.materials.bodyPaint, this.materials.glossBlack]),
    );

    this.destruction = new M5DestructionSystem(
      this.carRoot,
      this.carChassisGroup,
      this.materials,
    );
    this.scene.add(this.destruction.detachedRoot);

    this.groundMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.textures.coastalGroundColor,
      normalMap: this.textures.coastalGroundNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: this.textures.coastalGroundRoughness,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.22,
    });
    const groundGeo = new THREE.CircleGeometry(250, 72);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMaterial);
    this.groundMesh.position.y = 0;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    this.world = buildM5DrivableWorld(maxAniso);
    this.scene.add(this.world.root);
    this.collisionGrid = new ColliderSpatialGrid(this.world.colliders);

    this.crashEffects = new M5CrashEffects();
    this.scene.add(this.crashEffects.root);

    const shadowGeo = new THREE.PlaneGeometry(2.65, 5.55);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.contactShadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.contactShadowMesh.position.y = 0.014;
    this.carRoot.add(this.contactShadowMesh);

    this.skyDome = createSkyDome();
    this.scene.add(this.skyDome.mesh);

    this.studioLightStrips = this.createStudioLightStrips();
    this.studioLightStrips.visible = false;
    this.scene.add(this.studioLightStrips);

    this.fillHemi = new THREE.HemisphereLight('#c4e0ff', '#9c8f7d', 0.92);
    this.scene.add(this.fillHemi);

    this.keyLight = new THREE.DirectionalLight('#fff5e6', 1.9);
    this.keyLight.position.copy(_keyLightOffset);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.radius = 3;
    this.keyLight.shadow.camera.near = 1.5;
    this.keyLight.shadow.camera.far = 28;
    this.keyLight.shadow.camera.left = -4.6;
    this.keyLight.shadow.camera.right = 4.6;
    this.keyLight.shadow.camera.top = 4.6;
    this.keyLight.shadow.camera.bottom = -4.6;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight('#c2dbf7', 0.78);
    this.rimLight.position.set(6.5, 4.6, -7.2);
    this.scene.add(this.rimLight);

    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const topPanel = new THREE.RectAreaLight('#ffffff', 1.2, 6.5, 2.2);
      topPanel.position.set(0, 4.4, 0.2);
      topPanel.lookAt(0, 0.7, 0);
      this.scene.add(topPanel);
      this.softboxLights.push(topPanel);

      const flankPanel = new THREE.RectAreaLight('#e5f0ff', 0.9, 5.2, 1.1);
      flankPanel.position.set(-4.2, 2.1, 1.2);
      flankPanel.lookAt(0, 0.75, 0.2);
      this.scene.add(flankPanel);
      this.softboxLights.push(flankPanel);
    }

    this.setPaintFinish(initialState.paintId);
    this.setLightMode(initialState.lightMode);
    this.setEnvironment(initialState.environmentId);
    this.turntableActive = initialState.turntable;
    this.driveMode = initialState.driveMode;
    this.driveCameraMode = initialState.driveCameraMode;
    this.soundEnabled = initialState.soundEnabled;
    if (typeof initialState.steeringSensitivity === 'number') {
      this.steeringSensitivity = clampSteeringSensitivity(initialState.steeringSensitivity);
    }

    if (initialState.engineRunning === false) {
      this.engineState = 'off';
      this.startupProgress = 0;
    }

    this.syncDashboardScreens();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.onResizeBound = () => this.handleResize();
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.cancelScheduledFrame();
    };
    this.onContextRestoredBound = () => {
      this.requestRender();
    };
    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onWindowBlurBound = () => this.clearAllInputs();
    this.onPointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
    this.onPointerUpBound = (e: PointerEvent) => this.handlePointerUp(e);
    this.onGlobalAudioUnlockBound = () => {
      if (!this.soundEnabled) return;
      this.engineAudio.setEnabled(true);
      this.engineAudio.unlockFromGesture();
      this.requestRender();
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onWindowBlurBound);
    window.addEventListener('pointerdown', this.onGlobalAudioUnlockBound, { passive: true });
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.onContextRestoredBound,
    );

    this.controls.update();
    this.renderFrame();
  }

  private renderFrame(): void {
    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private emitSimulatorStatus(): void {
    this.callbacks.onSimulatorStatus?.({
      leftDoorOpen: this.leftDoorOpen,
      rightDoorOpen: this.rightDoorOpen,
      hoodOpen: this.hoodOpen,
      trunkOpen: this.trunkOpen,
      engineState: this.engineState,
      startupProgress: this.startupProgress,
      isInsideCar: this.driveMode && this.driveCameraMode === 'cockpit',
      walkMode: this.walkMode,
      walkPrompt: this.currentWalkPrompt,
      engineBroken: this.damageState.engineBroken,
      engineHealth: this.damageState.engineHealth,
      significantCrashes: this.damageState.significantCrashCount,
    });
  }

  private refreshWalkPrompt(forceEmit = false): void {
    if (!this.walkMode || !this.walkState) {
      if (this.currentWalkPrompt !== null || forceEmit) {
        this.currentWalkPrompt = null;
        this.lastWalkPromptKey = '';
        this.emitSimulatorStatus();
      }
      return;
    }

    const prompt = evaluateWalkInteraction(
      this.walkState,
      this.carRoot.position.x,
      this.carRoot.position.z,
      this.carRoot.rotation.y,
      {
        leftDoorOpen: this.leftDoorOpen,
        rightDoorOpen: this.rightDoorOpen,
        hoodOpen: this.hoodOpen,
        trunkOpen: this.trunkOpen,
        leftDoorDetached: this.destruction.isPartDetached('leftDoor'),
        rightDoorDetached: this.destruction.isPartDetached('rightDoor'),
        hoodDetached: this.destruction.isPartDetached('hood'),
        trunkDetached: this.destruction.isPartDetached('trunk'),
      },
    );
    const key = prompt
      ? `${prompt.target}:${prompt.label}:${prompt.secondaryLabel ?? ''}:${prompt.canEnterCar}`
      : '';
    this.currentWalkPrompt = prompt;
    if (key !== this.lastWalkPromptKey || forceEmit) {
      this.lastWalkPromptKey = key;
      this.emitSimulatorStatus();
    }
  }

  private applyWalkCamera(): void {
    if (!this.walkState) return;
    const { x, z, yaw, pitch, bobPhase, bobAmount, eyeHeight } = this.walkState;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const bobY = Math.sin(bobPhase * 2) * 0.022 * bobAmount;
    const bobLat = Math.cos(bobPhase) * 0.014 * bobAmount;
    // Right vector in Y-up space: (-cosY, 0, sinY)
    const camX = x - cosY * bobLat;
    const camY = eyeHeight + bobY;
    const camZ = z + sinY * bobLat;

    this.camera.position.set(camX, camY, camZ);
    this.controls.target.set(
      camX + sinY * cosP * 6.0,
      camY + sinP * 6.0,
      camZ + cosY * cosP * 6.0,
    );
    if (Math.abs(this.camera.fov - 64) > 0.05) {
      this.camera.fov = 64;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.controls.target);
  }

  private syncDashboardScreens(): void {
    const tel = extractDriveTelemetry(this.driveState);
    this.interior.updateDashboard({
      speedKmh: tel.speedKmh,
      gear: this.engineState === 'off' ? 'P' : tel.gear,
      rpm: this.engineState === 'off' ? 0 : tel.rpm,
      rpmRatio: this.engineState === 'off' ? 0 : tel.rpmRatio,
      fuelLevel: tel.fuelLevel,
      engineState: this.engineState,
      startupProgress: this.startupProgress,
      leftDoorOpen: this.leftDoorOpen,
      rightDoorOpen: this.rightDoorOpen,
    });
  }

  /**
   * Handle 3D interactive clicks on car doors, hood, trunk, interior door handles, driver seat,
   * and the 3D ENGINE START / STOP push-button, plus first-person cockpit/walk free-look drag.
   */
  private handlePointerDown(e: PointerEvent): void {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.pointerMovedDist = 0;
    if (this.driveMode && this.driveCameraMode === 'cockpit') {
      this.isCockpitLooking = true;
    } else if (this.walkMode) {
      this.isWalkLooking = true;
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    const stepDist = Math.hypot(dx, dy);
    if (stepDist > 0) {
      this.pointerMovedDist += stepDist;
    }

    if (this.isCockpitLooking && this.driveMode && this.driveCameraMode === 'cockpit') {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.headYaw = THREE.MathUtils.clamp(this.headYaw - dx * 0.0042, -1.35, 1.35);
      this.headPitch = THREE.MathUtils.clamp(this.headPitch - dy * 0.0036, -0.55, 0.42);
      this.snapChaseCamera();
      this.requestRender();
    } else if (this.isWalkLooking && this.walkMode && this.walkState) {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.walkState.yaw -= dx * 0.0048;
      this.walkState.pitch = THREE.MathUtils.clamp(
        this.walkState.pitch - dy * 0.0038,
        PLAYER_PITCH_MIN,
        PLAYER_PITCH_MAX,
      );
      this.applyWalkCamera();
      this.refreshWalkPrompt();
      this.requestRender();
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    this.isCockpitLooking = false;
    this.isWalkLooking = false;
    // If pointer barely moved (< 7px), treat as an interactive 3D click raycast
    if (this.pointerMovedDist > 7) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      return;
    }

    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const hits = this.raycaster.intersectObjects(this.carChassisGroup.children, true);
    for (const hit of hits) {
      let curr: THREE.Object3D | null = hit.object;
      while (curr) {
        const iType = curr.userData?.interactiveType as string | undefined;
        if (iType === 'engineStartStop') {
          this.toggleEngineStartStop();
          return;
        }
        if (iType === 'hood') {
          this.toggleHood();
          return;
        }
        if (iType === 'trunk') {
          this.toggleTrunk();
          return;
        }
        if (iType === 'doorLeft') {
          this.toggleDoor('left');
          return;
        }
        if (iType === 'doorRight') {
          this.toggleDoor('right');
          return;
        }
        if (iType === 'driverSeat' && (!this.driveMode || this.driveCameraMode !== 'cockpit')) {
          this.enterVehicle();
          return;
        }
        curr = curr.parent;
      }
    }
  }

  public toggleDoor(which: 'left' | 'right' | 'both' = 'both'): void {
    const leftDetached = this.destruction.isPartDetached('leftDoor');
    const rightDetached = this.destruction.isPartDetached('rightDoor');
    const wasOpen = this.leftDoorOpen || this.rightDoorOpen;
    if (which === 'left') {
      if (!leftDetached) this.leftDoorOpen = !this.leftDoorOpen;
    } else if (which === 'right') {
      if (!rightDetached) this.rightDoorOpen = !this.rightDoorOpen;
    } else {
      const nextOpen = !(this.leftDoorOpen || this.rightDoorOpen);
      if (!leftDetached) this.leftDoorOpen = nextOpen;
      if (!rightDetached) this.rightDoorOpen = nextOpen;
    }
    const nowOpen = this.leftDoorOpen || this.rightDoorOpen;
    if (this.soundEnabled) {
      this.engineAudio.setEnabled(true);
      this.engineAudio.triggerPanelLatchSound(nowOpen || !wasOpen, 'door');
    }
    if (this.isSoftwareGl) {
      if (!leftDetached) {
        this.leftDoorAngle = this.leftDoorOpen ? MAX_DOOR_OPEN_ANGLE : 0;
        this.body.leftDoorPivot.rotation.y = -this.leftDoorAngle;
      }
      if (!rightDetached) {
        this.rightDoorAngle = this.rightDoorOpen ? MAX_DOOR_OPEN_ANGLE : 0;
        this.body.rightDoorPivot.rotation.y = this.rightDoorAngle;
      }
    }
    this.emitSimulatorStatus();
    this.syncDashboardScreens();
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public setDoorsOpen(open: boolean): void {
    const leftDetached = this.destruction.isPartDetached('leftDoor');
    const rightDetached = this.destruction.isPartDetached('rightDoor');
    const nextLeft = leftDetached ? this.leftDoorOpen : open;
    const nextRight = rightDetached ? this.rightDoorOpen : open;
    if (this.leftDoorOpen === nextLeft && this.rightDoorOpen === nextRight) return;
    this.leftDoorOpen = nextLeft;
    this.rightDoorOpen = nextRight;
    if (this.isSoftwareGl) {
      if (!leftDetached) {
        this.leftDoorAngle = this.leftDoorOpen ? MAX_DOOR_OPEN_ANGLE : 0;
        this.body.leftDoorPivot.rotation.y = -this.leftDoorAngle;
      }
      if (!rightDetached) {
        this.rightDoorAngle = this.rightDoorOpen ? MAX_DOOR_OPEN_ANGLE : 0;
        this.body.rightDoorPivot.rotation.y = this.rightDoorAngle;
      }
    }
    this.refreshWalkPrompt(true);
    this.syncDashboardScreens();
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public toggleHood(): void {
    if (this.destruction.isPartDetached('hood')) return;
    this.hoodOpen = !this.hoodOpen;
    if (this.soundEnabled) {
      this.engineAudio.setEnabled(true);
      this.engineAudio.triggerPanelLatchSound(this.hoodOpen, 'hood');
    }
    if (this.isSoftwareGl) {
      this.hoodAngle = this.hoodOpen ? MAX_HOOD_OPEN_ANGLE : 0;
      const buckle = this.damageVisualizer.getHoodBuckleEuler();
      this.body.hoodPivot.rotation.set(-(this.hoodAngle - buckle.x), buckle.y, buckle.z);
      this.body.updateHoodStruts(this.hoodAngle, false);
    }
    this.refreshWalkPrompt(true);
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public toggleTrunk(): void {
    if (this.destruction.isPartDetached('trunk')) return;
    this.trunkOpen = !this.trunkOpen;
    if (this.soundEnabled) {
      this.engineAudio.setEnabled(true);
      this.engineAudio.triggerPanelLatchSound(this.trunkOpen, 'trunk');
    }
    if (this.isSoftwareGl) {
      this.trunkAngle = this.trunkOpen ? MAX_TRUNK_OPEN_ANGLE : 0;
      const buckle = this.damageVisualizer.getTrunkBuckleEuler();
      this.body.trunkPivot.rotation.set(this.trunkAngle + buckle.x, buckle.y, buckle.z);
    }
    this.refreshWalkPrompt(true);
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public enterWalkMode(openDriverDoor = false): void {
    this.destruction.cancelCinematicCamera();
    this.turntableActive = false;
    this.cameraAnimating = false;
    this.headYaw = 0;
    this.headPitch = 0;

    if (this.driveMode) {
      this.setDriveMode(false);
    }
    if (openDriverDoor && !this.destruction.isPartDetached('leftDoor')) {
      this.leftDoorOpen = true;
    }

    this.clearAllInputs();
    this.walkMode = true;
    this.controls.enabled = false;
    this.walkState = createExitWalkState(
      this.carRoot.position.x,
      this.carRoot.position.z,
      this.carRoot.rotation.y,
      this.collisionGrid,
      this.world.dynamicVehicles,
      this.world.isOutdoorActive(),
    );

    this.applyWalkCamera();
    this.refreshWalkPrompt(true);
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public exitWalkModeToShowcase(): void {
    if (!this.walkMode) return;
    this.walkMode = false;
    this.isWalkLooking = false;
    this.clearAllInputs();
    this.currentWalkPrompt = null;
    this.lastWalkPromptKey = '';
    this.controls.enabled = true;
    this.controls.target.set(this.carRoot.position.x, 0.72, this.carRoot.position.z);
    this.controls.update();
    this.emitSimulatorStatus();
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public setWalkVirtualInput(key: keyof M5WalkInput, active: boolean): void {
    this.walkVirtualInput[key] = active;
    if (active && !this.walkMode) {
      this.enterWalkMode(false);
    }
    if (this.walkMode) {
      this.lastTickTime = performance.now();
      this.requestRender();
    }
  }

  public triggerWalkInteract(): void {
    if (!this.walkMode || !this.currentWalkPrompt) return;
    switch (this.currentWalkPrompt.target) {
      case 'hood':
        this.toggleHood();
        break;
      case 'trunk':
        this.toggleTrunk();
        break;
      case 'doorLeft':
        this.toggleDoor('left');
        break;
      case 'doorRight':
        this.toggleDoor('right');
        break;
      case 'enterCar':
        this.enterVehicle();
        break;
    }
  }

  /**
   * Attempt to crank a broken-down engine: shakes V8 mounts weakly & plays solenoid click/cough without starting.
   */
  private triggerFailedStartAttempt(): void {
    this.startButtonPressAnim = 1.0;
    this.failedCrankAnim = 1.0;
    this.engineState = 'off';
    this.startupProgress = 0;
    this.driveState.rpm = 0;
    this.driveState.gear = 'P';
    if (this.soundEnabled) {
      this.engineAudio.setEnabled(true);
      this.engineAudio.triggerFailedCrank(this.hoodOpen);
    }
    this.emitEngineBaySmokeBurst(2);
    this.emitSimulatorStatus();
    this.syncDashboardScreens();
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  private emitEngineBaySmokeBurst(count: number): void {
    const sinH = Math.sin(this.carRoot.rotation.y);
    const cosH = Math.cos(this.carRoot.rotation.y);
    const wx = this.carRoot.position.x + sinH * 1.56;
    const wz = this.carRoot.position.z + cosH * 1.56;
    const wy = this.hoodOpen || this.destruction.isPartDetached('hood') ? 0.72 : 0.90;
    this.crashEffects.emitEngineSmoke(wx, wy, wz, this.damageState.engineBroken, count);
  }

  /**
   * Toggle the functional ENGINE START / STOP push-button and trigger the dashboard startup ceremony.
   */
  public toggleEngineStartStop(): void {
    this.startButtonPressAnim = 1.0;
    if (this.damageState.engineBroken) {
      this.triggerFailedStartAttempt();
      return;
    }
    if (this.engineState === 'off') {
      this.startEngineCeremony();
    } else {
      this.engineState = 'off';
      this.startupProgress = 0;
      this.driveState.rpm = 0;
      this.driveState.gear = 'P';
      if (this.soundEnabled) {
        this.engineAudio.triggerEngineShutdown();
      }
      this.emitSimulatorStatus();
      this.syncDashboardScreens();
      const tel = extractDriveTelemetry(this.driveState);
      this.callbacks.onTelemetry?.({
        ...tel,
        rpm: 0,
        rpmRatio: 0,
        gear: 'P',
        damagePercent: Math.round(this.damageState.overallDamage * 100),
        damageSeverity: this.damageState.severity,
        engineHealth: this.damageState.engineHealth,
        engineBroken: this.damageState.engineBroken,
      });
    }
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public startEngineCeremony(): void {
    if (this.damageState.engineBroken) {
      this.triggerFailedStartAttempt();
      return;
    }
    this.startButtonPressAnim = 1.0;
    this.engineState = 'starting';
    this.startupProgress = 0.02;
    this.driveState.rpm = 1250;
    this.driveState.gear = 'P';
    if (this.soundEnabled) {
      this.engineAudio.setEnabled(true);
      this.engineAudio.triggerIgnitionFlare(this.damageState.engineHealth, this.hoodOpen);
    }
    this.emitSimulatorStatus();
    this.syncDashboardScreens();
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  /**
   * Enter the vehicle into the realistic first-person driver cockpit view.
   */
  public enterVehicle(): void {
    this.walkMode = false;
    this.isWalkLooking = false;
    this.currentWalkPrompt = null;
    this.lastWalkPromptKey = '';
    this.clearAllInputs();
    this.headYaw = 0;
    this.headPitch = 0;
    // Close doors smoothly once seated inside
    this.leftDoorOpen = false;
    this.rightDoorOpen = false;
    this.driveCameraMode = 'cockpit';
    if (!this.driveMode) {
      this.setDriveMode(true);
      this.callbacks.onAutoEnterDrive?.();
    } else {
      this.setDriveCameraMode('cockpit');
    }
    // Trigger ceremonial dashboard startup sweep when entering if engine was off!
    if (this.engineState === 'off') {
      this.startEngineCeremony();
    }
    this.emitSimulatorStatus();
    this.requestRender();
  }

  /**
   * Exit the vehicle: open the driver door and step out on foot in first-person walk mode.
   */
  public exitVehicle(): void {
    this.callbacks.onExitVehicle?.();
    this.enterWalkMode(true);
  }

  private createStudioLightStrips(): THREE.Group {
    const group = new THREE.Group();
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xf1f5fa });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x16191f,
      roughness: 0.5,
      metalness: 0.7,
    });

    const positions: Array<[number, number, number, number, number]> = [
      [0, 4.55, 0, 5.6, 0.42],
      [-2.1, 4.45, 0, 5.2, 0.22],
      [2.1, 4.45, 0, 5.2, 0.22],
    ];
    for (const [x, y, z, len, w] of positions) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, len), stripMat);
      strip.rotation.x = Math.PI / 2;
      strip.position.set(x, y, z);
      group.add(strip);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.06, len + 0.08), frameMat);
      housing.position.set(x, y + 0.04, z);
      group.add(housing);
    }

    return group;
  }

  private clearAllInputs(): void {
    this.keyInput.throttle = false;
    this.keyInput.brake = false;
    this.keyInput.steerLeft = false;
    this.keyInput.steerRight = false;
    this.keyInput.handbrake = false;
    this.virtualInput.throttle = false;
    this.virtualInput.brake = false;
    this.virtualInput.steerLeft = false;
    this.virtualInput.steerRight = false;
    this.virtualInput.handbrake = false;
    this.walkKeyInput.forward = false;
    this.walkKeyInput.backward = false;
    this.walkKeyInput.strafeLeft = false;
    this.walkKeyInput.strafeRight = false;
    this.walkKeyInput.sprint = false;
    this.walkVirtualInput.forward = false;
    this.walkVirtualInput.backward = false;
    this.walkVirtualInput.strafeLeft = false;
    this.walkVirtualInput.strafeRight = false;
    this.walkVirtualInput.sprint = false;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (
      e.target instanceof HTMLTextAreaElement ||
      (e.target instanceof HTMLInputElement &&
        e.target.type !== 'range' &&
        e.target.type !== 'checkbox' &&
        e.target.type !== 'button')
    ) {
      return;
    }

    const code = e.code;

    if (code === 'KeyG') {
      this.toggleHood();
      return;
    }
    if (code === 'KeyT') {
      this.toggleTrunk();
      return;
    }
    if (code === 'KeyO') {
      this.toggleDoor('both');
      return;
    }
    if (code === 'KeyV') {
      if (this.walkMode) {
        this.exitWalkModeToShowcase();
      } else {
        this.enterWalkMode(false);
      }
      return;
    }

    // First-person on-foot walking controls
    if (this.walkMode) {
      if (code === 'KeyE') {
        if (this.currentWalkPrompt) {
          this.triggerWalkInteract();
        } else {
          this.toggleEngineStartStop();
        }
        return;
      }
      if (code === 'KeyF') {
        this.enterVehicle();
        return;
      }
      if (code === 'Escape') {
        this.exitWalkModeToShowcase();
        return;
      }
      if (code.startsWith('Arrow') || code === 'Space') {
        e.preventDefault();
      }
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          this.walkKeyInput.forward = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.walkKeyInput.backward = true;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.walkKeyInput.strafeLeft = true;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.walkKeyInput.strafeRight = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.walkKeyInput.sprint = true;
          break;
        default:
          break;
      }
      this.lastTickTime = performance.now();
      this.requestRender();
      return;
    }

    if (code === 'KeyE') {
      this.toggleEngineStartStop();
      return;
    }
    if (code === 'KeyF') {
      if (this.driveMode) {
        this.exitVehicle();
      } else {
        this.enterVehicle();
      }
      return;
    }

    const isDriveKey =
      code === 'KeyW' ||
      code === 'KeyS' ||
      code === 'KeyA' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space';

    if (isDriveKey) {
      if (code.startsWith('Arrow') || code === 'Space') {
        e.preventDefault();
      }
      if (
        !this.driveMode &&
        (code === 'KeyW' || code === 'ArrowUp' || code === 'KeyS' || code === 'ArrowDown')
      ) {
        this.setDriveMode(true);
        this.callbacks.onAutoEnterDrive?.();
      }
      if (
        this.engineState === 'off' &&
        (code === 'KeyW' || code === 'ArrowUp' || code === 'KeyS' || code === 'ArrowDown')
      ) {
        if (this.damageState.engineBroken) {
          const nowPerf = performance.now();
          if (nowPerf - this.lastFailedThrottleCrank > 650) {
            this.lastFailedThrottleCrank = nowPerf;
            this.triggerFailedStartAttempt();
          }
        } else {
          this.startEngineCeremony();
        }
      } else if (this.soundEnabled) {
        this.engineAudio.setEnabled(true);
        this.engineAudio.unlockFromGesture();
      }
    }

    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keyInput.throttle = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.keyInput.brake = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.keyInput.steerLeft = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.keyInput.steerRight = true;
        break;
      case 'Space':
        this.keyInput.handbrake = true;
        break;
      case 'KeyR':
        if (this.driveMode) {
          this.resetDrivePosition();
        }
        break;
      case 'KeyC':
        if (this.driveMode) {
          this.headYaw = 0;
          this.headPitch = 0;
          this.callbacks.onCycleDriveCamera?.();
        }
        break;
      default:
        break;
    }

    if (this.driveMode) {
      this.lastTickTime = performance.now();
      this.requestRender();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keyInput.throttle = false;
        this.walkKeyInput.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.keyInput.brake = false;
        this.walkKeyInput.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.keyInput.steerLeft = false;
        this.walkKeyInput.strafeLeft = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.keyInput.steerRight = false;
        this.walkKeyInput.strafeRight = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.walkKeyInput.sprint = false;
        break;
      case 'Space':
        this.keyInput.handbrake = false;
        break;
      default:
        break;
    }
  }

  public setVirtualInput(key: keyof M5DriveInput, active: boolean): void {
    this.virtualInput[key] = active;
    if (active && !this.driveMode) {
      this.setDriveMode(true);
      this.callbacks.onAutoEnterDrive?.();
    }
    if (active && this.engineState === 'off' && (key === 'throttle' || key === 'brake')) {
      if (this.damageState.engineBroken) {
        this.triggerFailedStartAttempt();
      } else {
        this.startEngineCeremony();
      }
    } else if (active && this.soundEnabled) {
      this.engineAudio.setEnabled(true);
      this.engineAudio.unlockFromGesture();
    }
    if (this.driveMode) {
      this.lastTickTime = performance.now();
      this.requestRender();
    }
  }

  public setDriveMode(active: boolean): void {
    if (this.driveMode === active) return;
    this.driveMode = active;

    if (active) {
      this.walkMode = false;
      this.isWalkLooking = false;
      this.currentWalkPrompt = null;
      this.lastWalkPromptKey = '';
      this.turntableActive = false;
      this.cameraAnimating = false;
      this.headYaw = 0;
      this.headPitch = 0;
      this.driveState.heading = this.carRoot.rotation.y;
      this.driveState.x = this.carRoot.position.x;
      this.driveState.z = this.carRoot.position.z;
      this.controls.enabled = this.driveCameraMode === 'orbit';
      this.engineAudio.setEnabled(this.soundEnabled);

      if (
        (this.isSoftwareGl || this.driveCameraMode === 'cockpit') &&
        this.driveCameraMode !== 'orbit'
      ) {
        this.snapChaseCamera();
      }

      this.emitSimulatorStatus();
      this.lastTickTime = performance.now();
      this.requestRender();
    } else {
      this.clearAllInputs();
      this.driveState.speed = 0;
      this.driveState.lateralVelocity = 0;
      this.driveState.steerInput = 0;
      this.driveState.steerInputVelocity = 0;
      this.driveState.gearIndex = 0;
      this.driveState.shiftTimer = 0;
      this.driveState.throttleLoad = 0;
      this.driveState.pitch = 0;
      this.driveState.roll = 0;
      this.driveState.isBraking = false;
      this.driveState.isReversing = false;
      this.carChassisGroup.rotation.set(0, 0, 0);
      this.materials.setDriveLightState(false, false);
      this.interior.setPedalInput(0, 0);
      this.engineAudio.setEnabled(this.soundEnabled);

      this.controls.enabled = true;
      this.controls.target.set(this.carRoot.position.x, 0.68, this.carRoot.position.z);
      this.controls.update();
      const tel = extractDriveTelemetry(this.driveState);
      this.syncDashboardScreens();
      this.emitSimulatorStatus();
      this.callbacks.onTelemetry?.({
        ...tel,
        damagePercent: Math.round(this.damageState.overallDamage * 100),
        damageSeverity: this.damageState.severity,
        engineHealth: this.damageState.engineHealth,
        engineBroken: this.damageState.engineBroken,
      });
      this.requestRender();
    }
  }

  public setDriveCameraMode(mode: DriveCameraMode): void {
    this.destruction.cancelCinematicCamera();
    this.driveCameraMode = mode;
    this.headYaw = 0;
    this.headPitch = 0;
    if (this.driveMode) {
      this.controls.enabled = mode === 'orbit';
      if (mode === 'orbit') {
        this.controls.target.set(this.carRoot.position.x, 0.72, this.carRoot.position.z);
      } else if (this.isSoftwareGl || mode === 'cockpit') {
        this.snapChaseCamera();
      }
      this.emitSimulatorStatus();
      this.requestRender();
    }
  }

  public setEngineSound(enabled: boolean): void {
    this.soundEnabled = enabled;
    this.engineAudio.setEnabled(enabled);
  }

  public setSteeringSensitivity(value: number): void {
    this.steeringSensitivity = clampSteeringSensitivity(value);
  }

  public resetDrivePosition(): void {
    this.destruction.cancelCinematicCamera();
    this.driveState = createInitialDriveState();
    this.headYaw = 0;
    this.headPitch = 0;
    this.chassisBounceY = 0;
    this.chassisBounceVel = 0;
    this.carRoot.position.set(0, 0, 0);
    this.carRoot.rotation.set(0, 0, 0);
    this.carChassisGroup.position.y = 0;
    this.carChassisGroup.rotation.set(0, 0, 0);
    for (const fg of this.frontSteerGroups) {
      fg.rotation.y = 0;
    }
    this.interior.steeringWheelGroup.rotation.z = 0;
    this.interior.setPedalInput(0, 0);
    const tel = extractDriveTelemetry(this.driveState);
    this.syncDashboardScreens();
    this.materials.setDriveLightState(false, false);
    this.syncFollowRig();
    if (this.driveMode && this.driveCameraMode !== 'orbit') {
      this.snapChaseCamera();
    } else {
      this.controls.target.set(0, 0.66, 0.12);
      this.controls.update();
    }
    this.callbacks.onTelemetry?.({
      ...tel,
      damagePercent: Math.round(this.damageState.overallDamage * 100),
      damageSeverity: this.damageState.severity,
    });
    this.requestRender();
  }

  public repairVehicle(): void {
    const wasBroken = this.damageState.engineBroken;
    this.damageState = createInitialDamageState();
    this.failedCrankAnim = 0;
    this.engineSmokeAccum = 0;
    // Re-attach all detached body components & restore glass/lights BEFORE resetting chassis vertices
    this.destruction.resetAll();
    this.damageVisualizer.resetDamage();
    this.crashEffects.clear();
    this.world.resetDynamicVehicles();
    this.scrapeCooldownByCollider.clear();
    this.chassisBounceY = 0;
    this.chassisBounceVel = 0;
    this.carChassisGroup.position.y = 0;
    this.leftDoorOpen = false;
    this.rightDoorOpen = false;
    this.leftDoorAngle = 0;
    this.rightDoorAngle = 0;
    this.hoodOpen = false;
    this.trunkOpen = false;
    this.hoodAngle = 0;
    this.trunkAngle = 0;
    this.body.updateHoodStruts(0, false);
    if (wasBroken) {
      this.engineState = 'running';
      this.startupProgress = 1.0;
      this.driveState.rpm = 820;
      this.driveState.gear = 'N';
    }
    this.refreshWalkPrompt(true);
    this.emitSimulatorStatus();
    this.syncDashboardScreens();
    const tel = extractDriveTelemetry(this.driveState);
    this.callbacks.onTelemetry?.({
      ...tel,
      damagePercent: 0,
      damageSeverity: 'none',
      engineHealth: 1.0,
      engineBroken: false,
    });
    this.requestRender();
  }

  private computeChaseCameraTargets(): { fov: number } {
    const { x, z, heading, speed, steerAngle, pitch } = this.driveState;
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    _forwardVec.set(sinH, 0, cosH);
    _rightVec.set(-cosH, 0, sinH);
    _carPos.set(x, 0, z);

    const speedRatio = Math.min(1, Math.abs(speed) / 65);
    const reverseFlip = speed < -1.0 ? -1 : 1;

    if (this.driveCameraMode === 'cockpit') {
      // First-person LHD driver eye position at local X = +0.34m (-0.34 * _rightVec), Y = 1.13m, Z = -0.13m
      _chaseCamPos
        .copy(_carPos)
        .addScaledVector(_forwardVec, -0.13)
        .addScaledVector(_rightVec, -0.34);
      _chaseCamPos.y = 1.13 - pitch * 0.15;

      // Apply free-look headYaw & headPitch + subtle steering corner glance
      const effectiveYaw = this.headYaw + steerAngle * 0.22;
      const lookDist = 8.5;
      const forwardProj = Math.cos(effectiveYaw) * Math.cos(this.headPitch) * lookDist;
      const rightProj = -0.25 - Math.sin(effectiveYaw) * Math.cos(this.headPitch) * lookDist;
      const vertProj = 0.72 + Math.sin(this.headPitch) * lookDist - pitch * 4.5;

      _chaseLookAt
        .copy(_carPos)
        .addScaledVector(_forwardVec, forwardProj)
        .addScaledVector(_rightVec, rightProj);
      _chaseLookAt.y = vertProj;
      return { fov: 62 + speedRatio * 4 };
    }

    if (this.driveCameraMode === 'hood') {
      _chaseCamPos.copy(_carPos).addScaledVector(_forwardVec, 0.35);
      _chaseCamPos.y = 1.38;
      _chaseLookAt
        .copy(_carPos)
        .addScaledVector(_forwardVec, 14.0)
        .addScaledVector(_rightVec, -steerAngle * 2.2);
      _chaseLookAt.y = 0.92;
      return { fov: 50 + speedRatio * 10 };
    }

    if (this.driveCameraMode === 'low') {
      const dist = (5.4 + speedRatio * 0.9) * reverseFlip;
      _chaseCamPos
        .copy(_carPos)
        .addScaledVector(_forwardVec, -dist)
        .addScaledVector(_rightVec, steerAngle * 0.95);
      _chaseCamPos.y = 1.46 + speedRatio * 0.12;
      _chaseLookAt
        .copy(_carPos)
        .addScaledVector(_forwardVec, 3.2 * reverseFlip)
        .addScaledVector(_rightVec, -steerAngle * 0.7);
      _chaseLookAt.y = 0.68;
      return { fov: 40 + speedRatio * 10 };
    }

    const dist = (6.85 + speedRatio * 1.4) * reverseFlip;
    _chaseCamPos
      .copy(_carPos)
      .addScaledVector(_forwardVec, -dist)
      .addScaledVector(_rightVec, steerAngle * 1.25);
    _chaseCamPos.y = 2.24 + speedRatio * 0.24;

    _chaseLookAt
      .copy(_carPos)
      .addScaledVector(_forwardVec, 3.8 * reverseFlip)
      .addScaledVector(_rightVec, -steerAngle * 0.85);
    _chaseLookAt.y = 0.68;
    return { fov: 38 + speedRatio * 11 };
  }

  private snapChaseCamera(): void {
    const { fov } = this.computeChaseCameraTargets();
    this.camera.position.copy(_chaseCamPos);
    this.controls.target.copy(_chaseLookAt);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(_chaseLookAt);
  }

  private syncFollowRig(): void {
    const cx = this.carRoot.position.x;
    const cz = this.carRoot.position.z;
    this.keyLight.position.set(cx + _keyLightOffset.x, _keyLightOffset.y, cz + _keyLightOffset.z);
    this.keyLight.target.position.set(cx, 0.6, cz);
    this.keyLight.target.updateMatrixWorld();
    this.skyDome.mesh.position.set(cx, 0, cz);
  }

  public setPaintFinish(paintId: string): void {
    const finish = getPaintFinish(paintId);
    this.currentPaintHex = finish.hex;
    this.materials.applyPaintFinish(finish);
    this.requestRender();
  }

  public setLightMode(mode: LightMode): void {
    this.materials.applyLightMode(mode);
    this.requestRender();
  }

  public setEnvironment(envId: EnvironmentPresetId): void {
    this.currentEnvironmentId = envId;
    const cfg = getPbrEnvironmentRigConfig(envId);

    this.scene.background = new THREE.Color(cfg.backgroundHex);
    this.scene.fog = new THREE.Fog(cfg.fogHex, cfg.fogNear, cfg.fogFar);
    this.scene.environment = this.envRig.getEnvironmentTexture(envId);
    this.scene.environmentIntensity = cfg.environmentIntensity;

    if (envId === 'coastal') {
      this.skyDome.uniforms.uTopColor.value.set('#5a98cf');
      this.skyDome.uniforms.uHorizonColor.value.set('#d5e5f0');
      this.skyDome.uniforms.uBottomColor.value.set('#b0a698');
      this.skyDome.uniforms.uSunDir.value.set(-0.54, 0.44, 0.72).normalize();
      this.skyDome.uniforms.uSunColor.value.set('#fff3db');
      this.skyDome.uniforms.uSunIntensity.value = 0.36;

      this.groundMaterial.map = this.textures.coastalGroundColor;
      this.groundMaterial.normalMap = this.textures.coastalGroundNormal;
      this.groundMaterial.normalScale.set(0.32, 0.32);
      this.groundMaterial.roughnessMap = this.textures.coastalGroundRoughness;
      this.groundMaterial.roughness = 1.0;
      this.groundMaterial.metalness = cfg.groundMetalness;
      this.groundMaterial.envMapIntensity = cfg.groundEnvIntensity;
      this.studioLightStrips.visible = false;
    } else if (envId === 'studio') {
      this.skyDome.uniforms.uTopColor.value.set('#131720');
      this.skyDome.uniforms.uHorizonColor.value.set('#1e2430');
      this.skyDome.uniforms.uBottomColor.value.set('#0e1116');
      this.skyDome.uniforms.uSunDir.value.set(0, 1, 0);
      this.skyDome.uniforms.uSunIntensity.value = 0.0;

      this.groundMaterial.map = this.textures.studioFloorColor;
      this.groundMaterial.normalMap = this.textures.studioFloorNormal;
      this.groundMaterial.normalScale.set(0.24, 0.24);
      this.groundMaterial.roughnessMap = this.textures.studioFloorRoughness;
      this.groundMaterial.roughness = 1.0;
      this.groundMaterial.metalness = cfg.groundMetalness;
      this.groundMaterial.envMapIntensity = cfg.groundEnvIntensity;
      this.studioLightStrips.visible = true;
    } else {
      this.skyDome.uniforms.uTopColor.value.set('#1c2a49');
      this.skyDome.uniforms.uHorizonColor.value.set('#cf8054');
      this.skyDome.uniforms.uBottomColor.value.set('#28252d');
      this.skyDome.uniforms.uSunDir.value.set(-0.76, 0.18, 0.62).normalize();
      this.skyDome.uniforms.uSunColor.value.set('#ffae68');
      this.skyDome.uniforms.uSunIntensity.value = 0.52;

      this.groundMaterial.map = this.textures.coastalGroundColor;
      this.groundMaterial.normalMap = this.textures.coastalGroundNormal;
      this.groundMaterial.normalScale.set(0.30, 0.30);
      this.groundMaterial.roughnessMap = this.textures.coastalGroundRoughness;
      this.groundMaterial.roughness = 0.96;
      this.groundMaterial.metalness = cfg.groundMetalness;
      this.groundMaterial.envMapIntensity = cfg.groundEnvIntensity;
      this.studioLightStrips.visible = false;
    }

    this.groundMaterial.needsUpdate = true;

    this.keyLight.color.set(cfg.keyColor);
    this.keyLight.intensity = cfg.keyIntensity;
    _keyLightOffset.set(...cfg.keyOffset);

    this.fillHemi.color.set(cfg.hemiSkyColor);
    this.fillHemi.groundColor.set(cfg.hemiGroundColor);
    this.fillHemi.intensity = cfg.hemiIntensity;

    this.rimLight.color.set(cfg.rimColor);
    this.rimLight.intensity = cfg.rimIntensity;
    this.rimLight.position.set(...cfg.rimPosition);

    this.renderer.toneMappingExposure = cfg.exposure;
    this.softboxLights.forEach((l) => (l.intensity = cfg.softboxIntensity));

    if (this.bloomPass) {
      this.bloomPass.threshold = cfg.bloom.threshold;
      this.bloomPass.strength = cfg.bloom.strength;
      this.bloomPass.radius = cfg.bloom.radius;
    }

    this.world.applyEnvironment(envId);
    this.syncFollowRig();
    this.requestRender();
  }

  public setCameraPreset(presetId: CameraPresetId): void {
    this.destruction.cancelCinematicCamera();
    if (this.walkMode) {
      this.exitWalkModeToShowcase();
    }
    const preset = getCameraPreset(presetId);
    const cx = this.carRoot.position.x;
    const cz = this.carRoot.position.z;
    const h = this.carRoot.rotation.y;
    const sinH = Math.sin(h);
    const cosH = Math.cos(h);

    const [px, py, pz] = preset.position;
    const [tx, ty, tz] = preset.target;
    _targetPos.set(cx + px * cosH + pz * sinH, py, cz - px * sinH + pz * cosH);
    _targetLook.set(cx + tx * cosH + tz * sinH, ty, cz - tx * sinH + tz * cosH);
    this.targetFov = preset.fov;

    if (this.isSoftwareGl) {
      this.camera.position.copy(_targetPos);
      this.controls.target.copy(_targetLook);
      this.camera.fov = this.targetFov;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      this.cameraAnimating = false;
      this.requestRender();
      return;
    }

    this.cameraAnimating = true;
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public setTurntable(active: boolean): void {
    if (active && this.walkMode) {
      this.exitWalkModeToShowcase();
    }
    this.turntableActive = active;
    if (active) {
      this.lastTickTime = performance.now();
      this.requestRender();
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)));
    }
    this.controls.update();
    this.renderFrame();
  }

  private cancelScheduledFrame(): void {
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);
      this.frameId = 0;
    }
    this.renderBusy = false;
  }

  private afterDraw(cb: () => void): void {
    if (this.disposed) return;
    this.frameId = window.setTimeout(cb, 16);
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;

    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) return;
      this.renderDirty = false;

      const now = performance.now();
      const rawElapsed = Math.min(0.45, Math.max(0.016, (now - this.lastTickTime) / 1000));
      const dt = Math.min(0.05, rawElapsed);
      this.lastTickTime = now;

      let needsNextFrame = false;
      const timeScale = this.destruction.stepCinematic(rawElapsed);

      // 1. Animate Articulated 3D Left & Right Front Doors (skip any door that has torn off in a crash)
      const leftDoorDetached = this.destruction.isPartDetached('leftDoor');
      const rightDoorDetached = this.destruction.isPartDetached('rightDoor');
      if (!leftDoorDetached) {
        const targetLeftDoor = this.leftDoorOpen ? MAX_DOOR_OPEN_ANGLE : 0;
        if (this.isSoftwareGl) {
          this.leftDoorAngle = targetLeftDoor;
        } else {
          this.leftDoorAngle = THREE.MathUtils.damp(this.leftDoorAngle, targetLeftDoor, 9.5, rawElapsed);
        }
        if (Math.abs(this.leftDoorAngle - targetLeftDoor) < 0.012) {
          this.leftDoorAngle = targetLeftDoor;
        } else {
          needsNextFrame = true;
        }
        this.body.leftDoorPivot.rotation.y = -this.leftDoorAngle;
      }
      if (!rightDoorDetached) {
        const targetRightDoor = this.rightDoorOpen ? MAX_DOOR_OPEN_ANGLE : 0;
        if (this.isSoftwareGl) {
          this.rightDoorAngle = targetRightDoor;
        } else {
          this.rightDoorAngle = THREE.MathUtils.damp(this.rightDoorAngle, targetRightDoor, 9.5, rawElapsed);
        }
        if (Math.abs(this.rightDoorAngle - targetRightDoor) < 0.012) {
          this.rightDoorAngle = targetRightDoor;
        } else {
          needsNextFrame = true;
        }
        this.body.rightDoorPivot.rotation.y = this.rightDoorAngle;
      }

      // 1b. Animate Openable Hood (with Dynamic Telescoping Gas Struts) & Trunk Lid
      const hoodDetached = this.destruction.isPartDetached('hood');
      if (!hoodDetached) {
        const targetHood = this.hoodOpen ? MAX_HOOD_OPEN_ANGLE : 0;
        if (this.isSoftwareGl) {
          this.hoodAngle = targetHood;
        } else {
          this.hoodAngle = THREE.MathUtils.damp(this.hoodAngle, targetHood, 7.2, rawElapsed);
        }
        if (Math.abs(this.hoodAngle - targetHood) < 0.008) {
          this.hoodAngle = targetHood;
        } else {
          needsNextFrame = true;
        }
        const hBuckle = this.damageVisualizer.getHoodBuckleEuler();
        const combinedHoodAngle = this.hoodAngle - hBuckle.x;
        this.body.hoodPivot.rotation.set(-combinedHoodAngle, hBuckle.y, hBuckle.z);
        this.body.updateHoodStruts(combinedHoodAngle, false);
      } else {
        this.body.updateHoodStruts(0, true);
      }

      const trunkDetached = this.destruction.isPartDetached('trunk');
      if (!trunkDetached) {
        const targetTrunk = this.trunkOpen ? MAX_TRUNK_OPEN_ANGLE : 0;
        if (this.isSoftwareGl) {
          this.trunkAngle = targetTrunk;
        } else {
          this.trunkAngle = THREE.MathUtils.damp(this.trunkAngle, targetTrunk, 7.6, rawElapsed);
        }
        if (Math.abs(this.trunkAngle - targetTrunk) < 0.008) {
          this.trunkAngle = targetTrunk;
        } else {
          needsNextFrame = true;
        }
        const tBuckle = this.damageVisualizer.getTrunkBuckleEuler();
        this.body.trunkPivot.rotation.set(this.trunkAngle + tBuckle.x, tBuckle.y, tBuckle.z);
      }

      // 2. Animate 3D ENGINE START / STOP Push-Button Plunger & Dashboard Startup Ceremony
      if (this.startButtonPressAnim > 0) {
        this.startButtonPressAnim = Math.max(0, this.startButtonPressAnim - rawElapsed * 3.5);
        const depth = Math.sin(this.startButtonPressAnim * Math.PI) * 0.0045;
        this.interior.startStopPlunger.position.z = -0.005 + depth;
        needsNextFrame = true;
      }

      if (this.engineState === 'starting') {
        const minStep = this.isSoftwareGl ? 0.36 : rawElapsed / 1.35;
        this.startupProgress = Math.min(1.0, this.startupProgress + Math.max(minStep, rawElapsed / 1.35));
        // Cold-start RPM flare bell curve during startup sweep
        const flareBell = Math.sin(this.startupProgress * Math.PI);
        this.driveState.rpm = 820 + flareBell * 1650;
        if (this.startupProgress >= 1.0) {
          this.engineState = 'running';
          this.startupProgress = 1.0;
          this.driveState.rpm = 820;
          this.driveState.gear = 'N';
          this.emitSimulatorStatus();
        } else {
          this.emitSimulatorStatus();
          needsNextFrame = true;
        }
        this.syncDashboardScreens();
      }

      if (this.failedCrankAnim > 0) {
        this.failedCrankAnim = Math.max(0, this.failedCrankAnim - rawElapsed / 0.65);
        if (this.failedCrankAnim > 0) {
          needsNextFrame = true;
        }
      }

      // 2b. Live 3D V8 Engine Rattle, Torque Twist, Spinning Pulleys, Radiator Fans & Smoke Plume
      const liveConsequences = computeDamageDriveConsequences(this.damageState);
      this.body.updateEngineAnimation({
        dt: rawElapsed,
        timeSec: now * 0.001,
        engineState: this.engineState,
        startupProgress: this.startupProgress,
        rpm: this.engineState === 'off' ? 0 : this.driveState.rpm,
        throttleLoad: this.driveMode ? this.driveState.throttleLoad : 0,
        engineHealth: this.damageState.engineHealth,
        engineBroken: this.damageState.engineBroken,
        failedCrankProgress: this.failedCrankAnim,
      });

      // Keep V8 rattle/pulley/fan animation live on hardware GPUs whenever hood is open and engine is running
      if (
        !this.isSoftwareGl &&
        (this.hoodAngle > 0.04 || this.destruction.isPartDetached('hood')) &&
        this.engineState === 'running' &&
        !this.damageState.engineBroken
      ) {
        needsNextFrame = true;
      }

      // Emit continuous radiator steam (low engine health) or dark smoke (broken engine)
      if (this.damageState.engineBroken || this.damageState.engineHealth < 0.45) {
        const emitInterval = this.damageState.engineBroken ? 0.14 : 0.34;
        this.engineSmokeAccum += rawElapsed;
        if (this.engineSmokeAccum >= emitInterval) {
          this.engineSmokeAccum = 0;
          this.emitEngineBaySmokeBurst(this.damageState.engineBroken ? 2 : 1);
        }
        needsNextFrame = true;
      }

      // Update continuous V8, mechanical rattle, steam & perspective audio when not in drive mode
      const anyDoorOpenOrDetached =
        this.leftDoorOpen ||
        this.rightDoorOpen ||
        this.destruction.isPartDetached('leftDoor') ||
        this.destruction.isPartDetached('rightDoor');
      const isStudioRoom = this.currentEnvironmentId === 'studio';
      const camDistToCar = Math.hypot(
        this.camera.position.x - this.carRoot.position.x,
        this.camera.position.z - this.carRoot.position.z,
      );

      if (!this.driveMode) {
        this.engineAudio.update(
          this.engineState === 'off' || this.damageState.engineBroken ? 0 : this.driveState.rpm,
          false,
          {
            hoodOpen: this.hoodOpen || this.destruction.isPartDetached('hood'),
            doorOpen: anyDoorOpenOrDetached,
            rattleIntensity: liveConsequences.rattleIntensity,
            engineHealth: this.damageState.engineHealth,
            engineBroken: this.damageState.engineBroken,
            isInsideCar: false,
            speedKmh: 0,
            throttleLoad: 0,
            brakeActive: false,
            handbrakeActive: false,
            steerAngleRad: 0,
            listenerDistanceM: this.walkMode ? camDistToCar : Math.min(camDistToCar * 0.45, 3.5),
            isStudioRoom,
            dt: rawElapsed,
          },
        );
      }

      // Strip previous frame's transient camera shake before computing smooth damping / OrbitControls
      if (
        this.lastAppliedShake.x !== 0 ||
        this.lastAppliedShake.y !== 0 ||
        this.lastAppliedShake.z !== 0
      ) {
        this.camera.position.sub(this.lastAppliedShake);
        this.controls.target.sub(this.lastAppliedShake);
        this.lastAppliedShake.set(0, 0, 0);
      }

      if (this.driveMode) {
        const mergedInput: M5DriveInput = {
          throttle: this.keyInput.throttle || this.virtualInput.throttle,
          brake: this.keyInput.brake || this.virtualInput.brake,
          steerLeft: this.keyInput.steerLeft || this.virtualInput.steerLeft,
          steerRight: this.keyInput.steerRight || this.virtualInput.steerRight,
          handbrake: this.keyInput.handbrake || this.virtualInput.handbrake,
        };

        const prevX = this.carRoot.position.x;
        const prevZ = this.carRoot.position.z;

        const isEnginePowered = this.engineState === 'running' && !this.damageState.engineBroken;
        const effectiveDriveElapsed = this.isSoftwareGl ? Math.max(rawElapsed, 0.14) : rawElapsed;
        const simDriveElapsed = effectiveDriveElapsed * timeScale;
        const simDt = dt * timeScale;
        const damageConsequences = computeDamageDriveConsequences(this.damageState);
        const outdoorActive = this.world.isOutdoorActive();
        const nowSec = now * 0.001;
        let remaining = simDriveElapsed;
        while (remaining > 0.0005) {
          const stepDt = Math.min(0.04, remaining);
          const prevGearIdx = this.driveState.gearIndex;
          const prevSpeed = this.driveState.speed;
          this.driveState = stepM5DrivePhysics(
            this.driveState,
            mergedInput,
            stepDt,
            isEnginePowered,
            this.steeringSensitivity,
            damageConsequences,
          );
          if (
            isEnginePowered &&
            this.driveState.gearIndex !== prevGearIdx &&
            Math.max(prevSpeed, this.driveState.speed) > 1.8
          ) {
            this.engineAudio.notifyGearChange(
              prevGearIdx,
              this.driveState.gearIndex,
              this.driveState.rpm,
              this.driveState.throttleLoad,
              this.hoodOpen || this.destruction.isPartDetached('hood'),
            );
          }
          this.world.updateDynamicVehicles(stepDt);

          const colRes = resolveVehicleCollisions(
            this.driveState,
            this.collisionGrid,
            this.world.dynamicVehicles,
            outdoorActive,
          );
          this.driveState = colRes.driveState;
          if (colRes.verticalBounceImpulse > 0) {
            this.chassisBounceVel -= colRes.verticalBounceImpulse;
          }
          for (const imp of colRes.impacts) {
            const lastTime = this.scrapeCooldownByCollider.get(imp.colliderId) ?? -10;
            // Longer cooldown for gentle/low-speed contacts prevents repeated damage stacking when leaning on an obstacle
            const cooldown = imp.impactSpeed >= 6.0 ? 0.14 : 0.30;
            if (nowSec - lastTime >= cooldown) {
              this.scrapeCooldownByCollider.set(imp.colliderId, nowSec);
              this.carRoot.position.set(this.driveState.x, 0, this.driveState.z);
              this.carRoot.rotation.y = this.driveState.heading;
              const wasBrokenBefore = this.damageState.engineBroken;
              this.damageState = applyImpactToDamageState(this.damageState, imp);
              this.damageVisualizer.applyImpact(imp, this.damageState);
              const destOutcome = this.destruction.applyImpact(
                imp,
                this.damageState,
                this.driveState,
                this.carRoot,
              );
              this.crashEffects.emitImpact(imp, this.currentPaintHex);
              this.engineAudio.triggerCollisionSound(imp.impactSpeed, imp.material);
              for (const gEvt of destOutcome.glassEvents) {
                this.crashEffects.emitGlassShatter(
                  gEvt.worldX,
                  gEvt.worldY,
                  gEvt.worldZ,
                  gEvt.normalX,
                  gEvt.normalZ,
                  gEvt.shardColorHex,
                  gEvt.shardCount,
                  imp.intensity,
                );
                this.engineAudio.triggerGlassShatterSound(imp.intensity);
              }
              if (destOutcome.detachedParts.length > 0) {
                this.chassisBounceVel -= Math.min(0.32, destOutcome.detachedParts.length * 0.14);
              }
              // Trigger immediate engine breakdown stall, smoke burst & steam hiss when too many crashes destroy the car
              if (!wasBrokenBefore && this.damageState.engineBroken) {
                this.engineState = 'off';
                this.startupProgress = 0;
                this.driveState.rpm = 0;
                this.driveState.gear = 'P';
                this.driveState.throttleLoad = 0;
                this.engineAudio.triggerEngineBreakdown();
                this.emitEngineBaySmokeBurst(7);
                this.emitSimulatorStatus();
              } else {
                this.emitSimulatorStatus();
              }
            }
          }
          remaining -= stepDt;
        }

        // Integrate detached body parts (bumpers, hood, trunk, doors, mirrors, spoiler) with 3D physics
        this.destruction.updateDetachedParts(simDriveElapsed, this.collisionGrid, outdoorActive);

        // Suspension vertical bounce spring-damper reaction
        const springAccel = -135 * this.chassisBounceY - 14 * this.chassisBounceVel;
        this.chassisBounceVel += springAccel * simDt;
        this.chassisBounceY = THREE.MathUtils.clamp(
          this.chassisBounceY + this.chassisBounceVel * simDt,
          -0.075,
          0.055,
        );

        // Animate 3D footwell pedals
        this.smoothThrottlePedal = THREE.MathUtils.damp(
          this.smoothThrottlePedal,
          mergedInput.throttle ? 1 : 0,
          14,
          rawElapsed,
        );
        this.smoothBrakePedal = THREE.MathUtils.damp(
          this.smoothBrakePedal,
          mergedInput.brake || mergedInput.handbrake ? 1 : 0,
          16,
          rawElapsed,
        );
        this.interior.setPedalInput(this.smoothThrottlePedal, this.smoothBrakePedal);

        this.carRoot.position.set(this.driveState.x, 0, this.driveState.z);
        this.carRoot.rotation.y = this.driveState.heading;
        this.carChassisGroup.position.y = this.chassisBounceY;
        const wheelWobbleRoll =
          damageConsequences.wobbleAmp > 0 && Math.abs(this.driveState.speed) > 6
            ? Math.sin(now * 0.036) *
              damageConsequences.wobbleAmp *
              Math.min(1, Math.abs(this.driveState.speed) / 35)
            : 0;
        this.carChassisGroup.rotation.x = this.driveState.pitch;
        this.carChassisGroup.rotation.z = this.driveState.roll + wheelWobbleRoll;

        for (const fg of this.frontSteerGroups) {
          fg.rotation.y = this.driveState.steerAngle;
        }
        for (const sg of this.wheelSpinGroups) {
          sg.rotation.x = this.driveState.wheelSpin;
        }

        // Realistic multi-turn steering wheel rotation (-steerAngle * 3.8)
        this.interior.steeringWheelGroup.rotation.z = -this.driveState.steerAngle * 3.8;
        const liveTelemetry = extractDriveTelemetry(this.driveState);
        this.syncDashboardScreens();

        this.materials.setDriveLightState(this.driveState.isBraking, this.driveState.isReversing);
        this.engineAudio.update(
          this.engineState === 'off' || this.damageState.engineBroken ? 0 : this.driveState.rpm,
          mergedInput.throttle && isEnginePowered,
          {
            hoodOpen: this.hoodOpen || this.destruction.isPartDetached('hood'),
            doorOpen: anyDoorOpenOrDetached,
            rattleIntensity: damageConsequences.rattleIntensity,
            engineHealth: this.damageState.engineHealth,
            engineBroken: this.damageState.engineBroken,
            isInsideCar: this.driveCameraMode === 'cockpit',
            speedKmh: liveTelemetry.speedKmh,
            throttleLoad: isEnginePowered ? this.driveState.throttleLoad : 0,
            brakeActive: mergedInput.brake && Math.abs(this.driveState.speed) > 1.0,
            handbrakeActive: mergedInput.handbrake,
            steerAngleRad: this.driveState.steerAngle,
            listenerDistanceM: this.driveCameraMode === 'cockpit' ? 0 : 2.2,
            isStudioRoom,
            dt: rawElapsed,
          },
        );
        this.syncFollowRig();

        const shake = this.crashEffects.update(rawElapsed * timeScale);
        const cinePose =
          !this.isSoftwareGl && this.destruction.isCinematicCameraActive()
            ? this.destruction.evaluateCinematicCamera(this.driveState.x, this.driveState.z)
            : null;
        const cineBlendActive = cinePose !== null && cinePose.active && cinePose.blendAlpha > 0.001;

        if (cineBlendActive && cinePose) {
          const alpha = cinePose.blendAlpha;
          if (this.driveCameraMode === 'orbit') {
            this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, cinePose.pos.x, 7.5, dt);
            this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, cinePose.pos.y, 7.5, dt);
            this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, cinePose.pos.z, 7.5, dt);
            this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, cinePose.lookAt.x, 9.0, dt);
            this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, cinePose.lookAt.y, 9.0, dt);
            this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, cinePose.lookAt.z, 9.0, dt);
            this.camera.fov = THREE.MathUtils.damp(this.camera.fov, cinePose.fov, 6.5, dt);
          } else {
            const { fov } = this.computeChaseCameraTargets();
            const blendX = THREE.MathUtils.lerp(_chaseCamPos.x, cinePose.pos.x, alpha);
            const blendY = THREE.MathUtils.lerp(_chaseCamPos.y, cinePose.pos.y, alpha);
            const blendZ = THREE.MathUtils.lerp(_chaseCamPos.z, cinePose.pos.z, alpha);
            const lookX = THREE.MathUtils.lerp(_chaseLookAt.x, cinePose.lookAt.x, alpha);
            const lookY = THREE.MathUtils.lerp(_chaseLookAt.y, cinePose.lookAt.y, alpha);
            const lookZ = THREE.MathUtils.lerp(_chaseLookAt.z, cinePose.lookAt.z, alpha);
            const blendFov = THREE.MathUtils.lerp(fov, cinePose.fov, alpha);
            this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, blendX, 11.5, dt);
            this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, blendY, 11.5, dt);
            this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, blendZ, 11.5, dt);
            this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, lookX, 12.5, dt);
            this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, lookY, 12.5, dt);
            this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, lookZ, 12.5, dt);
            this.camera.fov = THREE.MathUtils.damp(this.camera.fov, blendFov, 7.5, dt);
          }
          this.camera.updateProjectionMatrix();
        } else if (this.driveCameraMode === 'orbit') {
          const dx = this.carRoot.position.x - prevX;
          const dz = this.carRoot.position.z - prevZ;
          this.camera.position.x += dx;
          this.camera.position.z += dz;
          this.controls.target.set(this.carRoot.position.x, 0.72, this.carRoot.position.z);
          this.controls.update();
        } else {
          const { fov } = this.computeChaseCameraTargets();
          const isRigidCam = this.driveCameraMode === 'cockpit';
          const posLambda = this.driveCameraMode === 'hood' ? 24 : 7.2;
          const lookLambda = this.driveCameraMode === 'hood' ? 26 : 10.5;
          if (this.isSoftwareGl || isRigidCam) {
            this.camera.position.copy(_chaseCamPos);
            this.controls.target.copy(_chaseLookAt);
            this.camera.fov = fov;
          } else {
            this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _chaseCamPos.x, posLambda, dt);
            this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _chaseCamPos.y, posLambda, dt);
            this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _chaseCamPos.z, posLambda, dt);
            this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, _chaseLookAt.x, lookLambda, dt);
            this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, _chaseLookAt.y, lookLambda, dt);
            this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, _chaseLookAt.z, lookLambda, dt);
            this.camera.fov = THREE.MathUtils.damp(this.camera.fov, fov, 5.5, dt);
          }
          this.camera.updateProjectionMatrix();
        }

        if (shake.shakeX !== 0 || shake.shakeY !== 0 || shake.shakeZ !== 0) {
          // Keep cockpit shake extra subtle so camera never clips into A-pillar, roof headliner, or seat bolster
          const shakeScale = !cineBlendActive && this.driveCameraMode === 'cockpit' ? 0.24 : 1.0;
          this.lastAppliedShake.set(
            shake.shakeX * shakeScale,
            shake.shakeY * shakeScale,
            shake.shakeZ * shakeScale,
          );
          this.camera.position.add(this.lastAppliedShake);
          this.controls.target.add(this.lastAppliedShake);
        }
        if (
          !Number.isFinite(this.camera.position.x) ||
          !Number.isFinite(this.camera.position.y) ||
          !Number.isFinite(this.camera.position.z)
        ) {
          this.snapChaseCamera();
        }
        if (this.driveCameraMode !== 'orbit' || cineBlendActive) {
          this.camera.lookAt(this.controls.target);
        }

        if (now - this.lastTelemetryTime >= 60) {
          this.lastTelemetryTime = now;
          this.callbacks.onTelemetry?.({
            ...liveTelemetry,
            damagePercent: Math.round(this.damageState.overallDamage * 100),
            damageSeverity: this.damageState.severity,
            engineHealth: this.damageState.engineHealth,
            engineBroken: this.damageState.engineBroken,
          });
        }

        needsNextFrame = true;
      } else if (this.walkMode && this.walkState) {
        const mergedWalkInput: M5WalkInput = {
          forward: this.walkKeyInput.forward || this.walkVirtualInput.forward,
          backward: this.walkKeyInput.backward || this.walkVirtualInput.backward,
          strafeLeft: this.walkKeyInput.strafeLeft || this.walkVirtualInput.strafeLeft,
          strafeRight: this.walkKeyInput.strafeRight || this.walkVirtualInput.strafeRight,
          sprint: this.walkKeyInput.sprint || this.walkVirtualInput.sprint,
        };
        const walkDt = this.isSoftwareGl ? Math.max(dt, 0.04) : dt;
        this.walkState = stepM5WalkPhysics(
          this.walkState,
          mergedWalkInput,
          walkDt,
          this.carRoot.position.x,
          this.carRoot.position.z,
          this.carRoot.rotation.y,
          this.collisionGrid,
          this.world.dynamicVehicles,
          this.world.isOutdoorActive(),
        );
        this.applyWalkCamera();
        this.refreshWalkPrompt();

        // Synchronize realistic asphalt footsteps with walking/sprinting head-bob cycle
        if (this.walkState.isMoving && this.walkState.bobAmount > 0.25) {
          const stepCycle = Math.floor((this.walkState.bobPhase + Math.PI * 0.5) / Math.PI);
          if (stepCycle !== this.lastFootstepCycle) {
            this.lastFootstepCycle = stepCycle;
            this.engineAudio.triggerFootstepSound(this.walkState.isSprinting, stepCycle);
          }
        } else {
          this.lastFootstepCycle = -1;
        }

        if (this.crashEffects.hasActiveParticles()) {
          this.crashEffects.update(rawElapsed * timeScale);
          needsNextFrame = true;
        }
        if (this.destruction.hasMovingDetachedBodies() || this.destruction.isSlowMoActive()) {
          this.destruction.updateDetachedParts(
            dt * timeScale,
            this.collisionGrid,
            this.world.isOutdoorActive(),
          );
          needsNextFrame = true;
        }
        if (Math.abs(this.chassisBounceY) > 0.0005 || Math.abs(this.chassisBounceVel) > 0.001) {
          const springAccel = -135 * this.chassisBounceY - 14 * this.chassisBounceVel;
          this.chassisBounceVel += springAccel * dt;
          this.chassisBounceY += this.chassisBounceVel * dt;
          this.carChassisGroup.position.y = this.chassisBounceY;
          needsNextFrame = true;
        } else if (this.carChassisGroup.position.y !== 0) {
          this.chassisBounceY = 0;
          this.chassisBounceVel = 0;
          this.carChassisGroup.position.y = 0;
        }

        const anyWalkKey =
          mergedWalkInput.forward ||
          mergedWalkInput.backward ||
          mergedWalkInput.strafeLeft ||
          mergedWalkInput.strafeRight;
        if (anyWalkKey || this.walkState.isMoving || this.walkState.bobAmount > 0.015) {
          needsNextFrame = true;
        }
      } else {
        if (this.crashEffects.hasActiveParticles()) {
          this.crashEffects.update(rawElapsed * timeScale);
          needsNextFrame = true;
        }
        if (this.destruction.hasMovingDetachedBodies() || this.destruction.isSlowMoActive()) {
          this.destruction.updateDetachedParts(
            dt * timeScale,
            this.collisionGrid,
            this.world.isOutdoorActive(),
          );
          needsNextFrame = true;
        }
        if (Math.abs(this.chassisBounceY) > 0.0005 || Math.abs(this.chassisBounceVel) > 0.001) {
          const springAccel = -135 * this.chassisBounceY - 14 * this.chassisBounceVel;
          this.chassisBounceVel += springAccel * dt;
          this.chassisBounceY += this.chassisBounceVel * dt;
          this.carChassisGroup.position.y = this.chassisBounceY;
          needsNextFrame = true;
        } else if (this.carChassisGroup.position.y !== 0) {
          this.chassisBounceY = 0;
          this.chassisBounceVel = 0;
          this.carChassisGroup.position.y = 0;
        }

        if (this.cameraAnimating) {
          const lambda = 6.5;
          this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _targetPos.x, lambda, dt);
          this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _targetPos.y, lambda, dt);
          this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _targetPos.z, lambda, dt);

          this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, _targetLook.x, lambda, dt);
          this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, _targetLook.y, lambda, dt);
          this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, _targetLook.z, lambda, dt);

          this.camera.fov = THREE.MathUtils.damp(this.camera.fov, this.targetFov, lambda, dt);
          this.camera.updateProjectionMatrix();

          const posDist = this.camera.position.distanceTo(_targetPos);
          const lookDist = this.controls.target.distanceTo(_targetLook);
          if (posDist < 0.008 && lookDist < 0.008) {
            this.camera.position.copy(_targetPos);
            this.controls.target.copy(_targetLook);
            this.camera.fov = this.targetFov;
            this.camera.updateProjectionMatrix();
            this.cameraAnimating = false;
          } else {
            needsNextFrame = true;
          }
        }

        if (this.turntableActive) {
          this.carRoot.rotation.y += dt * 0.24;
          for (const spinGroup of this.wheelSpinGroups) {
            spinGroup.rotation.x += dt * 1.15;
          }
          needsNextFrame = true;
        }

        this.controls.update();
      }

      this.renderFrame();

      const done = () => {
        if (this.disposed) return;
        this.renderBusy = false;
        if (this.renderDirty || needsNextFrame) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelScheduledFrame();

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    window.removeEventListener('pointerdown', this.onGlobalAudioUnlockBound);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.onContextRestoredBound,
    );

    this.engineAudio.dispose();
    this.destruction.dispose();
    this.crashEffects.dispose();
    this.controls.dispose();
    this.world.dispose();
    this.interior.dispose();

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else if (obj.material) {
          obj.material.dispose();
        }
      }
    });

    this.materials.dispose();
    this.textures.dispose();
    this.envRig.dispose();
    if (this.composer) {
      this.composer.dispose();
    }
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
