import * as THREE from "three";
import { AirflowEngine, TRAIL, hexToRgb, type FlowScene } from "./airflow";
import { ORDER } from "./scene3d";

// Airflow in the 3D view. The same visual model as in 2D moves the air; here it
// also has depth, and every particle leaves a soft trail of glowing dots.

export class Air3D {
  readonly points: THREE.Points;
  private engine = new AirflowEngine();
  private position: THREE.BufferAttribute;
  private color: THREE.BufferAttribute;
  private size: THREE.BufferAttribute;
  private intake: number[] = [0, 0, 0];
  private exhaust: number[] = [0, 0, 0];
  private capacity: number;
  private wait = 0;

  constructor(maxParticles: number) {
    this.capacity = maxParticles * TRAIL;
    const geo = new THREE.BufferGeometry();
    const attribute = (n: number) => {
      const a = new THREE.BufferAttribute(new Float32Array(this.capacity * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.position = attribute(3);
    this.color = attribute(4);
    this.size = attribute(1);
    geo.setAttribute("position", this.position);
    geo.setAttribute("tint", this.color);
    geo.setAttribute("size", this.size);
    const material = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec4 tint; attribute float size; uniform float scale; varying vec4 vTint;
        void main() {
          vTint = tint;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / -p.z;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        varying vec4 vTint;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = vTint.a * pow(max(0.0, 1.0 - d), 1.6);
          if (a < 0.004) discard;
          gl_FragColor = vec4(vTint.rgb, a);
        }`,
    });
    this.points = new THREE.Points(geo, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = ORDER.air;
    this.engine.threeD = true;
    this.engine.maxParticles = maxParticles;
  }

  setScene(scene: FlowScene) {
    this.engine.setScene(scene);
    const { depth, width, height } = scene.caseProfile.dimensionsMm;
    // Same centering as the case model.
    this.points.position.set(-depth / 2, height / 2, -width / 2);
    this.points.scale.set(1, -1, 1);
  }

  setLook(colors: { intake: string; exhaust: string }, fanSpeed: number, animationSpeed: number, maxParticles: number) {
    this.intake = hexToRgb(colors.intake).map((v) => v / 255);
    this.exhaust = hexToRgb(colors.exhaust).map((v) => v / 255);
    this.engine.fanSpeed = fanSpeed;
    this.engine.animationSpeed = animationSpeed;
    this.engine.maxParticles = Math.min(this.capacity / TRAIL, maxParticles);
  }

  /** `pixels`: height of the view in device pixels, for the size of the dots. */
  update(dt: number, camera: THREE.PerspectiveCamera, pixels: number) {
    // Fixed steps keep the trails evenly spaced on any screen refresh rate.
    this.wait = Math.min(0.1, this.wait + dt);
    while (this.wait >= 1 / 60) {
      this.wait -= 1 / 60;
      this.engine.step(1 / 60);
    }
    (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = pixels / (2 * Math.tan((camera.fov * Math.PI) / 360));

    const pos = this.position.array as Float32Array;
    const col = this.color.array as Float32Array;
    const siz = this.size.array as Float32Array;
    let n = 0;
    for (const p of this.engine.particles) {
      const life = Math.min(1, p.age / 0.35) * Math.min(1, Math.max(0, p.life - p.age) / 0.7);
      for (let i = 0; i < p.trail.length && n < this.capacity; i += 4) {
        const tail = 1 - i / (TRAIL * 4);
        const heat = p.trail[i + 3];
        pos.set([p.trail[i], p.trail[i + 1], p.trail[i + 2]], n * 3);
        for (let k = 0; k < 3; k++) col[n * 4 + k] = this.intake[k] + (this.exhaust[k] - this.intake[k]) * heat;
        col[n * 4 + 3] = 0.34 * tail * tail * life;
        siz[n] = 5 + 9 * tail;
        n++;
      }
    }
    this.points.geometry.setDrawRange(0, n);
    for (const a of [this.position, this.color, this.size]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
