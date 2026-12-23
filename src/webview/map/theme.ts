import { HUES, colorKey, type Hue, type Look } from '../../core/settings';

/**
 * Colours. The map follows the VS Code theme by reading its CSS variables,
 * and gives every branch a colour from a hand-picked palette, chosen by its
 * name so the same branch always looks the same.
 */

export interface Theme {
  dark: boolean;
  /** A high contrast theme: plain backgrounds and clear borders. */
  plain: boolean;
  bg: string;
  fg: string;
  muted: string;
  faint: string;
  border: string;
  surface: string;
  accent: string;
  font: string;
}

/** For dark themes, and for light ones. Those are deeper, so they hold up on white. */
type Pair = [string, string];

/** The first two have the same hues in the same order, so a pink branch stays pink when you change them. See `HUES`. */
export const PALETTES: Record<Look['palette'], { main: Pair; others: Pair[] }> = {
  /** About as bright as each other, so ten branches side by side stay calm and none shouts. */
  soft: {
    main: ['#8b7cf6', '#6552e0'],
    others: [
      ['#3ecfb2', '#0d9f88'],
      ['#f0915a', '#d9682b'],
      ['#ee6fa5', '#d43f7f'],
      ['#5b9cf5', '#2f74d8'],
      ['#5cc46e', '#2f9a45'],
      ['#e3b84a', '#b98a10'],
      ['#d27fe0', '#a94fc4'],
      ['#4fbfe0', '#1489ac'],
      ['#ee6b68', '#d4453f'],
      ['#a5c64c', '#6f9420'],
    ],
  },
  /** Strong and saturated, to tell branches apart at a glance. */
  vivid: {
    main: ['#7b2ff7', '#6a1ee6'],
    others: [
      ['#00c9a7', '#00a88b'],
      ['#ff7a00', '#e96b00'],
      ['#ff2d87', '#e3126f'],
      ['#1e90ff', '#0b6fe6'],
      ['#2ecc40', '#1ea832'],
      ['#ffc400', '#e0a800'],
      ['#d633ff', '#b81fe0'],
      ['#00cfff', '#00a3d6'],
      ['#ff3b30', '#e0281e'],
      ['#9ade00', '#72b000'],
    ],
  },
  /**
   * For every kind of colour blindness. Fewer colours, which differ in brightness too: even then, the two
   * most alike are over seven times further apart than in the soft set. A test measures it.
   */
  clear: {
    main: ['#607bdc', '#5441ac'],
    others: [
      ['#ff9e1e', '#ec6f00'],
      ['#4edaff', '#3599ff'],
      ['#00b180', '#007762'],
      ['#dee758', '#869d68'],
      ['#d45f22', '#b85113'],
      ['#e4b3bf', '#cb68c5'],
    ],
  },
  /** Main stands out the most. */
  grey: {
    main: ['#f4f4f6', '#18181b'],
    others: [
      ['#b9b9c0', '#52525b'],
      ['#94949d', '#77777f'],
      ['#cfcfd6', '#3f3f46'],
      ['#82828b', '#878790'],
      ['#a7a7af', '#64646c'],
    ],
  },
};

/** The stylesheet mixes some colours, which come back as "oklab(…)". One pixel turns those into plain rgb. */
let pixel: CanvasRenderingContext2D | null = null;
function plain(color: string): string {
  if (/^(rgb|#)/.test(color)) return color;
  pixel ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!pixel) return color;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

function resolve(probe: HTMLElement, css: string, fallback: string): string {
  probe.style.color = fallback;
  probe.style.color = css;
  return plain(getComputedStyle(probe).color || fallback);
}

export function readTheme(): Theme {
  const body = document.body;
  const dark = !body.classList.contains('vscode-light') && !body.classList.contains('vscode-high-contrast-light');
  const probe = document.createElement('span');
  probe.style.display = 'none';
  body.appendChild(probe);
  const t: Theme = {
    dark,
    plain: body.classList.contains('vscode-high-contrast') || body.classList.contains('vscode-high-contrast-light'),
    // The same surfaces as in the stylesheet, so what is drawn blends in with what is around it.
    bg: resolve(probe, 'var(--bg)', dark ? '#1e1e1e' : '#ffffff'),
    fg: resolve(probe, 'var(--vscode-foreground)', dark ? '#cccccc' : '#333333'),
    muted: resolve(probe, 'var(--vscode-descriptionForeground)', dark ? '#9d9d9d' : '#717171'),
    faint: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)',
    border: resolve(probe, 'var(--line)', dark ? '#454545' : '#d4d4d4'),
    surface: resolve(probe, 'var(--bar)', dark ? '#252526' : '#f3f3f3'),
    accent: resolve(probe, 'var(--vscode-focusBorder)', '#007fd4'),
    font: getComputedStyle(body).fontFamily || 'sans-serif',
  };
  probe.remove();
  return t;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A colour someone picked, whatever the palette is. */
export function hueColor(hue: Hue, dark: boolean, palette: Look['palette'] = 'soft'): string {
  const { main, others } = PALETTES[palette === 'vivid' ? 'vivid' : 'soft'];
  return [main, ...others][HUES.indexOf(hue)][dark ? 0 : 1];
}

/** `picked` has the colours you gave to branches yourself. */
export function branchColor(name: string, isMain: boolean, dark: boolean, palette: Look['palette'] = 'soft', picked: Record<string, Hue> = {}): string {
  const key = colorKey(name);
  if (Object.hasOwn(picked, key) && HUES.includes(picked[key])) return hueColor(picked[key], dark, palette);
  const { main, others } = PALETTES[palette];
  const pick = isMain ? main : others[hash(key) % others.length];
  return dark ? pick[0] : pick[1];
}

/** Lines added and deleted. Green and red look the same to many people, so the clear palette has blue and orange. */
export function changeColors(palette: Look['palette'], dark: boolean): { add: string; del: string } {
  if (palette !== 'clear') return { add: '#2da44e', del: '#e5484d' };
  return dark ? { add: '#4eb4ff', del: '#ff9e1e' } : { add: '#1f6fd0', del: '#c25a00' };
}

/** "#rrggbb" plus alpha as an rgba() string. */
export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

/** [r, g, b] of "#rrggbb" or "rgb(r, g, b)". */
function channels(color: string): number[] {
  if (color.startsWith('#')) {
    const n = parseInt(color.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  return (/([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color) ?? [0, 0, 0, 0]).slice(1, 4).map(Number);
}

/** The solid "#rrggbb" that `color` at strength `a` gives over a background. */
export function blend(color: string, bg: string, a: number): string {
  const over = channels(bg);
  return '#' + channels(color).map((v, i) => Math.round(v * a + over[i] * (1 - a)).toString(16).padStart(2, '0')).join('');
}

/** How well one colour reads on another, from 1 (not at all) to 21, as WCAG measures it. */
export function contrast(a: string, b: string): number {
  const light = (color: string) => {
    const [r, g, bl] = channels(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  };
  const [x, y] = [light(a), light(b)];
  return Math.max(x, y) / Math.min(x, y);
}

/** The line of a branch that is done: mostly grey, with a hint of its colour. */
export const quietLine = (color: string, t: Pick<Theme, 'muted'>): string => blend(color, t.muted, 0.35);

/** A branch that is done: its name on a hint of its colour. Quieter than the others, but easy to read. */
export const quietPlate = (color: string, t: Pick<Theme, 'bg'>): string => blend(color, t.bg, 0.1);
export const quietInk = (t: Pick<Theme, 'fg' | 'muted'>): string => blend(t.fg, t.muted, 0.35);

/** An open branch: its name on a clear tint of its colour. */
export const openPlate = (color: string, t: Pick<Theme, 'bg' | 'dark'>): string => blend(color, t.bg, t.dark ? 0.26 : 0.16);

/** Text for a solid background: white on strong colours, or near-black where white would be hard to read. */
export function inkOn(color: string): string {
  return contrast('#ffffff', color) >= 3 ? '#ffffff' : '#111111';
}
