/**
 * Kuoggle, an original little frog: jade green, cream belly, coral toes and a
 * two-leaf sprout. Modelled from squashed spheres and posed every frame.
 */
import { chain, rotateX, rotateY, rotateZ, scaling, transform, translate, type Mat4, type Vec3 } from "./gl";
import { Material } from "./glyphs";
import { Mesh, type Paint } from "./mesh";
import { TAU, type RGB } from "./util";

export type Eyes = "open" | "wide" | "blink" | "happy" | "dizzy" | "sleep";

export type Pose = {
  /** 0 faces the visitor; positive turns to screen-right. */
  facing: number;
  /** Positive lifts the nose. */
  pitch: number;
  /** Positive flattens, negative stretches. */
  squash: number;
  /** 0 sitting, 1 legs flung out mid-leap. */
  legs: number;
  sprout: number;
  throat: number;
  eyes: Eyes;
  mouth: "smile" | "open";
  /** Where the pupils point, -1..1 across and down. */
  look: readonly [number, number];
  /** The sprout flowers once every secret is found. */
  bloom: boolean;
};

/** World size of one model unit; Kuoggle ends up about one unit across. */
export const FROG_SCALE = 0.5;

const jade: RGB = [98, 196, 70];
const jadeLight: RGB = [146, 232, 96];
const jadeDark: RGB = [52, 138, 66];
const cream: RGB = [250, 240, 190];
const coral: RGB = [255, 118, 104];
const leafGreen: RGB = [178, 240, 86];
const ink: RGB = [10, 22, 20];

const RINGS = 9, SEGMENTS = 14;
const sphere: Vec3[] = [];
for (let r = 0; r <= RINGS; r += 1) {
  const theta = (r / RINGS) * Math.PI;
  for (let s = 0; s <= SEGMENTS; s += 1) {
    const phi = (s / SEGMENTS) * TAU;
    sphere.push([Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)]);
  }
}

/** Darker freckles across the back. */
const freckles: readonly Vec3[] = [[0.55, 0.72, -0.4], [-0.42, 0.86, -0.28], [0.05, 0.75, -0.66], [-0.66, 0.5, -0.55], [0.22, 0.97, -0.1]];

export function buildFrog(mesh: Mesh, pose: Pose, feet: Vec3) {
  const { legs, sprout, throat } = pose;
  const squash = pose.squash;
  const root = chain(
    translate(feet[0], feet[1], feet[2]),
    rotateY(pose.facing),
    rotateX(-pose.pitch),
    scaling(FROG_SCALE * (1 + squash * 0.16), FROG_SCALE * (1 - squash * 0.26), FROG_SCALE * (1 + squash * 0.16)),
  );

  const ball = (at: Vec3, size: Vec3, color: RGB, material: number = Material.creature, glow = 0.1, turn?: Vec3, spots = false) => {
    let local: Mat4 = translate(at[0], at[1], at[2]);
    if (turn) local = chain(local, rotateZ(turn[2]), rotateY(turn[1]), rotateX(turn[0]));
    const m = chain(root, local);
    const model = chain(m, scaling(size[0], size[1], size[2]));
    const paint: Paint = { color, material, glow };
    const first = mesh.count;
    for (const p of sphere) {
      const w = transform(model, p[0], p[1], p[2]);
      // Normals follow the inverse of the stretch.
      const q = transform(m, p[0] / size[0], p[1] / size[1], p[2] / size[2]);
      const n: Vec3 = [q[0] - m[12], q[1] - m[13], q[2] - m[14]];
      const dark = spots && freckles.some(([fx, fy, fz]) => Math.hypot(p[0] - fx, p[1] - fy, p[2] - fz) < 0.3);
      mesh.vertex([w[0], w[1], w[2]], n, dark ? { ...paint, color: jadeDark } : paint);
    }
    const stride = SEGMENTS + 1;
    for (let r = 0; r < RINGS; r += 1) {
      for (let s = 0; s < SEGMENTS; s += 1) {
        const a = first + r * stride + s;
        mesh.quad(a, a + 1, a + stride + 1, a + stride);
      }
    }
  };
  const mixV = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  ball([0, 0.56, -0.14], [0.76, 0.5, 0.86], jade, Material.creature, 0.1, undefined, true);
  ball([0, 0.8, 0.4], [0.72, 0.46, 0.56], jade);
  ball([0, 0.42, 0.36], [0.58, 0.34, 0.62], cream);
  ball([0, 0.63, 0.7], [0.5, 0.24, 0.32], cream);
  if (throat > 0.04) ball([0, 0.48, 0.86], [0.38 * throat, 0.32 * throat, 0.3 * throat], [255, 206, 188]);

  const wide = pose.eyes === "wide";
  for (const side of [-1, 1]) {
    const eye: Vec3 = [side * 0.4, 1.19, 0.46];
    const r = wide ? 0.4 : 0.36;
    ball(eye, [r, r, r * 0.95], jadeLight);
    if (pose.eyes === "open" || wide) {
      ball([eye[0], eye[1] + 0.1, eye[2] + 0.13], [r * 0.86, r * 0.86, r * 0.76], [255, 252, 232], Material.eye, 0.7);
      const lx = pose.look[0] * 0.08, ly = -pose.look[1] * 0.07;
      const pupil = wide ? 0.12 : 0.17;
      ball([eye[0] + lx, eye[1] + 0.2 + ly, eye[2] + 0.36], [pupil, pupil * 1.08, 0.09], ink, Material.eye, 0);
      ball([eye[0] + lx - 0.06, eye[1] + 0.27 + ly, eye[2] + 0.43], [0.06, 0.06, 0.04], [255, 255, 255], Material.eye, 0.9);
    } else {
      // Closed, smiling or dizzy eyes are drawn with little dark beads.
      const marks: [number, number][] = pose.eyes === "happy" ? [[-0.14, -0.02], [-0.07, 0.05], [0, 0.09], [0.07, 0.05], [0.14, -0.02]]
        : pose.eyes === "dizzy" ? [[-0.1, -0.09], [0, 0], [0.1, 0.09], [-0.1, 0.09], [0.1, -0.09]]
          : [[-0.14, 0], [-0.07, -0.02], [0, -0.03], [0.07, -0.02], [0.14, 0]];
      for (const [dx, dy] of marks) ball([eye[0] + dx, eye[1] + 0.16 + dy, eye[2] + 0.33], [0.065, 0.055, 0.06], ink, Material.eye, 0);
    }
    ball([side * 0.55, 0.72, 0.82], [0.13, 0.09, 0.09], coral, Material.creature, 0.3);

    // Back legs: folded beside the body, or trailing behind in a leap.
    ball(mixV([side * 0.74, 0.35, -0.3], [side * 0.56, 0.36, -0.86], legs), mixV([0.29, 0.27, 0.52], [0.19, 0.19, 0.6], legs), jadeDark, Material.creature, 0.08, [0, side * (-0.34 + legs * 0.5), 0]);
    ball(mixV([side * 0.9, 0.1, 0.08], [side * 0.66, 0.2, -1.44], legs), [0.23, 0.1, 0.38], jadeDark, Material.creature, 0.08, [0, side * 0.28, 0]);
    for (const [spread, reach] of [[-0.11, 0.44], [0.13, 0.4]] as const) {
      ball(mixV([side * (0.9 + spread), 0.08, reach], [side * (0.66 + spread), 0.18, -1.8], legs), [0.11, 0.08, 0.11], coral, Material.creature, 0.25);
    }
    // Front legs and hands.
    ball(mixV([side * 0.46, 0.28, 0.68], [side * 0.54, 0.46, 0.86], legs), [0.16, 0.31, 0.17], jade, Material.creature, 0.1, [-legs * 1.1, 0, side * 0.3]);
    ball(mixV([side * 0.55, 0.08, 0.88], [side * 0.62, 0.36, 1.14], legs), [0.2, 0.09, 0.21], coral, Material.creature, 0.25);
  }
  if (pose.mouth === "open") ball([0, 0.68, 1.0], [0.17, 0.12, 0.08], [112, 30, 40], Material.eye, 0.1);
  else for (let k = -3; k <= 3; k += 1) ball([k * 0.055, 0.69 + (k * k) * 0.006, 1.0 - (k * k) * 0.004], [0.035, 0.028, 0.03], [14, 66, 46], Material.eye, 0);

  // The sprout sways on top of its stem.
  const lean = sprout * 0.7;
  const top: Vec3 = [-Math.sin(lean) * 0.46, 1.28 + Math.cos(lean) * 0.46, 0.1];
  ball([top[0] / 2, 1.28 + (top[1] - 1.28) / 2, 0.1], [0.055, 0.27, 0.055], [130, 202, 90], Material.creature, 0.15, [0, 0, lean]);
  for (const side of [-1, 1]) {
    const tilt = side * 0.5 + lean;
    ball([top[0] + Math.cos(tilt) * side * 0.26, top[1] + Math.sin(tilt) * side * 0.26, 0.1], [0.29, 0.085, 0.18], leafGreen, Material.creature, 0.3, [0, 0, tilt]);
  }
  if (pose.bloom) {
    for (let k = 0; k < 5; k += 1) {
      const a = (k / 5) * TAU;
      ball([top[0] + Math.cos(a) * 0.16, top[1] + 0.16 + Math.sin(a) * 0.16, 0.14], [0.12, 0.12, 0.06], [255, 140, 196], Material.flower, 0.8);
    }
    ball([top[0], top[1] + 0.16, 0.2], [0.09, 0.09, 0.06], [255, 220, 90], Material.flower, 1.1);
  }
}
