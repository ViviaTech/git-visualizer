/** A small overview of the whole repository with the visible area marked. */
import type { Camera } from './camera';
import { LANE_H, type Model } from './model';
import type { Theme } from './theme';

export const MINI_W = 170;
export const MINI_H = 60;
const PAD = 5;

export class Minimap {
  private cache = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private sx = 1;
  private sy = 1;
  private minY = 0;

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

  /** Redraws the static overview. Call when data, focus, hidden branches or theme change. */
  rebuild(m: Model, focus: number, hidden: Set<number>): void {
    const d = m.data;
    const width = Math.max(1, m.X(0));
    this.minY = m.Y(d.minLane) - LANE_H / 2;
    const height = Math.max(LANE_H, m.Y(d.maxLane) - m.Y(d.minLane) + LANE_H);
    this.sx = (MINI_W - PAD * 2) / width;
    this.sy = (MINI_H - PAD * 2) / height;
    const c = this.cache;
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.lineCap = 'round';
    d.chains.forEach((ch, i) => {
      if (hidden.has(i)) return;
      g.globalAlpha = focus < 0 || focus === i ? 0.9 : 0.15;
      g.strokeStyle = m.colors[i];
      g.lineWidth = ch.isMain ? 2 : 1.2;
      const y = PAD + (m.Y(ch.lane) - this.minY) * this.sy;
      const x1 = PAD + m.X(ch.end) * this.sx;
      const x2 = PAD + m.X(ch.start) * this.sx;
      g.beginPath();
      g.moveTo(x1, y);
      g.lineTo(Math.max(x2, x1 + 1), y);
      g.stroke();
    });
  }

  draw(cam: Camera, W: number, H: number, theme: Theme): void {
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.cache, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const vx = -cam.tx / cam.kx;
    const vy = -cam.ty / cam.ky;
    const w = Math.max(4, (W / cam.kx) * this.sx);
    const h = Math.max(4, (H / cam.ky) * this.sy);
    const x = Math.max(-w + 4, Math.min(MINI_W - 4, PAD + vx * this.sx));
    const y = Math.max(-h + 4, Math.min(MINI_H - 4, PAD + (vy - this.minY) * this.sy));
    g.strokeStyle = theme.fg;
    g.lineWidth = 1.2;
    g.strokeRect(x, y, w, h);
  }

  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px - PAD) / this.sx, y: (py - PAD) / this.sy + this.minY };
  }
}
