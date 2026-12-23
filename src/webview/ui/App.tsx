/** The whole webview: toolbar, branch list, map and commit details. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { computeLayout } from '../../core/layout';
import { findOverlaps, openRanges, rangeKey, rangeOf } from '../../core/overlap';
import type { HostMessage } from '../../core/protocol';
import { DEFAULT_PREFS, colorKey, type Look, type Settings } from '../../core/settings';
import type { News } from '../../core/visits';
import type { Check, CommitDetails, CompareResult, GitAction, GraphData, PullsInfo, RefTarget, RepoPayload, Stash } from '../../core/types';
import { GalaxyController } from '../galaxy/controller';
import type { Pose } from '../galaxy/flight';
import type { Replay } from '../galaxy/replay';
import { ListView } from '../list/listView';
import { MapController, type ContextTarget, type Hover } from '../map/controller';
import { buildModel } from '../map/model';
import type { Kind } from '../map/names';
import { changeColors, readTheme } from '../map/theme';
import { AppearancePopover } from './Appearance';
import { Branch } from './Branch';
import { ColourMenu } from './ColourMenu';
import { Compare } from './Compare';
import { Details } from './Details';
import { FileChip, useFileCommits, type FileFilter } from './FileChip';
import { plural, stashName } from './format';
import { Help } from './Help';
import { Icon } from './icons';
import { Legend } from './Legend';
import { ContextMenu, type MenuItem } from './Menu';
import { NewsChip, useFresh } from './News';
import { PeoplePopover, people, personKey } from './People';
import { PullsPopover, matchPulls, pullTip } from './Pulls';
import { ReplayBar } from './ReplayBar';
import { Search } from './Search';
import { Sidebar } from './Sidebar';
import { StashPanel } from './StashPanel';
import { SyncButtons } from './SyncButtons';
import { Tooltip } from './Tooltip';
import { usePullStars } from './usePullStars';
import { loadSettings, openRepoSettings, post, saveSettings } from './vscode';

type Status = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string };
const VIEWS: Settings['view'][] = ['list', 'map', 'galaxy'];
/** Branches that only a tag keeps are done, like merged ones. */
const kindOf = (state: string): Kind | null => (state === 'quiet' ? 'quiet' : state === 'merged' || state === 'loose' ? 'merged' : null);
/** Below this width the toolbar, branch list and details take less room. The stylesheet has the same number. */
const NARROW = '(max-width: 760px)';
type MenuState = { target: ContextTarget | { kind: 'stash'; hash: string }; x: number; y: number } | null;
/** How often to look again at tests that are still running. */
const CHECKS_MS = 60_000;

/** Older commit first: lower generation, then earlier time. */
const ordered = (d: GraphData, a: number, b: number): [number, number] => {
  const ca = d.commits[a];
  const cb = d.commits[b];
  return ca.gen < cb.gen || (ca.gen === cb.gen && ca.time <= cb.time) ? [a, b] : [b, a];
};

export function App() {
  const [payload, setPayload] = useState<RepoPayload | null>(null);
  const [keepView, setKeepView] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [focus, setFocus] = useState(-1);
  const [selected, setSelected] = useState(-1);
  const [details, setDetails] = useState<Map<string, CommitDetails>>(new Map());
  const [hover, setHover] = useState<Hover | null>(null);
  const [galaxyText, setGalaxyText] = useState('');
  const [help, setHelp] = useState(false);
  const [toast, setToast] = useState('');
  const [searchFocus, setSearchFocus] = useState(0);
  const [{ dark, plain }, setTheme] = useState(readTheme);
  const [compare, setCompare] = useState(-1);
  const [compares, setCompares] = useState<Map<string, CompareResult>>(new Map());
  /** Why details or a comparison couldn't be read, by commit hash or "from..to". */
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const [pulls, setPulls] = useState<PullsInfo | null>(null);
  const [news, setNews] = useState<News | null>(null);
  /** Everything that isn't new is faded. */
  const [onlyNew, setOnlyNew] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);
  const [popover, setPopover] = useState<'people' | 'pulls' | 'look' | null>(null);
  const [fetching, setFetching] = useState<string | null>(null);
  /** The last branch that arrived, and why it may not show. */
  const [arrived, setArrived] = useState<{ branch: string; remotesOff: boolean } | null>(null);
  const [absent, setAbsent] = useState<Map<string, string>>(new Map());
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  /** In a narrow tab, the branch list opens over the history. */
  const [drawer, setDrawer] = useState(false);
  /** Where the toolbar's "more" menu hangs. */
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  /** The width of the branch list while you drag its edge. */
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  /** The colour around everything while you drag its slider. */
  const [dragGlow, setDragGlow] = useState<number | null>(null);
  /** The stash in the panel on the right, by its hash. */
  const [stash, setStash] = useState<string | null>(null);
  /** The file whose history shows, and the commits that changed it. */
  const [file, setFile] = useState<FileFilter | null>(null);
  const [fileHashes, setFileHashes] = useState<{ path: string; hashes: Set<string> } | null>(null);
  const [files, setFiles] = useState<string[] | null>(null);
  const [syncing, setSyncing] = useState<'push' | 'pull' | null>(null);
  /** The branch that gets another colour, and where to choose it. */
  const [colouring, setColouring] = useState<{ branch: string; x: number; y: number } | null>(null);
  const [checks, setChecks] = useState<Map<string, Check | null>>(new Map());
  const sidebar = narrow ? drawer : settings.sidebar;
  const toggleSidebar = () => (narrow ? setDrawer(!drawer) : update({ sidebar: !settings.sidebar }));

  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const onChange = () => {
      setNarrow(query.matches);
      setDrawer(false);
      setMore(null);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // Follow VS Code theme changes (it toggles classes on <body>).
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(readTheme()));
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  const mapHost = useRef<HTMLDivElement>(null);
  const stripHost = useRef<HTMLDivElement>(null);
  const ctrl = useRef<MapController | null>(null);
  const listHost = useRef<HTMLDivElement>(null);
  const list = useRef<ListView | null>(null);
  const [stats, setStats] = useState<Map<string, [number, number]>>(new Map());
  const [avatars, setAvatars] = useState<Map<string, string | null>>(new Map());

  const update = (patch: Partial<Settings> | ((now: Settings) => Partial<Settings>)) =>
    setSettings((s) => {
      const next = { ...s, ...(typeof patch === 'function' ? patch(s) : patch) };
      saveSettings(s, next);
      return next;
    });

  const { palette, faces, dimMerged, rows, mapSpace, authors, changes, colors: picked } = settings;
  const level = dragGlow ?? settings.glow;
  const look = useMemo<Look>(() => ({ glow: level, palette, faces, dimMerged, rows, mapSpace, authors, changes }), [level, palette, faces, dimMerged, rows, mapSpace, authors, changes]);

  // --- Layout is computed here, so every view can share it ---
  // The payload also changes with the number of uncommitted files; the history doesn't.
  const snapshot = payload?.snapshot ?? null;
  const graph = useMemo(() => (payload ? computeLayout(payload.snapshot, payload.repoName) : null), [snapshot]);
  const model = useMemo(() => (graph ? buildModel(graph, dark, palette, picked) : null), [graph, dark, palette, picked]);
  const hidden = useMemo(() => {
    const set = new Set<number>();
    if (graph) graph.chains.forEach((c, i) => settings.hidden.includes(c.name) && !c.isHead && set.add(i));
    return set;
  }, [graph, settings.hidden]);
  /** On the map, whole kinds of branches can be off too. */
  const mapHidden = useMemo(() => {
    if (!model || !settings.mapOff.length) return hidden;
    const set = new Set(hidden);
    model.states.forEach((s, i) => settings.mapOff.includes(kindOf(s) ?? '') && !model.data.chains[i].isHead && set.add(i));
    return set;
  }, [model, hidden, settings.mapOff]);

  // --- Author filter and pull requests ------------------------------------------------
  const personList = useMemo(() => (graph ? people(graph) : []), [graph]);
  const author = settings.author && personList.some((p) => p.key === settings.author) ? settings.author : null;
  const authorPerson = author ? personList.find((p) => p.key === author) : undefined;
  const fresh = useFresh(graph, news, hidden);
  const highlight = onlyNew ? fresh : null;
  const changed = useFileCommits(graph, file && fileHashes?.path === file.path ? fileHashes.hashes : null, hidden);
  const masks = useMemo(() => {
    if (!graph || (!author && !highlight && !changed)) return { authorMask: null, chainMask: null };
    const authorMask = new Uint8Array(graph.commits.length);
    const chainMask = new Uint8Array(graph.chains.length);
    graph.commits.forEach((c, i) => {
      if ((!author || personKey(c.author, c.email) === author) && (!highlight || highlight.mask[i]) && (!changed || changed.mask[i])) {
        authorMask[i] = 1;
        chainMask[c.chain] = 1;
      }
    });
    return { authorMask, chainMask };
  }, [graph, author, highlight, changed]);
  const matched = useMemo(() => (graph ? matchPulls(graph, pulls) : new Map()), [graph, pulls]);
  const pullNumbers = useMemo(() => new Map([...matched].map(([chain, pr]) => [chain, pr.number])), [matched]);

  // --- Stashes ----------------------------------------------------------------------------
  const stashes = snapshot?.stashes ?? [];
  /** By the commit they were made on, when that is loaded. */
  const stashesAt = useMemo(() => {
    const at = new Map<number, Stash[]>();
    if (!graph || !stashes.length) return at;
    const index = new Map(graph.commits.map((c, i) => [c.hash, i]));
    for (const s of stashes) {
      const i = index.get(s.base);
      if (i !== undefined) at.set(i, [...(at.get(i) ?? []), s]);
    }
    return at;
  }, [graph]);
  const baseOf = (s: Stash) => [...stashesAt].find(([, list]) => list.includes(s))?.[0] ?? -1;

  // Keep focus, selection and comparison pointing at the same things across reloads.
  const prev = useRef<{ focus?: string; selected?: string; compare?: string }>({});
  useEffect(() => {
    if (!graph) return;
    const { focus: f, selected: s, compare: c } = prev.current;
    setFocus(f ? graph.chains.findIndex((x) => x.name === f) : -1);
    setSelected(s ? graph.commits.findIndex((x) => x.hash === s) : -1);
    setCompare(c ? graph.commits.findIndex((x) => x.hash === c) : -1);
  }, [graph]);
  useEffect(() => {
    prev.current = {
      focus: graph && focus >= 0 ? graph.chains[focus]?.name : undefined,
      selected: graph && selected >= 0 ? graph.commits[selected]?.hash : undefined,
      compare: graph && compare >= 0 ? graph.commits[compare]?.hash : undefined,
    };
  }, [graph, focus, selected, compare]);

  const comparing = graph && selected >= 0 && compare >= 0 && compare !== selected ? ordered(graph, selected, compare) : null;
  const ask = (key: string, message: Parameters<typeof post>[0]) => {
    setFailures((f) => (f.has(key) ? new Map([...f].filter(([k]) => k !== key)) : f));
    post(message);
  };
  const compareKey = comparing && graph ? `${graph.commits[comparing[0]].hash}..${graph.commits[comparing[1]].hash}` : '';
  const askCompare = () => {
    if (!comparing || !graph || compares.has(compareKey)) return;
    ask(compareKey, { type: 'compare', from: graph.commits[comparing[0]].hash, to: graph.commits[comparing[1]].hash });
  };
  useEffect(askCompare, [compareKey]);

  // --- What one branch changed, and which others change the same files. Only the map shows it ---
  const isMap = settings.view === 'map';
  /** The branch in the panel on the right. */
  const branch = isMap && graph && selected < 0 && graph.chains[focus] ? focus : -1;
  const branchRange = useMemo(() => {
    if (!model || branch < 0) return null;
    const { data, ends, states } = model;
    const into = states[branch] === 'merged' ? data.commits[ends.into[branch]] : undefined;
    return rangeOf(data, branch, into?.parents[0]);
  }, [model, branch]);
  const branchKey = branchRange ? rangeKey(branchRange) : '';
  const askBranch = () => {
    if (branchRange && !compares.has(branchKey)) ask(branchKey, { type: 'compare', from: branchRange.from, to: branchRange.to });
  };
  useEffect(askBranch, [branchKey]);
  const [touched, setTouched] = useState<Map<string, string[]>>(new Map());
  const askedTouched = useRef(new Set<string>());
  const ranges = useMemo(() => (isMap && model ? openRanges(model.data, model.states, focus) : []), [isMap, model, focus]);
  useEffect(() => {
    const missing = ranges.filter((r) => !askedTouched.current.has(rangeKey(r)));
    if (!missing.length) return;
    missing.forEach((r) => askedTouched.current.add(rangeKey(r)));
    post({ type: 'touched', ranges: missing.map(({ from, to }) => ({ from, to })) });
  }, [ranges]);
  const overlaps = useMemo(() => (graph ? findOverlaps(graph, ranges, touched) : new Map()), [graph, ranges, touched]);

  // The panel on the right shows one thing: the last one you chose.
  useEffect(() => {
    if (selected >= 0 || focus >= 0) setStash(null);
  }, [selected, focus]);
  const openStash = selected < 0 && branch < 0 ? stashes.find((s) => s.hash === stash) : undefined;
  const askStash = () => {
    if (openStash && !details.has(openStash.hash)) ask(openStash.hash, { type: 'details', hash: openStash.hash, stash: true });
  };
  useEffect(askStash, [openStash?.hash]);

  /** The selection right now, also before the page has caught up: keys can come faster than that. */
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  const select = useCallback((i: number) => {
    selectedNow.current = i;
    setSelected(i);
    setCompare(-1);
  }, []);
  /** Ctrl+click: compare with the selected commit, or select it when nothing is. */
  const compareWith = useCallback((i: number) => {
    setSelected((s) => {
      if (s < 0 || s === i) {
        setCompare(-1);
        return i;
      }
      setCompare(i);
      return s;
    });
  }, []);

  // --- Map controller -------------------------------------------------------------
  useEffect(() => {
    const c = new MapController(mapHost.current!, stripHost.current!, {
      onSelect: select,
      onCompare: compareWith,
      onContext: (target, x, y) => {
        setPopover(null);
        setMenu({ target, x, y });
      },
      onFocus: (i) => setFocus(i),
      onHover: setHover,
      onOpenChanges: () => post({ type: 'openChanges' }),
      onNeedPhotos: (people) => post({ type: 'avatars', people }),
      onPerson: (key) => update({ author: key }),
      onKind: (kind) => update(({ mapOff: off }) => ({ mapOff: off.includes(kind) ? off.filter((k) => k !== kind) : [...off, kind] })),
      personKey,
    });
    ctrl.current = c;
    return () => c.dispose();
  }, []);

  // A new model from the same history (the theme changed) keeps the camera where it is.
  // Only fresh history may reset it.
  const lastSnapshot = useRef<typeof snapshot>(null);
  useEffect(() => {
    if (!model) return;
    const same = lastSnapshot.current === snapshot;
    lastSnapshot.current = snapshot;
    ctrl.current?.setModel(model, keepView || same, flatState());
  }, [model]);

  const mapState = () => ({
    focus,
    selected,
    compare: comparing ? compare : -1,
    hidden,
    dimMerged: settings.dimMerged,
    uncommitted: payload?.uncommitted ?? 0,
    authorMask: masks.authorMask,
    chainMask: masks.chainMask,
    pulls: pullNumbers,
    fresh: fresh?.mask ?? null,
  });
  const flatState = () => ({
    ...mapState(),
    look,
    hidden: mapHidden,
    byPeople: settings.mapRows === 'people',
    people: personList,
    author,
    off: settings.mapOff,
    overlaps,
    checks,
    stashes: stashesAt,
  });
  /** Where to go once a kind of branch that was off is back on the map. */
  const flyNext = useRef<(() => void) | null>(null);
  useEffect(() => {
    ctrl.current?.setState(flatState());
    flyNext.current?.();
    flyNext.current = null;
  }, [focus, selected, compare, mapHidden, look, settings.mapRows, payload?.uncommitted, masks, pullNumbers, fresh, overlaps, checks, stashesAt]);
  useEffect(() => ctrl.current?.setPhotos(avatars), [avatars]);

  // --- List view ---------------------------------------------------------------------
  const isList = settings.view === 'list';
  const isGalaxy = settings.view === 'galaxy';
  const viewRef = useRef(settings.view);
  viewRef.current = settings.view;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const listState = () => ({
    data: graph,
    colors: model?.colors ?? [],
    hidden,
    focus,
    selected,
    compare: comparing ? compare : -1,
    dimMerged: settings.dimMerged,
    uncommitted: payload?.uncommitted ?? 0,
    authorMask: masks.authorMask,
    chainMask: masks.chainMask,
    pulls: pullNumbers,
    fresh: fresh?.mask ?? null,
    look,
    stats,
    avatars,
    checks,
    stashes: stashesAt,
    personKey,
  });
  useEffect(() => {
    if (!isList || !listHost.current) return;
    const v = new ListView(
      listHost.current,
      {
        onSelect: select,
        onCompare: compareWith,
        onFocus: (i) => setFocus(i),
        onContext: (target, x, y) => {
          setPopover(null);
          setMenu({ target, x, y });
        },
        onOpenChanges: () => post({ type: 'openChanges' }),
        onCopy: (i) => post({ type: 'copy', text: graphRef.current!.commits[i].hash, label: 'hash' }),
        onHover: setHover,
        onNeed: (hashes, people) => {
          if (hashes.length) post({ type: 'stats', hashes });
          if (people.length) post({ type: 'avatars', people });
        },
        onSee: (hashes) => askChecks(hashes),
        onStash: (i) => showStash.current(stashesRef.current.get(i)?.[0].hash ?? null),
      },
      listState(),
    );
    list.current = v;
    if (selected >= 0) v.scrollToCommit(selected, false);
    return () => {
      v.dispose();
      setHover(null);
      list.current = null;
    };
  }, [isList]);
  useEffect(() => {
    list.current?.set(listState());
  }, [graph, model, hidden, focus, selected, compare, look, payload?.uncommitted, masks, pullNumbers, fresh, stats, avatars, checks, stashesAt]);

  // --- Galaxy view -------------------------------------------------------------------
  const galaxyHost = useRef<HTMLDivElement>(null);
  const pullStars = usePullStars(graph, isGalaxy, selected, settings.starColor);
  const galaxy = useRef<GalaxyController | null>(null);
  const [galaxyError, setGalaxyError] = useState(false);
  const [replay, setReplay] = useState<Replay | null>(null);
  /** The details window was dragged away from its star. */
  const [parked, setParked] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  /** Where the camera was, so leaving and coming back doesn't lose your place. */
  const galaxyPose = useRef<Pose | null>(null);
  const galaxySnapshot = useRef<typeof snapshot>(null);
  const canFly = useRef(true);
  canFly.current = !menu && !popover && !more && !help && !colouring;
  useEffect(() => {
    if (!isGalaxy || !galaxyHost.current) return;
    let g: GalaxyController;
    try {
      g = new GalaxyController(galaxyHost.current, {
        onSelect: select,
        onCompare: compareWith,
        onFocus: (i) => setFocus(i),
        onContext: (target, x, y) => {
          setPopover(null);
          setMenu({ target, x, y });
        },
        onHover: setHover,
        onStatus: setGalaxyText,
        onOpenChanges: () => post({ type: 'openChanges' }),
        canFly: () => canFly.current,
        onMoved: () => update({ galaxyKnown: true }),
        onPark: setParked,
        onOpenUrl: (url) => post({ type: 'openUrl', url }),
      });
    } catch (err) {
      console.error(err);
      setGalaxyError(true);
      return;
    }
    galaxy.current = g;
    setReplay(g.replay);
    return () => {
      galaxyPose.current = g.pose();
      g.dispose();
      galaxy.current = null;
      setReplay(null);
      setHover(null);
      setParked(false);
    };
  }, [isGalaxy]);
  useEffect(() => {
    const g = galaxy.current;
    if (!g || !graph) return;
    // As on the map: only fresh history may move the camera back to the start.
    const stay = !!galaxySnapshot.current && (keepView || galaxySnapshot.current === snapshot);
    // Back from another view, the camera returns to its place. Otherwise it just carries on.
    const pose = stay ? (galaxyPose.current ?? 'stay') : null;
    galaxyPose.current = null;
    galaxySnapshot.current = snapshot;
    g.setGraph(graph, pose, !!pullStars.numbers, palette, picked);
    g.setState(mapState());
  }, [graph, isGalaxy, palette, picked]);
  // Runs after the galaxy has its graph, also when only the look changed.
  useEffect(() => {
    if (pullStars.look) galaxy.current?.setPulls(pullStars.look);
  }, [pullStars.look, isGalaxy, palette, picked]);
  useEffect(() => galaxy.current?.setPullCommits(pullStars.moons), [pullStars.moons, isGalaxy, palette, picked]);
  const legendRef = useRef<HTMLDivElement>(null);
  const hasLegend = isGalaxy && !galaxyError && !!pullStars.numbers;
  useEffect(() => {
    if (galaxy.current) galaxy.current.legend = hasLegend ? legendRef.current : null;
  }, [hasLegend]);
  useEffect(() => {
    galaxy.current?.setState(mapState());
  }, [focus, selected, compare, hidden, settings.dimMerged, payload?.uncommitted, masks, pullNumbers, fresh]);
  // The window with the details floats over the galaxy, which moves it with its star.
  const hasCard = isGalaxy && !galaxyError && selected >= 0 && !!graph?.commits[selected];
  useEffect(() => {
    galaxy.current?.card.attach(hasCard ? cardRef.current : null);
  }, [hasCard]);
  useEffect(() => ctrl.current?.setPaused(settings.view !== 'map'), [settings.view]);
  /** The view you can fly around in: the galaxy when it's open, or else the map. */
  const viewer = () => galaxy.current ?? ctrl.current;

  // Ask for file details when a commit is selected.
  const askDetails = () => {
    if (!graph || selected < 0) return;
    const c = graph.commits[selected];
    if (c && !details.has(c.hash)) {
      ask(c.hash, { type: 'details', hash: c.hash, firstParent: c.parents.length ? graph.commits[c.parents[0]].hash : undefined });
    }
  };
  useEffect(askDetails, [graph, selected]);

  // --- What the tests on GitHub said ----------------------------------------------------------
  const askedChecks = useRef(new Set<string>());
  const askChecks = (hashes: string[]) => {
    const todo = hashes.filter((h) => !askedChecks.current.has(h));
    todo.forEach((h) => askedChecks.current.add(h));
    if (todo.length) post({ type: 'checks', hashes: todo });
  };
  useEffect(() => {
    if (!graph || !model) return;
    const tips = [...matched.keys()];
    if (isMap) model.states.forEach((s, i) => s !== 'merged' && s !== 'loose' && tips.push(i));
    const at = [graph.head, selected, ...tips.map((i) => graph.chains[i].tip)];
    askChecks([...new Set(at)].filter((i) => graph.commits[i]).map((i) => graph.commits[i].hash));
  }, [graph, model, matched, selected, isMap]);
  useEffect(() => {
    const running = [...checks].filter(([, c]) => c === 'running').map(([h]) => h);
    if (!running.length) return;
    const t = setTimeout(() => post({ type: 'checks', hashes: running }), CHECKS_MS);
    return () => clearTimeout(t);
  }, [checks]);

  // --- The history of one file ------------------------------------------------------------------
  /** Go to its newest commit once git found it, when you aren't on one already. */
  const jump = useRef(false);
  const follow = (path: string, from?: string) => {
    jump.current = !from;
    setFile({ path, from });
  };
  useEffect(() => {
    if (file) post({ type: 'fileHistory', path: file.path, from: file.from });
  }, [file, snapshot]);

  // --- Messages from the extension ------------------------------------------------------
  useEffect(() => {
    const onMsg = (e: MessageEvent<HostMessage>) => {
      const m = e.data;
      pullStars.onMessage(m);
      if (m.type === 'loading') setStatus((s) => (s.kind === 'error' ? { kind: 'loading' } : s));
      else if (m.type === 'repo') {
        setKeepView(m.keepView);
        setPayload(m.payload);
        setStatus({ kind: 'ready' });
        // Asked for again when they are needed.
        setFiles(null);
        askedChecks.current.clear();
        list.current?.seeAgain();
      } else if (m.type === 'uncommitted') setPayload((p) => (p ? { ...p, uncommitted: m.count } : p));
      else if (m.type === 'news') {
        setNews(m.news);
        if (!m.news.hashes.length) setOnlyNew(false);
      } else if (m.type === 'details') setDetails((d) => new Map(d).set(m.details.hash, m.details));
      else if (m.type === 'compare') setCompares((d) => new Map(d).set(`${m.result.from}..${m.result.to}`, m.result));
      else if (m.type === 'touched') setTouched((d) => new Map([...d, ...Object.entries(m.files)]));
      else if (m.type === 'failed') setFailures((f) => new Map(f).set(m.key, m.message));
      else if (m.type === 'repoSettings') {
        setNews(null);
        setOnlyNew(false);
        setFile(null);
        setStash(null);
        setChecks(new Map());
        setSettings((s) => ({ ...s, ...openRepoSettings(m.root, m.settings) }));
      }
      else if (m.type === 'photosChanged') {
        setAvatars(new Map());
        list.current?.askPhotosAgain();
        ctrl.current?.askPhotosAgain();
      } else if (m.type === 'pulls') setPulls(m.pulls);
      else if (m.type === 'fetched') {
        setFetching(null);
        if (m.ok) setArrived({ branch: m.branch, remotesOff: !!m.remotesOff });
      }
      else if (m.type === 'stats') setStats((d) => new Map([...d, ...Object.entries(m.stats)]));
      else if (m.type === 'checks') setChecks((d) => new Map([...d, ...Object.entries(m.checks)]));
      else if (m.type === 'files') setFiles(m.paths);
      else if (m.type === 'showFile') follow(m.path);
      else if (m.type === 'synced') setSyncing(null);
      else if (m.type === 'fileHistory') {
        if (m.hashes) setFileHashes({ path: m.path, hashes: new Set(m.hashes) });
        else {
          setFile((now) => (now?.path === m.path ? null : now));
          setToast(`Couldn’t read the history of ${m.path}`);
        }
      }
      else if (m.type === 'avatars') setAvatars((d) => new Map([...d, ...Object.entries(m.urls)]));
      else if (m.type === 'error') setStatus({ kind: 'error', message: m.message });
      else if (m.type === 'toast') setToast(m.text);
    };
    window.addEventListener('message', onMsg);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', onMsg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  // --- Actions ------------------------------------------------------------------------
  const offRef = useRef<{ states: string[]; off: string[] }>({ states: [], off: [] });
  offRef.current = { states: model?.states ?? [], off: settings.mapOff };
  /** Goes somewhere on the map or in the galaxy. When the map leaves that kind of branch out, it comes back first. */
  const flyTo = (chain: number, go: () => void) => {
    const { states, off } = offRef.current;
    const kind = kindOf(states[chain]);
    if (viewRef.current !== 'map' || !kind || !off.includes(kind) || graphRef.current?.chains[chain].isHead) return go();
    flyNext.current = go;
    update({ mapOff: off.filter((k) => k !== kind) });
  };
  const focusChain = useCallback((i: number, fly = true) => {
    setFocus(i);
    if (i < 0 || !fly) return;
    const g = graphRef.current;
    if (viewRef.current === 'list') {
      if (g) list.current?.scrollToCommit(g.chains[i].tip);
    } else flyTo(i, () => viewer()?.flyToChain(i));
  }, []);
  const goToCommit = useCallback((i: number) => {
    select(i);
    if (viewRef.current === 'list') list.current?.scrollToCommit(i);
    else flyTo(graphRef.current?.commits[i]?.chain ?? -1, () => viewer()?.flyToCommit(i));
  }, []);
  // The branch of a pull request arrived: go there, unless you moved on to something else.
  useEffect(() => {
    const pr = arrived && pulls?.items.find((p) => p.branch === arrived.branch);
    if (!arrived || !pr || !graph) return;
    setArrived(null);
    const tip = pullTip(graph, pulls!, pr);
    if (tip < 0) {
      const why = arrived.remotesOff ? 'Fetched, but remote branches are turned off in the settings' : 'Fetched, but older than the commits loaded here';
      setAbsent((a) => new Map(a).set(pr.branch, why));
      return;
    }
    setToast(`Fetched ${pr.branch}`);
    if (popover !== 'pulls') return;
    setPopover(null);
    goToCommit(tip);
  }, [arrived]);

  useEffect(() => {
    if (!jump.current || !changed?.list.length) return;
    jump.current = false;
    setFocus(-1);
    goToCommit(changed.list[0]);
  }, [changed]);

  const stashesRef = useRef(stashesAt);
  stashesRef.current = stashesAt;
  const showStash = useRef((_: string | null) => {});
  showStash.current = (hash) => {
    setDrawer(false);
    select(-1);
    setFocus(-1);
    setStash(hash);
    const s = stashes.find((x) => x.hash === hash);
    const base = s ? baseOf(s) : -1;
    if (base < 0) return;
    if (isList) list.current?.scrollToCommit(base);
    else flyTo(graph!.commits[base].chain, () => viewer()?.flyToCommit(base));
  };

  /** Arrow keys: one row in the list, or one commit along the branch in the galaxy. */
  const step = (delta: number) => {
    const next = (isGalaxy ? galaxy.current?.neighbour(selectedNow.current, -delta) : list.current?.neighbour(selectedNow.current, delta)) ?? -1;
    if (next >= 0) goToCommit(next);
  };
  /** The next commit further down that is new, or that changed the file you follow. Starts over at the end. */
  const nextNew = () => {
    const among = file ? changed?.list : fresh?.list;
    if (!among?.length) return;
    const next = selected >= 0 ? among.find((i) => i < selected) : undefined;
    setFocus(-1);
    goToCommit(next ?? among[0]);
  };
  const goHead = () => {
    if (graph && graph.head >= 0) {
      setFocus(-1);
      goToCommit(graph.head);
    }
  };
  const toggleHidden = (names: string[], hide: boolean) => {
    const set = new Set(settings.hidden);
    names.forEach((n) => (hide ? set.add(n) : set.delete(n)));
    update({ hidden: [...set] });
  };

  /** Commits that the branch you are on has already. */
  const onHead = useMemo(() => {
    const has = new Uint8Array(graph?.commits.length ?? 0);
    const todo = graph && graph.head >= 0 ? [graph.head] : [];
    while (todo.length) {
      const i = todo.pop()!;
      if (has[i]) continue;
      has[i] = 1;
      todo.push(...graph!.commits[i].parents);
    }
    return has;
  }, [graph]);

  // --- Right-click menus ---------------------------------------------------------------
  const commitTarget = (i: number): RefTarget => ({ kind: 'commit', name: graph!.commits[i].hash, hash: graph!.commits[i].hash });
  const chainTarget = (i: number): RefTarget | null => {
    const ch = graph!.chains[i];
    if (ch.nameSource !== 'ref' || ch.kind === 'anon' || ch.kind === 'head') return null;
    return { kind: ch.kind, name: ch.name, hash: graph!.commits[ch.tip].hash };
  };

  const commitMenu = (i: number): MenuItem[] => {
    const g = graph!;
    const c = g.commits[i];
    const items: MenuItem[] = [
      { label: 'Show details', icon: 'message', run: () => select(i) },
      { label: 'Copy hash', icon: 'copy', run: () => post({ type: 'copy', text: c.hash, label: 'hash' }) },
      { label: 'Copy message', icon: 'copy', run: () => post({ type: 'copy', text: c.subject, label: 'message' }) },
      'sep',
    ];
    if (selected >= 0 && selected !== i) {
      items.push({ label: `Compare with ${g.commits[selected].hash.slice(0, 7)}`, icon: 'compare', hint: 'Ctrl+click', run: () => setCompare(i) });
    }
    if (g.head >= 0 && g.head !== i) {
      items.push({
        label: 'Compare with HEAD',
        icon: 'compare',
        run: () => {
          setSelected(g.head);
          setCompare(i);
        },
      });
    }
    if (items[items.length - 1] !== 'sep') items.push('sep');
    items.push(
      { label: 'Create branch here…', icon: 'branch', run: () => post({ type: 'action', action: { kind: 'createBranch', hash: c.hash } }) },
      { label: 'Create tag here…', icon: 'tag', run: () => post({ type: 'action', action: { kind: 'createTag', hash: c.hash } }) },
    );
    if (g.head >= 0) {
      items.push(
        onHead[i]
          ? { label: 'Undo this commit…', icon: 'undo', hint: 'revert', run: () => post({ type: 'action', action: { kind: 'revert', hash: c.hash } }) }
          : { label: `Copy onto ${g.headBranch ?? 'HEAD'}…`, icon: 'pick', hint: 'cherry-pick', run: () => post({ type: 'action', action: { kind: 'cherryPick', hash: c.hash } }) },
      );
    }
    if (g.head !== i) items.push({ label: 'Check out this commit…', icon: 'checkout', run: () => post({ type: 'action', action: { kind: 'checkout', target: commitTarget(i) } }) });
    const aside = stashesAt.get(i) ?? [];
    if (aside.length) items.push('sep', ...aside.map((s): MenuItem => ({ label: `Show stash: ${stashName(s)}`, icon: 'stash', run: () => showStash.current(s.hash) })));
    return items;
  };

  const chainMenu = (i: number): MenuItem[] => {
    const g = graph!;
    const ch = g.chains[i];
    const t = chainTarget(i);
    const pr = matched.get(i);
    const items: MenuItem[] = [
      { label: focus === i ? 'Show all branches' : 'Focus this branch', icon: 'target', run: () => (focus === i ? setFocus(-1) : focusChain(i)) },
      { label: 'Copy name', icon: 'copy', run: () => post({ type: 'copy', text: ch.name, label: 'branch name' }) },
    ];
    if (ch.nameSource !== 'none') items.push({ label: 'Change colour…', icon: 'colour', run: () => setColouring({ branch: ch.name, x: menu?.x ?? 0, y: menu?.y ?? 0 }) });
    if (!ch.isHead) items.push({ label: 'Hide from the map', icon: 'eyeOff', run: () => toggleHidden([ch.name], true) });
    if (pr) items.push({ label: `Open pull request #${pr.number}`, icon: 'pr', run: () => post({ type: 'openUrl', url: pr.url }) });
    if (t) {
      items.push('sep');
      if (!ch.isHead) {
        items.push({
          label: t.kind === 'remote' ? `Check out ${t.name.slice(t.name.indexOf('/') + 1)}` : t.kind === 'tag' ? 'Check out this tag…' : 'Check out',
          icon: 'checkout',
          run: () => post({ type: 'action', action: { kind: 'checkout', target: t } }),
        });
        if (g.headBranch && t.kind !== 'tag') {
          items.push({ label: `Merge into ${g.headBranch}…`, icon: 'merge', run: () => post({ type: 'action', action: { kind: 'merge', target: t } }) });
        }
      }
      items.push({ label: 'Create branch from here…', icon: 'branch', run: () => post({ type: 'action', action: { kind: 'createBranch', hash: t.hash } }) });
      if (t.kind === 'branch' && !ch.isHead) {
        items.push('sep', { label: 'Delete branch…', icon: 'trash', danger: true, run: () => post({ type: 'action', action: { kind: 'deleteBranch', name: t.name } }) });
      }
    }
    return items;
  };

  const stashMenu = (hash: string): MenuItem[] => {
    const run = (kind: Extract<GitAction['kind'], `stash${string}`>) => () => post({ type: 'action', action: { kind, hash } });
    return [
      { label: 'Show what is in it', icon: 'stash', run: () => showStash.current(hash) },
      'sep',
      { label: 'Apply', icon: 'check', run: run('stashApply') },
      { label: 'Apply and delete', icon: 'check', run: run('stashPop') },
      'sep',
      { label: 'Delete…', icon: 'trash', danger: true, run: run('stashDrop') },
    ];
  };

  const rowsItem = (): MenuItem =>
    settings.mapRows === 'people'
      ? { label: 'A row for each branch', icon: 'branch', run: () => update({ mapRows: 'branches' }) }
      : { label: 'A row for each person', icon: 'people', run: () => update({ mapRows: 'people' }) };

  const mapMenu = (): MenuItem[] => [
    { label: 'Go to HEAD', icon: 'target', hint: 'H', run: goHead },
    { label: 'Show everything', icon: 'fit', hint: '0', run: () => viewer()?.fitAll() },
    ...(isMap ? [rowsItem()] : []),
  ];

  /** What the toolbar has no room for in a narrow tab. */
  const moreMenu = (): MenuItem[] => [
    { label: 'Appearance', icon: 'sliders', hint: ',', run: () => setPopover('look') },
    { label: 'Refresh', icon: 'refresh', run: () => post({ type: 'refresh' }) },
    'sep',
    { label: `How to read the ${settings.view}`, icon: 'help', hint: '?', run: () => setHelp(true) },
  ];

  // --- Keyboard ---------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Open menus and popovers handle their own keys.
      if (menu || popover || more || colouring) return;
      const typing = (e.target as HTMLElement).tagName === 'INPUT';
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        setSearchFocus((n) => n + 1);
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      // The galaxy flies with W A S D Q E and handles those itself.
      if (isGalaxy && !help && /^Key[WASDQE]$/.test(e.code)) return;
      const c = isGalaxy ? null : ctrl.current;
      /** On the map, arrows walk from the selected commit, or move the map when there is none. */
      const arrow = (dir: 'newer' | 'older' | 'up' | 'down', dx: number, dy: number) => {
        if (selected < 0) return c?.pan(dx, dy);
        const next = c?.neighbour(selected, dir) ?? -1;
        if (next < 0) return;
        select(next);
        c?.reveal(next);
      };
      const nextView = () => update({ view: VIEWS[(VIEWS.indexOf(settings.view) + 1) % VIEWS.length] });
      const keys: Record<string, () => void> = {
        '+': () => viewer()?.zoom(1.5),
        '=': () => viewer()?.zoom(1.5),
        '-': () => viewer()?.zoom(1 / 1.5),
        '0': () => (isList ? list.current?.scrollToTop() : viewer()?.fitAll()),
        v: nextView,
        V: nextView,
        n: nextNew,
        N: nextNew,
        h: goHead,
        H: goHead,
        b: toggleSidebar,
        B: toggleSidebar,
        '?': () => setHelp(true),
        a: () => setPopover('people'),
        A: () => setPopover('people'),
        ',': () => setPopover('look'),
        ...(isGalaxy && { p: () => replay?.toggle(), P: () => replay?.toggle() }),
        ArrowLeft: () => (isGalaxy ? step(1) : isList ? undefined : arrow('older', 90, 0)),
        ArrowRight: () => (isGalaxy ? step(-1) : isList ? undefined : arrow('newer', -90, 0)),
        ArrowUp: () => (isList || isGalaxy ? step(-1) : arrow('up', 0, 90)),
        ArrowDown: () => (isList || isGalaxy ? step(1) : arrow('down', 0, -90)),
        ...(isList && {
          PageUp: () => step(-(list.current?.page ?? 1)),
          PageDown: () => step(list.current?.page ?? 1),
          Home: () => step(-Infinity),
          End: () => step(Infinity),
        }),
        Escape: () => {
          if (help) setHelp(false);
          else if (drawer) setDrawer(false);
          else if (comparing) setCompare(-1);
          else if (selected >= 0) setSelected(-1);
          else if (openStash) setStash(null);
          else if (focus >= 0) setFocus(-1);
          else if (isGalaxy && replay?.active) replay.stop();
          else if (file) setFile(null);
          else if (highlight) setOnlyNew(false);
          else if (isGalaxy && pullStars.group !== null) pullStars.setGroup(null);
          else update({ author: null });
        },
      };
      const fn = keys[e.key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // --- View ---------------------------------------------------------------------------------
  const colors = model?.colors ?? [];
  const headIndex = graph && graph.head >= 0 ? graph.commits[graph.head].chain : -1;
  /** The frame glows in the colour of the branch you look at, or else the one you are on. */
  const glow = colors[focus >= 0 ? focus : headIndex];
  const sideWidth = dragWidth ?? settings.sideWidth;
  const openCount = model ? model.states.filter((s) => s === 'active' || s === 'quiet').length : 0;

  /** Details of the selected commit, or of the comparison. */
  const panel = (
    <>
      {comparing && graph && (
        <Compare
          data={graph}
          colors={colors}
          older={comparing[0]}
          newer={comparing[1]}
          result={compares.get(compareKey)}
          error={failures.get(compareKey)}
          onRetry={askCompare}
          onClose={() => setCompare(-1)}
          onGoTo={(i) => (isList ? list.current?.scrollToCommit(i) : viewer()?.flyToCommit(i))}
          onHistory={follow}
        />
      )}
      {!comparing && selected >= 0 && graph && graph.commits[selected] && (
        <Details
          data={graph}
          colors={colors}
          index={selected}
          details={details.get(graph.commits[selected].hash)}
          error={failures.get(graph.commits[selected].hash)}
          onRetry={askDetails}
          squashed={
            isGalaxy && pullStars.numbers?.[selected]
              ? { number: pullStars.numbers[selected], color: pullStars.look?.color[selected], found: pullStars.commitsOf(selected), onRetry: pullStars.retry }
              : undefined
          }
          pull={matched.get(graph.commits[selected].chain)}
          photo={avatars.get(personKey(graph.commits[selected].author, graph.commits[selected].email))}
          onClose={() => setSelected(-1)}
          onGoTo={goToCommit}
          onFocus={(i) => focusChain(i)}
          check={checks.get(graph.commits[selected].hash)}
          repo={pulls?.repo}
          stashes={stashesAt.get(selected)}
          onStash={(hash) => showStash.current(hash)}
          onHistory={follow}
        />
      )}
      {branch >= 0 && model && (
        <Branch
          model={model}
          index={branch}
          pull={matched.get(branch)}
          fresh={fresh?.perChain.get(branch) ?? 0}
          range={branchRange}
          result={compares.get(branchKey)}
          error={failures.get(branchKey)}
          onRetry={askBranch}
          overlaps={overlaps.get(branch) ?? []}
          avatars={avatars}
          actions={chainMenu(branch)}
          onClose={() => setFocus(-1)}
          onGoTo={goToCommit}
          onFocus={(i) => focusChain(i)}
          check={checks.get(model.data.commits[model.data.chains[branch].tip].hash)}
          repo={pulls?.repo}
          onHistory={follow}
        />
      )}
    </>
  );

  /** Next to the history in every view: a stash has no star for a window to float at. */
  const stashPanel = openStash && graph && (
    <StashPanel
      data={graph}
      stash={openStash}
      base={baseOf(openStash)}
      color={colors[graph.commits[baseOf(openStash)]?.chain]}
      details={details.get(openStash.hash)}
      error={failures.get(openStash.hash)}
      onRetry={askStash}
      onClose={() => setStash(null)}
      onGoTo={goToCommit}
      onHistory={follow}
    />
  );
  const changeInk = changeColors(palette, dark);

  /** Hangs under its button. In a narrow tab that is in the "more" menu, and this under the toolbar. */
  const appearance = popover === 'look' && (
    <AppearancePopover
      look={look}
      dark={dark}
      plain={plain}
      onChange={(patch) => {
        setDragGlow(null);
        update(patch);
      }}
      onGlow={setDragGlow}
      onClose={() => setPopover(null)}
    />
  );

  /** To zoom on the map and in the galaxy. */
  const zoomButtons = (
    <>
      <button class="icon-btn zoom-step" title="Zoom in (+)" aria-label="Zoom in" onClick={() => viewer()?.zoom(1.5)}>
        <Icon name="plus" />
      </button>
      <button class="icon-btn zoom-step" title="Zoom out (−)" aria-label="Zoom out" onClick={() => viewer()?.zoom(1 / 1.5)}>
        <Icon name="minus" />
      </button>
      <button class="icon-btn" title="Show everything (0)" aria-label="Show everything" onClick={() => viewer()?.fitAll()}>
        <Icon name="fit" />
      </button>
      <button class="icon-btn" title="Go to HEAD (H)" aria-label="Go to HEAD" onClick={goHead}>
        <Icon name="target" />
      </button>
    </>
  );

  return (
    <div
      class={`app ${sidebar && !narrow ? 'with-side' : ''} ${(selected >= 0 && graph && !isGalaxy) || branch >= 0 || stashPanel ? 'with-details' : ''}`}
      style={{ '--glow': glow ?? 'transparent', '--glow-level': level / 100, '--side-w': `${sideWidth}px`, ...(palette === 'clear' && { '--add': changeInk.add, '--del': changeInk.del }) }}
    >
      <header class="toolbar">
        <button
          class={`icon-btn ${sidebar ? 'on' : ''}`}
          title="Branch list (B)"
          aria-label="Toggle branch list"
          aria-pressed={sidebar}
          onClick={toggleSidebar}
        >
          <Icon name="sidebar" />
        </button>
        <div class="repo">
          <span class="repo-name" title={graph?.repoName}>
            {graph?.repoName ?? 'Git Graph'}
          </span>
          {/* The branch list says the same, with more detail. */}
          {headIndex >= 0 && !sidebar && (
            <button class="head-chip" onClick={goHead} title="Go to HEAD (H)">
              <span class="dot" style={{ background: colors[headIndex] }} />
              <span class="head-name">{graph!.headBranch ?? 'detached HEAD'}</span>
            </button>
          )}
          {snapshot?.sync && graph?.headBranch && (
            <SyncButtons
              sync={snapshot.sync}
              branch={graph.headBranch}
              busy={syncing}
              onSync={(way) => {
                setSyncing(way);
                post({ type: 'sync', way });
              }}
            />
          )}
          {graph && (
            <span class="stats" title={graph.truncated ? 'Only the newest commits are loaded. Raise "gitGraphMap.maxCommits" to load more.' : ''}>
              {plural(graph.commits.length, 'commit')}, {plural(openCount, 'open branch', 'open branches')}
              {graph.truncated && ' (newest only)'}
            </span>
          )}
        </div>
        <Search data={graph} colors={colors} focusKey={searchFocus} onPickChain={(i) => { setSelected(-1); focusChain(i); }} onPickCommit={(i) => { setFocus(-1); goToCommit(i); }} files={files} onNeedFiles={() => files || post({ type: 'files' })} onPickFile={(path) => follow(path)} />
        <div class="seg" role="group" aria-label="View">
          <button class={isList ? 'on' : ''} aria-pressed={isList} aria-label="List" title="One commit per row (V)" onClick={() => update({ view: 'list' })}>
            <Icon name="list" size={14} />
            <span class="seg-name">List</span>
          </button>
          <button class={isMap ? 'on' : ''} aria-pressed={isMap} aria-label="Map" title="Branches side by side, on a line of time (V)" onClick={() => update({ view: 'map' })}>
            <Icon name="map" size={14} />
            <span class="seg-name">Map</span>
          </button>
          <button class={isGalaxy ? 'on' : ''} aria-pressed={isGalaxy} aria-label="Galaxy" title="Fly through the history in 3D (V)" onClick={() => update({ view: 'galaxy' })}>
            <Icon name="galaxy" size={14} />
            <span class="seg-name">Galaxy</span>
          </button>
        </div>
        <div class="tool-group" role="group" aria-label="Filters">
          <div class="pop-anchor">
            <button
              class={`icon-btn ${author ? 'on' : ''}`}
              title={(authorPerson ? `Showing commits by ${authorPerson.name}` : 'Filter by author') + (isGalaxy ? '' : ' (A)')}
              aria-label="Filter by author"
              aria-expanded={popover === 'people'}
              onClick={() => setPopover(popover === 'people' ? null : 'people')}
            >
              <Icon name="people" />
            </button>
            {popover === 'people' && graph && (
              <PeoplePopover list={personList} me={payload?.me} author={author} onPick={(key) => update({ author: key })} onClose={() => setPopover(null)} />
            )}
          </div>
          {pulls && pulls.state !== 'none' && (
            <div class="pop-anchor">
              <button
                class={`icon-btn ${popover === 'pulls' ? 'on' : ''}`}
                title={pulls.state === 'ok' ? `${plural(pulls.items.length, 'open pull request')}` : 'Pull requests'}
                aria-label="Pull requests"
                aria-expanded={popover === 'pulls'}
                onClick={() => setPopover(popover === 'pulls' ? null : 'pulls')}
              >
                <Icon name="pr" />
                {pulls.state === 'ok' && pulls.items.length > 0 && <span class="badge">{pulls.items.length}</span>}
                {pulls.state === 'signin' && <span class="badge dot-badge" />}
              </button>
              {popover === 'pulls' && graph && (
                <PullsPopover
                  data={graph}
                  pulls={pulls}
                  matched={matched}
                  colors={colors}
                  checks={checks}
                  fetching={{
                    branch: fetching,
                    absent,
                    start: (branch) => {
                      setFetching(branch);
                      post({ type: 'fetch', branch });
                    },
                  }}
                  onGo={(i) => {
                    select(-1);
                    focusChain(i);
                  }}
                  onGoToCommit={(i) => {
                    setFocus(-1);
                    goToCommit(i);
                  }}
                  onClose={() => setPopover(null)}
                />
              )}
            </div>
          )}
        </div>
        {narrow ? (
          <button
            class={`icon-btn ${more ? 'on' : ''}`}
            title="More"
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={!!more}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMore({ x: r.right, y: r.bottom + 6 });
            }}
          >
            <Icon name="more" />
          </button>
        ) : (
          <div class="tool-group" role="group" aria-label="More">
            <div class="pop-anchor">
              <button
                class={`icon-btn ${popover === 'look' ? 'on' : ''}`}
                title="Appearance (,)"
                aria-label="Appearance"
                aria-expanded={popover === 'look'}
                onClick={() => setPopover(popover === 'look' ? null : 'look')}
              >
                <Icon name="sliders" />
              </button>
              {appearance}
            </div>
            <button class="icon-btn" title="Refresh" aria-label="Refresh" onClick={() => post({ type: 'refresh' })}>
              <Icon name="refresh" />
            </button>
            <button class="icon-btn" title={`How to read the ${settings.view} (?)`} aria-label="Help" onClick={() => setHelp(true)}>
              <Icon name="help" />
            </button>
          </div>
        )}
        {narrow && appearance}
      </header>

      {narrow && drawer && <div class="drawer-back" onClick={() => setDrawer(false)} />}
      {sidebar && graph && model && (
        <Sidebar
          over={narrow}
          model={model}
          focus={focus}
          hidden={hidden}
          folded={settings.folded}
          uncommitted={payload?.uncommitted ?? 0}
          avatars={avatars}
          width={sideWidth}
          onWidth={(w = DEFAULT_PREFS.sideWidth, done) => {
            setDragWidth(done ? null : w);
            if (done) update({ sideWidth: w });
          }}
          onOpenChanges={() => post({ type: 'openChanges' })}
          onFocus={(i) => {
            setDrawer(false);
            setSelected(-1);
            focusChain(i);
          }}
          onToggleHidden={(i) => toggleHidden([graph.chains[i].name], !hidden.has(i))}
          onSetHidden={(list, hide) => toggleHidden(list.map((i) => graph.chains[i].name), hide)}
          onToggleFold={(id) => update({ folded: settings.folded.includes(id) ? settings.folded.filter((f) => f !== id) : [...settings.folded, id] })}
          onGoToCommit={(i) => {
            setDrawer(false);
            setFocus(-1);
            goToCommit(i);
          }}
          pulls={pullNumbers}
          fresh={fresh?.perChain}
          onContext={(i, x, y) => {
            setPopover(null);
            setMenu({ target: { kind: 'chain', index: i }, x, y });
          }}
          stashes={stashes}
          stash={openStash?.hash ?? null}
          onStash={(hash) => showStash.current(hash)}
          onStashContext={(hash, x, y) => {
            setPopover(null);
            setMenu({ target: { kind: 'stash', hash }, x, y });
          }}
        />
      )}

      <main class={`stage ${settings.view}-mode`}>
        {isList && <div key="list" class="list-host" ref={listHost} />}
        {isGalaxy && <div key="galaxy" class="galaxy-host" ref={galaxyHost} />}
        <div key="map" class="map-host" ref={mapHost} />
        <div key="bar" class="map-bar">
          <div class="overview" ref={stripHost} />
          <div class="seg" role="group" aria-label="Rows">
            {(['branches', 'people'] as const).map((rows) => (
              <button key={rows} class={settings.mapRows === rows ? 'on' : ''} aria-pressed={settings.mapRows === rows} title={rows === 'people' ? 'A row for each person' : 'A row for each branch'} aria-label={rows === 'people' ? 'People' : 'Branches'} onClick={() => update({ mapRows: rows })}>
                <Icon name={rows === 'people' ? 'people' : 'branch'} size={14} />
                <span class="seg-name">{rows === 'people' ? 'People' : 'Branches'}</span>
              </button>
            ))}
          </div>
          <div class="tool-group" role="group" aria-label="Zoom">
            {zoomButtons}
          </div>
        </div>
        {isGalaxy && (
          <div class="map-controls" role="group" aria-label="Zoom">
            {zoomButtons}
          </div>
        )}
        {isGalaxy && <div class="zoom-chip">{galaxyText}</div>}
        <div class="stage-chips">
          {focus >= 0 && branch < 0 && graph && graph.chains[focus] && (
            <div class="focus-chip">
              <span class="dot" style={{ background: colors[focus] }} />
              Showing <strong>{graph.chains[focus].name}</strong>
              <button class="link" onClick={() => setFocus(-1)}>
                Show all
              </button>
            </div>
          )}
          {fresh && graph && (
            <NewsChip graph={graph} fresh={fresh} only={onlyNew} onOnly={setOnlyNew} onNext={nextNew} onSeen={() => post({ type: 'markSeen' })} />
          )}
          {file && <FileChip file={file} found={changed} onNext={nextNew} onStop={() => setFile(null)} />}
          {authorPerson && (
            <div class="focus-chip">
              <Icon name="people" size={14} />
              Commits by <strong>{authorPerson.name}</strong>
              <span class="muted">{authorPerson.count}</span>
              <button class="link" onClick={() => update({ author: null })}>
                Everyone
              </button>
            </div>
          )}
          {comparing && (
            <div class="focus-chip">
              <Icon name="compare" size={14} />
              Comparing <code>{graph!.commits[comparing[0]].hash.slice(0, 7)}</code>→<code>{graph!.commits[comparing[1]].hash.slice(0, 7)}</code>
              <button class="link" onClick={() => setCompare(-1)}>
                Stop
              </button>
            </div>
          )}
        </div>
        {hover && graph && model && <Tooltip hover={hover} graph={graph} model={model} fresh={fresh?.mask} matched={matched} />}
        {status.kind === 'loading' && !graph && (
          <div class="overlay" role="status">
            <span class="spinner" />
            <span>Reading history…</span>
          </div>
        )}
        {status.kind === 'error' && (
          <div class="overlay">
            <strong>Couldn't read this repository</strong>
            <span class="muted">{status.message}</span>
            <button class="btn" onClick={() => post({ type: 'refresh' })}>
              Try again
            </button>
          </div>
        )}
        {status.kind === 'ready' && graph && graph.commits.length === 0 && (
          <div class="overlay">
            <strong>No commits yet</strong>
            <span class="muted">Make your first commit and it will show up here.</span>
          </div>
        )}
        {isGalaxy && galaxyError && (
          <div class="overlay">
            <strong>The galaxy needs 3D graphics</strong>
            <span class="muted">WebGL is turned off or not available here. The map shows the same history.</span>
            <button class="btn" onClick={() => update({ view: 'map' })}>
              Open the map
            </button>
          </div>
        )}
        {isGalaxy && !galaxyError && !settings.galaxyKnown && !toast && graph && graph.commits.length > 0 && (
          <div class="fly-hint">
            <span>Drag to turn</span>
            <span>Scroll to get closer</span>
            <span>{pullStars.numbers ? 'Each star is a pull request: click one to travel to it' : 'Click a star to travel to it'}</span>
            <span>
              <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> to fly
            </span>
          </div>
        )}
        {isGalaxy && !galaxyError && replay && graph && graph.commits.length > 2 && <ReplayBar key={graph.repoName} replay={replay} />}
        {hasLegend && <Legend pulls={pullStars} colorBy={settings.starColor} onColorBy={(starColor) => update({ starColor })} panel={legendRef} />}
        {hasCard && (
          <div class="float-card" ref={cardRef}>
            {panel}
            {parked && (
              <button class="icon-btn float-follow" title="Follow the commit again" aria-label="Follow the commit again" onClick={() => galaxy.current?.card.follow()}>
                <Icon name="target" />
              </button>
            )}
          </div>
        )}
        <div role="status">{toast && <div class="toast">{toast}</div>}</div>
      </main>

      {!isGalaxy && panel}
      {stashPanel}

      {menu && graph && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          title={
            menu.target.kind === 'commit'
              ? `${graph.commits[menu.target.index].hash.slice(0, 7)} · ${graph.commits[menu.target.index].subject}`
              : menu.target.kind === 'chain'
                ? graph.chains[menu.target.index].name
                : undefined
          }
          items={menu.target.kind === 'commit' ? commitMenu(menu.target.index) : menu.target.kind === 'chain' ? chainMenu(menu.target.index) : menu.target.kind === 'stash' ? stashMenu(menu.target.hash) : mapMenu()}
          onClose={() => setMenu(null)}
        />
      )}

      {colouring && (
        <ColourMenu
          {...colouring}
          hue={picked[colorKey(colouring.branch)] ?? null}
          dark={dark}
          palette={palette}
          onPick={(hue) =>
            update(({ colors: { [colorKey(colouring.branch)]: _, ...rest } }) => ({ colors: hue ? { ...rest, [colorKey(colouring.branch)]: hue } : rest }))
          }
          onClose={() => setColouring(null)}
        />
      )}

      {more && <ContextMenu x={more.x} y={more.y} items={moreMenu()} onClose={() => setMore(null)} />}

      {help && <Help view={settings.view} pulls={!!pullStars.numbers} onClose={() => setHelp(false)} />}
    </div>
  );
}
