import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { AioSize, CaseProfile, CpuCooler, FanDirection, InstalledFan, MountPosition, Slot } from "../types";
import { defaultDirection, getFactoryFans, getSlots } from "../lib/layout";
import { shortName } from "../data/cases";
import { findAio, findTower } from "../data/coolers";
import { DEFAULT_GPU, getAioPositions, getAioSizes, mountAio, removeAio } from "../lib/components";
import type { Setup } from "../lib/configs";
import { clampRpm, fanRpm, fanSpec } from "../lib/pressure";
import { particlesFor, type Settings } from "../lib/settings";
import { useHistory } from "../lib/useHistory";
import { SaveDialog } from "../components/SaveDialog";
import { useT, type TKey } from "../lib/i18n";
import { AirflowCanvas } from "../components/AirflowCanvas";
import { AnimationBar } from "../components/AnimationBar";
import { CaseView } from "../components/CaseView";
import { CpuPanel } from "../components/CpuPanel";
import { FanList } from "../components/FanList";
import { GpuPanel } from "../components/GpuPanel";
import { HeatMapView } from "../components/HeatMapView";
import { SpecsPanel } from "../components/SpecsPanel";
import { StatsBar } from "../components/StatsBar";
import { LooksPanel } from "../components/LooksPanel";
import { PartsDialog } from "../components/PartsDialog";
import { Segmented } from "../components/Segmented";
import { ShortcutsDialog } from "../components/ShortcutsDialog";
import { SnapshotDialog } from "../components/SnapshotDialog";
import { SuggestDialog } from "../components/SuggestDialog";
import { DEFAULT_LOOKS } from "../lib/looks";
import { DEFAULT_BUILD, pcieY, type Build } from "../lib/build";
import { buildChecks } from "../lib/compat";
import { estimateThermals, type Calibration, type SimInput } from "../lib/thermal";

// Three.js is large, so the 3D view loads only when it's first opened.
const Case3D = lazy(() => import("../components/Case3D"));

type Tab = "fans" | "cpu" | "gpu" | "looks" | "case";
const TABS: { tab: Tab; label: TKey }[] = [
  { tab: "fans", label: "tabFans" },
  { tab: "cpu", label: "tabCpu" },
  { tab: "gpu", label: "tabGpu" },
  { tab: "looks", label: "tabBuild" },
  { tab: "case", label: "tabCase" },
];

interface Props {
  caseProfile: CaseProfile;
  /** A loaded configuration to start from. Without one, the case's factory setup is used. */
  initial: Setup | null;
  /** False while another screen is shown: the screen stays mounted (keeps its state) but stops animating. */
  active: boolean;
  onSave: (setup: Setup, name: string) => void;
  settings: Settings;
  onAirAmount: (airAmount: number) => void;
  onCalibration: (calibration: Calibration) => void;
  /** Tells the app about every change, so other screens can use the current build. */
  onChange: (setup: Setup) => void;
}

/** The part of a setup that undo and redo work on. */
type Doc = Omit<Setup, "caseId">;
type Dialog = "save" | "suggest" | "parts" | "shortcuts" | null;

// App.tsx gives this screen a new key when the case changes or a configuration
// is loaded, so it starts fresh from `initial` or the factory setup.
export function SimulatorScreen({ caseProfile, initial, active, onSave, settings, onAirAmount, onCalibration, onChange }: Props) {
  const t = useT();
  const slots = useMemo(() => getSlots(caseProfile), [caseProfile]);
  const { state: doc, update, undo, redo, canUndo, canRedo } = useHistory<Doc>(() => ({
    fans: initial?.fans ?? getFactoryFans(caseProfile, slots),
    cooler: initial?.cooler ?? { type: "tower", direction: "rear" },
    gpu: initial?.gpu ?? DEFAULT_GPU,
    looks: initial?.looks ?? DEFAULT_LOOKS,
    build: initial?.build ?? DEFAULT_BUILD,
    fanSpeed: initial?.fanSpeed ?? 0.7,
  }));
  const { fans, cooler, gpu, looks, build, fanSpeed } = doc;

  // Every change goes through `update`, so it can be undone. Repeated changes with
  // the same key (dragging a slider) count as one step.
  const patch = (change: Partial<Doc>, key = Object.keys(change).join()) => update(key, (prev) => ({ ...prev, ...change }));
  const setFans = (change: (prev: InstalledFan[]) => InstalledFan[], key = "") => update(key, (prev) => ({ ...prev, fans: change(prev.fans) }));
  const patchBuild = (change: Partial<Build>) =>
    update("build:" + Object.keys(change).join(), (prev) => ({ ...prev, build: { ...prev.build, ...change } }));

  const [tab, setTab] = useState<Tab>("fans");
  const [view, setView] = useState<"2d" | "3d">("2d");
  const [playing, setPlaying] = useState(true);
  const [heat, setHeat] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [picture, setPicture] = useState<HTMLCanvasElement | null>(null);
  const snapshot = useRef<(() => HTMLCanvasElement) | null>(null);
  const [restartKey, setRestartKey] = useState(0);

  const setup: Setup = useMemo(() => ({ caseId: caseProfile.id, ...doc }), [caseProfile, doc]);
  useEffect(() => onChange(setup), [setup]);

  const input: SimInput = useMemo(
    () => ({ caseProfile, slots, fans, gpu, cooler, build, calibration: settings.calibration }),
    [caseProfile, slots, fans, gpu, cooler, build, settings.calibration],
  );
  const thermal = useMemo(() => estimateThermals(input), [input]);
  // The speeds only change the drawing when they really differ, so the airflow and
  // the 3D model aren't rebuilt for every small change of a load.
  const speeds = thermal.fans.map((f) => `${f.slotId}:${f.direction}:${f.modelId}:${f.radiator}:${Math.round(fanRpm(f) / 50)}`).join();
  const running = useMemo(() => thermal.fans, [speeds]);
  // One object per configuration, so the airflow is rebuilt only when it changes.
  const boardPcie = pcieY(build.board);
  const scene = useMemo(
    () => ({ caseProfile, slots, fans: running, gpu, cooler, coolerId: build.coolerId, pcieY: boardPcie }),
    [caseProfile, slots, running, gpu, cooler, build.coolerId, boardPcie],
  );
  // Only what's visible in 3D: loads and temperatures don't rebuild the model.
  const { board, psuLength, towerHeight, ramHeight, coolerId } = build;
  const shown = useMemo(() => build, [board, psuLength, towerHeight, ramHeight, coolerId]);
  const checks = useMemo(() => buildChecks(caseProfile, gpu, cooler, build, fans), [caseProfile, gpu, cooler, build, fans]);
  const ready = thermal.missing.length === 0;
  const showHeat = heat && ready && view === "2d";

  // ---------- Case fans ----------

  function addFan(slot: Slot) {
    // Same model and speed as the other case fans, if they agree.
    setFans((prev) => {
      const own = prev.filter((f) => !f.radiator);
      const like = own.length > 0 && own.every((f) => f.modelId === own[0].modelId) ? own[0] : undefined;
      return [
        ...prev,
        {
          slotId: slot.id,
          direction: defaultDirection(slot.position),
          ...(like?.modelId ? { modelId: like.modelId } : {}),
          ...(like?.rpm ? { rpm: like.rpm } : {}),
        },
      ];
    });
  }

  function toggleFan(slotId: string) {
    setFans((prev) =>
      prev.map((f) =>
        f.slotId === slotId ? { ...f, direction: f.direction === "intake" ? "exhaust" : "intake" } : f,
      ),
    );
  }

  function setFanRpm(slotId: string, rpm: number) {
    setFans((prev) => prev.map((f) => (f.slotId === slotId ? { ...f, rpm: clampRpm(rpm, fanSpec(f, build.coolerId).maxRpm) } : f)), "rpm:" + slotId);
  }

  function setAllRpm(rpm: number) {
    setFans((prev) => prev.map((f) => ({ ...f, rpm: clampRpm(rpm, fanSpec(f, build.coolerId).maxRpm) })), "rpm:all");
  }

  function setModel(modelId: string | undefined, slotId?: string) {
    setFans((prev) =>
      prev.map((f) => {
        if (slotId && f.slotId !== slotId) return f;
        const next: InstalledFan = { ...f, modelId };
        return { ...next, rpm: clampRpm(fanRpm(f), fanSpec(next, build.coolerId).maxRpm) };
      }),
    );
  }

  function removeFan(slotId: string) {
    setFans((prev) => prev.filter((f) => f.slotId !== slotId || f.radiator));
  }

  function restoreFactory() {
    const factory = getFactoryFans(caseProfile, slots);
    setFans(() => (cooler.type === "aio" ? mountAio(factory, slots, cooler.position, cooler.size) : factory));
  }

  // ---------- CPU cooler ----------

  /**
   * After the radiator leaves some slots, put back the factory fans that
   * belong there (e.g. the front fans when the radiator moves to the top).
   */
  function refillFactory(next: InstalledFan[], before: InstalledFan[]): InstalledFan[] {
    const taken = new Set(next.map((f) => f.slotId));
    const vacated = new Set(before.filter((f) => f.radiator && !taken.has(f.slotId)).map((f) => f.slotId));
    const restored = getFactoryFans(caseProfile, slots).filter((f) => vacated.has(f.slotId));
    return [...next, ...restored];
  }

  /** Changes the cooler and its fans in one undo step. A model that doesn't match anymore is dropped. */
  function changeCooler(next: CpuCooler, change: (prev: InstalledFan[]) => InstalledFan[]) {
    update("", (prev) => {
      const id = prev.build.coolerId;
      const keep = next.type === "tower" ? findTower(id) : next.type === "aio" ? findAio(id, next.size) : undefined;
      return { ...prev, cooler: next, fans: change(prev.fans), build: keep ? prev.build : { ...prev.build, coolerId: undefined } };
    });
  }

  function setCoolerType(type: CpuCooler["type"]) {
    if (type === cooler.type) return;
    if (type === "aio") {
      const sizes = getAioSizes(caseProfile);
      if (sizes.length === 0) return;
      const size = sizes.includes(360) ? 360 : sizes[0];
      const position = getAioPositions(caseProfile, size)[0];
      changeCooler({ type: "aio", size, position }, (prev) => mountAio(prev, slots, position, size));
      return;
    }
    changeCooler(type === "tower" ? { type: "tower", direction: "rear" } : { type: "wraith" }, (prev) => refillFactory(removeAio(prev), prev));
  }

  function moveAio(size: AioSize, position: MountPosition) {
    const radModel = fans.find((f) => f.radiator)?.modelId;
    changeCooler({ type: "aio", size, position }, (prev) =>
      refillFactory(mountAio(prev, slots, position, size), prev).map((f) => (f.radiator && radModel ? { ...f, modelId: radModel } : f)),
    );
  }

  function setAioPosition(position: MountPosition) {
    if (cooler.type === "aio") moveAio(cooler.size, position);
  }

  function setAioSize(size: AioSize) {
    if (cooler.type !== "aio") return;
    const positions = getAioPositions(caseProfile, size);
    const position = positions.includes(cooler.position) ? cooler.position : positions[0];
    if (position) moveAio(size, position);
  }

  function setRadiatorDirection(direction: FanDirection) {
    setFans((prev) => prev.map((f) => (f.radiator ? { ...f, direction } : f)));
  }

  function toggleTower() {
    if (cooler.type === "tower") patch({ cooler: { type: "tower", direction: cooler.direction === "rear" ? "front" : "rear" } }, "");
  }

  // ---------- Keyboard shortcuts ----------

  function takePicture() {
    if (snapshot.current) setPicture(snapshot.current());
  }

  // The handler always sees the latest state without being attached again.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (dialog || picture || document.querySelector(".modal-backdrop")) return;
    const el = e.target as HTMLElement;
    const typing = el.matches?.("input:not([type=range]):not([type=color]), textarea, select");
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === "s") setDialog("save");
      else if (typing) return; // text fields have their own undo
      else if (key === "z") (e.shiftKey ? redo : undo)();
      else if (key === "y") redo();
      else return;
      e.preventDefault();
      return;
    }
    if (typing || e.altKey) return;
    if (key === " " && !el.closest?.("button, [role=button], [role=slider]")) setPlaying((v) => !v);
    else if (key === "v") setView((v) => (v === "2d" ? "3d" : "2d"));
    else if (key === "h" && ready) {
      setView("2d");
      setHeat((v) => !v);
    } else if (key === "p" && view === "3d") takePicture();
    else if (key === "?") setDialog("shortcuts");
    else if (/^[1-5]$/.test(key)) setTab(TABS[Number(key) - 1].tab);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active]);

  const { depth, width, height } = caseProfile.dimensionsMm;
  const colors = useMemo(
    () => ({ intake: settings.intakeColor, exhaust: settings.exhaustColor }),
    [settings.intakeColor, settings.exhaustColor],
  );

  return (
    <div className="simulator">
      <div className="sim-main">
        <section className="stage">
          <header className="stage-header">
            <div>
              <h1>{caseProfile.name}</h1>
              <p className="muted">
                {depth} × {width} × {height} mm
              </p>
            </div>
            <div className="header-actions">
              <button className="btn square" onClick={undo} disabled={!canUndo} title={`${t("undo")} (Ctrl+Z)`} aria-label={t("undo")}>
                <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 3L2.5 6.5 6 10M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7" />
                </svg>
              </button>
              <button className="btn square" onClick={redo} disabled={!canRedo} title={`${t("redo")} (Ctrl+Y)`} aria-label={t("redo")}>
                <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10 3l3.5 3.5L10 10M13.5 6.5H6a3.5 3.5 0 0 0 0 7h3" />
                </svg>
              </button>
              <button className="btn" onClick={() => setDialog("suggest")}>
                {t("suggest")}
              </button>
              <button className="btn" onClick={() => setDialog("parts")}>
                {t("partsList")}
              </button>
              <button className="btn primary" onClick={() => setDialog("save")}>
                {t("saveConfig")}
              </button>
            </div>
          </header>
          <div className="stage-canvas">
            <div className="view-toggle">
              <Segmented
                value={view}
                onChange={setView}
                options={[
                  { value: "2d", label: "2D" },
                  { value: "3d", label: "3D" },
                ]}
              />
              {view === "2d" ? (
                <button className={"btn small" + (showHeat ? " on" : "")} aria-pressed={showHeat} disabled={!ready} title={t(ready ? "heatmapNote" : "heatmapNeeds")} onClick={() => setHeat((v) => !v)}>
                  {t("heatmap")}
                </button>
              ) : (
                <button className="btn small" onClick={takePicture}>
                  {t("snapshot")}
                </button>
              )}
            </div>
            {view === "3d" && (
              <Suspense fallback={<p className="view-msg muted">{t("view3dLoading")}</p>}>
                <Case3D
                  caseProfile={caseProfile}
                  slots={slots}
                  fans={running}
                  gpu={gpu}
                  cooler={cooler}
                  looks={looks}
                  build={shown}
                  colors={colors}
                  active={active}
                  flow={scene}
                  playing={playing}
                  fanSpeed={fanSpeed}
                  animationSpeed={settings.animationSpeed}
                  maxParticles={particlesFor(settings.airAmount)}
                  quality={settings.quality3d}
                  snapshot={snapshot}
                />
              </Suspense>
            )}
            <div className={"view-wrap" + (view === "3d" ? " hidden" : "")}>
              <CaseView
                caseProfile={caseProfile}
                slots={slots}
                fans={fans}
                gpu={gpu}
                cooler={cooler}
                looks={looks}
                build={build}
                onAdd={addFan}
                onToggle={toggleFan}
                onRemove={removeFan}
                onToggleTower={toggleTower}
              />
              {showHeat && <HeatMapView scene={scene} thermal={thermal} ambient={build.ambient} />}
              <AirflowCanvas
                scene={scene}
                playing={playing && active && view === "2d"}
                fanSpeed={fanSpeed}
                restartKey={restartKey}
                colors={colors}
                animationSpeed={settings.animationSpeed}
                maxParticles={particlesFor(settings.airAmount)}
              />
            </div>
          </div>
          <AnimationBar
            playing={playing}
            onPlaying={setPlaying}
            onRestart={() => setRestartKey((k) => k + 1)}
            fanSpeed={fanSpeed}
            onFanSpeed={(v) => patch({ fanSpeed: v })}
            airAmount={settings.airAmount}
            onAirAmount={onAirAmount}
            hint={t(view === "2d" ? "interactionHint" : "view3dHint")}
            onHelp={() => setDialog("shortcuts")}
          />
        </section>
        <StatsBar
          fans={fans}
          checks={checks}
          thermal={thermal}
          ambient={build.ambient}
          onAmbient={(ambient) => patchBuild({ ambient })}
          coolerId={build.coolerId}
        />
      </div>

      <aside className="panel">
        <div className="tabs">
          {TABS.map((item) => (
            <button key={item.tab} className={tab === item.tab ? "active" : ""} onClick={() => setTab(item.tab)}>
              {t(item.label)}
            </button>
          ))}
        </div>

        {tab === "fans" && (
          <FanList
            slots={slots}
            fans={fans}
            build={build}
            thermal={thermal}
            onBuild={patchBuild}
            onModel={setModel}
            onRestore={restoreFactory}
            onToggle={toggleFan}
            onRemove={removeFan}
            onRpm={setFanRpm}
            onAllRpm={setAllRpm}
          />
        )}
        {tab === "cpu" && (
          <CpuPanel
            caseProfile={caseProfile}
            cooler={cooler}
            slots={slots}
            fans={fans}
            onCoolerType={setCoolerType}
            onAioPosition={setAioPosition}
            onAioSize={setAioSize}
            onRadiatorDirection={setRadiatorDirection}
            onTowerDirection={(direction) => patch({ cooler: { type: "tower", direction } }, "")}
            onToggleFan={toggleFan}
            build={build}
            onBuild={patchBuild}
          />
        )}
        {tab === "gpu" && (
          <GpuPanel
            caseProfile={caseProfile}
            gpu={gpu}
            cooler={cooler}
            onChange={(next) => patch({ gpu: next }, next.modelId === gpu.modelId ? "gpu" : "")}
            load={build.gpuLoad}
            onLoad={(gpuLoad) => patchBuild({ gpuLoad })}
          />
        )}
        {tab === "looks" && (
          <LooksPanel
            caseProfile={caseProfile}
            looks={looks}
            onChange={(next) => patch({ looks: next })}
            build={build}
            onBuild={patchBuild}
            input={input}
            thermal={thermal}
            onCalibration={onCalibration}
          />
        )}
        {tab === "case" && <SpecsPanel caseProfile={caseProfile} checks={checks} />}
      </aside>

      {dialog === "save" && (
        <SaveDialog
          defaultName={`${shortName(caseProfile)} – ${new Date().toLocaleDateString()}`}
          onCancel={() => setDialog(null)}
          onSave={(name) => {
            onSave(setup, name);
            setDialog(null);
          }}
        />
      )}
      {dialog === "suggest" && (
        <SuggestDialog
          setup={setup}
          caseProfile={caseProfile}
          thermal={thermal}
          calibration={settings.calibration}
          onUse={(next) => {
            setFans(() => next);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "parts" && (
        <PartsDialog setup={setup} caseProfile={caseProfile} thermal={thermal} model={{ caseProfile, slots, fans: running, gpu, cooler, looks, build, colors }} onClose={() => setDialog(null)} />
      )}
      {dialog === "shortcuts" && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {picture && <SnapshotDialog canvas={picture} fileName={`${caseProfile.id}-3d.png`} onClose={() => setPicture(null)} />}
    </div>
  );
}
