"use client";

import { useEffect, useRef, useState } from "react";
import type { Garden, GardenStatus } from "@/lib/garden/engine";

/** A small ASCII pond garden where Kuoggle, an original little frog, lives. */
export function PondGarden() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const garden = useRef<Garden | null>(null);
  const [status, setStatus] = useState<GardenStatus>({ controlled: false, found: 0, total: 0, message: "" });
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let cancelled = false;
    // `?hour=22` previews the garden at another time of day.
    const asked = Number.parseFloat(new URLSearchParams(window.location.search).get("hour") ?? "");
    const hour = asked >= 0 && asked < 24 ? asked : undefined;
    // Arcade and the garden load after the page, and only in the browser.
    void import("@/lib/garden/engine")
      .then(({ createGarden }) => {
        if (!cancelled) garden.current = createGarden(element, { hour, onStatus: setStatus });
      })
      // Without WebGL2 the page simply goes without its garden.
      .catch(error => {
        console.warn("Kuoggle's garden could not start:", error);
        if (!cancelled) setUnavailable(true);
      });
    return () => {
      cancelled = true;
      garden.current?.destroy();
      garden.current = null;
    };
  }, []);

  const toggle = () => {
    if (status.controlled) garden.current?.release();
    else garden.current?.take();
  };

  if (unavailable) return null;

  return <div className="pond-garden">
    <canvas ref={canvas} role="img" aria-label="A tiny ASCII garden: a tree hung with lanterns, a koi pond, flowers, fireflies, and a little green frog named Kuoggle."/>
    <button type="button" className="pond-garden-caption ink" onClick={toggle} aria-pressed={status.controlled}>
      {status.controlled ? "click anywhere to leap · wasd / arrows · space · esc to let go" : "kuoggle’s pond · click the frog to play"}
      {status.found > 0 && <span className="pond-garden-count"> · {status.found}/{status.total} secrets</span>}
    </button>
    <p className="pond-garden-announce" aria-live="polite">{status.message}</p>
  </div>;
}
