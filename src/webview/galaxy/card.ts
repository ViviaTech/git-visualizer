/**
 * The floating window with the details of a commit. It stays next to its star
 * and follows it as the camera moves. Drag it by its top edge to park it
 * anywhere; it then stays there until it's told to follow again.
 */
import type { Corner } from '../../core/viewpoint';
import type { Rect } from '../map/render';

/** Space between the star and the window, and between the window and the edges. */
export const GAP = 34;
const EDGE = 12;
/** Keeps clear of the zoom buttons on the right. */
const RIGHT = 60;

export class Card {
  /** Which way from the star it sits. Diagonal, so the star's own branch stays visible. */
  corner: Corner = { x: 1, y: 1 };
  private el: HTMLElement | null = null;
  private parked: { x: number; y: number } | null = null;
  private x = 0;
  private y = 0;
  private shown = false;
  private drag: { dx: number; dy: number } | null = null;
  private unbind = () => {};

  /** `changed` runs when the window needs a new frame, `onPark` when it's parked or released. */
  constructor(
    private changed: () => void,
    private onPark: (parked: boolean) => void,
  ) {}

  /** The window's element, or null when it closes. */
  attach(el: HTMLElement | null): void {
    if (el === this.el) return;
    this.unbind();
    this.unbind = () => {};
    this.el = el;
    this.shown = false;
    this.changed();
    if (!el) return;
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (e.button !== 0 || !t.closest('.d-top') || t.closest('button')) return;
      e.preventDefault();
      this.drag = { dx: e.clientX - this.x, dy: e.clientY - this.y };
      el.setPointerCapture(e.pointerId);
      el.classList.add('moving');
    };
    const move = (e: PointerEvent) => {
      if (!this.drag) return;
      if (!this.parked) this.onPark(true);
      this.parked = { x: e.clientX - this.drag.dx, y: e.clientY - this.drag.dy };
      this.changed();
    };
    const up = () => {
      this.drag = null;
      el.classList.remove('moving');
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    // Its height changes when the list of files arrives.
    const ro = new ResizeObserver(() => this.changed());
    ro.observe(el);
    this.unbind = () => {
      ro.disconnect();
      this.drag = null;
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }

  dispose(): void {
    this.attach(null);
  }

  follow(): void {
    this.parked = null;
    this.onPark(false);
    this.changed();
  }

  /** Its size on screen, or a typical one while it's closed. */
  size(): { w: number; h: number } {
    return { w: this.el?.offsetWidth || 320, h: this.el?.offsetHeight || 310 };
  }

  /** How far to move the star off centre, so the star and its window sit in the middle together. */
  shift(W: number, H: number): { x: number; y: number } {
    if (!this.el || this.parked) return { x: 0, y: 0 };
    const { w, h } = this.size();
    const need = (w + GAP) / 2;
    return {
      x: -this.corner.x * (W > 1100 ? Math.min(120, need) : need),
      // Only when it wouldn't fit above or below otherwise.
      y: -this.corner.y * Math.max(0, Math.min(H / 2 - 40, h + GAP + EDGE - H / 2)),
    };
  }

  /**
   * Moves the window for this frame. `star` is where its commit is on screen, or
   * null when it can't be seen, and `size` its radius when it's a big one. Returns the area it covers, and whether it's
   * still sliding into place.
   */
  place(star: { x: number; y: number } | null, size: number, W: number, H: number, waiting: boolean, dt: number): { box: Rect | null; sliding: boolean } {
    const el = this.el;
    if (!el) return { box: null, sliding: false };
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // On long jumps it waits for the camera to arrive.
    const show = !waiting || !!this.parked;
    el.classList.toggle('shown', show);
    let gx = this.x;
    let gy = this.y;
    if (this.parked) {
      gx = this.parked.x;
      gy = this.parked.y;
    } else if (star) {
      gx = this.corner.x > 0 ? star.x + GAP + size : star.x - GAP - size - w;
      gy = this.corner.y > 0 ? star.y + GAP : star.y - GAP - h;
    }
    gx = Math.max(EDGE, Math.min(W - w - (this.parked ? EDGE : RIGHT), gx));
    gy = Math.max(EDGE, Math.min(H - h - EDGE, gy));
    if (this.parked) this.parked = { x: gx, y: gy };
    // Jump into place the first time; glide after that.
    const k = !this.shown || this.drag ? 1 : 1 - Math.exp(-dt * 16);
    this.x += (gx - this.x) * k;
    this.y += (gy - this.y) * k;
    const sliding = Math.abs(gx - this.x) + Math.abs(gy - this.y) > 0.5;
    if (!sliding) {
      this.x = gx;
      this.y = gy;
    }
    this.shown = show;
    el.style.transform = `translate(${Math.round(this.x)}px, ${Math.round(this.y)}px)`;
    return { box: show ? { x: this.x, y: this.y, w, h } : null, sliding };
  }
}
