import { useEffect, useMemo, useRef, useState } from "react";
import type { FlowScene } from "../lib/airflow";
import { HEAT_CELL, HEAT_GRADIENT, computeHeatMap, heatColor } from "../lib/heatmap";
import { VIEW_PAD as PAD } from "../lib/layout";
import type { ThermalResult } from "../lib/thermal";
import { useT } from "../lib/i18n";

/** Colored air temperature over the case drawing, with a scale. Hover shows the value at a point. */
export function HeatMapView({ scene, thermal, ambient }: { scene: FlowScene; thermal: ThermalResult; ambient: number }) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ left: number; top: number; temp: number } | null>(null);
  const map = useMemo(() => computeHeatMap(scene, thermal, ambient), [scene, thermal, ambient]);
  const { depth, height } = scene.caseProfile.dimensionsMm;
  // At least 10 °C of range, so a well cooled case doesn't look as hot as a bad one.
  const range = Math.max(10, map.max - map.min);

  useEffect(() => {
    const canvas = canvasRef.current!;
    canvas.width = map.cols;
    canvas.height = map.rows;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(map.cols, map.rows);
    map.temps.forEach((temp, i) => {
      if (Number.isNaN(temp)) return;
      const [r, g, b] = heatColor((temp - map.min) / range);
      image.data.set([r, g, b, 150], i * 4);
    });
    ctx.putImageData(image, 0, 0);
  }, [map, range]);

  // Position of the case inside the view, in % of the drawing (same viewBox as the SVG).
  const vw = depth + PAD * 2;
  const vh = height + PAD * 2;

  return (
    <>
      <div className="heat-wrap">
        <svg viewBox={`0 0 ${vw} ${vh}`} preserveAspectRatio="xMidYMid meet">
          <foreignObject x={PAD} y={PAD} width={map.cols * HEAT_CELL} height={map.rows * HEAT_CELL}>
            <canvas
              ref={canvasRef}
              className="heat-canvas"
              onMouseMove={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                const c = Math.floor(((e.clientX - box.left) / box.width) * map.cols);
                const r = Math.floor(((e.clientY - box.top) / box.height) * map.rows);
                const temp = map.temps[r * map.cols + c];
                setHover(temp === undefined || Number.isNaN(temp) ? null : { left: e.clientX, top: e.clientY, temp });
              }}
              onMouseLeave={() => setHover(null)}
            />
          </foreignObject>
        </svg>
      </div>
      <div className="heat-scale" title={t("heatmapNote")}>
        <span>{Math.round(map.min)} °C</span>
        <i style={{ background: HEAT_GRADIENT }} />
        <span>{Math.round(map.min + range)} °C</span>
      </div>
      {hover && (
        <div className="heat-tip" style={{ left: hover.left + 14, top: hover.top + 14 }}>
          ≈ {Math.round(hover.temp)} °C
        </div>
      )}
    </>
  );
}
