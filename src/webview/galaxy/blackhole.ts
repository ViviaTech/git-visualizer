/**
 * The black hole in the centre: the first commit of main.
 *
 * Each pixel follows a ray of light that bends near the hole, so the glowing
 * disc behind it shows up as an arc above and below, as in a real one. Sizes in
 * here are in Schwarzschild radii: 1 is the point of no return.
 */
import { BackSide, Mesh, ShaderMaterial, SphereGeometry, type IUniform, type PerspectiveCamera } from 'three';

/** Radius of the dark circle you see, which is bigger than the hole because light bends. */
export const SHADOW = 2.6;
/** Outer edge of the glowing disc, and of the space where light is followed. */
const DISC = 7;
const REACH = 8;
/** It never gets smaller than this on screen (radius of the shadow, in pixels). */
const MIN_PX = 6;

const VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
uniform float uSize;
uniform float uTime;
uniform float uGlow;
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
/** Noise that repeats around the disc, so there is no seam. */
float noise(vec2 p, float wrap) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mod(i.y, wrap);
  float b = mod(i.y + 1.0, wrap);
  return mix(mix(hash(vec2(i.x, a)), hash(vec2(i.x + 1.0, a)), f.x), mix(hash(vec2(i.x, b)), hash(vec2(i.x + 1.0, b)), f.x), f.y);
}

/** Light and density of the disc where a ray crosses it. */
vec4 disc(vec3 p, vec3 ray) {
  float r = length(p.xz);
  if (r < 2.3 || r > ${DISC.toFixed(1)}) return vec4(0.0);
  float edge = smoothstep(2.3, 3.0, r) * (1.0 - smoothstep(4.2, ${DISC.toFixed(1)}, r));
  // The inside turns faster than the outside, which pulls the gas into streaks.
  float turn = atan(p.z, p.x) / 6.28318 + uTime * 0.05 + 1.1 / r;
  float gas = noise(vec2(r * 3.2, turn * 12.0), 12.0) * 0.6 + noise(vec2(r * 8.0 + 3.0, turn * 30.0), 30.0) * 0.4;
  float heat = 1.0 - (r - 2.3) / ${(DISC - 2.3).toFixed(1)};
  vec3 color = mix(vec3(0.75, 0.2, 0.06), vec3(1.0, 0.72, 0.42), heat * heat);
  // The side that moves towards you looks brighter.
  vec3 flow = normalize(vec3(p.z, 0.0, -p.x));
  float beam = pow(1.0 - dot(flow, ray) * 0.45, 2.5);
  float a = edge * (0.25 + 0.75 * gas);
  return vec4(color * a * beam * (0.5 + heat * 0.8), a * 0.8);
}

void main() {
  vec3 eye = cameraPosition / uSize;
  vec3 ray = normalize(vWorld / uSize - eye);
  float along = dot(eye, ray);
  float gap = along * along - dot(eye, eye) + ${(REACH * REACH).toFixed(1)};
  if (gap < 0.0) discard;
  vec3 p = eye + ray * max(0.0, -along - sqrt(gap));
  vec3 v = ray;
  vec3 spin = cross(p, v);
  float h2 = dot(spin, spin);
  vec3 light = vec3(0.0);
  float clear = 1.0;
  float closest = 1e3;
  bool fell = false;
  for (int i = 0; i < 90; i++) {
    float r = length(p);
    closest = min(closest, r);
    if (r < 1.0) { fell = true; break; }
    if (r > ${(REACH + 0.05).toFixed(2)} && dot(p, v) > 0.0) break;
    float dt = clamp(r * 0.11, 0.06, 0.6);
    v -= 1.5 * h2 * p / pow(r, 5.0) * dt;
    vec3 q = p + v * dt;
    if (p.y * q.y < 0.0) {
      vec4 d = disc(mix(p, q, p.y / (p.y - q.y)), normalize(v));
      light += d.rgb * clear;
      clear *= 1.0 - d.a;
    }
    p = q;
  }
  // The thin ring of light that just escapes.
  if (!fell) light += vec3(1.0, 0.8, 0.55) * exp(-abs(closest - 1.55) * 9.0) * 0.55 * clear;
  float fade = smoothstep(0.0, 14.0, gap);
  gl_FragColor = vec4(light * uGlow * fade, fell ? 1.0 : (1.0 - clear) * fade);
}`;

export class BlackHole {
  /** What you see. */
  readonly view: Mesh<SphereGeometry, ShaderMaterial>;
  /** An invisible ball that hides the stars and lines behind the hole. */
  readonly mask: Mesh<SphereGeometry, ShaderMaterial>;
  private size = 1;

  constructor(private base: number, time: IUniform) {
    this.view = new Mesh(
      new SphereGeometry(REACH * 1.02, 32, 20),
      new ShaderMaterial({
        uniforms: { uSize: { value: base }, uTime: time, uGlow: { value: 1 } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: BackSide,
        transparent: true,
        premultipliedAlpha: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mask = new Mesh(
      new SphereGeometry(SHADOW * 0.96, 32, 20),
      new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }', transparent: true, colorWrite: false }),
    );
  }

  set glow(v: number) {
    this.view.material.uniforms.uGlow.value = v;
    this.view.visible = this.mask.visible = v > 0;
  }

  /** Radius of the dark circle in world units. */
  get radius(): number {
    return this.size * SHADOW;
  }

  /** Fits its size to the distance, so you can still see it from far away. */
  update(camera: PerspectiveCamera, pixelsPerUnit: number): void {
    this.size = Math.max(this.base, (MIN_PX * camera.position.length()) / pixelsPerUnit / SHADOW);
    this.view.material.uniforms.uSize.value = this.size;
    for (const m of [this.view, this.mask]) m.scale.setScalar(this.size);
  }
}
