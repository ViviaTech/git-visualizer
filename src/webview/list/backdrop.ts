/**
 * The light behind the list and the map: along the open branches, and two large
 * lights across from each other. All of it has the colour of the frame around it,
 * which is the branch you look at, or else the one you are on.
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
  /** "#rrggbb", the same as the frame. */
  color: string;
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
    // The lines come in their own colours. Only where they are matters here.
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = lights.color;
    s.fillRect(0, 0, w, h);
    s.globalCompositeOperation = 'source-over';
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
    return [lamp(lights.x, -height * 0.1, far * 0.85, lights.color, dark ? 0.34 : 0.2), lamp(width * 1.02, height * 1.05, far * 0.8, lights.color, dark ? 0.24 : 0.16)].join(', ');
  }
}

function lamp(x: number, y: number, r: number, color: string, strength: number): string {
  // Falls off like light does, so there is no edge to see.
  const stops = Array.from({ length: 9 }, (_, k) => `${withAlpha(color, +(strength * (1 - k / 8) ** 2).toFixed(4))} ${k * 12.5}%`);
  return `radial-gradient(circle ${Math.round(r)}px at ${Math.round(x)}px ${Math.round(y)}px, ${stops.join(', ')})`;
}
