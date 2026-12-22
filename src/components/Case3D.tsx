import { useEffect, useRef, useState, type RefObject } from "react";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FlowScene } from "../lib/airflow";
import { Air3D } from "../lib/air3d";
import { buildCaseModel, disposeModel, type CaseModel, type Scene3DInput } from "../lib/scene3d";
import { createStudio, startPosition, withBackground, type Studio } from "../lib/studio3d";
import { useT } from "../lib/i18n";
import { Toggle } from "./Controls";

interface Props extends Scene3DInput {
  /** False while another screen is shown: stops drawing. */
  active: boolean;
  flow: FlowScene;
  playing: boolean;
  /** Animation speed of the air, 0–1 (the bar under the view). */
  fanSpeed: number;
  animationSpeed: number;
  maxParticles: number;
  quality: "high" | "low";
  /** Filled with a function that returns the current view as a picture. */
  snapshot: RefObject<(() => HTMLCanvasElement) | null>;
}

interface View {
  studio: Studio;
  controls: OrbitControls;
  model: CaseModel | null;
  air: Air3D;
}

const MAX_3D_PARTICLES = 520;

/** Rotatable 3D model of the case with the airflow inside it. */
export default function Case3D(props: Props) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [showAir, setShowAir] = useState(true);
  const { caseProfile, slots, fans, gpu, cooler, looks, build, colors, active, flow, playing, fanSpeed, animationSpeed, maxParticles, quality, snapshot } = props;
  const { depth, width, height } = caseProfile.dimensionsMm;
  const size = Math.max(depth, height, width);

  function resetCamera(v: View) {
    v.studio.camera.position.set(...startPosition(size));
    v.controls.target.set(0, 0, 0);
    v.controls.update();
  }

  // Renderer, camera and lights: once (again only when the quality changes).
  useEffect(() => {
    const el = host.current!;
    let studio: Studio;
    try {
      studio = createStudio(size, height, quality);
    } catch {
      setFailed(true);
      return;
    }
    const { renderer, camera, scene } = studio;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === "high" ? 2 : 1));
    el.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = size * 0.55;
    controls.maxDistance = size * 4;
    controls.autoRotateSpeed = 1.2;

    const air = new Air3D(MAX_3D_PARTICLES);
    scene.add(air.points);
    const v: View = { studio, controls, model: null, air };
    view.current = v;
    resetCamera(v);

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    snapshot.current = () => {
      renderer.render(scene, camera);
      return withBackground(renderer.domElement);
    };

    return () => {
      snapshot.current = null;
      observer.disconnect();
      controls.dispose();
      air.dispose();
      if (v.model) disposeModel(v.model.group);
      studio.dispose();
      view.current = null;
    };
    // The case can't change while this view is mounted (the simulator remounts).
  }, [quality]);

  // Rebuild the model when the setup or the colors change.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (v.model) {
      v.studio.scene.remove(v.model.group);
      disposeModel(v.model.group);
    }
    v.model = buildCaseModel({ caseProfile, slots, fans, gpu, cooler, looks, build, colors });
    v.studio.scene.add(v.model.group);
    v.studio.renderer.shadowMap.needsUpdate = true;
  }, [caseProfile, slots, fans, gpu, cooler, looks, build, colors, quality]);

  useEffect(() => {
    view.current?.air.setScene(flow);
  }, [flow, quality]);

  useEffect(() => {
    view.current?.air.setLook(colors, fanSpeed, animationSpeed, quality === "high" ? maxParticles : maxParticles * 0.5);
  }, [colors, fanSpeed, animationSpeed, maxParticles, quality]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.controls.autoRotate = autoRotate;
    v.air.points.visible = showAir;
  }, [autoRotate, showAir, quality]);

  // Draw only while visible.
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const v = view.current;
      if (v) {
        const dt = Math.min(0.05, (now - last) / 1000);
        const { renderer, scene, camera } = v.studio;
        v.controls.update();
        if (playing) {
          v.model?.animate(dt * (0.25 + 0.75 * fanSpeed) * animationSpeed);
          if (showAir) v.air.update(dt, camera, renderer.domElement.height);
        }
        renderer.render(scene, camera);
      }
      last = now;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [active, playing, showAir, fanSpeed, animationSpeed]);

  if (failed) return <p className="view-msg muted">{t("view3dError")}</p>;

  return (
    <div className="view3d" ref={host}>
      <div className="view3d-controls">
        <span className="muted">{t("air3d")}</span>
        <Toggle value={showAir} onChange={setShowAir} label={t("air3d")} />
        <span className="muted">{t("autoRotate")}</span>
        <Toggle value={autoRotate} onChange={setAutoRotate} label={t("autoRotate")} />
        <button type="button" className="btn small" onClick={() => view.current && resetCamera(view.current)}>
          {t("resetView")}
        </button>
      </div>
    </div>
  );
}
