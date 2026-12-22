import { useState } from "react";
import { calibrate, type Calibration, type SimInput, type ThermalResult } from "../lib/thermal";
import { useT } from "../lib/i18n";

interface Props {
  input: SimInput;
  thermal: ThermalResult;
  onChange: (calibration: Calibration) => void;
}

/** Corrects the estimate with temperatures measured on the user's own PC. */
export function CalibrationPanel({ input, thermal, onChange }: Props) {
  const t = useT();
  const [gpu, setGpu] = useState("");
  const [cpu, setCpu] = useState("");
  const valid = (text: string) => {
    const v = Number(text);
    return text.trim() !== "" && v > input.build.ambient && v <= 110 ? v : undefined;
  };
  const active = thermal.calibrated.gpu || thermal.calibrated.cpu;
  const canGpu = !thermal.missing.includes("gpu") && input.build.gpuLoad > 0;
  const canCpu = !thermal.missing.includes("cpu") && input.build.cpuLoad > 0;

  function apply() {
    const measured = { gpu: canGpu ? valid(gpu) : undefined, cpu: canCpu ? valid(cpu) : undefined };
    onChange({ ...input.calibration, ...calibrate(input, measured) });
  }

  return (
    <>
      <h2 className="section-gap">{t("calibration")}</h2>
      <p className="note">{t("calibrationNote")}</p>
      {!canGpu && !canCpu && <p className="note">{t("calibrationNeed")}</p>}
      {canGpu && <Field label={t("measuredGpu")} value={gpu} onChange={setGpu} />}
      {canCpu && <Field label={t("measuredCpu")} value={cpu} onChange={setCpu} />}
      <div className="row-actions">
        <span className={active ? "fit-compatible" : "muted"}>{active && t("calibrationOn")}</span>
        {active && (
          <button className="btn small" onClick={() => onChange({})}>
            {t("clear")}
          </button>
        )}
        <button className="btn small" disabled={!((canGpu && valid(gpu)) || (canCpu && valid(cpu)))} onClick={apply}>
          {t("apply")}
        </button>
      </div>
    </>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="look-row">
      <span className="muted">{label}</span>
      <span className="num-field">
        <input type="number" min={0} max={110} value={value} onChange={(e) => onChange(e.target.value)} />
        <span className="muted">°C</span>
      </span>
    </label>
  );
}
