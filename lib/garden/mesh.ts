/** Triangle meshes, and the few shapes everything in the garden is modelled from. */
import { add, cross, normalize, scale, sub, transform, type Mat4, type Vec3 } from "./gl";
import { TAU, clamp, noise, type RGB } from "./util";

/** position 3, normal 3, colour+glow 4, material/sway/group/seed 4, uv 2 */
export const STRIDE = 16;

export type Paint = {
  /** Albedo, 0..255. */
  color: RGB;
  material: number;
  /** How much of its own colour it gives off. */
  glow?: number;
  /** 0 is rigid; 1 bends fully with wind and footsteps. */
  sway?: number;
  /** Which animated transform moves it. */
  group?: number;
  seed?: number;
};

export class Mesh {
  private vertices = new Float32Array(STRIDE * 1024);
  private indices = new Uint32Array(3 * 1024);
  count = 0;
  length = 0;

  vertex(p: Vec3, n: Vec3, paint: Paint, u = 0, v = 0, sway = paint.sway ?? 0) {
    if ((this.count + 1) * STRIDE > this.vertices.length) {
      const next = new Float32Array(this.vertices.length * 2);
      next.set(this.vertices);
      this.vertices = next;
    }
    const o = this.count * STRIDE, d = this.vertices;
    d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2];
    d[o + 3] = n[0]; d[o + 4] = n[1]; d[o + 5] = n[2];
    d[o + 6] = paint.color[0] / 255; d[o + 7] = paint.color[1] / 255; d[o + 8] = paint.color[2] / 255; d[o + 9] = paint.glow ?? 0;
    d[o + 10] = paint.material; d[o + 11] = sway; d[o + 12] = paint.group ?? 0; d[o + 13] = paint.seed ?? 0;
    d[o + 14] = u; d[o + 15] = v;
    return this.count++;
  }

  triangle(a: number, b: number, c: number) {
    if (this.length + 3 > this.indices.length) {
      const next = new Uint32Array(this.indices.length * 2);
      next.set(this.indices);
      this.indices = next;
    }
    this.indices[this.length++] = a;
    this.indices[this.length++] = b;
    this.indices[this.length++] = c;
  }

  quad(a: number, b: number, c: number, d: number) {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  clear() {
    this.count = 0;
    this.length = 0;
  }

  data() {
    return { vertices: this.vertices.subarray(0, this.count * STRIDE), indices: this.indices.subarray(0, this.length) };
  }
}

/* ----------------------------------------------------------------- shapes */

function spline(path: readonly Vec3[], t: number): [Vec3, Vec3] {
  const n = path.length - 1;
  const i = Math.min(n - 1, Math.floor(t * n)), k = t * n - i;
  const at = (j: number) => path[clamp(j, 0, n)];
  const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  const value = [0, 1, 2].map(a => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * k + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * k * k + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * k * k * k)) as unknown as Vec3;
  const slope = [0, 1, 2].map(a => 0.5 * ((p2[a] - p0[a]) + 2 * (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * k + 3 * (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * k * k)) as unknown as Vec3;
  return [value, normalize(slope)];
}

export type TubeOptions = {
  sides?: number;
  rows?: number;
  /** How deeply the surface is fluted and lumpy. */
  ridge?: number;
  twist?: number;
  seed?: number;
  /** Colour along the length, overriding the paint. */
  color?: (t: number, around: number) => RGB;
  sway?: (t: number) => number;
};

/** A tapering tube along a smooth curve: trunks, limbs, roots, vines, cords. */
export function tube(mesh: Mesh, path: readonly Vec3[], radius: (t: number) => number, paint: Paint, options: TubeOptions = {}) {
  const { sides = 10, ridge = 0, twist = 0, seed = 1 } = options;
  let total = 0;
  for (let i = 1; i < path.length; i += 1) total += Math.hypot(...sub(path[i], path[i - 1]));
  const rows = options.rows ?? Math.max(4, Math.round(total * 10));
  let side: Vec3 = Math.abs(spline(path, 0)[1][1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let along = 0;
  let previous = spline(path, 0)[0];
  const first = mesh.count;
  for (let r = 0; r <= rows; r += 1) {
    const t = r / rows;
    const [p, tangent] = spline(path, t);
    along += Math.hypot(...sub(p, previous));
    previous = p;
    const d = side[0] * tangent[0] + side[1] * tangent[1] + side[2] * tangent[2];
    side = normalize(sub(side, scale(tangent, d)));
    const other = cross(tangent, side);
    for (let c = 0; c <= sides; c += 1) {
      const around = c / sides;
      const angle = around * TAU + twist * along;
      const bump = 1 + ridge * (Math.sin(around * TAU * 6 + along * 1.6) * 0.55 + (noise(seed + around * 11, along * 2.6) - 0.5) * 1.5);
      const size = radius(t) * (c === sides ? 1 + ridge * (Math.sin(along * 1.6) * 0.55 + (noise(seed, along * 2.6) - 0.5) * 1.5) : bump);
      const normal = add(scale(side, Math.cos(angle)), scale(other, Math.sin(angle)));
      mesh.vertex(add(p, scale(normal, size)), normal, options.color ? { ...paint, color: options.color(t, around) } : paint, around, along, options.sway ? options.sway(t) : paint.sway ?? 0);
    }
  }
  const stride = sides + 1;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < sides; c += 1) {
      const a = first + r * stride + c;
      mesh.quad(a, a + 1, a + stride + 1, a + stride);
    }
  }
}

export type BlobOptions = { rings?: number; segments?: number; rough?: number; seed?: number; turn?: Mat4 };

/** A sphere pushed about by noise: rocks, pumpkins, heads, fruit. */
export function blob(mesh: Mesh, centre: Vec3, radii: Vec3, paint: Paint, options: BlobOptions = {}) {
  const { rings = 8, segments = 10, rough = 0, seed = 0, turn } = options;
  const first = mesh.count;
  for (let r = 0; r <= rings; r += 1) {
    const theta = (r / rings) * Math.PI;
    for (let s = 0; s <= segments; s += 1) {
      const phi = (s % segments) / segments * TAU;
      const unit: Vec3 = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
      const k = rough ? 1 + rough * (noise(seed + unit[0] * 1.9 + unit[2] * 0.7, seed + unit[1] * 2.3) - 0.5) * 1.6 + rough * 0.4 * (noise(seed * 3 + unit[0] * 5 + unit[1] * 2, unit[2] * 5) - 0.5) : 1;
      let p: Vec3 = [unit[0] * radii[0] * k, unit[1] * radii[1] * k, unit[2] * radii[2] * k];
      let n: Vec3 = normalize([unit[0] / radii[0], unit[1] / radii[1], unit[2] / radii[2]]);
      if (turn) {
        const q = transform(turn, p[0], p[1], p[2]);
        const m = transform(turn, n[0], n[1], n[2]);
        p = [q[0] - turn[12], q[1] - turn[13], q[2] - turn[14]];
        n = [m[0] - turn[12], m[1] - turn[13], m[2] - turn[14]];
      }
      mesh.vertex(add(centre, p), n, paint, s / segments, r / rings);
    }
  }
  const stride = segments + 1;
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const a = first + r * stride + s;
      mesh.quad(a, a + 1, a + stride + 1, a + stride);
    }
  }
}

/** A profile spun about the vertical axis: stumps, mugs, caps, posts. */
export function lathe(mesh: Mesh, centre: Vec3, profile: readonly (readonly [number, number])[], segments: number, paint: Paint) {
  for (let i = 0; i + 1 < profile.length; i += 1) {
    const [r0, y0] = profile[i], [r1, y1] = profile[i + 1];
    const slope = Math.hypot(r1 - r0, y1 - y0) || 1;
    const ny = -(r1 - r0) / slope, nr = (y1 - y0) / slope;
    const first = mesh.count;
    for (let s = 0; s <= segments; s += 1) {
      const a = (s / segments) * TAU, c = Math.cos(a), k = Math.sin(a);
      const n: Vec3 = normalize([c * nr, ny, k * nr]);
      mesh.vertex([centre[0] + c * r0, centre[1] + y0, centre[2] + k * r0], n, paint, s / segments, y0);
      mesh.vertex([centre[0] + c * r1, centre[1] + y1, centre[2] + k * r1], n, paint, s / segments, y1);
    }
    for (let s = 0; s < segments; s += 1) {
      const a = first + s * 2;
      mesh.quad(a, a + 2, a + 3, a + 1);
    }
  }
}

/** A box, turned about the vertical axis and optionally tilted. */
export function box(mesh: Mesh, centre: Vec3, size: Vec3, paint: Paint, yaw = 0, roll = 0) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll);
  const turn = (x: number, y: number, z: number): Vec3 => {
    const rx = x * cr - y * sr, ry = x * sr + y * cr;
    return [rx * cy + z * sy, ry, -rx * sy + z * cy];
  };
  const [w, h, d] = [size[0] / 2, size[1] / 2, size[2] / 2];
  const faces: [Vec3, Vec3, Vec3][] = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  for (const [n, u, v] of faces) {
    const normal = turn(n[0], n[1], n[2]);
    const corner = (a: number, b: number) => add(centre, turn((n[0] + u[0] * a + v[0] * b) * w, (n[1] + u[1] * a + v[1] * b) * h, (n[2] + u[2] * a + v[2] * b) * d));
    const i = mesh.vertex(corner(-1, -1), normal, paint, 0, 0);
    mesh.vertex(corner(1, -1), normal, paint, 1, 0);
    mesh.vertex(corner(1, 1), normal, paint, 1, 1);
    mesh.vertex(corner(-1, 1), normal, paint, 0, 1);
    mesh.quad(i, i + 1, i + 2, i + 3);
  }
}

/** A thin curved blade: grass, reeds, petals. Bends more toward its tip. */
export function blade(mesh: Mesh, base: Vec3, height: number, leanX: number, leanZ: number, width: number, from: RGB, to: RGB, paint: Paint) {
  const across = normalize([1, 0, -leanX * 0.6]);
  const normal = normalize([-leanX * 0.5, 0.75, 0.65 - leanZ * 0.4]);
  const levels = 3;
  const first = mesh.count;
  for (let l = 0; l <= levels; l += 1) {
    const t = l / levels;
    const p: Vec3 = [base[0] + leanX * height * t * t, base[1] + height * t * (1 - 0.14 * t), base[2] + leanZ * height * t * t];
    const color: RGB = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
    const half = (width / 2) * (1 - t * 0.82);
    const tone = { ...paint, color };
    mesh.vertex(add(p, scale(across, -half)), normal, tone, 0, t, t * t);
    mesh.vertex(add(p, scale(across, half)), normal, tone, 1, t, t * t);
  }
  for (let l = 0; l < levels; l += 1) {
    const a = first + l * 2;
    mesh.quad(a, a + 1, a + 3, a + 2);
  }
}

/** A pointed leaf: four corners along a direction. */
export function leaf(mesh: Mesh, centre: Vec3, along: Vec3, normal: Vec3, length: number, width: number, paint: Paint) {
  const dir = normalize(along);
  const side = scale(normalize(cross(dir, normal)), width / 2);
  const half = scale(dir, length / 2);
  const a = mesh.vertex(sub(centre, half), normal, paint, 0.5, 0);
  mesh.vertex(add(centre, side), normal, paint, 1, 0.5);
  mesh.vertex(add(centre, half), normal, paint, 0.5, 1);
  mesh.vertex(sub(centre, side), normal, paint, 0, 0.5);
  mesh.quad(a, a + 1, a + 2, a + 3);
}

/** A flat round disc with an optional notch: lily pads, flower cores. */
export function disc(mesh: Mesh, centre: Vec3, radius: number, paint: Paint, segments = 12, notch = 0, turn = 0) {
  const up: Vec3 = [0, 1, 0];
  const middle = mesh.vertex(centre, up, paint, 0.5, 0.5);
  const first = mesh.count;
  for (let s = 0; s <= segments; s += 1) {
    const a = turn + notch / 2 + (s / segments) * (TAU - notch);
    mesh.vertex([centre[0] + Math.cos(a) * radius, centre[1], centre[2] + Math.sin(a) * radius], up, paint, 0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2);
  }
  for (let s = 0; s < segments; s += 1) mesh.triangle(middle, first + s + 1, first + s);
}
