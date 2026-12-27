/**
 * Characters. Which ones each material may use, the shape descriptors Arcade's
 * matcher compares against (from its 8×8 font), and the atlases they are drawn
 * from on screen.
 */
import { FONT } from "ascii-arcade/engine";

export const Material = {
  none: 0,
  ground: 1,
  path: 2,
  grass: 3,
  leaf: 4,
  bark: 5,
  rock: 6,
  stone: 7,
  wood: 8,
  torii: 9,
  lantern: 10,
  flower: 11,
  mushroom: 12,
  creature: 13,
  eye: 14,
  paper: 15,
  metal: 16,
  water: 17,
  fall: 18,
  stream: 19,
  cloth: 20,
  moss: 21,
} as const;

export const MATERIALS = 22;
export const SET_WIDTH = 28;

/** What each material is written with. A space lets very dark cells stay empty. */
const sets: Record<keyof typeof Material, string> = {
  none: " ",
  ground: " .,'`:;-_\"~^",
  path: ".,:;=%*oc+-_",
  grass: "|/\\!il1'`()^vVY,.",
  leaf: "*+xvyYXkwVW<>^'\"}{",
  bark: "(){}[]|/\\!1lIjJ0O8Cc",
  rock: "=-_:;%#+*^.,'~7",
  stone: "=+:;-.oO0Qc",
  wood: "=-#H|E_+1T",
  torii: "H#=|I8MN[]EF",
  lantern: "08O@#9B6DQ",
  flower: "*@o+%&8x",
  mushroom: "oOQ0@%8a",
  creature: "$&8B%@WM#0mwqpdb",
  eye: "@0O8",
  paper: "=#:[]EF_-",
  metal: "=-8O0#|Z",
  water: "-~=_.':,`",
  fall: "|!:;'il1.I",
  stream: "~-=:'._^+",
  cloth: "<>^vVWM#%&",
  moss: "\"'*;:,.%",
};

/** Printable ASCII, then the few extra marks used by particles. */
export const EXTRAS = "·✦♥♪°✿";
export const CHARS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("") + EXTRAS;
export const glyph = (char: string) => Math.max(0, CHARS.indexOf(char));

export const COLUMNS = 16;
export const ROWS = Math.ceil(CHARS.length / COLUMNS);

/**
 * Arcade's descriptor: how much of each region of a 3×6 grid a glyph inks, plus
 * the glyph's mean coverage in the last column.
 */
export function descriptors() {
  const data = new Uint8Array(19 * 95);
  for (let c = 0; c < 95; c += 1) {
    const rows = FONT[String.fromCharCode(32 + c)];
    const ink = new Array<number>(18).fill(0), count = new Array<number>(18).fill(0);
    let total = 0;
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = Math.floor((y * 6) / 8) * 3 + Math.floor((x * 3) / 8);
        count[i] += 1;
        if (rows?.[y]?.[x] === "1") {
          ink[i] += 1;
          total += 1;
        }
      }
    }
    for (let i = 0; i < 18; i += 1) data[c * 19 + i] = Math.round((ink[i] / count[i]) * 255);
    data[c * 19 + 18] = Math.round((total / 64) * 255);
  }
  return data;
}

/** One row per material: glyph index + 1, zero ends the list. */
export function materialSets() {
  const data = new Uint8Array(SET_WIDTH * MATERIALS);
  for (const [name, row] of Object.entries(Material) as [keyof typeof Material, number][]) {
    [...sets[name]].slice(0, SET_WIDTH).forEach((char, i) => { data[row * SET_WIDTH + i] = glyph(char) + 1; });
  }
  return data;
}

const FACE = 'Menlo, Monaco, "SF Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

/** White glyphs on transparent, one per tile, in reading order of `CHARS`. */
export function atlas(tileWidth: number, tileHeight: number, weight = 700) {
  const canvas = document.createElement("canvas");
  canvas.width = tileWidth * COLUMNS;
  canvas.height = tileHeight * ROWS;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const size = Math.min(tileHeight * 0.98, tileWidth / 0.58);
  ctx.font = `${weight} ${size}px ${FACE}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";
  [...CHARS].forEach((char, i) => {
    const x = (i % COLUMNS) * tileWidth, y = Math.floor(i / COLUMNS) * tileHeight;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, tileWidth, tileHeight);
    ctx.clip();
    ctx.fillText(char, x + tileWidth / 2, y + tileHeight * 0.52);
    ctx.restore();
  });
  return canvas;
}
