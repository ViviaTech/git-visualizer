/**
 * The files that match best: by the start of their name, then by any part of it, then by
 * their folder. Short paths first. `q` is in lower case.
 */
export function matchFiles(files: string[], q: string, max: number): string[] {
  const found: { path: string; rank: number }[] = [];
  for (const path of files) {
    const low = path.toLowerCase();
    if (!low.includes(q)) continue;
    const name = low.slice(low.lastIndexOf('/') + 1);
    found.push({ path, rank: name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2 });
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
    .slice(0, max)
    .map((f) => f.path);
}
