import { errorMessage } from '../lib/errors';
import type { ApiEndpoint, ApiExplanation, ApiFormat, ApiSurface } from '../lib/types';
import { bg, h, refresh, toast } from './dom';

/**
 * Dashboard view for the API inspector. Scoped to whatever tab is in front, because
 * recording is per origin — there is no global "everything I ever browsed" surface.
 */

const POLL_MS = 2500;

let poll = 0;
let explanation: { host: string; value: ApiExplanation } | null = null;

/** The panel keeps a timer while recording; clear it when the tab is left. */
export function disposeApi(): void {
  clearInterval(poll);
  poll = 0;
}

export async function renderApi(container: HTMLElement): Promise<void> {
  const origin = await activeOrigin();
  if (!origin) {
    disposeApi();
    container.replaceChildren(
      h('p', { class: 'hint' }, 'Open a normal http(s) page to record its API traffic.')
    );
    return;
  }

  const surface = await bg('api:status', { origin });
  disposeApi();
  if (surface.recording) poll = window.setInterval(() => refresh(renderApi, container), POLL_MS);

  container.replaceChildren(
    h('h2', {}, 'API inspector'),
    h('p', { class: 'sub', text: origin }),
    h(
      'p',
      { class: 'hint' },
      'Records the private endpoints a site calls while you click through it, then turns them ' +
        'into types. Key names, types, status codes and timings only — no header, body or query ' +
        'values are ever captured, and everything here is dropped when the browser closes.'
    ),
    controls(container, origin, surface),
    hosts(container, origin, surface.endpoints)
  );
}

function controls(container: HTMLElement, origin: string, surface: ApiSurface): HTMLElement {
  return h(
    'div',
    { class: 'row', style: 'margin:10px 0' },
    h(
      'button',
      {
        class: `btn${surface.recording ? ' danger' : ' primary'}`,
        onclick: async (event) => {
          event.currentTarget.disabled = true;
          try {
            await bg('api:toggle', { origin, on: !surface.recording });
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
          refresh(renderApi, container);
        }
      },
      surface.recording ? '■ Stop recording' : '● Record'
    ),
    surface.endpoints.length
      ? h(
          'button',
          {
            class: 'btn',
            onclick: async () => {
              try {
                await bg('api:clear', { origin });
                explanation = null;
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
              refresh(renderApi, container);
            }
          },
          'Clear'
        )
      : null,
    surface.recording ? h('span', { class: 'tag warn', text: 'recording' }) : null
  );
}

function hosts(container: HTMLElement, origin: string, endpoints: ApiEndpoint[]): HTMLElement {
  if (!endpoints.length) {
    return h('p', { class: 'hint' }, 'Nothing captured yet. Start recording, then use the site.');
  }

  const byHost = new Map<string, ApiEndpoint[]>();
  for (const endpoint of endpoints) {
    const list = byHost.get(endpoint.host) ?? [];
    list.push(endpoint);
    byHost.set(endpoint.host, list);
  }

  return h(
    'div',
    {},
    [...byHost].map(([host, list]) =>
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'title', text: host }),
        h('div', { class: 'sub', text: `${list.length} route${list.length === 1 ? '' : 's'}` }),
        h('div', { class: 'api-routes' }, list.map(route)),
        h(
          'div',
          { class: 'row', style: 'margin-top:8px' },
          exportButton(origin, host, 'typescript', 'Copy types'),
          exportButton(origin, host, 'openapi', 'Copy OpenAPI'),
          exportButton(origin, host, 'openapi', 'Download', true),
          h(
            'button',
            {
              class: 'btn',
              onclick: async (event) => {
                const button = event.currentTarget;
                button.disabled = true;
                button.textContent = 'Reading…';
                try {
                  explanation = { host, value: await bg('api:explain', { origin, host }) };
                } catch (error) {
                  toast(errorMessage(error), 'error');
                }
                refresh(renderApi, container);
              }
            },
            'Explain'
          )
        ),
        explanation?.host === host ? explain(explanation.value) : null
      )
    )
  );
}

function route(endpoint: ApiEndpoint): HTMLElement {
  return h(
    'div',
    { class: 'api-route' },
    h('span', { class: 'api-method', text: endpoint.method }),
    h('span', { class: 'api-path', text: endpoint.path }),
    h('span', { class: 'muted', text: `${endpoint.calls}× · ${endpoint.statuses.join('/') || '—'}` }),
    endpoint.auth.length ? h('span', { class: 'tag', title: endpoint.auth.join(', '), text: 'auth' }) : null
  );
}

function exportButton(origin: string, host: string, format: ApiFormat, label: string, download = false): HTMLElement {
  return h(
    'button',
    {
      class: 'btn',
      onclick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const { content, filename } = await bg('api:export', { origin, host, format });
          if (download) saveFile(filename, content);
          else await navigator.clipboard.writeText(content);
          toast(download ? `Saved ${filename}` : `Copied ${filename}`);
        } catch (error) {
          toast(errorMessage(error), 'error');
        } finally {
          button.disabled = false;
        }
      }
    },
    label
  );
}

function saveFile(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = h('a', { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function explain(value: ApiExplanation): HTMLElement {
  return h(
    'div',
    { class: 'api-explain' },
    value.summary ? h('p', { text: value.summary }) : null,
    value.auth ? h('p', { class: 'muted', text: `Auth: ${value.auth}` }) : null,
    value.flows.length ? h('ul', {}, value.flows.map((flow) => h('li', { text: flow }))) : null,
    value.notes.length
      ? h('ul', { class: 'muted' }, value.notes.map((note) => h('li', { text: note })))
      : null
  );
}

async function activeOrigin(): Promise<string | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return null;
    const url = new URL(tab.url);
    return url.protocol.startsWith('http') ? url.origin : null;
  } catch {
    return null;
  }
}
