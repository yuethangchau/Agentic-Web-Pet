import { asArray, asEnum, asNumber, asString } from '../lib/coerce';
import { askJSON } from '../lib/llm';
import { API_EXPLAIN } from '../lib/prompts';
import { mergeShape, outline, templatePath, toOpenAPI, toTypeScript } from '../lib/shape';
import { sessionGet, sessionSet } from '../lib/store';
import { API_KINDS } from '../lib/types';
import type {
  ApiEndpoint,
  ApiExplanation,
  ApiFormat,
  ApiSample,
  ApiSurface,
  Shape,
  ShapeField
} from '../lib/types';

/**
 * The API inspector's worker half: recording state, the merged surface per origin,
 * and export. Samples arrive from a script that shares a world with the page, so
 * every field is re-derived or coerced here — see `coerceSample`.
 */

const RECORDING_KEY = 'api:recording';
const SURFACE_KEY = 'api:surface';
const SCRIPT_ID = 'awc-recorder';

const MAX_ORIGINS = 8;
const MAX_ENDPOINTS = 200;
const MAX_SAMPLES = 60;
const MAX_STATUSES = 8;

type Surfaces = Record<string, ApiEndpoint[]>;

/* ---------------- origins ---------------- */

/** Anything but `[a-z0-9._:[\]-]` — notably `*`, which would widen a match pattern. */
const HOSTNAME = /^[a-z0-9._:[\]-]+$/i;

/** Only ever an exact `https://host[:port]` — this string becomes a match pattern. */
export function validOrigin(value: unknown): string {
  let url: URL;
  try {
    url = new URL(asString(value));
  } catch {
    throw new Error('Not a recordable page.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Not a recordable page.');
  if (!HOSTNAME.test(url.hostname)) throw new Error('Not a recordable page.');
  return url.origin;
}

/**
 * A web page may only ever ask us to record itself: a compromised page could
 * otherwise point the recorder somewhere else. The discriminator is the sender's
 * URL scheme, which the browser sets and no page can forge — our own extension
 * pages name the origin of the tab the user is looking at, everything else gets
 * the origin it is already running on.
 */
export function senderOrigin(sender: chrome.runtime.MessageSender, claimed?: unknown): string {
  const url = asString(sender.url);
  if (sender.id === chrome.runtime.id && url.startsWith(`chrome-extension://${chrome.runtime.id}/`)) {
    return validOrigin(claimed);
  }
  if (!url) throw new Error('Not a recordable page.');
  return validOrigin(new URL(url).origin);
}

/* ---------------- recording state ---------------- */

async function recordingOrigins(): Promise<string[]> {
  return sessionGet<string[]>(RECORDING_KEY, []);
}

export async function isRecording(origin: string): Promise<boolean> {
  return (await recordingOrigins()).includes(origin);
}

export async function toggleRecording(origin: string, on: boolean): Promise<ApiSurface> {
  const current = await recordingOrigins();
  const next = on ? [...new Set([origin, ...current])].slice(0, MAX_ORIGINS) : current.filter((o) => o !== origin);
  await sessionSet(RECORDING_KEY, next);
  await syncRegistration(next);
  if (on) await injectOpenTabs(origin);
  return surface(origin);
}

/** Keep one dynamic registration in step with the recording list. */
async function syncRegistration(origins: string[]): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });

  if (!origins.length) {
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    return;
  }

  const script: chrome.scripting.RegisteredContentScript = {
    id: SCRIPT_ID,
    matches: origins.map((origin) => `${origin}/*`),
    js: ['recorder.js'],
    world: 'MAIN',
    runAt: 'document_start',
    allFrames: false,
    persistAcrossSessions: false
  };
  if (existing.length) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
}

/** Registration only covers future loads, so start on tabs that are already open. */
async function injectOpenTabs(origin: string): Promise<void> {
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  for (const tab of tabs) {
    if (tab.id == null) continue;
    await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: ['recorder.js'], world: 'MAIN' })
      .catch(() => {});
  }
}

/** Recording is per browser session; drop any stale registration on wake. */
export async function initApi(): Promise<void> {
  await sessionSet(RECORDING_KEY, []);
  await syncRegistration([]);
}

/* ---------------- surface ---------------- */

async function surfaces(): Promise<Surfaces> {
  return sessionGet<Surfaces>(SURFACE_KEY, {});
}

export async function surface(origin: string): Promise<ApiSurface> {
  const all = await surfaces();
  return { origin, recording: await isRecording(origin), endpoints: all[origin] ?? [] };
}

export async function clearSurface(origin: string): Promise<ApiSurface> {
  const all = await surfaces();
  delete all[origin];
  await sessionSet(SURFACE_KEY, all);
  return surface(origin);
}

export async function recordSamples(origin: string, raw: unknown): Promise<void> {
  if (!(await isRecording(origin))) return; // stale recorder on a page we stopped watching

  const samples = asArray<unknown>(raw).slice(0, MAX_SAMPLES).map(coerceSample).filter(Boolean) as ApiSample[];
  if (!samples.length) return;

  const all = await surfaces();
  const endpoints = all[origin] ?? [];
  for (const sample of samples) merge(endpoints, sample);
  endpoints.sort((a, b) => b.calls - a.calls || a.path.localeCompare(b.path));
  all[origin] = endpoints.slice(0, MAX_ENDPOINTS);
  await sessionSet(SURFACE_KEY, all);
}

const AUTH_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token|api-key|token)$/i;

function merge(endpoints: ApiEndpoint[], sample: ApiSample): void {
  const url = new URL(sample.url);
  const { path, params } = templatePath(url.pathname);
  const id = `${sample.method} ${url.origin}${path}`;

  const existing = endpoints.find((endpoint) => endpoint.id === id);
  const auth = sample.headers.filter((name) => AUTH_HEADER.test(name)).map((name) => name.toLowerCase());

  if (!existing) {
    if (endpoints.length >= MAX_ENDPOINTS) return;
    endpoints.push({
      id,
      kind: sample.kind,
      method: sample.method,
      host: url.host,
      origin: url.origin,
      path,
      params,
      query: sample.query.slice(0, 24),
      auth: [...new Set(auth)],
      statuses: sample.status ? [sample.status] : [],
      calls: 1,
      ms: sample.ms,
      request: sample.request,
      response: sample.response,
      at: Date.now()
    });
    return;
  }

  existing.calls++;
  existing.ms = Math.round(existing.ms + (sample.ms - existing.ms) / existing.calls);
  existing.at = Date.now();
  existing.query = [...new Set([...existing.query, ...sample.query])].slice(0, 24);
  existing.auth = [...new Set([...existing.auth, ...auth])].slice(0, 8);
  if (sample.status && !existing.statuses.includes(sample.status)) {
    existing.statuses = [...existing.statuses, sample.status].sort((a, b) => a - b).slice(0, MAX_STATUSES);
  }
  existing.request = mergeShape(existing.request, sample.request);
  existing.response = mergeShape(existing.response, sample.response);
}

/* ---------------- coercion of page-world input ---------------- */

const MAX_SHAPE_DEPTH = 8;
const MAX_SHAPE_FIELDS = 80;
const SCALARS = ['string', 'number', 'boolean', 'null', 'unknown'] as const;

function coerceSample(raw: unknown): ApiSample | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Partial<ApiSample>;

  let url: URL;
  try {
    url = new URL(asString(value.url));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const method = asString(value.method).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10);
  if (!method) return null;

  return {
    kind: asEnum(API_KINDS, value.kind),
    method,
    url: url.origin + url.pathname,
    status: Math.min(599, Math.max(0, Math.round(asNumber(value.status)))),
    ms: Math.min(600_000, Math.max(0, Math.round(asNumber(value.ms)))),
    headers: names(value.headers, 40),
    query: names(value.query, 24),
    request: coerceShape(value.request),
    response: coerceShape(value.response)
  };
}

function names(raw: unknown, limit: number): string[] {
  return [...new Set(asArray<unknown>(raw).map((entry) => asString(entry).slice(0, 64)).filter(Boolean))].slice(
    0,
    limit
  );
}

/** Rebuilds the shape tree from scratch, so no unexpected key survives the trip. */
function coerceShape(raw: unknown, depth = 0): Shape | null {
  if (typeof raw !== 'object' || raw === null || depth > MAX_SHAPE_DEPTH) return null;
  const value = raw as { t?: unknown; of?: unknown; fields?: unknown; nullable?: unknown };
  const nullable = value.nullable === true ? { nullable: true as const } : {};

  if (value.t === 'array') return { t: 'array', of: coerceShape(value.of, depth + 1) ?? { t: 'unknown' }, ...nullable };

  if (value.t === 'object') {
    const fields: Record<string, ShapeField> = {};
    const source = typeof value.fields === 'object' && value.fields !== null ? value.fields : {};
    for (const [key, field] of Object.entries(source).slice(0, MAX_SHAPE_FIELDS)) {
      const entry = field as { shape?: unknown; optional?: unknown };
      const shape = coerceShape(entry?.shape, depth + 1);
      if (shape) fields[key.slice(0, 128)] = { shape, optional: entry?.optional === true };
    }
    return { t: 'object', fields, ...nullable };
  }

  const scalar = SCALARS.find((option) => option === value.t);
  return scalar ? { t: scalar, ...nullable } : null;
}

/* ---------------- export ---------------- */

export async function exportSurface(
  origin: string,
  host: string,
  format: ApiFormat
): Promise<{ filename: string; content: string }> {
  const { endpoints } = await surface(origin);
  const wanted = endpoints.filter((endpoint) => endpoint.host === host);
  if (!wanted.length) throw new Error(`Nothing recorded for ${host} yet.`);

  const slug = host.replace(/[^a-z0-9]+/gi, '-');
  return format === 'openapi'
    ? { filename: `${slug}.openapi.json`, content: toOpenAPI(host, wanted) }
    : { filename: `${slug}.d.ts`, content: toTypeScript(wanted) };
}

/* ---------------- explanation ---------------- */

export async function explainSurface(origin: string, host: string): Promise<ApiExplanation> {
  const { endpoints } = await surface(origin);
  const wanted = endpoints.filter((endpoint) => endpoint.host === host).slice(0, 40);
  if (!wanted.length) throw new Error(`Nothing recorded for ${host} yet.`);

  // Only the value-free outline is sent; there are no bodies or header values to leak.
  const raw = await askJSON<{ summary?: unknown; auth?: unknown; flows?: unknown; notes?: unknown }>({
    system: API_EXPLAIN.system,
    user: API_EXPLAIN.user(host, outline(wanted))
  });

  return {
    summary: asString(raw.summary),
    auth: asString(raw.auth),
    flows: asArray<unknown>(raw.flows).map(asString).filter(Boolean).slice(0, 8),
    notes: asArray<unknown>(raw.notes).map(asString).filter(Boolean).slice(0, 6),
    at: Date.now()
  };
}
