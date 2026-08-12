import type { RepoRef } from './types';

/** GitHub URL parsing, shared by the content script and the worker. */

const HOSTS = new Set(['github.com', 'www.github.com']);

/** First path segments that belong to the site itself, not to an owner. */
const RESERVED = new Set([
  'about',
  'account',
  'apps',
  'codespaces',
  'collections',
  'contact',
  'customer-stories',
  'dashboard',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'join',
  'login',
  'logout',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'pricing',
  'pulls',
  'search',
  'security',
  'settings',
  'signup',
  'site',
  'sponsors',
  'stars',
  'topics',
  'trending',
  'users',
  'watching'
]);

const NAME = /^[A-Za-z0-9._-]+$/;

export const isGitHubHost = (host: string): boolean => HOSTS.has(host);

/** `https://github.com/owner/repo/pull/12` -> `{ owner, repo }`. Null for anything else. */
export function parseRepo(href: string): RepoRef | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!HOSTS.has(url.hostname)) return null;

  const [owner, name] = url.pathname.split('/').filter(Boolean);
  if (!owner || !name || RESERVED.has(owner.toLowerCase())) return null;

  const repo = name.replace(/\.git$/, '');
  if (!NAME.test(owner) || !NAME.test(repo)) return null;
  return { owner, repo };
}

export const deepwikiUrl = ({ owner, repo }: RepoRef): string =>
  `https://deepwiki.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
