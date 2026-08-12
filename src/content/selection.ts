import { errorMessage } from '../lib/errors';
import { markdownToHtml } from '../lib/markdown';
import type { Bridge } from '../lib/types';
import { bg, bgAction, createShadowHost, h, toast } from './ui';

let bar: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let currentSelection = '';

function ensure(): HTMLElement | null {
  if (bar) return bar;
  const root = createShadowHost('awc-sel-host', 'position: absolute; top: 0; left: 0; z-index: 2147483647;');
  if (!root) return null;
  bar = h('div', { class: 'awc-selbar' });
  root.append(bar);
  return bar;
}

function hide(): void {
  bar?.classList.remove('open');
  panel?.remove();
  panel = null;
}

function position(rect: DOMRect): void {
  const host = document.getElementById('awc-sel-host');
  if (!host) return;
  const top = window.scrollY + rect.top - 44;
  const left = window.scrollX + rect.left;
  host.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
}

export function initSelectionBar(): void {
  document.addEventListener('mouseup', onSelectionChanged);
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Escape') hide();
    else if (event.shiftKey || event.ctrlKey) onSelectionChanged();
  });
  document.addEventListener('mousedown', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('#awc-sel-host')) hide();
  });
  document.addEventListener('scroll', hide, { passive: true });
}

function onSelectionChanged(): void {
  setTimeout(() => {
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? '';
    if (!selection || text.length < 8 || selection.rangeCount === 0) return hide();
    if (selection.anchorNode?.parentElement?.closest('[data-awc]')) return;

    currentSelection = text;
    const selbar = ensure();
    if (!selbar) return;

    position(selection.getRangeAt(0).getBoundingClientRect());
    selbar.replaceChildren(
      h(
        'button',
        { class: 'awc-selbtn', title: 'Cross-reference with your tools', onclick: () => void runBridge() },
        '⇄ Cross-reference'
      ),
      h(
        'button',
        { class: 'awc-selbtn', title: 'Explain this selection', onclick: () => void explain() },
        '✎ Explain'
      ),
      h('button', { class: 'awc-selbtn ghost', title: 'Dismiss', onclick: hide }, '✕')
    );
    selbar.classList.add('open');
  }, 0);
}

export async function runBridge(selectionOverride?: string): Promise<void> {
  const selection = selectionOverride || currentSelection;
  if (!selection) return;

  if (selectionOverride) {
    currentSelection = selectionOverride;
    const active = window.getSelection();
    if (active?.rangeCount) position(active.getRangeAt(0).getBoundingClientRect());
    ensure()?.classList.add('open');
  }

  showPanel(h('div', { class: 'awc-loading' }, 'Finding matches in your tools…'));
  try {
    const data = await bg('selection:bridge', {
      selection,
      context: { title: document.title, url: location.href }
    });
    showPanel(bridgeResult(data, selection));
  } catch (error) {
    showPanel(h('div', { class: 'awc-empty' }, errorMessage(error)));
  }
}

async function explain(): Promise<void> {
  showPanel(h('div', { class: 'awc-loading' }, 'Thinking…'));
  try {
    const result = await bg('page:rewrite', {
      page: { title: document.title, url: location.href, site: location.hostname, text: currentSelection },
      mode: 'developer'
    });
    showPanel(
      h('div', { class: 'awc-selpanel-body awc-md', html: markdownToHtml(result.markdown) })
    );
  } catch (error) {
    showPanel(h('div', { class: 'awc-empty' }, errorMessage(error)));
  }
}

function bridgeResult(data: Bridge, selection: string): HTMLElement {
  return h(
    'div',
    { class: 'awc-selpanel-body' },
    h('div', { class: 'awc-intent', text: data.intent }),
    h(
      'div',
      { class: 'awc-links' },
      data.queries.map((query) =>
        h(
          'button',
          {
            class: 'awc-link',
            title: query.why,
            onclick: () => bgAction('ui:openTab', { url: query.url })
          },
          h('span', { class: 'awc-tool', text: query.tool }),
          h('span', { class: 'awc-query', text: query.query })
        )
      )
    ),
    data.note
      ? h(
          'div',
          { class: 'awc-note' },
          h('div', { class: 'awc-note-text', text: data.note }),
          h(
            'button',
            {
              class: 'awc-btn small',
              onclick: async () => {
                await navigator.clipboard.writeText(
                  `${data.note}\n\nSource: ${location.href}\n> ${selection.slice(0, 400)}`
                );
                toast('Copied ticket-ready note');
              }
            },
            'Copy note'
          )
        )
      : null
  );
}

function showPanel(content: Node): void {
  const selbar = ensure();
  if (!selbar) return;
  if (!panel) {
    panel = h('div', { class: 'awc-selpanel' });
    selbar.after(panel);
  }
  panel.replaceChildren(content);
}
