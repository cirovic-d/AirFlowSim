import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CaseProfile, CpuCooler, GpuConfig, InstalledFan, MountPosition, Slot } from "../types";
import { findTower, radiatorThickness } from "../data/coolers";
import { findFan } from "../data/fans";
import { BOARD_Z, CARD_WIDTH, getGpuFans, getGpuThickness, gpuConnectorX, gpuRect, isFlowThrough } from "./components";
import { BOARD, FAN, INWARD, SOCKET, getShroud } from "./layout";
import { PSU_WIDTH, boardLayout, psuPlacement, type Build } from "./build";
import { getPanels, isLight, shade, type Looks, type PanelKind } from "./looks";
import { fanRpm, fanSpec } from "./pressure";

// The 3D view uses the same millimetre layout as the side view:
// x = rear (0) → front (depth), y = top (0) → bottom (height),
// z = motherboard side panel (0) → glass side panel (width).
// It is a general model built from the dimensions of the case and parts, not a
// scan of the real products. No logos.

export interface Scene3DInput {
  caseProfile: CaseProfile;
  slots: Slot[];
  /** Fans at the speed they really run at (after the fan curve). */
  fans: InstalledFan[];
  gpu: GpuConfig;
  cooler: CpuCooler;
  looks: Looks;
  build: Build;
  colors: { intake: string; exhaust: string };
}

export interface CaseModel {
  group: THREE.Group;
  /** Turns the fans and moves the rainbow lights. `dt` in seconds. */
  animate: (dt: number) => void;
}

type Axis = "x" | "y" | "z";
type Hole = { x: number; y: number; r: number } | { x: number; y: number; w: number; h: number };

const T = 2; // panel thickness

// Draw order of the see-through parts: air first, then the panels in front of it.
export const ORDER = { air: 1, mesh: 2, glass: 3 };

export function buildCaseModel(input: Scene3DInput): CaseModel {
  const { caseProfile: c, looks, build } = input;
  const { depth, width, height } = c.dimensionsMm;
  const group = new THREE.Group();
  // Center the case on the origin and flip y so up is up.
  group.position.set(-depth / 2, height / 2, -width / 2);
  group.scale.set(1, -1, 1);

  const m = materials(looks);
  const rotors: { rotor: THREE.Object3D; speed: number }[] = [];
  const fanZ = Math.min(width / 2, 130);
  const k = { group, m, rotors, looks };

  function add(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    shadows(mesh);
    group.add(mesh);
    return mesh;
  }
  /** Box from its min corner and size, in case millimetres. `r` rounds the edges. */
  function box(x: number, y: number, z: number, w: number, h: number, d: number, mat: THREE.Material, r = 0) {
    const radius = Math.min(r, w / 2 - 0.01, h / 2 - 0.01, d / 2 - 0.01);
    const geo = radius > 0 ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d);
    return add(geo, mat, x + w / 2, y + h / 2, z + d / 2);
  }
  /** Cylinder starting at (x, y, z) and running `len` mm along z. */
  function pin(x: number, y: number, z: number, r: number, len: number, mat: THREE.Material, sides = 20) {
    const geo = new THREE.CylinderGeometry(r, r, len, sides);
    geo.rotateX(Math.PI / 2);
    return add(geo, mat, x, y, z + len / 2);
  }
  /** Many equal boxes in one draw call. */
  function boxes(size: [number, number, number], at: [number, number, number][], mat: THREE.Material, parent: THREE.Object3D = group) {
    instances(new THREE.BoxGeometry(...size), at, mat, parent);
  }

  // ---------- Panels ----------
  const panels = getPanels(c);
  const hasFan = (p: MountPosition) => input.slots.filter((s) => s.position === p);
  const fanHoles = (p: MountPosition): Hole[] => hasFan(p).map((s) => (p === "rear" ? { x: fanZ, y: s.cy, r: 57 } : { x: s.cx, y: fanZ, r: 57 }));

  const rearHoles: Hole[] = [...fanHoles("rear"), { x: BOARD_Z - 2, y: 45, w: 44, h: 158 }];
  const psu = psuPlacement(c, build.psuLength);
  const psuZ = Math.max(T + 4, Math.min(width - PSU_WIDTH - T - 4, BOARD_Z - 8));
  if (psu && c.psuPosition !== "front") rearHoles.push({ x: psuZ + 4, y: psu.y + 4, w: PSU_WIDTH - 8, h: psu.h - 8 });
  // Openings must not overlap, or the panel can't be cut.
  const rear = new THREE.Mesh(plate(width, height, T, noOverlap(rearHoles), 6), m.solid);
  place(rear, "rear", 0);
  for (const s of hasFan("rear")) grille(k, "x", 0.6, s.cy, fanZ);

  // Motherboard side: solid panel, and the tray the board is screwed to.
  add(plate(depth, height, T, [], 6), m.solid);
  const trayEnd = Math.min(depth - 34, BOARD.rearGap + 330);
  box(T, T, 11, trayEnd, height - 2 * T, 1.5, m.inner);

  // Top, front and bottom: a frame with mesh or glass in it, or a solid panel.
  function framed(kind: PanelKind, side: "top" | "front" | "bottom") {
    const [w, h] = side === "front" ? [width, height] : [depth, width];
    const at = side === "top" ? T : side === "front" ? depth : height;
    if (kind === "solid") {
      const holes = side === "bottom" || side === "top" ? noOverlap(fanHoles(side)) : [];
      const mesh = new THREE.Mesh(plate(w, h, T, holes, 6), m.solid);
      place(mesh, side, at);
      if (holes.length) for (const s of hasFan(side)) grille(k, "y", side === "top" ? 0.6 : height - 0.6, fanZ, s.cx);
      return;
    }
    const edge = side === "front" ? 9 : 14;
    const frame = new THREE.Mesh(plate(w, h, T + 1.5, [{ x: edge, y: edge, w: w - 2 * edge, h: h - 2 * edge }], 6), m.solid);
    place(frame, side, at);
    const pane = new THREE.PlaneGeometry(w - 2 * edge, h - 2 * edge);
    pane.translate(w / 2, h / 2, T / 2);
    const mats = kind === "mesh" ? [m.mesh([(w - 2 * edge) / 5, (h - 2 * edge) / 5])] : [m.glass, m.glare];
    for (const mat of mats) {
      const mesh = new THREE.Mesh(pane, mat);
      mesh.renderOrder = kind === "mesh" ? ORDER.mesh : ORDER.glass;
      place(mesh, side, at);
    }
  }
  /** Turns a flat plate (drawn in x/y) into a wall of the case. */
  function place(mesh: THREE.Mesh, side: "rear" | "front" | "top" | "bottom", at: number) {
    if (side === "rear" || side === "front") {
      mesh.rotation.y = -Math.PI / 2;
      mesh.position.x = side === "rear" ? T : at;
    } else {
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = at;
    }
    if (!mesh.renderOrder) shadows(mesh);
    group.add(mesh);
  }
  framed(panels.top, "top");
  framed(panels.front, "front");
  framed("solid", "bottom");

  // Side glass: tinted pane, its reflection, a dark printed border and thumb screws.
  for (const mat of [m.glass, m.glare]) {
    const pane = add(new THREE.BoxGeometry(depth - 4, height - 4, 3), mat, depth / 2, height / 2, width - 1.5);
    pane.castShadow = false;
    pane.renderOrder = ORDER.glass;
  }
  const border = add(plate(depth - 4, height - 4, 0.6, [{ x: 9, y: 9, w: depth - 22, h: height - 22 }], 4), m.print, 2, 2, width - 3.8);
  border.castShadow = false;
  for (const x of [12, depth - 12]) for (const y of [12, height - 12]) pin(x, y, width, 5.5, 3.5, m.metal);

  // Frame rails along the open edges, feet, power button and USB ports on top.
  for (const y of [T, height - 10]) box(T, y, width - 12, depth - 2 * T, 8, 8, m.inner, 1.5);
  for (const x of [T, depth - 12]) box(x, 10, width - 12, 10, height - 20, 8, m.inner, 1.5);
  for (const x of [22, depth - 72]) {
    for (const z of [10, width - 38]) {
      box(x, height, z, 50, 9, 28, m.foot, 4);
      box(x + 4, height + 8, z + 4, 42, 4, 20, m.rubber, 1.5);
    }
  }
  const io = new THREE.CylinderGeometry(6, 6, 2, 28);
  add(io, m.metal, depth - 20, -0.6, width * 0.35);
  for (let i = 0; i < 2; i++) box(depth - 27, -0.6, width * 0.35 + 22 + i * 22, 6, 1.5, 14, m.dark, 0.5);

  // Expansion slot covers on the outside of the rear panel
  boxes([1.6, 12, 112], Array.from({ length: 7 }, (_, i) => [-0.4, 221 + i * 20.3, BOARD_Z + 58]), m.metal);

  // ---------- Motherboard ----------
  const b = boardLayout(build.board, looks.ramCount);
  const bx = BOARD.rearGap;
  const by = BOARD.topGap;
  const bz = BOARD_Z;
  box(bx, by, bz - 2, b.w, b.h, 2, m.board, 0.8);
  for (const [hx, hy] of [[7, 7], [b.w - 7, 7], [7, b.h - 7], [b.w - 7, b.h - 7]]) {
    pin(bx + hx, by + hy, 12, 3, bz - 14, m.brass, 6);
    pin(bx + hx, by + hy, bz, 3.4, 2, m.aluminium);
  }
  // Rear ports in the opening of the rear panel, under a cover
  box(bx + 1, by + 4, bz, 40, b.ioHeight, 34, m.metal, 4);
  box(bx + 34, by + 14, bz + 34, 5, b.ioHeight - 20, 1, m.dark, 0.4);
  const ports: [number, number, THREE.Material][] = [[14, 18, m.dark], [34, 14, m.usb], [50, 14, m.usb], [68, 16, m.usb], [88, 16, m.dark]];
  for (const [dy, h, mat] of ports) if (dy + h < b.ioHeight) box(T + 1, by + dy, bz + 5, 14, h - 4, 15, mat, 1);
  // VRM heatsinks with fins, chokes and capacitors around the socket
  const vrmX = bx + 56;
  box(vrmX, by + 6, bz, b.vrmWidth, 26, 9, m.metal, 2);
  boxes([2, 26, 20], steps(vrmX + 3, vrmX + b.vrmWidth - 2, 4.4).map((x) => [x, by + 19, bz + 19]), m.metal);
  box(bx + 46, by + 44, bz, 26, 78, 9, m.metal, 2);
  boxes([26, 2, 20], steps(by + 47, by + 121, 4.4).map((y) => [bx + 59, y, bz + 19]), m.metal);
  boxes([7, 7, 5], steps(vrmX + 6, vrmX + b.vrmWidth - 4, 10).map((x) => [x, by + 40, bz + 2.5]), m.choke);
  boxes([7, 7, 5], steps(by + 50, by + 116, 10).map((y) => [bx + 79, y, bz + 2.5]), m.choke);
  const caps: [number, number, number][] = [
    ...steps(vrmX + 8, vrmX + b.vrmWidth - 6, 9).map((x): [number, number, number] => [x, SOCKET.y - 12, bz + 5]),
    ...steps(bx + 58, bx + Math.min(b.w, 244) - 100, 11).map((x): [number, number, number] => [x, by + 146, bz + 5]),
  ];
  const cap = new THREE.CylinderGeometry(3.2, 3.2, 10, 14);
  cap.rotateX(Math.PI / 2);
  instances(cap, caps, m.capacitor, group);
  // CPU socket: frame, lever and the processor's heat spreader
  box(SOCKET.x - 8, SOCKET.y - 8, bz, SOCKET.size + 16, SOCKET.size + 16, 2, m.dark, 1);
  add(plate(SOCKET.size + 8, SOCKET.size + 8, 3, [{ x: 7, y: 7, w: SOCKET.size - 6, h: SOCKET.size - 6 }], 3), m.aluminium, SOCKET.x - 4, SOCKET.y - 4, bz + 2);
  box(SOCKET.x + 4, SOCKET.y + 4, bz + 3, SOCKET.size - 8, SOCKET.size - 8, 2.4, m.aluminium, 1);
  // Power connectors: 8-pin on the top edge, 24-pin on the front edge
  const eps = { x: bx + 34, y: by + 6 };
  box(eps.x - 11, eps.y - 5, bz, 22, 10, 12, m.dark, 0.8);
  const atxY = by + Math.min(92, b.h - 70);
  box(bx + b.w - 13, atxY, bz, 10, 54, 13, m.dark, 0.8);
  boxes([3, 3, 1], steps(atxY + 4, atxY + 52, 4.3).flatMap((y) => [[bx + b.w - 10.2, y, bz + 13], [bx + b.w - 5.8, y, bz + 13]] as [number, number, number][]), m.pin);
  // PCIe slots, M.2 heatsinks, chipset, battery, SATA ports and headers
  const slotW = Math.min(b.w, 244);
  box(bx + 24, b.pcieY - 1.5, bz, slotW - 104, 8, 11, m.metal, 1);
  box(bx + 26, b.pcieY + 1.3, bz + 11, slotW - 112, 2.4, 0.3, m.dark);
  for (const y of b.extraPcie) {
    box(bx + 24, y - 1.5, bz, slotW - 104, 7, 11, m.slot, 0.8);
    box(bx + 26, y + 0.8, bz + 11, slotW - 112, 2.2, 0.3, m.dark);
  }
  if (b.full) {
    box(bx + 48, b.pcieY + 22, bz + 2, 112, 24, 7, m.metal, 2);
    boxes([1, 24.4, 0.6], steps(bx + 60, bx + 150, 6).map((x) => [x, b.pcieY + 34, bz + 9.2]), m.dark);
    box(bx + slotW - 74, by + b.h - 84, bz, 60, 56, 9, m.metal, 4);
    boxes([60.4, 1, 0.6], steps(by + b.h - 78, by + b.h - 32, 7).map((y) => [bx + slotW - 44, y, bz + 9.2]), m.dark);
    pin(bx + 158, by + b.h - 26, bz + 1, 9.5, 3, m.aluminium, 28);
    box(bx + slotW - 13, by + b.h - 120, bz, 13, 28, 14, m.dark, 0.8);
    boxes([6, 5, 8], steps(bx + 30, bx + 140, 17).map((x) => [x, by + b.h - 7, bz + 4]), m.dark);
  }

  // Memory: slots with latches, modules with a ribbed heat spreader and a light bar
  const ramH = build.ramHeight;
  for (const x of b.dimmX) {
    box(bx + x - 3, by + 9, bz, 6, b.dimmLen + 2, 8, m.slot, 0.6);
    for (const y of [by + 6, by + 9 + b.dimmLen]) box(bx + x - 2.5, y, bz, 5, 5, 13, m.dark, 1);
  }
  for (const i of b.filled) {
    const x = bx + b.dimmX[i];
    const bar = looks.ramRgb ? 6 : 0;
    box(x - 0.7, by + 10, bz + 4, 1.4, b.dimmLen, ramH - 4 - bar, m.pcb);
    box(x - 3.4, by + 11, bz + 9, 6.8, b.dimmLen - 2, ramH - 9 - bar, m.ram, 1.2);
    boxes([7.4, 26, 1.4], steps(by + 24, by + b.dimmLen, 30).map((y) => [x, y, bz + ramH * 0.55]), m.ramTop);
    if (bar) {
      const light = box(x - 2.6, by + 12, bz + ramH - bar, 5.2, b.dimmLen - 4, bar, m.rainbow, 1.5);
      light.castShadow = false;
    }
  }

  // ---------- Graphics card ----------
  const rect = gpuRect(c, input.gpu, b.pcieY);
  let gpuPower: THREE.Vector3 | null = null;
  if (rect) {
    const card = buildCard(k, input.gpu, rect.w);
    const thick = getGpuThickness(input.gpu);
    if (input.gpu.vertical) {
      // Turned so the fans face the glass.
      card.group.rotation.x = Math.PI / 2;
      card.group.position.set(rect.x, rect.y + CARD_WIDTH, width - 28 - thick);
      // Riser cable from the slot to the card
      const from: PathPoint[] = [
        [bx + 90, b.pcieY + 2, bz + 11, "x"],
        [bx + 90, b.pcieY + 4, bz + 34, "x"],
        [bx + 90, rect.y + CARD_WIDTH + 8, bz + 40, "x"],
        [bx + 90, rect.y + CARD_WIDTH + 4, width - 28 - thick + 6, "x"],
      ];
      strands(group, m.cable, from, 18, 4.6, 1.5);
    } else card.group.position.set(rect.x, rect.y, bz + 2);
    group.add(card.group);
    card.group.updateMatrix();
    gpuPower = card.power.clone().applyMatrix4(card.group.matrix);
  }

  // ---------- CPU cooler ----------
  const cx = SOCKET.x + SOCKET.size / 2;
  const cy = SOCKET.y + SOCKET.size / 2;
  const base = bz + 5.4;
  if (input.cooler.type === "tower") buildTower(input, k, cx, cy, base);
  else if (input.cooler.type === "wraith") buildWraith(k, cx, cy, base);
  else {
    // AIO pump: copper plate, round body with a glass cap and a light ring
    box(cx - 27, cy - 27, base, 54, 54, 4, m.copper, 1);
    box(cx - 38, cy - 9, base + 2, 76, 18, 3, m.aluminium, 1);
    pin(cx, cy, base + 4, 32, 28, m.dark, 48);
    pin(cx, cy, base + 32, 29, 2.5, m.metal, 48);
    pin(cx, cy, base + 34.5, 25, 0.8, m.gloss, 48);
    const ring = add(new THREE.TorusGeometry(28.5, 1.3, 10, 64), looks.ramRgb || looks.fanLight === "rainbow" ? m.rainbow : m.softLight, cx, cy, base + 34.5);
    ring.castShadow = false;
    const radSlots = input.slots.filter((s) => input.fans.some((f) => f.slotId === s.id && f.radiator));
    buildRadiator(input, k, radSlots, fanZ, cx, cy, base + 20);
  }

  // ---------- Power supply ----------
  if (psu) {
    box(psu.x, psu.y, psuZ, psu.w, psu.h, PSU_WIDTH, m.psu, 2);
    const inner = c.psuPosition === "front" ? psu.x : psu.x + psu.w;
    const out = c.psuPosition === "front" ? -1 : 1;
    // Modular sockets facing the inside; outlet, switch and vents at the back
    boxes([2, 12, 24], [0, 1].flatMap((r) => steps(psuZ + 24, psuZ + PSU_WIDTH - 20, 30).map((z): [number, number, number] => [inner + out * 0.5, psu.y + 26 + r * 26, z])), m.dark);
    const back = c.psuPosition === "front" ? psu.x + psu.w : psu.x;
    boxes([1, 3, 80], steps(psu.y + 14, psu.y + psu.h - 10, 7).map((y) => [back - out * 0.4, y, psuZ + 50]), m.dark);
    box(back - (out > 0 ? 1.5 : -0.5), psu.y + 24, psuZ + PSU_WIDTH - 44, 2, 22, 30, m.dark, 0.6);
    // Fan with its guard on the underside
    const guard = new THREE.Group();
    for (const r of [20, 32, 44, 56]) guard.add(new THREE.Mesh(new THREE.TorusGeometry(r, 0.9, 6, 48), m.metal));
    guard.rotation.x = Math.PI / 2;
    guard.position.set(psu.x + psu.w / 2, psu.y + psu.h + 0.6, psuZ + PSU_WIDTH / 2);
    group.add(guard);
  }

  // ---------- Cables ----------
  // Routed behind the tray and out through rubber grommets next to the board.
  const gx = Math.min(trayEnd - 14, bx + b.w + 20);
  const grommet = (y: number, h: number) => box(gx - 9, y - h / 2, 11.6, 18, h, 2.2, m.rubber, 1);
  const atxMid = atxY + 27;
  grommet(atxMid, 64);
  for (const row of [0, 1]) {
    strands(group, m.cable, [
      [gx, atxMid, 8, "y"],
      [gx + 2, atxMid, bz + 22 + row * 5, "y"],
      [bx + b.w - 2 + row * 2, atxMid, bz + 30 + row * 6, "y"],
      [bx + b.w - 10 + row * 4.4, atxMid, bz + 14, "y"],
    ], 12, 4.3, 1.75);
  }
  if (by > 16) {
    strands(group, m.cable, [
      [eps.x, by - 12, 8, "x"],
      [eps.x, by - 13, bz + 14, "x"],
      [eps.x, by - 2, bz + 24, "x"],
      [eps.x, eps.y, bz + 12, "x"],
    ], 4, 4.4, 1.7);
  }
  if (gpuPower) {
    const gy = Math.max(atxMid + 62, gpuPower.y - 30);
    grommet(gy, 40);
    const end: Axis = "x";
    strands(group, m.cable, [
      [gx, gy, 8, "y"],
      [gx, gy, bz + 40, "y"],
      [gpuPower.x + 40, gpuPower.y - 26, Math.min(width - 16, gpuPower.z + 16), end],
      [gpuPower.x, gpuPower.y - 18, Math.min(width - 14, gpuPower.z + 20), end],
      [gpuPower.x, gpuPower.y, gpuPower.z, end],
    ], 8, 3.6, 1.6);
  }

  // ---------- PSU shroud ----------
  const shroud = getShroud(c);
  if (shroud) {
    const top = (shroud.rearTop + shroud.frontTop) / 2;
    const h = height - T - top;
    const w = shroud.w - T;
    const wall = width - 2 * T - 8;
    // Face toward the glass, and the top with openings above bottom fans
    box(T, top, wall - 2, w, h, 2, m.shroud, 0.8);
    const v = shroud.vent;
    const holes: Hole[] = v ? [{ x: Math.max(8, v.from), y: Math.max(12, fanZ - 60), w: Math.min(w - 16, v.to - Math.max(8, v.from)), h: 120 }] : [];
    const roof = add(plate(w, wall, 2, holes, 2), m.shroud);
    roof.rotation.x = Math.PI / 2;
    roof.position.set(T, top + 2, 0);
    for (const o of holes) {
      if (!("w" in o)) continue;
      const pane = new THREE.PlaneGeometry(o.w, o.h);
      pane.rotateX(Math.PI / 2);
      const mesh = add(pane, m.mesh([o.w / 5, o.h / 5], m.shroudColor), T + o.x + o.w / 2, top + 1, o.y + o.h / 2);
      mesh.castShadow = false;
      mesh.renderOrder = ORDER.mesh;
    }
  }

  // ---------- Case fans ----------
  const slotById = new Map(input.slots.map((s) => [s.id, s]));
  const glow = new Map<string, { color: string; at: THREE.Vector3; n: number }>();
  for (const f of input.fans) {
    const slot = slotById.get(f.slotId);
    if (!slot) continue;
    const thick = fanSpec(f, build.coolerId).thickMm;
    const color = f.direction === "intake" ? input.colors.intake : input.colors.exhaust;
    const [x, y, z, axis] = fanPlacement(slot, depth, height, fanZ, thick);
    // Which way it blows along its axis.
    const [ix, iy] = INWARD[slot.position];
    const inward = slot.position === "side" ? 1 : axis === "x" ? ix : iy;
    const blow = f.direction === "intake" ? inward : -inward;
    buildFan(k, { x, y, z, axis, thick, blow, color, rpm: fanRpm(f), rgb: !!findFan(f.modelId)?.rgb });
    if (looks.fanLight !== "off") {
      const g = glow.get(slot.position) ?? { color, at: new THREE.Vector3(), n: 0 };
      g.at.add(new THREE.Vector3(x + (axis === "x" ? ix * 40 : 0), y + (axis === "y" ? iy * 40 : 0), z + (axis === "z" ? 40 : 0)));
      g.n++;
      glow.set(slot.position, g);
    }
  }
  // One soft light per lit row, so the parts next to it pick up the color.
  for (const g of glow.values()) {
    const light = new THREE.PointLight(looks.fanLight === "rainbow" ? "#b58cff" : g.color, 5200 * Math.sqrt(g.n), 420, 2);
    light.position.copy(g.at.divideScalar(g.n));
    group.add(light);
  }

  return {
    group,
    animate(dt) {
      for (const r of rotors) r.rotor.rotation.z += r.speed * dt;
      m.time.value += dt;
    },
  };
}

// ---------- Building blocks ----------

interface Kit {
  group: THREE.Group;
  m: Mats;
  rotors: { rotor: THREE.Object3D; speed: number }[];
  looks: Looks;
}

function shadows(mesh: THREE.Mesh) {
  const mat = mesh.material as THREE.Material;
  mesh.castShadow = !mat.transparent;
  mesh.receiveShadow = !mat.transparent;
}

/** Evenly spaced numbers from a to b. */
function steps(a: number, b: number, step: number): number[] {
  const out: number[] = [];
  for (let v = a; v <= b; v += step) out.push(v);
  return out;
}

/** Copies of one shape at many places, in a single draw call. */
function instances(geo: THREE.BufferGeometry, at: [number, number, number][], mat: THREE.Material, parent: THREE.Object3D) {
  if (at.length === 0) return;
  const mesh = new THREE.InstancedMesh(geo, mat, at.length);
  const matrix = new THREE.Matrix4();
  at.forEach((p, i) => mesh.setMatrixAt(i, matrix.makeTranslation(...p)));
  shadows(mesh);
  parent.add(mesh);
}

/** Flat plate in x/y with rounded corners and openings, `t` thick along z. */
function plate(w: number, h: number, t: number, holes: Hole[], r = 0, bevel = 0): THREE.BufferGeometry {
  const s = new THREE.Shape();
  roundedRect(s, 0, 0, w, h, r);
  for (const o of holes) {
    const p = new THREE.Path();
    if ("r" in o) p.absarc(o.x, o.y, o.r, 0, Math.PI * 2, true);
    else roundedRect(p, o.x, o.y, o.w, o.h, Math.min(3, o.w / 3, o.h / 3));
    s.holes.push(p);
  }
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: t - 2 * bevel,
    curveSegments: 28,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2,
  });
  if (bevel) geo.translate(0, 0, bevel);
  return geo;
}

function roundedRect(p: THREE.Path, x: number, y: number, w: number, h: number, r: number) {
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  if (r) p.quadraticCurveTo(x + w, y, x + w, y + r);
  p.lineTo(x + w, y + h - r);
  if (r) p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h);
  if (r) p.quadraticCurveTo(x, y + h, x, y + h - r);
  p.lineTo(x, y + r);
  if (r) p.quadraticCurveTo(x, y, x + r, y);
}

/** Drops openings that would cut into an earlier one. */
function noOverlap(holes: Hole[]): Hole[] {
  const bounds = (o: Hole) => ("r" in o ? [o.x - o.r, o.y - o.r, o.x + o.r, o.y + o.r] : [o.x, o.y, o.x + o.w, o.y + o.h]);
  const kept: Hole[] = [];
  for (const o of holes) {
    const a = bounds(o);
    const hit = kept.some((q) => {
      const b = bounds(q);
      return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    });
    if (!hit) kept.push(o);
  }
  return kept;
}

/** Round honeycomb guard over a fan opening. */
function grille({ group, m }: Kit, axis: "x" | "y", at: number, a: number, b: number) {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(57, 48), m.mesh([1, 1], undefined, 20));
  if (axis === "x") {
    mesh.rotation.y = -Math.PI / 2;
    mesh.position.set(at, a, b);
  } else {
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(b, at, a);
  }
  mesh.renderOrder = ORDER.mesh;
  group.add(mesh);
}

/** x, y, z and the direction in which parallel wires are spread at this point. */
type PathPoint = [number, number, number, Axis];

/** Parallel sleeved wires along a smooth path, merged into one mesh. */
function strands(parent: THREE.Object3D, mat: THREE.Material, path: PathPoint[], count: number, gap: number, r: number) {
  const tubes = Array.from({ length: count }, (_, i) => {
    const o = (i - (count - 1) / 2) * gap;
    const points = path.map(([x, y, z, d]) => new THREE.Vector3(x + (d === "x" ? o : 0), y + (d === "y" ? o : 0), z + (d === "z" ? o : 0)));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, "centripetal"), 30, r, 7);
  });
  const mesh = new THREE.Mesh(mergeGeometries(tubes), mat);
  tubes.forEach((g) => g.dispose());
  shadows(mesh);
  parent.add(mesh);
}

/** Where a case fan sits and which way its axis points. */
function fanPlacement(slot: Slot, depth: number, height: number, fanZ: number, thick: number): [number, number, number, Axis] {
  const edge = thick / 2 + T + 2;
  switch (slot.position) {
    case "front":
      return [depth - edge, slot.cy, fanZ, "x"];
    case "rear":
      return [edge, slot.cy, fanZ, "x"];
    case "top":
      return [slot.cx, edge, fanZ, "y"];
    case "bottom":
      return [slot.cx, height - edge, fanZ, "y"];
    case "side":
      return [slot.cx, slot.cy, 13 + thick / 2, "z"];
  }
}

/** Twisted, swept fan blades between two radii, as one shape facing z. */
function bladesGeometry(count: number, r0: number, r1: number, depth: number, fill = 0.8): THREE.BufferGeometry {
  const R = 7; // steps along the radius
  const S = 6; // steps along the chord
  const pos: number[] = [];
  const index: number[] = [];
  const chord = ((Math.PI * 2) / count) * fill;
  for (let b = 0; b < count; b++) {
    const start = pos.length / 3;
    const angle = (b * Math.PI * 2) / count;
    for (let i = 0; i <= R; i++) {
      const u = i / R;
      const r = r0 + (r1 - r0) * u;
      const sweep = 0.42 * u * u;
      for (let j = 0; j <= S; j++) {
        const s = j / S;
        const a = angle + sweep + chord * s;
        const camber = Math.sin(s * Math.PI) * depth * 0.1;
        pos.push(Math.cos(a) * r, Math.sin(a) * r, (s - 0.5) * depth * (1 - 0.3 * u) + camber);
        if (i < R && j < S) {
          const p = start + i * (S + 1) + j;
          index.push(p, p + 1, p + S + 1, p + 1, p + S + 2, p + S + 1);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

interface FanOptions {
  x: number;
  y: number;
  z: number;
  axis: Axis;
  thick: number;
  /** Direction of the air along the axis: 1 or −1. */
  blow: number;
  /** Airflow color, or null for a CPU cooler's fan. */
  color: string | null;
  rpm: number;
  rgb?: boolean;
}

// Turning fans look right well below their real speed.
const spin = (rpm: number) => (rpm / 1200) * 9;

/** A 120 mm fan: frame with screw holes, twisted blades, hub, struts and a light ring. */
function buildFan({ group, m, rotors, looks }: Kit, o: FanOptions) {
  const fan = new THREE.Group();
  const half = FAN / 2;
  const holes: Hole[] = [{ x: half, y: half, r: 57 }];
  for (const x of [7.5, FAN - 7.5]) for (const y of [7.5, FAN - 7.5]) holes.push({ x, y, r: 2.2 });
  const frame = new THREE.Mesh(plate(FAN, FAN, o.thick, holes, 9, 0.8), m.fanFrame);
  frame.position.set(-half, -half, -o.thick / 2);
  shadows(frame);
  fan.add(frame);
  // Rubber corner pads on both faces
  const pads: [number, number, number][] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) pads.push([x * (half - 5), y * (half - 5), (z * o.thick) / 2]);
  instances(new THREE.CylinderGeometry(4.4, 4.4, 1.2, 16).rotateX(Math.PI / 2), pads, m.rubber, fan);

  const lit = o.color !== null && looks.fanLight !== "off";
  const rotor = new THREE.Group();
  const blades = new THREE.Mesh(bladesGeometry(9, 19, 55, o.thick * 0.72), lit ? m.litBlades(looks.fanLight === "rainbow" ? "#cdb8ff" : o.color!) : o.color ? m.tintedBlades(o.color) : m.blades);
  blades.castShadow = true;
  rotor.add(blades);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(20, 20, o.thick * 0.8, 40).rotateX(Math.PI / 2), m.fanFrame);
  rotor.add(hub);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, o.thick * 0.8 + 0.8, 40).rotateX(Math.PI / 2), m.metal);
  rotor.add(cap);
  fan.add(rotor);
  rotors.push({ rotor, speed: spin(o.rpm) * -o.blow });

  // Struts holding the motor, on the side the air leaves
  for (let i = 0; i < 4; i++) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(56, 4, 3), m.fanFrame);
    const a = (i * Math.PI) / 2 + 0.5;
    strut.position.set(Math.cos(a) * 30, Math.sin(a) * 30, o.blow * (o.thick / 2 - 2));
    strut.rotation.z = a;
    fan.add(strut);
  }

  if (lit) {
    const mat = looks.fanLight === "rainbow" ? m.rainbowRing : m.light(o.color!);
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(57.2, o.rgb ? 2.4 : 1.5, 8, 72), mat);
      ring.position.z = side * (o.thick / 2 - 0.4);
      fan.add(ring);
    }
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(230, 230), m.halo(looks.fanLight === "rainbow" ? "#a884ff" : o.color!));
    halo.renderOrder = ORDER.air;
    fan.add(halo);
  }

  // The fan is built facing z; turn it to its axis.
  if (o.axis === "x") fan.rotation.y = Math.PI / 2;
  if (o.axis === "y") {
    fan.rotation.x = -Math.PI / 2;
  }
  fan.position.set(o.x, o.y, o.z);
  group.add(fan);
}

/**
 * Graphics card in its own space: x along the card, y from the backplate (0) to
 * the fan side, z from the slot (0) to the top edge.
 */
function buildCard(k: Kit, gpu: GpuConfig, length: number) {
  const { m, rotors, looks } = k;
  const g = new THREE.Group();
  const thick = getGpuThickness(gpu);
  const W = CARD_WIDTH;
  const fans = getGpuFans(gpu);
  const segment = (length - 8) / fans;
  const r = Math.min(47, segment / 2 - 4, W / 2 - 12);
  const flow = isFlowThrough(gpu);
  const centers = Array.from({ length: fans }, (_, i) => 6 + segment * (i + 0.5));
  const shroudT = Math.max(12, thick * 0.4);

  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    shadows(mesh);
    g.add(mesh);
    return mesh;
  };
  /** Plate lying in x/z, from height y − t to y. */
  const slab = (w: number, h: number, t: number, holes: Hole[], y: number, mat: THREE.Material, radius: number, bevel: number) => {
    const mesh = put(plate(w, h, t, holes, radius, bevel), mat, 0, y, 0);
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  };

  // Backplate. Longer cards have a cutout past the circuit board, where air passes straight through.
  const last = centers[fans - 1];
  const backHoles: Hole[] = flow
    ? [{ x: last, y: W / 2, r: r + 3 }]
    : fans >= 3
      ? Array.from({ length: 6 }, (_, i) => ({ x: last - r * 0.75, y: W / 2 - 40 + i * 14, w: r * 1.5, h: 8 }))
      : [];
  slab(length, W, 3, backHoles, 3, m.gpuPlate, 6, 0.6);
  const boardLen = fans >= 3 || flow ? length - segment * 0.95 : length - 8;
  put(new THREE.BoxGeometry(boardLen, 2, W - 6), m.pcb, boardLen / 2 + 2, 4.4, W / 2 - 1);
  put(new THREE.BoxGeometry(90, 2, 10), m.pcb, 90, 4.4, -4); // contacts in the slot
  // Screws on the backplate
  const screws: [number, number, number][] = [];
  for (const x of [14, length * 0.33, length * 0.62, length - 14]) for (const z of [10, W - 10]) if (!flow || Math.abs(x - last) > r + 6) screws.push([x, -0.2, z]);
  instances(new THREE.CylinderGeometry(2.6, 2.6, 1, 14), screws, m.metal, g);

  // Heatsink: thin fins across the card, and heat pipes running through them
  const finTop = 6;
  const finH = thick - finTop - shroudT * 0.55;
  instances(new THREE.BoxGeometry(0.5, finH, W - 14), steps(8, length - 10, 2.6).map((x) => [x, finTop + finH / 2, W / 2]), m.fins, g);
  for (let i = 0; i < 4; i++) {
    const pipe = new THREE.CylinderGeometry(3, 3, length - 26, 14).rotateZ(Math.PI / 2);
    put(pipe, m.copper, length / 2, finTop + finH * 0.35 + (i % 2) * 8, W / 2 - 42 + i * 28);
  }
  // Pipe ends curling out at the top edge
  for (const x of [length * 0.3, length * 0.45]) {
    const bend = put(new THREE.TorusGeometry(9, 3, 10, 20, Math.PI), m.copper, x, finTop + finH * 0.5, W - 7);
    bend.rotation.set(Math.PI / 2, 0, 0);
  }

  // Shroud on the fan side, with a round opening for every fan (or a vent under a top fan)
  const holes: Hole[] = centers.map((x) => ({ x, y: W / 2, r: r + 3 }));
  slab(length, W, shroudT, holes, thick, m.gpu, 12, 2);
  // Angled accents between the fans and a slim strip along the top edge
  for (let i = 0; i + 1 < fans; i++) {
    const x = (centers[i] + centers[i + 1]) / 2;
    for (const side of [-1, 1]) {
      const bar = put(new RoundedBoxGeometry(4, 2.4, 24, 2, 1), m.gpuAccent, x, thick, W / 2 + side * (W / 2 - 18));
      bar.rotation.y = side * 0.5;
    }
  }
  put(new RoundedBoxGeometry(length * 0.42, 3, 1.6, 2, 0.7), looks.fanLight === "off" ? m.gpuAccent : m.softLight, length * 0.36, thick - shroudT * 0.5, W + 0.2);

  // Fans: blades with an outer ring, like current cards
  centers.forEach((x, i) => {
    const onTop = flow && i === fans - 1;
    const fan = new THREE.Group();
    const rotor = new THREE.Group();
    const blades = new THREE.Mesh(bladesGeometry(11, r * 0.3, r - 1, 10, 0.86), m.blades);
    blades.castShadow = true;
    rotor.add(blades);
    rotor.add(new THREE.Mesh(new THREE.TorusGeometry(r - 0.6, 1.1, 8, 56), m.blades));
    rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.31, r * 0.33, 11, 36).rotateX(Math.PI / 2), m.fanFrame));
    rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.22, r * 0.22, 12, 36).rotateX(Math.PI / 2), m.gpuAccent));
    fan.add(rotor);
    fan.rotation.x = Math.PI / 2;
    fan.position.set(x, onTop ? 5 : thick - 7, W / 2);
    g.add(fan);
    // Neighbouring fans turn in opposite directions.
    rotors.push({ rotor, speed: i % 2 ? -8 : 8 });
  });

  // Bracket with display outputs and vents
  const bracket = put(plate(W + 6, thick + 10, 1.4, [], 1.5), m.aluminium, -3, -5, -8);
  bracket.rotation.y = -Math.PI / 2;
  instances(new THREE.BoxGeometry(2, 5.5, 17), [18, 42, 66, 90].map((z) => [-4.4, 8, z]), m.dark, g);
  if (thick > 38) instances(new THREE.BoxGeometry(1, Math.min(18, thick - 26), 3), steps(12, 104, 6.5).map((z) => [-4.6, thick * 0.62, z]), m.dark, g);

  // Power connector on the top edge
  const px = gpuConnectorX(gpu, length) + 10;
  put(new RoundedBoxGeometry(34, 9, 9, 2, 1), m.dark, px, 10, W - 2);
  return { group: g, power: new THREE.Vector3(px, 10, W + 2) };
}

function buildTower(input: Scene3DInput, k: Kit, cx: number, cy: number, base: number) {
  const { group, m } = k;
  const width = input.caseProfile.dimensionsMm.width;
  const model = findTower(input.build.coolerId);
  const towers = model?.towers ?? 1;
  const fans = model?.fans ?? 1;
  const h = Math.max(60, Math.min(input.build.towerHeight, width - base - 6));
  // The fan sits on the side the air comes from.
  const side = input.cooler.type === "tower" && input.cooler.direction === "front" ? -1 : 1;
  const D = towers === 2 ? 42 : 50; // fin stack depth
  const stacks = towers === 2 ? [cx - 12.5 - D / 2, cx + 12.5 + D / 2] : [cx];

  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    shadows(mesh);
    group.add(mesh);
    return mesh;
  };
  put(new RoundedBoxGeometry(42, 42, 9, 2, 1.5), m.copper, cx, cy, base + 4.5);
  put(new RoundedBoxGeometry(30, 104, 4, 2, 1.5), m.metal, cx, cy, base + 11); // mounting bar
  for (const y of [-46, 46]) put(new THREE.CylinderGeometry(4.5, 4.5, 14, 18).rotateX(Math.PI / 2), m.aluminium, cx, cy + y, base + 7);

  const from = base + 32;
  const to = base + h - 4;
  for (const sx of stacks) {
    // Fins with a toothed edge
    const s = new THREE.Shape();
    const L = 122;
    s.moveTo(-D / 2, -L / 2);
    for (let i = 0; i < 6; i++) {
      const a = -D / 2 + (D / 6) * i;
      s.lineTo(a + D / 12, -L / 2 + 3);
      s.lineTo(a + D / 6, -L / 2);
    }
    s.lineTo(D / 2, L / 2);
    for (let i = 0; i < 6; i++) {
      const a = D / 2 - (D / 6) * i;
      s.lineTo(a - D / 12, L / 2 - 3);
      s.lineTo(a - D / 6, L / 2);
    }
    s.closePath();
    const fin = new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelEnabled: false });
    instances(fin, steps(from, to, 2.2).map((z) => [sx, cy, z]), m.aluminium, group);
    put(new RoundedBoxGeometry(D + 2, L + 2, 4, 2, 1.5), m.dark, sx, cy, to + 2);
    // Heat pipes: out of the base, bend, up through the fins
    const pipes = towers === 2 ? 6 : 4;
    for (let i = 0; i < pipes; i++) {
      const spread = (i - (pipes - 1) / 2) * (96 / pipes);
      const bottom = (i - (pipes - 1) / 2) * (34 / pipes);
      const px = sx + (i % 2 ? 9 : -9);
      const curve = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(cx, cy + bottom, base + 6),
          new THREE.Vector3(cx + (px - cx) * 0.7, cy + bottom + (spread - bottom) * 0.6, base + 9),
          new THREE.Vector3(px, cy + spread, base + 24),
          new THREE.Vector3(px, cy + spread, base + 40),
          new THREE.Vector3(px, cy + spread, to + 5.5),
        ],
        false,
        "centripetal",
      );
      put(new THREE.TubeGeometry(curve, 40, 3, 12), m.nickel, 0, 0, 0);
    }
  }
  const z = Math.max(base + 64, to - 61);
  const rpm = Math.min(1600, model?.maxRpm ?? 1500);
  const outer = cx + side * (towers === 2 ? 12.5 + D + 12.5 : D / 2 + 12.5);
  const at = towers === 2 ? (fans === 2 ? [cx, outer] : [cx]) : fans === 2 ? [outer, cx - side * (D / 2 + 12.5)] : [outer];
  for (const x of at) buildFan(k, { x, y: cy, z, axis: "x", thick: 25, blow: -side, color: null, rpm });
}

/** AMD Wraith-style stock cooler: curved radial fins under a fan facing the glass. */
function buildWraith({ group, m, rotors, looks }: Kit, cx: number, cy: number, base: number) {
  const body = new THREE.Group();
  body.position.set(cx, cy, base);
  body.add(new THREE.Mesh(new THREE.CylinderGeometry(20, 20, 34, 40).rotateX(Math.PI / 2).translate(0, 0, 17), m.copper));
  const fin = new THREE.InstancedMesh(new THREE.BoxGeometry(30, 1, 32), m.aluminium, 56);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < 56; i++) {
    const a = (i * Math.PI * 2) / 56;
    matrix.makeRotationZ(a + 0.35);
    matrix.setPosition(Math.cos(a) * 33, Math.sin(a) * 33, 18);
    fin.setMatrixAt(i, matrix);
  }
  shadows(fin);
  body.add(fin);
  const ringShape = plate(104, 104, 20, [{ x: 52, y: 52, r: 46 }], 50, 1.5);
  const ring = new THREE.Mesh(ringShape, m.dark);
  ring.position.set(-52, -52, 35);
  shadows(ring);
  body.add(ring);
  const rotor = new THREE.Group();
  rotor.add(new THREE.Mesh(bladesGeometry(7, 17, 44, 13, 0.82), m.blades));
  rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 14, 40).rotateX(Math.PI / 2), m.fanFrame));
  rotor.position.z = 45;
  body.add(rotor);
  rotors.push({ rotor, speed: 14 });
  const light = new THREE.Mesh(new THREE.TorusGeometry(48, 1.2, 8, 72), looks.fanLight === "rainbow" ? m.rainbowRing : looks.fanLight === "flow" ? m.softLight : m.metal);
  light.position.z = 55;
  body.add(light);
  group.add(body);
}

/** Radiator: end tanks, flat tubes with fins between them, fittings and two sleeved hoses. */
function buildRadiator(input: Scene3DInput, { group, m }: Kit, slots: Slot[], fanZ: number, cx: number, cy: number, pumpZ: number) {
  if (slots.length === 0) return;
  const p = slots[0].position;
  const thick = radiatorThickness(input.build.coolerId);
  const radFan = input.fans.find((f) => f.radiator)!;
  const fanT = fanSpec(radFan, input.build.coolerId).thickMm;
  const len = FAN * slots.length + 34;
  const W = 120;
  const xs = slots.map((s) => s.cx);
  const ys = slots.map((s) => s.cy);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const { depth, height } = input.caseProfile.dimensionsMm;
  const inner = T + 2 + fanT + thick / 2 + 0.5;

  // Built lying along x (length), z (width) and y (thickness), then turned into place.
  const rad = new THREE.Group();
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    shadows(mesh);
    rad.add(mesh);
  };
  const core = len - 34;
  for (const s of [-1, 1]) put(new RoundedBoxGeometry(17, thick, W, 3, 3), m.dark, s * (len / 2 - 8.5), 0, 0);
  for (const s of [-1, 1]) put(new THREE.BoxGeometry(core, thick, 2), m.dark, 0, 0, s * (W / 2 - 1));
  const tubes = steps(-W / 2 + 8, W / 2 - 6, 9);
  instances(new THREE.BoxGeometry(core, thick - 6, 1.8), tubes.map((z) => [0, 0, z]), m.dark, rad);
  instances(new THREE.BoxGeometry(0.4, thick - 8, W - 6), steps(-core / 2 + 1, core / 2 - 1, 2).map((x) => [x, 0, 0]), m.radFins, rad);

  if (p === "side") {
    rad.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    rad.position.set(midX, midY, 13 + fanT + thick / 2 + 0.5);
  } else if (INWARD[p][0] !== 0) {
    rad.rotation.z = Math.PI / 2;
    rad.position.set(p === "front" ? depth - inner : inner, midY, fanZ);
  } else rad.position.set(midX, p === "top" ? inner : height - inner, fanZ);
  group.add(rad);

  // Hoses from the pump to the end tank nearest the CPU
  const [ix, iy] = INWARD[p];
  const at = rad.position;
  const near =
    p === "side"
      ? new THREE.Vector3(at.x, at.y - len / 2 + 9, at.z + thick / 2)
      : ix !== 0
        ? new THREE.Vector3(at.x + (ix * thick) / 2, at.y - len / 2 + 9, at.z)
        : new THREE.Vector3(at.x + len / 2 - 9, at.y + (iy * thick) / 2, at.z);
  for (const d of [-1, 1]) {
    const end = near.clone();
    if (p === "side") end.x += d * 18;
    else end.z += d * 18;
    const out = end.clone().add(p === "side" ? new THREE.Vector3(0, 0, 40) : new THREE.Vector3(ix * 45, iy * 45, 0));
    const start = new THREE.Vector3(cx + 30, cy + d * 10, pumpZ);
    // Out toward the glass first, so the hoses pass over the memory.
    const over = new THREE.Vector3(cx + 62, start.y, Math.max(pumpZ + 40, BOARD_Z + input.build.ramHeight + 16));
    const curve = new THREE.CatmullRomCurve3([start, start.clone().add(new THREE.Vector3(12, 0, 16)), over, out, end], false, "centripetal");
    const hose = new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 5.6, 14), m.hose);
    shadows(hose);
    group.add(hose);
    for (const [pos, dir] of [[start, new THREE.Vector3(0.6, 0, 0.8)], [end, out.clone().sub(end).normalize()]] as const) {
      const fitting = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 12, 20), m.metal);
      fitting.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      fitting.position.copy(pos);
      group.add(fitting);
    }
  }
}

// ---------- Materials ----------

type Mats = ReturnType<typeof materials>;

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Hexagonal pattern of round holes: white = metal, black = hole. */
function holesTexture() {
  return canvasTexture(64, (ctx) => {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = "#000";
    for (const [x, y] of [[16, 16], [48, 48], [16, 80], [48, -16], [-16, 48], [80, 16]]) {
      ctx.beginPath();
      ctx.arc(x, y, 14.5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Faint circuit traces for the motherboard, multiplied with its color. */
function tracesTexture() {
  return canvasTexture(1024, (ctx) => {
    ctx.fillStyle = "#c9c9c9";
    ctx.fillRect(0, 0, 1024, 1024);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 260; i++) {
      ctx.strokeStyle = rnd() > 0.5 ? "rgba(255,255,255,0.5)" : "rgba(110,110,110,0.45)";
      ctx.lineWidth = 1 + rnd() * 1.6;
      let x = rnd() * 1024;
      let y = rnd() * 1024;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 4; k++) {
        const len = 20 + rnd() * 150;
        const dir = Math.floor(rnd() * 8) * (Math.PI / 4);
        x += Math.cos(dir) * len;
        y += Math.sin(dir) * len;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, 7);
      ctx.fill();
    }
  });
}

function haloTexture() {
  return canvasTexture(128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 18, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,0.25)");
    g.addColorStop(0.45, "rgba(255,255,255,0.5)");
    g.addColorStop(0.62, "rgba(255,255,255,0.18)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
}

/** Light that slowly runs through all hues: around a ring, or along y. */
function rainbowMaterial(time: { value: number }, ring: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: { time },
    vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float time; varying vec3 vPos;
      void main() {
        float h = ${ring ? "atan(vPos.y, vPos.x) / 6.2832" : "vPos.y / 160.0"} + time * 0.18;
        vec3 c = 0.55 + 0.45 * cos(6.2832 * (h + vec3(0.0, 0.33, 0.67)));
        gl_FragColor = vec4(c * 1.15, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

function materials(looks: Looks) {
  const std = (color: string, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const light = isLight(looks.caseColor);
  const shroudColor = shade(looks.caseColor, light ? -0.08 : 0.06);
  const holes = holesTexture();
  const time = { value: 0 };
  const cache = new Map<string, THREE.Material>();
  const cached = <M extends THREE.Material>(key: string, make: () => M) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key) as M;
  };

  return {
    time,
    solid: std(looks.caseColor, 0.5, 0.35),
    inner: std(shade(looks.caseColor, light ? -0.12 : 0.03), 0.6, 0.35),
    // Tinted pane, and a second pane that only adds reflections (they'd be lost on a nearly clear material).
    glass: new THREE.MeshStandardMaterial({ color: "#0e1418", transparent: true, opacity: 0.16, roughness: 0.1, depthWrite: false }),
    glare: new THREE.MeshPhysicalMaterial({
      color: "#000000",
      roughness: 0.03,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.5,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    print: std("#0c0d0f", 0.35, 0.1),
    /** Perforated panel. `repeat`: how many times the hole pattern fits; `scale` for round grilles. */
    mesh(repeat: [number, number], color = looks.caseColor, scale = 0) {
      const map = holes.clone();
      map.repeat.set(scale || repeat[0], scale || repeat[1]);
      map.needsUpdate = true;
      return new THREE.MeshStandardMaterial({
        color,
        roughness: 0.55,
        metalness: 0.4,
        alphaMap: map,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    },
    shroudColor,
    shroud: std(shroudColor, 0.55, 0.3),
    foot: std(shade(looks.caseColor, light ? -0.2 : 0.08), 0.5, 0.3),
    rubber: std("#0f1012", 0.95, 0),
    board: std(looks.boardColor, 0.65, 0.15, { map: tracesTexture() }),
    metal: std("#595d67", 0.32, 0.85),
    aluminium: std("#c3c7cf", 0.3, 0.9),
    nickel: std("#d5d8dd", 0.16, 1),
    brass: std("#b69a55", 0.35, 0.9),
    dark: std("#1a1b1f", 0.45, 0.25),
    gloss: std("#08090b", 0.05, 0.2),
    choke: std("#3b3d44", 0.55, 0.5),
    capacitor: std("#24262c", 0.35, 0.6),
    pin: std("#c9b26a", 0.3, 0.9),
    usb: std("#2b63c9", 0.5, 0.1),
    ram: std(looks.ramColor, 0.35, 0.7),
    ramTop: std(shade(looks.ramColor, 0.14), 0.3, 0.75),
    gpu: std(looks.gpuColor, 0.42, 0.45),
    gpuPlate: std(shade(looks.gpuColor, 0.1), 0.3, 0.75),
    gpuAccent: std(shade(looks.gpuColor, 0.35), 0.25, 0.85),
    fins: std("#a9adb6", 0.35, 0.85),
    radFins: std("#33353b", 0.55, 0.6),
    copper: std("#c77d4c", 0.22, 1),
    pcb: std("#14251b", 0.7, 0.1),
    slot: std(shade(looks.boardColor, -0.35), 0.6, 0.15),
    psu: std("#1b1c20", 0.55, 0.45),
    cable: std("#17181b", 0.85, 0),
    hose: std("#141518", 0.75, 0.05),
    fanFrame: std("#1f2024", 0.55, 0.15),
    blades: std("#2b2d33", 0.45, 0.1, { side: THREE.DoubleSide }),
    softLight: std("#dfe9ff", 0.4, 0, { emissive: "#cfe0ff", emissiveIntensity: 0.7 }),
    rainbow: rainbowMaterial(time, false),
    rainbowRing: rainbowMaterial(time, true),
    light: (color: string) => cached("light" + color, () => std(color, 0.4, 0, { emissive: color, emissiveIntensity: 0.9 })),
    /** Dark blades with a hint of the airflow color, when lights are off. */
    tintedBlades: (color: string) => cached("tint" + color, () => std(shade(color, -0.45), 0.5, 0.1, { side: THREE.DoubleSide })),
    /** Milky blades that glow from the ring's light. */
    litBlades: (color: string) =>
      cached("lit" + color, () => std(shade(color, -0.12), 0.45, 0, { side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.16 })),
    halo: (color: string) =>
      cached(
        "halo" + color,
        () =>
          new THREE.MeshBasicMaterial({
            color,
            map: haloTexture(),
            transparent: true,
            opacity: 0.32,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
      ),
  };
}

/** Frees the GPU memory of a model built by buildCaseModel. */
export function disposeModel(group: THREE.Object3D) {
  group.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) obj.dispose();
    const mesh = obj as THREE.Mesh;
    if (!mesh.geometry) return;
    mesh.geometry.dispose();
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const { alphaMap, map } = mat as THREE.MeshStandardMaterial;
      alphaMap?.dispose();
      map?.dispose();
      mat.dispose();
    }
  });
}
