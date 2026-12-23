import { describe, expect, it } from 'vitest';
import { arrive, AWAY, see } from '../src/core/visits';
import { sinceLabel } from '../src/webview/ui/format';

describe('visits', () => {
  it('starts a new visit after a long break only', () => {
    const first = see(null, ['a'], 1000);
    expect(first.base).toEqual(first.last);
    expect(arrive(null, 5)).toBeNull();
    const later = see(first, ['b'], 2000);
    expect(later.base.tips).toEqual(['a']);
    expect(arrive(later, 2000 + AWAY - 1)).toBe(later);
    expect(arrive(later, 2000 + AWAY)!.base).toEqual({ tips: ['b'], at: 2000 });
  });

  it('says when that was, like you would', () => {
    const now = new Date(2026, 11, 23, 1, 0).getTime();
    const at = (...d: [number, number, number, number]) => sinceLabel(new Date(...d).getTime() / 1000, now);
    expect(at(2026, 11, 23, 0)).toMatch(/^since 12:00/);
    expect(at(2026, 11, 22, 23)).toBe('since yesterday');
    expect(at(2026, 11, 21, 9)).toBe('since Monday');
    expect(at(2026, 11, 16, 9)).toBe('since 16 Dec');
    expect(at(2025, 11, 30, 9)).toBe('since 30 Dec 2025');
  });
});
