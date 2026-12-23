/** What the tests on GitHub said about a commit. Each answer has its own shape, so it never depends on colour alone. */
import type { Check } from '../../core/types';
import { CHECK_TEXT } from './format';
import { Icon } from './icons';
import { post } from './vscode';

const ICON: Record<Check, string> = { passed: 'check', failed: 'close', running: 'running' };

export function CheckMark({ check, size = 12 }: { check: Check; size?: number }) {
  return (
    <span class={`check ${check}`} role="img" aria-label={CHECK_TEXT[check]} title={CHECK_TEXT[check]}>
      <Icon name={ICON[check]} size={size} />
    </span>
  );
}

/** With words, and a click to see which tests on GitHub. */
export function CheckChip({ check, repo, hash }: { check: Check; repo: string | undefined; hash: string }) {
  return (
    <button class={`chip check ${check}`} title="See the tests on GitHub" disabled={!repo} onClick={() => post({ type: 'openUrl', url: `https://github.com/${repo}/commit/${hash}/checks` })}>
      <Icon name={ICON[check]} size={12} />
      {CHECK_TEXT[check]}
    </button>
  );
}
