/** Keyboard shortcuts and a short guide to reading the map. */
import { Icon } from './icons';

const KEYS: [string, string][] = [
  ['Drag', 'Move around'],
  ['Scroll', 'Zoom in and out'],
  ['Drag or scroll on the dates', 'Stretch or squeeze time only'],
  ['Double-click the dates', 'Fit all of history to the width'],
  ['Shift + scroll', 'Move left and right'],
  ['Ctrl + click a commit', 'Compare it with the selected commit'],
  ['Right-click', 'Actions: copy, compare, branch, tag, check out, merge'],
  ['/  or  Ctrl+F', 'Search branches and commits'],
  ['H', 'Go to HEAD (where you are)'],
  ['0', 'Show everything'],
  ['+  /  −', 'Zoom'],
  ['[  /  ]', 'Squeeze / stretch time'],
  ['Arrow keys', 'Move'],
  ['V', 'Switch between the list and the map'],
  ['↑ / ↓ (list)', 'Previous / next commit'],
  ['B', 'Show or hide the branch list'],
  ['A', 'Show commits by one person'],
  ['Esc', 'Stop comparing, close panels, clear focus and filters'],
];

export function Help({ onClose }: { onClose(): void }) {
  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal" role="dialog" aria-modal="true" aria-label="How to use Git Graph" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>How to read the map</h2>
          <button class="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div class="modal-body">
          <ul class="guide">
            <li>
              <strong>Newest is on the left.</strong> Time runs right, into the past. The dates on top tell you where you are.
            </li>
            <li>
              <strong>Each row is a branch.</strong> Rows are reused once a branch is done, so the map stays short.
            </li>
            <li>
              <strong>Faded lines are merged branches.</strong> Open work stays bright.
            </li>
            <li>
              <strong>A line that fades out</strong> was too long to draw across the map. Hover it to see where it goes, click it to jump there.
            </li>
            <li>
              <strong>The big glowing dot is HEAD</strong>, where you are. A dashed dot next to it means you have uncommitted changes.
            </li>
          </ul>
          <table class="keys">
            <tbody>
              {KEYS.map(([k, v]) => (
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
