/** What the list and the map both draw, so a commit, a person and a card look the same in each. */
import type { Check } from '../core/types';
import { blend, contrast, inkOn, withAlpha, type Theme } from './map/theme';
import { avatarHue, initials } from './ui/format';

type Ctx = CanvasRenderingContext2D;

/** withAlpha for any CSS colour the theme gives (rgb() or #hex). */
export function withAlphaAny(color: string, a: number): string {
  if (color.startsWith('#') && color.length === 7) return withAlpha(color, a);
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  return m ? `rgba(${m[1]},${m[2]},${m[3]},${a})` : color;
}

/** How much of a card shows over the ground. */
export const CARD_DARK = 0.04;
export const CARD_LIGHT = 0.82;

/** The solid colour behind the history, without the light on it. */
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

/** A sheet for one day (or week, month...). `strength` lifts it a little, for the mouse. */
export function drawCard(ctx: Ctx, t: Theme, x: number, y: number, w: number, h: number, strength = 1): void {
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 8);
  if (!t.plain) {
    ctx.fillStyle = t.dark ? withAlphaAny(t.fg, CARD_DARK * strength) : withAlphaAny(t.bg, CARD_LIGHT);
    ctx.fill();
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = t.plain ? t.border : withAlphaAny(t.fg, (t.dark ? 0.05 : 0.09) * strength);
  ctx.stroke();
}

/** A commit as a plain dot. The one you are on has a halo. */
export function drawDot(ctx: Ctx, x: number, y: number, r: number, color: string, ground: string, head: boolean): void {
  const disc = (radius: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  ctx.globalAlpha = 1;
  if (head) disc(r + 4, withAlpha(color, 0.4));
  else if (r > 2.4) disc(r + 1.5, ground);
  disc(r, color);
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

/**
 * A commit: whoever made it in a ring of the branch's colour, or a small dot for a merge.
 * Only the one you are on is filled, so it is the first you see.
 */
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
  if (d.head) {
    circle(r);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = inkOn(color);
  } else {
    const dark = contrast('#ffffff', d.ground) > 4.5;
    // The line is inside, so it is as big as a photo or a filled one.
    circle(r - 0.8);
    ctx.fillStyle = blend(color, d.ground, dark ? 0.2 : 0.12);
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fillStyle = blend(dark ? '#ffffff' : '#000000', color, 0.45);
  }
  ctx.font = `700 ${r * 0.8}px ${font}`;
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

const CHECK_INK: Record<Check, [string, string]> = { passed: ['#3fb950', '#1a7f37'], failed: ['#f85149', '#cf222e'], running: ['#d9a432', '#9a6700'] };

/** What the tests said: a tick, a cross, or a dashed ring while they run. `r` is half its size. */
export function drawCheck(ctx: Ctx, t: Theme, x: number, y: number, r: number, check: Check): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = check === 'failed' ? 2 : 1.6;
  ctx.strokeStyle = CHECK_INK[check][t.dark ? 0 : 1];
  ctx.beginPath();
  if (check === 'passed') {
    ctx.moveTo(x - r, y + r * 0.1);
    ctx.lineTo(x - r * 0.25, y + r * 0.8);
    ctx.lineTo(x + r, y - r * 0.7);
  } else if (check === 'failed') {
    const d = r * 0.8;
    ctx.moveTo(x - d, y - d);
    ctx.lineTo(x + d, y + d);
    ctx.moveTo(x + d, y - d);
    ctx.lineTo(x - d, y + d);
  } else {
    ctx.setLineDash([r * 0.7, r * 0.75]);
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();
}

/** A box to put things in, for stashes. */
export function drawStash(ctx: Ctx, x: number, y: number, color: string): void {
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 2.5, y);
  ctx.lineTo(x + 3.2, y + 1.5);
  ctx.lineTo(x + 5.8, y + 1.5);
  ctx.lineTo(x + 6.5, y);
  ctx.lineTo(x + 9, y);
  ctx.lineTo(x + 9, y + 3.8);
  ctx.lineTo(x, y + 3.8);
  ctx.closePath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 1.6, y - 4);
  ctx.lineTo(x + 7.4, y - 4);
  ctx.lineTo(x + 9, y);
  ctx.stroke();
}

/** Someone in the heading of a card, in their own soft colour. `ground` is that card's. */
export function drawPerson(ctx: Ctx, t: Theme, ground: string, p: { name: string; email: string }, photo: HTMLImageElement | null, x: number, y: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 9.5, 0, Math.PI * 2);
  ctx.fillStyle = ground;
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
