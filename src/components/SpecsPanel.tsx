import type { CaseProfile, MountPosition } from "../types";
import { useT, type TKey } from "../lib/i18n";
import { isCustomCase } from "../data/cases";
import { externalLinkProps } from "../lib/updates";
import type { Check } from "../lib/compat";

const POSITIONS: MountPosition[] = ["front", "top", "side", "bottom", "rear"];

export function SpecsPanel({ caseProfile: c, checks }: { caseProfile: CaseProfile; checks: Check[] }) {
  const t = useT();

  return (
    <section className="specs">
      <h2>{t("buildCheck")}</h2>
      <ul className="check-list">
        {checks.map((ch) => (
          <li key={ch.id}>
            <div>
              <span>{t(("check_" + ch.id) as TKey)}</span>
              <span className="muted">
                {ch.detail}
                {ch.noteKey && ` · ${t(ch.noteKey).replace("{max}", String(c.motherboards?.eatxMaxWidth ?? ""))}`}
              </span>
            </div>
            <strong className={ch.fit === "unknown" ? "fit-check" : "fit-" + ch.fit}>{t(ch.fit === "unknown" ? "checkIt" : ch.fit)}</strong>
          </li>
        ))}
      </ul>

      <h2 className="section-gap">{t("caseSpecs")}</h2>
      {isCustomCase(c) && <p className="note">{t("customCaseNote")}</p>}

      <dl className="spec-list">
        <Row label={t("gpuMax")} value={`${c.clearanceMm.gpuMaxLength} mm`} />
        <Row label={t("cpuMax")} value={`${c.clearanceMm.cpuCoolerMaxHeight} mm`} />
        {c.clearanceMm.psuMaxLength && <Row label={t("psuMax")} value={`${c.clearanceMm.psuMaxLength} mm`} />}
        {c.motherboards && <Row label={t("motherboard")} value={c.motherboards.formats.join(", ")} wrap />}
      </dl>

      <h3>{t("fanMounts")}</h3>
      <dl className="spec-list">
        {POSITIONS.filter((p) => c.fanMounts[p]).map((p) => (
          <Row key={p} label={t(p)} value={`${c.fanMounts[p]!.max120}×`} />
        ))}
      </dl>
      <p className="note">{t("layoutNote")}</p>
      {c.shroud?.note && <p className="note">{c.shroud.note}</p>}

      <h3>{t("radiators")}</h3>
      {Object.keys(c.radiatorMounts).length === 0 && <p className="note">{t("none")}</p>}
      <dl className="spec-list">
        {POSITIONS.filter((p) => c.radiatorMounts[p]).map((p) => (
          <Row key={p} label={t(p)} value={c.radiatorMounts[p]!.join(" / ") + " mm"} wrap />
        ))}
      </dl>
      {c.radiatorNotes && <p className="note">{c.radiatorNotes}</p>}

      <h3>{t("factoryFans")}</h3>
      {c.factoryFans.length === 0 && <p className="note">{t("none")}</p>}
      <ul className="fan-list">
        {c.factoryFans.map((f) => (
          <li key={f.position}>
            <i className={"dot " + f.direction} />
            <span>
              {f.count}× {t(f.position)}
            </span>
            <span className="muted">
              {t(f.direction)}
              {!f.directionVerified && (
                <span className="assumed" title={t("directionUnverified")}>
                  *
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>

      {c.sources.length > 0 && (
        <>
          <h3>{t("sources")}</h3>
          <ul className="sources">
            {c.sources.map((url) => (
              <li key={url}>
                <a {...externalLinkProps(url)}>
                  {new URL(url).hostname.replace("www.", "")}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Row({ label, value, wrap }: { label: string; value: string; wrap?: boolean }) {
  return (
    <div className={"spec-row" + (wrap ? " wrap" : "")}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
