/** Small text helpers for the UI. */
import type { Check, Stash } from '../../core/types';

export function relTime(unix: number): string {
  const s = Math.max(0, Date.now() / 1000 - unix);
  const units: [number, string][] = [
    [31536000, 'year'],
    [2592000, 'month'],
    [604800, 'week'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  for (const [secs, name] of units) {
    const n = Math.floor(s / secs);
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
  }
  return 'just now';
}

/** Short relative time for tight spaces: "3h", "2d", "5w". */
export function shortTime(unix: number): string {
  const s = Math.max(0, Date.now() / 1000 - unix);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  if (s < 31536000) return `${Math.floor(s / 604800)}w`;
  return `${Math.floor(s / 31536000)}y`;
}

/** "since yesterday", "since Monday", "since 12 Dec": how you would say it. */
export function sinceLabel(unix: number, now = Date.now()): string {
  const then = new Date(unix * 1000);
  const today = new Date(now);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const days = day(today) - day(then);
  if (days <= 0) return `since ${then.toLocaleTimeString('en', { timeStyle: 'short' })}`;
  if (days === 1) return 'since yesterday';
  if (days < 7) return `since ${then.toLocaleDateString('en', { weekday: 'long' })}`;
  return `since ${then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: then.getFullYear() === today.getFullYear() ? undefined : 'numeric' })}`;
}

export function fullDate(unix: number): string {
  return new Date(unix * 1000).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const AVATAR_HUES = [168, 28, 340, 214, 88, 45, 270, 192, 8, 145];

/** A stable soft colour per person, for their avatar. */
export function avatarHue(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}

export function plural(n: number, word: string, many = word + 's'): string {
  return `${n.toLocaleString('en')} ${n === 1 ? word : many}`;
}

export const stashName = (s: Pick<Stash, 'message'>): string => s.message || 'Unnamed stash';

export const CHECK_TEXT: Record<Check, string> = { passed: 'Tests passed', failed: 'Tests failed', running: 'Tests are running' };
