import { errorMessage } from '../lib/errors';
import type { ApiEndpoint, ApiSurface } from '../lib/types';
import { bg, h, toast } from './ui';

/**
 * Isolated-world half of the API inspector.
 *
 * The recorder shares a world with the page, so anything arriving on this channel
 * is treated as a claim, not a fact: we forward it and let the worker rebuild every
 * field. The page cannot reach the worker directly, and this side never trusts an
 * origin the message asserts — the worker derives that from the sender.
 */

const TAG = 'awc:api';
const POLL_MS = 2500;
const MIN_GAP_MS = 300;
const MAX_FORWARDS = 600;

let surface: ApiSurface | null = null;
let error = '';
let poll = 0;
let lastForward = 0;
let forwards = 0;

export function initApiBridge(): void {
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data as { awc?: unknown; samples?: unknown } | null;
    if (!data || data.awc !== TAG || !Array.isArray(data.samples)) return;

    // Any page can post this, so the channel is rate limited. The real recorder
    // batches at most once every 700ms and never comes near these bounds.
    const now = Date.now();
    if (forwards >= MAX_FORWARDS || now - lastForward < MIN_GAP_MS) return;
    lastForward = now;
    forwards++;

    bg('api:record', { samples: data.samples }).catch(() => {
      /* worker asleep or recording stopped */
    });
  });
}

export function stopApiPolling(): void {
  clearInterval(poll);
  poll = 0;
}

/** The rail's API tab. `rerender` is the rail's own render, called after each load. */
export function apiView(rerender: () => void): HTMLElement {
  if (!surface && !error) void load(rerender);

  if (error) {
    return h(
      'div',
      { class: 'awc-empty' },
      h('p', { text: error }),
      h('button', { class: 'awc-btn', onclick: () => void load(rerender, true) }, 'Retry')
    );
  }
  if (!surface) return h('div', { class: 'awc-loading' }, 'Reading recorded traffic…');

  if (surface.recording && !poll) {
    poll = window.setInterval(() => void load(rerender), POLL_MS);
  } else if (!surface.recording) {
    stopApiPolling();
  }

  return h(
    'div',
    {},
    h(
      'p',
      { class: 'awc-hint' },
      surface.recording
        ? 'Recording. Click through the site — every XHR, fetch and WebSocket frame is turned into a route.'
        : 'Record this site’s private API while you use it, then export TypeScript types or an OpenAPI spec.'
    ),
    h(
      'button',
      {
        class: `awc-btn block${surface.recording ? '' : ' primary'}`,
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            surface = await bg('api:toggle', { on: !surface?.recording });
            toast(surface.recording ? 'Recording API traffic on this site' : 'Recording stopped');
          } catch (caught) {
            toast(errorMessage(caught), 'error');
          } finally {
            button.disabled = false;
            rerender();
          }
        }
      },
      surface.recording ? '■ Stop recording' : '● Record API traffic'
    ),
    h('div', { class: 'awc-api-note' }, 'Names and types only — no header, body or query values are kept.'),
    routes(surface.endpoints),
    surface.endpoints.length
      ? h(
          'div',
          { class: 'awc-row' },
          h('button', { class: 'awc-btn', onclick: () => void copy('typescript') }, 'Copy types'),
          h('button', { class: 'awc-btn', onclick: () => void copy('openapi') }, 'Copy OpenAPI'),
          h(
            'button',
            {
              class: 'awc-btn',
              onclick: async () => {
                try {
                  surface = await bg('api:clear', {});
                } catch (caught) {
                  toast(errorMessage(caught), 'error');
                }
                rerender();
              }
            },
            'Clear'
          )
        )
      : null
  );
}

function routes(endpoints: ApiEndpoint[]): HTMLElement {
  if (!endpoints.length) {
    return h('p', { class: 'awc-hint' }, 'No requests captured yet.');
  }

  const byHost = new Map<string, ApiEndpoint[]>();
  for (const endpoint of endpoints) {
    const list = byHost.get(endpoint.host) ?? [];
    list.push(endpoint);
    byHost.set(endpoint.host, list);
  }

  return h(
    'div',
    { class: 'awc-section' },
    h('h4', {}, `${endpoints.length} route${endpoints.length === 1 ? '' : 's'}`),
    [...byHost].map(([host, list]) =>
      h(
        'div',
        { class: 'awc-api-host' },
        h('div', { class: 'awc-api-hostname', text: host }),
        list.slice(0, 12).map((endpoint) =>
          h(
            'div',
            { class: 'awc-api-route' },
            h('span', { class: 'awc-api-method', text: endpoint.method }),
            h('span', { class: 'awc-api-path', text: endpoint.path }),
            h('span', { class: 'awc-api-calls', text: `${endpoint.calls}×` }),
            endpoint.auth.length ? h('span', { class: 'awc-api-lock', title: endpoint.auth.join(', ') }, '🔒') : null
          )
        ),
        list.length > 12 ? h('div', { class: 'awc-hint', text: `+${list.length - 12} more in the dashboard` }) : null
      )
    )
  );
}

async function load(rerender: () => void, retry = false): Promise<void> {
  if (retry) error = '';
  try {
    surface = await bg('api:status', {});
    error = '';
  } catch (caught) {
    stopApiPolling();
    error = errorMessage(caught);
  }
  rerender();
}

async function copy(format: 'typescript' | 'openapi'): Promise<void> {
  const host = surface?.endpoints[0]?.host;
  if (!host) return;
  try {
    const { content, filename } = await bg('api:export', { host, format });
    await navigator.clipboard.writeText(content);
    toast(`Copied ${filename}`);
  } catch (caught) {
    toast(errorMessage(caught), 'error');
  }
}
