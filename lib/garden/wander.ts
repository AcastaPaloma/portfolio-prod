/**
 * Kuoggle out on the page: side-on platformer physics in document pixels, y down.
 * Pure logic (no DOM, no imports at run time) so it can be checked on its own.
 */

/** Something to stand on. Only its top counts: it can be jumped through from below. */
export type Ledge = {
  id: string;
  x0: number;
  x1: number;
  y: number;
  kind: "text" | "title" | "box" | "figure" | "garden" | "section" | "floor";
};

export type Bounds = { left: number; right: number; top: number; floor: number };

export type Controls = {
  /** -1 left, 0 still, 1 right. */
  dir: number;
  /** A jump was asked for since the last step. */
  jump: boolean;
  /** Drop through whatever it stands on. */
  drop: boolean;
};

export type Happening =
  | { type: "takeoff"; big: boolean; x: number; y: number }
  | { type: "land"; ledge: Ledge; speed: number; x: number; y: number };

/** Speeds and gravity for a frog about 29 pixels tall; `scale` grows them with it. */
const base = { gravity: 2200, hopX: 230, hopY: 360, jumpY: 760, airY: 620, fallMax: 1500, foot: 8, height: 30, half: 15 };
const STEP = 1 / 120;

type Flight = { toY: number; rise: number; t: number };

export class Wanderer {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  ground: Ledge | null = null;
  mode: "sit" | "crouch" | "air" | "land" = "air";
  /** Seconds in the current mode. */
  clock = 0;
  /** Which way it last went: -1 or 1. */
  side = 1;
  /** How hard the last landing was, 0..1. */
  thud = 0;
  /** The garden only catches it once it has been somewhere else. */
  armed = false;
  private airJumps = 1;
  private flight: Flight | null = null;
  private ignore = "";
  private spare = 0;
  private hopDir = 0;
  private queued = false;
  private sinking = false;
  private tune = base;

  constructor(scale = 1) {
    this.resize(scale);
  }

  resize(scale: number) {
    this.tune = {
      gravity: base.gravity * scale, hopX: base.hopX * scale, hopY: base.hopY * scale, jumpY: base.jumpY * scale, airY: base.airY * scale,
      fallMax: base.fallMax * scale, foot: base.foot * scale, height: base.height * scale, half: base.half * scale,
    };
  }

  get height() { return this.tune.height; }
  get half() { return this.tune.half; }
  get grounded() { return this.ground !== null; }
  /** Sitting still with nothing under way. */
  get resting() { return this.mode === "sit"; }
  get leaping() { return this.flight !== null; }

  /** Appears at a spot, in the air, with a given shove. */
  place(x: number, y: number, vx = 0, vy = 0) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.ground = null;
    this.mode = "air";
    this.clock = 0;
    this.flight = null;
    this.ignore = "";
    this.spare = 0;
    this.queued = this.sinking = false;
    this.airJumps = 1;
    this.armed = false;
    if (vx) this.side = Math.sign(vx);
  }

  /**
   * A single big leap that comes down on (tx, ty). The arc clears both ends, and
   * nothing catches it until it is falling and has reached the height it aimed for.
   */
  leapTo(tx: number, ty: number, bounds: Bounds) {
    const { gravity, half, height } = this.tune;
    const x = Math.min(bounds.right - half, Math.max(bounds.left + half, tx));
    const y = Math.min(bounds.floor, Math.max(bounds.top + height, ty));
    const dx = x - this.x;
    const clearance = 36 + Math.min(150, Math.abs(dx) * 0.16);
    const high = Math.min(this.y, y);
    // Never above the ceiling: a bumped head would spoil the arc and overshoot the mark.
    const apex = Math.max(bounds.top + height, Math.min(high - 4, high - clearance));
    const up = Math.sqrt((2 * Math.max(0, this.y - apex)) / gravity);
    const down = Math.sqrt((2 * Math.max(0, y - apex)) / gravity);
    this.vy = -gravity * up;
    this.vx = dx / Math.max(0.05, up + down);
    if (dx) this.side = Math.sign(dx);
    this.ground = null;
    this.mode = "air";
    this.clock = 0;
    this.ignore = "";
    this.airJumps = 1;
    this.flight = { toY: y, rise: up, t: 0 };
  }

  /** After the page reflows: stay on the same ledge if it is still there. */
  resync(ledges: readonly Ledge[]) {
    const held = this.ground;
    if (!held) return;
    const now = ledges.find(ledge => ledge.id === held.id);
    if (now && this.x >= now.x0 - this.tune.foot && this.x <= now.x1 + this.tune.foot) {
      this.ground = now;
      this.y = now.y;
    } else this.fall();
  }

  /** Runs the world forward; `ledges` are whatever can currently be stood on. */
  update(dt: number, controls: Controls, ledges: readonly Ledge[], bounds: Bounds): Happening[] {
    const happened: Happening[] = [];
    if (controls.jump) this.queued = true;
    if (controls.drop) this.sinking = true;
    this.spare = Math.min(0.1, this.spare + dt);
    while (this.spare >= STEP) {
      this.spare -= STEP;
      this.tick(STEP, controls, ledges, bounds, happened);
    }
    this.thud = Math.max(0, this.thud - dt * 1.4);
    return happened;
  }

  private fall() {
    this.ground = null;
    this.mode = "air";
    this.clock = 0;
  }

  private takeoff(vx: number, vy: number, big: boolean, happened: Happening[]) {
    happened.push({ type: "takeoff", big, x: this.x, y: this.y });
    this.vx = vx;
    this.vy = vy;
    this.ground = null;
    this.mode = "air";
    this.clock = 0;
  }

  private tick(h: number, controls: Controls, ledges: readonly Ledge[], bounds: Bounds, happened: Happening[]) {
    const { gravity, hopX, hopY, jumpY, airY, fallMax, foot, half, height } = this.tune;
    const jump = this.queued, drop = this.sinking;
    this.queued = this.sinking = false;
    this.clock += h;
    if (controls.dir) this.side = controls.dir;

    if (this.ground) {
      if (drop && this.ground.kind !== "floor") {
        this.ignore = this.ground.id;
        this.vx = 0;
        this.vy = 40;
        this.y += 1;
        this.fall();
      } else if (jump) this.takeoff(controls.dir * hopX, -jumpY, true, happened);
      else if (this.mode === "land") {
        if (this.clock > 0.09) {
          this.mode = "sit";
          this.clock = 0;
        }
      } else if (this.mode === "crouch") {
        if (this.clock > 0.06) this.takeoff(this.hopDir * hopX, -hopY, false, happened);
      } else if (controls.dir) {
        this.mode = "crouch";
        this.clock = 0;
        this.hopDir = controls.dir;
      }
      if (this.ground && (this.x < this.ground.x0 - foot || this.x > this.ground.x1 + foot)) this.fall();
      if (this.ground) return;
    } else if (jump && this.airJumps > 0) {
      // One more kick in mid-air.
      this.airJumps -= 1;
      this.flight = null;
      this.takeoff(controls.dir ? controls.dir * hopX : this.vx, -airY, true, happened);
    }

    if (controls.dir) this.flight = null;
    if (!this.flight && controls.dir) this.vx += Math.max(-1800 * h, Math.min(1800 * h, controls.dir * hopX - this.vx));
    if (this.flight) this.flight.t += h;

    const before = this.y;
    const speed = this.flight ? this.vy + gravity * h : Math.min(fallMax, this.vy + gravity * h);
    this.y += ((this.vy + speed) / 2) * h;
    this.vy = speed;
    this.x += this.vx * h;

    if (this.x < bounds.left + half) {
      this.x = bounds.left + half;
      this.vx = Math.abs(this.vx) * 0.25;
    } else if (this.x > bounds.right - half) {
      this.x = bounds.right - half;
      this.vx = -Math.abs(this.vx) * 0.25;
    }
    if (this.y < bounds.top + height) {
      this.y = bounds.top + height;
      this.vy = Math.max(0, this.vy);
    }
    if (this.vy <= 0) return;

    let found: Ledge | null = null;
    const flight = this.flight;
    // While leaping at a target, only what is at or below it can catch.
    if (!flight || (flight.t > flight.rise && this.y >= flight.toY - 2)) {
      for (const ledge of ledges) {
        if (ledge.id === this.ignore || (ledge.kind === "garden" && !this.armed && !flight)) continue;
        if (before > ledge.y + 0.01 || this.y < ledge.y) continue;
        if (flight && ledge.y < flight.toY - 2) continue;
        if (this.x < ledge.x0 - foot || this.x > ledge.x1 + foot) continue;
        if (!found || ledge.y < found.y) found = ledge;
      }
    }
    if (!found && this.y >= bounds.floor) found = { id: "floor", x0: bounds.left, x1: bounds.right, y: bounds.floor, kind: "floor" };
    if (!found) return;

    const hit = this.vy;
    this.y = found.y;
    this.vx = 0;
    this.vy = 0;
    this.ground = found;
    this.mode = "land";
    this.clock = 0;
    this.flight = null;
    this.ignore = "";
    this.airJumps = 1;
    this.thud = Math.min(1, Math.max(0, (hit - hopY) / (fallMax - hopY)));
    if (found.kind !== "garden") this.armed = true;
    happened.push({ type: "land", ledge: found, speed: hit, x: this.x, y: this.y });
  }
}
