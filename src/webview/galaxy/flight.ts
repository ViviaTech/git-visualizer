/**
 * The camera of the galaxy. It always looks at a target point from some
 * distance, so one model covers both ways of moving: dragging turns around the
 * target, and flying pushes the target (and the camera with it) through space.
 *
 * Zooming runs on a rail between two fixed ends: a star (the anchor) and home,
 * where the whole galaxy is in view. The target's place on the rail depends only
 * on the distance, so zooming in and out any number of times returns to the same
 * place, and zooming all the way out always brings the galaxy back.
 */
import { MathUtils, Vector3, type PerspectiveCamera } from 'three';

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Turn around the up axis, and height above the disc, in radians. */
  yaw: number;
  pitch: number;
  dist: number;
}

const MIN_DIST = 14;
/** From this distance on, the anchor sits exactly in the middle of the view. */
export const ARRIVE = 58;
const MAX_PITCH = 1.54;
/** While flying the target stays this close, so turning feels like looking around. */
const FLY_DIST = 30;

/** The same turn, but at most half a circle. */
const shortWay = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Flight {
  readonly target = new Vector3();
  yaw = 0.7;
  pitch = 0.9;
  dist = 400;
  /** The far end of the zoom: the whole galaxy in view, centred on `home`. */
  maxDist = 2000;
  readonly home = new Vector3();
  /** The target never leaves this ball around the centre. */
  bounds = 1000;
  private velocity = new Vector3();
  private zoom: { to: number; anchor: Vector3; last: number } | null = null;
  private trip: { from: Pose; to: Pose; t0: number; ms: number; far: boolean } | null = null;

  /** Where the camera is, or where it's heading. */
  goal(): Pose {
    return this.trip?.to ?? this.pose();
  }

  pose(): Pose {
    const { x, y, z } = this.target;
    return { x, y, z, yaw: this.yaw, pitch: this.pitch, dist: this.dist };
  }

  set(p: Pose): void {
    this.target.set(p.x, p.y, p.z);
    this.yaw = p.yaw;
    this.pitch = MathUtils.clamp(p.pitch, -MAX_PITCH, MAX_PITCH);
    this.dist = MathUtils.clamp(p.dist, MIN_DIST, this.maxDist);
  }

  get travelling(): boolean {
    return !!this.trip;
  }

  /** True on long jumps through space, not on small hops or while turning. */
  get warping(): boolean {
    return !!this.trip?.far;
  }

  /** Stops a trip, a zoom and any leftover speed. */
  stop(): void {
    this.trip = null;
    this.zoom = null;
    this.velocity.set(0, 0, 0);
  }

  /** Unit vector from the camera to the target. */
  forward(out = new Vector3()): Vector3 {
    const c = Math.cos(this.pitch);
    return out.set(-c * Math.sin(this.yaw), -Math.sin(this.pitch), -c * Math.cos(this.yaw));
  }

  private right(out = new Vector3()): Vector3 {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  position(out = new Vector3()): Vector3 {
    return this.forward(out).multiplyScalar(-this.dist).add(this.target);
  }

  apply(cam: PerspectiveCamera): void {
    this.position(cam.position);
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
  }

  orbit(dx: number, dy: number): void {
    this.trip = null;
    this.zoom = null;
    this.yaw -= dx * 0.005;
    this.pitch = MathUtils.clamp(this.pitch + dy * 0.005, -MAX_PITCH, MAX_PITCH);
  }

  /** Moves sideways so the point under the cursor follows it. `unit` is world units per pixel at the target. */
  pan(dx: number, dy: number, unit: number): void {
    this.trip = null;
    this.zoom = null;
    const right = this.right();
    const up = new Vector3().crossVectors(right, this.forward());
    this.target.addScaledVector(right, -dx * unit).addScaledVector(up, dy * unit);
    this.target.clampLength(0, this.bounds);
  }

  /** Where the target belongs at a distance, when zooming to or from `anchor`. */
  private rail(dist: number, anchor: Vector3): Vector3 {
    const k = MathUtils.clamp((dist - ARRIVE) / Math.max(1, this.maxDist - ARRIVE), 0, 1);
    return anchor.clone().lerp(this.home, k);
  }

  private setZoomDist(next: number, anchor: Vector3): void {
    const now = this.dist;
    // How far off the rail we are, for example after moving sideways. It fades as
    // you zoom, and is always gone at either end.
    const off = this.target.clone().sub(this.rail(now, anchor));
    const keep = next < now ? next / now : (this.maxDist - next) / Math.max(1e-3, this.maxDist - now);
    this.dist = next;
    this.target.copy(this.rail(next, anchor)).addScaledVector(off, MathUtils.clamp(keep, 0, 1));
  }

  /** Zooms in (f < 1) or out, smoothly, along the rail between `anchor` and home. */
  zoomBy(f: number, anchor: Vector3, now: number, reducedMotion: boolean): void {
    this.trip = null;
    this.velocity.set(0, 0, 0);
    const to = MathUtils.clamp((this.zoom?.to ?? this.dist) * f, MIN_DIST, this.maxDist);
    if (reducedMotion) this.setZoomDist(to, anchor);
    else this.zoom = { to, anchor: anchor.clone(), last: this.zoom?.last ?? now };
  }

  private stepZoom(now: number): boolean {
    const z = this.zoom;
    if (!z) return false;
    const dt = MathUtils.clamp((now - z.last) / 1000, 0.001, 0.05);
    z.last = now;
    const left = Math.log(z.to / this.dist) * Math.exp(-dt * 13);
    const done = Math.abs(left) < 0.002;
    this.setZoomDist(done ? z.to : z.to / Math.exp(left), z.anchor);
    if (done) this.zoom = null;
    return true;
  }

  /**
   * Flies by keyboard. Each axis is -1, 0 or 1. Speed eases in and out.
   * Returns true while still moving.
   */
  fly(ahead: number, side: number, rise: number, speed: number, dt: number): boolean {
    const pushing = ahead !== 0 || side !== 0 || rise !== 0;
    if (!pushing && this.velocity.lengthSq() < 0.05) {
      this.velocity.set(0, 0, 0);
      return false;
    }
    if (pushing) {
      this.trip = null;
      this.zoom = null;
      if (this.dist > FLY_DIST) {
        // Bring the target close without moving the camera.
        const eye = this.position();
        this.dist = FLY_DIST;
        this.target.copy(eye).addScaledVector(this.forward(), FLY_DIST);
      }
    }
    const want = this.forward().multiplyScalar(ahead).addScaledVector(this.right(), side);
    want.y += rise;
    if (want.lengthSq() > 0) want.normalize().multiplyScalar(speed);
    this.velocity.lerp(want, 1 - Math.exp(-dt * 6));
    this.target.addScaledVector(this.velocity, dt);
    // Don't get lost in empty space.
    this.target.clampLength(0, this.bounds);
    return true;
  }

  travel(to: Pose, now: number, reducedMotion: boolean): void {
    this.velocity.set(0, 0, 0);
    this.zoom = null;
    // Take the short way around the disc, and turn the camera along with it.
    let turn = shortWay(to.yaw - this.yaw);
    if (Math.hypot(this.target.x, this.target.z) > 1 && Math.hypot(to.x, to.z) > 1) {
      const around = shortWay(Math.atan2(to.z, to.x) - Math.atan2(this.target.z, this.target.x));
      turn += Math.PI * 2 * Math.round((-around - turn) / (Math.PI * 2));
    }
    const goal = { ...to, yaw: this.yaw + turn };
    if (reducedMotion) {
      this.trip = null;
      this.set(goal);
      return;
    }
    const from = this.pose();
    const d = Math.hypot(goal.x - from.x, goal.y - from.y, goal.z - from.z) + Math.abs(goal.dist - from.dist);
    const far = d > 120;
    this.trip = { from, to: goal, t0: now, ms: far ? Math.min(1700, 700 + 240 * Math.log2(d / 60)) : 420, far };
  }

  /** Advances a trip or a zoom. Returns true while still moving. */
  step(now: number): boolean {
    const a = this.trip;
    if (!a) return this.stepZoom(now);
    const p = MathUtils.clamp((now - a.t0) / a.ms, 0, 1);
    // Long jumps speed up and brake; short hops only brake, so they feel instant.
    const e = a.far ? (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2) : 1 - (1 - p) ** 3;
    const mix = (x: number, y: number) => x + (y - x) * e;
    // Travel around the centre instead of straight through it. The camera turns by
    // the same amount, so it looks like the galaxy spins under you, like a record.
    const [r0, r1] = [Math.hypot(a.from.x, a.from.z), Math.hypot(a.to.x, a.to.z)];
    const end = r1 > 1 ? Math.atan2(a.to.z, a.to.x) : Math.atan2(a.from.z, a.from.x);
    const start = r0 > 1 ? Math.atan2(a.from.z, a.from.x) : end;
    const angle = start + shortWay(end - start) * e;
    const r = mix(r0, r1);
    this.set({
      x: Math.cos(angle) * r,
      y: mix(a.from.y, a.to.y),
      z: Math.sin(angle) * r,
      yaw: mix(a.from.yaw, a.to.yaw),
      pitch: mix(a.from.pitch, a.to.pitch),
      dist: Math.exp(mix(Math.log(a.from.dist), Math.log(a.to.dist))),
    });
    if (p >= 1) {
      this.set(a.to);
      this.trip = null;
    }
    return true;
  }
}
