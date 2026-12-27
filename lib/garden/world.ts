/**
 * The lay of the land. World units: x to the right, y up, z toward the visitor.
 * Kuoggle is about one unit across.
 */
import { clamp, lerp, noise, smooth } from "./util";

export const GROUND = { x: 0, z: 0.2, rx: 6.9, rz: 5.7 };
export const POND = { x: -2.9, z: 0.65, rx: 2.75, rz: 2.15 };
export const TREE = { x: 2.9, z: -2.4 };
export const WATER_LEVEL = -0.12;
export const WALK = { x: 0, z: 1.1, rx: 5.9, rz: 4.1, minZ: -1.9 };
export const START = { x: 1.95, z: 3.0 };

/** A shallow stream leaving the pond toward the visitor. */
export const STREAM: readonly (readonly [number, number])[] = [[-1.05, 1.95], [-0.05, 2.7], [0.5, 3.65], [0.65, 4.7], [1.15, 5.65], [1.55, 6.6], [2.05, 7.6], [2.35, 8.8]];

/** How far past the clearing the undergrowth carries on before the page takes over. */
export const WILD = 1.5;
export const STREAM_HALF = 0.34;

/** 1 at the water's edge, below 1 inside. */
export function pondDistance(x: number, z: number) {
  const dx = (x - POND.x) / POND.rx, dz = (z - POND.z) / POND.rz;
  const angle = Math.atan2(dz, dx);
  const wobble = 1 + 0.3 * (noise(Math.cos(angle) * 2.2 + 5, Math.sin(angle) * 2.2 + 5) - 0.5);
  return Math.hypot(dx, dz) / wobble;
}

/** Same measure for the stream: 1 at its banks. */
export function streamDistance(x: number, z: number) {
  let best = Infinity;
  for (let i = 0; i + 1 < STREAM.length; i += 1) {
    const [ax, az] = STREAM[i], [bx, bz] = STREAM[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best / (STREAM_HALF * (0.82 + 0.45 * noise(x * 2.1 + 3, z * 2.1)));
}

export const inPond = (x: number, z: number, grow = 1) => pondDistance(x, z) < grow;
export const inStream = (x: number, z: number, grow = 1) => streamDistance(x, z) < grow;
export const inWater = (x: number, z: number, grow = 1) => inPond(x, z, grow) || inStream(x, z, grow);

export function terrain(x: number, z: number) {
  let height = (noise(x * 0.6 + 9, z * 0.6 + 4) - 0.5) * 0.34;
  // The rise under the cliff and the ledge the gate stands on.
  const hill = Math.max(0, 1 - Math.hypot((x + 4.6) / 2.6, (z + 3.3) / 2.2));
  height += hill * hill * 1.5;
  const ledge = Math.max(0, 1 - Math.hypot((x - 4.45) / 1.9, (z + 3.9) / 1.35));
  height += smooth(0, 0.6, ledge) * 0.55;
  const stream = streamDistance(x, z);
  if (stream < 1.7) height = lerp(height, -0.24, smooth(1.7, 0.8, stream));
  const pond = pondDistance(x, z);
  if (pond < 1.16) height = lerp(height, -0.38, smooth(1.16, 0.93, pond));
  return height;
}

export function normalAt(x: number, z: number): [number, number, number] {
  const e = 0.12;
  const nx = terrain(x - e, z) - terrain(x + e, z), nz = terrain(x, z - e) - terrain(x, z + e);
  const size = Math.hypot(nx, 2 * e, nz);
  return [nx / size, (2 * e) / size, nz / size];
}

/** How far out from the middle of the clearing: 1 is its ragged edge. */
export const clearing = (x: number, z: number) => Math.hypot((x - GROUND.x) / GROUND.rx, (z - GROUND.z) / GROUND.rz);

export const PADS = [
  { x: -4.05, z: 0.45, r: 0.42, bloom: true },
  { x: -2.95, z: 1.75, r: 0.37, bloom: false },
  { x: -1.65, z: 0.25, r: 0.45, bloom: true },
  { x: -3.75, z: 1.75, r: 0.3, bloom: false },
  { x: -1.6, z: 1.35, r: 0.34, bloom: false },
  { x: -2.65, z: -0.15, r: 0.3, bloom: false },
];
export const padAt = (x: number, z: number) => PADS.findIndex(pad => Math.hypot(x - pad.x, z - pad.z) < pad.r * 1.2);

/** A small arched bridge over the stream. */
export const BRIDGE = { x: 0.52, z: 3.62, length: 1.7, width: 0.85, rise: 0.3 };
export const onBridge = (x: number, z: number) => Math.abs(x - BRIDGE.x) < BRIDGE.length / 2 && Math.abs(z - BRIDGE.z) < BRIDGE.width / 2;
export const bridgeHeight = (x: number) => 0.02 + BRIDGE.rise * Math.cos(clamp((x - BRIDGE.x) / BRIDGE.length, -0.5, 0.5) * Math.PI);

/** Stepping stones: from the bridge, past the stump, up to the gate. */
export const STONES: readonly (readonly [number, number])[] = [[1.75, 3.55], [2.55, 3.05], [3.35, 2.35], [3.8, 1.45], [3.85, 0.5], [3.95, -0.45], [4.3, -1.35], [4.4, -2.3], [1.45, 6.0], [1.85, 5.15]];

export const STUMP = { x: 4.9, z: 0.55 };
/** A great red gate on the ledge at the back. */
export const TORII = { x: 4.45, z: -3.75, width: 1.7, height: 1.9 };
export const BOOK = { x: 5.45, z: 1.75 };
export const DUMBBELL = { x: 4.45, z: 3.2 };
export const BRICK = { x: 2.95, z: 4.15 };
export const SIGN = { x: -0.9, z: 4.55 };
export const RING = { x: -3.9, z: 4.0, r: 0.85, count: 9 };
export const SNAIL = { z: 4.95, from: 1.9, to: 3.8 };
export const KNOT = { x: 2.85, y: 1.55, z: -1.55 };
export const BIRDHOUSE = { x: 3.65, y: 2.55, z: -1.7 };
export const MOON_POOL = { x: -2.35, z: 0.8, r: 0.6 };
export const WATERFALL = { x: -3.6, top: 2.75, z: -1.95, foot: WATER_LEVEL, width: 1.3 };
export const STONE_LANTERN = { x: 0.75, z: -0.75 };

/** Lantern anchors on the branches. */
export const LANTERNS = [
  { x: 0.1, y: 4.05, z: -1.34, drop: 1.2, tone: 0 },
  { x: 1.75, y: 3.5, z: -2.0, drop: 1.45, tone: 1 },
  { x: 5.25, y: 3.15, z: -1.1, drop: 0.9, tone: 2 },
  { x: -1.55, y: 4.42, z: -0.88, drop: 1.55, tone: 0 },
];
export const PINATA = { x: 5.35, y: 5.3, z: -2.15, drop: 2.0 };

/** Strings of little lights: from, to, sag. */
export const STRINGS: readonly (readonly [number, number, number, number, number, number, number])[] = [
  [-1.65, 4.4, -0.85, 1.75, 3.5, -2.0, 0.6],
  [2.9, 4.0, -2.0, 5.6, 5.2, -2.18, 0.7],
];

export const GLOW_CAPS: readonly (readonly [number, number, number, number])[] = [
  // x, z, size, tone
  [1.75, -1.35, 1, 0], [2.05, -1.05, 0.7, 0], [3.6, -1.5, 0.85, 1], [-5.8, 0.1, 0.9, 1], [-5.95, 0.55, 0.6, 1], [-0.2, -0.95, 0.75, 0], [5.8, 2.6, 0.75, 0],
];

/** Solid things Kuoggle goes round: x, z, radius. */
export const OBSTACLES: readonly (readonly [number, number, number])[] = [
  [TREE.x, TREE.z + 0.15, 1.25],
  [STUMP.x, STUMP.z, 0.55],
  [SIGN.x, SIGN.z, 0.28],
  [-4.6, -2.1, 1.0],
  [5.85, -0.8, 0.55],
  [STONE_LANTERN.x, STONE_LANTERN.z, 0.34],
];

export const blocked = (x: number, z: number) => OBSTACLES.some(([ox, oz, r]) => Math.hypot(x - ox, z - oz) < r + 0.22);

export function contain(x: number, z: number): [number, number] {
  const k = Math.hypot((x - WALK.x) / WALK.rx, (z - WALK.z) / WALK.rz);
  if (k > 1) {
    x = WALK.x + (x - WALK.x) / k;
    z = WALK.z + (z - WALK.z) / k;
  }
  return [x, Math.max(WALK.minZ, z)];
}

/** Where Kuoggle's feet rest. */
export function footing(x: number, z: number) {
  if (onBridge(x, z)) return bridgeHeight(x);
  if (padAt(x, z) >= 0) return WATER_LEVEL + 0.04;
  if (inPond(x, z, 0.97)) return WATER_LEVEL;
  return clamp(terrain(x, z), WATER_LEVEL - 0.05, 2);
}
