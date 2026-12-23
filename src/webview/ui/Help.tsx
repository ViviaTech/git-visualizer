/** Keyboard shortcuts and a short guide to reading each view. */
import type { Settings } from '../../core/settings';
import { Icon } from './icons';

const KEYS: [string, string][] = [
  ['Drag', 'Move around'],
  ['Scroll', 'Zoom in and out, around the mouse'],
  ['Scroll on the names', 'Move up and down'],
  ['Shift + scroll', 'Move left and right, like two fingers on a touchpad'],
  ['Click a date or a number', 'Zoom in on those commits'],
  ['Click a commit', 'Show its details; click it again to close them'],
  ['Click a branch', 'Show only that branch, and how it compares; click it again to stop'],
  ['Ctrl + click a commit', 'Compare it with the selected commit'],
  ['Right-click', 'Actions: copy, compare, branch, tag, check out, merge, cherry-pick, revert, colour'],
  ['/  or  Ctrl+F', 'Search branches, commits and files'],
  ['H', 'Go to HEAD (where you are)'],
  ['0', 'Show everything'],
  ['+  /  −', 'Zoom'],
  ['←  →  ↑  ↓', 'From the selected commit to the next; with nothing selected, move around'],
  ['V', 'Next view: list, map, galaxy'],
  ['N', 'Next commit that is new since your last visit, or that changed the file you follow'],
  ['B', 'Show or hide the branch list'],
  ['A', 'Show commits by one person'],
  [',', 'Change how it looks'],
  ['Esc', 'Stop comparing, close panels, clear focus and filters'],
];

const LIST_KEYS: [string, string][] = [
  ['Click a commit', 'Show its details; click it again to close them'],
  ['Click a branch', 'Show only that branch; click it again to stop'],
  ['Ctrl + click a commit', 'Compare it with the selected commit'],
  ['Right-click', 'Actions: copy, compare, branch, tag, check out, merge, cherry-pick, revert, colour'],
  ['↑  /  ↓', 'Previous / next commit'],
  ['Page Up  /  Page Down', 'Jump a screen'],
  ['Home  /  End', 'Newest / oldest commit'],
  ['/  or  Ctrl+F', 'Search branches, commits and files'],
  ['H', 'Go to HEAD (where you are)'],
  ['0', 'Back to the top'],
  ['V', 'Next view: list, map, galaxy'],
  ['N', 'Next commit that is new since your last visit, or that changed the file you follow'],
  ['B', 'Show or hide the branch list'],
  ['Drag the edge of the branch list', 'Make it wider or narrower; double-click to reset'],
  ['A', 'Show commits by one person'],
  [',', 'Change how it looks'],
  ['Esc', 'Stop comparing, close panels, clear focus and filters'],
];

const GALAXY_KEYS: [string, string][] = [
  ['Drag', 'Turn around the point you are looking at'],
  ['Scroll in', 'Move towards the selected commit, or the one under the mouse'],
  ['Scroll out', 'Move back, until the whole galaxy is in view'],
  ['Right-drag or Shift + drag', 'Move sideways'],
  ['W  A  S  D', 'Fly forward, left, back and right'],
  ['E  /  Q', 'Fly up / down'],
  ['Shift while flying', 'Go three times faster'],
  ['Click a commit', 'Travel to it and show its details'],
  ['Drag the top of the details', 'Move that window; its target button makes it follow the commit again'],
  ['Click a branch name', 'Show only that branch; click empty space to stop'],
  ['↑  →  /  ↓  ←', 'Travel to the next newer / older commit'],
  ['Ctrl + click a commit', 'Compare it with the selected commit'],
  ['Right-click', 'Actions: copy, compare, branch, tag, check out, merge, cherry-pick, revert, colour'],
  ['/  or  Ctrl+F', 'Search branches, commits and files'],
  ['H', 'Travel to HEAD (where you are)'],
  ['0', 'Show the whole galaxy'],
  ['P', 'Replay history from the first commit; again to pause'],
  ['+  /  −', 'Closer / farther'],
  ['V', 'Next view: list, map, galaxy'],
  ['N', 'Next commit that is new since your last visit, or that changed the file you follow'],
  ['B', 'Show or hide the branch list'],
  [',', 'Change how it looks'],
  ['Esc', 'Stop comparing, close panels, clear focus and filters'],
];

const LIST_GUIDE = (
  <ul class="guide">
    <li>
      <strong>Newest is at the top.</strong> Each card is a day. In a quieter repository it’s a week, a month or a year. The faces are whoever committed then.
    </li>
    <li>
      <strong>Each colour is a branch</strong>: its name, its line, and the mark in front of its commits. Merged branches are greyer.
    </li>
    <li>
      <strong>The solid name is HEAD</strong>, where you are. A dashed ring on top means you have uncommitted changes.
    </li>
    <li>
      <strong>A small dot is a merge.</strong> <strong>+2</strong> next to a name means two more branches or tags are on that commit. Hover it to see which.
    </li>
    <li>
      <strong>A tick, a cross or a dashed ring</strong> after a message is what the tests on GitHub said: passed, failed, or still running.
    </li>
    <li>
      <strong>The bar is how much changed</strong>: green for lines added, red for lines deleted.
    </li>
    <li>
      <strong>The bar in the branch list is how far a branch is from main</strong>: behind it on the left, ahead of it on the right. An open circle there is a branch that was merged.
    </li>
  </ul>
);

const MAP_GUIDE = (
  <ul class="guide">
    <li>
      <strong>Newest is on the right</strong>, next to the names. Each card is a day, the same as in the list. From further away it’s a week, a month or a year.
    </li>
    <li>
      <strong>Open branches run below main</strong>, each in its own row and colour. The greyer arches above main are branches that were merged. <strong>Merged</strong> and <strong>Quiet</strong> show or hide them. Quiet ones had no commits for a month.
    </li>
    <li>
      <strong>4 ahead, 31 behind</strong> means a branch has 4 commits that main doesn’t, and misses 31 that main has.
    </li>
    <li>
      <strong>Two circles with a number</strong> mean that so many other open branches change the same files. Those are the ones that can give you conflicts. Click the branch to see which files.
    </li>
    <li>
      <strong>A dot with a number</strong> is that many commits. Zoom in to see each one, whose it is, and what it says. A small dot is a merge.
    </li>
    <li>
      <strong>People</strong> gives everyone a row, so you can see who worked on what, and when. The colours are still the branches.
    </li>
    <li>
      <strong>The bars at the bottom are all of history.</strong> The frame is what the map shows: drag it, or drag its edges.
    </li>
    <li>
      <strong>The solid name is HEAD</strong>, where you are. A dashed ring means you have uncommitted changes.
    </li>
  </ul>
);

const GALAXY_GUIDE = (
  <ul class="guide">
    <li>
      <strong>Each bright star is a commit.</strong> Up close, a merge is two stars that circle each other, and a tag has a ring. The tiny dim specks are only scenery.
    </li>
    <li>
      <strong>Time runs outwards along the spiral.</strong> The oldest commits are near the centre, the newest on the rim. The gas glows where the most commits were made, and spreads out where many branches ran side by side.
    </li>
    <li>
      <strong>The black hole is the first commit of main</strong>, where everything comes from.
    </li>
    <li>
      <strong>The violet line is the main branch.</strong> Other branches leave it, travel next to it, and come back when they are merged.
    </li>
    <li>
      <strong>The star with a turning beam is HEAD</strong>, where you are. Light flows along its branch, towards newer commits.
    </li>
    <li>
      <strong>Replay history</strong> at the bottom shows how it all grew. Drag along the dates to see the galaxy as it was on a day.
    </li>
  </ul>
);

/** For repositories that squash pull requests, so there are no branches to follow. */
const PULLS_GUIDE = (
  <ul class="guide">
    <li>
      <strong>Each star is a pull request</strong> that became one commit on main. The dim ones in between are commits without one, like releases.
    </li>
    <li>
      <strong>The bigger the star, the more lines changed.</strong> Lock files don’t count.
    </li>
    <li>
      <strong>The colour is the folder it changed most</strong>, or its author. Click a name in the list on the left to see only those.
    </li>
    <li>
      <strong>The moons are its original commits</strong>, from GitHub. They show up when you travel to a star. Click one to open it.
    </li>
    <li>
      <strong>Time runs outwards along the spiral</strong>, from the black hole (the oldest commit) to the rim. The star with a turning beam is HEAD, where you are.
    </li>
    <li>
      <strong>Replay history</strong> at the bottom shows how it all grew. Drag along the dates to see the galaxy as it was on a day.
    </li>
  </ul>
);

export function Help({ view, pulls, onClose }: { view: Settings['view']; pulls: boolean; onClose(): void }) {
  const guide = { list: LIST_GUIDE, map: MAP_GUIDE, galaxy: pulls ? PULLS_GUIDE : GALAXY_GUIDE }[view];
  const keys = { list: LIST_KEYS, map: KEYS, galaxy: GALAXY_KEYS }[view];
  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal" role="dialog" aria-modal="true" aria-label="How to use Git Graph" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{`How to read the ${view}`}</h2>
          <button class="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div class="modal-body">
          {guide}
          <table class="keys">
            <tbody>
              {keys.map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
