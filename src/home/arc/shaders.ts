export const LIGHTS = 8
export const FULLSCREEN = `#version 300 es
out vec2 uv;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = p; gl_Position = vec4(p * 2. - 1., 0, 1); }`

export const WIRE_VERTEX = `#version 300 es
layout(location=0) in vec4 ends; layout(location=1) in vec4 a; layout(location=2) in vec4 b; layout(location=3) in float width;
uniform vec2 size;
out vec2 local; out vec4 color; out vec2 uv; flat out float len; flat out float sigma;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1), d = ends.zw - ends.xy;
  len = max(length(d), .001); d /= len; sigma = width;
  float pad = width * 3.2 + 1.;
  local = vec2(mix(-pad, len + pad, corner.x), mix(-pad, pad, corner.y));
  vec2 p = (ends.xy + d * local.x + vec2(-d.y, d.x) * local.y) / size;
  color = mix(a, b, clamp(local.x / len, 0., 1.)); uv = vec2(p.x, 1. - p.y);
  gl_Position = vec4(uv * 2. - 1., 0, 1);
}`

// Exact Gaussian line integral (pieces join without beads). Alpha is the arc's own depth: it
// passes behind anything nearer to the camera.
export const WIRE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 local; in vec4 color; in vec2 uv; flat in float len; flat in float sigma; out vec4 outColor;
uniform sampler2D surface;
void main() {
  vec2 e = tanh(1.2 * vec2(local.x, local.x - len) / sigma);
  float line = exp(-local.y * local.y / (sigma * sigma)) * (e.x - e.y) * .5;
  float seen = smoothstep(-.03, .015, color.a - texture(surface, uv).b);
  outColor = vec4(color.rgb * line * seen, 1);
}`

// Out: normal.xy, nearness, conductance.
export const SURFACE = `#version 300 es
precision highp float;
in vec2 uv; out vec4 outColor;
uniform sampler2D scene; uniform vec2 texel;
void main() {
  vec4 here = texture(scene, uv); vec2 slope = vec2(0); float near = 0., total = 0., st = 0.;
  for (int y = -4; y <= 4; y++) for (int x = -4; x <= 4; x++) {
    vec2 o = vec2(x, y); float n = texture(scene, uv + o * texel).g;
    float w = exp(-dot(o, o) / 9.) * exp(-pow((n - here.g) / .06, 2.));
    slope += o * (n - here.g) * w; st += dot(o, o) * w * .5; near += n * w; total += w;
  }
  outColor = vec4(-slope / max(st, .001) * 55., near / total, here.r);
}`

// Each arc is a string of small lamps in the scene. Inverse square, facing, and real shadows:
// walk from the surface toward the lamp and see whether something nearer is in the way.
export const LIGHT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 outColor;
uniform sampler2D surface, photo; uniform vec2 css; uniform vec4 lamps[${LIGHTS}]; uniform float seed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec4 s = texture(surface, uv);
  float Z = css.y * .75;
  vec3 p = vec3(uv * css, s.b * Z);
  vec2 t = 1.5 / css; vec3 k = vec3(.3, .4, .3);
  vec2 relief = vec2(dot(texture(photo, uv + vec2(t.x, 0)).rgb - texture(photo, uv - vec2(t.x, 0)).rgb, k),
                     dot(texture(photo, uv + vec2(0, t.y)).rgb - texture(photo, uv - vec2(0, t.y)).rgb, k));
  vec3 n = normalize(vec3(s.xy - relief * 1.3, 1));
  float metal = smoothstep(.5, .95, s.a), diffuse = 0., gloss = 0., jitter = hash(gl_FragCoord.xy + seed);
  for (int i = 0; i < ${LIGHTS}; i++) {
    vec4 lamp = lamps[i]; if (lamp.w <= 0.) continue;
    vec3 to = vec3(lamp.xy, lamp.z * Z) - p; float d2 = dot(to, to); vec3 l = to / sqrt(d2 + .01);
    float lit = 1.;
    for (int j = 0; j < 12; j++) {
      float f = (float(j) + jitter) / 12.; f = mix(.03, .92, f);
      vec3 q = p + to * f; float over = texture(surface, q.xy / css).b * Z - q.z;
      // Thin things block; a far bigger step is the edge of the depth map, not a wall.
      lit = min(lit, 1. - smoothstep(4., 11., over) * (1. - smoothstep(90., 170., over)));
    }
    float fall = lamp.w / (d2 + 260.);
    diffuse += fall * max(0., dot(n, l) * .9 + .1) * lit;
    vec3 h = normalize(l + vec3(0, 0, 1));
    gloss += fall * metal * pow(max(dot(n, h), 0.), 60.) * lit;
  }
  outColor = vec4(diffuse, gloss, 0, 1);
}`

export const DOWN = `#version 300 es
precision highp float;
in vec2 uv; out vec4 outColor; uniform sampler2D source; uniform vec2 texel;
vec4 tap(vec2 o) { return min(texture(source, uv + o * texel), vec4(60)); }
void main() {
  outColor = tap(vec2(0)) * .25 + (tap(vec2(1)) + tap(vec2(-1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1))) * .125
    + (tap(vec2(2, 0)) + tap(vec2(-2, 0)) + tap(vec2(0, 2)) + tap(vec2(0, -2))) * .0625;
}`
export const UP = `#version 300 es
precision highp float;
in vec2 uv; out vec4 outColor; uniform sampler2D source, coarse; uniform vec2 texel;
void main() {
  vec4 c = vec4(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    c += texture(coarse, uv + vec2(x, y) * texel) * float((2 - abs(x)) * (2 - abs(y))) / 16.;
  outColor = texture(source, uv) + c * .9;
}`

export const COMPOSITE = `#version 300 es
precision highp float;
in vec2 uv; out vec4 outColor;
uniform sampler2D photo, wires, light, glare; uniform vec2 css; uniform float exposure, fade, seed;
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
vec3 toDisplay(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float grain(vec2 p) { vec2 i = floor(p), f = fract(p); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y) - .5; }
void main() {
  vec3 base = toLinear(texture(photo, uv).rgb);
  float luma = dot(base, vec3(.3, .5, .2));
  vec2 e = texture(light, uv).rg;
  vec3 flash = vec3(.80, .86, 1.);
  // The surface's own color, with some of the daylight's shading taken back out.
  // Near black, hue is only sensor noise, so it is not trusted.
  vec3 hue = mix(vec3(luma), base, smoothstep(.0, .06, luma));
  vec3 albedo = mix(hue, hue / (luma + .18) * .3, .45);
  vec3 added = flash * (e.x * albedo * 1.7 + e.y * .5);
  // Stopping down darkens midtones; blown-out sky and lamps were far past white and stay there.
  float clipped = smoothstep(.55, 1., max(base.r, max(base.g, base.b)));
  vec3 lit = 1. - (1. - min(base * mix(exposure, 1., clipped * .75), 1.)) * exp(-added);
  vec3 arc = texture(wires, uv).rgb + texture(glare, uv).rgb * .045;
  vec3 color = 1. - (1. - lit) * exp(-arc);
  color = toDisplay(color);
  // The same sensor recorded the arc: a little grain where light was added.
  color += grain(uv * css / 1.1 + seed * 91.) * .045 * clamp(dot(added + arc, vec3(.4)), 0., 1.) + (hash(gl_FragCoord.xy + seed) - .5) / 255.;
  outColor = vec4(clamp(color, 0., 1.) * fade, fade);
}`
