import { asNumber } from '../lib/coerce';
import { errorMessage } from '../lib/errors';
import { htmlToText } from '../lib/extract';
import { askJSON } from '../lib/llm';
import { MONITOR_CHECK } from '../lib/prompts';
import { hashKey, localGet, localSet } from '../lib/store';
import type { Monitor, MonitorResult, MonitorState, NewMonitor } from '../lib/types';

const KEY = 'monitors';

export const MONITOR_ALARM = 'awc-monitors';

export async function listMonitors(): Promise<Monitor[]> {
  return localGet<Monitor[]>(KEY, []);
}

async function writeMonitors(list: Monitor[]): Promise<void> {
  await localSet(KEY, list);
  await ensureAlarm(list);
}

export async function addMonitor({
  url,
  title,
  condition,
  intervalMinutes = 60
}: NewMonitor): Promise<Monitor> {
  const list = await listMonitors();
  const monitor: Monitor = {
    id: `m_${Date.now().toString(36)}`,
    url,
    title: title || url,
    condition: condition || 'Alert me when the price drops or it comes back in stock.',
    intervalMinutes: Math.max(15, Number(intervalMinutes) || 60),
    lastChecked: 0,
    lastHash: '',
    lastState: null,
    lastResult: null,
    skippedChecks: 0,
    error: ''
  };
  list.push(monitor);
  await writeMonitors(list);
  return monitor;
}

export async function removeMonitor(id: string): Promise<void> {
  const list = await listMonitors();
  await writeMonitors(list.filter((m) => m.id !== id));
}

async function ensureAlarm(list: Monitor[]): Promise<void> {
  if (!list.length) {
    await chrome.alarms.clear(MONITOR_ALARM);
    return;
  }
  const period = Math.max(15, Math.min(...list.map((m) => asNumber(m.intervalMinutes, 60))));
  const existing = await chrome.alarms.get(MONITOR_ALARM);
  if (existing?.periodInMinutes !== period) {
    await chrome.alarms.create(MONITOR_ALARM, { periodInMinutes: period, delayInMinutes: 1 });
  }
}

export async function initMonitors(): Promise<void> {
  await ensureAlarm(await listMonitors());
}

/** Prefer reading a tab already open on that URL; fall back to a plain fetch. */
async function readPageText(url: string): Promise<string> {
  try {
    const [tab] = await chrome.tabs.query({ url: url.split('#')[0] });
    if (tab?.id != null) {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.body?.innerText.slice(0, 12000) ?? ''
      });
      const result = injection?.result;
      if (result && result.length > 200) return result;
    }
  } catch {
    /* fall through to fetch */
  }

  const res = await fetch(url, { credentials: 'omit', headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error(`fetch ${res.status}`);
  return htmlToText(await res.text());
}

/** A check takes seconds, so re-read the list before writing rather than clobbering it. */
async function commitCheck(id: string, patch: Partial<Monitor>): Promise<Monitor> {
  const list = await listMonitors();
  const current = list.find((m) => m.id === id);
  if (!current) throw new Error('Monitor was removed while it was being checked.');
  Object.assign(current, patch);
  await localSet(KEY, list);
  return current;
}

export async function checkMonitor(id: string, { notify = true } = {}): Promise<Monitor> {
  const monitor = (await listMonitors()).find((m) => m.id === id);
  if (!monitor) throw new Error('Monitor not found');

  let patch: Partial<Monitor>;
  try {
    const text = await readPageText(monitor.url);

    // Most checks find an unchanged page. Fingerprint it and skip the model entirely
    // when nothing moved — this is what keeps monitors affordable on a free tier.
    const fingerprint = hashKey('page', text);
    if (fingerprint === monitor.lastHash) {
      return commitCheck(id, {
        lastChecked: Date.now(),
        error: '',
        skippedChecks: asNumber(monitor.skippedChecks) + 1
      });
    }

    const raw = await askJSON<{
      state?: MonitorState;
      met?: unknown;
      reason?: string;
      headline?: string;
    }>({
      system: MONITOR_CHECK.system,
      user: MONITOR_CHECK.user(monitor.condition, text, monitor.url, monitor.lastState)
    });

    const state = raw.state ?? {};
    const result: MonitorResult = {
      met: !!raw.met,
      reason: raw.reason ?? '',
      headline: raw.headline || monitor.title || monitor.url
    };
    const changed = JSON.stringify(state) !== JSON.stringify(monitor.lastState);

    patch = {
      lastChecked: Date.now(),
      lastHash: fingerprint,
      error: '',
      lastResult: result,
      lastState: state
    };

    if (notify && result.met && changed) {
      const price = state.price != null ? `${state.currency ?? ''}${state.price} · ` : '';
      chrome.notifications.create(`awc_${monitor.id}_${Date.now()}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title: result.headline.slice(0, 60),
        message: `${result.reason}\n${price}${monitor.title}`.slice(0, 200),
        priority: 2
      });
    }
  } catch (error) {
    patch = { lastChecked: Date.now(), error: errorMessage(error).slice(0, 200) };
  }

  return commitCheck(id, patch);
}

export async function runDueMonitors(): Promise<void> {
  const now = Date.now();
  for (const monitor of await listMonitors()) {
    if (now - asNumber(monitor.lastChecked) >= asNumber(monitor.intervalMinutes, 60) * 60000) {
      await checkMonitor(monitor.id);
    }
  }
}
