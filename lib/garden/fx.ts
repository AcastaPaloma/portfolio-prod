/** Everything small that moves: insects, weather, drifting numbers, splashes, words. */
import { mulberry32 } from "ascii-arcade/engine";
import type { Daylight } from "./daylight";
import type { Vec3 } from "./gl";
import { glyph } from "./glyphs";
import { GLYPH_ASPECT, SpriteKind, type Sprites } from "./renderer";
import { TAU, clamp, lerp, type RGB } from "./util";
import * as land from "./world";

/** How the engine tells us where things land on the canvas. */
export type View = {
  project: (x: number, y: number, z: number) => { x: number; y: number; depth: number; k: number };
  dpr: number;
  cellH: number;
  width: number;
  height: number;
};

const random = mulberry32(1337);
const between = (a: number, b: number) => a + random() * (b - a);
const oneOf = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
const floorAt = (x: number, z: number) => Math.max(land.terrain(x, z), land.WATER_LEVEL);

/** Leaf clumps that shed: x, y, z, radius. */
const crown: readonly (readonly [number, number, number, number])[] = [
  [-2.05, 4.8, -0.85, 0.62], [-0.95, 5.3, -1.4, 0.62], [-0.35, 6.2, -2.05, 0.78], [1.1, 6.15, -2.55, 0.78],
  [4.5, 6.2, -2.9, 0.82], [5.65, 5.6, -2.35, 0.72], [6.05, 3.8, -0.85, 0.5], [2.0, 5.55, -3.9, 0.95],
];

type Mote = {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  gravity: number; drag: number; sway: number;
  age: number; life: number;
  char: number; color: RGB; size: number; additive: number;
};
type Ripple = { x: number; z: number; r: number; strength: number };
type Bubble = { text: string; at: () => Vec3; age: number; life: number; color: RGB };
type Fly = { x: number; y: number; z: number; vx: number; vy: number; vz: number; home: Vec3; phase: number; gone: number };
type Flutter = { x: number; y: number; z: number; bloom: number; rest: number; phase: number; color: RGB };

export type Prey = { at: Vec3; eat: () => void };

const wings: readonly RGB[] = [[255, 148, 44], [96, 190, 255], [255, 226, 76], [255, 120, 196], [240, 244, 255], [176, 130, 255]];
const festive: readonly RGB[] = [[255, 74, 148], [255, 212, 52], [58, 212, 220], [255, 128, 42], [150, 232, 90]];

/** Where fireflies sit when they spell "hi", in a sheet facing the visitor. */
const greeting: readonly Vec3[] = ([
  [0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [1, 2.8], [2, 2.5], [2.8, 3.1], [3, 4], [3, 5],
  [5.4, 2.6], [5.4, 3.4], [5.4, 4.2], [5.4, 5], [5.4, 1.1],
] as const).map(([x, y]) => [-0.45 + x * 0.21, 2.35 - y * 0.25, 2.6] as Vec3);

export class Effects {
  private motes: Mote[] = [];
  private ripplesList: Ripple[] = [];
  private bubbles: Bubble[] = [];
  private tongue: { from: Vec3; to: Vec3; age: number } | null = null;
  private star: { x: number; y: number; age: number } | null = null;
  private starIn = 9;
  private spelling = 0;
  private time = 0;
  private drift = 0;
  private trickle = 0;
  private flies: Fly[] = Array.from({ length: 30 }, () => {
    const home: Vec3 = [between(-5.6, 5.8), between(0.35, 2.4), between(-2.2, 4.8)];
    return { x: home[0], y: home[1], z: home[2], vx: 0, vy: 0, vz: 0, home, phase: between(0, TAU), gone: 0 };
  });
  private flutters: Flutter[];
  private flakes = Array.from({ length: 110 }, () => ({ x: between(-7, 7), y: between(0, 8), z: between(-4, 6), speed: between(0.25, 0.55), phase: between(0, TAU) }));
  private stars = Array.from({ length: 46 }, () => ({ x: random(), y: random() * random() * 0.5, phase: between(0, TAU), char: glyph(oneOf([".", "·", "+", "*", "."])) }));
  private dragon = { x: land.POND.x, y: 0.7, z: land.POND.z, tx: land.POND.x, ty: 0.7, tz: land.POND.z, wait: 1 };

  constructor(private blooms: readonly Vec3[]) {
    this.flutters = Array.from({ length: 8 }, (_, i) => {
      const bloom = Math.floor(random() * blooms.length);
      const [x, y, z] = blooms[bloom];
      return { x, y, z, bloom, rest: between(0, 3), phase: between(0, TAU), color: wings[i % wings.length] };
    });
  }

  /* ---------------------------------------------------------- spawners */

  private add(mote: Partial<Omit<Mote, "char">> & { x: number; y: number; z: number; char: string; color: RGB }) {
    if (this.motes.length > 420) return;
    const { char, ...rest } = mote;
    this.motes.push({ vx: 0, vy: 0, vz: 0, gravity: 0, drag: 1.5, sway: 0, age: 0, life: 1, size: 0.16, additive: 0, ...rest, char: glyph(char) });
  }

  dust([x, y, z]: Vec3, amount: number) {
    for (let i = 0; i < amount; i += 1) {
      const a = random() * TAU;
      this.add({ x, y: y + 0.05, z, vx: Math.cos(a) * between(0.4, 1), vz: Math.sin(a) * between(0.3, 0.8), vy: between(0.2, 0.7), gravity: 2, char: oneOf([".", ":", "'"]), color: [190, 196, 150], life: between(0.25, 0.55), size: 0.14 });
    }
  }

  burst([x, y, z]: Vec3, amount = 5) {
    for (let i = 0; i < amount; i += 1) {
      this.add({ x: x + between(-0.25, 0.25), y: y + 0.15, z: z + between(-0.2, 0.2), vx: between(-0.6, 0.6), vy: between(0.8, 1.7), gravity: 4, char: oneOf([",", "'", "\"", "`"]), color: oneOf([[150, 214, 110], [104, 190, 170], [190, 220, 130]] as const), life: between(0.35, 0.65), size: 0.17 });
    }
  }

  splash([x, y, z]: Vec3) {
    for (let i = 0; i < 20; i += 1) {
      const a = random() * TAU;
      this.add({ x, y: y + 0.08, z, vx: Math.cos(a) * between(0.3, 1.5), vz: Math.sin(a) * between(0.3, 1.2), vy: between(1.4, 3.4), gravity: 9, drag: 0.4, char: oneOf(["o", "'", "·", ".", ":"]), color: [190, 238, 255], life: between(0.45, 0.85), size: 0.16, additive: 0.5 });
    }
    this.ripple(x, z, 0.2, 1);
    this.ripple(x, z, 0.02, 0.7);
  }

  ripple(x: number, z: number, r = 0.1, strength = 0.8) {
    if (this.ripplesList.length >= 12) this.ripplesList.shift();
    this.ripplesList.push({ x, z, r, strength });
  }

  /** Writes the twelve rings the water shader draws. */
  ripples(out: Float32Array) {
    out.fill(0);
    this.ripplesList.forEach((ring, i) => out.set([ring.x, ring.z, ring.r, ring.strength], i * 4));
  }

  leaves(amount: number, around?: Vec3) {
    for (let i = 0; i < amount; i += 1) {
      const [cx, cy, cz, r] = oneOf(crown);
      const petal = random() < 0.4;
      const x = around ? around[0] + between(-0.5, 0.5) : cx + between(-r, r);
      const y = around ? around[1] : cy + between(-r * 0.4, r * 0.3);
      const z = around ? around[2] + between(-0.3, 0.3) : cz + between(-r, r);
      this.add({ x, y, z, vy: between(-0.75, -0.4), vx: between(-0.25, 0.25), sway: between(0.35, 0.8), drag: 0.05, char: petal ? "*" : oneOf([",", "`", "~", "v"]), color: petal ? [255, 170, 208] : oneOf([[150, 214, 110], [216, 190, 90], [96, 178, 150]] as const), life: y / 0.55 + between(1, 3), size: 0.19 });
    }
  }

  confetti([x, y, z]: Vec3) {
    for (let i = 0; i < 80; i += 1) {
      const a = random() * TAU;
      this.add({ x, y, z, vx: Math.cos(a) * between(0.2, 2.4), vz: Math.sin(a) * between(0.2, 1.6), vy: between(-0.3, 2.6), gravity: 2.8, drag: 1.3, sway: 0.5, char: oneOf(["*", "+", "=", "~", "o"]), color: oneOf(festive), life: between(1.6, 3.4), size: 0.2 });
    }
  }

  sparkle([x, y, z]: Vec3, color: RGB, amount = 10) {
    for (let i = 0; i < amount; i += 1) {
      const a = random() * TAU;
      this.add({ x, y, z, vx: Math.cos(a) * between(0.2, 1.2), vy: Math.sin(a) * between(0.2, 1.2), vz: between(-0.3, 0.3), drag: 2.4, char: oneOf(["✦", "+", "*", "·"]), color, life: between(0.5, 1.2), size: 0.2, additive: 0.8 });
    }
  }

  float([x, y, z]: Vec3, char: string, color: RGB) {
    this.add({ x: x + between(-0.15, 0.15), y, z, vy: between(0.35, 0.55), sway: 0.3, drag: 0.1, char, color, life: 1.7, size: 0.26 });
  }

  say(text: string, at: () => Vec3, color: RGB = [255, 250, 226], life = 2.2) {
    this.bubbles = this.bubbles.filter(bubble => bubble.text !== text);
    if (this.bubbles.length > 3) this.bubbles.shift();
    this.bubbles.push({ text, at, age: 0, life, color });
  }

  lick(from: Vec3, to: Vec3) {
    this.tongue = { from, to, age: 0 };
  }

  spell(seconds: number) {
    this.spelling = seconds;
  }

  /** True when a click lands on a shooting star. */
  catchStar(px: number, py: number, view: View) {
    const star = this.star;
    if (!star || Math.hypot(px - star.x * view.width, py - star.y * view.height) > 34 * view.dpr) return false;
    this.star = null;
    return true;
  }

  /** The nearest thing small enough to eat. */
  prey([x, y, z]: Vec3, reach: number, light: Daylight): Prey | null {
    let best: Prey | null = null;
    let near = reach;
    if (light.fireflies > 0.4) {
      for (const fly of this.flies) {
        const d = Math.hypot(fly.x - x, fly.y - y, fly.z - z);
        if (fly.gone <= 0 && d < near) {
          near = d;
          best = { at: [fly.x, fly.y, fly.z], eat: () => { fly.gone = 6; } };
        }
      }
    }
    if (light.butterflies > 0.3) {
      for (const flutter of this.flutters) {
        const d = Math.hypot(flutter.x - x, flutter.y - y, flutter.z - z);
        if (d < near) {
          near = d;
          best = { at: [flutter.x, flutter.y, flutter.z], eat: () => { flutter.x = between(-6, 6); flutter.y = 4; flutter.z = between(-1, 4); } };
        }
      }
    }
    return best;
  }

  /* ------------------------------------------------------------- update */

  update(dt: number, light: Daylight, pointer: Vec3 | null, frog: Vec3, calm: boolean) {
    this.time += dt;
    const t = this.time;
    this.spelling = Math.max(0, this.spelling - dt);

    for (const m of this.motes) {
      m.age += dt;
      const slow = Math.exp(-m.drag * dt);
      m.vx *= slow;
      m.vz *= slow;
      m.vy = m.vy * (m.gravity ? slow : 1) - m.gravity * dt;
      m.x += (m.vx + Math.sin(m.age * 2.6 + m.z * 3) * m.sway) * dt;
      m.z += (m.vz + Math.cos(m.age * 2.1 + m.x * 3) * m.sway * 0.5) * dt;
      m.y += m.vy * dt;
      const floor = floorAt(m.x, m.z) + 0.04;
      if (m.y < floor) {
        m.y = floor;
        m.vx = m.vy = m.vz = m.sway = 0;
        m.gravity = 0;
      }
    }
    this.motes = this.motes.filter(m => m.age < m.life);
    for (const ring of this.ripplesList) {
      ring.r += 0.85 * dt;
      ring.strength *= Math.exp(-1.7 * dt);
    }
    this.ripplesList = this.ripplesList.filter(ring => ring.strength > 0.05);
    for (const bubble of this.bubbles) bubble.age += dt;
    this.bubbles = this.bubbles.filter(bubble => bubble.age < bubble.life);
    if (this.tongue && (this.tongue.age += dt) > 0.24) this.tongue = null;

    if (!calm) {
      if ((this.drift += dt) > 0.6) {
        this.drift = 0;
        this.leaves(1);
      }
      // Numbers rising off the tree and the falls, like pollen.
      if ((this.trickle += dt) > 0.16) {
        this.trickle = 0;
        const fall = random() < 0.3;
        const [cx, cy, cz, r] = oneOf(crown);
        this.add({
          x: fall ? land.WATERFALL.x + between(-0.9, 1.1) : cx + between(-r, r) * 1.4,
          y: fall ? between(0.3, 2.6) : cy + between(-r - 0.8, r * 0.6),
          z: fall ? land.WATERFALL.z + between(0.5, 1.1) : cz + between(-r, r) + 0.4,
          vx: between(-0.08, 0.08), vy: between(0.05, 0.28), drag: 0, sway: 0.12,
          char: oneOf(["0", "1", "2", "3", "5", "6", "7", "8", "9", "·", "·"]),
          color: fall ? [214, 232, 255] : oneOf([[255, 226, 140], [255, 250, 220], [232, 196, 110]] as const),
          life: between(2.5, 6), size: between(0.13, 0.21), additive: 0.7,
        });
      }
      // Spray thrown up where the water lands.
      for (let i = 0; i < 2; i += 1) {
        this.add({
          x: land.WATERFALL.x + between(-0.65, 0.65), y: land.WATER_LEVEL + 0.06, z: land.WATERFALL.z + between(0.4, 0.72),
          vx: between(-0.6, 0.6), vy: between(0.5, 1.9), vz: between(0, 0.7), gravity: 6, drag: 0.6,
          char: oneOf(["·", ".", "'", ":"]), color: [206, 230, 255], life: between(0.3, 0.65), size: 0.13, additive: 0.55,
        });
      }
    }

    this.flies.forEach((fly, i) => {
      fly.gone = Math.max(0, fly.gone - dt);
      if (calm) return;
      let ax = Math.sin(t * 0.9 + fly.phase * 3) * 0.3 + (fly.home[0] - fly.x) * 0.2;
      let ay = Math.cos(t * 0.7 + fly.phase * 5) * 0.24 + (fly.home[1] - fly.y) * 0.4;
      let az = Math.sin(t * 0.8 + fly.phase * 7) * 0.26 + (fly.home[2] - fly.z) * 0.2;
      if (this.spelling > 0 && i < greeting.length) {
        const [gx, gy, gz] = greeting[i];
        ax = (gx - fly.x) * 9 - fly.vx * 4;
        ay = (gy - fly.y) * 9 - fly.vy * 4;
        az = (gz - fly.z) * 9 - fly.vz * 4;
      } else if (pointer) {
        // They gather loosely round the cursor, as round a lamp.
        const dx = pointer[0] - fly.x, dy = pointer[1] + 0.7 - fly.y, dz = pointer[2] - fly.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < 2.2 && d > 0.05) {
          const pull = d > 0.45 ? 1.1 : -1.4;
          ax += (dx / d) * pull - (dz / d) * 0.6;
          ay += (dy / d) * pull;
          az += (dz / d) * pull + (dx / d) * 0.6;
        }
      }
      const slow = Math.exp(-0.8 * dt);
      fly.vx = (fly.vx + ax * dt) * slow;
      fly.vy = (fly.vy + ay * dt) * slow;
      fly.vz = (fly.vz + az * dt) * slow;
      fly.x += fly.vx * dt;
      fly.y = clamp(fly.y + fly.vy * dt, 0.15, 4.5);
      fly.z += fly.vz * dt;
    });

    for (const flutter of this.flutters) {
      if (calm) break;
      const [tx, ty, tz] = this.blooms[flutter.bloom];
      const dx = tx - flutter.x, dy = ty + 0.08 - flutter.y, dz = tz - flutter.z, d = Math.hypot(dx, dy, dz);
      const startled = Math.hypot(frog[0] - flutter.x, frog[2] - flutter.z) < 0.6 || (pointer && Math.hypot(pointer[0] - flutter.x, pointer[2] - flutter.z) < 0.5);
      if (startled && d < 0.4) {
        flutter.bloom = Math.floor(random() * this.blooms.length);
        flutter.rest = 0;
      } else if (d > 0.08) {
        const speed = Math.min(1.2, 0.35 + d * 0.5) * dt;
        flutter.x += (dx / d) * speed + Math.sin(t * 7 + flutter.phase) * 0.6 * dt;
        flutter.y += (dy / d) * speed + Math.cos(t * 9 + flutter.phase) * 0.8 * dt;
        flutter.z += (dz / d) * speed + Math.sin(t * 5 + flutter.phase * 2) * 0.5 * dt;
      } else if ((flutter.rest -= dt) <= 0) {
        flutter.bloom = Math.floor(random() * this.blooms.length);
        flutter.rest = between(1.2, 4);
      }
    }

    const dragon = this.dragon;
    if ((dragon.wait -= dt) <= 0) {
      dragon.tx = land.POND.x + between(-2, 2);
      dragon.ty = between(0.35, 1.1);
      dragon.tz = land.POND.z + between(-1.4, 1.2);
      dragon.wait = between(0.8, 2.2);
    }
    const ease = Math.min(1, dt * 4);
    dragon.x += (dragon.tx - dragon.x) * ease;
    dragon.y += (dragon.ty - dragon.y) * ease;
    dragon.z += (dragon.tz - dragon.z) * ease;

    for (const flake of this.flakes) {
      if (calm) break;
      flake.y -= flake.speed * dt;
      flake.x += Math.sin(t * 0.8 + flake.phase) * 0.18 * dt;
      if (flake.y < floorAt(flake.x, flake.z)) {
        flake.y = between(6, 8);
        flake.x = between(-7, 7);
      }
    }

    if (this.star) {
      this.star.age += dt;
      this.star.x += 0.34 * dt;
      this.star.y += 0.1 * dt;
      if (this.star.age > 2) this.star = null;
    } else if (!calm && light.stars > 0.5 && (this.starIn -= dt) <= 0) {
      this.star = { x: between(0.04, 0.34), y: between(0.02, 0.12), age: 0 };
      this.starIn = between(16, 38);
    }
  }

  /* --------------------------------------------------------------- draw */

  private put(sprites: Sprites, view: View, at: Vec3, char: number, size: number, color: RGB, alpha: number, additive = 0, occlude = true) {
    const p = view.project(at[0], at[1], at[2]);
    const h = Math.max(size * p.k, view.cellH * 0.85);
    sprites.push(p.x, p.y, h * GLYPH_ASPECT, h, color, alpha, SpriteKind.glyph, char, occlude ? p.depth : 0, additive);
  }

  /** A soft round light. */
  glow(sprites: Sprites, view: View, at: Vec3, radius: number, color: RGB, alpha: number) {
    const p = view.project(at[0], at[1], at[2]);
    sprites.push(p.x, p.y, radius * 2 * p.k, radius * 2 * p.k, color, alpha, SpriteKind.soft, 0, 0, 1);
  }

  draw(under: Sprites, over: Sprites, view: View, light: Daylight, calm: boolean) {
    const t = this.time;

    if (light.stars > 0.05) {
      for (const [i, star] of this.stars.entries()) {
        const twinkle = calm ? 0.8 : 0.55 + 0.45 * Math.sin(t * (0.7 + (i % 5) * 0.23) + star.phase);
        const h = view.cellH * (i % 9 === 0 ? 1.5 : 1);
        under.push(star.x * view.width, star.y * view.height, h * GLYPH_ASPECT, h, [200, 214, 255], light.stars * twinkle * 0.75, SpriteKind.glyph, star.char, 60, 0.6);
      }
    }

    for (const m of this.motes) {
      const fade = clamp((m.life - m.age) * 2) * clamp(m.age * 4 + (m.gravity ? 1 : 0));
      this.put(over, view, [m.x, m.y, m.z], m.char, m.size, m.color, fade, m.additive);
    }

    if (light.butterflies > 0.02) {
      const shown = Math.ceil(light.butterflies * this.flutters.length);
      for (let i = 0; i < shown; i += 1) {
        const f = this.flutters[i];
        const bloom = this.blooms[f.bloom];
        const resting = Math.hypot(bloom[0] - f.x, bloom[2] - f.z) <= 0.1;
        const beat = calm ? 0 : Math.floor(t * (resting ? 2.2 : 11) + f.phase) % 3;
        const p = view.project(f.x, f.y, f.z);
        const size = Math.max(0.24 * p.k, view.cellH * 1.2);
        const gap = size * [0.5, 0.36, 0.16][beat];
        const [left, right] = [["}", "{"], [")", "("], ["|", "|"]][beat];
        for (const side of [-1, 1]) over.push(p.x + side * gap, p.y, gap * 1.6, size * 0.8, f.color, 0.55, SpriteKind.disc, 0, p.depth);
        over.push(p.x - gap, p.y, size * GLYPH_ASPECT, size, f.color, 1, SpriteKind.glyph, glyph(left), p.depth);
        over.push(p.x + gap, p.y, size * GLYPH_ASPECT, size, f.color, 1, SpriteKind.glyph, glyph(right), p.depth);
        over.push(p.x, p.y, size * GLYPH_ASPECT * 0.8, size * 0.8, [255, 246, 220], 1, SpriteKind.glyph, glyph("i"), p.depth);
      }
      const d = this.dragon, way = d.tx >= d.x ? 1 : -1;
      const flap = !calm && Math.floor(t * 18) % 2;
      this.put(over, view, [d.x + way * 0.16, d.y, d.z], glyph("o"), 0.2, [126, 236, 255], 1);
      this.put(over, view, [d.x, d.y, d.z], glyph("="), 0.22, [80, 204, 246], 1);
      this.put(over, view, [d.x - way * 0.15, d.y, d.z], glyph("-"), 0.22, [80, 180, 230], 1);
      this.put(over, view, [d.x + way * 0.05, d.y + 0.09, d.z], glyph(flap ? "\"" : "~"), 0.24, [224, 248, 255], 0.8);
    }

    if (light.fireflies > 0.02) {
      const shown = Math.ceil(light.fireflies * this.flies.length);
      for (let i = 0; i < shown; i += 1) {
        const fly = this.flies[i];
        if (fly.gone > 0) continue;
        const spelled = this.spelling > 0 && i < greeting.length;
        const blink = spelled ? 1 : 0.2 + 0.8 * Math.max(0, Math.sin(t * 1.9 + fly.phase * 4)) ** 1.6;
        const at: Vec3 = [fly.x, fly.y, fly.z];
        this.glow(over, view, at, 0.2, [176, 255, 90], 0.45 * blink);
        this.put(over, view, at, glyph("·"), 0.2, [240, 255, 180], blink, 0.6);
      }
    }

    if (light.winter) {
      for (const [i, flake] of this.flakes.entries()) {
        this.put(over, view, [flake.x, flake.y, flake.z], glyph(i % 5 === 0 ? "*" : "·"), i % 5 === 0 ? 0.13 : 0.11, [226, 238, 255], 0.6, 0.3);
      }
    }

    if (this.star) {
      const fade = clamp(this.star.age * 6) * clamp((2 - this.star.age) * 2);
      const x = this.star.x * view.width, y = this.star.y * view.height;
      const step = 7 * view.dpr;
      for (let i = 0; i < 10; i += 1) {
        const h = view.cellH * (i === 0 ? 2 : 1.3);
        over.push(x - i * step, y - i * step * 0.3, h * GLYPH_ASPECT, h, [255, 246, 214], fade * (1 - i / 11), SpriteKind.glyph, glyph(i === 0 ? "✦" : i < 4 ? "\\" : "·"), 60, 0.7);
      }
      over.push(x, y, step * 6, step * 6, [255, 240, 200], 0.4 * fade, SpriteKind.soft, 0, 0, 1);
    }

    if (this.tongue) {
      const { from, to, age } = this.tongue;
      const reach = age < 0.1 ? age / 0.1 : 1 - (age - 0.1) / 0.14;
      const a = view.project(...from), b = view.project(...to);
      const count = Math.max(2, Math.round((Math.hypot(b.x - a.x, b.y - a.y) * reach) / (3 * view.dpr)));
      for (let i = 0; i <= count; i += 1) {
        const k = (i / count) * reach;
        const size = (i === count ? 6 : 3.6) * view.dpr;
        over.push(lerp(a.x, b.x, k), lerp(a.y, b.y, k), size, size, [255, 112, 140], 1, SpriteKind.disc);
      }
    }

    for (const bubble of this.bubbles) {
      const p = view.project(...bubble.at());
      const h = 14 * view.dpr, step = h * GLYPH_ASPECT * 0.98;
      const width = bubble.text.length * step;
      const x = clamp(p.x - width / 2, 8 * view.dpr, Math.max(8 * view.dpr, view.width - width - 8 * view.dpr));
      const y = clamp(p.y - Math.min(1, bubble.age * 6) * 6 * view.dpr, h, view.height - h);
      const fade = clamp((bubble.life - bubble.age) * 3) * clamp(bubble.age * 9);
      over.push(x + width / 2, y, width + step * 1.6, h * 1.45, [6, 9, 15], 0.88 * fade, SpriteKind.box);
      for (let i = 0; i < bubble.text.length; i += 1) over.push(x + (i + 0.5) * step, y, h * GLYPH_ASPECT, h, bubble.color, fade, SpriteKind.glyph, glyph(bubble.text[i]));
    }
  }
}
