/** Which branches the branch list shows under which title. */
import type { BranchState } from './branches';
import type { GraphData } from './types';

export interface Section {
  /** Also the name it is folded under in the settings. */
  id: 'local' | 'done' | 'remote' | 'merged';
  title: string;
  chains: number[];
}

/**
 * The branch you are on isn't in any section: it has its own place above them. With HEAD on a
 * commit instead, or on another branch of the same line, that line still needs its row.
 */
export function branchSections(data: GraphData, states: BranchState[]): Section[] {
  const { chains, commits } = data;
  const time = (i: number) => commits[chains[i].tip].time;
  const pick = (test: (i: number) => boolean) =>
    chains
      .map((_, i) => i)
      .filter((i) => !(chains[i].isHead && chains[i].name === data.headBranch) && test(i))
      // Main first, then the newest work.
      .sort((a, b) => Number(chains[b].isMain) - Number(chains[a].isMain) || time(b) - time(a));
  const ref = (i: number, kind: string) => chains[i].nameSource === 'ref' && chains[i].kind === kind;
  const all: Section[] = [
    { id: 'local', title: 'Branches', chains: pick((i) => ref(i, 'branch') && states[i] !== 'merged') },
    { id: 'done', title: 'Merged, not deleted', chains: pick((i) => ref(i, 'branch') && states[i] === 'merged') },
    { id: 'remote', title: 'Remote', chains: pick((i) => ref(i, 'remote')) },
    { id: 'merged', title: 'Merged and deleted', chains: pick((i) => chains[i].nameSource === 'merge') },
  ];
  return all.filter((s) => s.chains.length);
}

/** "feat/login" as the part many branches share, and the part that tells them apart. */
export function splitName(name: string): [folder: string, own: string] {
  const at = name.lastIndexOf('/') + 1;
  return at < name.length ? [name.slice(0, at), name.slice(at)] : ['', name];
}

/** Length of a bar from 0 to 1. Logarithmic, so one very old branch doesn't flatten the rest. */
export const barPart = (n: number, max: number) => (n > 0 && max > 0 ? Math.max(0.12, Math.log1p(n) / Math.log1p(max)) : 0);
