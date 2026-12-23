/** Pick a colour for a branch. It opens where its right-click menu was. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { HUES, type Hue, type Look } from '../../core/settings';
import { hueColor } from '../map/theme';
import { Icon } from './icons';
import { useDismiss, useReturnFocus } from './Menu';

interface Props {
  x: number;
  y: number;
  branch: string;
  /** What you picked before, or null when it has the one it got by itself. */
  hue: Hue | null;
  dark: boolean;
  palette: Look['palette'];
  onPick(hue: Hue | null): void;
  onClose(): void;
}

/** Colours next to each other, so the arrow keys know what is above and below. The stylesheet has the same number. */
const ACROSS = 6;

export function ColourMenu({ x, y, branch, hue, dark, palette, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useReturnFocus(ref);
  useDismiss(ref, onClose);
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
    (el.querySelector<HTMLElement>('.hue[aria-checked="true"]') ?? el.querySelector<HTMLElement>('button'))?.focus();
  }, []);
  const pick = (to: Hue | null) => {
    onClose();
    onPick(to);
  };
  const onKey = (e: KeyboardEvent) => {
    const by: number | undefined = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: ACROSS, ArrowUp: -ACROSS }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    const all = [...ref.current!.querySelectorAll('button')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[Math.max(0, Math.min(all.length - 1, at + by))].focus();
  };
  return (
    <div class="menu" role="menu" aria-label={`Colour of ${branch}`} ref={ref} style={{ left: `${pos.x}px`, top: `${pos.y}px` }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      <div class="menu-title">Colour of {branch}</div>
      <div class="hues">
        {HUES.map((h) => {
          const name = h[0].toUpperCase() + h.slice(1);
          return (
            <button key={h} class="hue" role="menuitemradio" aria-checked={h === hue} aria-label={name} title={name} style={{ '--c': hueColor(h, dark, palette) }} onClick={() => pick(h)}>
              {h === hue && <Icon name="check" size={14} />}
            </button>
          );
        })}
      </div>
      <button class="menu-item" role="menuitemradio" aria-checked={hue === null} onClick={() => pick(null)}>
        <span class="menu-icon">{hue === null && <Icon name="check" size={14} />}</span>
        <span class="menu-label">Automatic</span>
      </button>
    </div>
  );
}
