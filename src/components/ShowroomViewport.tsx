import { useEffect, useRef, useState } from 'react';
import { CameraPresetId, EnvironmentPresetId, LightMode } from '../scene/m5Specs';
import { DriveCameraMode, M5DriveInput, M5DriveTelemetry } from '../scene/m5DrivePhysics';
import { M5WalkInput } from '../scene/m5WalkPhysics';
import { M5SceneManager, M5SimulatorStatus } from '../scene/m5SceneManager';

export interface SimulatorActionHandlers {
  setVirtualInput: (key: keyof M5DriveInput, active: boolean) => void;
  setWalkVirtualInput: (key: keyof M5WalkInput, active: boolean) => void;
  toggleDoors: (which?: 'left' | 'right' | 'both') => void;
  toggleHood: () => void;
  toggleTrunk: () => void;
  toggleEngineStartStop: () => void;
  enterVehicle: () => void;
  exitVehicle: () => void;
  enterWalkMode: () => void;
  exitWalkMode: () => void;
  triggerWalkInteract: () => void;
  repairVehicle: () => void;
}

interface ShowroomViewportProps {
  paintId: string;
  environmentId: EnvironmentPresetId;
  lightMode: LightMode;
  cameraPreset: CameraPresetId;
  cameraTrigger: number;
  turntable: boolean;
  driveMode: boolean;
  driveCameraMode: DriveCameraMode;
  soundEnabled: boolean;
  steeringSensitivity: number;
  resetTrigger: number;
  repairTrigger: number;
  onTelemetry: (telemetry: M5DriveTelemetry) => void;
  onSimulatorStatus: (status: M5SimulatorStatus) => void;
  onAutoEnterDrive: () => void;
  onExitVehicle: () => void;
  onCycleDriveCamera: () => void;
  actionHandlersRef: React.MutableRefObject<SimulatorActionHandlers | null>;
}

export function ShowroomViewport({
  paintId,
  environmentId,
  lightMode,
  cameraPreset,
  cameraTrigger,
  turntable,
  driveMode,
  driveCameraMode,
  soundEnabled,
  steeringSensitivity,
  resetTrigger,
  repairTrigger,
  onTelemetry,
  onSimulatorStatus,
  onAutoEnterDrive,
  onExitVehicle,
  onCycleDriveCamera,
  actionHandlersRef,
}: ShowroomViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const managerRef = useRef<M5SceneManager | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const callbacksRef = useRef({
    onTelemetry,
    onSimulatorStatus,
    onAutoEnterDrive,
    onExitVehicle,
    onCycleDriveCamera,
  });
  callbacksRef.current = {
    onTelemetry,
    onSimulatorStatus,
    onAutoEnterDrive,
    onExitVehicle,
    onCycleDriveCamera,
  };

  const initialPropsRef = useRef({
    paintId,
    environmentId,
    lightMode,
    cameraPreset,
    turntable,
    driveMode,
    driveCameraMode,
    soundEnabled,
    steeringSensitivity,
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const manager = new M5SceneManager(container, initialPropsRef.current, {
        onTelemetry: (t) => callbacksRef.current.onTelemetry(t),
        onSimulatorStatus: (s) => callbacksRef.current.onSimulatorStatus(s),
        onAutoEnterDrive: () => callbacksRef.current.onAutoEnterDrive(),
        onExitVehicle: () => callbacksRef.current.onExitVehicle(),
        onCycleDriveCamera: () => callbacksRef.current.onCycleDriveCamera(),
      });
      managerRef.current = manager;
      actionHandlersRef.current = {
        setVirtualInput: (key, active) => manager.setVirtualInput(key, active),
        setWalkVirtualInput: (key, active) => manager.setWalkVirtualInput(key, active),
        toggleDoors: (which = 'both') => manager.toggleDoor(which),
        toggleHood: () => manager.toggleHood(),
        toggleTrunk: () => manager.toggleTrunk(),
        toggleEngineStartStop: () => manager.toggleEngineStartStop(),
        enterVehicle: () => manager.enterVehicle(),
        exitVehicle: () => manager.exitVehicle(),
        enterWalkMode: () => manager.enterWalkMode(false),
        exitWalkMode: () => manager.exitWalkModeToShowcase(),
        triggerWalkInteract: () => manager.triggerWalkInteract(),
        repairVehicle: () => manager.repairVehicle(),
      };
    } catch (err) {
      setWebglError(
        err instanceof Error ? err.message : 'WebGL 3D context could not be initialized.',
      );
    }

    return () => {
      actionHandlersRef.current = null;
      if (managerRef.current) {
        managerRef.current.dispose();
        managerRef.current = null;
      }
    };
  }, [actionHandlersRef]);

  useEffect(() => {
    managerRef.current?.setPaintFinish(paintId);
  }, [paintId]);

  useEffect(() => {
    managerRef.current?.setEnvironment(environmentId);
  }, [environmentId]);

  useEffect(() => {
    managerRef.current?.setLightMode(lightMode);
  }, [lightMode]);

  useEffect(() => {
    if (cameraTrigger > 0) {
      managerRef.current?.setCameraPreset(cameraPreset);
    }
  }, [cameraPreset, cameraTrigger]);

  useEffect(() => {
    managerRef.current?.setTurntable(turntable);
  }, [turntable]);

  useEffect(() => {
    managerRef.current?.setDriveMode(driveMode);
  }, [driveMode]);

  useEffect(() => {
    managerRef.current?.setDriveCameraMode(driveCameraMode);
  }, [driveCameraMode]);

  useEffect(() => {
    managerRef.current?.setEngineSound(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    managerRef.current?.setSteeringSensitivity(steeringSensitivity);
  }, [steeringSensitivity]);

  useEffect(() => {
    if (resetTrigger > 0) {
      managerRef.current?.resetDrivePosition();
    }
  }, [resetTrigger]);

  useEffect(() => {
    if (repairTrigger > 0) {
      managerRef.current?.repairVehicle();
    }
  }, [repairTrigger]);

  if (webglError) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#0e1116] text-zinc-200 p-8">
        <div className="max-w-md border border-zinc-800 bg-zinc-900/90 rounded-lg p-6 text-center">
          <h2 className="font-display text-lg font-semibold text-white mb-2">
            3D Viewport Unavailable
          </h2>
          <p className="text-sm text-zinc-400">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      data-testid="m5-webgl-viewport"
      data-paint={paintId}
      data-environment={environmentId}
      data-lights={lightMode}
      data-camera={cameraPreset}
      data-turntable={String(turntable)}
      data-drive-mode={String(driveMode)}
      data-drive-camera={driveCameraMode}
      className="w-full h-full select-none cursor-grab active:cursor-grabbing"
    />
  );
}
