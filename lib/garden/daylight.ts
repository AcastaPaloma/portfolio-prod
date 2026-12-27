/** The visitor's own clock sets the light. The clearing stays dark at every hour; only its colour and its lamps change. */
import { lerp, mix, type RGB } from "./util";

export type Phase = "night" | "dawn" | "morning" | "day" | "golden" | "dusk";

export type Daylight = {
  phase: Phase;
  /** Light from the whole sky, 0..1 per channel. */
  ambient: RGB;
  /** Sun or moonlight, and where it comes from. */
  sun: RGB;
  sunDir: readonly [number, number, number];
  /** Colour the far side of the clearing sinks into, 0..255. */
  fog: RGB;
  lamps: number;
  fireflies: number;
  butterflies: number;
  stars: number;
  mist: number;
  /** Strength of the moon's reflection in the pond. */
  moon: number;
  winter: boolean;
};

type Key = [hour: number, ambient: RGB, sun: RGB, dir: RGB, fog: RGB, lamps: number, fireflies: number, butterflies: number, stars: number, mist: number, moon: number];

const night: [RGB, RGB, RGB, RGB] = [[0.075, 0.105, 0.19], [0.36, 0.49, 0.72], [-0.72, 0.6, 0.26], [6, 10, 22]];

const keys: Key[] = [
  [0, ...night, 1, 1, 0, 1, 0.35, 1],
  [4.5, ...night, 1, 0.7, 0, 0.9, 0.55, 0.9],
  [6.5, [0.24, 0.2, 0.26], [0.74, 0.48, 0.46], [-0.82, 0.42, 0.38], [42, 26, 40], 0.6, 0.15, 0.35, 0.15, 1, 0.45],
  [8.5, [0.3, 0.34, 0.38], [0.82, 0.78, 0.64], [-0.52, 0.72, 0.45], [20, 32, 40], 0.3, 0, 0.9, 0, 0.45, 0.25],
  [13, [0.34, 0.4, 0.42], [0.76, 0.82, 0.74], [-0.3, 0.86, 0.4], [16, 30, 38], 0.22, 0, 1, 0, 0.2, 0.25],
  [16.5, [0.3, 0.23, 0.23], [1.02, 0.68, 0.36], [0.72, 0.52, 0.45], [38, 22, 20], 0.5, 0.05, 0.8, 0, 0.15, 0.3],
  [18.5, [0.19, 0.15, 0.29], [0.6, 0.32, 0.54], [0.72, 0.42, 0.55], [28, 16, 38], 0.9, 0.6, 0.3, 0.3, 0.3, 0.6],
  [20.5, ...night, 1, 0.95, 0, 0.95, 0.35, 1],
  [24, ...night, 1, 1, 0, 1, 0.35, 1],
];

const phaseAt = (hour: number): Phase =>
  hour < 5 ? "night" : hour < 7.5 ? "dawn" : hour < 11 ? "morning" : hour < 16 ? "day"
    : hour < 18 ? "golden" : hour < 20 ? "dusk" : "night";

/** `override` (0-24) is for previewing other hours. */
export function daylight(now: Date, override?: number): Daylight {
  const hour = override ?? now.getHours() + now.getMinutes() / 60;
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] <= hour) i += 1;
  const a = keys[i], b = keys[i + 1];
  const t = Math.min(1, Math.max(0, (hour - a[0]) / (b[0] - a[0])));
  const dir = mix(a[3], b[3], t);
  const size = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const month = now.getMonth();
  return {
    phase: phaseAt(hour),
    ambient: mix(a[1], b[1], t),
    sun: mix(a[2], b[2], t),
    sunDir: [dir[0] / size, dir[1] / size, dir[2] / size],
    fog: mix(a[4], b[4], t),
    lamps: lerp(a[5], b[5], t),
    fireflies: lerp(a[6], b[6], t),
    butterflies: lerp(a[7], b[7], t),
    stars: lerp(a[8], b[8], t),
    mist: lerp(a[9], b[9], t),
    moon: lerp(a[10], b[10], t),
    winter: month === 11 || month === 0 || month === 1,
  };
}
