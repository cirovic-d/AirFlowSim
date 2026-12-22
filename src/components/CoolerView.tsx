import type { CpuCooler, Slot } from "../types";
import { FAN, FAN_THICK, INWARD, SOCKET } from "../lib/layout";
import { findTower } from "../data/coolers";
import { useT } from "../lib/i18n";
import { Arrow, EdgeFanShape, FaceFanShape } from "./FanShapes";

const RAD_THICK = 27;
const CX = SOCKET.x + SOCKET.size / 2;
const CY = SOCKET.y + SOCKET.size / 2;

interface Props {
  cooler: CpuCooler;
  radSlots: Slot[];
  coolerId?: string;
  onToggleTower: () => void;
}

export function CoolerView({ cooler, radSlots, coolerId, onToggleTower }: Props) {
  if (cooler.type === "tower") return <Tower direction={cooler.direction} coolerId={coolerId} onToggle={onToggleTower} />;
  if (cooler.type === "wraith") return <Wraith />;
  return <Pump radSlots={radSlots} />;
}

/** Tower cooler: one or two fin stacks on the socket with one or two fans, as on the picked model. */
function Tower({ direction, coolerId, onToggle }: { direction: "rear" | "front"; coolerId?: string; onToggle: () => void }) {
  const t = useT();
  const model = findTower(coolerId);
  const twin = model?.towers === 2;
  const depth = twin ? 42 : 50; // of one fin stack, rear to front
  const stacks = twin ? [CX - 12.5 - depth / 2, CX + 12.5 + depth / 2] : [CX];
  const front = twin ? CX + 12.5 + depth : CX + depth / 2; // front face of the fins
  const back = twin ? CX - 12.5 - depth : CX - depth / 2;
  const twoFans = model?.fans === 2;
  // Center lines of the fans: in front, and between the stacks or behind them.
  const fans = twin ? (twoFans ? [CX, front + FAN_THICK / 2] : [CX]) : twoFans ? [front + FAN_THICK / 2, back - FAN_THICK / 2] : [front + FAN_THICK / 2];
  const left = Math.min(back, ...fans.map((x) => x - FAN_THICK / 2));
  const right = Math.max(front, ...fans.map((x) => x + FAN_THICK / 2));
  const label = `${t("towerCooler")}: ${t(direction === "rear" ? "towardRear" : "towardFront")} – ${t("clickToToggle")}`;

  return (
    <g className="cpu-cooler" onClick={onToggle} role="button" aria-label={label}>
      <title>{label}</title>
      {/* Heat pipe ends sticking out of the top of the fin stack */}
      {stacks.map((x) => (
        <g key={x}>
          {[-15, -5, 5, 15].map((d) => (
            <rect key={d} className="heatpipe" x={x + d - 2.5} y={CY - 81} width="5" height="8" rx="2.5" />
          ))}
          <rect className="heatsink" x={x - depth / 2} y={CY - 75} width={depth} height="150" rx="3" />
          <rect className="fins-h" x={x - depth / 2} y={CY - 75} width={depth} height="150" rx="3" />
          <rect className="cooler-cap" x={x - depth / 2 - 1} y={CY - 77} width={depth + 2} height="6" rx="2" />
        </g>
      ))}
      {fans.map((x) => (
        <EdgeFanShape key={x} cx={x} cy={CY} vertical thick={FAN_THICK} />
      ))}
      {direction === "rear" ? (
        <Arrow x1={left - 6} y1={CY} x2={left - 32} y2={CY} />
      ) : (
        <Arrow x1={right + 6} y1={CY} x2={right + 34} y2={CY} />
      )}
    </g>
  );
}

/** AMD Wraith-style stock cooler: a compact fan facing the glass panel. */
function Wraith() {
  return (
    <g className="cpu-cooler static">
      <rect className="heatsink" x={CX - 46} y={CY - 46} width="92" height="92" rx="14" />
      <FaceFanShape cx={CX} cy={CY} size={84} />
    </g>
  );
}

/** AIO pump block on the socket with two tubes to the radiator. */
function Pump({ radSlots }: { radSlots: Slot[] }) {
  if (radSlots.length === 0) return null;
  const first = radSlots[0];
  const [ix, iy] = INWARD[first.position];

  // Point on the radiator's inner face, near its rear/top end, where the tubes connect.
  const offset = FAN_THICK / 2 + RAD_THICK;
  const tx = first.cx + ix * offset;
  const ty = first.cy + iy * offset;

  return (
    <g className="cpu-cooler static">
      {[-8, 8].map((d) => (
        <path
          key={d}
          className="tube"
          d={
            iy !== 0
              ? `M${CX + d} ${CY - 18} C ${CX + d} ${ty + 40}, ${tx + d} ${ty + 40}, ${tx + d} ${ty}`
              : `M${CX + 18} ${CY + d} C ${tx - 60} ${CY + d}, ${tx - 40} ${ty + d}, ${tx} ${ty + d}`
          }
        />
      ))}
      <rect className="pump" x={CX - 26} y={CY - 26} width="52" height="52" rx="10" />
      <circle className="pump-ring" cx={CX} cy={CY} r="20" />
      <circle className="pump-cap" cx={CX} cy={CY} r="14" />
    </g>
  );
}

/** Radiator body (240 or 360 mm), on the inner side of its fans. */
export function RadiatorView({ slots }: { slots: Slot[] }) {
  if (slots.length === 0) return null;

  // Side panel (Antec C3): the fans face the viewer, so the radiator sits right behind them.
  if (slots[0].position === "side") {
    const top = Math.min(...slots.map((s) => s.cy)) - FAN / 2 - 6;
    return (
      <g className="radiator">
        <rect x={slots[0].cx - FAN / 2 - 6} y={top} width={FAN + 12} height={FAN * slots.length + 12} rx="3" fill="url(#fins-h)" />
        <rect className="rad-tank" x={slots[0].cx - FAN / 2 - 6} y={top} width={FAN + 12} height="12" rx="3" />
        <rect className="rad-tank" x={slots[0].cx - FAN / 2 - 6} y={top + FAN * slots.length} width={FAN + 12} height="12" rx="3" />
      </g>
    );
  }

  const [ix, iy] = INWARD[slots[0].position];
  const offset = FAN_THICK / 2 + RAD_THICK / 2;
  const xs = slots.map((s) => s.cx + ix * offset);
  const ys = slots.map((s) => s.cy + iy * offset);
  const vertical = ix !== 0;

  const x = vertical ? xs[0] - RAD_THICK / 2 : Math.min(...xs) - FAN / 2 - 12;
  const y = vertical ? Math.min(...ys) - FAN / 2 - 12 : ys[0] - RAD_THICK / 2;
  const length = FAN * slots.length + 24;
  const w = vertical ? RAD_THICK : length;
  const h = vertical ? length : RAD_THICK;

  return (
    <g className="radiator">
      <rect x={x} y={y} width={w} height={h} rx="3" fill={vertical ? "url(#fins-h)" : "url(#fins)"} />
      {/* End tanks */}
      <rect className="rad-tank" x={x} y={y} width={vertical ? w : 12} height={vertical ? 12 : h} rx="3" />
      <rect className="rad-tank" x={vertical ? x : x + w - 12} y={vertical ? y + h - 12 : y} width={vertical ? w : 12} height={vertical ? 12 : h} rx="3" />
    </g>
  );
}
