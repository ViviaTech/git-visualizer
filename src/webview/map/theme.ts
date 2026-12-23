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

/**
 * Strong, saturated colours, so branches read at a glance. Each pair is
 * [for dark themes, for light themes]; the light ones are a touch deeper so
 * they hold up on white.
 */
const PALETTE: [string, string][] = [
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
];
const MAIN: [string, string] = ['#7b2ff7', '#6a1ee6'];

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

export function branchColor(name: string, isMain: boolean, dark: boolean): string {
  const pick = isMain ? MAIN : PALETTE[hash(name.replace(/^(origin|upstream)\//, '')) % PALETTE.length];
  return dark ? pick[0] : pick[1];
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

/** A branch that is done: its name on a hint of its colour. Quieter than the others, but easy to read. */
export const quietPlate = (color: string, t: Pick<Theme, 'bg'>): string => blend(color, t.bg, 0.1);
export const quietInk = (t: Pick<Theme, 'fg' | 'muted'>): string => blend(t.fg, t.muted, 0.35);

/** An open branch: its name on a clear tint of its colour. */
export const openPlate = (color: string, t: Pick<Theme, 'bg' | 'dark'>): string => blend(color, t.bg, t.dark ? 0.3 : 0.18);

/** Text for a solid background: white on strong colours, or near-black where white would be hard to read. */
export function inkOn(color: string): string {
  return contrast('#ffffff', color) >= 3 ? '#ffffff' : '#111111';
}
