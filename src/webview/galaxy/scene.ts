/**
 * The WebGL side of the galaxy: stars (commits), routes (branches and merges),
 * and the scenery around them (dust, nebulae, background stars).
 *
 * Only commits are bright and coloured. The scenery is dim and never clickable,
 * so it can't be mistaken for history.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineSegments,
  PerspectiveCamera,
  Points,
  RepeatWrapping,
  LinearFilter,
  MaxEquation,
  Mesh,
  OneFactor,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
  type IUniform,
} from 'three';
import { hash01, type Galaxy } from '../../core/galaxy';
import type { GraphData } from '../../core/types';
import { BlackHole } from './blackhole';
import { Moons } from './moons';

export const SPACE = '#05060d';
const FOV = 50;

type Uniforms = Record<string, IUniform>;

/** `behind` lets the black hole cover it. */
const additive = (uniforms: Uniforms, vertexShader: string, fragmentShader: string, behind = true) =>
  new ShaderMaterial({ uniforms, vertexShader, fragmentShader, blending: AdditiveBlending, transparent: true, depthTest: behind, depthWrite: false });

/** Repeatable random numbers. */
function random(seed: number): () => number {
  let s = Math.floor(seed * 4294967296) | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Roughly a bell curve, from -1.5 to 1.5. */
const bell = (r: () => number) => r() + r() + r() - 1.5;

/** Soft cloud noise that tiles, for the nebulae. */
function cloudTexture(): DataTexture {
  const size = 128;
  const rnd = random(0.42);
  const sum = new Float32Array(size * size);
  for (let cells = 4, amp = 1; cells <= 64; cells *= 2, amp *= 0.55) {
    const grid = Float32Array.from({ length: cells * cells }, rnd);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells;
        const gy = (y / size) * cells;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const fx = (gx - x0) ** 2 * (3 - 2 * (gx - x0));
        const fy = (gy - y0) ** 2 * (3 - 2 * (gy - y0));
        const v = (cx: number, cy: number) => grid[(cy % cells) * cells + (cx % cells)];
        const top = v(x0, y0) * (1 - fx) + v(x0 + 1, y0) * fx;
        const bottom = v(x0, y0 + 1) * (1 - fx) + v(x0 + 1, y0 + 1) * fx;
        sum[y * size + x] += (top * (1 - fy) + bottom * fy) * amp;
      }
    }
  }
  const bytes = new Uint8Array(size * size * 4);
  sum.forEach((v, i) => bytes.fill(Math.min(255, (v / 2.2) * 255), i * 4, i * 4 + 4));
  const tex = new DataTexture(bytes, size, size);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const STAR_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aSize;
attribute float aGlow;
attribute float aFrom;
attribute float aSeed;
uniform float uFade;
uniform float uPx;
uniform float uDpr;
uniform float uTime;
uniform float uMaxStar;
uniform float uFarStar;
uniform float uFarGlow;
uniform float uFarWhite;
varying float vWhite;
varying vec3 vColor;
varying float vGlow;
varying float vBig;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
  float r = aSize * uPx / d;
  // From afar every star would be the same dot. Where size means something, big ones stay bigger.
  float shown = clamp(r, (1.15 + max(0.0, aSize - 0.7) * uFarStar) * uDpr, uMaxStar * uDpr);
  gl_PointSize = shown * 8.0;
  float twinkle = 1.0 + 0.14 * sin(uTime * (0.7 + aSeed * 1.6) + aSeed * 40.0);
  vGlow = mix(aFrom, aGlow, uFade) * step(0.01, aSize) * twinkle * mix(uFarGlow, 1.0, clamp(r / shown, 0.0, 1.0)) * smoothstep(1.0, 5.0, d);
  vWhite = mix(uFarWhite, 0.72, clamp(r / shown, 0.0, 1.0));
  vBig = smoothstep(4.0 * uDpr, 14.0 * uDpr, shown);
  vColor = color;
}`;
const STAR_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vGlow;
varying float vBig;
varying float vWhite;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float q = length(p);
  if (q > 1.0) discard;
  float core = 1.0 - smoothstep(0.10, 0.22, q);
  float halo = pow(1.0 - q, 3.0);
  float rays = (max(0.0, 1.0 - abs(p.x) * 34.0) + max(0.0, 1.0 - abs(p.y) * 34.0)) * (1.0 - q) * (1.0 - q) * vBig;
  vec3 c = vColor * (halo * 0.7 + rays * 0.5) + mix(vColor, vec3(1.0), vWhite) * core;
  gl_FragColor = vec4(c * vGlow, 1.0);
}`;

/** Light around commits that are new since the last visit: a soft dot from afar, a thin ring up close. */
const HALO_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aGlow;
attribute float aFrom;
attribute float aSeed;
uniform float uFade;
uniform float uPx;
uniform float uDpr;
uniform float uTime;
uniform float uMaxStar;
uniform float uPicked;
varying float vGlow;
varying float vNear;
varying float vWidth;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
  float star = min(aSize * uPx / d, uMaxStar * uDpr);
  vNear = smoothstep(1.5 * uDpr, 6.0 * uDpr, star);
  float breath = sin(uTime * 1.1 + aSeed * 40.0);
  float ring = star * 0.95 + mix(4.2, 4.0 + breath * 0.7, vNear) * uDpr;
  gl_PointSize = ring * 4.0;
  vWidth = 0.8 * uDpr / ring;
  // The selected star has its own marker.
  float picked = 1.0 - step(abs(float(gl_VertexID) - uPicked), 0.5);
  vGlow = mix(aFrom, aGlow, uFade) * step(0.01, aSize) * picked * (0.88 + 0.12 * breath) * smoothstep(1.0, 5.0, d);
}`;
const HALO_FRAGMENT = /* glsl */ `
varying float vGlow;
varying float vNear;
varying float vWidth;
void main() {
  // 1 is where the ring goes, 2 is the edge.
  float q = length(gl_PointCoord * 2.0 - 1.0) * 2.0;
  if (q > 2.0) discard;
  float soft = 1.0 - smoothstep(0.0, 2.0, q);
  float ring = exp(-pow((q - 1.0) / vWidth, 2.0));
  float outside = smoothstep(0.85, 1.0, q) * pow(1.0 - smoothstep(1.0, 2.0, q), 2.0);
  float light = mix(soft * 0.95, max(ring * 0.95, outside * 0.42), vNear);
  gl_FragColor = vec4(vec3(0.22, 0.64, 1.0) * light * vGlow, 1.0);
}`;

const ROUTE_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aGlow;
attribute float aFrom;
attribute float aGen;
uniform float uFade;
uniform float uFarLine;
attribute float aPulse;
varying vec3 vColor;
varying float vGlow;
varying float vGen;
varying float vPulse;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vColor = color;
  vGlow = mix(aFrom, aGlow, uFade) * smoothstep(0.5, 6.0, -mv.z) * mix(1.0, uFarLine, smoothstep(250.0, 1200.0, -mv.z));
  vGen = aGen;
  vPulse = aPulse;
}`;
const ROUTE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uMotion;
varying vec3 vColor;
varying float vGlow;
varying float vGen;
varying float vPulse;
void main() {
  float t = fract(vGen / 18.0 - uTime * 0.35);
  float pulse = vPulse * uMotion * smoothstep(0.75, 1.0, t);
  gl_FragColor = vec4((vColor * (1.0 + pulse) + vec3(pulse * 0.45)) * vGlow, 1.0);
}`;

const DUST_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aSize;
uniform float uPx;
uniform float uDpr;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
  float r = aSize * uPx / d;
  float shown = clamp(r, 1.0 * uDpr, 2.6 * uDpr);
  gl_PointSize = shown;
  vColor = color * clamp(r / shown, 0.62, 1.0) * smoothstep(1.0, 8.0, d);
}`;
const FAR_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aSize;
uniform float uDpr;
varying vec3 vColor;
void main() {
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
  gl_PointSize = aSize * uDpr;
  vColor = color;
}`;
const DOT_FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() {
  float q = length(gl_PointCoord * 2.0 - 1.0);
  gl_FragColor = vec4(vColor * (1.0 - smoothstep(0.4, 1.0, q)), 1.0);
}`;

/** Each speck of dust is also a line that stretches against the direction of travel. */
const STREAK_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aEnd;
uniform vec3 uStreak;
uniform float uWarp;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position + uStreak * aEnd, 1.0);
  gl_Position = projectionMatrix * mv;
  // Deep blue and dim: a sense of speed, not a flash of white in a dark room.
  vColor = color * vec3(0.42, 0.55, 1.0) * uWarp * (1.0 - aEnd) * smoothstep(4.0, 40.0, -mv.z);
}`;
const FLAT_FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() { gl_FragColor = vec4(vColor, 1.0); }`;

const NEBULA_VERTEX = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aColor;
attribute float aScale;
attribute float aSeed;
uniform float uTime;
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
varying float vFade;
void main() {
  // Clouds sway around their place and turn slowly.
  vec3 sway = vec3(sin(uTime * 0.09 + aSeed * 40.0), 0.0, cos(uTime * 0.07 + aSeed * 23.0)) * aScale * 0.16 * step(1.0, length(aCenter));
  vec4 mv = modelViewMatrix * vec4(aCenter + sway, 1.0);
  vFade = smoothstep(0.0, aScale * 0.9, -mv.z);
  float a = aSeed * 6.283 + uTime * mix(-0.035, 0.035, aSeed);
  mv.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * aScale;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy;
  vColor = aColor;
  vSeed = aSeed;
}`;
const NEBULA_FRAGMENT = /* glsl */ `
uniform sampler2D uCloud;
uniform float uTime;
uniform float uThin;
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
varying float vFade;
void main() {
  float q = length(vUv);
  if (q > 1.0) discard;
  // One layer of noise bends the next, so the shapes flow and never repeat.
  float t = uTime * 0.013;
  vec2 bend = vec2(texture2D(uCloud, vUv * 0.22 + vSeed * 5.0 + vec2(t, -t * 0.7)).r, texture2D(uCloud, vUv * 0.22 + vSeed * 11.0 + vec2(-t * 0.8, t)).r) - 0.5;
  float n = texture2D(uCloud, vUv * 0.35 + vSeed * 7.0 + bend * 0.55 + vec2(t * 0.6, t * 0.3)).r;
  float m = texture2D(uCloud, vUv * 0.8 - vSeed * 3.0 + bend * 0.4 - vec2(t, -t * 0.5)).r;
  float edge = 1.0 - smoothstep(0.0, 1.0, q);
  float a = edge * edge * smoothstep(0.25, 0.95, n * 0.75 + m * 0.4);
  a *= 1.0 + 0.22 * sin(uTime * 0.21 + vSeed * 50.0);
  gl_FragColor = vec4(vColor * a * vFade * uThin, 1.0);
}`;

/** Stars never get bigger than this on screen (pixels), so you can fly right up to them. */
const MAX_STAR = 20;
/** Pull requests may, because their size means something. */
const MAX_PULL_STAR = 44;
/** Brightness of stars too far away to see their real size. */
const FAR_GLOW = 0.55;
/** Up to this many commits, stars keep their full light from afar. */
const CROWD = 1500;
/** The same for pull requests, which lie further apart. */
const PULL_CROWD = 4000;
/** How many clouds may lie on top of each other, on average, seen from above. */
const CLOUD_LAYERS = 4.5;
/** The bright disc of a star, as a part of its size. */
const DISC = 0.6;

const toRgb = (hex: string): number[] => {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};

/** What each commit and branch should look like right now, from 0 (gone) to 1. */
export interface Glow {
  commit(i: number): number;
  chain(i: number): number;
  /** The branch whose route carries moving light, or -1. */
  pulse: number;
  /** The black hole. */
  hole: number;
}

export class GalaxyScene {
  readonly camera = new PerspectiveCamera(FOV, 1, 0.5, 20000);
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private cloud = cloudTexture();
  private shared = { uPx: { value: 1 }, uDpr: { value: 1 }, uTime: { value: 0 }, uMotion: { value: 1 }, uStreak: { value: new Vector3() }, uWarp: { value: 0 }, uFade: { value: 1 }, uMaxStar: { value: MAX_STAR }, uFarStar: { value: 0 }, uFarGlow: { value: FAR_GLOW }, uFarWhite: { value: 0.72 }, uFarLine: { value: 1 }, uThin: { value: 1 }, uPicked: { value: -1 } };
  private stars: BufferGeometry | null = null;
  /** Light of stars and routes from afar, seen from above. */
  private far = { glow: FAR_GLOW, line: 1 };
  private halos: Points | null = null;
  private fresh: Uint8Array | null = null;
  private routes: BufferGeometry | null = null;
  /** For each route vertex: its strength, the branch it belongs to and the one it touches. */
  private routeBase = new Float32Array(0);
  private routeChain = new Int32Array(0);
  private routeOther = new Int32Array(0);
  private streaks: LineSegments | null = null;
  private clouds: { quad: InstancedBufferGeometry; gen: number[]; scale: number[]; radius: number; size: number } | null = null;
  private size = new Float32Array(0);
  moons: Moons | null = null;
  hole: BlackHole | null = null;

  /** Throws when WebGL is not available. */
  constructor(canvas: HTMLCanvasElement, private dpr: number) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setClearColor(new Color(SPACE), 1);
    this.shared.uDpr.value = dpr;
  }

  dispose(): void {
    this.clear();
    this.cloud.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private clear(): void {
    for (const o of [...this.scene.children]) {
      this.scene.remove(o);
      const m = o as Points<BufferGeometry, ShaderMaterial>;
      m.geometry.dispose();
      m.material.dispose();
    }
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.shared.uPx.value = this.pixelsPerUnit(h) * this.dpr;
  }

  /** Screen pixels covered by one world unit, one unit away from the camera. */
  pixelsPerUnit(h: number): number {
    return h / (2 * Math.tan((FOV * Math.PI) / 360));
  }

  /** Later ones are drawn over earlier ones. */
  private add<T extends Points | LineSegments | Mesh>(o: T): T {
    o.frustumCulled = false;
    o.renderOrder = this.scene.children.length;
    this.scene.add(o);
    return o;
  }

  /** `pulls`: the stars of main are pull requests, so its line steps back. */
  build(data: GraphData, galaxy: Galaxy, colors: string[], pulls: boolean): void {
    this.clear();
    const rgb = colors.map(toRgb);
    this.shared.uMaxStar.value = pulls ? MAX_PULL_STAR : MAX_STAR;
    // Thousands of stars add up to a white disc. The more there are, the dimmer they are
    // from afar and the less white their cores, so what adds up is still their colour.
    const crowd = Math.min(1, (pulls ? PULL_CROWD : CROWD) / Math.max(1, data.commits.length));
    this.shared.uFarStar.value = pulls ? 0.95 * crowd ** 0.4 : 0;
    this.far = { glow: FAR_GLOW * crowd ** (pulls ? 0.95 : 0.25), line: crowd ** (pulls ? 0.7 : 0.35) };
    // The colour of a pull request says something, so it shows more than on other stars.
    this.shared.uFarWhite.value = pulls ? 0.35 * crowd : 0.72 * crowd ** 0.6;
    this.camera.far = Math.max(4000, galaxy.radius * 14);
    this.camera.updateProjectionMatrix();
    this.addScenery(data, galaxy, rgb);
    this.shared.uFade.value = 1;
    this.addRoutes(data, galaxy, rgb, pulls ? 0.2 : 0.95);
    this.addStars(data, galaxy, rgb);
    this.moons = new Moons(additive(this.shared, STAR_VERTEX, STAR_FRAGMENT));
    this.add(this.moons.orbits);
    this.add(this.moons.points);
  }

  /** Gives single stars their own size (world units) and colour. */
  restyleStars(style: (i: number) => { size: number; color: string } | null): void {
    if (!this.stars) return;
    const size = this.stars.getAttribute('aSize') as BufferAttribute;
    const color = this.stars.getAttribute('color') as BufferAttribute;
    for (let i = 0; i < size.count; i++) {
      const s = style(i);
      if (!s) continue;
      if (size.getX(i) > 0) size.setX(i, s.size);
      const [r, g, b] = toRgb(s.color);
      color.setXYZ(i, r, g, b);
    }
    size.needsUpdate = color.needsUpdate = true;
  }

  /** Colours the clouds after what happened in their part of history. */
  restyleClouds(colorAt: (gen: number) => string | null): void {
    if (!this.clouds) return;
    const { quad, gen, scale, radius } = this.clouds;
    const tint = quad.getAttribute('aColor') as InstancedBufferAttribute;
    const size = quad.getAttribute('aScale') as InstancedBufferAttribute;
    // Wide arms make big clouds. In a small galaxy they would all lie on top of each other and add up to white.
    const area = gen.reduce((sum, _, i) => sum + (scale[i] * 3.6) ** 2, 0);
    const grow = 3.6 * Math.min(1, Math.sqrt((CLOUD_LAYERS * radius ** 2) / Math.max(1, area)));
    this.clouds.size = Math.sqrt(area / Math.max(1, gen.length)) * (grow / 3.6);
    gen.forEach((g, i) => {
      const color = colorAt(g);
      if (!color) return;
      const [r, gr, b] = toRgb(color);
      tint.setXYZ(i, r * 0.25 + 0.015, gr * 0.22 + 0.018, b * 0.27 + 0.05);
      size.setX(i, scale[i] * grow);
    });
    tint.needsUpdate = size.needsUpdate = true;
  }

  /** Radius of a star's bright disc: in world units, and in pixels at a distance. */
  discOf(i: number): number {
    return this.size[i] * DISC;
  }
  discOnScreen(i: number, depth: number, h: number): number {
    return Math.min((this.size[i] * this.pixelsPerUnit(h)) / depth, this.shared.uMaxStar.value) * DISC;
  }

  private addStars(data: GraphData, galaxy: Galaxy, rgb: number[][]): void {
    const n = data.commits.length;
    const color = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const seed = new Float32Array(n);
    const named = new Set(data.refs.map((r) => r.commit));
    data.commits.forEach((c, i) => {
      color.set(rgb[c.chain], i * 3);
      // The black hole takes the place of its star.
      size[i] = i === galaxy.hole ? 0 : i === data.head ? 1.9 : named.has(i) ? 1.4 : c.parents.length > 1 ? 1.1 : 0.8;
      seed[i] = hash01(c.hash, 3);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(galaxy.positions, 3));
    g.setAttribute('color', new BufferAttribute(color, 3));
    g.setAttribute('aSize', new BufferAttribute(size, 1));
    g.setAttribute('aSeed', new BufferAttribute(seed, 1));
    g.setAttribute('aGlow', new BufferAttribute(new Float32Array(n).fill(1), 1));
    g.setAttribute('aFrom', new BufferAttribute(new Float32Array(n).fill(1), 1));
    this.stars = g;
    this.size = size;
    // Where halos meet, the brightest wins. Adding them up would paint whole arms white.
    const halo = additive(this.shared, HALO_VERTEX, HALO_FRAGMENT);
    Object.assign(halo, { blending: CustomBlending, blendEquation: MaxEquation, blendSrc: OneFactor, blendDst: OneFactor });
    const around = new BufferGeometry();
    for (const name of ['position', 'aSize', 'aSeed', 'aGlow', 'aFrom']) around.setAttribute(name, g.getAttribute(name));
    this.halos = this.add(new Points(around, halo));
    this.halos.visible = false;
    this.fresh = null;
    this.add(new Points(g, additive(this.shared, STAR_VERTEX, STAR_FRAGMENT)));
  }

  private addRoutes(data: GraphData, galaxy: Galaxy, rgb: number[][], main: number): void {
    const pos: number[] = [];
    const color: number[] = [];
    const gen: number[] = [];
    const base: number[] = [];
    const chain: number[] = [];
    const other: number[] = [];
    const route = (a: number, b: number, owner: number, touches: number, strength: number) => {
      const line = galaxy.path(a, b);
      const ga = data.commits[a].gen;
      const span = data.commits[b].gen - ga;
      const last = line.length - 1;
      for (let k = 0; k < last; k++) {
        for (const j of [k, k + 1]) {
          const t = j / last;
          pos.push(...line[j]);
          color.push(...rgb[owner]);
          gen.push(ga + span * t);
          // Long routes between branches fade in the middle, or they would fill the arm.
          base.push(owner !== touches && span > 16 ? strength * (0.18 + 0.82 * (2 * t - 1) ** 2) : strength);
          chain.push(owner);
          other.push(touches);
        }
      }
    };
    data.commits.forEach((c, i) => {
      const p = c.parents.find((x) => data.commits[x].chain === c.chain);
      if (p !== undefined) route(p, i, c.chain, c.chain, data.chains[c.chain].isMain ? main : 0.75);
    });
    for (const e of data.edges) {
      const pc = data.commits[e.p].chain;
      const cc = data.commits[e.c].chain;
      if (e.merge) route(e.p, e.c, pc, cc, 0.45);
      else route(e.p, e.c, cc, pc, 0.6);
    }
    this.routeBase = Float32Array.from(base);
    this.routeChain = Int32Array.from(chain);
    this.routeOther = Int32Array.from(other);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    g.setAttribute('color', new BufferAttribute(Float32Array.from(color), 3));
    g.setAttribute('aGen', new BufferAttribute(Float32Array.from(gen), 1));
    g.setAttribute('aGlow', new BufferAttribute(this.routeBase.slice(), 1));
    g.setAttribute('aFrom', new BufferAttribute(this.routeBase.slice(), 1));
    g.setAttribute('aPulse', new BufferAttribute(new Float32Array(base.length), 1));
    this.routes = g;
    this.add(new LineSegments(g, additive(this.shared, ROUTE_VERTEX, ROUTE_FRAGMENT)));
  }

  private addScenery(data: GraphData, galaxy: Galaxy, rgb: number[][]): void {
    const rnd = random(hash01(data.repoName, 11));
    const spread = galaxy.armWidth + 14;

    // Nebulae take the colour of a branch that was active in that part of history.
    const active: number[][] = Array.from({ length: data.maxGen + 1 }, () => []);
    for (const c of data.commits) if (!active[c.gen].includes(c.chain)) active[c.gen].push(c.chain);
    const count = data.commits.length ? Math.min(44, 1 + Math.ceil(data.maxGen / 10)) : 0;
    const center = new Float32Array((count + 1) * 3);
    const tint = new Float32Array((count + 1) * 3);
    const scale = new Float32Array(count + 1);
    const seed = new Float32Array(count + 1);
    const gens: number[] = [];
    for (let i = 0; i < count; i++) {
      const g = ((i + rnd()) / count) * data.maxGen;
      gens.push(g);
      const here = active[Math.round(g)];
      const c = rgb[here[Math.floor(rnd() * here.length)]];
      center.set(galaxy.at(g, bell(rnd) * spread * 0.8, bell(rnd) * spread * 0.25), i * 3);
      // Pull towards deep blue, so the clouds sit behind the stars.
      tint.set([c[0] * 0.24 + 0.02, c[1] * 0.19 + 0.022, c[2] * 0.27 + 0.07], i * 3);
      scale[i] = galaxy.armGap * (0.9 + rnd() * 0.9);
      seed[i] = rnd();
    }
    // The core: a warm glow around the black hole.
    center.set([0, 0, 0], count * 3);
    tint.set([0.46, 0.3, 0.2], count * 3);
    scale[count] = 40 + galaxy.armWidth * 1.5;
    seed[count] = 0.5;
    const quad = new InstancedBufferGeometry();
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setAttribute('aCenter', new InstancedBufferAttribute(center, 3));
    quad.setAttribute('aColor', new InstancedBufferAttribute(tint, 3));
    quad.setAttribute('aScale', new InstancedBufferAttribute(scale, 1));
    quad.setAttribute('aSeed', new InstancedBufferAttribute(seed, 1));
    quad.instanceCount = count + 1;
    this.clouds = { quad, gen: gens, scale: [...scale], radius: galaxy.radius, size: galaxy.armGap * 1.35 };
    this.add(new Mesh(quad, additive({ uCloud: { value: this.cloud }, uTime: this.shared.uTime, uThin: this.shared.uThin }, NEBULA_VERTEX, NEBULA_FRAGMENT, false)));
    this.addSky(rnd);
    this.hole = null;
    if (galaxy.hole >= 0) {
      this.hole = new BlackHole(Math.min(3, Math.max(1.5, galaxy.radius * 0.0085)), this.shared.uTime);
      this.add(this.hole.view);
      this.add(this.hole.mask);
    }

    // Dust, thickest along the arm.
    const dust = Math.round(Math.min(26000, 1800 + data.maxGen * 32));
    const pos = new Float32Array(dust * 3);
    const col = new Float32Array(dust * 3);
    const size = new Float32Array(dust);
    // A short history has hardly any arm to follow.
    const alongArm = Math.min(0.72, data.maxGen / 60);
    for (let i = 0; i < dust; i++) {
      if (rnd() < alongArm) {
        pos.set(galaxy.at(rnd() * data.maxGen, bell(rnd) * spread * 1.1, bell(rnd) * spread * 0.6), i * 3);
      } else {
        const a = rnd() * Math.PI * 2;
        const r = Math.sqrt(rnd()) * (galaxy.radius * 1.15 + 30);
        pos.set([Math.cos(a) * r, bell(rnd) * (spread * 0.8 + 10), Math.sin(a) * r], i * 3);
      }
      const b = 0.2 + rnd() ** 3 * 0.42;
      const warm = rnd();
      col.set([b * (0.72 + warm * 0.28), b * 0.84, b * (1.1 - warm * 0.25)], i * 3);
      size[i] = 0.1 + rnd() * 0.16;
    }
    const dots = new BufferGeometry();
    dots.setAttribute('position', new BufferAttribute(pos, 3));
    dots.setAttribute('color', new BufferAttribute(col, 3));
    dots.setAttribute('aSize', new BufferAttribute(size, 1));
    this.add(new Points(dots, additive(this.shared, DUST_VERTEX, DOT_FRAGMENT)));

    const lines = Math.min(dust, 1500);
    const lp = new Float32Array(lines * 6);
    const lc = new Float32Array(lines * 6);
    const end = new Float32Array(lines * 2);
    for (let i = 0; i < lines; i++) {
      for (const k of [0, 1]) {
        lp.set(pos.subarray(i * 3, i * 3 + 3), i * 6 + k * 3);
        lc.set(col.subarray(i * 3, i * 3 + 3), i * 6 + k * 3);
        end[i * 2 + k] = k;
      }
    }
    const streaks = new BufferGeometry();
    streaks.setAttribute('position', new BufferAttribute(lp, 3));
    streaks.setAttribute('color', new BufferAttribute(lc, 3));
    streaks.setAttribute('aEnd', new BufferAttribute(end, 1));
    this.streaks = this.add(new LineSegments(streaks, additive(this.shared, STREAK_VERTEX, FLAT_FRAGMENT)));

  }

  /** Background stars, infinitely far away. */
  private addSky(rnd: () => number): void {
    const far = 1600;
    const fp = new Float32Array(far * 3);
    const fc = new Float32Array(far * 3);
    const fs = new Float32Array(far);
    for (let i = 0; i < far; i++) {
      const y = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      fp.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
      const b = 0.1 + rnd() ** 4 * 0.45;
      fc.set([b * 0.88, b * 0.92, b], i * 3);
      fs[i] = 1 + rnd() * 1.2;
    }
    const sky = new BufferGeometry();
    sky.setAttribute('position', new BufferAttribute(fp, 3));
    sky.setAttribute('color', new BufferAttribute(fc, 3));
    sky.setAttribute('aSize', new BufferAttribute(fs, 1));
    this.add(new Points(sky, additive(this.shared, FAR_VERTEX, DOT_FRAGMENT, false)));
  }

  /** Sets new brightness for everything. It fades there over the next frames, see `fade`. */
  setGlow(glow: Glow, instant: boolean): void {
    if (!this.stars || !this.routes) return;
    const done = this.shared.uFade.value;
    const move = (g: BufferGeometry, value: (i: number) => number) => {
      const to = g.getAttribute('aGlow') as BufferAttribute;
      const from = g.getAttribute('aFrom') as BufferAttribute;
      for (let i = 0; i < to.count; i++) {
        const next = value(i);
        // Start from what is on screen now, even halfway through another fade.
        from.setX(i, instant ? next : from.getX(i) + (to.getX(i) - from.getX(i)) * done);
        to.setX(i, next);
      }
      to.needsUpdate = from.needsUpdate = true;
    };
    move(this.stars, (i) => glow.commit(i));
    move(this.routes, (i) => (glow.chain(this.routeOther[i]) === 0 ? 0 : this.routeBase[i] * glow.chain(this.routeChain[i])));
    const p = this.routes.getAttribute('aPulse') as BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setX(i, this.routeChain[i] === glow.pulse ? 1 : 0);
    p.needsUpdate = true;
    if (this.hole) this.hole.glow = glow.hole;
    this.shared.uFade.value = instant ? 1 : 0;
  }

  /** Marks commits that are new since the last visit. `picked` has a marker of its own. */
  setFresh(mask: Uint8Array | null, picked: number): void {
    this.shared.uPicked.value = picked;
    if (!this.halos || mask === this.fresh) return;
    this.fresh = mask;
    const list: number[] = [];
    mask?.forEach((on, i) => on && list.push(i));
    this.halos.geometry.setIndex(list);
    this.halos.visible = list.length > 0;
  }

  /** Moves the fade along. Returns true while it's still going. */
  fade(dt: number): boolean {
    const f = this.shared.uFade;
    if (f.value >= 1) return false;
    f.value = Math.min(1, f.value + dt / 0.28);
    return true;
  }

  /**
   * Draws a frame. `velocity` is how fast the camera moves, in world units per
   * second. Streaks only show while `warping`: turning the camera must stay calm.
   */
  render(seconds: number, velocity: Vector3, motion: boolean, warping: boolean): void {
    this.shared.uTime.value = motion ? seconds : 0;
    this.shared.uMotion.value = motion ? 1 : 0;
    const speed = velocity.length();
    const warp = motion && warping ? Math.min(1, Math.max(0, (speed - 120) / 700)) : 0;
    this.shared.uWarp.value = warp * 0.75;
    this.shared.uStreak.value.copy(velocity).multiplyScalar(speed ? Math.min(38, speed * 0.05) / speed : 0);
    if (this.streaks) this.streaks.visible = warp > 0;
    // From the side everything lies on top of each other, so each thing gives less light than from above.
    const { x, y, z, w } = this.camera.quaternion;
    const up = Math.abs(2 * (y * z - w * x));
    const flat = Math.min(1, (up + 0.1) / 0.83);
    this.shared.uFarLine.value = this.far.line * flat ** 0.75;
    this.shared.uFarGlow.value = this.far.glow * flat ** 0.6;
    if (this.clouds) {
      const { radius, size } = this.clouds;
      this.shared.uThin.value = Math.min(1, (radius * up + size) / (radius * 0.73 + size)) ** 0.6;
    }
    this.hole?.update(this.camera, this.shared.uPx.value / this.dpr);
    this.moons?.update(seconds, motion ? seconds : 0, motion);
    this.renderer.render(this.scene, this.camera);
  }
}
