import { useEffect, useMemo, useRef, useState } from "react";
import type { CaseProfile } from "../types";
import { partsList, partsText, totalPower } from "../lib/parts";
import { recommendedPsu, type ThermalResult } from "../lib/thermal";
import { WEB_URL, encodeSetup } from "../lib/share";
import type { Setup } from "../lib/configs";
import type { Scene3DInput } from "../lib/scene3d";
import { canSaveFiles, savePng } from "../lib/storage";
import { useT } from "../lib/i18n";
import { Modal } from "./Modal";

interface Props {
  setup: Setup;
  caseProfile: CaseProfile;
  thermal: ThermalResult;
  model: Scene3DInput;
  onClose: () => void;
}

/** Parts list of the build, and ways to share it: text, picture, link or code. */
export function PartsDialog({ setup, caseProfile, thermal, model, onClose }: Props) {
  const t = useT();
  const rows = useMemo(() => partsList(setup, caseProfile, t), [setup, caseProfile, t]);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("");
  const [picture, setPicture] = useState<{ canvas: HTMLCanvasElement; url: string } | null>(null);
  const [fallback, setFallback] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    encodeSetup(setup, caseProfile).then(setCode, () => {});
  }, [setup, caseProfile]);

  const psu = recommendedPsu(rows.find((r) => r.label === "gpuTitle")?.watts ?? null, rows.find((r) => r.label === "processor")?.watts ?? null);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFallback("");
      setStatus(t("copied"));
    } catch {
      // Show the text, selected, so it can be copied by hand.
      setFallback(text);
      setStatus(t("copyFailed"));
      setTimeout(() => area.current?.select(), 0);
    }
  }

  async function makePicture() {
    try {
      const { renderBuildImage } = await import("../lib/buildImage");
      const ready = thermal.missing.length === 0;
      const canvas = renderBuildImage(model, {
        title: caseProfile.name,
        subtitle: `${t("totalPower")}: ≈ ${totalPower(rows)} W`,
        rows: rows.slice(1).map((r) => [t(r.label), r.value]),
        figures: [
          ...(ready
            ? ([
                [t("airflowScore"), `${thermal.score}/100`],
                ["GPU ≈", `${Math.round(thermal.gpu)} °C`],
                ["CPU ≈", `${Math.round(thermal.cpu)} °C`],
              ] as [string, string][])
            : []),
          [`${t("noise")} ≈`, `${Math.round(thermal.noise)} dBA`],
        ],
      });
      setPicture({ canvas, url: canvas.toDataURL("image/png") });
      setStatus("");
    } catch {
      setStatus(t("view3dError"));
    }
  }

  async function save() {
    if (!picture) return;
    try {
      if (await savePng(`${caseProfile.id}-build.png`, picture.canvas)) setStatus(t("saved"));
    } catch {
      setStatus(t("exportFailed"));
    }
  }

  return (
    <Modal title={t("partsTitle")} onClose={onClose} wide>
      <dl className="spec-list parts-list">
        {rows.map((r, i) => (
          <div className="spec-row wrap" key={i}>
            <dt>{t(r.label)}</dt>
            <dd>
              {r.value}
              {r.watts ? <span className="muted"> · {r.watts} W</span> : null}
            </dd>
          </div>
        ))}
        <div className="spec-row total">
          <dt>{t("totalPower")}</dt>
          <dd>≈ {totalPower(rows)} W</dd>
        </div>
        {psu && (
          <div className="spec-row">
            <dt>{t("recommendedPsu")}</dt>
            <dd>{psu} W</dd>
          </div>
        )}
      </dl>

      <div className="share-actions">
        <button className="btn" onClick={() => copy(partsText(rows, thermal, t))}>
          {t("copyText")}
        </button>
        <button className="btn" onClick={makePicture}>
          {t("makeImage")}
        </button>
        <button className="btn" disabled={!code} onClick={() => copy(`${WEB_URL}#${code}`)}>
          {t("copyLink")}
        </button>
        <button className="btn" disabled={!code} onClick={() => copy(code)}>
          {t("copyCode")}
        </button>
        <span className="muted" role="status">
          {status}
        </span>
      </div>
      {fallback && <textarea ref={area} className="share-text" readOnly value={fallback} rows={5} />}
      <p className="note">{t("shareNote")}</p>

      {picture && (
        <div className="picture">
          <img src={picture.url} alt={caseProfile.name} />
          <div className="share-actions">
            {canSaveFiles && (
              <button className="btn primary" onClick={save}>
                {t("saveImage")}
              </button>
            )}
            <span className="muted">{t("imageHint")}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}
