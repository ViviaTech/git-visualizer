/** What shows next to the mouse, in every view. */
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { GraphData, PullRequest } from '../../core/types';
import type { Hover } from '../map/controller';
import type { Model } from '../map/model';
import { plural, relTime } from './format';
import { Avatar, personKey } from './People';

interface Props {
  hover: Hover;
  graph: GraphData;
  model: Model;
  fresh?: Uint8Array;
  matched: Map<number, PullRequest>;
}

export function Tooltip({ hover, graph, model, fresh, matched }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Next to the mouse, but never outside the map or under the mouse.
  useLayoutEffect(() => {
    const el = box.current;
    const stage = el?.parentElement;
    if (!el || !stage) return;
    const x = Math.max(6, Math.min(hover.x + 16, stage.clientWidth - el.offsetWidth - 8));
    const below = hover.y + 18;
    const y = below + el.offsetHeight + 8 > stage.clientHeight ? Math.max(6, hover.y - el.offsetHeight - 12) : below;
    el.style.transform = `translate(${x}px, ${y}px)`;
  });
  return (
    <div class={`tip ${hover.kind === 'branch' ? 'tip-branch' : ''}`} key={hover.kind === 'branch' ? hover.index : -1} ref={box}>
      {hover.kind === 'branch' ? <BranchCard index={hover.index} graph={graph} model={model} pull={matched.get(hover.index)} /> : <Lines {...describe(hover, graph, model.colors, fresh)} />}
    </div>
  );
}

function Lines({ title, meta, color }: { title: string; meta: string; color?: string }) {
  return (
    <>
      <div class="tip-title">
        {color && <span class="dot" style={{ background: color }} />}
        {title}
      </div>
      <div class="tip-meta">{meta}</div>
    </>
  );
}

function describe(hover: Exclude<Hover, { kind: 'branch' }>, graph: GraphData, colors: string[], fresh?: Uint8Array): { title: string; meta: string; color?: string } {
  if (hover.kind === 'commit') {
    const c = graph.commits[hover.index];
    const tags = graph.refs.filter((r) => r.kind === 'tag' && r.commit === hover.index).map((r) => r.name);
    const about = [c.author, relTime(c.time), graph.chains[c.chain].name, ...tags.slice(0, 3)];
    if (fresh?.[hover.index]) about.push('new since your last visit');
    return { title: c.subject || '(no message)', meta: about.join(' · '), color: colors[c.chain] };
  }
  if (hover.kind === 'stub') {
    const s = hover.stub;
    const name = graph.chains[s.chain].name;
    const title = s.kind === 'merge' ? `${name} was merged` : s.kind === 'mergeEnd' ? `Merge of ${name}` : s.kind === 'fork' ? `${name} started here` : `Start of ${name}`;
    const where = s.kind === 'merge' || s.kind === 'forkEnd' ? 'Continues' : 'Comes from';
    return { title, meta: `${where} ${relTime(graph.commits[s.target].time)} · click to jump there`, color: colors[s.chain] };
  }
  if (hover.kind === 'note') return { title: hover.title, meta: hover.meta };
  if (hover.kind === 'moon') return { title: hover.commit.subject || '(no message)', meta: `${hover.commit.author} · ${relTime(hover.commit.time)} · click to open on GitHub` };
  return { title: 'Uncommitted changes', meta: 'Click to open Source Control' };
}

/** A branch in short: whose it is, how far from main, and what happened last. */
function BranchCard({ index, graph, model, pull }: { index: number; graph: GraphData; model: Model; pull?: PullRequest }) {
  const ch = graph.chains[index];
  const tip = graph.commits[ch.tip];
  const who = useMemo(() => {
    const found = new Map<string, { name: string; email: string; count: number }>();
    for (const c of graph.commits) {
      if (c.chain !== index) continue;
      const key = personKey(c.author, c.email);
      const p = found.get(key);
      if (p) p.count++;
      else found.set(key, { name: c.author, email: c.email, count: 1 });
    }
    return [...found.values()].sort((a, b) => b.count - a.count);
  }, [graph, index]);
  const state = model.states[index];
  const merge = state === 'merged' ? graph.edges.find((e) => e.merge && e.p === ch.tip) : undefined;
  const main = graph.chains.find((c) => c.isMain)?.name ?? 'main';
  const far = state === 'merged' ? null : model.distances.of(index);

  return (
    <>
      <div class="tip-title">
        <span class="dot" style={{ background: model.colors[index] }} />
        {ch.name}
      </div>
      {pull && (
        <div class="tip-pull">
          <span class="pr-num">#{pull.number}</span>
          <span>
            {pull.title}
            {pull.draft && <span class="muted"> (draft)</span>}
          </span>
        </div>
      )}
      <div class="tip-who">
        {who.slice(0, 3).map((p) => (
          <Avatar key={p.email} name={p.name} email={p.email} />
        ))}
        <span>
          {who
            .slice(0, 2)
            .map((p) => p.name)
            .join(', ')}
          {who.length > 2 && ` and ${who.length - 2} more`}
        </span>
      </div>
      {far && (
        <dl class="tip-far">
          <dt>↑ {far.ahead.toLocaleString('en')}</dt>
          <dd>{far.ahead === 1 ? 'commit' : 'commits'} not on {main} yet</dd>
          <dt>↓ {far.behind.toLocaleString('en')}</dt>
          <dd>{far.behind === 1 ? 'commit' : 'commits'} on {main} missing here</dd>
        </dl>
      )}
      <div class="tip-meta">
        {merge
          ? `${plural(ch.size, 'commit')}, merged into ${graph.chains[graph.commits[merge.c].chain].name} ${relTime(graph.commits[merge.c].time)}`
          : `Last commit ${relTime(tip.time)}: ${tip.subject || '(no message)'}`}
      </div>
    </>
  );
}
