/** A right-click menu, and a popover that hangs under a toolbar button. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons';

export type MenuItem =
  | {
      label: string;
      icon?: string;
      hint?: string;
      danger?: boolean;
      run(): void;
    }
  | 'sep';

/** Closes when you click outside or press Esc. */
export function useDismiss(ref: { current: HTMLElement | null }, onClose: () => void) {
  useEffect(() => {
    const down = (e: PointerEvent) => {
      // The button a popover hangs under closes it by itself. Closing here too would let that click open it again.
      const own = ref.current?.closest('.pop-anchor') ?? ref.current;
      if (own && !own.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
}

/** When a menu closes, the keyboard goes back to where it was. */
export function useReturnFocus(ref: { current: HTMLElement | null }) {
  // While rendering for the first time, the menu hasn't taken the focus yet.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      const now = document.activeElement;
      if (before?.isConnected && (!now || now === document.body || el?.contains(now))) before.focus({ preventScroll: true });
    };
  }, []);
}

export function ContextMenu({ x, y, title, items, onClose }: { x: number; y: number; title?: string; items: MenuItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useReturnFocus(ref);
  useDismiss(ref, onClose);

  // Keep the menu on screen, and put keyboard focus on its first item.
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, y + r.height > window.innerHeight - 4 ? y - r.height : y),
    });
    el.querySelector<HTMLButtonElement>('button')?.focus();
  }, [x, y]);

  const onKey = (e: KeyboardEvent) => {
    const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button')];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  };

  return (
    <div class="menu" role="menu" ref={ref} style={{ left: `${pos.x}px`, top: `${pos.y}px` }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {title && <div class="menu-title">{title}</div>}
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} class="menu-sep" role="separator" />
        ) : (
          <button
            key={i}
            role="menuitem"
            class={`menu-item ${it.danger ? 'danger' : ''}`}
            onClick={() => {
              onClose();
              it.run();
            }}
          >
            <span class="menu-icon">{it.icon && <Icon name={it.icon} size={14} />}</span>
            <span class="menu-label">{it.label}</span>
            {it.hint && <span class="menu-hint">{it.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function Popover({ class: cls, label, onClose, children }: { class?: string; label: string; onClose(): void; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  return (
    <div class={`popover ${cls ?? ''}`} role="dialog" aria-label={label} ref={ref}>
      {children}
    </div>
  );
}
