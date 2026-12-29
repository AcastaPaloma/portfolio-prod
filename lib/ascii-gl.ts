/** What the ASCII backdrop needs around WebGL2: a program, textures, a render target and a sheet of glyphs. */
export type Program = { id: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };

export function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`backdrop shader: ${gl.getShaderInfoLog(shader)}`);
    }
    return shader;
  };
  const id = gl.createProgram()!;
  const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(id, vs);
  gl.attachShader(id, fs);
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`backdrop program: ${gl.getProgramInfoLog(id)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  const cache = new Map<string, WebGLUniformLocation | null>();
  return {
    id,
    at(name) {
      let location = cache.get(name);
      if (location === undefined) cache.set(name, (location = gl.getUniformLocation(id, name)));
      return location;
    },
  };
}

export function texture(gl: WebGL2RenderingContext, width: number, height: number, { filter = gl.NEAREST as number, mip = false } = {}) {
  const id = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, id);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return id;
}

export type Target = { width: number; height: number; buffer: WebGLFramebuffer; color: WebGLTexture; destroy: () => void };

/** A framebuffer with one RGBA8 colour texture. */
export function target(gl: WebGL2RenderingContext, width: number, height: number): Target {
  const buffer = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  const color = texture(gl, width, height);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return {
    width,
    height,
    buffer,
    color,
    destroy() {
      gl.deleteFramebuffer(buffer);
      gl.deleteTexture(color);
    },
  };
}

/** Printable ASCII, then the middle dot. */
const CHARS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("") + "·";
export const glyph = (char: string) => Math.max(0, CHARS.indexOf(char));

const COLUMNS = 16;
const FACE = 'Menlo, Monaco, "SF Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

/** White glyphs on transparent, one per tile, in reading order of `CHARS`. */
export function atlas(tileWidth: number, tileHeight: number) {
  const canvas = document.createElement("canvas");
  canvas.width = tileWidth * COLUMNS;
  canvas.height = tileHeight * Math.ceil(CHARS.length / COLUMNS);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const size = Math.min(tileHeight * 0.98, tileWidth / 0.58);
  ctx.font = `600 ${size}px ${FACE}`;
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
