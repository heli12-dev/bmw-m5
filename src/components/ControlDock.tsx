import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Camera,
  Car,
  ChevronDown,
  ChevronUp,
  DoorOpen,
  Eye,
  Footprints,
  Fuel,
  Gauge,
  Hand,
  Lightbulb,
  LogIn,
  LogOut,
  Palette,
  Power,
  RotateCcw,
  RotateCw,
  Sun,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  CAMERA_PRESETS,
  CameraPresetId,
  ENVIRONMENT_PRESETS,
  EnvironmentPresetId,
  LightMode,
  PAINT_FINISHES,
  getPaintFinish,
} from '../scene/m5Specs';
import {
  DEFAULT_STEERING_SENSITIVITY,
  DriveCameraMode,
  MAX_STEERING_SENSITIVITY,
  MIN_STEERING_SENSITIVITY,
  M5DriveInput,
  M5DriveTelemetry,
} from '../scene/m5DrivePhysics';
import { M5WalkInput } from '../scene/m5WalkPhysics';
import { M5SimulatorStatus } from '../scene/m5SceneManager';

type DockTab = 'camera' | 'finish' | 'lighting';

interface ControlDockProps {
  paintId: string;
  environmentId: EnvironmentPresetId;
  lightMode: LightMode;
  cameraPreset: CameraPresetId;
  turntable: boolean;
  driveMode: boolean;
  driveCameraMode: DriveCameraMode;
  soundEnabled: boolean;
  steeringSensitivity: number;
  telemetry: M5DriveTelemetry;
  simulatorStatus: M5SimulatorStatus;
  hudCollapsed: boolean;
  onSelectPaint: (id: string) => void;
  onSelectEnvironment: (id: EnvironmentPresetId) => void;
  onSelectLightMode: (mode: LightMode) => void;
  onSelectCamera: (id: CameraPresetId) => void;
  onToggleTurntable: () => void;
  onToggleDriveMode: () => void;
  onSelectDriveCamera: (mode: DriveCameraMode) => void;
  onToggleSound: () => void;
  onChangeSteeringSensitivity: (value: number) => void;
  onResetDrive: () => void;
  onRepairVehicle: () => void;
  onVirtualInput: (key: keyof M5DriveInput, active: boolean) => void;
  onWalkVirtualInput: (key: keyof M5WalkInput, active: boolean) => void;
  onToggleDoors: () => void;
  onToggleHood: () => void;
  onToggleTrunk: () => void;
  onToggleEngineStartStop: () => void;
  onEnterVehicle: () => void;
  onExitVehicle: () => void;
  onEnterWalkMode: () => void;
  onExitWalkMode: () => void;
  onTriggerWalkInteract: () => void;
  onToggleCollapse: () => void;
}

const LIGHT_MODES: Array<{ id: LightMode; label: string }> = [
  { id: 'drl', label: 'DRL' },
  { id: 'full', label: 'Full LED' },
  { id: 'off', label: 'Off' },
];

const DRIVE_CAMERAS: Array<{ id: DriveCameraMode; label: string }> = [
  { id: 'cockpit', label: 'Cockpit' },
  { id: 'chase', label: 'Chase' },
  { id: 'low', label: 'Low' },
  { id: 'hood', label: 'Hood' },
  { id: 'orbit', label: 'Orbit' },
];

export function ControlDock({
  paintId,
  environmentId,
  lightMode,
  cameraPreset,
  turntable,
  driveMode,
  driveCameraMode,
  soundEnabled,
  steeringSensitivity,
  telemetry,
  simulatorStatus,
  hudCollapsed,
  onSelectPaint,
  onSelectEnvironment,
  onSelectLightMode,
  onSelectCamera,
  onToggleTurntable,
  onToggleDriveMode,
  onSelectDriveCamera,
  onToggleSound,
  onChangeSteeringSensitivity,
  onResetDrive,
  onRepairVehicle,
  onVirtualInput,
  onWalkVirtualInput,
  onToggleDoors,
  onToggleHood,
  onToggleTrunk,
  onToggleEngineStartStop,
  onEnterVehicle,
  onExitVehicle,
  onEnterWalkMode,
  onExitWalkMode,
  onTriggerWalkInteract,
  onToggleCollapse,
}: ControlDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('camera');
  const activePaint = getPaintFinish(paintId);
  const isLightScene = environmentId === 'coastal';

  const anyDoorOpen = simulatorStatus.leftDoorOpen || simulatorStatus.rightDoorOpen;
  const hoodOpen = simulatorStatus.hoodOpen;
  const trunkOpen = simulatorStatus.trunkOpen;
  const walkMode = simulatorStatus.walkMode;
  const walkPrompt = simulatorStatus.walkPrompt;
  const engineState = simulatorStatus.engineState;
  const engineBroken = simulatorStatus.engineBroken;
  const engineHealthPct = Math.max(0, Math.min(100, Math.round((simulatorStatus.engineHealth ?? 1) * 100)));
  const isEngineOn = !engineBroken && (engineState === 'running' || engineState === 'starting');
  const fuelPct = Math.round((telemetry.fuelLevel ?? 0.86) * 100);
  const damagePct = Math.max(0, Math.min(100, telemetry.damagePercent ?? 0));
  const damageSeverity = telemetry.damageSeverity ?? 'none';
  const damageBadgeColor =
    engineBroken || damageSeverity === 'severe' || damageSeverity === 'heavy'
      ? 'text-rose-400'
      : damageSeverity === 'moderate'
        ? 'text-amber-400'
        : damageSeverity === 'minor' || damageSeverity === 'scuff'
          ? 'text-sky-300'
          : 'text-zinc-400';

  const engineHealthBadgeColor =
    engineBroken || engineHealthPct <= 25
      ? 'text-rose-400'
      : engineHealthPct <= 60
        ? 'text-amber-400'
        : 'text-emerald-400';

  const rpmPct = isEngineOn ? Math.round(telemetry.rpmRatio * 100) : 0;
  const rpmBarColor =
    telemetry.rpmRatio > 0.85
      ? 'bg-rose-500'
      : telemetry.rpmRatio > 0.6
        ? 'bg-sky-400'
        : 'bg-zinc-200';

  const makeHoldHandlers = (key: keyof M5DriveInput) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      onVirtualInput(key, true);
    },
    onPointerUp: () => onVirtualInput(key, false),
    onPointerLeave: () => onVirtualInput(key, false),
    onPointerCancel: () => onVirtualInput(key, false),
  });

  const makeWalkHoldHandlers = (key: keyof M5WalkInput) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      onWalkVirtualInput(key, true);
    },
    onPointerUp: () => onWalkVirtualInput(key, false),
    onPointerLeave: () => onWalkVirtualInput(key, false),
    onPointerCancel: () => onWalkVirtualInput(key, false),
  });

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-6">
      {/* Top-Left Minimalist Automotive Identity Mark (Original Fictional Aurelia V8 GT-R Branding) */}
      <header className="flex items-start justify-between gap-4">
        <div
          className={`pointer-events-auto transition-opacity duration-200 ${
            hudCollapsed ? 'opacity-65 hover:opacity-100' : 'opacity-100'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {/* Aurelia tri-stripe performance crest accent */}
            <div className="flex h-4 w-2.5 shrink-0 overflow-hidden -skew-x-12" aria-hidden="true">
              <span className="w-1/3 h-full bg-sky-400" />
              <span className="w-1/3 h-full bg-amber-400" />
              <span className="w-1/3 h-full bg-rose-600" />
            </div>
            <h1
              className={`font-display text-lg sm:text-xl font-semibold tracking-tight whitespace-nowrap ${
                isLightScene ? 'text-slate-900' : 'text-white'
              }`}
            >
              Aurelia V8 GT-R
            </h1>
          </div>
          <p
            className={`mt-0.5 text-xs font-medium tracking-wide ${
              isLightScene ? 'text-slate-700' : 'text-zinc-400'
            }`}
          >
            <span>
              {driveMode
                ? driveCameraMode === 'cockpit'
                  ? 'First-Person Driver Cockpit'
                  : 'Apex AWD Simulator'
                : walkMode
                  ? 'First-Person Walk-Around'
                  : 'Series IX Apex · Twin-Turbo V8'}
            </span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span>{activePaint.name}</span>
            <span className="hidden sm:inline">
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              <span
                className={`font-mono-tech ${
                  engineBroken
                    ? 'text-rose-500 font-semibold'
                    : engineHealthPct < 65
                      ? 'text-amber-500 font-semibold'
                      : ''
                }`}
              >
                {engineBroken
                  ? 'Engine Destroyed · Repair Required'
                  : engineState === 'off'
                    ? 'Engine Standby'
                    : engineState === 'starting'
                      ? 'Cranking V8...'
                      : engineHealthPct < 65
                        ? `Engine Rattling (${engineHealthPct}%)`
                        : '640 HP Ready'}
              </span>
            </span>
          </p>
        </div>

        {/* Top-Right Quick Vehicle Interaction Bar: Hood, Trunk, Doors, Walk, Enter/Exit, Engine */}
        <div
          className={`pointer-events-auto flex flex-wrap items-center justify-end gap-1.5 transition-opacity duration-200 ${
            hudCollapsed ? 'opacity-60 hover:opacity-100' : 'opacity-100'
          }`}
        >
          <button
            type="button"
            data-testid="toggle-hood-btn"
            onClick={onToggleHood}
            aria-pressed={hoodOpen}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
              hoodOpen
                ? 'bg-amber-500/20 border-amber-400/80 text-amber-200'
                : 'bg-[#10141c]/90 border-zinc-700/80 text-zinc-200 hover:text-white hover:border-zinc-500'
            }`}
          >
            <Car className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{hoodOpen ? 'Close Hood (G)' : 'Hood (G)'}</span>
          </button>

          <button
            type="button"
            data-testid="toggle-trunk-btn"
            onClick={onToggleTrunk}
            aria-pressed={trunkOpen}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
              trunkOpen
                ? 'bg-amber-500/20 border-amber-400/80 text-amber-200'
                : 'bg-[#10141c]/90 border-zinc-700/80 text-zinc-200 hover:text-white hover:border-zinc-500'
            }`}
          >
            <Box className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{trunkOpen ? 'Close Trunk (T)' : 'Trunk (T)'}</span>
          </button>

          <button
            type="button"
            data-testid="toggle-doors-btn"
            onClick={onToggleDoors}
            aria-pressed={anyDoorOpen}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
              anyDoorOpen
                ? 'bg-amber-500/20 border-amber-400/80 text-amber-200'
                : 'bg-[#10141c]/90 border-zinc-700/80 text-zinc-200 hover:text-white hover:border-zinc-500'
            }`}
          >
            <DoorOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{anyDoorOpen ? 'Close Doors (O)' : 'Doors (O)'}</span>
          </button>

          {!driveMode && (
            <button
              type="button"
              data-testid="toggle-walk-btn"
              onClick={walkMode ? onExitWalkMode : onEnterWalkMode}
              aria-pressed={walkMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                walkMode
                  ? 'bg-sky-500/20 border-sky-400/80 text-sky-200'
                  : 'bg-[#10141c]/90 border-zinc-700/80 text-zinc-200 hover:text-white hover:border-sky-400'
              }`}
            >
              <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{walkMode ? 'Showcase (Esc)' : 'Walk (V)'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="enter-exit-car-btn"
            onClick={driveMode ? onExitVehicle : onEnterVehicle}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-zinc-700/80 bg-[#10141c]/90 text-zinc-200 hover:text-white hover:border-sky-400 transition-colors whitespace-nowrap"
          >
            {driveMode ? (
              <>
                <LogOut className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                <span>Exit &amp; Walk (F)</span>
              </>
            ) : (
              <>
                <LogIn className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                <span>Enter Car (F)</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="toggle-sound-top-btn"
            onClick={onToggleSound}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? 'Mute V8 engine audio' : 'Unmute V8 engine audio'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
              soundEnabled
                ? 'bg-sky-500/20 border-sky-400/80 text-sky-200'
                : 'bg-[#10141c]/90 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{soundEnabled ? 'Sound' : 'Muted'}</span>
          </button>

          {engineBroken && (
            <button
              type="button"
              data-testid="top-repair-btn"
              onClick={onRepairVehicle}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border bg-amber-500 text-slate-950 border-amber-300 hover:bg-amber-400 transition-colors whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Repair Engine</span>
            </button>
          )}

          <button
            type="button"
            data-testid="engine-start-stop-btn"
            onClick={onToggleEngineStartStop}
            aria-pressed={isEngineOn}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap ${
              engineBroken
                ? 'bg-rose-950 text-rose-200 border-rose-500/80 hover:bg-rose-900'
                : engineState === 'starting'
                  ? 'bg-amber-500 text-slate-950 border-amber-300'
                  : engineState === 'running'
                    ? 'bg-rose-600 text-white border-rose-400 hover:bg-rose-500'
                    : 'bg-emerald-500 text-slate-950 border-emerald-300 hover:bg-emerald-400'
            }`}
          >
            <Power className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {engineBroken
                ? 'ENGINE BROKEN'
                : engineState === 'starting'
                  ? 'STARTING...'
                  : engineState === 'running'
                    ? walkMode
                      ? 'ENGINE STOP'
                      : 'ENGINE STOP (E)'
                    : walkMode
                      ? 'ENGINE START'
                      : 'ENGINE START (E)'}
            </span>
          </button>
        </div>
      </header>

      {/* Subtle First-Person On-Foot Center Reticle Dot (non-intrusive, static) */}
      {!driveMode && walkMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-white/80 border border-black/50"
        />
      )}

      {/* Bottom Center Unified Collapsible Control Dock */}
      <div className="flex flex-col items-center w-full">
        {/* Contextual Proximity Prompt when Walking Near Hood, Trunk, or Doors */}
        {!driveMode && walkMode && walkPrompt && (
          <div
            data-testid="walk-interaction-prompt"
            className="pointer-events-auto mb-2 flex items-center gap-2 rounded-lg border border-sky-400/75 bg-[#0e1218]/95 px-3 py-1.5 text-zinc-100 shadow-xl"
          >
            <button
              type="button"
              data-testid="walk-interact-btn"
              onClick={onTriggerWalkInteract}
              className="inline-flex items-center gap-2 text-xs font-semibold text-white hover:text-sky-300 transition-colors whitespace-nowrap"
            >
              <Hand className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
              <span>{walkPrompt.label}</span>
              {walkPrompt.secondaryLabel && !walkPrompt.canEnterCar && (
                <span className="hidden sm:inline text-[11px] font-normal text-zinc-400">
                  · {walkPrompt.secondaryLabel}
                </span>
              )}
            </button>
            {walkPrompt.canEnterCar && walkPrompt.target !== 'enterCar' && (
              <button
                type="button"
                data-testid="walk-enter-car-prompt-btn"
                onClick={onEnterVehicle}
                className="inline-flex items-center gap-1 pl-2.5 ml-0.5 border-l border-zinc-700 text-xs font-semibold text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Enter Car (F)</span>
              </button>
            )}
          </div>
        )}

        {/* Static Mechanical Breakdown Alert Banner (non-occluding, positioned above bottom dock) */}
        {engineBroken && (
          <div
            data-testid="engine-broken-banner"
            className="pointer-events-auto mb-2 flex items-center gap-3 rounded-lg border border-rose-500/80 bg-[#1a0d12]/95 px-3.5 py-2 text-rose-100 shadow-xl"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-medium">
              Engine destroyed after repeated crashes — car cannot run
            </span>
            <button
              type="button"
              data-testid="banner-repair-btn"
              onClick={onRepairVehicle}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500 text-slate-950 hover:bg-amber-400 text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Repair Car</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!hudCollapsed}
          aria-label={hudCollapsed ? 'Show Controls' : 'Hide Controls'}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-t-md border border-zinc-700/80 bg-[#10141c]/95 text-zinc-200 hover:text-white hover:bg-[#171d28] text-xs font-medium transition-colors whitespace-nowrap"
        >
          {hudCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Show Controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hide Controls</span>
            </>
          )}
        </button>

        <nav
          aria-label="Vehicle simulator controls"
          className={`pointer-events-auto w-full max-w-[960px] rounded-xl border border-zinc-700/75 bg-[#0e1218]/95 text-zinc-100 shadow-2xl transition-all duration-200 overflow-hidden ${
            hudCollapsed
              ? 'max-h-0 opacity-0 pointer-events-none border-transparent translate-y-4'
              : 'max-h-72 opacity-100 translate-y-0'
          }`}
        >
          {driveMode ? (
            <>
              {/* DRIVE MODE TOP ROW: Digital Instrument Telemetry + Camera/Sound/Exit Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-4 py-2.5 border-b border-zinc-800/90">
                <div className="flex items-center gap-4">
                  {/* Speedometer (tabular-nums) */}
                  <div className="flex items-baseline gap-1.5">
                    <span
                      data-testid="m5-speed-readout"
                      className="font-mono-tech text-2xl sm:text-3xl font-semibold text-white tabular-nums leading-none"
                    >
                      {String(telemetry.speedKmh).padStart(3, '0')}
                    </span>
                    <span className="text-xs font-medium text-zinc-400">km/h</span>
                  </div>

                  {/* Gear Indicator */}
                  <div className="flex items-center gap-2 pl-3 border-l border-zinc-800">
                    <span className="text-xs text-zinc-400">Gear</span>
                    <span
                      data-testid="m5-gear-readout"
                      className="font-mono-tech text-base font-semibold text-sky-400 w-5 text-center tabular-nums"
                    >
                      {engineState === 'off' ? 'P' : telemetry.gear}
                    </span>
                  </div>

                  {/* Tachometer Bar */}
                  <div className="hidden md:flex flex-col gap-1 w-32 pl-2">
                    <div className="flex items-center justify-between text-[11px] font-mono-tech text-zinc-400 tabular-nums">
                      <span data-testid="m5-rpm-readout">
                        {isEngineOn ? telemetry.rpm : 0} RPM
                      </span>
                      <span className="text-zinc-500">8000</span>
                    </div>
                    <div className="h-1.5 w-full rounded-sm bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-75 ${rpmBarColor}`}
                        style={{ width: `${rpmPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Fuel Level Indicator */}
                  <div className="hidden sm:flex items-center gap-1.5 pl-3 border-l border-zinc-800 text-xs text-zinc-300 font-mono-tech tabular-nums">
                    <Fuel className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                    <span data-testid="m5-fuel-readout">{fuelPct}%</span>
                  </div>

                  {/* Vehicle Damage & Engine Health Telemetry */}
                  <div className="hidden sm:flex items-center gap-1.5 pl-3 border-l border-zinc-800 text-xs font-mono-tech tabular-nums">
                    <Wrench className={`w-3.5 h-3.5 ${damageBadgeColor}`} aria-hidden="true" />
                    <span
                      data-testid="m5-damage-readout"
                      className={damageBadgeColor}
                      title={
                        damageSeverity === 'none'
                          ? 'No body damage'
                          : `Damage severity: ${damageSeverity}`
                      }
                    >
                      {damagePct}%
                    </span>
                    {(engineHealthPct < 100 || engineBroken) && (
                      <span
                        data-testid="m5-engine-health-readout"
                        className={`pl-1.5 border-l border-zinc-800 ${engineHealthBadgeColor}`}
                        title={
                          engineBroken
                            ? 'Engine destroyed — repair required'
                            : `Engine health: ${engineHealthPct}%`
                        }
                      >
                        {engineBroken ? 'ENG DEAD' : `ENG ${engineHealthPct}%`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Right Drive Actions: Camera Selector, Sound, Reset, Exit Vehicle */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="flex items-center gap-0.5 bg-zinc-900 rounded-md p-0.5 border border-zinc-800">
                    {DRIVE_CAMERAS.map((cam) => (
                      <button
                        key={cam.id}
                        type="button"
                        onClick={() => onSelectDriveCamera(cam.id)}
                        aria-pressed={driveCameraMode === cam.id}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                          driveCameraMode === cam.id
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        {cam.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={onToggleSound}
                    aria-pressed={soundEnabled}
                    aria-label={soundEnabled ? 'Mute V8 audio' : 'Enable V8 audio'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      soundEnabled
                        ? 'bg-sky-500/20 border-sky-400/70 text-sky-200'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white'
                    }`}
                  >
                    {soundEnabled ? (
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">V8</span>
                  </button>

                  {(damagePct > 0 || engineBroken) && (
                    <button
                      type="button"
                      data-testid="repair-vehicle-btn"
                      onClick={onRepairVehicle}
                      aria-label="Repair vehicle damage"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-amber-500/20 border border-amber-400/70 text-amber-200 hover:bg-amber-500/30 transition-colors whitespace-nowrap"
                    >
                      <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Repair</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onResetDrive}
                    aria-label="Reset vehicle position"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-zinc-900 border border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Reset</span>
                  </button>

                  <button
                    type="button"
                    onClick={onExitVehicle}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-zinc-100 text-zinc-950 hover:bg-white transition-colors whitespace-nowrap"
                  >
                    <span>Exit Vehicle</span>
                  </button>
                </div>
              </div>

              {/* DRIVE MODE BOTTOM ROW: Interactive Steering/Pedals + Steering Sensitivity + Keyboard Hint */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Steer Left"
                    {...makeHoldHandlers('steerLeft')}
                    className="inline-flex items-center justify-center w-10 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:text-white active:bg-sky-500 active:text-slate-950 transition-colors touch-none"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Steer Right"
                    {...makeHoldHandlers('steerRight')}
                    className="inline-flex items-center justify-center w-10 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:text-white active:bg-sky-500 active:text-slate-950 transition-colors touch-none"
                  >
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Brake or Reverse"
                    {...makeHoldHandlers('brake')}
                    className="inline-flex items-center gap-1 px-3 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-xs font-medium text-zinc-200 hover:text-white active:bg-rose-600 active:text-white transition-colors touch-none whitespace-nowrap"
                  >
                    <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Brake / Rev</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Accelerate"
                    {...makeHoldHandlers('throttle')}
                    className="inline-flex items-center gap-1 px-3.5 h-9 rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 active:bg-sky-300 text-xs font-semibold transition-colors touch-none whitespace-nowrap"
                  >
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Accelerate</span>
                  </button>
                </div>

                {/* Configurable Progressive Steering Sensitivity Setting */}
                <div className="flex items-center gap-2 px-2.5 h-9 rounded-md bg-zinc-900/90 border border-zinc-800">
                  <button
                    type="button"
                    onClick={() => onChangeSteeringSensitivity(DEFAULT_STEERING_SENSITIVITY)}
                    title="Reset steering sensitivity to 1.00x"
                    className="text-[11px] font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap"
                  >
                    Steer Sens
                  </button>
                  <input
                    type="range"
                    data-testid="steering-sensitivity-slider"
                    aria-label="Steering Sensitivity"
                    min={MIN_STEERING_SENSITIVITY}
                    max={MAX_STEERING_SENSITIVITY}
                    step={0.05}
                    value={steeringSensitivity}
                    onChange={(e) => onChangeSteeringSensitivity(parseFloat(e.target.value))}
                    onPointerUp={(e) => e.currentTarget.blur()}
                    onMouseUp={(e) => e.currentTarget.blur()}
                    onTouchEnd={(e) => e.currentTarget.blur()}
                    className="w-24 sm:w-28 h-1.5 accent-sky-400 cursor-pointer bg-zinc-700 rounded-lg"
                  />
                  <span
                    data-testid="steering-sensitivity-value"
                    className="font-mono-tech text-[11px] font-semibold text-sky-400 w-9 text-right tabular-nums"
                  >
                    {steeringSensitivity.toFixed(2)}x
                  </span>
                </div>

                <span className="hidden xl:inline text-xs text-zinc-400 whitespace-nowrap">
                  WASD Drive · Drag Look · G Hood · T Trunk · O Doors · F Exit &amp; Walk
                </span>
              </div>
            </>
          ) : walkMode ? (
            <>
              {/* FIRST-PERSON WALK MODE TOP ROW: Mode Badge + Quick Hood/Trunk/Doors + Showcase/Enter Car */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2.5 border-b border-zinc-800/90">
                <div className="flex items-center gap-2.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400 whitespace-nowrap">
                    <Footprints className="w-4 h-4" aria-hidden="true" />
                    <span>First-Person Walk</span>
                  </div>
                  <span className="hidden md:inline text-xs text-zinc-400">
                    Walk up to the hood, trunk, or doors and press E or click directly
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onToggleHood}
                    aria-pressed={hoodOpen}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      hoodOpen
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500'
                    }`}
                  >
                    <Car className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{hoodOpen ? 'Close Hood' : 'Open Hood'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleTrunk}
                    aria-pressed={trunkOpen}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      trunkOpen
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500'
                    }`}
                  >
                    <Box className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{trunkOpen ? 'Close Trunk' : 'Open Trunk'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleDoors}
                    aria-pressed={anyDoorOpen}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      anyDoorOpen
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500'
                    }`}
                  >
                    <DoorOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{anyDoorOpen ? 'Close Doors' : 'Open Doors'}</span>
                  </button>

                  {(damagePct > 0 || engineBroken) && (
                    <button
                      type="button"
                      onClick={onRepairVehicle}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-amber-500/20 border border-amber-400/70 text-amber-200 hover:bg-amber-500/30 transition-colors whitespace-nowrap"
                    >
                      <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Repair</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onExitWalkMode}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:text-white hover:border-zinc-500 transition-colors whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Showcase</span>
                  </button>

                  <button
                    type="button"
                    onClick={onEnterVehicle}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap"
                  >
                    <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Enter Car (F)</span>
                  </button>
                </div>
              </div>

              {/* FIRST-PERSON WALK MODE BOTTOM ROW: On-Screen Walk Pad + Keyboard Hints */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Walk Left"
                    {...makeWalkHoldHandlers('strafeLeft')}
                    className="inline-flex items-center justify-center w-10 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:text-white active:bg-sky-500 active:text-slate-950 transition-colors touch-none"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Walk Right"
                    {...makeWalkHoldHandlers('strafeRight')}
                    className="inline-flex items-center justify-center w-10 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:text-white active:bg-sky-500 active:text-slate-950 transition-colors touch-none"
                  >
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Walk Backward"
                    {...makeWalkHoldHandlers('backward')}
                    className="inline-flex items-center gap-1 px-3 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-xs font-medium text-zinc-200 hover:text-white active:bg-sky-500 active:text-slate-950 transition-colors touch-none whitespace-nowrap"
                  >
                    <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Walk Forward"
                    {...makeWalkHoldHandlers('forward')}
                    className="inline-flex items-center gap-1 px-3.5 h-9 rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 active:bg-sky-300 text-xs font-semibold transition-colors touch-none whitespace-nowrap"
                  >
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Walk</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Sprint"
                    {...makeWalkHoldHandlers('sprint')}
                    className="inline-flex items-center gap-1 px-2.5 h-9 rounded-md bg-zinc-900 border border-zinc-700/80 text-xs font-medium text-zinc-300 hover:text-white active:bg-amber-400 active:text-slate-950 transition-colors touch-none whitespace-nowrap"
                  >
                    <span>Sprint</span>
                  </button>
                </div>

                <span className="hidden lg:inline text-xs text-zinc-400 whitespace-nowrap">
                  WASD Walk · Shift Sprint · Drag Look · E Open Hood/Trunk/Door · F Enter Car
                </span>
              </div>
            </>
          ) : (
            <>
              {/* SHOWCASE MODE TOP ROW: Category Tabs + Quick Lights, Turntable & Enter Cockpit */}
              <div className="flex items-center justify-between gap-3 px-3 sm:px-4 py-2 border-b border-zinc-800/90">
                <div
                  className="flex items-center gap-1"
                  role="tablist"
                  aria-label="Inspector sections"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'camera'}
                    onClick={() => setActiveTab('camera')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'camera'
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Camera</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'finish'}
                    onClick={() => setActiveTab('finish')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'finish'
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                    }`}
                  >
                    <Palette className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Paint</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'lighting'}
                    onClick={() => setActiveTab('lighting')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'lighting'
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Studio</span>
                  </button>
                </div>

                {/* Right Utility Controls: LED Headlights + Turntable + Enter Cockpit Drive Launch */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="hidden sm:flex items-center gap-1 bg-zinc-900 rounded-md p-0.5 border border-zinc-800">
                    <Lightbulb
                      className="w-3.5 h-3.5 text-zinc-400 ml-1.5 mr-0.5"
                      aria-hidden="true"
                    />
                    {LIGHT_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onSelectLightMode(m.id)}
                        aria-pressed={lightMode === m.id}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                          lightMode === m.id
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={onToggleTurntable}
                    aria-pressed={turntable}
                    className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                      turntable
                        ? 'bg-sky-500/20 border-sky-400/70 text-sky-200'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500'
                    }`}
                  >
                    <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Turntable</span>
                  </button>

                  {(damagePct > 0 || engineBroken) && (
                    <button
                      type="button"
                      data-testid="showcase-repair-btn"
                      onClick={onRepairVehicle}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-amber-500/20 border border-amber-400/70 text-amber-200 hover:bg-amber-500/30 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{engineBroken ? 'Repair Engine' : `Repair (${damagePct}%)`}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="showcase-walk-btn"
                    onClick={onEnterWalkMode}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:text-white hover:border-sky-400 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Footprints className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                    <span>Walk</span>
                  </button>

                  <button
                    type="button"
                    data-testid="enter-drive-btn"
                    onClick={onToggleDriveMode}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Gauge className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Drive</span>
                  </button>
                </div>
              </div>

              {/* SHOWCASE ACTIVE TAB CONTENT ROW */}
              <div className="px-3 sm:px-4 py-2.5">
                {activeTab === 'camera' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CAMERA_PRESETS.map((preset) => {
                      const active = cameraPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-preset={preset.id}
                          onClick={() => onSelectCamera(preset.id)}
                          aria-pressed={active}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-sky-500 text-slate-950'
                              : 'bg-zinc-900 text-zinc-200 border border-zinc-800 hover:border-zinc-600 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeTab === 'finish' && (
                  <div className="flex items-center justify-between gap-3 overflow-x-auto">
                    <div className="flex items-center gap-2">
                      {PAINT_FINISHES.map((paint) => {
                        const selected = paint.id === paintId;
                        return (
                          <button
                            key={paint.id}
                            type="button"
                            onClick={() => onSelectPaint(paint.id)}
                            aria-label={`Select paint ${paint.name}`}
                            aria-pressed={selected}
                            className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              selected
                                ? 'border-sky-400 bg-zinc-800 text-white'
                                : 'border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:border-zinc-600 hover:text-white'
                            }`}
                          >
                            <span
                              className="w-4 h-4 rounded-full border border-white/25 shrink-0"
                              style={{ backgroundColor: paint.swatchHex }}
                              aria-hidden="true"
                            />
                            <span>{paint.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeTab === 'lighting' && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto">
                      {ENVIRONMENT_PRESETS.map((env) => {
                        const active = environmentId === env.id;
                        return (
                          <button
                            key={env.id}
                            type="button"
                            onClick={() => onSelectEnvironment(env.id)}
                            aria-pressed={active}
                            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              active
                                ? 'bg-sky-500 text-slate-950'
                                : 'bg-zinc-900 text-zinc-200 border border-zinc-800 hover:border-zinc-600 hover:text-white'
                            }`}
                          >
                            {env.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex sm:hidden items-center gap-1">
                      {LIGHT_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onSelectLightMode(m.id)}
                          aria-pressed={lightMode === m.id}
                          className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                            lightMode === m.id
                              ? 'bg-sky-500 text-slate-950'
                              : 'bg-zinc-900 text-zinc-300 border border-zinc-800'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </nav>
      </div>
    </div>
  );
}
