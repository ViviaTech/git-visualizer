import { describe, expect, it } from 'vitest';
import { matchFiles } from '../src/webview/ui/files';

describe('finding a file', () => {
  const files = ['src/app/list.ts', 'src/list/view.ts', 'src/app/my-list.ts', 'README.md', 'test/very/deep/list.test.ts'];

  it('puts names before folders, and short paths first', () => {
    expect(matchFiles(files, 'list', 9)).toEqual(['src/app/list.ts', 'test/very/deep/list.test.ts', 'src/app/my-list.ts', 'src/list/view.ts']);
    expect(matchFiles(files, 'list', 1)).toEqual(['src/app/list.ts']);
    expect(matchFiles(files, 'readme', 9)).toEqual(['README.md']);
    expect(matchFiles(files, 'nope', 9)).toEqual([]);
  });
});
