import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** Renderer, lights, reflections and floor shared by the 3D view and the build image. */
export function createStudio(size: number, height: number, quality: "high" | "low") {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = quality === "high";
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // only redrawn when the model changes

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.03);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.8;
  room.dispose();
  pmrem.dispose();

  const key = new THREE.DirectionalLight("#fff6ea", 2.4);
  key.position.set(size * 0.9, size * 1.5, size * 1.7);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 4;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 1.2;
  const cam = key.shadow.camera;
  cam.left = cam.bottom = -size;
  cam.right = cam.top = size;
  cam.near = 10;
  cam.far = size * 5;
  scene.add(key);
  const rim = new THREE.DirectionalLight("#a9c8ff", 1.3);
  rim.position.set(-size * 1.4, size * 0.6, -size);
  scene.add(rim);
  // Soft light from the glass side, so the inside isn't lost behind solid panels.
  const inside = new THREE.DirectionalLight("#ffffff", 1.2);
  inside.position.set(size * 0.2, size * 0.1, size * 2);
  scene.add(inside);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(size * 6, size * 6), new THREE.ShadowMaterial({ opacity: 0.4 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -height / 2 - 12;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(32, 1, 10, 10000);
  return {
    renderer,
    scene,
    camera,
    dispose() {
      floor.geometry.dispose();
      floor.material.dispose();
      env.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

export type Studio = ReturnType<typeof createStudio>;

/** The default view: from the front corner, looking in through the glass. */
export function startPosition(size: number): [number, number, number] {
  return [size * 1.2, size * 0.5, size * 2.15];
}

/** The 3D canvas is see-through; a picture needs the app's dark background. */
export function withBackground(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 0, canvas.width / 2, canvas.height / 2, canvas.width * 0.65);
  g.addColorStop(0, "#23252c");
  g.addColorStop(1, "#121317");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  return canvas;
}
