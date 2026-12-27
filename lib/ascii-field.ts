/**
 * The home page's backdrop, redrawn in characters. The floral film is read one
 * cell at a time, toned the way the page's filters tone it (only darker), and
 * written out in ASCII. The cursor drags letters through it, and the garden
 * spills a little of its light onto the characters round it.
 */
import { atlas, glyph } from "./garden/glyphs";
import { program, target, texture, type Target } from "./garden/gl";
import { WAKE_LETTERS, WAKE_RADIUS, wake } from "./pointer-wake";

/** The size of a character cell, in CSS pixels. */
const CELL_W = 7, CELL_H = 12;

/** Four characters for each of eight steps, kept light: heavy glyphs read as grain. */
const RAMP = ["    ", "  .·", ".'`·", ".:,;", ":-~;", "-+=:", "=+*x", "+*oc"];

const vertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const hash = `
float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }`;

/** One texel per cell: which character, and how bright it and its ground are. */
const cellFragment = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_film;
uniform vec2 u_filmSize;
uniform vec2 u_canvas;
uniform vec2 u_cell;
uniform float u_dpr;
uniform float u_time;
uniform vec3 u_pointer;
uniform vec4 u_trail[24];
uniform int u_letters[24];
uniform int u_ramp[32];
uniform int u_digits;
out vec4 o_cell;
${hash}
float film(vec2 px) {
  float scale = max(u_canvas.x / u_filmSize.x, u_canvas.y / u_filmSize.y) * 1.03;
  vec2 uv = (px - u_canvas * 0.5) / (u_filmSize * scale) + 0.5;
  // A blurred copy (about a cell wide): the shapes of the film without its speckle.
  return dot(textureLod(u_film, uv, log2(max(1.0, u_cell.y / scale))).rgb, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 id = floor(gl_FragCoord.xy);
  vec2 centre = (id + 0.5) * u_cell; // measured from the top-left
  vec2 css = centre / u_dpr;
  // The pointer gathers the picture toward itself a little.
  vec2 toPointer = u_pointer.xy - centre;
  float influence = u_pointer.z * max(0.0, 1.0 - length(toPointer) / (min(u_canvas.x, u_canvas.y) * 0.22));
  vec2 at = centre - normalize(toPointer + 0.001) * influence * 10.0 * u_dpr;
  vec2 q = u_cell * 0.4;
  float L = (film(at - q) + film(at + q) + film(at + vec2(q.x, -q.y)) + film(at + vec2(-q.x, q.y))) * 0.25;

  // The same tone as the page's filters: lifted, washed white, then inverted.
  float F = clamp(((L - 0.5) * 0.96 + 0.5) * 1.16, 0.0, 1.0);
  float B = mix(F, 1.0, mix(0.38, 0.46, centre.y / u_canvas.y));
  vec2 spot = vec2(0.5, 0.42) * u_canvas;
  B = mix(B, 1.0, 0.42 * (1.0 - clamp(distance(centre, spot) / (0.26 * length(max(spot, u_canvas - spot))), 0.0, 1.0)));
  float v = ((1.0 - B) * 0.86 + 0.012) * 0.55; // and darker than before
  // Quieter behind the column the words sit in, livelier in the margins. On a
  // narrow screen the column is the whole width.
  float beyond = abs(centre.x - u_canvas.x * 0.5) - min(u_canvas.x * 0.5, 480.0 * u_dpr);
  v *= mix(0.52, 1.0, smoothstep(-60.0 * u_dpr, 140.0 * u_dpr, beyond));

  float t = u_time;
  float wave = sin(css.x * 0.012 + t * 0.6 + id.y * 0.08) + cos(css.y * 0.01 - t * 0.5 + id.x * 0.06);
  float level = clamp(v * 4.2 + wave * 0.018 + influence * 0.2, 0.0, 0.999);
  int rung = int(level * 8.0);
  int code = u_ramp[rung * 4 + int(hash(vec3(id, 5.0)) * 3.999)];
  // The odd digit glimmers in and out.
  if (rung >= 3 && hash(vec3(id, 11.0)) < 0.003) code = u_digits + int(hash(vec3(id, floor(t * 0.5 + hash(vec3(id, 2.0)) * 8.0))) * 9.999);
  float ink = v * 1.15 + 0.03 + influence * 0.1;
  float ground = v * 0.26;

  // The cursor's trail of letters.
  float wake = 0.0;
  for (int i = 0; i < 24; i++) {
    vec4 p = u_trail[i];
    if (p.z <= 0.0) continue;
    wake = max(wake, p.z * (1.0 - smoothstep(p.w * 0.15, p.w, distance(centre, p.xy))));
  }
  if (wake > 0.02) {
    float tick = floor(t * 9.0 + hash(vec3(id, 1.0)) * 9.0);
    if (hash(vec3(id, tick)) < wake * 1.15) {
      code = u_letters[int(hash(vec3(id.yx, tick + 3.0)) * 23.99)];
      ink = mix(ink, 0.8, wake);
      ground += wake * 0.03;
    }
  }
  o_cell = vec4(float(code) / 255.0, ink, ground, 1.0);
}`;

const screenFragment = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_cells;
uniform sampler2D u_atlas;
uniform vec2 u_canvas;
uniform vec2 u_cell;
uniform vec4 u_halo;
out vec4 o_color;
${hash}
void main() {
  vec2 px = vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y);
  ivec2 size = ivec2(u_cell);
  ivec2 cell = ivec2(px) / size;
  vec4 c = texelFetch(u_cells, cell, 0);
  int code = int(c.r * 255.0 + 0.5);
  ivec2 local = ivec2(px) - cell * size;
  float ink = texelFetch(u_atlas, ivec2((code % 16) * size.x + local.x, (code / 16) * size.y + local.y), 0).a;
  vec3 color = mix(c.b, c.g, ink) * vec3(0.9, 0.95, 1.08);
  if (u_halo.z > 0.0) {
    vec2 q = ((vec2(cell) + 0.5) * u_cell - u_halo.xy) / u_halo.zw;
    float spill = 1.0 - smoothstep(0.35, 1.5, length(q));
    // Lantern light toward the upper right of the garden, pond light toward the lower left.
    vec3 hue = mix(vec3(0.04, 0.2, 0.25), vec3(0.38, 0.2, 0.07), smoothstep(-0.7, 0.9, q.x - q.y));
    color += hue * spill * spill * (0.1 + ink * 0.8);
  }
  o_color = vec4(color + (hash(vec3(px, 3.0)) - 0.5) / 255.0, 1.0);
}`;

export type Film = HTMLVideoElement | HTMLImageElement;
/** `strength` fades the pull in and out as the pointer comes and goes. */
export type Point = { x: number; y: number; strength: number };

export type AsciiField = {
  resize: () => void;
  /** Positions are in CSS pixels. Returns false until the film can be read. */
  draw: (source: Film, seconds: number, pointer: Point, halo: DOMRect | null) => boolean;
  destroy: () => void;
};

/** Returns null without WebGL2, so the page can keep its plain backdrop. */
export function createAsciiField(canvas: HTMLCanvasElement): AsciiField | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  const cells = program(gl, vertex, cellFragment);
  const screen = program(gl, vertex, screenFragment);
  const empty = gl.createVertexArray()!;
  const film = texture(gl, 1, 1, { filter: gl.LINEAR, mip: true });
  const sheet = texture(gl, 1, 1);
  const ramp = new Int32Array(RAMP.flatMap(step => [...step].map(glyph)));
  const letters = new Int32Array(24).map(() => glyph(WAKE_LETTERS[Math.floor(Math.random() * WAKE_LETTERS.length)]));
  const trail = new Float32Array(96);
  let grid: Target | null = null;
  let dpr = 1, width = 0, height = 0, cellW = CELL_W, cellH = CELL_H;

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = Math.round(window.innerWidth * dpr);
    height = Math.round(window.innerHeight * dpr);
    canvas.width = width;
    canvas.height = height;
    cellW = Math.round(CELL_W * dpr);
    cellH = Math.round(CELL_H * dpr);
    grid?.destroy();
    gl.activeTexture(gl.TEXTURE1);
    grid = target(gl, Math.ceil(width / cellW), Math.ceil(height / cellH), 1, false);
    gl.bindTexture(gl.TEXTURE_2D, sheet);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, atlas(cellW, cellH, 600));
  };

  return {
    resize,
    draw(source, seconds, pointer, halo) {
      const [filmW, filmH] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight];
      if (!grid || !filmW || gl.isContextLost()) return false;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, film);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);

      const points = wake(performance.now());
      const stride = Math.max(1, Math.ceil(points.length / 24));
      trail.fill(0);
      for (let i = points.length - 1, n = 0; i >= 0 && n < 24; i -= stride, n += 1) {
        const p = points[i];
        trail.set([p.x * dpr, p.y * dpr, p.strength, WAKE_RADIUS * dpr * (0.55 + 0.45 * p.strength)], n * 4);
      }
      if (Math.random() < 0.6) letters[Math.floor(Math.random() * 24)] = glyph(WAKE_LETTERS[Math.floor(Math.random() * WAKE_LETTERS.length)]);

      gl.bindVertexArray(empty);
      gl.bindFramebuffer(gl.FRAMEBUFFER, grid.buffer);
      gl.viewport(0, 0, grid.width, grid.height);
      gl.useProgram(cells.id);
      gl.uniform1i(cells.at("u_film"), 0);
      gl.uniform2f(cells.at("u_filmSize"), filmW, filmH);
      gl.uniform2f(cells.at("u_canvas"), width, height);
      gl.uniform2f(cells.at("u_cell"), cellW, cellH);
      gl.uniform1f(cells.at("u_dpr"), dpr);
      gl.uniform1f(cells.at("u_time"), seconds);
      gl.uniform3f(cells.at("u_pointer"), pointer.x * dpr, pointer.y * dpr, pointer.strength);
      gl.uniform4fv(cells.at("u_trail"), trail);
      gl.uniform1iv(cells.at("u_letters"), letters);
      gl.uniform1iv(cells.at("u_ramp"), ramp);
      gl.uniform1i(cells.at("u_digits"), glyph("0"));
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.useProgram(screen.id);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, grid.colors[0]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, sheet);
      gl.uniform1i(screen.at("u_cells"), 2);
      gl.uniform1i(screen.at("u_atlas"), 1);
      gl.uniform2f(screen.at("u_canvas"), width, height);
      gl.uniform2f(screen.at("u_cell"), cellW, cellH);
      // The glow sits low and wide, where the clearing is.
      if (halo) gl.uniform4f(screen.at("u_halo"), (halo.left + halo.width / 2) * dpr, (halo.top + halo.height * 0.56) * dpr, halo.width * 0.66 * dpr, halo.height * 0.6 * dpr);
      else gl.uniform4f(screen.at("u_halo"), 0, 0, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Unbound so the next pass can render into it again.
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return true;
    },
    destroy() {
      if (gl.isContextLost()) return;
      grid?.destroy();
      gl.deleteTexture(film);
      gl.deleteTexture(sheet);
      gl.deleteVertexArray(empty);
      gl.deleteProgram(cells.id);
      gl.deleteProgram(screen.id);
    },
  };
}
