/**
 * Where the cursor has just been. The page's character field and the garden both
 * draw from this one trail, so letters carry across from one into the other.
 */
export type WakePoint = { x: number; y: number; strength: number };

/** How long a letter lingers, in milliseconds. */
const LIFE = 1100;
export const WAKE_RADIUS = 58;
export const WAKE_LETTERS = "01{}[]<>/\\|=+*#&@%abcdefghkmnoprstuvwxyz";

const trail: { x: number; y: number; at: number }[] = [];
let watchers = 0;

function record(event: PointerEvent) {
  const at = performance.now();
  const previous = trail[trail.length - 1];
  if (previous && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 12 && at - previous.at < 90) return;
  trail.push({ x: event.clientX, y: event.clientY, at });
  if (trail.length > 48) trail.shift();
}

/** Stirs the letters somewhere without the cursor, such as where a frog lands. Viewport coordinates. */
export function stir(x: number, y: number) {
  if (!watchers) return;
  trail.push({ x, y, at: performance.now() });
  if (trail.length > 48) trail.shift();
}

/** Starts recording; call the returned function to stop. */
export function watchWake() {
  if (watchers === 0) window.addEventListener("pointermove", record, { passive: true });
  watchers += 1;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    watchers -= 1;
    if (watchers === 0) {
      window.removeEventListener("pointermove", record);
      trail.length = 0;
    }
  };
}

/** The trail in viewport coordinates, oldest first, fading out. */
export function wake(now: number): WakePoint[] {
  while (trail.length && now - trail[0].at > LIFE) trail.shift();
  return trail.map(p => ({ x: p.x, y: p.y, strength: 1 - (now - p.at) / LIFE }));
}
