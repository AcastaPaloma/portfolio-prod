"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";

type Props = { name: string; src: string; width: number; height: number; cols: number; rows: number; className?: string };

type Cell = { x: number; y: number; rgb: [number, number, number] };
type Spark = { cells: { cell: Cell; reach: number }[]; born: number; life: number };

const FRAME = 1000 / 30;
const BUSIEST = 34; // sparks alight at once

// Reads each diamond's colour off the picture, then sorts them: stars stand out from their surroundings, the rest is glowing gas.
function readCells(image: HTMLImageElement, width: number, height: number, cols: number, rows: number) {
  const copy = document.createElement("canvas");
  copy.width = width; copy.height = height;
  const ctx = copy.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const grid: Cell[] = [], light: number[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = (i + .5) * width / cols, y = (j + .5) * height / rows;
    const at = (Math.floor(y) * width + Math.floor(x)) * 4, a = data[at + 3] / 255;
    const rgb: Cell["rgb"] = [data[at] * a, data[at + 1] * a, data[at + 2] * a];
    grid.push({ x, y, rgb });
    light.push((rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722) / 255);
  }
  const stars: number[] = [], gas: number[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    let sum = 0, n = 0;
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      if (j + dj < 0 || j + dj >= rows || i + di < 0 || i + di >= cols) continue;
      sum += light[(j + dj) * cols + i + di]; n++;
    }
    const at = j * cols + i;
    if (light[at] - sum / n > .2) stars.push(at); else if (light[at] > .13) gas.push(at);
  }
  return { grid, stars, gas };
}

// A still dithered picture whose diamonds catch the light at random. Nothing is recorded, so the shine never repeats.
export function ShiningDither({ name, src, width, height, cols, rows, className = "" }: Props) {
  const host = useRef<HTMLDivElement>(null), picture = useRef<HTMLImageElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const wrapper = host.current, image = picture.current, ctx = canvas.current?.getContext("2d");
    if (!wrapper || !image || !ctx) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const size = width / cols;
    let cells: ReturnType<typeof readCells> = null, sparks: Spark[] = [];
    let visible = false, disposed = false, frame = 0, last = 0, next = 0;

    const pick = (from: number[]) => from[Math.floor(Math.random() * from.length)];
    const spark = (now: number): Spark | null => {
      if (!cells) return null;
      const star = cells.stars.length > 0 && (Math.random() < .5 || !cells.gas.length);
      const at = pick(star ? cells.stars : cells.gas);
      if (at === undefined) return null;
      const lit: Spark["cells"] = [{ cell: cells.grid[at], reach: 1 }];
      // About half the stars flare into the telescope's cross, along the diamonds beside them.
      if (star && Math.random() < .5) {
        const i = at % cols, j = (at - i) / cols, arm = 2 + Math.floor(Math.random() * 3);
        for (let k = 1; k <= arm; k++) for (const [di, dj] of [[k, 0], [-k, 0], [0, k], [0, -k]]) {
          if (i + di >= 0 && i + di < cols && j + dj >= 0 && j + dj < rows) lit.push({ cell: cells.grid[at + di + dj * cols], reach: 1 - k / (arm + 1) });
        }
      }
      return { cells: lit, born: now, life: 900 + Math.random() * 1900 };
    };
    const diamond = ({ x, y }: Cell, r: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.fill();
    };
    const draw = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      for (const { cells: lit, born, life } of sparks) {
        const t = (now - born) / life;
        if (t <= 0 || t >= 1) continue;
        const glow = t < .25 ? Math.sin(t / .25 * Math.PI / 2) : Math.cos((t - .25) / .75 * Math.PI / 2) ** 2; // quick to catch, slow to fade
        for (const { cell, reach } of lit) {
          const shine = glow * reach;
          const [red, green, blue] = cell.rgb.map(c => Math.round(c + (255 - c) * (.55 + .4 * shine)));
          if (reach === 1) for (const [far, faint] of [[2.8, .09], [1.8, .16]]) diamond(cell, size * far * glow, `rgb(${red} ${green} ${blue} / ${faint * glow})`); // halo
          diamond(cell, size * (.4 + .55 * shine), `rgb(${red} ${green} ${blue} / ${shine})`);
        }
      }
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME - 2) return;
      last = now;
      sparks = sparks.filter(s => now - s.born < s.life);
      if (now - next > 1000) next = now; // back from a pause: start afresh rather than catching up in a burst
      while (next <= now) {
        const s = sparks.length < BUSIEST ? spark(next) : null;
        if (s) sparks.push(s);
        next += 20 + Math.random() * 110;
      }
      draw(now);
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const update = () => {
      if (disposed) return;
      if (visible && !document.hidden && !reduce.matches) {
        if (frame) return;
        if (cells) { frame = requestAnimationFrame(tick); return; }
        void image.decode().then(() => {
          if (disposed || cells) return;
          cells = readCells(image, width, height, cols, rows);
          if (cells) update();
        }).catch(() => {}); // no picture, no shine
      } else {
        stop();
        if (reduce.matches) { sparks = []; ctx.clearRect(0, 0, width, height); }
      }
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
    observer.observe(wrapper);
    reduce.addEventListener("change", update); document.addEventListener("visibilitychange", update);
    return () => { disposed = true; stop(); observer.disconnect(); reduce.removeEventListener("change", update); document.removeEventListener("visibilitychange", update); };
  }, [src, width, height, cols, rows]);
  return <div ref={host} className={`transparent-loop ${className}`} style={{ aspectRatio: `${width}/${height}` }}>
    <div className="loop-art" role="img" aria-label={name}>
      <Image ref={picture} unoptimized src={src} width={width} height={height} alt="" loading="lazy" decoding="async" />
      <canvas ref={canvas} width={width} height={height} aria-hidden="true" />
    </div>
  </div>;
}
