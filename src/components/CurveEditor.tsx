import { useRef, useState, type PointerEvent } from "react";
import { sanitizeCurve, type CurvePoint } from "../lib/build";
import { useT } from "../lib/i18n";

const W = 236;
const H = 130;
const L = 32; // room for the % labels
const R = 14;
const B = 16; // room for the °C labels
const T0 = 20;
const T1 = 100;

const toX = (t: number) => L + ((t - T0) / (T1 - T0)) * (W - L - R);
const toY = (pct: number) => 6 + (1 - pct / 100) * (H - B - 6);

interface Props {
  curve: CurvePoint[];
  onChange: (curve: CurvePoint[]) => void;
  /** Where the fans are on the curve right now. */
  now: { t: number; pct: number } | null;
}

/** Fan curve with four points to drag (or move with the arrow keys). */
export function CurveEditor({ curve, onChange, now }: Props) {
  const t = useT();
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<number | null>(null);

  function move(i: number, point: CurvePoint) {
    // Stay between the neighbours, so the curve only goes up.
    const prev = curve[i - 1] ?? { t: T0 - 1, pct: 20 };
    const next = curve[i + 1] ?? { t: T1 + 1, pct: 100 };
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
    const moved = { t: clamp(point.t, prev.t + 1, next.t - 1), pct: clamp(point.pct, prev.pct, next.pct) };
    onChange(sanitizeCurve(curve.map((p, k) => (k === i ? moved : p))));
  }

  function onPointerMove(e: PointerEvent) {
    if (drag === null || !svg.current) return;
    const box = svg.current.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    const y = ((e.clientY - box.top) / box.height) * H;
    move(drag, { t: T0 + ((x - L) / (W - L - R)) * (T1 - T0), pct: (1 - (y - 6) / (H - B - 6)) * 100 });
  }

  const line = [{ t: T0, pct: curve[0].pct }, ...curve, { t: T1, pct: curve[curve.length - 1].pct }];
  const path = line.map((p, i) => `${i ? "L" : "M"}${toX(p.t)} ${toY(p.pct)}`).join("");

  return (
    <svg ref={svg} className="curve" viewBox={`0 0 ${W} ${H}`} onPointerMove={onPointerMove} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <path className="curve-grid" d={`M${L} ${toY(v)}H${W - R}`} />
          <text x={L - 5} y={toY(v) + 3} textAnchor="end">
            {v}%
          </text>
        </g>
      ))}
      {[20, 40, 60, 80, 100].map((v) => (
        <g key={v}>
          <path className="curve-grid" d={`M${toX(v)} 6V${H - B}`} />
          <text x={toX(v)} y={H - 4} textAnchor="middle">
            {v}°
          </text>
        </g>
      ))}
      <path className="curve-area" d={`${path}V${H - B}H${L}Z`} />
      <path className="curve-line" d={path} />
      {now && <circle className="curve-now" cx={toX(Math.min(T1, Math.max(T0, now.t)))} cy={toY(now.pct)} r="4" />}
      {curve.map((p, i) => (
        <circle
          key={i}
          className="curve-point"
          cx={toX(p.t)}
          cy={toY(p.pct)}
          r="6"
          tabIndex={0}
          role="slider"
          aria-label={`${t("fanCurve")} ${i + 1}`}
          aria-valuenow={p.pct}
          aria-valuetext={`${p.t} °C, ${p.pct} %`}
          onPointerDown={(e) => {
            svg.current?.setPointerCapture(e.pointerId);
            setDrag(i);
          }}
          onKeyDown={(e) => {
            const step = { ArrowUp: [0, 5], ArrowDown: [0, -5], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
            if (!step) return;
            e.preventDefault();
            move(i, { t: p.t + step[0], pct: p.pct + step[1] });
          }}
        >
          <title>{`${p.t} °C → ${p.pct}%`}</title>
        </circle>
      ))}
    </svg>
  );
}
