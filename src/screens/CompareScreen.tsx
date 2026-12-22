import { useMemo, useState } from "react";
import { allCases, findCase } from "../data/cases";
import type { SavedConfig, Setup } from "../lib/configs";
import { buildChecks, countProblems } from "../lib/compat";
import { getSlots } from "../lib/layout";
import { moveSetup, rankCases, type RankRow } from "../lib/optimize";
import { partsList } from "../lib/parts";
import { estimateThermals, scoreLabel, type ThermalResult } from "../lib/thermal";
import type { Settings } from "../lib/settings";
import { useT } from "../lib/i18n";
import { CaseView } from "../components/CaseView";
import { Segmented } from "../components/Segmented";

interface Props {
  current: Setup;
  configs: SavedConfig[];
  settings: Settings;
  /** Opens a build in the simulator. */
  onOpen: (setup: Setup) => void;
}

export function CompareScreen({ current, configs, settings, onOpen }: Props) {
  const t = useT();
  const [tab, setTab] = useState<"two" | "rank">("two");
  return (
    <div className="page compare">
      <div className="page-header full">
        <h1>{t("navCompare")}</h1>
        <div className="compare-tabs">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "two", label: t("compareTab") },
              { value: "rank", label: t("rankTab") },
            ]}
          />
        </div>
      </div>
      {tab === "two" ? <TwoBuilds {...{ current, configs, settings, onOpen }} /> : <Ranking {...{ current, configs, settings, onOpen }} />}
    </div>
  );
}

// ---------- Two builds side by side ----------

function TwoBuilds({ current, configs, settings, onOpen }: Props) {
  const t = useT();
  const otherCase = allCases().find((c) => c.id !== current.caseId)!;
  const [a, setA] = useState("current");
  const [b, setB] = useState(() => {
    const saved = configs.find((c) => c.caseId !== current.caseId);
    return saved ? `saved:${saved.id}` : `case:${otherCase.id}`;
  });

  function resolve(key: string): { setup: Setup; aioReplaced: boolean } {
    if (key.startsWith("saved:")) {
      const saved = configs.find((c) => c.id === key.slice(6));
      if (saved) return { setup: saved, aioReplaced: false };
    }
    if (key.startsWith("case:")) return moveSetup(current, findCase(key.slice(5)));
    return { setup: current, aioReplaced: false };
  }

  const sides = [a, b].map((key) => {
    const { setup, aioReplaced } = resolve(key);
    const c = findCase(setup.caseId);
    const result = estimateThermals({ ...setup, caseProfile: c, slots: getSlots(c), calibration: settings.calibration });
    const problems = countProblems(buildChecks(c, setup.gpu, setup.cooler, setup.build, setup.fans));
    return { setup, aioReplaced, c, result, problems };
  });

  return (
    <>
      <p className="muted">{t("compareText")}</p>
      <div className="compare-grid">
        {sides.map((side, i) => (
          <section key={i} className="card compare-card">
            <select className="select" aria-label={t("compareTab")} value={i ? b : a} onChange={(e) => (i ? setB : setA)(e.target.value)}>
              <option value="current">{t("currentBuild")}</option>
              {configs.length > 0 && (
                <optgroup label={t("savedBuilds")}>
                  {configs.map((c) => (
                    <option key={c.id} value={`saved:${c.id}`}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t("sameCaseGroup")}>
                {allCases().map((c) => (
                  <option key={c.id} value={`case:${c.id}`}>
                    {t("sameParts")} {c.name}
                  </option>
                ))}
              </optgroup>
            </select>
            <div className="compare-view">
              <CaseView
                caseProfile={side.c}
                slots={getSlots(side.c)}
                fans={side.setup.fans}
                gpu={side.setup.gpu}
                cooler={side.setup.cooler}
                looks={side.setup.looks}
                build={side.setup.build}
              />
            </div>
            <Figures mine={side.result} other={sides[1 - i].result} problems={side.problems} />
            {side.aioReplaced && <p className="note">{t("aioReplaced")}</p>}
            <dl className="spec-list">
              {partsList(side.setup, side.c, t).map((r, k) => (
                <div className="spec-row wrap" key={k}>
                  <dt>{t(r.label)}</dt>
                  <dd>{r.value}</dd>
                </div>
              ))}
            </dl>
            <div className="modal-actions">
              <button className="btn" onClick={() => onOpen(side.setup)}>
                {t("open")}
              </button>
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

/** Key figures; the better value of the two builds is highlighted. */
function Figures({ mine, other, problems }: { mine: ThermalResult; other: ThermalResult; problems: number }) {
  const t = useT();
  const ready = mine.missing.length === 0;
  const both = ready && other.missing.length === 0;
  const lower = (a: number, b: number) => both && Math.round(a) < Math.round(b);
  const figure = (label: string, value: string, better: boolean) => (
    <div className={"figure" + (better ? " better" : "")}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
  return (
    <div className="figures">
      {ready && (
        <>
          {figure(t("airflowScore"), `${mine.score} · ${t(scoreLabel(mine.score))}`, both && mine.score > other.score)}
          {figure(t("caseAir"), `≈ ${Math.round(mine.caseAir)} °C`, lower(mine.caseAir, other.caseAir))}
          {figure("GPU", `≈ ${Math.round(mine.gpu)} °C`, lower(mine.gpu, other.gpu))}
          {figure("CPU", `≈ ${Math.round(mine.cpu)} °C`, lower(mine.cpu, other.cpu))}
        </>
      )}
      {figure(t("noise"), `≈ ${Math.round(mine.noise)} dBA`, Math.round(mine.noise) < Math.round(other.noise))}
      <div className="figure">
        <span className="stat-label">{t("buildCheck")}</span>
        <span className={"stat-value " + (problems ? "fit-incompatible" : "fit-compatible")}>{problems ? t("problems").replace("{n}", String(problems)) : t("fitsAll")}</span>
      </div>
      {!ready && <p className="note">{t("thermalMissing")}</p>}
    </div>
  );
}

// ---------- The same parts in every case ----------

function Ranking({ current, settings, onOpen }: Props) {
  const t = useT();
  const [mode, setMode] = useState<"factory" | "suggested">("factory");
  const ready = !!current.gpu.modelId && !!current.build.cpuId;
  const rows = useMemo(() => (ready ? rankCases(current, mode, settings.calibration) : []), [ready, current, mode, settings.calibration]);
  if (!ready) return <p className="muted">{t("rankNeeds")}</p>;

  return (
    <>
      <p className="muted">{t("rankText")}</p>
      <div className="rank-mode">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "factory", label: t("rankFactory") },
            { value: "suggested", label: t("rankSuggested") },
          ]}
        />
      </div>
      <table className="result-table rank">
        <thead>
          <tr>
            <th>#</th>
            <th>{t("partCase")}</th>
            <th>{t("airflowScore")}</th>
            <th>GPU</th>
            <th>CPU</th>
            <th>dBA</th>
            <th>{t("fanCount")}</th>
            <th>{t("buildCheck")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r: RankRow, i) => (
            <tr key={r.caseProfile.id} className={(r.caseProfile.id === current.caseId ? "mine" : "") + (r.problems ? " bad" : "")}>
              <td className="muted">{i + 1}</td>
              <td>
                <strong>{r.caseProfile.name}</strong>
                {r.aioReplaced && <div className="muted">{t("aioReplaced")}</div>}
              </td>
              <td>
                <span className="score-line">
                  <b>{r.result.score}</b>
                  <span className="score-bar">
                    <i style={{ width: `${r.result.score}%` }} className={scoreLabel(r.result.score)} />
                  </span>
                </span>
              </td>
              <td>{Math.round(r.result.gpu)}°</td>
              <td>{Math.round(r.result.cpu)}°</td>
              <td>{Math.round(r.result.noise)}</td>
              <td>{r.setup.fans.length}</td>
              <td className={r.problems ? "fit-incompatible" : "fit-compatible"}>{r.problems ? t("problems").replace("{n}", String(r.problems)) : t("fitsAll")}</td>
              <td>
                <button className="btn small" onClick={() => onOpen(r.setup)}>
                  {t("open")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
