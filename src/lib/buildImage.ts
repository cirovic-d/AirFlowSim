import { buildCaseModel, disposeModel, type Scene3DInput } from "./scene3d";
import { createStudio, startPosition, withBackground } from "./studio3d";

export interface ImageText {
  title: string;
  subtitle: string;
  rows: [string, string][];
  /** Big figures along the bottom: label and value. */
  figures: [string, string][];
}

const W = 1600;
const H = 900;
const PANEL = 640;

/** A picture of the whole build: the 3D model with the parts list next to it. */
export function renderBuildImage(input: Scene3DInput, text: ImageText): HTMLCanvasElement {
  const { depth, width, height } = input.caseProfile.dimensionsMm;
  const size = Math.max(depth, height, width);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#16171b";
  ctx.fillRect(0, 0, W, H);

  // Without WebGL the picture still has the list, just no model.
  try {
    const studio = createStudio(size, height, "high");
    const model = buildCaseModel(input);
    studio.scene.add(model.group);
    studio.renderer.setPixelRatio(1);
    studio.renderer.setSize(W - PANEL, H, false);
    studio.renderer.shadowMap.needsUpdate = true;
    studio.camera.aspect = (W - PANEL) / H;
    studio.camera.position.set(...startPosition(size));
    studio.camera.lookAt(0, 0, 0);
    studio.camera.updateProjectionMatrix();
    studio.renderer.render(studio.scene, studio.camera);
    ctx.drawImage(withBackground(studio.renderer.domElement), 0, 0);
    disposeModel(model.group);
    studio.dispose();
  } catch {
    // keep going
  }

  const font = (size: number, weight = 400) => `${weight} ${size}px "Segoe UI Variable", "Segoe UI", Inter, system-ui, sans-serif`;
  const x = W - PANEL + 44;
  const inner = PANEL - 88;
  let y = 84;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#f1f2f4";
  ctx.font = font(34, 600);
  y = wrap(ctx, text.title, x, y, inner, 42) + 34;
  ctx.fillStyle = "#8b8e97";
  ctx.font = font(18);
  ctx.fillText(text.subtitle, x, y);
  y += 26;

  for (const [label, value] of text.rows) {
    y += 14;
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    ctx.fillRect(x, y, inner, 1);
    y += 24;
    ctx.fillStyle = "#8b8e97";
    ctx.font = font(15);
    ctx.fillText(label, x, y);
    ctx.fillStyle = "#e8e9ec";
    ctx.font = font(17, 500);
    y = wrap(ctx, value, x + 170, y, inner - 170, 22);
    if (y > H - 190) break; // leave room for the figures
  }

  const col = inner / Math.max(1, text.figures.length);
  text.figures.forEach(([label, value], i) => {
    ctx.fillStyle = "#8b8e97";
    ctx.font = font(15);
    ctx.fillText(label, x + col * i, H - 104);
    ctx.fillStyle = "#3ad0f0";
    ctx.font = font(30, 600);
    ctx.fillText(value, x + col * i, H - 66);
  });
  ctx.fillStyle = "#5d606a";
  ctx.font = font(14);
  ctx.fillText("PC Airflow Simulator", x, H - 26);
  return canvas;
}

/** Draws text over several lines and returns the last baseline. */
function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, line: number): number {
  let current = "";
  for (const word of text.split(" ")) {
    const next = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(next).width > width) {
      ctx.fillText(current, x, y);
      y += line;
      current = word;
    } else current = next;
  }
  ctx.fillText(current, x, y);
  return y;
}
