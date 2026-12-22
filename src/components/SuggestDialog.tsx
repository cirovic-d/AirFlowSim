import { useMemo, useState } from "react";
import type { CaseProfile, InstalledFan, MountPosition } from "../types";
import { suggestLayouts, type Goal, type Suggestion } from "../lib/optimize";
import type { Setup } from "../lib/configs";
import type { Calibration, ThermalResult } from "../lib/thermal";
import { fanRpm } from "../lib/pressure";
import { useT } from "../lib/i18n";
import { Modal } from "./Modal";
import { Segmented } from "./Segmented";

interface Props {
  setup: Setup;
  caseProfile: CaseProfile;
  thermal: ThermalResult;
  calibration: Calibration;
  onUse: (fans: InstalledFan[]) => void;
  onClose: () => void;
}

const ORDER: MountPosition[] = ["front", "side", "bottom", "top", "rear"];

/** Finds the best fan layout for each number of fans. */
export function SuggestDialog({ setup, caseProfile, thermal, calibration, onUse, onClose }: Props) {
  const t = useT();
  const [goal, setGoal] = useState<Goal>("cool");
  const radiator = setup.fans.filter((f) => f.radiator).length;
  const free = Object.values(caseProfile.fanMounts).reduce((n, m) => n + m.max120, 0) - radiator;
  const [max, setMax] = useState(Math.min(free, Math.max(6, setup.fans.length - radiator)));
  const results = useMemo(() => suggestLayouts(setup, caseProfile, goal, max, calibration), [setup, caseProfile, goal, max, calibration]);
  const ready = thermal.missing.length === 0;

  function describe(fans: InstalledFan[]) {
    return ORDER.flatMap((p) => {
      const list = fans.filter((f) => f.slotId.startsWith(p + "-"));
      return list.length ? [`${t(p)} ${list.length}×`] : [];
    }).join(" · ");
  }

  const row = (key: string, name: string, fans: InstalledFan[], r: ThermalResult, best: boolean, use?: () => void) => (
    <tr key={key} className={best ? "best" : ""}>
      <td>
        <strong>{name}</strong>
        <div className="muted">
          {describe(fans)}
          {setup.build.fanMode === "fixed" && fans.length > 0 && ` · ${speedText(fans)}`}
        </div>
      </td>
      <td>{r.score}</td>
      <td>{Math.round(r.gpu)}°</td>
      <td>{Math.round(r.cpu)}°</td>
      <td>{Math.round(r.noise)}</td>
      <td>
        {use && (
          <button className={"btn small" + (best ? " primary" : "")} onClick={use}>
            {t("use")}
          </button>
        )}
      </td>
    </tr>
  );

  return (
    <Modal title={t("suggest")} onClose={onClose} wide>
      <p className="note">{ready ? t("suggestText") : t("thermalMissing")}</p>
      {ready && (
        <>
          <div className="suggest-controls">
            <Segmented
              value={goal}
              onChange={setGoal}
              options={[
                { value: "cool", label: t("goalCool") },
                { value: "quiet", label: t("goalQuiet") },
              ]}
            />
            <label className="load-row">
              <span>{t("maxFansLabel").replace("{n}", String(max))}</span>
              <input type="range" min={1} max={Math.max(1, free)} value={max} onChange={(e) => setMax(e.target.valueAsNumber)} />
            </label>
          </div>
          <table className="result-table">
            <thead>
              <tr>
                <th>{t("fanCount")}</th>
                <th>{t("airflowScore")}</th>
                <th>GPU</th>
                <th>CPU</th>
                <th>dBA</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {row("now", t("current"), setup.fans.filter((f) => !f.radiator), thermal, false)}
              {results.map((s: Suggestion, i) => row(String(s.count), `${s.count}× ${i === 0 ? `· ${t("bestTag")}` : ""}`, s.fans.filter((f) => !f.radiator), s.result, i === 0, () => onUse(s.fans)))}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}

function speedText(fans: InstalledFan[]) {
  const speeds = fans.map(fanRpm);
  const [lo, hi] = [Math.min(...speeds), Math.max(...speeds)];
  return lo === hi ? `${lo} RPM` : `${lo}–${hi} RPM`;
}
