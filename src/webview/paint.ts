/** What the list and the map both draw, so a commit, a person and a card look the same in each. */
import { blend, inkOn, withAlpha, type Theme } from './map/theme';
import { avatarHue, initials } from './ui/format';

type Ctx = CanvasRenderingContext2D;

/** withAlpha for any CSS colour the theme gives (rgb() or #hex). */
export function withAlphaAny(color: string, a: number): string {
  if (color.startsWith('#') && color.length === 7) return withAlpha(color, a);
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  return m ? `rgba(${m[1]},${m[2]},${m[3]},${a})` : color;
}

/** The solid colour closest to the light behind the history. */
export const groundOf = (t: Theme): string => (t.plain ? t.bg : t.dark ? blend('#07060f', t.bg, 0.4) : blend('#4b3f8f', t.bg, 0.04));

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

type Measure = Pick<Ctx, 'measureText'>;

export function fit(ctx: Measure, text: string, max: number): string {
  if (max <= 8) return '';
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + '…';
}

/** A sheet of glass for one day (or week, month...). `strength` lifts it a little, for the mouse. */
export function drawCard(ctx: Ctx, t: Theme, x: number, y: number, w: number, h: number, strength = 1): void {
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 8);
  if (!t.plain) {
    ctx.fillStyle = t.dark ? withAlphaAny(t.fg, 0.045 * strength) : withAlphaAny(t.bg, 0.82);
    ctx.fill();
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = t.plain ? t.border : withAlphaAny(t.fg, (t.dark ? 0.08 : 0.12) * strength);
  ctx.stroke();
}

export interface Dot {
  x: number;
  y: number;
  /** Of a face. A merge is half of it. */
  r: number;
  /** Solid, so the lines behind don't show through and the initials know what they are on. */
  color: string;
  ground: string;
  /** How much it stands out, from 0 to 1. */
  alpha: number;
  author: string;
  photo: HTMLImageElement | null;
  merge: boolean;
  /** Where you are. */
  head: boolean;
}

/** A commit: whoever made it on the colour of the branch, or a small dot for a merge. */
export function drawCommit(ctx: Ctx, font: string, d: Dot): void {
  const { x, y, r, color } = d;
  const circle = (radius: number) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
  };
  ctx.globalAlpha = 1;
  if (d.merge) {
    circle(r / 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = d.ground;
    ctx.stroke();
    return;
  }
  if (d.head) {
    circle(r + 4);
    ctx.fillStyle = withAlpha(color, 0.35);
    ctx.fill();
  }
  if (d.photo) {
    ctx.save();
    circle(r);
    ctx.fillStyle = d.ground;
    ctx.fill();
    ctx.clip();
    ctx.globalAlpha = d.alpha;
    ctx.drawImage(d.photo, x - r, y - r, r * 2, r * 2);
    ctx.restore();
    circle(r);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = color;
    ctx.stroke();
    return;
  }
  circle(r);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.font = `700 ${r * 0.85}px ${font}`;
  ctx.fillStyle = inkOn(color);
  ctx.globalAlpha = 0.4 + 0.6 * d.alpha;
  ctx.textAlign = 'center';
  ctx.fillText(initials(d.author), x, y + 0.5);
  ctx.textAlign = 'left';
}

/** The ring around the commit you selected, or around the one you compare it with. */
export function drawRing(ctx: Ctx, t: Theme, x: number, y: number, r: number, compared: boolean): void {
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(x, y, r + 2.5, 0, Math.PI * 2);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = t.fg;
  if (compared) ctx.setLineDash([3, 2.5]);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Someone in the heading of a card, in their own soft colour. */
export function drawPerson(ctx: Ctx, t: Theme, ground: string, p: { name: string; email: string }, photo: HTMLImageElement | null, x: number, y: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 9.5, 0, Math.PI * 2);
  ctx.fillStyle = blend(t.fg, ground, 0.08);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 8, 0, Math.PI * 2);
  if (photo) {
    ctx.clip();
    ctx.drawImage(photo, x - 8, y - 8, 16, 16);
  } else {
    const hue = avatarHue(p.email || p.name);
    ctx.fillStyle = t.dark ? `hsl(${hue}, 32%, 32%)` : `hsl(${hue}, 50%, 86%)`;
    ctx.fill();
    ctx.font = `700 7.5px ${t.font}`;
    ctx.fillStyle = t.dark ? `hsl(${hue}, 60%, 88%)` : `hsl(${hue}, 60%, 24%)`;
    ctx.textAlign = 'center';
    ctx.fillText(initials(p.name), x, y + 0.5);
  }
  ctx.restore();
}
