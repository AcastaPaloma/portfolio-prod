/**
 * The GPU side. A lit 3D scene is rendered twice as finely as the character grid
 * samples it, then each cell picks the character whose shape matches it best
 * (Arcade's matcher), and the characters are drawn at full device resolution.
 */
import { MATERIALS, SET_WIDTH, Material as M } from "./glyphs";

/** Each character cell looks at 3×6 samples, each the average of 2×2 pixels. */
export const SAMPLE_X = 6;
export const SAMPLE_Y = 12;
export const MAX_LIGHTS = 14;

const header = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const noise = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
`;

/**
 * The garden has no border: it drains and thins out into the page. `outward` is how
 * far toward the canvas edge a point is (1 at the middle of each side), from
 * canvas coordinates with v upward.
 */
const fading = `
float outward(vec2 uv) { return length((uv - vec2(0.5, 0.49)) * 2.0); }
float presence(float r) { return 1.0 - smoothstep(0.55, 1.03, r); }
`;

/** Shared by the scene, the water and the falls. */
const lighting = `
uniform vec3 u_eye;
uniform vec3 u_forward;
uniform vec3 u_sunDir;
uniform vec3 u_sun;
uniform vec3 u_sky;
uniform vec3 u_bounce;
uniform vec3 u_fog;
uniform vec2 u_fogRange;
uniform mat4 u_shadowMatrix;
uniform highp sampler2DShadow u_shadow;
uniform int u_lightCount;
uniform vec4 u_lights[${MAX_LIGHTS}];
uniform vec3 u_lightColor[${MAX_LIGHTS}];

float shadowAt(vec3 world, vec3 n) {
  vec4 s = u_shadowMatrix * vec4(world + n * 0.04, 1.0);
  vec3 p = s.xyz / s.w * 0.5 + 0.5;
  if (p.x <= 0.0 || p.x >= 1.0 || p.y <= 0.0 || p.y >= 1.0 || p.z >= 1.0) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(u_shadow, 0));
  float lit = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i < 2 ? -0.8 : 0.8, (i & 1) == 0 ? -0.8 : 0.8) * texel;
    lit += texture(u_shadow, vec3(p.xy + o, p.z - 0.0018));
  }
  return lit * 0.25;
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

/** Red-green-blue depth along the view, split across two channels. */
vec2 packDepth(float d) {
  float v = clamp(d / 64.0, 0.0, 1.0) * 255.0;
  return vec2(floor(v) / 255.0, fract(v));
}
`;

export const sceneVertex = `${header}
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec4 a_info;
layout(location = 4) in vec2 a_uv;
uniform mat4 u_viewProjection;
uniform mat4 u_groups[24];
uniform vec4 u_tints[24];
uniform float u_time;
uniform float u_wind;
uniform vec4 u_push[10];
out vec3 v_world;
out vec3 v_normal;
out vec4 v_color;
out vec2 v_uv;
flat out int v_material;
out float v_seed;
void main() {
  int group = int(a_info.z + 0.5);
  mat4 model = u_groups[group];
  vec4 world = model * vec4(a_position, 1.0);
  float sway = a_info.y;
  if (sway > 0.0) {
    float phase = a_info.w * 6.2831;
    float gust = sin(u_time * 1.25 - world.x * 0.55 - world.z * 0.35) * 0.65 + sin(u_time * 2.7 + world.x * 1.6 + phase) * 0.35;
    world.x += gust * 0.075 * sway * u_wind;
    world.z += sin(u_time * 1.6 + world.x * 0.9 + phase) * 0.03 * sway * u_wind;
    for (int i = 0; i < 10; i++) {
      vec4 p = u_push[i];
      if (p.w <= 0.0 || world.y > 0.9) continue;
      vec2 d = world.xz - p.xy;
      float dist = length(d);
      if (dist < p.z) {
        float k = (1.0 - dist / p.z) * p.w * sway;
        world.xz += (dist > 0.001 ? d / dist : vec2(1.0, 0.0)) * k * 0.3;
        world.y -= k * 0.1;
      }
    }
  }
  v_world = world.xyz;
  v_normal = mat3(model) * a_normal;
  vec4 tint = u_tints[group];
  v_color = vec4(a_color.rgb * tint.rgb, a_color.a * tint.a);
  v_uv = a_uv;
  v_material = int(a_info.x + 0.5);
  v_seed = a_info.w;
  gl_Position = u_viewProjection * world;
}
`;

export const sceneFragment = `${header}
${noise}
${lighting}
in vec3 v_world;
in vec3 v_normal;
in vec4 v_color;
in vec2 v_uv;
flat in int v_material;
in float v_seed;
uniform float u_clip;
uniform float u_time;
uniform vec4 u_island;
uniform vec4 u_contact;
uniform sampler2D u_behind;
uniform vec2 u_behindScale;
uniform vec2 u_behindOffset;
uniform bool u_cut;
layout(location = 0) out vec4 o_color;
layout(location = 1) out vec4 o_info;
layout(location = 2) out vec4 o_glow;

void main() {
  if (v_world.y < u_clip) discard;
  float depth = dot(v_world - u_eye, u_forward);
  // Drawing Kuoggle alone: hide whatever part of it is behind something.
  if (u_cut) {
    vec4 b = texture(u_behind, gl_FragCoord.xy * u_behindScale + u_behindOffset);
    if (b.r > 0.0 && (b.g + b.b / 255.0) * 64.0 < depth - 0.22) discard;
  }
  vec3 albedo = v_color.rgb;
  float emissive = v_color.a;
  vec3 view = normalize(u_eye - v_world);
  vec3 n = normalize(v_normal);
  int m = v_material;
  float ao = 1.0, wrap = 0.0, rimPower = 0.5, specular = 0.0, gloss = 24.0;

  if (m == ${M.rock} || m == ${M.stone}) {
    n = normalize(cross(dFdx(v_world), dFdy(v_world)));
  }
  if (dot(n, view) < 0.0) n = -n;

  if (m == ${M.bark}) {
    float a = v_uv.x * 19.0 + noise(vec2(v_uv.x * 7.0, v_uv.y * 2.2)) * 2.4 + sin(v_uv.y * 2.1 + v_uv.x * 6.2831) * 0.45;
    float ridge = smoothstep(0.72, 0.22, abs(fract(a) - 0.5) * 2.0);
    float crack = step(0.7, noise(vec2(v_uv.x * 26.0, v_uv.y * 8.0)));
    albedo *= mix(0.42, 1.2, ridge) * (1.0 - crack * 0.35);
    albedo = mix(albedo, albedo * vec3(1.3, 0.94, 0.68), ridge * 0.7);
    float moss = smoothstep(0.35, 0.85, n.y) * step(0.5, noise(v_world.xz * 2.6 + v_world.y));
    albedo = mix(albedo, vec3(0.17, 0.42, 0.25) * (0.6 + noise(v_world.xz * 11.0) * 0.9), moss);
    rimPower = 1.5;
    emissive += ridge * 0.035;
  } else if (m == ${M.rock}) {
    float bed = noise(vec2(v_world.x * 1.4 + v_world.z * 0.8, v_world.y * 7.5));
    float crack = smoothstep(0.045, 0.0, abs(noise(vec2(v_world.x * 3.1 + v_world.y * 2.2, v_world.z * 3.1 - v_world.y * 1.4)) - 0.5));
    albedo *= (0.22 + bed * 0.95) * (1.0 - crack * 0.65);
    float moss = smoothstep(0.35, 0.8, n.y + noise(v_world.xy * 5.0) * 0.35 - 0.12) * step(0.4, noise(v_world.xz * 3.3 + v_world.y));
    albedo = mix(albedo, vec3(0.1, 0.34, 0.22) * (0.5 + noise(v_world.xz * 13.0 + v_world.y * 9.0)), moss);
    rimPower = 1.1;
    specular = 0.12;
  } else if (m == ${M.stone}) {
    albedo *= 0.75 + noise(v_world.xz * 7.0 + v_world.y * 5.0) * 0.55;
    rimPower = 0.9;
  } else if (m == ${M.ground}) {
    float speck = noise(v_world.xz * 9.0);
    albedo *= 0.62 + noise(v_world.xz * 2.6) * 0.5 + step(0.72, speck) * 0.55;
    rimPower = 0.0;
  } else if (m == ${M.grass}) {
    wrap = 0.75;
    ao = mix(0.28, 1.05, v_uv.y);
    rimPower = 0.15;
  } else if (m == ${M.leaf}) {
    wrap = 0.55;
    ao = 0.72 + 0.28 * smoothstep(0.0, 1.0, v_uv.y);
    rimPower = 0.35;
  } else if (m == ${M.moss}) {
    wrap = 0.6;
    rimPower = 0.3;
  } else if (m == ${M.flower}) {
    wrap = 0.7;
    rimPower = 0.2;
  } else if (m == ${M.wood}) {
    albedo *= 0.72 + noise(vec2(v_uv.x * 3.0 + v_world.x * 4.0, v_world.y * 26.0)) * 0.6;
    rimPower = 0.8;
  } else if (m == ${M.torii}) {
    albedo *= 0.8 + noise(vec2(v_world.x * 9.0, v_world.y * 3.0)) * 0.4;
    rimPower = 1.0;
    specular = 0.25;
  } else if (m == ${M.creature}) {
    wrap = 0.35;
    rimPower = 0.55;
    specular = 0.2;
    gloss = 40.0;
  } else if (m == ${M.eye}) {
    rimPower = 0.0;
    specular = 0.6;
    gloss = 80.0;
  } else if (m == ${M.metal}) {
    specular = 0.7;
    rimPower = 0.9;
  } else if (m == ${M.cloth} || m == ${M.paper}) {
    wrap = 0.4;
  }

  float lit = shadowAt(v_world, n);
  float facing = dot(n, u_sunDir);
  float diffuse = clamp((facing + wrap) / (1.0 + wrap), 0.0, 1.0);
  if (wrap > 0.0) diffuse += max(-facing, 0.0) * 0.22;
  // Kuoggle blocks a little of the light falling on whatever it stands on.
  float contact = 1.0 - smoothstep(0.15, u_contact.w, length(v_world.xz - u_contact.xz));
  contact *= step(v_world.y, u_contact.y + 0.04) * (1.0 - step(float(${M.creature}) - 0.5, float(m)) * step(float(m), float(${M.eye}) + 0.5));
  ao *= 1.0 - contact * 0.6;

  vec3 light = mix(u_bounce, u_sky, n.y * 0.5 + 0.5) * ao + u_sun * diffuse * lit * (0.6 + 0.4 * ao);
  vec3 shine = vec3(0.0);
  for (int i = 0; i < u_lightCount; i++) {
    vec3 d = u_lights[i].xyz - v_world;
    float dist = length(d);
    float att = clamp(1.0 - dist / u_lights[i].w, 0.0, 1.0);
    if (att <= 0.0) continue;
    att *= att;
    vec3 l = d / max(dist, 0.001);
    float f = dot(n, l);
    float k = clamp((f + wrap) / (1.0 + wrap), 0.0, 1.0) + (wrap > 0.0 ? max(-f, 0.0) * 0.2 : 0.0);
    light += u_lightColor[i] * att * k * ao;
    if (specular > 0.0) shine += u_lightColor[i] * att * pow(max(dot(n, normalize(l + view)), 0.0), gloss);
  }
  vec3 color = albedo * light;
  if (specular > 0.0) {
    shine += u_sun * pow(max(dot(n, normalize(u_sunDir + view)), 0.0), gloss) * lit;
    color += shine * specular;
  }
  // Moonlight catching edges is what makes shapes read in the dark.
  float rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0);
  color += (u_sun * 0.55 + u_sky) * rim * rimPower * (0.35 + 0.65 * lit) * (albedo * 0.8 + 0.12);
  if (m == ${M.bark}) color += vec3(0.34, 0.15, 0.05) * pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.0);
  color += v_color.rgb * emissive;
  color = mix(color, u_fog, smoothstep(u_fogRange.x, u_fogRange.y, depth));

  float fade = 1.0;
  if (m == ${M.ground} || m == ${M.grass} || m == ${M.flower} || m == ${M.path}) {
    float r = length((v_world.xz - u_island.xy) / u_island.zw) + (noise(v_world.xz * 1.4) - 0.5) * 0.3;
    fade = 1.0 - smoothstep(1.04, 1.48, r);
  }
  o_color = vec4(aces(color), fade);
  o_info = vec4(float(m) / 255.0, packDepth(depth), 1.0);
  o_glow = vec4(clamp(v_color.rgb * emissive * 0.6, 0.0, 1.0) * fade, 1.0);
}
`;

export const waterFragment = `${header}
${noise}
${lighting}
in vec3 v_world;
in vec2 v_uv;
flat in int v_material;
uniform float u_time;
uniform sampler2D u_reflection;
uniform vec2 u_resolution;
uniform vec4 u_ripples[12];
uniform vec4 u_koi[3];
uniform vec4 u_moon;
uniform vec3 u_foot;
uniform vec4 u_island;
layout(location = 0) out vec4 o_color;
layout(location = 1) out vec4 o_info;
layout(location = 2) out vec4 o_glow;

void main() {
  vec2 p = v_world.xz;
  float t = u_time;
  bool stream = v_material == ${M.stream};
  float shore = v_uv.x;
  vec2 g = vec2(0.0);
  g.x += sin(p.x * 5.6 + t * 1.6 + sin(p.y * 3.1)) * 0.05 + sin(p.y * 4.4 - t * 1.2) * 0.035;
  g.y += cos(p.y * 6.9 - t * 1.4 + sin(p.x * 2.7)) * 0.05 + cos(p.x * 5.3 + t * 0.9) * 0.03;
  float crest = 0.0;
  for (int i = 0; i < 12; i++) {
    vec4 r = u_ripples[i];
    if (r.w <= 0.0) continue;
    vec2 d = p - r.xy;
    float dist = length(d);
    float ring = exp(-pow((dist - r.z) * 11.0, 2.0)) * r.w;
    g += (d / max(dist, 0.001)) * ring * 0.5 * cos((dist - r.z) * 24.0);
    crest += ring;
  }
  // Water pouring in keeps the pool near the falls busy.
  vec2 fromFoot = p - u_foot.xz;
  float churn = smoothstep(1.6, 0.2, length(fromFoot));
  g += normalize(fromFoot + 0.001) * sin(length(fromFoot) * 13.0 - t * 6.0) * 0.09 * churn;

  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 view = normalize(u_eye - v_world);
  vec2 screen = gl_FragCoord.xy / u_resolution;
  vec3 mirrored = texture(u_reflection, screen + g * 0.11).rgb;
  float fresnel = 0.32 + 0.68 * pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0);
  float lit = shadowAt(v_world, vec3(0, 1, 0));
  vec3 color = vec3(0.008, 0.032, 0.05) + mirrored * fresnel * 0.95;
  vec3 glow = vec3(0.0);

  if (stream) {
    vec2 q = vec2(p.x * 3.2 + sin(p.y * 2.0) * 0.6, p.y * 1.7 - t * 1.5);
    float flow = noise(q * 1.6) * 0.65 + noise(q * 4.1) * 0.35;
    vec3 teal = vec3(0.04, 0.32, 0.36);
    color = mix(color, teal, 0.62) + vec3(0.12, 0.55, 0.55) * smoothstep(0.55, 0.8, flow) + vec3(0.55, 0.9, 0.9) * smoothstep(0.76, 0.86, flow);
    glow += vec3(0.02, 0.2, 0.22) * smoothstep(0.55, 0.85, flow);
  } else {
    float dash = step(0.9, sin(p.y * 15.0 + noise(vec2(p.x * 1.8, p.y * 1.2) + t * 0.12) * 9.0)) * step(0.56, noise(vec2(p.x * 2.8 - t * 0.25, p.y * 6.0)));
    color += vec3(0.05, 0.2, 0.27) * dash + vec3(0.02, 0.1, 0.13) * step(0.66, noise(p * 3.0 + vec2(t * 0.2, -t * 0.14)));
  }

  // The moon, lying on the pond.
  vec2 md = (p - u_moon.xy + g * 1.6) / u_moon.z;
  float r = length(md);
  if (r < 1.2 && !stream) {
    float crater = noise(md * 3.4 + 7.0) * 0.7 + noise(md * 8.0) * 0.3;
    vec3 face = vec3(0.62, 0.72, 0.92) * (0.62 + crater * 0.6);
    color = mix(color, face, smoothstep(1.02, 0.9, r) * u_moon.w);
    glow += vec3(0.2, 0.28, 0.45) * smoothstep(1.2, 0.3, r) * u_moon.w * 0.45;
  }

  // Koi gliding just under the surface.
  for (int i = 0; i < 3; i++) {
    vec4 k = u_koi[i];
    vec2 d = p - k.xy + g * 0.9;
    float c = cos(k.z), s = sin(k.z);
    vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
    q.y += sin(q.x * 9.0 + t * 7.0 + float(i)) * 0.025 * smoothstep(0.1, -0.3, q.x);
    float body = length(q / vec2(0.27, 0.075)) - 1.0;
    float tail = length((q + vec2(0.3, 0.0)) / vec2(0.11, 0.1)) - 1.0;
    float fish = 1.0 - smoothstep(-0.15, 0.25, min(body, tail));
    if (fish > 0.0) {
      float marking = step(0.52, noise(q * 11.0 + float(i) * 7.0));
      vec3 hide = mix(vec3(0.95, 0.4, 0.08), vec3(0.88, 0.86, 0.8), marking) * k.w;
      color = mix(color, hide, fish * 0.85);
      glow += hide * fish * 0.12;
    }
  }

  color += vec3(0.18, 0.4, 0.45) * crest * 0.9;
  float foam = smoothstep(0.84, 1.0, shore) * step(0.45, noise(p * 9.0 + vec2(t * 0.7, -t * 0.4)));
  color += vec3(0.1, 0.24, 0.26) * foam;
  float spray = smoothstep(1.05, 0.15, length(fromFoot * vec2(1.0, 1.35))) * step(0.42, noise(p * 10.0 - vec2(0.0, t * 2.2)));
  color = mix(color, vec3(0.7, 0.82, 0.95), spray);
  glow += vec3(0.1, 0.16, 0.24) * spray;

  float glint = step(0.52, noise(vec2(p.x * 7.0 + t * 0.4, p.y * 17.0 - t * 0.9)));
  vec3 shine = u_sun * pow(max(dot(n, normalize(u_sunDir + view)), 0.0), 140.0) * lit * glint;
  for (int i = 0; i < u_lightCount; i++) {
    vec3 d = u_lights[i].xyz - v_world;
    float dist = length(d);
    float att = clamp(1.0 - dist / (u_lights[i].w * 1.8), 0.0, 1.0);
    if (att <= 0.0) continue;
    shine += u_lightColor[i] * att * pow(max(dot(n, normalize(d / dist + view)), 0.0), 220.0) * glint;
    color += u_lightColor[i] * att * att * vec3(0.03, 0.06, 0.07);
  }
  color += shine;
  color *= 0.72 + 0.28 * lit;
  float depth = dot(v_world - u_eye, u_forward);
  color = mix(color, u_fog, smoothstep(u_fogRange.x, u_fogRange.y, depth));
  float fade = 1.0 - smoothstep(1.04, 1.49, length((p - u_island.xy) / u_island.zw));
  o_color = vec4(aces(color), fade);
  o_info = vec4(float(v_material) / 255.0, packDepth(depth), 1.0);
  o_glow = vec4(glow * fade, 1.0);
}
`;

export const fallFragment = `${header}
${noise}
${lighting}
in vec3 v_world;
in vec2 v_uv;
in float v_seed;
flat in int v_material;
uniform float u_time;
layout(location = 0) out vec4 o_color;
layout(location = 1) out vec4 o_info;
layout(location = 2) out vec4 o_glow;

void main() {
  float u = v_uv.x, along = v_uv.y;
  float flow = along * 2.6 - u_time * 2.4;
  float streak = noise(vec2(u * 7.0 + v_seed * 3.0, flow * 1.1)) * 0.6 + noise(vec2(u * 19.0, flow * 2.6 + v_seed)) * 0.4;
  float body = streak - abs(u) * abs(u) * 0.25;
  if (body < 0.34) discard;
  vec3 color = mix(vec3(0.12, 0.3, 0.52), vec3(0.92, 0.96, 1.0), smoothstep(0.42, 0.78, body));
  vec3 light = u_sky * 1.2 + u_sun * 0.65 + vec3(0.22, 0.26, 0.34);
  for (int i = 0; i < u_lightCount; i++) {
    float att = clamp(1.0 - length(u_lights[i].xyz - v_world) / (u_lights[i].w * 1.3), 0.0, 1.0);
    light += u_lightColor[i] * att * att * 0.7;
  }
  color *= light;
  float depth = dot(v_world - u_eye, u_forward);
  o_color = vec4(aces(color), 1.0);
  o_info = vec4(float(v_material) / 255.0, packDepth(depth), 1.0);
  o_glow = vec4(vec3(0.07, 0.11, 0.17) * smoothstep(0.55, 0.85, body), 1.0);
}
`;

export const depthFragment = `${header}
void main() {}
`;

/** One triangle over the whole target. */
export const fullVertex = `${header}
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const cellFragment = `${header}
uniform sampler2D u_color;
uniform sampler2D u_info;
uniform sampler2D u_descriptors;
uniform sampler2D u_sets;
uniform vec2 u_grid;
uniform float u_contrast;
uniform bool u_dissolve;
layout(location = 0) out vec4 o_glyph;
layout(location = 1) out vec4 o_fg;

float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float clumps(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(vec3(i, 9.0)), hash(vec3(i + vec2(1, 0), 9.0)), u.x), mix(hash(vec3(i + vec2(0, 1), 9.0)), hash(vec3(i + vec2(1, 1), 9.0)), u.x), u.y);
}
${fading}

float depthOf(ivec2 cell) {
  if (cell.x < 0 || cell.y < 0 || cell.x >= int(u_grid.x) || cell.y >= int(u_grid.y)) return 64.0;
  vec4 a = texelFetch(u_info, cell * ivec2(${SAMPLE_X}, ${SAMPLE_Y}) + ivec2(${SAMPLE_X / 2}, ${SAMPLE_Y / 2}), 0);
  return a.r > 0.0 ? (a.g + a.b / 255.0) * 64.0 : 64.0;
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  ivec2 origin = cell * ivec2(${SAMPLE_X}, ${SAMPLE_Y});
  float lum[18];
  vec3 sum = vec3(0.0), bright = vec3(0.0);
  float weight = 0.0, fade = 0.0, peak = 0.0, best = -1.0, depth = 64.0;
  int material = 0, covered = 0, pupil = 0;
  vec3 dark = vec3(0.0);
  for (int j = 0; j < 6; j++) {
    for (int i = 0; i < 3; i++) {
      // Row 0 of a glyph is its top; textures count from the bottom.
      ivec2 at = origin + ivec2(i * 2, (5 - j) * 2);
      vec4 c = (texelFetch(u_color, at, 0) + texelFetch(u_color, at + ivec2(1, 0), 0) + texelFetch(u_color, at + ivec2(0, 1), 0) + texelFetch(u_color, at + ivec2(1, 1), 0)) * 0.25;
      vec4 info = texelFetch(u_info, at + ivec2(j & 1, i & 1), 0);
      int id = int(info.r * 255.0 + 0.5);
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      lum[j * 3 + i] = l;
      peak = max(peak, l);
      if (id > 0) {
        covered++;
        fade += c.a;
        sum += c.rgb;
        float w = l * l + 0.002;
        bright += c.rgb * w;
        weight += w;
        if (l > best) { best = l; material = id; depth = (info.g + info.b / 255.0) * 64.0; }
        if (id == ${M.eye} && l < 0.13) { pupil++; dark += c.rgb; }
      }
    }
  }
  if (covered == 0) { o_glyph = vec4(0.0); o_fg = vec4(0.0); return; }

  float coverage = float(covered) / 18.0;
  fade /= float(covered);
  vec3 base = mix(sum / float(covered), bright / weight, u_dissolve ? 0.6 : 0.15);
  if (!u_dissolve && pupil >= 4) { base = dark / float(pupil); material = ${M.eye}; }
  // A little more contrast, so the big shapes carry at a glance.
  if (u_dissolve) base = mix(base, base * base * (3.0 - 2.0 * base), 0.34);
  // Kuoggle reads by colour more than by texture, so its colour is kept rich.
  if (!u_dissolve) base = clamp(mix(vec3(dot(base, vec3(0.299, 0.587, 0.114))), base, 1.22), 0.0, 1.0);

  // Dim cells still get light marks, so the darkness has texture.
  float density = mix(0.2, 0.6, smoothstep(0.012, 0.5, peak));
  float target[18];
  for (int k = 0; k < 18; k++) {
    float t = peak > 0.0 ? pow(lum[k] / peak, u_contrast) : 0.0;
    target[k] = t * density * 1.3 + (hash(vec3(cell, float(k))) - 0.5) * 0.13;
  }
  int glyph = 0;
  float nearest = 1e9, inked = 0.1;
  for (int s = 0; s < ${SET_WIDTH}; s++) {
    int g = int(texelFetch(u_sets, ivec2(s, min(material, ${MATERIALS - 1})), 0).r * 255.0 + 0.5) - 1;
    if (g < 0) break;
    float d = hash(vec3(cell.yx, float(g))) * 0.06;
    for (int k = 0; k < 18; k++) {
      float e = target[k] - texelFetch(u_descriptors, ivec2(k, g), 0).r;
      d += e * e;
    }
    if (d < nearest) { nearest = d; glyph = g; inked = texelFetch(u_descriptors, ivec2(18, g), 0).r; }
  }

  float backing = 0.42;
  if (material == ${M.grass} || material == ${M.leaf} || material == ${M.moss}) backing = 0.32;
  else if (material == ${M.water} || material == ${M.stream}) backing = 0.62;
  else if (material == ${M.fall}) backing = 0.42;
  else if (material == ${M.creature}) backing = 0.74;
  else if (material == ${M.eye}) backing = 0.96;
  else if (material == ${M.torii} || material == ${M.cloth}) backing = 0.6;
  else if (material == ${M.lantern}) backing = 0.8;
  else if (material == ${M.bark}) backing = 0.36;
  else if (material == ${M.ground}) backing = 0.55;
  else if (material == ${M.rock} || material == ${M.stone}) backing = 0.4;

  // Outline the edge of solid things, stroke following the edge.
  float edge = 0.0;
  if (material == ${M.bark} || material == ${M.rock} || material == ${M.stone} || material == ${M.wood} || material == ${M.torii} || material == ${M.lantern} || material == ${M.paper} || material == ${M.metal} || material == ${M.cloth}) {
    float l = depthOf(cell + ivec2(-1, 0)), r = depthOf(cell + ivec2(1, 0)), u = depthOf(cell + ivec2(0, 1)), d = depthOf(cell + ivec2(0, -1));
    if (max(max(l, r), max(u, d)) - depth > 0.55) {
      float gx = min(r, depth + 3.0) - min(l, depth + 3.0), gy = min(u, depth + 3.0) - min(d, depth + 3.0);
      int stroke = abs(gx) > abs(gy) * 2.0 ? ${"124 - 32"} : abs(gy) > abs(gx) * 2.0 ? (gy > 0.0 ? ${"45 - 32"} : ${"95 - 32"}) : (gx * gy > 0.0 ? ${"92 - 32"} : ${"47 - 32"});
      glyph = stroke;
      inked = 0.14;
      edge = 1.0;
      backing *= 0.6;
    }
  }

  // Keep the cell as bright as the scene was, given how much of it is inked.
  float reach = backing + (1.0 - backing) * clamp(inked * 1.5, 0.08, 0.9);
  vec3 fg = base * clamp(0.92 / reach, 1.0, 2.3);
  float over = max(fg.r, max(fg.g, fg.b));
  if (over > 1.0) fg /= over;
  if (edge > 0.0) {
    // Outlines take a colour of their own: copper bark, slate rock, a mint edge on Kuoggle.
    vec3 line = min(fg * 1.45 + 0.04, vec3(1.0));
    if (material == ${M.bark}) line = mix(line, vec3(0.82, 0.47, 0.22), 0.65);
    else if (material == ${M.rock} || material == ${M.stone}) line = mix(line, vec3(0.34, 0.47, 0.66), 0.5);
    else if (material == ${M.torii}) line = mix(line, vec3(1.0, 0.45, 0.22), 0.6);
    fg = line;
  }

  float alpha = fade * smoothstep(0.0, 0.3, coverage);
  float solid = 1.0;
  if (u_dissolve) {
    float r = outward((vec2(cell) + 0.5) / u_grid) + (clumps(vec2(cell) * 0.065) - 0.5) * 0.3 + (clumps(vec2(cell) * 0.19) - 0.5) * 0.12;
    float here = fade * presence(r);
    alpha = smoothstep(0.0, 0.3, coverage);
    if (here < 0.999) {
      // Colour drains to the grey of the page's own characters.
      float grey = dot(fg, vec3(0.299, 0.587, 0.114));
      fg = mix(vec3(0.9, 0.95, 1.08) * (0.05 + grey * 0.42), fg, smoothstep(0.08, 0.9, here));
      // The ground behind each character goes before the character does.
      solid = smoothstep(0.45, 0.95, here);
      // Then things thin out, in clumps and one by one.
      float gone = mix(clumps(vec2(cell) * 0.3 + 17.0), hash(vec3(cell * 3, 7.0)), 0.6);
      if (here > gone) alpha *= mix(0.6, 1.0, smoothstep(0.0, 0.3, here - gone));
      else if (hash(vec3(cell, 3.0)) < here * 0.55) {
        int stray = int(hash(vec3(cell, 5.0)) * 5.0);
        glyph = stray == 0 ? ${"46 - 32"} : stray == 1 ? ${"58 - 32"} : stray == 2 ? ${"39 - 32"} : stray == 3 ? ${"45 - 32"} : ${"43 - 32"};
        fg = vec3(0.26, 0.28, 0.32) * (0.6 + 0.8 * hash(vec3(cell, 6.0)));
        solid = 0.0;
        alpha = 0.3 + here * 0.6;
      } else alpha = 0.0;
    }
  }

  o_glyph = vec4(float(glyph) / 255.0, float(material) / 255.0, solid, alpha);
  o_fg = vec4(fg, backing);
}
`;

export const compositeFragment = `${header}
uniform sampler2D u_cells;
uniform sampler2D u_colors;
uniform sampler2D u_atlas;
uniform sampler2D u_glow;
uniform sampler2D u_scene;
uniform vec2 u_cell;
uniform vec2 u_grid;
uniform vec2 u_origin;
uniform vec2 u_canvas;
uniform vec4 u_trail[24];
uniform int u_letters[24];
uniform float u_time;
uniform float u_outline;
uniform float u_bloom;
out vec4 o_color;

float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
${fading}

void main() {
  vec2 px = vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y) - u_origin;
  ivec2 size = ivec2(u_cell), grid = ivec2(u_grid);
  ivec2 cell = ivec2(floor(px / u_cell));
  bool inside = cell.x >= 0 && cell.y >= 0 && cell.x < grid.x && cell.y < grid.y && px.x >= 0.0 && px.y >= 0.0;
  vec3 color = vec3(0.0);
  float alpha = 0.0, cover = 0.0;
  if (inside) {
    ivec2 at = ivec2(cell.x, grid.y - 1 - cell.y);
    vec4 g = texelFetch(u_cells, at, 0);
    vec4 f = texelFetch(u_colors, at, 0);
    int glyph = int(g.r * 255.0 + 0.5);
    vec3 fg = f.rgb;
    float backing = f.a;
    alpha = g.a;

    // The visitor's cursor drags loose characters through the picture.
    vec2 centre = (vec2(cell) + 0.5) * u_cell + u_origin;
    float wake = 0.0;
    for (int i = 0; i < 24; i++) {
      vec4 p = u_trail[i];
      if (p.z <= 0.0) continue;
      wake = max(wake, p.z * (1.0 - smoothstep(p.w * 0.2, p.w, distance(centre, p.xy))));
    }
    if (wake > 0.0 && u_outline < 0.5 && alpha > 0.0) {
      float tick = floor(u_time * 9.0 + hash(vec3(cell, 1.0)) * 9.0);
      if (hash(vec3(cell, tick)) < wake * 0.78) {
        glyph = u_letters[int(hash(vec3(cell.yx, tick + 3.0)) * 23.99)];
        fg = mix(fg, max(fg * 1.9, vec3(0.62, 0.68, 0.76)), wake);
        backing *= 1.0 - wake * 0.5;
      } else fg = mix(fg, fg * 1.45 + 0.02, wake);
    }

    ivec2 local = ivec2(px) - cell * size;
    float ink = texelFetch(u_atlas, ivec2((glyph % 16) * size.x + local.x, (glyph / 16) * size.y + local.y), 0).a;
    float solid = g.b;
    color = mix(fg * backing * solid, fg, ink);
    cover = alpha * mix(solid, 1.0, ink);

    // Kuoggle keeps a thin dark outline so it never melts into the grass.
    if (u_outline > 0.5 && alpha < 0.3) {
      float near = 0.0;
      for (int k = 0; k < 4; k++) {
        ivec2 o = k == 0 ? ivec2(1, 0) : k == 1 ? ivec2(-1, 0) : k == 2 ? ivec2(0, 1) : ivec2(0, -1);
        ivec2 q = at + o;
        if (q.x >= 0 && q.y >= 0 && q.x < grid.x && q.y < grid.y) near = max(near, texelFetch(u_cells, q, 0).a);
      }
      if (near > 0.5) { color = vec3(0.004, 0.02, 0.016); alpha = cover = 0.72; }
    }
  }

  vec3 bloom = vec3(0.0);
  if (u_bloom > 0.0) {
    vec2 uv = vec2(px.x, u_grid.y * u_cell.y - px.y) / (u_grid * u_cell);
    bloom =(textureLod(u_glow, uv, 2.0).rgb * 0.45 + textureLod(u_glow, uv, 3.5).rgb * 0.75 + textureLod(u_glow, uv, 5.0).rgb * 0.8) * u_bloom;
    bloom *= presence(outward(uv));
  }
  float haze = clamp(max(bloom.r, max(bloom.g, bloom.b)), 0.0, 1.0);
  o_color = vec4(color * alpha + bloom * (1.0 - cover * 0.35), clamp(cover + haze * (1.0 - cover) * 0.75, 0.0, 1.0));
}
`;

export const spriteVertex = `${header}
layout(location = 0) in vec4 a_rect;
layout(location = 1) in vec4 a_color;
layout(location = 2) in vec4 a_info;
uniform vec2 u_canvas;
out vec2 v_corner;
out vec4 v_color;
flat out vec4 v_info;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 px = a_rect.xy + (corner - 0.5) * a_rect.zw;
  gl_Position = vec4(px.x / u_canvas.x * 2.0 - 1.0, 1.0 - px.y / u_canvas.y * 2.0, 0.0, 1.0);
  v_corner = corner;
  v_color = a_color;
  v_info = a_info;
}
`;

/** kind 0 glyph, 1 soft glow, 2 flat ellipse, 3 rounded box. */
export const spriteFragment = `${header}
in vec2 v_corner;
in vec4 v_color;
flat in vec4 v_info;
uniform sampler2D u_atlas;
uniform sampler2D u_scene;
uniform vec2 u_canvas;
uniform vec2 u_sceneScale;
uniform vec2 u_sceneOffset;
uniform vec2 u_tile;
out vec4 o_color;
${fading}
void main() {
  int kind = int(v_info.z + 0.5);
  float additive = v_info.w;
  if (v_info.y > 0.0) {
    vec4 s = texture(u_scene, gl_FragCoord.xy * u_sceneScale + u_sceneOffset);
    if (s.r > 0.0 && (s.g + s.b / 255.0) * 64.0 < v_info.y - 0.3) discard;
  }
  float a = v_color.a;
  if (kind == 0) {
    int glyph = int(v_info.x + 0.5);
    vec2 tile = vec2(glyph % 16, glyph / 16);
    vec2 size = vec2(textureSize(u_atlas, 0));
    a *= texture(u_atlas, (tile + v_corner) * u_tile / size).a;
  } else if (kind == 1) {
    float d = length(v_corner * 2.0 - 1.0);
    a *= pow(max(1.0 - d, 0.0), 2.0);
  } else if (kind == 2) {
    float d = length(v_corner * 2.0 - 1.0);
    a *= 1.0 - smoothstep(0.8, 1.0, d);
  } else {
    vec2 q = abs(v_corner * 2.0 - 1.0);
    a *= (1.0 - smoothstep(0.82, 1.0, q.x)) * (1.0 - smoothstep(0.6, 1.0, q.y));
  }
  a *= presence(outward(gl_FragCoord.xy / u_canvas));
  if (a <= 0.003) discard;
  o_color = vec4(v_color.rgb * a, a * (1.0 - additive * 0.8));
}
`;
