/** Kuoggle's garden: runs Kuoggle and the little world round it, and answers the visitor. */
import { mulberry32 } from "ascii-arcade/engine";
import { WAKE_LETTERS, WAKE_RADIUS, wake, watchWake } from "../pointer-wake";
import { daylight } from "./daylight";
import { buildFrog, type Pose } from "./frog";
import { Effects, type View } from "./fx";
import { chain, rotateY, rotateZ, scaling, translate, type Mat4, type Vec3 } from "./gl";
import { glyph } from "./glyphs";
import { Mesh } from "./mesh";
import { Kuoggle, type Hooks } from "./kuoggle";
import { GLYPH_ASPECT, Renderer, SpriteKind, Sprites, makeCamera, project, sightLine, type Camera, type Frame } from "./renderer";
import { createRoam, type Shot } from "./roam";
import { Group, GROUPS, buildScenery, lanternTones } from "./scenery";
import { MAX_LIGHTS } from "./shaders";
import { TAU, clamp, lerp, type RGB } from "./util";
import type { Ledge } from "./wander";
import * as land from "./world";

export type GardenStatus = {
  controlled: boolean;
  found: number;
  total: number;
  /** Something worth announcing to screen readers. */
  message: string;
};

export type Garden = { take: () => void; release: () => void; destroy: () => void };

type Options = { hour?: number; onStatus: (status: GardenStatus) => void };

const STORE = "kuoggle-secrets";

const secrets = {
  brick: "Kuoggle found a toy brick.",
  book: "Kuoggle read a page.",
  coffee: "Kuoggle tried your coffee.",
  reps: "Kuoggle hit a personal record.",
  sign: "Kuoggle practised some German.",
  pinata: "Kuoggle cracked the piñata.",
  snail: "You met the snail.",
  owl: "The owl woke up.",
  ring: "The fairy ring lit up.",
  koi: "A koi leapt out of the pond.",
  wish: "You caught a shooting star.",
  hello: "The fireflies said hi.",
  ribbit: "The whole pond answered.",
  name: "Kuoggle sat on your name.",
  summit: "Kuoggle is wearing your hat now.",
  depths: "Kuoggle reached the bottom of the page.",
} as const;
type Secret = keyof typeof secrets;

type Point = { x: number; y: number };
/** Something that answers a click; `walk` is where Kuoggle stands to use it in person. */
type Target = { id: string; walk?: readonly [number, number] };

const directions: Record<string, readonly [number, number]> = {
  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0], arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
};

const AIM: Vec3 = [0, 1.35, 0.15];
const DISTANCE = 26;
const PITCH = (46 * Math.PI) / 180;
/** The canvas reaches this much past the composition (see `.pond-garden canvas`), room to fade out. */
const MARGIN = 1.18;
const FOVY = 2 * Math.atan(Math.tan((15 * Math.PI) / 180) * MARGIN);
/** The line across the clearing that the page can come down onto. */
const HOME_Z = 2.7;
/** How far from side-on Kuoggle is seen out on the page, in radians. */
const SIDE_PITCH = 0.36;

const about = (p: Vec3, m: Mat4) => chain(translate(p[0], p[1], p[2]), m, translate(-p[0], -p[1], -p[2]));
const unit = (c: RGB, k = 1): [number, number, number] => [(c[0] / 255) * k, (c[1] / 255) * k, (c[2] / 255) * k];

export function createGarden(canvas: HTMLCanvasElement, { hour, onStatus }: Options): Garden {
  const calmQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let calm = calmQuery.matches;

  const scenery = buildScenery();
  const renderer = new Renderer(canvas, scenery);
  const kuoggle = new Kuoggle();
  const effects = new Effects(scenery.blooms);
  const random = mulberry32(Date.now() >>> 0);
  const stopWatching = watchWake();

  let light = daylight(new Date(), hour);
  let camera: Camera = makeCamera(AIM, DISTANCE, PITCH, 0, FOVY, 1);

  const frame: Frame = {
    camera,
    time: 0,
    wind: 1,
    sunDir: [0, 1, 0],
    sun: [0, 0, 0],
    sky: [0, 0, 0],
    bounce: [0, 0, 0],
    fog: [0, 0, 0],
    lights: new Float32Array(MAX_LIGHTS * 4),
    lightColors: new Float32Array(MAX_LIGHTS * 3),
    lightCount: 0,
    groups: new Float32Array(GROUPS * 16),
    tints: new Float32Array(GROUPS * 4).fill(1),
    push: new Float32Array(40),
    ripples: new Float32Array(48),
    koi: new Float32Array(12),
    moon: new Float32Array(4),
    foot: [land.WATERFALL.x, land.WATERFALL.foot, land.WATERFALL.z + 0.55],
    contact: new Float32Array(4),
    trail: new Float32Array(96),
    letters: new Int32Array(24),
    bloom: 0.8,
    frog: new Mesh(),
    frogCentre: [0, 0, 0],
    under: new Sprites(),
    over: new Sprites(),
  };
  for (let i = 0; i < GROUPS; i += 1) frame.groups.set(scaling(1), i * 16);
  for (let i = 0; i < 24; i += 1) frame.letters[i] = glyph(WAKE_LETTERS[Math.floor(random() * WAKE_LETTERS.length)]);

  /* ------------------------------------------------------------ the world */

  const lanterns = land.LANTERNS.map(anchor => ({ angle: 0, velocity: 0, tone: anchor.tone }));
  const pinata = { angle: 0, velocity: 0, hits: 0, broken: 0 };
  const pads = land.PADS.map(() => ({ depth: 0, speed: 0 }));
  const snail = { x: 2.6, dir: 1, hidden: 0, boost: 0 };
  const fish = [0, 1, 2].map(i => ({ angle: (i / 3) * TAU, speed: 0.22 + i * 0.07, rx: 1.0 + i * 0.45, rz: 0.75 + i * 0.3, dart: 0, x: 0, z: 0 }));
  let kicks: { x: number; z: number; r: number; strength: number }[] = [];
  const anim = { caps: 0, ring: 0, owl: 0, shake: 0, lift: 0, liftFor: 0, sign: 0, book: 0, brick: false, cursorPush: 0 };

  const found = new Set<Secret>();
  try {
    for (const key of JSON.parse(localStorage.getItem(STORE) ?? "[]") as string[]) if (key in secrets) found.add(key as Secret);
  } catch {}
  const total = Object.keys(secrets).length;

  /* --------------------------------------------------- loop and visitor */

  let frameId = 0, last = 0, sinceDay = 0, clock = 0;
  let onScreen = false, everControlled = false;
  let pointer: Point | null = null;
  let pointerWorld: Vec3 | null = null;
  let visitorIdle = 0, thinkIn = 3, snore = 0, greeted = false, lastWake = 0;
  let errand: Target | null = null;
  let pending: { left: number; run: () => void } | null = null;
  let leap = -1;
  let chorus = 0;
  let typed = "";
  let yaw = 0, pitch = PITCH;
  const aim: [number, number, number] = [AIM[0], AIM[1], AIM[2]];
  const keys = new Set<string>();
  const touched = new Map<string, number>();
  const visited = new Set<number>();

  /* ------------------------------------------------------------- roaming */

  // Out on the page it is lit and drawn on its own, away from the scenery.
  const portraitFrame: Frame = {
    ...frame, frog: new Mesh(), under: new Sprites(), over: new Sprites(), trail: new Float32Array(96), push: new Float32Array(40),
    contact: new Float32Array([0, -100, 0, 0.8]), lights: new Float32Array(MAX_LIGHTS * 4), lightColors: new Float32Array(MAX_LIGHTS * 3), frogCentre: [0, 0.4, 0.2],
  };
  const pond = canvas.parentElement ?? canvas;
  let homeSpot: { x: number; z: number } | null = null;
  let lastOuting = 0;
  const roam = createRoam({ root: canvas.closest("main") ?? document.body, pond, dpr: () => renderer.grid?.dpr ?? 1, calm: () => calm, shoot, garden: gardenLedges, onHome: arrive, onLand: explored });

  // A message stays until the next one, so a click that finds something is announced.
  let announced = "";
  const status = (message?: string) => {
    if (message !== undefined) announced = message;
    onStatus({ controlled: kuoggle.controlled, found: found.size, total, message: announced });
  };

  const feet = () => (kuoggle.swimming ? land.WATER_LEVEL - 0.28 : land.footing(kuoggle.x, kuoggle.z));
  const kuoggleAt = (up = 0): Vec3 => [kuoggle.x, feet() + kuoggle.lift + up, kuoggle.z];
  const overKuoggle = () => kuoggleAt(1.55);
  const above = (x: number, y: number, z: number) => () => [x, y, z] as Vec3;
  const groundY = (x: number, z: number) => land.terrain(x, z);

  function find(key: Secret) {
    if (found.has(key)) return;
    found.add(key);
    try {
      localStorage.setItem(STORE, JSON.stringify([...found]));
    } catch {}
    if (roam.active) roam.cheer(`✦ ${found.size}/${total}`);
    else effects.sparkle(kuoggleAt(1.1), [255, 232, 130], 16);
    status(`${secrets[key]} ${found.size} of ${total} secrets found.`);
  }

  const say = (text: string, at: () => Vec3, color?: RGB, life?: number) => effects.say(text, at, color, life);

  /* ------------------------------------------------------------- geometry */

  function lanternCentre(i: number): Vec3 {
    const a = land.LANTERNS[i], len = a.drop + 0.38, angle = lanterns[i].angle;
    return [a.x + Math.sin(angle) * len, a.y - Math.cos(angle) * len, a.z];
  }

  function pinataCentre(): Vec3 {
    const p = land.PINATA;
    return [p.x + Math.sin(pinata.angle) * p.drop, p.y - Math.cos(pinata.angle) * p.drop, p.z];
  }

  const view = (): View => {
    const grid = renderer.grid!;
    return { project: (x, y, z) => project(camera, grid, x, y, z), dpr: grid.dpr, cellH: grid.cellH, width: grid.width, height: grid.height };
  };

  /** Where the sight line through a pixel first meets the ground or water. */
  function touch(px: number, py: number) {
    const grid = renderer.grid;
    if (!grid) return null;
    const d = sightLine(camera, grid, px, py), e = camera.eye;
    const below = (t: number) => {
      const x = e[0] + d[0] * t, z = e[2] + d[2] * t;
      return e[1] + d[1] * t <= Math.max(land.terrain(x, z), land.WATER_LEVEL);
    };
    let near = 12, far = 12;
    while (far < 48 && !below(far)) {
      near = far;
      far += 0.3;
    }
    if (far >= 48) return null;
    for (let i = 0; i < 8; i += 1) {
      const mid = (near + far) / 2;
      if (below(mid)) far = mid;
      else near = mid;
    }
    const x = e[0] + d[0] * far, z = e[2] + d[2] * far;
    if (land.clearing(x, z) > 1.12) return null;
    return { x, z, y: Math.max(land.terrain(x, z), land.WATER_LEVEL), water: land.inWater(x, z, 0.98) };
  }

  /** A point in the air under the cursor, for sparkles. */
  function airAt(px: number, py: number): Vec3 {
    const d = sightLine(camera, renderer.grid!, px, py), e = camera.eye;
    return [e[0] + d[0] * 23, e[1] + d[1] * 23, e[2] + d[2] * 23];
  }

  function hit(px: number, py: number): Target | null {
    const grid = renderer.grid;
    if (!grid) return null;
    const near = (x: number, y: number, z: number, r: number) => {
      const p = project(camera, grid, x, y, z);
      return Math.hypot(px - p.x, py - p.y) < r * p.k;
    };
    if (!roam.active && near(...kuoggleAt(0.4), 0.62)) return { id: "kuoggle" };
    if (pinata.broken <= 0 && near(...pinataCentre(), 0.7)) return { id: "pinata" };
    for (let i = 0; i < land.LANTERNS.length; i += 1) if (near(...lanternCentre(i), 0.45)) return { id: `lantern${i}` };
    if (near(land.KNOT.x, land.KNOT.y, land.KNOT.z, 0.45)) return { id: "owl" };
    if (near(land.BIRDHOUSE.x, land.BIRDHOUSE.y, land.BIRDHOUSE.z, 0.36)) return { id: "bird" };
    if (near(snail.x, groundY(snail.x, land.SNAIL.z) + 0.18, land.SNAIL.z, 0.36)) return { id: "snail" };
    const { SIGN, BRICK, DUMBBELL, STUMP, BOOK, RING, TORII, WATERFALL, MOON_POOL } = land;
    if (near(SIGN.x, groundY(SIGN.x, SIGN.z) + 0.62, SIGN.z, 0.55)) return { id: "sign", walk: [SIGN.x + 0.85, SIGN.z + 0.2] };
    if (near(BRICK.x, groundY(BRICK.x, BRICK.z) + 0.2, BRICK.z, 0.4)) return { id: "brick", walk: [BRICK.x - 0.6, BRICK.z + 0.1] };
    if (near(DUMBBELL.x, groundY(DUMBBELL.x, DUMBBELL.z) + 0.24, DUMBBELL.z, 0.55)) return { id: "reps", walk: [DUMBBELL.x - 0.9, DUMBBELL.z] };
    if (near(STUMP.x, groundY(STUMP.x, STUMP.z) + 0.55, STUMP.z, 0.6)) return { id: "coffee", walk: [STUMP.x - 0.85, STUMP.z + 0.4] };
    if (near(BOOK.x, groundY(BOOK.x, BOOK.z) + 0.15, BOOK.z, 0.48)) return { id: "book", walk: [BOOK.x - 0.25, BOOK.z + 0.6] };
    if (near(RING.x, 0.1, RING.z, RING.r + 0.05)) return { id: "ring", walk: [RING.x, RING.z] };
    if (light.moon > 0.3 && near(MOON_POOL.x, land.WATER_LEVEL, MOON_POOL.z, MOON_POOL.r)) return { id: "moon" };
    if (near(TORII.x, groundY(TORII.x, TORII.z) + 1.3, TORII.z, 0.95)) return { id: "gate" };
    if (near(WATERFALL.x, 1.3, WATERFALL.z + 0.35, 0.65)) return { id: "falls" };
    const crown: [number, number, number, number][] = [[-1.2, 5.2, -1.4, 1.1], [1.2, 6, -2.6, 1.3], [4.4, 6, -2.9, 1.3], [6, 4.4, -1.6, 0.9], [2.95, 1.6, -2.3, 0.8], [3.0, 3.4, -2.5, 0.6]];
    if (crown.some(([x, y, z, r]) => near(x, y, z, r))) return { id: "tree" };
    return null;
  }

  /* ----------------------------------------------------- out on the page */

  /** A point of the world, in document pixels, and CSS pixels per world unit there. */
  function onPage(x: number, y: number, z: number) {
    const rect = canvas.getBoundingClientRect(), toCss = rect.width / canvas.width;
    const p = project(camera, renderer.grid!, x, y, z);
    return { x: rect.left + window.scrollX + p.x * toCss, y: rect.top + window.scrollY + p.y * toCss, size: p.k * toCss };
  }

  const homeLine = (x: number) => onPage(x, Math.max(land.footing(x, HOME_Z), land.WATER_LEVEL), HOME_Z);

  /** The front of the clearing, as something to come down on from the page. */
  function gardenLedges(): Ledge[] {
    if (!renderer.grid) return [];
    const points = Array.from({ length: 13 }, (_, i) => homeLine(land.WALK.x + (i / 12 - 0.5) * 10.4));
    return points.slice(1).map((b, i) => ({ id: `garden:${i}`, x0: points[i].x, x1: b.x, y: (points[i].y + b.y) / 2, kind: "garden" }));
  }

  const beyond = (x: number, z: number) => Math.hypot((x - land.WALK.x) / land.WALK.rx, (z - land.WALK.z) / land.WALK.rz) > 1;

  /** Leaves the clearing for the page, from where it stands, with a shove. */
  function depart(vx = 0, vy = 0) {
    if (!renderer.grid) return false;
    const at = onPage(kuoggle.x, feet() + kuoggle.lift, kuoggle.z);
    const size = clamp(at.size, 24, 44);
    kuoggle.vanish();
    errand = null;
    pending = null;
    roam.start(at.x, at.y, size, (vx * size) / 29, (vy * size) / 29);
    sync();
    return true;
  }

  /** Pushed past the edge of the clearing (not the far side), it carries on out. */
  function wanderOff() {
    const [x, z] = heading();
    if (z < 0 || !(x || z) || !beyond(kuoggle.x + x * 0.5, kuoggle.z + z * 0.5)) return;
    if (depart(x * 260, z > 0 ? -200 : -520)) roam.steer(x);
  }

  /** A click off the edge of the garden, while steering. */
  function leapOut(clientX: number, clientY: number) {
    if (!roam.active && !depart(0, -300)) return;
    roam.leapTo(clientX + window.scrollX, clientY + window.scrollY);
  }

  function leapHome(spot: { x: number; z: number } | null) {
    const [x, z] = spot ? land.contain(spot.x, spot.z) : [land.START.x, land.START.z];
    homeSpot = { x, z };
    roam.goHome(homeLine(x).x);
  }

  /** It has come down on the garden: back into the clearing. */
  function arrive(x: number, y: number) {
    const rect = canvas.getBoundingClientRect(), toDevice = canvas.width / rect.width;
    const spot = homeSpot ?? touch((x - window.scrollX - rect.left) * toDevice, (y - window.scrollY - rect.top) * toDevice);
    homeSpot = null;
    let [wx, wz] = spot ? land.contain(spot.x, spot.z) : [land.START.x, land.START.z];
    if (land.blocked(wx, wz)) [wx, wz] = [land.START.x, land.START.z];
    const pad = land.padAt(wx, wz);
    if (pad >= 0) [wx, wz] = [land.PADS[pad].x, land.PADS[pad].z];
    const wet = pad < 0 && land.inPond(wx, wz, 0.97);
    roam.stop();
    kuoggle.arrive(wx, wz, wet);
    if (wet) hooks.splash(wx, wz);
    else hooks.land(wx, wz, true);
    if (kuoggle.controlled) steer();
  }

  /** Places on the page worth finding. */
  function explored(ledge: Ledge) {
    if (!kuoggle.controlled) return;
    if (ledge.id === "summit") find("summit");
    else if (ledge.id.startsWith("name:")) find("name");
    else if (ledge.kind === "floor") find("depths");
  }

  /** Left alone long enough, it sometimes steps out to look round the page. */
  function stroll() {
    lastOuting = clock;
    if (depart()) roam.excursion();
  }

  /** Draws Kuoggle alone, side-on, `size` CSS pixels to a world unit. */
  function shoot(pose: Pose, size: number): Shot | null {
    const grid = renderer.grid;
    if (!grid) return null;
    const px = size * grid.dpr;
    const cols = Math.min(64, Math.ceil((px * 2.8) / grid.frogW)), rows = Math.min(64, Math.ceil((px * 2.8) / grid.frogH));
    const width = cols * grid.frogW, height = rows * grid.frogH;
    const fovy = 0.24;
    const view = makeCamera([0, 0.55, 0.2], height / px / (2 * Math.tan(fovy / 2)), SIDE_PITCH, 0, fovy, width / height);
    const { lamps } = light;
    Object.assign(portraitFrame, { camera: view, time: frame.time, sunDir: frame.sunDir, sun: frame.sun, sky: frame.sky, bounce: frame.bounce, fog: frame.fog });
    // A warm lamp to one side and its own soft glow, as it has at home.
    portraitFrame.lights.set([-1.4, 1.6, 1.8, 4, 1.2, 1.2, 1.2, 3], 0);
    portraitFrame.lightColors.set([...unit([255, 196, 140], 0.6 + lamps * 0.9), ...unit([224, 255, 214], 0.2 + lamps * 0.4)], 0);
    portraitFrame.lightCount = 2;
    portraitFrame.frog.clear();
    buildFrog(portraitFrame.frog, pose, [0, 0, 0.2]);
    if (!renderer.portrait(portraitFrame, cols, rows)) return null;
    const feet = project(view, { ...grid, originX: 0, originY: 0, cols, rows, cellW: grid.frogW, cellH: grid.frogH }, 0, 0, 0.2);
    return { image: canvas, width, height, feetX: feet.x, feetY: feet.y };
  }

  /* -------------------------------------------------------------- actions */

  /** Bends the grass outward from a footfall or a click. */
  const kick = (x: number, z: number, r: number, strength: number) => {
    if (calm) return;
    kicks.push({ x, z, r, strength });
    if (kicks.length > 8) kicks.shift();
    if (land.GLOW_CAPS.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < r + 0.3)) anim.caps = 1;
  };

  const inTallGrass = (x: number, z: number) => !land.inWater(x, z, 1.05) && (land.clearing(x, z) > 0.72 || (land.pondDistance(x, z) < 1.3 && land.pondDistance(x, z) > 1.05));

  function startLeap() {
    if (leap >= 0) return;
    leap = 0;
    effects.splash([-4.2, land.WATER_LEVEL, 1.45]);
    find("koi");
  }

  const hooks: Hooks = {
    takeoff: (x, z, big) => {
      if (calm) return;
      effects.dust([x, groundY(x, z), z], big ? 9 : 3);
      kick(x, z, 0.7, big ? 1.3 : 0.8);
    },
    land: (x, z, big) => {
      const y = groundY(x, z);
      if (!calm) effects.dust([x, y, z], big ? 12 : 4);
      kick(x, z, big ? 1.2 : 0.8, big ? 1.8 : 1.1);
      if (inTallGrass(x, z)) effects.burst([x, y, z], 8);
      if (big) anim.shake = Math.max(anim.shake, 0.25);
      if (land.onBridge(x, z) && !calm) effects.sparkle([x, land.bridgeHeight(x) + 0.1, z], [255, 214, 140], 5);
    },
    splash: (x, z) => {
      effects.splash([x, land.WATER_LEVEL, z]);
      say("splash!", overKuoggle, [170, 236, 255], 1);
    },
    swim: (x, z) => {
      if (clock - lastWake < 0.22) return;
      lastWake = clock;
      effects.ripple(x, z, 0.25, 0.55);
    },
    pad: index => {
      pads[index].speed -= 0.55;
      const pad = land.PADS[index];
      effects.ripple(pad.x, pad.z, pad.r, 0.9);
      if (!kuoggle.controlled) return;
      visited.add(index);
      if (visited.size >= 4) {
        visited.clear();
        startLeap();
      }
    },
  };

  function lanternHit(i: number) {
    lanterns[i].velocity += random() < 0.5 ? -2.4 : 2.4;
    lanterns[i].tone = (lanterns[i].tone + 1) % lanternTones.length;
    effects.sparkle(lanternCentre(i), lanternTones[lanterns[i].tone], 10);
  }

  function bonk() {
    if (pinata.broken > 0) return;
    pinata.velocity += pinata.velocity >= 0 ? 3.2 : -3.2;
    pinata.hits += 1;
    const at = pinataCentre();
    effects.confetti(at);
    if (pinata.hits < 3) {
      say(pinata.hits === 1 ? "bonk!" : "bonk!!", above(at[0], at[1] + 0.8, at[2]), [255, 214, 120], 0.9);
      return;
    }
    pinata.broken = 16;
    effects.confetti(at);
    effects.confetti(at);
    say("2000+ ideas!", above(at[0] - 0.6, at[1] + 0.3, at[2]), [255, 226, 110], 3.4);
    kuoggle.feel("happy", 2);
    find("pinata");
  }

  function activate(id: string) {
    const { phase } = light;
    const { SIGN, BRICK, DUMBBELL, STUMP, BOOK, RING, KNOT, BIRDHOUSE, TORII, WATERFALL, MOON_POOL } = land;
    if (id.startsWith("lantern")) return lanternHit(Number(id.slice(7)));
    switch (id) {
      case "pinata":
        return bonk();
      case "sign":
        anim.sign = 1;
        say(phase === "night" ? "Gute Nacht!" : phase === "dawn" || phase === "morning" ? "Guten Morgen!" : phase === "day" ? "Hallo!" : "Guten Abend!", above(SIGN.x, groundY(SIGN.x, SIGN.z) + 1.35, SIGN.z));
        return find("sign");
      case "brick":
        anim.brick = true;
        effects.sparkle([BRICK.x, groundY(BRICK.x, BRICK.z) + 0.4, BRICK.z], [255, 160, 120], 14);
        say("a toy brick!", above(BRICK.x, groundY(BRICK.x, BRICK.z) + 0.95, BRICK.z));
        return find("brick");
      case "reps":
        if (kuoggle.controlled) kuoggle.flex(2.4);
        anim.liftFor = 2.4;
        say("1.. 2.. 3.. PR!", above(DUMBBELL.x, groundY(DUMBBELL.x, DUMBBELL.z) + 1.3, DUMBBELL.z));
        return find("reps");
      case "coffee": {
        const top = groundY(STUMP.x, STUMP.z) + 0.95;
        for (let i = 0; i < 4; i += 1) effects.float([STUMP.x - 0.1, top + i * 0.12, STUMP.z + 0.1], "♥", [255, 128, 150]);
        say("still warm", above(STUMP.x, top + 0.75, STUMP.z));
        return find("coffee");
      }
      case "book":
        anim.book = 1;
        say("one more page..", above(BOOK.x, groundY(BOOK.x, BOOK.z) + 0.95, BOOK.z));
        return find("book");
      case "ring":
        anim.ring = 1;
        effects.sparkle([RING.x, 0.4, RING.z], [140, 240, 220], 20);
        return find("ring");
      case "owl":
        anim.owl = 5;
        say("hoo? hoo!", above(KNOT.x, KNOT.y + 0.75, KNOT.z), [255, 220, 130]);
        return find("owl");
      case "bird":
        say("tweet!", above(BIRDHOUSE.x, BIRDHOUSE.y + 0.75, BIRDHOUSE.z), [180, 224, 255], 1.4);
        return;
      case "snail": {
        const y = groundY(snail.x, land.SNAIL.z) + 0.85;
        if (snail.hidden <= 0 && !found.has("snail")) {
          snail.hidden = 2.6;
          say("eep!", above(snail.x, y, land.SNAIL.z), undefined, 1.2);
        } else {
          snail.hidden = 0;
          snail.boost = 2.4;
          say("zoom!", above(snail.x, y, land.SNAIL.z), undefined, 1.2);
        }
        return find("snail");
      }
      case "moon":
        say("sleep well", above(MOON_POOL.x, 0.7, MOON_POOL.z), [200, 214, 255]);
        effects.ripple(MOON_POOL.x, MOON_POOL.z, 0.3, 0.8);
        return;
      case "gate":
        effects.sparkle([TORII.x, groundY(TORII.x, TORII.z) + 1.2, TORII.z + 0.2], [255, 190, 120], 18);
        say("make a wish", above(TORII.x - 0.3, groundY(TORII.x, TORII.z) + 2.55, TORII.z), [255, 214, 170]);
        return;
      case "falls":
        effects.splash([WATERFALL.x, 0.6, WATERFALL.z + 0.6]);
        say("brr, cold!", above(WATERFALL.x, 2.0, WATERFALL.z + 0.6), [190, 230, 255], 1.6);
        return;
      case "tree":
        anim.shake = 1;
        effects.leaves(18);
        if (light.lamps > 0.6) anim.owl = Math.max(anim.owl, 2.5);
        return;
    }
  }

  function croak() {
    if (roam.active) return roam.croak();
    kuoggle.croak();
    say("ribbit", overKuoggle, [190, 255, 160], 1.1);
  }

  const mouth = (): Vec3 => [kuoggle.x + Math.sin(kuoggle.facing) * 0.45, feet() + kuoggle.lift + 0.36, kuoggle.z + Math.cos(kuoggle.facing) * 0.45];

  function lickAt(at: Vec3, then: () => void) {
    kuoggle.lick(at[0], at[2]);
    effects.lick(mouth(), at);
    pending = { left: 0.11, run: then };
  }

  function press(px: number, py: number) {
    visitorIdle = 0;
    kuoggle.wake();
    if (effects.catchStar(px, py, view())) {
      effects.sparkle(airAt(px, py), [255, 244, 190], 26);
      say("wish made ✦", () => airAt(px, py - 24 * renderer.grid!.dpr), [255, 244, 190]);
      find("wish");
      return;
    }
    const rect = canvas.getBoundingClientRect(), toCss = rect.width / canvas.width;
    const clientX = rect.left + px * toCss, clientY = rect.top + py * toCss;
    // While you're steering, a click in the garden brings it home; one on the figure sends it up there.
    if (kuoggle.controlled) {
      const figure = document.querySelector(".minifigure-art img")?.getBoundingClientRect();
      if (figure && clientX > figure.left && clientX < figure.right && clientY > figure.top && clientY < figure.bottom) return leapOut(clientX, clientY);
      if (roam.active) return leapHome(touch(px, py));
    }
    const target = hit(px, py);
    if (target?.id === "kuoggle") {
      if (kuoggle.controlled) croak();
      else take();
      return;
    }
    if (target) {
      if (!kuoggle.controlled) return activate(target.id);
      // While you're steering, Kuoggle goes and does it in person.
      if (target.walk) {
        errand = target;
        kuoggle.moveTo(target.walk[0], target.walk[1]);
        return;
      }
      if (target.id === "pinata") return lickAt(pinataCentre(), () => activate(target.id));
      if (target.id.startsWith("lantern")) return lickAt(lanternCentre(Number(target.id.slice(7))), () => activate(target.id));
      return activate(target.id);
    }
    const spot = touch(px, py);
    if (!spot) return kuoggle.controlled ? leapOut(clientX, clientY) : effects.sparkle(airAt(px, py), [200, 220, 255], 8);
    if (spot.water) effects.ripple(spot.x, spot.z, 0.08, 1);
    errand = null;
    if (kuoggle.controlled) kuoggle.moveTo(spot.x, spot.z);
    else if (!spot.water) {
      kick(spot.x, spot.z, 1.2, 1.8);
      effects.sparkle([spot.x, spot.y + 0.3, spot.z], [255, 236, 160], 8);
      effects.burst([spot.x, spot.y, spot.z], 6);
    }
  }

  /** What Kuoggle does when nobody is steering. */
  function think(dt: number) {
    if (!greeted && !calm && visitorIdle > 24 && light.fireflies > 0.6) {
      greeted = true;
      effects.spell(7);
      find("hello");
    }
    if (roam.active) return;
    if (kuoggle.mode === "sleep") {
      if ((snore -= dt) <= 0) {
        snore = 1.1;
        effects.float([kuoggle.x + 0.35, feet() + 1.0, kuoggle.z], "z", [200, 220, 255]);
      }
      return;
    }
    if (kuoggle.controlled || calm) return;
    if (visitorIdle > 50 && light.phase === "night" && kuoggle.still) return kuoggle.sleep();
    if (pointerWorld && kuoggle.still && Math.hypot(pointerWorld[0] - kuoggle.x, pointerWorld[2] - kuoggle.z) < 2.6) kuoggle.watch(pointerWorld[0], pointerWorld[2]);
    if (!kuoggle.still || (thinkIn -= dt) > 0) return;
    thinkIn = 1.8 + random() * 3.2;
    const roll = random();
    if (roll > 0.92 && visitorIdle > 30 && onScreen && clock - lastOuting > 75) return stroll();
    if (roll < 0.24) {
      const prey = effects.prey(kuoggleAt(0.4), 2.2, light);
      if (prey) {
        lickAt(prey.at, () => {
          prey.eat();
          kuoggle.feel("happy", 0.9);
          effects.float(kuoggleAt(1.2), "♥", [255, 124, 150]);
        });
        return;
      }
    }
    if (roll < 0.3) return croak();
    if (roll < 0.42) {
      const pad = land.PADS[Math.floor(random() * land.PADS.length)];
      if (Math.hypot(pad.x - kuoggle.x, pad.z - kuoggle.z) < 4) return kuoggle.moveTo(pad.x, pad.z);
    }
    for (let i = 0; i < 6; i += 1) {
      const a = random() * TAU, reach = 0.8 + random() * 1.9;
      const [x, z] = land.contain(kuoggle.x + Math.cos(a) * reach, kuoggle.z + Math.sin(a) * reach);
      // Wandering, it stays where it can be seen.
      if (!land.blocked(x, z) && x > -5 && x < 5.4 && z > -0.8 && z < 4.6) return kuoggle.moveTo(x, z);
    }
  }

  /** Walking onto things while steering sets them off. */
  function bump() {
    if (roam.active) return;
    const { RING, BRICK, DUMBBELL, STUMP, SIGN, BOOK } = land;
    if (Math.hypot(kuoggle.x - RING.x, kuoggle.z - RING.z) < RING.r * 0.85) {
      anim.ring = 1;
      if (kuoggle.controlled) find("ring");
    }
    if (!kuoggle.controlled || kuoggle.airborne) return;
    const spots: readonly (readonly [string, number, number, number])[] = [
      ["brick", BRICK.x, BRICK.z, 0.55], ["reps", DUMBBELL.x, DUMBBELL.z, 0.95], ["coffee", STUMP.x, STUMP.z, 0.98], ["sign", SIGN.x, SIGN.z, 0.8], ["book", BOOK.x, BOOK.z, 0.7],
    ];
    for (const [id, x, z, reach] of spots) {
      if (Math.hypot(kuoggle.x - x, kuoggle.z - z) > reach || clock - (touched.get(id) ?? -99) < 9) continue;
      touched.set(id, clock);
      kuoggle.face(x, z);
      activate(id);
    }
  }

  /** Springs, pendulums and the creatures that move on their own. */
  function settle(dt: number) {
    const t = clock;
    for (const [i, lantern] of lanterns.entries()) {
      lantern.velocity += (-lantern.angle * 9 - lantern.velocity * 0.5 + (calm ? 0 : Math.sin(t * 0.9 + i * 2) * 0.12)) * dt;
      lantern.angle += lantern.velocity * dt;
    }
    pinata.velocity += (-pinata.angle * 10 - pinata.velocity * 0.6 + (calm ? 0 : Math.sin(t * 0.7) * 0.08)) * dt;
    pinata.angle += pinata.velocity * dt;
    if (pinata.broken > 0 && (pinata.broken -= dt) <= 0) pinata.broken = pinata.hits = 0;
    pads.forEach((pad, i) => {
      const riding = !roam.active && kuoggle.mode !== "air" && land.padAt(kuoggle.x, kuoggle.z) === i ? -0.04 : 0;
      pad.speed += ((riding - pad.depth) * 110 - pad.speed * 7) * dt;
      pad.depth += pad.speed * dt;
    });
    anim.caps = Math.max(0, anim.caps - dt * 2.5);
    anim.ring = Math.max(0, anim.ring - dt * 0.3);
    anim.owl = Math.max(0, anim.owl - dt);
    anim.shake = Math.max(0, anim.shake - dt * 1.6);
    anim.sign = Math.max(0, anim.sign - dt * 1.4);
    anim.book = Math.max(0, anim.book - dt * 1.2);
    anim.cursorPush = Math.max(0, anim.cursorPush - dt * 2.4);
    anim.liftFor = Math.max(0, anim.liftFor - dt);
    anim.lift = lerp(anim.lift, anim.liftFor > 0 ? 0.28 + Math.sin(anim.liftFor * 11) * 0.24 : 0, Math.min(1, dt * 12));
    for (const k of kicks) k.strength *= Math.exp(-3.2 * dt);
    kicks = kicks.filter(k => k.strength > 0.05);

    if (snail.hidden > 0) snail.hidden -= dt;
    else if (!calm) {
      snail.boost = Math.max(0, snail.boost - dt);
      snail.x = clamp(snail.x + snail.dir * (snail.boost > 0 ? 1.1 : 0.06) * dt, land.SNAIL.from, land.SNAIL.to);
      if (snail.x >= land.SNAIL.to) snail.dir = -1;
      else if (snail.x <= land.SNAIL.from) snail.dir = 1;
    }

    for (const koi of fish) {
      if (kuoggle.swimming && Math.hypot(kuoggle.x - koi.x, kuoggle.z - koi.z) < 1) koi.dart = 1.4;
      koi.dart = Math.max(0, koi.dart - dt);
      if (!calm) koi.angle += koi.speed * (1 + koi.dart * 3) * dt;
      koi.x = land.POND.x + Math.cos(koi.angle) * koi.rx;
      koi.z = land.POND.z + Math.sin(koi.angle) * koi.rz;
    }
  }

  function step(dt: number) {
    clock += dt;
    visitorIdle += dt;
    if ((sinceDay += dt) > 30) {
      sinceDay = 0;
      light = daylight(new Date(), hour);
    }
    kuoggle.update(dt, hooks);
    if (roam.active) {
      if (kuoggle.controlled && visitorIdle > 90) release();
    } else if (kuoggle.controlled && keys.size && kuoggle.mode !== "air" && kuoggle.mode !== "crouch") wanderOff();
    think(dt);
    bump();
    if (errand?.walk && kuoggle.still && kuoggle.lift === 0) {
      if (Math.hypot(kuoggle.x - errand.walk[0], kuoggle.z - errand.walk[1]) < 0.55) {
        touched.set(errand.id, clock);
        activate(errand.id);
      }
      errand = null;
    }
    if (pending && (pending.left -= dt) <= 0) {
      const { run } = pending;
      pending = null;
      run();
    }
    if (leap >= 0 && (leap += dt) > 1.15) {
      leap = -1;
      effects.splash([-1.9, land.WATER_LEVEL, 0.3]);
    }
    chorus = Math.max(0, chorus - dt);
    settle(dt);
    effects.update(dt, light, pointerWorld, roam.active ? [99, 99, 99] : kuoggleAt(0.4), calm);

    // The camera leans a little with the cursor, which is what shows the depth.
    const grid = renderer.grid;
    const lean = pointer && grid ? [clamp(pointer.x / grid.width - 0.5, -0.5, 0.5) * 2, clamp(pointer.y / grid.height - 0.5, -0.5, 0.5) * 2] : [0, 0];
    const ease = Math.min(1, dt * 2.2);
    yaw = lerp(yaw, calm ? 0 : -lean[0] * 0.045 + Math.sin(clock * 0.21) * 0.016, ease);
    pitch = lerp(pitch, calm ? PITCH : PITCH + lean[1] * 0.02 + Math.sin(clock * 0.16) * 0.006, ease);
    const follow = kuoggle.controlled && !roam.active ? 0.12 : 0;
    aim[0] = lerp(aim[0], AIM[0] + (kuoggle.x - AIM[0]) * follow, ease);
    aim[2] = lerp(aim[2], AIM[2] + (kuoggle.z - AIM[2]) * follow, ease);
  }

  /* -------------------------------------------------------------- drawing */

  function compose() {
    const grid = renderer.grid!;
    camera = makeCamera([aim[0], aim[1], aim[2]], DISTANCE, pitch, yaw, FOVY, (grid.cols * grid.cellW) / (grid.rows * grid.cellH));
    frame.camera = camera;
    frame.time = calm ? 0 : clock;
    frame.wind = calm ? 0 : 1 + anim.shake * 2;

    const { ambient, sun, sunDir, fog, lamps, moon } = light;
    frame.sunDir = sunDir;
    frame.sun = [sun[0] * 1.45, sun[1] * 1.45, sun[2] * 1.45];
    frame.sky = [ambient[0] * 1.35, ambient[1] * 1.35, ambient[2] * 1.35];
    frame.bounce = [ambient[0] * 0.8, ambient[1] * 0.62, ambient[2] * 0.5];
    frame.fog = unit(fog);
    frame.bloom = 0.5 + lamps * 0.45;

    // Groups: everything that swings, bobs, hides or changes colour.
    const set = (group: number, m: Mat4) => frame.groups.set(m, group * 16);
    const tint = (group: number, r: number, g: number, b: number, glowing: number) => frame.tints.set([r, g, b, glowing], group * 4);
    const flicker = (i: number) => (calm ? 1 : 0.92 + 0.08 * Math.sin(clock * 9 + i * 2.1) * Math.sin(clock * 5.3 + i));
    lanterns.forEach((lantern, i) => {
      const a = land.LANTERNS[i];
      set(Group.lantern + i, about([a.x, a.y, a.z], rotateZ(lantern.angle)));
      const tone = unit(lanternTones[lantern.tone]);
      tint(Group.lantern + i, tone[0], tone[1], tone[2], (0.2 + lamps * 0.85) * flicker(i));
    });
    set(Group.pinata, pinata.broken > 0 ? scaling(0) : about([land.PINATA.x, land.PINATA.y, land.PINATA.z], rotateZ(pinata.angle)));
    pads.forEach((pad, i) => set(Group.pad + i, translate(0, pad.depth, 0)));
    set(Group.snail, chain(translate(snail.x, groundY(snail.x, land.SNAIL.z), land.SNAIL.z), rotateY(snail.dir < 0 ? Math.PI : 0), scaling(snail.hidden > 0 ? 0.75 : 1)));
    if (leap >= 0) {
      const u = leap / 1.15;
      const at: Vec3 = [lerp(-4.2, -1.9, u), land.WATER_LEVEL + 4 * 1.7 * u * (1 - u), lerp(1.45, 0.3, u)];
      set(Group.koi, chain(translate(...at), rotateY(Math.atan2(1.15, 2.3)), rotateZ(Math.atan2((1 - 2 * u) * 4 * 1.7, 2.6))));
    } else set(Group.koi, scaling(0));
    set(Group.canopy, translate(Math.sin(clock * 34) * 0.07 * anim.shake, Math.sin(clock * 27) * 0.025 * anim.shake, 0));
    tint(Group.bulbs, 1, 1, 1, (0.12 + lamps * 0.9) * flicker(7));
    tint(Group.brick, 1, 1, 1, anim.brick ? 2.6 + Math.sin(clock * 3) * 0.6 : 1);
    const signAt: Vec3 = [land.SIGN.x, groundY(land.SIGN.x, land.SIGN.z) + 0.1, land.SIGN.z];
    set(Group.sign, about(signAt, rotateZ(Math.sin(clock * 20) * 0.12 * anim.sign)));
    set(Group.book, translate(0, Math.abs(Math.sin(anim.book * 9)) * 0.12 * anim.book, 0));
    set(Group.dumbbell, translate(0, anim.lift, 0));
    set(Group.caps, translate(0, anim.caps * 0.04 * Math.abs(Math.sin(clock * 16)), 0));
    tint(Group.caps, 1, 1, 1, (0.35 + lamps * 0.75) * (1 + anim.caps));
    tint(Group.ring, lerp(1, 0.55, anim.ring), 1, lerp(1, 0.95, anim.ring), 0.3 + lamps * 0.5 + anim.ring * 3);
    const gateTop = groundY(land.TORII.x, land.TORII.z) - 0.05 + land.TORII.height;
    const gateLamp: Vec3 = [land.TORII.x - 0.42, gateTop - 0.72, land.TORII.z + 0.06];
    set(Group.gateLamp, about([gateLamp[0], gateTop - 0.4, gateLamp[2]], rotateZ(calm ? 0 : Math.sin(clock * 1.3) * 0.07)));
    tint(Group.gateLamp, 1, 1, 1, 0.2 + lamps * 0.9);

    // Lamps, and the other things that give off light.
    let count = 0;
    const lamp = (p: Vec3, radius: number, color: RGB, power: number) => {
      if (power <= 0.02 || count >= MAX_LIGHTS) return;
      frame.lights.set([p[0], p[1], p[2], radius], count * 4);
      frame.lightColors.set(unit(color, power), count * 3);
      count += 1;
    };
    lanterns.forEach((lantern, i) => {
      const c = lanternCentre(i);
      lamp([c[0], c[1] - 0.1, c[2] + 0.5], 4.2, lanternTones[lantern.tone], 2.3 * lamps * flicker(i));
    });
    const stoneY = groundY(land.STONE_LANTERN.x, land.STONE_LANTERN.z);
    lamp([land.STONE_LANTERN.x, stoneY + 1.05, land.STONE_LANTERN.z + 0.5], 3.6, [255, 162, 76], 2.6 * Math.max(lamps, 0.25) * flicker(5));
    lamp([gateLamp[0], gateLamp[1], gateLamp[2] + 0.45], 2.8, [255, 140, 66], 2.2 * Math.max(lamps, 0.2) * flicker(6));
    lamp([land.WATERFALL.x, 0.6, land.WATERFALL.z + 1.25], 3, [150, 196, 255], 0.9);
    lamp([1.95, 0.4, -0.95], 1.9, [80, 230, 210], lamps * 1.1);
    lamp([-5.65, 0.5, 0.45], 1.9, [176, 118, 246], lamps * 1.1);
    lamp([land.RING.x, 0.55, land.RING.z], 1.9, [150, 214, 255], 0.55 * lamps + anim.ring * 1.6);
    if (pointerWorld) lamp([pointerWorld[0], pointerWorld[1] + 0.8, pointerWorld[2]], 2.6, [255, 232, 190], 0.35 + lamps * 0.65);
    if (!roam.active) lamp([kuoggle.x, feet() + kuoggle.lift + 1, kuoggle.z + 0.8], 2.2, [224, 255, 214], 0.12 + lamps * 0.3);
    lamp([land.MOON_POOL.x, 0.9, land.MOON_POOL.z], 3, [150, 184, 255], 0.65 * moon);
    lamp([4.2, 4.2, -1.5], 2.8, [255, 206, 140], 1.1 * lamps);
    frame.lightCount = count;

    // Grass parts round Kuoggle, the cursor and recent footfalls.
    frame.push.fill(0);
    frame.push.set([kuoggle.x, kuoggle.z, 0.8, !roam.active && kuoggle.lift < 0.3 && !kuoggle.swimming ? 1.2 : 0], 0);
    if (pointerWorld) frame.push.set([pointerWorld[0], pointerWorld[2], 0.75, 0.25 + anim.cursorPush], 4);
    kicks.slice(-8).forEach((k, i) => frame.push.set([k.x, k.z, k.r, k.strength], 8 + i * 4));
    effects.ripples(frame.ripples);
    fish.forEach((koi, i) => frame.koi.set([koi.x, koi.z, Math.atan2(Math.cos(koi.angle) * koi.rz, -Math.sin(koi.angle) * koi.rx), 0.75], i * 4));
    frame.moon.set([land.MOON_POOL.x, land.MOON_POOL.z, land.MOON_POOL.r, moon]);
    const base = feet();
    frame.contact.set([kuoggle.x, roam.active ? -100 : base, kuoggle.z, 0.8]);

    // Kuoggle.
    let look: [number, number] = [Math.sin(kuoggle.facing) * 0.55, 0.2];
    if (pointer) {
      const eyes = project(camera, grid, ...kuoggleAt(0.65));
      const dx = pointer.x - eyes.x, dy = pointer.y - eyes.y, d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / (40 * grid.dpr));
      look = [(dx / d) * k, (dy / d) * k];
    }
    const bob = kuoggle.swimming && !calm ? Math.sin(clock * 3.4) * 0.04 : 0;
    frame.frog.clear();
    if (!roam.active) buildFrog(frame.frog, kuoggle.pose(look, found.size >= total), [kuoggle.x, base + kuoggle.lift + bob, kuoggle.z]);
    frame.frogCentre = [kuoggle.x, base + kuoggle.lift + 0.4, kuoggle.z];

    drawSprites();
    drawWake();
  }

  /** Markers, lettering and lamp halos that go straight onto the screen. */
  function drawSprites() {
    const { under, over } = frame;
    const v = view();
    under.clear();
    over.clear();
    const t = clock;
    const { lamps } = light;

    const put = (list: Sprites, at: Vec3, char: string, size: number, color: RGB, alpha = 1, occlude = true, nudge = 0) => {
      const p = v.project(at[0], at[1], at[2]);
      const h = Math.max(size * p.k, v.cellH * 0.9);
      list.push(p.x, p.y, h * GLYPH_ASPECT, h, color, alpha, SpriteKind.glyph, glyph(char), occlude ? p.depth - nudge : 0);
    };
    const halo = (at: Vec3, radius: number, color: RGB, alpha: number) => {
      const p = v.project(at[0], at[1], at[2]);
      over.push(p.x, p.y, radius * 2 * p.k, radius * 2 * p.k, color, alpha, SpriteKind.soft, 0, 0, 1);
    };

    if (kuoggle.controlled && !roam.active) {
      for (let i = 0; i < 22; i += 1) {
        const a = (i / 22) * TAU + (calm ? 0 : t * 1.1);
        const x = kuoggle.x + Math.cos(a) * 0.66, z = kuoggle.z + Math.sin(a) * 0.62;
        put(under, [x, Math.max(land.footing(x, z), land.WATER_LEVEL) + 0.06, z], i % 5 === 0 ? "o" : "*", 0.2, [206, 255, 132], 0.95, true, 0.75);
      }
      if (kuoggle.goal) {
        const pulse = 0.26 + (calm ? 0 : Math.sin(t * 9) * 0.06);
        const y = land.footing(kuoggle.goal.x, kuoggle.goal.z) + 0.08;
        for (const [dx, dz, char] of [[-1, 0, ">"], [1, 0, "<"], [0, -1, "v"], [0, 1, "^"]] as const) put(under, [kuoggle.goal.x + dx * pulse, y, kuoggle.goal.z + dz * pulse], char, 0.24, [206, 255, 132], 1, true, 0.75);
      }
    }

    // The sign says "pond" in German.
    const signY = groundY(land.SIGN.x, land.SIGN.z) + 0.64;
    [..."TEICH"].forEach((char, i) => put(under, [land.SIGN.x - 0.4 + i * 0.2, signY, land.SIGN.z + 0.08], char, 0.27, [242, 220, 176], 1, true, 0.2));

    if (anim.owl > 0) {
      const blink = anim.owl % 1.7 < 0.14 ? "-" : "O";
      for (const side of [-1, 1]) {
        const at: Vec3 = [land.KNOT.x + side * 0.1, land.KNOT.y + 0.06, land.KNOT.z + 0.16];
        put(over, at, blink, 0.2, [255, 204, 70], Math.min(1, anim.owl * 2), true, 0.3);
        halo(at, 0.16, [255, 180, 40], 0.4 * Math.min(1, anim.owl));
      }
    }

    if (chorus > 0) {
      const appear = clamp((4.6 - chorus) * 3) * clamp(chorus * 2);
      const choir: readonly (readonly [number, number])[] = [[-5.15, 1.2], [-4.4, 2.7], [-1.4, -0.95], [-0.3, 1.2], [-3.1, -1.25], [-2.3, 3.2]];
      for (const [i, [x, z]] of choir.entries()) {
        const hop = calm ? 0 : Math.abs(Math.sin(t * 6 + i * 1.3)) * 0.34;
        const at: Vec3 = [x, Math.max(groundY(x, z), land.WATER_LEVEL) + 0.14 + hop, z];
        const p = v.project(...at);
        over.push(p.x, p.y, 0.46 * p.k, 0.3 * p.k, [40, 146, 94], appear, SpriteKind.disc, 0, p.depth);
        [..."<oo>"].forEach((char, c) => put(over, [x - 0.18 + c * 0.12, at[1], z], char, 0.22, c === 0 || c === 3 ? [255, 140, 120] : [255, 250, 220], appear, true, 0.3));
      }
    }

    if (!everControlled && renderer.grid) put(over, kuoggleAt(1.75 + (calm ? 0 : Math.sin(t * 3.6) * 0.09)), "v", 0.36, [255, 232, 130], 0.95, false);

    effects.draw(under, over, v, light, calm);

    lanterns.forEach((lantern, i) => halo(lanternCentre(i), 1.15, lanternTones[lantern.tone], 0.3 * lamps));
    halo([land.STONE_LANTERN.x, groundY(land.STONE_LANTERN.x, land.STONE_LANTERN.z) + 0.92, land.STONE_LANTERN.z + 0.2], 0.95, [255, 160, 72], 0.42 * Math.max(lamps, 0.2));
    const gateTop = groundY(land.TORII.x, land.TORII.z) - 0.05 + land.TORII.height;
    halo([land.TORII.x - 0.42, gateTop - 0.72, land.TORII.z + 0.2], 0.7, [255, 150, 70], 0.4 * Math.max(lamps, 0.2));
    scenery.bulbs.forEach((bulb, i) => halo(bulb, 0.17, i % 3 === 2 ? [180, 226, 255] : [255, 206, 130], 0.55 * lamps * (calm ? 1 : 0.8 + 0.2 * Math.sin(t * 2.3 + i))));
    if (pointerWorld) halo([pointerWorld[0], pointerWorld[1] + 0.2, pointerWorld[2]], 0.5, [255, 236, 190], 0.1 + lamps * 0.1);
  }

  /** The page's cursor trail, carried into the picture. */
  function drawWake() {
    const grid = renderer.grid!;
    const rect = canvas.getBoundingClientRect();
    const points = wake(performance.now());
    frame.trail.fill(0);
    const step = Math.max(1, Math.ceil(points.length / 24));
    let used = 0;
    for (let i = points.length - 1; i >= 0 && used < 24; i -= step) {
      const p = points[i];
      frame.trail.set([(p.x - rect.left) * (grid.width / rect.width), (p.y - rect.top) * (grid.height / rect.height), p.strength, WAKE_RADIUS * grid.dpr], used * 4);
      used += 1;
    }
    if (random() < 0.5) frame.letters[Math.floor(random() * 24)] = glyph(WAKE_LETTERS[Math.floor(random() * WAKE_LETTERS.length)]);
  }

  function draw() {
    if (!renderer.grid) return;
    compose();
    renderer.render(frame);
  }

  let moved = 0;
  function tick(now: number) {
    frameId = requestAnimationFrame(tick);
    // Out on the page Kuoggle moves every frame; the garden keeps its own, slower pace.
    roam.update(clamp((now - moved) / 1000, 0, 0.05), kuoggle.controlled);
    moved = now;
    if (now - last < (calm ? 82 : 31)) return;
    const dt = clamp((now - last) / 1000, 0.001, 0.08);
    last = now;
    step(dt);
    // Its portrait borrows the garden's canvas, so it is taken before the garden is drawn.
    roam.paint(found.size >= total);
    if (onScreen) draw();
    else if (!roam.active && !kuoggle.controlled) sync();
  }

  function sync() {
    const run = (onScreen || roam.active || kuoggle.controlled) && !document.hidden;
    if (run && !frameId) {
      last = performance.now() - 40;
      moved = performance.now();
      frameId = requestAnimationFrame(tick);
    } else if (!run && frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
  }

  function resize() {
    if (renderer.resize(canvas.clientWidth, canvas.clientHeight, Math.min(2, window.devicePixelRatio || 1))) draw();
  }

  /* -------------------------------------------------------------- control */

  function take() {
    if (kuoggle.controlled) return;
    kuoggle.controlled = true;
    everControlled = true;
    kuoggle.goal = null;
    kuoggle.feel("happy", 1.2);
    if (roam.active) roam.jump();
    else {
      kuoggle.jump();
      effects.sparkle(kuoggleAt(0.8), [190, 255, 130], 16);
    }
    croak();
    sync();
    status("You are steering Kuoggle. Click anywhere to leap there, use the arrow keys or W A S D to move, space to jump, down to drop, escape to let go.");
  }

  function release() {
    if (!kuoggle.controlled) return;
    kuoggle.controlled = false;
    keys.clear();
    kuoggle.steer(0, 0);
    kuoggle.goal = null;
    errand = null;
    visited.clear();
    status(roam.active ? "Kuoggle is heading home." : "Kuoggle is wandering again.");
  }

  /** Which way the held keys point: x to the right, z toward the visitor. */
  function heading(): [number, number] {
    let x = 0, z = 0;
    for (const key of keys) {
      x += directions[key][0];
      z += directions[key][1];
    }
    const length = Math.hypot(x, z) || 1;
    return [x / length, z / length];
  }

  function steer() {
    const [x, z] = heading();
    if (roam.active) roam.steer(x);
    else kuoggle.steer(x, z);
  }

  /* --------------------------------------------------------------- events */

  const toCanvas = (event: MouseEvent): Point => {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
  };
  const onMove = (event: PointerEvent) => {
    const next = toCanvas(event);
    visitorIdle = 0;
    const spot = touch(next.x, next.y);
    if (pointer && !calm) {
      const moved = Math.hypot(next.x - pointer.x, next.y - pointer.y) / (renderer.grid?.dpr ?? 1);
      anim.cursorPush = Math.min(1.1, anim.cursorPush + moved * 0.04);
      if (spot && moved > 9 && inTallGrass(spot.x, spot.z) && random() < 0.5) effects.burst([spot.x, spot.y, spot.z], 3);
      if (spot?.water && moved > 5 && random() < 0.3) effects.ripple(spot.x, spot.z, 0.05, 0.45);
    }
    pointer = next;
    pointerWorld = spot ? [spot.x, spot.y, spot.z] : null;
    if (kuoggle.mode === "sleep" && pointerWorld && Math.hypot(pointerWorld[0] - kuoggle.x, pointerWorld[2] - kuoggle.z) < 1.6) kuoggle.wake();
    const target = hit(next.x, next.y);
    canvas.style.cursor = target && target.id !== "tree" ? "pointer" : kuoggle.controlled ? "crosshair" : "default";
  };
  const onLeave = () => {
    pointer = null;
    pointerWorld = null;
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 && event.button !== 2) return;
    if (roam.hit(event.clientX, event.clientY)) return;
    const at = toCanvas(event);
    pointer = event.pointerType === "mouse" ? at : null;
    press(at.x, at.y);
    if (!pointer) pointerWorld = null;
    status();
  };
  const onMenu = (event: MouseEvent) => { if (kuoggle.controlled) event.preventDefault(); };
  /** Clicking it out on the page takes it, or makes it croak; what is underneath is left alone. */
  const onFrog = (event: MouseEvent) => {
    if (!roam.hit(event.clientX, event.clientY)) return;
    event.preventDefault();
    event.stopPropagation();
    visitorIdle = 0;
    if (kuoggle.controlled) croak();
    else take();
  };
  /** While steering, a click anywhere else on the page is somewhere to leap. */
  const onElsewhere = (event: MouseEvent) => {
    const target = event.target as Element;
    if (!kuoggle.controlled || pond.contains(target)) return;
    if (target.closest?.("a, button, input, select, textarea, label, summary, video, [role=button]")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    visitorIdle = 0;
    leapOut(event.clientX, event.clientY);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const key = event.key.toLowerCase();
    visitorIdle = 0;
    if (key.length === 1 && onScreen) {
      typed = (typed + key).slice(-6);
      if (typed === "ribbit") {
        chorus = 4.6;
        for (const [x, z] of [[-4.4, 2.7], [-0.3, 1.2], [-3.1, -1.25]] as const) say("ribbit!", above(x, 0.9, z), [190, 255, 160], 3);
        croak();
        find("ribbit");
      }
    }
    if (!kuoggle.controlled) return;
    if (key === "escape") return release();
    if (key in directions) {
      event.preventDefault();
      if (!keys.has(key)) {
        keys.add(key);
        // Out on the page up is a jump and down drops through.
        if (roam.active && directions[key][1] < 0) roam.jump();
        if (roam.active && directions[key][1] > 0) roam.drop();
        steer();
      }
    } else if (key === " ") {
      // Links and other buttons keep their space bar; the garden's own would let go.
      if (tag === "A" || (tag === "BUTTON" && !pond.contains(event.target as Node))) return;
      event.preventDefault();
      if (event.repeat) return;
      if (roam.active) roam.jump();
      else if (kuoggle.jump()) croak();
    }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (kuoggle.controlled && event.key === " " && event.target instanceof Node && pond.contains(event.target)) event.preventDefault();
    if (keys.delete(event.key.toLowerCase())) steer();
  };
  const onBlur = () => {
    keys.clear();
    steer();
  };
  const onCalm = () => {
    calm = calmQuery.matches;
    draw();
  };
  const onLost = (event: Event) => event.preventDefault();
  const onRestored = () => {
    renderer.restore();
    draw();
  };

  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("contextmenu", onMenu);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  document.addEventListener("click", onFrog, true);
  document.addEventListener("click", onElsewhere);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", sync);
  calmQuery.addEventListener("change", onCalm);

  const resizer = new ResizeObserver(resize);
  resizer.observe(canvas);
  const watcher = new IntersectionObserver(entries => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  }, { rootMargin: "60px" });
  watcher.observe(canvas);

  resize();
  status();

  return {
    take,
    release,
    destroy() {
      cancelAnimationFrame(frameId);
      frameId = 0;
      resizer.disconnect();
      watcher.disconnect();
      stopWatching();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("contextmenu", onMenu);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      document.removeEventListener("click", onFrog, true);
      document.removeEventListener("click", onElsewhere);
      roam.destroy();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", sync);
      calmQuery.removeEventListener("change", onCalm);
      renderer.destroy();
    },
  };
}
