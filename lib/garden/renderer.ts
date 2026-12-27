/**
 * The WebGL2 pipeline. Each frame: a mirrored pass for reflections, the lit
 * scene, Kuoggle on its own finer grid, a pass that turns samples into characters,
 * then the characters and particles drawn at device resolution.
 */
import { cross, lookAt, multiply, normalize, orthographic, perspective, program, sub, target, texture, type Mat4, type Program, type Target, type Vec3 } from "./gl";
import { COLUMNS, MATERIALS, ROWS, SET_WIDTH, atlas, descriptors, materialSets } from "./glyphs";
import { Mesh, STRIDE } from "./mesh";
import type { Scenery } from "./scenery";
import * as shaders from "./shaders";
import type { RGB } from "./util";
import { GROUND, WATER_LEVEL } from "./world";

/* ----------------------------------------------------------------- camera */

export type Camera = { eye: Vec3; forward: Vec3; right: Vec3; up: Vec3; tan: number; aspect: number; viewProjection: Mat4 };

const UP: Vec3 = [0, 1, 0];

export function makeCamera(aim: Vec3, distance: number, pitch: number, yaw: number, fovy: number, aspect: number): Camera {
  const eye: Vec3 = [aim[0] + Math.sin(yaw) * Math.cos(pitch) * distance, aim[1] + Math.sin(pitch) * distance, aim[2] + Math.cos(yaw) * Math.cos(pitch) * distance];
  const forward = normalize(sub(aim, eye));
  const right = normalize(cross(forward, UP));
  return { eye, forward, right, up: cross(right, forward), tan: Math.tan(fovy / 2), aspect, viewProjection: multiply(perspective(fovy, aspect, 1, 90), lookAt(eye, aim, UP)) };
}

/** The character grid, in device pixels. */
export type Grid = {
  dpr: number;
  width: number;
  height: number;
  cellW: number;
  cellH: number;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
  frogW: number;
  frogH: number;
};

/** Where a point in the world lands on the canvas; `k` is device pixels per world unit there. */
export function project(camera: Camera, grid: Grid, x: number, y: number, z: number) {
  const dx = x - camera.eye[0], dy = y - camera.eye[1], dz = z - camera.eye[2];
  const { forward: f, right: r, up: u, tan, aspect } = camera;
  const depth = Math.max(0.1, dx * f[0] + dy * f[1] + dz * f[2]);
  const nx = (dx * r[0] + dy * r[1] + dz * r[2]) / (depth * tan * aspect);
  const ny = (dx * u[0] + dy * u[1] + dz * u[2]) / (depth * tan);
  const h = grid.rows * grid.cellH;
  return { x: grid.originX + ((nx + 1) / 2) * grid.cols * grid.cellW, y: grid.originY + ((1 - ny) / 2) * h, depth, k: h / (2 * depth * tan) };
}

/** The sight line through a canvas pixel. */
export function sightLine(camera: Camera, grid: Grid, px: number, py: number): Vec3 {
  const nx = ((px - grid.originX) / (grid.cols * grid.cellW)) * 2 - 1;
  const ny = 1 - ((py - grid.originY) / (grid.rows * grid.cellH)) * 2;
  const { forward: f, right: r, up: u, tan, aspect } = camera;
  const a = nx * tan * aspect, b = ny * tan;
  return normalize([f[0] + r[0] * a + u[0] * b, f[1] + r[1] * a + u[1] * b, f[2] + r[2] * a + u[2] * b]);
}

/* ---------------------------------------------------------------- sprites */

const SPRITE_STRIDE = 12;
export const SpriteKind = { glyph: 0, soft: 1, disc: 2, box: 3 } as const;

/** Particles and lettering, drawn over the characters. Positions and sizes in device pixels. */
export class Sprites {
  data = new Float32Array(SPRITE_STRIDE * 1024);
  count = 0;

  clear() {
    this.count = 0;
  }

  /** `depth` 0 draws on top of everything; otherwise the scene can hide it. */
  push(x: number, y: number, w: number, h: number, color: RGB, alpha: number, kind: number, glyph = 0, depth = 0, additive = 0) {
    if (alpha <= 0.004) return;
    if ((this.count + 1) * SPRITE_STRIDE > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    const d = this.data, o = this.count * SPRITE_STRIDE;
    d[o] = x; d[o + 1] = y; d[o + 2] = w; d[o + 3] = h;
    d[o + 4] = color[0] / 255; d[o + 5] = color[1] / 255; d[o + 6] = color[2] / 255; d[o + 7] = alpha;
    d[o + 8] = glyph; d[o + 9] = depth; d[o + 10] = kind; d[o + 11] = additive;
    this.count += 1;
  }
}

/* ----------------------------------------------------------------- frames */

/** Everything that can change between two frames. */
export type Frame = {
  camera: Camera;
  time: number;
  wind: number;
  sunDir: Vec3;
  sun: Vec3;
  sky: Vec3;
  bounce: Vec3;
  fog: Vec3;
  lights: Float32Array;
  lightColors: Float32Array;
  lightCount: number;
  groups: Float32Array;
  tints: Float32Array;
  push: Float32Array;
  ripples: Float32Array;
  koi: Float32Array;
  moon: Float32Array;
  foot: Vec3;
  contact: Float32Array;
  trail: Float32Array;
  letters: Int32Array;
  bloom: number;
  frog: Mesh;
  /** The middle of Kuoggle, used to frame its own render. */
  frogCentre: Vec3;
  under: Sprites;
  over: Sprites;
};

type Drawable = { vao: WebGLVertexArrayObject; vertices: WebGLBuffer; indices: WebGLBuffer; count: number };

const SHADOW_SIZE = 1536;
/** The most cells Kuoggle's own grid can span. */
const FROG_CELLS = 64;
const TILE_W = 24, TILE_H = 42;
const ISLAND = [GROUND.x, GROUND.z, GROUND.rx, GROUND.rz] as const;
/** A shadow matrix that puts everything outside the shadow map. */
const NO_SHADOW = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 0, 1]);

type Resources = {
  scene: Program;
  water: Program;
  fall: Program;
  depth: Program;
  cell: Program;
  composite: Program;
  sprite: Program;
  solid: Drawable;
  pool: Drawable;
  falls: Drawable;
  frog: Drawable;
  empty: WebGLVertexArrayObject;
  sprites: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer };
  descriptors: WebGLTexture;
  sets: WebGLTexture;
  lettering: WebGLTexture;
  dummy: WebGLTexture;
  shadow: { buffer: WebGLFramebuffer; map: WebGLTexture };
  shadowMatrix: Mat4;
  frogScene: Target;
  frogCells: Target;
};

type Sized = { scene: Target; reflection: Target; cells: Target; atlas: WebGLTexture; frogAtlas: WebGLTexture };

export class Renderer {
  grid: Grid | null = null;
  private gl: WebGL2RenderingContext;
  private res!: Resources;
  private sized: Sized | null = null;
  private sunKey = "";
  private size = { w: 0, h: 0, dpr: 0 };

  constructor(private canvas: HTMLCanvasElement, private scenery: Scenery) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.init();
  }

  private init() {
    const gl = this.gl;
    const drawable = (mesh: Mesh | null): Drawable => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const vertices = gl.createBuffer()!, indices = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      ([[3, 0], [3, 3], [4, 6], [4, 10], [2, 14]] as const).forEach(([size, offset], i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
      });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      let count = 0;
      if (mesh) {
        const data = mesh.data();
        gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
        count = data.indices.length;
      }
      gl.bindVertexArray(null);
      return { vao, vertices, indices, count };
    };

    const sprites = { vao: gl.createVertexArray()!, buffer: gl.createBuffer()! };
    gl.bindVertexArray(sprites.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, sprites.buffer);
    for (let i = 0; i < 3; i += 1) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_STRIDE * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);

    // A bigger, mipmapped copy of the characters for particles of any size.
    const lettering = texture(gl, 1, 1, { filter: gl.LINEAR, mip: true });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, atlas(TILE_W, TILE_H));
    gl.generateMipmap(gl.TEXTURE_2D);

    const map = texture(gl, SHADOW_SIZE, SHADOW_SIZE, { internal: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, filter: gl.LINEAR });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const shadowBuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.res = {
      scene: program(gl, shaders.sceneVertex, shaders.sceneFragment),
      water: program(gl, shaders.sceneVertex, shaders.waterFragment),
      fall: program(gl, shaders.sceneVertex, shaders.fallFragment),
      depth: program(gl, shaders.sceneVertex, shaders.depthFragment),
      cell: program(gl, shaders.fullVertex, shaders.cellFragment),
      composite: program(gl, shaders.fullVertex, shaders.compositeFragment),
      sprite: program(gl, shaders.spriteVertex, shaders.spriteFragment),
      solid: drawable(this.scenery.solid),
      pool: drawable(this.scenery.water),
      falls: drawable(this.scenery.fall),
      frog: drawable(null),
      empty: gl.createVertexArray()!,
      sprites,
      descriptors: texture(gl, 19, 95, { internal: gl.R8, format: gl.RED }, descriptors()),
      sets: texture(gl, SET_WIDTH, MATERIALS, { internal: gl.R8, format: gl.RED }, materialSets()),
      lettering,
      dummy: texture(gl, 1, 1),
      shadow: { buffer: shadowBuffer, map },
      shadowMatrix: new Float32Array(16),
      frogScene: target(gl, FROG_CELLS * shaders.SAMPLE_X, FROG_CELLS * shaders.SAMPLE_Y, 2, true),
      frogCells: target(gl, FROG_CELLS, FROG_CELLS, 2, false),
    };
    this.sunKey = "";
    this.sized = null;
    this.grid = null;
  }

  /** Rebuild everything after the browser hands the GPU back. */
  restore() {
    this.init();
    const { w, h, dpr } = this.size;
    this.size = { w: 0, h: 0, dpr: 0 };
    if (w) this.resize(w, h, dpr);
  }

  /** Returns false when nothing changed. */
  resize(cssWidth: number, cssHeight: number, dpr: number) {
    if (!cssWidth || !cssHeight || (cssWidth === this.size.w && cssHeight === this.size.h && dpr === this.size.dpr)) return false;
    this.size = { w: cssWidth, h: cssHeight, dpr };
    const gl = this.gl;
    const width = Math.round(cssWidth * dpr), height = Math.round(cssHeight * dpr);
    const [cellW, cellH, frogW, frogH] = dpr >= 1.75 ? [5, 9, 3, 6] : dpr >= 1.25 ? [4, 8, 3, 5] : [4, 7, 3, 4];
    const cols = Math.max(1, Math.floor(width / cellW)), rows = Math.max(1, Math.floor(height / cellH));
    const grid: Grid = { dpr, width, height, cellW, cellH, cols, rows, originX: Math.floor((width - cols * cellW) / 2), originY: Math.floor((height - rows * cellH) / 2), frogW, frogH };
    this.grid = grid;
    this.canvas.width = width;
    this.canvas.height = height;

    this.release();
    const sampleW = cols * shaders.SAMPLE_X, sampleH = rows * shaders.SAMPLE_Y;
    const sheet = (w: number, h: number) => {
      const id = texture(gl, 1, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, atlas(w, h));
      return id;
    };
    this.sized = {
      scene: target(gl, sampleW, sampleH, 3, true, [{}, {}, { filter: gl.LINEAR, mip: true }]),
      reflection: target(gl, Math.ceil(sampleW / 2), Math.ceil(sampleH / 2), 1, true, [{ filter: gl.LINEAR }]),
      cells: target(gl, cols, rows, 2, false),
      atlas: sheet(cellW, cellH),
      frogAtlas: sheet(frogW, frogH),
    };
    return true;
  }

  private release() {
    const sized = this.sized;
    if (!sized) return;
    sized.scene.destroy();
    sized.reflection.destroy();
    sized.cells.destroy();
    this.gl.deleteTexture(sized.atlas);
    this.gl.deleteTexture(sized.frogAtlas);
    this.sized = null;
  }

  private bind(unit: number, id: WebGLTexture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, id);
  }

  private draw(shape: Drawable) {
    const gl = this.gl;
    gl.bindVertexArray(shape.vao);
    gl.drawElements(gl.TRIANGLES, shape.count, gl.UNSIGNED_INT, 0);
  }

  /** Uniforms shared by everything that lives in the 3D scene. */
  private world(p: Program, f: Frame, viewProjection: Mat4, eye: Vec3, forward: Vec3, clip: number) {
    const gl = this.gl;
    gl.useProgram(p.id);
    gl.uniformMatrix4fv(p.at("u_viewProjection"), false, viewProjection);
    gl.uniformMatrix4fv(p.at("u_groups"), false, f.groups);
    gl.uniform4fv(p.at("u_tints"), f.tints);
    gl.uniform4fv(p.at("u_push"), f.push);
    gl.uniform1f(p.at("u_time"), f.time);
    gl.uniform1f(p.at("u_wind"), f.wind);
    gl.uniform1f(p.at("u_clip"), clip);
    gl.uniform3fv(p.at("u_eye"), eye);
    gl.uniform3fv(p.at("u_forward"), forward);
    gl.uniform3fv(p.at("u_sunDir"), f.sunDir);
    gl.uniform3fv(p.at("u_sun"), f.sun);
    gl.uniform3fv(p.at("u_sky"), f.sky);
    gl.uniform3fv(p.at("u_bounce"), f.bounce);
    gl.uniform3fv(p.at("u_fog"), f.fog);
    gl.uniform2f(p.at("u_fogRange"), 25.5, 42);
    gl.uniformMatrix4fv(p.at("u_shadowMatrix"), false, this.res.shadowMatrix);
    gl.uniform1i(p.at("u_lightCount"), f.lightCount);
    gl.uniform4fv(p.at("u_lights"), f.lights);
    gl.uniform3fv(p.at("u_lightColor"), f.lightColors);
    gl.uniform4f(p.at("u_island"), ...ISLAND);
    gl.uniform4fv(p.at("u_contact"), f.contact);
    gl.uniform1i(p.at("u_shadow"), 0);
    gl.uniform1i(p.at("u_behind"), 1);
    gl.uniform1i(p.at("u_cut"), 0);
  }

  private renderShadows(f: Frame) {
    const key = f.sunDir.map(v => v.toFixed(2)).join();
    if (key === this.sunKey) return;
    this.sunKey = key;
    const gl = this.gl, { res } = this;
    const centre: Vec3 = [0, 1, 0];
    const eye: Vec3 = [centre[0] + f.sunDir[0] * 22, centre[1] + f.sunDir[1] * 22, centre[2] + f.sunDir[2] * 22];
    res.shadowMatrix = multiply(orthographic(-10.5, 10.5, -10, 10, 5, 42), lookAt(eye, centre, Math.abs(f.sunDir[1]) > 0.95 ? [0, 0, -1] : UP));
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.shadow.buffer);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.bind(0, res.dummy);
    this.world(res.depth, f, res.shadowMatrix, f.camera.eye, f.camera.forward, -100);
    this.draw(res.solid);
  }

  render(f: Frame) {
    const gl = this.gl, { res, sized, grid } = this;
    if (!sized || !grid || gl.isContextLost()) return;
    const sampleW = sized.scene.width, sampleH = sized.scene.height;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    this.renderShadows(f);
    this.bind(0, res.shadow.map);
    this.bind(1, res.dummy);
    this.bind(2, res.dummy);

    // The world mirrored in the water.
    const mirror = new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 2 * WATER_LEVEL, 0, 1]);
    const { camera } = f;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sized.reflection.buffer);
    gl.viewport(0, 0, sized.reflection.width, sized.reflection.height);
    gl.clearColor(f.fog[0], f.fog[1], f.fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.world(res.scene, f, multiply(camera.viewProjection, mirror), [camera.eye[0], 2 * WATER_LEVEL - camera.eye[1], camera.eye[2]], [camera.forward[0], -camera.forward[1], camera.forward[2]], WATER_LEVEL - 0.01);
    this.draw(res.solid);

    // The scene itself.
    gl.bindFramebuffer(gl.FRAMEBUFFER, sized.scene.buffer);
    gl.viewport(0, 0, sampleW, sampleH);
    for (let i = 0; i < 3; i += 1) gl.clearBufferfv(gl.COLOR, i, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    this.world(res.scene, f, camera.viewProjection, camera.eye, camera.forward, -100);
    this.draw(res.solid);
    this.bind(2, sized.reflection.colors[0]);
    this.world(res.water, f, camera.viewProjection, camera.eye, camera.forward, -100);
    gl.uniform1i(res.water.at("u_reflection"), 2);
    gl.uniform2f(res.water.at("u_resolution"), sampleW, sampleH);
    gl.uniform4fv(res.water.at("u_ripples"), f.ripples);
    gl.uniform4fv(res.water.at("u_koi"), f.koi);
    gl.uniform4fv(res.water.at("u_moon"), f.moon);
    gl.uniform3fv(res.water.at("u_foot"), f.foot);
    this.draw(res.pool);
    this.world(res.fall, f, camera.viewProjection, camera.eye, camera.forward, -100);
    this.draw(res.falls);
    this.bind(3, sized.scene.colors[2]);
    gl.generateMipmap(gl.TEXTURE_2D);

    const frog = this.renderFrog(f, grid, sized);

    // Samples into characters.
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sized.cells.buffer);
    gl.viewport(0, 0, grid.cols, grid.rows);
    this.cells(sized.scene, grid.cols, grid.rows, true);

    // And the characters onto the screen.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, grid.width, grid.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.composite(f, grid, sized.cells, sized.atlas, sized.scene.colors[2], grid.cellW, grid.cellH, grid.cols, grid.rows, grid.originX, grid.originY, false);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.sprites(f.under, grid, sized);
    if (frog) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(frog.left, grid.height - frog.top - frog.rows * grid.frogH, frog.cols * grid.frogW, frog.rows * grid.frogH);
      this.composite(f, grid, res.frogCells, sized.frogAtlas, sized.scene.colors[2], grid.frogW, grid.frogH, frog.cols, frog.rows, frog.left, frog.top, true);
      gl.disable(gl.SCISSOR_TEST);
    }
    this.sprites(f.over, grid, sized);
  }

  /** Kuoggle gets its own grid, about twice as fine, so its face reads. */
  private renderFrog(f: Frame, grid: Grid, sized: Sized) {
    const gl = this.gl, { res } = this;
    const data = f.frog.data();
    if (!data.indices.length) return null;
    const at = project(f.camera, grid, ...f.frogCentre);
    const reach = at.k * 0.95;
    const left = Math.floor(at.x - reach), top = Math.floor(at.y - reach * 1.3);
    const cols = Math.min(FROG_CELLS, Math.ceil((reach * 2) / grid.frogW));
    const rows = Math.min(FROG_CELLS, Math.ceil((reach * 2.2) / grid.frogH));
    const w = cols * grid.frogW, h = rows * grid.frogH;
    const gridW = grid.cols * grid.cellW, gridH = grid.rows * grid.cellH;

    // Frame just that rectangle of the main view.
    const x0 = ((left - grid.originX) / gridW) * 2 - 1, x1 = ((left + w - grid.originX) / gridW) * 2 - 1;
    const y1 = 1 - ((top - grid.originY) / gridH) * 2, y0 = 1 - ((top + h - grid.originY) / gridH) * 2;
    const crop = new Float32Array([2 / (x1 - x0), 0, 0, 0, 0, 2 / (y1 - y0), 0, 0, 0, 0, 1, 0, -(x1 + x0) / (x1 - x0), -(y1 + y0) / (y1 - y0), 0, 1]);

    this.upload(data);

    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.frogScene.buffer);
    const sampleW = cols * shaders.SAMPLE_X, sampleH = rows * shaders.SAMPLE_Y;
    gl.viewport(0, 0, sampleW, sampleH);
    for (let i = 0; i < 2; i += 1) gl.clearBufferfv(gl.COLOR, i, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    this.bind(0, res.shadow.map);
    this.bind(1, sized.scene.colors[1]);
    this.world(res.scene, f, multiply(crop, f.camera.viewProjection), f.camera.eye, f.camera.forward, -100);
    gl.uniform1i(res.scene.at("u_cut"), 1);
    gl.uniform2f(res.scene.at("u_behindScale"), w / sampleW / gridW, h / sampleH / gridH);
    gl.uniform2f(res.scene.at("u_behindOffset"), (left - grid.originX) / gridW, 1 - (top - grid.originY + h) / gridH);
    this.draw(res.frog);

    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.frogCells.buffer);
    gl.viewport(0, 0, cols, rows);
    this.cells(res.frogScene, cols, rows, false);
    return { left, top, cols, rows };
  }

  private upload(data: ReturnType<Mesh["data"]>) {
    const gl = this.gl, { frog } = this.res;
    gl.bindVertexArray(frog.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, frog.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.DYNAMIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.DYNAMIC_DRAW);
    frog.count = data.indices.length;
  }

  /**
   * Kuoggle alone, for when it is out on the page: drawn into the top left corner,
   * to be copied off before anything else is drawn.
   */
  portrait(f: Frame, cols: number, rows: number) {
    const gl = this.gl, { res, sized, grid } = this;
    if (!sized || !grid || gl.isContextLost() || cols * grid.frogW > grid.width || rows * grid.frogH > grid.height) return false;
    this.upload(f.frog.data());

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.frogScene.buffer);
    gl.viewport(0, 0, cols * shaders.SAMPLE_X, rows * shaders.SAMPLE_Y);
    for (let i = 0; i < 2; i += 1) gl.clearBufferfv(gl.COLOR, i, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    this.bind(0, res.shadow.map);
    this.bind(1, res.dummy);
    this.world(res.scene, f, f.camera.viewProjection, f.camera.eye, f.camera.forward, -100);
    // The garden's shadows stay at home.
    gl.uniformMatrix4fv(res.scene.at("u_shadowMatrix"), false, NO_SHADOW);
    this.draw(res.frog);

    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.frogCells.buffer);
    gl.viewport(0, 0, cols, rows);
    this.cells(res.frogScene, cols, rows, false);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, grid.width, grid.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.composite(f, grid, res.frogCells, sized.frogAtlas, sized.scene.colors[2], grid.frogW, grid.frogH, cols, rows, 0, 0, true);
    return true;
  }

  private cells(source: Target, cols: number, rows: number, dissolve: boolean) {
    const gl = this.gl, { cell, descriptors: shapes, sets, empty } = this.res;
    gl.useProgram(cell.id);
    this.bind(0, source.colors[0]);
    this.bind(1, source.colors[1]);
    this.bind(2, shapes);
    this.bind(3, sets);
    gl.uniform1i(cell.at("u_color"), 0);
    gl.uniform1i(cell.at("u_info"), 1);
    gl.uniform1i(cell.at("u_descriptors"), 2);
    gl.uniform1i(cell.at("u_sets"), 3);
    gl.uniform2f(cell.at("u_grid"), cols, rows);
    gl.uniform1f(cell.at("u_contrast"), 1.9);
    gl.uniform1i(cell.at("u_dissolve"), dissolve ? 1 : 0);
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private composite(f: Frame, grid: Grid, cells: Target, sheet: WebGLTexture, glow: WebGLTexture, cellW: number, cellH: number, cols: number, rows: number, x: number, y: number, frog: boolean) {
    const gl = this.gl, { composite, empty } = this.res;
    gl.useProgram(composite.id);
    this.bind(0, cells.colors[0]);
    this.bind(1, cells.colors[1]);
    this.bind(2, sheet);
    this.bind(3, glow);
    gl.uniform1i(composite.at("u_cells"), 0);
    gl.uniform1i(composite.at("u_colors"), 1);
    gl.uniform1i(composite.at("u_atlas"), 2);
    gl.uniform1i(composite.at("u_glow"), 3);
    gl.uniform2f(composite.at("u_cell"), cellW, cellH);
    gl.uniform2f(composite.at("u_grid"), cols, rows);
    gl.uniform2f(composite.at("u_origin"), x, y);
    gl.uniform2f(composite.at("u_canvas"), grid.width, grid.height);
    gl.uniform4fv(composite.at("u_trail"), f.trail);
    gl.uniform1iv(composite.at("u_letters"), f.letters);
    gl.uniform1f(composite.at("u_time"), f.time);
    gl.uniform1f(composite.at("u_outline"), frog ? 1 : 0);
    gl.uniform1f(composite.at("u_bloom"), frog ? 0 : f.bloom);
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private sprites(list: Sprites, grid: Grid, sized: Sized) {
    if (!list.count) return;
    const gl = this.gl, { sprite, sprites, lettering } = this.res;
    gl.useProgram(sprite.id);
    this.bind(0, lettering);
    this.bind(1, sized.scene.colors[1]);
    gl.uniform1i(sprite.at("u_atlas"), 0);
    gl.uniform1i(sprite.at("u_scene"), 1);
    gl.uniform2f(sprite.at("u_canvas"), grid.width, grid.height);
    gl.uniform2f(sprite.at("u_sceneScale"), 1 / (grid.cols * grid.cellW), 1 / (grid.rows * grid.cellH));
    gl.uniform2f(sprite.at("u_sceneOffset"), -grid.originX / (grid.cols * grid.cellW), 1 - (grid.height - grid.originY) / (grid.rows * grid.cellH));
    gl.uniform2f(sprite.at("u_tile"), TILE_W, TILE_H);
    gl.bindVertexArray(sprites.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, sprites.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, list.data.subarray(0, list.count * SPRITE_STRIDE), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.count);
  }

  destroy() {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    this.release();
    const r = this.res;
    for (const p of [r.scene, r.water, r.fall, r.depth, r.cell, r.composite, r.sprite]) gl.deleteProgram(p.id);
    for (const d of [r.solid, r.pool, r.falls, r.frog]) {
      gl.deleteVertexArray(d.vao);
      gl.deleteBuffer(d.vertices);
      gl.deleteBuffer(d.indices);
    }
    gl.deleteVertexArray(r.empty);
    gl.deleteVertexArray(r.sprites.vao);
    gl.deleteBuffer(r.sprites.buffer);
    for (const t of [r.descriptors, r.sets, r.lettering, r.dummy, r.shadow.map]) gl.deleteTexture(t);
    gl.deleteFramebuffer(r.shadow.buffer);
    r.frogScene.destroy();
    r.frogCells.destroy();
  }
}

/** The size of one tile in the particle atlas, for callers that size glyphs. */
export const GLYPH_ASPECT = TILE_W / TILE_H;
export const ATLAS_SIZE = [TILE_W * COLUMNS, TILE_H * ROWS] as const;
