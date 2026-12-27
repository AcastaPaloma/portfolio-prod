/** Where Kuoggle is and what it is doing, in world units on the ground plane. */
import type { Eyes, Pose } from "./frog";
import { TAU, clamp, lerp } from "./util";
import { OBSTACLES, PADS, START, blocked, contain, inPond, padAt } from "./world";

export type Hooks = {
  takeoff: (x: number, z: number, big: boolean) => void;
  land: (x: number, z: number, big: boolean) => void;
  splash: (x: number, z: number) => void;
  swim: (x: number, z: number) => void;
  pad: (index: number) => void;
};

type Hop = { fromX: number; fromZ: number; toX: number; toZ: number; duration: number; height: number; big: boolean };
export type Mode = "sit" | "crouch" | "air" | "land" | "swim" | "sleep";

const REACH = 1.15;
const SWIM_SPEED = 1.5;
/** How far from facing the visitor it settles, in radians. */
const FACE_LIMIT = 1.25;

export class Kuoggle {
  x = START.x;
  z = START.z;
  /** Height above whatever is underneath. */
  lift = 0;
  facing = 0.3;
  mode: Mode = "sit";
  goal: { x: number; z: number } | null = null;
  controlled = false;
  /** Seconds since it last did anything. */
  idle = 0;
  private heading = 0.3;
  private held = { x: 0, z: 0 };
  private hop: Hop | null = null;
  private clock = 0;
  private time = 0;
  private best = Infinity;
  private stalls = 0;
  private blinkIn = 2.4;
  private blinkFor = 0;
  private sprout = 0;
  private sproutSpeed = 0;
  private croaking = 1;
  private licking = 0;
  private pumping = 0;
  private mood: { eyes: Eyes; left: number } | null = null;

  get swimming() { return this.mode === "swim"; }
  get airborne() { return this.mode === "air"; }
  get still() { return this.mode === "sit" && !this.goal; }

  /** Keyboard direction: x to the right, z toward the visitor. */
  steer(x: number, z: number) {
    this.held = { x, z };
    if (x || z) {
      this.goal = null;
      this.wake();
    }
  }

  moveTo(x: number, z: number) {
    let [tx, tz] = contain(x, z);
    // A click inside something solid lands beside it.
    for (const [ox, oz, r] of OBSTACLES) {
      if (Math.hypot(tx - ox, tz - oz) < r + 0.24) {
        const a = Math.atan2(tz - oz || 1, tx - ox);
        [tx, tz] = contain(ox + Math.cos(a) * (r + 0.3), oz + Math.sin(a) * (r + 0.3));
      }
    }
    const pad = padAt(tx, tz);
    this.goal = pad >= 0 ? { x: PADS[pad].x, z: PADS[pad].z } : { x: tx, z: tz };
    this.best = Infinity;
    this.stalls = 0;
    this.wake();
  }

  /** Leaves the garden for the page: nothing is left under way. */
  vanish() {
    this.wake();
    this.hop = null;
    this.goal = null;
    this.held = { x: 0, z: 0 };
    this.lift = 0;
    this.clock = 0;
    this.mode = "sit";
  }

  /** Back from the page, onto the ground or into the water. */
  arrive(x: number, z: number, wet: boolean) {
    this.vanish();
    this.x = x;
    this.z = z;
    this.heading = this.facing = 0.2;
    this.mode = wet ? "swim" : "land";
  }

  /** A tall hop on the spot. */
  jump() {
    this.wake();
    if (this.mode !== "sit" && this.mode !== "swim") return false;
    this.begin({ fromX: this.x, fromZ: this.z, toX: this.x, toZ: this.z, duration: 0.56, height: 1.4, big: true });
    return true;
  }

  croak() {
    this.wake();
    this.croaking = 0;
  }

  feel(eyes: Eyes, seconds: number) {
    this.mood = { eyes, left: seconds };
  }

  face(x: number, z: number) {
    this.heading = Math.atan2(x - this.x, z - this.z);
  }

  /** Turns to watch a spot, but never so far that the visitor loses its face. */
  watch(x: number, z: number) {
    this.heading = clamp(Math.atan2(x - this.x, z - this.z), -FACE_LIMIT, FACE_LIMIT);
  }

  lick(x: number, z: number) {
    this.face(x, z);
    this.licking = 0.3;
  }

  /** Dumbbell reps. */
  flex(seconds: number) {
    this.wake();
    this.pumping = seconds;
  }

  sleep() {
    if (this.mode === "sit") this.mode = "sleep";
  }

  wake() {
    if (this.mode === "sleep") this.mode = "sit";
    this.idle = 0;
  }

  private begin(hop: Hop) {
    this.hop = hop;
    this.mode = "crouch";
    this.clock = 0;
    if (hop.toX !== hop.fromX || hop.toZ !== hop.fromZ) this.face(hop.toX, hop.toZ);
  }

  /** The next hop toward a point, steering round rocks and the tree. */
  private plan(tx: number, tz: number): Hop | null {
    const dx = tx - this.x, dz = tz - this.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.1) return null;
    const step = Math.min(REACH, distance);
    const aim = Math.atan2(dz, dx);
    for (const turn of [0, 0.55, -0.55, 1.1, -1.1, 1.7, -1.7, 2.4, -2.4]) {
      let [nx, nz] = contain(this.x + Math.cos(aim + turn) * step, this.z + Math.sin(aim + turn) * step);
      const pad = padAt(nx, nz);
      if (pad >= 0) [nx, nz] = [PADS[pad].x, PADS[pad].z];
      if (blocked(nx, nz) || Math.hypot(this.x - nx, this.z - nz) < 0.08) continue;
      return { fromX: this.x, fromZ: this.z, toX: nx, toZ: nz, duration: 0.2 + step * 0.11, height: 0.24 + step * 0.34, big: false };
    }
    return null;
  }

  private seek(): Hop | null {
    if (this.held.x || this.held.z) return this.plan(this.x + this.held.x, this.z + this.held.z);
    if (!this.goal) return null;
    const left = Math.hypot(this.x - this.goal.x, this.z - this.goal.z);
    if (left < this.best - 0.05) {
      this.best = left;
      this.stalls = 0;
    } else this.stalls += 1;
    if (left < 0.16 || this.stalls > 6) {
      this.goal = null;
      return null;
    }
    const hop = this.plan(this.goal.x, this.goal.z);
    if (!hop) this.goal = null;
    return hop;
  }

  private paddle(dt: number, hooks: Hooks) {
    let dx = this.held.x, dz = this.held.z;
    if (!dx && !dz && this.goal) {
      dx = this.goal.x - this.x;
      dz = this.goal.z - this.z;
      if (Math.hypot(dx, dz) < 0.12) {
        this.goal = null;
        return;
      }
    }
    const length = Math.hypot(dx, dz);
    if (!length) return;
    const step = SWIM_SPEED * dt;
    const ux = dx / length, uz = dz / length;
    const nx = this.x + ux * step, nz = this.z + uz * step;
    this.face(nx, nz);
    const goalPad = this.goal ? padAt(this.goal.x, this.goal.z) : -1;
    const nearPad = padAt(nx + ux * 0.25, nz + uz * 0.25);
    if (nearPad >= 0 && (goalPad === nearPad || this.held.x || this.held.z)) {
      this.begin({ fromX: this.x, fromZ: this.z, toX: PADS[nearPad].x, toZ: PADS[nearPad].z, duration: 0.3, height: 0.45, big: false });
      return;
    }
    if (!inPond(nx, nz, 0.95)) {
      // Climb out onto the bank.
      const [ox, oz] = contain(this.x + ux * 0.8, this.z + uz * 0.8);
      if (!inPond(ox, oz, 1.04) && !blocked(ox, oz)) this.begin({ fromX: this.x, fromZ: this.z, toX: ox, toZ: oz, duration: 0.34, height: 0.55, big: false });
      return;
    }
    this.x = nx;
    this.z = nz;
    hooks.swim(nx, nz);
  }

  update(dt: number, hooks: Hooks) {
    this.time += dt;
    this.clock += dt;
    this.idle += dt;
    this.croaking = Math.min(1, this.croaking + dt * 1.9);
    this.licking = Math.max(0, this.licking - dt);
    this.pumping = Math.max(0, this.pumping - dt);
    if (this.mood && (this.mood.left -= dt) <= 0) this.mood = null;
    this.blinkFor -= dt;
    if ((this.blinkIn -= dt) <= 0) {
      this.blinkFor = 0.13;
      this.blinkIn = 1.6 + Math.abs(Math.sin(this.time * 7.3)) * 3.4;
    }
    this.sproutSpeed += (-this.sprout * 62 - this.sproutSpeed * 5 + Math.sin(this.time * 2.1) * 1.6) * dt;
    this.sprout = clamp(this.sprout + this.sproutSpeed * dt, -1, 1);
    let turn = this.heading - this.facing;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.facing = (this.facing + turn * Math.min(1, dt * 13)) % TAU;

    if (this.goal || this.held.x || this.held.z) this.idle = 0;
    // Once settled after a hop, it turns back round to face the visitor.
    else if (this.mode === "sit" && this.clock > 0.9) this.heading = clamp(Math.atan2(Math.sin(this.heading), Math.cos(this.heading)), -FACE_LIMIT, FACE_LIMIT);

    if (this.mode === "sit" && this.clock > 0.04) {
      const hop = this.seek();
      if (hop) this.begin(hop);
    } else if (this.mode === "crouch" && this.clock > 0.07 && this.hop) {
      this.mode = "air";
      this.clock = 0;
      this.sproutSpeed -= 5;
      hooks.takeoff(this.x, this.z, this.hop.big);
    } else if (this.mode === "air" && this.hop) {
      const u = Math.min(1, this.clock / this.hop.duration);
      this.x = lerp(this.hop.fromX, this.hop.toX, u);
      this.z = lerp(this.hop.fromZ, this.hop.toZ, u);
      this.lift = 4 * this.hop.height * u * (1 - u);
      if (u >= 1) {
        const { big } = this.hop;
        this.lift = 0;
        this.clock = 0;
        this.sproutSpeed += big ? 10 : 6;
        this.hop = null;
        const pad = padAt(this.x, this.z);
        if (pad < 0 && inPond(this.x, this.z, 0.97)) {
          this.mode = "swim";
          hooks.splash(this.x, this.z);
        } else {
          this.mode = "land";
          hooks.land(this.x, this.z, big);
          if (pad >= 0) hooks.pad(pad);
        }
      }
    } else if (this.mode === "land" && this.clock > 0.11) {
      this.mode = "sit";
      this.clock = 0;
    } else if (this.mode === "swim") this.paddle(dt, hooks);
    if (this.mode !== "swim" && this.mode !== "sit") this.idle = 0;
  }

  pose(look: readonly [number, number], bloom: boolean): Pose {
    const breathe = Math.sin(this.time * (this.mode === "sleep" ? 1.5 : 2.8)) * 0.045;
    const u = this.mode === "air" && this.hop ? clamp(this.clock / this.hop.duration) : 0;
    const air = this.mode === "air" ? Math.sin(Math.PI * u) : 0;
    let squash = breathe;
    if (this.mode === "crouch") squash = 0.75 * clamp(this.clock / 0.07);
    else if (this.mode === "land") squash = 0.8 * (1 - clamp(this.clock / 0.11));
    else if (this.mode === "air") squash = -0.42 * Math.abs(Math.cos(Math.PI * u)) * air ** 0.3;
    else if (this.mode === "sleep") squash = 0.3 + breathe;
    if (this.pumping > 0 && this.mode === "sit") squash = Math.sin(this.pumping * 11) * 0.65;
    const croak = this.croaking < 1 ? Math.max(0, Math.sin(this.croaking * Math.PI * 3)) : 0;
    const eyes: Eyes = this.mood?.eyes ?? (this.mode === "sleep" ? "sleep" : this.licking > 0 ? "wide" : this.blinkFor > 0 ? "blink" : "open");
    return {
      facing: this.facing,
      pitch: this.mode === "air" ? (0.5 - u) * (this.hop?.big ? 0.4 : 0.75) : this.mode === "swim" ? 0.08 : 0,
      squash,
      legs: this.mode === "air" ? Math.min(1, air * 1.6) : 0,
      sprout: this.sprout,
      throat: croak,
      eyes,
      mouth: this.licking > 0 || croak > 0.3 ? "open" : "smile",
      look,
      bloom,
    };
  }
}
