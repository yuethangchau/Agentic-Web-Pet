import { asArray, asNumber, asString } from './coerce';
import type { Connector, Settings } from './types';

export const DEFAULTS: Settings = {
  provider: 'gemini',
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  baseUrl: '',
  ambient: false,
  ambientDomains: [],
  inlineBadges: true,
  connectors: [
    { name: 'GitHub', url: 'https://github.com/search?q={q}&type=issues' },
    { name: 'Jira', url: '' },
    { name: 'Notion', url: 'https://www.notion.so/search?q={q}' },
    { name: 'Figma', url: 'https://www.figma.com/files/search?model_type=files&q={q}' }
  ],
  maxChars: 12000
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
    ambientDomains: asArray<unknown>(saved.ambientDomains).map(asString).filter(Boolean),
    connectors: asArray<Partial<Connector>>(saved.connectors).map((c) => ({
      name: asString(c.name),
      url: asString(c.url)
    })),
    maxChars: asNumber(saved.maxChars, DEFAULTS.maxChars)
  };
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

export function hashKey(prefix: string, text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${prefix}:${(h >>> 0).toString(36)}`;
}
