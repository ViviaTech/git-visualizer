import { describe, expect, it } from 'vitest';
import { githubRepoOf, pickGitHubRemote } from '../src/git/github';

describe('githubRepoOf', () => {
  it('reads https and ssh remotes', () => {
    expect(githubRepoOf('https://github.com/vitejs/vite.git')).toBe('vitejs/vite');
    expect(githubRepoOf('https://github.com/vitejs/vite')).toBe('vitejs/vite');
    expect(githubRepoOf('git@github.com:viviatech/git-graph.git')).toBe('viviatech/git-graph');
    expect(githubRepoOf('ssh://git@github.com/a/b.git')).toBe('a/b');
  });

  it('ignores other hosts', () => {
    expect(githubRepoOf('https://gitlab.com/a/b.git')).toBeNull();
    expect(githubRepoOf('C:/repos/local')).toBeNull();
  });
});

describe('pickGitHubRemote', () => {
  it('prefers origin, then upstream', () => {
    const remotes = [
      { name: 'upstream', url: 'https://github.com/up/r.git' },
      { name: 'origin', url: 'https://github.com/me/r.git' },
    ];
    expect(pickGitHubRemote(remotes)).toEqual({ name: 'origin', repo: 'me/r' });
    expect(pickGitHubRemote([remotes[0]])).toEqual({ name: 'upstream', repo: 'up/r' });
    expect(pickGitHubRemote([{ name: 'origin', url: 'https://example.com/x.git' }])).toBeNull();
  });
});
