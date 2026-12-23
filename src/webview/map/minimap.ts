/** A small overview of the whole repository with the visible area marked. */
import type { Camera } from './camera';
import { ROW_OPEN, type Model } from './model';
import { blend, type Theme } from './theme';

const MINI_W = 180;
const MINI_H = 64;
const PAD = 6;

export class Minimap {
  private cache = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private sx = 1;
  private sy = 1;
  private minY = 0;
  private size = { w: 1, h: 1 };

  constructor(
    private canvas: HTMLCanvasElement,
    private dpr: number,
  ) {
    this.ctx = canvas.getContext('2d')!;
    canvas.width = MINI_W * dpr;
    canvas.height = MINI_H * dpr;
    canvas.style.width = `${MINI_W}px`;
    canvas.style.height = `${MINI_H}px`;
  }

  /** Redraws the static overview. Call when data, rows, focus, hidden branches or theme change. */
  rebuild(m: Model, rows: Float64Array, focus: number, hidden: Set<number>, theme: Theme): void {
    const d = m.data;
    const width = Math.max(1, m.X(0));
    this.minY = m.top - ROW_OPEN / 2;
    const height = m.bottom - m.top + ROW_OPEN;
    this.size = { w: width, h: height };
    this.sx = (MINI_W - PAD * 2) / width;
    this.sy = (MINI_H - PAD * 2) / height;
    const c = this.cache;
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    d.chains.forEach((ch, i) => {
      if (hidden.has(i)) return;
      g.globalAlpha = focus < 0 || focus === i ? 1 : 0.15;
      g.strokeStyle = m.states[i] === 'merged' ? blend(theme.muted, theme.surface, 0.5) : m.colors[i];
      g.lineWidth = ch.isMain ? 2 : 1.2;
      const y = PAD + (rows[i] - this.minY) * this.sy;
      const x1 = PAD + m.X(ch.end) * this.sx;
      const x2 = PAD + m.X(ch.start) * this.sx;
      g.beginPath();
      g.moveTo(x1, y);
      g.lineTo(Math.max(x2, x1 + 1), y);
      g.stroke();
    });
  }

  draw(cam: Camera, W: number, H: number, theme: Theme): void {
    const x1 = -cam.tx / cam.kx;
    const y1 = -cam.ty / cam.ky;
    const x2 = x1 + W / cam.kx;
    const y2 = y1 + H / cam.ky;
    // With everything in view, an overview has nothing to add.
    this.canvas.hidden = x1 <= 0 && x2 >= this.size.w && y1 <= this.minY + ROW_OPEN / 2 && y2 >= this.minY + this.size.h - ROW_OPEN / 2;
    if (this.canvas.hidden) return;
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.cache, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Everything out of view is veiled.
    const at = (v: number, max: number) => Math.max(1, Math.min(max - 1, v));
    const left = at(PAD + x1 * this.sx, MINI_W - 8);
    const top = at(PAD + (y1 - this.minY) * this.sy, MINI_H - 8);
    const w = Math.max(7, at(PAD + x2 * this.sx, MINI_W) - left);
    const h = Math.max(7, at(PAD + (y2 - this.minY) * this.sy, MINI_H) - top);
    g.fillStyle = theme.surface;
    g.globalAlpha = 0.62;
    g.beginPath();
    g.rect(0, 0, MINI_W, MINI_H);
    g.rect(left, top, w, h);
    g.fill('evenodd');
    g.globalAlpha = 1;
    g.strokeStyle = theme.fg;
    g.lineWidth = 1.2;
    g.strokeRect(left, top, w, h);
  }

  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px - PAD) / this.sx, y: (py - PAD) / this.sy + this.minY };
  }
}
