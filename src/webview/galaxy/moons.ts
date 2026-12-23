/**
 * Moons: the commits a pull request had before it was squashed into one. They
 * circle around its star, oldest closest, on a few tilted orbits.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, LineSegments, Points, ShaderMaterial, type IUniform } from 'three';
import type { PullCommit } from '../../core/types';

export interface MoonSystem {
  /** The commit whose star they circle. */
  index: number;
  commits: PullCommit[];
  center: [number, number, number];
  /** Radius of the star's bright disc, in world units. */
  star: number;
  /** Red, green and blue, 0 to 1. */
  color: number[];
}

export interface Moon {
  system: number;
  commit: PullCommit;
  x: number;
  y: number;
  z: number;
}

interface Orbit {
  radius: number;
  /** Unit vectors that span the orbit's plane. */
  u: [number, number, number];
  v: [number, number, number];
  speed: number;
}

/** Moons that fit on an orbit, and how many orbits a star can have. */
const roomOn = (orbit: number) => 5 + orbit * 4;
const ORBITS = 5;
const MAX_MOONS = 900;
const ORBIT_STEPS = 56;
const MOON_SIZE = 0.36;
/** Seconds the moons take to move out from their star. */
const RISE = 0.7;

const ORBIT_VERTEX = /* glsl */ `
attribute vec3 color;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vColor = color * (1.0 - smoothstep(70.0, 170.0, -mv.z));
}`;
const ORBIT_FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() { gl_FragColor = vec4(vColor, 1.0); }`;

/** Distance from the star's centre to its first and to its last orbit. */
const orbitRadius = (star: number, orbit: number) => star + 1.9 + orbit * 1.35;
export function reach(star: number, moons: number): number {
  let last = 0;
  for (let left = moons - roomOn(0); left > 0 && last < ORBITS - 1; left -= roomOn(last)) last++;
  return moons ? orbitRadius(star, last) : star;
}

function orbitOf(star: number, k: number, seed: number): Orbit {
  const turn = seed * Math.PI * 2 + k * 2.1;
  const tilt = 0.28 + 0.22 * Math.sin(seed * 40 + k * 1.7);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return {
    radius: orbitRadius(star, k),
    u: [c, 0, s],
    v: [-s * Math.cos(tilt), Math.sin(tilt), c * Math.cos(tilt)],
    speed: (k % 2 ? -1 : 1) * (0.3 / (1 + k * 0.45)),
  };
}

export class Moons {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  readonly orbits: LineSegments<BufferGeometry, ShaderMaterial>;
  /** Where each moon is right now. */
  readonly list: Moon[] = [];
  private systems: MoonSystem[] = [];
  private rings: Orbit[][] = [];
  /** When each star got its moons, so they don't start over when others change. */
  private since = new Map<string, number>();
  private place: { ring: number; angle: number }[] = [];

  constructor(starMaterial: ShaderMaterial) {
    const g = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['color', 3], ['aSize', 1], ['aGlow', 1], ['aFrom', 1], ['aSeed', 1], ['aBorn', 1], ['aKind', 1]] as const) {
      g.setAttribute(name, new BufferAttribute(new Float32Array(MAX_MOONS * size), size));
    }
    this.points = new Points(g, starMaterial);
    const uniforms: Record<string, IUniform> = {};
    this.orbits = new LineSegments(
      new BufferGeometry(),
      new ShaderMaterial({ uniforms, vertexShader: ORBIT_VERTEX, fragmentShader: ORBIT_FRAGMENT, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    this.set([], 0);
  }

  set(systems: MoonSystem[], now: number): void {
    this.systems = systems;
    this.list.length = 0;
    this.place = [];
    const g = this.points.geometry;
    const [color, size, glow, from, seed] = ['color', 'aSize', 'aGlow', 'aFrom', 'aSeed'].map((n) => g.getAttribute(n) as BufferAttribute);
    const since = new Map<string, number>();
    this.rings = systems.map((s, system) => {
      const key = s.commits[0].hash;
      since.set(key, this.since.get(key) ?? now);
      const rings: Orbit[] = [];
      const start = (parseInt(key.slice(0, 6), 16) || 1) / 0xffffff;
      let i = 0;
      for (let k = 0; k < ORBITS && i < s.commits.length; k++) {
        rings.push(orbitOf(s.star, k, start));
        const here = Math.min(roomOn(k), s.commits.length - i);
        for (let j = 0; j < here && this.list.length < MAX_MOONS; j++, i++) {
          const n = this.list.length;
          this.list.push({ system, commit: s.commits[i], x: s.center[0], y: s.center[1], z: s.center[2] });
          this.place.push({ ring: k, angle: start * 9 + (j / here) * Math.PI * 2 });
          // Lighter than their star, so they read as separate things.
          color.setXYZ(n, 0.45 + s.color[0] * 0.55, 0.45 + s.color[1] * 0.55, 0.45 + s.color[2] * 0.55);
          size.setX(n, MOON_SIZE);
          glow.setX(n, 1);
          from.setX(n, 1);
          seed.setX(n, (j * 0.37) % 1);
        }
      }
      return rings;
    });
    this.since = since;
    for (const a of [color, size, glow, from, seed]) a.needsUpdate = true;
    g.setDrawRange(0, this.list.length);

    const pos: number[] = [];
    const col: number[] = [];
    systems.forEach((s, i) => {
      for (const o of this.rings[i]) {
        for (let k = 0; k < ORBIT_STEPS; k++) {
          for (const step of [k, k + 1]) {
            const a = (step / ORBIT_STEPS) * Math.PI * 2;
            pos.push(...s.center.map((c, d) => c + (o.u[d] * Math.cos(a) + o.v[d] * Math.sin(a)) * o.radius));
            col.push(...s.color.map((v) => v * 0.2 + 0.03));
          }
        }
      }
    });
    const lines = this.orbits.geometry;
    lines.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    lines.setAttribute('color', new BufferAttribute(Float32Array.from(col), 3));
    this.points.visible = this.orbits.visible = systems.length > 0;
  }

  /** Moves the moons along. `time` stands still for people who prefer less motion. */
  update(now: number, time: number, motion: boolean): void {
    if (!this.list.length) return;
    const p = this.points.geometry.getAttribute('position') as BufferAttribute;
    const risen = this.systems.map((s) => {
      const t = motion ? Math.min(1, (now - this.since.get(s.commits[0].hash)!) / RISE) : 1;
      return 1 - (1 - t) ** 3;
    });
    this.list.forEach((m, i) => {
      const { center } = this.systems[m.system];
      const o = this.rings[m.system][this.place[i].ring];
      const a = this.place[i].angle + time * o.speed;
      const r = o.radius * risen[m.system];
      const [c, s] = [Math.cos(a) * r, Math.sin(a) * r];
      m.x = center[0] + o.u[0] * c + o.v[0] * s;
      m.y = center[1] + o.u[1] * c + o.v[1] * s;
      m.z = center[2] + o.u[2] * c + o.v[2] * s;
      p.setXYZ(i, m.x, m.y, m.z);
    });
    p.needsUpdate = true;
  }
}
