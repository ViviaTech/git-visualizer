/** How it all looks. Every change shows right away behind the panel, so there is nothing to confirm. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { DEFAULT_LOOK, THEMES, type Density, type Look } from '../../core/settings';
import { PALETTES } from '../map/theme';
import { Popover, useReturnFocus } from './Menu';

interface Props {
  look: Look;
  dark: boolean;
  /** High contrast themes have plain backgrounds, so nothing glows there. */
  plain: boolean;
  onChange(patch: Partial<Look>): void;
  /** While you drag the slider. It ends with onChange. */
  onGlow(glow: number): void;
  onClose(): void;
}

const PALETTE_NAMES: [Look['palette'], string, string][] = [
  ['soft', 'Soft', 'Calm colours'],
  ['vivid', 'Vivid', 'Strong colours'],
  ['clear', 'Clear', 'Easy to tell apart, also for people who are colour-blind'],
  ['grey', 'Grey', 'No colours'],
];
const DENSITY_NAMES: [Density, string][] = [
  ['compact', 'Compact'],
  ['normal', 'Normal'],
  ['roomy', 'Roomy'],
];

export function AppearancePopover({ look, dark, plain, onChange, onGlow, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useReturnFocus(ref);
  useEffect(() => ref.current?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true }), []);
  const changed = (Object.keys(DEFAULT_LOOK) as (keyof Look)[]).some((k) => look[k] !== DEFAULT_LOOK[k]);
  const theme = THEMES.find((t) => (Object.keys(t.look) as (keyof typeof t.look)[]).every((k) => look[k] === t.look[k]));
  const amount = look.glow ? `${look.glow}%` : 'None';

  return (
    <Popover class="look" label="Appearance" onClose={onClose}>
      <div ref={ref}>
        <div class="themes" role="group" aria-label="Themes">
          {THEMES.map((t) => {
            const { main, others } = PALETTES[t.look.palette];
            const shade = dark ? 0 : 1;
            return (
              <button key={t.id} class={`theme ${theme === t ? 'on' : ''}`} aria-pressed={theme === t} onClick={() => onChange(t.look)}>
                <span class="theme-look" aria-hidden="true" style={{ '--c': main[shade], '--light': `${plain ? 0 : t.look.glow * 0.7}%` }}>
                  {[main, others[0], others[1]].map((pair) => (
                    <i key={pair[shade]} class={t.look.faces ? '' : 'plain'} style={{ '--c': pair[shade] }} />
                  ))}
                </span>
                {t.name}
              </button>
            );
          })}
        </div>
        {!plain && (
          <label class="look-row tall">
            <span>Colour around</span>
            <span class="look-value">{amount}</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={look.glow}
              aria-label="Colour around"
              aria-valuetext={amount}
              onInput={(e) => onGlow(Number(e.currentTarget.value))}
              onChange={(e) => onChange({ glow: Number(e.currentTarget.value) })}
            />
          </label>
        )}
        <Choice label="Branch colours" wide>
          {PALETTE_NAMES.map(([id, name, about]) => (
            <button key={id} class={look.palette === id ? 'on' : ''} aria-pressed={look.palette === id} title={about} onClick={() => onChange({ palette: id })}>
              <span class="swatches" aria-hidden="true">
                {[PALETTES[id].main, ...PALETTES[id].others.slice(0, 3)].map((pair) => (
                  <i key={pair[0]} style={{ background: pair[dark ? 0 : 1] }} />
                ))}
              </span>
              {name}
            </button>
          ))}
        </Choice>
        <Toggle label="Faces on commits" on={look.faces} onChange={(faces) => onChange({ faces })} />
        <Toggle label="Fade merged branches" on={look.dimMerged} onChange={(dimMerged) => onChange({ dimMerged })} />
        <div class="look-title">Space between rows</div>
        <Space label="List" value={look.rows} onChange={(rows) => onChange({ rows })} />
        <Space label="Map" value={look.mapSpace} onChange={(mapSpace) => onChange({ mapSpace })} />
        <div class="look-title">In the list</div>
        <Toggle label="Author names" hint="They show when the list is wide enough" on={look.authors} onChange={(authors) => onChange({ authors })} />
        <Toggle label="Lines changed" on={look.changes} onChange={(changes) => onChange({ changes })} />
        <div class="look-foot">
          <button class="link" disabled={!changed} onClick={() => onChange(DEFAULT_LOOK)}>
            Reset to defaults
          </button>
        </div>
      </div>
    </Popover>
  );
}

function Space({ label, value, onChange }: { label: string; value: Density; onChange(to: Density): void }) {
  return (
    <Choice label={label}>
      {DENSITY_NAMES.map(([id, name]) => (
        <button key={id} class={value === id ? 'on' : ''} aria-pressed={value === id} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </Choice>
  );
}

/** `wide` puts the choices below the label, when there are many. */
function Choice({ label, wide, children }: { label: string; wide?: boolean; children: ComponentChildren }) {
  return (
    <div class={`look-row ${wide ? 'tall wide' : ''}`}>
      <span>{label}</span>
      <div class="seg" role="group" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <label class="look-row" title={hint}>
      <span>{label}</span>
      <input class="switch" type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.currentTarget.checked)} />
    </label>
  );
}
