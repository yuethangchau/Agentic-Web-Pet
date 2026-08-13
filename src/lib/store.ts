import { asArray, asNumber, asString } from './coerce';
import type { Connector, Settings } from './types';

/** Sites that feed the pet by default; users can edit both lists in settings. */
export const FOCUS_SITES = [
  'github.com', 'gitlab.com', 'stackoverflow.com', 'developer.mozilla.org',
  'docs.google.com', 'notion.so', 'linear.app', 'atlassian.net', 'figma.com',
  'arxiv.org', 'scholar.google.com', 'coursera.org', 'khanacademy.org', 'leetcode.com'
];

export const DISTRACT_SITES = [
  'x.com', 'twitter.com', 'instagram.com', 'tiktok.com', 'facebook.com',
  'reddit.com', 'youtube.com', 'twitch.tv', 'netflix.com', 'pinterest.com',
  '9gag.com', 'buzzfeed.com'
];

export const DEFAULTS: Settings = {
  provider: 'gemini',
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  baseUrl: '',
  ambient: false,
  ambientDomains: [],
  inlineBadges: true,
  deepwiki: true,
  connectors: [
    { name: 'GitHub', url: 'https://github.com/search?q={q}&type=issues' },
    { name: 'Jira', url: '' },
    { name: 'Notion', url: 'https://www.notion.so/search?q={q}' },
    { name: 'Figma', url: 'https://www.figma.com/files/search?model_type=files&q={q}' }
  ],
  maxChars: 12000,
  pet: true,
  tabBudget: 20,
  breakMinutes: 120,
  focusSites: FOCUS_SITES,
  distractSites: DISTRACT_SITES
};

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.sync.get('settings');
  const saved = (stored.settings ?? {}) as Partial<Settings>;
  // A record written by an older version may hold nulls or wrong types for any key.
  return {
    ...DEFAULTS,
    ...saved,
    provider: saved.provider === 'openai' ? 'openai' : 'gemini',
    apiKey: asString(saved.apiKey),
    model: asString(saved.model) || DEFAULTS.model,
    baseUrl: asString(saved.baseUrl),
    ambient: saved.ambient === true,
    inlineBadges: saved.inlineBadges !== false,
    deepwiki: saved.deepwiki !== false,
    ambientDomains: asArray<unknown>(saved.ambientDomains).map(asString).filter(Boolean),
    connectors: asArray<Partial<Connector>>(saved.connectors).map((c) => ({
      name: asString(c.name),
      url: asString(c.url)
    })),
    maxChars: asNumber(saved.maxChars, DEFAULTS.maxChars),
    pet: saved.pet !== false,
    tabBudget: Math.max(5, asNumber(saved.tabBudget, DEFAULTS.tabBudget)),
    breakMinutes: Math.max(0, asNumber(saved.breakMinutes, DEFAULTS.breakMinutes)),
    focusSites: domainList(saved.focusSites, DEFAULTS.focusSites),
    distractSites: domainList(saved.distractSites, DEFAULTS.distractSites)
  };
}

/** An empty list means "never customised", so fall back to the shipped defaults. */
function domainList(value: unknown, fallback: string[]): string[] {
  if (value === undefined || value === null) return fallback;
  return asArray<unknown>(value)
    .map((entry) => asString(entry).trim().toLowerCase())
    .filter(Boolean);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.sync.set({ settings: next });
  return next;
}

/* ---- local cache / working memory ---- */

interface CacheEntry<T> {
  value: T;
  expires: number;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const data = await chrome.storage.local.get(key);
  const entry = data[key] as CacheEntry<T> | undefined;
  if (!entry) return null;
  if (entry.expires && entry.expires < Date.now()) {
    await chrome.storage.local.remove(key);
    return null;
  }
  return entry.value;
}

export async function cacheSet<T>(key: string, value: T, ttlMs = 6 * 60 * 60 * 1000): Promise<void> {
  await chrome.storage.local.set({ [key]: { value, expires: Date.now() + ttlMs } });
}

export async function localGet<T>(key: string, fallback: T): Promise<T> {
  const data = await chrome.storage.local.get(key);
  return (data[key] as T | undefined) ?? fallback;
}

export async function localSet<T>(key: string, value: T): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

/**
 * Session storage is cleared when the browser closes and, unlike `local`, is not
 * readable from content scripts. Recorded API traffic lives here for both reasons.
 */
export async function sessionGet<T>(key: string, fallback: T): Promise<T> {
  const data = await chrome.storage.session.get(key);
  return (data[key] as T | undefined) ?? fallback;
}

export async function sessionSet<T>(key: string, value: T): Promise<void> {
  await chrome.storage.session.set({ [key]: value });
}

export function hashKey(prefix: string, text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${prefix}:${(h >>> 0).toString(36)}`;
}
