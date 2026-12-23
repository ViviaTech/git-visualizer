/**
 * The body of the galaxy: glowing gas along the spiral arm.
 *
 * It isn't just decoration. The arm is brighter where more commits were made and
 * wider where more branches ran next to each other, so from afar you can see when a
 * project was busy.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, LinearFilter, Mesh, ShaderMaterial, type IUniform, type Texture } from 'three';
import type { Galaxy } from '../../core/galaxy';
import type { GraphData } from '../../core/types';

/** Steps along the arm. */
const STEPS = 1024;
/** Sheets of gas above each other, so it has some depth when you turn it. */
const SHEETS = [-1, 1];
/** Turns (radians) over which activity is evened out. */
const BLUR = 0.22;

const VERTEX = /* glsl */ `
attribute float aSheet;
varying vec3 vWorld;
varying float vSheet;
void main() {
  vWorld = position;
  vSheet = aSheet;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uCloud;
uniform sampler2D uArm;
uniform float uTime;
uniform float uInner;
uniform float uGrow;
uniform float uLast;
uniform float uGap;
uniform float uReach;
uniform float uLight;
varying vec3 vWorld;
varying float vSheet;
const float TURN = 6.2831853;

void main() {
  float r = length(vWorld.xz);
  float angle = atan(vWorld.z, vWorld.x);
  // Which turns of the spiral pass closest to here.
  float turn = angle + TURN * floor(((r - uInner) / uGrow - angle) / TURN + 0.5);
  vec3 arm = vec3(0.0);
  float mass = 0.0;
  for (int k = -1; k <= 1; k++) {
    float a = turn + float(k) * TURN;
    float inside = smoothstep(-1.2, 0.6, a) * (1.0 - smoothstep(uLast - 0.05, uLast + 0.35, a)) * (1.0 - smoothstep(uReach - 0.25, uReach + 0.12, a));
    if (inside <= 0.0) continue;
    float u = clamp(a / uLast, 0.0, 1.0);
    vec4 light = texture2D(uArm, vec2(u, 0.25));
    vec2 edge = (texture2D(uArm, vec2(u, 0.75)).rg - 0.5) * 2.0 * uGap;
    float side = r - (uInner + uGrow * a);
    float off = max(0.0, max(edge.x - side, side - edge.y)) / (uGap * 0.17 + 5.0);
    float g = exp(-off * off) * inside * light.a;
    arm += light.rgb * g;
    mass += g;
  }

  // Clouds pulled into long streaks, as if everything turns around the centre.
  float twist = 2.6 * log(r + 30.0) - uTime * 0.004;
  mat2 spin = mat2(cos(twist), -sin(twist), sin(twist), cos(twist));
  vec2 p = spin * vWorld.xz / (uGap * 4.0 + 60.0) + vSheet * 0.37;
  float wide = texture2D(uCloud, p * 0.8).r;
  float fine = texture2D(uCloud, p * 2.7 + wide * 0.35).r;
  float grain = texture2D(uCloud, p * 7.5 - fine * 0.3).r;
  float gas = smoothstep(0.34, 0.8, wide * 0.5 + fine * 0.36 + grain * 0.24);
  // Dark lanes of dust, which give it its structure.
  float lanes = mix(0.22, 1.0, smoothstep(0.38, 0.56, texture2D(uCloud, p * 1.7 - fine * 0.22 + 0.4).r));

  float age = clamp(r / (uInner + uGrow * uLast), 0.0, 1.0);
  vec3 base = mix(vec3(1.0, 0.66, 0.4), vec3(0.3, 0.46, 1.0), smoothstep(0.05, 0.6, age));
  vec3 color = arm * 0.62 + base * mass * 0.42;
  color *= (0.12 + 1.2 * gas) * lanes;
  // Faint light between the arms, and the old warm heart.
  color += base * 0.05 * gas * (1.0 - smoothstep(0.75, 1.15, age));
  color += vec3(1.0, 0.62, 0.34) * exp(-r / (uInner * 0.8 + 14.0)) * (0.3 + 0.7 * gas) * 0.8;

  // Up close it is a haze behind the stars. Edge-on it would be a hard line.
  vec3 view = cameraPosition - vWorld;
  float dist = length(view);
  float near = mix(0.2, 1.0, smoothstep(50.0, 420.0, dist)) * smoothstep(4.0, 60.0, dist);
  float flat_ = smoothstep(0.0, 0.3, abs(view.y) / dist);
  gl_FragColor = vec4(color * near * flat_ * uLight, 1.0);
}`;

export class Disc {
  readonly view: Mesh<BufferGeometry, ShaderMaterial>;
  private bytes = new Uint8Array(STEPS * 2 * 4);
  private texture: DataTexture;
  /** Where the arm ends, as a turn around the centre. */
  private last: number;
  /** Edges of the arm at each step, sideways from its middle. */
  private edges: { lo: Float32Array; hi: Float32Array };

  constructor(private data: GraphData, private galaxy: Galaxy, rgb: number[][], cloud: Texture, shared: { uTime: IUniform; uReach: IUniform }, light: number) {
    this.last = Math.max(0.5, galaxy.angle(data.maxGen));
    this.edges = { lo: new Float32Array(STEPS), hi: new Float32Array(STEPS) };
    this.measure(rgb);
    this.texture = new DataTexture(this.bytes, STEPS, 2);
    this.texture.wrapS = this.texture.wrapT = ClampToEdgeWrapping;
    this.texture.minFilter = this.texture.magFilter = LinearFilter;
    this.texture.needsUpdate = true;

    const half = (galaxy.radius + galaxy.armGap) * 1.15;
    const height = galaxy.armWidth * 0.16 + 5;
    const pos: number[] = [];
    const sheet: number[] = [];
    for (const s of SHEETS) {
      for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        pos.push(x * half, s * height, z * half);
        sheet.push(s);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    g.setAttribute('aSheet', new BufferAttribute(Float32Array.from(sheet), 1));
    this.view = new Mesh(
      g,
      new ShaderMaterial({
        uniforms: {
          uCloud: { value: cloud },
          uArm: { value: this.texture },
          uTime: shared.uTime,
          uReach: shared.uReach,
          uInner: { value: galaxy.inner },
          uGrow: { value: galaxy.armGap / (Math.PI * 2) },
          uLast: { value: this.last },
          uGap: { value: galaxy.armGap },
          uLight: { value: light },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        blending: AdditiveBlending,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    // Seen from below as well.
    this.view.material.side = 2;
  }

  /** The edges of the arm at a generation, from the innermost branch to the outermost. */
  edgesAt(gen: number): [lo: number, hi: number] {
    const i = Math.min(STEPS - 1, Math.max(0, Math.round((this.galaxy.angle(gen) / this.last) * (STEPS - 1))));
    return [this.edges.lo[i], this.edges.hi[i]];
  }

  /** Reads from the commits how bright and how wide the arm is, and its colour. */
  private measure(rgb: number[][]): void {
    const { data, galaxy, bytes, last } = this;
    const count = new Float32Array(STEPS);
    const lo = new Float32Array(STEPS);
    const hi = new Float32Array(STEPS);
    const color = [0, 1, 2].map(() => new Float32Array(STEPS));
    data.commits.forEach((c, i) => {
      if (i === galaxy.hole) return;
      const a = galaxy.angle(c.gen);
      const s = Math.min(STEPS - 1, Math.max(0, Math.round((a / last) * (STEPS - 1))));
      const side = Math.hypot(galaxy.positions[i * 3], galaxy.positions[i * 3 + 2]) - (galaxy.inner + (galaxy.armGap / (Math.PI * 2)) * a);
      count[s]++;
      lo[s] = Math.min(lo[s], side);
      hi[s] = Math.max(hi[s], side);
      rgb[c.chain].forEach((v, k) => (color[k][s] += v));
    });
    const reach = Math.max(1, Math.round((BLUR / last) * STEPS));
    const blur = (from: Float32Array, weight?: Float32Array) => {
      const out = new Float32Array(STEPS);
      for (let i = 0; i < STEPS; i++) {
        let sum = 0;
        let total = 0;
        for (let k = -reach * 2; k <= reach * 2; k++) {
          const j = i + k;
          if (j < 0 || j >= STEPS) continue;
          const w = Math.exp(-((k / reach) ** 2)) * (weight ? Math.min(1, weight[j]) : 1);
          sum += from[j] * w;
          total += w;
        }
        out[i] = total > 1e-6 ? sum / total : 0;
      }
      return out;
    };
    const busy = blur(count);
    const top = [...busy].sort((a, b) => b - a)[Math.floor(STEPS * 0.06)] || 1;
    this.edges = { lo: blur(lo, count), hi: blur(hi, count) };
    const tint = color.map((c) => blur(c));
    for (let i = 0; i < STEPS; i++) {
      this.tint(i, tint.map((c) => c[i] / Math.max(1e-6, busy[i])));
      // A quiet time is still part of the arm.
      bytes[i * 4 + 3] = 255 * (0.16 + 0.84 * Math.min(1, busy[i] / top) ** 0.7);
      const e = (STEPS + i) * 4;
      bytes[e] = 127.5 + 127.5 * Math.max(-1, (this.edges.lo[i] - 3) / galaxy.armGap);
      bytes[e + 1] = 127.5 + 127.5 * Math.min(1, (this.edges.hi[i] + 3) / galaxy.armGap);
    }
  }

  /** Mixing colours makes them dull, so this gives them some of their strength back. */
  private tint(i: number, c: number[]): void {
    const mean = (c[0] + c[1] + c[2]) / 3;
    c.forEach((v, k) => (this.bytes[i * 4 + k] = 255 * Math.min(1, Math.max(0, mean + (v - mean) * 1.7))));
  }

  /** Colours the arm by something else than its branches. */
  recolor(colorAt: (gen: number) => number[] | null): void {
    const { data, galaxy, last } = this;
    let gen = 0;
    for (let i = 0; i < STEPS; i++) {
      const a = (i / (STEPS - 1)) * last;
      while (gen < data.maxGen && galaxy.angle(gen) < a) gen++;
      const c = colorAt(gen);
      if (c) this.tint(i, [...c]);
    }
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
