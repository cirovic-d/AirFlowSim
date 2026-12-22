import { useMemo, useState } from "react";
import { canSaveFiles, savePng } from "../lib/storage";
import { useT } from "../lib/i18n";
import { Modal } from "./Modal";

/** Shows a picture of the 3D view and saves it as PNG. */
export function SnapshotDialog({ canvas, fileName, onClose }: { canvas: HTMLCanvasElement; fileName: string; onClose: () => void }) {
  const t = useT();
  const url = useMemo(() => canvas.toDataURL("image/png"), [canvas]);
  const [status, setStatus] = useState("");

  async function save() {
    try {
      if (await savePng(fileName, canvas)) setStatus(t("saved"));
    } catch {
      setStatus(t("exportFailed"));
    }
  }

  return (
    <Modal title={t("snapshot")} onClose={onClose} wide>
      <div className="picture">
        <img src={url} alt={t("snapshot")} />
        <div className="share-actions">
          {canSaveFiles && (
            <button className="btn primary" onClick={save}>
              {t("saveImage")}
            </button>
          )}
          <span className="muted" role="status">
            {status || t("imageHint")}
          </span>
        </div>
      </div>
    </Modal>
  );
}
