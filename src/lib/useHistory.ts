import { useCallback, useState } from "react";

interface History<T> {
  past: T[];
  present: T;
  future: T[];
  /** Name and time of the last change, to merge slider drags into one step. */
  key: string;
  at: number;
}

const LIMIT = 100;
const MERGE_MS = 800;

/** State with undo and redo. Quick changes with the same key count as one step. */
export function useHistory<T>(initial: () => T) {
  const [h, setH] = useState<History<T>>(() => ({ past: [], present: initial(), future: [], key: "", at: 0 }));

  const update = useCallback((key: string, change: (prev: T) => T) => {
    const now = Date.now();
    setH((prev) => {
      const present = change(prev.present);
      if (present === prev.present) return prev;
      const merge = key !== "" && key === prev.key && now - prev.at < MERGE_MS;
      return { past: merge ? prev.past : [...prev.past, prev.present].slice(-LIMIT), present, future: [], key, at: now };
    });
  }, []);

  const undo = useCallback(() => {
    setH((prev) =>
      prev.past.length === 0
        ? prev
        : { past: prev.past.slice(0, -1), present: prev.past[prev.past.length - 1], future: [prev.present, ...prev.future], key: "", at: 0 },
    );
  }, []);

  const redo = useCallback(() => {
    setH((prev) =>
      prev.future.length === 0
        ? prev
        : { past: [...prev.past, prev.present], present: prev.future[0], future: prev.future.slice(1), key: "", at: 0 },
    );
  }, []);

  return { state: h.present, update, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0 };
}
