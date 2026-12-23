/**
 * The light behind the list. Every open branch glows in its own colour, and two
 * large lights fill the rest: main's at the top, next to the graph, and that of
 * the branch you are on across from it. Only two, because ten branch colours
 * mixed over a whole screen turn brown.
 *
 * The glow is drawn on a tiny canvas, blurred there and stretched, which costs
 * next to nothing.
 */
import { withAlpha } from '../map/theme';

/** One pixel of the tiny canvas is this many on screen. */
const SCALE = 10;
/** Tiny pixels around the edge, so the blur doesn't darken the borders of the list. */
const MARGIN = 14;
/** In tiny pixels. */
const BLUR = 3;
/** Of the lines that glow, on screen. */
const LINE = 24;

export interface Lights {
  /** "#rrggbb" of the light at the top of the graph, and of the one across from it. */
  near: string;
  across: string;
  /** Where the graph is, from the left. */
  x: number;
  dark: boolean;
  /** Draws the branches that glow, in the list's own coordinates. */
  lines(c: CanvasRenderingContext2D, width: number): void;
}

export class Backdrop {
  private sharp = document.createElement('canvas').getContext('2d')!;
  private soft = document.createElement('canvas').getContext('2d')!;

  /** Paints the glow under everything that is already on `ctx`, and gives the two large lights as a CSS background. */
  paint(ctx: CanvasRenderingContext2D, width: number, height: number, lights: Lights): string {
    const w = Math.ceil(width / SCALE) + MARGIN * 2;
    const h = Math.ceil(height / SCALE) + MARGIN * 2;
    const s = this.sharp;
    for (const { canvas } of [s, this.soft]) {
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    }
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.clearRect(0, 0, w, h);
    s.setTransform(1 / SCALE, 0, 0, 1 / SCALE, MARGIN, MARGIN);
    lights.lines(s, LINE);
    this.soft.clearRect(0, 0, w, h);
    this.soft.filter = `blur(${BLUR}px)`;
    this.soft.drawImage(s.canvas, 0, 0);

    const { dark } = lights;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = dark ? 0.34 : 0.22;
    ctx.drawImage(this.soft.canvas, -MARGIN * SCALE, -MARGIN * SCALE, w * SCALE, h * SCALE);

    ctx.restore();
    const far = Math.max(width, height);
    // CSS, so it is behind the scrollbar too.
    return [lamp(lights.x, -height * 0.1, far * 0.85, lights.near, dark ? 0.34 : 0.2), lamp(width * 1.02, height * 1.05, far * 0.8, lights.across, dark ? 0.24 : 0.16)].join(', ');
  }
}

function lamp(x: number, y: number, r: number, color: string, strength: number): string {
  // Falls off like light does, so there is no edge to see.
  const stops = Array.from({ length: 9 }, (_, k) => `${withAlpha(color, +(strength * (1 - k / 8) ** 2).toFixed(4))} ${k * 12.5}%`);
  return `radial-gradient(circle ${Math.round(r)}px at ${Math.round(x)}px ${Math.round(y)}px, ${stops.join(', ')})`;
}
