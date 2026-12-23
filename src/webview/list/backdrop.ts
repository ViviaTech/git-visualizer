/**
 * What is behind the list and the map: a solid colour with one lamp above the history,
 * in the colour of the frame around it, which is the branch you look at, or else the
 * one you are on. How bright it is, is up to the person.
 */
import { blend, withAlpha, type Theme } from '../map/theme';
import { CARD_DARK, CARD_LIGHT, groundOf } from '../paint';

export interface Lamp {
  /** "#rrggbb" */
  color: string;
  /** Where it hangs, from the left. */
  x: number;
  /** Of what it shines on. */
  width: number;
  /** From 0 to 100. */
  glow: number;
}

/** Less light than this doesn't show. */
const DARK = 0.004;

export class Ground {
  /** As a CSS background, so it is behind the scrollbar too. */
  readonly css: string;
  private readonly base: string;
  private readonly baseCard: string;
  private readonly strength: number;
  private readonly rx: number;
  private readonly ry: number;

  constructor(
    private readonly t: Theme,
    private readonly lamp: Lamp,
  ) {
    const { color, x, width, glow } = lamp;
    this.base = groundOf(t);
    this.baseCard = this.cardOn(this.base);
    this.strength = t.plain ? 0 : (glow / 100) * (t.dark ? 0.4 : 0.28);
    // More light also reaches further.
    this.rx = Math.round(Math.max(420, width * (0.5 + glow * 0.004)));
    this.ry = 320 + glow * 4;
    // Falls off like light does, so there is no edge to see.
    const stops = Array.from({ length: 9 }, (_, k) => `${withAlpha(color, +(this.strength * (1 - k / 8) ** 2).toFixed(4))} ${k * 12.5}%`);
    this.css = this.strength ? `radial-gradient(${this.rx}px ${this.ry}px at ${Math.round(x)}px 0, ${stops.join(', ')}), ${this.base}` : this.base;
  }

  /** The solid colour at a point, for what is cut out in it. */
  behind(x: number, y: number): string {
    const light = this.light(x, y);
    return light < DARK ? this.base : blend(this.lamp.color, this.base, light);
  }

  /** The same for a point on a card. */
  card(x: number, y: number): string {
    return this.light(x, y) < DARK ? this.baseCard : this.cardOn(this.behind(x, y));
  }

  private light(x: number, y: number): number {
    const far = Math.hypot((x - this.lamp.x) / this.rx, y / this.ry);
    return far >= 1 ? 0 : this.strength * (1 - far) ** 2;
  }

  private cardOn(ground: string): string {
    const { t } = this;
    return t.plain ? t.bg : t.dark ? blend(t.fg, ground, CARD_DARK) : blend(t.bg, ground, CARD_LIGHT);
  }
}
