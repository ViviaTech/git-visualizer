/** The author filter: who made commits here, and "only mine". */
import { useMemo, useState } from 'preact/hooks';
import type { GraphData, Me } from '../../core/types';
import { avatarHue, initials, plural, relTime } from './format';
import { Icon } from './icons';
import { Popover } from './Menu';

export interface Person {
  key: string;
  name: string;
  email: string;
  count: number;
  last: number;
}

/**
 * One key per person. People often commit with two emails (work and GitHub's
 * noreply), so the name is the key, and the email only when there is no name.
 */
export const personKey = (name: string, email: string) => (name.trim() || email.trim()).toLowerCase();

export function people(data: GraphData): Person[] {
  const map = new Map<string, Person>();
  for (const c of data.commits) {
    const key = personKey(c.author, c.email);
    const p = map.get(key);
    if (p) {
      p.count++;
      if (c.time > p.last) {
        p.last = c.time;
        p.name = c.author;
      }
    } else map.set(key, { key, name: c.author, email: c.email, count: 1, last: c.time });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.last - a.last);
}

interface Props {
  list: Person[];
  me: Me | null | undefined;
  author: string | null;
  onPick(key: string | null): void;
  onClose(): void;
}

export function PeoplePopover({ list, me, author, onPick, onClose }: Props) {
  const [q, setQ] = useState('');
  const meKey = me ? personKey(me.name, me.email) : null;
  const mine = meKey ? list.find((p) => p.key === meKey) : undefined;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? list.filter((p) => p.name.toLowerCase().includes(s) || p.email.toLowerCase().includes(s)) : list).slice(0, 60);
  }, [list, q]);
  const max = list[0]?.count ?? 1;
  const pick = (key: string | null) => {
    onPick(key);
    onClose();
  };

  return (
    <Popover class="people" label="Filter by author" onClose={onClose}>
      <div class="pop-head">
        <span>Show commits by</span>
        <span class="muted">{plural(list.length, 'person', 'people')}</span>
      </div>
      <div class="pop-quick">
        <button class={`pop-row ${author === null ? 'on' : ''}`} onClick={() => pick(null)}>
          <span class="avatar small everyone">
            <Icon name="people" size={13} />
          </span>
          <span class="pop-main">Everyone</span>
        </button>
        {mine && (
          <button class={`pop-row ${author === mine.key ? 'on' : ''}`} onClick={() => pick(mine.key)}>
            <Avatar name={mine.name} email={mine.email} />
            <span class="pop-main">Only my commits</span>
            <span class="pop-count">{mine.count}</span>
          </button>
        )}
      </div>
      {list.length > 6 && (
        <div class="pop-filter">
          <Icon name="search" size={14} />
          <input type="text" placeholder="Find a person" aria-label="Find a person" value={q} autoFocus onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        </div>
      )}
      <ul class="pop-list">
        {shown.map((p) => (
          <li key={p.key}>
            <button class={`pop-row ${author === p.key ? 'on' : ''}`} onClick={() => pick(author === p.key ? null : p.key)} title={`${p.email} · last commit ${relTime(p.last)}`}>
              <Avatar name={p.name} email={p.email} />
              <span class="pop-main">
                {p.name}
                {p.key === meKey && <span class="muted"> (you)</span>}
              </span>
              <span class="pop-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(4, (p.count / max) * 100)}%` }} />
              </span>
              <span class="pop-count">{p.count}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li class="muted pop-empty">No one matches “{q}”.</li>}
      </ul>
    </Popover>
  );
}

/** Someone's photo when it is known, or else their initials. */
export function Avatar({ name, email, photo, big }: { name: string; email: string; photo?: string | null; big?: boolean }) {
  const [broken, setBroken] = useState('');
  return (
    <span class={`avatar ${big ? '' : 'small'}`} style={{ '--h': avatarHue(email || name) }}>
      {photo && photo !== broken ? <img src={photo} alt="" referrerpolicy="no-referrer" onError={() => setBroken(photo)} /> : initials(name)}
    </span>
  );
}
