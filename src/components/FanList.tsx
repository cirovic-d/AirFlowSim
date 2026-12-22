import type { InstalledFan, Slot } from "../types";
import { DEFAULT_RPM, MAX_RPM, MIN_RPM, RPM_STEP, fanRpm, fanSpec } from "../lib/pressure";
import { FANS, findFan } from "../data/fans";
import { DEFAULT_CURVE, type Build } from "../lib/build";
import type { ThermalResult } from "../lib/thermal";
import { useT } from "../lib/i18n";
import { externalLinkProps } from "../lib/updates";
import { CurveEditor } from "./CurveEditor";
import { Segmented } from "./Segmented";

interface Props {
  slots: Slot[];
  fans: InstalledFan[];
  build: Build;
  thermal: ThermalResult;
  onBuild: (patch: Partial<Build>) => void;
  onToggle: (slotId: string) => void;
  onRemove: (slotId: string) => void;
  onRpm: (slotId: string, rpm: number) => void;
  onAllRpm: (rpm: number) => void;
  /** Sets the model of one fan, or of every fan without a slot id. */
  onModel: (modelId: string | undefined, slotId?: string) => void;
  onRestore: () => void;
}

export function FanList({ slots, fans, build, thermal, onBuild, onToggle, onRemove, onRpm, onAllRpm, onModel, onRestore }: Props) {
  const t = useT();
  const fanBySlot = new Map(fans.map((f) => [f.slotId, f]));
  const settled = new Map(thermal.fans.map((f) => [f.slotId, f]));
  // Keep the list in slot order so it doesn't jump around.
  const installed = slots.filter((s) => fanBySlot.has(s.id));
  // The "all fans" slider shows the shared speed, or the default when they differ.
  const speeds = new Set(fans.map(fanRpm));
  const allRpm = speeds.size === 1 ? [...speeds][0] : DEFAULT_RPM;
  const allMax = Math.max(MAX_RPM, ...fans.map((f) => fanSpec(f, build.coolerId).maxRpm));
  const models = new Set(fans.map((f) => f.modelId ?? ""));
  const shared = models.size === 1 ? [...models][0] : null;
  const sharedModel = findFan(shared ?? undefined);
  const curve = build.fanMode === "curve";
  const hottest = Math.max(thermal.gpu, thermal.cpu);

  return (
    <section className="fan-section">
      <h2>{t("fans")}</h2>
      <button className="btn small restore" onClick={onRestore}>
        {t("restoreFactory")}
      </button>
      {installed.length === 0 && <p className="note">{t("noFans")}</p>}

      {installed.length > 0 && (
        <>
          <h3>{t("fanModelAll")}</h3>
          <ModelSelect value={shared} label={t("fanModelAll")} onChange={(id) => onModel(id)} />
          {sharedModel && (
            <p className="note">
              {t("fanModelSpecs")
                .replace("{cfm}", String(sharedModel.cfm))
                .replace("{p}", String(sharedModel.pressureMm))
                .replace("{db}", String(sharedModel.noiseDba))
                .replace("{rpm}", String(sharedModel.maxRpm))}{" "}
              <a {...externalLinkProps(sharedModel.sources[0])}>{new URL(sharedModel.sources[0]).hostname.replace("www.", "")}</a>
            </p>
          )}

          <h3>{t("fanMode")}</h3>
          <Segmented
            value={build.fanMode}
            onChange={(fanMode) => onBuild({ fanMode })}
            options={[
              { value: "fixed", label: t("fanFixed") },
              { value: "curve", label: t("fanCurve") },
            ]}
          />
          {curve && (
            <>
              <CurveEditor
                curve={build.curve}
                onChange={(next) => onBuild({ curve: next })}
                now={thermal.curvePct === null || thermal.missing.length === 2 ? null : { t: hottest, pct: thermal.curvePct }}
              />
              <div className="row-actions">
                <span className="muted">{thermal.curvePct !== null && t("curveNow").replace("{p}", String(thermal.curvePct))}</span>
                <button className="btn small" onClick={() => onBuild({ curve: DEFAULT_CURVE })}>
                  {t("curveReset")}
                </button>
              </div>
              <p className="note">{t("curveNote")}</p>
            </>
          )}
        </>
      )}

      {installed.length > 1 && !curve && (
        <RpmSlider label={t("allFans")} value={Math.min(allMax, allRpm)} max={allMax} mixed={speeds.size > 1} onChange={onAllRpm} />
      )}

      <ul className="fan-rows">
        {installed.map((slot) => {
          const fan = fanBySlot.get(slot.id)!;
          const max = fanSpec(fan, build.coolerId).maxRpm;
          return (
            <li key={slot.id}>
              <span>
                {t(slot.position)} {slot.index + 1}
                {fan.radiator && <span className="muted"> · {t("radiator")}</span>}
              </span>
              <button className={"dir-pill " + fan.direction} onClick={() => onToggle(slot.id)}>
                <i className={"dot " + fan.direction} />
                {t(fan.direction)}
              </button>
              {fan.radiator ? (
                <span className="icon-btn-spacer" />
              ) : (
                <button className="icon-btn" onClick={() => onRemove(slot.id)} aria-label={t("remove")} title={t("remove")}>
                  ×
                </button>
              )}
              <ModelSelect small value={fan.modelId ?? ""} label={`${t("fanModel")}: ${t(slot.position)} ${slot.index + 1}`} onChange={(id) => onModel(id, slot.id)} />
              {curve ? (
                <span className="rpm-value curve-rpm">{fanRpm(settled.get(slot.id) ?? fan)} RPM</span>
              ) : (
                <RpmSlider value={Math.min(max, fanRpm(fan))} max={max} onChange={(rpm) => onRpm(slot.id, rpm)} />
              )}
            </li>
          );
        })}
      </ul>
      {installed.length > 0 && <p className="note">{t("rpmNote")}</p>}
    </section>
  );
}

/** Null value = the fans have different models. */
function ModelSelect({ value, label, small, onChange }: { value: string | null; label: string; small?: boolean; onChange: (id: string | undefined) => void }) {
  const t = useT();
  return (
    <select className={"select" + (small ? " slim" : "")} aria-label={label} value={value ?? "mixed"} onChange={(e) => onChange(e.target.value || undefined)}>
      {value === null && (
        <option value="mixed" disabled>
          {t("fanModelMixed")}
        </option>
      )}
      <option value="">{t("genericFan")}</option>
      {FANS.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </select>
  );
}

function RpmSlider({ label, value, max, mixed, onChange }: { label?: string; value: number; max: number; mixed?: boolean; onChange: (rpm: number) => void }) {
  const t = useT();
  return (
    <label className={"rpm" + (label ? " rpm-all" : "")}>
      {label && <span className="rpm-label">{label}</span>}
      <input
        type="range"
        min={MIN_RPM}
        max={max}
        step={RPM_STEP}
        value={value}
        aria-label={label ?? t("fanSpeedRpm")}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <span className="rpm-value">{mixed ? t("mixed") : `${value} RPM`}</span>
    </label>
  );
}
