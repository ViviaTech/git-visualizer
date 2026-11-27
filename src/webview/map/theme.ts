/**
 * Colours. The map follows the VS Code theme by reading its CSS variables,
 * and gives every branch a colour from a hand-picked palette, chosen by its
 * name so the same branch always looks the same.
 */

export interface Theme {
  dark: boolean;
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

function resolve(probe: HTMLElement, css: string, fallback: string): string {
  probe.style.color = fallback;
  probe.style.color = css;
  return getComputedStyle(probe).color || fallback;
}

export function readTheme(): Theme {
  const body = document.body;
  const dark = !body.classList.contains('vscode-light') && !body.classList.contains('vscode-high-contrast-light');
  const probe = document.createElement('span');
  probe.style.display = 'none';
  body.appendChild(probe);
  const t: Theme = {
    dark,
    bg: resolve(probe, 'var(--vscode-editor-background)', dark ? '#1e1e1e' : '#ffffff'),
    fg: resolve(probe, 'var(--vscode-foreground)', dark ? '#cccccc' : '#333333'),
    muted: resolve(probe, 'var(--vscode-descriptionForeground)', dark ? '#9d9d9d' : '#717171'),
    faint: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)',
    border: resolve(probe, 'var(--vscode-widget-border, var(--vscode-panel-border))', dark ? '#454545' : '#d4d4d4'),
    surface: resolve(probe, 'var(--vscode-sideBar-background, var(--vscode-editorWidget-background))', dark ? '#252526' : '#f3f3f3'),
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

/** Black or white, whichever reads better on a "#rrggbb" background. */
export function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? '#111111' : '#ffffff';
}
