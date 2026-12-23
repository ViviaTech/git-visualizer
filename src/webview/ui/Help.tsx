/** Keyboard shortcuts and a short guide to reading the map. */
import { Icon } from './icons';

const KEYS: [string, string][] = [
  ['Drag', 'Move around'],
  ['Click a branch', 'Show only that branch; click it again to stop'],
  ['Scroll', 'Zoom in and out'],
  ['Drag or scroll on the dates', 'Stretch or squeeze time only'],
  ['Double-click the dates', 'Fit all of history to the width'],
  ['Shift + scroll', 'Move left and right, like two fingers on a touchpad'],
  ['Ctrl + click a commit', 'Compare it with the selected commit'],
  ['Right-click', 'Actions: copy, compare, branch, tag, check out, merge'],
  ['/  or  Ctrl+F', 'Search branches and commits'],
  ['H', 'Go to HEAD (where you are)'],
  ['0', 'Show everything'],
  ['+  /  −', 'Zoom'],
  ['[  /  ]', 'Squeeze / stretch time'],
  ['←  →  ↑  ↓', 'From the selected commit to the next; with nothing selected, move around'],
  ['V', 'Next view: list, map, galaxy'],
  ['↑ / ↓ (list)', 'Previous / next commit'],
  ['Page Up / Page Down, Home / End (list)', 'Jump a screen, or to the newest / oldest commit'],
  ['N', 'Next commit that is new since your last visit'],
  ['B', 'Show or hide the branch list'],
  ['A', 'Show commits by one person'],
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
  ['Right-click', 'Actions: copy, compare, branch, tag, check out, merge'],
  ['/  or  Ctrl+F', 'Search branches and commits'],
  ['H', 'Travel to HEAD (where you are)'],
  ['0', 'Show the whole galaxy'],
  ['P', 'Replay history from the first commit; again to pause'],
  ['+  /  −', 'Closer / farther'],
  ['V', 'Next view: list, map, galaxy'],
  ['N', 'Next commit that is new since your last visit'],
  ['B', 'Show or hide the branch list'],
  ['Esc', 'Stop comparing, close panels, clear focus and filters'],
];

const MAP_GUIDE = (
  <ul class="guide">
    <li>
      <strong>Newest is on the left.</strong> Time runs right, into the past. The dates on top tell you where you are.
    </li>
    <li>
      <strong>Main runs through the middle.</strong> Open work hangs below it in colour. The grey arches above it are branches that were merged.
    </li>
    <li>
      <strong>The face at the end of a branch</strong> is whoever made its last commit. <strong>4 ahead, 31 behind</strong> means it has 4 commits that main doesn’t, and misses 31 that main has.
    </li>
    <li>
      <strong>Active, Quiet and Merged</strong> at the bottom show or hide those branches. Quiet ones had no commits for a month.
    </li>
    <li>
      <strong>An open circle is a merge.</strong> The flags under the dates are tags.
    </li>
    <li>
      <strong>A line that fades out</strong> was too long to draw across the map. Hover it to see where it goes, click it to jump there.
    </li>
    <li>
      <strong>The glow is HEAD</strong>, where you are. Changes you haven’t committed are listed right under it.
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

export function Help({ galaxy, pulls, onClose }: { galaxy: boolean; pulls: boolean; onClose(): void }) {
  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal" role="dialog" aria-modal="true" aria-label="How to use Git Graph" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{galaxy ? 'How to read the galaxy' : 'How to read the map'}</h2>
          <button class="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div class="modal-body">
          {galaxy ? (pulls ? PULLS_GUIDE : GALAXY_GUIDE) : MAP_GUIDE}
          <table class="keys">
            <tbody>
              {(galaxy ? GALAXY_KEYS : KEYS).map(([k, v]) => (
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
