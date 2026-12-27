/**
 * Everything in the clearing, modelled. Things that move are tagged with a group
 * so the engine can swing, bob or hide them.
 */
import { mulberry32 } from "ascii-arcade/engine";
import { add, normalize, scale, type Vec3 } from "./gl";
import { Material } from "./glyphs";
import { Mesh, blade, blob, box, disc, lathe, leaf, tube, type Paint } from "./mesh";
import { TAU, clamp, lerp, mix, noise, shade, smooth, type RGB } from "./util";
import * as land from "./world";

export const Group = { still: 0, lantern: 1, pinata: 5, pad: 6, snail: 12, koi: 13, canopy: 14, bulbs: 15, brick: 16, sign: 17, book: 18, dumbbell: 19, caps: 20, ring: 21, gateLamp: 22 } as const;
export const GROUPS = 24;

export const lanternTones: readonly RGB[] = [[255, 158, 60], [255, 96, 78], [255, 204, 92], [92, 232, 208], [182, 138, 255]];

export type Scenery = {
  solid: Mesh;
  water: Mesh;
  fall: Mesh;
  /** Flower heads, where butterflies land. */
  blooms: Vec3[];
  /** The little bulbs strung between branches. */
  bulbs: Vec3[];
};

type Rand = () => number;
const pickFrom = <T,>(list: readonly T[], r: number) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

/** Where nothing grows: x, z, radius. */
const bare: readonly (readonly [number, number, number])[] = [
  [land.TREE.x, land.TREE.z + 0.1, 1.05], [land.STUMP.x, land.STUMP.z, 0.62], [land.BOOK.x, land.BOOK.z, 0.45], [land.BRICK.x, land.BRICK.z, 0.32],
  [land.DUMBBELL.x, land.DUMBBELL.z, 0.55], [land.STONE_LANTERN.x, land.STONE_LANTERN.z, 0.36], [land.SIGN.x, land.SIGN.z, 0.3],
  ...land.STONES.map(([x, z]) => [x, z, 0.38] as const),
];
const isBare = (x: number, z: number) => bare.some(([bx, bz, r]) => Math.hypot(x - bx, z - bz) < r) || (Math.abs(x - land.BRIDGE.x) < land.BRIDGE.length / 2 + 0.05 && Math.abs(z - land.BRIDGE.z) < land.BRIDGE.width / 2 + 0.05);

const underTree = (x: number, z: number) => smooth(0.5, 3.4, Math.hypot((x - 2.6) * 0.8, z + 2.0));

/* ------------------------------------------------------------------ ground */

function groundColor(x: number, z: number): RGB {
  const big = noise(x * 0.55 + 4, z * 0.55 + 7), fine = noise(x * 2.3, z * 2.3 + 9);
  let color = mix([24, 33, 38], [30, 64, 46], smooth(0.35, 0.7, big));
  color = mix(color, [26, 54, 62], smooth(0.55, 0.75, noise(x * 0.8 + 21, z * 0.8)));
  const worn = Math.max(0, ...land.STONES.map(([sx, sz]) => 1 - Math.hypot(x - sx, z - sz) / 0.75));
  color = mix(color, [80, 72, 60], clamp(worn * 1.3));
  const bank = Math.min(land.pondDistance(x, z), land.streamDistance(x, z) * 0.95);
  if (bank < 1.3) color = mix(color, [38, 40, 38], smooth(1.3, 1.0, bank));
  return shade(color, (0.62 + fine * 0.42) * (0.55 + 0.45 * underTree(x, z)));
}

function ground(mesh: Mesh) {
  const step = 0.2;
  const spanX = land.GROUND.rx * (land.WILD + 0.02), spanZ = land.GROUND.rz * (land.WILD + 0.02);
  const nx = Math.ceil((spanX * 2) / step), nz = Math.ceil((spanZ * 2) / step);
  const ids: number[] = [];
  for (let j = 0; j <= nz; j += 1) {
    for (let i = 0; i <= nx; i += 1) {
      const x = land.GROUND.x - spanX + (i / nx) * spanX * 2 + (noise(i * 0.7, j * 0.7) - 0.5) * 0.08;
      const z = land.GROUND.z - spanZ + (j / nz) * spanZ * 2 + (noise(j * 0.7, i * 0.7) - 0.5) * 0.08;
      const out = land.clearing(x, z);
      ids.push(out < land.WILD ? mesh.vertex([x, land.terrain(x, z), z], land.normalAt(x, z), { color: shade(groundColor(x, z), 1 - 0.4 * smooth(1.0, land.WILD, out)), material: Material.ground }) : -1);
    }
  }
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const a = ids[j * (nx + 1) + i], b = ids[j * (nx + 1) + i + 1], c = ids[(j + 1) * (nx + 1) + i + 1], d = ids[(j + 1) * (nx + 1) + i];
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) mesh.quad(a, d, c, b);
    }
  }
}

/* ------------------------------------------------------------------- grass */

const grassTones: readonly (readonly [RGB, RGB])[] = [
  [[14, 50, 40], [72, 156, 110]], [[20, 58, 36], [112, 170, 88]], [[12, 44, 56], [62, 142, 142]],
  [[30, 58, 34], [160, 176, 96]], [[16, 54, 60], [110, 188, 176]],
];

function tuft(mesh: Mesh, rand: Rand, cx: number, cz: number, height: number, blades: number, tone: readonly [RGB, RGB], spread: number, lit: number) {
  for (let i = 0; i < blades; i += 1) {
    const x = cx + (rand() - 0.5) * spread, z = cz + (rand() - 0.5) * spread * 0.8;
    if (land.inWater(x, z, 0.98)) continue;
    const h = height * (0.6 + rand() * 0.75);
    blade(mesh, [x, land.terrain(x, z) - 0.02, z], h, (rand() - 0.5) * 1.1, (rand() - 0.5) * 0.7, 0.034 + rand() * 0.02,
      shade(tone[0], lit), shade(tone[1], lit * (0.8 + rand() * 0.45)), { color: [0, 0, 0], material: Material.grass, sway: 1, seed: rand() });
  }
}

function grass(mesh: Mesh, rand: Rand) {
  // Short turf.
  for (let i = 0; i < 5200; i += 1) {
    const a = rand() * TAU, r = Math.sqrt(rand()) * 1.07;
    const x = land.GROUND.x + Math.cos(a) * land.GROUND.rx * r, z = land.GROUND.z + Math.sin(a) * land.GROUND.rz * r;
    if (land.inWater(x, z, 1.06) || isBare(x, z)) continue;
    const patch = noise(x * 0.55 + 1, z * 0.55 + 6);
    const tone = grassTones[Math.floor(patch * 0.999 * grassTones.length)];
    const height = 0.07 + noise(x * 0.9 + 12, z * 0.9) * 0.2 + (r > 0.86 ? 0.08 : 0);
    tuft(mesh, rand, x, z, height, 2 + Math.floor(rand() * 3), tone, 0.16, 0.55 + 0.45 * underTree(x, z));
  }
  // Tall tufts round rocks, water and the edges, where the frog can hide.
  for (let i = 0; i < 420; i += 1) {
    const a = rand() * TAU, r = 0.72 + rand() * 0.36;
    const x = land.GROUND.x + Math.cos(a) * land.GROUND.rx * r, z = land.GROUND.z + Math.sin(a) * land.GROUND.rz * r;
    const nearWater = land.pondDistance(x, z) < 1.25 && land.pondDistance(x, z) > 1.04;
    if (land.inWater(x, z, 1.05) || isBare(x, z) || (!nearWater && rand() < 0.45)) continue;
    tuft(mesh, rand, x, z, 0.3 + rand() * 0.34, 4 + Math.floor(rand() * 4), pickFrom(grassTones, rand()), 0.22, 0.9);
  }
  // Dark foreground with pale tips.
  for (let i = 0; i < 260; i += 1) {
    const x = (rand() - 0.5) * 12.4, z = 4.6 + rand() * 1.55 - Math.abs(x) * 0.12;
    if (land.inWater(x, z, 1.02) || isBare(x, z) || land.clearing(x, z) > 1.08) continue;
    tuft(mesh, rand, x, z, 0.34 + rand() * 0.42, 4 + Math.floor(rand() * 3), [[8, 30, 32], [128, 182, 156]], 0.2, 0.85);
  }
}

/* ----------------------------------------------------------------- flowers */

type Flower = "daisy" | "tulip" | "lupine" | "poppy" | "cosmos" | "bluebell" | "marigold" | "sunflower" | "hydrangea";

const patches: readonly (readonly [Flower, number, number, number, number, readonly RGB[]])[] = [
  // kind, x, z, spread, count, colours
  ["lupine", 0.85, -2.15, 0.75, 12, [[146, 108, 255], [190, 130, 255], [102, 136, 255]]],
  ["lupine", 5.35, -1.65, 0.45, 6, [[214, 126, 244], [146, 108, 255]]],
  ["lupine", -5.65, 1.85, 0.45, 6, [[102, 136, 255], [190, 130, 255]]],
  ["sunflower", -1.85, -2.3, 0.6, 6, [[255, 196, 40]]],
  ["hydrangea", 1.55, -0.55, 0.32, 3, [[104, 152, 255], [172, 124, 255]]],
  ["hydrangea", 5.45, -2.5, 0.45, 3, [[112, 206, 255], [186, 138, 255]]],
  ["daisy", 5.1, -0.5, 0.45, 9, [[236, 240, 255], [255, 232, 206]]],
  ["daisy", 0.35, 0.35, 0.55, 10, [[236, 240, 255], [255, 204, 236]]],
  ["daisy", -0.75, 3.35, 0.45, 7, [[236, 240, 255]]],
  ["tulip", 4.8, -0.75, 0.4, 8, [[255, 62, 104], [255, 190, 52], [255, 116, 180]]],
  ["tulip", 3.0, 0.95, 0.45, 7, [[255, 130, 52], [255, 62, 104]]],
  ["poppy", 5.75, 2.25, 0.55, 9, [[255, 54, 44], [255, 100, 40]]],
  ["poppy", 2.95, 1.75, 0.35, 5, [[255, 54, 44]]],
  ["cosmos", 3.75, 3.5, 0.6, 10, [[255, 118, 208], [255, 188, 232], [220, 82, 196]]],
  ["cosmos", 2.45, 4.75, 0.4, 6, [[255, 158, 218]]],
  ["cosmos", -0.55, 2.9, 0.3, 4, [[236, 240, 255], [255, 158, 218]]],
  ["bluebell", -5.15, 2.85, 0.5, 9, [[84, 140, 255], [124, 172, 255]]],
  ["bluebell", -2.55, 3.75, 0.4, 6, [[104, 120, 255]]],
  ["marigold", -1.9, 4.5, 0.6, 10, [[255, 146, 28], [255, 188, 40], [255, 112, 26]]],
  ["marigold", 4.95, 3.95, 0.45, 7, [[255, 166, 32]]],
];

const stem: RGB = [40, 98, 64];

function beds(mesh: Mesh, blooms: Vec3[], rand: Rand, list: typeof patches) {
  for (const [kind, px, pz, spread, count, colors] of list) {
    for (let i = 0; i < count; i += 1) {
      const x = px + (rand() - 0.5) * spread * 2, z = pz + (rand() - 0.5) * spread * 1.3;
      if (land.inWater(x, z, 1.02) || isBare(x, z)) continue;
      const color = pickFrom(colors, rand());
      const tall = { daisy: 0.26, tulip: 0.34, lupine: 0.6, poppy: 0.34, cosmos: 0.42, bluebell: 0.36, marigold: 0.18, sunflower: 1.0, hydrangea: 0.3 }[kind] * (0.75 + rand() * 0.45);
      const y = land.terrain(x, z);
      const top: Vec3 = [x + (rand() - 0.5) * 0.08, y + tall, z + (rand() - 0.5) * 0.06];
      const seed = rand();
      const petal: Paint = { color, material: Material.flower, glow: 0.28, sway: 0.7, seed };
      tube(mesh, [[x, y, z], [(x + top[0]) / 2 + 0.02, y + tall * 0.55, (z + top[2]) / 2], top], () => 0.012, { color: stem, material: Material.grass, seed }, { sides: 4, rows: 3, sway: t => t * t * 0.7 });
      blooms.push([top[0], top[1] + 0.06, top[2]]);
      if (kind === "daisy" || kind === "cosmos") {
        const petals = kind === "daisy" ? 7 : 6;
        const size = kind === "daisy" ? 0.13 : 0.17;
        for (let k = 0; k < petals; k += 1) {
          const a = (k / petals) * TAU + seed * TAU;
          const out: Vec3 = [Math.cos(a), 0.25, Math.sin(a)];
          leaf(mesh, add(top, scale(out, size * 0.55)), out, [0, 1, 0.3], size, size * 0.55, petal);
        }
        disc(mesh, [top[0], top[1] + 0.025, top[2]], 0.04, { ...petal, color: [255, 200, 50], glow: 0.55 }, 6);
      } else if (kind === "tulip") {
        lathe(mesh, top, [[0.02, -0.03], [0.075, 0.03], [0.07, 0.11], [0.035, 0.15]], 7, petal);
        leaf(mesh, [x + 0.07, y + tall * 0.35, z], [0.5, 1, 0], [0, 0.3, 1], 0.24, 0.06, { color: [44, 118, 76], material: Material.grass, sway: 0.4, seed });
      } else if (kind === "poppy") {
        for (let k = 0; k < 4; k += 1) {
          const a = (k / 4) * TAU + seed * TAU;
          const out: Vec3 = [Math.cos(a), 0.5, Math.sin(a)];
          leaf(mesh, add(top, scale(out, 0.07)), out, [-Math.cos(a) * 0.4, 1, -Math.sin(a) * 0.4], 0.16, 0.15, petal);
        }
        blob(mesh, [top[0], top[1] + 0.04, top[2]], [0.03, 0.03, 0.03], { ...petal, color: [40, 16, 24], glow: 0 }, { rings: 4, segments: 6 });
      } else if (kind === "lupine") {
        for (let k = 0; k < 9; k += 1) {
          const t = k / 9;
          const a = k * 2.4;
          blob(mesh, [top[0] + Math.cos(a) * 0.045 * (1 - t), y + tall * (0.42 + t * 0.7), top[2] + Math.sin(a) * 0.045 * (1 - t)], [0.055 - t * 0.03, 0.04, 0.05 - t * 0.026],
            { ...petal, color: shade(color, 0.75 + t * 0.55), sway: 0.45 + t * 0.4 }, { rings: 4, segments: 6 });
        }
      } else if (kind === "bluebell") {
        for (let k = 0; k < 3; k += 1) {
          const side = k % 2 ? 1 : -1;
          lathe(mesh, [top[0] + side * 0.06, top[1] - 0.06 - k * 0.085, top[2]], [[0.05, -0.02], [0.035, 0.045], [0.008, 0.065]], 6, petal);
        }
      } else if (kind === "marigold") {
        blob(mesh, top, [0.085, 0.055, 0.085], petal, { rings: 5, segments: 8, rough: 0.45, seed: seed * 20 });
      } else if (kind === "sunflower") {
        const face = normalize([(rand() - 0.5) * 0.4, 0.45, 1]);
        const side: Vec3 = [1, 0, 0];
        const up = normalize([0, face[2], -face[1]]);
        for (let k = 0; k < 13; k += 1) {
          const a = (k / 13) * TAU;
          const out = add(scale(side, Math.cos(a)), scale(up, Math.sin(a)));
          leaf(mesh, add(top, scale(out, 0.17)), out, face, 0.17, 0.08, petal);
        }
        blob(mesh, add(top, scale(face, 0.03)), [0.095, 0.095, 0.05], { ...petal, color: [96, 56, 28], glow: 0 }, { rings: 6, segments: 9, rough: 0.3, seed: 3 });
        for (const s of [-1, 1]) leaf(mesh, [x + s * 0.13, y + tall * 0.45, z], [s, 0.3, 0], [0, 1, 0.4], 0.26, 0.11, { color: [48, 112, 68], material: Material.leaf, sway: 0.4, seed });
      } else {
        for (let k = 0; k < 16; k += 1) {
          const a = rand() * TAU, r = Math.sqrt(rand()) * 0.17;
          disc(mesh, [top[0] + Math.cos(a) * r, top[1] + (0.2 - r) * 0.5 + (rand() - 0.5) * 0.05, top[2] + Math.sin(a) * r * 0.8], 0.045, { ...petal, color: shade(color, 0.75 + rand() * 0.55) }, 4);
        }
      }
    }
  }
}

const hues: readonly RGB[] = [[232, 238, 255], [130, 166, 255], [255, 132, 196], [255, 204, 70], [176, 132, 255], [255, 112, 96], [110, 236, 214]];

function flowers(mesh: Mesh, blooms: Vec3[], rand: Rand) {
  beds(mesh, blooms, rand, patches);
  // Lots of tiny blossoms, glittering like stars in the dark turf.
  for (let i = 0; i < 1000; i += 1) {
    const x = (rand() - 0.5) * 13.2, z = -4 + rand() * 10.2;
    if (land.clearing(x, z) > 1.0 || land.inWater(x, z, 1.04) || isBare(x, z)) continue;
    const cluster = noise(x * 1.1 + 20, z * 1.1);
    if (cluster < 0.47) continue;
    const color = rand() < 0.55 ? hues[rand() < 0.7 ? 0 : 1] : hues[Math.floor(noise(x * 0.7 + 31, z * 0.7 + 3) * 2.99 + rand() * 4) % hues.length];
    const y = land.terrain(x, z) + 0.05 + rand() * 0.14;
    disc(mesh, [x, y, z], 0.022 + rand() * 0.02, { color, material: Material.flower, glow: 0.45 + rand() * 0.35, sway: 0.5, seed: rand() }, 4, 0, rand() * TAU);
  }
}

/* --------------------------------------------------------------- outskirts */

const wildBeds: typeof patches = [
  ["daisy", -7.4, 3.6, 0.8, 8, [[236, 240, 255]]],
  ["cosmos", 7.7, 0.9, 0.7, 7, [[255, 118, 208], [255, 188, 232]]],
  ["bluebell", -5.9, 6.1, 0.8, 9, [[84, 140, 255], [124, 172, 255]]],
  ["marigold", 6.4, 5.7, 0.8, 9, [[255, 146, 28], [255, 188, 40]]],
  ["poppy", -1.9, 7.3, 0.8, 8, [[255, 54, 44], [255, 100, 40]]],
  ["daisy", 3.7, 7.0, 0.7, 6, [[236, 240, 255], [255, 204, 236]]],
  ["lupine", 8.1, -2.4, 0.6, 5, [[146, 108, 255], [214, 126, 244]]],
  ["tulip", -8.1, -0.6, 0.5, 6, [[255, 62, 104], [255, 190, 52]]],
  ["hydrangea", -7.3, -2.8, 0.5, 3, [[104, 152, 255], [172, 124, 255]]],
  ["cosmos", 0.3, 7.8, 0.5, 5, [[255, 158, 218]]],
];

const bushes: readonly (readonly [number, number, number])[] = [
  [-7.9, 2.0, 0.75], [-7.0, 5.2, 0.9], [-4.3, 7.1, 0.7], [2.9, 7.9, 0.6], [5.3, 6.9, 0.8], [7.9, 3.3, 0.85],
  [8.5, -0.7, 0.7], [-8.7, 0.9, 0.6], [-7.0, -3.8, 1.0], [7.5, -4.1, 0.9], [-3.0, 8.1, 0.55],
];

/** Where the clearing runs wild, so there is something to thin out into the page. */
function outskirts(mesh: Mesh, rand: Rand) {
  const somewhere = (): [number, number, number] => {
    const a = rand() * TAU, r = Math.sqrt(1.02 ** 2 + rand() * (land.WILD ** 2 - 1.02 ** 2));
    return [land.GROUND.x + Math.cos(a) * land.GROUND.rx * r, land.GROUND.z + Math.sin(a) * land.GROUND.rz * r, r];
  };
  for (let i = 0; i < 2100; i += 1) {
    const [x, z, r] = somewhere();
    if (land.inWater(x, z, 1.08) || rand() < 0.7 * smooth(1.08, land.WILD, r)) continue;
    const tall = rand() < 0.1;
    tuft(mesh, rand, x, z, tall ? 0.36 + rand() * 0.34 : 0.09 + rand() * 0.2, tall ? 5 : 2 + Math.floor(rand() * 3), pickFrom(grassTones, rand()), 0.2, tall ? 0.8 : 0.6);
  }
  for (let i = 0; i < 800; i += 1) {
    const [x, z] = somewhere();
    if (land.inWater(x, z, 1.04) || noise(x * 1.1 + 20, z * 1.1) < 0.5) continue;
    disc(mesh, [x, land.terrain(x, z) + 0.05 + rand() * 0.14, z], 0.022 + rand() * 0.02, { color: pickFrom(hues, rand()), material: Material.flower, glow: 0.3 + rand() * 0.3, sway: 0.5, seed: rand() }, 4, 0, rand() * TAU);
  }
  beds(mesh, [], rand, wildBeds);
  for (let i = 0; i < 26; i += 1) {
    const [x, z] = somewhere();
    if (land.inWater(x, z, 1.1)) continue;
    const size = 0.12 + rand() * 0.3;
    rock(mesh, x, land.terrain(x, z) + size * 0.3, z, size * 1.2, size * 0.75, size, i * 5.3, [70, 80, 104], 0.6);
  }
  const greens: readonly RGB[] = [[36, 92, 74], [48, 114, 72], [30, 84, 96], [74, 132, 86]];
  bushes.forEach(([x, z, size], i) => {
    const y = land.terrain(x, z);
    const tone = greens[i % greens.length];
    for (let k = 0; k < 90; k += 1) {
      const a = rand() * TAU, up = rand(), reach = size * Math.cbrt(rand());
      const out: Vec3 = [Math.cos(a) * (1 - up * 0.5), up, Math.sin(a) * (1 - up * 0.5)];
      leaf(mesh, [x + out[0] * reach, y + 0.08 + up * reach * 0.9, z + out[2] * reach * 0.8], out, [0, 1, 0.3], 0.22, 0.11,
        { color: shade(tone, 0.6 + rand() * 0.8), material: Material.leaf, sway: 0.35, seed: rand() });
    }
  });
}

/* ------------------------------------------------------------------- rocks */

function rock(mesh: Mesh, x: number, y: number, z: number, rx: number, ry: number, rz: number, seed: number, tone: RGB = [78, 84, 104], detail = 1) {
  blob(mesh, [x, y, z], [rx, ry, rz], { color: tone, material: Material.rock, seed }, { rings: Math.round(9 * detail), segments: Math.round(12 * detail), rough: 0.55, seed });
}

function cliffs(mesh: Mesh, rand: Rand) {
  const wall: readonly (readonly number[])[] = [
    [-3.6, 1.1, -2.88, 0.95, 1.62, 0.72], [-4.78, 0.75, -2.4, 0.82, 1.4, 0.85], [-5.6, 0.35, -1.65, 0.7, 0.8, 0.75],
    [-2.42, 0.6, -2.45, 0.66, 1.25, 0.72], [-2.8, 1.9, -2.95, 0.66, 0.85, 0.62], [-4.5, 2.0, -2.95, 0.8, 0.85, 0.7],
    [-3.7, 2.3, -3.6, 1.2, 0.85, 0.75], [-5.25, 1.2, -3.25, 0.75, 1.05, 0.7], [-1.72, 0.3, -2.95, 0.62, 0.75, 0.6],
    [-4.6, 2.55, -3.75, 0.65, 0.65, 0.55], [-2.65, 1.3, -3.6, 0.8, 1.1, 0.6],
  ];
  wall.forEach(([x, y, z, w, h, d], i) => rock(mesh, x, y, z, w, h, d, 11 + i * 3.7, [74, 82, 106], 1.4));
  // The ledge under the gate.
  const ledge: readonly (readonly number[])[] = [
    [3.35, 0.05, -3.55, 0.6, 0.55, 0.5], [3.9, 0.02, -3.15, 0.55, 0.45, 0.45], [5.35, 0.05, -3.35, 0.65, 0.55, 0.55],
    [5.85, 0.3, -4.1, 0.6, 0.8, 0.55], [3.0, 0.15, -4.25, 0.7, 0.75, 0.55], [4.55, -0.05, -3.05, 0.5, 0.4, 0.4],
  ];
  ledge.forEach(([x, y, z, w, h, d], i) => rock(mesh, x, y, z, w, h, d, 40 + i * 2.3, [82, 84, 100]));
  for (const [x, z, r] of [[5.85, -0.85, 0.55], [6.25, -0.3, 0.3], [-6.0, 2.9, 0.34], [-0.45, -0.55, 0.22], [1.95, -2.9, 0.4], [-5.8, -0.4, 0.45]] as const) {
    rock(mesh, x, land.terrain(x, z) + r * 0.4, z, r, r * 0.8, r * 0.9, x * 7, [84, 92, 112]);
  }
  // Stones round the pond, thicker along the back.
  for (let i = 0; i < 70; i += 1) {
    const a = (i / 70) * TAU + rand() * 0.08;
    let radius = 0.8;
    while (radius < 1.35 && land.pondDistance(land.POND.x + Math.cos(a) * land.POND.rx * radius, land.POND.z + Math.sin(a) * land.POND.rz * radius) < 1.015) radius += 0.02;
    const x = land.POND.x + Math.cos(a) * land.POND.rx * radius, z = land.POND.z + Math.sin(a) * land.POND.rz * radius;
    if (land.inStream(x, z, 1.25) || rand() < (Math.sin(a) > 0.45 ? 0.55 : 0.2)) continue;
    const size = 0.09 + rand() * (Math.sin(a) > 0.45 ? 0.1 : 0.2);
    rock(mesh, x, -0.05, z, size * 1.3, size * 0.85, size, i * 1.7, [88, 96, 118], 0.6);
  }
  // Pebbles along the stream.
  for (let i = 0; i < 110; i += 1) {
    const s = Math.floor(rand() * (land.STREAM.length - 1)), t = rand();
    const [ax, az] = land.STREAM[s], [bx, bz] = land.STREAM[s + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const side = (rand() < 0.5 ? -1 : 1) * (land.STREAM_HALF * (1.02 + rand() * 0.25));
    const x = lerp(ax, bx, t) + (-(bz - az) / len) * side, z = lerp(az, bz, t) + ((bx - ax) / len) * side;
    if (land.inPond(x, z, 1.05) || Math.hypot(x - land.BRIDGE.x, z - land.BRIDGE.z) < 0.7) continue;
    const size = 0.05 + rand() * 0.07;
    rock(mesh, x, -0.08, z, size * 1.2, size * 0.8, size, i * 3.1, [92, 102, 120], 0.45);
  }
  // Stepping stones.
  land.STONES.forEach(([x, z], i) => blob(mesh, [x + (rand() - 0.5) * 0.1, land.terrain(x, z) - 0.02, z], [0.36, 0.07, 0.3], { color: [120, 116, 126], material: Material.stone, seed: i }, { rings: 6, segments: 10, rough: 0.3, seed: i * 5 + 2 }));
}

/* -------------------------------------------------------------------- tree */

const bark: Paint = { color: [136, 94, 68], material: Material.bark };

function tree(mesh: Mesh) {
  const limbs: readonly (readonly [readonly Vec3[], number, number, number])[] = [
    // path, base radius, tip radius, twist
    [[[2.95, -0.3, -2.4], [3.45, 0.9, -2.28], [2.72, 1.95, -2.52], [2.6, 2.85, -2.38], [3.05, 3.6, -2.5], [3.38, 4.3, -2.72]], 0.86, 0.42, 1.5],
    [[[2.7, 2.45, -2.4], [1.85, 3.5, -2.05], [0.75, 3.85, -1.66], [0.1, 4.08, -1.34], [-0.85, 4.45, -1.05], [-1.95, 4.45, -0.8]], 0.4, 0.05, 1.8],
    [[[2.85, 2.95, -2.45], [3.9, 3.7, -2.15], [4.55, 3.45, -1.6], [5.25, 3.18, -1.1], [6.05, 3.5, -0.85]], 0.32, 0.045, 2.0],
    [[[2.85, 3.75, -2.55], [2.25, 4.95, -2.68], [1.3, 5.5, -2.45], [0.45, 5.55, -2.25], [-0.3, 6.05, -2.0]], 0.33, 0.045, 1.6],
    [[[3.2, 4.0, -2.62], [4.05, 5.05, -2.75], [4.85, 5.45, -2.5], [5.6, 5.25, -2.18], [6.3, 4.8, -1.9]], 0.3, 0.045, 1.7],
    [[[3.3, 4.2, -2.7], [2.95, 5.25, -3.05], [3.5, 6.05, -3.2], [3.05, 6.75, -3.35]], 0.34, 0.04, 1.9],
    [[[1.15, 3.75, -1.76], [0.95, 4.55, -1.9], [0.25, 4.95, -1.7]], 0.11, 0.02, 1.6],
    [[[-0.45, 4.3, -1.15], [-0.95, 3.8, -0.75], [-1.35, 3.75, -0.5]], 0.09, 0.02, 1.6],
    [[[4.55, 3.45, -1.6], [4.6, 4.1, -1.45], [5.1, 4.45, -1.35]], 0.1, 0.02, 1.6],
    [[[1.65, 5.35, -2.55], [1.4, 6.15, -2.8], [1.85, 6.6, -3.0]], 0.11, 0.02, 1.6],
    [[[2.75, 1.7, -2.3], [1.95, 2.35, -1.75], [1.25, 2.25, -1.45], [0.85, 2.6, -1.25]], 0.17, 0.025, 2.2],
  ];
  limbs.forEach(([path, base, tip, twist], i) => {
    const flare = i === 0 ? 0.75 : 0;
    tube(mesh, path, t => lerp(base, tip, t ** 0.85) * (1 + flare * Math.max(0, 0.22 - t) * 3.4), bark, { sides: i ? 9 : 22, ridge: i ? 0.14 : 0.2, twist, seed: i * 7 + 1 });
  });
  const roots: readonly (readonly [readonly Vec3[], number])[] = [
    [[[2.65, 0.75, -2.05], [2.1, 0.18, -1.55], [1.45, 0.08, -1.3], [0.8, -0.1, -1.32]], 0.34],
    [[[3.35, 0.75, -2.05], [3.7, 0.2, -1.4], [4.05, 0.08, -0.92], [4.55, -0.12, -0.8]], 0.32],
    [[[2.45, 0.65, -2.45], [1.75, 0.14, -2.65], [0.9, -0.08, -3.05]], 0.3],
    [[[3.55, 0.65, -2.45], [4.3, 0.14, -2.75], [5.15, -0.08, -2.75]], 0.28],
    [[[3.0, 0.65, -1.85], [2.85, 0.16, -1.15], [3.2, -0.1, -0.55]], 0.25],
    [[[2.6, 0.5, -1.9], [2.15, 0.1, -1.05], [1.65, -0.1, -0.75]], 0.18],
  ];
  roots.forEach(([path, base], i) => tube(mesh, path, t => lerp(base, 0.03, t ** 0.7), bark, { sides: 9, ridge: 0.2, twist: 1.2, seed: 40 + i }));
  // The hollow where the owl lives.
  blob(mesh, [land.KNOT.x, land.KNOT.y, land.KNOT.z - 0.04], [0.28, 0.38, 0.12], { color: [8, 5, 6], material: Material.bark }, { rings: 7, segments: 12 });
  for (let k = 0; k < 14; k += 1) {
    const a = (k / 14) * TAU;
    blob(mesh, [land.KNOT.x + Math.cos(a) * 0.31, land.KNOT.y + Math.sin(a) * 0.41, land.KNOT.z + 0.02], [0.08, 0.08, 0.08], { color: [154, 104, 74], material: Material.bark }, { rings: 4, segments: 6, rough: 0.5, seed: k });
  }
  // A birdhouse nailed to the trunk.
  const h = land.BIRDHOUSE;
  box(mesh, [h.x, h.y, h.z], [0.46, 0.46, 0.36], { color: [170, 112, 68], material: Material.wood });
  for (const side of [-1, 1]) box(mesh, [h.x + side * 0.14, h.y + 0.31, h.z], [0.38, 0.09, 0.46], { color: [192, 58, 48], material: Material.wood, glow: 0.05 }, 0, -side * 0.62);
  blob(mesh, [h.x, h.y + 0.02, h.z + 0.18], [0.09, 0.09, 0.03], { color: [6, 4, 6], material: Material.wood }, { rings: 5, segments: 8 });
}

const leafTones: readonly RGB[] = [[100, 156, 106], [72, 136, 124], [156, 176, 86], [46, 92, 70], [206, 180, 76], [92, 168, 144]];

function canopy(mesh: Mesh, rand: Rand) {
  const clusters: readonly (readonly number[])[] = [
    // x, y, z, radius, sprigs
    [-2.05, 4.8, -0.85, 0.62, 18], [-0.95, 5.3, -1.4, 0.62, 15], [-0.35, 6.2, -2.05, 0.78, 24], [1.1, 6.15, -2.55, 0.78, 22],
    [2.15, 6.55, -3.0, 0.82, 24], [3.2, 6.85, -3.4, 0.82, 22], [4.5, 6.2, -2.9, 0.82, 24], [5.65, 5.6, -2.35, 0.72, 22],
    [6.3, 4.75, -1.85, 0.58, 14], [6.05, 3.8, -0.85, 0.5, 13], [2.0, 5.55, -3.9, 0.95, 18], [4.4, 5.3, -4.0, 0.85, 14],
    [0.4, 5.45, -3.3, 0.72, 13], [-1.4, 3.75, -0.5, 0.3, 8], [1.0, 4.25, -1.6, 0.34, 8], [5.15, 3.75, -1.15, 0.36, 9],
    [3.9, 5.55, -2.6, 0.5, 12], [0.8, 2.75, -1.2, 0.26, 6],
  ];
  for (const [cx, cy, cz, radius, sprigs] of clusters) {
    const tone = leafTones[Math.floor(rand() * 4)];
    for (let s = 0; s < sprigs; s += 1) {
      const a = rand() * TAU, lift = (rand() - 0.45) * 2, reach = Math.cbrt(rand()) * radius;
      const bx = cx + Math.cos(a) * reach, by = cy + lift * reach * 0.55, bz = cz + Math.sin(a) * reach * 0.75;
      const outward = Math.atan2(by - cy - 0.2, bx - cx) + (rand() - 0.5) * 1.3;
      const dir: Vec3 = normalize([Math.cos(outward), Math.sin(outward) - 0.4, (rand() - 0.3) * 0.8]);
      const lit = 0.55 + 0.6 * clamp((by - cy) / radius + 0.55) + (rand() < 0.08 ? 0.5 : 0);
      const color = shade(rand() < 0.14 ? leafTones[4] : rand() < 0.24 ? pickFrom(leafTones, rand()) : tone, lit);
      const seed = rand();
      for (let k = 0; k < 7; k += 1) {
        const t = k / 6;
        const side = k === 6 ? 0 : k % 2 ? 1 : -1;
        const across: Vec3 = normalize([-dir[1], dir[0], 0]);
        const spread = add(scale(dir, 0.55), scale(across, side * 0.8));
        const at = add([bx, by, bz], add(scale(dir, t * 0.32), scale(across, side * 0.055)));
        leaf(mesh, at, side ? spread : dir, [across[0] * side * 0.2, 0.75, 0.6], 0.17, 0.062, { color, material: Material.leaf, sway: 0.25 + t * 0.3, group: Group.canopy, seed: seed + k * 0.03, glow: 0.02 });
      }
    }
  }
  // Vines and moss trailing from the limbs, with a few glowing seed pods.
  const vines: readonly (readonly [number, number, number, number])[] = [
    [-1.6, 4.42, -0.8, 0.75], [-0.95, 4.35, -1.0, 0.5], [0.6, 3.75, -1.55, 1.0], [1.3, 3.62, -1.85, 0.55], [2.1, 3.1, -1.95, 1.25],
    [4.0, 3.55, -1.9, 0.75], [4.85, 3.18, -1.32, 1.05], [5.9, 3.42, -0.85, 0.65], [2.2, 4.85, -2.55, 0.95], [4.2, 5.0, -2.6, 0.8],
    [0.55, 5.5, -2.2, 0.95], [-0.25, 5.95, -1.9, 0.75], [6.15, 4.85, -1.85, 0.85], [5.3, 5.28, -2.18, 0.5], [1.25, 2.25, -1.4, 0.55],
  ];
  for (const [x, y, z, length] of vines) {
    for (let strand = 0; strand < 2; strand += 1) {
      const long = length * (strand ? 0.62 : 1), phase = rand() * TAU, seed = rand();
      const at = (t: number): Vec3 => [x + strand * 0.14 + Math.sin(t * long * 7 + phase) * 0.04, y - t * long, z + Math.cos(t * long * 5 + phase) * 0.03];
      tube(mesh, [at(0), at(0.33), at(0.66), at(1)], () => 0.011, { color: [48, 90, 64], material: Material.moss, seed }, { sides: 3, rows: 8, sway: t => t * 0.8 });
      for (let t = 0.08; t < 1; t += 0.085) {
        leaf(mesh, at(t), [rand() - 0.5, -0.7, rand() - 0.3], [0, 0.4, 1], 0.1, 0.05, { color: mix([52, 108, 80], [146, 186, 112], t), material: Material.moss, sway: t * 0.8, seed: seed + t * 0.1 });
      }
      if (rand() < 0.42) blob(mesh, at(1.02), [0.035, 0.05, 0.035], { color: [190, 255, 220], material: Material.flower, glow: 1.1, sway: 0.8, seed }, { rings: 4, segments: 6 });
    }
  }
}

/* ------------------------------------------------------------- structures */

const vermilion: RGB = [206, 46, 30];

function torii(mesh: Mesh) {
  const { x, z, width, height } = land.TORII;
  const base = land.terrain(x, z) - 0.05;
  const red: Paint = { color: vermilion, material: Material.torii, glow: 0.16 };
  const dark: Paint = { color: [116, 24, 22], material: Material.torii, glow: 0.12 };
  const black: Paint = { color: [34, 22, 26], material: Material.wood };
  for (const side of [-1, 1]) {
    lathe(mesh, [x + (side * width) / 2, base, z], [[0.15, 0], [0.13, 0.12], [0.11, 0.14], [0.085, height]], 9, red);
    lathe(mesh, [x + (side * width) / 2, base, z], [[0.19, 0], [0.17, 0.16]], 9, black);
  }
  const top = base + height;
  box(mesh, [x, top + 0.02, z], [width + 0.55, 0.14, 0.22], red);
  box(mesh, [x, top + 0.17, z], [width + 0.66, 0.12, 0.28], black);
  for (const side of [-1, 1]) {
    box(mesh, [x + side * (width / 2 + 0.46), top + 0.23, z], [0.36, 0.11, 0.27], black, 0, side * 0.3);
    box(mesh, [x + side * (width / 2 + 0.38), top + 0.09, z], [0.3, 0.11, 0.2], red, 0, side * 0.26);
  }
  box(mesh, [x, top - 0.38, z], [width + 0.34, 0.1, 0.13], red);
  box(mesh, [x, top - 0.18, z], [0.22, 0.3, 0.09], dark);
  // A paper lamp hangs under the beam.
  const lamp: Vec3 = [x - 0.42, top - 0.72, z + 0.06];
  tube(mesh, [[lamp[0], top - 0.4, lamp[2]], [lamp[0], lamp[1] + 0.2, lamp[2]]], () => 0.01, { color: [80, 56, 40], material: Material.wood, group: Group.gateLamp }, { sides: 3, rows: 2 });
  lathe(mesh, lamp, [[0.07, -0.19], [0.17, -0.11], [0.19, 0], [0.17, 0.11], [0.07, 0.18]], 10, { color: [255, 166, 70], material: Material.lantern, glow: 1.5, group: Group.gateLamp });
  for (const dy of [-0.2, 0.19]) lathe(mesh, [lamp[0], lamp[1] + dy, lamp[2]], [[0.1, -0.025], [0.1, 0.025], [0, 0.03]], 8, { color: [60, 30, 26], material: Material.wood, group: Group.gateLamp });
}

function bridge(mesh: Mesh) {
  const { x, z, length, width } = land.BRIDGE;
  const planks = 11;
  for (let i = 0; i < planks; i += 1) {
    const u = (i + 0.5) / planks - 0.5;
    const px = x + u * length;
    const slope = (land.bridgeHeight(px + 0.05) - land.bridgeHeight(px - 0.05)) / 0.1;
    box(mesh, [px, land.bridgeHeight(px) - 0.035, z], [length / planks - 0.025, 0.07, width], { color: shade([146, 92, 58], 0.82 + 0.3 * noise(i * 3.1, 2)), material: Material.wood }, 0, Math.atan(slope));
  }
  for (const side of [-1, 1]) {
    const edge = z + (side * width) / 2;
    const arc = (lift: number): Vec3[] => [-0.5, -0.25, 0, 0.25, 0.5].map(u => [x + u * length, land.bridgeHeight(x + u * length) + lift, edge]);
    tube(mesh, arc(0.3), () => 0.035, { color: [196, 76, 40], material: Material.torii, glow: 0.12 }, { sides: 5, rows: 14 });
    tube(mesh, arc(-0.02), () => 0.045, { color: [112, 68, 44], material: Material.wood }, { sides: 5, rows: 14 });
    for (const u of [-0.5, -0.17, 0.17, 0.5]) {
      const px = x + u * length;
      box(mesh, [px, land.bridgeHeight(px) + 0.15, edge], [0.07, 0.36, 0.07], { color: [196, 76, 40], material: Material.torii, glow: 0.12 });
      blob(mesh, [px, land.bridgeHeight(px) + 0.36, edge], [0.05, 0.05, 0.05], { color: [226, 184, 92], material: Material.metal, glow: 0.35 }, { rings: 4, segments: 6 });
    }
  }
}

function props(mesh: Mesh) {
  const { STUMP, BOOK, BRICK, DUMBBELL, SIGN, STONE_LANTERN } = land;
  // Stump with growth rings, and a mug of coffee left on it.
  const sy = land.terrain(STUMP.x, STUMP.z) - 0.06;
  lathe(mesh, [STUMP.x, sy, STUMP.z], [[0.62, 0], [0.48, 0.16], [0.44, 0.6], [0.42, 0.64]], 22, bark);
  for (let ring = 0; ring < 5; ring += 1) {
    const r0 = 0.42 - ring * 0.084, r1 = 0.42 - (ring + 1) * 0.084;
    lathe(mesh, [STUMP.x, sy + 0.64, STUMP.z], [[r0, 0], [Math.max(0, r1), 0.004]], 22, { color: ring % 2 ? [190, 146, 96] : [126, 88, 58], material: Material.wood });
  }
  const mug: Vec3 = [STUMP.x - 0.1, sy + 0.64, STUMP.z + 0.06];
  lathe(mesh, mug, [[0.12, 0], [0.14, 0.28], [0.118, 0.28], [0.11, 0.23]], 12, { color: [190, 206, 232], material: Material.metal, glow: 0.05 });
  disc(mesh, [mug[0], mug[1] + 0.24, mug[2]], 0.11, { color: [104, 58, 36], material: Material.paper }, 10);
  tube(mesh, [[mug[0] + 0.13, mug[1] + 0.23, mug[2]], [mug[0] + 0.25, mug[1] + 0.2, mug[2]], [mug[0] + 0.23, mug[1] + 0.08, mug[2]], [mug[0] + 0.12, mug[1] + 0.06, mug[2]]], () => 0.028, { color: [190, 206, 232], material: Material.metal }, { sides: 5, rows: 6 });

  // An open book.
  const by = land.terrain(BOOK.x, BOOK.z);
  box(mesh, [BOOK.x, by + 0.06, BOOK.z], [0.86, 0.08, 0.6], { color: [100, 58, 168], material: Material.paper, group: Group.book }, -0.25);
  for (const side of [-1, 1]) {
    box(mesh, [BOOK.x + side * 0.19 * Math.cos(0.25), by + 0.14, BOOK.z + side * 0.19 * Math.sin(0.25)], [0.36, 0.07, 0.52], { color: [216, 206, 176], material: Material.paper, glow: 0.05, group: Group.book }, -0.25, -side * 0.1);
  }
  // A toy brick.
  const ky = land.terrain(BRICK.x, BRICK.z);
  box(mesh, [BRICK.x, ky + 0.15, BRICK.z], [0.56, 0.28, 0.34], { color: [212, 56, 42], material: Material.cloth, group: Group.brick, glow: 0.1 }, 0.5);
  for (const i of [-1, 1]) lathe(mesh, [BRICK.x + i * 0.13 * Math.cos(0.5), ky + 0.29, BRICK.z - i * 0.13 * Math.sin(0.5)], [[0.085, 0], [0.085, 0.075], [0, 0.08]], 9, { color: [238, 92, 70], material: Material.cloth, group: Group.brick, glow: 0.1 });
  // A dumbbell.
  const dy = land.terrain(DUMBBELL.x, DUMBBELL.z);
  const bar: Vec3[] = [[DUMBBELL.x - 0.45, dy + 0.24, DUMBBELL.z + 0.1], [DUMBBELL.x + 0.45, dy + 0.24, DUMBBELL.z - 0.1]];
  tube(mesh, bar, () => 0.055, { color: [170, 180, 200], material: Material.metal, group: Group.dumbbell }, { sides: 7, rows: 4 });
  for (const side of [-1, 1]) {
    for (const [offset, r] of [[0.36, 0.25], [0.49, 0.18]] as const) {
      blob(mesh, [DUMBBELL.x + side * offset, dy + 0.24, DUMBBELL.z - side * offset * 0.22], [0.07, r, r], { color: [100, 108, 134], material: Material.metal, group: Group.dumbbell }, { rings: 7, segments: 12 });
    }
  }
  // A signpost.
  const gy = land.terrain(SIGN.x, SIGN.z);
  box(mesh, [SIGN.x, gy + 0.26, SIGN.z - 0.05], [0.12, 0.6, 0.1], { color: [112, 76, 50], material: Material.wood });
  box(mesh, [SIGN.x, gy + 0.64, SIGN.z], [1.16, 0.4, 0.09], { color: [122, 84, 54], material: Material.wood, group: Group.sign }, 0, 0.03);
  box(mesh, [SIGN.x, gy + 0.855, SIGN.z], [1.22, 0.05, 0.13], { color: [164, 118, 76], material: Material.wood, group: Group.sign }, 0, 0.03);

  // A stone lantern beside the pond.
  const { x: lx, z: lz } = STONE_LANTERN;
  const ly = land.terrain(lx, lz) - 0.05;
  const granite: Paint = { color: [114, 120, 136], material: Material.stone };
  lathe(mesh, [lx, ly, lz], [[0.34, 0], [0.3, 0.14], [0.12, 0.18], [0.1, 0.62], [0.17, 0.67]], 12, granite);
  box(mesh, [lx, ly + 0.73, lz], [0.56, 0.12, 0.52], granite);
  for (const [dx, dz] of [[-0.17, -0.16], [0.17, -0.16], [-0.17, 0.16], [0.17, 0.16]]) box(mesh, [lx + dx, ly + 0.95, lz + dz], [0.08, 0.32, 0.08], granite);
  box(mesh, [lx, ly + 0.95, lz], [0.26, 0.26, 0.24], { color: [255, 178, 84], material: Material.lantern, glow: 1.7 });
  lathe(mesh, [lx, ly + 1.11, lz], [[0.48, 0], [0.4, 0.07], [0.16, 0.2], [0.05, 0.3], [0, 0.35]], 12, { color: [94, 100, 122], material: Material.stone });
  blob(mesh, [lx, ly + 1.48, lz], [0.06, 0.08, 0.06], granite, { rings: 5, segments: 8 });
}

function mushrooms(mesh: Mesh) {
  const teal: RGB = [60, 226, 204], violet: RGB = [172, 108, 248];
  const cap = (x: number, z: number, size: number, tone: RGB, glow: number, group: number) => {
    const y = land.terrain(x, z) - 0.02;
    lathe(mesh, [x, y, z], [[0.055 * size, 0], [0.04 * size, 0.2 * size]], 7, { color: [186, 198, 196], material: Material.mushroom, glow: 0.12, group });
    lathe(mesh, [x, y + 0.18 * size, z], [[0.03 * size, 0], [0.25 * size, 0.01 * size], [0.2 * size, 0.13 * size], [0.09 * size, 0.2 * size], [0, 0.215 * size]], 11, { color: tone, material: Material.mushroom, glow, group });
  };
  land.GLOW_CAPS.forEach(([x, z, size, tone], i) => {
    cap(x, z, size, tone ? violet : teal, 0.85, Group.caps);
    cap(x + 0.22 * size * (i % 2 ? 1 : -1), z + 0.2 * size, size * 0.55, tone ? violet : teal, 0.75, Group.caps);
    cap(x - 0.14 * size, z + 0.3 * size, size * 0.4, tone ? violet : teal, 0.7, Group.caps);
  });
  for (let i = 0; i < land.RING.count; i += 1) {
    const a = (i / land.RING.count) * TAU + 0.35;
    cap(land.RING.x + Math.cos(a) * land.RING.r, land.RING.z + Math.sin(a) * land.RING.r * 0.82, 0.52 + (i % 3) * 0.08, [176, 214, 255], 0.45, Group.ring);
  }
}

/** Paper lanterns, the piñata, strings of lights and the lily pads. */
function hung(mesh: Mesh, bulbs: Vec3[], rand: Rand) {
  land.LANTERNS.forEach((anchor, i) => {
    const group = Group.lantern + i, c: Vec3 = [anchor.x, anchor.y - anchor.drop - 0.38, anchor.z];
    tube(mesh, [[anchor.x, anchor.y, anchor.z], [anchor.x, c[1] + 0.36, anchor.z]], () => 0.012, { color: [94, 70, 52], material: Material.wood, group }, { sides: 3, rows: 2 });
    const profile: [number, number][] = [[0.12, -0.34], [0.24, -0.29], [0.33, -0.19], [0.38, -0.05], [0.38, 0.05], [0.33, 0.18], [0.23, 0.28], [0.12, 0.33]];
    for (let k = 0; k + 1 < profile.length; k += 1) {
      lathe(mesh, c, [profile[k], profile[k + 1]], 14, { color: k % 2 ? [255, 238, 214] : [196, 164, 128], material: Material.lantern, glow: k % 2 ? 1.35 : 0.8, group });
    }
    for (const h of [-0.39, 0.35]) lathe(mesh, [c[0], c[1] + h, c[2]], [[0.17, -0.04], [0.17, 0.05], [0, 0.06]], 10, { color: [70, 40, 30], material: Material.wood, group });
    for (let k = -1; k <= 1; k += 1) blade(mesh, [c[0] + k * 0.04, c[1] - 0.66, c[2]], 0.24, k * 0.2, 0, 0.03, [180, 60, 50], [255, 170, 90], { color: [0, 0, 0], material: Material.cloth, group, glow: 0.2 });
  });

  const { PINATA } = land;
  const centre: Vec3 = [PINATA.x, PINATA.y - PINATA.drop, PINATA.z];
  const stripes: readonly RGB[] = [[255, 66, 146], [255, 210, 52], [52, 212, 224], [255, 128, 40], [146, 232, 86]];
  const paper: Paint = { color: stripes[0], material: Material.cloth, group: Group.pinata, glow: 0.22 };
  tube(mesh, [[PINATA.x, PINATA.y, PINATA.z], [centre[0], centre[1] + 0.3, centre[2]]], () => 0.012, { color: [130, 112, 90], material: Material.wood, group: Group.pinata }, { sides: 3, rows: 2 });
  blob(mesh, centre, [0.27, 0.27, 0.27], { ...paper, color: stripes[1] }, { rings: 9, segments: 12, rough: 0.35, seed: 2 });
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * TAU + Math.PI / 2;
    const tip: Vec3 = [centre[0] + Math.cos(a) * 0.7, centre[1] + Math.sin(a) * 0.7, centre[2]];
    tube(mesh, [centre, tip], t => lerp(0.2, 0.012, t), paper, { sides: 8, rows: 7, color: t => stripes[Math.floor(t * 6 + i) % stripes.length] });
    blade(mesh, tip, 0.2, Math.cos(a) * 0.4, 0, 0.05, stripes[i], stripes[(i + 2) % stripes.length], paper);
  }

  for (const [x1, y1, z1, x2, y2, z2, sag] of land.STRINGS) {
    const at = (t: number): Vec3 => [lerp(x1, x2, t), lerp(y1, y2, t) - Math.sin(Math.PI * t) * sag, lerp(z1, z2, t)];
    tube(mesh, [0, 0.2, 0.4, 0.6, 0.8, 1].map(at), () => 0.009, { color: [96, 86, 72], material: Material.wood }, { sides: 3, rows: 24 });
    for (let i = 1; i < 11; i += 1) {
      const p = at(i / 11);
      const bulb: Vec3 = [p[0], p[1] - 0.075, p[2] + 0.02];
      blob(mesh, bulb, [0.05, 0.065, 0.05], { color: i % 3 === 0 ? [255, 190, 110] : i % 3 === 1 ? [255, 236, 190] : [190, 236, 255], material: Material.lantern, glow: 2.2, group: Group.bulbs, seed: rand() }, { rings: 4, segments: 6 });
      bulbs.push(bulb);
    }
  }

  land.PADS.forEach((pad, i) => {
    const group = Group.pad + i, y = land.WATER_LEVEL + 0.03, notch = 0.5, turn = rand() * TAU;
    disc(mesh, [pad.x, y, pad.z], pad.r, { color: [36, 108, 74], material: Material.leaf, group }, 16, notch, turn);
    disc(mesh, [pad.x, y + 0.004, pad.z], pad.r * 0.7, { color: [50, 132, 84], material: Material.leaf, group }, 12, notch, turn);
    for (let k = 0; k < 6; k += 1) {
      const a = turn + notch / 2 + (k / 6) * (TAU - notch);
      leaf(mesh, [pad.x + Math.cos(a) * pad.r * 0.45, y + 0.008, pad.z + Math.sin(a) * pad.r * 0.45], [Math.cos(a), 0, Math.sin(a)], [0, 1, 0], pad.r * 0.8, 0.025, { color: [126, 186, 114], material: Material.leaf, group });
    }
    if (!pad.bloom) return;
    const tone: RGB = i === 2 ? [255, 240, 232] : [255, 138, 200];
    for (let ring = 0; ring < 2; ring += 1) {
      for (let k = 0; k < 8 - ring * 2; k += 1) {
        const a = (k / (8 - ring * 2)) * TAU + ring * 0.4;
        const out: Vec3 = [Math.cos(a) * (1 - ring * 0.45), 0.55 + ring * 0.6, Math.sin(a) * (1 - ring * 0.45)];
        leaf(mesh, add([pad.x, y + 0.05, pad.z], scale(normalize(out), 0.11 - ring * 0.02)), out, [-Math.cos(a), 0.6, -Math.sin(a)], 0.22 - ring * 0.05, 0.1, { color: shade(tone, 1 - ring * 0.04), material: Material.flower, glow: 0.45 + ring * 0.2, group });
      }
    }
    blob(mesh, [pad.x, y + 0.1, pad.z], [0.045, 0.035, 0.045], { color: [255, 214, 80], material: Material.flower, glow: 1.1, group }, { rings: 4, segments: 6 });
  });
}

/** Reeds and cattails standing at the water's edge. */
function reeds(mesh: Mesh, rand: Rand) {
  const beds: readonly (readonly [number, number, number])[] = [[-5.25, -0.35, 18], [-4.55, -1.2, 12], [-5.5, 1.35, 14], [-0.35, -0.45, 10], [-4.75, 2.5, 11], [-1.85, 2.95, 9], [1.2, 5.3, 7]];
  for (const [bx, bz, count] of beds) {
    for (let i = 0; i < count; i += 1) {
      const x = bx + (rand() - 0.5) * 0.85, z = bz + (rand() - 0.5) * 0.55;
      const height = 0.5 + rand() * 0.75, lean = (rand() - 0.5) * 0.4, seed = rand();
      const base = Math.max(land.WATER_LEVEL, land.terrain(x, z)) - 0.05;
      blade(mesh, [x, base, z], height, lean, (rand() - 0.5) * 0.2, 0.05, [26, 74, 62], [174, 190, 128], { color: [0, 0, 0], material: Material.grass, sway: 1, seed });
      if (rand() < 0.3) {
        const tx = x + lean * height * 0.62, ty = base + height * 0.78;
        tube(mesh, [[tx, ty, z], [tx + lean * 0.12, ty + 0.22, z]], () => 0.04, { color: [132, 80, 48], material: Material.wood, sway: 0.62, seed }, { sides: 6, rows: 3 });
      }
    }
  }
}

/** A snail that crawls along the front, and a koi that leaps. Both sit at the origin and are placed by the engine. */
function critters(mesh: Mesh) {
  const shell: Paint = { color: [206, 146, 84], material: Material.creature, glow: 0.14, group: Group.snail };
  const spiral: Vec3[] = [];
  for (let i = 0; i <= 18; i += 1) {
    const t = i / 18, a = t * TAU * 1.75 - 1.2, r = 0.19 * (1 - t * 0.85);
    spiral.push([-0.04 + Math.cos(a) * r, 0.22 + Math.sin(a) * r, t * 0.06]);
  }
  tube(mesh, spiral, t => lerp(0.085, 0.025, t), shell, { sides: 8, rows: 40, color: t => (Math.floor(t * 16) % 2 ? [206, 146, 84] : [150, 92, 62]) });
  const skin: Paint = { color: [168, 196, 150], material: Material.creature, glow: 0.12, group: Group.snail };
  tube(mesh, [[-0.28, 0.04, 0], [0, 0.055, 0.03], [0.2, 0.07, 0.04], [0.3, 0.14, 0.04]], t => 0.03 + 0.04 * Math.sin(t * Math.PI), skin, { sides: 7, rows: 12 });
  for (const s of [-1, 1]) {
    tube(mesh, [[0.29, 0.14, 0.04], [0.36, 0.27, 0.04 + s * 0.05]], () => 0.012, skin, { sides: 4, rows: 3 });
    blob(mesh, [0.36, 0.28, 0.04 + s * 0.05], [0.025, 0.025, 0.025], { color: [20, 20, 24], material: Material.eye, group: Group.snail }, { rings: 4, segments: 5 });
  }

  const scales: Paint = { color: [255, 120, 40], material: Material.creature, glow: 0.45, group: Group.koi };
  blob(mesh, [0, 0, 0], [0.34, 0.12, 0.1], scales, { rings: 9, segments: 12 });
  blob(mesh, [0.06, 0.04, 0], [0.16, 0.1, 0.108], { ...scales, color: [248, 240, 230] }, { rings: 7, segments: 10 });
  blob(mesh, [-0.14, 0.03, 0], [0.09, 0.1, 0.106], { ...scales, color: [30, 24, 26] }, { rings: 5, segments: 8 });
  for (const s of [-1, 1]) {
    leaf(mesh, [-0.42, s * 0.05, 0], [-1, s * 0.55, 0], [0, 0, 1], 0.24, 0.1, scales);
    leaf(mesh, [0.06, -0.06, s * 0.11], [-0.4, -0.5, s], [0, 1, 0], 0.16, 0.08, { ...scales, color: [255, 180, 120] });
    blob(mesh, [0.25, 0.035, s * 0.07], [0.024, 0.024, 0.02], { color: [14, 14, 18], material: Material.eye, group: Group.koi }, { rings: 4, segments: 5 });
  }
}

/* ------------------------------------------------------------------- water */

/** A grid over the pond and stream; each vertex knows how deep in it is. */
function water(mesh: Mesh) {
  const step = 0.16;
  const x0 = land.POND.x - land.POND.rx * 1.3, x1 = 3.2;
  const z0 = land.POND.z - land.POND.rz * 1.3, z1 = 9.1;
  const nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step);
  const ids: number[] = [], inside: boolean[] = [];
  for (let j = 0; j <= nz; j += 1) {
    for (let i = 0; i <= nx; i += 1) {
      const x = x0 + (i / nx) * (x1 - x0), z = z0 + (j / nz) * (z1 - z0);
      const pond = land.pondDistance(x, z), stream = land.streamDistance(x, z);
      const isStream = stream < pond;
      const depth = Math.min(pond, stream);
      inside.push(depth < 1.22 && land.clearing(x, z) < land.WILD);
      ids.push(mesh.vertex([x, land.WATER_LEVEL, z], [0, 1, 0], { color: [0, 0, 0], material: isStream ? Material.stream : Material.water }, depth, z));
    }
  }
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 2, d = a + nx + 1;
      if (inside[a] || inside[b] || inside[c] || inside[d]) mesh.quad(ids[a], ids[d], ids[c], ids[b]);
    }
  }
}

/** Two sheets of falling water in front of the cliff, and the lip they pour over. */
function waterfall(mesh: Mesh) {
  const { x, top, z, foot, width } = land.WATERFALL;
  const sheet = (offset: number, wide: number, seed: number) => {
    const rows = 26, cols = 8, first = mesh.count;
    for (let r = 0; r <= rows; r += 1) {
      const t = r / rows;
      for (let c = 0; c <= cols; c += 1) {
        const u = (c / cols) * 2 - 1;
        const spread = (width / 2) * wide * (1 + t * 0.35);
        mesh.vertex([x + u * spread + Math.sin(t * 7 + seed) * 0.03, lerp(top, foot, t), z + offset + 0.42 * Math.sqrt(t) - Math.abs(u) * 0.06], [0, 0.2, 1], { color: [200, 226, 255], material: Material.fall, seed }, u, t * (top - foot) + seed);
      }
    }
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const a = first + r * (cols + 1) + c;
        mesh.quad(a, a + cols + 1, a + cols + 2, a + 1);
      }
    }
  };
  sheet(-0.02, 1.0, 0.3);
  sheet(0.1, 0.55, 2.7);
  const first = mesh.count;
  for (let r = 0; r <= 3; r += 1) {
    for (let c = 0; c <= 8; c += 1) {
      const u = (c / 8) * 2 - 1;
      mesh.vertex([x + u * (width / 2), top + 0.02 + (r === 0 ? -0.06 : 0), z - 0.6 + r * 0.2], [0, 1, 0.3], { color: [190, 220, 255], material: Material.fall, seed: 5 }, u, r * 0.2);
    }
  }
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const a = first + r * 9 + c;
      mesh.quad(a, a + 9, a + 10, a + 1);
    }
  }
}

export function buildScenery(): Scenery {
  const rand = mulberry32(20260);
  const solid = new Mesh(), pool = new Mesh(), fall = new Mesh();
  const blooms: Vec3[] = [], bulbs: Vec3[] = [];
  ground(solid);
  cliffs(solid, rand);
  tree(solid);
  canopy(solid, rand);
  torii(solid);
  bridge(solid);
  props(solid);
  mushrooms(solid);
  hung(solid, bulbs, rand);
  reeds(solid, rand);
  grass(solid, rand);
  flowers(solid, blooms, rand);
  outskirts(solid, mulberry32(77));
  critters(solid);
  water(pool);
  waterfall(fall);
  return { solid, water: pool, fall, blooms, bulbs };
}
