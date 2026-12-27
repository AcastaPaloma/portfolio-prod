/** What on the page can be stood on, measured in document pixels. */
import type { Bounds, Ledge } from "./wander";

/** Stood on line by line, at the height of the capitals. */
const TEXT = "h1, h2, h3, .dither-intro-body > p, .dither-links a, .home-writings a, .pi-banner a, .github-heading > span, .github-heading a, .photo-location";
/** Stood on along their top edge. */
const BOXES = ".streak-card, .github-graph, .people-photo, .globe-art, .webring-nav a";
const SECTIONS = ".dither-intro, .dither-people, .dither-gallery";

const serial = new WeakMap<Element, number>();
let serials = 0;
const keyOf = (element: Element) => {
  let key = serial.get(element);
  if (key === undefined) serial.set(element, key = serials++);
  return key;
};

export function measureBounds(root: HTMLElement): Bounds {
  const rect = root.getBoundingClientRect();
  return { left: rect.left + window.scrollX, right: rect.right + window.scrollX, top: rect.top + window.scrollY, floor: rect.bottom + window.scrollY - 16 };
}

type Shape = { source: string; tops: number[]; width: number; height: number };
let shape: Shape | null = null;

/** How high the minifigure's outline reaches, column by column, from its still picture. */
function silhouette(picture: HTMLImageElement): Shape | null {
  const source = picture.currentSrc || picture.src;
  if (shape?.source === source) return shape;
  if (!picture.complete || !picture.naturalWidth) return null;
  const width = 48, height = Math.round((48 * picture.naturalHeight) / picture.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(picture, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  const tops = Array.from({ length: width }, (_, x) => {
    for (let y = 0; y < height; y += 1) if (data[(y * width + x) * 4 + 3] > 128) return y;
    return -1;
  });
  shape = { source, tops, width, height };
  return shape;
}

export function gatherLedges(root: HTMLElement, pond: HTMLElement) {
  const ledges: Ledge[] = [];
  const owners = new Map<string, Element>();
  const bounds = measureBounds(root);
  const { scrollX, scrollY } = window;

  /** Takes viewport coordinates. */
  const add = (id: string, x0: number, x1: number, y: number, kind: Ledge["kind"], owner?: Element) => {
    const at = y + scrollY;
    if (x1 - x0 < 10 || at < bounds.top + 34 || at > bounds.floor - 2) return;
    ledges.push({ id, x0: x0 + scrollX, x1: x1 + scrollX, y: at, kind });
    if (owner) owners.set(id, owner);
  };
  const each = (selector: string, run: (element: Element) => void) => {
    for (const element of root.querySelectorAll(selector)) if (!pond.contains(element)) run(element);
  };

  const range = document.createRange();
  each(TEXT, element => {
    range.selectNodeContents(element);
    const lines: { left: number; right: number; top: number; bottom: number }[] = [];
    for (const rect of range.getClientRects()) {
      if (rect.width < 1 || rect.height < 6) continue;
      const middle = rect.top + rect.height / 2;
      const line = lines.find(l => Math.abs((l.top + l.bottom) / 2 - middle) < rect.height * 0.55);
      if (line) {
        line.left = Math.min(line.left, rect.left);
        line.right = Math.max(line.right, rect.right);
        line.top = Math.min(line.top, rect.top);
        line.bottom = Math.max(line.bottom, rect.bottom);
      } else lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    }
    const key = element.id === "name" ? "name" : `t${keyOf(element)}`;
    const kind = element.tagName === "H1" || element.tagName === "H2" ? "title" : "text";
    lines.forEach((l, i) => add(`${key}:${i}`, l.left, l.right, l.top + (l.bottom - l.top) * 0.2, kind, element));
  });

  each(BOXES, element => {
    const rect = element.getBoundingClientRect();
    add(`b${keyOf(element)}`, rect.left, rect.right, rect.top, "box", element);
  });
  // The rule under the banner.
  each(".pi-banner", element => {
    const rect = element.getBoundingClientRect();
    add(`r${keyOf(element)}`, rect.left, rect.right, rect.bottom - 1, "box");
  });

  // The minifigure: hat, shoulders and whatever else sticks up.
  const picture = root.querySelector<HTMLImageElement>(".minifigure-art img");
  const figure = picture && silhouette(picture);
  if (picture && figure) {
    const rect = picture.getBoundingClientRect();
    const scale = Math.min(rect.width / picture.naturalWidth, rect.height / picture.naturalHeight);
    const width = picture.naturalWidth * scale, height = picture.naturalHeight * scale;
    const left = rect.left + (rect.width - width) / 2, top = rect.top + (rect.height - height) / 2;
    const solid = figure.tops.map((t, x) => [t, x]).filter(([t]) => t >= 0);
    if (solid.length) {
      // The hands turn with the figure, so the very edges are left out.
      const inset = (solid[solid.length - 1][1] - solid[0][1]) * 0.08;
      const from = solid[0][1] + inset, to = solid[solid.length - 1][1] - inset;
      const highest = Math.min(...solid.map(([t]) => t));
      const steps: { x0: number; x1: number; top: number }[] = [];
      for (const [t, x] of solid) {
        if (x < from || x > to) continue;
        const last = steps[steps.length - 1];
        if (last && x === last.x1 && Math.abs(t - last.top) <= 1) last.x1 = x + 1;
        else steps.push({ x0: x, x1: x + 1, top: t });
      }
      let summit = false;
      steps.forEach((step, i) => {
        const crown = !summit && step.top <= highest + 1 && step.x1 - step.x0 > 3;
        if (crown) summit = true;
        add(crown ? "summit" : `f${i}`, left + (step.x0 / figure.width) * width, left + (step.x1 / figure.width) * width, top + (step.top / figure.height) * height, "figure", picture.closest(".minifigure-art") ?? picture);
      });
    }
  }

  // Each stretch of the page ends in a floor; the first one clears the garden's caption.
  const pondBottom = pond.getBoundingClientRect().bottom;
  each(SECTIONS, element => {
    const rect = element.getBoundingClientRect();
    const y = element.classList.contains("dither-intro") ? Math.max(rect.bottom, pondBottom + 34) : rect.bottom - 2;
    add(`s${keyOf(element)}`, bounds.left - scrollX, bounds.right - scrollX, y, "section");
  });

  return { ledges, owners, bounds };
}
