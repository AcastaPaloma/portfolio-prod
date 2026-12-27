"use client";

import { useEffect, useRef } from "react";
import { createAsciiField, type AsciiField } from "@/lib/ascii-field";
import { WAKE_LETTERS, WAKE_RADIUS, wake, watchWake } from "@/lib/pointer-wake";

const POSTER = "/background/floral-blue-poster.webp";

// The reference's floral film supplies the motion and texture, and the whole page
// behind the content is written from it in characters. Where the cursor has just
// been, the field breaks into letters that trail it. Without WebGL2 the plain
// film stays, with a sparse character field drawn over it.
export function GradientBackground() {
  const backdrop = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const characters = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = backdrop.current;
    const film = video.current;
    const field = canvas.current;
    const surface = characters.current;
    if (!root || !film || !field || !surface) return;
    const context = field.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const poster = new Image();
    const pointer = {
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
      targetX: window.innerWidth / 2,
      targetY: window.innerHeight / 2,
      strength: 0,
      present: false,
    };
    const glyphs = [" ", ".", ":", "+", "*", "o", "O", "#"];
    let ascii: AsciiField | null = null;
    let width = 0;
    let height = 0;
    let spacing = 22;
    let frame = 0;
    let lastFrame = 0;
    let elapsed = 0;
    let active = false;
    let disposed = false;
    let queued = 0;

    const start = () => {
      try {
        ascii = createAsciiField(surface);
      } catch (error) {
        console.warn("The ASCII backdrop could not start:", error);
        ascii = null;
      }
      root.toggleAttribute("data-ascii", Boolean(ascii));
    };

    const drawPlain = () => {
      if (!context) return;
      context.clearRect(0, 0, width, height);
      const columns = Math.ceil(width / spacing);
      const rows = Math.ceil(height / spacing);
      const radius = Math.min(width, height) * 0.24;
      const time = elapsed * 0.0012;

      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const x = column * spacing + (row % 2) * 5;
          const y = row * spacing + 8;
          const dx = pointer.x - x;
          const dy = pointer.y - y;
          const distance = Math.hypot(dx, dy);
          const influence = Math.max(0, 1 - distance / radius) * pointer.strength;
          const wave = Math.sin(x * 0.018 + time + row * 0.14)
            + Math.cos(y * 0.015 - time * 0.9 + column * 0.11);
          const driftX = Math.sin(time + row * 0.37 + column * 0.13) * 1.6;
          const driftY = Math.cos(time * 1.1 - row * 0.18 + column * 0.17) * 1.4;
          const pullX = distance > 0 ? (dx / distance) * influence * 9 : 0;
          const pullY = distance > 0 ? (dy / distance) * influence * 9 : 0;
          const intensity = (wave + 2) / 4 + influence * 0.9;
          const index = Math.min(glyphs.length - 1,
            Math.max(0, Math.floor(intensity * (glyphs.length - 1))));
          if (index === 0 && influence < 0.06) continue;
          context.fillStyle = influence > 0.18
            ? "rgba(80, 80, 80, 0.42)" : "rgba(90, 90, 90, 0.22)";
          context.globalAlpha = Math.min(0.7, 0.1 + influence * 0.5 + index * 0.045);
          context.fillText(glyphs[index], x + driftX + pullX, y + driftY + pullY);
        }
      }
      drawPlainWake();
      context.globalAlpha = 1;
    };

    // Dark here turns bright once the shade layer above inverts it.
    const drawPlainWake = () => {
      if (!context) return;
      const cell = 12;
      const lit = new Map<number, number>();
      for (const point of wake(performance.now())) {
        const reach = WAKE_RADIUS * (0.55 + 0.45 * point.strength);
        for (let row = Math.max(0, Math.floor((point.y - reach) / cell)); row <= (point.y + reach) / cell; row += 1) {
          for (let column = Math.max(0, Math.floor((point.x - reach) / cell)); column <= (point.x + reach) / cell; column += 1) {
            const near = 1 - Math.hypot((column + 0.5) * cell - point.x, (row + 0.5) * cell - point.y) / reach;
            const power = point.strength * near;
            const key = row * 4096 + column;
            if (power > (lit.get(key) ?? 0.04)) lit.set(key, power);
          }
        }
      }
      if (!lit.size) return;
      const tick = Math.floor(performance.now() / 110);
      for (const [key, power] of lit) {
        const row = Math.floor(key / 4096), column = key % 4096;
        const chance = Math.abs(Math.sin(column * 12.9898 + row * 78.233 + (tick + (column % 3)) * 37.719) * 43758.5453) % 1;
        if (chance > power * 1.5) continue;
        context.fillStyle = "rgb(24, 24, 24)";
        context.globalAlpha = Math.min(0.8, 0.18 + power * 0.9);
        context.fillText(WAKE_LETTERS[Math.floor((chance * 977) % WAKE_LETTERS.length)], (column + 0.5) * cell, (row + 0.5) * cell);
      }
    };

    const draw = () => {
      pointer.x += (pointer.targetX - pointer.x) * 0.08;
      pointer.y += (pointer.targetY - pointer.y) * 0.08;
      pointer.strength += ((pointer.present ? 1 : 0) - pointer.strength) * 0.08;
      if (!ascii) { drawPlain(); return; }
      // Until the film has a frame (or if it may not play), its poster stands in.
      const source = film.readyState >= 2 && !reduce.matches ? film : poster;
      if (source === poster && !poster.complete) return;
      // The garden lights the characters around it.
      const halo = document.querySelector(".pond-garden canvas")?.getBoundingClientRect() ?? null;
      ascii.draw(source, elapsed / 1000, pointer, halo);
    };

    // A single frame for the moments when the loop is not running.
    const redraw = () => {
      if (active || queued || disposed) return;
      queued = window.requestAnimationFrame(() => {
        queued = 0;
        if (!disposed) draw();
      });
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      spacing = width < 720 ? 18 : 22;
      if (ascii) ascii.resize();
      else {
        const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
        field.width = Math.floor(width * ratio);
        field.height = Math.floor(height * ratio);
        if (context) {
          context.setTransform(ratio, 0, 0, ratio, 0, 0);
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.font = `${width < 720 ? 12 : 13}px Menlo, Monaco, monospace`;
        }
      }
      draw();
    };

    const render = (time: number) => {
      if (!active || disposed) return;
      if (time - lastFrame >= 1000 / 30) {
        elapsed += lastFrame ? Math.min(time - lastFrame, 100) : 0;
        lastFrame = time;
        draw();
      }
      frame = window.requestAnimationFrame(render);
    };

    const stop = () => {
      active = false;
      window.cancelAnimationFrame(frame);
      lastFrame = 0;
      film.pause();
    };

    const update = () => {
      if (disposed) return;
      if (document.hidden || reduce.matches) {
        stop();
        redraw();
        return;
      }
      if (!active) {
        active = true;
        frame = window.requestAnimationFrame(render);
      }
      // The field keeps moving even if the browser will not play the film.
      void film.play().catch(() => {});
    };

    const move = (event: PointerEvent) => {
      pointer.targetX = event.clientX;
      pointer.targetY = event.clientY;
      if (!pointer.present) {
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        pointer.present = true;
      }
    };
    const leave = () => { pointer.present = false; };
    const error = () => {
      // Keep the same grayscale-filtered poster visible if playback is unavailable.
      film.style.visibility = "hidden";
    };
    const lost = (event: Event) => {
      event.preventDefault();
      ascii = null;
      root.removeAttribute("data-ascii");
      resize();
    };
    const restored = () => { start(); resize(); };

    const stopWatching = watchWake();
    start();
    poster.onload = redraw;
    poster.src = POSTER;
    resize();
    update();
    window.addEventListener("resize", resize, { passive: true });
    window.addEventListener("scroll", redraw, { passive: true });
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave, { passive: true });
    document.addEventListener("visibilitychange", update);
    reduce.addEventListener("change", update);
    film.addEventListener("error", error);
    surface.addEventListener("webglcontextlost", lost);
    surface.addEventListener("webglcontextrestored", restored);
    return () => {
      disposed = true;
      stop();
      window.cancelAnimationFrame(queued);
      stopWatching();
      poster.onload = null;
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", redraw);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", update);
      reduce.removeEventListener("change", update);
      film.removeEventListener("error", error);
      surface.removeEventListener("webglcontextlost", lost);
      surface.removeEventListener("webglcontextrestored", restored);
      ascii?.destroy();
      root.removeAttribute("data-ascii");
    };
  }, []);

  return <>
    <div ref={backdrop} className="gradient-backdrop" aria-hidden="true">
      <div className="gradient-film">
        <video ref={video} muted loop playsInline preload="none" tabIndex={-1}
          disablePictureInPicture disableRemotePlayback
          poster={POSTER}>
          <source media="(max-width:48rem)" src="/background/floral-blue-small.mp4" type="video/mp4" />
          <source src="/background/floral-blue.mp4" type="video/mp4" />
        </video>
      </div>
      <canvas ref={canvas} className="gradient-details" />
      <canvas ref={characters} className="gradient-ascii" />
    </div>
    <div className="gradient-shade" aria-hidden="true" />
  </>;
}
