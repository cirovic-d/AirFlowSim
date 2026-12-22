import { useT, type TKey } from "../lib/i18n";
import { Modal } from "./Modal";

const KEYS: [string, TKey][] = [
  ["Ctrl + Z / Ctrl + Y", "keyUndo"],
  ["Ctrl + S", "keySave"],
  ["Space", "keyPlay"],
  ["V", "keyView"],
  ["H", "keyHeat"],
  ["P", "keySnap"],
  ["1 – 5", "keyTabs"],
  ["?", "keyHelp"],
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t("shortcuts")} onClose={onClose}>
      <dl className="spec-list">
        {KEYS.map(([key, label]) => (
          <div className="spec-row" key={key}>
            <dt>{t(label)}</dt>
            <dd>
              <kbd>{key}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
