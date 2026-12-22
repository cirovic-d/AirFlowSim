import { useEffect, type ReactNode } from "react";
import { useT } from "../lib/i18n";

/** Centered dialog. Escape, the × button or a click outside closes it. */
export function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className={"modal" + (wide ? " wide" : "")} role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-title">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t("close")} title={t("close")}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
