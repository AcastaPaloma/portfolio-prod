/**
 * Kuoggle out of the garden. It lives on a small canvas of its own that rides the
 * page, stands on whatever the page is made of, and is drawn in the same
 * characters as at home.
 */
import { stir } from "../pointer-wake";
import type { Eyes, Pose } from "./frog";
import { gatherLedges, measureBounds } from "./ledges";
import { TAU, clamp } from "./util";
import { Wanderer, type Bounds, type Happening, type Ledge } from "./wander";

/** Kuoggle drawn alone: a picture in device pixels, and where its feet are in it. */
export type Shot = { image: CanvasImageSource; width: number; height: number; feetX: number; feetY: number };

type Options = {
  root: HTMLElement;
  /** The garden component: only its ground can be stood on. */
  pond: HTMLElement;
  dpr: () => number;
  /** The visitor asked for less motion: it moves only as asked, and the page stays still. */
  calm: () => boolean;
  shoot: (pose: Pose, size: number) => Shot | null;
  /** The garden's ground, in document pixels. */
  garden: () => Ledge[];
  /** It has come down on the garden; its feet are at (x, y) in the document. */
  onHome: (x: number, y: number) => void;
  onLand: (ledge: Ledge) => void;
};

type Bit = { x: number; y: number; vx: number; vy: number; gravity: number; age: number; life: number; text: string; color: string; size: number };

/** How far down its canvas the feet sit. */
const FEET = 0.68;

export function createRoam({ root, pond, dpr, calm, shoot, garden, onHome, onLand }: Options) {
  const frog = new Wanderer();
  const stage = document.createElement("canvas");
  stage.className = "kuoggle-stage";
  stage.setAttribute("aria-hidden", "true");
  const screen = stage.getContext("2d")!;
  const portrait = document.createElement("canvas");
  const brush = portrait.getContext("2d")!;

  let active = false, size = 29, box = 150, ratio = 2;
  let ledges: Ledge[] = [];
  let owners = new Map<string, Element>();
  let bounds: Bounds = measureBounds(root);
  let stale = 0;
  let shot: Shot | null = null;

  // What the visitor is asking for.
  let steered = false, dir = 0, jumping = false, dropping = false;
  // What it does on its own.
  let homing = false, outing = 0, wait = 1, stride = 0, strideFor = 0;
  // How it looks.
  let clock = 0, facing = 0.3, sprout = 0, sproutSpeed = 0, blinkIn = 2, blinkFor = 0, dizzy = 0, croaking = 1;
  let bits: Bit[] = [];
  let scrolled = 0;

  const scrolling = () => { scrolled = performance.now(); };
  window.addEventListener("wheel", scrolling, { passive: true });
  window.addEventListener("touchmove", scrolling, { passive: true });

  function refresh() {
    const found = gatherLedges(root, pond);
    bounds = found.bounds;
    ledges = [...found.ledges, ...garden()];
    owners = found.owners;
    frog.resync(ledges);
    stale = 0.35;
  }

  function place() {
    const rect = root.getBoundingClientRect();
    stage.style.transform = `translate3d(${frog.x - rect.left - window.scrollX - box / 2}px, ${frog.y - rect.top - window.scrollY - box * FEET}px, 0)`;
  }

  const speak = (text: string, color = "rgb(190 255 160)", life = 1.1) => {
    bits = bits.filter(bit => bit.text !== text);
    bits.push({ x: frog.x, y: frog.y - size * 1.55, vx: 0, vy: -14, gravity: 0, age: 0, life, text, color, size: 0.46 });
  };

  function puff(x: number, y: number, amount: number, force: number, color = "rgb(206 214 226)") {
    if (calm()) return;
    for (let i = 0; i < amount; i += 1) {
      const side = i % 2 ? 1 : -1;
      bits.push({
        x: x + side * size * (0.15 + Math.random() * 0.3), y: y - 2,
        vx: side * (20 + Math.random() * 60) * force, vy: -(10 + Math.random() * 60) * force, gravity: 180,
        age: 0, life: 0.3 + Math.random() * 0.35, text: ".:'·"[Math.floor(Math.random() * 4)], color, size: 0.42,
      });
    }
  }

  /** The thing landed on gives a little under the weight. */
  function dip(ledge: Ledge, speed: number) {
    const element = owners.get(ledge.id);
    if (calm() || !element || ledge.kind === "text" && element.tagName !== "A") return;
    const depth = clamp(speed / 320, 1, 4);
    element.animate([{ transform: "translateY(0)" }, { transform: `translateY(${depth}px)`, offset: 0.3 }, { transform: "translateY(0)" }], { duration: 260, easing: "ease-out", composite: "add" });
  }

  function react(happening: Happening) {
    const { x, y } = happening;
    if (happening.type === "takeoff") {
      sproutSpeed -= 5;
      puff(x, y, happening.big ? 6 : 2, happening.big ? 1 : 0.5);
      return;
    }
    const { ledge, speed } = happening;
    sproutSpeed += 6 + frog.thud * 8;
    puff(x, y, Math.round(2 + frog.thud * 10 + (speed > 500 ? 4 : 0)), 0.6 + frog.thud);
    // The page's own letters scatter where it comes down.
    const viewX = x - window.scrollX, viewY = y - window.scrollY;
    if (!calm()) for (const dx of [-22, 0, 22]) stir(viewX + dx, viewY + 4);
    if (frog.thud > 0.6) {
      dizzy = 1.1;
      speak("oof", "rgb(255 214 150)", 0.9);
    }
    dip(ledge, speed);
    onLand(ledge);
    if (ledge.kind === "garden") onHome(x, y);
  }

  /** One big leap back to the garden, coming down near `spotX`. */
  function goHome(spotX?: number) {
    refresh();
    const ground = ledges.filter(ledge => ledge.kind === "garden");
    if (!ground.length) return;
    const x = clamp(spotX ?? ground[Math.floor(ground.length * 0.66)].x0, ground[0].x0, ground[ground.length - 1].x1);
    const on = ground.find(ledge => x >= ledge.x0 && x <= ledge.x1) ?? ground[0];
    homing = true;
    stride = 0;
    wait = 1.4;
    frog.leapTo(x, on.y, bounds);
  }

  /** Somewhere worth a visit that can be seen from here. */
  function sight() {
    const top = window.scrollY + 60, bottom = window.scrollY + window.innerHeight - 30;
    const near = ledges.filter(l => (l.kind === "box" || l.kind === "title" || l.kind === "figure" || l.kind === "section") && l.y > top && l.y < bottom && l !== frog.ground);
    const pick = near[Math.floor(Math.random() * near.length)];
    if (!pick) return null;
    const from = Math.max(pick.x0 + 12, frog.x - 520), to = Math.min(pick.x1 - 12, frog.x + 520);
    return to > from ? { x: from + Math.random() * (to - from), y: pick.y } : null;
  }

  /** What it does out here when nobody is steering. */
  function alone(dt: number) {
    if (strideFor > 0 && (strideFor -= dt) <= 0) stride = 0;
    if (!frog.resting || stride || (wait -= dt) > 0) return;
    if (homing || outing <= 0) return goHome();
    outing -= 1;
    wait = 1.4 + Math.random() * 2.4;
    if (Math.random() < 0.35) {
      stride = Math.random() < 0.5 ? -1 : 1;
      strideFor = 0.4 + Math.random() * 0.8;
      return;
    }
    const next = sight();
    if (next) frog.leapTo(next.x, next.y, bounds);
  }

  function pose(bloom: boolean): Pose {
    const air = frog.mode === "air";
    const breathe = calm() ? 0 : Math.sin(clock * 2.8) * 0.045;
    let squash = breathe;
    if (frog.mode === "crouch") squash = 0.75 * Math.min(1, frog.clock / 0.06);
    else if (frog.mode === "land") squash = (0.55 + 0.45 * frog.thud) * (1 - Math.min(1, frog.clock / 0.09));
    else if (air) squash = -Math.min(0.4, Math.abs(frog.vy) / 1800);
    const croak = croaking < 1 ? Math.max(0, Math.sin(croaking * Math.PI * 3)) : 0;
    const eyes: Eyes = dizzy > 0 ? "dizzy" : blinkFor > 0 ? "blink" : air && frog.vy > 800 ? "wide" : "open";
    return {
      facing, squash, sprout, eyes, bloom, throat: croak,
      pitch: air ? clamp(-frog.vy / 1500, -0.5, 0.5) : 0,
      legs: air ? Math.min(1, Math.hypot(frog.vx, frog.vy) / 420) : 0,
      mouth: croak > 0.3 ? "open" : "smile",
      look: [Math.sin(facing) * 0.55, air ? -0.2 : 0.15],
    };
  }

  /** The shadow it throws on whatever is below, which is where it will come down. */
  function shadow(mid: number, feet: number) {
    let below = frog.ground;
    if (!below) {
      for (const l of ledges) {
        if (l.y >= frog.y && frog.x >= l.x0 && frog.x <= l.x1 && (!below || l.y < below.y)) below = l;
      }
    }
    if (!below) return;
    const drop = below.y - frog.y;
    if (drop > box * (1 - FEET)) return;
    const reach = size * 0.62 * (1 - drop / (box * 0.8));
    screen.save();
    screen.translate(mid, feet + drop);
    screen.scale(1, 0.26);
    const shade = screen.createRadialGradient(0, 0, 0, 0, 0, reach);
    shade.addColorStop(0, "rgb(0 0 0 / 75%)");
    shade.addColorStop(1, "rgb(0 0 0 / 0%)");
    screen.fillStyle = shade;
    screen.beginPath();
    screen.arc(0, 0, reach, 0, TAU);
    screen.fill();
    screen.restore();
  }

  /** The ring of marks that says it is yours to steer; the far half goes behind it. */
  function ring(mid: number, feet: number, near: boolean) {
    if (!steered || !frog.grounded) return;
    screen.fillStyle = "rgb(206 255 132)";
    screen.font = `bold ${Math.round(size * 0.34)}px ui-monospace, Menlo, Consolas, monospace`;
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * TAU + (calm() ? 0 : clock * 1.1);
      if (Math.sin(a) > 0 !== near) continue;
      screen.fillText(i % 5 === 0 ? "o" : "*", mid + Math.cos(a) * size * 0.86, feet + Math.sin(a) * size * 0.22);
    }
  }

  function draw() {
    if (!active) return;
    const mid = box / 2, feet = box * FEET;
    screen.setTransform(1, 0, 0, 1, 0, 0);
    screen.clearRect(0, 0, stage.width, stage.height);
    screen.setTransform(ratio, 0, 0, ratio, 0, 0);
    screen.textAlign = "center";
    screen.textBaseline = "middle";
    shadow(mid, feet);
    ring(mid, feet, false);
    if (shot) {
      screen.setTransform(1, 0, 0, 1, 0, 0);
      screen.drawImage(portrait, Math.round(mid * ratio - shot.feetX), Math.round(feet * ratio - shot.feetY));
      screen.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    ring(mid, feet, true);
    screen.shadowColor = "rgb(0 0 0 / 90%)";
    screen.shadowBlur = 5;
    for (const bit of bits) {
      screen.globalAlpha = clamp((1 - bit.age / bit.life) * 2.4);
      screen.fillStyle = bit.color;
      screen.font = `bold ${Math.round(size * bit.size)}px ui-monospace, Menlo, Consolas, monospace`;
      screen.fillText(bit.text, mid + bit.x - frog.x, feet + bit.y - frog.y);
    }
    screen.globalAlpha = 1;
    screen.shadowBlur = 0;
  }

  return {
    get active() { return active; },
    /** Its feet, in document pixels. */
    get spot() { return { x: frog.x, y: frog.y }; },

    /** Leaves the garden from a spot in the document, `scale` CSS pixels to a world unit. */
    start(x: number, y: number, scale: number, vx = 0, vy = 0) {
      size = scale;
      box = Math.round(size * 5.4);
      ratio = dpr();
      stage.width = stage.height = Math.round(box * ratio);
      stage.style.width = stage.style.height = `${box}px`;
      root.appendChild(stage);
      frog.resize(size / 29);
      active = true;
      homing = false;
      outing = 0;
      stride = 0;
      dir = 0;
      shot = null;
      bits = [];
      frog.place(x, y, vx, vy);
      refresh();
      place();
    },

    stop() {
      active = false;
      stage.remove();
      bits = [];
      homing = false;
      stride = 0;
    },

    /** One step of physics and drawing; call every frame. */
    update(dt: number, controlled: boolean) {
      if (!active) return;
      if (steered && !controlled) {
        // Let go out here, it makes its own way back.
        outing = 0;
        wait = 1.2;
        dir = 0;
      }
      steered = controlled;
      clock += dt;
      dizzy = Math.max(0, dizzy - dt);
      croaking = Math.min(1, croaking + dt * 1.9);
      blinkFor -= dt;
      if ((blinkIn -= dt) <= 0) {
        blinkFor = 0.13;
        blinkIn = 1.6 + Math.random() * 3;
      }
      sproutSpeed += (-sprout * 62 - sproutSpeed * 5 + (calm() ? 0 : Math.sin(clock * 2.1) * 1.6)) * dt;
      sprout = clamp(sprout + sproutSpeed * dt, -1, 1);
      const aim = frog.side * (frog.mode === "sit" ? (steered ? 0.5 : 0.2) : 1.15);
      facing += (aim - facing) * Math.min(1, dt * 14);

      if ((stale -= dt) <= 0) refresh();
      if (!steered) alone(dt);
      const happenings = frog.update(dt, { dir: steered ? dir : stride, jump: jumping, drop: dropping }, ledges, bounds);
      jumping = dropping = false;
      for (const happening of happenings) {
        react(happening);
        if (!active) return;
      }
      for (const bit of bits) {
        bit.age += dt;
        bit.vy += bit.gravity * dt;
        bit.x += bit.vx * dt;
        bit.y += bit.vy * dt;
      }
      bits = bits.filter(bit => bit.age < bit.life);

      // The page follows it while it is being steered, unless the visitor is scrolling.
      if (steered && !frog.resting && performance.now() - scrolled > 1200) {
        const at = frog.y - window.scrollY, over = at < window.innerHeight * 0.18 ? at - window.innerHeight * 0.18 : Math.max(0, at - window.innerHeight * 0.84);
        if (over) window.scrollBy({ top: over * Math.min(1, dt * 7), behavior: "instant" });
      }
      place();
      draw();
    },

    /** Takes a fresh picture of it; the garden's renderer does the drawing. */
    paint(bloom: boolean) {
      if (!active) return;
      const next = shoot(pose(bloom), size);
      if (!next) return;
      if (portrait.width !== next.width || portrait.height !== next.height) {
        portrait.width = next.width;
        portrait.height = next.height;
      }
      brush.clearRect(0, 0, next.width, next.height);
      brush.drawImage(next.image, 0, 0, next.width, next.height, 0, 0, next.width, next.height);
      shot = next;
      draw();
    },

    steer(x: number) {
      dir = Math.sign(x);
      if (dir) homing = false;
    },
    jump() {
      jumping = true;
      homing = false;
    },
    drop() {
      dropping = true;
      homing = false;
    },
    /** Leap to a spot in the document; clicking on a thing means landing on top of it. */
    leapTo(x: number, y: number) {
      refresh();
      homing = false;
      let on: Ledge | null = null;
      for (const ledge of ledges) {
        if (x < ledge.x0 || x > ledge.x1) continue;
        const rect = ledge.kind === "box" || ledge.kind === "figure" ? owners.get(ledge.id)?.getBoundingClientRect() : null;
        const clicked = rect
          ? ledge.y <= y + 6 && y - window.scrollY >= rect.top && y - window.scrollY <= rect.bottom
          : (ledge.kind === "text" || ledge.kind === "title") && y >= ledge.y - 8 && y <= ledge.y + 22;
        if (clicked && (!on || ledge.y < on.y)) on = ledge;
      }
      frog.leapTo(x, on ? on.y : y, bounds);
    },
    goHome,
    /** A stroll it takes by itself. */
    excursion() {
      outing = 2 + Math.floor(Math.random() * 3);
      wait = 1.5;
      const next = sight();
      if (next) frog.leapTo(next.x, next.y, bounds);
    },
    croak() {
      croaking = 0;
      speak("ribbit");
    },
    cheer(text: string) {
      puff(frog.x, frog.y - size * 0.8, 10, 1.3, "rgb(255 232 130)");
      speak(text, "rgb(255 232 130)", 2);
    },
    /** Whether a point in the viewport is on it. */
    hit(clientX: number, clientY: number) {
      return active && Math.hypot(clientX + window.scrollX - frog.x, clientY + window.scrollY - (frog.y - size * 0.5)) < size * 0.85;
    },
    destroy() {
      window.removeEventListener("wheel", scrolling);
      window.removeEventListener("touchmove", scrolling);
      stage.remove();
      active = false;
    },
  };
}
