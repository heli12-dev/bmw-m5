import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CAMERA_PRESETS,
  CameraPresetId,
  EnvironmentPresetId,
  LightMode,
} from './scene/m5Specs';
import {
  DEFAULT_STEERING_SENSITIVITY,
  DriveCameraMode,
  M5DriveInput,
  M5DriveTelemetry,
  clampSteeringSensitivity,
  createInitialDriveState,
  extractDriveTelemetry,
} from './scene/m5DrivePhysics';
import { M5WalkInput } from './scene/m5WalkPhysics';
import { M5SimulatorStatus } from './scene/m5SceneManager';
import {
  ShowroomViewport,
  SimulatorActionHandlers,
} from './components/ShowroomViewport';
import { ControlDock } from './components/ControlDock';

const DRIVE_CAMERA_ORDER: DriveCameraMode[] = ['cockpit', 'chase', 'low', 'hood', 'orbit'];

export default function App() {
  const [paintId, setPaintId] = useState<string>('frozen-silver');
  const [environmentId, setEnvironmentId] = useState<EnvironmentPresetId>('coastal');
  const [lightMode, setLightMode] = useState<LightMode>('drl');
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('hero');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  const [turntable, setTurntable] = useState<boolean>(false);
  const [driveMode, setDriveMode] = useState<boolean>(false);
  const [driveCameraMode, setDriveCameraMode] = useState<DriveCameraMode>('cockpit');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [steeringSensitivity, setSteeringSensitivity] = useState<number>(
    DEFAULT_STEERING_SENSITIVITY,
  );
  const [resetTrigger, setResetTrigger] = useState<number>(0);
  const [repairTrigger, setRepairTrigger] = useState<number>(0);
  const [hudCollapsed, setHudCollapsed] = useState<boolean>(false);
  const [telemetry, setTelemetry] = useState<M5DriveTelemetry>(() =>
    extractDriveTelemetry(createInitialDriveState()),
  );
  const [simulatorStatus, setSimulatorStatus] = useState<M5SimulatorStatus>({
    leftDoorOpen: false,
    rightDoorOpen: false,
    hoodOpen: false,
    trunkOpen: false,
    engineState: 'running',
    startupProgress: 1.0,
    isInsideCar: false,
    walkMode: false,
    walkPrompt: null,
    engineBroken: false,
    engineHealth: 1.0,
    significantCrashes: 0,
  });

  const actionHandlersRef = useRef<SimulatorActionHandlers | null>(null);

  const handleSelectCamera = useCallback((id: CameraPresetId) => {
    setDriveMode(false);
    setCameraPreset(id);
    setCameraTrigger((n) => n + 1);
  }, []);

  const handleToggleDriveMode = useCallback(() => {
    setDriveMode((prev) => {
      const next = !prev;
      if (next) {
        setTurntable(false);
      }
      return next;
    });
  }, []);

  const handleAutoEnterDrive = useCallback(() => {
    setTurntable(false);
    setDriveMode(true);
  }, []);

  const handleExitVehicleState = useCallback(() => {
    setDriveMode(false);
  }, []);

  const handleCycleDriveCamera = useCallback(() => {
    setDriveCameraMode((prev) => {
      const idx = DRIVE_CAMERA_ORDER.indexOf(prev);
      return DRIVE_CAMERA_ORDER[(idx + 1) % DRIVE_CAMERA_ORDER.length];
    });
  }, []);

  const handleVirtualInput = useCallback((key: keyof M5DriveInput, active: boolean) => {
    actionHandlersRef.current?.setVirtualInput(key, active);
  }, []);

  const handleWalkVirtualInput = useCallback((key: keyof M5WalkInput, active: boolean) => {
    actionHandlersRef.current?.setWalkVirtualInput(key, active);
  }, []);

  const handleToggleDoors = useCallback(() => {
    actionHandlersRef.current?.toggleDoors('both');
  }, []);

  const handleToggleHood = useCallback(() => {
    actionHandlersRef.current?.toggleHood();
  }, []);

  const handleToggleTrunk = useCallback(() => {
    actionHandlersRef.current?.toggleTrunk();
  }, []);

  const handleToggleEngineStartStop = useCallback(() => {
    actionHandlersRef.current?.toggleEngineStartStop();
  }, []);

  const handleEnterVehicle = useCallback(() => {
    setTurntable(false);
    setDriveCameraMode('cockpit');
    setDriveMode(true);
    actionHandlersRef.current?.enterVehicle();
  }, []);

  const handleExitVehicle = useCallback(() => {
    setTurntable(false);
    actionHandlersRef.current?.exitVehicle();
  }, []);

  const handleEnterWalkMode = useCallback(() => {
    setDriveMode(false);
    setTurntable(false);
    actionHandlersRef.current?.enterWalkMode();
  }, []);

  const handleExitWalkMode = useCallback(() => {
    actionHandlersRef.current?.exitWalkMode();
  }, []);

  const handleTriggerWalkInteract = useCallback(() => {
    actionHandlersRef.current?.triggerWalkInteract();
  }, []);

  const handleChangeSteeringSensitivity = useCallback((value: number) => {
    setSteeringSensitivity(clampSteeringSensitivity(value));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLInputElement &&
          e.target.type !== 'range' &&
          e.target.type !== 'checkbox' &&
          e.target.type !== 'button')
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setHudCollapsed((prev) => !prev);
      } else if (e.key >= '1' && e.key <= String(CAMERA_PRESETS.length)) {
        const idx = Number(e.key) - 1;
        handleSelectCamera(CAMERA_PRESETS[idx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSelectCamera]);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0e1116]">
      <ShowroomViewport
        paintId={paintId}
        environmentId={environmentId}
        lightMode={lightMode}
        cameraPreset={cameraPreset}
        cameraTrigger={cameraTrigger}
        turntable={turntable}
        driveMode={driveMode}
        driveCameraMode={driveCameraMode}
        soundEnabled={soundEnabled}
        steeringSensitivity={steeringSensitivity}
        resetTrigger={resetTrigger}
        repairTrigger={repairTrigger}
        onTelemetry={setTelemetry}
        onSimulatorStatus={setSimulatorStatus}
        onAutoEnterDrive={handleAutoEnterDrive}
        onExitVehicle={handleExitVehicleState}
        onCycleDriveCamera={handleCycleDriveCamera}
        actionHandlersRef={actionHandlersRef}
      />
      <ControlDock
        paintId={paintId}
        environmentId={environmentId}
        lightMode={lightMode}
        cameraPreset={cameraPreset}
        turntable={turntable}
        driveMode={driveMode}
        driveCameraMode={driveCameraMode}
        soundEnabled={soundEnabled}
        steeringSensitivity={steeringSensitivity}
        telemetry={telemetry}
        simulatorStatus={simulatorStatus}
        hudCollapsed={hudCollapsed}
        onSelectPaint={setPaintId}
        onSelectEnvironment={setEnvironmentId}
        onSelectLightMode={setLightMode}
        onSelectCamera={handleSelectCamera}
        onToggleTurntable={() => {
          setDriveMode(false);
          setTurntable((t) => !t);
        }}
        onToggleDriveMode={handleToggleDriveMode}
        onSelectDriveCamera={setDriveCameraMode}
        onToggleSound={() => setSoundEnabled((s) => !s)}
        onChangeSteeringSensitivity={handleChangeSteeringSensitivity}
        onResetDrive={() => setResetTrigger((n) => n + 1)}
        onRepairVehicle={() => setRepairTrigger((n) => n + 1)}
        onVirtualInput={handleVirtualInput}
        onWalkVirtualInput={handleWalkVirtualInput}
        onToggleDoors={handleToggleDoors}
        onToggleHood={handleToggleHood}
        onToggleTrunk={handleToggleTrunk}
        onToggleEngineStartStop={handleToggleEngineStartStop}
        onEnterVehicle={handleEnterVehicle}
        onExitVehicle={handleExitVehicle}
        onEnterWalkMode={handleEnterWalkMode}
        onExitWalkMode={handleExitWalkMode}
        onTriggerWalkInteract={handleTriggerWalkInteract}
        onToggleCollapse={() => setHudCollapsed((c) => !c)}
      />
    </main>
  );
}
